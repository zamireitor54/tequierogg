// Modelo de presentación del lector inmersivo de Cartas 2.0 (PURO: sin DOM). Convierte una carta y su contexto en lo que se pinta:
// rótulo, título editorial, fecha, posición y vecinos. Nada se reescribe: el texto sale de `paragraphsOf(letter.body)` y se inserta
// con textContent; solo hay autor si la carta lo trae (las históricas no tienen).
import { formatDateKey } from './dates.js';
import { collectionMeta } from './catalog.js';
import { paragraphsOf, MONTHLY_GREETING } from './content.js';

/** «Día 12», «Razón 12», «Notita 7»… (null si la colección no se numera y la carta no trae título). */
export function ordinalLabel(letter) {
  const meta = collectionMeta(letter.collection);
  return meta?.ordinal ? `${meta.ordinal} ${letter.number}` : null;
}

/** Título editorial de la carta: el original si existe; si no, su número dentro de la colección. */
export function titleOf(letter) {
  // Primer año: el encabezado original del panel mensual (el nombre del mes va debajo). Segundo año: cada carta trae su propio título editorial.
  if (letter.collection === 'months' && !(letter.year > 1)) return MONTHLY_GREETING;
  return letter.title || ordinalLabel(letter) || 'Carta';
}

/** Línea de fecha: la de la carta si existe (con el día de la semana), si no vacía. */
export const dateLineOf = (letter) => (letter.dateKey ? formatDateKey(letter.dateKey, 'full') : '');

/** Autor SOLO si hay dato real (cartas nuevas con `authorName` resuelto). */
export const authorOf = (letter) => (typeof letter.authorName === 'string' && letter.authorName.trim() ? letter.authorName.trim() : null);

/**
 * @param {object} letter
 * @param {{ prev?: object|null, next?: object|null, index?: number, total?: number, mode?: 'date'|'collection', backLabel?: string }} [nav]
 */
export function readerModel(letter, nav = {}) {
  const meta = collectionMeta(letter.collection);
  const monthName = letter.collection === 'months' && !(letter.year > 1) ? letter.title : null;
  const sub = [monthName, dateLineOf(letter)].filter(Boolean).join(' · ');
  const position = nav.mode !== 'date' && Number.isInteger(nav.index) && nav.index >= 0 && nav.total
    ? `${nav.index + 1} de ${nav.total}` : '';
  const neighbour = (l) => (l ? { id: l.id, label: l.title || ordinalLabel(l) || 'Carta', dateLabel: l.dateKey ? formatDateKey(l.dateKey, 'short') : '' } : null);
  return {
    id: letter.id,
    preview: letter.preview === true, // vista previa del editor: sin «Ya la leí» ni marcas de lectura
    eyebrow: meta?.title || 'Cartas',
    title: titleOf(letter),
    sub,
    paragraphs: paragraphsOf(letter.body),
    author: authorOf(letter),
    position,
    prev: neighbour(nav.prev),
    next: neighbour(nav.next),
    backLabel: nav.backLabel || 'Volver',
    isDraft: !!letter.isDraft,
    isScheduled: !!letter.isScheduled,
    isUnapproved: !!letter.draft, // texto del segundo capítulo sin aprobar (vista previa local)
    variant: letter.variant || '',
  };
}

/** Nombre corto del anterior/siguiente al pie del lector («Día 11 · 27 nov 2025»). */
export const neighbourText = (n) => (n ? [n.label, n.dateLabel].filter(Boolean).join(' · ') : '');
