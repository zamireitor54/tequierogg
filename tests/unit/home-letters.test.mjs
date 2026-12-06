// Inicio: «Palabras para mi niña» (app/home/daily-letter.js) y calendario compacto (app/home/mini-calendar.js, parte pura).
// UNA fecha elegida manda: resolveDay decide si ese día hay carta, es el recuerdo de hoy, aún no llega o no hay palabras guardadas.
// Reglas: carta nueva autorizada > carta mensual > mensaje del primer capítulo; solo HOY sin carta muestra un recuerdo de «un día como hoy» con su
// fecha original; estable todo el día (Bogotá); nunca borradores, programadas ni cartas que aún no llegan; nada inventado ni repetido como nuevo;
// el extracto sale del texto original sin cortar palabras.
// Uso: node --test tests/unit/home-letters.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLettersContent } from '../../app/letters/content.js';
import { bogotaDateKey } from '../../app/letters/dates.js';
import { readSources } from '../../tools/verify-letters.mjs';
import { pickDailyLetter, resolveDay, excerptFor, cardModelOf, MEMORY_CHIP, TODAY_CHIP, CARD_LABEL, READ_CTA, MEMORY_NOTE, BACK_TO_TODAY } from '../../app/home/daily-letter.js';
import { NO_LETTER_TEXT } from '../../app/letters/dates.js';
import { buildMiniView, moveFocus, shiftKeepingDay, stepSelected, dayLabel } from '../../app/home/mini-calendar.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = await readSources(ROOT);

async function ready(today = '2026-12-03') {
  const c = createLettersContent({ loadMessages: async () => src.mod, loadMonthly: async () => src.monthly, today: () => today });
  const r = await c.load();
  assert.equal(r.ok, true);
  return c;
}

const newLetter = (over = {}) => ({ id: 'new-1', collection: 'new-letters', title: 'Hoy quise escribirte', text: 'Hola.', body: 'Hola, mi niña.', dateKey: '2026-12-03', order: 0, number: 1, ...over });

/* ── Selección ───────────────────────────────────────────────────────────────────────────────── */

test('durante el primer capítulo: el mensaje de ese mismo día (no un recuerdo)', async () => {
  const c = await ready('2026-03-01');
  const p = pickDailyLetter(c, '2026-03-01');
  assert.equal(p.source, 'chapter');
  assert.equal(p.isMemory, false);
  assert.equal(p.letter.dateKey, '2026-03-01');
});

test('el día 11 hay carta mensual y gana al mensaje del capítulo de ese día', async () => {
  const c = await ready('2026-04-11');
  const p = pickDailyLetter(c, '2026-04-11');
  assert.equal(p.source, 'monthly');
  assert.equal(p.letter.collection, 'months');
  assert.equal(p.letter.dateKey, '2026-04-11');
  assert.ok(c.forDate('2026-04-11').some((l) => l.collection === 'chapter-one'), 'ese día también existe el mensaje del capítulo');
});

test('una carta nueva publicada para hoy gana a todo lo demás; borradores y programadas no cuentan', async () => {
  const c = await ready('2026-04-11');
  c.setCustomLetters([newLetter({ dateKey: '2026-04-11' })]);
  assert.equal(pickDailyLetter(c, '2026-04-11').source, 'new');
  c.setCustomLetters([newLetter({ dateKey: '2026-04-11', isDraft: true })]);
  assert.equal(pickDailyLetter(c, '2026-04-11').source, 'monthly', 'un borrador nunca se muestra');
  c.setCustomLetters([newLetter({ dateKey: '2026-04-11', isScheduled: true })]);
  assert.equal(pickDailyLetter(c, '2026-04-11').source, 'monthly', 'una programada tampoco');
});

test('fuera del capítulo y sin carta de hoy: «un día como hoy» de hace un año, con SU fecha original', async () => {
  const c = await ready('2026-12-03');
  const p = pickDailyLetter(c, '2026-12-03');
  assert.equal(p.source, 'memory');
  assert.equal(p.isMemory, true);
  assert.equal(p.letter.dateKey, '2025-12-03', 'misma fecha, un año antes: jamás se presenta como escrita hoy');
  assert.equal(p.letter.collection, 'chapter-one');
  const model = cardModelOf(resolveDay(c, '2026-12-03', '2026-12-03'));
  assert.equal(model.chip, MEMORY_CHIP);
  assert.equal(model.date, '3 de diciembre de 2025');
  assert.equal(model.label, CARD_LABEL);
  assert.equal(model.cta, READ_CTA);
  assert.equal(model.note, MEMORY_NOTE);
  assert.deepEqual(model.goto.dateKey, '2025-12-03', 'se puede ir a la fecha original del recuerdo');
});

test('cada día del año cae en una carta real del capítulo y la elección es estable (mismo día → misma carta)', async () => {
  const c = await ready('2027-06-20');
  for (const day of ['2026-11-20', '2026-12-31', '2027-01-15', '2027-02-28', '2027-06-20', '2027-11-17']) {
    const a = pickDailyLetter(c, day);
    const b = pickDailyLetter(c, day);
    assert.ok(a?.letter, `${day}: hay carta`);
    assert.equal(a.letter.id, b.letter.id, `${day}: estable`);
    assert.ok(a.letter.dateKey <= day, `${day}: nunca una carta que aún no llega`);
  }
  // 29 de febrero: no existe en el capítulo; se elige una del primer capítulo por la fecha, siempre la misma.
  const leap = pickDailyLetter(await ready('2028-02-29'), '2028-02-29');
  assert.equal(leap.source, 'memory');
  assert.equal(leap.letter.collection, 'chapter-one');
  assert.equal(leap.letter.id, pickDailyLetter(await ready('2028-02-29'), '2028-02-29').letter.id);
});

test('cambia a la medianoche de Bogotá (no a la del dispositivo)', async () => {
  const c = await ready('2026-12-03');
  const before = new Date('2026-12-04T04:59:00Z'); // 23:59 del 3 en Bogotá
  const after = new Date('2026-12-04T05:01:00Z');  // 00:01 del 4 en Bogotá
  assert.equal(bogotaDateKey(before), '2026-12-03');
  assert.equal(bogotaDateKey(after), '2026-12-04');
  assert.notEqual(pickDailyLetter(c, bogotaDateKey(before)).letter.id, pickDailyLetter(c, bogotaDateKey(after)).letter.id);
});

test('sin contenido o con una fecha inválida no hay carta (la tarjeta usa su texto honesto)', async () => {
  assert.equal(pickDailyLetter(null, '2026-12-03'), null);
  assert.equal(pickDailyLetter(await ready(), 'mañana'), null);
  const empty = createLettersContent({ loadMessages: async () => ({}), loadMonthly: async () => ({}), today: () => '2026-12-03' });
  await empty.load();
  assert.equal(pickDailyLetter(empty, '2026-12-03'), null);
});

/* ── Extracto ────────────────────────────────────────────────────────────────────────────────── */

test('una carta corta se muestra completa y sin marca de recorte', () => {
  const r = excerptFor('Eres lo mejor que me ha pasado.\n\nTe quiero.');
  assert.deepEqual(r.paragraphs, ['Eres lo mejor que me ha pasado.', 'Te quiero.']);
  assert.equal(r.truncated, false);
  assert.equal(r.partial, false);
});

test('una carta larga se enseña por párrafos completos', () => {
  const p = (n) => `${'palabra '.repeat(n).trim()}.`;
  const body = [p(20), p(20), p(40), p(40)].join('\n\n');
  const r = excerptFor(body, { maxChars: 330 });
  assert.equal(r.truncated, true);
  assert.equal(r.partial, false);
  assert.deepEqual(r.paragraphs, [p(20), p(20)]);
});

test('si el primer párrafo es largo se toman sus primeras frases completas, sin cortar palabras', () => {
  const body = 'Primera frase corta. Segunda frase un poco más larga que la anterior. Tercera frase que ya no cabe porque el límite es pequeño.';
  const r = excerptFor(body, { maxChars: 80 });
  assert.equal(r.truncated, true);
  assert.equal(r.partial, true);
  assert.equal(r.paragraphs.length, 1);
  assert.ok(body.startsWith(r.paragraphs[0]), 'es un prefijo literal del texto original');
  assert.match(r.paragraphs[0], /[.!?]$/);
});

test('si ni la primera frase cabe, corta en el último espacio con «…» (nunca a mitad de palabra)', () => {
  const body = 'Esta es una única frase larguísima sin puntos intermedios que sigue y sigue hasta que supera con creces el límite del extracto de la tarjeta';
  const r = excerptFor(body, { maxChars: 60 });
  assert.equal(r.truncated, true);
  const out = r.paragraphs[0];
  assert.ok(out.endsWith('…'));
  const base = out.slice(0, -1);
  assert.ok(body.startsWith(base));
  assert.ok(/\s/.test(body[base.length]), 'el corte cae justo antes de un espacio: no parte una palabra');
});

test('con los textos reales: el extracto es siempre texto original (prefijo de párrafos o frases) y nunca vacío', async () => {
  const c = await ready('2026-12-03');
  for (const l of c.letters().filter((x) => x.collection === 'chapter-one' || x.collection === 'months')) {
    const { paragraphs } = excerptFor(l.body, { maxChars: 320 });
    assert.ok(paragraphs.length >= 1, `${l.id}: algo que leer`);
    const flat = l.body.replace(/\s+/g, ' ');
    for (const para of paragraphs) assert.ok(flat.includes(para.replace(/…$/, '').replace(/\s+/g, ' ')), `${l.id}: el extracto es texto original (salvo saltos de línea)`);
  }
});

/* ── Calendario compacto (modelo puro) ───────────────────────────────────────────────────────── */

const has = (...days) => (key) => days.includes(key);

test('vista de mes: 6 filas fijas de 7 días, hoy marcado, corazón solo donde hay carta y fecha especial real', () => {
  const v = buildMiniView({ mode: 'month', focus: '2026-04-11', today: '2026-04-11', hasLetter: has('2026-04-09', '2026-04-11') });
  assert.equal(v.weeks.length, 6);
  assert.ok(v.weeks.every((w) => w.length === 7));
  const cells = v.weeks.flat();
  assert.equal(v.label, 'Abril 2026');
  assert.deepEqual(cells.filter((c) => c.isToday).map((c) => c.dateKey), ['2026-04-11']);
  assert.deepEqual(cells.filter((c) => c.hasLetter).map((c) => c.dateKey), ['2026-04-09', '2026-04-11']);
  const monthsary = cells.find((c) => c.dateKey === '2026-04-11');
  assert.equal(monthsary.isSpecial, true);
  assert.equal(monthsary.specialLabel, 'Nuestro mes');
  assert.equal(cells.find((c) => c.dateKey === '2026-04-10').isSpecial, false, 'un día cualquiera no es una fecha especial');
});

test('vista de semana: solo la semana del foco (lunes a domingo) y etiqueta con los dos meses si cruza', () => {
  const v = buildMiniView({ mode: 'week', focus: '2026-12-03', today: '2026-12-03' });
  assert.equal(v.weeks.length, 1);
  assert.deepEqual(v.weeks[0].map((c) => c.dateKey), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  assert.equal(v.label, 'Nov – dic 2026');
  const inMonth = buildMiniView({ mode: 'week', focus: '2026-04-15', today: '2026-04-11' });
  assert.equal(inMonth.label, 'Abril 2026');
});

test('etiquetas accesibles: distinguen «hay una carta» de «sin carta»', () => {
  const v = buildMiniView({ mode: 'month', focus: '2026-04-11', today: '2026-04-11', hasLetter: has('2026-04-11') });
  const cells = v.weeks.flat();
  assert.equal(cells.find((c) => c.dateKey === '2026-04-11').label, '11 de abril de 2026 · hoy · Nuestro mes · hay una carta');
  assert.equal(cells.find((c) => c.dateKey === '2026-04-12').label, '12 de abril de 2026 · sin carta');
  assert.equal(dayLabel({ dateKey: '2026-01-11', isToday: false, specialLabel: 'Nuestro comienzo', hasLetter: false }), '11 de enero de 2026 · Nuestro comienzo · sin carta');
});

test('teclado: flechas, inicio/fin de semana, mes y año conservando el día', () => {
  assert.equal(moveFocus('ArrowRight', '2026-12-03'), '2026-12-04');
  assert.equal(moveFocus('ArrowLeft', '2026-12-01'), '2026-11-30');
  assert.equal(moveFocus('ArrowDown', '2026-12-28'), '2027-01-04');
  assert.equal(moveFocus('ArrowUp', '2026-12-03'), '2026-11-26');
  assert.equal(moveFocus('Home', '2026-12-03'), '2026-11-30');
  assert.equal(moveFocus('End', '2026-12-03'), '2026-12-06');
  assert.equal(moveFocus('PageDown', '2026-01-31'), '2026-02-28', 'conserva el día hasta donde exista');
  assert.equal(moveFocus('PageUp', '2026-03-15'), '2026-02-15');
  assert.equal(moveFocus('PageDown', '2026-03-15', { shift: true }), '2027-03-15', 'Mayús + Av Pág: un año');
  assert.equal(moveFocus('PageUp', '2028-02-29', { shift: true }), '2027-02-28', 'el 29 de febrero baja al 28 si el año no es bisiesto');
  assert.equal(moveFocus('a', '2026-03-15'), null);
});

test('cambiar de mes conserva el número del día elegido, ajustado al último día cuando el mes es más corto', () => {
  assert.equal(shiftKeepingDay('2026-12-03', -1), '2026-11-03');
  assert.equal(shiftKeepingDay('2026-12-03', 1), '2027-01-03');
  assert.equal(shiftKeepingDay('2026-03-31', -1), '2026-02-28');
  assert.equal(shiftKeepingDay('2026-01-31', 1), '2026-02-28');
  assert.equal(shiftKeepingDay('2028-03-31', -1), '2028-02-29', 'año bisiesto');
  assert.equal(shiftKeepingDay('2026-12-03', 12), '2027-12-03', 'doce meses = un año');
  assert.equal(stepSelected({ mode: 'month', selected: '2026-12-31', dir: -1 }), '2026-11-30');
  assert.equal(stepSelected({ mode: 'month', selected: '2026-11-20', dir: 1 }), '2026-12-20');
  assert.equal(stepSelected({ mode: 'week', selected: '2026-12-03', dir: 1 }), '2026-12-10', 'en la semana avanza 7 días y mantiene el día de la semana');
  assert.equal(stepSelected({ mode: 'week', selected: '2026-12-03', dir: -1 }), '2026-11-26');
});

test('el día elegido y hoy son cosas distintas: pueden coincidir o no, y la etiqueta accesible lo dice', () => {
  const v = buildMiniView({ mode: 'month', focus: '2026-11-03', today: '2026-12-03', selected: '2026-11-03', hasLetter: has('2026-11-03') });
  const cells = v.weeks.flat();
  assert.deepEqual(cells.filter((c) => c.isSelected).map((c) => c.dateKey), ['2026-11-03']);
  assert.deepEqual(cells.filter((c) => c.isToday).map((c) => [c.dateKey, c.inMonth]), [['2026-12-03', false]], 'hoy solo asoma como día de relleno del mes siguiente: no es el día elegido');
  assert.equal(cells.find((c) => c.isSelected).label, '3 de noviembre de 2026 · seleccionado · hay una carta');
  const same = buildMiniView({ mode: 'month', focus: '2026-12-03', today: '2026-12-03', selected: '2026-12-03' }).weeks.flat().find((c) => c.dateKey === '2026-12-03');
  assert.equal(same.isToday && same.isSelected, true);
  assert.equal(same.label, '3 de diciembre de 2026 · hoy · seleccionado · sin carta');
  assert.equal(buildMiniView({ mode: 'month', focus: '2026-12-03', today: '2026-12-03' }).weeks.flat().some((c) => c.isSelected), false, 'sin selección no hay día elegido');
});

/* ── Qué muestra la tarjeta para la fecha elegida ────────────────────────────────────────────── */

test('un día del capítulo con carta: su mensaje original, su fecha y su número de día; nada de recuerdo', async () => {
  const c = await ready('2026-12-03');
  const v = resolveDay(c, '2026-03-01', '2026-12-03');
  assert.equal(v.kind, 'letter');
  assert.equal(v.letter.dateKey, '2026-03-01');
  const m = cardModelOf(v, { isRead: (id) => id === v.letter.id });
  assert.equal(m.date, '1 de marzo de 2026');
  assert.match(m.chip, /^Primer capítulo · Día \d+$/);
  assert.equal(m.title, v.letter.title || m.title);
  assert.equal(m.read, true);
  assert.equal(m.note, '');
  assert.equal(m.goto, null, 'una carta real no ofrece «ir a otra fecha»');
  assert.equal(m.back, BACK_TO_TODAY, 'si no es hoy, se ofrece volver a hoy');
  assert.equal(m.paragraphs.join(' ').length > 0, true);
});

test('hoy con carta propia: «Para hoy» y sin botón de volver; cartas hermanas se eligen sin mezclar fechas', async () => {
  const c = await ready('2026-04-11');
  const v = resolveDay(c, '2026-04-11', '2026-04-11');
  assert.equal(v.kind, 'letter');
  assert.equal(v.siblings.length >= 2, true, 'el día 11 hay carta mensual y mensaje del capítulo');
  const m = cardModelOf(v);
  assert.equal(m.chip, TODAY_CHIP);
  assert.equal(m.back, null);
  assert.equal(m.siblings.length, v.siblings.length);
  assert.equal(m.siblings.filter((s) => s.active).length, 1);
  const other = v.siblings.find((l) => l.id !== v.letter.id);
  const pinned = resolveDay(c, '2026-04-11', '2026-04-11', { pinnedId: other.id });
  assert.equal(pinned.letter.id, other.id);
  assert.equal(pinned.letter.dateKey, '2026-04-11', 'todas las hermanas son de ese mismo día');
  assert.equal(resolveDay(c, '2026-04-11', '2026-04-11', { pinnedId: 'no-existe' }).letter.id, v.letter.id, 'una carta pedida que no es de ese día se ignora');
});

test('hoy sin carta: recuerdo con su fecha original; cualquier OTRA fecha sin carta nunca inventa ni repite una', async () => {
  const c = await ready('2026-12-03');
  const memory = resolveDay(c, '2026-12-03', '2026-12-03');
  assert.equal(memory.kind, 'memory');
  assert.equal(memory.letter.dateKey, '2025-12-03');
  // 20 de diciembre de 2026 ya no tiene carta (el primer capítulo terminó el 16 de noviembre) y no es hoy.
  const empty = resolveDay(c, '2026-12-01', '2026-12-03');
  assert.equal(empty.kind, 'empty');
  assert.equal(empty.letter, undefined, 'no se inventa ninguna carta');
  assert.equal(empty.message, NO_LETTER_TEXT);
  assert.equal(empty.message, 'Todavía no hemos guardado palabras para este día');
  const m = cardModelOf(empty);
  assert.equal(m.id, null);
  assert.deepEqual(m.paragraphs, []);
  assert.equal(m.title, '1 de diciembre de 2026');
  assert.equal(m.note, NO_LETTER_TEXT);
  assert.equal(m.cta, null, 'sin carta no hay botón de leer');
  assert.equal(m.back, BACK_TO_TODAY);
  assert.equal(m.goto.dateKey, '2025-12-01', 'se ofrece releer la carta histórica del mismo día de otro año…');
  assert.notEqual(m.goto.dateKey, '2026-12-01', '…con su fecha real, nunca presentada como de este día');
});

test('una carta que aún no llega no se muestra: la tarjeta dice cuándo se abrirá y no trae texto', async () => {
  const c = await ready('2026-03-01');
  const v = resolveDay(c, '2026-03-20', '2026-03-01');
  assert.equal(v.kind, 'locked');
  assert.equal(v.letter, undefined);
  assert.match(v.message, /Esta carta se abrirá el 20 de marzo de 2026/);
  const m = cardModelOf(v);
  assert.deepEqual(m.paragraphs, []);
  assert.equal(m.id, null);
  assert.equal(m.cta, null);
  assert.equal(m.back, BACK_TO_TODAY, 'también desde una carta que aún no llega se puede volver a hoy');
  assert.equal(JSON.stringify(m).includes(c.forDate('2026-03-20', { includeLocked: true })[0]?.body?.slice(0, 40) ?? '\u0000'), false, 'ni una palabra del texto futuro llega al modelo');
});

test('borradores y cartas programadas no aparecen al elegir una fecha', async () => {
  const c = await ready('2026-12-03');
  c.setCustomLetters([newLetter({ dateKey: '2026-12-01', isDraft: true }), newLetter({ id: 'new-2', dateKey: '2026-12-02', isScheduled: true })]);
  assert.equal(resolveDay(c, '2026-12-01', '2026-12-03').kind, 'empty');
  assert.equal(resolveDay(c, '2026-12-02', '2026-12-03').kind, 'empty');
  c.setCustomLetters([newLetter({ dateKey: '2026-12-01' })]);
  const v = resolveDay(c, '2026-12-01', '2026-12-03');
  assert.equal(v.kind, 'letter');
  assert.equal(v.source, 'new');
  assert.equal(cardModelOf(v).chip, 'Carta nueva');
});

test('con nuevas cartas el calendario y la tarjeta siguen coincidiendo: hoy con carta nueva ya no cae en recuerdo', async () => {
  const c = await ready('2026-12-03');
  assert.equal(resolveDay(c, '2026-12-03', '2026-12-03').kind, 'memory');
  c.setCustomLetters([newLetter({ dateKey: '2026-12-03' })]);
  const v = resolveDay(c, '2026-12-03', '2026-12-03');
  assert.equal(v.kind, 'letter');
  assert.equal(v.letter.id, 'new-1');
  assert.equal(cardModelOf(v).goto, null);
});

test('fechas inválidas o sin contenido: la tarjeta no inventa nada', async () => {
  const c = await ready('2026-12-03');
  assert.equal(resolveDay(null, '2026-12-03', '2026-12-03'), null);
  assert.equal(resolveDay(c, 'ayer', '2026-12-03'), null);
  assert.equal(cardModelOf(null), null);
});

test('las 365 cartas del primer capítulo siguen intactas y cada día elegido resuelve a la suya', async () => {
  const c = await ready('2026-12-03');
  const chapter = c.lettersOf('chapter-one', { today: '2026-12-03' });
  assert.equal(chapter.length >= 365, true, 'ninguna carta histórica se perdió');
  for (const l of chapter.slice(0, 400)) {
    const v = resolveDay(c, l.dateKey, '2026-12-03');
    assert.equal(v.kind, 'letter', `${l.dateKey}: tiene su carta`);
    assert.equal(v.siblings.some((x) => x.id === l.id), true, `${l.dateKey}: incluye la del capítulo`);
  }
});
