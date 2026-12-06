// PARIDAD de fechas: app/letters/dates.js frente a lo que usa el backend (server/services/) e Inicio (services/letters.js).
// Cero divergencias en la matriz de fechas. El backend se prueba importando sus módulos puros: server.js no se arranca nunca.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as D from '../../app/letters/dates.js';
import { lettersStatus, calendarDaysBetween } from '../../app/services/letters.js';

const require = createRequire(import.meta.url);
const lib = require('../../server/services/calendar-day.js');
const { createNotifier } = require('../../server/services/notifications.js');
const { loadDailyMessages } = require('../../server/repositories/messages.js');
const backend = { getCalendarDayNumber: (date) => lib.getCalendarDayNumber(date, lib.TIMEZONE) };

/** Instantes de la matriz: cada hora (y los bordes exactos de la medianoche de Bogotá y de UTC) entre dos fechas civiles. */
function* instants(fromKey, toKey) {
  const [fy, fm, fd] = fromKey.split('-').map(Number);
  const [ty, tm, td] = toKey.split('-').map(Number);
  for (let t = Date.UTC(fy, fm - 1, fd, 0); t <= Date.UTC(ty, tm - 1, td, 23); t += 3600e3) yield t;
}
const EDGES = [];
for (const k of ['2025-11-16', '2025-11-17', '2026-11-16', '2026-11-17', '2027-01-01', '2028-02-29', '2028-03-01', '2027-03-01']) {
  const [y, m, d] = k.split('-').map(Number);
  for (const dt of [Date.UTC(y, m - 1, d, 4, 59, 59, 999), Date.UTC(y, m - 1, d, 5, 0, 0), Date.UTC(y, m - 1, d, 0, 0, 0), Date.UTC(y, m - 1, d, 23, 59, 59, 999)]) EDGES.push(dt);
}

test('convención del enlace: el servidor envía calendarDay = ÍNDICE 0-based del mensaje (dailyMessages[dayNum]), no 1–365', async () => {
  assert.equal(lib.TIMEZONE, D.TIME_ZONE);
  const config = { timezone: lib.TIMEZONE, siteUrl: 'https://sitio.test', assetUrl: 'https://sitio.test', vapid: {} };
  const notifier = createNotifier({ config, subscriptions: null, loadDailyMessages, webPush: null });
  const messages = await loadDailyMessages();
  for (const index of [0, 5, 364]) {
    const payload = await notifier.buildPayload(index);
    assert.equal(payload.data.url, `https://sitio.test/?calendarDay=${index}&openCalendar=1`);
    assert.equal(payload.title, `Mensajito del dia ${index + 1}`); // el título humano suma 1: el parámetro NO
    // El cuerpo es el texto del día sin su prefijo «Día N:».
    assert.ok(payload.body.length > 0 && messages[index].includes(payload.body.split('\n')[0]), `índice ${index}: cuerpo`);
    assert.doesNotMatch(payload.body, /^Día\s+\d+:/i);
    assert.equal(D.chapterDay(D.resolveCalendarDayParam(String(index))).index, index);
  }
});

test('paridad con el backend: mismo día, mismo estado y mismo «¿se envía?» en cada hora del capítulo y de sus bordes (Bogotá vs UTC)', () => {
  let checked = 0;
  const all = [...instants('2025-11-10', '2026-11-25'), ...instants('2027-12-26', '2028-03-05'), ...EDGES];
  for (const t of all) {
    const date = new Date(t);
    const idx = backend.getCalendarDayNumber(date);                    // lo que usa el servidor (America/Bogota)
    const key = D.bogotaToday(date);
    const day = D.chapterDay(key);
    const label = `${date.toISOString()} → ${key}`;
    assert.equal(D.chapterDay(date)?.index ?? null, day?.index ?? null, `${label}: chapterDay(Date) ≠ chapterDay(clave)`);
    assert.equal(lib.isSendableDay(idx), day !== null, `${label}: ¿día de capítulo?`);
    if (day) assert.equal(day.index, idx, `${label}: índice`);
    assert.equal(D.chapterState(key), lib.calendarState({ year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)), day: Number(key.slice(8)) }), `${label}: estado`);
    assert.equal(D.daysBetween(D.CHAPTER_ONE.start, key), idx, `${label}: aritmética de días (sin recortar)`);
    assert.equal(lettersStatus(date, undefined, 'bogota').state, D.chapterState(key), `${label}: Inicio (zona Bogotá)`);
    checked++;
  }
  assert.ok(checked > 9000, `matriz demasiado pequeña (${checked})`);
});

test('paridad en los bordes que importan: 16-nov-2025, 17-nov-2025, 16-nov-2026, 17-nov-2026, bisiesto y cambio de año', () => {
  const at = (iso) => new Date(iso);
  const cases = [
    ['2025-11-16T12:00:00-05:00', -1, null, 'upcoming'],
    ['2025-11-17T00:00:00-05:00', 0, 0, 'daily'],
    ['2026-11-16T23:59:59-05:00', 364, 364, 'daily'],
    ['2026-11-17T00:00:00-05:00', 365, null, 'archive'],
    ['2026-11-17T03:00:00Z', 364, 364, 'daily'],       // en UTC ya es 17, en Bogotá todavía 16: el servidor aún envía el mensaje 365
    ['2026-11-17T05:00:00Z', 365, null, 'archive'],
    ['2027-01-01T00:00:00-05:00', 410, null, 'archive'],
    ['2028-02-29T12:00:00-05:00', 834, null, 'archive'],
  ];
  for (const [iso, backendIndex, siteIndex, state] of cases) {
    const date = at(iso);
    assert.equal(backend.getCalendarDayNumber(date), backendIndex, `${iso}: servidor`);
    assert.equal(D.chapterDay(date)?.index ?? null, siteIndex, `${iso}: sitio`);
    assert.equal(D.chapterState(D.bogotaToday(date)), state, `${iso}: estado`);
  }
});

test('ida y vuelta del enlace: lo que el servidor envía (índice N) abre en el sitio la fecha que el servidor usó para ese mensaje', () => {
  for (let index = 0; index < 365; index++) {
    // El servidor envía a las 6:00 de Bogotá del día D el mensaje D − inicio = index.
    const sentAt = new Date(`${D.addDays(D.CHAPTER_ONE.start, index)}T06:00:00-05:00`);
    assert.equal(backend.getCalendarDayNumber(sentAt), index);
    const dateKey = D.resolveCalendarDayParam(String(backend.getCalendarDayNumber(sentAt)));
    assert.equal(dateKey, D.bogotaToday(sentAt), `índice ${index}`);
    assert.equal(D.chapterDay(dateKey).index, index);
  }
  // El servidor nunca envía fuera del capítulo (isSendableDay) y el sitio tampoco abre un día inexistente.
  assert.equal(D.resolveCalendarDayParam(String(backend.getCalendarDayNumber(new Date('2026-11-17T12:00:00-05:00')))), null);
});

test('Inicio (services/letters.js) delega en el módulo nuevo sin cambiar su comportamiento ni sus exportaciones', () => {
  const s = (d) => lettersStatus(d);
  assert.deepEqual(s(new Date(2025, 10, 16)), { state: 'upcoming', dayIndex: null, chapter: 1 });
  assert.deepEqual(s(new Date(2025, 10, 17, 9, 0)), { state: 'daily', dayIndex: 0, chapter: 1 });
  assert.deepEqual(s(new Date(2026, 10, 16, 23, 59)), { state: 'daily', dayIndex: 364, chapter: 1 });
  assert.deepEqual(s(new Date(2026, 10, 17)), { state: 'archive', dayIndex: null, chapter: 1 });
  assert.equal(calendarDaysBetween(new Date(2026, 2, 7), new Date(2026, 2, 9)), 2);
  assert.equal(calendarDaysBetween(new Date(2026, 9, 31), new Date(2026, 10, 2)), 2);
  // Con un capítulo propio (formato de config) sigue funcionando.
  assert.deepEqual(lettersStatus(new Date(2026, 0, 3), { start: [2026, 0, 1], days: 5 }), { state: 'daily', dayIndex: 2, chapter: 1 });
});
