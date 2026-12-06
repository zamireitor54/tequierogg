// Lógica PURA de Cuadernos 2.0 (sin DOM, sin red, sin sesión): libretas, búsqueda sin acentos, orden, agrupación por mes, autores
// y reglas de guardado. Lo usan el controlador y la vista, y se prueba con `node --test` (tests/unit/notebooks-*.test.mjs).
//
// Contrato de datos que se CONSERVA (el mismo de notes.js): tabla `notes` con id, content, category ('general' | 'geral' | 'zamir'),
// created_at y, si existen, author_id / author_email / author_name. Aquí nunca se inventa ni se corrige ninguno de esos valores.

/** Las tres libretas. `id` es el valor de `notes.category` (no se cambia: es la relación libreta↔nota). */
export const NOTEBOOKS = Object.freeze([
  Object.freeze({
    id: 'general', name: 'General', tagline: 'De los dos, para los dos', noun: 'Nota para los dos',
    emptyTitle: 'Mi amor, toca dejar un pedacito de nosotros aquí',
    emptyCopy: 'Este cuadernito está esperando algo bonito de los dos.',
  }),
  Object.freeze({
    id: 'geral', name: 'Geral', tagline: 'Para Geral', noun: 'Nota para Geral',
    emptyTitle: 'Mi amor, toca dejar un pedacito de nosotros aquí',
    emptyCopy: 'Este cuadernito está esperando algo bonito para Geral.',
  }),
  Object.freeze({
    id: 'zamir', name: 'Zamir', tagline: 'Para Zamir', noun: 'Nota para Zamir',
    emptyTitle: 'Mi amor, toca dejar un pedacito de nosotros aquí',
    emptyCopy: 'Este cuadernito está esperando algo bonito para Zamir.',
  }),
]);
export const NOTEBOOK_IDS = Object.freeze(NOTEBOOKS.map((n) => n.id));
export const DEFAULT_NOTEBOOK = 'general';

export const notebookById = (id) => NOTEBOOKS.find((n) => n.id === id) || null;
export const isNotebookId = (id) => NOTEBOOK_IDS.includes(id);

/** Libreta de una nota: `category` tal cual; vacía o ausente = 'general' (como contaba 1.0). Una categoría desconocida devuelve null (no se muestra). */
export function categoryOf(note) {
  const c = typeof note?.category === 'string' ? note.category.trim() : '';
  if (!c) return DEFAULT_NOTEBOOK;
  return isNotebookId(c) ? c : null;
}

/** ¿Es la misma nota? (los ids pueden ser número o texto según la base). */
export const sameId = (a, b) => a != null && b != null && String(a) === String(b);

/* ── Texto: búsqueda sin acentos ─────────────────────────────────────────────────────────────── */

const MARKS_RE = /[\u0300-\u036f]/g;
const foldChar = (ch) => ch.normalize('NFD').replace(MARKS_RE, '').toLowerCase();

/** Texto para comparar: sin acentos, en minúsculas y con los espacios (y saltos de línea) colapsados. La «ñ» se conserva distinta de la «n». */
export function normalizeText(value) {
  const s = String(value ?? '');
  let out = '';
  for (const ch of s) out += ch === 'ñ' || ch === 'Ñ' ? 'ñ' : foldChar(ch);
  return out.replace(/\s+/g, ' ').trim();
}

/** Igual que normalizeText pero con el mapa de índices (de cada carácter normalizado al índice del original), para resaltar sin desalinear. */
function foldWithMap(value) {
  const s = String(value ?? '');
  const chars = [];
  const map = [];
  let i = 0;
  for (const ch of s) {
    const f = ch === 'ñ' || ch === 'Ñ' ? 'ñ' : foldChar(ch);
    for (const c of f) { chars.push(c); for (let k = 0; k < c.length; k++) map.push(i); } // un índice por unidad UTF-16, como indexOf
    i += ch.length;
  }
  return { text: chars.join(''), map, length: s.length };
}

/**
 * Posiciones [inicio, fin) de cada coincidencia de `query` en `text`, EN EL TEXTO ORIGINAL. Sin acentos ni mayúsculas.
 * Cada palabra de la búsqueda cuenta por separado (todas deben aparecer en la nota para que `noteMatches` la acepte).
 */
export function findMatchRanges(text, query) {
  const words = normalizeText(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const { text: hay, map, length } = foldWithMap(text);
  const ranges = [];
  for (const w of words) {
    let from = 0;
    for (;;) {
      const at = hay.indexOf(w, from);
      if (at < 0) break;
      const start = map[at];
      const endIdx = at + w.length;
      const end = endIdx < map.length ? map[endIdx] : length;
      ranges.push([start, end]);
      from = at + Math.max(1, w.length);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push([r[0], r[1]]);
  }
  return merged;
}

/** ¿La nota coincide? Todas las palabras de la búsqueda deben estar en el texto o en el nombre de quien la escribió. Búsqueda vacía = todas. */
export function noteMatches(note, query, authorLabel = '') {
  const words = normalizeText(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const hay = normalizeText(`${note?.content ?? ''} ${authorLabel}`);
  return words.every((w) => hay.includes(w));
}

/** Fragmento corto para la lista: espacios colapsados, recortado por caracteres Unicode (no parte emojis) y centrado en la primera coincidencia. */
export function makeSnippet(content, query = '', max = 180) {
  const flat = String(content ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  if (chars.length <= max) {
    return { text: flat, marks: query ? findMatchRanges(flat, query) : [], truncatedStart: false, truncatedEnd: false };
  }
  let from = 0;
  const first = query ? findMatchRanges(flat, query)[0] : null;
  if (first) {
    const startChar = Array.from(flat.slice(0, first[0])).length; // índice en caracteres Unicode
    if (startChar > max - 40) from = Math.max(0, startChar - 40);
  }
  const slice = chars.slice(from, from + max).join('');
  const text = slice;
  return {
    text,
    marks: query ? findMatchRanges(text, query) : [],
    truncatedStart: from > 0,
    truncatedEnd: from + max < chars.length,
  };
}

/* ── Orden y agrupación ──────────────────────────────────────────────────────────────────────── */

export const SORTS = Object.freeze(['recent', 'old']);
export const isSort = (s) => SORTS.includes(s);

const timeOf = (note) => { const t = Date.parse(note?.created_at); return Number.isFinite(t) ? t : null; };
const idCompare = (a, b) => {
  const na = Number(a); const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return String(a).localeCompare(String(b));
};

/** Notas ordenadas por fecha de creación. 'recent' = las más nuevas primero; 'old' = las más antiguas primero. Sin fecha válida van al final. Estable (desempata por id). */
export function sortNotes(notes, sort = 'recent') {
  const dir = sort === 'old' ? 1 : -1;
  return [...notes].sort((a, b) => {
    const ta = timeOf(a); const tb = timeOf(b);
    if (ta === null && tb === null) return idCompare(a.id, b.id) * dir;
    if (ta === null) return 1;
    if (tb === null) return -1;
    if (ta !== tb) return (ta - tb) * dir;
    return idCompare(a.id, b.id) * dir;
  });
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Parte las notas (ya ordenadas) en grupos contiguos por mes: [{ key:'2026-02', label:'Febrero de 2026', notes }]. Sin fecha válida: grupo «Sin fecha». */
export function groupByMonth(notes, { timeZone } = {}) {
  const groups = [];
  for (const n of notes) {
    const t = timeOf(n);
    let key = 'none'; let label = 'Sin fecha';
    if (t !== null) {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric' }).formatToParts(new Date(t));
      const y = Number(parts.find((p) => p.type === 'year').value);
      const m = Number(parts.find((p) => p.type === 'month').value);
      key = `${y}-${String(m).padStart(2, '0')}`;
      label = `${cap(MONTHS[m - 1])} de ${y}`;
    }
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.notes.push(n); else groups.push({ key, label, notes: [n] });
  }
  return groups;
}

/** Cantidad de notas por libreta (las de categoría desconocida no cuentan en ninguna). */
export function countByNotebook(notes) {
  const out = Object.fromEntries(NOTEBOOK_IDS.map((id) => [id, 0]));
  for (const n of notes) { const c = categoryOf(n); if (c) out[c] += 1; }
  return out;
}

/** Fecha de creación más reciente de una libreta (ISO) o null. */
export function latestOf(notes, notebook) {
  let best = null; let bestT = -Infinity;
  for (const n of notes) {
    if (categoryOf(n) !== notebook) continue;
    const t = timeOf(n);
    if (t !== null && t > bestT) { bestT = t; best = n.created_at; }
  }
  return best;
}

/* ── Fechas ──────────────────────────────────────────────────────────────────────────────────── */
// Los nombres de meses y días salen de TABLAS propias (español de Colombia), no del texto que devuelva el ICU de cada navegador o de Node: así el formato
// es el mismo en todas partes. Intl solo se usa para pasar el instante a la zona horaria pedida (números), nunca para escribir palabras.

const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Año, mes (1-12), día, día de la semana (0 = domingo), hora (0-23) y minuto del instante `t` en la zona pedida (por omisión, la del dispositivo). */
function zoned(t, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(t));
  const num = (type) => Number(parts.find((p) => p.type === type)?.value);
  const y = num('year'); const m = num('month'); const d = num('day');
  return { y, m, d, wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), h: num('hour') % 24, min: num('minute') };
}

/** «3 feb 2026» */
export function formatShortDate(iso, { timeZone } = {}) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const z = zoned(t, timeZone);
  return `${z.d} ${MONTHS_SHORT[z.m - 1]} ${z.y}`;
}

/** «martes, 3 de febrero de 2026» */
export function formatLongDate(iso, { timeZone } = {}) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const z = zoned(t, timeZone);
  return `${WEEKDAYS[z.wd]}, ${z.d} de ${MONTHS[z.m - 1]} de ${z.y}`;
}

/** «8:30 p. m.» */
export function formatTime(iso, { timeZone } = {}) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const z = zoned(t, timeZone);
  return `${z.h % 12 || 12}:${String(z.min).padStart(2, '0')} ${z.h < 12 ? 'a. m.' : 'p. m.'}`;
}

/* ── Autores (misma resolución que notes.js) ─────────────────────────────────────────────────── */

const lower = (v) => String(v ?? '').trim().toLowerCase();

/** Nombre a partir del correo («ana.maria@…» → «Ana Maria»), como en 1.0. */
export function labelFromEmail(email) {
  const clean = lower(email);
  if (!clean) return '';
  const local = clean.split('@')[0] || clean;
  return local.split(/[._-]+/).filter(Boolean).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
}

/**
 * Quién escribió la nota. Las mismas columnas candidatas y el mismo orden de preferencia que notes.js (el perfil manda sobre el nombre guardado
 * en la nota). `session` = { userId, email } de quien mira. Nunca se escribe nada: es solo lectura.
 * @returns {{ label: string, isMine: boolean, authorId: string|null, authorEmail: string, known: boolean }}
 */
export function resolveAuthor(note, profiles = { byId: {}, byEmail: {} }, session = null) {
  const n = note || {};
  const candidates = [n.author_email, n.user_email, n.email, n.created_by_email, n.created_by].filter(Boolean).map(String);
  const authorEmail = candidates.find((x) => x.includes('@')) || '';
  const rawId = n.author_id || n.user_id || (typeof n.created_by === 'string' ? n.created_by : null) || null;
  const authorId = rawId ? String(rawId) : null;
  const byId = profiles?.byId || {};
  const byEmail = profiles?.byEmail || {};
  const authorName = (authorId && byId[authorId]) || byEmail[lower(authorEmail)] || n.author_name || '';
  const mineById = !!authorId && !!session?.userId && authorId === String(session.userId);
  const mineByMail = !!authorEmail && !!session?.email && lower(authorEmail) === lower(session.email);
  const isMine = mineById || mineByMail;
  let label = '';
  let known = true;
  if (authorName) label = String(authorName).trim();
  else if (authorEmail) label = labelFromEmail(authorEmail);
  else if (authorId) { label = isMine ? 'Tú' : 'Otra persona'; known = false; }
  else { label = 'Nuestro cuadernito'; known = false; }
  return { label, isMine, authorId, authorEmail, known };
}

/** Texto de la etiqueta de autor: el nombre y, si es la persona que mira, «· tú». */
export function authorPillText(author) {
  if (!author) return '';
  if (author.isMine && author.label && author.label !== 'Tú') return `${author.label} · tú`;
  return author.label || '';
}

/* ── Escritura ───────────────────────────────────────────────────────────────────────────────── */

/** Una nota nueva se guarda sin espacios ni saltos en los extremos (como 1.0); una editada se guarda EXACTAMENTE como quedó escrita (nada se «arregla»). */
export function contentToSave(draft, { isNew = false } = {}) {
  const text = String(draft ?? '').replace(/\r\n?/g, '\n');
  return isNew ? text.trim() : text;
}

/** ¿Hay algo que se pueda guardar? Una nota vacía o solo de espacios no. */
export function validateDraft(draft) {
  if (!String(draft ?? '').trim()) return { ok: false, error: 'Escribe algo primero.' };
  return { ok: true, error: null };
}

/** ¿Hay cambios sin guardar? Nueva: hay texto. Editada: el texto difiere del original (comparación exacta de lo guardado, sin tocar los saltos de línea). */
export function isDirty({ mode, original = '', draft = '' }) {
  const d = String(draft ?? '').replace(/\r\n?/g, '\n');
  if (mode === 'new') return d.trim() !== '';
  if (mode === 'edit') return d !== String(original ?? '').replace(/\r\n?/g, '\n');
  return false;
}

/* ── Enlaces profundos ───────────────────────────────────────────────────────────────────────── */

/**
 * Lee el destino pedido a Cuadernos. Acepta `{ notebook, noteId }` (código) o los parámetros del hash `?libreta=geral&nota=12`.
 * Devuelve { notebook: id válido o null, noteId: texto o null }.
 */
export function parseTarget(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const params = src.params && typeof src.params === 'object' ? src.params : src;
  const nb = String(src.notebook ?? params.notebook ?? params.libreta ?? '').trim().toLowerCase();
  const note = src.noteId ?? params.noteId ?? params.nota ?? params.note ?? null;
  return { notebook: isNotebookId(nb) ? nb : null, noteId: note === null || note === '' ? null : String(note) };
}

/** Hash que abre Cuadernos en una libreta (y, si se indica, en una nota): `#/cuadernos?libreta=geral&nota=12`. Para Universo y cualquier enlace. */
export function notebookHash({ notebook = null, noteId = null } = {}) {
  const q = new URLSearchParams();
  if (isNotebookId(notebook)) q.set('libreta', notebook);
  if (noteId !== null && noteId !== undefined && noteId !== '') q.set('nota', String(noteId));
  const s = q.toString();
  return `#/cuadernos${s ? `?${s}` : ''}`;
}
