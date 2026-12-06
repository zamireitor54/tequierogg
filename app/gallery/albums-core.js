// Administración de álbumes (Misión 03.1, agente A2): lógica PURA, sin DOM ni red (se prueba con `node --test`,
// tests/unit/gallery-albums-admin.test.mjs). La interfaz (albums-admin.js, album-dialog.js, album-picker.js, album-chooser.js,
// albums-view.js) solo pinta lo que aquí se decide: textos, reglas de selección, plan para deshacer, composición de las tarjetas.
// El estado de los álbumes NO vive aquí: lo posee `store.js` (docs/gallery-architecture.md §13 y §14).
import { normalizeName, validateAlbumName, validateAlbumDescription, ALBUM_NAME_MAX, ALBUM_DESCRIPTION_MAX, NO_ALBUM_KEY } from './memory-names.js';

export { NO_ALBUM_KEY, ALBUM_NAME_MAX, ALBUM_DESCRIPTION_MAX, normalizeName };

/** Nota honesta del modo sin migrar (la base de datos todavía no tiene la tabla de álbumes). */
export const ADMIN_NOTE = 'La administración de álbumes se activa al actualizar la base de datos.';
/** Tope de miniaturas que se montan de una vez en el selector (el resto llega al desplazarse). */
export const PICKER_BATCH = 90;

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const memoriesText = (n) => plural(n, 'recuerdo', 'recuerdos');
export const photosText = (n) => plural(n, 'foto', 'fotos');
export const quoted = (name) => `“${String(name ?? '').trim()}”`;

/* ── Cantidades ────────────────────────────────────────────────────────────────────────────── */
/** «5 fotos», o «2 de 5 fotos» cuando hay filtros y solo se ven algunas. */
export function albumCountLabel(shown, total = shown) {
  const t = Number.isFinite(total) ? total : shown;
  return shown === t ? photosText(shown) : `${shown} de ${photosText(t)}`;
}

/** Línea de meta de la cabecera de un álbum: «12 recuerdos · jun 2025 – ago 2026» / «2 de 12 recuerdos» con filtros. */
export function albumHeaderMeta({ shown, total, range = '' }) {
  const count = shown === total ? memoriesText(shown) : `${shown} de ${memoriesText(total)}`;
  return [count, range].filter(Boolean).join(' · ');
}

export const unalbumedLinkLabel = (n) => `Ver recuerdos sin álbum (${n})`;
export const albumsCountText = (n) => plural(n, 'álbum', 'álbumes');

/** Cambia cuando cambia algo que la cabecera de un álbum muestra (nombre, descripción, cantidad, portada). */
export function albumSig(a) {
  if (!a) return '';
  return [a.id, a.name, a.description ?? '', a.count, a.coverPhotoId ?? '', a.coverExplicit ? 1 : 0].join('|');
}

/* ── Confirmaciones tras cada acción ───────────────────────────────────────────────────────── */
/**
 * Texto de la confirmación de un movimiento.
 *  kind 'add'    → «3 recuerdos añadidos a “Ojitos”»
 *  kind 'move'   → «3 recuerdos movidos a “Ojitos”» (sin álbum de destino: «3 recuerdos quedaron sin álbum»)
 *  kind 'remove' → «1 recuerdo quitado de “Ojitos”. Sigue en tu galería.»
 * `moved` = cuántos cambiaron de verdad; si fue 0 (ya estaban allí) se dice sin fingir un cambio.
 */
export function moveMessage({ kind, moved, albumName = '', toName = '' }) {
  const n = moved;
  if (!n) return kind === 'remove' ? 'Esos recuerdos no estaban en ningún álbum.' : `Esos recuerdos ya estaban en ${quoted(toName || albumName)}.`;
  const noun = n === 1 ? 'recuerdo' : 'recuerdos';
  if (kind === 'add') return `${n} ${noun} ${n === 1 ? 'añadido' : 'añadidos'} a ${quoted(albumName)}`;
  if (kind === 'remove') return `${n} ${noun} ${n === 1 ? 'quitado' : 'quitados'} de ${quoted(albumName)}. ${n === 1 ? 'Sigue' : 'Siguen'} en tu galería.`;
  if (!toName) return n === 1 ? '1 recuerdo quedó sin álbum' : `${n} recuerdos quedaron sin álbum`;
  return `${n} ${noun} ${n === 1 ? 'movido' : 'movidos'} a ${quoted(toName)}`;
}

/** Aviso de un movimiento que solo salió a medias: «Se movieron 2, pero 1 no se pudo guardar.» */
export function partialMessage(moved, failed) {
  return `Se ${moved === 1 ? 'movió 1' : `movieron ${moved}`}, pero ${failed === 1 ? '1 no se pudo guardar' : `${failed} no se pudieron guardar`}. Inténtalo de nuevo.`;
}

export const deleteAlbumMessage = (album) => (album?.count > 0
  ? 'Los recuerdos no se borran; quedarán sin álbum.'
  : 'El álbum está vacío: no se borra ningún recuerdo.');

/* ── Deshacer ──────────────────────────────────────────────────────────────────────────────── */
/**
 * Plan para revertir un movimiento: cada recuerdo vuelve a su álbum anterior, agrupados para pedir un solo lote por álbum.
 * `prev` = [{ id, albumId|null }] tomado ANTES de mover; `target` = álbum de destino (null = sin álbum). Los que ya estaban en el destino
 * no se tocaron y no se revierten.
 */
export function planUndo(prev, target = null) {
  const to = target === undefined ? null : target;
  const groups = new Map();
  for (const p of Array.isArray(prev) ? prev : []) {
    const from = p.albumId ?? null;
    if ((from === null ? null : String(from)) === (to === null ? null : String(to))) continue;
    const key = from === null ? '' : String(from);
    if (!groups.has(key)) groups.set(key, { albumId: from === null ? null : String(from), ids: [] });
    groups.get(key).ids.push(p.id);
  }
  return [...groups.values()];
}

/* ── Selección de recuerdos ────────────────────────────────────────────────────────────────── */
export function toggleId(ids, id) {
  const next = new Set(ids);
  const key = String(id);
  if (next.has(key)) next.delete(key); else next.add(key);
  return next;
}

/** Quita de la selección lo que ya no está (p. ej. se movió fuera del álbum abierto). Devuelve el MISMO conjunto si no cambió nada. */
export function pruneIds(ids, validIds) {
  const valid = validIds instanceof Set ? validIds : new Set([...(validIds || [])].map(String));
  let changed = false;
  const next = new Set();
  for (const id of ids) { if (valid.has(id)) next.add(id); else changed = true; }
  return changed ? next : ids;
}

export const selectionLabel = (n) => (n === 0 ? 'Elige recuerdos' : n === 1 ? '1 seleccionado' : `${n} seleccionados`);

/** Qué acciones de la barra de selección están disponibles. «Quitar» y «Usar como portada» solo existen dentro de un álbum real. */
export function selectionActions({ count, inAlbum }) {
  return {
    move: count > 0,
    remove: !!inAlbum && count > 0,
    cover: !!inAlbum && count === 1,
    showRemove: !!inAlbum,
    showCover: !!inAlbum,
  };
}

/* ── Menú de un álbum ──────────────────────────────────────────────────────────────────────── */
export function menuItemsFor(album) {
  const empty = !album || album.count === 0;
  return [
    { id: 'add', label: 'Añadir recuerdos', icon: 'imagePlus' },
    { id: 'rename', label: 'Renombrar', icon: 'pencil' },
    { id: 'cover', label: 'Cambiar portada', icon: 'image', disabled: empty, hint: empty ? 'Añade recuerdos primero' : '' },
    { id: 'delete', label: 'Eliminar álbum', icon: 'trash', danger: true },
  ];
}

/* ── Tarjetas de la vista Álbumes ──────────────────────────────────────────────────────────── */
const onlyText = (q) => !!(q && String(q.text || '').trim()) && !q.place && !q.album && !q.year && !q.month && !q.from && !q.to;
export const isFiltering = (q) => !!(q && (String(q.text || '').trim() || q.place || q.album || q.year || q.month || q.from || q.to));

/**
 * Tarjetas de la vista Álbumes (esquema v2).
 *  · Sin filtros: TODOS los álbumes, también los vacíos (los recién creados primero) y los de una sola foto.
 *  · Con filtros: solo los álbumes con recuerdos que cumplan (con «N de M»); un álbum vacío solo si lo único activo es el texto y coincide con su nombre.
 * `albums` = store.albums(); `groups` = store.groups.albums() (portada ya resuelta y recuerdos de los resultados).
 */
export function composeAlbumTiles({ albums, groups, query }) {
  const byId = new Map((groups || []).map((g) => [String(g.id ?? g.key), g]));
  const filtering = isFiltering(query);
  const text = normalizeName(query?.text);
  const tiles = [];
  const tile = (a, g, shown) => ({
    key: a.id, id: a.id, label: a.name, description: a.description ?? null, createdAt: Date.parse(a.createdAt || '') || 0,
    count: shown, total: a.count, empty: a.count === 0,
    cover: g?.cover || null, from: g?.from || null, to: g?.to || null,
  });
  const empties = [];
  const filled = [];
  for (const a of albums || []) {
    const g = byId.get(String(a.id));
    if (a.count === 0) {
      if (!filtering || (onlyText(query) && text && normalizeName(a.name).includes(text))) empties.push(tile(a, null, 0));
      continue;
    }
    if (!g && filtering) continue;
    filled.push({ t: tile(a, g || null, filtering && g ? g.count : a.count), order: g ? (groups || []).indexOf(g) : Infinity });
  }
  filled.sort((x, y) => x.order - y.order);
  empties.sort((x, y) => y.createdAt - x.createdAt);
  return [...empties, ...filled.map((f) => f.t)];
}

/* ── Selector «Añadir recuerdos» ───────────────────────────────────────────────────────────── */
/** Todos los términos del texto (sin acentos ni mayúsculas) aparecen en la clave de búsqueda del recuerdo o en el nombre de su álbum. */
export function matchesMemory(item, text, albumName = '') {
  const terms = normalizeName(text).split(' ').filter(Boolean);
  if (!terms.length) return true;
  const hay = `${typeof item?._key === 'string' ? item._key : ''}\n${normalizeName(albumName)}`;
  return terms.every((t) => hay.includes(t));
}

/**
 * Recuerdos que se pueden añadir a un álbum: todos los que NO están ya en él.
 * @param {{ items: object[], albumId: string, filter?: 'free'|'all', text?: string, albumIdOf: Function, albumNameOf: Function }} o
 * @returns {{ list: object[], freeCount: number, allCount: number }}  los conteos NO dependen del texto de búsqueda ni del filtro rápido.
 */
export function pickerCandidates({ items, albumId, filter = 'all', text = '', albumIdOf, albumNameOf }) {
  const here = albumId == null ? null : String(albumId);
  const pool = [];
  let freeCount = 0;
  for (const it of items || []) {
    const a = albumIdOf(it);
    if (here !== null && a === here) continue;
    if (!a) freeCount += 1;
    pool.push({ it, a });
  }
  const list = [];
  for (const { it, a } of pool) {
    if (filter === 'free' && a) continue;
    if (text && !matchesMemory(it, text, a ? albumNameOf(it) : '')) continue;
    list.push(it);
  }
  return { list, freeCount, allCount: pool.length };
}

/** Línea de estado del selector: «3 seleccionados · 1 se moverá desde otro álbum». */
export function pickerSummary({ count, moving }) {
  if (!count) return 'Ninguno seleccionado';
  const base = count === 1 ? '1 seleccionado' : `${count} seleccionados`;
  if (!moving) return base;
  return `${base} · ${moving === 1 ? '1 se moverá desde otro álbum' : `${moving} se moverán desde otros álbumes`}`;
}

export const pickerSubmitLabel = (count) => (count > 0 ? `Añadir (${count})` : 'Añadir');

/* ── Formulario de crear / renombrar ───────────────────────────────────────────────────────── */
/**
 * Valida el formulario con las mismas reglas del almacén (memory-names.js: la misma normalización de nombres que el editor del recuerdo).
 * → { ok, name?, description?, errors: { name?, description? }, duplicateId? }.
 */
export function checkAlbumForm({ name, description, albums, exceptId }) {
  const n = validateAlbumName(name, albums, { exceptId });
  const d = validateAlbumDescription(description);
  const errors = {};
  if (!n.ok) errors.name = n.error;
  if (!d.ok) errors.description = d.error;
  return { ok: n.ok && d.ok, name: n.ok ? n.name : undefined, description: d.ok ? d.value : undefined, errors, duplicate: !n.ok && n.code === 'duplicate', duplicateId: n.duplicateId };
}

/**
 * Cómo se muestra un fallo de crear/renombrar devuelto por el almacén ({ ok:false, error, code, duplicateId? }).
 * → { target: 'name'|'description'|'banner', message, kind: 'duplicate'|'auth'|'unavailable'|'retry'|'field', duplicateId? }
 * Lo escrito se conserva siempre; solo los fallos de red/servidor piden «Intentar nuevamente».
 */
export function failureFor(res) {
  const code = res?.code || '';
  const message = String(res?.error || 'No pudimos guardar el álbum. Inténtalo de nuevo.');
  if (code === 'duplicate_name') return { target: 'name', message, kind: 'duplicate', duplicateId: res.duplicateId ?? null };
  if (code === 'invalid_name') return { target: 'name', message, kind: 'field' };
  if (code === 'invalid_description') return { target: 'description', message, kind: 'field' };
  if (code === 'auth_required') return { target: 'banner', message: 'Tu sesión terminó. Inicia sesión para continuar.', kind: 'auth' };
  if (code === 'albums_unavailable') return { target: 'banner', message: ADMIN_NOTE, kind: 'unavailable' };
  return { target: 'banner', message, kind: 'retry' };
}

/** Mensaje de un fallo de movimiento / portada / eliminación para la confirmación en pantalla. */
export function actionFailure(res, fallback) {
  const code = res?.code || '';
  if (code === 'auth_required') return 'Tu sesión terminó. Inicia sesión para continuar.';
  if (code === 'albums_unavailable') return ADMIN_NOTE;
  if (res?.partial && res.moved > 0) return partialMessage(res.moved, res.failed || 1);
  return String(res?.error || fallback || 'No pudimos guardar el cambio. Inténtalo de nuevo.');
}
