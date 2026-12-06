// Servicio de imágenes de Recuerdos 2.0 (docs/gallery-architecture.md §5).
//
//  · Qué URL pedir para cada tamaño (tarjeta, visor, miniatura del visor) con una cadena de alternativas controlada:
//      v2   → derivados propios  v2-<op>-480.webp / v2-<op>-1440.webp  →  original
//      viejo→ transformación de Supabase (solo si el «plan B» de services/photos.js no la descartó)  →  original
//    Nunca se piden derivados de fotos históricas (no existen) y nunca se genera una URL de transformación inválida.
//  · Memoria de URLs que fallaron (no se repiten) y registro de qué recuerdos necesitan un derivado.
//  · Proporciones reales persistentes (evitan saltos de diseño), sondeo de cabecera para conocerlas sin bajar el original y precarga acotada.
//    Las miniaturas del mosaico se piden con `fitThumbUrl` (resize=contain: NUNCA recorta) y solo se guarda una proporción medida
//    de una fuente NO recortada.
//  · Preparación al subir: orientación EXIF, WebP 1440 y 480 px, HEIC bajo demanda, fecha de captura (solo EXIF fiable).
//
// Todo lo que toca el navegador se comprueba antes de usarse, de modo que las pruebas en Node funcionan con dobles.
import { fitThumbUrl, rememberThumbSupport, resetThumbSupport, v2DerivativeUrl } from '../services/photos.js';
import { throughGuard } from '../services/read-only.js';
import { SUPABASE } from '../config.js';
import { ENV } from '../env.js';

/* ── Constantes ───────────────────────────────────────────────────────────────────────────── */
export const IMAGE_LIMITS = Object.freeze({
  display: 1440, // lado largo de la versión de visualización
  thumbWidth: 480, // ancho máximo de la miniatura
  thumbMaxHeight: 720, // alto máximo de la miniatura (limita las verticales extremas)
  quality: Object.freeze({ display: 0.82, thumb: 0.78 }),
});
/** Proporción (ancho/alto) de RESERVA: solo para colocar sin ver (tarjeta oculta) o una foto rota. Nunca se enseña una foto con ella
 *  salvo pasado un tiempo largo y siempre con object-fit: contain (la vista lo decide). */
export const PROVISIONAL_RATIO = 3 / 4;

// v2: la v1 pudo guardar proporciones de miniaturas RECORTADAS por el servidor (cuadradas); se ignora y se retira.
const KEYS = Object.freeze({ ratio: 'zamge.gallery.ratio.v2', needs: 'zamge.gallery.needs.v1' });
const LEGACY_KEYS = Object.freeze({ [KEYS.ratio]: ['zamge.gallery.ratio.v1'] });
const RATIO_CAP = 1500;
const NEEDS_CAP = 600;
const FAIL_TTL = Object.freeze({ original: 60 * 1000, derived: 30 * 60 * 1000 });
const FAIL_CAP = 2000;
const TRANSFORM_WIDTHS = [96, 160, 240, 320, 480, 640, 800, 1024, 1440];
const TRANSFORMABLE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp']);
const EXIF_READ_BYTES = 1024 * 1024;

const nowMs = () => Date.now();
const round3 = (n) => Math.round(n * 1000) / 1000;
const uniq = (list) => [...new Set(list)];

function safeStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

/* ── Persistencia pequeña y acotada (una escritura diferida por mapa, nunca un temporizador por tarjeta) ── */
function createPersistedMap(key, cap) {
  let map = null;
  let timer = null;
  const load = () => {
    if (map) return map;
    map = new Map();
    for (const old of LEGACY_KEYS[key] || []) { try { safeStorage()?.removeItem(old); } catch { /* sin almacenamiento */ } }
    try {
      const raw = JSON.parse(safeStorage()?.getItem(key) || '{}');
      if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) map.set(k, v);
    } catch { /* almacenamiento vacío o dañado: se parte de cero */ }
    return map;
  };
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    if (!map) return;
    try { safeStorage()?.setItem(key, JSON.stringify(Object.fromEntries(map))); } catch { /* sin espacio: no pasa nada */ }
  };
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(flush, 600);
    timer.unref?.();
  };
  return {
    get: (k) => load().get(String(k)),
    set(k, v) {
      const m = load();
      k = String(k);
      if (m.get(k) === v) return false;
      m.delete(k); // reinsertar = más reciente
      m.set(k, v);
      while (m.size > cap) m.delete(m.keys().next().value);
      schedule();
      return true;
    },
    entries: () => [...load().entries()],
    flush,
    reset() { clearTimeout(timer); timer = null; map = null; },
  };
}
const ratios = createPersistedMap(KEYS.ratio, RATIO_CAP);
const needs = createPersistedMap(KEYS.needs, NEEDS_CAP);

/** Escribe ya lo pendiente (úsalo en hide()/destroy() de la vista). */
export function flushImageCaches() {
  ratios.flush();
  needs.flush();
}

/* ── Memoria de URLs que fallaron ─────────────────────────────────────────────────────────── */
const failedUrls = new Map(); // url → instante en que se puede volver a intentar

/** Marca una URL como fallida. `derived`: derivados y transformaciones (probablemente 404 permanente) caducan más tarde. */
export function markImageFailed(url, { derived = false } = {}) {
  if (!url) return;
  failedUrls.delete(url);
  failedUrls.set(url, nowMs() + (derived ? FAIL_TTL.derived : FAIL_TTL.original));
  while (failedUrls.size > FAIL_CAP) failedUrls.delete(failedUrls.keys().next().value);
}

export function hasImageFailed(url) {
  const until = failedUrls.get(url);
  if (until === undefined) return false;
  if (until <= nowMs()) { failedUrls.delete(url); return false; }
  return true;
}

/** «Intentar nuevamente»: olvida las URLs fallidas (todas, o solo las dadas). */
export function clearImageFailures(urls) {
  if (!urls) return failedUrls.clear();
  for (const u of urls) failedUrls.delete(u);
}

/* ── Utilidades de URL ────────────────────────────────────────────────────────────────────── */
const HTTP_RE = /^https?:\/\//i;
const isHttpUrl = (u) => typeof u === 'string' && HTTP_RE.test(u.trim());

function urlParts(url) {
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split('/').pop() || '');
    const dot = last.lastIndexOf('.');
    return { file: last, ext: dot > 0 ? last.slice(dot + 1).toLowerCase() : '' };
  } catch {
    return { file: '', ext: '' };
  }
}

/** ¿Es un recuerdo con derivados propios? (nombre del archivo `v2-…`). */
export function isV2Item(item) {
  if (!item) return false;
  if (item._v2 === true) return true;
  const fromPath = String(item.path || '').split('/').pop() || '';
  const file = fromPath || urlParts(item.url).file;
  return /^v2-[a-z0-9]+/i.test(file);
}

/** URL de un derivado a partir de la del original: …/v2-<op>.jpg → …/v2-<op>-480.webp. Devuelve null si no es una URL v2 limpia. (Lógica compartida en services/photos.js.) */
export function derivativeUrl(originalUrl, kind) {
  return v2DerivativeUrl(originalUrl, kind);
}

const isTransformUrl = (u) => typeof u === 'string' && u.includes('/storage/v1/render/image/');
const isDerivedUrl = (u) => isTransformUrl(u) || /\/v2-[A-Za-z0-9]+-(?:1440|480)\.webp(?:\?|$)/.test(u || '');

function validTransformUrl(u) {
  try {
    const p = new URL(u);
    const w = Number(p.searchParams.get('width'));
    // Solo `resize=contain` (conserva la proporción real). Una transformación con cover/fill recorta o deforma y no se usa en el mosaico.
    return p.pathname.includes('/storage/v1/render/image/public/') && Number.isInteger(w) && w >= 1 && w <= 4000 && p.searchParams.get('resize') === 'contain';
  } catch { return false; }
}

const ceilBucket = (px) => TRANSFORM_WIDTHS.find((b) => b >= px) ?? TRANSFORM_WIDTHS[TRANSFORM_WIDTHS.length - 1];

/** URLs de transformación válidas (anchos por escalones, para que la caché reutilice peticiones). [] si no están disponibles. */
function transformUrls(url, widths) {
  if (!isHttpUrl(url) || !TRANSFORMABLE_EXT.has(urlParts(url).ext)) return [];
  const out = [];
  for (const w of widths) {
    const u = fitThumbUrl(url, w); // contain: nunca recorta. Devuelve la original si el «plan B» descartó las transformaciones o no es una URL de Storage
    if (u !== url && validTransformUrl(u)) out.push(u);
  }
  return uniq(out);
}

/** Transformaciones para un elemento de `cssPx` píxeles CSS: srcset con 1x, 2x y 3x (acotado) y la principal (2x). null si no están disponibles. */
function transformChain(url, cssPx) {
  const widths = uniq([ceilBucket(cssPx), ceilBucket(cssPx * 2), ceilBucket(Math.min(cssPx * 3, 1024))]);
  const pairs = widths.map((w) => [w, transformUrls(url, [w])[0]]).filter(([, u]) => u);
  if (!pairs.length) return null;
  return {
    primary: pairs[Math.min(1, pairs.length - 1)][1],
    srcset: pairs.map(([w, u]) => `${u} ${w}w`).join(', '),
  };
}

/* ── Registro de recuerdos que necesitan un derivado ──────────────────────────────────────── */
/** Anota que este recuerdo se está mostrando desde su original o le falta un derivado (para generarlo en una etapa posterior autorizada). */
function noteNeed(item, reason) {
  if (item?.id === undefined || item?.id === null || item.id === '') return;
  needs.set(String(item.id), reason);
}

/** Recuerdos que necesitan un derivado: [{ id, reason: 'historico'|'derivado-ausente' }]. */
export function pendingDerivatives() {
  return needs.entries().map(([id, r]) => ({ id, reason: r === 'm' ? 'derivado-ausente' : 'historico' }));
}

/* ── Selección de fuentes ─────────────────────────────────────────────────────────────────── */
const EMPTY_SOURCES = Object.freeze({ src: '', srcset: '', sizes: '', fallbacks: Object.freeze([]), kind: 'none', broken: true });

function finish(chain, { srcset = '', sizes = '', kind, preferIndex = 0, extra = {} }) {
  const live = uniq(chain.filter(Boolean)).filter((u) => !hasImageFailed(u));
  if (!live.length) return { ...EMPTY_SOURCES, sizes, ...extra };
  // Si el src preferido ya falló, se promueve el siguiente; srcset solo se conserva si todos sus candidatos siguen vivos.
  const preferred = chain[preferIndex];
  const src = live.includes(preferred) ? preferred : live[0];
  const aliveSrcset = srcset && srcset.split(',').every((c) => !hasImageFailed(c.trim().split(/\s+/)[0])) ? srcset : '';
  return {
    src,
    srcset: src === preferred ? aliveSrcset : '',
    sizes: aliveSrcset && src === preferred ? sizes : '',
    fallbacks: live.filter((u) => u !== src),
    kind: src === chain[chain.length - 1] ? 'original' : kind,
    broken: false,
    ...extra,
  };
}

const clampCss = (w, fallback = 220) => {
  const n = Number(w);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.max(Math.round(n), 32), 1600) : fallback;
};

/**
 * Fuentes para una tarjeta del mosaico (ancho CSS aproximado `cssWidth`).
 * Devuelve { src, srcset, sizes, fallbacks[], kind: 'v2'|'transform'|'original'|'none', broken }.
 */
export function cardSources(item, cssWidth = 220) {
  const url = item?.url;
  if (!isHttpUrl(url)) return { ...EMPTY_SOURCES };
  const w = clampCss(cssWidth);
  const sizes = `${w}px`;

  if (isV2Item(item)) {
    const thumb = derivativeUrl(url, 'thumb');
    const display = derivativeUrl(url, 'display');
    if (thumb) {
      // Tarjetas normales: solo la miniatura 480. Solo las muy grandes (≥ 340 px CSS) ofrecen también la de 1440.
      const srcset = display && w >= 340 ? `${thumb} 480w, ${display} 1440w` : '';
      const res = finish([thumb, url], { srcset, sizes, kind: 'v2' });
      if (res.kind === 'original') noteNeed(item, 'm');
      return res;
    }
  }

  const t = transformChain(url, w);
  if (t) {
    const res = finish([t.primary, url], { srcset: t.srcset, sizes, kind: 'transform' });
    if (res.kind === 'original') noteNeed(item, 'h');
    return res;
  }
  noteNeed(item, 'h'); // sin derivado posible: se sirve el original y queda anotado
  return finish([url], { kind: 'original' });
}

/** Fuentes para el visor: la mejor versión razonable; el original siempre queda como último recurso. */
export function viewSources(item) {
  const url = item?.url;
  if (!isHttpUrl(url)) return { ...EMPTY_SOURCES };
  const placeholder = cardSources(item, 240); // ya en caché del navegador casi siempre: sirve de marcador mientras carga
  const withHolder = (res) => ({ ...res, placeholder: placeholder.src && placeholder.src !== res.src ? placeholder.src : '' });
  if (isV2Item(item)) {
    const display = derivativeUrl(url, 'display');
    if (display) return withHolder(finish([display, url], { kind: 'v2' }));
  }
  // Histórica (sin derivados): transformación de visualización (contain: la foto entera; calidad alta) y el ORIGINAL solo como último
  // recurso. P01: antes abría y precargaba vecinas con el original completo (hasta 4,5 MB en el proyecto real) aunque las
  // transformaciones funcionan; ahora el visor aparece con la miniatura de la tarjeta y mejora a una versión de cientos de KB.
  const vt = viewTransform(url);
  return withHolder(finish(vt ? [vt, url] : [url], { kind: vt ? 'transform' : 'original' }));
}

const VIEW_QUALITY = 82;
/** Transformación para el visor: 1440 px (1920 en pantallas anchas), contain, calidad 82. null si no hay transformaciones disponibles. */
function viewTransform(url) {
  if (!isHttpUrl(url) || !TRANSFORMABLE_EXT.has(urlParts(url).ext)) return null;
  const wide = typeof window !== 'undefined' && Number(window.innerWidth) >= 1024;
  const u = fitThumbUrl(url, wide ? 1920 : 1440);   // devuelve el original si el plan B descartó las transformaciones o no es una URL de Storage
  if (u === url || !validTransformUrl(u)) return null;
  return u.replace('quality=70', `quality=${VIEW_QUALITY}`);
}

/** Fuentes para las miniaturas pequeñas del visor (`size` en píxeles CSS, 40–64 normalmente). */
export function thumbSource(item, size = 64) {
  const url = item?.url;
  if (!isHttpUrl(url)) return { ...EMPTY_SOURCES };
  const s = clampCss(size, 64);
  const sizes = `${s}px`;
  if (isV2Item(item)) {
    const thumb = derivativeUrl(url, 'thumb');
    if (thumb) return finish([thumb, url], { sizes, kind: 'v2' });
  }
  const t = transformChain(url, s);
  if (t) return finish([t.primary, url], { srcset: t.srcset, sizes, kind: 'transform' });
  return finish([url], { kind: 'original' });
}

/* ── Enlace con un <img> real: errores → siguiente alternativa, sin repetir lo que ya falló ─── */
let transformOk = 0;

function transformSucceeded() {
  if (transformOk++ === 0) rememberThumbSupport(true);
}

/** Una transformación falló. Si ninguna ha funcionado todavía en esta sesión, se descarta el servicio (plan B); si ya
 *  funcionaron otras, el problema es de esa imagen (p. ej. demasiado grande) y solo se evita esa URL. */
function transformFailed(url) {
  if (transformOk === 0) rememberThumbSupport(false, url);
}

/** Aplica unas fuentes a un <img> (sin innerHTML). */
export function applySources(img, sources) {
  if (!img || !sources) return;
  if (sources.srcset) { if (sources.sizes) img.sizes = sources.sizes; img.srcset = sources.srcset; }
  else { img.removeAttribute?.('srcset'); img.removeAttribute?.('sizes'); }
  if (sources.src) img.src = sources.src;
}

/**
 * Conecta los eventos de un <img> con la cadena de alternativas. Devuelve una función que quita los escuchas.
 * onGiveUp() se llama cuando no queda ninguna (la vista muestra «Imagen no disponible» sin quitar el recuerdo).
 */
export function bindImage(img, sources, { item, onLoad, onGiveUp, onFallback } = {}) {
  let rest = [...(sources?.fallbacks || [])];
  const onError = () => {
    const bad = img.currentSrc || img.src;
    if (bad) markImageFailed(bad, { derived: isDerivedUrl(bad) });
    if (isTransformUrl(bad)) transformFailed(bad);
    let next;
    while (rest.length) {
      const candidate = rest.shift();
      if (candidate && !hasImageFailed(candidate)) { next = candidate; break; }
    }
    if (!next) { onGiveUp?.(); return; }
    if (item && next === item.url) noteNeed(item, isV2Item(item) ? 'm' : 'h');
    img.removeAttribute?.('srcset');
    img.removeAttribute?.('sizes');
    img.src = next;
    onFallback?.(next);
  };
  const onOk = () => {
    if (isTransformUrl(img.currentSrc || img.src)) transformSucceeded();
    onLoad?.();
  };
  img.addEventListener('error', onError);
  img.addEventListener('load', onOk);
  return () => { img.removeEventListener('error', onError); img.removeEventListener('load', onOk); };
}

/* ── Proporciones reales ──────────────────────────────────────────────────────────────────── */
const validRatio = (r) => Number.isFinite(r) && r >= 0.05 && r <= 20;

/** Proporción guardada de un recuerdo (ancho/alto) o undefined. */
export function storedRatio(id) {
  const r = Number(ratios.get(id));
  return validRatio(r) ? r : undefined;
}

/** Guarda la proporción conocida (p. ej. la de una foto recién subida). */
export function rememberRatio(id, ratio) {
  if (id === undefined || id === null || id === '' || !validRatio(Number(ratio))) return false;
  return ratios.set(id, round3(Number(ratio)));
}

/** Proporción REAL conocida (guardada o medida en esta sesión) o undefined. Nunca inventa un valor. */
export function knownRatio(item) {
  return storedRatio(item?.id) ?? (validRatio(item?._ratio) ? item._ratio : undefined);
}

/** Proporción a usar ahora: la real conocida o, solo para reservar sitio, la de reserva (siempre estable para un mismo recuerdo). */
export function ratioFor(item) {
  return knownRatio(item) ?? PROVISIONAL_RATIO;
}

/** ¿Es una URL cuya imagen el servidor pudo RECORTAR? (transformación con cover/fill: su proporción no es la de la foto). */
export function isCroppedUrl(u) {
  if (!isTransformUrl(u)) return false;
  try { return new URL(u).searchParams.get('resize') !== 'contain'; } catch { return true; }
}

/**
 * Mide la imagen ya cargada, guarda la proporción real y actualiza item._ratio.
 * Solo se fía de fuentes NO recortadas (contain, derivado v2 u original): con una transformación cover devuelve null.
 * Devuelve { ratio, changed } (changed = difiere más de 1 % de la anterior: solo entonces conviene recolocar) o null si no hay datos fiables.
 */
export function measure(item, img) {
  const w = Number(img?.naturalWidth);
  const h = Number(img?.naturalHeight);
  if (!(w > 0 && h > 0)) return null;
  if (isCroppedUrl(img?.currentSrc || img?.src || '')) return null;
  const ratio = round3(w / h);
  if (!validRatio(ratio)) return null;
  const previous = knownRatio(item);
  const changed = previous === undefined || Math.abs(ratio - previous) / previous > 0.01;
  // Una diferencia de redondeo (≤ 1 %) no sustituye lo ya conocido: si no, la altura cambia 1 px y una tarjeta puede saltar de columna.
  if (!changed) return { ratio: previous, previous, changed: false };
  try { if (item) item._ratio = ratio; } catch { /* objeto congelado: se usa solo el valor devuelto */ }
  rememberRatio(item?.id, ratio);
  return { ratio, previous, changed };
}

/**
 * Resolución REAL de la foto (px) si la imagen cargada es la foto completa y no una miniatura reducida; null si no se puede saber.
 * Es el original (siempre exacto) o un derivado/transformación MÁS PEQUEÑO que el techo que se pidió (el servidor no amplía: si salió
 * más pequeño es que la foto lo es). Una miniatura que tocó su techo (480×720, 1440 o el escalón pedido) no dice nada del original.
 * La composición adaptable (adaptive-layout.js) lo usa para no mostrar una foto de poca resolución por encima de sus píxeles.
 */
export function exactNaturalSize(img) {
  if (img?.complete === false) return null;                       // aún hay una petición pendiente: naturalWidth sería el de la imagen anterior
  let w = Number(img?.naturalWidth);
  let h = Number(img?.naturalHeight);
  if (!(w > 0 && h > 0)) return null;
  const src = img.currentSrc || img.src || '';
  // Con descriptores `w` en el srcset el navegador devuelve naturalWidth/Height DIVIDIDOS por la densidad (descriptor / valor de `sizes`):
  // sin deshacerlo toda miniatura parecería medir justo lo que se le pidió. Se recupera el tamaño intrínseco.
  const set = typeof img.getAttribute === 'function' ? img.getAttribute('srcset') : '';
  if (set && src) {
    for (const part of set.split(',')) {
      const [u, d] = part.trim().split(/\s+/);
      let same = u === src;
      if (!same && u) { try { same = new URL(u, src).href === src; } catch { /* URL no analizable */ } }
      if (!same) continue;
      const desc = /^(\d+)w$/.exec(d || '');
      const css = parseFloat(img.getAttribute('sizes'));
      if (desc && css > 0) { const k = Number(desc[1]) / css; w = Math.round(w * k); h = Math.round(h * k); }
      break;
    }
  }
  if (!isDerivedUrl(src)) return { w, h };
  let ceil = null;
  if (/-480\.webp(?:\?|$)/.test(src)) ceil = { w: IMAGE_LIMITS.thumbWidth, h: IMAGE_LIMITS.thumbMaxHeight };
  else if (/-1440\.webp(?:\?|$)/.test(src)) ceil = { w: IMAGE_LIMITS.display, h: IMAGE_LIMITS.display };
  else {
    try { const rw = Number(new URL(src).searchParams.get('width')); if (rw > 0) ceil = { w: rw, h: Infinity }; } catch { /* URL no analizable */ }
  }
  return ceil && w < ceil.w * 0.98 && h < ceil.h * 0.98 ? { w, h } : null;
}

/* ── Proporción sin bajar el original: tamaño leído de la cabecera del archivo ────────────────── */
const u16be = (b, o) => (b[o] << 8) | b[o + 1];
const u32be = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u16le = (b, o) => b[o] | (b[o + 1] << 8);
const tag = (b, o, text) => [...text].every((c, i) => b[o + i] === c.charCodeAt(0));

/** Orientación EXIF (1–8) de un segmento APP1 que empieza en `start` (tras 'Exif\0\0'); 1 si no se encuentra. */
function exifOrientation(b, start, end) {
  try {
    const little = b[start] === 0x49 && b[start + 1] === 0x49;
    if (!little && !(b[start] === 0x4d && b[start + 1] === 0x4d)) return 1;
    const r16 = (o) => (little ? u16le(b, o) : u16be(b, o));
    const r32 = (o) => (little ? (u16le(b, o) | (u16le(b, o + 2) << 16)) >>> 0 : u32be(b, o));
    if (r16(start + 2) !== 42) return 1;
    const ifd = start + r32(start + 4);
    if (ifd + 2 > end) return 1;
    const count = Math.min(r16(ifd), 256);
    for (let i = 0; i < count; i += 1) {
      const e = ifd + 2 + i * 12;
      if (e + 12 > end) break;
      if (r16(e) === 0x0112) { const v = r16(e + 8); return v >= 1 && v <= 8 ? v : 1; }
    }
  } catch { /* EXIF dañado */ }
  return 1;
}

function jpegDims(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  let orientation = 1;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) { i += 1; continue; }
    const m = b[i + 1];
    if (m === 0xff) { i += 1; continue; }                                    // relleno
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd9)) { i += 2; continue; }       // marcadores sin longitud
    if (m === 0xda) return null;                                              // empieza la imagen: ya no hay cabecera
    const len = u16be(b, i + 2);
    if (len < 2) return null;
    if (m === 0xe1 && tag(b, i + 4, 'Exif\0\0')) orientation = exifOrientation(b, i + 10, Math.min(i + 2 + len, b.length));
    const isSof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
    if (isSof) {
      if (i + 9 > b.length) return null;
      const hh = u16be(b, i + 5);
      const ww = u16be(b, i + 7);
      if (!(ww > 0 && hh > 0)) return null;
      return orientation >= 5 ? { w: hh, h: ww } : { w: ww, h: hh };         // 5–8: la foto se muestra girada 90°
    }
    i += 2 + len;
  }
  return null;
}

function pngDims(b) {
  if (b.length < 24 || !tag(b, 12, 'IHDR')) return null;
  const w = u32be(b, 16);
  const h = u32be(b, 20);
  return w > 0 && h > 0 ? { w, h } : null;
}

function webpDims(b) {
  if (b.length < 30 || !tag(b, 0, 'RIFF') || !tag(b, 8, 'WEBP')) return null;
  if (tag(b, 12, 'VP8X')) return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
  if (tag(b, 12, 'VP8L')) {
    if (b[20] !== 0x2f) return null;
    return { w: 1 + (((b[22] & 0x3f) << 8) | b[21]), h: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
  }
  if (tag(b, 12, 'VP8 ')) {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { w: u16le(b, 26) & 0x3fff, h: u16le(b, 28) & 0x3fff };
  }
  return null;
}

/**
 * Tamaño con el que el navegador MOSTRARÁ la imagen (ancho × alto, con la orientación EXIF aplicada) leído de los primeros bytes de un
 * JPEG, PNG o WebP. Función pura. Devuelve { w, h, ratio } o null si aún no hay bytes suficientes o el formato no se reconoce.
 */
export function parseImageSize(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  const d = jpegDims(b) || pngDims(b) || webpDims(b);
  return d && d.w > 0 && d.h > 0 ? { w: d.w, h: d.h, ratio: round3(d.w / d.h) } : null;
}

const PROBE_BYTES = 64 * 1024;

/**
 * «Plan B» (sin transformaciones): conoce la proporción SIN bajar el original. Pide solo los primeros 64 KB con `Range` (cabecera
 * permitida por CORS sin preflight); si el servidor ignora Range y responde 200, se corta la lectura a los 64 KB.
 * Devuelve { w, h, ratio } o null (sin red, sin CORS, formato desconocido: entonces se usa la carga normal de la imagen).
 */
export async function probeImageSize(url, { signal, fetchImpl, bytes = PROBE_BYTES } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  if (!isHttpUrl(url) || typeof doFetch !== 'function') return null;
  const ac = new AbortController();
  const relay = () => ac.abort();
  if (signal?.aborted) return null;
  signal?.addEventListener('abort', relay, { once: true });
  try {
    const res = await doFetch(throughGuard(url, ENV, SUPABASE.projectUrl), { headers: { Range: `bytes=0-${bytes - 1}` }, signal: ac.signal, credentials: 'omit' });
    if (!res.ok) return null;
    const reader = res.body?.getReader?.();
    if (!reader) return parseImageSize(new Uint8Array(await res.arrayBuffer()).subarray(0, bytes));
    let got = new Uint8Array(0);
    try {
      while (got.length < bytes) {
        const { value, done } = await reader.read();
        if (done) break;
        const merged = new Uint8Array(got.length + value.length);
        merged.set(got); merged.set(value, got.length);
        got = merged;
        const size = parseImageSize(got);
        if (size) return size;
      }
      return parseImageSize(got);
    } finally {
      try { reader.cancel(); } catch { /* ya cerrado */ }
      ac.abort();   // si el servidor mandó el archivo entero, deja de bajarlo
    }
  } catch {
    return null;
  } finally {
    signal?.removeEventListener('abort', relay);
  }
}

/* ── Precarga acotada ─────────────────────────────────────────────────────────────────────── */
const PRELOAD_MAX = 2;
const PRELOAD_HOLD = 2; // imágenes decodificadas que se retienen (anterior/siguiente), no más
const preload_ = { queue: [], active: 0, inflight: new Map(), done: new Set(), bad: new Set(), held: [] };

function connectionAllows() {
  try {
    const c = globalThis.navigator?.connection;
    if (!c) return true;
    return !(c.saveData || c.effectiveType === 'slow-2g' || c.effectiveType === '2g');
  } catch { return true; }
}

function pumpPreload() {
  while (preload_.active < PRELOAD_MAX && preload_.queue.length) {
    const job = preload_.queue.shift();
    if (job.handle.cancelled || preload_.inflight.has(job.url)) continue;
    const img = job.create();
    job.img = img;
    preload_.active++;
    preload_.inflight.set(job.url, job);
    const end = (ok) => {
      if (job.ended) return;
      job.ended = true;
      img.onload = img.onerror = null;
      preload_.inflight.delete(job.url);
      preload_.active--;
      if (ok) {
        preload_.done.add(job.url);
        if (preload_.done.size > 120) preload_.done.delete(preload_.done.values().next().value);
        preload_.held.push(img);
        while (preload_.held.length > PRELOAD_HOLD) preload_.held.shift();
      } else if (!job.cancelledEnd) {
        preload_.bad.add(job.url); // un fallo de precarga NO marca la URL como fallida para el visor (puede ser pasajero)
        if (preload_.bad.size > 200) preload_.bad.delete(preload_.bad.values().next().value);
      }
      pumpPreload();
    };
    job.end = end;
    img.decoding = 'async';
    img.onload = () => end(true);
    img.onerror = () => end(false);
    img.src = job.url;
  }
}

/**
 * Precarga unas pocas URLs (anterior/siguiente del visor): máx. 2 a la vez, sin repetir, sin conexión lenta ni ahorro de datos.
 * Devuelve { cancel() } para abandonar lo que aún no empezó y detener lo que está en curso.
 */
export function preload(urls, { createImage, force = false } = {}) {
  const handle = {
    cancelled: false,
    cancel() {
      this.cancelled = true;
      for (const job of preload_.inflight.values()) {
        if (job.handle !== this || job.ended) continue;
        job.cancelledEnd = true;
        try { job.img.src = ''; } catch { /* sin acceso */ }
        job.end?.(false);
      }
    },
  };
  if (!force && !connectionAllows()) return handle;
  const create = createImage || (() => new Image());
  for (const url of uniq(Array.isArray(urls) ? urls : [urls])) {
    if (!isHttpUrl(url) || preload_.done.has(url) || preload_.bad.has(url) || preload_.inflight.has(url) || hasImageFailed(url)) continue;
    preload_.queue.push({ url, handle, create });
  }
  pumpPreload();
  return handle;
}

/* ── EXIF: solo la fecha de captura ───────────────────────────────────────────────────────── */
// Parser propio y mínimo. Lee ÚNICAMENTE DateTimeOriginal (0x9003) y, si falta, CreateDate/DateTimeDigitized (0x9004).
// Nunca usa DateTime de IFD0 (0x0132: fecha de modificación) ni la fecha del archivo, y NO lee el bloque GPS (0x8825).
const TAG_EXIF_IFD = 0x8769;
const TAG_DATETIME_ORIGINAL = 0x9003;
const TAG_CREATE_DATE = 0x9004;

function tiffReader(u8, start, end) {
  if (start + 8 > end) return null;
  const order = String.fromCharCode(u8[start], u8[start + 1]);
  const little = order === 'II';
  if (!little && order !== 'MM') return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const u16 = (o) => dv.getUint16(o, little);
  const u32 = (o) => dv.getUint32(o, little);
  if (u16(start + 2) !== 42) return null;
  return { dv, u16, u32, little, start, end };
}

/** Recorre una IFD y devuelve { [tag]: entrada } solo de las etiquetas pedidas. Todo con límites comprobados. */
function readIfd(t, ifdOffset, wanted) {
  const found = {};
  const at = t.start + ifdOffset;
  if (ifdOffset < 8 || at + 2 > t.end) return found;
  const count = t.u16(at);
  if (count > 512) return found;
  for (let i = 0; i < count; i++) {
    const e = at + 2 + i * 12;
    if (e + 12 > t.end) break;
    const tag = t.u16(e);
    if (wanted.includes(tag)) found[tag] = { type: t.u16(e + 2), count: t.u32(e + 4), valueAt: e + 8 };
  }
  return found;
}

function asciiAt(t, entry) {
  if (entry.type !== 2 || entry.count < 10 || entry.count > 64) return null;
  const from = entry.count > 4 ? t.start + t.u32(entry.valueAt) : entry.valueAt;
  if (from < t.start || from + entry.count > t.end) return null;
  let s = '';
  for (let i = 0; i < entry.count; i++) {
    const c = t.dv.getUint8(from + i);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

/** 'YYYY:MM:DD HH:MM:SS' → 'YYYY-MM-DD' si es una fecha real, no futura y razonable; si no, null. */
export function parseExifDateString(text, now = new Date()) {
  const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?\s*$/.exec(String(text || '').replace(/\0/g, '').trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1990 || mo < 1 || mo > 12 || d < 1) return null;
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null; // 31 de febrero, etc.
  const tomorrow = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (probe.getTime() > tomorrow) return null; // la cámara tenía mal el reloj: no se sugiere una fecha futura
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function dateFromTiff(u8, start, end, now) {
  try {
    const t = tiffReader(u8, start, end);
    if (!t) return null;
    const ifd0 = readIfd(t, t.u32(start + 4), [TAG_EXIF_IFD]);
    const ptr = ifd0[TAG_EXIF_IFD];
    if (!ptr || ptr.type !== 4) return null;
    const exif = readIfd(t, t.u32(ptr.valueAt), [TAG_DATETIME_ORIGINAL, TAG_CREATE_DATE]);
    for (const tag of [TAG_DATETIME_ORIGINAL, TAG_CREATE_DATE]) {
      if (!exif[tag]) continue;
      const date = parseExifDateString(asciiAt(t, exif[tag]), now);
      if (date) return date;
    }
  } catch { /* EXIF dañado: se ignora */ }
  return null;
}

function findBytes(u8, pattern, from = 0) {
  outer: for (let i = from; i <= u8.length - pattern.length; i++) {
    for (let j = 0; j < pattern.length; j++) if (u8[i + j] !== pattern[j]) continue outer;
    return i;
  }
  return -1;
}

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"

function dateFromJpeg(u8, now) {
  let p = 2;
  while (p + 4 <= u8.length) {
    if (u8[p] !== 0xff) { p++; continue; }
    const marker = u8[p + 1];
    if (marker === 0xff) { p++; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { p += 2; continue; }
    if (marker === 0xda || marker === 0xd9) break; // empieza la imagen: ya no hay metadatos
    const len = (u8[p + 2] << 8) | u8[p + 3];
    if (len < 2) return null;
    if (marker === 0xe1 && EXIF_HEADER.every((b, i) => u8[p + 4 + i] === b)) {
      const date = dateFromTiff(u8, p + 10, Math.min(p + 2 + len, u8.length), now);
      if (date) return date;
    }
    p += 2 + len;
  }
  return null;
}

// Cabeceras TIFF con la primera IFD en el desplazamiento 8 (lo habitual): little-endian «II*\0» y big-endian «MM\0*».
const TIFF_LE = [0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00];
const TIFF_BE = [0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08];

function dateFromHeic(u8, now) {
  // HEIC/HEIF: el bloque Exif es un elemento del contenedor. Sin analizar todo el contenedor se busca «Exif\0\0» + TIFF
  // y, para los codificadores que omiten ese prefijo, la cabecera TIFF directamente. Pocos intentos y todo acotado.
  let tries = 0;
  for (const [pattern, skip] of [[EXIF_HEADER, 6], [TIFF_LE, 0], [TIFF_BE, 0]]) {
    let from = 0;
    while (tries < 12) {
      const i = findBytes(u8, pattern, from);
      if (i < 0) break;
      tries++;
      const date = dateFromTiff(u8, i + skip, u8.length, now);
      if (date) return date;
      from = i + 1;
    }
  }
  return null;
}

/** Fecha de captura a partir de los primeros bytes de un archivo (JPEG o HEIC/HEIF). Función pura. */
export function parseExifDate(bytes, { now = new Date() } = {}) {
  try {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.length < 12) return null;
    if (u8[0] === 0xff && u8[1] === 0xd8) return dateFromJpeg(u8, now);
    const brand = String.fromCharCode(u8[4], u8[5], u8[6], u8[7]);
    if (brand === 'ftyp') return dateFromHeic(u8, now);
  } catch { /* archivo ilegible */ }
  return null;
}

/**
 * Fecha de captura 'YYYY-MM-DD' o null. Acepta File/Blob/ArrayBuffer/Uint8Array. NUNCA usa la fecha de modificación del archivo
 * ni la de subida, y no lee coordenadas GPS: si no hay una fecha de captura fiable en el archivo, devuelve null.
 */
export async function readExifDate(input, opts = {}) {
  try {
    let buf = input;
    if (input && typeof input.slice === 'function' && typeof input.arrayBuffer === 'function') {
      buf = await input.slice(0, EXIF_READ_BYTES).arrayBuffer();
    }
    return parseExifDate(buf, opts);
  } catch {
    return null;
  }
}

/* ── Formatos admitidos ───────────────────────────────────────────────────────────────────── */
const TYPE_KIND = {
  'image/jpeg': 'jpeg', 'image/jpg': 'jpeg', 'image/pjpeg': 'jpeg',
  'image/png': 'png', 'image/webp': 'webp',
  'image/heic': 'heic', 'image/heif': 'heic', 'image/heic-sequence': 'heic', 'image/heif-sequence': 'heic',
};
const EXT_KIND = { jpg: 'jpeg', jpeg: 'jpeg', jpe: 'jpeg', png: 'png', webp: 'webp', heic: 'heic', heif: 'heic', hif: 'heic' };
const KIND_INFO = { jpeg: { type: 'image/jpeg', ext: 'jpg' }, png: { type: 'image/png', ext: 'png' }, webp: { type: 'image/webp', ext: 'webp' } };

const extOf = (name) => {
  const s = String(name || '').toLowerCase();
  const dot = s.lastIndexOf('.');
  return dot > 0 ? s.slice(dot + 1) : '';
};

/** 'jpeg' | 'png' | 'webp' | 'heic' | null (según el tipo declarado y, si falta, la extensión). */
export function imageKind(file) {
  if (!file) return null;
  const type = String(file.type || '').toLowerCase().trim();
  if (TYPE_KIND[type]) return TYPE_KIND[type];
  if (type && type !== 'application/octet-stream') return null; // tipo declarado y no admitido (gif, pdf…)
  return EXT_KIND[extOf(file.name)] || null;
}

/** ¿Hay un conversor HEIC listo? (heic2any ya cargado). */
export function heicReady() {
  return typeof globalThis.heic2any === 'function';
}

/** Carga el conversor HEIC bajo demanda (1,3 MB, solo si hay un archivo HEIC). true si quedó disponible. */
export async function ensureHeicConverter({ load } = {}) {
  if (heicReady()) return true;
  try {
    const loader = load || (async () => (await import('../services/vendor.js')).heic2any());
    await loader();
  } catch { /* sin red o bloqueado: se informará al usuario */ }
  return heicReady();
}

/** JPEG/PNG/WebP siempre; HEIC/HEIF solo si de verdad se puede convertir (conversor ya cargado). */
export function isSupportedImage(file) {
  const kind = imageKind(file);
  if (!kind) return false;
  return kind === 'heic' ? heicReady() : true;
}

/** Igual que isSupportedImage, pero carga el conversor HEIC si hace falta. { ok, reason?: 'no-imagen'|'heic-no-disponible' }. */
export async function checkImageSupport(file, opts) {
  const kind = imageKind(file);
  if (!kind) return { ok: false, reason: 'no-imagen' };
  if (kind === 'heic' && !(await ensureHeicConverter(opts))) return { ok: false, reason: 'heic-no-disponible' };
  return { ok: true };
}

/* ── Preparación para subir ───────────────────────────────────────────────────────────────── */
const fail = (code, message) => Object.assign(new Error(message), { code });

const scaled = (w, h, s) => ({ w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) });

/** Tamaños de los derivados (función pura). null = no hace falta (la imagen ya es pequeña: no se recodifica). */
export function planDerivatives(width, height) {
  if (!(width > 0 && height > 0)) return { display: null, thumb: null };
  const long = Math.max(width, height);
  const display = long > IMAGE_LIMITS.display ? scaled(width, height, IMAGE_LIMITS.display / long) : null;
  const ts = Math.min(IMAGE_LIMITS.thumbWidth / width, IMAGE_LIMITS.thumbMaxHeight / height, 1);
  const thumb = ts < 1 ? scaled(width, height, ts) : null;
  return { display, thumb };
}

/** Escalones intermedios para reducir mucho una imagen sin aliasing (cada paso reduce como máximo a la mitad). */
export function stepSizes(sw, sh, tw, th) {
  const steps = [];
  let w = sw;
  let h = sh;
  while (w / 2 >= tw && h / 2 >= th) {
    w = Math.ceil(w / 2);
    h = Math.ceil(h / 2);
    steps.push({ w, h });
  }
  steps.push({ w: tw, h: th });
  return steps;
}

/** Entorno de navegador (decodificar con la orientación EXIF y codificar a WebP). Sustituible en pruebas. */
function browserEnv() {
  const makeCanvas = (w, h) => {
    if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  const toBlob = (canvas, type, quality) => (typeof canvas.convertToBlob === 'function'
    ? canvas.convertToBlob({ type, quality })
    : new Promise((resolve) => canvas.toBlob(resolve, type, quality)));

  return {
    async decode(blob) {
      if (typeof createImageBitmap === 'function') {
        for (const options of [{ imageOrientation: 'from-image' }, undefined]) {
          try {
            const bmp = await (options ? createImageBitmap(blob, options) : createImageBitmap(blob));
            return { width: bmp.width, height: bmp.height, source: bmp, close: () => bmp.close?.() };
          } catch { /* se prueba la siguiente alternativa */ }
        }
      }
      const url = URL.createObjectURL(blob);
      try {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        await img.decode(); // <img> aplica la orientación EXIF por omisión
        return { width: img.naturalWidth, height: img.naturalHeight, source: img, close() {} };
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    async encode(decoded, w, h, type, quality) {
      let source = decoded.source;
      let sw = decoded.width;
      let sh = decoded.height;
      const temp = [];
      try {
        for (const step of stepSizes(sw, sh, w, h)) {
          const canvas = makeCanvas(step.w, step.h);
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(source, 0, 0, sw, sh, 0, 0, step.w, step.h);
          temp.push(canvas);
          source = canvas;
          sw = step.w;
          sh = step.h;
        }
        return await toBlob(source, type, quality);
      } finally {
        for (const c of temp) { c.width = 0; c.height = 0; } // libera la memoria del lienzo enseguida
      }
    },
    createObjectURL: (blob) => URL.createObjectURL(blob),
  };
}

async function defaultConvertHeic(file) {
  if (!(await ensureHeicConverter())) {
    throw fail('heic-no-disponible', 'No se pudo cargar el conversor de fotos HEIC. Revisa tu conexión o pasa la foto a JPG.');
  }
  try {
    const out = await globalThis.heic2any({ blob: file, toType: 'image/jpeg', quality: 0.88 });
    const blob = Array.isArray(out) ? out[0] : out;
    if (!blob || !blob.size) throw new Error('vacío');
    return blob;
  } catch {
    throw fail('heic-fallo', 'No pude convertir esa foto HEIC. Pásala a JPG o PNG y vuelve a intentarlo.');
  }
}

// Una sola preparación pesada a la vez (decodificar 12 MP ×N en paralelo agota la memoria de un móvil).
let prepareChain = Promise.resolve();
function exclusive(fn) {
  const run = prepareChain.then(fn, fn);
  prepareChain = run.catch(() => {});
  return run;
}

const prepared = new WeakMap(); // File → Promise<núcleo>: el formulario y la subida comparten el mismo trabajo

async function prepareCore(file, env, { onPhase, now }) {
  const kind = imageKind(file);
  if (!kind) throw fail('no-imagen', 'Ese archivo no parece una foto compatible (JPG, PNG, WebP o HEIC).');
  const takenAt = await readExifDate(file, { now }); // del archivo ORIGINAL, antes de convertir (la conversión suele borrar el EXIF)

  let blob = file;
  let converted;
  if (kind === 'heic') {
    onPhase('converting');
    blob = await (env.convertHeic || defaultConvertHeic)(file);
    converted = 'heic';
  }
  const info = kind === 'heic' ? KIND_INFO.jpeg : KIND_INFO[kind];
  const originalType = blob.type && blob.type.startsWith('image/') ? blob.type : info.type;

  onPhase('optimizing');
  let decoded;
  try {
    decoded = await env.decode(blob);
    if (!(decoded?.width > 0 && decoded?.height > 0)) throw new Error('sin dimensiones');
  } catch {
    throw fail('decodificar', 'No pude abrir esa imagen en este dispositivo.');
  }

  try {
    const { width, height } = decoded;
    const plan = planDerivatives(width, height);
    const derivatives = { display: 'omitido', thumb: 'omitido' };
    let display;
    let thumb;
    let webpOk = true;
    const make = async (name, size) => {
      if (!size) return undefined; // imagen pequeña: no se recodifica
      if (!webpOk) { derivatives[name] = 'no-disponible'; return undefined; }
      try {
        const q = IMAGE_LIMITS.quality[name];
        const out = await env.encode(decoded, size.w, size.h, 'image/webp', q);
        if (!out || !out.size) { derivatives[name] = 'fallo'; return undefined; }
        if (out.type !== 'image/webp') { webpOk = false; derivatives[name] = 'no-disponible'; return undefined; } // el navegador no codifica WebP
        derivatives[name] = 'listo';
        return out;
      } catch {
        derivatives[name] = 'fallo';
        return undefined;
      }
    };
    display = await make('display', plan.display);
    thumb = await make('thumb', plan.thumb);

    const out = { original: blob, originalType, ext: info.ext, width, height, derivatives };
    if (display) out.display = display;
    if (thumb) out.thumb = thumb;
    if (takenAt) out.takenAt = takenAt;
    if (converted) out.converted = converted;
    return out;
  } finally {
    decoded.close?.();
  }
}

/**
 * Prepara una foto para subirla: original intacto (HEIC → JPEG), versión de visualización 1440 px y miniatura 480 px en WebP
 * (solo si la imagen es mayor; nunca se recodifica una imagen pequeña), respetando la orientación EXIF.
 * Devuelve { original, originalType, ext, display?, thumb?, width, height, takenAt?, converted?, derivatives, previewUrl? }.
 * `previewUrl` es un Object URL de la miniatura: quien lo recibe debe liberarlo con revokePreview(). Pasa { preview: false } para no crearlo.
 * Lanza Error con `code`: 'no-imagen' | 'heic-no-disponible' | 'heic-fallo' | 'decodificar'.
 * onPhase('converting'|'optimizing') informa de la fase en curso (solo a quien inicia el trabajo).
 */
export async function prepareForUpload(file, opts = {}) {
  const env = opts.env || browserEnv();
  const onPhase = typeof opts.onPhase === 'function' ? opts.onPhase : () => {};
  const useMemo = opts.cache !== false && file && typeof file === 'object';
  let core;
  if (useMemo && prepared.has(file)) {
    core = await prepared.get(file);
  } else {
    const job = exclusive(() => prepareCore(file, env, { onPhase, now: opts.now }));
    if (useMemo) {
      prepared.set(file, job);
      job.catch(() => prepared.delete(file));
    }
    core = await job;
  }
  const result = { ...core };
  if (opts.preview !== false) {
    try { result.previewUrl = env.createObjectURL?.(core.thumb || core.display || core.original); } catch { /* sin vista previa */ }
  }
  return result;
}

/** Libera un Object URL creado por prepareForUpload. */
export function revokePreview(url) {
  try { if (url) URL.revokeObjectURL(url); } catch { /* ya liberado */ }
}

/** Olvida el trabajo guardado de un archivo (cuando ya no se va a subir). */
export function releasePrepared(file) {
  if (file && typeof file === 'object') prepared.delete(file);
}

/* ── Solo pruebas ─────────────────────────────────────────────────────────────────────────── */
export function __resetForTests() {
  failedUrls.clear();
  ratios.reset();
  needs.reset();
  transformOk = 0;
  resetThumbSupport();
  preload_.queue.length = 0;
  preload_.inflight.clear();
  preload_.done.clear();
  preload_.bad.clear();
  preload_.held.length = 0;
  preload_.active = 0;
}
