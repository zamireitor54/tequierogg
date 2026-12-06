// Mapa de ubicación del visor de Recuerdos 2.0 (Misión 03.1; docs/gallery-architecture.md, sección «Mapa del visor»).
//
// Componente autocontenido que el visor monta dentro del panel de historia:
//  · con coordenadas REALES (`locationOf`): «Aquí estuvimos juntos» + mapa real pequeño EXPLORABLE (arrastrar, +/−, «Volver al punto del
//    recuerdo»; en el móvil un dedo sigue desplazando el panel: dos dedos o un toque para explorar) + «Ver en nuestro mapa» / «Editar ubicación».
//    Mover el mapa nunca escribe nada: la ubicación solo se cambia desde «Editar ubicación» (el selector del anfitrión);
//  · sin coordenadas: tarjeta lavanda «¿Dónde fue este momento?» + «Añadir ubicación» (nunca se geocodifica un nombre de lugar);
//  · mapa a pantalla completa en modo CONSULTA (`<dialog>` nativo `gm-`, sin marcador arrastrable ni edición).
// La edición real la hace el anfitrión con el selector existente (`pickLocation`); este módulo solo avisa con `actions.*`.
//
// Reglas de fluidez (Misión 03.1 §12) que este archivo hace cumplir:
//  · Ni Leaflet ni teselas hasta que la sección está a la vista o cerca (IntersectionObserver con root null y 200 px).
//  · UNA sola instancia de mapa pequeña y reutilizable: al cambiar de foto se mueve el marcador/centro (con un amortiguador de
//    180 ms para ráfagas); sin coordenadas se oculta (se libera tras `releaseMs` o con destroy).
//  · Nada bloquea la foto: todo es asíncrono y la sección nunca lanza. Sin geocodificación inversa.
//  · Sin mapas activos fuera de pantalla ni en contemplación / «Revive» (`setSuspended`): no se piden teselas.
//  · destroy() libera mapas, observadores, temporizadores, listeners de historial y el diálogo.
import { h, prefersReducedMotion } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { locationOf as defaultLocationOf, isValidCoord, coordsLabel } from './location-service.js';
import { TILE_URL, OSM_COPYRIGHT_URL } from '../utils/map-tiles.js';

/* ── Constantes (exportadas para las pruebas) ─────────────────────────────────────────────── */
export { TILE_URL, OSM_COPYRIGHT_URL };
export const TILE_OPTIONS = Object.freeze({ maxZoom: 19 });
export const INLINE_ZOOM = 16;
export const FULL_ZOOM = 16;
export const FULL_MIN_ZOOM = 3;
export const NEAR_MARGIN = '200px';
export const SETTLE_MS = 180;        // ráfaga de cambios de foto: el mapa espera a que se calme
export const RELEASE_MS = 20000;     // suspendido / fuera de pantalla / sin coordenadas: pasado este tiempo se libera la instancia
export const LOAD_TIMEOUT_MS = 15000; // sin ninguna tesela tras este tiempo → estado de error con «Reintentar»
export const POP_TIMEOUT_MS = 500;   // espera máxima del popstate al retirar nuestra entrada de historial
export const HISTORY_TAG = 'zgViewerMap';
export const INLINE_MIN_ZOOM = 12;   // mapa pequeño explorable: de la ciudad (12) a la calle (18)
export const INLINE_MAX_ZOOM = 18;
export const MOVED_PX = 6;           // a partir de cuántos píxeles del punto del recuerdo se ofrece «Volver al punto del recuerdo»
export const EXPLORE_IDLE_MS = 10000; // táctil: el modo exploración se apaga solo tras este tiempo sin tocar el mapa
export const HINT_MS = 3600;         // táctil: cuánto dura la pista de «dos dedos» (solo la primera vez)
export const HINT_KEY = 'zgViewerMapHint';

export const TEXT = Object.freeze({
  region: 'Ubicación del recuerdo',
  title: 'Aquí estuvimos juntos',
  mapLabel: 'Mapa de la ubicación del recuerdo',
  expand: 'Ampliar mapa',
  viewMap: 'Ver en nuestro mapa',
  viewMapShort: 'Ver mapa', // solo cuando el ancho no da para la etiqueta completa (el nombre accesible sigue siendo el completo)
  editLocation: 'Editar ubicación',
  promptTitle: '¿Dónde fue este momento?',
  promptText: 'Guardemos también el lugar de este recuerdo',
  noPlaceText: 'Este recuerdo todavía no tiene su lugar guardado',   // quien solo mira (sin sesión): una nota, nunca una invitación sin acción (el título no cambia)
  addLocation: 'Añadir ubicación',
  loading: 'Cargando el mapa…',
  failed: 'No pudimos cargar el mapa. La foto y su historia siguen aquí.',
  retry: 'Reintentar',
  back: 'Volver al recuerdo',
  fullKicker: 'Modo consulta',
  fullHint: 'Solo para ver: aquí no se cambia nada.',
  fullTitleFallback: 'Ubicación del recuerdo',
  fullLabel: 'Mapa ampliado de la ubicación del recuerdo',
  recenter: 'Centrar en el recuerdo',
  backToPoint: 'Volver al punto del recuerdo',
  hint: 'Usa dos dedos para mover el mapa, o tócalo para explorarlo',
  exploring: 'Explorando el mapa',
  exitExplore: 'Listo',
  exitExploreLabel: 'Terminar de explorar el mapa',
  zoomIn: 'Acercar',
  zoomOut: 'Alejar',
  attribution: '© OpenStreetMap',
});

/* ── Decisiones puras (sin DOM): se prueban aparte en tests/unit/gallery-viewer-map.test.mjs ─ */
const clean = (v) => (typeof v === 'string' ? v.trim() : '');

/** Nombre del lugar para mostrar: el de la ubicación efectiva y, si falta, el escrito por nosotros (`place` / `map_location`). */
export function placeName(item, loc) {
  return clean(loc?.label) || clean(item?.place) || clean(item?.map_location);
}

/**
 * Qué se muestra para un recuerdo. Nunca geocodifica ni inventa coordenadas: solo hay mapa si `getLocation` devuelve un punto válido.
 *  · { kind: 'none' }                                       sin recuerdo
 *  · { kind: 'map', id, place, loc:{label,lat,lng}, coords, canEdit }
 *  · { kind: 'prompt', id, place, canAdd }                  sin coordenadas (con o sin nombre de lugar)
 */
export function decideView(item, { getLocation = defaultLocationOf, canEdit = false } = {}) {
  if (!item || typeof item !== 'object') return { kind: 'none' };
  let loc = null;
  try { loc = getLocation(item) || null; } catch { loc = null; }
  const id = item.id === undefined || item.id === null ? '' : String(item.id);
  const place = placeName(item, loc);
  if (loc && isValidCoord(loc.lat, loc.lng)) {
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    return { kind: 'map', id, place, loc: { label: clean(loc.label) || place, lat, lng }, coords: coordsLabel(lat, lng), canEdit: !!canEdit };
  }
  return { kind: 'prompt', id, place, canAdd: !!canEdit };
}

/** Huella de lo que se pinta: si no cambia, `show()` no toca nada (p. ej. el visor repinta al cambiar la sesión). */
export function viewSignature(view) {
  if (!view || view.kind === 'none') return 'none';
  if (view.kind === 'map') return ['map', view.id, view.loc.lat, view.loc.lng, view.place, view.canEdit ? 1 : 0].join('|');
  return ['prompt', view.id, view.place, view.canAdd ? 1 : 0].join('|');
}

/** Política de carga: el mapa pequeño solo trabaja con recuerdo con coordenadas, a la vista (o cerca), sin suspensión ni mapa ampliado encima. */
export function wantsMap({ view, near, suspended, fullOpen, destroyed } = {}) {
  return !destroyed && !suspended && !fullOpen && !!near && view?.kind === 'map';
}

/** ¿Es una ráfaga de cambios (menos de `settleMs` desde el anterior)? Durante la ráfaga el mapa espera y no se piden teselas. */
export function isBurst(now, last, settleMs = SETTLE_MS) {
  return last !== null && last !== undefined && now - last < settleMs;
}

/** Veredicto al terminar de cargar las teselas visibles: 'failed' solo si hubo errores y NINGUNA tesela llegó. */
export function tilesVerdict({ ok = 0, errors = 0 } = {}) {
  return errors > 0 && ok === 0 ? 'failed' : 'ready';
}

/**
 * Opciones de Leaflet. Sin animaciones ni inercia con movimiento reducido.
 *  · `kind: 'full'`   mapa ampliado: todo activo (arrastrar, zoom, rueda, teclado).
 *  · `kind: 'inline'` mapa pequeño del panel, explorable pero sin secuestrar el desplazamiento del panel:
 *      ratón (`coarse: false`)  arrastrar y doble clic; la rueda NO hace zoom (sigue desplazando el panel); sin teclado propio
 *                               (los botones +/− y «Volver al punto» sí se alcanzan con Tab).
 *      táctil (`coarse: true`)  un dedo sigue desplazando el panel (sin arrastre), DOS dedos hacen pan + pellizco; el arrastre con un
 *                               dedo solo se activa en «modo exploración» (toque en el mapa, ver enterExplore).
 */
export function leafletOptions({ reduced = false, kind = 'inline', coarse = false } = {}) {
  const base = {
    attributionControl: false, zoomControl: false, zoomSnap: 1, worldCopyJump: false, trackResize: false,
    zoomAnimation: !reduced, fadeAnimation: !reduced, markerZoomAnimation: !reduced, inertia: !reduced,
  };
  if (kind === 'full') {
    return { ...base, minZoom: FULL_MIN_ZOOM, maxZoom: TILE_OPTIONS.maxZoom, dragging: true, touchZoom: true, doubleClickZoom: true, scrollWheelZoom: true, boxZoom: false, keyboard: true };
  }
  return {
    ...base, minZoom: INLINE_MIN_ZOOM, maxZoom: INLINE_MAX_ZOOM,
    dragging: !coarse, touchZoom: !!coarse, doubleClickZoom: !coarse, scrollWheelZoom: false, boxZoom: false, keyboard: false, tapHold: false,
  };
}

/** ¿El mapa se ha movido del punto del recuerdo (o su zoom no es el inicial)? Entonces se ofrece «Volver al punto del recuerdo». */
export function movedFromPoint({ zoom, initialZoom = INLINE_ZOOM, offsetPx = 0, thresholdPx = MOVED_PX } = {}) {
  return zoom !== initialZoom || offsetPx > thresholdPx;
}

/** Texto para lector de pantalla (la imagen del mapa no se lee): lugar y coordenadas formateadas. */
export function a11yText(view) {
  if (!view || view.kind !== 'map') return { regionLabel: TEXT.mapLabel, srText: '' };
  const where = view.place ? `: ${view.place}` : '';
  return { regionLabel: TEXT.mapLabel, srText: `Ubicación del recuerdo${where}. Coordenadas: ${view.coords}.` };
}

/**
 * Entrada propia del historial para que «Atrás» (botón físico, gesto o navegador) cierre SOLO el mapa ampliado.
 * Se empuja con la MISMA URL (el hash `?photo=ID` no cambia, así que la Vista no cierra el visor) y el listener de popstate solo
 * existe mientras el mapa está abierto. `release()` retira nuestra entrada al cerrar por la interfaz y resuelve al llegar su popstate.
 * @param {{ history: History, addEventListener: Function, removeEventListener: Function }} [win]
 */
export function createHistoryGuard(win = window, tag = HISTORY_TAG, timeoutMs = POP_TIMEOUT_MS) {
  let active = false;
  let listener = null;
  let waiter = null;
  const detach = () => { if (listener) { win.removeEventListener('popstate', listener); listener = null; } };
  return {
    get active() { return active; },
    get listening() { return !!listener; },
    /** Empuja la entrada y escucha «Atrás». `onBack` se llama una sola vez, solo si fue «Atrás» quien la consumió. */
    open(onBack) {
      if (active) return false;
      try { win.history.pushState({ ...(win.history.state || {}), [tag]: true }, ''); } catch { return false; }
      active = true;
      listener = () => {
        if (active) { active = false; detach(); try { onBack?.(); } catch (e) { console.warn('Mapa ampliado:', e?.message || e); } return; }
        if (waiter) waiter(); // el popstate de nuestro propio history.back()
      };
      win.addEventListener('popstate', listener);
      return true;
    },
    /** Cierre por interfaz: retira la entrada con history.back() y resuelve cuando llega su popstate (o tras `timeoutMs`). */
    release() {
      if (!active) { if (!waiter) detach(); return Promise.resolve(false); } // con un release() en espera, su listener sigue vivo
      active = false;
      // Si otra navegación se interpuso (la entrada actual ya no es la nuestra), un history.back() retiraría la entrada AJENA y la
      // aplicación volvería a una pantalla anterior: en ese caso no se toca el historial.
      let mine = true;
      try { mine = !!win.history.state?.[tag]; } catch { mine = true; }
      if (!mine) { detach(); return Promise.resolve(false); }
      return new Promise((resolve) => {
        let timer = 0;
        const done = () => { clearTimeout(timer); waiter = null; detach(); resolve(true); };
        waiter = done;
        timer = setTimeout(done, timeoutMs);
        try { win.history.back(); } catch { done(); }
      });
    },
  };
}

/* ── DOM ──────────────────────────────────────────────────────────────────────────────────── */
let uidSeq = 0;
const uid = (p) => `${p}-${++uidSeq}`;

function svgOf(name, cls = '') {
  const t = document.createElement('template');
  t.innerHTML = iconSvg(name, { cls }); // nombres fijos: HTML de confianza
  return t.content.firstElementChild;
}
function textButton(cls, text, icon) {
  const b = h('button', { class: cls, type: 'button' });
  if (icon) b.append(svgOf(icon));
  b.append(h('span', {}, text));
  return b;
}

/** Marcador morado con corazón blanco (SVG propio: sin imágenes externas). Punta en (22, 40) de 44×44 px. */
const HEART_PATH = 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z';
const PIN_PATH = 'M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0';
export const PIN_HTML = `<svg class="gm-pin__svg" viewBox="0 0 24 24" width="44" height="44" aria-hidden="true" focusable="false"><ellipse class="gm-pin__shadow" cx="12" cy="22" rx="4.2" ry="1.2"/><path class="gm-pin__body" d="${PIN_PATH}"/><path class="gm-pin__heart" transform="translate(6.15 4.15) scale(.5)" d="${HEART_PATH}"/></svg>`;
const pinIcon = (L) => L.divIcon({ className: 'gm-pin', html: PIN_HTML, iconSize: [44, 44], iconAnchor: [22, 40] });

/* ── Controlador ──────────────────────────────────────────────────────────────────────────── */
/**
 * @param {object} o
 * @param {() => boolean} [o.canEdit]    hay sesión (puede guardar ubicaciones)
 * @param {{viewMap?:Function, addLocation?:Function, editLocation?:Function}} [o.actions]  las implementa el anfitrión (cualquier otra, p. ej. `viewPlace`, se ignora)
 * @param {(item:object) => ({label:string,lat:number,lng:number}|null)} [o.getLocation]  por omisión `locationOf` (BD y, si falta, este navegador)
 * @param {number} [o.releaseMs]         (pruebas) tiempo hasta liberar la instancia inactiva
 * @param {number} [o.exploreMs]         (pruebas) tiempo sin tocar el mapa hasta que se apaga el modo exploración táctil
 * @param {object} [o.deps]              (pruebas) { leaflet: () => Promise<L>, now: () => number, win: Window }
 */
/** Calienta Leaflet (librería y estilos, sin crear mapa ni pedir teselas) para que subir la hoja del visor no espere a la red. */
export function preloadLeaflet() { return import('../services/vendor.js').then((v) => v.leaflet()).catch(() => null); }

export function createViewerMap({ canEdit, actions, getLocation, releaseMs = RELEASE_MS, exploreMs = EXPLORE_IDLE_MS, deps = {} } = {}) {
  const loadLeaflet = deps.leaflet || (async () => {
    const vendor = await import('../services/vendor.js');
    await vendor.leaflet();
    return window.L;
  });
  const nowMs = deps.now || (() => performance.now());
  const guard = createHistoryGuard(deps.win || window);
  const getLoc = typeof getLocation === 'function' ? getLocation : defaultLocationOf;
  const can = () => { try { return typeof canEdit === 'function' ? !!canEdit() : false; } catch { return false; } };
  const has = (name) => typeof actions?.[name] === 'function';
  const call = (name, ...args) => {
    try {
      const out = actions?.[name]?.(...args);
      if (out && typeof out.then === 'function') return out.then((r) => r, (e) => { console.warn(`Acción «${name}» del mapa del visor:`, e?.message || e); });
      return Promise.resolve(out);
    } catch (e) {
      console.warn(`Acción «${name}» del mapa del visor:`, e?.message || e);
      return Promise.resolve();
    }
  };

  /* Estado */
  let destroyed = false;
  let curItem = null;
  let view = { kind: 'none' };
  let curSig = 'none';
  let near = false;
  let suspended = false;
  let io = null;
  let ro = null;
  let map = null;
  let tile = null;
  let marker = null;
  let applied = null;          // { lat, lng } que muestra la instancia pequeña
  let frameState = 'idle';     // idle | loading | moving | ready | error
  let failure = null;          // null | 'leaflet' | 'tiles'
  let leafletFailed = false;
  let leafletReady = false;
  let loading = false;
  let tileDetached = false;
  let tileStats = { ok: 0, err: 0 };
  let lastChangeAt = null;     // último cambio de foto, tenga o no punto: así se reconoce una ráfaga
  let burst = false;
  let settleTimer = 0;
  let releaseTimer = 0;
  let loadTimer = 0;
  let busy = false;
  let full = null;             // mapa ampliado abierto
  let leafletPromise = null;
  let coarsePtr = false;       // puntero grueso (dedo) cuando se creó la instancia: decide cómo se explora el mapa pequeño
  let exploring = false;       // táctil: «modo exploración» (un dedo arrastra el mapa en vez de desplazar el panel)
  let exploreTimer = 0;
  let hintTimer = 0;
  let hintShown = false;       // la pista de «dos dedos» se enseña una sola vez (y se recuerda en este navegador)
  let touch0 = null;           // { x, y } del primer dedo sobre el mapa (para detectar un arrastre horizontal de un solo dedo)

  /* ── Construcción (una sola vez) ── */
  const root = h('section', { class: 'gw__loc', 'aria-label': TEXT.region, hidden: true });

  const title = h('h3', { class: 'gw__loc-title' }, TEXT.title);
  // El lienzo NO va `aria-hidden`: contiene los botones +/− (focalizables). Lo que se oculta a los lectores de pantalla es el panel de
  // teselas y marcador (ver createMap); el mapa se describe con el texto de abajo (`aria-describedby` del marco).
  const canvas = h('div', { class: 'gw__loc-canvas' });
  const srId = uid('gw-loc-sr');
  const srText = h('p', { class: 'zg-sr-only', id: srId });
  const live = h('p', { class: 'zg-sr-only', role: 'status', 'aria-live': 'polite' });
  const skelText = h('span', { class: 'gw__loc-skel-text' }, TEXT.loading);
  const skel = h('div', { class: 'gw__loc-skel', 'aria-hidden': 'true' }, svgOf('mapPin'), skelText);
  const expandBtn = textButton('gw__loc-expand', TEXT.expand, 'maximize');
  const attr = h('a', { class: 'gw__loc-attr', href: OSM_COPYRIGHT_URL, target: '_blank', rel: 'noopener noreferrer' }, TEXT.attribution);
  const retryBtn = textButton('zg-btn zg-btn--secondary gw__loc-retry', TEXT.retry, 'rotateCcw');
  const err = h('div', { class: 'gw__loc-err', hidden: true }, svgOf('mapPin'), h('p', { class: 'gw__loc-err-text' }, TEXT.failed), retryBtn);
  // «Volver al punto del recuerdo»: solo visible cuando el mapa se movió o su zoom no es el inicial.
  const recenterBtn = h('button', { class: 'gw__loc-recenter', type: 'button', 'aria-label': TEXT.backToPoint, title: TEXT.backToPoint, hidden: true }, svgOf('locate'));
  // Táctil: salir del modo exploración (también sale tocando fuera del mapa, con Esc o tras unos segundos sin tocarlo).
  const exitBtn = h('button', { class: 'gw__loc-exit', type: 'button', 'aria-label': TEXT.exitExploreLabel, hidden: true }, svgOf('check'), h('span', {}, TEXT.exitExplore));
  const hint = h('p', { class: 'gw__loc-hint', 'aria-hidden': 'true', hidden: true }, TEXT.hint);
  // `data-noswipe`: los gestos que empiezan en el mapa no son del visor (ni cambian de foto, ni arrastran la hoja, ni lo cierran).
  const frame = h('div', { class: 'gw__loc-frame', 'data-state': 'idle', 'data-noswipe': '', role: 'region', 'aria-label': TEXT.mapLabel, 'aria-describedby': srId }, skel, canvas, expandBtn, recenterBtn, exitBtn, hint, attr, err);
  // Nombre del lugar (solo texto). «Ver recuerdos de este lugar» NO vive aquí: lo pone la Vista del visor; el componente ignora `actions.viewPlace`.
  const placeTxt = h('span');
  const placeLine = h('p', { class: 'gw__loc-place', hidden: true }, svgOf('mapPin'), placeTxt);
  // Una sola fila bajo el mapa (≈55 % / 45 %, 8 px): «Ver en nuestro mapa» (principal) y «Editar ubicación» (solo con sesión).
  // Si el ancho no da, el CSS (container query) enseña «Ver mapa»; el nombre accesible es siempre el completo.
  const mapBtn = h('button', { class: 'zg-btn zg-btn--primary gw__loc-act gw__loc-act--map', type: 'button', 'aria-label': TEXT.viewMap },
    svgOf('mapPin'), h('span', { class: 'gw__loc-lbl' }, TEXT.viewMap), h('span', { class: 'gw__loc-lbl-short', 'aria-hidden': 'true' }, TEXT.viewMapShort));
  const editBtn = textButton('zg-btn zg-btn--secondary gw__loc-act gw__loc-act--edit', TEXT.editLocation, 'pencil');
  const actionsEl = h('div', { class: 'gw__loc-actions' }, mapBtn, editBtn);
  const mapBlock = h('div', { class: 'gw__loc-block', hidden: true }, title, frame, srText, live, placeLine, actionsEl);

  const cardIcon = h('span', { class: 'gw__loc-card-icon', 'aria-hidden': 'true' }, svgOf('mapPin'));
  const cardText = h('p', { class: 'gw__loc-card-text' }, TEXT.promptText);
  const cardCopy = h('div', { class: 'gw__loc-card-copy' }, h('h3', { class: 'gw__loc-card-title' }, TEXT.promptTitle), cardText);
  const addBtn = textButton('zg-btn zg-btn--primary gw__loc-add', TEXT.addLocation, 'plus');
  const card = h('div', { class: 'gw__loc-card', hidden: true }, cardIcon, cardCopy, addBtn);

  root.append(mapBlock, card);

  /* ── Pintado estático (síncrono): textos, botones y visibilidad ── */
  function renderStatic() {
    const k = view.kind;
    root.hidden = k === 'none';
    mapBlock.hidden = k !== 'map';
    card.hidden = k !== 'prompt';
    live.textContent = '';
    if (k === 'map') {
      const a = a11yText(view);
      placeTxt.textContent = view.place;
      placeLine.hidden = !view.place;
      srText.textContent = a.srText;
      frame.setAttribute('aria-label', a.regionLabel);
      mapBtn.hidden = !has('viewMap');
      editBtn.hidden = !(view.canEdit && has('editLocation'));
      const n = (mapBtn.hidden ? 0 : 1) + (editBtn.hidden ? 0 : 1);
      actionsEl.hidden = n === 0;
      actionsEl.dataset.n = String(n); // con un solo botón ocupa todo el ancho (con dos: 55 % / 45 %)
    } else {
      // Se vacía lo del recuerdo anterior: nunca quedan textos ni coordenadas ajenas.
      placeTxt.textContent = '';
      placeLine.hidden = true;
      srText.textContent = '';
      recenterBtn.hidden = true;
      exitExplore();
      if (k === 'prompt') {
        const canAdd = !!(view.canAdd && has('addLocation'));
        addBtn.hidden = !canAdd;
        cardText.textContent = canAdd ? TEXT.promptText : TEXT.noPlaceText;
      }
    }
  }

  function setFrameState(state) {
    if (frameState === state) return;
    frameState = state;
    frame.dataset.state = state;
    err.hidden = state !== 'error';
  }

  /* ── Observador de visibilidad ── */
  function onIntersect(entries) {
    const last = entries[entries.length - 1];
    const was = near;
    near = !!last?.isIntersecting;
    if (near !== was) sync();
  }
  function observe() {
    if (destroyed) return;
    if (typeof IntersectionObserver !== 'function') { near = root.isConnected; return; }
    if (!io) io = new IntersectionObserver(onIntersect, { root: null, rootMargin: NEAR_MARGIN, threshold: 0 });
    // Re-observar da una notificación inicial nueva: así no se arrastra un «cerca» del recuerdo anterior.
    io.unobserve(root);
    io.observe(root);
  }
  function unobserve() {
    near = false;
    try { io?.unobserve(root); } catch { /* ya liberado */ }
  }

  /* ── Leaflet bajo demanda (una vez) ── */
  function ensureLeaflet() {
    if (leafletReady) return Promise.resolve(window.L);
    if (!leafletPromise) {
      leafletPromise = Promise.resolve().then(loadLeaflet).then((L) => {
        const lib = L || window.L;
        if (!lib || typeof lib.map !== 'function') throw new Error('Leaflet no disponible');
        leafletReady = true;
        return lib;
      }).catch((e) => { leafletPromise = null; throw e; });
    }
    return leafletPromise;
  }

  async function startLoad() {
    if (loading || destroyed) return;
    loading = true;
    setFrameState('loading');
    let error = null;
    try { await ensureLeaflet(); } catch (e) { error = e; }
    loading = false;
    if (destroyed) return;
    if (error) {
      console.warn('Mapa del visor: no se pudo cargar Leaflet:', error?.message || error);
      leafletFailed = true;
      if (wantsNow()) setFailure('leaflet');
      return;
    }
    sync(); // vuelve a evaluar las condiciones de AHORA (el recuerdo o la visibilidad pudieron cambiar durante la carga)
  }

  const wantsNow = () => wantsMap({ view, near, suspended, fullOpen: !!full, destroyed });

  /* ── Reconciliación: único punto que decide si el mapa pequeño trabaja ── */
  function sync() {
    if (destroyed) return;
    if (!wantsNow()) { applyInteraction(); if (map || loading) armRelease(); return; }
    clearTimeout(releaseTimer); releaseTimer = 0;
    if (leafletFailed) return; // estado de error visible hasta «Reintentar»
    if (!map) {
      if (!leafletReady) { startLoad(); return; }
      createMap();
    }
    reattachTiles();
    applyView();
    applyInteraction();
  }

  function createMap() {
    const L = window.L;
    try { coarsePtr = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches; } catch { coarsePtr = false; }
    map = L.map(canvas, leafletOptions({ reduced: prefersReducedMotion(), kind: 'inline', coarse: coarsePtr }));
    // Zoom +/−: los de Leaflet (el CSS los lleva a 40 px, 44 px con el dedo; ver el bloque sin capa de viewer-map.css).
    L.control.zoom({ position: 'bottomright', zoomInTitle: TEXT.zoomIn, zoomOutTitle: TEXT.zoomOut }).addTo(map);
    try { map.getPane('mapPane')?.setAttribute('aria-hidden', 'true'); } catch { /* sin panel */ } // teselas y marcador no se leen; los botones sí
    map.on('moveend zoomend', updateRecenter);
    map.on('movestart zoomstart', armExploreTimer);
    tile = L.tileLayer(TILE_URL, { ...TILE_OPTIONS });
    tile.on('tileload', onTileLoad);
    tile.on('tileerror', onTileError);
    tile.on('load', onTilesDone);
    tile.addTo(map);
    tileStats = { ok: 0, err: 0 };
    applied = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => {
        if (!map || !frame.clientWidth) return;
        // Si la persona movió el mapa, se respeta lo que está mirando; si no, se vuelve a centrar el punto del recuerdo.
        // (Sin vista aplicada todavía —la primera llamada del observador llega antes del primer setView— no hay nada que conservar: getCenter() lanzaría.)
        let keep = null;
        if (applied) {
          try { keep = !isMoved() ? [[applied.lat, applied.lng], INLINE_ZOOM] : [map.getCenter(), map.getZoom()]; } catch { keep = null; }
        }
        map.invalidateSize({ animate: false, pan: false });
        if (keep) map.setView(keep[0], keep[1], { animate: false });
        updateRecenter();
      });
      ro.observe(frame);
    }
  }

  /* ── Exploración del mapa pequeño ── */
  /** Distancia en píxeles entre el centro visible y el punto del recuerdo (0 si no hay punto o mapa). */
  function offsetPx() {
    if (!map || !applied) return 0;
    try {
      const p = map.latLngToContainerPoint([applied.lat, applied.lng]);
      const sz = map.getSize();
      return Math.hypot(p.x - sz.x / 2, p.y - sz.y / 2);
    } catch { return 0; }
  }
  function isMoved() {
    if (!map || !applied) return false;
    try { return movedFromPoint({ zoom: map.getZoom(), offsetPx: offsetPx() }); } catch { return false; }
  }
  /** «Volver al punto del recuerdo»: aparece solo si el mapa se movió o el zoom cambió; si tenía el foco, este pasa al botón de acercar. */
  function updateRecenter() {
    const show = isMoved();
    if (recenterBtn.hidden === !show) return;
    const hadFocus = !show && document.activeElement === recenterBtn;
    recenterBtn.hidden = !show;
    if (hadFocus) (canvas.querySelector('.leaflet-control-zoom-in') || expandBtn).focus({ preventScroll: true });
  }
  function recenterNow() {
    if (!map || !applied) return;
    // Siempre sin animar: es un salto corto dentro del marco y así también cumple con el movimiento reducido.
    map.setView([applied.lat, applied.lng], INLINE_ZOOM, { animate: false });
    updateRecenter();
    armExploreTimer();
  }
  /** Interacción según lo que el mapa puede hacer AHORA (a la vista, sin suspensión ni mapa ampliado encima). */
  function applyInteraction() {
    if (!map) return;
    const on = wantsNow();
    const set = (hd, en) => { try { if (hd) en ? hd.enable() : hd.disable(); } catch { /* manejador no disponible */ } };
    set(map.dragging, on && (!coarsePtr || exploring));
    set(map.touchZoom, on && coarsePtr);
    set(map.doubleClickZoom, on && !coarsePtr);
    if (!on) exitExplore();
  }
  /** Táctil: un toque en el mapa activa el arrastre con un dedo (el panel deja de desplazarse desde ahí) hasta salir. */
  function enterExplore() {
    if (!map || exploring || !coarsePtr || !wantsNow() || frameState !== 'ready') return;
    exploring = true;
    frame.dataset.explore = '1';
    exitBtn.hidden = false;
    hideHint();
    try { map.dragging.enable(); } catch { /* sin arrastre */ }
    document.addEventListener('pointerdown', onOutsideTouch, true);
    window.addEventListener('keydown', onExploreKey, true);
    live.textContent = TEXT.exploring;
    armExploreTimer();
  }
  function exitExplore() {
    if (!exploring) return;
    exploring = false;
    delete frame.dataset.explore;
    exitBtn.hidden = true;
    clearTimeout(exploreTimer); exploreTimer = 0;
    document.removeEventListener('pointerdown', onOutsideTouch, true);
    window.removeEventListener('keydown', onExploreKey, true);
    try { map?.dragging.disable(); } catch { /* sin arrastre */ }
    if (document.activeElement === exitBtn) expandBtn.focus({ preventScroll: true });
  }
  function onOutsideTouch(e) { if (!(e.target instanceof Node) || !frame.contains(e.target)) exitExplore(); }
  function onExploreKey(e) {
    if (e.key !== 'Escape' || e.isComposing) return;
    // Esc sale de la exploración ANTES de que el visor lo entienda como «cerrar» (este listener va en captura sobre window).
    e.preventDefault(); e.stopPropagation(); exitExplore();
  }
  function armExploreTimer() {
    if (!exploring) return;
    clearTimeout(exploreTimer);
    exploreTimer = setTimeout(() => { exploreTimer = 0; exitExplore(); }, exploreMs);
  }
  /** Pista breve y accesible: solo la primera vez que alguien intenta mover el mapa con UN dedo (un arrastre vertical es desplazar el panel). */
  function maybeShowHint() {
    if (hintShown || exploring || !coarsePtr) return;
    hintShown = true;
    try { if (localStorage.getItem(HINT_KEY)) return; localStorage.setItem(HINT_KEY, '1'); } catch { /* sin almacenamiento: una vez por visor */ }
    hint.hidden = false;
    live.textContent = TEXT.hint;
    clearTimeout(hintTimer);
    hintTimer = setTimeout(hideHint, HINT_MS);
  }
  function hideHint() { clearTimeout(hintTimer); hintTimer = 0; hint.hidden = true; }

  function reattachTiles() {
    if (!tileDetached || !map || !tile) return;
    tileDetached = false;
    tile.addTo(map);
  }

  function applyView() {
    if (!map || view.kind !== 'map' || settleTimer) return;
    const { lat, lng } = view.loc;
    if (burst) {
      // Ráfaga de cambios de foto: no se piden teselas hasta que se calme; mientras tanto el mapa no se ve (nunca un punto ajeno).
      burst = false;
      marker?.remove();
      applied = null;
      setFrameState('moving');
      settleTimer = setTimeout(() => { settleTimer = 0; if (wantsNow()) applyView(); }, SETTLE_MS);
      return;
    }
    if (applied && applied.lat === lat && applied.lng === lng) {
      // Mismo punto (varias fotos del mismo lugar): el mapa no se toca.
      if (frameState === 'idle' || frameState === 'moving') settleFrame();
      return;
    }
    commitView(lat, lng);
  }

  /**
   * Estado del marco según lo que las teselas YA hicieron. Leaflet solo avisa (`tileload` / `load`) cuando pide teselas: si la vista
   * no cambió (p. ej. A → B → A dentro de una ráfaga, con el mapa oculto entre medias) no llega ningún aviso nuevo y el marco se
   * quedaría en «Cargando…» hasta el tiempo límite. Aquí se lee el estado real de la capa.
   */
  function settleFrame() {
    if (!map || !tile) return;
    let busy = true;
    try { busy = tile.isLoading(); } catch { /* sin dato: se espera a los avisos */ }
    if (busy) { if (frameState !== 'ready') setFrameState('loading'); armLoadTimer(); return; }
    const loaded = canvas.querySelectorAll('.leaflet-tile-loaded').length;
    if (loaded) {
      tileStats.ok = Math.max(tileStats.ok, loaded);
      setFrameState('ready');
      clearTimeout(loadTimer); loadTimer = 0;
    } else {
      // Nada en curso y nada cargado (teselas caídas o aún sin tamaño): se vuelven a pedir en vez de esperar un aviso que no llegará.
      if (canvas.querySelector('.leaflet-tile')) { try { tile.redraw(); } catch { /* sin redibujar */ } }
      setFrameState('loading');
      armLoadTimer();
    }
  }

  function commitView(lat, lng) {
    const L = window.L;
    const ll = [lat, lng];
    tileStats = { ok: 0, err: 0 };
    if (failure === 'tiles') failure = null;
    if (!marker) marker = L.marker(ll, { icon: pinIcon(L), interactive: false, keyboard: false, riseOnHover: false });
    else marker.setLatLng(ll);
    if (!map.hasLayer(marker)) marker.addTo(map);
    map.setView(ll, INLINE_ZOOM, { animate: false });
    applied = { lat, lng };
    updateRecenter();
    settleFrame();
  }

  /* ── Teselas: carga, error y reintento ── */
  function onTileLoad() {
    tileStats.ok++;
    if (frameState === 'loading') { setFrameState('ready'); clearTimeout(loadTimer); loadTimer = 0; }
  }
  function onTileError() { tileStats.err++; }
  function onTilesDone() {
    if (!map || frameState === 'moving' || frameState === 'idle') return;
    if (tilesVerdict({ ok: tileStats.ok, errors: tileStats.err }) === 'failed') setFailure('tiles');
    else if (frameState === 'loading') { setFrameState('ready'); clearTimeout(loadTimer); loadTimer = 0; }
  }
  function armLoadTimer() {
    clearTimeout(loadTimer);
    loadTimer = setTimeout(() => { loadTimer = 0; if (frameState === 'loading' && wantsNow()) setFailure('tiles'); }, LOAD_TIMEOUT_MS);
  }
  function setFailure(kind) {
    failure = kind;
    clearTimeout(loadTimer); loadTimer = 0;
    setFrameState('error');
    live.textContent = TEXT.failed;
  }
  function retry() {
    live.textContent = '';
    if (leafletFailed) { leafletFailed = false; failure = null; setFrameState('loading'); sync(); return; }
    failure = null;
    tileStats = { ok: 0, err: 0 };
    setFrameState('loading');
    armLoadTimer();
    if (tile && map) { try { tile.redraw(); } catch { /* sin redibujar */ } } else sync();
  }

  /* ── Liberación ── */
  function armRelease() {
    if (releaseTimer || destroyed) return;
    releaseTimer = setTimeout(() => { releaseTimer = 0; if (!wantsNow()) releaseMap(); }, releaseMs);
  }
  function releaseMap() {
    clearTimeout(settleTimer); settleTimer = 0;
    clearTimeout(loadTimer); loadTimer = 0;
    clearTimeout(releaseTimer); releaseTimer = 0;
    ro?.disconnect(); ro = null;
    exitExplore(); hideHint();
    if (map) {
      try { tile?.off(); marker?.off(); map.off(); map.remove(); } catch { /* el mapa ya estaba liberado */ }
    }
    map = null; tile = null; marker = null; applied = null; tileDetached = false;
    recenterBtn.hidden = true;
    tileStats = { ok: 0, err: 0 };
    if (frameState !== 'error' || failure !== 'leaflet') setFrameState('idle');
  }

  /* ── API pública ── */
  function show(item) {
    try {
      if (destroyed) return;
      curItem = item && typeof item === 'object' ? item : null;
      const next = decideView(curItem, { getLocation: getLoc, canEdit: can() });
      const sig = viewSignature(next);
      if (sig === curSig) return;
      const prev = view;
      view = next;
      curSig = sig;

      const moved = next.kind === 'map' && !(prev.kind === 'map' && prev.loc.lat === next.loc.lat && prev.loc.lng === next.loc.lng);
      // La ráfaga se mide entre fotos, no entre puntos: una foto sin coordenadas deja el mapa «fuera de vista» hasta que el observador
      // vuelve a avisar, y juzgando por eso cada foto con punto que viniera detrás pedía sus teselas al instante.
      const t = nowMs();
      const rapid = isBurst(t, lastChangeAt, SETTLE_MS);
      if (next.kind !== 'none' && next.id !== prev.id) lastChangeAt = t;
      if (moved) {
        exitExplore(); hideHint(); recenterBtn.hidden = true; // el mapa de la foto anterior no deja nada pendiente
        // Suspendido o con el mapa ampliado encima no hay nada que amortiguar: al volver se aplica el punto actual sin esperar.
        if (settleTimer) { clearTimeout(settleTimer); settleTimer = 0; burst = true; } else burst = rapid && !suspended && !full;
        if (failure === 'tiles') { failure = null; if (frameState === 'error') setFrameState(map ? 'loading' : 'idle'); }
      }
      renderStatic();
      if (next.kind === 'map') {
        observe();
        // Instancia viva pero que hoy no puede trabajar: el punto anterior se retira YA (no se enseña al volver a la vista).
        if (moved && map && !wantsNow()) { marker?.remove(); applied = null; if (frameState !== 'error') setFrameState('idle'); }
      } else {
        unobserve();
        marker?.remove(); applied = null; burst = false;
        clearTimeout(settleTimer); settleTimer = 0;
        if (frameState === 'moving') setFrameState('idle');
      }
      sync();
      // Otra foto del MISMO punto: el mapa no se vuelve a pedir, pero lo que la persona movió con la foto anterior no se hereda.
      if (next.kind === 'map' && prev.id !== next.id && map && applied && isMoved()) {
        try { map.setView([applied.lat, applied.lng], INLINE_ZOOM, { animate: false }); } catch { /* sin vista */ }
        updateRecenter();
      }
    } catch (e) {
      console.warn('Mapa del visor:', e?.message || e);
    }
  }

  function setSuspended(value) {
    try {
      const v = !!value;
      if (destroyed || v === suspended) return;
      suspended = v;
      if (v) {
        exitExplore(); hideHint();
        clearTimeout(settleTimer); settleTimer = 0;
        if (map) {
          applyInteraction(); // contemplación / Revive: ni arrastre, ni pellizco, ni doble clic mientras tanto
          try { map.stop(); } catch { /* sin detener */ }
          // Teselas a medias: se cancelan (no se piden en contemplación / Revive); al reanudar se vuelven a pedir.
          if (tile?.isLoading?.()) { try { map.removeLayer(tile); tileDetached = true; } catch { /* nada */ } }
        }
        if (map || loading) armRelease();
      } else {
        clearTimeout(releaseTimer); releaseTimer = 0;
        sync();
      }
    } catch (e) {
      console.warn('Mapa del visor:', e?.message || e);
    }
  }

  function runAction(name, makeArgs, el) {
    if (busy || destroyed) return;
    busy = true;
    const hadFocus = !!el && root.contains(document.activeElement);
    root.setAttribute('aria-busy', 'true');
    call(name, ...makeArgs()).finally(() => {
      busy = false;
      if (destroyed) return;
      root.removeAttribute('aria-busy');
      // El anfitrión repinta con show(itemActualizado): si el botón que tenía el foco ya no está, el foco no se pierde.
      if (hadFocus) setTimeout(() => { if (!destroyed) rescueFocus(); }, 80);
    });
  }
  function rescueFocus() {
    const a = document.activeElement;
    if (a && a !== document.body && root.contains(a) && !a.closest('[hidden]')) return;
    if (a && a !== document.body && !root.contains(a) && a.closest?.('dialog')) return; // el foco ya está en otro diálogo
    const target = [mapBtn, addBtn, editBtn].find((b) => !b.hidden && !b.closest('[hidden]'));
    target?.focus({ preventScroll: true });
  }

  /* ── Mapa ampliado (modo consulta) ── */
  function openFull(openerEl) {
    try {
      if (destroyed || full || view.kind !== 'map') return false;
      const item = curItem;
      const v = view;
      const active = document.activeElement;
      const opener = openerEl instanceof HTMLElement ? openerEl : (active instanceof HTMLElement && active !== document.body ? active : expandBtn);
      const f = { dlg: null, opener, item, view: v, map: null, tile: null, marker: null, ro: null, stats: { ok: 0, err: 0 }, timer: 0, closing: false, going: false, status: null };
      const titleId = uid('gm-title');
      const hintId = uid('gm-hint');

      const back = textButton('gm__back', TEXT.back, 'arrowLeft');
      const go = textButton('zg-btn zg-btn--primary gm__go', TEXT.viewMap, 'mapPin');
      go.hidden = !has('viewMap');
      const recenter = h('button', { class: 'gm__recenter', type: 'button', 'aria-label': TEXT.recenter });
      recenter.append(svgOf('locate'));
      const canvasF = h('div', { class: 'gm__canvas' });
      const statusText = h('p', { class: 'gm__status-text' }, TEXT.loading);
      const statusRetry = textButton('zg-btn zg-btn--secondary gm__retry', TEXT.retry, 'rotateCcw');
      statusRetry.hidden = true;
      const status = h('div', { class: 'gm__status', 'data-state': 'loading' }, svgOf('mapPin'), statusText, statusRetry);
      const attrF = h('a', { class: 'gm__attr', href: OSM_COPYRIGHT_URL, target: '_blank', rel: 'noopener noreferrer' }, TEXT.attribution);
      const sr = h('p', { class: 'zg-sr-only' }, a11yText(v).srText);
      const mapEl = h('div', { class: 'gm__map', role: 'region', 'aria-label': TEXT.fullLabel }, status, canvasF, recenter, attrF, sr);
      const heading = h('div', { class: 'gm__heading' },
        h('p', { class: 'gm__kicker' }, TEXT.fullKicker),
        h('h2', { class: 'gm__title', id: titleId }, v.place || TEXT.fullTitleFallback),
        h('p', { class: 'gm__hint', id: hintId }, TEXT.fullHint));
      const bar = h('header', { class: 'gm__bar' }, back, heading);
      const foot = h('footer', { class: 'gm__foot' }, go);
      const dlg = h('dialog', { class: 'gm zg-native', 'aria-labelledby': titleId, 'aria-describedby': hintId, 'data-mode': 'consulta' }, bar, mapEl, foot);
      f.dlg = dlg;
      f.status = { el: status, text: statusText, retry: statusRetry };
      full = f;

      back.addEventListener('click', () => closeFull('ui'));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); closeFull('ui'); });
      dlg.addEventListener('close', () => { if (full === f) closeFull('ui'); }); // cierre nativo inesperado
      dlg.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); closeFull('ui'); return; }
        if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
        const stops = [...dlg.querySelectorAll('a[href], button, [tabindex]')].filter((x) => x.tabIndex >= 0 && !x.disabled && !x.closest('[hidden]') && x.getClientRects().length);
        if (!stops.length) { e.preventDefault(); return; }
        const first = stops[0];
        const last = stops[stops.length - 1];
        const here = document.activeElement;
        if (e.shiftKey && (here === first || !dlg.contains(here))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (here === last || !dlg.contains(here))) { e.preventDefault(); first.focus(); }
      });
      go.addEventListener('click', async () => {
        if (f.going || full !== f) return;
        f.going = true;
        go.setAttribute('aria-busy', 'true');
        await guard.release(); // la entrada de historial se retira ANTES de que el anfitrión cierre el visor (con el diálogo aún a la vista)
        closeFull('pop', { focus: false });
        call('viewMap', f.item, { ...f.view.loc });
      });
      statusRetry.addEventListener('click', () => { f.stats = { ok: 0, err: 0 }; statusRetry.hidden = true; statusText.textContent = TEXT.loading; status.dataset.state = 'loading'; buildFull(f, canvasF, recenter); });
      recenter.addEventListener('click', () => { if (f.map) f.map.setView([f.view.loc.lat, f.view.loc.lng], Math.max(f.map.getZoom(), FULL_ZOOM), { animate: false }); });

      (document.getElementById('zg-modal-root') || document.body).append(dlg);
      try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); }
      guard.open(() => closeFull('pop'));
      back.focus({ preventScroll: true });
      sync(); // el mapa pequeño queda detrás: deja de trabajar
      buildFull(f, canvasF, recenter);
      return true;
    } catch (e) {
      console.warn('Mapa ampliado:', e?.message || e);
      return false;
    }
  }

  function buildFull(f, canvasF, recenter) {
    ensureLeaflet().then((L) => {
      if (full !== f || f.closing) return;
      if (f.map) { try { f.map.remove(); } catch { /* ya liberado */ } f.map = null; }
      const { lat, lng } = f.view.loc;
      const ll = [lat, lng];
      f.map = L.map(canvasF, leafletOptions({ reduced: prefersReducedMotion(), kind: 'full' }));
      L.control.zoom({ position: 'bottomright', zoomInTitle: TEXT.zoomIn, zoomOutTitle: TEXT.zoomOut }).addTo(f.map);
      f.tile = L.tileLayer(TILE_URL, { ...TILE_OPTIONS });
      f.tile.on('tileload', () => {
        f.stats.ok++;
        if (f.status.el.dataset.state !== 'ready') { f.status.el.dataset.state = 'ready'; clearTimeout(f.timer); f.timer = 0; }
      });
      f.tile.on('tileerror', () => { f.stats.err++; });
      f.tile.on('load', () => {
        if (full !== f) return;
        if (tilesVerdict({ ok: f.stats.ok, errors: f.stats.err }) === 'failed') failFull(f);
        else { f.status.el.dataset.state = 'ready'; clearTimeout(f.timer); f.timer = 0; }
      });
      f.tile.addTo(f.map);
      f.marker = L.marker(ll, { icon: pinIcon(L), interactive: false, keyboard: false, draggable: false, riseOnHover: false }).addTo(f.map); // modo consulta: el punto no se arrastra
      f.map.setView(ll, FULL_ZOOM, { animate: false });
      recenter.hidden = false;
      if (typeof ResizeObserver === 'function') {
        f.ro?.disconnect();
        f.ro = new ResizeObserver(() => { if (f.map && canvasF.clientWidth) f.map.invalidateSize({ animate: false }); });
        f.ro.observe(canvasF);
      }
      clearTimeout(f.timer);
      f.timer = setTimeout(() => { f.timer = 0; if (full === f && f.status.el.dataset.state === 'loading') failFull(f); }, LOAD_TIMEOUT_MS);
    }, (e) => {
      if (full !== f || f.closing) return;
      console.warn('Mapa ampliado: no se pudo cargar Leaflet:', e?.message || e);
      failFull(f);
    });
  }

  function failFull(f) {
    f.status.el.dataset.state = 'error';
    f.status.text.textContent = TEXT.failed;
    f.status.retry.hidden = false;
  }

  /**
   * @param {'ui'|'pop'|'destroy'} via  'pop': «Atrás» ya consumió la entrada de historial; 'ui' y 'destroy': hay que retirarla.
   * @returns {Promise<boolean>|undefined} resuelve cuando la entrada de historial ya se retiró
   */
  function closeFull(via, { focus = true } = {}) {
    const f = full;
    if (!f || f.closing) return undefined;
    f.closing = true;
    full = null;
    clearTimeout(f.timer);
    f.ro?.disconnect();
    try { f.tile?.off(); f.map?.off(); f.map?.remove(); } catch { /* el mapa ya estaba liberado */ }
    f.map = null; f.tile = null; f.marker = null;
    try { if (f.dlg.open) f.dlg.close(); } catch { /* ya cerrado */ }
    f.dlg.remove();
    const released = via === 'pop' ? Promise.resolve(false) : guard.release();
    if (focus) {
      const target = f.opener?.isConnected && !f.opener.closest('[hidden]') ? f.opener : (expandBtn.isConnected ? expandBtn : null);
      try { target?.focus({ preventScroll: true }); } catch { /* sin foco */ }
    }
    if (!destroyed) sync(); // el mapa pequeño vuelve a trabajar si está a la vista
    return released;
  }

  function destroy() {
    if (destroyed) return;
    closeFull('destroy', { focus: false });
    destroyed = true;
    clearTimeout(settleTimer); clearTimeout(releaseTimer); clearTimeout(loadTimer);
    settleTimer = releaseTimer = loadTimer = 0;
    try { io?.disconnect(); } catch { /* ya liberado */ }
    io = null;
    ro?.disconnect(); ro = null;
    exitExplore(); hideHint();
    if (map) { try { tile?.off(); marker?.off(); map.off(); map.remove(); } catch { /* ya liberado */ } }
    map = null; tile = null; marker = null; applied = null;
    curItem = null;
    root.replaceChildren();
    root.hidden = true;
    root.remove();
  }

  /** Solo diagnóstico (pruebas): instantánea de lo que hay vivo. */
  function debug() {
    let center = null;
    let zoom = null;
    let markerLatLng = null;
    try { const c = map?.getCenter(); center = c ? [c.lat, c.lng] : null; zoom = map ? map.getZoom() : null; const m = marker?.getLatLng(); markerLatLng = m ? [m.lat, m.lng] : null; } catch { /* sin datos */ }
    return {
      kind: view.kind, id: view.id ?? null, frame: frameState, failure, hasMap: !!map, loading, suspended, near, fullOpen: !!full, destroyed,
      applied: applied ? { ...applied } : null, center, zoom, markerLatLng, markerOnMap: !!(marker && map && map.hasLayer(marker)),
      zoomAnimation: map ? !!map.options.zoomAnimation : null, observing: !!io, timers: { settle: !!settleTimer, release: !!releaseTimer, load: !!loadTimer },
      historyActive: guard.active, popstateListening: guard.listening, tileStats: { ...tileStats },
      interaction: map ? { coarse: coarsePtr, exploring, dragging: !!map.dragging?.enabled(), touchZoom: !!map.touchZoom?.enabled(), doubleClickZoom: !!map.doubleClickZoom?.enabled(), scrollWheelZoom: !!map.scrollWheelZoom?.enabled(), keyboard: !!map.keyboard?.enabled(), minZoom: map.getMinZoom(), maxZoom: map.getMaxZoom() } : null,
      moved: isMoved(), recenterVisible: !recenterBtn.hidden, hintVisible: !hint.hidden, offsetPx: Math.round(offsetPx()),
      full: full ? { state: full.status.el.dataset.state, hasMap: !!full.map, ...full.stats } : null,
    };
  }

  /* ── Eventos de la sección ── */
  expandBtn.addEventListener('click', (e) => { e.stopPropagation(); openFull(expandBtn); });
  recenterBtn.addEventListener('click', (e) => { e.stopPropagation(); recenterNow(); });
  exitBtn.addEventListener('click', (e) => { e.stopPropagation(); exitExplore(); });
  // Ni arrastrar ni pellizcar el mapa son gestos del visor: el inicio del gesto no sube a los manejadores de deslizar foto ni de arrastrar la hoja.
  // Ojo: `touchmove`/`touchend` NO se detienen aquí; Leaflet los escucha en `document` (arrastre de un dedo y pellizco) y dejarían de llegarle.
  for (const type of ['pointerdown', 'mousedown', 'touchstart']) frame.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  // Táctil: un toque en el mapa lo activa para explorar; un arrastre horizontal de un dedo enseña la pista (una sola vez).
  frame.addEventListener('click', (e) => {
    if (!coarsePtr || (e.target instanceof Element && e.target.closest('a, button, .leaflet-control'))) return;
    enterExplore();
  });
  frame.addEventListener('touchstart', (e) => { touch0 = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; if (exploring) armExploreTimer(); }, { passive: true });
  frame.addEventListener('touchmove', (e) => {
    if (!touch0 || exploring || e.touches.length !== 1) return;
    const dx = Math.abs(e.touches[0].clientX - touch0.x);
    const dy = Math.abs(e.touches[0].clientY - touch0.y);
    if (dx > 14 && dx > dy * 1.4) { touch0 = null; maybeShowHint(); }
  }, { passive: true });
  retryBtn.addEventListener('click', (e) => { e.stopPropagation(); retry(); });
  mapBtn.addEventListener('click', () => { if (view.kind === 'map') call('viewMap', curItem, { ...view.loc }); });
  editBtn.addEventListener('click', () => { if (view.kind === 'map' && can()) runAction('editLocation', () => [curItem], editBtn); });
  addBtn.addEventListener('click', () => { if (view.kind === 'prompt' && can()) runAction('addLocation', () => [curItem], addBtn); });

  return { el: root, show, setSuspended, openFull: () => openFull(), destroy, debug };
}
