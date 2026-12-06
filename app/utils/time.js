// Lógica de tiempo pura (sin DOM): saludo, contador de la historia y formato de duraciones.
// El contador replica EXACTAMENTE el algoritmo de app.js (v1) para no cambiar la semántica de los datos.

/** Misma regla de siempre: madrugada < 6, mañana < 12, tarde < 19, noche. */
export function greetingFor(date = new Date()) {
  const h = date.getHours();
  if (h < 6) return 'Buenas madrugadas';
  if (h < 12) return 'Buenos días';
  if (h < 19) return 'Buenas tardes';
  return 'Buenas noches';
}

export function greetingLine(date = new Date()) {
  return `${greetingFor(date)}, mi niña ♡`;
}

function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function addYearsClamped(date, years = 0) {
  const base = new Date(date);
  const day = base.getDate();
  base.setDate(1);
  base.setFullYear(base.getFullYear() + years);
  base.setDate(Math.min(day, daysInMonth(base.getFullYear(), base.getMonth())));
  return base;
}

function addMonthsClamped(date, months = 0) {
  const base = new Date(date);
  const day = base.getDate();
  base.setDate(1);
  base.setMonth(base.getMonth() + months);
  base.setDate(Math.min(day, daysInMonth(base.getFullYear(), base.getMonth())));
  return base;
}

/** Diferencia calendario (años, meses, días, horas, minutos, segundos) entre start y now; null si now < start. */
export function togetherDiff(startDate, nowDate = new Date()) {
  const now = new Date(nowDate);
  const start = new Date(startDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(now.getTime()) || now < start) return null;

  let anchor = new Date(start);
  let years = 0;
  let months = 0;
  while (addYearsClamped(anchor, 1) <= now) { anchor = addYearsClamped(anchor, 1); years += 1; }
  while (addMonthsClamped(anchor, 1) <= now) { anchor = addMonthsClamped(anchor, 1); months += 1; }

  let rest = now.getTime() - anchor.getTime();
  const days = Math.floor(rest / 86400000); rest -= days * 86400000;
  const hours = Math.floor(rest / 3600000); rest -= hours * 3600000;
  const minutes = Math.floor(rest / 60000); rest -= minutes * 60000;
  const seconds = Math.floor(rest / 1000);

  return { years, months, days, hours, minutes, seconds, totalMonths: years * 12 + months, start };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** "1 año, 2 meses y 3 días" · "10 meses y 20 días" · "20 días". Solo muestra unidades distintas de cero (salvo los días). */
export function togetherSummary(diff) {
  if (!diff) return 'Muy pronto';
  const parts = [];
  if (diff.years > 0) parts.push(plural(diff.years, 'año', 'años'));
  if (diff.months > 0) parts.push(plural(diff.months, 'mes', 'meses'));
  if (diff.days > 0 || parts.length === 0) parts.push(plural(diff.days, 'día', 'días'));
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`;
}

/** Titular del detalle: igual que el modal original ("Somos noviecitos hace N meses/años"). */
export function togetherHeadline(diff) {
  if (!diff) return 'Nuestra historia está por comenzar';
  return diff.years > 0
    ? `Somos noviecitos hace ${plural(diff.years, 'año', 'años')}`
    : `Somos noviecitos hace ${plural(diff.totalMonths, 'mes', 'meses')}`;
}

export function formatLongDate(date, locale = 'es-CO') {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}
