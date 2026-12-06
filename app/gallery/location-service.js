// Servicio de ubicaciones de Recuerdos 2.0 (docs/gallery-architecture.md §5). Sin Leaflet ni DOM.
//
//  · placeOptions(items): lugares REALES ya usados en nuestros recuerdos (nunca se inventan).
//  · storedLocation / storeLocation: ubicaciones guardadas en este navegador con las claves heredadas de 1.0
//    (zamge-photo-map-locations-v1 y zamge-photo-map-points-v1); nunca se pisan coordenadas existentes sin pedirlo.
//  · search / reverse: Nominatim (OpenStreetMap) con caché, al menos 1,1 s entre peticiones, Accept-Language: es,
//    cancelables y sin enviar datos personales (solo el texto buscado o el punto que elegiste en el mapa).
//
// Las coordenadas EXIF de las fotos NO se leen en ningún sitio, así que nunca llegan aquí.

export const LOCATION_KEYS = Object.freeze({
  labels: 'zamge-photo-map-locations-v1',
  points: 'zamge-photo-map-points-v1',
  cache: 'zamge.geo.cache.v1',
});

const NOMINATIM = 'https://nominatim.openstreetmap.org';
const MIN_GAP_MS = 1100; // política de uso de Nominatim: como máximo 1 petición por segundo
const MIN_QUERY = 3; // no se busca «mientras escribes» con 1-2 letras
const CACHE_MAX = 80;
const CACHE_TTL = 30 * 24 * 60 * 60 * 1000;

/* ── Utilidades puras ─────────────────────────────────────────────────────────────────────── */
/** Texto comparable: sin acentos, minúsculas y espacios simples (los emojis se conservan). */
export function normalizeKey(value) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** ¿Son coordenadas reales? (finitas, dentro de rango y no el punto 0,0 de «sin dato»). */
export function isValidCoord(lat, lng) {
  const a = Number(lat);
  const b = Number(lng);
  if (lat === null || lng === null || lat === '' || lng === '' || lat === undefined || lng === undefined) return false;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  if (Math.abs(a) > 90 || Math.abs(b) > 180) return false;
  return !(Math.abs(a) < 1e-6 && Math.abs(b) < 1e-6);
}

export function coordsLabel(lat, lng) {
  return `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
}

const abortError = () => (typeof DOMException === 'function'
  ? new DOMException('Cancelado', 'AbortError')
  : Object.assign(new Error('Cancelado'), { name: 'AbortError' }));

/* ── Fábrica (dependencias inyectables para pruebas) ──────────────────────────────────────── */
/**
 * @param {object} [deps]
 * @param {Function} [deps.fetch]    fetch (por omisión, el global).
 * @param {Function} [deps.now]      reloj en ms.
 * @param {Function} [deps.sleep]    sleep(ms, signal) → Promise (rechaza con AbortError si se cancela).
 * @param {object|Function} [deps.storage]  Storage o función que lo devuelve (por omisión, localStorage si existe).
 */
export function createLocationService(deps = {}) {
  const now = deps.now || (() => Date.now());
  const doFetch = (...args) => (deps.fetch || globalThis.fetch)(...args);
  const sleep = deps.sleep || ((ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  }));
  const storage = () => {
    try { return typeof deps.storage === 'function' ? deps.storage() : (deps.storage || globalThis.localStorage || null); } catch { return null; }
  };

  const readJson = (key) => {
    try {
      const v = JSON.parse(storage()?.getItem(key) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  };
  const writeJson = (key, value) => {
    try { storage()?.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  };

  /* ── Ubicaciones guardadas ── */
  function storedLocation(id) {
    if (id === undefined || id === null || id === '') return null;
    const k = String(id);
    const label = String(readJson(LOCATION_KEYS.labels)[k] ?? '').trim();
    const p = readJson(LOCATION_KEYS.points)[k];
    const has = p && isValidCoord(p.lat, p.lng);
    if (!label && !has) return null;
    return { label, lat: has ? Number(p.lat) : null, lng: has ? Number(p.lng) : null };
  }

  /**
   * Guarda la ubicación de un recuerdo. Sin `overwrite`, lo que ya existe (nombre o coordenadas) NO se pisa: solo se completa lo que falta.
   * Con `overwrite: true` se reemplaza; con `loc` nulo y `overwrite: true` se borra. Devuelve lo que quedó guardado.
   */
  function storeLocation(id, loc, { overwrite = false } = {}) {
    if (id === undefined || id === null || id === '') return null;
    const k = String(id);
    const labels = readJson(LOCATION_KEYS.labels);
    const points = readJson(LOCATION_KEYS.points);
    const label = String(loc?.label ?? '').trim();
    const okPoint = !!loc && isValidCoord(loc.lat, loc.lng);
    const hadLabel = !!String(labels[k] ?? '').trim();
    const hadPoint = !!points[k] && isValidCoord(points[k].lat, points[k].lng);
    let changedLabels = false;
    let changedPoints = false;

    if (overwrite) {
      if (label) { labels[k] = label; changedLabels = true; } else if (k in labels) { delete labels[k]; changedLabels = true; }
      if (okPoint) { points[k] = { lat: Number(loc.lat), lng: Number(loc.lng) }; changedPoints = true; } else if (k in points) { delete points[k]; changedPoints = true; }
    } else {
      if (label && !hadLabel) { labels[k] = label; changedLabels = true; }
      if (okPoint && !hadPoint) { points[k] = { lat: Number(loc.lat), lng: Number(loc.lng) }; changedPoints = true; }
    }
    if (changedLabels) writeJson(LOCATION_KEYS.labels, labels);
    if (changedPoints) writeJson(LOCATION_KEYS.points, points);
    return storedLocation(id);
  }

  /** Ubicación efectiva de un recuerdo: la de la base de datos y, si falta, la guardada en este navegador (como en 1.0). */
  function locationOf(item) {
    if (!item) return null;
    if (isValidCoord(item.map_lat, item.map_lng)) {
      return { label: String(item.map_location || item.place || '').trim(), lat: Number(item.map_lat), lng: Number(item.map_lng) };
    }
    const s = storedLocation(item.id);
    if (s && s.lat !== null) return { label: s.label || String(item.map_location || item.place || '').trim(), lat: s.lat, lng: s.lng };
    return null;
  }

  /**
   * Lugares reales ya usados: [{ label, count, last, location }] (más usados primero).
   * `label` conserva la grafía más frecuente (con sus emojis); `location` es el punto del mapa más usado con ese lugar (o null).
   * field: 'place' (por omisión), 'map_location' o 'both'.
   */
  function placeOptions(items, { field = 'place', limit = 60 } = {}) {
    const fields = field === 'both' ? ['place', 'map_location'] : [field === 'map_location' ? 'map_location' : 'place'];
    const groups = new Map();
    for (const item of Array.isArray(items) ? items : []) {
      if (!item) continue;
      const loc = locationOf(item);
      const day = String(item.date || item.created_at || '').slice(0, 10);
      const seen = new Set();
      for (const f of fields) {
        const label = typeof item[f] === 'string' ? item[f].trim() : '';
        const key = normalizeKey(label);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { spellings: new Map(), count: 0, last: '', points: new Map() }));
        g.count++;
        g.spellings.set(label, (g.spellings.get(label) || 0) + 1);
        if (day > g.last) g.last = day;
        if (loc) {
          const pk = `${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}`;
          const cur = g.points.get(pk) || { n: 0, loc };
          cur.n++;
          g.points.set(pk, cur);
        }
      }
    }
    const best = (map, by) => [...map.entries()].sort((a, b) => by(b) - by(a))[0];
    const out = [...groups.values()].map((g) => {
      const label = best(g.spellings, ([, n]) => n)[0];
      const top = g.points.size ? best(g.points, ([, v]) => v.n)[1].loc : null;
      return { label, count: g.count, last: g.last || null, location: top ? { ...top } : null };
    });
    out.sort((a, b) => b.count - a.count || String(b.last || '').localeCompare(String(a.last || '')) || a.label.localeCompare(b.label, 'es'));
    return out.slice(0, limit);
  }

  /* ── Nominatim: caché, ritmo y cancelación ── */
  const memCache = new Map();
  let diskLoaded = false;

  const cacheGet = (key) => {
    const hit = memCache.get(key);
    if (hit && hit.until > now()) return hit.value;
    if (hit) memCache.delete(key);
    if (!diskLoaded) {
      diskLoaded = true;
      for (const [k, v] of Object.entries(readJson(LOCATION_KEYS.cache))) {
        if (Array.isArray(v) && v[0] > now()) memCache.set(k, { until: v[0], value: v[1] });
      }
      return cacheGet(key);
    }
    return undefined;
  };
  const cacheSet = (key, value) => {
    memCache.delete(key);
    memCache.set(key, { until: now() + CACHE_TTL, value });
    while (memCache.size > CACHE_MAX) memCache.delete(memCache.keys().next().value);
    const disk = {};
    for (const [k, v] of memCache) disk[k] = [v.until, v.value];
    writeJson(LOCATION_KEYS.cache, disk);
  };

  let lastStart = -Infinity; // cuándo empezó la última petición real
  let gate = Promise.resolve(); // las peticiones esperan su turno de una en una (búsqueda y punto del mapa comparten el límite)
  const inflight = { search: null, reverse: null }; // una búsqueda nueva cancela la anterior pendiente (del mismo tipo)

  function waitSlot(signal) {
    const turn = gate.then(async () => {
      if (signal.aborted) throw abortError();
      const wait = lastStart + MIN_GAP_MS - now();
      if (wait > 0) await sleep(wait, signal);
      if (signal.aborted) throw abortError();
      lastStart = now(); // una petición cancelada mientras esperaba NO consume el turno
    });
    gate = turn.catch(() => {});
    return turn;
  }

  async function request(kind, url, signal) {
    inflight[kind]?.abort();
    const ctrl = new AbortController();
    inflight[kind] = ctrl;
    const onOuterAbort = () => ctrl.abort();
    if (signal?.aborted) ctrl.abort(); else signal?.addEventListener('abort', onOuterAbort, { once: true });
    try {
      if (ctrl.signal.aborted) throw abortError();
      await waitSlot(ctrl.signal);
      const res = await doFetch(url, {
        signal: ctrl.signal,
        headers: { 'Accept-Language': 'es' },
        credentials: 'omit', // sin cookies ni sesión: Nominatim no necesita saber quiénes somos
      });
      if (!res.ok) {
        throw Object.assign(new Error(res.status === 429 ? 'Demasiadas búsquedas seguidas. Espera un momento.' : 'No se pudo consultar el mapa.'), { status: res.status });
      }
      return await res.json();
    } finally {
      signal?.removeEventListener('abort', onOuterAbort);
      if (inflight[kind] === ctrl) inflight[kind] = null;
    }
  }

  /**
   * Busca lugares por texto. Devuelve [{ label, subtitle, lat, lng, source: 'remote' }]. Menos de 3 letras → [] sin petición.
   * Rechaza con AbortError si se cancela (o si llega una búsqueda más nueva) y con Error si el servicio falla.
   */
  async function search(query, { signal, country = 'co', limit = 8 } = {}) {
    const q = String(query ?? '').replace(/\s+/g, ' ').trim();
    if (q.length < MIN_QUERY) return [];
    const key = `s|${country || ''}|${normalizeKey(q)}`;
    const cached = cacheGet(key);
    if (cached) return cached.map((r) => ({ ...r }));
    const params = new URLSearchParams({ format: 'jsonv2', limit: String(Math.min(Math.max(limit, 1), 10)), q });
    if (country) params.set('countrycodes', country);
    const data = await request('search', `${NOMINATIM}/search?${params}`, signal);
    const seen = new Set();
    const results = (Array.isArray(data) ? data : [])
      .map((r) => ({
        label: String(r.display_name || '').split(',')[0].trim() || String(r.display_name || '').trim(),
        subtitle: String(r.display_name || '').trim(),
        lat: Number(r.lat),
        lng: Number(r.lon),
        source: 'remote',
      }))
      .filter((r) => r.label && isValidCoord(r.lat, r.lng))
      .filter((r) => { const k = normalizeKey(`${r.label}|${r.subtitle}`); if (seen.has(k)) return false; seen.add(k); return true; });
    cacheSet(key, results);
    return results.map((r) => ({ ...r }));
  }

  /**
   * Nombre del lugar para un punto elegido en el mapa: { label, subtitle, lat, lng, approximate? }.
   * Si el servicio falla o no conoce el punto, devuelve las coordenadas como nombre con approximate: true (como en 1.0).
   * Rechaza solo con AbortError si se cancela (o llega otro punto más nuevo).
   */
  async function reverse(lat, lng, { signal } = {}) {
    if (!isValidCoord(lat, lng)) throw new Error('Coordenadas no válidas.');
    const la = Number(Number(lat).toFixed(5));
    const ln = Number(Number(lng).toFixed(5));
    const fallback = () => ({ label: coordsLabel(la, ln), subtitle: '', lat: la, lng: ln, approximate: true });
    const key = `r|${la}|${ln}`;
    const cached = cacheGet(key);
    if (cached) return { ...cached };
    let data;
    try {
      const params = new URLSearchParams({ format: 'jsonv2', lat: String(la), lon: String(ln), zoom: '18', addressdetails: '1' });
      data = await request('reverse', `${NOMINATIM}/reverse?${params}`, signal);
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      return fallback();
    }
    const a = data?.address || {};
    const pieces = [a.road, a.suburb, a.neighbourhood, a.city || a.town || a.village || a.municipality, a.state].filter(Boolean);
    const label = pieces.length ? pieces.slice(0, 3).join(', ') : String(data?.display_name || '').trim();
    if (!label) return fallback();
    const result = { label, subtitle: String(data?.display_name || '').trim(), lat: la, lng: ln };
    cacheSet(key, result);
    return { ...result };
  }

  return { placeOptions, storedLocation, storeLocation, locationOf, search, reverse, coordsLabel };
}

/* ── Instancia por omisión (usa los globales del navegador) ───────────────────────────────── */
let shared = null;
const svc = () => (shared ||= createLocationService());

export const placeOptions = (items, opts) => svc().placeOptions(items, opts);
export const storedLocation = (id) => svc().storedLocation(id);
export const storeLocation = (id, loc, opts) => svc().storeLocation(id, loc, opts);
export const locationOf = (item) => svc().locationOf(item);
export const search = (query, opts) => svc().search(query, opts);
export const reverse = (lat, lng, opts) => svc().reverse(lat, lng, opts);

export function __resetForTests() { shared = null; }
