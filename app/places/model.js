// Modelo de «Nuestros lugares» (Misión Lugares 2.0). Módulo PURO: sin DOM, sin red, sin estado y sin escribir nada; se prueba con
// `node --test` (tests/unit/places-model.test.mjs).
//
// Es una VISTA DERIVADA de los recuerdos del store (no hay otra fuente de verdad ni otra caché de fotos): agrupa los recuerdos por lugar
// con las mismas reglas que el catálogo de Recuerdos (`placeKey`, app/gallery/places.js) y separa TRES cosas distintas:
//   · un nombre de lugar guardado (`place`),
//   · una ubicación cartográfica real (`map_lat`/`map_lng` de la base de datos o, si faltan, la guardada en este navegador por
//     `locationOf`): jamás se inventa ni se geocodifica por el nombre,
//   · un recuerdo sin lugar ni ubicación (solo se cuenta).
// Un lugar con nombre pero sin ningún punto real es «por ubicar» y NO tiene marcador. Un lugar con varios puntos distintos conserva todos
// (un marcador por punto): nunca se promedian ni se elige uno solo.
import { placeKey, cleanPlaceName, itemLocation } from '../gallery/places.js';

export const POINT_DECIMALS = 4;      // ≈ 11 m: dos recuerdos a menos de eso son el mismo punto
export const COVERS = 3;              // fotografías representativas de la tarjeta

/** Texto comparable: sin acentos, minúsculas y espacios simples. */
export const norm = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const memoriesText = (n) => plural(n, 'recuerdo', 'recuerdos');
export const placesText = (n) => plural(n, 'lugar', 'lugares');

const dayOf = (item) => String(item?.date || item?.created_at || '').slice(0, 10);
const stampOf = (item) => { const t = Date.parse(item?.created_at ?? ''); return Number.isFinite(t) ? t : 0; };
/** Más recientes primero: por día (texto AAAA-MM-DD), luego por creación y, al final, por posición original (estable). */
const recentFirst = (a, b) => (dayOf(b.item) > dayOf(a.item) ? 1 : dayOf(b.item) < dayOf(a.item) ? -1 : (stampOf(b.item) - stampOf(a.item)) || (a.i - b.i));

export const pointKeyOf = (lat, lng) => `${Number(lat).toFixed(POINT_DECIMALS)},${Number(lng).toFixed(POINT_DECIMALS)}`;
export const coordsName = (lat, lng) => `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
export const pinIdOf = (key, pointKey) => `${key}|${pointKey}`;

const mostFrequent = (counts, prefer = () => 0) => [...counts.entries()].sort((a, b) => b[1].n - a[1].n || prefer(b[0]) - prefer(a[0]) || a[1].first - b[1].first)[0]?.[0] ?? '';

/**
 * Construye el modelo a partir de los recuerdos.
 * @param {object[]} items  recuerdos del store (`store.getState().items`).
 * @param {{ locationOf?: Function }} [opts]  `locationOf` (location-service) solo se consulta para recuerdos SIN coordenadas propias.
 * @returns {{ places, located, pending, pins, byKey, itemIndex, labelIndex, totals }}
 */
export function buildModel(items, { locationOf } = {}) {
  const groups = new Map();
  const itemIndex = new Map();
  let unplaced = 0;
  const list = Array.isArray(items) ? items : [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const loc = itemLocation(item, { locationOf });
    const fromPlace = cleanPlaceName(item.place);
    const fromMap = cleanPlaceName(item.map_location) || (loc ? cleanPlaceName(loc.label) : '');
    // El nombre: el lugar escrito; si falta, la etiqueta del punto del mapa; si tampoco hay, el punto real como texto (nunca un nombre inventado).
    const name = fromPlace || fromMap || (loc ? coordsName(loc.lat, loc.lng) : '');
    if (!name) { unplaced += 1; continue; }
    const key = placeKey(name) || (loc ? `pt:${pointKeyOf(loc.lat, loc.lng)}` : '');
    if (!key) { unplaced += 1; continue; }
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, spellings: new Map(), entries: [], points: new Map() }));
    const spelling = g.spellings.get(name) || { n: 0, first: i, scoped: !!fromPlace };
    spelling.n += 1;
    g.spellings.set(name, spelling);
    const entry = { item, i, loc };
    g.entries.push(entry);
    if (loc) {
      const pk = pointKeyOf(loc.lat, loc.lng);
      let p = g.points.get(pk);
      if (!p) g.points.set(pk, (p = { key: pk, entries: [] }));
      p.entries.push(entry);
    }
  }

  const places = [];
  for (const g of groups.values()) {
    const sorted = [...g.entries].sort(recentFirst);
    const placeName = mostFrequent(g.spellings, (s) => (g.spellings.get(s).scoped ? 1 : 0));
    const scoped = new Map([...g.spellings].filter(([, v]) => v.scoped));
    const scopeName = scoped.size ? mostFrequent(scoped) : '';
    const points = [...g.points.values()].map((p) => {
      const es = [...p.entries].sort(recentFirst);
      const labels = new Map();
      for (const e of es) { const l = cleanPlaceName(e.loc.label); if (l) labels.set(l, { n: (labels.get(l)?.n || 0) + 1, first: e.i }); }
      return {
        key: p.key, lat: es[0].loc.lat, lng: es[0].loc.lng,
        label: mostFrequent(labels) || placeName, labels: [...labels.keys()], count: es.length,
        items: es.map((e) => e.item),
      };
    }).sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1));
    const located = sorted.filter((e) => e.loc).map((e) => e.item);
    const unlocated = sorted.filter((e) => !e.loc).map((e) => e.item);
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    const place = {
      key: g.key, name: placeName, scopeName,
      spellings: [...g.spellings.keys()],
      count: sorted.length,
      items: sorted.map((e) => e.item),
      located, unlocated,
      points,
      covers: sorted.slice(0, COVERS).map((e) => e.item),
      last: dayOf(sorted[0].item) || null,
      isLocated: points.length > 0,
      bounds: points.length ? [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]] : null,
    };
    places.push(place);
    for (const e of sorted) {
      const pk = e.loc ? pointKeyOf(e.loc.lat, e.loc.lng) : null;
      itemIndex.set(String(e.item.id), { key: g.key, pointKey: pk, pinId: pk ? pinIdOf(g.key, pk) : null });
    }
  }
  places.sort((a, b) => b.count - a.count || (b.last || '').localeCompare(a.last || '') || a.name.localeCompare(b.name, 'es', { sensitivity: 'base', numeric: true }));

  const located = places.filter((p) => p.isLocated);
  const pending = places.filter((p) => !p.isLocated);
  const pins = [];
  for (const p of located) for (const pt of p.points) pins.push({ id: pinIdOf(p.key, pt.key), placeKey: p.key, pointKey: pt.key, lat: pt.lat, lng: pt.lng, count: pt.count, name: p.name });
  const byKey = new Map(places.map((p) => [p.key, p]));
  // Etiquetas del mapa de cada punto («Mosquera» para el lugar «Mosquera 🌳»): el visor puede pedir un lugar por esa etiqueta. Un nombre de lugar manda siempre.
  const labelIndex = new Map();
  for (const p of located) for (const pt of p.points) for (const l of pt.labels) { const k = placeKey(l); if (k && !byKey.has(k) && !labelIndex.has(k)) labelIndex.set(k, { key: p.key, pinId: pinIdOf(p.key, pt.key) }); }
  return {
    places, located, pending, pins, byKey, itemIndex, labelIndex,
    totals: {
      places: places.length, located: located.length, pending: pending.length,
      memories: places.reduce((n, p) => n + p.count, 0), unplaced, items: list.length,
    },
  };
}

/** Clave estable de los marcadores: sirve para saber si hace falta tocar el mapa tras un cambio de datos. */
export const pinsSignature = (pins) => pins.map((p) => `${p.id}:${p.count}:${p.lat}:${p.lng}`).join('|');

/**
 * Busca entre los lugares (nombre y grafías, sin acentos ni mayúsculas). Sin texto devuelve todos en su orden.
 * Orden: empieza por el texto → una palabra empieza por el texto → lo contiene; a igualdad, el orden del modelo.
 */
export function searchPlaces(places, query) {
  const q = norm(query);
  if (!q) return places;
  const scored = [];
  places.forEach((p, i) => {
    let best = 0;
    for (const name of p.spellings.length ? p.spellings : [p.name]) {
      const n = norm(name);
      if (n.startsWith(q)) best = Math.max(best, 3);
      else if (n.split(' ').some((w) => w.startsWith(q))) best = Math.max(best, 2);
      else if (n.includes(q)) best = Math.max(best, 1);
    }
    if (best) scored.push({ p, best, i });
  });
  return scored.sort((a, b) => b.best - a.best || a.i - b.i).map((s) => s.p);
}

/**
 * Qué lugar (y punto y recuerdo) pide un evento del mapa.
 *  · { item }  (memory-map:spotlight-photo): el recuerdo, con sus coordenadas reales. Si el recuerdo no está en el modelo pero trae
 *              coordenadas válidas, se devuelve un punto transitorio (nunca se inventa nada).
 *  · { place, photoId? } (memory-map:focus-place): el lugar por nombre; si trae photoId, el punto de ese recuerdo.
 * @returns {{ key, pinId, itemId, transient }|null}
 */
export function resolveFocus(model, req = {}) {
  const item = req.item && typeof req.item === 'object' ? req.item : null;
  const id = item?.id ?? req.photoId;
  if (id !== undefined && id !== null && id !== '') {
    const hit = model.itemIndex.get(String(id));
    if (hit) return { key: hit.key, pinId: hit.pinId, itemId: String(id), transient: null };
  }
  const lat = Number(item?.map_lat);
  const lng = Number(item?.map_lng);
  if (item && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6)) {
    const key = placeKey(cleanPlaceName(item.place) || cleanPlaceName(item.map_location));
    const known = key ? model.byKey.get(key) : null;
    if (known) return { key: known.key, pinId: null, itemId: id != null ? String(id) : '', transient: null };
    return { key: '', pinId: null, itemId: id != null ? String(id) : '', transient: { lat, lng, item } };
  }
  const name = typeof req.place === 'string' ? req.place : '';
  const k = name ? placeKey(cleanPlaceName(name)) : '';
  const place = k ? model.byKey.get(k) : null;
  const itemId = id != null && id !== '' ? String(id) : '';
  if (place) return { key: place.key, pinId: null, itemId, transient: null };
  const byLabel = k ? model.labelIndex?.get(k) : null;     // el nombre pedido es la etiqueta de un punto del mapa
  return byLabel ? { key: byLabel.key, pinId: byLabel.pinId, itemId, transient: null } : null;
}

/** Texto corto de la última fecha de un lugar («14 mar 2026»); '' si no hay. */
export function shortDay(day, locale = 'es-CO') {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day || ''));
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(d).replace(/\./g, '');
}
