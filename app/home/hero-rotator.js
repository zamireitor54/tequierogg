// Rotación suave de las fotos de portada de Inicio (crossfade) con orden aleatorio.
//
// Diseño:
//  · Dos capas <img> como máximo (la visible y la entrante) dentro de .home-photo__stage; el marco nunca cambia de tamaño.
//  · La entrante sube de opacidad ENCIMA de la visible (sin hueco de opacidad: nunca se ve el fondo entre fotos) y al terminar
//    las capas intercambian sus papeles (no se vuelve a asignar src a la visible: no hay parpadeo).
//  · Orden: bolsa aleatoria (Fisher–Yates, sin repetir hasta recorrer toda la colección y sin repetir seguidas al barajar de
//    nuevo). La primera foto la elige index.html al azar antes de pintar (data-hero-id). «Anterior» recorre las ya mostradas.
//  · La siguiente foto se descarga y DECODIFICA antes de empezar la transición; solo se precarga esa, nunca la colección.
//    Si falla, se conserva la actual, la defectuosa se descarta (sin reintentos) y no queda una superficie vacía.
//  · La dedicatoria cambia (fundido) a la vez que la foto y es independiente de ella (la pone `dedications.next()`).
//  · Un único temporizador. Se detiene si: se sale de Inicio, la foto no es visible, la pestaña está oculta, la persona pausa
//    (pausa compartida con el coordinador), hay movimiento reducido o ahorro de datos. Nada de animaciones CSS infinitas.
//  · Las transiciones automáticas piden turno al coordinador (máximo una transición fotográfica automática activa en Inicio).
import { createBag, createMotionCoordinator } from '../utils/rotation.js';

const FAIL_TIMEOUT_MS = 10000;
const HISTORY_MAX = 40;
const QUIET_RETRY_MS = 1000;   // si la persona está interactuando, se vuelve a mirar cada segundo

// ── Dedicatorias ── Biblioteca local de dedicatorias para la portada de Inicio. Frases cortas, con nuestro tono (tuteo, cariño sencillo).
// Se escogen de una bolsa aleatoria (sin repetir hasta recorrerlas todas) y NO dependen de la foto que se muestre.
// Nada de APIs ni de generar texto en cada visita: la lista vive aquí. Para añadir o quitar frases, edita DEDICATIONS
// (mantén cada frase corta: una línea cabe hasta unos 40 caracteres en pantallas de 320 px) y ejecuta `node --test tests/unit`.
export const DEDICATIONS = Object.freeze([
  'Qué suerte la mía de tenerte.',
  'Mi lugar favorito siempre será contigo.',
  'Tú y yo, en todas nuestras versiones.',
  'Qué bonita se volvió mi vida contigo.',
  'Siempre encuentro una razón más para quererte.',
  'Mi casualidad favorita.',
  'Contigo hasta los días normales son especiales.',
  'Te elegiría otras mil veces.',
  'Mi niña hermosa.',
  'Coleccionando momentos contigo.',
  'Qué bonito que existas.',
  'Contigo todo es más bonito.',
  'Tú y yo, siempre.',
  'Celebrar contigo, siempre.',
  'Gracias por quedarte.',
  'Eres mi parte favorita del día.',
  'Contigo me siento en casa.',
  'Mi persona favorita en el mundo.',
  'Qué ganas de seguir creciendo contigo.',
  'Contigo todo se siente tranquilo.',
  'Me encanta cómo te ríes.',
  'Mi sonrisa favorita es la tuya.',
  'Contigo el tiempo se pasa volando.',
  'Eres lo mejor que me ha pasado.',
  'Gracias por tanto cariño.',
  'Aquí, contigo, estoy bien.',
  'Tú haces mis días más bonitos.',
  'Me quedo con todos nuestros momentos.',
  'Cada día contigo cuenta.',
  'Te quiero un poquito más cada día.',
  'Qué bonito es quererte.',
  'Eres mi calma favorita.',
  'Mi mejor decisión fuiste tú.',
  'Siempre tú, siempre nosotros.',
  'Contigo todo tiene sentido.',
  'Me gusta tanto mi vida contigo.',
  'Tú eres mi hogar.',
  'Una foto más para recordar lo bonito.',
  'Contigo hasta el silencio es bonito.',
  'Mi niña linda.',
  'Contigo todo es mejor.',
  'Gracias por existir en mi vida.',
  'Mi abrazo favorito es el tuyo.',
  'Tú, yo y todo lo que viene.',
  'Nos quedan muchas fotos por tomar.',
  'Quiero más días como este contigo.',
  'Eres mi plan favorito.',
  'Contigo no me aburro nunca.',
  'Qué bonito se siente quererte.',
  'Mi corazón te eligió a ti.',
  'Mi lugar seguro eres tú.',
  'Contigo todo es una aventura bonita.',
  'Cada recuerdo contigo es un tesoro.',
  'Me haces muy feliz.',
  'Hoy también te pienso.',
  'Gracias por cada abrazo.',
  'Tú y yo, un día más.',
  'Aquí estamos, como siempre.',
  'Qué linda eres, mi vida.',
  'Contigo hasta lo simple es lindo.',
  'Tú le das color a mis días.',
  'Me encanta ser tu persona.',
  'Nuestro mundo pequeño me encanta.',
  'Pasar el tiempo contigo es lo mejor.',
  'Siempre quiero otro momento contigo.',
  'Qué suerte que nos encontramos.',
  'Eres mi pensamiento más bonito.',
  'Quiero abrazarte todos los días.',
  'Tú siempre me haces sonreír.',
  'Mi sonrisa tiene tu nombre.',
  'Te quiero más de lo que digo.',
  'Me alegra tanto tenerte cerca.',
  'Contigo aprendí que lo simple es lo mejor.',
  'Cada día a tu lado es un regalo.',
  'Soy feliz contigo.',
  'Gracias por ser tú.',
  'Contigo todo se ve más bonito.',
  'Tú, mi mejor compañía.',
  'Qué bonito es compartirlo todo contigo.',
  'Me gusta nuestra forma de querernos.',
  'Un día contigo vale por mil.',
  'Mi niña, mi hogar.',
  'Eres mi mejor noticia.',
  'Lo mejor de mis días eres tú.',
  'Tu risa es mi canción favorita.',
  'Qué lindo es tenerte cerca.',
  'Contigo quiero todos los planes.',
  'Contigo repetiría cada día.',
  'Cuidarte es mi parte favorita.',
  'Te quiero hoy y todos los días.',
  'Me haces mejor persona.',
  'Qué bonito es tenerte.',
  'Mis ganas de ti no se acaban.',
  'Contigo soy yo, sin miedo.',
  'Gracias por entenderme.',
  'Gracias por quedarte en los días difíciles.',
  'Eres mi alegría favorita.',
  'Contigo todo vale la pena.',
  'Cada foto contigo es una historia.',
  'Qué bonita historia la nuestra.',
  'Seguimos sumando momentos bonitos.',
  'Llevo tus abrazos conmigo.',
  'Me gusta mirarte y no decir nada.',
  'Mi parte favorita del mundo eres tú.',
  'Un momento más contigo, por favor.',
  'Contigo la vida es más suave.',
  'Tu mano en la mía, mi lugar favorito.',
  'Quiero guardar este momento para siempre.',
  'Otro día para quererte mejor.',
  'Mi corazón sonríe contigo.',
  'Hasta lo difícil es fácil contigo.',
  'Gracias por hacerme tan feliz.',
  'Me quedo contigo, siempre.',
  'Tú eres mi mejor momento.',
  'Eres un regalo para mí.',
  'Qué ternura la tuya.',
  'Siempre te voy a cuidar.',
  'Contigo hasta un domingo es especial.',
  'Contigo sí, para todo.',
  'Mi niña bonita.',
  'Mi niña preciosa.',
  'Te miro y me alegro.',
  'Eres mi motivo para sonreír.',
  'Qué bueno que seas tú.',
  'Sigo eligiéndote cada día.',
  'Mi mundo cabe en tus abrazos.',
  'Quiero muchos más recuerdos contigo.',
]);

/** Texto final de la dedicatoria: la frase y el pequeño corazón. */
export const withHeart = (phrase) => (phrase ? `${phrase} ♡` : '');

/**
 * Selector de dedicatorias: bolsa aleatoria independiente de las fotos (sin repetir hasta recorrerlas todas).
 * `next({ fits })` salta las frases que no caben en una línea en este momento (`fits(textoConCorazón)`): en pantallas
 * estrechas salen las cortas y en las anchas, todas; las saltadas siguen en la bolsa. Si ninguna cupiera, usa la más corta.
 */
export function createDedicationPicker({ rand = Math.random, phrases = DEDICATIONS } = {}) {
  const bag = createBag(phrases, { rand });
  const shortest = phrases.reduce((s, p) => (p.length < s.length ? p : s));
  return { next: ({ fits } = {}) => bag.next({ skip: fits ? (p) => !fits(withHeart(p)) : undefined }) ?? shortest };
}

/**
 * @param {object} o
 * @param {HTMLElement} o.root          Contenedor .home-photo (con .home-photo__stage, el pie y los controles).
 * @param {readonly object[]} o.photos  HERO_PHOTOS.
 * @param {{visibleMs:number|number[], fadeMs:number}} o.timing  visibleMs: ms fijos o [mín, máx] (se sortea en cada foto).
 * @param {{next:()=>string}} [o.dedications]  Selector de dedicatorias.
 * @param {(phrase:string)=>string} [o.formatCaption]
 * @param {ReturnType<typeof createMotionCoordinator>} [o.coordinator]
 * @param {()=>number} [o.rand]
 * @param {(id:string, upcomingId:string|null)=>void} [o.onShown] se llama cuando una foto queda visible, con la que vendrá después (el Polaroid del mensaje se aparta de ambas;
 *        la portada no cambia su orden por eso: es la foto impresa la que cede)
 */
export function createHeroRotator({ root, photos, timing, dedications, formatCaption = (s) => s, coordinator = createMotionCoordinator(), rand = Math.random, onShown = null }) {
  const stage = root.querySelector('.home-photo__stage');
  const base = root.querySelector('#home-hero-img');
  const caption = root.querySelector('#home-photo-caption');
  const controls = root.querySelector('.home-photo__controls');
  const prevBtn = root.querySelector('.home-photo__prev');
  const nextBtn = root.querySelector('.home-photo__next');
  const pauseBtn = root.querySelector('.home-photo__pause');
  const frame = root.querySelector('.home-photo__frame');
  const noop = { start() {}, stop() {}, destroy() {}, goTo() {}, next() {}, prev() {}, configure() {}, get state() { return { index: 0, paused: true, playing: false }; } };
  if (!stage || !base || photos.length < 1) return noop;

  const reduceMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let visibleSpec = timing.visibleMs;
  let fadeMs = timing.fadeMs;
  let active = false;            // Inicio visible (start/stop)
  let inView = true;
  let busy = false;              // hay una transición en curso
  let timer = 0;
  let preloadTimer = 0;
  let preloaded = null;          // { idx, img, promise } de la ÚNICA foto precargada
  let io = null;
  let waiting = false;           // esperando turno del coordinador
  let unwatch = null;            // deja de vigilar la actividad de la persona (solo mientras Inicio está activo)
  const failed = new Set();
  const cleanups = [];
  const swapTimers = new Set();
  let destroyed = false;

  // Foto de partida: la que index.html eligió al azar (data-hero-id); si falta, la primera.
  let index = Math.max(0, photos.findIndex((p) => p.id === base.dataset.heroId));
  const bag = createBag(photos.map((_, i) => i), { rand });
  bag.consume(index);
  let history = [index];
  let cursor = 0;

  // Estado inicial de la foto pintada (index.html no trae alt ni texto: lo pone JS, que ya sabe cuál es).
  const first = photos[index];
  if (!base.getAttribute('src')) { base.srcset = first.srcset; base.src = first.src; }
  base.alt = first.alt || '';
  base.style.objectPosition = first.position || '';

  const reduced = () => !!reduceMq?.matches;
  const saveData = () => !!navigator.connection?.saveData;
  const available = () => photos.length - failed.size;
  const canPlay = () => active && !destroyed && !coordinator.paused && !reduced() && !saveData() && inView && !document.hidden && available() > 1;

  // Capas: la existente (base) y la entrante, que se crea una sola vez.
  const layerB = document.createElement('img');
  layerB.className = 'is-back';
  layerB.alt = '';
  layerB.decoding = 'async';
  layerB.setAttribute('aria-hidden', 'true');
  layerB.width = base.width || 960;
  layerB.height = base.height || 480;
  layerB.sizes = base.sizes || base.getAttribute('sizes') || '';
  base.classList.add('is-front');
  stage.append(layerB);
  let front = base;
  let back = layerB;

  const setFade = () => root.style.setProperty('--zg-hero-fade', `${reduced() ? 0 : fadeMs}ms`);
  const delay = () => {
    if (!Array.isArray(visibleSpec)) return visibleSpec;
    const [lo, hi] = visibleSpec;
    return Math.round(lo + rand() * (hi - lo));
  };

  /* ── Controles ────────────────────────────────────────────────────────────────────────── */
  const paintControls = () => {
    if (controls) controls.hidden = available() < 2;
    if (prevBtn) prevBtn.disabled = cursor <= 0;
    if (nextBtn) nextBtn.disabled = available() < 2;
    if (pauseBtn) {
      const p = coordinator.paused;
      pauseBtn.hidden = reduced();                       // con movimiento reducido no hay nada que pausar
      pauseBtn.setAttribute('aria-pressed', String(p));
      pauseBtn.setAttribute('aria-label', p ? 'Reanudar el cambio de fotos' : 'Pausar el cambio de fotos');
      pauseBtn.querySelector('use')?.setAttribute('href', p ? '#zg-i-play' : '#zg-i-pause');
    }
  };

  /* ── Carga de la siguiente foto ───────────────────────────────────────────────────────── */
  function loadPhoto(idx) {
    if (preloaded?.idx === idx) return preloaded.promise;
    const photo = photos[idx];
    const img = new Image();
    img.sizes = layerB.sizes;
    img.srcset = photo.srcset;
    img.src = photo.src;
    const decoded = (img.decode ? img.decode() : new Promise((ok, no) => { img.onload = ok; img.onerror = no; }));
    const promise = Promise.race([
      decoded,
      new Promise((_, no) => setTimeout(() => no(new Error('tiempo agotado')), FAIL_TIMEOUT_MS)),
    ]).then(() => img);
    preloaded = { idx, img, promise };
    return promise;
  }

  /** Foto que vendría después de la actual (sin consumirla). */
  const upcoming = () => (cursor < history.length - 1 ? history[cursor + 1] : bag.peek());

  const dropFailed = (idx) => {
    failed.add(idx);
    bag.remove(idx);
    if (preloaded?.idx === idx) preloaded = null;
    // fuera del historial (conservando el cursor sobre la foto actual)
    const cur = history[cursor];
    history = history.filter((h) => !failed.has(h) || h === cur);
    cursor = Math.max(0, history.indexOf(cur));
    paintControls();
  };

  function preloadNext() {
    if (!canPlay()) return;
    const i = upcoming();
    if (i !== undefined) loadPhoto(i).catch(() => dropFailed(i));
  }

  /* ── Programación ─────────────────────────────────────────────────────────────────────── */
  function clearTimers() {
    clearTimeout(timer); clearTimeout(preloadTimer);
    timer = 0; preloadTimer = 0;
    if (waiting) { coordinator.cancel('hero'); waiting = false; }
  }
  function schedule() {
    clearTimers();
    if (!canPlay() || busy) return;
    const d = delay();
    preloadTimer = setTimeout(preloadNext, Math.max(0, d - 4000));
    timer = setTimeout(advance, d);
  }
  async function advance() {
    timer = 0;
    if (!canPlay() || busy) return;               // si hay una transición manual en curso, su final reprograma
    // Si la persona está leyendo, escribiendo, desplazándose o tiene una ventana abierta, el cambio espera (no se pierde ni se consume nada).
    if (!coordinator.quiet) { timer = setTimeout(advance, QUIET_RETRY_MS); return; }
    waiting = true;
    const release = await coordinator.acquire('hero');   // turno: nunca coincide con otra transición de Inicio
    waiting = false;
    if (!release) return;                          // cancelado (pausa, salida de Inicio…)
    try {
      if (!canPlay() || busy) return;
      if (!coordinator.quiet) return;              // mientras esperaba el turno la persona empezó a interactuar: se reintenta luego (finally reprograma)
      for (let tries = 0; tries < photos.length; tries++) {
        const target = upcoming();
        if (target === undefined) break;
        const ok = await show(target, { auto: true });
        if (ok || destroyed || !canPlay()) break;  // si falló, esa foto ya se descartó: se prueba la siguiente
      }
    } finally {
      release();
      schedule();
    }
  }

  /* ── Transición ───────────────────────────────────────────────────────────────────────── */
  function swapCaption(text) {
    if (!caption || !text) return;
    if (caption.textContent === text) return;
    if (reduced() || fadeMs <= 0) { caption.textContent = text; caption.classList.remove('is-swapping'); return; }
    caption.classList.add('is-swapping');
    const t = setTimeout(() => {
      swapTimers.delete(t);
      caption.textContent = text;
      caption.classList.remove('is-swapping');
    }, Math.min(600, fadeMs / 2));
    swapTimers.add(t);
  }
  // ¿Cabe la frase en una línea ahora mismo? (mide con la tipografía real del pie: así el marco nunca cambia de altura)
  let measureCtx = null;
  const fitsCaption = (text) => {
    if (!caption) return true;
    try {
      measureCtx ??= document.createElement('canvas').getContext('2d');
      const cs = getComputedStyle(caption);
      measureCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const room = caption.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return room <= 0 || measureCtx.measureText(text).width <= room - 6;
    } catch { return true; }
  };
  const pickCaption = () => formatCaption(dedications?.next?.({ fits: fitsCaption }) ?? '');
  const newCaption = () => swapCaption(pickCaption());

  /** Muestra la foto idx. @returns {Promise<boolean>} true si quedó mostrada. */
  async function show(idx, { auto = false, back: goingBack = false } = {}) {
    if (destroyed || idx === index || idx < 0 || failed.has(idx)) return idx === index;
    if (busy) return false;
    busy = true;
    clearTimers();
    try {
      let img;
      try { img = await loadPhoto(idx); } catch { dropFailed(idx); return false; }
      if (destroyed) return false;
      const photo = photos[idx];
      back.srcset = photo.srcset;
      back.src = photo.src;
      back.alt = photo.alt || '';
      back.removeAttribute('aria-hidden');
      back.style.objectPosition = photo.position || '';
      front.setAttribute('aria-hidden', 'true');
      if (preloaded?.idx === idx) preloaded = null;
      void img;
      try { await back.decode(); } catch { /* la capa entrante ya está en caché: se continúa */ }
      if (destroyed) return false;
      // Historial: avanzar consume de la bolsa (o recorre lo ya mostrado); retroceder solo mueve el cursor.
      if (goingBack) cursor = Math.max(0, cursor - 1);
      else if (cursor < history.length - 1 && history[cursor + 1] === idx) cursor += 1;
      else {
        bag.consume(idx);
        history = history.slice(0, cursor + 1);
        history.push(idx);
        if (history.length > HISTORY_MAX) history.shift();
        cursor = history.length - 1;
      }
      index = idx;
      newCaption();
      paintControls();
      const instant = reduced() || fadeMs <= 0 || document.hidden;
      back.classList.remove('is-back');
      back.classList.add('is-incoming');             // opacidad 0 → 1 (transition definida en CSS)
      if (!instant) await new Promise((ok) => {
        let done = false;
        const fin = () => { if (done) return; done = true; back.removeEventListener('transitionend', onEnd); clearTimeout(guard); ok(); };
        const onEnd = (e) => { if (e.target === back && e.propertyName === 'opacity') fin(); };
        const guard = setTimeout(fin, fadeMs + 250);
        back.addEventListener('transitionend', onEnd);
      });
      // Intercambio de papeles: la entrante pasa a ser la visible; la anterior queda oculta y lista para la próxima.
      back.classList.remove('is-incoming');
      back.classList.add('is-front');
      front.classList.remove('is-front');
      front.classList.add('is-back');
      [front, back] = [back, front];
      onShown?.(photo.id, photos[upcoming()]?.id ?? null);
      return true;
    } finally {
      busy = false;
      if (!auto) schedule();
    }
  }

  const goForward = () => { const i = upcoming(); return i === undefined ? Promise.resolve(false) : show(i); };
  const next = () => { void goForward(); };
  const prev = () => { if (cursor > 0) void show(history[cursor - 1], { back: true }); };

  /* ── Entradas externas ────────────────────────────────────────────────────────────────── */
  if ('IntersectionObserver' in window && frame) {
    io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      const now = !!e?.isIntersecting;
      if (now === inView) return;
      inView = now;
      if (inView) schedule(); else clearTimers();
    }, { threshold: 0.2 });
    io.observe(frame);
  }
  const onVisibility = () => { if (document.hidden) clearTimers(); else schedule(); };
  document.addEventListener('visibilitychange', onVisibility);
  cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));

  const onReduce = () => { setFade(); paintControls(); if (reduced()) clearTimers(); else schedule(); };
  reduceMq?.addEventListener?.('change', onReduce);
  cleanups.push(() => reduceMq?.removeEventListener?.('change', onReduce));

  const offPause = coordinator.onPausedChange(() => { paintControls(); if (coordinator.paused) clearTimers(); else schedule(); });
  cleanups.push(offPause);

  const on = (el, type, fn, opts) => { if (!el) return; el.addEventListener(type, fn, opts); cleanups.push(() => el.removeEventListener(type, fn, opts)); };
  on(pauseBtn, 'click', () => coordinator.setPaused(!coordinator.paused));
  on(prevBtn, 'click', prev);
  on(nextBtn, 'click', next);

  // Gesto horizontal en pantallas táctiles (el desplazamiento vertical sigue siendo del navegador: touch-action: pan-y).
  let sx = 0; let sy = 0; let tracking = false;
  on(stage, 'pointerdown', (e) => { if (e.pointerType === 'mouse') return; tracking = true; sx = e.clientX; sy = e.clientY; }, { passive: true });
  on(stage, 'pointerup', (e) => {
    if (!tracking) return;
    tracking = false;
    const dx = e.clientX - sx; const dy = e.clientY - sy;
    if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.6) (dx < 0 ? next : prev)();
  }, { passive: true });
  on(stage, 'pointercancel', () => { tracking = false; }, { passive: true });

  paintControls(); setFade();
  // Primera dedicatoria: aparece con un fundido suave (el pie está vacío y oculto en el HTML para reservar su altura).
  if (caption) {
    caption.textContent = pickCaption();
    requestAnimationFrame(() => requestAnimationFrame(() => caption.classList.remove('is-swapping')));
  }

  return {
    /** Inicio pasa a estar visible. */
    start() { active = true; unwatch ??= coordinator.watchQuiet?.() ?? null; paintControls(); schedule(); },
    /** Inicio se oculta: sin temporizadores ni observadores activos de trabajo. */
    stop() { active = false; clearTimers(); unwatch?.(); unwatch = null; },
    destroy() {
      destroyed = true; active = false; clearTimers(); unwatch?.(); unwatch = null;
      swapTimers.forEach(clearTimeout); swapTimers.clear();
      io?.disconnect(); io = null;
      cleanups.forEach((f) => f()); cleanups.length = 0;
      layerB.remove();
    },
    goTo(i) { return show(i); },
    next, prev,
    /** Solo para pruebas y ajustes: cambia el ritmo en caliente. */
    configure(t = {}) { if (t.visibleMs) visibleSpec = t.visibleMs; if (t.fadeMs !== undefined) fadeMs = t.fadeMs; setFade(); schedule(); },
    get state() {
      return {
        index, id: photos[index].id, cursor, history: history.slice(), upcoming: upcoming(), upcomingId: photos[upcoming()]?.id ?? null,
        paused: coordinator.paused, playing: !!timer, busy, failed: [...failed], reduced: reduced(),
      };
    },
  };
}
