// Modelo de la biblioteca de Cartas 2.0 (PURO: sin DOM). Une el catálogo real (catalog.js, cantidades calculadas de los datos) con la
// identidad visual de cada colección. La cantidad NUNCA se escribe aquí: sale de buildCatalog.
// La biblioteca tiene UNA tarjeta por colección (los dos capítulos viven en la zona superior de la portada, no aquí).
import { NEW_LETTERS_COLLECTION, describeCount } from './catalog.js';

export const yearName = (y) => (y === 1 ? 'Primer año' : y === 2 ? 'Segundo año' : `Año ${y}`);

/** Colecciones de la zona superior (primer y segundo capítulo): no son tarjetas de la biblioteca. */
export const CHAPTER_IDS = Object.freeze(['chapter-one', 'chapter-two']);

/**
 * Identidad de cada colección dentro de la paleta.
 *   tone   deep (morado profundo) · lavender (lavanda) · white (blanco con filete) · rose (rosa suave) · pink (rosa acento) · paper (marfil con filete)
 *   area   nombre del área en la cuadrícula de la biblioteca (css: 02-home.css)
 *   art    ilustración ligera (illustrations.js)
 *   action texto de la acción de abrir
 */
export const COLLECTION_UI = Object.freeze({
  'chapter-one': { tone: 'deep', area: 'chapter', art: 'calendar', action: 'Abrir el calendario' },
  'chapter-two': { tone: 'rose', area: 'chapter2', art: 'calendar', action: 'Abrir el calendario' },
  months: { tone: 'lavender', area: 'months', art: 'months', action: 'Leer las cartas' },
  'love-notes': { tone: 'white', area: 'notes', art: 'note', action: 'Leer las notitas' },
  hugs: { tone: 'rose', area: 'hugs', art: 'hug', action: 'Abrir cuando lo necesites' },
  reasons: { tone: 'pink', area: 'reasons', art: 'hundred', action: 'Ver las razones' },
  birthday: { tone: 'paper', area: 'birthday', art: 'cake', action: 'Leer los mensajes' },
  'new-letters': { tone: 'white', area: 'new', art: 'quill', action: 'Abrir las cartas nuevas' },
});

/**
 * Tarjetas de la biblioteca (una por colección, sin los capítulos) con la identidad y las lecturas del dispositivo.
 * `yearsOf(id)` y `countOfYear(id, año)` (opcionales) añaden «Primer año 8 · Segundo año 12» cuando una colección ya tiene segundo año.
 */
export function libraryCards(catalog, { readCount = () => 0, includeNew = null, yearsOf = null, countOfYear = null } = {}) {
  const cards = catalog.filter((c) => !CHAPTER_IDS.includes(c.id)).map((c) => {
    const ui = COLLECTION_UI[c.id] || { tone: 'white', area: c.id, art: 'note', action: 'Abrir' };
    const shown = c.availableCount ?? c.count; // solo lo que ya llegó: las cartas de días futuros no se cuentan ni se anuncian
    const read = Math.min(readCount(c.id) || 0, shown);
    const years = yearsOf ? yearsOf(c.id) : [];
    const yearsLabel = years.length > 1 && countOfYear ? years.map((y) => `${yearName(y)} ${countOfYear(c.id, y)}`).join(' · ') : '';
    return { id: c.id, title: c.title, description: c.description, count: shown, countLabel: shown === c.count ? c.countLabel : describeCount(c.id, shown), ...ui, read, readLabel: read ? `${read} ${read === 1 ? 'leída' : 'leídas'}` : '', years, yearsLabel };
  });
  if (includeNew) { // solo con el esquema habilitado; sin cartas todavía se ofrece escribir la primera
    const ui = COLLECTION_UI['new-letters'];
    const count = Math.max(0, Number(includeNew.count) || 0);
    cards.push({ id: NEW_LETTERS_COLLECTION.id, title: NEW_LETTERS_COLLECTION.title, description: NEW_LETTERS_COLLECTION.description, count, countLabel: count ? describeCount(NEW_LETTERS_COLLECTION.id, count) : 'Aún sin cartas', ...ui, action: count ? ui.action : 'Escribir la primera', read: 0, readLabel: '', years: [], yearsLabel: '' });
  }
  return cards;
}

/** «5 colecciones · 235 cartas» (solo la biblioteca: los capítulos se cuentan en su propia zona). */
export function libraryTotals(catalog) {
  const shelf = catalog.filter((c) => !CHAPTER_IDS.includes(c.id));
  const total = shelf.reduce((n, c) => n + (c.availableCount ?? c.count), 0);
  return { collections: shelf.length, total, label: `${shelf.length} colecciones · ${total} ${total === 1 ? 'carta' : 'cartas'}` };
}
