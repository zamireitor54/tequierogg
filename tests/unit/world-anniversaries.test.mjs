// Próximos mesversarios y aniversarios (app/world/time-model.js): fin de mes, días 29–31, años bisiestos, zona America/Bogota, comparación
// día por día con `specialDate` de Cartas (misma regla) y una búsqueda por fuerza bruta independiente. Uso:  node --test tests/unit/world-anniversaries.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { COUPLE_START } from '../../app/config.js';
import { addDays, daysBetween, specialDate, isDateKey } from '../../app/letters/dates.js';
import { startKeyOf, monthsaryDateKey, upcomingAnniversaries, anniversaryLabel, timeSnapshot, photosOnSpecialDates, cycleProgress } from '../../app/world/time-model.js';

const START = startKeyOf(COUPLE_START);   // '2026-01-11'

test('mesversario n: el mismo día del mes, o el último si ese día no existe (31, 30, 29 y bisiestos)', () => {
  assert.equal(monthsaryDateKey('2026-01-11', 0), '2026-01-11');
  assert.equal(monthsaryDateKey('2026-01-11', 1), '2026-02-11');
  assert.equal(monthsaryDateKey('2026-01-11', 12), '2027-01-11');
  assert.equal(monthsaryDateKey('2026-01-11', 35), '2028-12-11');
  // inicio el 31
  assert.equal(monthsaryDateKey('2026-01-31', 1), '2026-02-28');
  assert.equal(monthsaryDateKey('2026-01-31', 2), '2026-03-31');
  assert.equal(monthsaryDateKey('2026-01-31', 3), '2026-04-30');
  assert.equal(monthsaryDateKey('2026-01-31', 13), '2027-02-28');
  assert.equal(monthsaryDateKey('2026-01-31', 25), '2028-02-29', 'febrero de 2028 es bisiesto');
  assert.equal(monthsaryDateKey('2026-01-31', 11), '2026-12-31');
  // inicio el 30 y el 29
  assert.equal(monthsaryDateKey('2026-01-30', 1), '2026-02-28');
  assert.equal(monthsaryDateKey('2026-01-29', 1), '2026-02-28');
  assert.equal(monthsaryDateKey('2027-12-29', 2), '2028-02-29');
  assert.equal(monthsaryDateKey('2026-08-30', 6), '2027-02-28');
  // inicio un 29 de febrero
  assert.equal(monthsaryDateKey('2024-02-29', 12), '2025-02-28');
  assert.equal(monthsaryDateKey('2024-02-29', 24), '2026-02-28');
  assert.equal(monthsaryDateKey('2024-02-29', 48), '2028-02-29');
  assert.equal(monthsaryDateKey('2024-02-29', 1), '2024-03-29');
  // entradas inválidas
  assert.equal(monthsaryDateKey('2026-02-30', 1), null);
  assert.equal(monthsaryDateKey('2026-01-11', -1), null);
  assert.equal(monthsaryDateKey('2026-01-11', 1.5), null);
});

test('próximos de hoy (3-dic-2026): 11 meses (11-dic), primer aniversario (11-ene-2027), 13 meses', () => {
  const next = upcomingAnniversaries(START, '2026-12-03', { count: 3 });
  assert.deepEqual(next.map((e) => [e.n, e.kind, e.dateKey, e.daysLeft, e.label]), [
    [11, 'monthsary', '2026-12-11', 8, 'Nuestros 11 meses'],
    [12, 'anniversary', '2027-01-11', 39, 'Nuestro primer aniversario'],
    [13, 'monthsary', '2027-02-11', 70, 'Nuestros 13 meses'],
  ]);
  assert.equal(next[1].years, 1);
  assert.equal(next[0].years, null);
  assert.equal(next.every((e) => e.isToday === false), true);
});

test('el propio día cuenta como próximo (isToday) y al día siguiente ya es el del mes siguiente', () => {
  const same = upcomingAnniversaries(START, '2026-12-11', { count: 2 });
  assert.equal(same[0].dateKey, '2026-12-11');
  assert.equal(same[0].isToday, true);
  assert.equal(same[0].daysLeft, 0);
  assert.equal(same[1].dateKey, '2027-01-11');
  const after = upcomingAnniversaries(START, '2026-12-12', { count: 1 });
  assert.equal(after[0].dateKey, '2027-01-11');
  const before = upcomingAnniversaries(START, '2026-12-10', { count: 1 });
  assert.equal(before[0].dateKey, '2026-12-11');
  assert.equal(before[0].daysLeft, 1);
});

test('fin de mes: inicio el 31 → el 28 de febrero y el 30 de abril; bisiesto → 29', () => {
  assert.equal(upcomingAnniversaries('2026-01-31', '2026-02-10', { count: 1 })[0].dateKey, '2026-02-28');
  assert.equal(upcomingAnniversaries('2026-01-31', '2026-02-28', { count: 1 })[0].isToday, true);
  assert.equal(upcomingAnniversaries('2026-01-31', '2026-03-01', { count: 1 })[0].dateKey, '2026-03-31');
  assert.equal(upcomingAnniversaries('2026-01-31', '2026-04-01', { count: 1 })[0].dateKey, '2026-04-30');
  assert.equal(upcomingAnniversaries('2026-01-29', '2028-02-10', { count: 1 })[0].dateKey, '2028-02-29');
  assert.equal(upcomingAnniversaries('2026-01-29', '2027-02-10', { count: 1 })[0].dateKey, '2027-02-28');
  assert.equal(upcomingAnniversaries('2024-02-29', '2024-12-01', { count: 1 })[0].dateKey, '2024-12-29');
  // el aniversario anual de un 29-feb cae el 28 en los años comunes
  const annual = upcomingAnniversaries('2024-02-29', '2025-02-01', { count: 1 })[0];
  assert.deepEqual([annual.kind, annual.years, annual.dateKey, annual.label], ['anniversary', 1, '2025-02-28', 'Nuestro primer aniversario']);
});

test('nombres: mes, aniversario y años', () => {
  assert.equal(anniversaryLabel(1), 'Nuestro primer mes');
  assert.equal(anniversaryLabel(2), 'Nuestros 2 meses');
  assert.equal(anniversaryLabel(11), 'Nuestros 11 meses');
  assert.equal(anniversaryLabel(12), 'Nuestro primer aniversario');
  assert.equal(anniversaryLabel(24), 'Nuestro segundo aniversario');
  assert.equal(anniversaryLabel(60), 'Nuestro quinto aniversario');
  assert.equal(anniversaryLabel(72), 'Nuestros 6 años');
});

test('búsqueda por fuerza bruta: el primer próximo es SIEMPRE la menor fecha ≥ hoy (varios inicios, 3 años día a día)', () => {
  for (const start of ['2026-01-11', '2026-01-31', '2026-01-29', '2026-08-30', '2024-02-29', '2027-12-31']) {
    const series = new Set(Array.from({ length: 80 }, (_, i) => monthsaryDateKey(start, i + 1)));
    let today = start;
    for (let i = 0; i < 1100; i++, today = addDays(today, 1)) {
      let expected = today;
      while (!series.has(expected)) expected = addDays(expected, 1);
      const got = upcomingAnniversaries(start, today, { count: 3 });
      assert.equal(got.length, 3, `${start} ${today}`);
      assert.equal(got[0].dateKey, expected, `${start} hoy ${today}`);
      assert.equal(got[0].daysLeft, daysBetween(today, expected));
      assert.ok(got[0].dateKey < got[1].dateKey && got[1].dateKey < got[2].dateKey, 'orden cronológico estricto');
      assert.ok(got.every((e) => isDateKey(e.dateKey) && e.dateKey >= today));
    }
  }
});

test('MISMA REGLA QUE CARTAS: cada fecha especial de specialDate es un mesversario/aniversario/comienzo de la serie, día por día (2026–2031)', () => {
  const series = new Map([[START, 'start']]);
  for (let n = 1; n <= 80; n++) series.set(monthsaryDateKey(START, n), n % 12 === 0 ? 'anniversary' : 'monthsary');
  let day = '2026-01-01';
  let seen = 0;
  for (let i = 0; i < 6 * 366; i++, day = addDays(day, 1)) {
    const special = specialDate(day);
    assert.equal(special?.id ?? null, series.get(day) ?? null, `${day}`);
    if (special) seen += 1;
  }
  assert.ok(seen >= 6 * 12 - 12, 'hay un mesversario por mes');
  // y cada próximo que da el modelo es una fecha especial según Cartas
  let today = '2026-01-11';
  for (let i = 0; i < 1500; i++, today = addDays(today, 1)) {
    for (const e of upcomingAnniversaries(START, today, { count: 3 })) assert.ok(specialDate(e.dateKey), `${e.dateKey} debe ser fecha especial`);
  }
});

test('ZONA HORARIA: «hoy» es el de America/Bogota, no el UTC del instante', () => {
  // 11-dic-2026 03:00 UTC = 10-dic 22:00 en Bogotá: todavía falta 1 día
  const night = timeSnapshot(new Date('2026-12-11T03:00:00Z'));
  assert.equal(night.todayKey, '2026-12-10');
  assert.equal(night.upcoming[0].dateKey, '2026-12-11');
  assert.equal(night.upcoming[0].daysLeft, 1);
  assert.equal(night.upcoming[0].isToday, false);
  // 04:59 UTC = 23:59 en Bogotá (aún 10); 05:00 UTC = 00:00 del 11
  assert.equal(timeSnapshot(new Date('2026-12-11T04:59:59Z')).upcoming[0].daysLeft, 1);
  const day = timeSnapshot(new Date('2026-12-11T05:00:00Z'));
  assert.equal(day.todayKey, '2026-12-11');
  assert.equal(day.upcoming[0].isToday, true);
  // el 1-ene-2027 a las 03:00 UTC aún es 31-dic-2026 en Bogotá
  assert.equal(timeSnapshot(new Date('2027-01-01T03:00:00Z')).todayKey, '2026-12-31');
});

test('count y entradas inválidas', () => {
  assert.equal(upcomingAnniversaries(START, '2026-12-03', { count: 6 }).length, 6);
  assert.equal(upcomingAnniversaries(START, '2026-12-03', { count: 0 }).length, 0);
  assert.deepEqual(upcomingAnniversaries('nope', '2026-12-03'), []);
  assert.deepEqual(upcomingAnniversaries(START, 'nope'), []);
  // antes del inicio: el primero es el mes 1
  assert.equal(upcomingAnniversaries('2026-01-11', '2025-06-01', { count: 1 })[0].n, 1);
});

test('FOTOS en fechas especiales: solo las que coinciden con el comienzo, un mesversario o un aniversario y ya pasaron', () => {
  const today = '2026-12-03';
  const photos = [
    { id: 1, url: 'https://x/1.jpg', date: '2026-01-11' },                 // comienzo
    { id: 2, url: 'https://x/2.jpg', date: '2026-02-11T10:00:00' },        // mesversario (fecha con hora)
    { id: 3, url: 'https://x/3.jpg', date: '2026-02-12' },                 // un día cualquiera
    { id: 4, url: 'https://x/4.jpg', date: '2026-12-11' },                 // aún no llega
    { id: 5, url: 'https://x/5.jpg', date: '2027-01-11' },                 // aniversario futuro
    { id: 6, url: 'https://x/6.jpg', date: '2025-12-11' },                 // antes del inicio
    { id: 7, url: 'https://x/7.jpg', date: '2026-03-11' },                 // mesversario
    { id: 8, url: 'https://x/8.jpg', date: '' }, { id: 9, url: 'https://x/9.jpg' }, { id: 10, url: 'https://x/10.jpg', date: '2026-02-30' },
    null,
  ];
  const got = photosOnSpecialDates(photos, today);
  assert.deepEqual(got.map((g) => [g.photo.id, g.dateKey, g.kind, g.label]), [
    [7, '2026-03-11', 'monthsary', 'Nuestros 2 meses'],
    [2, '2026-02-11', 'monthsary', 'Nuestro primer mes'],
    [1, '2026-01-11', 'start', 'Nuestro comienzo'],
  ]);
  assert.equal(photosOnSpecialDates(photos, today, { limit: 2 }).length, 2);
  assert.deepEqual(photosOnSpecialDates([{ id: 1, url: 'x', date: '2026-02-12' }], today), [], 'sin coincidencias no se inventa nada');
  assert.deepEqual(photosOnSpecialDates([], today), []);
  assert.deepEqual(photosOnSpecialDates(null, today), []);
  assert.deepEqual(photosOnSpecialDates(photos, 'nope'), []);
});

test('anillo del ciclo: avance entre la fecha especial anterior (o el inicio) y la próxima', () => {
  // 3-dic-2026: ciclo del 11-nov al 11-dic (30 días); han pasado 22
  const [first] = upcomingAnniversaries(START, '2026-12-03', { count: 1 });
  const c = cycleProgress(first, START, '2026-12-03');
  assert.deepEqual([c.done, c.total], [22, 30]);
  assert.ok(Math.abs(c.fraction - 22 / 30) < 1e-9);
  // el primer ciclo parte del inicio (11-ene → 11-feb: 31 días)
  const [one] = upcomingAnniversaries(START, '2026-01-11', { count: 1 });
  assert.equal(one.isToday, false, 'el propio comienzo no es un mesversario: el primero es el de febrero');
  assert.deepEqual([one.n, one.dateKey], [1, '2026-02-11']);
  assert.deepEqual(cycleProgress(one, START, '2026-01-11'), { fraction: 0, done: 0, total: 31 });
  // el día del mesversario el anillo está lleno; el día del ciclo siguiente, vacío
  const [today] = upcomingAnniversaries(START, '2026-12-11', { count: 1 });
  assert.equal(cycleProgress(today, START, '2026-12-11').fraction, 1);
  const [after] = upcomingAnniversaries(START, '2026-12-12', { count: 1 });
  assert.equal(cycleProgress(after, START, '2026-12-12').fraction, 1 / 31);
  // nunca fuera de 0..1, ni con «hoy» antes del ciclo
  assert.equal(cycleProgress(first, START, '2025-01-01').fraction, 0);
  assert.equal(cycleProgress(null, START, '2026-12-03'), null);
  // fin de mes: inicio el 31 → ciclo del 31-ene al 28-feb (28 días)
  const [feb] = upcomingAnniversaries('2026-01-31', '2026-02-14', { count: 1 });
  assert.deepEqual([feb.dateKey, cycleProgress(feb, '2026-01-31', '2026-02-14').total], ['2026-02-28', 28]);
  assert.ok(timeSnapshot(new Date('2026-12-03T15:30:00-05:00')).cycle.fraction > 0.7);
  assert.equal(timeSnapshot(new Date('2026-01-01T00:00:00-05:00')).cycle, null, 'antes del inicio no hay ciclo');
});
