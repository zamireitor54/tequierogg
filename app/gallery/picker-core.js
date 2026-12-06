// Lógica pura del selector de ubicación (sin DOM ni Leaflet; se prueba con node --test).
// El selector (map-picker.js) solo la une con el diálogo, el mapa y los servicios.
import { isValidCoord, normalizeKey, coordsLabel } from './location-service.js';

// Mismo centro que el mapa de Nuestros lugares (Bogotá) y su zoom regional.
export const DEFAULT_CENTER = Object.freeze([4.711, -74.0721]);
export const DEFAULT_ZOOM = 10;
export const POINT_ZOOM = 16;      // un punto exacto (tocar el mapa, punto ya guardado)
export const PLACE_ZOOM = 15;      // un resultado de búsqueda o un lugar ya usado (suele ser el centro de una zona)
export const SEARCH_VIEW_ZOOM = 14; // la búsqueda inicial solo acerca la vista; nunca marca un punto
export const MAX_RESULTS = 6;
export const MAX_PLACES = 6;

/** Máximo de nombres de lugar pedidos al servicio en una misma apertura (la política de Nominatim ya limita el ritmo). */
export const REVERSE_BUDGET = 10;

export const coordsText = (p) => coordsLabel(p.lat, p.lng);
export const round6 = (n) => Math.round(Number(n) * 1e6) / 1e6;

/**
 * Texto que se envía al buscador: sin emojis ni símbolos decorativos («Mosquera 🌷» → «Mosquera»). Conserva letras, números,
 * espacios y la puntuación habitual de una dirección. El texto que la persona ve en el campo no se toca.
 */
export function cleanSearchText(text) {
  return String(text ?? '')
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}‍️⃣]/gu, ' ')
    .replace(/[^\p{L}\p{N}\s.,#'’\-ºª°/&()]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Resultado del buscador → { label, subtitle, lat, lng } o null si no tiene un punto válido. */
export function normalizeResult(r) {
  if (!r) return null;
  const lat = Number(r.lat ?? r.latitude);
  const lng = Number(r.lng ?? r.lon ?? r.longitude);
  if (!isValidCoord(lat, lng)) return null;
  const full = String(r.subtitle || r.display_name || '').trim();
  const label = String(r.label || r.name || full.split(',')[0] || '').trim();
  return { label: label || coordsLabel(lat, lng), subtitle: full && full !== label ? full : '', lat, lng };
}

/** Lugares ya usados (placeOptions del servicio) → { label, count, location: {lat,lng}|null }. Nunca se inventa nada. */
export function normalizePlaces(list) {
  const out = [];
  const seen = new Set();
  for (const p of Array.isArray(list) ? list : []) {
    const label = String(p?.label ?? '').trim();
    const key = normalizeKey(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const lat = Number(p?.location?.lat);
    const lng = Number(p?.location?.lng);
    out.push({
      label,
      count: Math.max(0, Math.floor(Number(p?.count) || 0)),
      location: isValidCoord(lat, lng) ? { lat, lng } : null,
    });
  }
  return out;
}

/** Lugares que ya usamos y coinciden con lo escrito (sin acentos ni mayúsculas). Sin texto, los más usados. */
export function filterPlaces(places, query, limit = MAX_PLACES) {
  const q = normalizeKey(cleanSearchText(query));
  const list = Array.isArray(places) ? places : [];
  const hit = q ? list.filter((p) => normalizeKey(p.label).includes(q)) : list;
  return hit.slice(0, limit);
}

/** Atajos de un toque: los lugares usados que ya tienen un punto en el mapa (sirven también sin conexión). */
export function placeShortcuts(places, limit = 4) {
  return (Array.isArray(places) ? places : []).filter((p) => p.location).slice(0, limit);
}

/** Punto y texto de búsqueda con los que arranca el selector. Sin coordenadas válidas NO hay punto (nunca se inventa uno). */
export function startState({ initial = null, initialPlace = '' } = {}) {
  const lat = Number(initial?.lat);
  const lng = Number(initial?.lng);
  const has = !!initial && initial.lat !== null && initial.lng !== null && initial.lat !== '' && initial.lng !== '' && isValidCoord(lat, lng);
  const point = has ? { lat, lng, label: String(initial.label || '').trim() } : null;
  // Con un punto ya guardado el campo arranca vacío (el punto se ve en «Lugar seleccionado»); sin punto, con el lugar del recuerdo.
  const query = has ? '' : String(initialPlace || initial?.label || '').trim();
  return { point, query, isEdit: has };
}

/** Texto del encabezado: distingue «Añadir» de «Editar» (el selector siempre es una edición, nunca solo consulta). */
export function headerCopy(isEdit) {
  return isEdit
    ? { title: 'Editar ubicación', subtitle: 'Se guarda cuando confirmes.' }
    : { title: 'Añadir ubicación', subtitle: 'Busca un lugar o toca el mapa.' };
}

/** Contenido de la barra «Lugar seleccionado». */
export function selectionCopy(cur) {
  if (!cur) return { set: false, name: 'Todavía sin punto', coords: 'Toca el mapa o busca.' };
  const coords = coordsText(cur);
  if (cur.labelPending) return { set: true, name: 'Buscando el nombre del lugar…', coords };
  const label = String(cur.label || '').trim();
  if (!label || label === coords) return { set: true, name: coords, coords: 'Punto marcado en el mapa' };
  return { set: true, name: label, coords };
}

/** Frase para lectores de pantalla tras una búsqueda. */
export function resultsAnnouncement(local, remote, { failed = false } = {}) {
  const n = local + remote;
  if (failed && !n) return 'No pudimos buscar ahora. Toca el mapa para marcar el lugar.';
  if (!n) return 'Sin resultados. Prueba con otro nombre o toca el mapa.';
  return `${n} ${n === 1 ? 'resultado' : 'resultados'}. Usa las flechas arriba y abajo para recorrerlos y Enter para elegir.`;
}

/** Contador de peticiones permitidas (tope por apertura). */
export function createBudget(max = REVERSE_BUDGET) {
  let used = 0;
  return {
    take() { if (used >= max) return false; used++; return true; },
    get used() { return used; },
    get left() { return Math.max(0, max - used); },
  };
}
