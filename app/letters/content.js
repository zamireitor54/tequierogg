// Lector de contenido de Cartas 2.0. Convierte los mensajes históricos —que NO se editan— en objetos `Letter` estables,
// y ofrece búsqueda local, carta protagonista, anterior/siguiente y cartas por fecha.
//
// Fuentes (solo lectura): content/historico/ vía app/services/historic.js (los mismos archivos que usa el servidor de notificaciones):
//   diarios.js (dailyMessages), colecciones.js (loveNotes, comfortMessages, hundredReasons, birthdayMessages) y mensuales.js
//   (monthlyElevenMessages). tools/verify-letters.mjs comprueba sus huellas contra tests/fixtures/letters-baseline.json.
//
// Reglas de los textos: `text` es la cadena ORIGINAL exacta (sin trim, sin reescritura, emojis y apodos intactos; es lo que se hashea).
// `body` es lo que se lee: igual que `text` salvo que se le quita el rótulo «Día N:» del primer capítulo y los espacios de los extremos (la
// misma regla de siempre del calendario antiguo). Los espacios y saltos internos nunca se tocan.
import { CHAPTER_ONE, chapterDateKey, isDateKey, bogotaToday, toKey, storyYearOf } from './dates.js';
import { COLLECTION_IDS, buildCatalog, chapterOneSummary, chapterSummary } from './catalog.js';
import { buildChapterTwoLetters, loadChapterTwoSource } from './chapter-two.js';
import { applyRevisions, normalizeRevisionRows } from './revisions.js';

/** Encabezado original del panel de las cartas mensuales en el calendario antiguo. */
export const MONTHLY_GREETING = 'Feliz mes, mi cielo';

const FLAT = [
  { collection: 'love-notes', key: 'loveNotes', prefix: 'note-' },
  { collection: 'hugs', key: 'comfortMessages', prefix: 'hug-' },
  { collection: 'reasons', key: 'hundredReasons', prefix: 'reason-' },
  { collection: 'birthday', key: 'birthdayMessages', prefix: 'birthday-' },
];
const SEQUENCE_PRIORITY = { 'chapter-one': 0, 'chapter-two': 0, months: 1, 'new-letters': 2 };
const pad3 = (n) => String(n).padStart(3, '0');

/* ── Normalización a `Letter` ──────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * Letter = { id, collection, title, text, body, dateKey?, order, number }
 *   id      'c1-001'…'c1-365' · 'monthly-2026-04' · 'note-001' · 'hug-001' · 'reason-001' · 'birthday-001'
 *   title   el título original si existe: «Día N» (del rótulo «Día N:» del propio mensaje; el 135 no lo trae y usa su posición, igual que el
 *           calendario antiguo) y el nombre del mes en las mensuales. Las demás colecciones no tienen título propio → null.
 *   text    cadena ORIGINAL exacta (solo para copiar o verificar).   body  lo que se lee (ver cabecera).
 *   order   posición 0-based dentro de su colección (la misma de la línea base).   number  order + 1.
 *   year    año de la historia: 1 (primer año) o 2 (segundo año, chapter-two.js). Las del segundo año traen además mood, form, contentVersion, status y draft.
 *   author  no existe: el dato histórico no trae autor, así que no se inventa.
 * @returns {{ letters: object[], problems: string[] }}
 */
export function buildLetters({ messages, monthly } = {}) {
  const letters = [];
  const problems = [];
  const make = (l) => letters.push(Object.freeze({ year: 1, ...l })); // year: año de la historia (1 = primer año; el segundo año lo añade chapter-two.js)

  const daily = messages?.dailyMessages;
  if (Array.isArray(daily)) {
    if (daily.length !== CHAPTER_ONE.days) problems.push(`dailyMessages tiene ${daily.length} mensajes (se esperaban ${CHAPTER_ONE.days})`);
    daily.forEach((raw, i) => {
      if (typeof raw !== 'string') { problems.push(`dailyMessages[${i}] no es texto`); return; }
      const dateKey = chapterDateKey(i);
      if (!dateKey) { problems.push(`dailyMessages[${i}] queda fuera del capítulo (no se recorta)`); return; }
      const match = raw.trim().match(/^Día\s+(\d+)\s*:\s*([\s\S]*)$/i);
      make({ id: `c1-${pad3(i + 1)}`, collection: 'chapter-one', title: match ? `Día ${match[1]}` : `Día ${i + 1}`, text: raw, body: match ? match[2].trim() : raw.trim(), dateKey, order: i, number: i + 1 });
    });
  }

  if (monthly && typeof monthly === 'object') {
    Object.keys(monthly).sort().forEach((key, order) => {
      const m = monthly[key];
      if (!isDateKey(key) || typeof m?.title !== 'string' || typeof m?.body !== 'string') { problems.push(`carta mensual ${key} no válida`); return; }
      make({ id: `monthly-${key.slice(0, 7)}`, collection: 'months', title: m.title, text: m.body, body: m.body.trim(), dateKey: key, order, number: order + 1, year: storyYearOf(key) || 1 });
    });
  }

  for (const { collection, key, prefix } of FLAT) {
    const list = messages?.[key];
    if (!Array.isArray(list)) continue;
    list.forEach((text, i) => {
      if (typeof text !== 'string') { problems.push(`${key}[${i}] no es texto`); return; }
      make({ id: `${prefix}${pad3(i + 1)}`, collection, title: null, text, body: text.trim(), order: i, number: i + 1 });
    });
  }
  return { letters, problems };
}

/** Párrafos para pintar (separados por línea en blanco); los saltos simples dentro de un párrafo se conservan. Nada se reescribe. */
export function paragraphsOf(body) {
  return String(body ?? '').split(/\n\s*\n/).filter((p) => p.trim() !== '');
}

/* ── Búsqueda sin acentos ni mayúsculas ───────────────────────────────────────────────────────────────────────────── */

/** Pliega mayúsculas y acentos carácter a carácter y devuelve también el índice original de cada carácter plegado. */
export function foldWithMap(text) {
  const src = String(text ?? '');
  let folded = '';
  const map = [];
  for (let i = 0; i < src.length;) {
    const cp = src.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const f = ch.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    for (let k = 0; k < f.length; k++) map.push(i);
    folded += f;
    i += ch.length;
  }
  return { folded, map };
}
/** «¿Niña?» y «nina» se encuentran entre sí. */
export const normalizeForSearch = (text) => foldWithMap(text).folded.replace(/\s+/g, ' ').trim();

const tokensOf = (query) => normalizeForSearch(String(query ?? '').slice(0, 200)).split(' ').filter(Boolean);

/** Trozo del texto alrededor de la primera coincidencia, listo para pintar con textContent: { before, match, after, truncatedStart, truncatedEnd }. */
export function excerptOf(letter, query, radius = 70) {
  const body = String(letter?.body ?? '');
  const { folded, map } = foldWithMap(body);
  const hit = tokensOf(query).map((t) => ({ t, at: folded.indexOf(t) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at)[0];
  const compact = (s) => s.replace(/\s+/g, ' ');
  if (!hit) {
    const end = Math.min(body.length, radius * 2);
    return { before: '', match: '', after: compact(body.slice(0, end)), truncatedStart: false, truncatedEnd: end < body.length };
  }
  const from = map[hit.at];
  const to = (map[hit.at + hit.t.length] ?? body.length);
  const a = Math.max(0, from - radius);
  const b = Math.min(body.length, to + radius);
  return { before: compact(body.slice(a, from)), match: body.slice(from, to), after: compact(body.slice(to, b)), truncatedStart: a > 0, truncatedEnd: b < body.length };
}

/* ── Azar determinista ───────────────────────────────────────────────────────────────────────────────────────────── */
function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/* ── Fuente de datos ─────────────────────────────────────────────────────────────────────────────────────────────── */

async function defaultLoadMessages() {
  const { historicMessages } = await import('../services/historic.js');
  return historicMessages();
}
async function defaultLoadMonthly() {
  const { historicMonthly } = await import('../services/historic.js');
  return historicMonthly();
}

/**
 * @param {object} [deps]
 * @param {() => Promise<object>} [deps.loadMessages]       → { dailyMessages, loveNotes, comfortMessages, hundredReasons, birthdayMessages }.
 * @param {() => Promise<object>} [deps.loadMonthly]        → monthlyElevenMessages ({ 'AAAA-MM-DD': { title, body } }).
 * @param {object} [deps.monthly]                           el objeto monthlyElevenMessages ya leído (no se pide nada).
 * @param {() => string} [deps.today]                       «hoy» (por omisión Bogotá; las pruebas lo fijan).
 * @param {() => Promise<{source:string, data:object|null, errors?:object}>} [deps.loadChapterTwo]  textos del segundo capítulo (chapter-two.js: borradores
 *        en local, lo liberado en producción). `null` desactiva el segundo capítulo. Que falte NO degrada el estado del resto (el primer año sigue entero).
 */
export function createLettersContent(deps = {}) {
  const loadMessages = deps.loadMessages || defaultLoadMessages;
  const loadMonthly = deps.loadMonthly || defaultLoadMonthly;
  const todayFn = deps.today || (() => bogotaToday());
  const loadChapterTwo = deps.loadChapterTwo === undefined ? () => loadChapterTwoSource() : deps.loadChapterTwo;

  const parts = { messages: null, monthly: deps.monthly || null, revisions: [] };
  const errors = {};
  let chapterTwo = { state: 'idle', source: 'none', counts: {}, problems: [], errors: {} }; // idle | none | ready | error (aparte de `status`)
  let secondYear = { letters: [], problems: [], parts: {} };
  let chapterTwoTried = false;
  let chapterTwoFailed = false;
  let chapterTwoDay = null; // día de Bogotá de la última lectura: la base solo entrega lo que ya llegó, así que al cambiar el día se vuelve a pedir
  let loading = null;
  let state = { letters: [], problems: [] };
  let custom = [];
  let all = [];
  let index = new Map();
  let folds = new WeakMap();
  let sequence = [];
  let status = 'idle'; // idle | loading | ready | partial | error

  function rebuild() {
    const built = buildLetters({ messages: parts.messages, monthly: parts.monthly });
    state = built;
    const offsets = {};
    for (const l of built.letters) offsets[l.collection] = Math.max(offsets[l.collection] ?? 0, l.order + 1);
    secondYear = buildChapterTwoLetters(parts.chapterTwo?.data, offsets);
    chapterTwo = { ...chapterTwo, state: chapterTwoFailed ? 'error' : parts.chapterTwo ? (parts.chapterTwo.data ? 'ready' : 'none') : chapterTwo.state, source: parts.chapterTwo?.source || 'none', counts: Object.fromEntries(Object.entries(secondYear.parts).map(([k, v]) => [k, v.count])), parts: secondYear.parts, problems: [...secondYear.problems] };
    all = Object.freeze(applyRevisions([...built.letters, ...secondYear.letters, ...custom], parts.revisions));
    index = new Map(all.map((l) => [l.id, l]));
    folds = new WeakMap();
    sequence = all.filter((l) => l.dateKey).sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : (SEQUENCE_PRIORITY[a.collection] ?? 9) - (SEQUENCE_PRIORITY[b.collection] ?? 9) || a.order - b.order));
  }

  async function load() {
    if (loading) return loading;
    if (chapterTwoTried && chapterTwoDay && chapterTwoDay !== todayFn()) { chapterTwoTried = false; chapterTwoFailed = false; }
    if (parts.messages && parts.monthly && (chapterTwoTried || !loadChapterTwo)) return { ok: true, status, errors: {}, problems: [...state.problems] };
    loading = (async () => {
      status = 'loading';
      const jobs = [];
      if (!parts.messages) jobs.push(Promise.resolve().then(loadMessages).then((m) => { if (!m || typeof m !== 'object') throw new Error('No llegaron los mensajes históricos'); parts.messages = m; delete errors.messages; }).catch((e) => { errors.messages = String(e?.message || e); }));
      if (!parts.monthly) jobs.push(Promise.resolve().then(loadMonthly).then((m) => { if (!m || typeof m !== 'object') throw new Error('No llegaron las cartas mensuales'); parts.monthly = m; delete errors.monthly; }).catch((e) => { errors.monthly = String(e?.message || e); }));
      if (loadChapterTwo && !chapterTwoTried) {
        chapterTwoTried = true; // una vez por día y sesión: lo que no hay publicado no se vuelve a pedir en cada pantalla
        const askedOn = todayFn();
        jobs.push(Promise.resolve().then(loadChapterTwo).then((r) => { parts.chapterTwo = r && typeof r === 'object' ? { source: r.source || 'none', data: r.data || null } : { source: 'none', data: null }; parts.revisions = normalizeRevisionRows(r?.revisions); chapterTwo = { ...chapterTwo, errors: { ...(r?.errors || {}) } }; chapterTwoFailed = false; if (r?.retry) { chapterTwoTried = false; chapterTwoDay = null; } else chapterTwoDay = askedOn; })   // retry: aún sin sesión
          .catch((e) => { chapterTwoFailed = true; chapterTwoDay = askedOn; parts.chapterTwo = { source: 'none', data: null }; chapterTwo = { ...chapterTwo, errors: { all: String(e?.message || e) } }; }));
      }
      await Promise.all(jobs);
      rebuild();
      const failed = Object.keys(errors).length;
      status = failed === 0 ? 'ready' : (parts.messages || parts.monthly ? 'partial' : 'error');
      loading = null; // permite reintentar solo lo que falló (lo ya cargado no se vuelve a pedir)
      return { ok: failed === 0, status, errors: { ...errors }, problems: [...state.problems] };
    })();
    return loading;
  }

  /**
   * Cambió la sesión (aviso zg:session, que también llega al renovar el token). Al salir se olvida lo privado del segundo capítulo; al entrar
   * se pide si quedó pendiente. Devuelve true si hay que volver a llamar a load() y repintar.
   */
  function sessionChanged(signedIn) {
    if (!loadChapterTwo || loading) return false;
    if (signedIn) return !chapterTwoTried;
    if (!parts.chapterTwo?.data) return false;
    parts.chapterTwo = null; parts.revisions = []; chapterTwoTried = false; chapterTwoDay = null;
    rebuild();
    return true;
  }

  /** Vuelve a pedir lo privado (segundo capítulo y versiones) aunque ya se haya pedido hoy: tras guardar en «Mis palabras». Lo anterior se
   * conserva hasta que llegue lo nuevo. */
  async function refreshPrivate() {
    if (loading) await loading.catch(() => {});
    if (loadChapterTwo) chapterTwoTried = false;
    return load();
  }

  const isLoaded = () => status === 'ready' || status === 'partial';
  const unlockedOnly = (list, { includeLocked = false, today = todayFn() } = {}) => (includeLocked ? list : list.filter((l) => !l.dateKey || l.collection === 'new-letters' || l.dateKey <= today));

  /** Cartas nuevas (ya filtradas por visibilidad en letter-service) que se suman a las históricas. */
  function setCustomLetters(list = []) {
    custom = Object.freeze((Array.isArray(list) ? list : [])
      .filter((l) => l && typeof l.id === 'string' && !FLAT.some((f) => l.id.startsWith(f.prefix)) && !/^(c1|c2|monthly)-/.test(l.id))
      .map((l, i) => Object.freeze({ ...l, collection: 'new-letters', order: Number.isFinite(l.order) ? l.order : i })));
    rebuild();
  }

  const byId = (id) => index.get(id) || null;
  const lettersOf = (collection, options) => unlockedOnly(all.filter((l) => l.collection === collection).sort((a, b) => a.order - b.order), options);
  const available = (list, options) => unlockedOnly(list, options);

  /** Cartas de una fecha en orden de lectura (primer capítulo, mensual, nuevas). Por omisión sin las que aún no llegan. */
  const forDate = (dateKey, options) => unlockedOnly(sequence.filter((l) => l.dateKey === dateKey), options);

  /** Fechas con carta mensual (para marcar la rejilla del calendario). */
  const monthlyDateKeys = () => all.filter((l) => l.collection === 'months').map((l) => l.dateKey);
  /** Fechas con texto del segundo capítulo (solo las que SÍ tienen texto cargado: sin datos publicados no hay marca). */
  const chapterTwoDateKeys = () => all.filter((l) => l.collection === 'chapter-two').map((l) => l.dateKey);
  /** Fechas con carta nueva (para marcar la rejilla). */
  const customDateKeys = () => [...new Set(custom.filter((l) => l.dateKey).map((l) => l.dateKey))];

  /** Colecciones con su cantidad real y chips de periodo. */
  const catalog = (options) => buildCatalog(all, { today: todayFn(), ...options });
  const summary = () => chapterOneSummary(all);
  /** Resumen de un capítulo (1 o 2): { loaded, count, startKey, endKey, period, headline }. */
  const summaryOf = (chapter) => chapterSummary(all, chapter);
  /** Cómo llegó el segundo capítulo: { state:'idle'|'none'|'ready'|'error', source:'preview'|'released'|'none', counts, problems, errors, parts }. */
  const chapterTwoInfo = () => ({ ...chapterTwo, counts: { ...chapterTwo.counts }, problems: [...chapterTwo.problems], errors: { ...chapterTwo.errors } });
  /** Años de la historia con cartas YA DISPONIBLES en una colección (p. ej. [1, 2]) para el selector «Primer año / Segundo año / Todos». */
  const yearsOf = (collection, options) => [...new Set(lettersOf(collection, options).map((l) => l.year || 1))].sort();

  /** Anterior/siguiente dentro de la colección. Con `today` (por omisión hoy en Bogotá) salta las que aún no llegan. */
  function adjacentInCollection(id, options = {}) {
    const current = byId(id);
    if (!current) return { previous: null, next: null, index: -1, total: 0 };
    const list = unlockedOnly(all.filter((l) => l.collection === current.collection).sort((a, b) => a.order - b.order), options);
    const at = list.findIndex((l) => l.id === id);
    return { previous: at > 0 ? list[at - 1] : null, next: at >= 0 && at < list.length - 1 ? list[at + 1] : null, index: at, total: list.length };
  }

  /** Anterior/siguiente por fecha (todas las cartas con fecha, en orden cronológico). */
  function adjacentByDate(id, options = {}) {
    const current = byId(id);
    if (!current?.dateKey) return { previous: null, next: null };
    const list = unlockedOnly(sequence, options);
    const at = list.findIndex((l) => l.id === id);
    if (at < 0) return { previous: null, next: null };
    return { previous: at > 0 ? list[at - 1] : null, next: at < list.length - 1 ? list[at + 1] : null };
  }

  /**
   * Búsqueda local sin acentos ni mayúsculas sobre título y texto (todas las palabras deben aparecer). Devuelve cartas, las del título primero.
   * Las cartas que aún no llegan no se buscan (no se adelanta nada). { collections?, limit?, includeLocked? }
   */
  function search(query, { collections, limit = 100, ...options } = {}) {
    const tokens = tokensOf(query);
    if (!tokens.length) return [];
    const pool = unlockedOnly(all, options).filter((l) => !collections || collections.includes(l.collection));
    const hits = [];
    for (const l of pool) {
      let f = folds.get(l);
      if (!f) { f = { title: normalizeForSearch(l.title), body: normalizeForSearch(l.body) }; folds.set(l, f); }
      if (!tokens.every((t) => f.title.includes(t) || f.body.includes(t))) continue;
      hits.push({ l, score: tokens.reduce((n, t) => n + (f.title.includes(t) ? 3 : 0) + (f.body.includes(t) ? 1 : 0), 0) });
    }
    return hits.sort((a, b) => b.score - a.score || COLLECTION_IDS.indexOf(a.l.collection) - COLLECTION_IDS.indexOf(b.l.collection) || a.l.order - b.l.order).slice(0, limit).map((x) => x.l);
  }

  /**
   * Carta protagonista de la portada: DETERMINISTA por día de Bogotá (y `seed`) y SIEMPRE una carta real existente (nunca texto inventado).
   * Elige primero una colección de `collections` (por omisión notitas y primer capítulo, alternando) y luego una carta de ella; solo entre
   * las ya disponibles. null únicamente si el contenido aún no se cargó o no hay ninguna carta disponible.
   */
  function pickFeatured(now = new Date(), seed = 0, { collections = ['love-notes', 'chapter-one'] } = {}) {
    const dateKey = toKey(now) || bogotaToday();
    const pools = collections
      .map((id) => unlockedOnly(all.filter((l) => l.collection === id).sort((a, b) => a.order - b.order), { today: dateKey }))
      .filter((list) => list.length);
    const list = pools.length ? pools[fnv1a(`${dateKey}|${seed}|c`) % pools.length] : unlockedOnly(all, { today: dateKey });
    return list.length ? list[fnv1a(`${dateKey}|${seed}|${list[0].collection}`) % list.length] : null;
  }

  return {
    load, sessionChanged, refreshPrivate, isLoaded, status: () => ({ status, errors: { ...errors }, problems: [...state.problems] }),
    letters: () => all, byId, lettersOf, available, forDate, monthlyDateKeys, customDateKeys, chapterTwoDateKeys, catalog, summary, summaryOf, chapterTwoInfo, yearsOf,
    adjacentInCollection, adjacentByDate, search, excerpt: excerptOf, pickFeatured, setCustomLetters,
  };
}

/** Instancia de la aplicación (cargadores reales). Nada se pide hasta llamar a `lettersContent.load()`. */
export const lettersContent = createLettersContent();
