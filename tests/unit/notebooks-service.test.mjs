// Pruebas de app/notebooks/notes-service.js con un cliente de Supabase FALSO (ninguna llamada de red): contrato de datos de `notes` (columnas que se
// leen y se escriben), verificación de filas afectadas, sesión obligatoria, esquema antiguo y evento `notes:updated`.
// Uso: node --test "tests/unit/notebooks-service.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { createNotesService, normalizeError, UPDATABLE_COLUMNS } from '../../app/notebooks/notes-service.js';

/** Cliente cuyo `from(tabla)` imita el constructor de consultas de supabase-js. `handler(q)` decide la respuesta { data, error, status }. */
function fakeClient(handler) {
  const calls = [];
  return {
    calls,
    from(table) {
      const q = { table, op: 'select', select: null, filters: [], order: [], range: null, payload: null };
      const b = {
        select(cols) { q.select = cols ?? '*'; return b; },
        order(col, o) { q.order.push([col, o?.ascending === false ? 'desc' : 'asc']); return b; },
        range(a, z) { q.range = [a, z]; return b; },
        eq(col, val) { q.filters.push([col, val]); return b; },
        insert(p) { q.op = 'insert'; q.payload = p; return b; },
        update(p) { q.op = 'update'; q.payload = p; return b; },
        delete() { q.op = 'delete'; return b; },
        then(res, rej) { calls.push(q); return Promise.resolve(handler(q)).then((r) => ({ data: null, error: null, status: 200, ...r })).then(res, rej); },
      };
      return b;
    },
  };
}
const session = (over = {}) => ({ authed: true, userId: 'u1', email: 'prueba@example.com', ...over });
function setup({ handler = () => ({ data: [] }), sess = session(), profilesList = [] } = {}) {
  const client = fakeClient(handler);
  const base = {
    getClient: async () => client,
    getSession: async () => sess,
    onAuthChange: () => () => {},
    fetchProfiles: async () => profilesList,
    fetchProfileById: async (id) => profilesList.find((p) => p.id === id) || null,
  };
  const service = createNotesService({ base });
  return { client, service };
}

test('list: select * ordenado por created_at desc (y id), paginado de 1000 en 1000 y sin duplicados', async () => {
  const page1 = Array.from({ length: 1000 }, (_, i) => ({ id: 3000 - i, content: 'a' }));
  const page2 = [{ id: 1500, content: 'b' }, { id: 3000, content: 'repetida' }];
  const { client, service } = setup({ handler: (q) => ({ data: q.range[0] === 0 ? page1 : page2 }) });
  const res = await service.list();
  assert.equal(res.ok, true);
  assert.equal(res.data.length, 1001);
  assert.deepEqual(client.calls[0].order, [['created_at', 'desc'], ['id', 'desc']]);
  assert.equal(client.calls[0].select, '*');
  assert.deepEqual(client.calls.map((c) => c.range), [[0, 999], [1000, 1999]]);
  assert.ok(client.calls.every((c) => c.table === 'notes' && c.op === 'select'));
});

test('list: un error se devuelve normalizado (sin lanzar) y distingue «sin conexión»', async () => {
  const off = setup({ handler: () => ({ error: { message: 'TypeError: Failed to fetch' }, status: 0 }) });
  const r1 = await off.service.list();
  assert.equal(r1.ok, false);
  assert.equal(r1.error.kind, 'offline');
  const bad = setup({ handler: () => ({ error: { message: 'boom', code: 'XX000' }, status: 500 }) });
  assert.equal((await bad.service.list()).error.kind, 'unknown');
  const thrown = setup({ handler: () => { throw new TypeError('Failed to fetch'); } });
  const r3 = await thrown.service.list();
  assert.equal(r3.ok, false);
  assert.equal(r3.error.kind, 'offline');
});

test('profiles: { byId, byEmail } y nunca falla', async () => {
  const { service } = setup({ profilesList: [{ id: 'u1', email: 'Prueba@Example.com', display_name: 'Prueba' }, { id: 'u2', email: null, display_name: 'Otra' }] });
  const p = await service.profiles();
  assert.equal(p.byId.u1, 'Prueba');
  assert.equal(p.byEmail['prueba@example.com'], 'Prueba');
  assert.equal(p.byId.u2, 'Otra');
  const broken = createNotesService({ base: { getClient: async () => ({}), getSession: async () => session(), onAuthChange() {}, fetchProfiles: async () => { throw new Error('x'); } } });
  assert.deepEqual(await broken.profiles(), { byId: {}, byEmail: {} });
});

test('create: escribe SOLO content, category y la autoría de la sesión; no pide la fila de vuelta', async () => {
  const { client, service } = setup({ profilesList: [{ id: 'u1', email: 'prueba@example.com', display_name: 'Prueba' }] });
  const res = await service.create({ content: 'Hola 🌸\ncon salto', category: 'geral' });
  assert.equal(res.ok, true);
  const call = client.calls[0];
  assert.equal(call.op, 'insert');
  assert.equal(call.select, null, 'sin .select(): misma petición que 1.0');
  assert.deepEqual(call.payload, [{ content: 'Hola 🌸\ncon salto', category: 'geral', author_email: 'prueba@example.com', author_id: 'u1', author_name: 'Prueba' }]);
});

test('create: sin sesión no hay ninguna petición', async () => {
  const { client, service } = setup({ sess: { authed: false, userId: null, email: null } });
  const res = await service.create({ content: 'x', category: 'general' });
  assert.equal(res.ok, false);
  assert.equal(res.error.kind, 'auth');
  assert.equal(client.calls.length, 0);
});

test('create con esquema antiguo: reintenta con las columnas mínimas y lo avisa (partial)', async () => {
  let n = 0;
  const { client, service } = setup({ handler: (q) => (q.op === 'insert' && ++n === 1 ? { error: { message: "Could not find the 'author_name' column of 'notes' in the schema cache" }, status: 400 } : {}) });
  const res = await service.create({ content: 'x', category: 'zamir' });
  assert.equal(res.ok, true);
  assert.equal(res.partial, true);
  assert.deepEqual(client.calls[1].payload, [{ content: 'x', category: 'zamir' }]);
});

test('create: un error que no es de columnas NO se reintenta', async () => {
  const { client, service } = setup({ handler: () => ({ error: { message: 'new row violates row-level security policy', code: '42501' }, status: 403 }) });
  const res = await service.create({ content: 'x', category: 'general' });
  assert.equal(res.ok, false);
  assert.equal(res.error.kind, 'denied');
  assert.equal(client.calls.length, 1);
});

test('update: escribe SOLO `content` (lista blanca) y verifica la fila', async () => {
  assert.deepEqual([...UPDATABLE_COLUMNS], ['content']);
  const { client, service } = setup({ handler: () => ({ data: [{ id: 5, content: 'nuevo', category: 'geral', created_at: '2026-01-01T00:00:00Z', author_id: 'u2' }] }) });
  const res = await service.update(5, 'nuevo');
  assert.equal(res.ok, true);
  assert.equal(res.data.author_id, 'u2', 'la fila devuelta conserva el autor');
  const call = client.calls[0];
  assert.deepEqual(call.payload, { content: 'nuevo' });
  assert.deepEqual(call.filters, [['id', 5]]);
});

test('update y remove: RLS puede filtrar sin error → 0 filas = NO hay éxito falso', async () => {
  const none = setup({ handler: () => ({ data: [] }) });
  const u = await none.service.update(9, 'x');
  assert.equal(u.ok, false);
  assert.equal(u.error.kind, 'denied');
  const r = await none.service.remove(9);
  assert.equal(r.ok, false);
  assert.equal(r.error.kind, 'denied');
});

test('remove: borra por id y verifica; sin sesión no borra', async () => {
  const { client, service } = setup({ handler: () => ({ data: [{ id: 3 }] }) });
  const res = await service.remove(3);
  assert.equal(res.ok, true);
  assert.equal(client.calls[0].op, 'delete');
  assert.deepEqual(client.calls[0].filters, [['id', 3]]);
  const off = setup({ sess: { authed: false } });
  assert.equal((await off.service.remove(3)).ok, false);
  assert.equal(off.client.calls.length, 0);
});

test('normalizeError: clasifica sin sesión, permiso, no encontrado y sin conexión', () => {
  assert.equal(normalizeError({ message: 'JWT expired' }, { status: 401 }).kind, 'auth');
  assert.equal(normalizeError({ message: 'x', code: '42501' }).kind, 'denied');
  assert.equal(normalizeError({ message: 'x' }, { status: 403 }).kind, 'denied');
  assert.equal(normalizeError({ message: 'Failed to fetch' }).kind, 'offline');
  assert.equal(normalizeError({ message: 'raro' }, { status: 500 }).kind, 'unknown');
  assert.equal(normalizeError(null), null);
  assert.equal(String(normalizeError({ message: 'hola' })), 'hola');
});
