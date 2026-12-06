// Funciones PURAS de Recuerdos 2.0 (docs/gallery-architecture.md §5 «filters-core»): normalizar, buscar, filtrar, ordenar,
// agrupar y dar formato. Sin DOM, sin red y sin estado: se prueban con `node --test` (tests/unit/gallery-filters.test.mjs).
//
// Reglas que se respetan en todo el archivo:
//  · Las fechas `YYYY-MM-DD` son SIEMPRE fechas locales (nunca `new Date('YYYY-MM-DD')`, que corre un día en América por la zona UTC).
//  · Filtrar por fecha usa solo fechas reales (`date`); jamás se inventan agrupaciones con la fecha de alta (`created_at`).
//    `created_at` solo sirve para ordenar y desempatar cuando un recuerdo no tiene fecha.
//  · El texto se compara sin acentos ni mayúsculas, pero los emojis y las grafías originales se conservan para mostrarlos.

//  · Nombre del recuerdo y álbum son conceptos distintos en el esquema v2 (memory-names.js). Aquí, el «nombre» de un recuerdo sale de
//    `titleOf` (en legacy es `album`, como siempre) y el álbum se identifica por `albumKeyOf` (`album_id` en v2; `legacy:<nombre>` en legacy).
import { titleOf, albumKeyOf, isV2Row, legacyAlbumId, resolveCover, NO_ALBUM_KEY } from './memory-names.js';

export { NO_ALBUM_KEY };

/* ── Texto ─────────────────────────────────────────────────────────────────────────────────── */

/** Texto comparable: sin acentos, en minúsculas y con espacios simples. Los emojis y símbolos se conservan. */
export function normalize(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CREDENTIAL_RE = /@/;
const TLD_RE = /\.(com|net|org|co|io|app|dev|me|info)$/i;
export const MAX_SEARCH_LENGTH = 120;

/**
 * Texto de búsqueda seguro. El navegador a veces rellena el buscador con el correo guardado de la sesión (autocompletado):
 * un correo no es una búsqueda, así que se descarta (igual que en 1.0). También se acota la longitud.
 */
export function sanitizeSearchText(raw) {
  const value = String(raw ?? '').slice(0, MAX_SEARCH_LENGTH);
  const probe = value.trim();
  if (!probe) return '';
  if (EMAIL_RE.test(probe) || (CREDENTIAL_RE.test(probe) && TLD_RE.test(probe))) return '';
  return value;
}

/* ── Fechas locales ────────────────────────────────────────────────────────────────────────── */

export const MONTH_NAMES = Object.freeze(['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']);
const MONTH_SHORT = Object.freeze(['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']);

const pad2 = (n) => String(n).padStart(2, '0');
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;

/**
 * 'YYYY-MM-DD' → { y, m, d } válido (mes 1-12, día real de ese mes) o null. Solo mira la parte de fecha: no convierte zonas horarias.
 */
export function parseDateParts(value) {
  if (typeof value !== 'string') return null;
  const m = DATE_RE.exec(value.trim());
  if (!m) return null;
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  if (y < 1000 || mo < 1 || mo > 12 || d < 1) return null;
  const last = new Date(y, mo, 0).getDate(); // último día de ese mes (en local)
  if (d > last) return null;
  return { y, m: mo, d };
}

/** 'YYYY-MM-DD' → Date LOCAL a las 12:00 (sin desfase UTC y a salvo de cambios de hora a medianoche). null si no es una fecha real. */
export function parseLocalDate(value) {
  const p = parseDateParts(value);
  return p ? new Date(p.y, p.m - 1, p.d, 12, 0, 0, 0) : null;
}

/** Clave 'YYYY-MM-DD' de un valor de fecha válido, o ''. */
export function dateKey(value) {
  const p = parseDateParts(value);
  return p ? `${p.y}-${pad2(p.m)}-${pad2(p.d)}` : '';
}

/** Date local de la fecha (Date o 'YYYY-MM-DD'); null si no es válida. */
function asLocalDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  return parseLocalDate(value);
}

const capitalize = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** «13 jul 2026». Cadena vacía si la fecha no existe. */
export function formatDateShort(value) {
  const d = asLocalDate(value);
  if (!d) return '';
  return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

/** «13 de julio de 2026». Cadena vacía si la fecha no existe. */
export function formatDateLong(value) {
  const d = asLocalDate(value);
  if (!d) return '';
  return `${d.getDate()} de ${MONTH_NAMES[d.getMonth()]} de ${d.getFullYear()}`;
}

/** «Julio de 2026» (encabezado editorial de un mes). */
export function formatMonthYear(year, month) {
  const m = Number(month);
  if (!(m >= 1 && m <= 12) || !Number.isFinite(Number(year))) return '';
  return `${capitalize(MONTH_NAMES[m - 1])} de ${Number(year)}`;
}

/** Intervalo breve y legible: «13 jul 2026», «13 – 20 jul 2026», «30 jun – 2 jul 2026» o «12 dic 2025 – 3 ene 2026». '' si no hay fechas. */
export function formatDateRange(from, to) {
  const a = parseDateParts(from); const b = parseDateParts(to || from);
  if (!a && !b) return '';
  if (!a || !b) return formatDateShort(a ? from : to);
  if (a.y === b.y && a.m === b.m && a.d === b.d) return formatDateShort(from);
  if (a.y === b.y && a.m === b.m) return `${a.d} – ${formatDateShort(to)}`;
  if (a.y === b.y) return `${a.d} ${MONTH_SHORT[a.m - 1]} – ${formatDateShort(to)}`;
  return `${formatDateShort(from)} – ${formatDateShort(to)}`;
}

/* ── Derivados de un recuerdo ──────────────────────────────────────────────────────────────── */

/** Milisegundos del recuerdo: su día a las 12:00 locales; si no hay fecha, el alta (`created_at`); si tampoco, 0. */
export function itemTimestamp(item) {
  const d = parseLocalDate(item?.date);
  if (d) return d.getTime();
  const t = Date.parse(item?.created_at ?? '');
  return Number.isFinite(t) ? t : 0;
}

/** ¿Tiene derivados 480/1440? Sí si el nombre del archivo empieza por `v2-` (misma regla que image-service). */
export function isV2Path(path, url) {
  const fromPath = String(path || '').split('/').pop() || '';
  const file = fromPath || String(url || '').split('?')[0].split('/').pop() || '';
  return /^v2-[a-z0-9]+/i.test(file);
}

/**
 * Texto de búsqueda normalizado de un recuerdo (nombre, lugar, mensaje, autor y fecha en varios formatos). Se separa por saltos de
 * línea para no unir campos. El nombre del ÁLBUM de un recuerdo v2 no está aquí (vive en otra tabla): `filterItems` lo busca con `ctx`.
 */
export function buildSearchKey(item, caps) {
  const parts = [titleOf(item, caps), item?.place, item?.map_location, item?.caption, item?.author_name];
  const p = parseDateParts(item?.date);
  if (p) {
    const dd = pad2(p.d); const mm = pad2(p.m);
    parts.push(`${p.y}-${mm}-${dd} ${dd}/${mm}/${p.y} ${dd}-${mm}-${p.y} ${p.d} ${MONTH_NAMES[p.m - 1]} ${MONTH_SHORT[p.m - 1]} ${p.y}`);
  }
  return parts.map(normalize).filter(Boolean).join('\n');
}

/**
 * Añade los campos derivados en memoria (`_ts`, `_key`, `_title`, `_ak`, `_dk`, `_v2`, `_ratio`) a un recuerdo y devuelve un objeto NUEVO.
 * `_ratio` se conserva si ya existía (lo mide image-service); si no, null. `_dk` = fecha real válida 'YYYY-MM-DD' o ''.
 * `_title` = nombre individual (titleOf) y `_ak` = clave del álbum ('' si no tiene). `caps` = { independentAlbums } (opcional: sin él se
 * deduce de la forma de la fila).
 */
export function prepareItem(item, caps) {
  const prev = item || {};
  return {
    ...prev,
    _ts: itemTimestamp(prev),
    _key: buildSearchKey(prev, caps),
    _title: titleOf(prev, caps),
    _ak: albumKeyOf(prev, caps),
    _dk: dateKey(prev.date),
    _v2: isV2Path(prev.path, prev.url),
    _ratio: Number.isFinite(prev._ratio) && prev._ratio > 0 ? prev._ratio : null,
  };
}

const keyOf = (item) => (typeof item?._key === 'string' ? item._key : buildSearchKey(item));
const dkOf = (item) => (typeof item?._dk === 'string' ? item._dk : dateKey(item?.date));
const tsOf = (item) => (Number.isFinite(item?._ts) ? item._ts : itemTimestamp(item));

/* ── Búsqueda y filtros ────────────────────────────────────────────────────────────────────── */

/**
 * Búsqueda parcial: TODOS los términos (separados por espacios) deben aparecer en algún campo, sin acentos ni mayúsculas.
 * Campos: nombre/álbum, lugar, ubicación del mapa, mensaje, autor y fecha (`2026-07-13`, `13/07/2026`, `julio`, `jul`, `2026`…).
 */
export function matches(item, text) {
  const terms = normalize(sanitizeSearchText(text)).split(' ').filter(Boolean);
  if (!terms.length) return true;
  const key = keyOf(item);
  for (const t of terms) if (!key.includes(t)) return false;
  return true;
}

export const EMPTY_QUERY = Object.freeze({ text: '', place: '', album: '', year: '', month: '', from: '', to: '', sort: 'recent', seed: 1 });
export const SORTS = Object.freeze(['recent', 'oldest', 'random']);
export const emptyQuery = () => ({ ...EMPTY_QUERY });

/** ¿Hay algún filtro activo? (el orden y la semilla no cuentan). */
export function hasActiveFilters(query) {
  const q = query || {};
  return !!(normalize(sanitizeSearchText(q.text)) || q.place || q.album || q.year || q.month || q.from || q.to);
}

/**
 * Lista de filtros activos para mostrarlos como etiquetas: [{ key, label, value, patch }]. `patch` es lo que hay que pasar a setQuery para quitarlo.
 * `ctx.albumLabel(valor)` (opcional; el almacén lo ofrece como `store.albumLabel`) traduce un identificador de álbum a su nombre.
 */
export function activeFilters(query, ctx) {
  const q = query || {};
  const out = [];
  if (normalize(sanitizeSearchText(q.text))) out.push({ key: 'text', label: `«${String(q.text).trim()}»`, value: q.text, patch: { text: '' } });
  if (q.place) out.push({ key: 'place', label: q.place, value: q.place, patch: { place: '' } });
  if (q.album) {
    const label = q.album === NO_ALBUM_KEY ? 'Sin álbum' : (ctx?.albumLabel?.(q.album) || String(q.album).replace(/^legacy:/, ''));
    out.push({ key: 'album', label, value: q.album, patch: { album: '' } });
  }
  if (q.year) out.push({ key: 'year', label: String(q.year), value: q.year, patch: { year: '' } });
  if (q.month) out.push({ key: 'month', label: capitalize(MONTH_NAMES[Number(q.month) - 1] || String(q.month)), value: q.month, patch: { month: '' } });
  if (q.from || q.to) {
    const label = q.from && q.to ? formatDateRange(q.from, q.to) : q.from ? `Desde ${formatDateShort(q.from)}` : `Hasta ${formatDateShort(q.to)}`;
    out.push({ key: 'range', label, value: `${q.from || ''}|${q.to || ''}`, patch: { from: '', to: '' } });
  }
  return out;
}

/** Mes 1-12 como número (acepta '7', '07', 7) o 0 si no es válido. */
const monthNum = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 12 ? n : 0; };
const yearNum = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1000 && n <= 9999 ? n : 0; };

/**
 * ¿El recuerdo pertenece al álbum `value`? `value` puede ser:
 *  · NO_ALBUM_KEY → recuerdos SIN álbum;
 *  · el identificador del álbum (`album_id` en v2; `legacy:<nombre>` en legacy);
 *  · un nombre de álbum (sin distinguir mayúsculas ni acentos): en legacy es el texto de `album` (como siempre) y en v2 el nombre real del
 *    álbum, que llega en `ctx.albumNameOf(item)` (nombre normalizado o ''; el almacén lo ofrece cuando ya cargó los álbumes).
 */
export function matchesAlbum(item, value, ctx) {
  const v = String(value ?? '').trim();
  if (!v) return true;
  const key = typeof item?._ak === 'string' ? item._ak : albumKeyOf(item);
  if (v === NO_ALBUM_KEY) return key === '';
  if (key && key === v) return true;
  const nv = normalize(v);
  if (isV2Row(item)) { const name = ctx?.albumNameOf ? ctx.albumNameOf(item) : ''; return !!name && name === nv; }
  return normalize(item?.album) === nv;
}

/** Filtro de un grupo abierto (scope): álbum, lugar o fecha ('YYYY', 'YYYY-MM' o 'YYYY-MM-DD'). `ctx` solo lo usa el álbum (ver matchesAlbum). */
export function matchesScope(item, scope, ctx) {
  if (!scope || !scope.type) return true;
  const v = String(scope.value ?? '');
  if (scope.type === 'album') return matchesAlbum(item, v, ctx);
  if (scope.type === 'place') return normalize(item?.place) === normalize(v);
  if (scope.type === 'date') { const dk = dkOf(item); return !!dk && dk.startsWith(v); }
  return true;
}

/**
 * Filtra por texto, lugar, álbum, año, mes e intervalo [from, to] (inclusive). Los filtros se combinan con «y».
 * Año/mes/intervalo usan solo fechas reales: un recuerdo sin fecha queda fuera en cuanto se filtra por fecha.
 */
export function filterItems(items, query, scope = null, ctx = null) {
  const list = Array.isArray(items) ? items : [];
  const q = query || {};
  const terms = normalize(sanitizeSearchText(q.text)).split(' ').filter(Boolean);
  const place = normalize(q.place);
  const album = String(q.album ?? '').trim();
  const year = yearNum(q.year);
  const month = monthNum(q.month);
  let from = dateKey(q.from); let to = dateKey(q.to);
  if (from && to && from > to) [from, to] = [to, from];
  const byDate = !!(year || month || from || to);
  if (!terms.length && !place && !album && !byDate && !scope) return list.slice();
  return list.filter((item) => {
    if (terms.length) {
      const key = keyOf(item);
      let albumName = null; // el nombre del álbum (v2) se pide solo si algún término no está en el resto
      for (const t of terms) {
        if (key.includes(t)) continue;
        if (albumName === null) albumName = ctx?.albumNameOf ? ctx.albumNameOf(item) || '' : '';
        if (!albumName || !albumName.includes(t)) return false;
      }
    }
    if (place && normalize(item?.place) !== place) return false;
    if (album && !matchesAlbum(item, album, ctx)) return false;
    if (byDate) {
      const dk = dkOf(item);
      if (!dk) return false;
      if (year && Number(dk.slice(0, 4)) !== year) return false;
      if (month && Number(dk.slice(5, 7)) !== month) return false;
      if (from && dk < from) return false;
      if (to && dk > to) return false;
    }
    return scope ? matchesScope(item, scope, ctx) : true;
  });
}

/* ── Orden ─────────────────────────────────────────────────────────────────────────────────── */

/** Hash determinista de 32 bits (mezcla de la semilla y el identificador). */
function hash32(text, seed) {
  let h = (Number(seed) | 0) ^ 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x85ebca6b);
    h ^= h >>> 13;
  }
  h = Math.imul(h ^ (h >>> 16), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Orden estable y NUEVO (no muta). `query.sort`:
 *  · 'recent' (por defecto): día del recuerdo, más nuevo primero; empate → alta más nueva → posición original.
 *  · 'oldest': exactamente el inverso de 'recent'.
 *  · 'random': determinista según `query.seed` y el id (no depende del orden de entrada: editar o añadir un recuerdo no baraja los demás).
 */
export function sortItems(items, query) {
  const list = Array.isArray(items) ? items : [];
  const sort = query?.sort;
  if (sort === 'random') {
    const seed = Number.isFinite(Number(query?.seed)) ? Number(query.seed) : 1;
    return list
      .map((item, i) => ({ item, i, r: hash32(String(item?.id ?? i), seed) }))
      .sort((a, b) => a.r - b.r || (String(a.item?.id) < String(b.item?.id) ? -1 : String(a.item?.id) > String(b.item?.id) ? 1 : a.i - b.i))
      .map((e) => e.item);
  }
  const dir = sort === 'oldest' ? -1 : 1;
  return list
    .map((item, i) => ({ item, i, ts: tsOf(item), cr: Date.parse(item?.created_at ?? '') || 0 }))
    .sort((a, b) => dir * ((b.ts - a.ts) || (b.cr - a.cr) || (a.i - b.i)))
    .map((e) => e.item);
}

/* ── Facetas (opciones de los filtros) ─────────────────────────────────────────────────────── */

const collator = typeof Intl !== 'undefined' ? new Intl.Collator('es', { sensitivity: 'base', numeric: true }) : null;
const byLabel = (a, b) => (collator ? collator.compare(a, b) : a.localeCompare(b));

/** Agrupa por texto normalizado conservando la grafía más frecuente (con sus emojis). Devuelve Map<clave, { label, count, items }>. */
function groupByText(items, field) {
  const groups = new Map();
  for (const item of items) {
    const raw = String(item?.[field] ?? '').trim();
    if (!raw) continue;
    const key = normalize(raw);
    if (!key) continue;
    let g = groups.get(key);
    if (!g) { g = { label: raw, count: 0, items: [], spell: new Map() }; groups.set(key, g); }
    g.count++;
    g.items.push(item);
    g.spell.set(raw, (g.spell.get(raw) || 0) + 1);
  }
  for (const g of groups.values()) {
    let best = g.label; let n = 0;
    for (const [s, c] of g.spell) if (c > n || (c === n && s < best)) { best = s; n = c; }
    g.label = best;
    delete g.spell;
  }
  return groups;
}

/**
 * Opciones de los filtros calculadas sobre TODOS los recuerdos (no se achican al filtrar).
 * `opts.independent` (esquema v2): los álbumes salen de `opts.albums` (la lista del almacén, con `count`) como `{ id, name, count }` en el orden dado;
 * mientras no estén cargados es []. Sin `opts.independent` (legacy): como siempre, `{ name, count }` desde el texto de `album`.
 */
export function buildFacets(items, opts = {}) {
  const list = Array.isArray(items) ? items : [];
  const places = [...groupByText(list, 'place').values()].map((g) => g.label).sort(byLabel);
  const albums = opts.independent
    ? (opts.albums || []).map((a) => ({ id: a.id, name: a.name, count: a.count }))
    : [...groupByText(list, 'album').values()].map((g) => ({ name: g.label, count: g.count })).sort((a, b) => byLabel(a.name, b.name));
  const years = new Set();
  const months = new Map();
  for (const item of list) {
    const dk = dkOf(item);
    if (!dk) continue;
    const y = Number(dk.slice(0, 4)); const m = Number(dk.slice(5, 7));
    years.add(y);
    const k = `${y}-${m}`;
    const e = months.get(k);
    if (e) e.count++; else months.set(k, { year: y, month: m, count: 1 });
  }
  return {
    places,
    albums,
    years: [...years].sort((a, b) => b - a),
    months: [...months.values()].sort((a, b) => b.year - a.year || b.month - a.month),
  };
}

/* ── Agrupación (modos Álbumes / Fechas / Lugares) ─────────────────────────────────────────── */

const validCoord = (lat, lng) => {
  if (lat === null || lng === null || lat === undefined || lng === undefined || lat === '' || lng === '') return false;
  const a = Number(lat); const b = Number(lng);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 && !(Math.abs(a) < 1e-6 && Math.abs(b) < 1e-6);
};

/** Datos comunes de un grupo: cantidad, portada (el más reciente con foto) e intervalo de fechas reales. */
function finishGroup(key, label, items, extra = {}) {
  let cover = null; let coverTs = -Infinity;
  let from = ''; let to = '';
  for (const item of items) {
    if (item?.url) { const ts = tsOf(item); if (ts > coverTs) { cover = item; coverTs = ts; } }
    const dk = dkOf(item);
    if (dk) { if (!from || dk < from) from = dk; if (!to || dk > to) to = dk; }
  }
  return { key, label, items, count: items.length, cover, from: from || null, to: to || null, ...extra };
}

/** Ordena grupos: 'recent' (último recuerdo más nuevo primero), 'oldest', 'appearance' (como aparecen en la lista), 'name' o 'count'. */
function orderGroups(groups, order) {
  const latest = (g) => g.items.reduce((m, it) => Math.max(m, tsOf(it)), -Infinity);
  const first = new Map(groups.map((g, i) => [g, i]));
  const list = groups.slice();
  if (order === 'appearance') return list;
  if (order === 'name') return list.sort((a, b) => byLabel(a.label, b.label));
  if (order === 'count') return list.sort((a, b) => b.count - a.count || first.get(a) - first.get(b));
  const dir = order === 'oldest' ? -1 : 1;
  const L = new Map(list.map((g) => [g, latest(g)]));
  return list.sort((a, b) => dir * (L.get(b) - L.get(a)) || first.get(a) - first.get(b));
}

function textGroups(items, field, opts, extra) {
  const list = Array.isArray(items) ? items : [];
  const map = groupByText(list, field);
  const groups = orderGroups([...map.entries()].map(([key, g]) => finishGroup(key, g.label, g.items, extra ? extra(g.items) : {})), opts?.order || 'recent');
  if (opts?.includeUnnamed) {
    const rest = list.filter((it) => !normalize(it?.[field]));
    if (rest.length) groups.push(finishGroup('', opts.unnamedLabel || 'Sin nombre', rest, extra ? extra(rest) : {}));
  }
  return groups;
}

/**
 * Álbumes: agrupa por el campo `album` (el mismo campo es el nombre de un recuerdo individual). No inventa nombres:
 * los recuerdos sin álbum no forman grupo (salvo `includeUnnamed`). Cada grupo: { key, label, items, count, cover, from, to }.
 * @param {object} [opts]  { order: 'recent'|'oldest'|'appearance'|'name'|'count', includeUnnamed, unnamedLabel }
 */
export function groupAlbums(items, opts) {
  if (opts?.independent) return albumGroupsV2(items, opts);
  // Legacy: el grupo es el texto de `album`; su identificador estable es `legacy:<nombre normalizado>` (no existe en la base de datos).
  return textGroups(items, 'album', opts).map((g) => ({ ...g, id: g.key ? legacyAlbumId(g.label) : null, legacy: true }));
}

/** Esquema v2: un grupo por álbum REAL (solo los que tienen algún recuerdo en `items`; para ver también los vacíos usar store.albums()). */
function albumGroupsV2(items, opts) {
  const list = Array.isArray(items) ? items : [];
  const albums = Array.isArray(opts.albums) ? opts.albums : [];
  const members = new Map();
  for (const item of list) {
    const k = typeof item?._ak === 'string' ? item._ak : albumKeyOf(item, { independentAlbums: true });
    if (!k) continue;
    let m = members.get(k);
    if (!m) { m = []; members.set(k, m); }
    m.push(item);
  }
  const groups = albums.filter((a) => members.has(String(a.id))).map((a) => {
    const g = finishGroup(String(a.id), a.name, members.get(String(a.id)), { id: a.id, description: a.description ?? null, coverPhotoId: null, legacy: false });
    const cover = resolveCover(a.coverPhotoId, g.items);
    g.cover = cover.item; g.coverPhotoId = cover.id;
    return g;
  });
  const out = orderGroups(groups, opts?.order || 'recent');
  if (opts?.includeUnnamed) {
    const rest = list.filter((it) => !(typeof it?._ak === 'string' ? it._ak : albumKeyOf(it, { independentAlbums: true })));
    if (rest.length) out.push(finishGroup('', opts.unnamedLabel || 'Sin álbum', rest, { id: null, description: null, coverPhotoId: null, legacy: false }));
  }
  return out;
}

/**
 * Lugares: agrupa por `place`. Añade `coords` ({ lat, lng } del primer recuerdo con coordenadas válidas, o null) y `mapLabel`
 * (nombre del lugar en el mapa) para poder abrirlo en el mapa sin inventar coordenadas.
 */
export function groupPlaces(items, opts) {
  return textGroups(items, 'place', opts, (members) => {
    const hit = members.find((it) => validCoord(it?.map_lat, it?.map_lng));
    return {
      coords: hit ? { lat: Number(hit.map_lat), lng: Number(hit.map_lng) } : null,
      mapLabel: String((hit?.map_location || members.find((it) => it?.map_location)?.map_location || '')).trim(),
    };
  });
}

/**
 * Fechas: un grupo por año y mes con fechas REALES, p. ej. «Diciembre de 2026». Los recuerdos sin fecha no forman grupo
 * (salvo `includeUndated`). Cada grupo: { key: 'YYYY-MM', label, year, month, items, count, cover, from, to }.
 */
export function groupDates(items, opts) {
  const list = Array.isArray(items) ? items : [];
  const map = new Map();
  const undated = [];
  for (const item of list) {
    const dk = dkOf(item);
    if (!dk) { undated.push(item); continue; }
    const key = dk.slice(0, 7);
    let g = map.get(key);
    if (!g) { g = []; map.set(key, g); }
    g.push(item);
  }
  const groups = orderGroups([...map.entries()].map(([key, members]) => {
    const year = Number(key.slice(0, 4)); const month = Number(key.slice(5, 7));
    return finishGroup(key, formatMonthYear(year, month), members, { year, month });
  }), opts?.order || 'recent');
  if (opts?.includeUndated && undated.length) groups.push(finishGroup('', opts.undatedLabel || 'Sin fecha', undated, { year: 0, month: 0 }));
  return groups;
}

/* ── Un día como hoy ───────────────────────────────────────────────────────────────────────── */

/**
 * Recuerdos con fecha real en el mismo día del mes que `now` en un mes o año ANTERIOR. Devuelve [{ item, monthsAgo, anniversary }]
 * ordenado del más cercano al más lejano (anniversary = coincide también el mes: «hace N años»). No inventa nada: sin fecha, no entra.
 */
export function onThisDay(items, now = new Date()) {
  const list = Array.isArray(items) ? items : [];
  const ny = now.getFullYear(); const nm = now.getMonth() + 1; const nd = now.getDate();
  const out = [];
  for (const item of list) {
    const p = parseDateParts(dkOf(item));
    if (!p || p.d !== nd) continue;
    const monthsAgo = (ny - p.y) * 12 + (nm - p.m);
    if (monthsAgo <= 0) continue;
    out.push({ item, monthsAgo, anniversary: monthsAgo % 12 === 0 });
  }
  return out.sort((a, b) => a.monthsAgo - b.monthsAgo || tsOf(b.item) - tsOf(a.item));
}
