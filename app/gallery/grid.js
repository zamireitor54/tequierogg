// Mosaico MASONRY de alturas variables (proporción real de cada foto), sin bibliotecas.
//
// Decisión: posicionamiento calculado (cada tarjeta mide ancho/proporción + una altura fija de metadatos) y colocada con
// `transform`. Frente a las columnas CSS (column-count) esto da: orden de lectura = orden del DOM (el tabulador sigue el
// orden visual), alturas conocidas ANTES de que cargue la imagen (sin saltos), render progresivo por tandas y relayout
// agrupado en un solo requestAnimationFrame. Una corrección de proporción reposiciona sin recrear el DOM.
//
// La FOTO decide la forma de su tarjeta: altura = ancho de columna / proporción real (nunca al revés), la imagen se muestra
// entera (object-fit: contain) y no hay recortes ni zoom.
//
// Proporciones y «frontera de revelado»: la posición de una tarjeta solo depende de las alturas de las anteriores (cada una
// va a la columna más baja). Una tarjeta sin proporción real conocida (primera visita; luego image-service la guarda) NUNCA se
// enseña con una inventada: se coloca con la de reserva pero queda OCULTA (el esqueleto cubre el mosaico), y solo se revela
// cuando todas las anteriores ya conocen la suya, así que lo visible ya está en su lugar definitivo y nada salta al llegar la
// medida. La proporción llega de la caché persistente, de la miniatura cargada o, sin transformaciones (plan B), de los primeros
// 64 KB del archivo (sonda, máx. 4 a la vez, solo tarjetas montadas y cercanas). Una foto que FALLA no bloquea al resto; una
// foto lentísima (> 12 s a la vista) se revela con la de reserva pero con la imagen entera (contain) y se recoloca al llegar
// la real, conservando el anclaje de scroll.
import { h } from '../utils/dom.js';
import { knownRatio, rememberRatio, probeImageSize, cardSources, exactNaturalSize } from './image-service.js';
import { ratioOf } from './card.js';
import { composeFew, fewApplies } from './adaptive-layout.js';

/** Altura fija (px) de los metadatos de la vista detallada: dos líneas con elipsis. Debe coincidir con --gg-meta-h en grid.css. */
export const META_H = 46;

/* ── Tamaño del mosaico («densidad»): Compacta (predeterminada, estilo Pinterest) / Amplia ─────────────── */
export const MOSAIC_SIZES = Object.freeze(['compact', 'wide']);
const MOSAIC_KEY = 'zamge.gallery.mosaic.v1';
/** Ancho de columna objetivo (px CSS). El número de columnas sale de aquí y del ancho real del contenedor. */
export const COLUMN_TARGET = Object.freeze({ compact: Object.freeze({ phone: 165, desktop: 190 }), wide: Object.freeze({ phone: 200, desktop: 245 }) });
const COLUMN_MIN = 128;            // por debajo de este ancho nunca se estrecha una foto

const sizeListeners = new Set();
let mosaicSize = (() => {
  try { const v = JSON.parse(localStorage.getItem(MOSAIC_KEY) || '{}')?.size; return MOSAIC_SIZES.includes(v) ? v : 'compact'; } catch { return 'compact'; }
})();
export const getMosaicSize = () => mosaicSize;
export function setMosaicSize(next) {
  if (!MOSAIC_SIZES.includes(next) || next === mosaicSize) return;
  mosaicSize = next;
  try { localStorage.setItem(MOSAIC_KEY, JSON.stringify({ size: next })); } catch { /* sin almacenamiento: vale para esta visita */ }
  for (const fn of [...sizeListeners]) { try { fn(next); } catch { /* un oyente roto no afecta a los demás */ } }
}
export function onMosaicSize(fn) { sizeListeners.add(fn); return () => sizeListeners.delete(fn); }

/**
 * Columnas según el ancho EFECTIVO del contenedor y el ancho de columna objetivo (no por escalones fijos del viewport).
 * Referencias con «Compacta»: 320–479 → 2 · 480–767 → 3–4 · 768–1023 → 4–5 · 1024–1279 → 5–6 · 1280–1439 → 6–7 ·
 * 1440–1679 → 7–8 · 1680–1919 → 8–9 · 1920–2559 → 9–12 · ≥ 2560 → 12–13+ (columnas de ~180–210 px).
 */
export function columnsFor(width, gap, size = 'compact', viewport = (typeof window !== 'undefined' ? window.innerWidth : width)) {
  const vw = viewport || width;
  if (vw < 480) return 2;
  const t = COLUMN_TARGET[size] || COLUMN_TARGET.compact;
  const target = vw < 640 ? t.phone : t.desktop;
  let c = Math.max(2, Math.round((width + gap) / (target + gap)));
  const colW = () => (width - gap * (c - 1)) / c;
  while (c > 2 && colW() < COLUMN_MIN) c -= 1;
  while (colW() > target * 1.3) c += 1;
  return c;
}

/**
 * Información sobre la foto (vista limpia) según la ALTURA de la foto, para que casi toda tarjeta con lugar o fecha diga algo sin
 * tapar el sujeto: dos líneas (lugar + fecha) solo cuando sobra altura · una línea «Lugar · fecha» en franja · insignia mínima
 * (una línea, solo el ancho del texto, rincón inferior izquierdo) en las bajas/panorámicas · nada solo por debajo de 56 px.
 */
export const BAND = Object.freeze({ two: 220, one: 150, chip: 56 });
export const bandFor = (mh) => (mh >= BAND.two ? 'two' : mh >= BAND.one ? 'one' : mh >= BAND.chip ? 'chip' : 'none');
/** Por debajo de este ancho de columna (móviles de 320 px) las insignias y franjas de una línea muestran solo el lugar (o la fecha si no hay). */
export const NARROW_COLUMN = 150;

const isKnown = (item) => knownRatio(item) !== undefined;
const GENTLE_TRANSITION = 'transform var(--zg-dur) var(--zg-ease), opacity var(--zg-dur-slow) var(--zg-ease)';   // = antigua regla `.is-gentle .gg-card`
const GENTLE_MS = 380;             // un poco más que --zg-dur (el mayor de los dos plazos acaba antes: opacity usa --zg-dur-slow)
/** P01 · ventana de montaje: solo las tarjetas cercanas a la vista están EN el DOM (las demás conservan su posición y su altura, pero no
 *  cuestan estilo/layout/pintado). Medido con 1000–3000 recuerdos: el DOM sin tope (≈ 32 nodos por tarjeta, 95 000 con 3000) hacía crecer
 *  el layout de forma cuadrática (3,5 s → 25 s al triplicar). Margen en pantallas por lado, con histéresis para no montar/desmontar en bucle. */
const WINDOW_SCREENS = 2.2;
const WINDOW_MIN_PX = 1400;
const WINDOW_HYST = 1.5;           // una tarjeta ya montada solo se retira cuando sale de una ventana 1,5× más ancha
const WINDOW_STEP = 0.3;           // el scroll recalcula la ventana tras moverse esta fracción de pantalla
const FRONT_TIMEOUT = 12000;       // ms a la vista que se espera a una foto lentísima antes de revelarla (con la de reserva y contain)
const PROBE_CONCURRENCY = 4;       // sondas de cabecera simultáneas (plan B sin transformaciones)
const PROBE_AHEAD = 1.4;           // solo tarjetas hasta 1,4 pantallas por debajo de la vista
/** Proporciones de las superficies de relleno de carga (esqueleto por columna): estáticas y variadas, nunca con una foto. */
const FILL_RATIOS = [0.8, 1.33, 0.7, 1, 1.5, 0.75, 1.2, 0.6, 0.9];
const FILL_MAX = 90;

/**
 * @param {HTMLElement} container  elemento vacío que pasa a ser el mosaico (posición relativa, altura calculada)
 * @param {{ renderCard:(item:object,index:number,ctx:{width:number,onMeasured:(item:object)=>void})=>HTMLElement,
 *           onNeedMore?:()=>void, onReveal?:(revealed:number,total:number)=>void, progressive?:boolean, batch?:number, density?:'clean'|'detailed',
 *           columns?: number | (() => number) }} opts
 *   columns: número fijo de columnas (o función que lo devuelve; el modo Fechas reparte un mes en N columnas de la rejilla común).
 *   Sin él, las columnas salen del ancho (`columnsFor`).
 *   availHeight: () => px de alto que la vista deja al mosaico (ventana − cabecera − controles visibles); la composición adaptable de pocos resultados
 *   la usa para no pasarse de la pantalla. Sin ella se estima con la ventana. adaptive: false desactiva ese modo (solo queda el Masonry).
 *
 * MODO ADAPTABLE (pocos resultados): con una forma de la lista en la que el Masonry quedaría pobre (docs/gallery-architecture.md, «Composición
 * adaptable de pocos resultados»), las posiciones y tamaños salen de `composeFew` (adaptive-layout.js, puro) en vez de la regla «columna más baja».
 * Es el MISMO mosaico: mismas tarjetas, mismo ResizeObserver, misma caché de proporciones, mismo revelado y plan B; solo cambian los rectángulos.
 */
export function createMasonry(container, { renderCard, onNeedMore, onReveal, progressive = true, batch = 48, density: initialDensity = 'clean', columns = 0, availHeight = null, adaptive = true } = {}) {
  const entries = new Map();      // id → { id, item, el, x, y, w, mh, th, resolved, pending }
  let order = [];                 // entradas montadas, en orden de lectura
  let items = [];
  let limit = 0;                  // cuántos recuerdos están montados (render progresivo)
  let density = initialDensity;
  let lastW = 0;
  let colW = 0;
  let cols = 0;
  let raf = 0;
  let anchorNext = false;
  let dead = false;
  let paused = false;
  let ro = null;
  let io = null;
  let needMoreFired = false;
  let freshTimer = 0;
  let gentleSeq = 0;
  const gentleTimers = new Set();
  const gentleStamp = new WeakMap();   // tarjeta → número de la última pasada que le puso la transición suave
  let lastTop = 0;                // posición del contenedor en la página (la fija layout())
  let trimY = NaN;                // scrollY de la última sincronización de la ventana
  let scrollRaf = 0;
  let lastShown = null;
  let offSize = null;
  const front = { id: '', timer: 0, io: null };
  const probes = new Map();       // id → AbortController de la sonda en curso
  const probed = new Set();       // ids ya sondeados (con o sin éxito): no se repiten
  const fill = { layer: null, pool: [] };   // esqueleto por columna: ocupa lo que aún no se puede enseñar (nunca una foto)
  let mode = 'masonry';           // 'masonry' | 'few' (composición adaptable de pocos resultados)
  let fewInnerH = 0;              // alto de ventana con el que se compuso por última vez (solo un cambio grande de alto recalcula)
  let watchingH = false;

  const sentinel = h('div', { class: 'gg-sentinel', 'aria-hidden': 'true' });
  container.classList.add('gg-masonry');
  container.dataset.density = density;
  container.dataset.size = mosaicSize;
  container.append(sentinel);

  const readGap = () => Number.parseFloat(getComputedStyle(container).getPropertyValue('--gg-gap')) || 8;
  /** Una foto terminó de cargar (o falló): su proporción ya es la real (o no habrá otra). */
  const onMeasured = (item) => {
    const e = item ? entries.get(String(item.id)) : null;
    if (e) e.resolved = true;
    schedule({ anchor: true });
  };
  /** La fuente de una tarjeta cambió (la transformación falló y se pasó al original): quizá ahora toca sondear su cabecera. */
  const onSource = () => schedule();

  function schedule({ anchor = false } = {}) {
    if (dead || paused) return;
    anchorNext = anchorNext || anchor;
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; layout(); });
  }

  /** Monta/actualiza/retira tarjetas hasta `limit`, conservando las existentes (mismo objeto de datos). */
  function reconcile() {
    const wanted = items.slice(0, limit);
    const keep = new Set();
    const next = [];
    for (let i = 0; i < wanted.length; i += 1) {
      const item = wanted[i];
      const id = String(item.id);
      let e = entries.get(id);
      if (e && e.item !== item) { e.el.remove(); entries.delete(id); e = null; }   // dato nuevo (edición): se recrea solo esa tarjeta
      if (!e) {
        const el = renderCard(item, i, { width: colW || 220, onMeasured, onSource });
        e = { id, item, el, x: NaN, y: NaN, w: 0, mh: 0, th: 0, resolved: isKnown(item), pending: false, srcW: colW || 220, attached: false, pinUntil: 0 };
        entries.set(id, e);
      }
      keep.add(id);
      next.push(e);
    }
    for (const [id, e] of entries) if (!keep.has(id)) { e.el.remove(); entries.delete(id); }
    order = next;
    // El orden del DOM es el orden de lectura (y por tanto el del tabulador): lo mantiene syncWindow() (solo las tarjetas de la ventana).
    syncWindow(true);
  }

  /** Antes de las tarjetas montadas siguientes: el relleno de carga (si existe) o el centinela. */
  const tailRef = () => (fill.layer && fill.layer.parentNode === container ? fill.layer : sentinel);

  /**
   * Monta las tarjetas cercanas a la vista y retira las lejanas, conservando el orden del DOM. Nunca se retira: una tarjeta sin posición
   * o sin proporción real conocida (la frontera de revelado necesita que su imagen cargue), una oculta (`is-pending`), la que tiene el foco ni
   * la que acaba de pedir el visor. Las posiciones y alturas (`entries`) no cambian: el scroll no salta.
   */
  function syncWindow(force = false) {
    if (dead || paused || !order.length) return;
    const vh = window.innerHeight || 800;
    if (!force && Math.abs(window.scrollY - trimY) < vh * WINDOW_STEP) return;
    trimY = window.scrollY;
    const margin = Math.max(WINDOW_MIN_PX, vh * WINDOW_SCREENS);
    const rel = window.scrollY - lastTop;
    const active = document.activeElement && container.contains(document.activeElement) ? document.activeElement.closest?.('.gg-card') : null;
    const now = performance.now();
    const keepAlways = (e) => Number.isNaN(e.y) || !e.resolved || e.pending || e.el === active || e.pinUntil > now;
    const want = new Array(order.length);
    for (let i = 0; i < order.length; i += 1) {
      const e = order[i];
      const m = e.attached ? margin * WINDOW_HYST : margin;
      want[i] = keepAlways(e) || (e.y + e.th >= rel - m && e.y <= rel + vh + m);
    }
    // Se recorre desde el final para insertar cada tarjeta justo antes de la montada siguiente (orden de lectura intacto).
    let ref = tailRef();
    for (let i = order.length - 1; i >= 0; i -= 1) {
      const e = order[i];
      if (!want[i]) { if (e.attached) { e.el.remove(); e.attached = false; } continue; }
      if (!e.attached || e.el.parentNode !== container || e.el.nextSibling !== ref) { container.insertBefore(e.el, ref); e.attached = true; }
      ref = e.el;
    }
  }

  /** Monta una tarjeta concreta ahora (devolver el foco / el scroll tras el visor, enlaces profundos). */
  function attachEntry(e) {
    if (!e || e.attached) return;
    const i = order.indexOf(e);
    let ref = tailRef();
    for (let k = i + 1; k < order.length; k += 1) if (order[k].attached) { ref = order[k].el; break; }
    container.insertBefore(e.el, ref);
    e.attached = true;
    e.pinUntil = performance.now() + 2500;       // no se retira de inmediato aunque el scroll aún no haya llegado
  }

  const onScroll = () => {
    if (scrollRaf || dead || paused) return;
    scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; syncWindow(); });
  };

  function layout() {
    if (dead || paused) return;
    const W = container.clientWidth;
    if (!W) return;                                  // oculto: el ResizeObserver avisará al mostrarse
    const gap = readGap();
    const forced = Math.floor(Number(typeof columns === 'function' ? columns() : columns));
    cols = forced >= 1 ? forced : columnsFor(W, gap, mosaicSize);
    const widthChanged = W !== lastW;
    lastW = W;
    colW = Math.floor(((W - gap * (cols - 1)) / cols) * 100) / 100;
    const metaH = density === 'detailed' ? META_H : 0;
    // Pocos resultados: composición adaptable (centrada, más grande). null = el Masonry de siempre, sin ningún cambio.
    const few = adaptive && !(forced >= 1) ? planFew(W, gap, metaH) : null;
    const isFew = few !== null;
    const modeChanged = (isFew ? 'few' : 'masonry') !== mode;
    mode = isFew ? 'few' : 'masonry';
    if (isFew !== container.hasAttribute('data-few')) container.toggleAttribute('data-few', isFew);
    syncHeightWatch();
    if (isFew) fewInnerH = window.innerHeight || 0;
    const narrow = (few ? Math.min(...few.rects.map((r) => r.w)) : colW) < NARROW_COLUMN;
    if (narrow !== container.hasAttribute('data-narrow')) container.toggleAttribute('data-narrow', narrow);
    const box = container.getBoundingClientRect();
    const top = box.top + window.scrollY;
    lastTop = top;
    const eagerLimit = window.scrollY + window.innerHeight * 1.4;

    // Ancla de scroll: la primera tarjeta visible no debe moverse cuando una proporción real corrige alturas por encima.
    let anchor = null;
    if (anchorNext && window.scrollY > 2) {
      const rel = window.scrollY - top;
      for (const e of order) if (!e.pending && !Number.isNaN(e.y) && e.y + e.th > rel) { anchor = { e, y: e.y }; break; }
    }
    anchorNext = false;

    // Frontera: primera tarjeta cuya proporción aún no se conoce. Todo lo anterior ya está en su sitio definitivo.
    let frontier = order.length;
    for (let i = 0; i < order.length; i += 1) if (!order[i].resolved) { frontier = i; break; }
    // Masonry: lo anterior a la frontera ya está en su sitio definitivo. Composición adaptable: la posición de TODAS depende de TODAS las proporciones,
    // así que se revela todo junto cuando se conocen todas (con ≤ 16 fotos es casi inmediato) y nada se mueve después de verse.
    const revealN = isFew ? (frontier >= order.length ? order.length : 0) : frontier;

    const heights = new Array(cols).fill(0);
    let snap = null;                                 // alturas de lo ya revelado (justo antes de la frontera)
    const step = colW + gap;
    const fresh = [];
    const toProbe = [];
    const movers = [];
    let moved = 0;
    for (let i = 0; i < order.length; i += 1) {
      const e = order[i];
      if (i === frontier) snap = heights.slice();
      let cw = colW;
      let mh; let th; let x; let y;
      if (isFew) {
        const r = few.rects[i];
        cw = r.w; mh = r.mh; th = r.h; x = r.x; y = r.y;
      } else {
        const ratio = ratioOf(e.item);
        mh = Math.round(colW / ratio);
        th = mh + metaH;
        let c = 0;
        for (let k = 1; k < cols; k += 1) if (heights[k] < heights[c] - 0.5) c = k;   // columna más baja; en empate, la de más a la izquierda
        x = Math.round(c * step * 100) / 100;
        y = heights[c];
        heights[c] = y + th + gap;
      }

      const el = e.el;
      const isFresh = Number.isNaN(e.x);
      // Entre el Masonry y la composición adaptable (o al cambiar una foto de tamaño dentro de ella) la tarjeta cambia de tamaño: no se desliza, se coloca de golpe y aparece con un fundido corto.
      const resized = isFew || modeChanged ? !isFresh && !e.pending && i < revealN && (Math.abs(e.w - cw) > 1 || e.mh !== mh) : false;
      const instant = isFresh || i >= revealN || e.pending || resized;   // oculta o recién revelada: se coloca de golpe (nunca se ve deslizarse hacia su sitio)
      if (isFresh) {
        el.style.transition = 'none'; fresh.push(el);
        // Lo que está cerca de la primera pantalla se pide ya (la carga diferida del navegador no espera a lo que está oculto).
        if (top + y < eagerLimit) { const img = el.querySelector('.gg-card__img'); if (img && img.loading === 'lazy') img.loading = 'eager'; }
      }
      // Sin transformaciones (se sirve el original) y sin proporción conocida: se lee de la cabecera sin bajar el archivo entero.
      if (!e.resolved && toProbe.length < 12 && top + y < window.scrollY + window.innerHeight * PROBE_AHEAD && el.querySelector('.gg-card__img')?.dataset.kind === 'original') toProbe.push(e);
      const pending = i >= revealN;
      if (pending !== e.pending) { e.pending = pending; el.classList.toggle('is-pending', pending); }   // oculta (visibility): ni se ve ni recibe foco
      if (e.w !== cw) { el.style.width = `${cw}px`; e.w = cw; }
      if (isFew) retargetSource(e, cw);
      if (e.mh !== mh) { el.style.setProperty('--gg-mh', `${mh}px`); el.dataset.band = bandFor(mh); e.mh = mh; }
      if (e.th !== th) { el.style.height = `${th}px`; e.th = th; }
      if (e.x !== x || e.y !== y) {
        if (instant && !isFresh) { el.style.transition = 'opacity var(--zg-dur-slow) var(--zg-ease)'; fresh.push(el); }   // sin transición de posición, conservando el fundido de aparición
        el.style.transform = `translate(${x}px, ${y}px)`;
        if (!instant) { moved += 1; movers.push(el); }
        e.x = x; e.y = y;
      }
      if (resized) fadeIn(el);
    }
    container.style.height = isFew ? `${few.height}px` : `${Math.max(0, Math.ceil(Math.max(0, ...heights) - gap))}px`;
    // Reposicionar con suavidad solo cambios pequeños (filtros, correcciones de proporción); nunca al redimensionar.
    // P01: la transición se pone EN LÍNEA solo en las tarjetas que se mueven. Antes se alternaba la clase `is-gentle` del contenedor y su
    // selector descendiente (`.gg-masonry.is-gentle .gg-card`) obligaba al navegador a recalcular el estilo de todas las tarjetas
    // montadas en cada cambio (medido: 18 → 86 fps con 1000 recuerdos y CPU ×4).
    // La limpieza es POR PASADA y con sello por tarjeta (no un temporizador global que se reprograma): durante una ráfaga continua de layouts
    // (imágenes cargando sin pausa) un temporizador único nunca llegaba a ejecutarse y las tarjetas movidas conservaban la transición en línea,
    // con lo que todo movimiento posterior se animaba y cada fotograma recalculaba el estilo de cientos de tarjetas.
    if (!widthChanged && movers.length > 0 && movers.length <= 160) {
      const stamp = ++gentleSeq;
      for (const el of movers) { el.style.transition = GENTLE_TRANSITION; gentleStamp.set(el, stamp); }
      const timer = setTimeout(() => {
        gentleTimers.delete(timer);
        for (const el of movers) if (gentleStamp.get(el) === stamp) el.style.transition = '';
      }, GENTLE_MS);
      gentleTimers.add(timer);
    }

    if (fresh.length) {
      clearTimeout(freshTimer);
      requestAnimationFrame(() => requestAnimationFrame(() => { for (const el of fresh) el.style.transition = ''; }));
    }
    if (anchor && Math.abs(anchor.e.y - anchor.y) > 0.5) window.scrollBy(0, anchor.e.y - anchor.y);
    trackFrontier(order[frontier] || null);
    pumpProbes(toProbe);
    if (isFew) drawFewFill(revealN < order.length ? few.rects : null);
    else drawFill(snap, step, top, gap);
    syncWindow(true);   // P01: monta solo las tarjetas cercanas a la vista
    const shownNow = revealN > 0 || !order.length;
    if (shownNow !== lastShown) { lastShown = shownNow; onReveal?.(revealN, order.length); }   // ¿hay algo que ver ya? (para el esqueleto)
    watchEnd();
  }

  /* ── Composición adaptable de pocos resultados ──────────────────────────────────────────────── */
  /** Alto que la vista deja al mosaico: lo que diga la vista (ventana − cabecera − controles) o, sin ella, una estimación con la ventana. */
  function roomHeight() {
    const v = typeof availHeight === 'function' ? Number(availHeight()) : NaN;
    return Number.isFinite(v) && v > 0 ? v : Math.max(480, (window.innerHeight || 800) - 160);
  }

  /** Rectángulos de la composición adaptable o null si el Masonry se queda como está (colecciones grandes, aún sin montar todo, móvil con 5+ fotos…). */
  function planFew(W, gap, metaH) {
    const n = order.length;
    if (!n || n !== items.length) return null;                               // solo con TODA la lista montada (≤ 16 fotos: siempre cabe en una tanda)
    const phone = (window.innerWidth || W) < 480;                          // mismo criterio que columnsFor
    if (!fewApplies(n, { cols, phone })) return null;
    const entriesIn = order.map((e) => {
      const nat = exactNaturalSize(e.el.querySelector('.gg-card__img'));  // resolución real solo si la imagen cargada es la foto completa (no una miniatura reducida)
      return { id: e.id, ratio: ratioOf(e.item), natW: nat?.w, natH: nat?.h };
    });
    return composeFew(entriesIn, { width: W, height: roomHeight(), gap, density: mosaicSize, phone, metaH, cols });
  }

  /**
   * La miniatura pedida debe corresponder al tamaño REALMENTE mostrado: una tarjeta que pasa a ser más grande que aquella para la que se crearon
   * sus fuentes recibe el `srcset` (y `sizes`) de esa anchura con los mismos escalones de image-service (`cardSources`: v2 480 → 1440, transformaciones
   * por escalones hasta 1440 y 1x/2x/3x acotado); el navegador elige según su densidad de píxeles. `src` y la cadena de respaldo no cambian y nunca se
   * pide el original. Solo crece (no se vuelve a una más pequeña: ya está en caché y evita parpadeos).
   */
  function retargetSource(e, w) {
    if (w <= e.srcW * 1.08) return;
    const img = e.el.querySelector('.gg-card__img');
    e.srcW = w;
    if (!img || (img.dataset.kind !== 'v2' && img.dataset.kind !== 'transform')) return;     // ya cayó al original o no hay derivados: nada que elegir
    const s = cardSources(e.item, w);
    if (!s.srcset || !s.sizes) return;
    // La versión mayor puede revelar la resolución real (la foto es más pequeña que lo pedido): al llegar se vuelve a componer. La tarjeta
    // solo avisa de su PRIMERA carga, y sin esto una foto pequeña se quedaba ampliada según qué llegara antes.
    img.addEventListener('load', onSource, { once: true });
    img.sizes = s.sizes;
    img.srcset = s.srcset;
  }

  /** Aparición corta (solo opacidad) de una tarjeta que cambia de tamaño; con movimiento reducido es un corte. */
  function fadeIn(el) {
    if (typeof el.animate !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
  }

  /** Relleno de carga de la composición adaptable: una superficie lavanda estática por rectángulo hasta que se conocen todas las proporciones. */
  function drawFewFill(rects) {
    if (!rects) { if (fill.layer) { fill.layer.remove(); fill.layer = null; fill.pool = []; } return; }
    if (!fill.layer) {
      fill.layer = h('div', { class: 'gg-fill', 'aria-hidden': 'true' });
      container.insertBefore(fill.layer, sentinel);
    }
    rects.forEach((r, i) => {
      let el = fill.pool[i];
      if (!el) { el = h('span', { class: 'gg-filler' }); fill.layer.append(el); fill.pool[i] = el; }
      el.style.width = `${r.w}px`;
      el.style.height = `${r.mh}px`;
      el.style.transform = `translate(${r.x}px, ${r.y}px)`;
      el.hidden = false;
    });
    for (let i = rects.length; i < fill.pool.length; i += 1) fill.pool[i].hidden = true;
  }

  /** El alto de la ventana solo importa en este modo: se escucha `resize` únicamente mientras está activo y solo reacciona a cambios grandes (≥ 15 %). */
  function onWindowResize() {
    const hNow = window.innerHeight || 0;
    if (fewInnerH && Math.abs(hNow - fewInnerH) >= fewInnerH * 0.15) schedule();
  }
  function syncHeightWatch() {
    const want = mode === 'few' && !dead && !paused;
    if (want === watchingH) return;
    watchingH = want;
    if (want) { fewInnerH = window.innerHeight || 0; window.addEventListener('resize', onWindowResize, { passive: true }); }
    else window.removeEventListener('resize', onWindowResize);
  }

  /**
   * Esqueleto por columna: mientras hay tarjetas ocultas (esperando su proporción real) cada columna se rellena, desde donde acaba
   * lo ya revelado, con superficies lavanda estáticas de alturas variadas (sin foto, sin brillos). Así la pantalla nunca queda en
   * blanco ni enseña una forma inventada; lo revelado empuja el relleno hacia abajo y, al revelarse todo, desaparece.
   */
  function drawFill(snap, step, top, gap) {
    if (!snap) { if (fill.layer) { fill.layer.remove(); fill.layer = null; fill.pool = []; } return; }
    if (!fill.layer) {
      fill.layer = h('div', { class: 'gg-fill', 'aria-hidden': 'true' });
      container.insertBefore(fill.layer, sentinel);
    }
    const reach = window.scrollY - top + window.innerHeight * 2;
    let used = 0;
    for (let c = 0; c < cols; c += 1) {
      let y = snap[c];
      for (let k = 0; y < reach && used < FILL_MAX; k += 1) {
        const hh = Math.round(colW / FILL_RATIOS[(c * 3 + k) % FILL_RATIOS.length]);
        let el = fill.pool[used];
        if (!el) { el = h('span', { class: 'gg-filler' }); fill.layer.append(el); fill.pool[used] = el; }
        el.style.width = `${colW}px`;
        el.style.height = `${hh}px`;
        el.style.transform = `translate(${Math.round(c * step * 100) / 100}px, ${y}px)`;
        el.hidden = false;
        y += hh + gap;
        used += 1;
      }
    }
    for (let i = used; i < fill.pool.length; i += 1) fill.pool[i].hidden = true;
  }

  /** Sondea la cabecera de las tarjetas cercanas que aún no tienen proporción (máx. PROBE_CONCURRENCY a la vez, en orden de lectura). */
  function pumpProbes(list) {
    if (dead || paused || typeof AbortController !== 'function') return;
    for (const e of list) {
      if (probes.size >= PROBE_CONCURRENCY) break;
      if (e.resolved || probed.has(e.id) || probes.has(e.id) || !e.item?.url) continue;
      const ac = new AbortController();
      probes.set(e.id, ac);
      probed.add(e.id);
      probeImageSize(e.item.url, { signal: ac.signal }).then((size) => {
        probes.delete(e.id);
        if (dead || ac.signal.aborted) return;
        const cur = entries.get(e.id);
        if (size && cur === e && !cur.resolved) {
          rememberRatio(e.item.id, size.ratio);
          try { e.item._ratio = size.ratio; } catch { /* objeto congelado: basta la caché */ }
          cur.resolved = true;
        }
        schedule({ anchor: true });      // tras cada sonda: coloca lo nuevo y lanza la siguiente
      });
    }
  }
  function abortProbes() {
    for (const [id, ac] of probes) { ac.abort(); probed.delete(id); }
    probes.clear();
  }

  /** Vigila solo la tarjeta de la frontera: si está a la vista y tarda muchísimo, se revela con la proporción de reserva (imagen entera). */
  function trackFrontier(e) {
    if (!e) { stopFrontier(); return; }
    if (front.id === e.id) return;
    stopFrontier();
    front.id = e.id;
    if (typeof IntersectionObserver !== 'function') return;
    front.io = new IntersectionObserver((list) => {
      if (!list.some((en) => en.isIntersecting) || front.timer) return;
      front.timer = setTimeout(() => {
        front.timer = 0;
        const cur = entries.get(front.id);
        if (cur && !cur.resolved) { cur.resolved = true; schedule({ anchor: true }); }
      }, FRONT_TIMEOUT);
    }, { rootMargin: '400px 0px 400px 0px' });
    front.io.observe(e.el);
  }
  function stopFrontier() {
    clearTimeout(front.timer); front.timer = 0;
    front.io?.disconnect(); front.io = null;
    front.id = '';
  }

  /** Vuelve a observar el final: cada tanda comprueba si la siguiente también hace falta (sin escuchar el scroll). */
  function watchEnd() {
    if (!io || dead || paused) return;
    io.unobserve(sentinel);
    io.observe(sentinel);
  }

  function loadMore() {
    if (limit < items.length) {
      limit = Math.min(items.length, limit + Math.max(batch, cols * 7));
      reconcile();
      layout();
    } else if (!needMoreFired) {
      needMoreFired = true;
      onNeedMore?.();
    }
  }

  function connect() {
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => { if (container.clientWidth !== lastW) schedule(); });
      ro.observe(container);
    }
    if (progressive && typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver((list) => { if (list.some((en) => en.isIntersecting)) loadMore(); }, { rootMargin: '0px 0px 1000px 0px' });
      io.observe(sentinel);
    }
    offSize = onMosaicSize(() => { if (!dead && !paused) applySize(); });
    window.addEventListener('scroll', onScroll, { passive: true });
  }
  function disconnect() {
    ro?.disconnect(); ro = null;
    io?.disconnect(); io = null;
    offSize?.(); offSize = null;
    if (watchingH) { window.removeEventListener('resize', onWindowResize); watchingH = false; }
    window.removeEventListener('scroll', onScroll);
    if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
    stopFrontier();
    abortProbes();
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }

  /** Cambió «Compacta/Amplia»: otro ancho de columna → las miniaturas se piden de nuevo con el ancho nuevo (casi todo ya está en caché). */
  function applySize() {
    container.dataset.size = mosaicSize;
    lastW = 0;
    for (const e of entries.values()) e.el.remove();
    entries.clear();
    order = [];
    colW = 0;
    reconcile();
    layout();
  }
  connect();

  return {
    /** Sustituye la lista. Las tarjetas con el mismo objeto de datos se reutilizan; las demás se crean o se retiran. */
    setItems(next) {
      const list = Array.isArray(next) ? next : [];
      const had = new Set(order.map((e) => e.id));
      const kept = list.reduce((n, it) => n + (had.has(String(it.id)) ? 1 : 0), 0);
      const sameSet = had.size > 0 && kept >= had.size * 0.6;
      items = list;
      needMoreFired = false;
      const first = Math.max(batch, cols * 7);
      limit = progressive ? Math.min(list.length, sameSet ? Math.max(limit, first) : first) : list.length;
      reconcile();
      layout();
      if (!container.clientWidth) schedule();
    },
    setDensity(next) {
      if (next === density) return;
      density = next;
      container.dataset.density = next;
      layout();
    },
    relayout() { layout(); },
    /** Asegura que el recuerdo esté montado y devuelve su tarjeta (para devolver el foco / el scroll tras el visor). */
    revealItem(id) {
      const key = String(id);
      const idx = items.findIndex((it) => String(it.id) === key);
      if (idx < 0) return null;
      if (idx >= limit) { limit = Math.min(items.length, idx + 1 + Math.ceil(batch / 2)); reconcile(); layout(); }
      const e = entries.get(key);
      if (e) attachEntry(e);
      return e?.el || null;
    },
    getCard: (id) => { const e = entries.get(String(id)); if (e) attachEntry(e); return e?.el || null; },
    /** Columnas y ancho de columna actuales (informativo, para pruebas y diagnóstico). */
    metrics: () => ({ cols, colW, mounted: order.length, attached: order.filter((e) => e.attached).length, revealed: order.filter((e) => !e.pending).length, size: mosaicSize, mode }),
    /** Monta tandas hasta que el mosaico mida al menos `px` (para restaurar una posición de scroll profunda). */
    fillTo(px) {
      let guard = 0;
      while (limit < items.length && guard < 60 && (parseFloat(container.style.height) || 0) < px) {
        limit = Math.min(items.length, limit + Math.max(batch, cols * 7));
        reconcile();
        layout();
        guard += 1;
      }
    },
    /** Descarta todas las tarjetas y las vuelve a crear (p. ej. cambió el tamaño de un álbum y las insignias quedaron viejas). */
    invalidate() {
      for (const e of entries.values()) e.el.remove();
      entries.clear();
      order = [];
      reconcile();
      layout();
    },
    /** Libera observadores mientras la vista está oculta; resume() los restablece. */
    pause() { paused = true; disconnect(); },
    resume() {
      if (!paused || dead) return;
      paused = false;
      lastW = 0;
      connect();
      if (container.dataset.size !== mosaicSize) applySize(); else layout();
    },
    destroy() {
      dead = true;
      disconnect();
      clearTimeout(freshTimer);
      for (const timer of gentleTimers) clearTimeout(timer);
      gentleTimers.clear();
      for (const e of entries.values()) e.el.remove();
      entries.clear();
      order = [];
      sentinel.remove();
      fill.layer?.remove(); fill.layer = null; fill.pool = [];
      container.classList.remove('gg-masonry', 'is-gentle');
      container.removeAttribute('data-narrow');
      container.removeAttribute('data-few');
      container.style.height = '';
    },
  };
}
