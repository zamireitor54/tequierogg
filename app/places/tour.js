// «Recorriendo nuestra historia» · controlador del recorrido automático de Nuestros lugares (una pequeña película de nuestra historia sobre el mapa).
//
// Qué hace: con el mapa a la vista y sin nada elegido, enseña uno a uno recuerdos reales con ubicación real: mueve el MISMO mapa hasta su punto (suave),
// resalta su marcador, muestra su foto, su nombre, su lugar, su fecha y su mensaje original, espera 10–15 s (según el mensaje) y sigue con otro.
//
// Reglas que cumple (misión «Recorriendo nuestra historia»):
//   · Una sola cadena de temporizador (`timer`): arm() siempre limpia el anterior, así nunca se acumulan ni hay dos para lo mismo.
//   · Respeta la exploración manual: pause() cancela el temporizador y las precargas y NO vuelve a mover el mapa hasta que la persona pulse continuar.
//   · Cada paso pinta foto, nombre, lugar, fecha y mensaje del MISMO recuerdo (view() se arma de una vez con `current`): nunca una foto con el mensaje de otro.
//   · Solo se precarga la miniatura de la SIGUIENTE (preload de image-service: máx. 2 a la vez, sin conexión lenta ni ahorro de datos); nunca los originales.
//   · Con la pestaña oculta el temporizador se detiene y al volver sigue con el tiempo que quedaba. suspend()/dispose() liberan todo.
//   · Sin recuerdos con ubicación real no hay recorrido (modo 'off'): no se inventa ni se geocodifica nada.
//   · Movimiento reducido: no avanza solo (arranca en pausa con el primer recuerdo y se navega a mano); si la persona lo pone en marcha, los cambios son sin animación.
// Este módulo no toca la selección de la persona ni el DOM de la lista: solo la tarjeta del recorrido (ui.renderTour) y el halo del marcador (ctl.setActive).
import { cardSources, preload } from '../gallery/image-service.js';
import { titleOf } from '../gallery/memory-names.js';
import { memoryDate } from '../gallery/authorship.js';
import { createQueue, candidatesFrom, dwellFor, INTRO_MS } from './tour-core.js';
import { photoHref } from './view.js';

const READ_MIN_MS = 6000;        // al volver de una pausa breve (leyendo, pestaña oculta) queda al menos esto del recuerdo actual
const isPhotoUrl = (item) => typeof item?.url === 'string' && /^https?:\/\//i.test(item.url.trim());
const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');

/**
 * @param {object} o
 * @param {object} o.ui                 buildView()
 * @param {() => object|null} o.getCtl  controlador del mapa (puede no existir todavía)
 * @param {() => object|null} o.getModel modelo de lugares vigente
 * @param {() => object} [o.getCaps]    capacidades del store (para el nombre del recuerdo)
 * @param {object} [o.on]               { layout(): la tarjeta va a mostrarse/ocultarse (antes de mover el mapa), change(info) }
 * @param {object} [o.deps]             (pruebas) { reduced, random, now, preload }
 */
export function createTour({ ui, getCtl, getModel, getCaps = () => ({}), on = {}, deps = {} }) {
  const now = deps.now || (() => Date.now());
  const reduced = deps.reduced || (() => document.documentElement.dataset.motion === 'reduce' || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches));
  const doPreload = deps.preload || preload;
  const queue = createQueue({ rng: deps.random || Math.random });

  let disposed = false;
  let mode = 'off';              // off (sin recorrido posible) | idle (listo, sin empezar) | playing | paused
  let reason = '';
  let current = null;            // candidato que se está enseñando (o null)
  let byId = new Map();
  let stepGen = 0;               // cada paso invalida los cambios de tarjeta que aún no terminaron
  let held = false;              // la persona está leyendo el mensaje completo: el tiempo se detiene sin salir del recorrido
  let timer = 0;
  let timerAt = 0;
  let timerMs = 0;
  let leftMs = 0;                // lo que quedaba al detener el temporizador (pestaña oculta / lectura)
  let preloadHandle = null;
  let visBound = false;

  const hiddenTab = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

  /* ── Temporizador único ── */
  function disarm() { if (timer) clearTimeout(timer); timer = 0; }
  function arm(ms) {
    disarm();
    timerMs = Math.max(0, ms);
    timerAt = now();
    leftMs = timerMs;
    if (disposed || mode !== 'playing' || held || hiddenTab()) return;
    timer = setTimeout(onTimer, timerMs);
  }
  function onTimer() {
    timer = 0;
    if (disposed || mode !== 'playing' || held || hiddenTab()) return;
    advance();
  }
  /** Detiene el temporizador recordando lo que quedaba (para continuarlo al volver). */
  function freeze() {
    if (timer) leftMs = Math.max(0, timerMs - (now() - timerAt));
    disarm();
  }
  function thaw() {
    if (disposed || mode !== 'playing' || held || hiddenTab() || timer) return;
    arm(Math.max(READ_MIN_MS, leftMs));
  }
  function onVisibility() {
    if (disposed) return;
    if (hiddenTab()) { freeze(); preloadHandle?.cancel(); preloadHandle = null; } else thaw();
  }
  function bindVisibility() {
    if (visBound || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', onVisibility);
    visBound = true;
  }
  function unbindVisibility() {
    if (!visBound) return;
    document.removeEventListener('visibilitychange', onVisibility);
    visBound = false;
  }

  /* ── Tarjeta ── */
  function viewOf(c) {
    const item = c.item;
    const place = getModel()?.byKey.get(c.placeKey);
    const placeName = clean(place?.name) || clean(item.place) || clean(item.map_location);
    let name = '';
    try { name = clean(titleOf(item, getCaps())); } catch { name = ''; }
    const date = memoryDate(item)?.text || '';
    const message = typeof item.caption === 'string' ? item.caption.replace(/^\s*\n/, '').replace(/\s+$/, '') : '';   // como el visor: se conservan saltos y emojis
    const heading = name || placeName;
    return {
      id: c.id, item, name: heading,
      where: [name ? placeName : '', date].filter(Boolean).join(' · '),
      message: message.trim() ? message : '',
      alt: [name, placeName, date].filter(Boolean).join(', '),
      href: photoHref(item),
    };
  }

  const sigOf = (v) => [v.name, v.where, v.message, v.item.url].join('␟');

  function info() {
    return { mode, reason, held, current, hasPrev: queue.hasPrev, size: queue.size };
  }
  function paint() {
    // «idle» (listo, aún sin empezar) no enseña nada: la etiqueta aparece al empezar o al pausar.
    ui.setTourState({ mode: mode === 'idle' || mode === 'off' ? 'off' : mode, hasPrev: queue.hasPrev, canResume: queue.size > 0 });
  }
  function notify(type) {
    paint();
    try { on.change?.({ type, ...info() }); } catch (e) { console.warn('Lugares: oyente del recorrido:', e?.message || e); }
  }

  function preloadNext() {
    preloadHandle?.cancel(); preloadHandle = null;
    if (disposed || hiddenTab()) return;
    const nx = queue.peek();
    if (!nx || nx.id === current?.id) return;
    const src = cardSources(nx.item, 320).src;                    // la miniatura optimizada de la SIGUIENTE; nunca los originales
    if (src) preloadHandle = doPreload([src]);
  }

  /* ── Un paso: mapa, marcador y tarjeta del MISMO recuerdo ── */
  async function swap(v, my, fade) {
    if (fade) {
      await ui.tourFade('out');
      if (my !== stepGen || disposed) return;
    }
    ui.renderTour(v);
    if (fade) ui.tourFade('in');
  }

  function step(c, { move = true } = {}) {
    if (!c || disposed) return;
    const my = ++stepGen;
    disarm();
    held = false;
    const first = !current;
    current = c;
    const v = viewOf(c);                                          // foto, nombre, lugar, fecha y mensaje salen de ESTE recuerdo y se pintan de una vez
    const ctl = getCtl();
    const wasVisible = !ui.tour.hidden;
    // 1) La tarjeta primero (el mapa centra el punto en la zona libre, así que tiene que saber ya cuánto ocupa la tarjeta).
    if (!wasVisible) ui.renderTour(v);
    try { on.layout?.({ step: true }); } catch (e) { console.warn('Lugares: oyente del recorrido:', e?.message || e); }
    // 2) Marcador del recuerdo y movimiento suave del mapa (si ya está en ese punto no se mueve).
    ctl?.setActive({ key: c.placeKey, pinId: c.pinId });
    const anim = !reduced();
    const moveMs = move && ctl?.ready ? (ctl.tourTo(c.lat, c.lng, { animate: anim }) || 0) : 0;
    // 3) Cambio de tarjeta con un desvanecimiento suave (si ya se veía otra).
    if (wasVisible) swap(v, my, anim && !first);
    else if (anim) ui.tourFade('in', 260);
    notify('step');
    if (mode === 'playing') arm(dwellFor(v.message) + moveMs);
    preloadNext();
  }

  function advance() {
    const c = queue.next();
    if (c) step(c);
  }

  /* ── API ── */
  const api = {
    /** Sincroniza con el modelo vigente (recuerdos reales con ubicación real y fotografía). */
    sync(model) {
      if (disposed) return;
      const cands = candidatesFrom(model, { hasPhoto: isPhotoUrl });
      byId = new Map(cands.map((c) => [c.id, c]));
      queue.sync(cands);
      if (!cands.length) {
        disarm(); preloadHandle?.cancel(); preloadHandle = null;
        const had = !!current;
        current = null; stepGen += 1;
        getCtl()?.setActive(null);
        if (had) { ui.renderTour(null); try { on.layout?.(); } catch { /* sin oyente */ } }
        mode = 'off'; reason = '';
        notify('off');
        return;
      }
      if (mode === 'off') { mode = 'idle'; notify('ready'); }
      if (current && !byId.has(current.id)) {                    // el recuerdo que se veía ya no existe (borrado o sin ubicación)
        current = null; stepGen += 1;
        if (mode === 'playing') { advance(); return; }
        getCtl()?.setActive(null); ui.renderTour(null); try { on.layout?.(); } catch { /* sin oyente */ }
        notify('step');
        return;
      }
      const fresh = current && byId.get(current.id);
      if (fresh && fresh.item !== current.item) {                // los datos se recargaron: si el recuerdo cambió de verdad (mensaje, nombre…) la tarjeta lo refleja sin mover nada
        const before = sigOf(viewOf(current));
        current = fresh;
        const v = viewOf(fresh);
        if (sigOf(v) !== before) { stepGen += 1; ui.renderTour(v); }
      }
    },

    /** Empieza el recorrido (si hay con qué): mapa general un instante y después el primer recuerdo. En pausa, solo muestra el primero. */
    start({ paused = false } = {}) {
      if (disposed || mode === 'off' || mode === 'playing' || !queue.size) return false;
      bindVisibility();
      if (paused) {
        mode = 'paused'; reason = 'reduced';
        const c = queue.next();
        if (c) step(c);
        return true;
      }
      mode = 'playing'; reason = '';
      notify('start');
      arm(INTRO_MS);
      return true;
    },

    /** La persona exploró por su cuenta (mapa, selección, búsqueda, visor…): se detiene todo y el mapa no vuelve a moverse solo. */
    pause(why = 'manual', { clear = false } = {}) {
      if (disposed) return;
      const wasIdle = mode === 'idle';
      if (mode === 'off') return;
      freeze();
      preloadHandle?.cancel(); preloadHandle = null;
      ui.cancelTourFade();
      if (clear && current) {
        current = null; stepGen += 1;
        getCtl()?.setActive(null);
        ui.renderTour(null);
        try { on.layout?.(); } catch { /* sin oyente */ }
      }
      held = false;
      if (mode === 'paused' && !clear) { reason = why; return; }
      mode = 'paused'; reason = why;
      if (wasIdle) bindVisibility();
      notify('pause');
    },

    /** Continuar: vuelve al recuerdo que se veía (o sigue con otro) y retoma el avance automático. */
    resume() {
      if (disposed || mode === 'off' || !queue.size) return;
      bindVisibility();
      mode = 'playing'; reason = '';
      const c = current && byId.has(current.id) ? current : null;
      if (c && !ui.tour.hidden) step(c);
      else advance();
    },

    toggle() { if (mode === 'playing') api.pause('toggle'); else api.resume(); },

    /** Recuerdo siguiente / anterior a mano. En pausa se queda en pausa (solo cambia de recuerdo); en marcha reinicia el tiempo. */
    next() { if (disposed || mode === 'off') return; const c = queue.next(); if (c) { if (mode === 'idle') { mode = 'paused'; reason = 'manual'; bindVisibility(); } step(c); } },
    prev() { if (disposed || mode === 'off') return; const c = queue.prev(); if (c) step(c); },

    /** Leyendo el mensaje completo: el tiempo se detiene sin salir del recorrido (y se reanuda al terminar de leer). */
    hold(on) {
      if (disposed || held === !!on) return;
      held = !!on;
      if (held) freeze(); else thaw();
    },

    /** Para guardar al salir de la vista (volver del visor o de otro módulo). */
    snapshot() {
      return { mode: mode === 'playing' ? 'playing' : mode === 'paused' ? 'paused' : 'idle', id: current?.id || '' };
    },

    /** Recupera lo que se veía (sin mover el mapa: la vista restaurada manda): el mismo recuerdo, con su foto y su mensaje, en pausa. */
    restore(snap) {
      if (disposed || mode === 'off' || !snap?.id) return false;
      const c = byId.get(String(snap.id));
      if (!c) return false;
      queue.setCurrent(c.id);
      current = c;
      bindVisibility();
      mode = 'paused'; reason = 'restored';
      stepGen += 1;
      ui.renderTour(viewOf(c));
      try { on.layout?.(); } catch { /* sin oyente */ }
      getCtl()?.setActive({ key: c.placeKey, pinId: c.pinId });
      notify('restore');
      return true;
    },

    /** Libera todo (temporizador, precarga, animación y escucha de visibilidad). */
    dispose() {
      if (disposed) return;
      disposed = true;
      disarm();
      preloadHandle?.cancel(); preloadHandle = null;
      unbindVisibility();
      try { ui.cancelTourFade(); } catch { /* vista ya liberada */ }
      current = null; byId.clear();
    },

    get mode() { return mode; },
    get reduced() { return reduced(); },
    get reason() { return reason; },
    get current() { return current; },
    get held() { return held; },
    get hasPrev() { return queue.hasPrev; },
    get size() { return queue.size; },
    get timerActive() { return !!timer; },
    debug() { return { mode, reason, held, timer: !!timer, timerMs, leftMs, current: current?.id || null, stepGen, queue: queue.debug(), visBound, preload: !!preloadHandle }; },
  };
  return api;
}
