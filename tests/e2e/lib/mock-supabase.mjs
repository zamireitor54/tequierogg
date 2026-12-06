// Supabase SIMULADO con estado (en memoria, solo Node) para las pruebas de navegador de ZAMGE 2.0.
//
//  · Nada sale a la red: el arnés (harness.mjs) entrega aquí toda petición dirigida a *.supabase.co.
//  · Tablas `photos` y `profiles` con GET/POST/PATCH/DELETE (filtros eq/in/…, select, order, limit/offset, upsert,
//    Prefer: return=representation, objeto único), políticas de escritura simuladas y esquema configurable.
//  · Storage del bucket `recuerdos`: subida (POST/PUT, 409 si existe y no hay x-upsert), borrado, lectura pública
//    con imágenes simuladas de PROPORCIONES VARIADAS (el nombre del archivo lleva el tamaño: `sim-<id>-<ancho>x<alto>.svg`).
//  · Auth: sesión precargada (formato de supabase-js 2.100.1), inicio de sesión con contraseña, refresco, cierre de sesión.
//  · Fallos inyectables, latencia opcional y registro de peticiones.
// No simula RLS real (solo una política sencilla y configurable): jamás da por verificado el RLS de producción.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createAlbumsPlugin, applySchema, albumsMissingResponse } from './mock-albums.mjs'; // Misión 03.1: álbumes independientes (esquema v2)
import { createLettersPlugin, lettersMissingResponse } from './mock-letters.mjs'; // Misión 04: cartas nuevas (opción lettersSchema: 'v2'; por omisión las tablas no existen)

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');

export const SUPA_URL = 'https://zimiyyxsomgovctbnhdy.supabase.co';
export const PROJECT_REF = 'zimiyyxsomgovctbnhdy';
/** Clave de localStorage donde supabase-js 2.100.1 guarda la sesión. */
export const SESSION_KEY = `sb-${PROJECT_REF}-auth-token`;
export const DEFAULT_PASSWORD = 'zamge-prueba';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/* ═══ Datos de prueba (ficticios) ═══════════════════════════════════════════════════════════════ */

const PLACES = ['Mosquera', 'Funza', 'Bogotá', 'Madrid', 'Parque Principal', 'Chía', 'Zona T', 'Usaquén'];

/** Generador pseudoaleatorio determinista (mulberry32). */
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fotos del arnés original (se conservan tal cual para no mover las pruebas de Inicio). */
function legacyPhotos(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    url: `${SUPA_URL}/storage/v1/object/public/recuerdos/recuerdos/${i}_img%20${(i % 19) + 2}.jpg`,
    path: `recuerdos/${i}.jpg`,
    place: PLACES[i % PLACES.length],
    map_location: PLACES[i % PLACES.length],
    map_lat: 4.7 + (i % 8) * 0.01,
    map_lng: -74.22 + (i % 5) * 0.02,
    date: `2026-0${1 + (i % 9)}-${String(1 + (i % 27)).padStart(2, '0')}`,
    caption: `Recuerdo de prueba ${i + 1}`,
    album: i % 4 === 0 ? `Álbum ${1 + (i % 3)}` : null,
    created_at: new Date(Date.UTC(2026, 0, 12 + i * 5)).toISOString(),
    created_by: 'u1', author_email: 'prueba@example.com', author_name: 'Prueba',
  }));
}

/** Fotos reales públicas ya versionadas en el repositorio (`img/img N.jpg`): verticales y horizontales, con rostros. */
export const REAL_PHOTOS = Object.freeze(Array.from({ length: 19 }, (_, i) => `img ${i + 2}.jpg`));
export const SIM_RATIOS = Object.freeze([1.5, 0.6667, 1, 1.3333, 0.75, 1.7778, 0.8, 1.25, 0.5625]);
const SIM_ALBUMS = [
  'Viaje a Cartagena 🌴', 'Cumpleaños de Zamir 🎂', 'Año Nuevo en Chía', 'Noche de películas', 'Picnic en el Parque Principal',
  'Navidad en casa 🎄', 'Café en Usaquén ☕', 'Paseo a Villa de Leyva', 'Domingo de feria', 'Aniversario ✨',
];
const SIM_SINGLES = [
  'Atardecer en la Zona T', 'Su sonrisa de hoy', 'La canción de la mañana', 'Ese abrazo largo', 'Primera foto del año',
  'Helado a medianoche 🍦', 'Lluvia en Bogotá', 'El mural que encontramos', 'Camino a casa', 'Pausa para respirar',
];
const SIM_PLACES = [
  ['Mosquera', 4.7059, -74.2307], ['Funza 🌳', 4.7165, -74.2118], ['Bogotá D.C.', 4.711, -74.0721], ['Madrid ✈️', 4.7295, -74.2644],
  ['Parque Principal', 4.7059, -74.2307], ['Chía', 4.8582, -74.0586], ['Zona T', 4.6672, -74.0545], ['Usaquén ☕', 4.6951, -74.0306],
  ['Villa de Leyva', 5.6358, -73.5254], ['Cartagena de Indias 🌴', 10.391, -75.4794],
];
const SIM_CAPTIONS = [
  'Nos perdimos buscando el café y terminamos riéndonos de todo.', 'Ese día no paró de llover y fue perfecto.',
  'Año nuevo, vida nueva, mismo abrazo.', 'La canción que sonaba mientras caminábamos.', 'Nada más: tú, yo y el atardecer.',
  'Qué rico fue no tener prisa.', 'Cumpleaños con pastel de más 🎂', 'Guardado para cuando lo necesitemos.',
];
const SIM_MULTILINE = [
  'Nos perdimos buscando el café ☕\nY terminamos riéndonos de todo.\n\nSiempre contigo 💕',
  'Línea uno\nLínea dos\nLínea tres con acentos: canción, corazón, año.',
  'Hoy fue de esos días:\n— caminar sin rumbo\n— helado\n— tú 💗',
];
const SIM_UNSAFE = '<b>no es HTML</b> & "comillas" <img src=x onerror=alert(1)> <script>alert(1)</script>';

const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;

/** Tamaño de una imagen simulada con esa proporción (ancho/alto): el lado largo mide 1200 px. */
export function simDims(ratio, long = 1200) {
  return ratio >= 1 ? { w: long, h: Math.max(1, Math.round(long / ratio)) } : { w: Math.max(1, Math.round(long * ratio)), h: long };
}
/** Ruta de Storage de una imagen simulada. Para una foto «v2» (con derivados) usa { v2: true }: `recuerdos/v2-sim<id>-<w>x<h>.<ext>`. */
export function simPath(id, ratio, { v2 = false, ext = 'svg' } = {}) {
  const { w, h } = simDims(ratio);
  return `recuerdos/${v2 ? 'v2-' : ''}sim${id}-${w}x${h}.${ext}`;
}
export const simPublicUrl = (p) => `${SUPA_URL}/storage/v1/object/public/recuerdos/${p}`;

/**
 * Genera recuerdos de prueba.
 *  · makePhotos(n)           → conjunto original del arnés (compatibilidad con las pruebas de Inicio).
 *  · makePhotos(n, {...})    → conjunto «rico» para la galería: imágenes de proporciones variadas, álbumes compartidos y
 *                              recuerdos individuales, lugares con acentos y emojis, mensajes multilínea, algunos sin fecha ni
 *                              lugar y alguno con texto que parece HTML (prueba de seguridad). Determinista según `seed`.
 * @param {number} [count]
 * @param {object} [opts]
 * @param {number[]} [opts.ratios]   Proporciones ancho/alto que se reparten (por defecto 9 mezcladas: horizontales, verticales, cuadrada).
 * @param {number|string[]|false} [opts.albums] Cantidad de álbumes compartidos (por defecto 6), nombres propios, o false para ninguno.
 * @param {number} [opts.seed]       Semilla (por defecto 7).
 * @param {number} [opts.noDate]     Fracción sin fecha (por defecto 0,08).
 * @param {number} [opts.noPlace]    Fracción sin lugar (por defecto 0,1).
 * @param {number} [opts.v2]         Fracción con derivados «v2-» (por defecto 0).
 * @param {number} [opts.unsafeEvery] Cada cuántas fotos lleva un mensaje con texto tipo HTML (por defecto 41; 0 = nunca).
 * @param {string} [opts.onThisDay]  'MM-DD': algunas fotos de años anteriores caen ese día (prueba «Un día como hoy»).
 * @param {string} [opts.ext]        Extensión de las imágenes originales (por defecto 'svg').
 * @param {boolean} [opts.real]      true → fotos HISTÓRICAS como las reales: `recuerdos/<marca>_img N.jpg` (sin `v2-`, sin `path`, sin
 *                                   ancho/alto en la base de datos), servidas desde `img/img N.jpg` del repositorio con su proporción real.
 *                                   Sirve para ver rostros y detectar recortes. No añade fotos nuevas al repositorio.
 */
export function makePhotos(count = 54, opts) {
  if (opts === undefined || opts === null) return legacyPhotos(count);
  if (opts.schema) return applySchema(makePhotos(count, { ...opts, schema: undefined }), opts); // schema:'v2' → title y album_id (mock-albums.mjs)
  const rand = rng(opts.seed ?? 7);
  const ratios = opts.ratios?.length ? opts.ratios : SIM_RATIOS;
  const noDate = opts.noDate ?? 0.08;
  const noPlace = opts.noPlace ?? 0.1;
  const v2Share = opts.v2 ?? 0;
  const unsafeEvery = opts.unsafeEvery ?? 41;
  const ext = opts.ext || 'svg';
  let albumNames = [];
  if (opts.albums === false) albumNames = [];
  else if (Array.isArray(opts.albums)) albumNames = opts.albums.slice();
  else {
    const n = Number.isFinite(opts.albums) ? opts.albums : 6;
    albumNames = Array.from({ length: n }, (_, i) => SIM_ALBUMS[i % SIM_ALBUMS.length] + (i >= SIM_ALBUMS.length ? ` ${Math.floor(i / SIM_ALBUMS.length) + 1}` : ''));
  }
  // Cada álbum tiene su fecha base y su lugar: las fotos de un álbum se parecen entre sí, como en la vida real.
  const base = Date.UTC(2025, 1, 3);
  const span = 22 * 30 * 86400000; // ~22 meses
  const albumInfo = albumNames.map((name) => ({ name, t: base + Math.floor(rand() * span), place: SIM_PLACES[Math.floor(rand() * SIM_PLACES.length)] }));
  const anniversaryDays = String(opts.onThisDay || '').match(/^(\d{2})-(\d{2})$/);

  return Array.from({ length: count }, (_, i) => {
    const id = i + 1;
    const ratio = ratios[i % ratios.length];
    const v2 = rand() < v2Share;
    const p = simPath(id, ratio, { v2, ext: v2 && ext === 'svg' ? 'png' : ext });
    const realFile = opts.real ? `${1736000000000 + i * 86400000}_${REAL_PHOTOS[(i * 5 + 3) % REAL_PHOTOS.length]}` : null;
    const r = rand();
    let album = null;
    let t = base + Math.floor(rand() * span);
    let place = null; let coords = null;
    if (albumInfo.length && r < 0.5) {
      const a = albumInfo[Math.floor(rand() * albumInfo.length)];
      album = a.name; t = a.t + Math.floor(rand() * 3) * 86400000; place = a.place;
    } else if (r < 0.8) {
      album = SIM_SINGLES[i % SIM_SINGLES.length] + (i >= SIM_SINGLES.length ? ` (${Math.floor(i / SIM_SINGLES.length) + 1})` : '');
    }
    if (!place) place = SIM_PLACES[Math.floor(rand() * SIM_PLACES.length)];
    if (rand() < noPlace) place = null;
    if (place && rand() < 0.7) coords = { lat: place[1] + (rand() - 0.5) * 0.01, lng: place[2] + (rand() - 0.5) * 0.01 };
    let date = ymd(new Date(t));
    if (rand() < noDate) date = null;
    if (anniversaryDays && i % 23 === 7) date = `${2025 - (i % 2)}-${anniversaryDays[1]}-${anniversaryDays[2]}`;
    const cr = rand();
    let caption = null;
    if (unsafeEvery && id % unsafeEvery === 0) caption = SIM_UNSAFE;
    else if (cr < 0.12) caption = null;
    else if (cr < 0.37) caption = SIM_MULTILINE[Math.floor(rand() * SIM_MULTILINE.length)];
    else caption = SIM_CAPTIONS[Math.floor(rand() * SIM_CAPTIONS.length)];
    const u2 = rand() < 0.3;
    return {
      id,
      url: realFile ? `${SUPA_URL}/storage/v1/object/public/recuerdos/${encodeURIComponent(realFile)}` : simPublicUrl(p),
      path: realFile ? null : p,
      place: place ? place[0] : null,
      map_location: place && coords ? place[0].replace(/\s*[^\p{L}\p{N}\s.,]+$/u, '').trim() : null,
      map_lat: coords ? coords.lat : null,
      map_lng: coords ? coords.lng : null,
      date,
      caption,
      album,
      created_at: new Date(Date.UTC(2026, 0, 12) + i * 4 * 3600e3).toISOString(),
      created_by: u2 ? 'u2' : 'u1',
      author_email: u2 ? 'ella@example.com' : 'prueba@example.com',
      author_name: rand() < 0.5 ? (u2 ? 'Ella' : 'Prueba') : null,
    };
  });
}

export const makeProfiles = () => [
  { id: 'u1', email: 'prueba@example.com', display_name: 'Prueba' },
  { id: 'u2', email: 'ella@example.com', display_name: 'Ella' },
];
export const makeNotes = () => Array.from({ length: 12 }, (_, i) => ({
  id: i + 1, content: `Nota de prueba ${i + 1}`, category: ['general', 'geral', 'zamir'][i % 3],
  created_at: new Date(Date.UTC(2026, 1, 1 + i * 9)).toISOString(),
}));

/* ═══ Imágenes simuladas ════════════════════════════════════════════════════════════════════════ */

/** ¿Es un nombre de archivo de imagen simulada? Devuelve sus datos o null. */
export function parseSimName(name) {
  const file = String(name || '').split('/').pop().split('?')[0];
  if (!/sim/i.test(file)) return null;
  const m = /(\d{2,5})x(\d{2,5})/.exec(file);
  if (!m) return null;
  const deriv = /-(\d{3,4})\.webp$/i.exec(file);
  const idm = /sim(\d+)/i.exec(file);
  let hash = 0;
  for (const c of file.replace(/-(\d{3,4})\.webp$/i, '')) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return { id: idm ? Number(idm[1]) : 0, w: Number(m[1]), h: Number(m[2]), deriv: deriv ? Number(deriv[1]) : null, hue: (hash % 360), ext: (/\.([a-z0-9]+)$/i.exec(file) || [])[1]?.toLowerCase() || 'svg' };
}

function hsl(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

/** SVG simulado: degradado con el número del recuerdo (tiene width/height propios: naturalWidth/Height válidos). */
export function simSvg({ w, h, hue = 260, label = '' }) {
  const [r1, g1, b1] = hsl(hue, 55, 80); const [r2, g2, b2] = hsl((hue + 40) % 360, 50, 56);
  const size = Math.round(Math.min(w, h) / 4);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="rgb(${r1},${g1},${b1})"/><stop offset="1" stop-color="rgb(${r2},${g2},${b2})"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="50%" font-family="sans-serif" font-size="${size}" text-anchor="middle" dominant-baseline="central" fill="#fff" fill-opacity="0.85">${label}</text></svg>`;
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const pngCache = new Map();
/** PNG real (RGB, degradado vertical con una diagonal suave) de w×h. Se cachea por tamaño y tono. */
export function simPng({ w, h, hue = 260 }) {
  const key = `${w}x${h}-${hue}`;
  if (pngCache.has(key)) return pngCache.get(key);
  const [r1, g1, b1] = hsl(hue, 55, 80); const [r2, g2, b2] = hsl((hue + 40) % 360, 50, 56);
  const rowBytes = w * 3 + 1;
  const raw = Buffer.alloc(rowBytes * h);
  for (let y = 0; y < h; y++) {
    const o = y * rowBytes; raw[o] = 0;
    const t = h > 1 ? y / (h - 1) : 0;
    const r = Math.round(r1 + (r2 - r1) * t); const g = Math.round(g1 + (g2 - g1) * t); const b = Math.round(b1 + (b2 - b1) * t);
    for (let x = 0; x < w; x++) { const p = o + 1 + x * 3; raw[p] = r; raw[p + 1] = g; raw[p + 2] = b; }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
  if (pngCache.size > 120) pngCache.delete(pngCache.keys().next().value);
  pngCache.set(key, png);
  return png;
}

/**
 * Bytes de una imagen simulada para usarla en pruebas (p. ej. como archivo para el formulario).
 * @param {{ w?: number, h?: number, format?: 'png'|'svg', hue?: number, label?: string }} [o]
 */
export function makeImage({ w = 1200, h = 800, format = 'png', hue = 260, label = '' } = {}) {
  return format === 'svg'
    ? { bytes: Buffer.from(simSvg({ w, h, hue, label })), type: 'image/svg+xml' }
    : { bytes: simPng({ w, h, hue }), type: 'image/png' };
}

/**
 * Tamaño de salida de /render/image, como lo calcula el servicio de transformación:
 *  · resize=contain → la imagen ENTERA dentro de width×height, sin recortar ni ampliar (proporción conservada).
 *  · resize=cover (valor por defecto) con width y height → recorte al centro exacto de ese cuadro.
 *  · resize=cover con un solo lado: lo habitual es conservar la proporción; en el modo pesimista (`thumbs: 'cover-default'`)
 *    devuelve un recorte CUADRADO del centro, que es lo peor que puede hacer un servidor con ese valor por defecto.
 *  · resize=fill → estira a width×height.
 * Devuelve { w, h, fit }, con fit = 'meet' (entera) | 'slice' (recortada al centro) | 'none' (estirada).
 */
export function renderBox(src, params, pessimistic = false) {
  const W = Math.min(Number(params.get('width')) || 0, 4000);
  const H = Math.min(Number(params.get('height')) || 0, 4000);
  const resize = params.get('resize') || 'cover';
  if (!W && !H) return { w: src.w, h: src.h, fit: 'meet' };
  if (resize === 'contain') {
    const k = Math.min(W ? W / src.w : Infinity, H ? H / src.h : Infinity, 1);
    return { w: Math.max(1, Math.round(src.w * k)), h: Math.max(1, Math.round(src.h * k)), fit: 'meet' };
  }
  if (resize === 'fill') return { w: W || src.w, h: H || src.h, fit: 'none' };
  if (W && H) return { w: W, h: H, fit: 'slice' };
  const side = W || H;
  if (pessimistic) return { w: side, h: side, fit: 'slice' };
  const k = Math.min(side / (W ? src.w : src.h), 1);
  return { w: Math.max(1, Math.round(src.w * k)), h: Math.max(1, Math.round(src.h * k)), fit: 'meet' };
}

/** Respuesta de imagen simulada para un nombre de archivo, con ancho opcional (miniaturas/derivados). */
function simResponse(info, params = null, pessimistic = false) {
  let w = info.w; let h = info.h;
  if (info.deriv) {
    const tw = Math.min(Number(info.deriv), info.w);
    h = Math.max(1, Math.round((info.h * tw) / info.w)); w = tw;
  } else if (params) {
    ({ w, h } = renderBox(info, params, pessimistic));
  }
  const svg = info.ext === 'svg' && !info.deriv;
  return svg
    ? { type: 'image/svg+xml', body: Buffer.from(simSvg({ w, h, hue: info.hue, label: String(info.id || '') })) }
    : { type: 'image/png', body: simPng({ w: Math.min(w, 1600), h: Math.min(h, 1600), hue: info.hue }) };
}

/** Ancho y alto de un JPEG (marcador SOF). null si no se entiende. */
export function jpegSize(buf) {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

const realCache = new Map(); // archivo → { buf, w, h, b64 }
/** Foto real del repositorio (`img/img N.jpg`) para un nombre histórico `<marca>_img N.jpg`, o null. */
function realPhoto(name) {
  const clean = path.basename(String(name)).replace(/^\d+_/, '');
  const f = path.join(REPO, 'img', clean);
  if (!/\.jpe?g$/i.test(f) || !fs.existsSync(f)) return null;
  if (!realCache.has(f)) {
    const buf = fs.readFileSync(f);
    const size = jpegSize(buf);
    if (!size) return null;
    realCache.set(f, { buf, ...size, b64: buf.toString('base64') });
  }
  return realCache.get(f);
}

/** Miniatura de una foto real: un SVG con la foto incrustada y las medidas de salida exactas (recorte real si fit = 'slice'). */
function realThumb(ph, params, pessimistic) {
  const { w, h, fit } = renderBox(ph, params, pessimistic);
  const par = fit === 'slice' ? 'xMidYMid slice' : fit === 'none' ? 'none' : 'xMidYMid meet';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><image width="${w}" height="${h}" preserveAspectRatio="${par}" xlink:href="data:image/jpeg;base64,${ph.b64}"/></svg>`;
  return { type: 'image/svg+xml', body: Buffer.from(svg) };
}

/* ═══ Utilidades de protocolo ═══════════════════════════════════════════════════════════════════ */

const b64url = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const jwtFor = (user, n) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', iat: 1700000000, exp: 4102444800, jti: `mock-${n}` })}.mockfirma${n}`;

function userObject(u) {
  return {
    id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: '2025-11-17T00:00:00.000Z', phone: '',
    confirmed_at: '2025-11-17T00:00:00.000Z', last_sign_in_at: '2026-01-01T00:00:00.000Z',
    app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {}, identities: [],
    created_at: '2025-11-17T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', is_anonymous: false,
  };
}

function parseMultipart(buf, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!m) return [];
  const boundary = Buffer.from('--' + (m[1] || m[2]).trim());
  const parts = [];
  let start = buf.indexOf(boundary);
  while (start >= 0) {
    const next = buf.indexOf(boundary, start + boundary.length);
    if (next < 0) break;
    const part = buf.subarray(start + boundary.length + 2, next - 2);
    const sep = part.indexOf('\r\n\r\n');
    if (sep >= 0) {
      const head = part.subarray(0, sep).toString('latin1');
      parts.push({
        name: /name="([^"]*)"/i.exec(head)?.[1] ?? '', filename: /filename="([^"]*)"/i.exec(head)?.[1] ?? null,
        type: /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim() ?? null, body: part.subarray(sep + 4),
      });
    }
    start = next;
  }
  return parts;
}

function pgError(status, code, message, details = null) { return { status, type: 'application/json', body: JSON.stringify({ code, message, details, hint: null }) }; }

function compareValues(a, b) {
  if (a === b) return 0;
  const na = Number(a); const nb = Number(b);
  if (a !== null && b !== null && a !== '' && b !== '' && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return String(a).localeCompare(String(b));
}

/** Convierte un filtro de PostgREST (`eq.5`, `in.(1,2)`, `not.is.null`…) en un predicado de fila. */
function buildPredicate(col, expr) {
  let neg = false;
  let e = expr;
  if (e.startsWith('not.')) { neg = true; e = e.slice(4); }
  const dot = e.indexOf('.');
  if (dot < 0) throw new Error(`filtro no soportado: ${col}=${expr}`);
  const op = e.slice(0, dot); const val = e.slice(dot + 1);
  const unq = (s) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, '$1') : s);
  let fn;
  switch (op) {
    case 'eq': fn = (r) => r[col] != null && String(r[col]) === val; break;
    case 'neq': fn = (r) => r[col] == null || String(r[col]) !== val; break;
    case 'gt': fn = (r) => r[col] != null && compareValues(r[col], val) > 0; break;
    case 'gte': fn = (r) => r[col] != null && compareValues(r[col], val) >= 0; break;
    case 'lt': fn = (r) => r[col] != null && compareValues(r[col], val) < 0; break;
    case 'lte': fn = (r) => r[col] != null && compareValues(r[col], val) <= 0; break;
    case 'like': case 'ilike': {
      const rx = new RegExp('^' + val.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/%/g, '.*') + '$', op === 'ilike' ? 'i' : '');
      fn = (r) => r[col] != null && rx.test(String(r[col])); break;
    }
    case 'in': {
      const list = val.replace(/^\(|\)$/g, '').split(',').map((s) => unq(s.trim()));
      fn = (r) => r[col] != null && list.includes(String(r[col])); break;
    }
    case 'is': fn = (r) => (val === 'null' ? r[col] == null : val === 'true' ? r[col] === true : r[col] === false); break;
    default: throw new Error(`operador no soportado por el simulador: ${op}`);
  }
  return neg ? (r) => !fn(r) : fn;
}

/* ═══ El simulador ══════════════════════════════════════════════════════════════════════════════ */

/**
 * @param {object} [opts]
 * @param {object[]} [opts.photos]   Filas iniciales de `photos` (se copian).
 * @param {object[]} [opts.profiles] Filas iniciales de `profiles`.
 * @param {boolean|{email?:string,id?:string,displayName?:string}} [opts.authed] Sesión válida precargada en localStorage.
 * @param {{email:string,password:string,id:string,displayName?:string}[]} [opts.accounts] Cuentas que pueden iniciar sesión (por defecto una de prueba).
 * @param {boolean} [opts.signedOutReads] false → la lectura de `photos` sin sesión responde 401.
 * @param {'ok'|'fail'|'cover-default'} [opts.thumbs]  'fail' → /render/image/ responde 404 (plan B de miniaturas). 'cover-default' → servidor
 *        PESIMISTA: resize=cover (o sin resize) con solo width devuelve un recorte cuadrado del centro; contain conserva la proporción.
 * @param {{min:number,max:number,slots?:number,bps?:number}} [opts.imageDelay] Latencia por imagen (p. ej. { min: 800, max: 4000, slots: 6 }); `bps` = ancho de banda por imagen en bytes/s.
 * @param {boolean} [opts.noRange] true → Storage ignora la cabecera Range y responde 200 con el archivo entero (prueba del corte a 64 KB).
 * @param {number} [opts.bigOriginals] Bytes a los que se rellenan los ORIGINALES de fotos reales (p. ej. 4e6): simulan fotos de móvil de varios MB.
 * @param {string[]} [opts.photosColumns] Columnas que admite `photos` (esquema antiguo: sin map_lat…). Por defecto las actuales.
 * @param {boolean} [opts.uniquePath] true → `photos.path` único (409 con código 23505).
 * @param {object[]} [opts.failures] Fallos inyectables (ver docs/gallery-architecture.md §10 y el informe de A1).
 * @param {number|{rest?:number,storage?:number,auth?:number,images?:number}} [opts.latency] ms de latencia simulada.
 */
export function createMockSupabase(opts = {}) {
  const defaultUser = { id: 'u1', email: 'prueba@example.com', displayName: 'Prueba' };
  const authedUser = opts.authed ? { ...defaultUser, ...(typeof opts.authed === 'object' ? opts.authed : {}) } : null;
  const accounts = (opts.accounts || [{ ...defaultUser, password: DEFAULT_PASSWORD }]).map((a) => ({ displayName: a.email.split('@')[0], ...a }));
  if (authedUser && !accounts.some((a) => a.id === authedUser.id)) accounts.push({ ...authedUser, password: DEFAULT_PASSWORD });

  const photos = structuredClone(opts.photos || makePhotos());
  const profiles = structuredClone(opts.profiles || makeProfiles());
  if (authedUser && !profiles.some((p) => String(p.id) === authedUser.id)) profiles.push({ id: authedUser.id, email: authedUser.email, display_name: authedUser.displayName });
  const notes = opts.notes ? structuredClone(opts.notes) : makeNotes(); // opts.notes: filas iniciales (ver mock-notes.mjs)

  const COLUMNS = {
    photos: opts.photosColumns || ['id', 'url', 'path', 'place', 'map_location', 'map_lat', 'map_lng', 'date', 'caption', 'album', 'created_at', 'created_by', 'author_email', 'author_name'],
    profiles: ['id', 'email', 'display_name', 'created_at'],
    notes: opts.notesColumns || ['id', 'content', 'category', 'created_at', 'author_email', 'author_id', 'author_name'],
  };
  const albumsPlugin = opts.schema === 'v2' ? createAlbumsPlugin({ opts, photos, COLUMNS }) : null; // opts.schema: 'v2' | 'legacy' (por omisión legacy; ver mock-albums.mjs)
  const lettersPlugin = opts.lettersSchema === 'v2' ? createLettersPlugin({ opts, photos }) : null; // opts.lettersSchema: 'v2' | 'legacy'; opts.letters = filas iniciales (ver mock-letters.mjs)

  /** Storage del bucket `recuerdos`: clave = ruta del objeto (la misma que `photos.path`). */
  const storage = new Map();
  const deleted = new Set(); // objetos borrados (las imágenes simuladas dejan de existir)
  const registerSim = (p) => {
    const info = parseSimName(p);
    if (!info || storage.has(p)) return;
    storage.set(p, { sim: true, size: 0, contentType: info.ext === 'svg' ? 'image/svg+xml' : 'image/png', createdAt: Date.now() });
    if (/(^|\/)v2-/.test(p)) {
      const stem = p.replace(/\.[a-z0-9]+$/i, '');
      for (const n of [480, 1440]) storage.set(`${stem}-${n}.webp`, { sim: true, size: 0, contentType: 'image/png', createdAt: Date.now() });
    }
  };
  for (const row of photos) if (row.path) registerSim(row.path);

  let imgActive = 0;
  const imgQueue = [];
  const jitter = (key) => { let hsh = 2166136261; for (let i = 0; i < key.length; i++) hsh = Math.imul(hsh ^ key.charCodeAt(i), 16777619) >>> 0; return hsh / 4294967296; };
  /** Latencia de IMÁGENES realista: cada una tarda entre min y max ms (determinista por URL), solo `slots` a la vez (como el límite de
   *  conexiones por host y el tiempo de transformación del servidor) y, si hay `bps`, además tarda bytes/bps segundos. mock.imageDelay = null la quita. */
  async function handle(req) {
    const d = mock.imageDelay;
    if (!d || !/^\/storage\/v1\/(object\/public|render)\//.test(req.url.pathname)) return handleInner(req);
    if (opts.thumbs === 'fail' && req.url.pathname.includes('/render/image/')) return handleInner(req);   // un 404 responde enseguida
    // Una sonda de cabecera (Range) es pequeña: no hace cola con las descargas (HTTP/2 multiplexa) y solo paga la latencia mínima.
    if (Object.keys(req.headers || {}).some((k) => k.toLowerCase() === 'range')) {
      mock.stats.probesNow += 1; mock.stats.probeMax = Math.max(mock.stats.probeMax, mock.stats.probesNow);
      try { await sleep(d.min); return await handleInner(req); } finally { mock.stats.probesNow -= 1; }
    }
    if (imgActive >= (d.slots || Infinity)) await new Promise((r) => imgQueue.push(r));
    imgActive++;
    try {
      await sleep(Math.round(d.min + (d.max - d.min) * jitter(req.url.href)));
      const r = await handleInner(req);
      if (d.bps && r.body) await sleep(Math.round((Buffer.byteLength(r.body) / d.bps) * 1000));
      return r;
    } finally { imgActive--; imgQueue.shift()?.(); }
  }

  const sessions = new Map(); // access_token → usuario
  const refreshTokens = new Map(); // refresh_token → usuario
  let tokenCount = 0;
  function mintSession(user) {
    const n = ++tokenCount;
    const access_token = jwtFor(user, n);
    const refresh_token = `mock-refresh-${n}`;
    sessions.set(access_token, user); refreshTokens.set(refresh_token, user);
    return { access_token, refresh_token, token_type: 'bearer', expires_in: 31536000, user: userObject(user) };
  }
  const seedSession = authedUser ? mintSession(authedUser) : null;

  const mock = {
    db: { photos, profiles, notes, storage },
    requests: [],
    failures: opts.failures ? [...opts.failures] : [],
    latency: opts.latency || 0,
    /** { min, max, slots? } en ms: latencia por imagen con variación determinista y concurrencia limitada. null = sin retraso. */
    imageDelay: opts.imageDelay || null,
    /** Contadores de diagnóstico: sondas de cabecera (Range) simultáneas. */
    stats: { probesNow: 0, probeMax: 0 },
    /** Política de escritura simulada. 'authed' = requiere sesión; 'deny' = RLS lo impide (update/delete → 0 filas; insert → 403); 'public' = sin sesión. */
    rls: { read: opts.signedOutReads === false ? 'authed' : 'public', insert: 'authed', update: 'authed', delete: 'authed' },
    /** true → todo Supabase responde como si no hubiera red. */
    offline: false,
    accounts, sessions, refreshTokens,
    seedSession,
    seedUser: authedUser,
    mintSession,
    registerSim,
    /** Añade filas a `photos` (y registra sus imágenes simuladas). */
    addPhotos(list) { for (const r of list) { photos.push(structuredClone(r)); if (r.path) registerSim(r.path); } return photos; },
    /** Plantilla de sesión lista para localStorage (el `expires_at` lo pone el navegador con su propio reloj). */
    sessionTemplate() { return seedSession; },
    /** Peticiones filtradas: filter({ method, path: RegExp|string, status }). */
    find(f = {}) {
      return mock.requests.filter((r) => (!f.method || r.method === f.method)
        && (!f.path || (f.path instanceof RegExp ? f.path.test(r.path + r.search) : (r.path + r.search).includes(f.path)))
        && (f.status === undefined || r.status === f.status));
    },
    /** Escrituras a datos (POST/PATCH/PUT/DELETE excepto auth). */
    writes() { return mock.requests.filter((r) => r.method !== 'GET' && r.method !== 'HEAD' && r.method !== 'OPTIONS' && !r.path.startsWith('/auth/')); },
    clearRequests() { mock.requests.length = 0; },
    failNext(match, o = {}) { const f = { match, status: 500, times: 1, ...o }; mock.failures.push(f); return f; },
    clearFailures() { mock.failures.length = 0; },
    handle,
  };
  if (albumsPlugin) { albumsPlugin.attach(mock); mock.db.albums = albumsPlugin.rows; }
  if (lettersPlugin) mock.db.letters = lettersPlugin.tables; // { letters, letter_chapters, letter_photos, letter_favorites, letter_reads, letter_participants }

  /* ── fallos inyectables ─────────────────────────────────────────────────── */
  function matchFailure(rec) {
    for (const f of mock.failures) {
      if (f.times !== undefined && f.times <= 0) continue;
      if (f.method && f.method.toUpperCase() !== rec.method) continue;
      const m = f.match;
      const hay = `${rec.method} ${rec.path}${rec.search}`;
      const ok = m instanceof RegExp ? m.test(hay) : typeof m === 'function' ? m(rec) : typeof m === 'string' ? hay.includes(m) : true;
      if (!ok) continue;
      if (f.times !== undefined) f.times -= 1;
      return f;
    }
    return null;
  }

  const prefer = (h) => Object.fromEntries(String(h.prefer || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const i = s.indexOf('='); return i < 0 ? [s, true] : [s.slice(0, i), s.slice(i + 1)]; }));
  const userFrom = (h) => {
    const token = String(h.authorization || '').replace(/^Bearer\s+/i, '');
    return sessions.get(token) || null;
  };
  const json = (status, body, headers) => ({ status, type: 'application/json', body: JSON.stringify(body), headers });

  /* ── REST ───────────────────────────────────────────────────────────────── */
  function project(row, select) {
    if (!select || select === '*') return row;
    const cols = select.split(',').map((s) => s.trim()).filter((s) => s && !s.includes('('));
    if (!cols.length || cols.includes('*')) return row;
    const out = {};
    for (const c of cols) out[c] = row[c] === undefined ? null : row[c];
    return out;
  }

  function filterRows(rows, params) {
    const reserved = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
    let out = rows;
    for (const [k, v] of params) {
      if (reserved.has(k)) continue;
      if (k === 'or' || k === 'and') throw new Error(`filtro ${k}= no soportado por el simulador`);
      const pred = buildPredicate(k, v);
      out = out.filter(pred);
    }
    return out;
  }

  function orderRows(rows, order) {
    if (!order) return rows;
    const specs = order.split(',').map((s) => {
      const [col, ...mods] = s.split('.');
      return { col, desc: mods.includes('desc'), nullsFirst: mods.includes('nullsfirst') ? true : mods.includes('nullslast') ? false : null };
    });
    return [...rows].sort((a, b) => {
      for (const { col, desc, nullsFirst } of specs) {
        const av = a[col]; const bv = b[col];
        const an = av == null; const bn = bv == null;
        if (an || bn) {
          if (an && bn) continue;
          const first = nullsFirst === null ? desc : nullsFirst; // por defecto Postgres: NULL al final en ASC y al principio en DESC
          return an ? (first ? -1 : 1) : (first ? 1 : -1);
        }
        const c = compareValues(av, bv);
        if (c) return desc ? -c : c;
      }
      return 0;
    });
  }

  function checkColumns(table, row) {
    const allowed = COLUMNS[table];
    for (const k of Object.keys(row)) {
      if (!allowed.includes(k)) return pgError(400, 'PGRST204', `Could not find the '${k}' column of '${table}' in the schema cache`);
    }
    return null;
  }

  function rest(rec, table, user) {
    const { method, params, headers } = rec;
    const pref = prefer(headers);
    const wantsRows = pref.return === 'representation';
    const single = /pgrst\.object\+json/i.test(headers.accept || '');
    const select = params.get('select');
    const rows = mock.db[table];
    const policy = (op) => mock.rls[op];
    const authedOk = (op) => policy(op) === 'public' || (policy(op) === 'authed' && !!user);

    const reply = (list, status = 200, extra = {}) => {
      const projected = list.map((r) => project(r, select));
      const total = list.length;
      const hdrs = { 'Content-Range': total ? `0-${total - 1}/${total}` : '*/0', ...extra };
      if (single) {
        if (projected.length !== 1) return pgError(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned', `The result contains ${projected.length} rows`);
        return json(status, projected[0], hdrs);
      }
      return json(status, projected, hdrs);
    };

    if (method === 'GET' || method === 'HEAD') {
      if (policy('read') === 'deny' || (policy('read') === 'authed' && !user)) return json(401, { code: '42501', message: 'JWT required', details: null, hint: null });
      let list = filterRows(rows, params);
      list = orderRows(list, params.get('order'));
      const total = list.length;
      const offset = Number(params.get('offset')) || 0;
      const limit = params.get('limit') !== null ? Number(params.get('limit')) : null;
      list = list.slice(offset, limit === null ? undefined : offset + limit);
      const r = reply(list, 200);
      if (r.headers) r.headers['Content-Range'] = `${list.length ? `${offset}-${offset + list.length - 1}` : '*'}/${total}`;
      if (method === 'HEAD') return { ...r, body: '' };
      return r;
    }

    if (method === 'POST') {
      if (!authedOk('insert')) return user ? pgError(403, '42501', `new row violates row-level security policy for table "${table}"`) : pgError(401, '42501', `new row violates row-level security policy for table "${table}"`);
      const payload = rec.json;
      const list = Array.isArray(payload) ? payload : [payload];
      if (!list.length || list.some((x) => !x || typeof x !== 'object')) return pgError(400, 'PGRST102', 'Empty or invalid json');
      const upsert = pref.resolution === 'merge-duplicates' || pref.resolution === 'ignore-duplicates';
      const conflictCol = params.get('on_conflict') || 'id';
      const results = [];
      const staged = [];
      for (const item of list) {
        const bad = checkColumns(table, item);
        if (bad) return bad;
        if (table === 'profiles' && user && String(item.id) !== String(user.id)) return pgError(403, '42501', 'new row violates row-level security policy for table "profiles"');
        const existing = upsert ? rows.find((r) => item[conflictCol] != null && String(r[conflictCol]) === String(item[conflictCol])) : null;
        if (existing) {
          if (pref.resolution === 'merge-duplicates') staged.push({ kind: 'update', target: existing, patch: item });
          results.push(existing);
          continue;
        }
        if (table === 'photos' && opts.uniquePath && item.path && rows.some((r) => r.path === item.path)) return pgError(409, '23505', 'duplicate key value violates unique constraint "photos_path_key"');
        const row = { ...item };
        if (table === 'photos') {
          if (row.id === undefined || row.id === null) {
            const nums = [...rows, ...staged.map((s) => s.row).filter(Boolean)].map((r) => Number(r.id)).filter(Number.isFinite);
            row.id = (nums.length ? Math.max(...nums) : 0) + 1;
          }
          if (!row.created_at) row.created_at = new Date().toISOString();
          for (const c of COLUMNS.photos) if (row[c] === undefined) row[c] = null;
        } else if (table === 'profiles' && !row.created_at) row.created_at = new Date().toISOString();
        else if (table === 'notes') {
          if (row.id === undefined || row.id === null) row.id = Math.max(0, ...[...rows, ...staged.map((x) => x.row).filter(Boolean)].map((r) => Number(r.id)).filter(Number.isFinite)) + 1;
          if (!row.created_at) row.created_at = new Date().toISOString();
          for (const c of COLUMNS.notes) if (row[c] === undefined) row[c] = c === 'category' ? 'general' : null;
        }
        staged.push({ kind: 'insert', row });
        results.push(row);
      }
      for (const s of staged) {
        if (s.kind === 'insert') rows.push(s.row); else Object.assign(s.target, s.patch);
      }
      return wantsRows ? reply(results, 201) : { status: 201, type: 'application/json', body: '' };
    }

    if (method === 'PATCH' || method === 'DELETE') {
      const op = method === 'PATCH' ? 'update' : 'delete';
      let target;
      try { target = filterRows(rows, params); } catch (e) { return pgError(400, 'PGRST100', String(e.message)); }
      if (![...params.keys()].some((k) => !['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k))) return pgError(400, '21000', `${method} requires a WHERE clause`);
      if (!authedOk(op)) target = []; // RLS filtra: no es un error, simplemente no afecta a ninguna fila
      if (method === 'PATCH') {
        const patch = rec.json;
        if (!patch || typeof patch !== 'object') return pgError(400, 'PGRST102', 'Empty or invalid json');
        const bad = checkColumns(table, patch);
        if (bad) return bad;
        if (table === 'photos' && 'id' in patch && target.length && String(patch.id) !== String(target[0].id)) return pgError(400, '42501', 'no se puede cambiar el identificador (simulador)');
        for (const r of target) Object.assign(r, patch);
        return wantsRows ? reply(target, 200) : { status: 204, type: 'application/json', body: '' };
      }
      const ids = new Set(target);
      for (let i = rows.length - 1; i >= 0; i--) if (ids.has(rows[i])) rows.splice(i, 1);
      return wantsRows ? reply(target, 200) : { status: 204, type: 'application/json', body: '' };
    }
    return json(405, { message: 'método no soportado' });
  }

  /* ── Storage ────────────────────────────────────────────────────────────── */
  function storageApi(rec, user) {
    const { method, path: pth, params, headers } = rec;
    const objPath = (s) => decodeURIComponent(s);
    const m = /^\/storage\/v1\/(object|render\/image)\/(public\/)?([^/]+)\/?(.*)$/.exec(pth);
    if (!m) return json(404, { statusCode: '404', error: 'not_found', message: 'ruta de Storage no soportada por el simulador' });
    const [, kind, isPublic, bucket, rest0] = m;

    // Gancho del laboratorio de rendimiento (tests/perf): un almacén de imágenes con bytes reales (originales de varios MB, derivados).
    // Si devuelve algo, sustituye al comportamiento simulado de abajo; si devuelve null, todo sigue como antes.
    if (typeof opts.imageStore === 'function' && (method === 'GET' || method === 'HEAD')) {
      const hit = opts.imageStore({ kind, method, name: objPath(rest0), params, headers });
      if (hit) return hit;
    }

    if (kind === 'render/image') {
      const name = objPath(rest0);
      const entry = storage.get(name);
      const info = parseSimName(name);
      if (opts.thumbs === 'fail') return json(404, { error: 'not_found' });
      const pessimistic = opts.thumbs === 'cover-default';
      if (info && !deleted.has(name) && (entry || !/(^|\/)v2-/.test(name))) return { status: 200, ...simResponse(info, params, pessimistic) };
      if (!info && !deleted.has(name)) { const ph = realPhoto(name); if (ph) return { status: 200, ...realThumb(ph, params, pessimistic) }; }
      return fallbackImage(name);
    }

    // Lectura pública
    if (method === 'GET' || method === 'HEAD') {
      const name = objPath(rest0);
      if (bucket !== 'recuerdos') return json(404, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
      const entry = storage.get(name);
      const info = parseSimName(name);
      if (entry?.bytes) return { status: 200, type: entry.contentType || 'application/octet-stream', body: entry.bytes };
      // Imagen simulada: registrada, o con nombre «sim…» y sin haberse borrado. Los derivados v2 deben estar registrados.
      if (info && !deleted.has(name) && (entry || (!info.deriv && !/(^|\/)v2-/.test(name)))) return { status: 200, ...simResponse(info, null) };
      if (info || deleted.has(name) || /(^|\/)v2-/.test(name)) return json(404, { statusCode: '404', error: 'not_found', message: 'Object not found' });
      return fallbackImage(name);
    }

    if (bucket !== 'recuerdos') return json(404, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });

    // Subida (POST = crear, PUT = reemplazar)
    if ((method === 'POST' || method === 'PUT') && !isPublic) {
      if (!user) return json(400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      if (mock.rls.insert === 'deny') return json(400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      const name = objPath(rest0);
      const upsert = String(headers['x-upsert'] || '').toLowerCase() === 'true' || method === 'PUT';
      if (storage.has(name) && !upsert) return json(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
      let bytes = rec.raw || Buffer.alloc(0);
      let type = headers['content-type'] || 'application/octet-stream';
      if (/multipart\/form-data/i.test(type)) {
        const parts = parseMultipart(bytes, type);
        const file = parts.find((p) => p.filename !== null || p.name === '' || p.type);
        bytes = file ? file.body : Buffer.alloc(0);
        type = file?.type || 'application/octet-stream';
      }
      storage.set(name, { bytes: bytes.length ? Buffer.from(bytes) : null, size: Number(rec.contentLength) || bytes.length, contentType: type, createdAt: Date.now(), sim: !bytes.length && !!parseSimName(name) });
      deleted.delete(name);
      return json(200, { Id: `mock-${storage.size}-${Date.now()}`, Key: `recuerdos/${name}` });
    }

    // Borrado: DELETE /object/<bucket> con { prefixes: [...] } o DELETE /object/<bucket>/<ruta>
    if (method === 'DELETE') {
      if (!user) return json(400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      let names = [];
      if (rest0) names = [objPath(rest0)];
      else names = Array.isArray(rec.json?.prefixes) ? rec.json.prefixes : [];
      if (mock.rls.delete === 'deny') return json(200, []); // Storage con RLS que no permite borrar: no devuelve objetos borrados
      const removed = [];
      for (const n of names) if (storage.delete(n)) { deleted.add(n); removed.push({ name: n, bucket_id: 'recuerdos', id: `mock-${n}` }); }
      return json(200, removed);
    }
    return json(405, { message: 'método de Storage no soportado por el simulador' });
  }

  /** Compatibilidad con el arnés original: imagen local de `img/` o PNG de 1×1. */
  function fallbackImage(name) {
    const clean = path.basename(String(name)).replace(/^\d+_/, '');
    const f = path.join(REPO, 'img', clean);
    if (!fs.existsSync(f)) return { status: 200, type: 'image/png', body: PNG1 };
    const buf = fs.readFileSync(f);
    // Original «pesado»: bytes de relleno tras el marcador EOI (los decodificadores los ignoran), como una foto de móvil de varios MB.
    const pad = Number(opts.bigOriginals) > buf.length ? Number(opts.bigOriginals) - buf.length : 0;
    return { status: 200, type: 'image/jpeg', body: pad ? Buffer.concat([buf, Buffer.alloc(pad)]) : buf };
  }

  /* ── Auth ───────────────────────────────────────────────────────────────── */
  function auth(rec, user) {
    const { method, path: pth, params, headers } = rec;
    const ep = pth.replace(/^\/auth\/v1/, '');
    if (ep === '/token' && method === 'POST') {
      const grant = params.get('grant_type');
      if (grant === 'password') {
        const a = accounts.find((x) => x.email.toLowerCase() === String(rec.json?.email || '').trim().toLowerCase() && x.password === rec.json?.password);
        if (!a) return json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        if (!profiles.some((p) => String(p.id) === a.id)) profiles.push({ id: a.id, email: a.email, display_name: a.displayName });
        const s = mintSession(a);
        return json(200, { ...s, expires_at: Math.floor(Date.now() / 1000) + s.expires_in });
      }
      if (grant === 'refresh_token') {
        const u = refreshTokens.get(rec.json?.refresh_token);
        if (!u) return json(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' });
        const s = mintSession(u);
        return json(200, { ...s, expires_at: Math.floor(Date.now() / 1000) + s.expires_in });
      }
      return json(400, { code: 400, error_code: 'validation_failed', msg: 'grant_type no soportado por el simulador' });
    }
    if (ep === '/user' && method === 'GET') {
      if (!user) return json(401, { code: 401, error_code: 'bad_jwt', msg: 'sin sesión (prueba)' });
      return json(200, userObject(user));
    }
    if (ep === '/logout' && method === 'POST') {
      const token = String(headers.authorization || '').replace(/^Bearer\s+/i, '');
      sessions.delete(token);
      return { status: 204, type: 'application/json', body: '' };
    }
    return json(401, { msg: 'sin sesión (prueba)' });
  }

  /* ── Entrada ────────────────────────────────────────────────────────────── */
  /**
   * @param {{ method: string, url: URL, headers: Record<string,string>, raw?: Buffer|null, contentLength?: number }} req
   * @returns {Promise<{ status?: number, type?: string, body?: string|Buffer, headers?: object, abort?: boolean, kinds: string[] }>}
   */
  async function handleInner(req) {
    const url = req.url;
    const headers = Object.fromEntries(Object.entries(req.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const rec = {
      n: mock.requests.length + 1, t: Date.now(), method: req.method, url: url.href, path: url.pathname, search: url.search,
      params: url.searchParams, headers, raw: req.raw || null, contentLength: req.contentLength, json: undefined,
    };
    const ct = headers['content-type'] || '';
    if (rec.raw && rec.raw.length && /json/i.test(ct)) { try { rec.json = JSON.parse(rec.raw.toString('utf8')); } catch { rec.json = undefined; } }
    const user = userFrom(headers);
    const logged = {
      n: rec.n, t: rec.t, method: rec.method, url: rec.url, path: rec.path, search: rec.search,
      query: Object.fromEntries(url.searchParams), prefer: headers.prefer || null, authed: !!user, userId: user?.id || null,
      upsert: headers['x-upsert'] ?? null, contentType: ct || null,
      body: rec.json !== undefined ? rec.json : (rec.raw && rec.raw.length ? { bytes: rec.raw.length, multipart: /multipart/i.test(ct) } : null),
      status: null, failed: false,
    };
    mock.requests.push(logged);

    const lat = typeof mock.latency === 'number' ? mock.latency : (/\/storage\/v1\/(object\/public|render)/.test(rec.path) ? mock.latency.images : /\/storage\//.test(rec.path) ? mock.latency.storage : /\/auth\//.test(rec.path) ? mock.latency.auth : mock.latency.rest) || 0;
    if (lat) await sleep(lat);

    const kinds = [];
    if (rec.path.includes('/storage/v1/render/image/')) kinds.push('mock-thumb');
    if (rec.path.includes('/storage/v1/')) kinds.push('mock-storage'); else kinds.push('mock-supabase');

    if (mock.offline) { logged.failed = true; return { abort: true, kinds }; }
    const fail = matchFailure(rec);
    if (fail) {
      if (fail.delay) await sleep(fail.delay);
      logged.failed = true;
      if (fail.abort) return { abort: true, kinds };
      logged.status = fail.status || 500;
      const body = fail.body ?? { message: 'fallo simulado', code: 'MOCK_FAILURE' };
      return { status: logged.status, type: 'application/json', body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body), headers: fail.headers, kinds };
    }

    let res;
    try {
      const p = rec.path;
      if (p.startsWith('/storage/v1/')) res = storageApi(rec, user);
      else if (p.startsWith('/auth/v1/')) res = auth(rec, user);
      else if (p === '/rest/v1/photos') res = rest(rec, 'photos', user);
      else if (p === '/rest/v1/profiles') res = rest(rec, 'profiles', user);
      else if (p === '/rest/v1/albums') res = albumsPlugin ? albumsPlugin.rest(rec, user) : albumsMissingResponse();
      else if (/^\/rest\/v1\/letter(s|_chapters|_photos|_favorites|_reads|_participants)$/.test(p)) res = lettersPlugin ? lettersPlugin.rest(rec, p.slice('/rest/v1/'.length), user) : lettersMissingResponse(p);
      else if (p === '/rest/v1/notes') res = rest(rec, 'notes', user);
      // Tablas y funciones que una prueba simula por su cuenta (p. ej. el rincón): opts.rest(rec, user, nombre) → { status, body } | null.
      else if (typeof opts.rest === 'function' && p.startsWith('/rest/v1/') && (res = opts.rest(rec, user, p.slice('/rest/v1/'.length)))) res = json(res.status ?? 200, res.body ?? null, res.headers);
      else res = json(200, []);
    } catch (e) {
      res = pgError(400, 'PGRST100', String(e.message || e));
    }
    // Range (solo lectura pública de objetos): 206 con el trozo pedido, como Storage. opts.noRange → lo ignora y manda el archivo entero (200).
    const rangeHdr = headers.range && /^bytes=(\d+)-(\d*)$/.exec(headers.range);
    if (rangeHdr && !opts.noRange && rec.method === 'GET' && rec.path.startsWith('/storage/v1/object/') && res.status === 200 && Buffer.isBuffer(res.body)) {
      const total = res.body.length;
      const a = Math.min(Number(rangeHdr[1]), total);
      const b = Math.min(rangeHdr[2] === '' ? total - 1 : Number(rangeHdr[2]), total - 1);
      res = { ...res, status: 206, body: res.body.subarray(a, b + 1), headers: { ...(res.headers || {}), 'Content-Range': `bytes ${a}-${b}/${total}`, 'Accept-Ranges': 'bytes' } };
    }
    logged.status = res.status ?? 200;
    return { ...res, kinds };
  }

  return mock;
}
