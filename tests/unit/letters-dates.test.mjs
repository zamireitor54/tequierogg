// Modelo de fechas de Cartas 2.0 (app/letters/dates.js): capítulo sin recortes, «hoy» en Bogotá, rejilla de calendario sin límites,
// marcadores, fechas especiales y enlaces de notificaciones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LETTERS_CHAPTER_ONE, COUPLE_START } from '../../app/config.js';
import * as D from '../../app/letters/dates.js';

const DATES_URL = new URL('../../app/letters/dates.js', import.meta.url).href;

/* ── Capítulo uno ─────────────────────────────────────────────────────────────────────────────────────────────── */
test('capítulo uno: 17-nov-2025 + 365 días, constantes tomadas de app/config.js (no duplicadas)', () => {
  assert.deepEqual({ ...D.CHAPTER_ONE }, { number: 1, start: '2025-11-17', days: 365, end: '2026-11-16' });
  assert.equal(D.CHAPTER_ONE.days, LETTERS_CHAPTER_ONE.days);
  assert.deepEqual(LETTERS_CHAPTER_ONE.start, [2025, 10, 17]);
});

test('chapterDay: dentro del capítulo 0..364, FUERA devuelve null (nada de recortar a 364)', () => {
  assert.equal(D.chapterDay('2025-11-16'), null);
  assert.deepEqual({ ...D.chapterDay('2025-11-17') }, { chapter: 1, index: 0, number: 1, dateKey: '2025-11-17' });
  assert.deepEqual({ ...D.chapterDay('2026-11-16') }, { chapter: 1, index: 364, number: 365, dateKey: '2026-11-16' });
  for (const out of ['2026-11-17', '2026-11-18', '2026-12-02', '2027-01-01', '2030-06-15', '2025-11-16', '2025-01-01', '1999-12-31']) {
    assert.equal(D.chapterDay(out), null, out);
  }
});

test('chapterDay: una Date se interpreta como instante en Bogotá (no en UTC ni en el huso del dispositivo)', () => {
  assert.equal(D.chapterDay(new Date('2025-11-17T04:59:59.999Z')), null); // aún 16-nov en Bogotá
  assert.equal(D.chapterDay(new Date('2025-11-17T05:00:00Z')).index, 0);
  assert.equal(D.chapterDay(new Date('2026-11-17T04:59:59.999Z')).index, 364); // todavía 16-nov en Bogotá (en UTC ya sería 17)
  assert.equal(D.chapterDay(new Date('2026-11-17T05:00:00Z')), null);
});

test('los 365 índices viajan de ida y vuelta, en orden, sin repetir y terminan el 16-nov-2026', () => {
  const keys = Array.from({ length: 365 }, (_, i) => D.chapterDateKey(i));
  assert.equal(new Set(keys).size, 365);
  assert.equal(keys[0], '2025-11-17');
  assert.equal(keys[364], '2026-11-16');
  keys.forEach((k, i) => { assert.equal(D.chapterDay(k).index, i); assert.equal(D.calendarDayParamFor(k), i); });
  assert.deepEqual([...keys].sort(), keys);
  for (const bad of [-1, 365, 366, 1.5, '3', null, undefined, NaN]) assert.equal(D.chapterDateKey(bad), null, String(bad));
});

test('chapterState / chapterStatus: upcoming, daily y archive (mismas etiquetas que Inicio y el backend)', () => {
  assert.equal(D.chapterState('2025-11-16'), 'upcoming');
  assert.equal(D.chapterState('2025-11-17'), 'daily');
  assert.equal(D.chapterState('2026-11-16'), 'daily');
  assert.equal(D.chapterState('2026-11-17'), 'archive');
  assert.equal(D.chapterState('nope'), null);
  assert.deepEqual(D.chapterStatus('2026-03-27'), { state: 'daily', dayIndex: 130, chapter: 1 });
  assert.deepEqual(D.chapterStatus('2026-11-17'), { state: 'archive', dayIndex: null, chapter: 1 });
  assert.deepEqual(D.chapterStatus('2025-01-01'), { state: 'upcoming', dayIndex: null, chapter: 1 });
});

test('un capítulo en formato de config ({start:[año, mesIndex, día]}) o con claves también funciona (futuros capítulos)', () => {
  const two = { start: [2026, 10, 17], days: 10 };
  assert.equal(D.chapterDay('2026-11-17', two).index, 0);
  assert.equal(D.chapterDay('2026-11-26', two).index, 9);
  assert.equal(D.chapterDay('2026-11-27', two), null);
  assert.equal(D.chapterState('2026-11-27', { start: '2026-11-17', days: 10 }), 'archive');
});

test('isAvailable: una carta solo se puede leer cuando su día ya llegó (en Bogotá)', () => {
  assert.equal(D.isAvailable('2026-03-27', '2026-03-27'), true);
  assert.equal(D.isAvailable('2026-03-28', '2026-03-27'), false);
  assert.equal(D.isAvailable('2025-11-17', '2026-12-02'), true);
});

/* ── Claves y aritmética ──────────────────────────────────────────────────────────────────────────────────────── */
test('claves de fecha: solo fechas reales (bisiestos incluidos)', () => {
  for (const ok of ['2024-02-29', '2000-02-29', '2028-02-29', '2026-12-31', '0001-01-01', '9999-12-31']) assert.equal(D.isDateKey(ok), true, ok);
  for (const bad of ['2026-02-29', '2100-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '2026-1-1', '26-01-01', '', '0000-01-01', null, undefined, 20260101, '2026-01-01T00:00']) {
    assert.equal(D.isDateKey(bad), false, String(bad));
  }
});

test('addDays / daysBetween: cambio de año, bisiestos y años sin bisiesto', () => {
  assert.equal(D.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(D.addDays('2027-01-01', -1), '2026-12-31');
  assert.equal(D.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(D.addDays('2028-02-29', 1), '2028-03-01');
  assert.equal(D.addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(D.addDays('2026-11-16', 1), '2026-11-17');
  assert.equal(D.daysBetween('2025-11-17', '2028-02-29'), 834);
  assert.equal(D.daysBetween('2026-11-17', '2025-11-17'), -365);
  assert.equal(D.addDays('9999-12-31', 1), null);
  assert.equal(D.addDays('2026-01-01', 1.5), null);
  assert.equal(D.daysBetween('x', '2026-01-01'), null);
  assert.equal(D.compareDateKeys('2026-01-02', '2026-01-10'), -1);
  assert.equal(D.compareDateKeys('2026-01-10', '2026-01-10'), 0);
});

test('weekdayIndex: la semana empieza en lunes', () => {
  assert.equal(D.weekdayIndex('2025-11-17'), 0); // lunes
  assert.equal(D.weekdayIndex('2025-11-23'), 6); // domingo
  assert.equal(D.weekdayIndex('2026-11-16'), 0); // el mensaje 365 cae en lunes
  assert.equal(D.weekdayIndex('2026-11-17'), 1);
});

/* ── «Hoy» en Bogotá ──────────────────────────────────────────────────────────────────────────────────────────── */
test('bogotaToday: la medianoche de Bogotá (UTC−5, sin horario de verano) decide el día', () => {
  assert.equal(D.bogotaToday(new Date('2026-03-27T04:59:59.999Z')), '2026-03-26');
  assert.equal(D.bogotaToday(new Date('2026-03-27T05:00:00Z')), '2026-03-27');
  assert.equal(D.bogotaToday(new Date('2026-03-28T04:59:59.999Z')), '2026-03-27');
  assert.equal(D.bogotaToday(new Date('2026-12-31T23:30:00-05:00')), '2026-12-31');
  assert.equal(D.bogotaToday(new Date('2027-01-01T00:00:00-05:00')), '2027-01-01');
  assert.equal(D.bogotaToday(new Date('2028-02-29T12:00:00-05:00')), '2028-02-29');
  assert.equal(D.bogotaToday(new Date('x')), null);
  assert.equal(D.bogotaDateKey(Date.parse('2026-06-01T03:00:00Z')), '2026-05-31');
  assert.match(D.bogotaToday(), /^\d{4}-\d{2}-\d{2}$/);
});

test('el resultado NO depende del huso del dispositivo (mismo resultado con TZ distintos)', () => {
  const script = `
    import * as D from ${JSON.stringify(DATES_URL)};
    const out = [];
    for (let t = Date.UTC(2025, 10, 15, 0); t < Date.UTC(2025, 10, 19); t += 3600e3 * 3) out.push([D.bogotaToday(new Date(t)), D.chapterDay(new Date(t))?.index ?? null, D.chapterStatus(D.bogotaToday(new Date(t))).state]);
    for (let t = Date.UTC(2026, 10, 15, 0); t < Date.UTC(2026, 10, 19); t += 3600e3 * 3) out.push([D.bogotaToday(new Date(t)), D.chapterDay(new Date(t))?.index ?? null, D.chapterStatus(D.bogotaToday(new Date(t))).state]);
    console.log(JSON.stringify(out));`;
  const run = (TZ) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const base = run('America/Bogota');
  assert.ok(base.length > 100);
  for (const tz of ['UTC', 'Asia/Tokyo', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/Sao_Paulo', 'Europe/Lisbon']) assert.equal(run(tz), base, tz);
});

/* ── Fechas especiales ────────────────────────────────────────────────────────────────────────────────────────── */
test('fechas especiales: solo las que salen de COUPLE_START (comienzo, cada mes el día 11, aniversario)', () => {
  assert.equal(COUPLE_START, '2026-01-11T23:11:00-05:00');
  assert.deepEqual(D.specialDate('2026-01-11'), { id: 'start', label: 'Nuestro comienzo' });
  assert.equal(D.specialDate('2026-02-11').id, 'monthsary');
  assert.equal(D.specialDate('2026-02-11').months, 1);
  assert.equal(D.specialDate('2026-11-11').months, 10);
  assert.equal(D.specialDate('2027-01-11').id, 'anniversary');
  assert.equal(D.specialDate('2027-01-11').years, 1);
  assert.equal(D.specialDate('2028-01-11').years, 2);
  assert.equal(D.specialDate('2027-02-11').id, 'monthsary');
  for (const none of ['2025-12-11', '2026-01-10', '2026-01-12', '2026-03-12', '2026-11-16', 'nope']) assert.equal(D.specialDate(none), null, none);
  // No existe ninguna fecha de cumpleaños en el repositorio: no se inventa.
  assert.equal(D.specialDate('2026-06-15'), null);
});

test('fechas especiales extra (p. ej. un cumpleaños, cuando se autorice) entran sin tocar el módulo y no tocan otras fechas', () => {
  const birthday = [{ id: 'birthday', label: 'Cumpleaños de prueba', month: 7, day: 20, fromYear: 2026 }];
  assert.equal(D.specialDate('2026-07-20', birthday).id, 'birthday');
  assert.equal(D.specialDate('2027-07-20', birthday).id, 'birthday');
  assert.equal(D.specialDate('2025-07-20', birthday), null);
  assert.equal(D.specialDate('2026-07-21', birthday), null);
  assert.equal(D.specialDate('2026-07-20'), null);
});

/* ── Marcadores ───────────────────────────────────────────────────────────────────────────────────────────────── */
test('marcadores: capítulo > mensual > nueva > especial; el 17-nov-2026 NO tiene carta del capítulo', () => {
  const sources = { today: '2026-12-02', monthlyDates: ['2026-04-11', '2026-11-11'], customDates: ['2027-03-03', '2026-11-17'] };
  const m = (k) => D.dayMarker(k, sources);
  assert.deepEqual(m('2026-04-11'), { hasLetter: true, kind: 'chapter-one', kinds: ['chapter-one', 'monthly'], count: 2, locked: false, chapterIndex: 145, chapter: 1, special: 'monthsary', specialLabel: 'Nuestro mes' });
  assert.equal(m('2025-11-17').kind, 'chapter-one');
  assert.equal(m('2026-11-16').chapterIndex, 364);
  assert.deepEqual(m('2026-11-17'), { hasLetter: true, kind: 'custom', kinds: ['custom'], count: 1, locked: false, chapterIndex: 0, chapter: 2 }); // del segundo capítulo, pero sin su texto cargado solo existe la carta nueva
  assert.deepEqual(m('2026-11-18'), { hasLetter: false, kind: null, kinds: [], count: 0, locked: false, chapterIndex: 1, chapter: 2 });
  assert.deepEqual(m('2027-03-03'), { hasLetter: true, kind: 'custom', kinds: ['custom'], count: 1, locked: true, chapterIndex: 106, chapter: 2 }); // futura: bloqueada
  assert.deepEqual(m('2027-01-11'), { hasLetter: false, kind: 'special', kinds: ['special'], count: 0, locked: false, chapterIndex: 55, chapter: 2, special: 'anniversary', specialLabel: 'Nuestro aniversario' });
  assert.equal(D.dayMarker('2025-11-16', sources).hasLetter, false);
});

test('marcadores: los días futuros del capítulo quedan bloqueados mientras no llegan (regla del calendario antiguo)', () => {
  const sources = { today: '2026-03-27' };
  assert.equal(D.dayMarker('2026-03-27', sources).locked, false);
  assert.equal(D.dayMarker('2026-03-28', sources).locked, true);
  assert.equal(D.dayMarker('2026-03-28', sources).hasLetter, true);
});

/* ── Rejilla ──────────────────────────────────────────────────────────────────────────────────────────────────── */
const flat = (g) => g.weeks.flat();

test('rejilla: 7 columnas iguales, semana desde el lunes, 6 filas fijas y días de relleno marcados', () => {
  const g = D.monthGrid('2025-11', { today: '2026-12-02' });
  assert.equal(g.label, 'Noviembre 2025');
  assert.equal(g.weeks.length, 6);
  for (const w of g.weeks) { assert.equal(w.length, 7); w.forEach((c, i) => assert.equal(c.weekday, i)); }
  assert.deepEqual(g.weekdays.map((d) => d.short), ['L', 'M', 'M', 'J', 'V', 'S', 'D']);
  // 1-nov-2025 es sábado: cinco celdas de relleno antes.
  assert.deepEqual(g.weeks[0].map((c) => c.inMonth), [false, false, false, false, false, true, true]);
  assert.equal(g.weeks[0][5].dateKey, '2025-11-01');
  assert.equal(flat(g).filter((c) => c.inMonth).length, 30);
  assert.equal(g.weeks[0][0].dateKey, '2025-10-27');
  assert.equal(flat(g).at(-1).dateKey, '2025-12-07');
  // El capítulo empieza el 17: nada antes tiene carta.
  assert.equal(g.weeks[0][5].marker.hasLetter, false);
  assert.equal(flat(g).find((c) => c.dateKey === '2025-11-17').marker.kind, 'chapter-one');
  assert.equal(flat(g).filter((c) => c.inMonth && c.marker.hasLetter).length, 14); // 17..30
});

test('rejilla de noviembre de 2026: el 16 es la última carta del capítulo y el 17 ya no', () => {
  const g = D.monthGrid('2026-11', { today: '2026-12-02', selected: '2026-11-16' });
  const cell = (k) => flat(g).find((c) => c.dateKey === k);
  assert.equal(cell('2026-11-16').marker.chapterIndex, 364);
  assert.equal(cell('2026-11-16').isSelected, true);
  assert.equal(cell('2026-11-17').marker.hasLetter, false);
  assert.equal(cell('2026-11-17').marker.kind, null);
  assert.equal(cell('2026-11-30').marker.hasLetter, false);
  assert.equal(g.hasLetters, true);
});

test('rejilla: día actual, meses posteriores sin cartas y navegación mes/año sin límite', () => {
  const g = D.monthGrid('2026-12', { today: '2026-12-02' });
  assert.equal(g.isCurrentMonth, true);
  assert.equal(flat(g).filter((c) => c.isToday).length, 1);
  assert.equal(flat(g).find((c) => c.isToday).dateKey, '2026-12-02');
  assert.equal(g.hasLetters, false);
  assert.equal(D.monthGrid('2030-05', { today: '2026-12-02' }).hasLetters, false);
  assert.equal(D.monthGrid('2030-05', { today: '2026-12-02' }).isCurrentMonth, false);
  // sin límites: cualquier mes y año hacia atrás o adelante
  assert.equal(D.shiftMonth('2026-12', 1), '2027-01');
  assert.equal(D.shiftMonth('2026-01', -1), '2025-12');
  assert.equal(D.shiftMonth('2026-05', 600), '2076-05');
  assert.equal(D.shiftMonth('2026-05', -1200), '1926-05');
  assert.equal(D.shiftMonth(D.shiftMonth('2026-05', 37), -37), '2026-05');
  assert.equal(D.shiftYear('2026-11', 1), '2027-11');
  assert.equal(D.shiftYear('2026-11', -3), '2023-11');
  assert.equal(g.previousMonth, '2026-11');
  assert.equal(g.nextMonth, '2027-01');
  assert.equal(g.previousYear, '2025-12');
  assert.equal(g.nextYear, '2027-12');
  for (const mk of ['1900-01', '2100-02', '2999-12', '0001-01', '9999-12']) assert.equal(D.monthGrid(mk).weeks.length, 6, mk);
  assert.equal(D.shiftMonth('0001-01', -1), '0001-01'); // límite técnico de la clave
  assert.equal(D.shiftMonth('9999-12', 1), '9999-12');
  assert.equal(D.shiftMonth('nope', 1), null);
  assert.equal(D.monthGrid('nope'), null);
});

test('rejilla: febrero bisiesto y semanas mínimas', () => {
  const leap = D.monthGrid('2028-02', { fixedWeeks: false });
  assert.equal(flat(leap).filter((c) => c.inMonth).length, 29);
  assert.equal(D.monthGrid('2027-02', { fixedWeeks: false }).weeks.length, 4); // 1-feb-2027 es lunes y tiene 28 días
  assert.equal(D.monthGrid('2026-03', { fixedWeeks: false }).weeks.length, 6); // 1-mar-2026 domingo → 6 filas
  assert.equal(D.monthGrid('2026-05', { fixedWeeks: false }).weeks.length, 5); // 1-may-2026 viernes + 31 días = 35 celdas
  assert.equal(flat(D.monthGrid('2100-02')).filter((c) => c.inMonth).length, 28); // 2100 no es bisiesto
  assert.equal(D.monthBounds('2028-02').last, '2028-02-29');
  assert.equal(D.monthLabel('2026-01'), 'Enero 2026');
  assert.equal(D.monthKeyOf('2026-11-16'), '2026-11');
});

test('rejilla: las fechas especiales aparecen diferenciadas (11 de cada mes, aniversario)', () => {
  const g = D.monthGrid('2027-01', { today: '2026-12-02' });
  const cell = flat(g).find((c) => c.dateKey === '2027-01-11');
  assert.equal(cell.marker.special, 'anniversary');
  assert.equal(cell.marker.kind, 'special');
  assert.equal(cell.marker.hasLetter, false);
  assert.equal(flat(D.monthGrid('2026-09')).find((c) => c.dateKey === '2026-09-11').marker.special, 'monthsary');
});

/* ── Formato y enlaces ───────────────────────────────────────────────────────────────────────────────────────── */
test('formatDateKey en español', () => {
  assert.equal(D.formatDateKey('2025-11-17'), '17 de noviembre de 2025');
  assert.equal(D.formatDateKey('2025-11-17', 'full'), 'lunes, 17 de noviembre de 2025');
  assert.equal(D.formatDateKey('2026-11-16', 'short'), '16 nov 2026');
  assert.equal(D.formatDateKey('2026-03-07', 'numeric'), '07/03/2026');
  assert.equal(D.formatDateKey('2026-02-30'), '');
});

test('enlaces de notificaciones: calendarDay es el ÍNDICE 0–364 (como lo envía server.js) y nunca se recorta', () => {
  assert.equal(D.resolveCalendarDayParam('0'), '2025-11-17');
  assert.equal(D.resolveCalendarDayParam(0), '2025-11-17');
  assert.equal(D.resolveCalendarDayParam('130'), '2026-03-27');
  assert.equal(D.resolveCalendarDayParam(' 364 '), '2026-11-16');
  assert.equal(D.resolveCalendarDayParam('365'), null);
  assert.equal(D.resolveCalendarDayParam('999'), null);
  for (const bad of ['', '  ', '-1', '1e2', '12.5', 'abc', '0x10', null, undefined, true, [], {}, NaN, 1.5, -1, 365]) {
    assert.equal(D.resolveCalendarDayParam(bad), null, JSON.stringify(bad));
  }
  assert.equal(D.resolveCalendarDayParam('2026-03-27'), '2026-03-27'); // extensión: una fecha concreta
  assert.equal(D.resolveCalendarDayParam('2026-02-30'), null);
  assert.equal(D.calendarDayParamFor('2026-03-27'), 130);
  assert.equal(D.calendarDayParamFor('2026-11-17'), null);
});

test('el módulo es puro: no toca DOM, red ni almacenamiento', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(fileURLToPath(DATES_URL), 'utf8');
  for (const forbidden of ['document.', 'window.', 'localStorage', 'fetch(', 'XMLHttpRequest', 'innerHTML']) assert.ok(!src.includes(forbidden), forbidden);
});
