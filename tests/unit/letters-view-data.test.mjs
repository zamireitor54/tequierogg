// Datos de las cartas nuevas para la interfaz (new-letters-data.js) y la lógica pura del editor. Sin red ni navegador:
// el servicio es un doble y el contenido es el real (603 cartas históricas + las nuevas que se le inyectan).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLettersContent } from '../../app/letters/content.js';
import { readSources } from '../../tools/verify-letters.mjs';
import { loadNewLetters, chronological } from '../../app/letters/new-letters-data.js';
import { isDirty, KIND_LABELS } from '../../app/letters/editor.js';
import { LETTER_KINDS, letterFromRow } from '../../app/letters/letter-service.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = await readSources(ROOT);
async function ready() {
  const c = createLettersContent({ loadMessages: async () => src.mod, loadMonthly: async () => src.monthly, today: () => '2026-12-02' });
  assert.equal((await c.load()).ok, true);
  return c;
}
const row = (n, over = {}) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, title: `Carta ${n}`, body: `Texto de la carta ${n}`, kind: 'single', letter_date: null, author_id: 'u1', status: 'published', publish_at: null, chapter_id: null, created_at: `2026-12-0${n}T10:00:00.000Z`, updated_at: `2026-12-0${n}T10:00:00.000Z`, ...over });

test('cartas nuevas: la lista llega de la más reciente a la más antigua y se lee de la más antigua a la más reciente', async () => {
  const content = await ready();
  const newest = letterFromRow(row(3), { order: 0 });
  const older = letterFromRow(row(1), { order: 2 });
  const mid = letterFromRow(row(2, { status: 'draft' }), { order: 1 });
  const service = { list: async () => ({ ok: true, data: [newest, mid, older] }) };
  const res = await loadNewLetters({ service, content, session: async () => ({ userId: 'u1' }) });
  assert.equal(res.ok, true);
  assert.equal(res.userId, 'u1');
  assert.deepEqual(res.letters.map((l) => l.title), ['Carta 1', 'Carta 2', 'Carta 3']);
  assert.deepEqual(res.letters.map((l) => l.number), [1, 2, 3]);
  assert.ok(res.letters.every((l) => l.collection === 'new-letters'));
  assert.equal(res.letters[1].isDraft, true, 'el borrador conserva su marca');
  // el lector (anterior / siguiente) sigue el mismo orden
  const nav = content.adjacentInCollection(res.letters[1].id);
  assert.equal(nav.previous.title, 'Carta 1');
  assert.equal(nav.next.title, 'Carta 3');
  // y las históricas siguen intactas (603)
  assert.equal(content.catalog().reduce((n, c) => n + c.count, 0), 603);
});

test('cartas nuevas: el autor es el del perfil real; sin perfil no se inventa ninguno', async () => {
  const content = await ready();
  const service = { list: async () => ({ ok: true, data: [letterFromRow(row(2, { author_id: 'u2' }), { order: 0 }), letterFromRow(row(1), { order: 1 })] }) };
  const profiles = async (id) => (id === 'u1' ? { display_name: 'Alejo', email: 'a@example.com' } : id === 'u2' ? { display_name: '', email: 'ana.maria@example.com' } : null);
  const res = await loadNewLetters({ service, content, profiles });
  assert.equal(res.letters.find((l) => l.authorId === 'u1').authorName, 'Alejo');
  assert.equal(res.letters.find((l) => l.authorId === 'u2').authorName, 'Ana Maria', 'sin nombre se usa la parte local del correo, como en 1.0');

  const content2 = await ready();
  const res2 = await loadNewLetters({ service, content: content2, profiles: async () => { throw new Error('sin red'); } });
  assert.equal(res2.ok, true);
  assert.ok(res2.letters.every((l) => l.authorName === undefined), 'si el perfil falla la carta se muestra sin autor');
});

test('cartas nuevas: si el servicio falla (sin esquema, sin sesión) el contenido no cambia', async () => {
  const content = await ready();
  const before = content.letters().length;
  for (const failure of [{ ok: false, code: 'letters_unavailable', error: { message: 'no disponible', code: 'letters_unavailable' } }, { ok: false, code: 'auth_required', error: { message: 'Necesitas iniciar sesión.', code: 'auth_required' } }]) {
    const res = await loadNewLetters({ service: { list: async () => failure }, content });
    assert.equal(res.ok, false);
    assert.equal(res.code, failure.code);
    assert.equal(content.letters().length, before);
    assert.equal(content.lettersOf('new-letters', { includeLocked: true }).length, 0);
  }
});

test('cartas nuevas: chronological no muta la lista original', () => {
  const list = [{ id: 'b' }, { id: 'a' }];
  const out = chronological(list);
  assert.deepEqual(out.map((l) => l.id), ['a', 'b']);
  assert.deepEqual(list.map((l) => l.id), ['b', 'a']);
  assert.deepEqual(out.map((l) => [l.order, l.number]), [[0, 1], [1, 2]]);
});

test('editor: «descartar» solo pide confirmación si hay cambios; todos los tipos tienen rótulo en español', () => {
  const initial = { title: 'Hola', body: 'Texto', kind: 'single', letterDate: '' };
  assert.equal(isDirty(initial, { ...initial }), false);
  assert.equal(isDirty(initial, { ...initial, body: 'Texto.' }), true);
  assert.equal(isDirty({ title: '', body: '', kind: 'single', letterDate: '' }, { title: '', body: '', kind: 'single', letterDate: null }), false);
  for (const k of LETTER_KINDS) assert.ok(KIND_LABELS[k], k);
});
