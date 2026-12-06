// Modelo de «Nuestro tiempo juntos» (módulo PURO: sin DOM, sin red; se prueba en Node).
// NO inventa ni cambia la fecha de inicio: usa COUPLE_START (app/config.js) y el MISMO cálculo que Inicio (`togetherDiff`/`togetherSummary`
// de app/utils/time.js). Aquí solo se añade lo que Inicio no tiene: las partes tipográficas, los totales y los próximos aniversarios.
// Las fechas civiles (mesversarios, aniversarios) son claves 'YYYY-MM-DD' en America/Bogota y salen de app/letters/dates.js, la misma fuente
// que Cartas: `specialDate` ya marca el 11 de cada mes como «Nuestro mes» y el 11 de enero como «Nuestro aniversario»; la prueba
// tests/unit/world-anniversaries.test.mjs comprueba que `upcomingAnniversaries` coincide con ella día por día.
import { COUPLE_START } from '../config.js';
import { togetherDiff, togetherSummary, togetherHeadline } from '../utils/time.js';
import { bogotaDateKey, parseDateKey, toDateKey, daysInMonth, daysBetween, formatDateKey, specialDate } from '../letters/dates.js';

const MS = { day: 86400000, hour: 3600000, minute: 60000 };

/** Fecha civil de inicio (Bogotá) de una fecha-hora de inicio. Con COUPLE_START: '2026-01-11'. */
export const startKeyOf = (start = COUPLE_START) => bogotaDateKey(new Date(start));

/* ── Partes tipográficas (mismas reglas que togetherSummary) ──────────────────────────────────────────────────────── */

const unitFor = (n, one, many) => (n === 1 ? one : many);

/**
 * Las unidades que se muestran: años y meses solo si son distintos de cero; los días siempre que no haya otra cosa (igual que Inicio).
 * @returns {{ key: 'years'|'months'|'days', n: number, unit: string }[]}
 */
export function timeParts(diff) {
  if (!diff) return [];
  const parts = [];
  if (diff.years > 0) parts.push({ key: 'years', n: diff.years, unit: unitFor(diff.years, 'año', 'años') });
  if (diff.months > 0) parts.push({ key: 'months', n: diff.months, unit: unitFor(diff.months, 'mes', 'meses') });
  if (diff.days > 0 || parts.length === 0) parts.push({ key: 'days', n: diff.days, unit: unitFor(diff.days, 'día', 'días') });
  return parts;
}

/** Separador entre la parte i y la siguiente: ', ' entre las primeras y ' y ' antes de la última (igual que togetherSummary). */
export const partSeparator = (index, total) => (index === total - 2 ? ' y ' : ', ');

/** Texto corrido de las partes: '1 año, 2 meses y 3 días' (idéntico a togetherSummary para el mismo diff). */
export function partsText(parts) {
  if (!parts.length) return 'Muy pronto';
  return parts.map((p, i) => `${p.n} ${p.unit}${i < parts.length - 1 ? partSeparator(i, parts.length) : ''}`).join('');
}

/* ── Aniversarios (civiles, en Bogotá) ────────────────────────────────────────────────────────────────────────────── */

/**
 * Fecha civil del «mes n» desde el inicio (n = 0 es el propio inicio): el mismo día del mes, o el último del mes si ese día no existe
 * (inicio el 31 → 30 en abril, 28 o 29 en febrero; inicio un 29 de febrero → 28 en los años que no son bisiestos).
 */
export function monthsaryDateKey(startKey, n) {
  const p = parseDateKey(startKey);
  if (!p || !Number.isInteger(n) || n < 0) return null;
  const total = p.month - 1 + n;
  const year = p.year + Math.floor(total / 12);
  const month = (total % 12) + 1;
  return toDateKey(year, month, Math.min(p.day, daysInMonth(year, month)));
}

const ordinalYear = { 1: 'primer', 2: 'segundo', 3: 'tercer', 4: 'cuarto', 5: 'quinto' };

/** Nombre de un aniversario (n meses; los múltiplos de 12 son años). */
export function anniversaryLabel(n) {
  if (n % 12 === 0) {
    const years = n / 12;
    return ordinalYear[years] ? `Nuestro ${ordinalYear[years]} aniversario` : `Nuestros ${years} años`;
  }
  return n === 1 ? 'Nuestro primer mes' : `Nuestros ${n} meses`;
}

/** 'Hoy' · 'Mañana' · 'En 8 días'. */
export function daysLeftLabel(daysLeft) {
  if (daysLeft <= 0) return 'Hoy';
  if (daysLeft === 1) return 'Mañana';
  return `En ${daysLeft} días`;
}

/** Línea corta de un próximo aniversario: 'Próximo: nuestros 11 meses · en 8 días' · 'Hoy: nuestros 11 meses'. */
export function upcomingLine(item) {
  if (!item) return '';
  const label = `${item.label.charAt(0).toLowerCase()}${item.label.slice(1)}`;
  if (item.isToday) return `Hoy: ${label}`;
  const when = daysLeftLabel(item.daysLeft);
  return `Próximo: ${label} · ${when.charAt(0).toLowerCase()}${when.slice(1)}`;
}

/**
 * Próximos mesversarios y aniversarios a partir de «hoy» (clave de Bogotá; HOY cuenta como próximo, para poder celebrarlo).
 * El de n = 12, 24… es el aniversario anual. Orden cronológico.
 * @returns {{ n, kind: 'monthsary'|'anniversary', years: number|null, months: number, dateKey, daysLeft, isToday, label }[]}
 */
export function upcomingAnniversaries(startKey, todayKey, { count = 3 } = {}) {
  const s = parseDateKey(startKey);
  const t = parseDateKey(todayKey);
  if (!s || !t || !Number.isInteger(count) || count < 1) return [];
  const monthsSince = (t.year - s.year) * 12 + (t.month - s.month);
  const out = [];
  // El mes n = monthsSince cae en el mes de «hoy» (puede ser anterior a hoy); los anteriores quedaron atrás.
  for (let n = Math.max(1, monthsSince); out.length < count && n < Math.max(1, monthsSince) + count + 2; n++) {
    const dateKey = monthsaryDateKey(startKey, n);
    if (!dateKey || dateKey < todayKey) continue;
    const daysLeft = daysBetween(todayKey, dateKey);
    const annual = n % 12 === 0;
    out.push({ n, kind: annual ? 'anniversary' : 'monthsary', years: annual ? n / 12 : null, months: n, dateKey, daysLeft, isToday: daysLeft === 0, label: anniversaryLabel(n) });
  }
  return out;
}

/**
 * Avance del ciclo actual: de la fecha especial anterior (o el inicio) a la próxima, para el anillo de la tarjeta.
 * @returns {{ fraction: number, done: number, total: number } | null}  fraction 0..1
 */
export function cycleProgress(item, startKey, todayKey) {
  if (!item) return null;
  const prevKey = monthsaryDateKey(startKey, item.n - 1);
  const total = prevKey ? daysBetween(prevKey, item.dateKey) : null;
  if (!total || total <= 0) return null;
  const done = Math.min(total, Math.max(0, daysBetween(prevKey, todayKey)));
  return { fraction: done / total, done, total };
}

/* ── Totales y resumen ────────────────────────────────────────────────────────────────────────────────────────────── */

/** Tiempo transcurrido en total (días, horas, minutos completos) entre el inicio y ahora; null si aún no empieza. */
export function elapsedTotals(now = new Date(), start = COUPLE_START) {
  const ms = new Date(now).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return { days: Math.floor(ms / MS.day), hours: Math.floor(ms / MS.hour), minutes: Math.floor(ms / MS.minute) };
}

/**
 * Todo lo que necesitan las dos vistas (la tarjeta de Más y la página de Tiempo) para un instante. `diff`, `summary` y `headline` son
 * exactamente los de Inicio (misma función, misma fecha de inicio).
 */
export function timeSnapshot(now = new Date(), { start = COUPLE_START, upcoming = 3 } = {}) {
  const diff = togetherDiff(start, now);
  const startKey = startKeyOf(start);
  const todayKey = bogotaDateKey(new Date(now));
  const parts = timeParts(diff);
  const next = diff ? upcomingAnniversaries(startKey, todayKey, { count: upcoming }) : [];
  return {
    started: !!diff,
    diff,
    parts,
    summary: togetherSummary(diff),
    headline: togetherHeadline(diff),
    startKey,
    sinceLabel: formatDateKey(startKey, 'long'),
    todayKey,
    totals: elapsedTotals(now, start),
    upcoming: next,
    cycle: cycleProgress(next[0], startKey, todayKey),
  };
}

/**
 * Cuánto falta (ms) para que el contador de años/meses/días cambie de valor: el momento en que se cumple el siguiente día completo. Sirve
 * para programar UN solo temporizador de un disparo en la tarjeta de Más (sin intervalos). Acotado a [1 s, maxMs].
 */
export function msUntilNextDay(now = new Date(), start = COUPLE_START, maxMs = 6 * MS.hour) {
  const t = new Date(now).getTime();
  const s = new Date(start).getTime();
  if (!Number.isFinite(t) || !Number.isFinite(s)) return maxMs;
  // Aún no empezó: espera al inicio. Después, el valor cambia cada día a la hora del inicio (23:11 de Bogotá).
  const wait = t < s ? s - t : MS.day - ((t - s) % MS.day);
  return Math.min(maxMs, Math.max(1000, wait));
}

/* ── Fotografías en fechas especiales (el único vínculo real entre fotos y el contador) ──────────────────────────────── */

/**
 * Recuerdos cuya fecha (`photo.date`) cae EN una fecha especial: el comienzo, un mesversario o un aniversario (según `specialDate` de Cartas).
 * No hay nada más que enlace una foto con el contador: si ninguna coincide devuelve [] y la sección no se pinta.
 * @param {{ id?, url, date?: string }[]} photos
 * @returns {{ photo, dateKey, kind: 'start'|'monthsary'|'anniversary', label }[]} las más recientes primero, hasta `limit`
 */
export function photosOnSpecialDates(photos, todayKey, { limit = 4 } = {}) {
  if (!Array.isArray(photos) || !parseDateKey(todayKey)) return [];
  const found = [];
  for (const photo of photos) {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(photo?.date || ''));
    const dateKey = m && parseDateKey(m[1]) ? m[1] : null;
    if (!dateKey || dateKey > todayKey) continue;
    const special = specialDate(dateKey);
    if (!special) continue;
    const label = special.id === 'start' ? 'Nuestro comienzo' : special.id === 'anniversary' ? anniversaryLabel((special.years || 0) * 12) : anniversaryLabel(special.months || 0);
    found.push({ photo, dateKey, kind: special.id, label });
  }
  found.sort((a, b) => (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : 0));
  return found.slice(0, limit);
}
