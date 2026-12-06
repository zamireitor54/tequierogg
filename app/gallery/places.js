// Catálogo de lugares de Recuerdos 2.0 (Misión 03.1, ampliación «crear lugares desde el editor»; docs/gallery-architecture.md §13).
// Módulo PURO: sin DOM, sin red, sin estado y sin escribir nada; se prueba con `node --test` (tests/unit/gallery-places.test.mjs).
//
// En `photos` un lugar es solo TEXTO (`place`) más, aparte y opcional, un punto del mapa (`map_location`, `map_lat`, `map_lng`).
// NO existe una tabla de lugares ni se quiere: el catálogo se DERIVA de los recuerdos cargados, y un lugar nuevo se persiste únicamente
// al guardar el recuerdo (o la subida) que lo usa, como el `place` de esa foto. Reglas:
//  · Las grafías históricas NUNCA se reescriben ni se unifican en la base de datos: aquí solo se AGRUPAN (misma `placeKey`).
//  · El NOMBRE de un lugar no son sus COORDENADAS: un lugar puede existir sin ubicación cartográfica. Las coordenadas que se
//    ofrecen salen siempre de recuerdos reales (la más repetida); jamás se inventan ni se geocodifican por el nombre.
//  · Elegir un lugar que ya tiene coordenadas permite REUTILIZARLAS solo si el recuerdo aún no tiene ubicación; si ya la tiene
//    (en la base de datos o, con `locationOf`, en este navegador) nunca se sobrescribe automáticamente (`suggestLocation`).
import { clean, collapse, normalizeName } from './memory-names.js';

/** Longitud máxima del nombre de un lugar (la misma que ya admiten los campos de Lugar del formulario). */
export const PLACE_NAME_MAX = 160;

// Signos que no distinguen un lugar de otro cuando van al final («Bogotá.», «¡Chía!», «Casa…»). Los emojis y símbolos SÍ cuentan.
const TRAILING_RE = /[\s.,;:!?¡¿…·'"“”‘’«»]+$/u;
// Selectores de variación y caracteres de ancho cero: «❤️» y «❤» son el mismo lugar.
const INVISIBLE_RE = /[​-‍⁠﻿︎️]/g;

const isObject = (v) => !!v && typeof v === 'object';

/** Misma regla que `isValidCoord` de location-service (se repite aquí para que este módulo no cargue nada más). */
export function validCoord(lat, lng) {
  if (lat === null || lng === null || lat === '' || lng === '' || lat === undefined || lng === undefined) return false;
  const a = Number(lat);
  const b = Number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  if (Math.abs(a) > 90 || Math.abs(b) > 180) return false;
  return !(Math.abs(a) < 1e-6 && Math.abs(b) < 1e-6);
}

/**
 * Clave de comparación de un lugar: recorta, colapsa espacios, minúsculas, sin acentos y sin signos finales. '' si no hay nada que comparar.
 * «  Bogotá  D.C. » → «bogota d.c» · «CHÍA!» → «chia» · «Casa 🏡» → «casa 🏡».
 */
export function placeKey(name) {
  return normalizeName(clean(typeof name === 'string' ? name.replace(INVISIBLE_RE, '') : '')).replace(TRAILING_RE, '');
}

/** Nombre de lugar tal como se guardaría: recortado y con los espacios internos colapsados (se conserva la grafía). '' si está en blanco. */
export function cleanPlaceName(name) {
  return collapse(typeof name === 'string' ? name.replace(INVISIBLE_RE, '') : '');
}

/** ¿El nombre escrito sirve? → { ok:true, name } | { ok:false, code:'empty'|'too_long', error }. */
export function validatePlaceName(typed) {
  const name = cleanPlaceName(typed);
  if (!name || !placeKey(name)) return { ok: false, code: 'empty', error: 'Escribe el nombre del lugar.' };
  if (name.length > PLACE_NAME_MAX) return { ok: false, code: 'too_long', error: `El nombre del lugar admite hasta ${PLACE_NAME_MAX} caracteres.` };
  return { ok: true, name };
}

/** Punto del mapa de un recuerdo: { label, lat, lng } o null. Primero las columnas de la base de datos y, si faltan, `locationOf(item)` (opcional). */
export function itemLocation(item, { locationOf } = {}) {
  if (!isObject(item)) return null;
  if (validCoord(item.map_lat, item.map_lng)) {
    return { label: cleanPlaceName(item.map_location) || cleanPlaceName(item.place), lat: Number(item.map_lat), lng: Number(item.map_lng) };
  }
  if (typeof locationOf === 'function') {
    try {
      const r = locationOf(item);
      if (r && validCoord(r.lat, r.lng)) return { label: cleanPlaceName(r.label) || cleanPlaceName(item.place), lat: Number(r.lat), lng: Number(r.lng) };
    } catch { /* un resolutor roto no impide armar el catálogo */ }
  }
  return null;
}

const stamp = (item) => {
  const t = Date.parse(item.created_at ?? '') || Date.parse(item.date ?? '');
  return Number.isFinite(t) ? t : NaN;
};
const byText = (a, b) => String(a).localeCompare(String(b), 'es', { sensitivity: 'base', numeric: true });

/**
 * Catálogo de lugares a partir de los recuerdos: un lugar por `placeKey`, ordenado por nombre.
 *  · name: grafía canónica = la más usada; en empate, la más antigua (por `created_at`, o por `date`) y, si no hay fechas, la primera de la lista.
 *  · variants: las OTRAS grafías con que aparece (más usadas primero), sin incluir `name`. spellings: todas, con su cantidad.
 *  · count: recuerdos con ese lugar. location: { label, lat, lng } con el punto más repetido entre sus recuerdos (en empate, el del
 *    recuerdo más reciente) o null si ninguno tiene coordenadas reales.
 * Recuerdos sin `place` (o con solo signos) no cuentan. El resultado y sus entradas están congelados.
 * @param {object[]} items
 * @param {{ locationOf?: (item: object) => ({label?:string,lat:number,lng:number}|null) }} [opts]
 *   `locationOf` solo se consulta para recuerdos SIN coordenadas propias (p. ej. el `locationOf` de location-service, que lee puntos
 *   guardados en este navegador); por omisión solo cuentan las columnas de la base de datos.
 * @returns {ReadonlyArray<{ key:string, name:string, variants:string[], spellings:{name:string,count:number}[], count:number, location:{label:string,lat:number,lng:number}|null }>}
 */
export function buildPlaceCatalog(items, opts = {}) {
  const groups = new Map();
  const list = Array.isArray(items) ? items : [];
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (!isObject(it)) continue;
    const spelling = cleanPlaceName(it.place);
    if (!spelling) continue;
    const key = placeKey(spelling);
    if (!key) continue;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, count: 0, spellings: new Map(), points: new Map() }));
    g.count++;
    const t = stamp(it);
    let s = g.spellings.get(spelling);
    if (!s) g.spellings.set(spelling, (s = { name: spelling, count: 0, oldest: Infinity, first: i }));
    s.count++;
    if (Number.isFinite(t) && t < s.oldest) s.oldest = t;
    const loc = itemLocation(it, opts);
    if (loc) {
      const pk = `${loc.lat.toFixed(5)},${loc.lng.toFixed(5)}`;
      let p = g.points.get(pk);
      if (!p) g.points.set(pk, (p = { n: 0, loc, latest: -Infinity, first: i }));
      p.n++;
      if (Number.isFinite(t) && t > p.latest) { p.latest = t; if (loc.label) p.loc = loc; }
    }
  }
  const out = [];
  for (const g of groups.values()) {
    const spellings = [...g.spellings.values()].sort((a, b) => b.count - a.count || a.oldest - b.oldest || a.first - b.first || byText(a.name, b.name));
    const top = [...g.points.values()].sort((a, b) => b.n - a.n || b.latest - a.latest || a.first - b.first)[0] || null;
    out.push(Object.freeze({
      key: g.key,
      name: spellings[0].name,
      variants: Object.freeze(spellings.slice(1).map((s) => s.name)),
      spellings: Object.freeze(spellings.map((s) => Object.freeze({ name: s.name, count: s.count }))),
      count: g.count,
      location: top ? Object.freeze({ ...top.loc }) : null,
    }));
  }
  out.sort((a, b) => byText(a.name, b.name) || (a.key < b.key ? -1 : 1));
  // Índice por clave (no enumerable) para resolver y buscar en O(1).
  Object.defineProperty(out, 'byKey', { value: new Map(out.map((p) => [p.key, p])), enumerable: false });
  return Object.freeze(out);
}

/** Lugar del catálogo con esa clave (o con la clave de ese texto). null si no existe. */
export function findPlace(catalog, keyOrName) {
  if (!Array.isArray(catalog)) return null;
  const raw = typeof keyOrName === 'string' ? keyOrName : '';
  const key = raw ? placeKey(raw) : '';
  if (!key) return null;
  if (catalog.byKey instanceof Map) return catalog.byKey.get(key) || null;
  return catalog.find((p) => p.key === key) || null;
}

/**
 * Coincidencias mientras se escribe, sin distinguir acentos ni mayúsculas: primero los que EMPIEZAN con lo escrito, luego los que tienen
 * una palabra que empieza así y al final los que lo contienen (dentro de cada grupo: más usados primero y luego por nombre).
 * Sin texto devuelve todos, más usados primero. `limit` recorta el resultado (por omisión, sin límite).
 * Devuelve las mismas entradas del catálogo (no copias).
 */
export function matchPlaces(catalog, query, { limit = Infinity } = {}) {
  if (!Array.isArray(catalog) || !catalog.length) return [];
  const q = placeKey(typeof query === 'string' ? query : '');
  const rank = (p) => {
    if (!q) return 0;
    if (p.key.startsWith(q)) return 0;
    if (p.key.includes(` ${q}`)) return 1;
    return p.key.includes(q) ? 2 : -1;
  };
  const hits = [];
  for (const p of catalog) {
    const r = rank(p);
    if (r >= 0) hits.push([r, p]);
  }
  hits.sort((a, b) => a[0] - b[0] || b[1].count - a[1].count || byText(a[1].name, b[1].name));
  const out = hits.map((h) => h[1]);
  return Number.isFinite(limit) ? out.slice(0, Math.max(0, limit)) : out;
}

/**
 * Qué hacer con lo que la persona escribió en el campo Lugar:
 *  · { kind:'empty' }  → nada escrito (o solo signos).
 *  · { kind:'existing', place, name, key, exact } → ya existe un lugar con esa clave (espacios, mayúsculas, acentos o signos finales
 *    distintos): se usa la grafía existente (`name`, la canónica) y NO se crea un duplicado. `exact`: lo escrito coincide letra por
 *    letra con alguna grafía histórica.
 *  · { kind:'new', name, key } → lugar nuevo; `name` es lo escrito recortado y con espacios colapsados (se conserva la grafía).
 * No escribe nada: un lugar nuevo solo se persiste al guardar el recuerdo que lo usa.
 */
export function resolvePlaceInput(catalog, typed) {
  const name = cleanPlaceName(typed);
  const key = placeKey(name);
  if (!name || !key) return { kind: 'empty', name: '', key: '' };
  const place = findPlace(catalog, key);
  if (place) return { kind: 'existing', place, name: place.name, key, exact: place.spellings.some((s) => s.name === name) };
  return { kind: 'new', name, key };
}

/** Coordenadas REALES asociadas a un lugar (las del punto más repetido entre sus recuerdos): { label, lat, lng } (copia) o null. */
export function placeLocation(catalog, keyOrName) {
  const p = findPlace(catalog, keyOrName);
  return p && p.location ? { ...p.location } : null;
}

const sameCoords = (a, b) => Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lng - b.lng) < 1e-5;

/**
 * ¿Se pueden reutilizar las coordenadas del lugar elegido en este recuerdo?  → { reusable, location, current, reason }
 *  · reusable: true SOLO si el lugar tiene coordenadas reales y el recuerdo todavía no tiene ubicación. Nunca se pisa una ubicación
 *    ya asignada: si la tiene, reusable es false y la interfaz debe preguntar.
 *  · location: coordenadas candidatas del lugar ({ label, lat, lng }) cuando existen, sea reusable o no (para ofrecerlas con una pregunta); si no, null.
 *  · current: la ubicación que el recuerdo ya tiene (o null).
 *  · reason: 'reusable' | 'item_has_location' | 'same_location' | 'place_without_location' | 'unknown_place' | 'no_place'.
 * @param {object[]} catalog
 * @param {object|null} item  Recuerdo (o borrador sin id en «Añadir recuerdo»); null/{} = sin ubicación.
 * @param {string} placeName  Lugar elegido o escrito.
 * @param {{ locationOf?: Function }} [opts]  Para detectar la ubicación guardada en este navegador (ver buildPlaceCatalog).
 */
export function suggestLocation(catalog, item, placeName, opts = {}) {
  const current = itemLocation(item, opts);
  const key = placeKey(placeName);
  if (!key) return { reusable: false, location: null, current, reason: 'no_place' };
  const place = findPlace(catalog, key);
  if (!place) return { reusable: false, location: null, current, reason: 'unknown_place' };
  if (!place.location) return { reusable: false, location: null, current, reason: 'place_without_location' };
  const location = { ...place.location };
  if (!current) return { reusable: true, location, current: null, reason: 'reusable' };
  if (sameCoords(current, location)) return { reusable: false, location, current, reason: 'same_location' };
  return { reusable: false, location, current, reason: 'item_has_location' };
}
