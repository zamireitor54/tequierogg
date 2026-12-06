// El simulador HTTP del navegador (tests/e2e/lib/mock-supabase.mjs + mock-letters.mjs) para las cartas nuevas, ejercitado en Node
// sin abrir Chrome: esquema 'legacy' (por omisión: las tablas no existen, como la base de datos de hoy) y 'v2' con las políticas propuestas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockSupabase, DEFAULT_PASSWORD } from '../e2e/lib/mock-supabase.mjs';
import { letterUuid, lettersMissingResponse, makeLetterFixtures } from '../e2e/lib/mock-letters.mjs';

const BASE = 'https://prueba.supabase.test';
async function call(mock, method, path, { token, json, headers = {} } = {}) {
  const url = new URL(path, BASE);
  const raw = json === undefined ? null : Buffer.from(JSON.stringify(json));
  const res = await mock.handle({ method, url, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(raw ? { 'content-type': 'application/json' } : {}), ...headers }, raw, contentLength: raw?.length || 0 });
  return { status: res.status, body: res.body ? JSON.parse(res.body.toString()) : null };
}
const wantRows = { prefer: 'return=representation' };
const wantOne = { prefer: 'return=representation', accept: 'application/vnd.pgrst.object+json' };

test('por omisión (legacy) las tablas de cartas NO existen: 404 PGRST205 en las seis, como la base de datos sin migrar', async () => {
  const mock = createMockSupabase({ authed: true });
  for (const t of ['letters', 'letter_chapters', 'letter_photos', 'letter_favorites', 'letter_reads', 'letter_participants']) {
    const r = await call(mock, 'GET', `/rest/v1/${t}?select=id&limit=1`, { token: mock.seedSession.access_token });
    assert.equal(r.status, 404, t);
    assert.equal(r.body.code, 'PGRST205', t);
    assert.match(r.body.message, new RegExp(`public\\.${t}`));
  }
  const post = await call(mock, 'POST', '/rest/v1/letters', { token: mock.seedSession.access_token, json: [{ title: 'x', body: 'y' }], headers: wantOne });
  assert.equal(post.status, 404);
  assert.equal(lettersMissingResponse('/rest/v1/letters').status, 404);
  assert.equal(mock.db.letters, undefined);
});

test('v2: lectura según las políticas (borradores y programadas solo del autor), escritura solo del autor y favoritos propios', async () => {
  const two = createMockSupabase({ authed: true, lettersSchema: 'v2', accounts: [{ id: 'u1', email: 'prueba@example.com', password: DEFAULT_PASSWORD }, { id: 'u2', email: 'ella@example.com', password: DEFAULT_PASSWORD }] });
  const u1 = two.seedSession.access_token;
  const u2 = (await call(two, 'POST', '/auth/v1/token?grant_type=password', { json: { email: 'ella@example.com', password: DEFAULT_PASSWORD } })).body.access_token;
  assert.ok(u1 && u2 && u1 !== u2);

  const mine = await call(two, 'GET', '/rest/v1/letters?select=*&order=created_at.desc', { token: u1 });
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.body.map((l) => l.id).sort(), [letterUuid(1), letterUuid(2), letterUuid(5)].sort());
  const hers = await call(two, 'GET', '/rest/v1/letters?select=*', { token: u2 });
  assert.deepEqual(hers.body.map((l) => l.id).sort(), [letterUuid(1), letterUuid(3), letterUuid(4), letterUuid(5)].sort());
  const anon = await call(two, 'GET', '/rest/v1/letters?select=*');
  assert.equal(anon.status, 401);

  // Crear: el autor sale de la sesión y created_at lo pone la base (aunque la petición lo mande).
  const created = await call(two, 'POST', '/rest/v1/letters?select=*', { token: u1, json: [{ title: 'Nueva', body: 'Texto', created_at: '1999-01-01T00:00:00Z' }], headers: wantOne });
  assert.equal(created.status, 201);
  assert.equal(created.body.author_id, 'u1');
  assert.equal(created.body.status, 'draft');
  assert.notEqual(created.body.created_at, '1999-01-01T00:00:00Z');
  // Otra persona no puede crear a nombre de u1 (RLS WITH CHECK) ni editar/borrar lo ajeno (0 filas, sin error).
  const forged = await call(two, 'POST', '/rest/v1/letters', { token: u2, json: [{ title: 'Falsa', body: 'x', author_id: 'u1' }], headers: wantRows });
  assert.equal(forged.status, 403);
  assert.equal(forged.body.code, '42501');
  const edit = await call(two, 'PATCH', `/rest/v1/letters?id=eq.${letterUuid(1)}`, { token: u2, json: { title: 'hackeada' }, headers: wantRows });
  assert.deepEqual([edit.status, edit.body], [200, []]);
  const del = await call(two, 'DELETE', `/rest/v1/letters?id=eq.${letterUuid(1)}`, { token: u2, headers: wantRows });
  assert.deepEqual([del.status, del.body], [200, []]);
  const protectedEdit = await call(two, 'PATCH', `/rest/v1/letters?id=eq.${letterUuid(1)}`, { token: u1, json: { author_id: 'u2' }, headers: wantRows });
  assert.equal(protectedEdit.status, 403);
  // Favoritos: propios; la clave compuesta evita duplicados (409/23505).
  const fav = await call(two, 'POST', '/rest/v1/letter_favorites?select=*', { token: u1, json: [{ user_id: 'u1', letter_id: 'c1-001' }], headers: wantRows });
  assert.equal(fav.status, 201);
  const dup = await call(two, 'POST', '/rest/v1/letter_favorites', { token: u1, json: [{ user_id: 'u1', letter_id: 'c1-001' }], headers: wantRows });
  assert.deepEqual([dup.status, dup.body.code], [409, '23505']);
  const spoof = await call(two, 'POST', '/rest/v1/letter_favorites', { token: u2, json: [{ user_id: 'u1', letter_id: 'c1-002' }], headers: wantRows });
  assert.equal(spoof.status, 403);
  assert.deepEqual((await call(two, 'GET', '/rest/v1/letter_favorites?select=*', { token: u2 })).body, []);
  assert.equal((await call(two, 'GET', '/rest/v1/letter_favorites?select=*', { token: u1 })).body.length, 1);
  assert.equal(two.db.letters.letters.length, 6);
});

test('v2: filas iniciales propias y participantes limitados al par', async () => {
  const f = makeLetterFixtures();
  f.letters = f.letters.slice(0, 1);
  const mock = createMockSupabase({ authed: true, lettersSchema: 'v2', letters: f, lettersParticipants: ['nadie'] });
  const r = await call(mock, 'GET', '/rest/v1/letters?select=*', { token: mock.seedSession.access_token });
  assert.deepEqual(r.body, []); // quien no está en la lista del par no lee nada
  const w = await call(mock, 'POST', '/rest/v1/letters', { token: mock.seedSession.access_token, json: [{ title: 't', body: 'b' }], headers: wantRows });
  assert.equal(w.status, 403);
});
