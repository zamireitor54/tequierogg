// Versiones editadas encima de los originales (app/letters/revisions.js y su paso por content.js), con textos INVENTADOS: el original no cambia,
// la edición conserva id y orden, mover de fecha la lleva al nuevo día, lo nuevo se suma al final y lo retirado desaparece (solo si es nuevo).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyRevisions, normalizeRevisionRows } from '../../app/letters/revisions.js';
import { createLettersContent } from '../../app/letters/content.js';
import { readSources } from '../../tools/verify-letters.mjs';
import { chapterTwoFixture } from '../fixtures/chapter-two-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = await readSources(ROOT);

const base = [
  Object.freeze({ id: 'c2-020', collection: 'chapter-two', title: null, text: 'original 20', body: 'original 20', dateKey: '2026-12-06', order: 19, number: 20 }),
  Object.freeze({ id: 'c2-021', collection: 'chapter-two', title: null, text: 'original 21', body: 'original 21', dateKey: '2026-12-07', order: 20, number: 21 }),
  Object.freeze({ id: 'note-001', collection: 'love-notes', title: null, text: 'nota', body: 'nota', order: 0, number: 1 }),
];
const row = (o) => ({ status: 'published', is_new: false, title: null, date_key: null, revision_id: 'r', effective_at: '2026-12-05T00:00:00Z', ...o });

test('una edición cambia el texto, conserva id, orden y colección, y guarda el original', () => {
  const out = applyRevisions(base, normalizeRevisionRows([row({ content_id: 'c2-020', collection: 'chapter-two', body: 'editado 20 ', date_key: '2026-12-06' })]));
  const l = out.find((x) => x.id === 'c2-020');
  assert.deepEqual([l.body, l.order, l.collection, l.revised, l.original.body], ['editado 20', 19, 'chapter-two', true, 'original 20']);
  assert.equal(base[0].body, 'original 20', 'el original no se toca');
  assert.equal(out[2], base[2], 'lo que no tiene revisión es la misma carta');
});

test('intercambio de fechas: cada texto se va al día del otro', () => {
  const out = applyRevisions(base, normalizeRevisionRows([
    row({ content_id: 'c2-020', collection: 'chapter-two', body: 'original 20', date_key: '2026-12-07' }),
    row({ content_id: 'c2-021', collection: 'chapter-two', body: 'original 21', date_key: '2026-12-06' }),
  ]));
  assert.equal(out.find((x) => x.dateKey === '2026-12-06').id, 'c2-021');
  assert.equal(out.find((x) => x.dateKey === '2026-12-07').id, 'c2-020');
});

test('lo nuevo se suma al final de su colección; lo retirado desaparece; un original no se puede retirar', () => {
  const out = applyRevisions(base, normalizeRevisionRows([
    row({ content_id: 'nota-nueva-1', collection: 'love-notes', body: 'una notita nueva', is_new: true }),
    row({ content_id: 'dedicatoria-1', collection: 'new-letters', body: 'para hoy', is_new: true, date_key: '2026-12-06', title: 'Otra palabrita' }),
    row({ content_id: 'retirada-1', collection: 'reasons', body: 'x', is_new: true, status: 'archived' }),
    row({ content_id: 'note-001', collection: 'love-notes', body: 'x', status: 'archived' }),
    { content_id: 'MAL ID', collection: 'love-notes', status: 'published', body: 'x' },
  ]));
  const nueva = out.find((x) => x.id === 'nota-nueva-1');
  assert.deepEqual([nueva.order, nueva.number, nueva.isNew], [1, 2, true]);
  assert.equal(out.find((x) => x.id === 'dedicatoria-1').dateKey, '2026-12-06');
  assert.ok(!out.some((x) => x.id === 'retirada-1' || x.id === 'MAL ID'));
  assert.equal(out.find((x) => x.id === 'note-001').body, 'nota');
});

test('content.js: las versiones llegan con el segundo capítulo y el día tiene su mensaje editado y la dedicatoria como carta hermana', async () => {
  const content = createLettersContent({
    loadMessages: async () => src.mod, loadMonthly: async () => src.monthly, today: () => '2026-12-06',
    loadChapterTwo: async () => ({ source: 'released', data: chapterTwoFixture(), revisions: [
      row({ content_id: 'c2-020', collection: 'chapter-two', body: '[PRUEBA] editado', date_key: '2026-12-06' }),
      row({ content_id: 'dedicatoria-1', collection: 'new-letters', body: '[PRUEBA] dedicatoria', is_new: true, date_key: '2026-12-06' }),
    ] }),
  });
  await content.load();
  const day = content.forDate('2026-12-06');
  assert.deepEqual(day.map((l) => l.id), ['c2-020', 'dedicatoria-1']);
  assert.equal(day[0].body, '[PRUEBA] editado');
  assert.equal(content.sessionChanged(false), true);
  assert.equal(content.forDate('2026-12-06').length, 0, 'al salir de la cuenta no queda nada privado');
});

test('para la pareja: lo movido a un día que no llega solo cambia de fecha; lo traído de una fecha futura aparece con su «Día N»', () => {
  const out = applyRevisions(base, normalizeRevisionRows([
    row({ content_id: 'c2-020', collection: 'chapter-two', body: '', date_key: '2027-09-12' }),
    row({ content_id: 'c2-300', collection: 'chapter-two', body: 'texto del día 300', date_key: '2026-12-06' }),
  ]));
  const moved = out.find((x) => x.id === 'c2-020');
  assert.deepEqual([moved.dateKey, moved.body, moved.title], ['2027-09-12', 'original 20', 'Día 300'], 'sin texto nuevo: conserva el que ya tenía');
  const brought = out.find((x) => x.id === 'c2-300');
  assert.deepEqual([brought.dateKey, brought.title, brought.number, brought.revised], ['2026-12-06', 'Día 20', 20, true]);
  assert.equal(out.filter((x) => x.dateKey === '2026-12-06').length, 1, 'un solo mensaje principal por fecha');
});

test('una dedicatoria con fecha lleva su rótulo y va detrás del mensaje del día', () => {
  const out = applyRevisions(base, normalizeRevisionRows([row({ content_id: 'ded-2026-12-06-2', collection: 'new-letters', body: 'otra', is_new: true, date_key: '2026-12-06' })]));
  const d = out.find((x) => x.id === 'ded-2026-12-06-2');
  assert.deepEqual([d.dedication, d.title, d.isNew], [true, 'Una dedicatoria más', true]);
});
