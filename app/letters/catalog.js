// Catálogo de COLECCIONES VISUALES de Cartas 2.0: solo metadatos (nombre, descripción, procedencia). La identidad visual la pone la
// interfaz; la CANTIDAD nunca está escrita aquí: se calcula de los datos reales (buildCatalog / chapterOneSummary).
// Los textos originales viven en content/historico/ (copiados letra por letra) y no se editan.
import { CHAPTER_ONE, CHAPTER_TWO, formatDateKey, bogotaToday } from './dates.js';

/**
 * origin  → de dónde viene la colección (archivo y nombre original; sirve para auditar y para el backend).
 * noun    → [singular, plural] para «N mensajes» / «50 notitas».
 * legacy* → título y frase originales de la colección en el modal antiguo (app/features/details.js): se conservan para usarlos tal cual.
 * dated   → las cartas tienen una fecha asociada (primer capítulo y mensuales).
 * ordinal → palabra para «Razón 12», «Notita 7» (null si no se numeran).
 */
export const COLLECTIONS = Object.freeze([
  {
    id: 'chapter-one',
    title: 'Nuestro primer capítulo',
    description: `Un mensaje para cada día, del ${formatDateKey(CHAPTER_ONE.start)} al ${formatDateKey(CHAPTER_ONE.end)}.`,
    origin: { file: 'content/historico/diarios.js', symbol: 'dailyMessages' },
    noun: ['mensaje', 'mensajes'], dated: true, ordinal: 'Día',
  },
  {
    id: 'chapter-two',
    title: 'Nuestro segundo capítulo',
    description: `Otro año de mensajes, uno para cada día, del ${formatDateKey(CHAPTER_TWO.start)} al ${formatDateKey(CHAPTER_TWO.end)}.`,
    origin: { file: 'content-drafts/segundo-capitulo', symbol: 'diarios.json' },
    noun: ['mensaje', 'mensajes'], dated: true, ordinal: 'Día',
  },
  {
    id: 'months',
    title: 'Nuestros meses',
    description: 'Una carta para cada día 11, para celebrar otro mes juntos.',
    origin: { file: 'content/historico/mensuales.js', symbol: 'monthlyElevenMessages' },
    noun: ['carta', 'cartas'], dated: true, ordinal: null,
  },
  {
    id: 'love-notes',
    title: 'Notitas de amor',
    description: 'Pequeños recordatorios de lo que siento por ti.',
    legacyTitle: 'Mensajitos para mi niña',
    legacyLead: 'Pequeños recordatorios de lo que siento por ti.',
    origin: { file: 'content/historico/colecciones.js', symbol: 'loveNotes' },
    noun: ['notita', 'notitas'], dated: false, ordinal: 'Notita',
  },
  {
    id: 'hugs',
    title: 'Para cuando necesites un abrazo',
    description: 'Palabras para los días en que todo pesa un poco más.',
    legacyTitle: 'Lee esto cuando te sientas bajoneada, mi pinguinita',
    legacyLead: 'No todos los días son felices y es normal, pero estos mensajitos pueden hacerte sentir mejor.',
    origin: { file: 'content/historico/colecciones.js', symbol: 'comfortMessages' },
    noun: ['mensaje', 'mensajes'], dated: false, ordinal: 'Abrazo',
  },
  {
    id: 'reasons',
    title: '100 razones',
    description: 'Las razones por las que soy feliz contigo, una por una.',
    legacyTitle: '100 razones por las que soy feliz contigo y una por la que no',
    legacyLead: null,
    origin: { file: 'content/historico/colecciones.js', symbol: 'hundredReasons' },
    noun: ['razón', 'razones'], dated: false, ordinal: 'Razón',
  },
  {
    id: 'birthday',
    title: 'Nuestros cumpleaños',
    description: 'Palabras de cumpleaños para volver a leer cuando quieras.',
    legacyTitle: 'Mensajitos para mi fresita',
    legacyLead: 'Aquí unas palabras que quiero decirte.',
    origin: { file: 'content/historico/colecciones.js', symbol: 'birthdayMessages' },
    noun: ['mensaje', 'mensajes'], dated: false, ordinal: 'Mensaje',
  },
].map((c) => Object.freeze({ ...c, origin: Object.freeze(c.origin), noun: Object.freeze(c.noun), label: `${c.origin.file} › ${c.origin.symbol}` })));

/**
 * Cartas nuevas escritas desde la aplicación (tabla `letters`, ver docs/cartas-migracion.md). No es una colección histórica: solo
 * existe cuando el esquema nuevo está habilitado (letter-service.capabilities().available).
 */
export const NEW_LETTERS_COLLECTION = Object.freeze({
  id: 'new-letters', title: 'Cartas nuevas', description: 'Lo que nos escribimos desde ahora.',
  origin: Object.freeze({ file: 'supabase', symbol: 'letters' }), label: 'supabase › letters', noun: Object.freeze(['carta', 'cartas']), dated: true, ordinal: null,
});

export const COLLECTION_IDS = Object.freeze(COLLECTIONS.map((c) => c.id));

const byId = new Map([...COLLECTIONS, NEW_LETTERS_COLLECTION].map((c) => [c.id, c]));

/** Metadatos de una colección o null. */
export const collectionMeta = (id) => byId.get(id) || null;

/** '365 mensajes' · '1 carta' · '50 notitas'. */
export function describeCount(id, n) {
  const noun = byId.get(id)?.noun;
  return noun ? `${n} ${n === 1 ? noun[0] : noun[1]}` : String(n);
}

/**
 * Catálogo con las cantidades REALES de los datos cargados.
 * @param {object[]} letters  Cartas normalizadas (content.js).
 * @param {{ today?: string }} [options]  «hoy» (Bogotá) para contar las ya disponibles.
 * @returns {Array<object>}  cada colección + { count, availableCount, firstDateKey?, lastDateKey?, countLabel }
 */
export function buildCatalog(letters = [], { today = bogotaToday() } = {}) {
  const groups = new Map(COLLECTION_IDS.map((id) => [id, []]));
  for (const l of letters) groups.get(l.collection)?.push(l);
  return COLLECTIONS.map((meta) => {
    const list = groups.get(meta.id);
    const dated = list.filter((l) => l.dateKey).map((l) => l.dateKey).sort();
    const out = { ...meta, count: list.length, availableCount: meta.dated ? list.filter((l) => !l.dateKey || l.dateKey <= today).length : list.length, countLabel: describeCount(meta.id, list.length) };
    if (dated.length) { out.firstDateKey = dated[0]; out.lastDateKey = dated[dated.length - 1]; }
    return Object.freeze(out);
  });
}

/**
 * Resumen de un capítulo (1 o 2) para la portada: {loaded, count, startKey, endKey, period, headline}.
 *   headline → '365 días, 365 mensajes'   period → '17 de noviembre de 2025 al 16 de noviembre de 2026'
 * Con los datos sin cargar: count null (no se inventa la cantidad) y el periodo sale del capítulo definido en dates.js.
 */
export function chapterSummary(letters = [], chapter = 1) {
  const ch = chapter === 2 ? CHAPTER_TWO : CHAPTER_ONE;
  const id = chapter === 2 ? 'chapter-two' : 'chapter-one';
  const days = letters.filter((l) => l.collection === id).map((l) => l.dateKey).sort();
  if (!days.length) return { loaded: false, count: null, startKey: ch.start, endKey: ch.end, period: `${formatDateKey(ch.start)} al ${formatDateKey(ch.end)}`, headline: '' };
  const [startKey, endKey] = [days[0], days[days.length - 1]];
  return { loaded: true, count: days.length, startKey, endKey, period: `${formatDateKey(startKey)} al ${formatDateKey(endKey)}`, headline: `${days.length} días, ${days.length} mensajes` };
}
/** Resumen del primer capítulo (conserva el nombre histórico). */
export const chapterOneSummary = (letters = []) => chapterSummary(letters, 1);
