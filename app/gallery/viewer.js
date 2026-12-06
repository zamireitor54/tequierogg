// Visor de recuerdos 2.0 (Misión 03 / 03.1, docs/gallery-architecture.md §8 y §9.2).
//
// Decisiones de ingeniería
//  · Contenedor: <dialog> modal nativo. Capa superior del navegador (queda por encima de cabecera y navegación sin z-index),
//    fondo inerte, foco atrapado, Esc y restauración del foco gratis, y los diálogos que abra la Vista encima (confirmar,
//    editar, mapa) se apilan bien. Una capa propia con `inert` habría exigido reimplementar todo eso.
//  · Composición (03.1): DOS ZONAS independientes con CSS Grid. Zona fotográfica (`.gw__left`: cabecera propia, foto, miniaturas y
//    controles de Revive) y panel blanco de la historia (`.gw__story`). La cabecera vive DENTRO de la zona fotográfica: contador,
//    foto y miniaturas comparten el mismo centro sin desplazamientos (`left`/`translateX`/márgenes negativos).
//  · La foto SIEMPRE se muestra completa (object-fit: contain, nunca recortada). Cada diapositiva tiene su propio marco
//    con la proporción real de esa foto, de modo que el fundido entre fotos de formas distintas no «salta». Las flechas se anclan
//    al marco real de la foto con CSS (el visor solo publica su proporción en `--vr`).
//  · Fidelidad foto ↔ datos: cada cambio de recuerdo es UN paso síncrono (marcador de la foto + contador + historia +
//    miniatura activa) con un token; las cargas lentas de recuerdos anteriores se descartan al llegar (y se cancelan).
//  · El visor no toca `history`: solo avisa con onChange/onClose (lo gestiona la Vista).
//  · «Revive un recuerdo» reutiliza este mismo visor (misma lista y contexto): un único temporizador, solo precarga la siguiente.
//  · Ubicación: módulo aparte (`viewer-map.js`) cargado con import() dinámico, sin bloquear la foto y solo cuando el panel con
//    el mapa puede verse (escritorio: al abrir; móvil: al expandir la hoja). Si falla, el panel funciona sin mapa.
import { h, prefersReducedMotion } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { store } from './store.js';
import { memoryDate, uploadedAt, authorOf, authorLine, NO_UPLOAD_DATE_TEXT } from './authorship.js';
import { viewSources, thumbSource, applySources, bindImage, measure, ratioFor, markImageFailed, clearImageFailures, derivativeUrl } from './image-service.js';
import { createSheetDrag } from './viewer-sheet-drag.js';

/* ── Constantes ───────────────────────────────────────────────────────────────────────────── */
const REVIVE_MS = 7000;        // 6–8 s por foto
const REVIVE_FADE_MS = 1400;   // fundido lento de opacidad
const NAV_FADE_MS = 200;       // 160–260 ms al navegar a mano
const GLIDE_MS = 180;          // 150–200 ms: la tarjeta centrada crece o se encoge en vez de saltar
const THUMB_REQ = 64;          // tamaño que se pide al servicio de imágenes para la tira
const THUMB_BUFFER = 10;       // miniaturas montadas fuera de la zona visible
const MAX_FAILS_REVIVE = 3;    // fotos seguidas que fallan antes de pausar Revive
const SWIPE_MIN = 48;
const SWIPE_MAX_MS = 700;
const SHEET_DRAG = 28;         // arrastre vertical mínimo para subir/bajar UN escalón de la hoja
const SHEET_FLING = 120;       // arrastre largo: salta directamente al extremo
const WIDE_MQ = '(min-width: 1024px), (orientation: landscape) and (max-height: 520px) and (min-width: 480px)';
const FINE_POINTER_MQ = '(hover: hover) and (pointer: fine)';

/** Estados de la hoja inferior (móvil): COMPACTO (nombre, fecha, lugar) · INTERMEDIO (mensaje, autor, álbum) · EXPANDIDO (todo + mapa + acciones). */
export const SHEET_STATES = Object.freeze(['compact', 'intermediate', 'expanded']);
const SHEET_TOGGLE = Object.freeze({
  compact: { text: 'Ver historia y ubicación', icon: 'chevronUp' },
  intermediate: { text: 'Ver ubicación', icon: 'chevronUp' },
  expanded: { text: 'Ver menos', icon: 'chevronDown' },
});

/* ── Texto y fechas ──────────────────────────────────────────────────────────────────────────
 * Las DOS fechas y el autor salen de authorship.js (módulo puro, mismas reglas que el formulario):
 *  · «Fecha del recuerdo» = solo `date` (sin ella: «Sin fecha asignada»; NUNCA se sustituye por la de subida).
 *  · «Fecha de subida»    = solo `created_at` (sin ella: «No registrada»; nunca se inventa ni se usa `date`).
 *  · Autor = quien lo subió (nunca la sesión abierta); sin dato: «Autor no registrado». */
const NO_MEMORY_DATE_TEXT = 'Sin fecha asignada';
const clean = (v) => (typeof v === 'string' ? v.trim() : '');
/** Fecha del recuerdo en texto largo, o '' si no tiene fecha asignada (se usa para el texto alternativo de la foto). */
const memoryDateText = (item) => memoryDate(item)?.text || '';
/** Fecha de subida en texto largo, o 'No registrada'. */
const uploadDateText = (item) => uploadedAt(item).text || NO_UPLOAD_DATE_TEXT;

const placeOf = (item) => clean(item?.place) || clean(item?.map_location);
const nameOf = (item) => clean(item?.album);
const titleOf = (item) => nameOf(item) || 'Recuerdo sin nombre';

const altOf = (item) => [titleOf(item), placeOf(item), memoryDateText(item)].filter(Boolean).join(', ');
const idOf = (item) => String(item?.id);
const okUrl = (u) => typeof u === 'string' && /^(https?:\/\/|data:image\/|blob:)/i.test(u.trim());

/* ── Decisiones puras (sin DOM): se prueban aparte en tests/unit/gallery-viewer.test.mjs ──── */
/** Posición tras cambiar la lista con el visor abierto: la indicada; si no, la del mismo recuerdo (por id); si ya no está, la cercana. */
export function positionAfterChange(list, prevId, fallbackIndex, explicit) {
  if (!list.length) return 0;
  let i = Number.isInteger(explicit) ? explicit : list.findIndex((it) => idOf(it) === String(prevId));
  if (i < 0) i = Number.isInteger(fallbackIndex) ? fallbackIndex : 0;
  return Math.max(0, Math.min(list.length - 1, i));
}

/** Deslizamiento horizontal: 1 = siguiente, -1 = anterior, 0 = no es un gesto de cambio (corto, lento o más vertical que horizontal). */
export function swipeDirection(dx, dy, ms) {
  if (Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > Math.abs(dy) * 1.4 && ms <= SWIPE_MAX_MS) return dx < 0 ? 1 : -1;
  return 0;
}

/** Siguiente estado al pulsar el botón explícito: compacto → intermedio → expandido → compacto (sin intermedio si no hay mensaje, autor ni álbum). */
export function sheetStep(from, hasDetails = true) {
  if (from === 'compact') return hasDetails ? 'intermediate' : 'expanded';
  if (from === 'intermediate') return 'expanded';
  return 'compact';
}

/**
 * Arrastre vertical de la hoja inferior: devuelve el estado destino o null (movimiento corto, o ya está en el extremo).
 * Un arrastre normal sube/baja UN escalón; uno largo (≥ 120 px) salta al extremo.
 */
export function sheetDragAction(dy, from = 'compact', hasDetails = true) {
  const i = SHEET_STATES.indexOf(from);
  if (i < 0) return null;
  let to = null;
  if (dy <= -SHEET_FLING) to = 'expanded';
  else if (dy <= -SHEET_DRAG) to = SHEET_STATES[Math.min(2, i + 1)];
  else if (dy >= SHEET_FLING) to = 'compact';
  else if (dy >= SHEET_DRAG) to = SHEET_STATES[Math.max(0, i - 1)];
  if (!to) return null;
  if (to === 'intermediate' && !hasDetails) to = dy < 0 ? 'expanded' : 'compact';
  return to === from ? null : to;
}

/** Textos que el visor muestra, expuestos para las pruebas unitarias (no forman parte de la API de la Vista). */
export const textHelpers = Object.freeze({ memoryDateText, uploadDateText, authorLine, authorOf, titleOf, placeOf, altOf, okUrl, NO_MEMORY_DATE_TEXT });

/* ── Módulo del mapa (agente M): carga perezosa; las pruebas pueden sustituir el cargador ──── */
const MAP_SETTLE_MS = 160;                 // espera tras subir la hoja antes de crear el mapa
const defaultMapLoader = () => import('./viewer-map.js');
let mapLoader = defaultMapLoader;
/** Solo para pruebas: reemplaza el import() del módulo de mapa (sin argumentos, restaura el real). */
/* ── Editor del recuerdo (form.js, agente F): carga perezosa, solo al pulsar «Editar» ──────── */
const defaultEditorLoader = () => import('./form.js');
let editorLoader = defaultEditorLoader;
export const __testing = Object.freeze({
  setMapLoader(fn) { mapLoader = typeof fn === 'function' ? fn : defaultMapLoader; },
  /** Solo para pruebas: reemplaza el import() de form.js (sin argumentos, restaura el real). */
  setEditorLoader(fn) { editorLoader = typeof fn === 'function' ? fn : defaultEditorLoader; },
});

/* ── Estado de la sesión del visor (null = cerrado) ─────────────────────────────────────── */
let s = null;

/* ── Pequeños constructores de DOM ──────────────────────────────────────────────────────── */
function svgOf(name) {
  const t = document.createElement('template');
  t.innerHTML = iconSvg(name); // nombres fijos: HTML de confianza
  return t.content.firstElementChild;
}
function iconButton(cls, label, icon) {
  const b = h('button', { class: cls, type: 'button', 'aria-label': label });
  b.append(svgOf(icon));
  return b;
}
function textButton(cls, text, icon) {
  const b = h('button', { class: cls, type: 'button' });
  if (icon) b.append(svgOf(icon));
  b.append(h('span', {}, text));
  return b;
}
function setIcon(button, name) {
  const old = button.querySelector('svg');
  const next = svgOf(name);
  if (old) old.replaceWith(next); else button.prepend(next);
}
function listen(target, type, fn, opts) {
  target.addEventListener(type, fn, opts);
  s.cleanups.push(() => target.removeEventListener(type, fn, opts));
}
function later(fn, ms) {
  const id = setTimeout(() => { s?.timers.delete(id); fn(); }, ms);
  s.timers.add(id);
  return id;
}
function frame(fn) {
  const id = requestAnimationFrame(() => { s?.frames.delete(id); fn(); });
  s.frames.add(id);
  return id;
}
const isAuthed = () => {
  try { return !!store.getState()?.session?.authed; } catch { return false; }
};
const reduced = () => prefersReducedMotion();
const current = (token) => !!s && s.seq === token;
const itemNow = () => s && (s.items.find((it) => idOf(it) === s.shownId) || s.items[s.index]);
function safeCall(fn, ...args) {
  try {
    const out = fn?.(...args);
    if (out && typeof out.then === 'function') out.catch((e) => console.warn('Acción del visor:', e?.message || e));
  } catch (e) { console.warn('Acción del visor:', e?.message || e); }
}
/** Como safeCall, pero devuelve lo que devuelva la acción (el módulo del mapa puede esperar su promesa). */
function callAction(fn, ...args) {
  try {
    const out = fn?.(...args);
    if (out && typeof out.then === 'function') out.catch((e) => console.warn('Acción del visor:', e?.message || e));
    return out;
  } catch (e) { console.warn('Acción del visor:', e?.message || e); return undefined; }
}
const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.02;
const saveData = () => {
  try { const c = navigator.connection; return !!(c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ''))); } catch { return false; }
};

/* ── Carga de la foto completa (con caché mínima de anterior/actual/siguiente) ──────────── */
function loadImg(spec) {
  const img = new Image();
  img.decoding = 'async';
  if (spec.srcset) { img.srcset = spec.srcset; if (spec.sizes) img.sizes = spec.sizes; }
  img.src = spec.src;
  const done = typeof img.decode === 'function' ? img.decode() : new Promise((ok, no) => { img.onload = ok; img.onerror = no; });
  return { img, done: done.then(() => img) };
}

function specsOf(item) {
  let src;
  try { src = viewSources(item); } catch { src = null; }
  if (!src || src.broken) return { specs: [], holder: '' };
  const list = [{ src: src.src, srcset: src.srcset, sizes: viewSizes(src.sizes) }];
  for (const f of src.fallbacks || []) list.push(typeof f === 'string' ? { src: f } : { src: f.src, srcset: f.srcset, sizes: f.sizes });
  const seen = new Set();
  return {
    specs: list.filter((x) => okUrl(x.src) && !seen.has(x.src) && seen.add(x.src)),
    holder: okUrl(src.placeholder) ? src.placeholder : '',
  };
}
const viewSizes = (sizes) => sizes || '(min-width: 1024px) 72vw, 100vw';

function getFull(item) {
  const key = idOf(item);
  const hit = s.cache.get(key);
  if (hit && hit.state !== 'failed' && hit.state !== 'cancelled') return hit;
  const { specs, holder } = specsOf(item);
  const e = { key, state: 'loading', img: null, live: null, holder, cancelled: false };
  e.cancel = () => {
    // Solo se aborta lo que sigue cargando: una foto ya lista puede seguir en pantalla (fundiéndose) y no se toca.
    if (e.state !== 'loading') return;
    e.state = 'cancelled';
    e.cancelled = true;
    if (e.live) { e.live.removeAttribute('srcset'); e.live.removeAttribute('src'); }
  };
  e.promise = (async () => {
    let last = new Error('sin imagen');
    for (let i = 0; i < specs.length; i++) {
      if (e.cancelled) break;
      const { img, done } = loadImg(specs[i]);
      e.live = img;
      try {
        await done;
        if (e.cancelled) break;
        e.img = img;
        e.state = 'ready';
        return img;
      } catch (err) {
        last = err;
        if (!e.cancelled) markImageFailed(specs[i].src, { derived: i < specs.length - 1 });
      }
    }
    e.state = e.cancelled ? 'cancelled' : 'failed';
    throw e.cancelled ? new Error('cancelado') : last;
  })();
  e.promise.catch(() => {}); // nadie espera a las precargas descartadas
  s.cache.set(key, e);
  return e;
}

function pruneCache() {
  const keep = new Set();
  for (const d of [-1, 0, 1]) {
    const it = s.items[s.index + d];
    if (it) keep.add(idOf(it));
  }
  for (const [key, e] of s.cache) if (!keep.has(key)) { e.cancel(); s.cache.delete(key); }
}

function prefetchNeighbors() {
  if (!s || saveData()) return;
  const targets = s.mode === 'revive' ? [s.index + 1] : [s.index + 1, s.index - 1];
  for (const j of targets) {
    const it = s.items[j];
    if (it && !s.cache.has(idOf(it))) getFull(it);
  }
}

/* ── Apertura ───────────────────────────────────────────────────────────────────────────── */
/**
 * @param {object} o
 * @param {object[]} o.items       lista activa (filtros/álbum ya aplicados): el contador usa SU longitud
 * @param {number}   o.index
 * @param {string}   [o.label]     contexto opcional (p. ej. nombre del álbum)
 * @param {{edit?:Function, remove?:Function, openAlbum?:Function, openPlace?:Function, viewMap?:Function, addLocation?:Function, editLocation?:Function}} [o.actions]
 * @param {(item:object, index:number)=>void} [o.onChange]
 * @param {(reason:string)=>void} [o.onClose]
 * @param {(item:object)=>string} [o.titleOf]   nombre del recuerdo (p. ej. `store.titleOf`); vacío → «Recuerdo sin nombre»
 * @param {(item:object)=>(object|string|null)} [o.albumOf]   álbum del recuerdo (p. ej. `store.albumOf`: { id, name, count, legacy }); ver «Título y tarjeta de álbum»
 */
export function openViewer({ items, index = 0, label = '', actions = {}, onChange, onClose, titleOf: titleFn, albumOf: albumFn } = {}) {
  const list = Array.isArray(items) ? items.filter((it) => it && it.id !== undefined && it.id !== null) : [];
  if (!list.length) return;
  // Segunda llamada con el visor abierto: se reemplaza (nunca dos diálogos) y el foco vuelve al elemento original.
  const opener = s ? s.opener : (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  if (s) teardown({ restoreFocus: false });

  const start = Math.max(0, Math.min(list.length - 1, Number.isInteger(index) ? index : 0));
  s = {
    items: list, index: start, shownId: null, shownUrl: null, seq: 0, label: clean(label),
    actions: actions || {}, onChange, onClose, opener,
    titleFn: typeof titleFn === 'function' ? titleFn : null, albumFn: typeof albumFn === 'function' ? albumFn : null,
    mode: 'view', layout: 'wide', sheet: 'compact', hasDetails: false, menuOpen: false, rv: null,
    map: null, mapLoading: false, mapFailed: false, mapSusp: null, mapOk: false, mapTimer: 0, warmed: false,
    edit: null, editLoad: null, noteTimer: 0,
    el: null, dialog: null, cache: new Map(), thumbs: new Map(), slide: null,
    cleanups: [], timers: new Set(), frames: new Set(), unlock: null,
  };
  build();
  const root = document.getElementById('zg-modal-root') || document.body;
  root.append(s.dialog);
  lockScroll();
  s.dialog.showModal();
  bindGlobal();
  applyLayout();
  renderThumbs();
  show(start, { via: 'init', instant: true });
  frame(() => { if (s) centerThumb(s.index, false); });
}

export function isViewerOpen() { return !!s; }

/** ¿Hay una edición abierta dentro del visor? (para que la Vista decida qué hacer con «Atrás» o un cambio de ruta). */
export function isViewerEditing() { return !!s?.edit; }

/** ¿Hay cambios sin guardar (o un guardado en curso) en la edición del visor? Sin edición: false. */
export function hasUnsavedEdits() { const e = s?.edit; return !!(e && (e.dirty || e.busy)); }

/**
 * Antes de salir del visor por una vía que no controla él (p. ej. «Atrás» del navegador): si hay una edición, pregunta si hace falta
 * (cambios sin guardar → pregunta el editor: «¿Salir sin guardar?») y la deja. Resuelve true si ya se puede salir; false si la persona quiso seguir.
 * El visor sigue abierto: cerrarlo es cosa de quien llama. Sin edición resuelve true al instante.
 */
export function confirmLeaveEdit() { return s?.edit ? leaveEdit() : Promise.resolve(true); }

/** Cierre por API (p. ej. «atrás» del navegador): NO llama a onClose. Idempotente. */
export function closeViewer() { teardown({ restoreFocus: true }); }

/** Datos cambiados con el visor abierto (editar/borrar): conserva la posición por id y la coherencia foto ↔ datos. */
export function setViewerItems(items, index) {
  if (!s) return;
  const list = Array.isArray(items) ? items.filter((it) => it && it.id !== undefined && it.id !== null) : [];
  if (!list.length) {
    const cb = s.onClose;
    teardown({ restoreFocus: true });
    safeCall(cb, 'empty');
    return;
  }
  if (s.edit && !list.some((it) => idOf(it) === s.edit.id)) endEdit({ focus: false, render: false, forced: true }); // el recuerdo en edición ya no está
  const prevId = s.shownId ?? idOf(s.items[s.index]);
  const prevUrl = s.shownUrl;
  s.items = list;
  const i = positionAfterChange(list, prevId, s.index, index);
  const shown = s.slide?.img || null;
  for (const [, e] of s.cache) e.cancel();
  s.cache.clear();
  renderThumbs();
  const item = list[i];
  if (shown && idOf(item) === prevId && item.url === prevUrl) {
    // El recuerdo mostrado sigue siendo el mismo (p. ej. se editó el texto o la ubicación): se refrescan los datos sin recargar la foto.
    s.index = i;
    s.cache.set(prevId, { key: prevId, state: 'ready', img: shown, holder: '', cancel() {}, promise: Promise.resolve(shown) });
    renderStory(item, i, { keepScroll: true });
    renderPos();
    markThumb(i, { smooth: false });
    updateNav();
    shown.alt = altFor(item);
    prefetchNeighbors();
  } else {
    show(i, { via: 'items', instant: true });
  }
}

/* ── Construcción ───────────────────────────────────────────────────────────────────────── */
function build() {
  const el = {};
  s.el = el;

  el.close = iconButton('gw__btn gw__close', 'Cerrar el visor', 'x');
  el.exit = iconButton('gw__btn gw__exit', 'Salir del modo contemplación', 'minimize');
  el.exit.hidden = true;

  el.posN = h('span', { class: 'gw__pos-n' });
  el.pos = h('p', { class: 'gw__pos-live', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, h('span', { class: 'zg-sr-only' }, 'Recuerdo '), el.posN);
  el.posLabel = h('p', { class: 'gw__pos-label' });

  el.calm = iconButton('gw__btn gw__calm', 'Modo contemplación (tecla F)', 'maximize');
  el.more = iconButton('gw__btn gw__more', 'Más acciones', 'more');
  el.more.setAttribute('aria-haspopup', 'menu');
  el.more.setAttribute('aria-expanded', 'false');
  el.more.setAttribute('aria-controls', 'gw-menu');
  el.menu = h('div', { class: 'gw__menu', id: 'gw-menu', role: 'menu', 'aria-label': 'Acciones del recuerdo', hidden: true });

  // Cabecera PROPIA de la zona fotográfica: cerrar a la izquierda, contador centrado, controles a la derecha (3 columnas iguales).
  el.bar = h('header', { class: 'gw__bar' },
    h('div', { class: 'gw__bar-side gw__bar-side--start' }, el.close, el.exit),
    h('div', { class: 'gw__pos' }, el.pos, el.posLabel),
    h('div', { class: 'gw__bar-side gw__bar-side--end' }, el.calm, h('div', { class: 'gw__menu-wrap' }, el.more, el.menu)));

  // Foto. Las flechas viven dentro del visor de la foto: su posición sale del MARCO real (CSS) y no de los bordes del escenario.
  el.prev = iconButton('gw__nav gw__nav--prev', 'Recuerdo anterior', 'chevronLeft');
  el.next = iconButton('gw__nav gw__nav--next', 'Recuerdo siguiente', 'chevronRight');
  el.view = h('div', { class: 'gw__view', 'data-frame': 'photo' }, el.prev, el.next);
  el.stage = h('div', { class: 'gw__stage' }, el.view);

  // Tira de miniaturas
  el.track = h('div', { class: 'gw__thumbs-track' });
  el.thumbsScroll = h('div', { class: 'gw__thumbs-scroll', role: 'group', 'aria-label': 'Recuerdos cercanos' }, el.track);
  el.thumbsBox = h('div', { class: 'gw__thumbs' }, el.thumbsScroll);

  // Revive un recuerdo
  el.rvProg = h('div', { class: 'gw__rv-prog', 'aria-hidden': 'true' }, h('span', { class: 'gw__rv-fill' }));
  el.rvPrev = iconButton('gw__rv-btn', 'Recuerdo anterior', 'skipBack');
  el.rvToggle = iconButton('gw__rv-btn gw__rv-btn--main', 'Pausar', 'pause');
  el.rvNext = iconButton('gw__rv-btn', 'Recuerdo siguiente', 'skipForward');
  el.rvExit = textButton('gw__rv-exit', 'Salir', 'x');
  el.rv = h('div', { class: 'gw__rv', role: 'group', 'aria-label': 'Revive un recuerdo', hidden: true },
    el.rvProg, h('div', { class: 'gw__rv-row' }, el.rvPrev, el.rvToggle, el.rvNext, el.rvExit));

  el.left = h('div', { class: 'gw__left' }, el.bar, el.stage, el.thumbsBox, el.rv);

  // Historia del recuerdo (panel blanco en escritorio, hoja inferior de tres estados en móvil)
  el.kicker = h('p', { class: 'gw__kicker' }, 'Nuestro recuerdo');
  el.title = h('h2', { class: 'gw__title' });
  // Dos fechas independientes: la del recuerdo (editable) y la de subida (solo lectura), una al lado de la otra cuando hay sitio.
  el.dateTxt = h('span');
  el.date = h('p', { class: 'gw__meta' }, svgOf('calendar'), el.dateTxt);
  el.dateItem = h('div', { class: 'gw__date gw__date--memory' }, h('span', { class: 'gw__label' }, 'Fecha del recuerdo'), el.date);
  el.uploadTxt = h('span');
  el.upload = h('p', { class: 'gw__meta' }, svgOf('upload'), el.uploadTxt);
  el.uploadItem = h('div', { class: 'gw__date gw__date--upload' }, h('span', { class: 'gw__label' }, 'Fecha de subida'), el.upload);
  el.dates = h('div', { class: 'gw__dates' }, el.dateItem, el.uploadItem);
  el.placeTxt = h('span');
  el.place = h('p', { class: 'gw__meta gw__meta--place' }, svgOf('mapPin'), el.placeTxt);
  el.toggleTxt = h('span', { class: 'gw__toggle-txt' }, SHEET_TOGGLE.compact.text);
  el.toggle = h('button', { class: 'gw__toggle', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'gw-details' }, el.toggleTxt, svgOf(SHEET_TOGGLE.compact.icon));
  el.sep = h('hr', { class: 'gw__sep' });
  el.msg = h('p', { class: 'gw__msg' });
  el.author = h('p', { class: 'gw__author' }, h('span', { class: 'gw__chip' }));
  el.albumName = h('strong');
  el.albumCount = h('span');
  el.albumBtn = textButton('zg-btn zg-btn--secondary gw__album-btn', 'Ver álbum', 'layers');
  el.album = h('div', { class: 'gw__album' }, h('div', { class: 'gw__album-info' }, el.albumName, el.albumCount), el.albumBtn);
  el.details = h('div', { class: 'gw__details', id: 'gw-details' }, el.sep, el.msg, el.author, el.album);
  // Aquí se inserta el componente de ubicación (viewer-map.js) cuando carga; mientras tanto el hueco no ocupa nada.
  el.locSlot = h('div', { class: 'gw__loc-slot', hidden: true });
  // Cabecera de la tarjeta: «NUESTRO RECUERDO» a la izquierda y, a la derecha, «Del lugar» (solo si hay nombre de lugar; es la acción
  // «Ver recuerdos de este lugar», NO «Ver en nuestro mapa», que pertenece a la sección de ubicación) y «Editar» (con sesión). Con poco
  // ancho (consulta de contenedor en CSS) ambos quedan solo con su icono, con el mismo nombre accesible. Ya no hay pie fijo de botones.
  el.editBtn = textButton('zg-btn zg-btn--secondary gw__edit', 'Editar', 'pencil');
  el.editBtn.setAttribute('aria-label', 'Editar recuerdo');
  el.editBtn.title = 'Editar recuerdo';
  el.editBtn.querySelector('span').className = 'gw__edit-txt';
  el.placeBtn = textButton('gw__place-link', 'Del lugar', 'images');
  el.placeBtn.setAttribute('aria-label', 'Ver recuerdos de este lugar');
  el.placeBtn.title = 'Ver recuerdos de este lugar';
  el.placeBtn.querySelector('span').className = 'gw__place-txt';
  // Aviso breve tras guardar (visual, aria-hidden) + región viva propia (el #zg-live global queda inerte bajo un diálogo modal).
  el.savedTxt = h('span');
  el.saved = h('p', { class: 'gw__saved', 'aria-hidden': 'true', hidden: true }, svgOf('check'), el.savedTxt);
  el.live = h('p', { class: 'zg-sr-only gw__live', role: 'status', 'aria-live': 'polite' });
  el.top = h('div', { class: 'gw__top' }, el.kicker, el.saved, h('div', { class: 'gw__top-acts' }, el.placeBtn, el.editBtn));
  el.grab = h('div', { class: 'gw__grab', 'aria-hidden': 'true' });

  // Edición integrada: cabecera + autor y fecha de subida (solo lectura) + campos del editor en la zona con scroll y su pie fijo debajo.
  el.editAuthor = h('p', { class: 'gw__author gw__edit-author', title: 'Quien subió el recuerdo (no se puede cambiar)' }, h('span', { class: 'gw__chip' }));
  el.editUpTxt = h('span');
  el.editInfo = h('div', { class: 'gw__edit-info' }, el.editAuthor,
    h('div', { class: 'gw__date gw__edit-date', title: 'El día en que se guardó en ZAMGE (no se puede cambiar)' },
      h('span', { class: 'gw__label' }, 'Fecha de subida'), h('p', { class: 'gw__meta' }, svgOf('upload'), el.editUpTxt)));
  el.editScroll = h('div', { class: 'gw__edit-scroll' },
    h('h2', { class: 'gw__edit-title' }, 'Editando ', h('em', {}, 'nuestro recuerdo')), el.editInfo);
  el.editFoot = h('div', { class: 'gw__edit-foot' });
  el.editPane = h('div', { class: 'gw__edit-pane', hidden: true }, el.editScroll, el.editFoot);
  el.scroll = h('div', { class: 'gw__story-scroll', tabindex: '0' },
    h('div', { class: 'gw__story-main' },
      h('div', { class: 'gw__story-text' }, el.top, el.title, h('div', { class: 'gw__metas' }, el.dates, el.place)), el.toggle),
    el.details, el.locSlot);
  el.story = h('aside', { class: 'gw__story', 'aria-label': 'Historia del recuerdo' }, el.grab, el.scroll, el.editPane, el.live);

  el.dialog = h('dialog', {
    class: 'gw zg-native', 'aria-label': s.label ? `Visor de recuerdos: ${s.label}` : 'Visor de recuerdos', tabindex: '-1',
    'data-mode': 'view', 'data-layout': 'wide', 'data-sheet': 'compact',
  }, h('div', { class: 'gw__body' }, el.left, el.story));
  el.posLabel.textContent = s.label;
  el.posLabel.hidden = !s.label;
  s.dialog = el.dialog;
  el.dialog.style.setProperty('--gw-revive-ms', `${REVIVE_MS}ms`);

  wireEvents();
}

function wireEvents() {
  const el = s.el;
  const d = s.dialog;

  el.close.addEventListener('click', () => closeByUi());
  el.exit.addEventListener('click', () => setMode('view'));
  el.calm.addEventListener('click', () => setMode('calm'));
  el.prev.addEventListener('click', () => go(-1));
  el.next.addEventListener('click', () => go(1));
  el.more.addEventListener('click', () => (s.menuOpen ? closeMenu({ focus: true }) : openMenu()));
  el.toggle.addEventListener('click', () => setSheet(sheetStep(s.sheet, s.hasDetails)));
  el.editBtn.addEventListener('click', () => runAction('edit'));
  el.placeBtn.addEventListener('click', () => runAction('place'));
  el.albumBtn.addEventListener('click', () => runAction('album'));
  el.rvPrev.addEventListener('click', () => go(-1));
  el.rvNext.addEventListener('click', () => go(1));
  el.rvToggle.addEventListener('click', () => reviveToggle());
  el.rvExit.addEventListener('click', () => setMode('view'));
  el.menu.addEventListener('click', (e) => {
    const item = e.target instanceof Element ? e.target.closest('[data-act]') : null;
    if (item) runAction(item.dataset.act);
  });
  el.track.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('.gw__th') : null;
    if (b) navigate(Number(b.dataset.i), { via: 'thumb' });
  });
  el.thumbsScroll.addEventListener('scroll', () => {
    if (s.thumbFrame) return;
    s.thumbFrame = frame(() => { if (s) { s.thumbFrame = 0; renderWindow(); } });
  }, { passive: true });

  // Esc llega como «cancel» (p. ej. botón atrás de Android con un diálogo abierto): se gestiona por capas.
  // Excepción: Chrome agrupa los «close watchers» creados sin gesto del usuario entre medias (visor abierto por enlace directo y otro
  // diálogo abierto por código): un solo Esc los cierra a TODOS, el de encima primero. Si otro diálogo acaba de cancelarse en esa misma
  // petición, el Esc era para él y el visor se queda abierto.
  d.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (s && s.otherCancelAt && e.timeStamp - s.otherCancelAt < 80) return;
    onEscape();
  });
  // Cierre nativo inesperado (no debería ocurrir): se trata como cierre por interfaz.
  d.addEventListener('close', () => { if (s && s.dialog === d) closeNow(); });

  // Clic en el fondo oscuro, fuera de la foto y de los controles (solo con puntero fino: en táctil un toque suelto no debe cerrar
  // el visor por accidente).
  el.left.addEventListener('click', (e) => {
    if (!s || s.mode !== 'view' || !window.matchMedia?.(FINE_POINTER_MQ).matches) return; // s es null si este mismo clic ya cerró el visor (la X)
    const hit = e.target;
    if (!(hit instanceof Element) || hit.closest('.gw__pic, button, .gw__bar, .gw__thumbs-scroll, .gw__rv')) return;
    closeByUi();
  });
  // Si se hace clic en una zona sin foco, el foco queda en el diálogo (así las flechas del teclado siguen funcionando).
  d.addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && !e.target.closest('button, a, input, [tabindex]')) d.focus({ preventScroll: true });
  });

  bindSwipe(el.view);
  bindSheetDrag(el.story);
}

/* ── Escucha global (se libera en teardown) ─────────────────────────────────────────────── */
function bindGlobal() {
  listen(document, 'keydown', onKey, true);
  listen(document, 'visibilitychange', () => { if (document.hidden) reviveSuspend('hidden'); syncMap(); });
  listen(document, 'fullscreenchange', () => { if (s?.menuOpen) buildMenu(); });
  listen(document, 'pointerdown', (e) => {
    if (s?.menuOpen && e.target instanceof Element && !e.target.closest('.gw__menu-wrap')) closeMenu({});
  }, true);
  // Otros diálogos cancelándose (Esc): ver el manejador de «cancel» del visor (agrupación de close watchers).
  listen(document, 'cancel', (e) => { if (s && e.target !== s.dialog) s.otherCancelAt = e.timeStamp; }, true);
  const mq = window.matchMedia(WIDE_MQ);
  listen(mq, 'change', () => applyLayout());
  // UN solo observador compartido (tira de miniaturas). El marco de la foto y las flechas se resuelven con CSS, sin medir en JS.
  const ro = new ResizeObserver(() => { if (s) { renderWindow(); centerThumb(s.index, false); } });
  ro.observe(s.el.thumbsScroll);
  s.cleanups.push(() => ro.disconnect());
  const off = store.subscribe?.((state, changed) => {
    if (!s) return;
    const sessionChanged = !changed || typeof changed.has !== 'function' || changed.has('session');
    if (changed && typeof changed.has === 'function' && !['session', 'items', 'albums', 'capabilities'].some((k) => changed.has(k))) return;
    const it = itemNow();
    if (!it) return;
    // Los datos del recuerdo mostrado los refresca setViewerItems (con el ítem ya editado): aquí no se toca el mapa con un ítem
    // posiblemente anterior; solo cambian los permisos (botones de escritura) cuando cambia la sesión.
    renderStory(it, s.index, { keepScroll: true, map: false });
    if (sessionChanged) mapShow(it);
  });
  if (typeof off === 'function') s.cleanups.push(off);
}

function applyLayout() {
  const wide = window.matchMedia(WIDE_MQ).matches;
  s.sheetDrag?.cancel();                                       // un arrastre a medias no sobrevive a un cambio de maquetación (giro de pantalla)
  s.layout = wide ? 'wide' : 'sheet';
  s.dialog.dataset.layout = s.layout;
  if (wide) setSheet('compact');
  syncMap();
  frame(() => { if (s) { renderWindow(); centerThumb(s.index, false); } });
}

function lockScroll() {
  const root = document.documentElement;
  if (root.classList.contains('gw-lock')) return;
  // La página deja de desplazarse (overflow:hidden en <html>) y el ancho de la barra que desaparece se compensa con
  // padding: el contenido de atrás no se mueve y el visor cubre el ancho completo (sin franja clara junto al borde).
  const bar = window.innerWidth - root.clientWidth;
  if (bar > 0) root.style.setProperty('--gw-sbw', `${bar}px`);
  root.classList.add('gw-lock');
  s.unlock = () => { root.classList.remove('gw-lock'); root.style.removeProperty('--gw-sbw'); };
}

/* ── Cierre ─────────────────────────────────────────────────────────────────────────────── */
/** Cierre por interfaz (X, fondo, Esc): con una edición abierta primero se resuelve (cambios sin guardar → se pregunta). */
function closeByUi() {
  if (!s) return;
  const sess = s;
  if (sess.edit) {
    askLeave(sess.edit).then((ok) => { if (ok && s === sess) closeNow(); });
    return;
  }
  closeNow();
}

function closeNow() {
  if (!s) return;
  const cb = s.onClose;
  teardown({ restoreFocus: true });
  safeCall(cb, 'ui');
}

function teardown({ restoreFocus }) {
  const cur = s;
  if (!cur) return;
  s = null; // los manejadores que se disparen durante el cierre ya no ven sesión
  cur.timers.forEach(clearTimeout);
  cur.frames.forEach(cancelAnimationFrame);
  if (cur.rv?.timer) clearTimeout(cur.rv.timer);
  for (const [, e] of cur.cache) e.cancel();
  cur.cache.clear();
  for (const off of cur.cleanups) { try { off(); } catch { /* ya liberado */ } }
  if (cur.edit) {
    for (const off of cur.edit.cleanups.splice(0)) { try { off(); } catch { /* ya liberado */ } }
    retireEditor(cur.edit.ed);
    cur.edit = null;
  }
  try { cur.map?.destroy?.(); } catch { /* el mapa ya estaba liberado */ }
  cur.map = null;
  try { if (document.fullscreenElement === cur.dialog) document.exitFullscreen(); } catch { /* sin pantalla completa */ }
  const d = cur.dialog;
  d.querySelectorAll('img').forEach((img) => { img.removeAttribute('srcset'); img.removeAttribute('src'); });
  try { if (d.open) d.close(); } catch { /* ya cerrado */ }
  d.remove();
  cur.unlock?.();
  const opener = cur.opener;
  if (restoreFocus && opener && opener.isConnected) {
    try { opener.focus({ preventScroll: true }); } catch { /* sin foco */ }
  }
}

/* ── Navegación y fidelidad foto ↔ datos ────────────────────────────────────────────────── */
function go(delta) {
  if (!s) return;
  const n = s.index + delta;
  if (n < 0 || n >= s.items.length) return;
  navigate(n, { via: 'nav', waitFull: s.mode === 'revive' });
}

/** Cambio de recuerdo pedido por la persona (flechas, miniaturas): con una edición abierta primero se resuelve (cambios → se pregunta). */
function navigate(i, opts) {
  if (!s) return;
  if (s.edit) {
    const sess = s;
    leaveEdit().then((ok) => { if (ok && s === sess) show(i, opts); });
    return;
  }
  cancelEditLoad();
  show(i, opts);
}

function show(i, { via = 'nav', waitFull = false, instant = false } = {}) {
  if (!s) return;
  i = Math.max(0, Math.min(s.items.length - 1, i));
  const item = s.items[i];
  if (via !== 'init' && via !== 'items' && i === s.index && s.shownId === idOf(item)) return;
  const token = ++s.seq;
  s.index = i;
  const e = getFull(item);
  pruneCache();

  if (waitFull) {
    // Revive: el fundido solo empieza cuando la foto entrante ya está decodificada (nunca un marcador a medias).
    e.promise.then((img) => {
      if (!current(token)) return;
      commit(i, token, img, { via, instant });
      afterShown(token);
    }, () => {
      if (current(token)) reviveFailed(i);
    });
    return;
  }
  commit(i, token, e.state === 'ready' ? e.img : null, { via, instant });
  if (e.state === 'ready') { afterShown(token); return; }
  loadInto(token, item, e);
}

function loadInto(token, item, e) {
  e.promise.then((img) => {
    if (!current(token) || !s.slide || s.slide.token !== token) return;
    reveal(s.slide, img, item);
    afterShown(token);
  }, () => {
    if (!current(token) || !s.slide || s.slide.token !== token) return;
    showMissing(s.slide, item, token);
    afterShown(token, true);
  });
}

/** Un solo paso síncrono: la foto (o su marcador), el contador, la historia y la miniatura cambian juntos. */
function commit(i, token, fullImg, { via, instant }) {
  const item = s.items[i];
  const changed = s.shownId !== idOf(item);
  s.shownId = idOf(item);
  s.shownUrl = item.url;
  // Otro recuerdo por decisión de los datos o de la Vista (la navegación del usuario ya resolvió la edición antes): ya no corresponde.
  if (s.edit && s.edit.id !== s.shownId) endEdit({ focus: false, render: false, forced: true });
  cancelEditLoad();
  const glideFrom = via === 'init' ? 0 : storyHeight();
  renderStory(item, i, { keepScroll: false });
  glideStory(glideFrom);
  renderPos();
  updateNav();
  markThumb(i, { smooth: !instant && !reduced() });
  mountSlide(item, token, fullImg, { instant, revive: s.mode === 'revive' });
  if (via !== 'init' && (via !== 'items' || changed)) safeCall(s.onChange, item, i);
}

function afterShown(token, failed = false) {
  if (!current(token)) return;
  if (!failed) prefetchNeighbors();
  // La primera foto (o su aviso de error) ya está a la vista: ahora sí puede cargarse el mapa, sin competir con ella.
  if (!s.mapOk) { s.mapOk = true; syncMap(); }
  if (s.mode === 'revive' && s.rv) { s.rv.failures = failed ? s.rv.failures : 0; if (s.rv.playing) reviveArm(); }
}

/* ── Diapositivas (una por recuerdo mostrado; como mucho la actual y la que se va) ─────── */
function mountSlide(item, token, fullImg, { instant, revive }) {
  const view = s.el.view;
  const fade = instant || reduced() ? 0 : revive ? REVIVE_FADE_MS : NAV_FADE_MS;
  const ratio = ratioFor(item);

  const pic = h('div', { class: 'gw__pic', 'data-state': fullImg ? 'ready' : 'loading' });
  pic.style.setProperty('--r', String(ratio));
  const slide = h('div', { class: 'gw__slide', 'data-id': idOf(item) }, pic);
  slide.style.setProperty('--gw-fade', `${fade}ms`);
  const rec = { token, el: slide, pic, img: null, holder: null, id: idOf(item) };

  // Las diapositivas anteriores se van (fundido o corte); solo se conservan las dos últimas que se van.
  const old = [...view.querySelectorAll('.gw__slide')];
  old.forEach((o) => {
    if (o.classList.contains('is-leaving')) { if (!fade || old.filter((x) => x.classList.contains('is-leaving')).length > 1) o.remove(); return; }
    o.classList.add('is-leaving');
    o.setAttribute('aria-hidden', 'true');
    o.inert = true;
    if (!fade) o.remove(); else later(() => o.remove(), fade + 80);
  });

  if (fullImg) attach(rec, fullImg, item);
  else {
    const holder = getFull(item).holder;
    if (holder) {
      const ph = h('img', { class: 'gw__ph', alt: '', decoding: 'async', draggable: 'false', 'aria-hidden': 'true' });
      ph.addEventListener('error', () => ph.remove());
      ph.src = holder;
      pic.append(ph);
      rec.holder = ph;
    }
  }
  s.slide = rec;
  syncFrame(rec);
  // Las diapositivas van ANTES de las flechas: el orden del DOM (y del tabulador) no cambia.
  if (fade) {
    slide.classList.add('is-entering');
    view.insertBefore(slide, s.el.prev);
    frame(() => frame(() => slide.classList.remove('is-entering')));
  } else {
    view.insertBefore(slide, s.el.prev);
  }
}

/** Publica en el visor la proporción real del marco vigente (las flechas se anclan a él con CSS) y si es el aviso de error. */
function syncFrame(rec) {
  if (!s || s.slide !== rec) return;
  const r = parseFloat(rec.pic.style.getPropertyValue('--r'));
  if (r > 0) s.el.view.style.setProperty('--vr', String(r));
  s.el.view.dataset.frame = rec.pic.dataset.state === 'error' ? 'error' : 'photo';
}

function attach(rec, img, item, { fresh = false } = {}) {
  const node = img.isConnected ? img.cloneNode(false) : img;
  node.className = fresh ? 'gw__img is-fresh' : 'gw__img';
  node.alt = altFor(item);
  node.draggable = false;
  node.removeAttribute('width');
  node.removeAttribute('height');
  rec.pic.append(node);
  rec.img = node;
  rec.pic.dataset.state = 'ready';
  try {
    const m = measure(item, node);
    if (m && m.ratio) rec.pic.style.setProperty('--r', String(m.ratio));
  } catch { /* sin medida: se queda la proporción provisional */ }
  syncFrame(rec);
}

/** La foto completa ya está lista: aparece sobre el marcador con un fundido corto y el marcador se retira. */
function reveal(rec, img, item) {
  const fade = reduced() ? 0 : NAV_FADE_MS;
  attach(rec, img, item, { fresh: !!fade });
  if (!fade) { rec.holder?.remove(); return; }
  frame(() => frame(() => rec.img?.classList.remove('is-fresh')));
  later(() => rec.holder?.remove(), fade + 80);
}

/** «Imagen no disponible»: superficie lavanda con aviso; el recuerdo sigue en la lista y su información es accesible. */
function showMissing(rec, item, token) {
  rec.holder?.remove();
  rec.pic.dataset.state = 'error';
  syncFrame(rec);
  const retry = textButton('zg-btn zg-btn--secondary gw__retry', 'Intentar de nuevo', 'rotateCcw');
  retry.addEventListener('click', () => {
    if (!current(token) || s.slide?.token !== token) return;
    clearImageFailures([item.url, derivativeUrl(item.url, 'display'), derivativeUrl(item.url, 'thumb')].filter(Boolean));
    s.cache.delete(idOf(item));
    rec.pic.dataset.state = 'loading';
    syncFrame(rec);
    rec.pic.querySelector('.gw__missing')?.remove();
    loadInto(token, item, getFull(item));
  });
  rec.pic.append(h('div', { class: 'gw__missing', role: 'group', 'aria-label': 'Imagen no disponible' },
    svgOf('imageOff'),
    h('p', { class: 'gw__missing-title' }, 'Esta foto no está disponible'),
    h('p', { class: 'gw__missing-text' }, 'El recuerdo sigue aquí: puedes leer su historia.'),
    retry));
}

/* ── Historia, contador y estado de los controles ───────────────────────────────────────── */
function albumCount(item) {
  const name = nameOf(item);
  if (!name) return 0;
  let pool = s.items;
  try {
    const all = store.getState()?.items;
    if (Array.isArray(all) && all.some((it) => idOf(it) === idOf(item))) pool = all;
  } catch { /* sin almacén: se cuenta en la lista recibida */ }
  let n = 0;
  for (const it of pool) if (nameOf(it) === name) n++;
  return n;
}

/**
 * Título y tarjeta de álbum SALEN DE DOS FUNCIONES INYECTABLES (opciones `titleOf` y `albumOf` de openViewer), no de `item.album`:
 *  · titleOf(item) → string: el NOMBRE del recuerdo. Si devuelve vacío (o falla) el visor dice «Recuerdo sin nombre»: NUNCA usa el álbum de respaldo.
 *  · albumOf(item) → Album | { name, count } | string | null: el álbum al que pertenece.
 *      – Album del almacén (`store.albumOf`): { id, name, count, legacy, … }. Con `legacy:false` (álbumes independientes) la tarjeta sale
 *        SIEMPRE que la foto pertenezca a un álbum, aunque tenga una sola foto («1 foto», sin botón «Ver álbum» si no hay más que ver);
 *        con 2 o más, «Ver álbum» abre el álbum POR ID (`actions.openAlbum(id)`).
 *      – `legacy:true`, `{ name, count }` sin `legacy` o un texto (cuenta los recuerdos de la lista con ese nombre): criterio de siempre,
 *        solo hay tarjeta con más de una foto y `openAlbum` recibe el NOMBRE.
 *      – null: no se inventa nada (ni tarjeta ni agrupación). El subtítulo de la barra es SIEMPRE el `label` que pasa el anfitrión (contexto: «Un día como hoy», lugar, mes, álbum abierto…); el álbum de la foto vive en su tarjeta.
 * Sin funciones se comporta como hasta ahora (la columna `album` hace de nombre y de álbum) para no romper a la Vista actual.
 */
function nameFor(item) {
  if (!s?.titleFn) return nameOf(item);
  try { return clean(s.titleFn(item)); } catch { return ''; }
}
const titleFor = (item) => nameFor(item) || 'Recuerdo sin nombre';
const altFor = (item) => [titleFor(item), placeOf(item), memoryDateText(item)].filter(Boolean).join(', ');
/** → { id, name, count, independent, ref } | null. `ref` es lo que recibe `openAlbum`: el id (independiente) o el nombre (antiguo). */
function albumFor(item) {
  if (!s?.albumFn) {
    const name = nameOf(item);
    return name ? { id: null, name, count: albumCount(item), independent: false, ref: name } : null;
  }
  let a;
  try { a = s.albumFn(item); } catch { a = null; }
  if (typeof a === 'string') {
    const name = clean(a);
    if (!name) return null;
    let n = 0;
    for (const it of s.items) { try { const o = s.albumFn(it); if (clean(typeof o === 'string' ? o : o?.name) === name) n++; } catch { /* se ignora */ } }
    return { id: null, name, count: Math.max(1, n), independent: false, ref: name };
  }
  const name = clean(a?.name);
  if (!name) return null;
  const n = Math.floor(Number(a.count));
  const independent = a.legacy === false;
  const id = a.id !== undefined && a.id !== null && a.id !== '' ? a.id : null;
  return { id, name, count: Number.isFinite(n) && n > 0 ? n : 1, independent, ref: independent && id !== null ? id : name };
}
/** ¿Se pinta la tarjeta de álbum? Independiente: siempre que haya álbum. Antiguo: solo con más de una foto. */
const albumShown = (alb) => !!alb && (alb.independent || alb.count > 1);
/** ¿Hay algo más que ver en el álbum (botón «Ver álbum» y entrada del menú)? */
const albumBrowsable = (alb) => !!alb && alb.count > 1;
const photosText = (n) => `${n} ${n === 1 ? 'foto' : 'fotos'}`;
/** Etiqueta del autor (consulta y edición): «Lo subió <b>nombre</b> ♡» en rosa, o «Autor no registrado» discreto (texto plano, sin corazón). */
function paintAuthor(p, item) {
  const { name } = authorOf(item);
  p.classList.toggle('is-unknown', !name);
  p.firstElementChild.replaceChildren(...(name
    ? [h('span', { class: 'gw__lead' }, 'Lo subió '), h('strong', {}, name), ' ', h('span', { class: 'gw__heart', 'aria-hidden': 'true' }, '♡')]
    : [authorLine(item).text]));
}

function renderStory(item, i, { keepScroll, map = true }) {
  const e = s.el;
  const name = nameFor(item);
  e.title.textContent = name || 'Recuerdo sin nombre';
  e.title.classList.toggle('is-unnamed', !name);
  // Dos fechas independientes (authorship.js): sin fecha asignada se dice, no se oculta ni se sustituye por la de subida.
  const memoryText = memoryDateText(item);
  e.dateItem.classList.toggle('is-empty', !memoryText);
  e.dateTxt.textContent = memoryText || NO_MEMORY_DATE_TEXT;
  const upText = uploadDateText(item);
  e.uploadItem.classList.toggle('is-empty', upText === NO_UPLOAD_DATE_TEXT);
  e.uploadTxt.textContent = upText;
  const place = placeOf(item);
  e.place.hidden = !place;
  e.placeTxt.textContent = place;
  // Se conservan saltos de línea y emojis; solo se recortan los saltos sobrantes al principio y al final.
  const msg = typeof item.caption === 'string' ? item.caption.replace(/^\s*\n/, '').replace(/\s+$/, '') : '';
  e.msg.textContent = msg;
  e.msg.hidden = !msg.trim();
  // Autor real del registro; si no hay datos históricos, un aviso discreto (nunca se deduce ni se usa al usuario con sesión).
  paintAuthor(e.author, item);
  const alb = albumFor(item);
  const showAlbum = albumShown(alb);
  e.album.hidden = !showAlbum;
  e.album.classList.toggle('is-solo', showAlbum && !albumBrowsable(alb));
  if (showAlbum) {
    e.albumName.textContent = alb.name;
    e.albumCount.textContent = photosText(alb.count);
    e.albumBtn.hidden = !albumBrowsable(alb);
  }
  s.hasDetails = true; // siempre hay autor (o «Autor no registrado»)
  e.sep.hidden = false;
  e.details.hidden = !s.hasDetails;
  const authed = isAuthed();
  e.editBtn.hidden = !authed;
  e.placeBtn.hidden = !place;
  e.top.classList.toggle('has-acts', authed || !!place);
  e.more.hidden = false;
  if (!keepScroll) e.scroll.scrollTop = 0;
  if (s.menuOpen) closeMenu({});
  if (map) mapShow(item);
}

function renderPos() {
  const n = s.items.length;
  s.el.posN.textContent = `${s.index + 1} de ${n}`;
}

function updateNav() {
  const e = s.el;
  const n = s.items.length;
  const first = s.index <= 0;
  const last = s.index >= n - 1;
  const active = document.activeElement;
  for (const [b, off] of [[e.prev, first], [e.next, last], [e.rvPrev, first], [e.rvNext, last]]) {
    b.disabled = off;
    b.hidden = n < 2 && (b === e.prev || b === e.next);
  }
  e.thumbsBox.hidden = n < 2;
  if (active instanceof HTMLButtonElement && active.disabled && s.dialog.contains(active)) {
    const alt = active === e.prev || active === e.rvPrev ? (e.next.disabled ? null : e.next) : (e.prev.disabled ? null : e.prev);
    (alt && !alt.hidden ? alt : s.dialog).focus({ preventScroll: true });
  }
}

/* ── Ubicación (módulo viewer-map.js del agente M) ──────────────────────────────────────── */
/** ¿Puede verse el bloque de ubicación? Escritorio: con el panel a la vista. Móvil: solo con la hoja EXPANDIDA. */
function mapWanted() {
  return s.mode === 'view' && !s.edit && !document.hidden && (s.layout === 'wide' || s.sheet === 'expanded');
}

function mapActions(sess) {
  const act = sess.actions;
  const writes = (fn) => (item) => (isAuthed() ? callAction(fn, item) : undefined); // nunca se invoca una escritura sin sesión
  return {
    viewMap: (item, loc) => callAction(act.viewMap, item, loc),
    // `viewPlace` NO se pasa a propósito: el panel ya trae «Ver recuerdos de este lugar» (acciones) y el componente de ubicación
    // lo repetiría justo encima (solo lo muestra si recibe esta acción). Una sola etiqueta, una sola acción.
    addLocation: (item) => writes(act.addLocation)(item),
    editLocation: (item) => writes(act.editLocation)(item),
  };
}

function loadMap() {
  const sess = s;
  if (!sess || sess.map || sess.mapLoading || sess.mapFailed) return;
  sess.mapLoading = true;
  let loading;
  loading = mapModule(sess);
  loading.then((mod) => {
    if (s !== sess) return; // el visor se cerró (o se reemplazó) mientras cargaba: no se crea nada
    const ctrl = mod?.createViewerMap?.({ canEdit: isAuthed, actions: mapActions(sess) });
    if (!ctrl || !ctrl.el) throw new Error('módulo de ubicación incompleto');
    sess.map = ctrl;
    sess.mapLoading = false;
    sess.mapSusp = null;
    sess.el.locSlot.append(ctrl.el);
    sess.el.locSlot.hidden = false;
    mapShow(itemNow());
    syncMap();
  }).catch((e) => {
    if (s !== sess) return;
    sess.mapLoading = false;
    sess.mapFailed = true; // sin reintentos en bucle: el panel sigue funcionando sin mapa
    console.debug('Ubicación del visor no disponible:', e?.message || e);
  });
}

/** Un recuerdo con coordenadas o con nombre de lugar: el mapa de la hoja tendrá algo que enseñar. */
const hasPlaceInfo = (it) => !!it && ((Number.isFinite(Number(it.map_lat)) && Number.isFinite(Number(it.map_lng))) || !!String(it.map_location || it.place || '').trim());

/**
 * El mapa NO se crea a mitad del gesto: al subir la hoja se espera a que se asiente y el hilo principal quede libre (crear el módulo, Leaflet y
 * sus ~170 nodos justo mientras el dedo arrastra era el tirón que se notaba al subir la hoja).
 */
function scheduleMapLoad() {
  const sess = s;
  if (!sess || sess.map || sess.mapLoading || sess.mapFailed || sess.mapTimer) return;
  sess.mapTimer = setTimeout(() => { sess.mapTimer = 0; if (s === sess && mapWanted()) loadMap(); }, sess.layout === 'wide' ? 0 : MAP_SETTLE_MS);
}

/** El módulo del mapa de la sesión: una sola llamada al cargador aunque lo pidan la precarga y la creación. */
function mapModule(sess) {
  if (!sess.mapMod) { try { sess.mapMod = Promise.resolve(mapLoader()); } catch (e) { sess.mapMod = Promise.reject(e); } }
  return sess.mapMod;
}

/**
 * En cuanto el dedo empieza a subir la hoja (señal clara de que puede llegar a «expandido») se descarga, sin crear nada, el módulo del mapa y Leaflet:
 * la hoja sube mientras tanto y el mapa no espera a la red al asentarse. Abrir la foto o quedarse en compacto/intermedio no descarga nada.
 */
function warmMap() {
  const sess = s;
  if (!sess || sess.warmed || sess.layout !== 'sheet' || sess.map || !hasPlaceInfo(itemNow())) return;
  sess.warmed = true;
  const run = () => {
    if (s !== sess) return;
    mapModule(sess).then((mod) => mod?.preloadLeaflet?.()).catch(() => {});
  };
  (window.requestIdleCallback ? (f) => window.requestIdleCallback(f, { timeout: 1200 }) : (f) => setTimeout(f, 300))(run);
}

/** ¿Está activa la exploración táctil del mapa (arrastre/zoom habilitados)? Solo lectura del diagnóstico del componente. */
function mapExploring() {
  try { return !!s?.map?.debug?.()?.interaction?.exploring; } catch { return false; }
}

function mapShow(item) {
  if (!s?.map) return;
  try { s.map.show(item || null); } catch { /* el componente nunca debe romper la historia */ }
}

/** Carga el módulo cuando hace falta y suspende/reanuda el mapa según lo que se vea (contemplación, Revive, hoja, pestaña oculta). */
function syncMap() {
  if (!s) return;
  const want = mapWanted();
  if (want && s.mapOk && !s.map) scheduleMapLoad();
  if (!s.map) return;
  const suspended = !want;
  if (s.mapSusp === suspended) return;
  s.mapSusp = suspended;
  try { s.map.setSuspended(suspended); } catch { /* sin suspensión: el componente se encarga */ }
}

/* ── Miniaturas (ventana deslizante: solo se montan las cercanas a la zona visible) ────── */
function thumbMetrics() {
  const cs = getComputedStyle(s.dialog);
  const size = parseFloat(cs.getPropertyValue('--gw-th')) || 48;
  const gap = parseFloat(cs.getPropertyValue('--gw-th-gap')) || 6;
  return { size, gap, step: size + gap };
}

function renderThumbs() {
  s.thumbs.clear();
  s.el.track.replaceChildren();
  s.el.track.style.setProperty('--n', String(s.items.length));
  renderWindow();
}

function renderWindow() {
  if (!s) return;
  const sc = s.el.thumbsScroll;
  const w = sc.clientWidth;
  if (!w || s.items.length < 2) return;
  const { step } = thumbMetrics();
  const n = s.items.length;
  const centre = sc.scrollLeft / step;
  const half = w / step / 2;
  const first = Math.max(0, Math.floor(centre - half) - THUMB_BUFFER);
  const last = Math.min(n - 1, Math.ceil(centre + half) + THUMB_BUFFER);
  for (const [i, b] of s.thumbs) if (i < first || i > last) { b.remove(); s.thumbs.delete(i); }
  for (let i = first; i <= last; i++) {
    if (s.thumbs.has(i)) continue;
    const b = makeThumb(i);
    s.thumbs.set(i, b);
    s.el.track.append(b);
  }
}

function makeThumb(i) {
  const item = s.items[i];
  const active = i === s.index;
  const b = h('button', {
    class: 'gw__th', type: 'button', 'data-i': i, tabindex: active ? '0' : '-1',
    'aria-label': `Ver el recuerdo ${i + 1} de ${s.items.length}: ${titleFor(item)}`, 'aria-current': active ? 'true' : null,
  });
  b.style.setProperty('--i', String(i));
  let sources = null;
  try { sources = thumbSource(item, THUMB_REQ); } catch { /* sin miniatura */ }
  if (!sources || sources.broken || !okUrl(sources.src)) { b.classList.add('is-broken'); return b; }
  const img = h('img', { class: 'gw__th-img', alt: '', width: THUMB_REQ, height: THUMB_REQ, loading: 'lazy', decoding: 'async', draggable: 'false' });
  bindImage(img, sources, { item, onGiveUp: () => { img.remove(); b.classList.add('is-broken'); } });
  applySources(img, sources);
  b.append(img);
  return b;
}

function markThumb(i, { smooth }) {
  for (const [idx, b] of s.thumbs) {
    const on = idx === i;
    b.setAttribute('tabindex', on ? '0' : '-1');
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  }
  centerThumb(i, smooth);
}

function centerThumb(i, smooth) {
  const sc = s.el.thumbsScroll;
  if (!sc.clientWidth || s.items.length < 2) return;
  const { step } = thumbMetrics();
  const left = i * step;
  if (Math.abs(sc.scrollLeft - left) < 1) { renderWindow(); return; }
  if (smooth) sc.scrollTo({ left, behavior: 'smooth' }); else sc.scrollLeft = left;
  renderWindow();
}

/* ── Modos: vista · contemplación · Revive un recuerdo ──────────────────────────────────── */
function setMode(mode) {
  if (!s || s.mode === mode) return;
  if (mode !== 'view' && (s.edit || s.editLoad)) return; // contemplación y Revive no se mezclan con la edición
  const prev = s.mode;
  const e = s.el;
  closeMenu({});
  setSheet('compact');
  if (prev === 'revive') reviveStop();
  s.mode = mode;
  s.dialog.dataset.mode = mode;
  e.close.hidden = mode !== 'view';
  e.exit.hidden = mode !== 'calm';
  e.rv.hidden = mode !== 'revive';
  syncMap(); // contemplación y Revive: ninguna carga cartográfica en marcha
  if (mode === 'revive') reviveStart();
  if (mode === 'view') {
    frame(() => { if (!s) return; renderWindow(); centerThumb(s.index, false); });
    (prev === 'calm' ? e.calm : e.more).focus({ preventScroll: true });
  } else if (mode === 'calm') {
    e.exit.focus({ preventScroll: true });
  } else {
    e.rvToggle.focus({ preventScroll: true });
  }
  announceStatus(mode === 'calm' ? 'Modo contemplación. Pulsa Escape para salir.' : mode === 'revive' ? 'Revive un recuerdo iniciado.' : 'Vista normal.');
}

function announceStatus(text) {
  const live = document.getElementById('zg-live');
  if (!live) return;
  live.textContent = '';
  requestAnimationFrame(() => { live.textContent = text; });
}

/* Revive un recuerdo ------------------------------------------------------------------------ */
function reviveStart() {
  s.rv = { playing: true, timer: 0, failures: 0, enteredFs: false, ended: false };
  reviveUi();
  enterFullscreen().then((ok) => {
    if (s?.rv) s.rv.enteredFs = ok;
    else if (ok) { try { document.exitFullscreen(); } catch { /* ya salió */ } } // se salió de Revive antes de que concediera la pantalla completa
  });
  // Solo se precarga la siguiente; el temporizador arranca cuando la foto actual está a la vista.
  pruneCache();
  const rec = s.slide;
  if (rec?.pic.dataset.state === 'ready' || rec?.pic.dataset.state === 'error') reviveArm();
  prefetchNeighbors();
}

function reviveStop() {
  const rv = s.rv;
  if (!rv) return;
  clearTimeout(rv.timer);
  s.rv = null;
  s.el.rvProg.dataset.state = 'idle';
  if (rv.enteredFs && document.fullscreenElement === s.dialog) { try { document.exitFullscreen(); } catch { /* ya salió */ } }
}

function reviveArm() {
  const rv = s.rv;
  if (!rv || !rv.playing || document.hidden) return;
  clearTimeout(rv.timer);
  // Se reinicia la línea de progreso (la animación es solo de presentación; el avance lo manda este temporizador).
  s.el.rvProg.dataset.state = 'idle';
  void s.el.rvProg.offsetWidth;
  s.el.rvProg.dataset.state = 'run';
  rv.timer = setTimeout(reviveStep, REVIVE_MS);
}

function reviveStep() {
  const rv = s?.rv;
  if (!rv) return;
  rv.timer = 0;
  if (!rv.playing) return;
  if (s.index >= s.items.length - 1) { reviveEnd(); return; }
  show(s.index + 1, { via: 'revive', waitFull: true });
}

function reviveEnd() {
  const rv = s.rv;
  rv.playing = false;
  rv.ended = true;
  clearTimeout(rv.timer);
  s.el.rvProg.dataset.state = 'idle';
  reviveUi();
  announceStatus('Fin del recorrido. Puedes volver a empezar o salir.');
}

function reviveFailed(i) {
  const rv = s?.rv;
  if (!rv) return;
  rv.failures += 1;
  if (rv.failures >= MAX_FAILS_REVIVE || i >= s.items.length - 1) {
    rv.playing = false;
    s.el.rvProg.dataset.state = 'idle';
    reviveUi();
    announceStatus('No se pudieron cargar las siguientes fotos. Revive está en pausa.');
    return;
  }
  show(i + 1, { via: 'revive', waitFull: true });
}

function reviveToggle() {
  const rv = s?.rv;
  if (!rv) return;
  if (rv.ended || (!rv.playing && s.index >= s.items.length - 1 && rv.ended)) {
    rv.ended = false;
    rv.playing = true;
    rv.failures = 0;
    reviveUi();
    show(0, { via: 'revive', waitFull: true });
    return;
  }
  rv.playing = !rv.playing;
  if (rv.playing) { rv.failures = 0; reviveArm(); } else { clearTimeout(rv.timer); s.el.rvProg.dataset.state = 'paused'; }
  reviveUi();
}

function reviveSuspend(reason) {
  const rv = s?.rv;
  if (!rv || !rv.playing) return;
  rv.playing = false;
  clearTimeout(rv.timer);
  s.el.rvProg.dataset.state = 'paused';
  reviveUi();
  if (reason === 'hidden') announceStatus('Revive en pausa.');
}

function reviveUi() {
  const rv = s.rv;
  const b = s.el.rvToggle;
  if (!rv) return;
  if (rv.ended) { b.setAttribute('aria-label', 'Volver a empezar'); setIcon(b, 'rotateCcw'); }
  else if (rv.playing) { b.setAttribute('aria-label', 'Pausar'); setIcon(b, 'pause'); }
  else { b.setAttribute('aria-label', 'Reanudar'); setIcon(b, 'play'); }
  s.dialog.dataset.playing = rv.playing ? 'true' : 'false';
}

async function enterFullscreen() {
  try {
    if (document.fullscreenEnabled && !document.fullscreenElement && s) {
      await s.dialog.requestFullscreen({ navigationUI: 'hide' });
      return true;
    }
  } catch { /* el navegador lo rechazó: el visor ya ocupa toda la pantalla */ }
  return false;
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await enterFullscreen();
  } catch { /* sin pantalla completa */ }
}

/* ── Hoja inferior (móvil): tres estados ────────────────────────────────────────────────── */
/** `compact` | `intermediate` | `expanded`. Fuera de la composición móvil o de la vista normal siempre es `compact` (solo hay hoja en móvil). */
function setSheet(next) {
  if (!s) return;
  const to = s.layout === 'sheet' && s.mode === 'view' && SHEET_STATES.includes(next) ? next : 'compact';
  if (s.sheet === to) return;
  s.sheet = to;
  s.dialog.dataset.sheet = to;
  paintToggle();
  if (to === 'compact') s.el.scroll.scrollTop = 0;
  syncMap();
}

function paintToggle() {
  const t = SHEET_TOGGLE[s.sheet];
  const e = s.el;
  e.toggle.setAttribute('aria-expanded', String(s.sheet !== 'compact'));
  e.toggleTxt.textContent = t.text;
  setIcon(e.toggle, t.icon);
}

/* ── Edición integrada (editor de form.js dentro del propio panel) ──────────────────────────
 * «Editar» (botón del panel o entrada del menú) descarga form.js SOLO entonces y monta createMemoryEditor: sus campos van en la zona
 * con scroll del panel y su pie (Cancelar | Guardar cambios) en una fila fija inferior que no tapa campos. Mientras se edita:
 *  · la foto y el contador siguen visibles; el panel de consulta se oculta (no se pierde su estado); «Contemplación» y el menú
 *    quedan desactivados; no hay deslizamiento, arrastre de hoja, ni teclas del visor (flechas, Inicio/Fin, F);
 *  · cambiar de recuerdo (flechas, miniaturas) o cerrar el visor primero resuelve la edición con ed.requestClose(): sin cambios se
 *    sale sin más; con cambios el propio editor pregunta («¿Salir sin guardar?»); guardando no se permite salir. Esc cierra las listas
 *    del editor y luego sale de la edición;
 *  · el visor no toca history: la Vista puede consultar isViewerEditing / hasUnsavedEdits / confirmLeaveEdit.
 * Al guardar, se mezclan los recuerdos devueltos en la lista, se vuelve a la consulta y se avisa con una nota breve. */

/** Libera el editor fuera de la pila de llamadas actual (puede ser quien nos llama: onSaved/onCancel se invocan desde dentro de él). */
function retireEditor(ed) {
  if (!ed) return;
  queueMicrotask(() => { try { ed.destroy(); } catch { /* ya liberado */ } });
}

function cancelEditLoad() {
  if (!s?.editLoad) return;
  s.editLoad = null;
  s.el.editBtn.disabled = false;
  s.el.editBtn.removeAttribute('aria-busy');
}

function startEdit() {
  if (!s || s.edit || s.editLoad || s.mode !== 'view') return;
  if (!isAuthed()) return; // sin sesión no se escribe: el botón ni se muestra (y F pide la sesión de nuevo al guardar si caduca)
  const sess = s;
  const item = itemNow();
  if (!item) return;
  const id = idOf(item);
  const el = sess.el;
  const active = document.activeElement;
  const opener = active instanceof HTMLElement && active !== sess.dialog && sess.dialog.contains(active) ? active : el.editBtn;
  const token = {};
  sess.editLoad = token;
  closeMenu({});
  el.editBtn.disabled = true;
  el.editBtn.setAttribute('aria-busy', 'true');
  const mine = () => s === sess && sess.editLoad === token;
  Promise.resolve().then(() => editorLoader()).then((mod) => {
    if (!mine()) return;
    cancelEditLoad();
    const cur = sess.items.find((it) => idOf(it) === id);
    if (cur && sess.shownId === id) mountEditor(mod, cur, opener);
  }).catch((e) => {
    if (!mine()) return;
    cancelEditLoad();
    console.warn('Editor del recuerdo no disponible:', e?.message || e);
    showNote('No pudimos abrir el editor. Inténtalo de nuevo.', 'error');
  });
}

function mountEditor(mod, item, opener) {
  const sess = s;
  const el = sess.el;
  const me = { id: idOf(item), ed: null, opener, dirty: false, busy: false, leaving: false, unload: null, cleanups: [] };
  const mine = () => s === sess && sess.edit === me;
  sess.edit = me;
  try {
    me.ed = mod.createMemoryEditor({
      item,
      onDirtyChange: (d) => { if (mine()) { me.dirty = d; syncUnloadGuard(me); } },
      onBusyChange: (b) => { if (mine()) { me.busy = b; syncUnloadGuard(me); } },
      onSaved: (saved, info) => { if (mine()) editSaved(me, saved, info); },
      onCancel: () => { if (mine()) endEdit({ focus: true }); },
    });
  } catch (e) {
    sess.edit = null;
    console.warn('Editor del recuerdo no disponible:', e?.message || e);
    showNote('No pudimos abrir el editor. Inténtalo de nuevo.', 'error');
    return;
  }
  hideNote();
  const glideFrom = storyHeight();
  paintAuthor(el.editAuthor, item);
  el.editUpTxt.textContent = uploadDateText(item);
  el.editScroll.append(me.ed.body);
  el.editFoot.append(me.ed.footer);
  el.editScroll.scrollTop = 0;
  el.editPane.hidden = false;
  el.scroll.hidden = true;
  sess.dialog.dataset.edit = 'on';
  glideStory(glideFrom);
  el.calm.disabled = true;
  el.more.disabled = true;
  watchViewport(me);
  syncMap(); // la ubicación del panel de consulta se suspende mientras se edita
  frame(() => { if (mine()) me.ed.focusFirst(); });
}

/** Teclado virtual: publica el área realmente visible (--gw-vvh) y lo que tapa el teclado (--gw-kb) para que el pie no quede debajo. */
function watchViewport(me) {
  const sess = s;
  const d = sess.dialog;
  const vv = window.visualViewport;
  let raf = 0;
  let focusTimer = 0;
  const apply = () => {
    raf = 0;
    if (s !== sess || sess.edit !== me) return;
    const vh = vv ? vv.height : window.innerHeight;
    const top = vv ? vv.offsetTop : 0;
    const kb = zoomed() ? 0 : Math.max(0, Math.round(window.innerHeight - vh - top)); // con zoom de pellizco la altura visible también baja: no es teclado
    d.style.setProperty('--gw-vvh', `${Math.round(vh)}px`);
    d.style.setProperty('--gw-kb', `${kb}px`);
    const hadKb = d.hasAttribute('data-kb');
    d.toggleAttribute('data-kb', kb > 90);
    // El foco pudo llegar ANTES que el teclado (iOS/Android lo suben después): al aparecer, el campo enfocado se acomoda a la vista
    if (!hadKb && kb > 90) {
      clearTimeout(focusTimer);
      focusTimer = setTimeout(() => { const a = document.activeElement; if (s === sess && sess.edit === me && a instanceof HTMLElement && sess.el.editPane.contains(a)) a.scrollIntoView({ block: 'nearest' }); }, 140);
    }
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
  // Con el teclado abierto, el campo enfocado se desplaza a la vista dentro de la zona con scroll (el teclado tarda en terminar de subir).
  const onFocusIn = (e) => {
    if (!d.hasAttribute('data-kb') || !(e.target instanceof HTMLElement)) return;
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => { if (s === sess && sess.edit === me && e.target.isConnected) e.target.scrollIntoView({ block: 'nearest' }); }, 280);
  };
  vv?.addEventListener('resize', schedule);
  vv?.addEventListener('scroll', schedule);
  window.addEventListener('resize', schedule);
  sess.el.editPane.addEventListener('focusin', onFocusIn);
  me.cleanups.push(() => {
    vv?.removeEventListener('resize', schedule);
    vv?.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    sess.el.editPane.removeEventListener('focusin', onFocusIn);
    if (raf) cancelAnimationFrame(raf);
    clearTimeout(focusTimer);
    d.style.removeProperty('--gw-vvh');
    d.style.removeProperty('--gw-kb');
    d.removeAttribute('data-kb');
  });
  apply();
}

/** Con cambios sin guardar (o guardando), cerrar la pestaña o recargar pregunta antes (aviso genérico del navegador). */
function syncUnloadGuard(me) {
  const need = me.dirty || me.busy;
  if (need && !me.unload) {
    me.unload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', me.unload);
    me.cleanups.push(() => { if (me.unload) { window.removeEventListener('beforeunload', me.unload); me.unload = null; } });
  } else if (!need && me.unload) {
    window.removeEventListener('beforeunload', me.unload);
    me.unload = null;
  }
}

/**
 * ¿Se puede dejar la edición? Lo decide el propio editor (requestClose): sin cambios resuelve true al instante; con cambios pregunta él
 * mismo («¿Salir sin guardar?» · Seguir editando / Salir sin guardar), y con fotos del álbum pendientes también. El visor NO duplica
 * esa pregunta. Mientras se guarda (isBusy) no se permite salir: el pie del editor ya muestra «Guardando…».
 */
async function askLeave(me) {
  if (me.leaving) return false;
  const ed = me.ed;
  if (!ed) return true;
  if (ed.isBusy()) { announceLive('Guardando los cambios. Espera un momento.'); return false; }
  me.leaving = true;
  try {
    return !!(await ed.requestClose());
  } catch (e) {
    console.warn('No se pudo confirmar la salida de la edición:', e?.message || e);
    return false; // ante la duda, no se pierde nada
  } finally {
    me.leaving = false;
  }
}

/** Sale de la edición (pregunta si hace falta). Resuelve true si la edición terminó (o ya no había); false si se quedó. */
async function leaveEdit() {
  const sess = s;
  const me = sess?.edit;
  if (!me) return true;
  if (!(await askLeave(me))) return false;
  if (s !== sess) return false;     // el visor se cerró o se reemplazó mientras se preguntaba
  if (sess.edit === me) endEdit({ focus: true });
  return true;
}

/** Fin de la edición: se libera el editor, vuelve la consulta (en el estado que tenía) y el foco regresa al control de origen. */
function endEdit({ focus = true, note = null, render = true, forced = false } = {}) {
  const sess = s;
  const me = sess?.edit;
  if (!me) return;
  if (forced && !note) {
    const phase = me.ed?.footer?.dataset?.phase;
    if (phase === 'saving' || phase === 'done') note = 'Cambios guardados'; // el guardado ya estaba en marcha cuando los datos cambiaron
  }
  const glideFrom = storyHeight();
  sess.edit = null;
  for (const off of me.cleanups.splice(0)) { try { off(); } catch { /* ya liberado */ } }
  retireEditor(me.ed);
  const el = sess.el;
  me.ed?.body.remove();
  me.ed?.footer.remove();
  el.editPane.hidden = true;
  el.scroll.hidden = false;
  sess.dialog.removeAttribute('data-edit');
  el.calm.disabled = false;
  el.more.disabled = false;
  if (!reduced()) { el.scroll.classList.add('is-back'); later(() => el.scroll.classList.remove('is-back'), 260); }
  if (render) { const item = itemNow(); if (item) renderStory(item, sess.index, { keepScroll: true }); }
  glideStory(glideFrom);
  syncMap();
  if (note) showNote(note);
  if (focus) focusAfterEdit(me);
}

function focusAfterEdit(me) {
  const visible = (c) => c instanceof HTMLElement && c.isConnected && !c.disabled && !c.hidden && c.getClientRects().length > 0;
  for (const c of [me.opener, s.el.editBtn, s.el.more]) {
    if (!visible(c)) continue;
    c.focus({ preventScroll: true });
    if (document.activeElement === c) return;
  }
  s.dialog.focus({ preventScroll: true });
}

/** El editor guardó: lo devuelto se mezcla en la lista (el almacén ya lo tiene; la Vista también refresca el visor al cambiar los datos). */
function editSaved(me, saved, info) {
  const sess = s;
  const list = Array.isArray(info?.saved) && info.saved.length ? info.saved : [saved];
  for (const u of list) {
    if (!u || u.id === undefined || u.id === null) continue;
    const i = sess.items.findIndex((it) => idOf(it) === idOf(u));
    if (i >= 0) sess.items[i] = { ...sess.items[i], ...u };
  }
  renderThumbs(); // el nombre accesible de cada miniatura lleva el título del recuerdo
  const note = info?.incomplete ? 'Cambios guardados. Quedaron fotos del álbum sin actualizar.'
    : info?.partial ? 'Cambios guardados. La ubicación quedó solo en este dispositivo.' : 'Cambios guardados';
  endEdit({ focus: true, note });
  const now = itemNow();
  if (now && sess.slide?.img) sess.slide.img.alt = altFor(now);
}

/** Nota breve junto al título («Cambios guardados») con su aviso para lectores de pantalla. */
function showNote(text, kind = 'ok') {
  if (!s) return;
  const e = s.el;
  e.savedTxt.textContent = text;
  e.saved.dataset.kind = kind;
  setIcon(e.saved, kind === 'error' ? 'alertCircle' : 'check');
  e.saved.hidden = false;
  e.top.classList.add('is-saved');
  announceLive(text);
  clearTimeout(s.noteTimer);
  s.noteTimer = later(hideNote, kind === 'error' ? 6000 : 3600);
}

/** Anuncia un texto en la región viva del propio visor (el #zg-live global queda inerte bajo un diálogo modal). */
function announceLive(text) {
  if (!s) return;
  const sess = s;
  const live = s.el.live;
  live.textContent = '';
  frame(() => { if (s === sess) live.textContent = text; });
}

function hideNote() {
  if (!s) return;
  clearTimeout(s.noteTimer);
  s.noteTimer = 0;
  s.el.saved.hidden = true;
  s.el.top.classList.remove('is-saved');
}

/* ── Menú de acciones ───────────────────────────────────────────────────────────────────── */
function menuEntries() {
  const item = itemNow();
  const authed = isAuthed();
  const groups = [];
  const first = [];
  if (s.items.length > 1) first.push({ act: 'revive', label: 'Revive un recuerdo', icon: 'play' });
  if (document.fullscreenEnabled) first.push({ act: 'fullscreen', label: document.fullscreenElement ? 'Salir de pantalla completa' : 'Pantalla completa', icon: document.fullscreenElement ? 'minimize' : 'maximize' });
  if (first.length) groups.push(first);
  const second = [];
  if (authed) second.push({ act: 'edit', label: 'Editar recuerdo', icon: 'pencil' });
  if (item && placeOf(item)) second.push({ act: 'place', label: 'Ver recuerdos de este lugar', icon: 'images' });
  const alb = item ? albumFor(item) : null;
  if (albumBrowsable(alb)) second.push({ act: 'album', label: 'Ver álbum', icon: 'layers' });
  if (second.length) groups.push(second);
  if (authed) groups.push([{ act: 'remove', label: 'Eliminar recuerdo', icon: 'trash', danger: true }]);
  return groups;
}

function buildMenu() {
  const nodes = [];
  menuEntries().forEach((group, gi) => {
    if (gi) nodes.push(h('div', { class: 'gw__menu-sep', role: 'separator' }));
    for (const it of group) {
      const b = h('button', { class: `gw__menu-item${it.danger ? ' is-danger' : ''}`, type: 'button', role: 'menuitem', 'data-act': it.act, tabindex: '-1' });
      b.append(svgOf(it.icon), h('span', {}, it.label));
      nodes.push(b);
    }
  });
  s.el.menu.replaceChildren(...nodes);
  return nodes.some((n) => n.dataset?.act);
}

function openMenu() {
  if (!s || s.menuOpen) return;
  if (!buildMenu()) return;
  s.menuOpen = true;
  s.el.menu.hidden = false;
  s.el.more.setAttribute('aria-expanded', 'true');
  s.el.menu.querySelector('[role="menuitem"]')?.focus({ preventScroll: true });
}

function closeMenu({ focus = false }) {
  if (!s || !s.menuOpen) return;
  s.menuOpen = false;
  s.el.menu.hidden = true;
  s.el.more.setAttribute('aria-expanded', 'false');
  if (focus) s.el.more.focus({ preventScroll: true });
}

function menuKey(e) {
  const items = [...s.el.menu.querySelectorAll('[role="menuitem"]')];
  if (!items.length) return;
  const at = items.indexOf(document.activeElement);
  let to = -1;
  if (e.key === 'ArrowDown') to = (at + 1) % items.length;
  else if (e.key === 'ArrowUp') to = (at - 1 + items.length) % items.length;
  else if (e.key === 'Home') to = 0;
  else if (e.key === 'End') to = items.length - 1;
  else if (e.key === 'Tab') { closeMenu({}); return; }
  if (to >= 0) { e.preventDefault(); items[to].focus({ preventScroll: true }); }
}

function runAction(act) {
  if (!s) return;
  const item = itemNow();
  if (!item) return;
  const writes = act === 'edit' || act === 'remove';
  // Un candado visual nunca basta (el servicio también lo rechaza), pero aquí tampoco se invoca sin sesión.
  if (writes && !isAuthed()) { closeMenu({}); return; }
  const wasMenu = s.menuOpen;
  if (wasMenu) closeMenu({ focus: true });
  switch (act) {
    case 'revive': setMode('revive'); break;
    case 'fullscreen': toggleFullscreen(); break;
    case 'edit': startEdit(); break;
    case 'remove': safeCall(s.actions.remove, item); break;
    case 'place': safeCall(s.actions.openPlace, placeOf(item)); break;
    case 'album': { const alb = albumFor(item); if (albumBrowsable(alb)) safeCall(s.actions.openAlbum, alb.ref); break; }
    default: break;
  }
}

/* ── Teclado ────────────────────────────────────────────────────────────────────────────── */
function onEscape() {
  if (!s) return;
  if (s.menuOpen) { closeMenu({ focus: true }); return; }
  if (s.edit) {
    // Primero se cierran las listas desplegables del editor; después se sale de la edición (con aviso si hay cambios), no del visor.
    if (!s.edit.leaving && !s.edit.ed.closePopups()) leaveEdit();
    return;
  }
  if (s.editLoad) { cancelEditLoad(); return; }
  if (s.mode !== 'view') { setMode('view'); return; }
  closeByUi();
}

function onKey(e) {
  if (!s || e.defaultPrevented) return;
  // Con otro diálogo nativo abierto encima (selector de mapa, mapa a pantalla completa, formularios, confirmaciones) las
  // teclas son SUYAS: el visor no intercepta Esc, flechas ni Tab.
  if (document.querySelector('dialog[open]:not(.gw)')) return;
  const inside = e.target instanceof Element ? e.target.closest('dialog') : null;
  if (inside && inside !== s.dialog) return;
  // Solo cuentan los eventos que vienen del visor (o del cuerpo cuando el foco se quedó «en el aire» con el visor abierto).
  if (!inside && e.target !== document.body && e.target !== document.documentElement) return;
  if (e.key === 'Escape') {
    if (e.isComposing) return;
    // Con la exploración del mapa activa, Esc solo la apaga (lo hace el propio componente en captura sobre `window`, ANTES de llegar aquí).
    // Si por lo que fuera el evento llegase igualmente, el visor no se cierra ni sale de la edición por este Esc.
    if (mapExploring()) { e.preventDefault(); return; } // preventDefault: sin él el diálogo nativo entendería Esc como «cancelar» y se cerraría
    e.preventDefault(); onEscape(); return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (s.edit || s.editLoad) return; // escribiendo: ni flechas, ni Inicio/Fin, ni «F» son del visor
  if (ownKeys(e.target)) return; // el lienzo del mapa (Leaflet) usa las flechas y +/− para sí mismo; los botones de la tarjeta de ubicación no (←/→ siguen navegando)
  if (s.menuOpen) { menuKey(e); return; }
  switch (e.key) {
    case 'ArrowRight': e.preventDefault(); go(1); break;
    case 'ArrowLeft': e.preventDefault(); go(-1); break;
    case 'Home': if (!(e.target instanceof HTMLElement && e.target.closest('.gw__story-scroll'))) { e.preventDefault(); show(0, { via: 'nav', waitFull: s.mode === 'revive' }); } break;
    case 'End': if (!(e.target instanceof HTMLElement && e.target.closest('.gw__story-scroll'))) { e.preventDefault(); show(s.items.length - 1, { via: 'nav', waitFull: s.mode === 'revive' }); } break;
    case 'f': case 'F': if (s.mode !== 'revive') { e.preventDefault(); setMode(s.mode === 'calm' ? 'view' : 'calm'); } break;
    default: break;
  }
}

/**
 * ¿Las teclas nacen en el lienzo del mapa (`.leaflet-container` y sus capas)? Solo entonces las flechas, Inicio, Fin y «F» no son del
 * visor (Leaflet las usa para desplazar y acercar). Los botones del componente («Ampliar mapa», «Volver al punto del recuerdo») viven
 * dentro de un `data-noswipe` pero NO son el lienzo, y los de Leaflet («Acercar», «Alejar», `.leaflet-control`) están DENTRO del
 * contenedor pero tampoco son el lienzo: con el foco en cualquiera de ellos, ←/→ siguen cambiando de foto.
 * Los gestos de puntero, en cambio, sí los reserva todo el bloque (`ownGesture`).
 */
function ownKeys(target) {
  return target instanceof Element && !!target.closest('.leaflet-container') && !target.closest('.leaflet-control');
}

/**
 * Altura de la tarjeta (escritorio). La tarjeta va centrada con su altura natural: si el contenido cambia (otro recuerdo, entrar o salir
 * de la edición) se anima de la altura anterior a la nueva en ~180 ms, siempre centrada, en vez de dar un salto. Sin movimiento reducido.
 * `before` = altura medida ANTES de cambiar el contenido (0 → sin animación); se llama DESPUÉS del cambio.
 */
function storyHeight() {
  return s && s.layout === 'wide' && !reduced() ? s.el.story.getBoundingClientRect().height : 0;
}
function glideStory(before) {
  if (!s || !(before > 0) || s.layout !== 'wide' || reduced()) return;
  const st = s.el.story;
  if (typeof st.animate !== 'function') return;
  const after = st.getBoundingClientRect().height;
  if (!(after > 0) || Math.abs(after - before) < 3) return;
  try { s.glide?.cancel(); } catch { /* ya terminada */ }
  const a = st.animate([{ height: `${before}px` }, { height: `${after}px` }], { duration: GLIDE_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  s.glide = a;
  a.onfinish = a.oncancel = () => { if (s && s.glide === a) s.glide = null; };
}

/** ¿El gesto/tecla nace en un elemento con gestos propios (el mapa interactivo `.gw__loc` o cualquier `[data-noswipe]`)? Entonces no es del visor. */
function ownGesture(target) {
  return target instanceof Element && !!target.closest('.gw__loc, [data-noswipe]');
}

/* ── Gestos ─────────────────────────────────────────────────────────────────────────────── */
// Deslizar para cambiar de foto: solo táctil/lápiz, solo con zoom 1 (con zoom el gesto es para recorrer la foto) y nunca
// si hay un segundo dedo (pellizco nativo). `touch-action: pan-y pinch-zoom` deja pasar el desplazamiento vertical y el zoom.
function bindSwipe(target) {
  let st = null;
  target.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || ownGesture(e.target)) return;
    if (!st) st = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, multi: false, zoom: zoomed() };
    else st.multi = true;
  });
  const finish = (e) => {
    if (!st || e.pointerId !== st.id) return;
    const g = st;
    st = null;
    if (!s || s.edit || e.type === 'pointercancel' || g.multi || g.zoom || zoomed()) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    const dir = swipeDirection(dx, dy, e.timeStamp - g.t);
    if (dir) go(dir);
  };
  target.addEventListener('pointerup', finish);
  target.addEventListener('pointercancel', finish);
}

// Hoja inferior: arrastrar la sube o la baja SIGUIENDO AL DEDO (viewer-sheet-drag.js: solo `transform`) y al soltar se asienta en el estado más
// cercano según posición y velocidad. El botón explícito («Ver historia y ubicación» / «Ver menos») sigue siendo el control principal y un toque
// en el indicador de arrastre también cambia de estado.
function bindSheetDrag(target) {
  let dragged = false;
  const grab = (e) => !(e.target instanceof Element && e.target.closest('.gw__details, .gw__loc-slot, button')) && !ownGesture(e.target);
  s.sheetDrag = createSheetDrag({
    dialog: s.dialog, body: target.parentElement, story: target,
    canDrag: () => !!s && !s.edit && s.layout === 'sheet' && s.mode === 'view',
    grabOk: grab,
    getSheet: () => s.sheet,
    hasDetails: () => s.hasDetails,
    commit: (to) => setSheet(to),
    frames: () => [...s.el.view.querySelectorAll('.gw__pic')],
    onStart: warmMap,
    reduced,
    onDragged: () => { dragged = true; setTimeout(() => { dragged = false; }, 0); },
  });
  s.el.grab.addEventListener('click', () => { if (!dragged && !s.edit && s.layout === 'sheet') setSheet(sheetStep(s.sheet, s.hasDetails)); });
}
