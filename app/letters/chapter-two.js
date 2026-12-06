// Segundo capítulo de Cartas (17-nov-2026 → 16-nov-2027): lectura, validación y normalización de sus textos. Módulo SIN DOM: lo usa content.js.
//
// De dónde salen los textos (nunca de una llamada a una IA desde la app: son archivos revisables y versionados):
//   · VISTA PREVIA LOCAL (localhost o red privada): content-drafts/segundo-capitulo/*.json — los borradores para revisar. Esa carpeta NO está
//     versionada ni se publica (.gitignore): el repositorio es público y el contenido aún no está aprobado.
//   · PUBLICADO EN PRIVADO: CHAPTER_TWO_RELEASE.table (app/config.js) → tabla chapter_two_texts; la base entrega solo lo aprobado cuya fecha ya
//     llegó y solo a vuestras cuentas (sql/segundo-capitulo.sql). Sin sesión no se pide nada.
//   · PUBLICADO COMO ARCHIVO: CHAPTER_TWO_RELEASE.url → un único JSON «liberado» (tools/release-segundo-capitulo.mjs) con lo aprobado que ya
//     llegó. Límite honesto del alojamiento estático: cualquier archivo publicado es público. Con table: false y url: null no se pide nada.
//
// Cada archivo:  { schema:1, collection, chapter:2, status:'draft'|'review'|'approved', contentVersion:n, approvedBy?, items:[…] }
// Cada texto:    { id, number, text, mood, form, dateKey? (diarios y mensuales), title?/kind? (mensuales) }
import { CHAPTER_TWO, chapterDateKey, isDateKey, storyYearOf } from './dates.js';
import { CHAPTER_TWO_RELEASE } from '../config.js';

/** Clave de datos → archivo, colección de destino e identificador esperado. */
export const CHAPTER_TWO_PARTS = Object.freeze({
  daily: { file: 'diarios.json', collection: 'chapter-two', idRe: /^c2-\d{3}$/ },
  months: { file: 'mensuales.json', collection: 'months', idRe: /^monthly-\d{4}-\d{2}$/ },
  'love-notes': { file: 'notitas.json', collection: 'love-notes', idRe: /^note-y2-\d{3}$/ },
  hugs: { file: 'abrazos.json', collection: 'hugs', idRe: /^hug-y2-\d{3}$/ },
  reasons: { file: 'razones.json', collection: 'reasons', idRe: /^reason-y2-\d{3}$/ },
  birthday: { file: 'cumpleanos.json', collection: 'birthday', idRe: /^birthday-y2-\d{3}$/ },
});
export const PREVIEW_BASE = 'content-drafts/segundo-capitulo/';
const MAX_TEXT = 8000;

/** localhost, 127.x, ::1, redes privadas y *.local: allí (y solo allí) se leen los borradores. */
export function isPreviewHost(hostname = '') {
  const h = String(hostname).toLowerCase();
  return h === 'localhost' || h === '::1' || h === '[::1]' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local');
}

const TABLE_FIELDS = 'id,collection,number,date_key,title,body,mood,form,variant,content_version';

/** Filas de chapter_two_texts → los mismos «archivos» que entiende buildChapterTwoLetters (`sparse`: puede faltar algún día sin aprobar). */
export function filesFromRows(rows) {
  const data = {};
  for (const [key, spec] of Object.entries(CHAPTER_TWO_PARTS)) {
    const own = (Array.isArray(rows) ? rows : []).filter((r) => r && r.collection === spec.collection).sort((a, b) => a.number - b.number);
    if (!own.length) continue;
    data[key] = {
      schema: 1, status: 'approved', sparse: true, contentVersion: Math.max(1, ...own.map((r) => r.content_version || 1)),
      items: own.map((r) => ({ id: r.id, number: r.number, text: r.body, mood: r.mood, form: r.form, dateKey: r.date_key || undefined, title: r.title || undefined, kind: r.variant || undefined })),
    };
  }
  return data;
}

/** Lo publicado en la tabla privada, con la sesión de quien lee. `retry`: sin sesión o con un fallo, se vuelve a intentar en la próxima carga. */
async function loadFromTable(service) {
  const nothing = (errors = {}) => ({ source: 'none', data: null, errors, retry: true });
  try {
    const session = await service.getSession();
    if (!session.authed) return nothing();
    const client = await service.getClient();
    const { data, error } = await client.from('chapter_two_texts').select(TABLE_FIELDS).order('number').limit(1000);
    if (error) return nothing({ table: String(error.message || error) });
    const files = filesFromRows(data);
    // Lo editado o añadido desde «Mi pequeño rincón» (solo lo vigente). Si falla, se leen los originales: nunca se bloquea la lectura.
    let revisions = [];
    try {
      const rev = typeof client.rpc === 'function' ? await client.rpc('content_effective') : null;
      if (rev && !rev.error && Array.isArray(rev.data)) revisions = rev.data;
    } catch { /* sin versiones */ }
    return Object.keys(files).length ? { source: 'released', data: files, errors: {}, revisions } : { source: 'none', data: null, errors: {}, revisions };
  } catch (e) { return nothing({ table: String(e?.message || e) }); }
}

/**
 * Pide los textos del segundo capítulo. Nunca lanza: devuelve { source, data, errors, retry? }.
 *   source 'preview' (borradores locales) | 'released' (lo publicado) | 'none' (no hay nada que pedir o nada publicado).
 *   data   { daily?, months?, 'love-notes'?, hugs?, reasons?, birthday? } con cada archivo ya leído (sin validar: eso lo hace buildChapterTwoLetters).
 */
export async function loadChapterTwoSource({ fetchImpl = (...a) => fetch(...a), hostname = (typeof location !== 'undefined' ? location.hostname : ''), release = CHAPTER_TWO_RELEASE, service = null } = {}) {
  const errors = {};
  const get = async (url, key) => {
    try {
      const res = await fetchImpl(url, { credentials: 'same-origin', cache: 'no-cache' });
      if (res.status === 404 || res.status === 204) return null; // aún no existe: no es un fallo
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      errors[key] = String(e?.message || e);
      return null;
    }
  };
  if (isPreviewHost(hostname)) {
    // Se sondea primero el archivo principal (diarios): quien no tiene borradores ve a lo sumo UN 404 en la consola, no seis.
    const data = {};
    const first = await get(`${PREVIEW_BASE}${CHAPTER_TWO_PARTS.daily.file}`, 'daily');
    if (!first) return { source: 'none', data: null, errors };
    data.daily = first;
    const rest = Object.keys(CHAPTER_TWO_PARTS).filter((key) => key !== 'daily');
    const files = await Promise.all(rest.map((key) => get(`${PREVIEW_BASE}${CHAPTER_TWO_PARTS[key].file}`, key)));
    rest.forEach((key, i) => { if (files[i]) data[key] = files[i]; });
    return { source: 'preview', data, errors };
  }
  if (release?.table) return loadFromTable(service || (await import('../gallery/photo-service.js')).photoService);
  if (!release?.url) return { source: 'none', data: null, errors };
  const released = await get(release.url, 'released');
  const collections = released && released.schema === 1 && released.collections && typeof released.collections === 'object' ? released.collections : null;
  return collections ? { source: 'released', data: collections, errors, releasedThrough: released.releasedThrough || null } : { source: 'none', data: null, errors };
}

const isText = (v) => typeof v === 'string' && v.trim().length >= 8 && v.length <= MAX_TEXT;

/**
 * Convierte los archivos leídos en `Letter` del mismo formato que las históricas (+ year:2, mood, form, contentVersion, status, draft).
 * Todo se valida: lo que no cumple se descarta CON un aviso en `problems` (nunca se corrige ni se inventa). Los textos no se reescriben.
 * @param {object|null} data      salida de loadChapterTwoSource().data
 * @param {Record<string, number>} [offsets]  cuántas cartas del primer año tiene cada colección (el orden del segundo año continúa después)
 * @returns {{ letters: object[], problems: string[], parts: Record<string, { count:number, status:string, contentVersion:number, approvedBy:string|null }> }}
 */
export function buildChapterTwoLetters(data, offsets = {}) {
  const letters = [];
  const problems = [];
  const parts = {};
  if (!data || typeof data !== 'object') return { letters, problems, parts };

  for (const [key, spec] of Object.entries(CHAPTER_TWO_PARTS)) {
    const file = data[key];
    if (file == null) continue;
    if (typeof file !== 'object' || file.schema !== 1 || !Array.isArray(file.items)) { problems.push(`${spec.file}: formato no válido (se esperaba schema 1 con items)`); continue; }
    const status = ['draft', 'review', 'approved'].includes(file.status) ? file.status : 'draft';
    const contentVersion = Number.isInteger(file.contentVersion) && file.contentVersion > 0 ? file.contentVersion : 1;
    const approvedBy = status === 'approved' && typeof file.approvedBy === 'string' ? file.approvedBy : null;
    const base = Number.isFinite(offsets[spec.collection]) && key !== 'daily' ? offsets[spec.collection] : 0;
    const seen = new Set();
    const seenDays = new Set();
    let count = 0;
    const items = key === 'months' ? [...file.items].filter((it) => it && typeof it.dateKey === 'string').sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)) : file.items;
    items.forEach((it, i) => {
      const where = `${spec.file} #${i + 1}`;
      if (!it || typeof it !== 'object') { problems.push(`${where}: no es un objeto`); return; }
      if (typeof it.id !== 'string' || !spec.idRe.test(it.id)) { problems.push(`${where}: id no válido`); return; }
      if (seen.has(it.id)) { problems.push(`${where}: id repetido (${it.id})`); return; }
      if (!isText(it.text)) { problems.push(`${where} (${it.id}): texto vacío, corto o demasiado largo`); return; }
      let dateKey;
      // En un archivo, cada diario ocupa su sitio; en lo que llega de la tabla (`sparse`) manda su número: un día sin aprobar no descuadra el resto.
      const day = file.sparse ? (Number.isInteger(it.number) ? it.number - 1 : -1) : i;
      if (key === 'daily') {
        dateKey = day >= 0 ? chapterDateKey(day, CHAPTER_TWO) : null;
        if (!dateKey || it.dateKey !== dateKey || it.number !== day + 1 || seenDays.has(day)) { problems.push(`${where} (${it.id}): la fecha o el número no corresponde al día ${day + 1} del segundo capítulo`); return; }
        seenDays.add(day);
      } else if (key === 'months') {
        if (!isDateKey(it.dateKey) || storyYearOf(it.dateKey) !== 2 || typeof it.title !== 'string' || !it.title.trim()) { problems.push(`${where} (${it.id}): fecha fuera del segundo año o sin título`); return; }
        dateKey = it.dateKey;
      }
      seen.add(it.id);
      const number = key === 'months' ? count + 1 : (Number.isInteger(it.number) && it.number > 0 ? it.number : i + 1);
      const letter = {
        id: it.id, collection: spec.collection, title: key === 'daily' ? `Día ${day + 1}` : key === 'months' ? it.title.trim() : null,
        text: it.text, body: it.text.trim(), order: base + count, number, year: 2,
        mood: typeof it.mood === 'string' ? it.mood : null, form: typeof it.form === 'string' ? it.form : null,
        contentVersion, status, draft: status !== 'approved',
      };
      if (dateKey) letter.dateKey = dateKey;
      if (key === 'daily') letter.chapter = 2;
      if (key === 'months') letter.variant = it.kind === 'anniversary' ? 'anniversary' : 'monthly';
      letters.push(Object.freeze(letter));
      count += 1;
    });
    parts[key] = { count, status, contentVersion, approvedBy };
  }
  return { letters, problems, parts };
}
