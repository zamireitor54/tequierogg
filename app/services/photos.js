// Lectura de SOLO LECTURA de las fotos para Inicio (sin cargar supabase-js).
// Nunca escribe ni borra nada. Si RLS no permite leer sin sesión, devuelve [] y la interfaz muestra un estado vacío.
import { SUPABASE } from '../config.js';
import { shuffle } from '../utils/rotation.js';
import { photoAccessReady } from './photo-access.js';

const COLUMNS = 'id,url,place,map_location,caption,date,album,created_at';

/** Token de sesión (si ya iniciaste sesión en este navegador y no ha caducado). Solo se lee, nunca se envía a otro sitio. */
function sessionToken() {
  try {
    const raw = localStorage.getItem(SUPABASE.storageKey);
    if (!raw) return null;
    const s = JSON.parse(raw);
    const expiresAt = Number(s?.expires_at || 0) * 1000;
    if (!s?.access_token || (expiresAt && expiresAt < Date.now() + 15000)) return null;
    return s.access_token;
  } catch {
    return null;
  }
}

export function hasStoredSession() {
  return !!sessionToken();
}

/** Clave estable de un recuerdo: su identificador real (o la URL si no tuviera). */
export const memoryKey = (item) => (item?.id !== undefined && item?.id !== null && String(item.id) !== '' ? `id:${item.id}` : `url:${item?.url}`);

/** Fotos recientes (más nuevas primero). Inicio pide una colección amplia (200) UNA vez y rota con ella sin volver a consultar. */
export async function fetchRecentPhotos({ limit = 48, signal } = {}) {
  const url = `${SUPABASE.url}/rest/v1/photos?select=${COLUMNS}&order=created_at.desc&limit=${limit}`;
  const headers = { apikey: SUPABASE.publishableKey, Accept: 'application/json' };
  const token = sessionToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, signal });
  if (!res.ok) throw new Error(`photos ${res.status}`);
  const rows = await res.json();
  await photoAccessReady();   // las fotos son privadas: no se entrega ninguna antes de poder firmarla
  return Array.isArray(rows) ? rows.filter((r) => r && typeof r.url === 'string' && /^https?:\/\//.test(r.url)) : [];
}

/**
 * Fotos reales de UN día (solo lectura): `photos.date` dentro de [día, día siguiente). La usa la foto impresa de Inicio cuando la fecha elegida
 * en el calendario tiene recuerdos propios. Una sola consulta pequeña por fecha (el llamador la guarda en caché); si RLS no deja leer o falla la red,
 * lanza y el llamador se queda con sus recuerdos. Nunca escribe ni borra.
 */
export async function fetchPhotosOnDate(dateKey, { limit = 6, signal } = {}) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
  if (!m) return [];
  const next = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
  const nextKey = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
  const url = `${SUPABASE.url}/rest/v1/photos?select=id,url,date,caption&date=gte.${dateKey}&date=lt.${nextKey}&order=created_at.asc&limit=${Math.max(1, Math.min(12, Number(limit) || 6))}`;
  const headers = { apikey: SUPABASE.publishableKey, Accept: 'application/json' };
  const token = sessionToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, signal });
  if (!res.ok) throw new Error(`photos ${res.status}`);
  const rows = await res.json();
  await photoAccessReady();   // las fotos son privadas: no se entrega ninguna antes de poder firmarla
  return Array.isArray(rows) ? rows.filter((r) => r && typeof r.url === 'string' && /^https?:\/\//.test(r.url)) : [];
}

/** Elige n fotos distintas al azar (Fisher–Yates): cada vez que se entra a Inicio sale una selección nueva. */
export function pickRandom(items, n = 8, rand = Math.random) {
  return shuffle(items, rand).slice(0, n);
}

/** Elige n fotos distintas con una semilla diaria (estable durante el día). Ya no la usa Inicio; se conserva por compatibilidad. */
export function pickDaily(items, n = 6, now = new Date()) {
  if (items.length <= n) return items.slice();
  const seed = now.getFullYear() * 1000 + Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(now.getFullYear(), 0, 0)) / 86400000);
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0; // mulberry32
    let x = s;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  return pickRandom(items, n, rand);
}

/* ── Miniaturas ────────────────────────────────────────────────────────────
 * Supabase redimensiona en /storage/v1/render/image/... (función de pago; verificada en el proyecto real, misión P01).
 * Estrategia: intentarla; si falla se usa el original. El «plan B» (usar originales en toda la app) solo se activa cuando hay EVIDENCIA
 * de que el servicio no está disponible: varios fallos de URLs DISTINTAS y ningún éxito en esta sesión. Antes bastaba UN error
 * (p. ej. un corte de red o una imagen demasiado grande para transformar) para que toda la app sirviera originales durante 24 h. */
const FLAG = 'zamge.thumbs';

const FLAG_AT = 'zamge.thumbs.at';
const FLAG_TTL_MS = 30 * 60 * 1000;   // un error transitorio no debe apagar las miniaturas por mucho tiempo (antes 24 h)
export const THUMB_FAIL_THRESHOLD = 3; // fallos de URLs distintas, sin ningún éxito, para descartar el servicio
let thumbOkSeen = false;               // alguna transformación funcionó en esta sesión: un fallo aislado es de esa imagen
const thumbFailed = new Set();

function thumbsKnownUnsupported() {
  try {
    if (thumbOkSeen) return false;
    if (localStorage.getItem(FLAG) !== 'no') return false;
    return Date.now() - Number(localStorage.getItem(FLAG_AT) || 0) < FLAG_TTL_MS;
  } catch { return false; }
}

/** ok = una transformación funcionó (restablece de inmediato). !ok = una falló; `key` identifica la URL para no contar dos veces la misma. */
export function rememberThumbSupport(ok, key = '') {
  try {
    if (ok) {
      thumbOkSeen = true;
      thumbFailed.clear();
      localStorage.setItem(FLAG, 'ok');
      localStorage.setItem(FLAG_AT, String(Date.now()));
      return;
    }
    if (thumbOkSeen) return;
    thumbFailed.add(String(key || thumbFailed.size + 1));
    if (thumbFailed.size >= THUMB_FAIL_THRESHOLD) {
      localStorage.setItem(FLAG, 'no');
      localStorage.setItem(FLAG_AT, String(Date.now()));
    }
  } catch { /* sin almacenamiento */ }
}

/** Solo pruebas: olvida lo aprendido en esta sesión. */
export function resetThumbSupport() {
  thumbOkSeen = false;
  thumbFailed.clear();
  try { localStorage.removeItem(FLAG); localStorage.removeItem(FLAG_AT); } catch { /* sin almacenamiento */ }
}


/* ── Derivados propios de las fotos subidas con 2.0 (v2) ───────────────────────────────────────────────
 * Las fotos nuevas suben, junto al original, `v2-<op>-480.webp` y `v2-<op>-1440.webp`. Vive aquí (módulo pequeño y puro) para que Inicio
 * y los módulos antiguos los pidan sin cargar image-service (46 KB). Las históricas no tienen derivados: nunca se inventa la URL. */
const HTTP_RE = /^https?:\/\//i;
export function isV2Url(url) {
  const file = String(url || '').split('?')[0].split('/').pop() || '';
  try { return /^v2-[a-z0-9]+/i.test(decodeURIComponent(file)); } catch { return false; }   // un % mal formado no debe romper la lista
}
/** URL de un derivado a partir de la del original: …/v2-<op>.jpg → …/v2-<op>-480.webp. null si no es una URL v2 limpia. */
export function v2DerivativeUrl(originalUrl, kind) {
  if (typeof originalUrl !== 'string' || !HTTP_RE.test(originalUrl.trim())) return null;
  const suffix = kind === 'display' ? '-1440.webp' : kind === 'thumb' ? '-480.webp' : null;
  if (!suffix) return null;
  const [base, query] = originalUrl.split('?');
  const m = /^(.*\/v2-[A-Za-z0-9]+)(?:-(?:1440|480))?\.[A-Za-z0-9]+$/.exec(base);
  if (!m) return null;
  return m[1] + suffix + (query ? `?${query}` : '');
}

/**
 * Miniatura que NUNCA recorta: `resize=contain` dentro de un cuadro `width` × `maxHeight` conserva la proporción real de la foto
 * (a diferencia de `cover`, que rellena y recorta). La usa el mosaico de Recuerdos: la tarjeta toma su forma de esta imagen, así
 * que no puede haber zoom ni recortes. Misma regla de «plan B» que thumbUrl (devuelve el original si no hay transformaciones).
 */
export function fitThumbUrl(originalUrl, width, maxHeight = Math.round(width * 4)) {
  if (thumbsKnownUnsupported()) return originalUrl;
  const marker = '/storage/v1/object/public/';
  const i = originalUrl.indexOf(marker);
  if (i < 0) return originalUrl;
  const base = originalUrl.slice(0, i) + '/storage/v1/render/image/public/' + originalUrl.slice(i + marker.length).split('?')[0];
  const params = new URLSearchParams({ width: String(width), height: String(maxHeight), quality: '70', resize: 'contain' });
  return `${base}?${params}`;
}

export function thumbUrl(originalUrl, width, height) {
  if (thumbsKnownUnsupported()) return originalUrl;
  const marker = '/storage/v1/object/public/';
  const i = originalUrl.indexOf(marker);
  if (i < 0) return originalUrl;
  const base = originalUrl.slice(0, i) + '/storage/v1/render/image/public/' + originalUrl.slice(i + marker.length).split('?')[0];
  const params = new URLSearchParams({ width: String(width), quality: '70', resize: 'cover' });
  if (height) params.set('height', String(height));
  return `${base}?${params}`;
}
