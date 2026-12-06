// Autoría y fechas de un recuerdo (Misión 03.1; docs/gallery-architecture.md «Autoría y fechas»).
// Módulo PURO: sin DOM, sin red, sin estado y sin importar la sesión. Lo usan el visor (consulta y edición) y el formulario, y se
// prueba con `node --test` (tests/unit/gallery-authorship.test.mjs).
//
// Reglas que se respetan en todo el archivo:
//  · El autor de un recuerdo es QUIEN LO SUBIÓ, nunca quien tiene la sesión abierta ni quien aparece en la foto. Aquí solo se lee lo
//    que el recuerdo (y, si se pasan, los perfiles) dice: nunca hay nombres fijos ni se deduce nada. Sin dato → «Autor no registrado».
//  · Hay DOS fechas independientes: `date` (la del recuerdo; el día que le damos, editable) y `created_at` (el momento en que se
//    guardó en ZAMGE; solo lectura). Ninguna sustituye a la otra: sin `created_at` es «No registrada», sin `date` es null.
//  · Lo que no se puede cambiar al editar (PROTECTED_FIELDS) se descarta también al armar la actualización (stripProtected), no solo
//    en la interfaz.
import { parseDateParts, formatDateLong } from './filters-core.js';

/** Columnas de un recuerdo que NUNCA se escriben al editar: identidad, alta, autoría y archivo. Se fijan solo al CREAR. */
export const PROTECTED_FIELDS = Object.freeze(['id', 'created_at', 'created_by', 'author_id', 'user_id', 'author_name', 'author_email', 'url', 'path']);
const PROTECTED_SET = new Set(PROTECTED_FIELDS);

export const NO_AUTHOR_TEXT = 'Autor no registrado';
export const NO_UPLOAD_DATE_TEXT = 'No registrada';
/** Antes de este año `created_at` no puede ser el alta real en ZAMGE (1970-01-01 y 0001-01-01 son «valores en blanco» habituales). */
const MIN_PLAUSIBLE_YEAR = 2000;

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** Solo espacios o caracteres invisibles (espacio de ancho cero, BOM…): no es un nombre. */
const BLANK_RE = /^[\s​-‍⁠﻿]*$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Texto recortado o '' si no es una cadena o está en blanco. Los emojis y las grafías se conservan tal cual (solo se recortan los extremos). */
const tidy = (v) => (typeof v === 'string' && !BLANK_RE.test(v) ? v.trim() : '');

/**
 * Nombre a mostrar: el del perfil o, si falta, la parte local del correo con mayúsculas («ana.maria@…» → «Ana Maria»), como en 1.0.
 * (photo-service lo reexporta con este mismo nombre.)
 */
export function formatProfileLabel(rawName = '', fallbackEmail = '') {
  const name = String(rawName || '').trim();
  if (name) return name;
  const email = String(fallbackEmail || '').trim().toLowerCase();
  if (!email) return '';
  const local = email.split('@')[0] || email;
  return local.split(/[._-]+/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

/** Un correo nunca se muestra tal cual: solo su parte local con formato de nombre; si no parece un correo, se descarta. */
const labelFromEmail = (v) => {
  const mail = tidy(v);
  return mail && EMAIL_RE.test(mail) ? formatProfileLabel('', mail) : '';
};

/** Un nombre guardado que en realidad es un correo («ana@x.com» escrito como nombre) se trata como correo. */
const nameFrom = (v) => {
  const name = tidy(v);
  if (!name) return '';
  return EMAIL_RE.test(name) ? labelFromEmail(name) : name;
};

const authorIdOf = (item) => {
  for (const key of ['created_by', 'author_id', 'user_id']) {
    const v = item[key];
    if (typeof v === 'string' || typeof v === 'number') { const id = String(v).trim(); if (id) return id; }
  }
  return '';
};

/** Perfil por id en una lista [{ id, display_name, email }] o un Map id → perfil. null si no hay. */
function findProfile(profiles, id) {
  if (!id || !profiles) return null;
  if (profiles instanceof Map) return profiles.get(id) || profiles.get(Number(id)) || null;
  if (Array.isArray(profiles)) return profiles.find((p) => isObject(p) && String(p.id ?? '').trim() === id) || null;
  return null;
}

/**
 * Quién subió el recuerdo → { name: string | null }.
 * Orden (el mismo que usa photo-service al cargar, «el perfil manda»): nombre del perfil de `created_by` / `author_id` / `user_id`
 * (solo si se pasan `profiles`; el almacén ya lo aplica al cargar, así que normalmente `author_name` ya lo trae) → `author_name` →
 * `uploaded_by_name` → como último recurso la parte local del correo (`author_email`, `uploaded_by_email`, correo del perfil) con
 * formato de nombre. Un correo completo NUNCA se devuelve. Sin ningún dato → { name: null } (no se supone nada).
 * @param {object} item
 * @param {object[]|Map} [profiles] perfiles `{ id, display_name, email }` (opcional; no usar el usuario con sesión)
 */
export function authorOf(item, profiles) {
  if (!isObject(item)) return { name: null };
  const profile = findProfile(profiles, authorIdOf(item));
  for (const raw of [profile?.display_name, item.author_name, item.uploaded_by_name]) {
    const name = nameFrom(raw);
    if (name) return { name };
  }
  for (const raw of [profile?.email, item.author_email, item.uploaded_by_email]) {
    const name = labelFromEmail(raw);
    if (name) return { name };
  }
  return { name: null };
}

/** Texto de la etiqueta del autor → { text: 'Lo subió <nombre> ♡' | 'Autor no registrado', known }. Mismos parámetros que authorOf. */
export function authorLine(item, profiles) {
  const { name } = authorOf(item, profiles);
  return name ? { text: `Lo subió ${name} ♡`, known: true } : { text: NO_AUTHOR_TEXT, known: false };
}

/* ── Fechas ────────────────────────────────────────────────────────────────────────────────── */

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// «2026-07-13T02:30:00.123456+00:00», «2026-07-13 02:30:00+00», «…Z», «…-0500» o sin zona (se asume UTC, como guarda la base de datos).
const MOMENT_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i;
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Instante de un `created_at` → Date válido o null. No usa `new Date(texto)` (su lectura depende del navegador y, por ejemplo,
 * «2026-02-31» daría el 3 de marzo): lee las partes y las valida una a una. Sin zona se asume UTC (la base guarda `timestamptz`).
 */
function instantOf(raw) {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  if (typeof raw !== 'string') return null;
  const m = MOMENT_RE.exec(raw.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = [m[1], m[2], m[3], m[4], m[5]].map(Number);
  const s = m[6] === undefined ? 0 : Number(m[6]);
  const ms = m[7] === undefined ? 0 : Number(`${m[7]}00`.slice(0, 3)); // fracción de segundo: se conservan los milisegundos
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo) || h > 23 || mi > 59 || s > 59) return null;
  let offset = 0;
  const z = m[8];
  if (z && z.toUpperCase() !== 'Z') {
    const digits = z.slice(1).replace(':', '');
    const oh = Number(digits.slice(0, 2)); const om = digits.length > 2 ? Number(digits.slice(2)) : 0;
    if (oh > 14 || om > 59) return null;
    offset = (z[0] === '-' ? -1 : 1) * (oh * 60 + om);
  }
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s, ms) - offset * 60000);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** «13 de julio de 2026» (es-CO) de un instante, en la zona horaria dada o, por omisión, en la del dispositivo. */
function longInstant(date, timeZone) {
  const opts = { day: 'numeric', month: 'long', year: 'numeric' };
  if (timeZone) { try { return new Intl.DateTimeFormat('es-CO', { ...opts, timeZone }).format(date); } catch { /* zona desconocida: hora local */ } }
  return new Intl.DateTimeFormat('es-CO', opts).format(date);
}

/**
 * Fecha de subida → { iso: string | null, text }. Sale SOLO de `created_at` (el momento en que el recuerdo se guardó en ZAMGE; no es
 * la última modificación: la tabla no tiene `updated_at`). `text` es «13 de julio de 2026» en la hora local del dispositivo (un
 * recuerdo guardado a las 9 p. m. del día 12 en Colombia es del 12, aunque en UTC ya sea el 13). Si falta, es inválido o es un valor en
 * blanco (antes del año 2000, p. ej. 1970-01-01): { iso: null, text: 'No registrada' }; nunca se inventa ni se usa `date`.
 * `iso` es el instante en UTC (o 'YYYY-MM-DD' si `created_at` solo trae un día). El segundo parámetro (`timeZone`) es solo para pruebas.
 */
export function uploadedAt(item, { timeZone } = {}) {
  const none = { iso: null, text: NO_UPLOAD_DATE_TEXT };
  const raw = isObject(item) ? item.created_at : undefined;
  if (typeof raw === 'string' && DAY_RE.test(raw.trim())) {
    const p = parseDateParts(raw);
    return p && p.y >= MIN_PLAUSIBLE_YEAR ? { iso: raw.trim(), text: formatDateLong(raw.trim()) } : none; // solo un día: es ese día local
  }
  const date = instantOf(raw);
  if (!date || date.getUTCFullYear() < MIN_PLAUSIBLE_YEAR) return none;
  return { iso: date.toISOString(), text: longInstant(date, timeZone) };
}

/**
 * Fecha del recuerdo → { iso: 'YYYY-MM-DD', text: '13 de julio de 2026' } | null. Sale SOLO de `date` y se lee como el día local que es
 * (sin pasar por UTC: «2026-07-13» es el 13 en cualquier zona). Sin fecha o con un día que no existe → null; nunca usa `created_at`.
 */
export function memoryDate(item) {
  const raw = isObject(item) ? item.date : undefined;
  const p = parseDateParts(raw);
  if (!p) return null;
  const iso = `${String(p.y).padStart(4, '0')}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
  return { iso, text: formatDateLong(iso) };
}

/* ── Protección ────────────────────────────────────────────────────────────────────────────── */

/** Copia de `patch` sin los campos protegidos (PROTECTED_FIELDS). Un parche que no es un objeto da {}. No modifica el original. */
export function stripProtected(patch) {
  if (!isObject(patch)) return {};
  return Object.fromEntries(Object.entries(patch).filter(([key]) => !PROTECTED_SET.has(key)));
}
