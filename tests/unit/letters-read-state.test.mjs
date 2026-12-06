// Estado de lectura (app/letters/read-state.js): local por dispositivo, honesto sobre su alcance y resistente a un almacenamiento roto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadState, READ_STORAGE_KEY, READ_SCOPES } from '../../app/letters/read-state.js';

const memory = (seed) => ({ data: { ...(seed || {}) }, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; } });

test('clave de almacenamiento versionada y alcance honesto (solo este dispositivo)', () => {
  assert.equal(READ_STORAGE_KEY, 'zamge.letters.read.v1');
  const s = createReadState({ storage: memory() });
  assert.deepEqual(s.scope(), { scope: 'device', label: 'Solo en este dispositivo', persistent: true });
  assert.equal(READ_SCOPES.account.label, 'Guardado en tu cuenta');
});

test('marcar, consultar, contar y desmarcar; se persiste y sobrevive a recargar', () => {
  const storage = memory();
  let t = 1000;
  const s = createReadState({ storage, now: () => (t += 1) });
  assert.equal(s.markRead('c1-001'), true);
  assert.equal(s.markRead('c1-001'), false); // ya estaba
  s.markRead('note-007');
  assert.equal(s.isRead('c1-001'), true);
  assert.equal(s.isRead('c1-002'), false);
  assert.equal(s.readAt('c1-001'), 1001);
  assert.deepEqual(s.readIds().sort(), ['c1-001', 'note-007']);
  assert.equal(s.countRead(['c1-001', 'c1-002', 'note-007']), 2);
  assert.equal(s.countRead((id) => id.startsWith('c1-')), 1);
  const saved = JSON.parse(storage.data[READ_STORAGE_KEY]);
  assert.equal(saved.v, 1);
  assert.deepEqual(Object.keys(saved.read).sort(), ['c1-001', 'note-007']);
  const again = createReadState({ storage });
  assert.equal(again.isRead('note-007'), true);
  assert.equal(s.markUnread('note-007'), true);
  assert.equal(s.markUnread('note-007'), false);
  s.clear();
  assert.deepEqual(s.readIds(), []);
  assert.deepEqual(Object.keys(JSON.parse(storage.data[READ_STORAGE_KEY]).read), []);
});

test('ids no válidos y datos corruptos se descartan sin romper', () => {
  const bad = createReadState({ storage: memory({ [READ_STORAGE_KEY]: '{no es json' }) });
  assert.deepEqual(bad.readIds(), []);
  const mixed = createReadState({ storage: memory({ [READ_STORAGE_KEY]: JSON.stringify({ v: 1, read: { 'c1-001': 5, 'con espacios': 5, 'x': 'no', '': 1 } }) }) });
  assert.deepEqual(mixed.readIds(), ['c1-001']);
  const wrongVersion = createReadState({ storage: memory({ [READ_STORAGE_KEY]: JSON.stringify({ v: 9, read: { 'c1-001': 1 } }) }) });
  assert.deepEqual(wrongVersion.readIds(), []);
  const s = createReadState({ storage: memory() });
  for (const id of ['', ' ', 'a b', null, undefined, 12, 'x'.repeat(65)]) assert.equal(s.markRead(id), false, String(id));
});

test('sin almacenamiento (o bloqueado/lleno) funciona en memoria y lo dice (persistent:false)', () => {
  const none = createReadState({ storage: null });
  none.markRead('c1-001');
  assert.equal(none.isRead('c1-001'), true);
  assert.equal(none.scope().persistent, false);
  const full = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('QuotaExceededError'); } };
  const s = createReadState({ storage: full });
  assert.equal(s.markRead('c1-001'), true);
  assert.equal(s.isRead('c1-001'), true);
  assert.equal(s.scope().persistent, false);
  assert.equal(s.scope().scope, 'device');
});

test('subscribe avisa de los cambios y un oyente que falla no rompe a los demás', () => {
  const s = createReadState({ storage: memory() });
  let n = 0;
  const off = s.subscribe(() => { throw new Error('mal oyente'); });
  s.subscribe(() => { n++; });
  s.markRead('c1-001');
  s.markUnread('c1-001');
  assert.equal(n, 2);
  off();
});

test('remoto: une lo de la cuenta con lo local, sube lo local y solo entonces dice «cuenta»; si falla sigue siendo «dispositivo»', async () => {
  const remoteRows = [{ id: 'c1-010', readAt: 500 }, { id: 'c1-001', readAt: 100 }];
  const marked = [];
  const remote = { async list() { return remoteRows; }, async mark(id) { marked.push(id); remoteRows.push({ id, readAt: 9 }); } };
  let t = 1000;
  const s = createReadState({ storage: memory(), now: () => (t += 1) });
  s.markRead('c1-001');   // local, 1001
  s.markRead('c1-002');   // solo local
  assert.equal(s.scope().scope, 'device');
  assert.deepEqual(await s.attachRemote(remote), { ok: true });
  assert.equal(s.scope().scope, 'account');
  assert.equal(s.isRead('c1-010'), true);
  assert.equal(s.readAt('c1-001'), 100);          // conserva la lectura más antigua
  assert.deepEqual(marked, ['c1-002']);           // solo lo que la cuenta no tenía
  s.markRead('c1-003');
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(marked.includes('c1-003'));

  const broken = createReadState({ storage: memory() });
  broken.markRead('c1-001');
  const res = await broken.attachRemote({ async list() { throw Object.assign(new Error('no hay tabla'), { code: 'letters_unavailable' }); }, async mark() {} });
  assert.deepEqual(res, { ok: false, error: 'letters_unavailable' });
  assert.equal(broken.scope().scope, 'device');
  assert.equal(broken.isRead('c1-001'), true);
  assert.deepEqual(await createReadState({ storage: memory() }).attachRemote(null), { ok: false, error: 'sin adaptador' });
});
