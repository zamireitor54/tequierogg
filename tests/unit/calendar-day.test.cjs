'use strict';
// Pruebas del cálculo de día del calendario del backend (módulo puro; no se ejecuta server.js ni se envía nada).
const test = require('node:test');
const assert = require('node:assert/strict');
const { calendarDayIndex, calendarState, isSendableDay, clampForManualSend } = require('../../server/services/calendar-day.js');

const d = (year, month, day) => ({ year, month, day });

test('antes del inicio el índice es negativo y el estado es "upcoming"', () => {
  assert.equal(calendarDayIndex(d(2025, 11, 16)), -1);
  assert.equal(calendarState(d(2025, 11, 16)), 'upcoming');
  assert.equal(isSendableDay(-1), false);
});

test('el 17-nov-2025 es el día 0 (primer mensaje)', () => {
  assert.equal(calendarDayIndex(d(2025, 11, 17)), 0);
  assert.equal(calendarState(d(2025, 11, 17)), 'daily');
  assert.equal(isSendableDay(0), true);
});

test('el 16-nov-2026 es el día 364 (último mensaje, todavía enviable)', () => {
  assert.equal(calendarDayIndex(d(2026, 11, 16)), 364);
  assert.equal(calendarState(d(2026, 11, 16)), 'daily');
  assert.equal(isSendableDay(364), true);
});

test('REGRESIÓN: desde el 17-nov-2026 NO se reenvía el último mensaje (antes se recortaba a 364)', () => {
  assert.equal(calendarDayIndex(d(2026, 11, 17)), 365);
  assert.equal(calendarState(d(2026, 11, 17)), 'archive');
  assert.equal(isSendableDay(calendarDayIndex(d(2026, 11, 17))), false);
  // Hoy (1-dic-2026) y cualquier fecha posterior también quedan fuera
  assert.equal(isSendableDay(calendarDayIndex(d(2026, 12, 1))), false);
  assert.equal(isSendableDay(calendarDayIndex(d(2027, 6, 1))), false);
  assert.equal(calendarState(d(2027, 6, 1)), 'archive');
});

test('los envíos manuales/de prueba se recortan al rango válido', () => {
  assert.equal(clampForManualSend(-5), 0);
  assert.equal(clampForManualSend(120), 120);
  assert.equal(clampForManualSend(380), 364);
});

test('índices no enteros o inválidos nunca son enviables', () => {
  assert.equal(isSendableDay(NaN), false);
  assert.equal(isSendableDay(1.5), false);
  assert.equal(isSendableDay(undefined), false);
});

test('el año bisiesto no desplaza el cálculo (29-feb-2028 es el día 834)', () => {
  assert.equal(calendarDayIndex(d(2028, 2, 29)), 834);
});
