// Notas SIMULADAS para Cuadernos 2.0 (Misión 08). Solo Node: nada sale a la red y ningún texto es real. Complementa a mock-supabase.mjs, que atiende
// `/rest/v1/notes` con el mismo motor REST que `photos` (filtros eq/in/is, order, limit/offset, insert, PATCH y DELETE con RLS simple de mock.rls).
//
//   launch({ authed: true, notes: makeDiary(), profiles: DIARY_PROFILES })
//
// Esquema real de `notes` que se imita: id, content, category ('general' | 'geral' | 'zamir'), created_at y, si existen, author_id / author_email /
// author_name. `makeDiary` mezcla notas de dos autores, notas antiguas SIN columnas de autor, textos con saltos de línea, emojis, acentos, una nota
// muy larga, una palabra larguísima sin espacios y un intento de inyección HTML (debe verse como texto). `notesColumns: [...]` en launch() simula
// un esquema antiguo sin las columnas de autor.

export const ME = Object.freeze({ id: 'u1', email: 'prueba@example.com', displayName: 'Prueba' });
export const OTHER = Object.freeze({ id: 'u2', email: 'otra@example.com', displayName: 'Compañera' });
export const DIARY_PROFILES = Object.freeze([
  { id: ME.id, email: ME.email, display_name: ME.displayName },
  { id: OTHER.id, email: OTHER.email, display_name: OTHER.displayName },
]);

const BOOKS = ['general', 'geral', 'zamir'];
const SAMPLES = [
  'Hoy te pensé desde la mañana.\nTomé café y me acordé de tu risa.\n\nGracias por existir 🌸',
  'Canción de cuna para esta noche: ojitos cerrados, manitas quietas y un abrazo largo.',
  'Pendientes de la semana:\n- llamar a mamá\n- comprar flores\n- escribirte una carta',
  'Qué lindo fue el domingo. Nos faltó el postre, pero nos sobró todo lo demás 💜',
  'Mi niña, hoy el cielo estuvo de ese azul que te gusta. Te lo guardé en esta nota.',
  'A veces no tengo palabras. Esta es una de esas veces.',
  'Recordatorio: no olvidar el aniversario. Ni el pastel, ni el abrazo, ni los ojitos.',
  'Te quiero más que ayer y menos que mañana. Ñoño, ¿verdad?',
];

/** Texto largo (varios párrafos) para probar el lector y el desplazamiento. */
export const LONG_NOTE = Array.from({ length: 14 }, (_, i) => `Párrafo ${i + 1}. Este es un texto largo para comprobar el ancho de lectura, el interlineado y que la hoja se desplaza sin romper nada. Nos queremos mucho, y por eso escribimos tanto.`).join('\n\n');
export const LONG_WORD = `SuperlargapalabrasinespaciosparaprobarqueelcontenidonodesbordenilaslistasnielmodoLectura${'x'.repeat(120)}`;
export const HTML_TEXT = '<img src=x onerror="window.__xss=1"> <b>negrita</b> & <script>window.__xss=2</script>';

/** Fecha determinista: día d del mes m de 2026 a la hora h de Colombia (UTC-5), siempre válida aunque la hora UTC pase de las 24. */
const when = (m, d, h = 20, min = 30) => new Date(Date.UTC(2026, m - 1, d, h + 5, min)).toISOString();

/**
 * @param {{ general?: number, geral?: number, zamir?: number, extras?: boolean, undated?: boolean }} [o]  notas por libreta (por omisión 14 / 9 / 6), si se añaden las especiales y si se añade una nota sin fecha (created_at null) a «general».
 * @returns {object[]} filas de `notes` (más antiguas primero; el id crece con la fecha).
 */
export function makeDiary(o = {}) {
  const counts = { general: 14, geral: 9, zamir: 6, extras: true, undated: false, ...o };
  const rows = [];
  let id = 0;
  for (const book of BOOKS) {
    for (let i = 0; i < counts[book]; i++) {
      id += 1;
      const mine = i % 2 === 0;
      const month = 1 + ((i * 3 + BOOKS.indexOf(book)) % 11);
      const row = {
        id, category: book, created_at: when(month, 1 + ((i * 5 + id) % 27), 8 + (i % 12), (i * 7) % 60),
        content: `${SAMPLES[(i + BOOKS.indexOf(book)) % SAMPLES.length]}${i >= SAMPLES.length ? ` (${i + 1})` : ''}`,
        author_id: mine ? ME.id : OTHER.id, author_email: mine ? ME.email : OTHER.email, author_name: mine ? ME.displayName : OTHER.displayName,
      };
      // Las más antiguas de «general» son de antes de guardar autor (columnas en NULL).
      if (book === 'general' && i < 3) { row.author_id = null; row.author_email = null; row.author_name = null; }
      rows.push(row);
    }
  }
  if (counts.extras) {
    const add = (category, content, extra = {}) => { id += 1; rows.push({ id, category, content, created_at: when(12, 2 + (id % 20), 16, 5), author_id: OTHER.id, author_email: OTHER.email, author_name: OTHER.displayName, ...extra }); };
    add('general', LONG_NOTE);
    add('geral', LONG_WORD);
    add('zamir', HTML_TEXT, { author_id: ME.id, author_email: ME.email, author_name: ME.displayName });
  }
  if (counts.undated) { id += 1; rows.push({ id, category: 'general', content: 'Esta nota quedó sin fecha guardada.', created_at: null, author_id: null, author_email: null, author_name: null }); }
  return rows;
}

/** Colección grande de una sola libreta para la lista larga (cientos de notas). */
export const makeLongList = (n = 240, category = 'general') => Array.from({ length: n }, (_, i) => ({
  id: i + 1, category, content: `Nota ${i + 1}. ${SAMPLES[i % SAMPLES.length]}`,
  created_at: new Date(Date.UTC(2025, 10, 17, 14, 0, 0) + i * 86400000 * 1.3).toISOString(),
  author_id: i % 2 ? OTHER.id : ME.id, author_email: i % 2 ? OTHER.email : ME.email, author_name: i % 2 ? OTHER.displayName : ME.displayName,
}));
