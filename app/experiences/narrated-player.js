// Escenario de la CARTA CON VOZ: sobre con cinta que flota → apertura (cinta, solapa, carta) → lectura que sigue a la VOZ REAL → final → Inicio.
//
// · La apertura SIEMPRE la inicia la persona. Ese mismo toque prepara la voz, que empieza cuando termina de abrirse el sobre; si el navegador no
//   lo permite, queda un botón «Escuchar». Nada suena ni se registra al cargar.
// · La única fuente de tiempo es `audio.currentTime` (narration.js): palabras, páginas, fotos, barra y final salen de ahí; pausar o saltar no deja
//   temporizadores por detrás. Sin archivo de voz (vista previa ficticia) corre un reloj virtual SILENCIOSO, rotulado «Vista previa sin voz».
// · Piezas: letter-view.js (la carta), scene-view.js (las fotos), transport.js y options-menu.js (controles), cine-screens.js (sobre, «a medias»,
//   final), voice.js (audio) y soundtrack.js (música de fondo: la mueve este mismo reloj; si falla, la voz sigue sola).
// · Las fotos: del guion sale, con una semilla que se guarda con el avance, un montaje variado y repetible (montage.js). «Volver a empezar» prueba
//   otro. El montaje mejorado es el definitivo (ya no se ofrece el «original del guion»).
// · Cabecera de cine: «Seguir luego» translúcido, la dedicatoria manuscrita en el centro y «Opciones». Los rótulos de prueba («ficticio», «sin
//   voz», «vista previa») quedan solo para lectores de pantalla y pruebas: no se ven.
// · «Reducir movimiento»: sin flotación ni apertura animada, sin aparición palabra a palabra, sin fundidos ni desplazamiento suave.
// · Al cerrar (o salir de la ruta) se pausa y se libera la voz (se quita `src`), se cancelan bucle y temporizadores, se guarda el avance y el foco vuelve.
import { h, prefersReducedMotion, announce } from '../utils/dom.js';
import { createCoverage } from './coverage.js';
import { DEFAULT_PHOTO_EVERY_MS, activeIndexAt, compositionAt, createNarrationClock, narrationEnd, resumePoint, wordsShownAt } from './narration.js';
import { svgIcon } from './player.js';
import { experiencesStyles } from './styles.js';
import { createLetterView } from './letter-view.js';
import { createSceneView } from './scene-view.js';
import { newSeed, planMontage, poolOf } from './montage.js';
import { pageBudget, readerLayout } from './page-budget.js';
import { createOptionsMenu } from './options-menu.js';
import { createTransport, fmt } from './transport.js';
import { continueScreen, finaleScreen, introScreen } from './cine-screens.js';
import { createVoice, createWakeLock, volumeAdjustable } from './voice.js';
import { createSoundtrack } from './soundtrack.js';

let nextUid = 0;
const OPEN_MS = 2600;            // cinta → solapa → carta antes de pasar a la lectura
const PRIME_LIMIT_MS = 4000;     // lo más que se espera a que la voz quede lista tras abrir
const LEAVE_MS = 650;            // fundido al entrar en Inicio
const SAVE_EVERY_MS = 5000;      // avance guardado cada 5 s de lectura (y al pausar, ocultar o cerrar)
const SKIP_MS = 10000;
const SALUTATION = 'Para mi niña';
const HEAD_TITLE = 'Mi niña hermosa…';
const HEAD_SUB = 'Una carta hecha con todo mi corazón';

const phoneScreen = () => readerLayout(window.innerWidth, window.innerHeight) === 'movil';

const goHome = () => { if (location.hash !== '#/' && location.hash !== '') location.hash = '#/'; };

/**
 * @param {object} def  experiencia validada con `narration`
 * @param {{ onOpened?: (def)=>void, onClose?: ()=>void, onProgress?: (p:{positionMs:number, durationMs:number})=>void, onComplete?: ()=>void,
 *           onEnter?: ()=>void, initial?: { positionMs?: number, done?: boolean, seed?: number, mode?: 'read' }, reduced?: boolean }} [o]
 */
export async function openNarratedExperience(def, { onOpened = () => {}, onClose = () => {}, onProgress = () => {}, onComplete = () => {}, onEnter = goHome, onReset = null, initial = {}, reduced } = {}) {
  await experiencesStyles().catch(() => {});
  const motionOff = reduced ?? prefersReducedMotion();
  const uid = `nx${++nextUid}`;
  const segments = def.narration.segments;
  const scenes = def.narration.scenes || null;
  const photos = def.photos || [];
  const photoIds = photos.map((p, i) => p.id || `#${i}`);
  const everyMs = def.narration.photoEveryMs || DEFAULT_PHOTO_EVERY_MS;
  const voiceReal = !!def.audio?.src;
  const totalMs = def.audio?.durationMs || narrationEnd(segments) + 500;
  const finaleAt = def.finale ? (def.finale.atMs ?? narrationEnd(segments) + 600) : Infinity;

  let closed = false;
  let openedFired = false;
  let openTimer = 0;
  let leaveTimer = 0;
  let clock = null;
  let voice = null;
  let voiceLost = null;          // null | 'never' (no cargó) | 'cut' (se cortó)
  let resumeOnline = false;
  let letter = null;
  let scene_ = null;
  let transport = null;
  let readerEl = null;
  let finale = null;
  let finaleShown = false;
  let silent = false;
  let finished = false;
  let completed = false;
  let moved = false;             // solo se guarda avance cuando la persona de verdad avanzó (abrir no borra donde iba)
  let compKey = null;
  let lastSaved = -1e9;
  let pendingSeek = null;
  let lastPos = 0;                // última posición buena: un corte de red nunca pisa dónde iba
  // Lo ESCUCHADO de verdad (tramos de 5 s, entre visitas): solo cuentan pasos cortos hacia delante mientras suena. Saltar o adelantar hasta
  // el final no marca nada, así que «la escuchó completa» nunca se afirma por haber llegado al final de un salto (app/experiences/coverage.js).
  const cover = createCoverage(initial.coverage);
  let heardFrom = null;
  const heardNow = () => Math.round(cover.heardMs(clock?.duration || Infinity));
  let resizeTimer = 0;
  let menu = null;
  let main = null;
  let letterChars = 0;
  let onPhone = phoneScreen();
  let said = null;                // aviso vigente sobre la voz (sobrevive a recomponer las páginas)
  const pool = scenes ? poolOf(def) : [];
  let seed = initial.seed || newSeed();
  let plan = null;
  const wake = createWakeLock();
  const makeMusic = () => (def.soundtrack ? createSoundtrack({ soundtrack: def.soundtrack, segments, host: dialog, volumeWorks: volumeAdjustable(document) }) : null);
  let music = null;                                                  // se crea en cuanto existe el diálogo que aloja sus canales
  const replan = () => { plan = scenes ? planMontage({ scenes, segments, pool, totalMs, seed }) : null; compKey = null; scene_?.invalidate(); };
  replan();
  const tell = (message, options) => { said = message ? [message, options] : null; letter?.notice(message, options); };

  const dialog = h('dialog', { class: 'ex-stage ex-stage--carta', 'aria-labelledby': `${uid}-t`, 'data-stage': 'envelope', 'data-fictitious': def.fictitious ? 'true' : null });
  const closeLabel = h('span', { class: 'nx-close__t' });
  const closeIcon = h('span', { class: 'nx-close__i', 'aria-hidden': 'true' });
  const closeBtn = h('button', { type: 'button', class: 'ex-close nx-close', onClick: () => api.close() }, closeIcon, closeLabel);
  const tags = [def.fictitious ? 'Contenido ficticio de prueba' : null, def.preview ? 'Vista previa privada' : null, !voiceReal ? 'Vista previa sin voz' : null].filter(Boolean);
  // Solo en la vista previa de este equipo: volver al sobre cerrado, como la primera vez (borra el avance de mentira, nada más).
  const canReset = !!(def.preview && onReset);
  const resetBtn = canReset ? h('button', { type: 'button', class: 'nx-quiet nx-reset', onClick: () => fromZero() }, 'Desde cero') : null;
  const salutation = def.envelope?.salutation?.trim() || SALUTATION;
  const head = h('div', { class: 'nx-head' },
    h('p', { class: 'nx-head__ded' }, HEAD_TITLE),
    h('p', { class: 'nx-head__sub' }, HEAD_SUB),
    tags.length ? h('p', { class: 'ex-badge ex-sr', role: 'note' }, tags.join(' · ')) : null);
  const barEnd = h('div', { class: 'nx-bar__end' }, resetBtn);
  const bar = h('div', { class: 'ex-bar' }, closeBtn, head, barEnd);
  const scene = h('div', { class: 'ex-scene' });
  dialog.append(h('h2', { class: 'ex-sr', id: `${uid}-t` }, def.title), bar, scene);
  music = makeMusic();

  function setStage(stage) {
    dialog.dataset.stage = stage;
    menu?.close();
    closeIcon.replaceChildren(svgIcon(stage === 'reader' ? 'arrowLeft' : 'x'));
    const label = stage === 'reader' ? 'Seguir luego' : stage === 'finale' ? 'Cerrar' : 'Ahora no';
    closeLabel.textContent = label;
    closeBtn.setAttribute('aria-label', stage === 'reader' ? 'Cerrar y seguir luego' : label);
  }

  /* ── Avance guardado ──────────────────────────────────────────────────────────────────────── */
  function save(force = false) {
    if (!clock || !moved || finished) return;
    const pos = voiceLost ? lastPos : clock.position;
    if (completed && pos >= finaleAt - 1000) return;                 // ya quedó como completada: no vuelve a «a medias»
    if (!force && Math.abs(pos - lastSaved) < SAVE_EVERY_MS) return;
    lastSaved = pos;
    try { onProgress({ positionMs: pos, durationMs: clock.duration, seed, heardMs: heardNow(), coverage: cover.encode() }); } catch { /* el registro nunca rompe la lectura */ }
  }
  function complete() {
    if (completed) return;
    completed = true;
    try { onComplete({ heardMs: heardNow(), durationMs: clock?.duration || 0, coverage: cover.encode() }); } catch { /* el registro nunca rompe la lectura */ }
  }

  /* ── Pintado según la posición ────────────────────────────────────────────────────────────── */
  function paintScene(ms) {
    if (!scene_) return;
    const comp = compositionAt({ segments, scenes: plan, photoIds, t: ms, everyMs });
    if (comp.key === compKey) return;
    compKey = comp.key;
    scene_.show(comp);
    const nextAt = plan ? plan[comp.index + 1]?.startMs : (Math.floor(ms / everyMs) + 1) * everyMs;
    if (nextAt != null && nextAt < totalMs) scene_.preload(compositionAt({ segments, scenes: plan, photoIds, t: nextAt, everyMs }));
  }
  /** En pantallas anchas la carta cambia de sitio según la composición: se desliza hasta él (solo `transform`). */
  function placePaper(shape) {
    if (!main || !letter || main.dataset.comp === shape) return;
    const before = letter.el.getBoundingClientRect();
    main.dataset.comp = shape;
    if (motionOff || !letter.el.animate) return;
    const after = letter.el.getBoundingClientRect();
    const dx = before.left - after.left;
    if (Math.abs(dx) > 2) letter.el.animate([{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0)' }], { duration: 700, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)' });
  }
  function repaintScene() { compKey = null; scene_?.invalidate(); if (clock) paintScene(clock.position); }
  function paintLetter(ms) {
    const idx = activeIndexAt(segments, ms);
    letter.paint(idx, idx < 0 ? 0 : motionOff ? letter.wordsOf(idx) : wordsShownAt(segments[idx], letter.wordsOf(idx), ms));
  }
  function onTick(ms) {
    if (closed || !letter || voiceLost === 'cut') return;
    lastPos = ms;
    music?.sync(ms, !!clock.playing && !silent);
    transport.setTime(ms, clock.duration);
    if (!finished) paintLetter(ms);
    if (!silent) paintScene(ms);
    if (clock.playing) {
      if (heardFrom !== null && ms > heardFrom && ms - heardFrom <= 2500) cover.add(heardFrom, ms);
      heardFrom = ms;
      save();
      if (def.finale && !finaleShown && ms >= finaleAt) showFinale();
    }
  }
  function paintPlaying(on) {
    if (closed || !transport) return;
    if (on) moved = true;
    transport.setPlaying(on, { finished, position: clock?.position || 0, voice: voiceReal && !voiceLost });
    music?.sync(clock?.position || 0, on && !silent);
    dialog.dataset.playing = on ? 'true' : 'false';
    if (!on) heardFrom = null;
    if (on) void wake.on(); else { wake.off(); save(true); }
  }
  function onEnd() {
    finished = true;
    music?.finish();
    letter.finish();
    complete();
    if (def.finale) { if (!finaleShown) showFinale(); } else letter.showDone(true);
    paintPlaying(false);
    announce('Terminó la lectura.');
  }

  /* ── Voz y reloj ──────────────────────────────────────────────────────────────────────────── */
  function ensureVoice(preload = 'auto') {
    if (voice || !voiceReal) return voice;
    voice = createVoice({
      src: def.audio.src,
      host: dialog,
      preload,
      onError: voiceFailed,
      onWaiting: (waiting) => { if (!closed && letter && !voiceLost) tell(waiting ? 'Cargando la voz…' : ''); },
      onMeta: () => {
        if (closed || !clock) return;
        if (pendingSeek != null && voice?.audio.readyState >= 1) {     // el salto pedido antes de conocer la grabación se aplica ahora
          const to = pendingSeek; pendingSeek = null;
          if (Math.abs(voice.audio.currentTime * 1000 - to) > 1000) clock.seek(to);
        }
        transport?.setTime(clock.position, clock.duration);
      },
    });
    return voice;
  }
  function makeClock(audio) {
    clock?.destroy();
    clock = createNarrationClock({ audio, endMs: totalMs, onTick, onEnd, onState: paintPlaying });
  }
  function voiceFailed({ started }) {
    if (closed || !letter) { voiceLost = started ? 'cut' : 'never'; return; }
    const at = lastPos || pendingSeek || 0;
    const wasPlaying = !!clock?.playing;
    voiceLost = started ? 'cut' : 'never';
    resumeOnline = started && wasPlaying;
    if (started) {
      clock.pause();
      pendingSeek = at;
      tell('Se perdió la conexión con la voz. Tu avance está guardado.', { canRetry: true });
    } else {
      voice?.release(); voice = null;
      makeClock(null);                                   // sin voz: la carta se puede leer igualmente
      clock.seek(at);
      setSilent(true);
      tell('No se pudo cargar la voz. Puedes leer la carta sin sonido.', { canRetry: true });
    }
    paintPlaying(false);
  }
  function retryVoice({ autoplay = true } = {}) {
    if (closed || !letter) return;
    const at = pendingSeek ?? lastPos;
    const lost = voiceLost;
    voiceLost = null;
    resumeOnline = false;
    tell('');
    if (lost === 'cut' && voice) { voice.reload(at); pendingSeek = at; }
    else { voice?.release(); voice = null; ensureVoice(); makeClock(voice.audio); clock.seek(at); pendingSeek = at; }
    if (autoplay) { setSilent(false); void playVoice(); }
  }

  async function playVoice() {
    if (closed || !clock) return;
    if (voiceLost) { retryVoice(); return; }
    if (silent && voiceReal) setSilent(false);
    music?.prime();
    voice?.claim();
    const ok = await clock.play();
    if (closed) return;
    if (!ok && voiceReal && !voiceLost) tell('Toca «Escuchar» para empezar la voz.');
    else if (ok) tell('');
  }
  function togglePlay() {
    if (finished) { restart(); void playVoice(); return; }
    if (clock.playing) clock.pause(); else void playVoice();
  }
  function seekTo(ms) {
    if (!clock) return;
    const to = Math.max(0, Math.min(Math.round(ms), clock.duration));
    moved = true;
    heardFrom = null;
    if (finished && to < clock.duration - 200) { finished = false; letter.showDone(false); letter.reset(); paintPlaying(clock.playing); }
    if (to < finaleAt - 1500) finaleShown = false;
    if (voiceReal && voice && voice.audio.readyState < 1) pendingSeek = to;
    clock.seek(to);
    letter.followVoice();
    if (!clock.playing) save(true);
  }
  function restart({ reseed = true } = {}) {
    finished = false; finaleShown = false; moved = true;
    letter.showDone(false);
    letter.reset();
    if (reseed) { seed = newSeed(); replan(); }                       // volver a empezar puede traer otras fotos en los tramos libres
    else compKey = null;
    clock.seek(0);
    pendingSeek = voiceReal && voice && voice.audio.readyState < 1 ? 0 : null;
    letter.followVoice();
    letter.sheet.scrollTop = 0;
    paintPlaying(clock.playing);
    save(true);
  }
  /** Leer sin sonido: la carta entera a la vista y las fotos siguen la lectura; «Seguir la voz» vuelve donde iba la grabación. */
  function setSilent(on) {
    if (silent === on) return;
    silent = on;
    dialog.dataset.all = on ? 'true' : 'false';
    transport.setSilent(on);
    if (on && voiceReal) clock.pause();
    letter.setAll(on);
    if (!on) { compKey = null; onTick(clock.position); letter.followVoice(); }
  }

  /* ── Lectura ──────────────────────────────────────────────────────────────────────────────── */
  const makeLetter = (maxChars) => createLetterView({
    def, reduced: motionOff, maxChars, salutation,
    onRetry: () => retryVoice(),
    onReading: (i) => { if (silent) { compKey = null; paintScene(segments[i].startMs); } },
  });
  /** La pantalla cambió lo bastante (giro, ventana): se reparten de nuevo las páginas sin tocar la voz ni la posición. */
  function recompose(maxChars) {
    const { anchor, following } = letter;
    const next = makeLetter(maxChars);
    letter.el.replaceWith(next.el);
    letter.destroy();
    letter = next;
    letterChars = maxChars;
    if (silent) letter.setAll(true);
    if (finished) { letter.finish(); if (!def.finale) letter.showDone(true); } else paintLetter(voiceLost === 'cut' ? lastPos : clock.position);
    if (!silent) { if (following) letter.followVoice(); else letter.browseTo(anchor); }
    if (said) letter.notice(...said);
  }
  function buildMenu() {
    const options = [...transport.options];
    if (music?.available) options.push(...musicOptions());
    if (canReset) options.push(h('button', { type: 'button', class: 'nx-opt nx-reset--menu', 'data-closes': 'true', onClick: () => fromZero() }, svgIcon('mail'), h('span', { class: 'nx-opt__t' }, 'Desde cero (olvida el avance de prueba)')));
    menu = createOptionsMenu({ host: dialog, items: options });
    barEnd.append(menu.button);
    bar.append(menu.panel);
  }
  /** «Música de fondo»: encender/apagar y su propio volumen (la preferencia se recuerda en este navegador). */
  function musicOptions() {
    const label = h('span', { class: 'nx-opt__t' }, 'Música de fondo');
    const toggle = h('button', { type: 'button', class: 'nx-opt nx-opt--music', 'aria-pressed': music.enabled ? 'true' : 'false' }, svgIcon('music'), label);
    const range = h('input', { type: 'range', class: 'nx-vol__r', min: '0', max: '100', step: '5', value: String(Math.round(music.volume * 100)), 'aria-label': 'Volumen de la música' });
    const row = h('div', { class: 'nx-vol nx-vol--music', hidden: !music.enabled }, h('span', { class: 'nx-vol__b', 'aria-hidden': 'true' }, svgIcon('volume')), h('span', { class: 'nx-vol__t', 'aria-hidden': 'true' }, 'Música'), range);
    toggle.addEventListener('click', () => { music.setEnabled(!music.enabled); toggle.setAttribute('aria-pressed', music.enabled ? 'true' : 'false'); row.hidden = !music.enabled; });
    range.addEventListener('input', () => music.setVolume(Number(range.value) / 100));
    return [toggle, row];
  }
  function dropMenu() { menu?.destroy(); menu?.button.remove(); menu?.panel.remove(); menu = null; }
  function buildReader() {
    letterChars = pageBudget(window.innerWidth, window.innerHeight);
    onPhone = phoneScreen();
    letter = makeLetter(letterChars);
    transport = createTransport({
      durationMs: totalMs, voiceReal, volume: volumeAdjustable(document),
      onToggle: togglePlay,
      onSkip: (delta) => seekTo(clock.position + (delta > 0 ? SKIP_MS : -SKIP_MS)),
      onSeek: seekTo,
      onRestart: () => restart(),
      onSilent: () => { if (silent && voiceLost) { retryVoice({ autoplay: false }); setSilent(false); return; } setSilent(!silent); },
      onVolume: (v) => { if (voice) { voice.audio.volume = v; voice.audio.muted = v === 0; } },
    });
    dropMenu();
    buildMenu();
    scene_ = photos.length ? createSceneView({ photos, reduced: motionOff, maxPhotos: () => (phoneScreen() ? 2 : 4), onSwap: placePaper }) : null;
    main = h('div', { class: 'nx-main', 'data-comp': 'centro' }, scene_ ? h('div', { class: 'nx-stage' }, scene_.el) : null, letter.el);
    readerEl = h('div', { class: `nx${scene_ ? '' : ' nx--solo'}` }, main, transport.el);
  }
  function showReader(startAt) {
    if (closed) return;
    buildReader();
    scene.replaceChildren(readerEl);
    scene.scrollTop = 0;
    setStage('reader');
    dialog.dataset.all = 'false';
    if (voiceReal) ensureVoice();
    said = null;
    makeClock(voice?.audio || null);
    if (startAt > 0) { pendingSeek = voiceReal ? startAt : null; clock.seek(startAt); } else onTick(0);
    paintPlaying(false);
    transport.play.focus({ preventScroll: true });
  }

  /* ── Sobre, «a medias» y apertura ─────────────────────────────────────────────────────────── */
  function fireOpened() {
    if (openedFired) return;
    openedFired = true;
    try { onOpened(def); } catch { /* el registro nunca rompe la apertura */ }
  }
  function openEnvelope({ quietly = false } = {}) {
    if (openedFired || closed) return;
    fireOpened();
    if (!quietly && voiceReal) ensureVoice().prime();                 // dentro del gesto: la voz queda autorizada para después de la animación
    if (!quietly) { music?.prime(); music?.opening(); }              // la música de apertura acompaña al sobre mientras se abre
    const first = photos.length ? compositionAt({ segments, scenes: plan, photoIds, t: 0, everyMs }) : null;
    first?.photos.forEach((i) => { const img = new Image(); img.src = photos[i].src; });
    const begin = async () => {
      showReader(0);
      if (quietly) { setSilent(true); return; }
      if (!voiceReal) return;                                         // la vista previa sin voz empieza cuando se pulsa «Ver»
      let limit = 0;
      await Promise.race([voice?.primed, new Promise((ok) => { limit = setTimeout(ok, PRIME_LIMIT_MS); })]);
      clearTimeout(limit);
      // Se mira el audio y no el reloj: sin animación (reducir movimiento), el aviso de «en pausa» de la preparación aún puede no haber llegado.
      if (!closed && !silent && (voice?.audio.paused ?? true)) void playVoice();
    };
    if (motionOff || quietly) { void begin(); return; }
    setStage('opening');
    openTimer = setTimeout(begin, OPEN_MS);
  }
  function resumeFrom(at, { quietly = false, fromStart = false } = {}) {
    if (closed) return;
    fireOpened();
    if (!quietly) music?.prime();                                     // dentro del gesto de «Continuar»
    if (fromStart) { seed = newSeed(); replan(); }
    showReader(fromStart ? 0 : at);
    if (fromStart) restart({ reseed: false });
    if (quietly) setSilent(true);
    else if (voiceReal) void playVoice();                             // sigue dentro del gesto
  }
  function showStart() {
    const at = resumePoint(initial.positionMs, totalMs);
    const screen = at > 0
      ? continueScreen({ positionMs: at, voiceReal, onContinue: () => resumeFrom(at), onRestart: () => resumeFrom(at, { fromStart: true }), onSilent: () => resumeFrom(at, { quietly: true }) })
      : introScreen(def, { voiceReal, onOpen: () => openEnvelope(), onSilent: () => openEnvelope({ quietly: true }) });
    scene.replaceChildren(screen.el);
    setStage(at > 0 ? 'continue' : 'envelope');
    return screen;
  }

  function fromZero() {
    if (closed || !onReset) return;
    clearTimeout(openTimer); clearTimeout(leaveTimer);
    moved = false;                                                    // lo que se va a olvidar no se vuelve a guardar
    clock?.destroy(); clock = null;
    voice?.release(); voice = null;
    letter?.destroy(); letter = null;
    scene_?.destroy(); scene_ = null;
    finale?.destroy(); finale = null;
    music?.destroy(); music = makeMusic();
    dropMenu();
    wake.off();
    transport = null; readerEl = null; main = null; voiceLost = null; compKey = null; pendingSeek = null; said = null;
    resumeOnline = false; openedFired = false; finaleShown = false; silent = false; finished = false; completed = false;
    lastSaved = -1e9; lastPos = 0;
    delete dialog.dataset.leaving; delete dialog.dataset.playing;
    dialog.dataset.all = 'false';
    initial = {};
    seed = newSeed();
    replan();
    try { onReset(); } catch { /* sin almacenamiento: se empieza igual */ }
    showStart().focus();
  }

  /* ── Final ────────────────────────────────────────────────────────────────────────────────── */
  function showFinale() {
    finaleShown = true;
    complete();
    finale?.destroy(); finale?.el.remove();
    finale = finaleScreen(def.finale, { photos, onEnter: enter, onBack: backToLetter, onReplay: () => { backToLetter(); restart(); void playVoice(); } });
    readerEl.hidden = true;
    scene.append(finale.el);
    scene.scrollTop = 0;
    setStage('finale');
    finale.focus();
  }
  function backToLetter() {
    if (!finale) return;
    finale.destroy(); finale.el.remove(); finale = null;
    readerEl.hidden = false;
    setStage('reader');
    letter.followVoice();
    transport.play.focus({ preventScroll: true });
  }
  function enter() {
    if (closed || dialog.dataset.leaving) return;
    const leave = () => { api.close(); try { onEnter(); } catch { /* ignorado */ } };
    if (motionOff) { leave(); return; }
    dialog.dataset.leaving = 'true';
    clock?.pause();
    leaveTimer = setTimeout(leave, LEAVE_MS);
  }

  /* ── Entorno y cierre ─────────────────────────────────────────────────────────────────────── */
  const onVis = () => { if (document.hidden) { if (clock?.playing) clock.pause(); save(true); } };
  const onHide = () => save(true);
  const onOnline = () => { if (voiceLost) retryVoice({ autoplay: resumeOnline }); };
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (closed || !letter || !clock) return;
      const budget = pageBudget(window.innerWidth, window.innerHeight);
      if (Math.abs(budget - letterChars) > letterChars * 0.18) recompose(budget); else letter.refit();
      if (phoneScreen() !== onPhone) { onPhone = phoneScreen(); repaintScene(); }
    }, 260);
  };
  const onKey = (e) => {
    if (dialog.dataset.stage !== 'reader' || !transport || e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target instanceof Element ? e.target : null;
    const control = target && /^(BUTTON|INPUT|SUMMARY|A)$/.test(target.tagName);
    if (e.key === ' ' && !control) { e.preventDefault(); togglePlay(); }
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(target && target.tagName === 'INPUT')) { e.preventDefault(); seekTo(clock.position + (e.key === 'ArrowLeft' ? -SKIP_MS : SKIP_MS)); }
  };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', onHide);
  window.addEventListener('online', onOnline);
  window.addEventListener('resize', onResize);
  dialog.addEventListener('keydown', onKey);

  const api = {
    el: dialog,
    get state() { return { stage: dialog.dataset.stage, playing: !!clock?.playing, position: clock?.position ?? 0, finished, completed, silent, voiceLost, closed, wake: wake.held, music: music?.state ?? null }; },
    close() {
      if (closed) return;
      save(true);
      closed = true;
      clearTimeout(openTimer); clearTimeout(leaveTimer); clearTimeout(resizeTimer);
      clock?.destroy(); clock = null;
      voice?.release(); voice = null;
      music?.destroy(); music = null;
      letter?.destroy();
      scene_?.destroy();
      finale?.destroy();
      wake.off();
      dropMenu();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('resize', onResize);
      try { if (dialog.open) dialog.close(); } catch { /* ya cerrado */ }
      dialog.remove();
      try { onClose(); } catch { /* ignorado */ }
    },
  };
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); if (menu?.open) { menu.close({ focus: true }); return; } api.close(); }); // Esc
  dialog.addEventListener('close', () => api.close());

  const reading = initial.mode === 'read';                          // «Leer la carta»: directamente la carta entera, sin voz
  const first = reading ? null : showStart();
  document.body.append(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  if (first) first.focus(); else resumeFrom(0, { quietly: true });
  return api;
}
