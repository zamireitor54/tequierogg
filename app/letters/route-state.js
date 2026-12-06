// Estado de la URL de Cartas 2.0 (módulo PURO: sin DOM). Todo vive en el hash del router (#/cartas?...), no hay otro router:
//   col=<colección>   vista de una colección (chapter-one y chapter-two = calendario / lista, months, love-notes, hugs, reasons, birthday, new-letters)
//   v=lista           un capítulo como lista en vez de calendario
//   y=1|2             año de la colección (primer o segundo año); sin él, todos
//   d=YYYY-MM-DD      fecha seleccionada en el calendario
//   letter=<id>       lector inmersivo abierto sobre la vista actual (su propia entrada de historial)
// El lector con `d` navega por fecha; sin `d`, por colección. Recargar o abrir un enlace directo reconstruye la misma vista.
import { isDateKey, chapterAt, chapterNumberOfCollection, CHAPTER_COLLECTIONS } from './dates.js';
import { collectionMeta } from './catalog.js';

const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

/** Parámetros del hash (strings) → estado normalizado. Cualquier valor inválido se ignora (nunca se adivina). */
export function parseLettersParams(params = {}) {
  const p = params && typeof params === 'object' ? params : {};
  const letter = typeof p.letter === 'string' && ID_RE.test(p.letter) ? p.letter : null;
  const date = typeof p.d === 'string' && isDateKey(p.d) ? p.d : null;
  let collection = typeof p.col === 'string' && collectionMeta(p.col) ? p.col : null;
  if (!collection && date) collection = calendarCollectionOf(date); // una fecha sola es del calendario del capítulo al que pertenece
  const year = p.y === '1' ? 1 : p.y === '2' ? 2 : null;
  return { collection, mode: p.v === 'lista' ? 'lista' : 'calendario', date, letter, year: collection && !chapterNumberOfCollection(collection) ? year : null };
}

/** Colección-calendario de una fecha: la del capítulo al que pertenece (el primero por omisión, también fuera de los capítulos). */
export const calendarCollectionOf = (dateKey) => CHAPTER_COLLECTIONS[chapterAt(dateKey)?.chapter] || 'chapter-one';
/** ¿Es una de las dos colecciones-calendario (primer o segundo capítulo)? */
export const isCalendarCollection = (id) => chapterNumberOfCollection(id) !== null;

/** Estado → ruta del router ('/cartas?col=…&d=…&letter=…'). Claves en orden fijo para que los enlaces sean estables. */
export function lettersPath({ collection = null, mode = null, date = null, letter = null, year = null } = {}) {
  const q = new URLSearchParams();
  if (collection) q.set('col', collection);
  if (mode === 'lista' && isCalendarCollection(collection)) q.set('v', 'lista');
  if ((year === 1 || year === 2) && collection && !isCalendarCollection(collection)) q.set('y', String(year));
  if (date && isDateKey(date)) q.set('d', date);
  if (letter && ID_RE.test(letter)) q.set('letter', letter);
  const s = q.toString();
  return s ? `/cartas?${s}` : '/cartas';
}
export const lettersHash = (state) => `#${lettersPath(state)}`;

/** Misma ruta sin el lector (la vista de fondo sobre la que se abrió). */
export const withoutLetter = (state) => ({ ...state, letter: null });

/**
 * Enlace profundo de una notificación ({ calendarDay, openCalendar }) → estado, o null si no es un día de ningún capítulo.
 * `resolve` es resolveCalendarDayParam (se inyecta para mantener este módulo sin dependencias de datos).
 */
export function stateFromDeepLink(deep, resolve) {
  if (!deep || typeof resolve !== 'function') return null;
  const date = resolve(deep.calendarDay);
  return date ? { collection: calendarCollectionOf(date), mode: 'calendario', date, letter: null } : null;
}
