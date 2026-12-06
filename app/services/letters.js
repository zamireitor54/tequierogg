// Estado de las cartas: ¿hay un mensaje "de hoy" o estamos en el archivo histórico?
// El primer capítulo (365 mensajes, 17-nov-2025 → 16-nov-2026) se conserva intacto.
// Nunca se presenta el último mensaje como si correspondiera a la fecha actual.
// La aritmética de fechas vive en app/letters/dates.js (única fuente para Inicio, Cartas, Universo y el backend); aquí solo se adapta.
import { LETTERS_CHAPTER_ONE } from '../config.js';
import { chapterStatus, daysBetween, localDateKey, bogotaDateKey } from '../letters/dates.js';

/** Días de calendario entre dos fechas locales, sin que influya la hora ni el horario de verano. */
export function calendarDaysBetween(from, to) {
  return daysBetween(localDateKey(from), localDateKey(to)) ?? NaN;
}

/**
 * @param {Date} [now]
 * @param {{start:number[], days:number}} [chapter]
 * @param {'local'|'bogota'} [zone] 'local' (por omisión, el comportamiento de siempre de Inicio: la fecha del dispositivo) o 'bogota'
 *        (la misma regla que el backend y las fechas especiales).
 * @returns {{state:'upcoming'|'daily'|'archive', dayIndex:number|null, chapter:number}}
 *  - upcoming: el capítulo aún no empieza
 *  - daily: hay un mensaje para hoy (dayIndex 0..364)
 *  - archive: el capítulo terminó; las cartas se leen como archivo
 */
export function lettersStatus(now = new Date(), chapter = LETTERS_CHAPTER_ONE, zone = 'local') {
  const key = zone === 'bogota' ? bogotaDateKey(now) : localDateKey(now);
  return chapterStatus(key, chapter);
}

/** Textos de la tarjeta de Inicio según el estado (honestos: no inventan mensajes nuevos). */
export function dailyCardCopy(status) {
  switch (status.state) {
    case 'daily':
      return { title: 'Tu mensajito de hoy', sub: 'Una razón más para sonreír.', cta: 'Leer mi mensajito de hoy' };
    case 'upcoming':
      return { title: 'Nuestras cartas están por llegar', sub: 'Pronto empieza el primer capítulo.', cta: 'Ver nuestras cartas' };
    default:
      return { title: 'Nuestras cartas', sub: 'Todo lo que te escribí sigue aquí.', cta: 'Volver a nuestras cartas' };
  }
}
