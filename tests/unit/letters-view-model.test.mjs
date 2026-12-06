// Lógica pura de la interfaz de Cartas 2.0 (route-state, calendar-model, reader-model, library-model). Sin DOM: se prueba en Node con los
// 603 mensajes reales (el contenido se lee con el mismo oráculo que tools/verify-letters.mjs; los textos no se tocan).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLettersContent } from '../../app/letters/content.js';
import { readSources } from '../../tools/verify-letters.mjs';
import { NO_LETTER_TEXT, resolveCalendarDayParam, monthGrid } from '../../app/letters/dates.js';
import { parseLettersParams, lettersPath, lettersHash, stateFromDeepLink, withoutLetter } from '../../app/letters/route-state.js';
import { selectionFor, initialCalendar, lettersMonths, chapterShortcuts, cellLabel } from '../../app/letters/calendar-model.js';
import { readerModel, titleOf, ordinalLabel, authorOf } from '../../app/letters/reader-model.js';
import { libraryCards, libraryTotals, COLLECTION_UI } from '../../app/letters/library-model.js';
import { COLLECTION_IDS } from '../../app/letters/catalog.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = await readSources(ROOT);
const TODAY = '2026-12-02';
async function ready(today = TODAY) {
  const c = createLettersContent({ loadMessages: async () => src.mod, loadMonthly: async () => src.monthly, today: () => today });
  assert.equal((await c.load()).ok, true);
  return c;
}

/* ── route-state ─────────────────────────────────────────────────────────────────────────────────────────────────── */
test('route-state: parseLettersParams ignora lo inválido y una fecha sola es del calendario', () => {
  assert.deepEqual(parseLettersParams({}), { collection: null, mode: 'calendario', date: null, letter: null, year: null });
  assert.deepEqual(parseLettersParams({ col: 'hugs', letter: 'hug-003' }), { collection: 'hugs', mode: 'calendario', date: null, letter: 'hug-003', year: null });
  assert.equal(parseLettersParams({ col: 'hugs', y: '2' }).year, 2, 'año de la colección');
  assert.equal(parseLettersParams({ col: 'hugs', y: '3' }).year, null);
  assert.equal(parseLettersParams({ col: 'chapter-two', y: '1' }).year, null, 'los capítulos no se filtran por año');
  assert.equal(parseLettersParams({ y: '2' }).year, null, 'sin colección no hay año');
  assert.equal(parseLettersParams({ col: 'chapter-two', v: 'lista' }).mode, 'lista');
  assert.equal(parseLettersParams({ d: '2026-12-03' }).collection, 'chapter-two', 'una fecha del segundo capítulo abre su calendario');
  assert.equal(parseLettersParams({ d: '2027-11-17' }).collection, 'chapter-one', 'fuera de los capítulos: el calendario por omisión');
  assert.equal(parseLettersParams({ col: 'no-existe' }).collection, null);
  assert.equal(parseLettersParams({ d: '2026-02-30' }).date, null, 'fecha inexistente');
  assert.equal(parseLettersParams({ d: '2026-11-16' }).collection, 'chapter-one');
  assert.equal(parseLettersParams({ col: 'chapter-one', v: 'lista' }).mode, 'lista');
  assert.equal(parseLettersParams({ letter: '<script>' }).letter, null, 'id con caracteres no admitidos');
  assert.equal(parseLettersParams(null).collection, null);
});

test('route-state: lettersPath arma enlaces estables y round-trip con parseLettersParams', () => {
  assert.equal(lettersPath({}), '/cartas');
  assert.equal(lettersHash({ collection: 'chapter-one', date: '2026-11-16', letter: 'c1-365' }), '#/cartas?col=chapter-one&d=2026-11-16&letter=c1-365');
  assert.equal(lettersPath({ collection: 'chapter-one', mode: 'lista' }), '/cartas?col=chapter-one&v=lista');
  assert.equal(lettersPath({ collection: 'hugs', mode: 'lista' }), '/cartas?col=hugs', 'la lista solo existe para el primer capítulo');
  assert.equal(lettersPath({ collection: 'love-notes', year: 2 }), '/cartas?col=love-notes&y=2');
  assert.equal(lettersPath({ collection: 'love-notes', year: 3 }), '/cartas?col=love-notes', 'solo 1 o 2');
  assert.equal(lettersPath({ collection: 'chapter-two', mode: 'lista', year: 2 }), '/cartas?col=chapter-two&v=lista', 'la lista y el año no se mezclan');
  const st = { collection: 'chapter-one', mode: 'calendario', date: '2025-11-17', letter: 'c1-001', year: null };
  const q = Object.fromEntries(new URLSearchParams(lettersPath(st).split('?')[1]));
  assert.deepEqual(parseLettersParams(q), st);
  assert.equal(lettersPath(withoutLetter(st)), '/cartas?col=chapter-one&d=2025-11-17');
});

test('route-state: enlace de notificación → estado; vacío, 365 o negativo no abren nada (nunca el último día)', () => {
  assert.deepEqual(stateFromDeepLink({ calendarDay: 0, openCalendar: true }, resolveCalendarDayParam), { collection: 'chapter-one', mode: 'calendario', date: '2025-11-17', letter: null });
  assert.deepEqual(stateFromDeepLink({ calendarDay: '2:16' }, resolveCalendarDayParam), { collection: 'chapter-two', mode: 'calendario', date: '2026-12-03', letter: null }, '«2:N» = día N del segundo capítulo');
  assert.equal(stateFromDeepLink({ calendarDay: '2:365' }, resolveCalendarDayParam), null);
  assert.equal(stateFromDeepLink({ calendarDay: 364 }, resolveCalendarDayParam).date, '2026-11-16');
  assert.equal(stateFromDeepLink({ calendarDay: 130 }, resolveCalendarDayParam).date, '2026-03-27');
  for (const bad of [365, 400, -1, NaN, 12.5, null, undefined]) assert.equal(stateFromDeepLink({ calendarDay: bad }, resolveCalendarDayParam), null, String(bad));
  assert.equal(stateFromDeepLink(null, resolveCalendarDayParam), null);
});

/* ── calendar-model ──────────────────────────────────────────────────────────────────────────────────────────────── */
test('calendario: 16-nov-2026 → carta 365; 17-nov-2025 → carta 1; 17-nov-2026 y meses posteriores → día sin carta honesto', async () => {
  const content = await ready();
  const last = selectionFor('2026-11-16', { content, today: TODAY });
  assert.equal(last.state, 'letters');
  assert.equal(last.letters[0].id, 'c1-365');
  assert.equal(last.letters.length, 2 - 1 + (content.forDate('2026-11-16', { today: TODAY }).length - 1), 'el 16-nov solo trae el mensaje 365');
  const first = selectionFor('2025-11-17', { content, today: TODAY });
  assert.equal(first.letters[0].id, 'c1-001');
  for (const key of ['2026-11-17', '2026-12-02', '2027-03-05', '2031-01-01', '2025-11-16', '1999-01-01']) {
    const s = selectionFor(key, { content, today: TODAY });
    assert.equal(s.state, 'empty', key);
    assert.equal(s.message, NO_LETTER_TEXT, key);
    assert.deepEqual(s.letters, [], `${key}: nunca se «rellena» con otra carta`);
  }
  assert.match(selectionFor('2026-11-17', { content, today: TODAY }).hint, /es del segundo capítulo, que todavía no está disponible/, 'el 17-nov-2026 ya es del segundo capítulo (sin texto cargado en esta prueba)');
  assert.match(selectionFor('2027-11-17', { content, today: TODAY }).hint, /segundo capítulo terminó el 16 de noviembre de 2027/);
  assert.doesNotMatch(selectionFor('2027-11-17', { content, today: TODAY }).hint, /primer capítulo/);
  assert.match(selectionFor('2025-11-16', { content, today: TODAY }).hint, /empezó el 17 de noviembre de 2025/);
  assert.equal(selectionFor('no-es-fecha', { content }), null);
});

test('calendario: dos cartas el mismo día (mensaje del día + carta del mes) y días aún bloqueados', async () => {
  const content = await ready();
  const both = selectionFor('2026-04-11', { content, today: TODAY });
  assert.deepEqual(both.letters.map((l) => l.collection), ['chapter-one', 'months']);
  // con «hoy» antes de esa fecha, la carta existe pero no se muestra su texto
  const early = await ready('2026-04-01');
  const locked = selectionFor('2026-04-11', { content: early, today: '2026-04-01' });
  assert.equal(locked.state, 'locked');
  assert.deepEqual(locked.letters, []);
  assert.match(locked.message, /^Esta carta se abrirá el 11 de abril de 2026\.$/);
});

test('calendario: fuera del periodo del primer capítulo se abre en un mes que SÍ tiene cartas y «hoy» no cambia', async () => {
  const content = await ready('2026-12-03');
  // Hoy (3-dic-2026) está después del 16-nov-2026: el mes de hoy no tiene cartas del capítulo
  const init = initialCalendar({ today: '2026-12-03', content });
  assert.deepEqual(init, { month: '2026-11', selected: null }, 'último mes disponible, sin día seleccionado');
  assert.ok(content.forDate('2026-11-16', { today: '2026-12-03' }).length > 0, 'ese mes contiene cartas reales');
  assert.equal(content.forDate('2026-12-03', { today: '2026-12-03' }).length, 0, 'hoy no tiene carta: no se marca ninguna como «de hoy»');
  // La rejilla de noviembre trae cartas; la de «hoy» (diciembre) sigue marcando la fecha real
  const nov = monthGrid(init.month, { today: '2026-12-03', selected: init.selected, monthlyDates: content.monthlyDateKeys(), customDates: content.customDateKeys() });
  assert.equal(nov.hasLetters, true);
  assert.equal(nov.weeks.flat().some((c) => c.isToday && c.inMonth), false, 'hoy (diciembre) no cae dentro de noviembre');
  const dec = monthGrid('2026-12', { today: '2026-12-03', monthlyDates: content.monthlyDateKeys(), customDates: content.customDateKeys() });
  assert.equal(dec.hasLetters, false, 'diciembre no tiene cartas del capítulo');
  assert.equal(dec.weeks.flat().find((c) => c.isToday)?.dateKey, '2026-12-03', 'el marcador de hoy sigue siendo la fecha real');
  assert.equal(dec.weeks.flat().some((c) => c.marker?.hasLetter && c.inMonth), false);
  // Antes de que empiece: el primer mes con cartas
  assert.deepEqual(initialCalendar({ today: '2025-10-01', content }), { month: '2025-11', selected: null });
  assert.deepEqual(initialCalendar({ today: '2025-10-01' }), { month: '2025-11', selected: null });
  // Durante el capítulo no cambia: mes de hoy con hoy seleccionado; el 17-nov-2025 (primer día) también
  assert.deepEqual(initialCalendar({ today: '2025-11-17', content }), { month: '2025-11', selected: '2025-11-17' });
  assert.deepEqual(initialCalendar({ today: '2026-11-16', content }), { month: '2026-11', selected: '2026-11-16' }, 'último día del capítulo');
  // Un día pedido manda siempre (enlace de notificación)
  assert.deepEqual(initialCalendar({ today: '2026-12-03', date: '2026-12-20', content }), { month: '2026-12', selected: '2026-12-20' });
  // Una carta nueva con fecha ya llegada en el mes de hoy hace que ese mes sí tenga cartas
  const withNew = { monthlyDateKeys: () => content.monthlyDateKeys(), customDateKeys: () => ['2026-12-01'] };
  assert.deepEqual(initialCalendar({ today: '2026-12-03', content: withNew }), { month: '2026-12', selected: null });
  // ...pero una futura (aún no llega) no cuenta
  assert.deepEqual(initialCalendar({ today: '2026-12-03', content: { customDateKeys: () => ['2026-12-20'], monthlyDateKeys: () => [] } }), { month: '2026-11', selected: null });
  const months = lettersMonths({ content, today: '2026-12-03' });
  assert.equal(months.available.at(-1), '2026-11');
  assert.equal(months.available[0], '2025-11');
  assert.equal(months.available.length, 13, 'nov-2025 … nov-2026 sin huecos');
});

test('calendario: apertura inicial (mes de hoy, o el del día pedido) y atajos reales', () => {
  assert.deepEqual(initialCalendar({ today: '2026-12-02' }), { month: '2026-11', selected: null }, 'fuera del periodo (archivo) se abre en el último mes con cartas, no en un mes vacío');
  assert.deepEqual(initialCalendar({ today: '2026-03-01' }), { month: '2026-03', selected: '2026-03-01' }, 'durante el capítulo hoy queda seleccionado');
  assert.deepEqual(initialCalendar({ today: '2026-12-02', date: '2026-03-27' }), { month: '2026-03', selected: '2026-03-27' });
  const archive = chapterShortcuts('2026-12-02', () => 0.5);
  assert.deepEqual(archive.map((s) => s.id), ['first', 'last', 'random']);
  assert.equal(archive[0].dateKey, '2025-11-17');
  assert.equal(archive[1].dateKey, '2026-11-16');
  assert.ok(archive[2].dateKey >= '2025-11-17' && archive[2].dateKey <= '2026-11-16');
  assert.equal(chapterShortcuts('2025-11-01').length, 0, 'antes de empezar no hay atajos');
  const mid = chapterShortcuts('2026-03-01', () => 0.999);
  assert.equal(mid[1].label, 'Mensaje de hoy');
  assert.equal(mid[1].dateKey, '2026-03-01');
  assert.ok(mid[2].dateKey <= '2026-03-01', 'el azar nunca adelanta un día futuro');
});

test('calendario: etiquetas accesibles de las celdas', async () => {
  const content = await ready();
  const grid = monthGrid('2026-11', { today: TODAY, monthlyDates: content.monthlyDateKeys() });
  const cell = (key) => grid.weeks.flat().find((c) => c.dateKey === key);
  const lab = (key) => cellLabel(cell(key), content.forDate(key, { today: TODAY }));
  assert.equal(lab('2026-11-16'), '16 de noviembre de 2026, hay una carta');
  assert.match(lab('2026-11-11'), /^11 de noviembre de 2026, 2 cartas, nuestro mes$/);
  assert.equal(lab('2026-11-25'), '25 de noviembre de 2026');
  const dec = monthGrid('2026-12', { today: TODAY, monthlyDates: content.monthlyDateKeys() });
  assert.equal(cellLabel(dec.weeks.flat().find((c) => c.dateKey === '2026-12-02'), []), '2 de diciembre de 2026, hoy');
});

/* ── reader-model ────────────────────────────────────────────────────────────────────────────────────────────────── */
test('lector: títulos, subtítulos y posición por colección (sin inventar autor ni título)', async () => {
  const content = await ready();
  const nav = (adj, extra = {}) => ({ prev: adj.previous, next: adj.next, index: adj.index, total: adj.total, ...extra });
  const c1 = content.byId('c1-012');
  const m = readerModel(c1, nav(content.adjacentByDate('c1-012'), { mode: 'date', backLabel: 'Volver al calendario' }));
  assert.equal(m.title, 'Día 12');
  assert.equal(m.eyebrow, 'Nuestro primer capítulo');
  assert.equal(m.sub, 'viernes, 28 de noviembre de 2025');
  assert.equal(m.position, '', 'por fecha no hay «n de total»');
  assert.equal(m.prev.label, 'Día 11');
  assert.equal(m.next.label, 'Día 13');
  assert.equal(m.backLabel, 'Volver al calendario');
  assert.equal(m.author, null, 'las cartas históricas no tienen autor');

  const reason = content.byId('reason-012');
  assert.equal(titleOf(reason), 'Razón 12');
  assert.equal(ordinalLabel(content.byId('hug-003')), 'Abrazo 3');
  const rm = readerModel(reason, nav(content.adjacentInCollection('reason-012'), { mode: 'collection' }));
  assert.equal(rm.position, '12 de 100');
  assert.equal(rm.sub, '');
  assert.equal(readerModel(content.byId('reason-001'), nav(content.adjacentInCollection('reason-001'))).prev, null);
  assert.equal(readerModel(content.byId('reason-100'), nav(content.adjacentInCollection('reason-100'))).next, null);

  const monthly = content.byId('monthly-2026-04');
  const mm = readerModel(monthly, { mode: 'date' });
  assert.equal(mm.title, 'Feliz mes, mi cielo');
  assert.match(mm.sub, /^Abril · /);
  assert.ok(mm.paragraphs.join('\n\n').length > 800, 'la carta del mes se muestra completa');

  assert.equal(authorOf({ authorName: '  Alejo ' }), 'Alejo');
  assert.equal(authorOf({ authorName: '' }), null);
});

test('lector: los párrafos son EXACTAMENTE el texto original (sin reescribir, emojis y saltos intactos)', async () => {
  const content = await ready();
  const l = content.byId('c1-135'); // poema con saltos de línea simples
  const m = readerModel(l, { mode: 'date' });
  assert.deepEqual(m.paragraphs, l.body.split(/\n\s*\n/));
  assert.ok(m.paragraphs[0].includes('\n'), 'los saltos simples dentro de un párrafo se conservan (white-space: pre-line)');
  for (const letter of content.letters()) assert.equal(readerModel(letter, { mode: 'date' }).paragraphs.join('\n\n').replace(/\s+/g, ' '), letter.body.replace(/\s+/g, ' '), letter.id);
});

/* ── library-model ───────────────────────────────────────────────────────────────────────────────────────────────── */
test('biblioteca: UNA tarjeta por colección (cinco; los capítulos van arriba) con cantidades reales, identidad propia y lecturas', async () => {
  const content = await ready();
  const catalog = content.catalog();
  const reads = new Map([['love-notes', 3]]);
  const cards = libraryCards(catalog, { readCount: (id) => reads.get(id) || 0 });
  assert.deepEqual(cards.map((c) => c.id), COLLECTION_IDS.filter((id) => id !== 'chapter-one' && id !== 'chapter-two'), 'sin los capítulos: tienen su propia zona');
  assert.deepEqual(cards.map((c) => c.count), [8, 50, 50, 100, 30]);
  assert.deepEqual(cards.map((c) => c.countLabel), ['8 cartas', '50 notitas', '50 mensajes', '100 razones', '30 mensajes']);
  assert.ok(cards.every((c) => c.yearsLabel === ''), 'sin segundo año disponible no hay desglose por año');
  assert.equal(cards.find((c) => c.id === 'love-notes').readLabel, '3 leídas');
  assert.equal(cards.find((c) => c.id === 'hugs').readLabel, '');
  assert.equal(new Set(cards.map((c) => c.area)).size, 5, 'cada colección tiene su propia área en la cuadrícula');
  assert.deepEqual([...new Set(cards.map((c) => c.tone))].sort(), ['lavender', 'paper', 'pink', 'rose', 'white']);
  assert.equal(libraryTotals(catalog).total, 238);
  assert.equal(libraryTotals(catalog).label, '5 colecciones · 238 cartas');
  // cartas nuevas: solo con esquema y al menos una
  assert.equal(libraryCards(catalog).length, 5, 'sin esquema no hay sexta tarjeta');
  const empty = libraryCards(catalog, { includeNew: { count: 0 } });
  assert.equal(empty.length, 6, 'con esquema y sin cartas se ofrece escribir la primera');
  assert.equal(empty[5].countLabel, 'Aún sin cartas');
  assert.equal(empty[5].action, 'Escribir la primera');
  const withNew = libraryCards(catalog, { includeNew: { count: 2 } });
  assert.equal(withNew.length, 6);
  assert.equal(withNew[5].countLabel, '2 cartas');
  assert.ok(COLLECTION_UI['new-letters']);
});
