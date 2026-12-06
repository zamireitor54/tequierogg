// «Nuestro tiempo juntos»: el modelo de app/world/time-model.js reutiliza el cálculo de Inicio (togetherDiff / togetherSummary) con la fecha
// de inicio de app/config.js, sin cambiarla ni deducirla. Uso:  node --test tests/unit/world-time.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COUPLE_START } from '../../app/config.js';
import { togetherDiff, togetherSummary, togetherHeadline } from '../../app/utils/time.js';
import { startKeyOf, timeParts, partsText, partSeparator, elapsedTotals, timeSnapshot, msUntilNextDay, upcomingLine, daysLeftLabel } from '../../app/world/time-model.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const at = (iso) => new Date(iso);

// Instantes de referencia: antes del inicio, el inicio exacto, bordes de minuto/día/mes/año, fin de mes, y varios años después.
const REFERENCE = [
  '2026-01-11T23:10:59-05:00', '2026-01-11T23:11:00-05:00', '2026-01-11T23:11:59-05:00', '2026-01-12T23:10:59-05:00', '2026-01-12T23:11:00-05:00',
  '2026-02-10T23:10:59-05:00', '2026-02-11T23:11:00-05:00', '2026-02-28T12:00:00-05:00', '2026-03-11T23:10:59-05:00', '2026-03-11T23:11:00-05:00',
  '2026-04-30T08:00:00-05:00', '2026-12-03T15:30:00-05:00', '2026-12-11T23:11:00-05:00', '2027-01-11T23:10:59-05:00', '2027-01-11T23:11:00-05:00',
  '2027-02-11T00:00:00-05:00', '2028-02-29T12:00:00-05:00', '2029-01-11T23:11:00-05:00', '2031-07-04T04:05:06-05:00', '2036-01-11T23:11:00-05:00',
];

test('la fecha de inicio es la de siempre y las vistas de «mundo» no definen ninguna propia', () => {
  assert.equal(COUPLE_START, '2026-01-11T23:11:00-05:00', 'COUPLE_START no se cambia sin autorización');
  assert.equal(startKeyOf(), '2026-01-11', 'el día civil de inicio (Bogotá) es el 11 de enero de 2026');
  for (const file of fs.readdirSync(path.join(ROOT, 'app', 'world')).filter((f) => f.endsWith('.js'))) {
    const code = fs.readFileSync(path.join(ROOT, 'app', 'world', file), 'utf8');
    assert.ok(!/20\d\d-\d\d-\d\dT\d\d:\d\d/.test(code), `${file}: no debe llevar una fecha de inicio escrita a mano`);
    assert.ok(!/(const|let|var)\s+\w*START\w*\s*=\s*['"`]/.test(code), `${file}: no debe declarar su propia fecha de inicio`);
  }
  const home = fs.readFileSync(path.join(ROOT, 'app', 'home', 'home.js'), 'utf8');
  assert.ok(/togetherSummary\(togetherDiff\(COUPLE_START, new Date\(\)\)\)/.test(home), 'Inicio calcula con COUPLE_START y togetherDiff (la misma fuente que «mundo»)');
});

test('IGUALDAD CON INICIO: para la misma fecha de referencia el resumen, el titular y el diff son los mismos', () => {
  for (const iso of REFERENCE) {
    const now = at(iso);
    const home = togetherSummary(togetherDiff(COUPLE_START, now));        // lo que pinta Inicio (#home-time-sub)
    const snap = timeSnapshot(now);
    assert.equal(snap.summary, home, `${iso}: resumen`);
    assert.equal(partsText(timeParts(snap.diff)), home, `${iso}: las partes tipográficas se leen igual que el resumen de Inicio`);
    assert.equal(snap.headline, togetherHeadline(togetherDiff(COUPLE_START, now)), `${iso}: titular`);
    assert.deepEqual(snap.diff, togetherDiff(COUPLE_START, now), `${iso}: diff`);
  }
});

test('antes del inicio: «Muy pronto», sin partes, sin totales y sin aniversarios', () => {
  const snap = timeSnapshot(at('2026-01-11T23:10:59-05:00'));
  assert.equal(snap.started, false);
  assert.deepEqual(snap.parts, []);
  assert.equal(partsText(snap.parts), 'Muy pronto');
  assert.equal(snap.summary, 'Muy pronto');
  assert.equal(snap.totals, null);
  assert.deepEqual(snap.upcoming, []);
});

test('partes: años y meses solo si no son cero, los días siempre que no haya otra cosa; separadores como Inicio', () => {
  assert.deepEqual(timeParts({ years: 0, months: 0, days: 0 }), [{ key: 'days', n: 0, unit: 'días' }]);
  assert.deepEqual(timeParts({ years: 0, months: 1, days: 0 }), [{ key: 'months', n: 1, unit: 'mes' }]);
  assert.deepEqual(timeParts({ years: 1, months: 1, days: 1 }).map((p) => p.unit), ['año', 'mes', 'día']);
  assert.equal(partsText(timeParts({ years: 1, months: 2, days: 3 })), '1 año, 2 meses y 3 días');
  assert.equal(partsText(timeParts({ years: 0, months: 10, days: 21 })), '10 meses y 21 días');
  assert.equal(partsText(timeParts({ years: 2, months: 0, days: 0 })), '2 años');
  assert.equal(partSeparator(0, 3), ', ');
  assert.equal(partSeparator(1, 3), ' y ');
  assert.equal(partSeparator(0, 2), ' y ');
});

test('hoy (3-dic-2026, Bogotá) el contador marca 10 meses y varios días', () => {
  const snap = timeSnapshot(at('2026-12-03T15:30:00-05:00'));
  assert.equal(snap.diff.years, 0);
  assert.equal(snap.diff.months, 10);
  assert.equal(snap.sinceLabel, '11 de enero de 2026');
  assert.match(snap.headline, /noviecitos hace 10 meses/);
  assert.equal(snap.upcoming[0].dateKey, '2026-12-11');
});

test('totales transcurridos: días, horas y minutos completos', () => {
  assert.equal(elapsedTotals(at('2026-01-11T23:10:59-05:00')), null);
  assert.deepEqual(elapsedTotals(at('2026-01-11T23:11:00-05:00')), { days: 0, hours: 0, minutes: 0 });
  assert.deepEqual(elapsedTotals(at('2026-01-12T23:11:00-05:00')), { days: 1, hours: 24, minutes: 1440 });
  assert.deepEqual(elapsedTotals(at('2026-01-12T22:11:59-05:00')), { days: 0, hours: 23, minutes: 1380 });
  assert.deepEqual(elapsedTotals(at('2027-01-11T23:11:00-05:00')), { days: 365, hours: 8760, minutes: 525600 });
});

test('msUntilNextDay: hasta la próxima «hora de inicio» (acotado), nunca un intervalo', () => {
  assert.equal(msUntilNextDay(at('2026-01-11T23:11:00-05:00'), COUPLE_START, Infinity), 86400000);
  assert.equal(msUntilNextDay(at('2026-01-12T22:11:00-05:00'), COUPLE_START, Infinity), 3600000, 'a las 22:11 falta 1 h para las 23:11');
  assert.equal(msUntilNextDay(at('2026-12-03T15:30:00-05:00'), COUPLE_START), 6 * 3600000, 'por defecto se acota a 6 h para releer el reloj');
  assert.equal(msUntilNextDay(at('2026-01-11T23:10:59-05:00'), COUPLE_START, Infinity), 1000, 'antes del inicio espera al inicio (mínimo 1 s)');
  assert.ok(msUntilNextDay(new Date('nope')) > 0);
});

test('textos de «próximo»', () => {
  assert.equal(daysLeftLabel(0), 'Hoy');
  assert.equal(daysLeftLabel(1), 'Mañana');
  assert.equal(daysLeftLabel(8), 'En 8 días');
  assert.equal(upcomingLine({ label: 'Nuestros 11 meses', daysLeft: 8, isToday: false }), 'Próximo: nuestros 11 meses · en 8 días');
  assert.equal(upcomingLine({ label: 'Nuestros 11 meses', daysLeft: 1, isToday: false }), 'Próximo: nuestros 11 meses · mañana');
  assert.equal(upcomingLine({ label: 'Nuestro primer aniversario', daysLeft: 0, isToday: true }), 'Hoy: nuestro primer aniversario');
  assert.equal(upcomingLine(undefined), '');
});
