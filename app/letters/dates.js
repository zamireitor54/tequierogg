// Modelo de fechas de Cartas 2.0 (módulo PURO: sin DOM, sin red, sin estado). Única fuente de las reglas de fecha para Cartas, Inicio,
// las notificaciones (el backend usa server/services/calendar-day.js con la misma aritmética: tests/unit/letters-dates-parity.test.mjs).
//
// Reglas:
//  · Una fecha es SIEMPRE una clave 'YYYY-MM-DD' (fecha civil, sin hora ni huso). Toda la aritmética es UTC sobre esa clave.
//  · «Hoy» es el de America/Bogota (bogotaToday), nunca el del navegador (el otro dispositivo puede estar en otro huso).
//  · Una `Date` solo entra por bogotaDateKey (instante → fecha civil en Bogotá) o localDateKey (los componentes locales de la Date).
//    Las funciones que aceptan «dateKey|Date» interpretan la Date como instante en Bogotá.
//  · Primer capítulo: 17-nov-2025 + 365 días (el último mensaje es el del 16-nov-2026). Las constantes salen de app/config.js.
//    Fuera del capítulo NO se recorta nada: chapterDay devuelve null (el 17-nov-2026 ya no es del capítulo).
//  · Sin límites artificiales: el calendario navega cualquier mes y año (solo el límite técnico de la clave: años 1–9999).
import { LETTERS_CHAPTER_ONE, LETTERS_CHAPTER_TWO, COUPLE_START } from '../config.js';

export const TIME_ZONE = 'America/Bogota';
/** Texto honesto de un día sin carta (antes, después del capítulo o sin cartas nuevas). */
export const NO_LETTER_TEXT = 'Todavía no hemos guardado palabras para este día';
export const MIN_YEAR = 1;
export const MAX_YEAR = 9999;

export const MONTH_NAMES = Object.freeze(['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']);
/** Semana que empieza en lunes. */
export const WEEKDAYS = Object.freeze([
  { short: 'L', abbr: 'lun', long: 'lunes' }, { short: 'M', abbr: 'mar', long: 'martes' }, { short: 'M', abbr: 'mié', long: 'miércoles' },
  { short: 'J', abbr: 'jue', long: 'jueves' }, { short: 'V', abbr: 'vie', long: 'viernes' }, { short: 'S', abbr: 'sáb', long: 'sábado' },
  { short: 'D', abbr: 'dom', long: 'domingo' },
].map(Object.freeze));

const MS_DAY = 86400000;
const pad = (n, w = 2) => String(n).padStart(w, '0');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/* ── Claves de fecha y aritmética civil (UTC) ──────────────────────────────────────────────────────────────────────── */

// setUTCFullYear evita que los años 0–99 se interpreten como 1900–1999 (Date.UTC lo hace).
function utcMs(year, month, day) {
  const t = new Date(0);
  t.setUTCFullYear(year, month - 1, day);
  return t.getTime();
}

/** 'YYYY-MM-DD' sin validar (usa parseDateKey/isDateKey para comprobar). */
export const toDateKey = (year, month, day) => `${pad(year, 4)}-${pad(month)}-${pad(day)}`;

export function daysInMonth(year, month) {
  return new Date(utcMs(year, month + 1, 0)).getUTCDate();
}

/** {year, month (1–12), day} de una clave válida (fecha real: 2026-02-30 no lo es) o null. */
export function parseDateKey(key) {
  const m = typeof key === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(key) : null;
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year < MIN_YEAR || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}
export const isDateKey = (key) => parseDateKey(key) !== null;

function fromUtc(ms) {
  const t = new Date(ms);
  const year = t.getUTCFullYear();
  return year < MIN_YEAR || year > MAX_YEAR ? null : toDateKey(year, t.getUTCMonth() + 1, t.getUTCDate());
}

/** Suma (o resta) días a una clave. null si la clave o n no son válidos. */
export function addDays(key, n) {
  const p = parseDateKey(key);
  return p && Number.isInteger(n) ? fromUtc(utcMs(p.year, p.month, p.day + n)) : null;
}

/** Días de calendario de a a b (b − a). null si alguna clave no es válida. */
export function daysBetween(a, b) {
  const pa = parseDateKey(a);
  const pb = parseDateKey(b);
  return pa && pb ? Math.round((utcMs(pb.year, pb.month, pb.day) - utcMs(pa.year, pa.month, pa.day)) / MS_DAY) : null;
}

/** -1, 0 o 1 (las claves ISO se ordenan como texto). */
export const compareDateKeys = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** 0 = lunes … 6 = domingo. */
export function weekdayIndex(key) {
  const p = parseDateKey(key);
  return p ? (new Date(utcMs(p.year, p.month, p.day)).getUTCDay() + 6) % 7 : null;
}

/* ── De instantes a claves ────────────────────────────────────────────────────────────────────────────────────────── */

let bogotaFormat = null;

/** Fecha civil de un instante EN BOGOTÁ (Date o milisegundos). null si no es una fecha válida. */
export function bogotaDateKey(instant = new Date()) {
  const t = instant instanceof Date ? instant.getTime() : instant;
  if (typeof t !== 'number' || !Number.isFinite(t) || Math.abs(t) > 8.64e15) return null;
  bogotaFormat ??= new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
  const get = (parts, type) => parts.find((p) => p.type === type)?.value;
  const parts = bogotaFormat.formatToParts(new Date(t));
  const key = toDateKey(Number(get(parts, 'year')), Number(get(parts, 'month')), Number(get(parts, 'day')));
  return isDateKey(key) ? key : null;
}

/** «Hoy» para Cartas, fechas especiales y notificaciones: el día de America/Bogota. */
export const bogotaToday = (now = new Date()) => bogotaDateKey(now);

/** Fecha civil con los componentes LOCALES de la Date (la zona del dispositivo). Solo para conservar el comportamiento histórico de Inicio. */
export function localDateKey(date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const key = toDateKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
  return isDateKey(key) ? key : null;
}

/** dateKey | Date → clave (Date = instante en Bogotá). null si no es válido. */
export function toKey(input) {
  if (typeof input === 'string') return isDateKey(input) ? input : null;
  return input instanceof Date ? bogotaDateKey(input) : null;
}

/* ── Primer capítulo ─────────────────────────────────────────────────────────────────────────────────────────────── */

/** Acepta el formato de app/config.js ({start:[año, mesIndex, día], days}) o claves ({start:'YYYY-MM-DD', days}). */
function resolveChapter(chapter, number = 1) {
  const start = Array.isArray(chapter.start) ? toDateKey(chapter.start[0], chapter.start[1] + 1, chapter.start[2]) : chapter.start;
  return Object.freeze({ number, start, days: chapter.days, end: addDays(start, chapter.days - 1) });
}

/** {number:1, start:'2025-11-17', days:365, end:'2026-11-16'} (el 365.º mensaje es el del 16-nov-2026). */
export const CHAPTER_ONE = resolveChapter(LETTERS_CHAPTER_ONE);
/** {number:2, start:'2026-11-17', days:365, end:'2027-11-16'}: empieza justo cuando termina el primero (el 3-dic-2026 es el Día 17). */
export const CHAPTER_TWO = resolveChapter(LETTERS_CHAPTER_TWO, 2);
/** Los capítulos en orden. Cada uno es independiente: su número de día cuenta dentro de su propio capítulo. */
export const CHAPTERS = Object.freeze([CHAPTER_ONE, CHAPTER_TWO]);
/** id de la colección de cada capítulo y viceversa. */
export const CHAPTER_COLLECTIONS = Object.freeze({ 1: 'chapter-one', 2: 'chapter-two' });
export const chapterNumberOfCollection = (id) => (id === 'chapter-one' ? 1 : id === 'chapter-two' ? 2 : null);

const knownChapter = (chapter) => CHAPTERS.find((c) => c === chapter) || resolveChapter(chapter);

/**
 * Posición de una fecha DENTRO del capítulo: {chapter:1, index:0..364, number:1..365, dateKey}. Fuera del capítulo → null
 * (sin recortar: el 17-nov-2026 ya no es del primero —es el Día 1 del segundo— y cualquier fecha anterior al 17-nov-2025 no tiene mensaje).
 * Sin `chapter` busca en el primer capítulo (comportamiento histórico); `chapterAt` busca en todos.
 */
export function chapterDay(input, chapter = CHAPTER_ONE) {
  const key = toKey(input);
  const ch = knownChapter(chapter);
  const index = key ? daysBetween(ch.start, key) : null;
  if (index === null || index < 0 || index >= ch.days) return null;
  return Object.freeze({ chapter: ch.number, index, number: index + 1, dateKey: key });
}

/** Capítulo (cualquiera) al que pertenece una fecha: {chapter, index, number, dateKey} o null (antes del primero o después del último). */
export function chapterAt(input) {
  for (const ch of CHAPTERS) {
    const day = chapterDay(input, ch);
    if (day) return day;
  }
  return null;
}

/** Fecha de un mensaje del capítulo (índice 0..364). Un índice fuera de rango no se recorta: devuelve null. */
export function chapterDateKey(index, chapter = CHAPTER_ONE) {
  const ch = knownChapter(chapter);
  return Number.isInteger(index) && index >= 0 && index < ch.days ? addDays(ch.start, index) : null;
}

/** 'upcoming' (aún no empieza) | 'daily' (hay mensaje para ese día) | 'archive' (terminó). null si la fecha no es válida. */
export function chapterState(input, chapter = CHAPTER_ONE) {
  const key = toKey(input);
  const ch = knownChapter(chapter);
  const index = key ? daysBetween(ch.start, key) : null;
  if (index === null) return null;
  return index < 0 ? 'upcoming' : index >= ch.days ? 'archive' : 'daily';
}

/**
 * Año de la historia al que pertenece una fecha: 1 hasta el 16-nov-2026 y 2 desde el 17-nov-2026 hasta el 16-nov-2027; 3, 4… después
 * (cada 365 días contados desde el 17-nov-2025). Antes del 17-nov-2025 devuelve 1 (nada se recorta). null si la fecha no es válida.
 * Se usa para colocar cartas con fecha propia (las del día 11 y las nuevas) en «Primer año» o «Segundo año».
 */
export function storyYearOf(input) {
  const key = toKey(input);
  if (!key) return null;
  const index = daysBetween(CHAPTER_ONE.start, key);
  return index < 0 ? 1 : Math.floor(index / 365) + 1;
}

/** Misma forma que lettersStatus de Inicio: {state, dayIndex (solo 'daily'), chapter:1}. */
export function chapterStatus(input, chapter = CHAPTER_ONE) {
  const state = chapterState(input, chapter);
  const day = state === 'daily' ? chapterDay(input, chapter) : null;
  return { state, dayIndex: day ? day.index : null, chapter: knownChapter(chapter).number };
}

/** Un día solo se puede leer cuando ya llegó (en Bogotá). Misma regla del calendario antiguo (días futuros bloqueados). */
export const isAvailable = (dateKey, today = bogotaToday()) => isDateKey(dateKey) && isDateKey(today) && dateKey <= today;

/* ── Fechas especiales (solo las que ya existen en el repositorio: nada inventado) ───────────────────────────────────── */
// De COUPLE_START (app/config.js, 11-ene-2026 hora de Bogotá) salen: el comienzo, cada «mes» (el día 11; calendar.js guarda ahí las cartas
// mensuales «Feliz mes, mi cielo») y cada aniversario (11 de enero). NO hay fecha de cumpleaños en el repositorio: se pasa por
// `extraSpecialDates` ([{id:'birthday', label, month, day, fromYear?}]) cuando se autorice, sin tocar este archivo.
const START_KEY = bogotaDateKey(new Date(COUPLE_START));
const START = parseDateKey(START_KEY);

/** Fecha especial de un día ({id, label, ...}) o null. Prioridad: las extra, aniversario, comienzo, mes. */
export function specialDate(key, extraSpecialDates = []) {
  const p = parseDateKey(key);
  if (!p) return null;
  for (const x of extraSpecialDates) {
    if (x && x.month === p.month && x.day === p.day && (x.fromYear == null || p.year >= x.fromYear)) return { id: x.id, label: x.label };
  }
  if (!START || key < START_KEY) return null;
  if (key === START_KEY) return { id: 'start', label: 'Nuestro comienzo' };
  if (p.month === START.month && p.day === START.day) return { id: 'anniversary', label: 'Nuestro aniversario', years: p.year - START.year };
  if (p.day === Math.min(START.day, daysInMonth(p.year, p.month))) return { id: 'monthsary', label: 'Nuestro mes', months: (p.year - START.year) * 12 + p.month - START.month };
  return null;
}

/* ── Marcadores por día ─────────────────────────────────────────────────────────────────────────────────────────────── */

const toSet = (v) => new Set(v ? [...v] : []);

/**
 * Crea la función (dateKey) → marcador, con las fuentes ya preparadas (se llama una vez por rejilla).
 *   marcador = { hasLetter, kind: 'chapter-one'|'chapter-two'|'monthly'|'custom'|'special'|null, kinds: [...], count, special?: id, specialLabel?, chapterIndex?, chapter?, locked }
 *   · kind es el principal: capítulo > mensual > nueva > especial sin carta (kinds los lista todos; count = cuántos contenidos distintos trae el día).
 *   · El primer capítulo es estructural (sus 365 días existen siempre). El segundo solo marca los días que TIENEN texto cargado
 *     (`chapterTwoDates`): sin datos publicados no se pinta una carta que no se puede leer, y nunca se inventa una.
 *   · locked: la carta existe pero el día aún no llega (Bogotá); no se debe mostrar su texto.
 * @param {{ today?:string, monthlyDates?:Iterable<string>, customDates?:Iterable<string>, chapterTwoDates?:Iterable<string>, extraSpecialDates?:object[] }} [sources]
 */
export function createMarkerResolver({ today = bogotaToday(), monthlyDates, customDates, chapterTwoDates, extraSpecialDates } = {}) {
  const monthly = toSet(monthlyDates);
  const custom = toSet(customDates);
  const second = toSet(chapterTwoDates);
  return function marker(dateKey) {
    const chapter = chapterAt(dateKey);
    const special = specialDate(dateKey, extraSpecialDates);
    const kinds = [];
    if (chapter?.chapter === 1) kinds.push('chapter-one');
    if (chapter?.chapter === 2 && second.has(dateKey)) kinds.push('chapter-two');
    if (monthly.has(dateKey)) kinds.push('monthly');
    if (custom.has(dateKey)) kinds.push('custom');
    if (special && !kinds.length) kinds.push('special');
    const hasLetter = kinds.some((k) => k !== 'special');
    const out = { hasLetter, kind: kinds[0] || null, kinds, count: kinds.filter((k) => k !== 'special').length, locked: hasLetter && !!today && dateKey > today };
    if (chapter) { out.chapterIndex = chapter.index; out.chapter = chapter.chapter; }
    if (special) { out.special = special.id; out.specialLabel = special.label; }
    return out;
  };
}

/** Marcador de un solo día (conveniencia; para una rejilla usa createMarkerResolver o monthGrid). */
export const dayMarker = (dateKey, sources) => createMarkerResolver(sources)(dateKey);

/* ── Meses y rejilla del calendario ───────────────────────────────────────────────────────────────────────────────── */

export const monthKey = (year, month) => `${pad(year, 4)}-${pad(month)}`;
export const monthKeyOf = (dateKey) => (isDateKey(dateKey) ? dateKey.slice(0, 7) : null);

export function parseMonthKey(mk) {
  const m = typeof mk === 'string' ? /^(\d{4})-(0[1-9]|1[0-2])$/.exec(mk) : null;
  return m && Number(m[1]) >= MIN_YEAR ? { year: Number(m[1]), month: Number(m[2]) } : null;
}

/** Mes ± delta (sin límite salvo los años 1–9999: en el borde devuelve el primer/último mes representable). */
export function shiftMonth(mk, delta) {
  const p = parseMonthKey(mk);
  if (!p || !Number.isInteger(delta)) return null;
  const total = p.year * 12 + (p.month - 1) + delta;
  const year = Math.floor(total / 12);
  if (year < MIN_YEAR) return monthKey(MIN_YEAR, 1);
  if (year > MAX_YEAR) return monthKey(MAX_YEAR, 12);
  return monthKey(year, (((total % 12) + 12) % 12) + 1);
}
export const shiftYear = (mk, delta) => (Number.isInteger(delta) ? shiftMonth(mk, delta * 12) : null);

/** 'Diciembre 2026'. */
export function monthLabel(mk) {
  const p = parseMonthKey(mk);
  return p ? `${cap(MONTH_NAMES[p.month - 1])} ${p.year}` : '';
}

/** Primer y último día de un mes. */
export function monthBounds(mk) {
  const p = parseMonthKey(mk);
  return p ? { first: toDateKey(p.year, p.month, 1), last: toDateKey(p.year, p.month, daysInMonth(p.year, p.month)) } : null;
}

/**
 * Rejilla de un mes: semanas de 7 columnas (lunes primero) con días de relleno marcados (inMonth:false).
 * Por defecto 6 filas siempre, para que la altura no salte al cambiar de mes (fixedWeeks:false → solo las necesarias).
 * @returns {{ monthKey, year, month, label, weekdays, weeks: object[][], previousMonth, nextMonth, previousYear, nextYear, isCurrentMonth, hasLetters } | null}
 *   celda: { dateKey, day, inMonth, weekday, isToday, isSelected, marker }
 */
export function monthGrid(mk, { today = bogotaToday(), selected = null, fixedWeeks = true, monthlyDates, customDates, chapterTwoDates, extraSpecialDates } = {}) {
  const p = parseMonthKey(mk);
  if (!p) return null;
  const { first } = monthBounds(mk);
  const offset = weekdayIndex(first);
  const rows = fixedWeeks ? 6 : Math.ceil((offset + daysInMonth(p.year, p.month)) / 7);
  const marker = createMarkerResolver({ today, monthlyDates, customDates, chapterTwoDates, extraSpecialDates });
  const start = addDays(first, -offset);
  const weeks = [];
  for (let r = 0; r < rows; r++) {
    const week = [];
    for (let c = 0; c < 7; c++) {
      const dateKey = start ? addDays(start, r * 7 + c) : null;
      week.push(dateKey
        ? { dateKey, day: Number(dateKey.slice(8)), inMonth: dateKey.startsWith(`${mk}-`), weekday: c, isToday: dateKey === today, isSelected: dateKey === selected, marker: marker(dateKey) }
        : { dateKey: null, day: null, inMonth: false, weekday: c, isToday: false, isSelected: false, marker: null });
    }
    weeks.push(week);
  }
  return {
    monthKey: mk, year: p.year, month: p.month, label: monthLabel(mk), weekdays: WEEKDAYS, weeks,
    previousMonth: shiftMonth(mk, -1), nextMonth: shiftMonth(mk, 1), previousYear: shiftYear(mk, -1), nextYear: shiftYear(mk, 1),
    isCurrentMonth: monthKeyOf(today) === mk,
    hasLetters: weeks.some((w) => w.some((cell) => cell.inMonth && cell.marker?.hasLetter)),
  };
}

/* ── Formato ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * 'long' → '17 de noviembre de 2025' · 'full' → 'lunes, 17 de noviembre de 2025' · 'short' → '17 nov 2025' · 'numeric' → '17/11/2025'.
 * Vacío si la clave no es válida.
 */
export function formatDateKey(key, style = 'long') {
  const p = parseDateKey(key);
  if (!p) return '';
  const month = MONTH_NAMES[p.month - 1];
  if (style === 'numeric') return `${pad(p.day)}/${pad(p.month)}/${p.year}`;
  if (style === 'short') return `${p.day} ${month.slice(0, 3)} ${p.year}`;
  const long = `${p.day} de ${month} de ${p.year}`;
  return style === 'full' ? `${WEEKDAYS[weekdayIndex(key)].long}, ${long}` : long;
}

/* ── Enlaces de las notificaciones ──────────────────────────────────────────────────────────────────────────────────── */
// El backend (server.js) envía `/?calendarDay=N&openCalendar=1` con N = ÍNDICE del día del capítulo, 0–364 (el mensaje número N + 1), no 1–365.

/**
 * Valor del parámetro `calendarDay` → clave de fecha. Acepta el índice 0–364 (número o texto de solo dígitos) y, como extensión, una
 * clave 'YYYY-MM-DD'. Cualquier otra cosa (vacío, negativo, ≥ 365, decimales, '1e2') → null: NUNCA se recorta al último día.
 */
export function resolveCalendarDayParam(value) {
  if (typeof value === 'number') return chapterDateKey(value);
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const second = /^2:(\d{1,3})$/.exec(text); // «2:16» = índice 16 del segundo capítulo (el Día 17); sin prefijo, el primero (formato histórico del backend)
  if (second) return chapterDateKey(Number(second[1]), CHAPTER_TWO);
  if (/^\d{1,3}$/.test(text)) return chapterDateKey(Number(text));
  return isDateKey(text) ? text : null;
}

/** Inversa: clave → valor de `calendarDay` (índice 0–364) o null si el día no es del capítulo. */
export function calendarDayParamFor(dateKey) {
  return chapterDay(dateKey)?.index ?? null;
}
