// Nombre del recuerdo y álbum (Misión 03.1, «Álbumes independientes»; docs/albums-migracion.md y docs/gallery-architecture.md §13).
// Módulo PURO: sin DOM, sin red y sin estado; se prueba con `node --test` (tests/unit/gallery-memory-names.test.mjs).
//
// Dos conceptos que antes compartían la columna `photos.album`:
//   · NOMBRE del recuerdo → columna `photos.title` (texto propio de cada foto).
//   · ÁLBUM (carpeta) → tabla `albums` + `photos.album_id` (una foto pertenece a UN álbum o a ninguno).
// Mientras la base de datos no esté migrada (esquema «legacy») `album` sigue siendo ambas cosas, como hasta ahora.
//
// ¿Esquema v2 o legacy? Un recuerdo del esquema v2 trae las claves `title` y `album_id` (aunque valgan null): `select('*')` ya las
// devuelve si existen, así que no hace falta ninguna petición extra para saberlo (`isV2Row`). Quien conoce el modo de verdad (el
// almacén) puede pasarlo como `caps = { independentAlbums }` y eso manda sobre la forma de la fila.

/** Longitudes máximas (también las validan la interfaz y el servicio de álbumes). */
export const TITLE_MAX = 160;
export const ALBUM_NAME_MAX = 80;
export const ALBUM_DESCRIPTION_MAX = 500;

/** Valor especial de `query.album` / `scope.value`: recuerdos sin álbum. */
export const NO_ALBUM_KEY = '__sin_album__';
/** Prefijo de los identificadores de álbumes derivados en modo legacy (no existen en la base de datos). */
export const LEGACY_PREFIX = 'legacy:';

const BLANK_RE = /^[\s​-‍⁠﻿]*$/;
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const nullish = (v) => v === null || v === undefined || v === '';

/** Texto recortado o '' si no es texto o está en blanco (espacios, saltos o caracteres invisibles). */
export function clean(v) {
  return typeof v === 'string' && !BLANK_RE.test(v) ? v.trim() : '';
}

/** Igual que `clean` pero con los espacios internos colapsados a uno (para nombres de álbum). */
export function collapse(v) {
  return clean(v).replace(/\s+/g, ' ');
}

/** Texto comparable: sin acentos, en minúsculas y con espacios simples. Los emojis y símbolos se conservan. */
export function normalizeName(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** ¿La fila trae las columnas del esquema nuevo (`title` y `album_id`)? */
export function isV2Row(item) {
  return isObject(item) && 'title' in item && 'album_id' in item;
}

const modeOf = (item, caps) => (caps && typeof caps === 'object' && 'independentAlbums' in caps ? !!caps.independentAlbums : isV2Row(item));

/**
 * Nombre individual del recuerdo → texto recortado o ''.
 *  · legacy: el campo `album` (era el nombre).
 *  · v2: `title`. Si `title` nunca se asignó (null/undefined: recuerdo histórico o escrito por un cliente antiguo después de migrar)
 *    y el recuerdo no está en ningún álbum, se muestra el `album` histórico como respaldo (nunca se pierde un nombre antiguo).
 *    `title === ''` significa «sin nombre a propósito» y NO cae al respaldo.
 * @param {object} item
 * @param {{ independentAlbums?: boolean }} [caps]
 */
export function titleOf(item, caps) {
  if (!isObject(item)) return '';
  const legacy = clean(item.album);
  if (!modeOf(item, caps)) return legacy;
  const title = clean(item.title);
  if (title) return title;
  if ((item.title === null || item.title === undefined) && nullish(item.album_id)) return legacy;
  return '';
}

/** Identificador del álbum derivado en modo legacy para un nombre («legacy:ojitos»). '' si el nombre está en blanco. */
export function legacyAlbumId(name) {
  const key = normalizeName(clean(name));
  return key ? `${LEGACY_PREFIX}${key}` : '';
}
export const isLegacyId = (id) => typeof id === 'string' && id.startsWith(LEGACY_PREFIX);

/**
 * Clave estable del álbum de un recuerdo, o '' si no tiene (nunca se inventa una agrupación).
 *  · v2: `album_id` como texto.  · legacy: `legacy:<nombre normalizado>` (el nombre del recuerdo = el del grupo).
 */
export function albumKeyOf(item, caps) {
  if (!isObject(item)) return '';
  if (modeOf(item, caps)) return nullish(item.album_id) ? '' : String(item.album_id);
  return legacyAlbumId(item.album);
}

/** Resultado { ok, name?, code?, error? }: vacío, longitud y duplicado (sin distinguir mayúsculas ni acentos). `exceptId` = el propio álbum al renombrar. */
export function validateAlbumName(name, albums = [], { exceptId } = {}) {
  const value = collapse(name);
  if (!value) return { ok: false, code: 'empty', error: 'Escribe un nombre para el álbum.' };
  if (value.length > ALBUM_NAME_MAX) return { ok: false, code: 'too_long', error: `El nombre puede tener hasta ${ALBUM_NAME_MAX} caracteres.` };
  const key = normalizeName(value);
  const skip = nullish(exceptId) ? null : String(exceptId);
  const dup = (Array.isArray(albums) ? albums : []).find((a) => isObject(a) && (skip === null || String(a.id) !== skip) && normalizeName(a.name) === key);
  if (dup) return { ok: false, code: 'duplicate', error: `Ya existe un álbum llamado «${dup.name}».`, duplicateId: dup.id };
  return { ok: true, name: value };
}

/** Descripción opcional → { ok, value: string|null }. Vacía = null. */
export function validateAlbumDescription(description) {
  if (description === null || description === undefined) return { ok: true, value: null };
  const value = clean(String(description));
  if (value.length > ALBUM_DESCRIPTION_MAX) return { ok: false, code: 'too_long', error: `La descripción puede tener hasta ${ALBUM_DESCRIPTION_MAX} caracteres.` };
  return { ok: true, value: value || null };
}

/** Nombre del recuerdo → { ok, value: string|null }. Vacío = null (quien guarda decide si escribe null o ''). */
export function validateTitle(title) {
  if (title === null || title === undefined) return { ok: true, value: null };
  const value = clean(String(title));
  if (value.length > TITLE_MAX) return { ok: false, code: 'too_long', error: `El nombre puede tener hasta ${TITLE_MAX} caracteres.` };
  return { ok: true, value: value || null };
}

/* ── Portada ───────────────────────────────────────────────────────────────────────────────── */
const tsOf = (it) => (Number.isFinite(it?._ts) ? it._ts : Date.parse(it?.created_at ?? '') || 0);
const crOf = (it) => Date.parse(it?.created_at ?? '') || 0;

/**
 * Portada derivada (respaldo, NUNCA se escribe): el primer recuerdo del álbum con foto en el orden normal de la galería (el más
 * reciente por su fecha, luego el de alta más nueva, luego el id mayor). null si no hay ninguno.
 */
export function derivedCover(members) {
  let best = null;
  for (const it of members || []) {
    if (!it?.url) continue;
    if (!best) { best = it; continue; }
    const d = (tsOf(it) - tsOf(best)) || (crOf(it) - crOf(best)) || (Number(it.id) - Number(best.id) || 0);
    if (d > 0) best = it;
  }
  return best;
}

/**
 * Portada de un álbum → { item, id, explicit }. Vale la elegida (`coverPhotoId`) solo si ese recuerdo sigue en el álbum y tiene foto;
 * si no (se movió, se eliminó o nunca se eligió) se usa la derivada. Sin recuerdos con foto: { item: null, id: null, explicit: false }.
 */
export function resolveCover(coverPhotoId, members) {
  if (!nullish(coverPhotoId)) {
    const hit = (members || []).find((it) => it?.url && String(it.id) === String(coverPhotoId));
    if (hit) return { item: hit, id: hit.id, explicit: true };
  }
  const d = derivedCover(members);
  return { item: d, id: d ? d.id : null, explicit: false };
}
