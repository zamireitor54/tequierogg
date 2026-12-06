// Servicio de cartas nuevas (app/letters/letter-service.js) contra el Supabase SIMULADO en memoria. Nada toca Supabase real.
// Cubre: esquema ausente (nunca se simula un éxito), borradores solo de su autor, cartas programadas invisibles para la otra persona,
// favoritos y lecturas por usuario, protección de autor/created_at/id y defensa del lado del cliente aunque el RLS fuera más abierto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLetterService, validateLetterInput, letterFromRow, isVisibleTo, isMissingTableError, TITLE_MAX, BODY_MAX } from '../../app/letters/letter-service.js';
import { createReadState } from '../../app/letters/read-state.js';
import { createLettersContent } from '../../app/letters/content.js';
import { lettersFakeClient, fakeBase } from './letters-fake-client.mjs';
import { letterUuid, makeLetterFixtures } from '../e2e/lib/mock-letters.mjs';

const U1 = { id: 'u1', email: 'el@example.com' };
const U2 = { id: 'u2', email: 'ella@example.com' };
const NOW = Date.parse('2026-12-02T12:00:00.000Z');

/** Un servicio con su cliente simulado y un reloj compartido (el de la «base de datos» y el del servicio). */
function make(user = U1, opts = {}) {
  const client = lettersFakeClient({ user, nowMs: NOW, ...opts });
  const clock = { ms: NOW };
  const service = createLetterService({ photos: fakeBase(client), now: () => clock.ms });
  const advance = (ms) => { clock.ms += ms; client.setNow(clock.ms); };
  return { client, service, clock, advance, as: (u) => { client.setUser(u); } };
}
const input = (over = {}) => ({ title: 'Para ti', body: 'Hola, mi niña.', ...over });
const ids = (res) => res.data.map((l) => l.id);

/* ── Esquema: capabilities perezosa, cacheada y honesta ──────────────────────────────────────────────────────────── */
test('capabilities: crear el servicio no pide nada; la primera llamada hace UNA lectura y se cachea', async () => {
  const { client, service } = make();
  assert.equal(client.log.length, 0);
  const [a, b] = await Promise.all([service.capabilities(), service.capabilities()]);
  await service.capabilities();
  assert.deepEqual({ available: a.available, schema: a.schema }, { available: true, schema: 'v2' });
  assert.equal(a, b);
  assert.equal(client.log.length, 1);
  assert.deepEqual([client.log[0].op, client.log[0].table, client.log[0].select, client.log[0].limit], ['select', 'letters', 'id', 1]);
  await service.capabilities({ refresh: true });
  assert.equal(client.log.length, 2);
});

test('capabilities: esquema ausente → legacy (se cachea); fallo de red → unknown (NO se cachea); sin permisos → la tabla existe', async () => {
  const legacy = make(U1, { schema: 'legacy' });
  const caps = await legacy.service.capabilities();
  assert.deepEqual({ available: caps.available, schema: caps.schema }, { available: false, schema: 'legacy' });
  await legacy.service.capabilities();
  assert.equal(legacy.client.log.length, 1);

  const flaky = make();
  flaky.client.failures.push({ table: 'letters', op: 'select', abort: true, times: 1 });
  const first = await flaky.service.capabilities();
  assert.deepEqual({ available: first.available, schema: first.schema }, { available: false, schema: 'unknown' });
  const second = await flaky.service.capabilities(); // reintenta: ya no hay fallo inyectado
  assert.deepEqual({ available: second.available, schema: second.schema }, { available: true, schema: 'v2' });
  assert.equal(flaky.client.log.length, 2);

  const anon = make(null);
  const denied = await anon.service.capabilities();
  assert.deepEqual({ available: denied.available, schema: denied.schema, needsAuth: denied.needsAuth }, { available: true, schema: 'v2', needsAuth: true });
});

test('sin el esquema NADA se simula: publicar, guardar, borrar, favoritos, lecturas, listar y leer devuelven letters_unavailable y no escriben', async () => {
  const { client, service } = make(U1, { schema: 'legacy' });
  const touched = [];
  const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: new Proxy({}, { get: (_, k) => { touched.push(String(k)); return undefined; } }) });
  try {
    const results = await Promise.all([
      service.publish(input()), service.publish(letterUuid(2)), service.saveDraft(input()), service.remove(letterUuid(1)),
      service.toggleFavorite('c1-001'), service.markRead('c1-001'), service.list(), service.get(letterUuid(1)), service.listFavorites(), service.listReads(),
    ]);
    for (const r of results) {
      assert.equal(r.ok, false);
      assert.equal(r.code, 'letters_unavailable');
      assert.equal(r.data, null);
      assert.equal(r.error.status, 503);
      assert.match(r.error.message, /todavía no están disponibles/);
    }
  } finally {
    if (real) Object.defineProperty(globalThis, 'localStorage', real); else delete globalThis.localStorage;
  }
  assert.deepEqual(client.writes(), [], 'ninguna escritura');
  assert.equal(client.log.length, 1, 'solo la sonda de esquema');
  assert.deepEqual(touched, [], 'ningún acceso a localStorage');
});

test('sin sesión: auth_required y ni una sola petición', async () => {
  const { client, service } = make(null);
  for (const r of [await service.publish(input()), await service.saveDraft(input()), await service.list(), await service.get(letterUuid(1)), await service.remove(letterUuid(1)), await service.toggleFavorite('c1-001'), await service.markRead('c1-001')]) {
    assert.equal(r.ok, false);
    assert.equal(r.code, 'auth_required');
    assert.equal(r.status, 401);
  }
  assert.equal(client.log.length, 0);
});

/* ── Validación: el texto no se reescribe ────────────────────────────────────────────────────────────────────────── */
test('validación: título, texto, tipo, fecha y publicación', async () => {
  const { service, client } = make();
  const bad = async (over, code) => { const r = await service.publish(input(over)); assert.equal(r.ok, false, JSON.stringify(over)); assert.equal(r.code, code, JSON.stringify(over).slice(0, 80)); assert.equal(r.status, 422); };
  await bad({ title: '' }, 'invalid_title');
  await bad({ title: '   ' }, 'invalid_title');
  await bad({ title: 'x'.repeat(TITLE_MAX + 1) }, 'invalid_title');
  await bad({ title: 42 }, 'invalid_title');
  await bad({ body: '' }, 'invalid_body');
  await bad({ body: ' \n\t ' }, 'invalid_body');
  await bad({ body: 'x'.repeat(BODY_MAX + 1) }, 'invalid_body');
  await bad({ body: null }, 'invalid_body');
  await bad({ kind: 'secreto' }, 'invalid_kind');
  await bad({ letterDate: '2026-02-30' }, 'invalid_date');
  await bad({ letterDate: 'mañana' }, 'invalid_date');
  await bad({ kind: 'dated' }, 'invalid_date');
  const badPublish = await service.publish(input(), { publishAt: 'cuando sea' });
  assert.equal(badPublish.code, 'invalid_publish_at');
  assert.deepEqual(client.writes(), []);
  assert.equal((await service.publish(input({ title: 'x'.repeat(TITLE_MAX) }))).ok, true);
  assert.equal(validateLetterInput({ title: ' Hola ', body: 'a' }).value.title, 'Hola');
});

test('el texto de la carta se guarda EXACTO (sin trim, emojis y apodos intactos); solo el título pierde espacios de los extremos', async () => {
  const { service, client } = make();
  const body = '  Mi niña ✨\n\n  te quiero, fresita… 💜  \n';
  const r = await service.saveDraft(input({ title: '  Mi carta  ', body }));
  assert.equal(r.ok, true);
  assert.equal(client.tables.letters.find((l) => l.id === r.data.id).body, body);
  assert.equal(client.tables.letters.find((l) => l.id === r.data.id).title, 'Mi carta');
  assert.equal(r.data.text, body);
  assert.equal(r.data.body, body.trim());
  assert.equal(r.data.collection, 'new-letters');
  assert.ok(!('author' in r.data));
});

/* ── Borradores y cartas programadas ─────────────────────────────────────────────────────────────────────────────── */
test('un borrador SOLO lo ve su autor (la otra persona no lo lista ni lo abre)', async () => {
  const { service, as } = make(U1);
  const draft = await service.saveDraft(input({ title: 'Secreto de u1' }));
  assert.equal(draft.ok, true);
  assert.equal(draft.data.isDraft, true);
  assert.equal(draft.data.authorId, 'u1');
  assert.ok(ids(await service.list()).includes(draft.data.id));
  assert.equal((await service.get(draft.data.id)).data.id, draft.data.id);
  as(U2);
  const theirs = await service.list();
  assert.ok(!ids(theirs).includes(draft.data.id));
  assert.ok(!ids(theirs).includes(letterUuid(2)));        // el borrador de u1 del fixture
  const opened = await service.get(draft.data.id);
  assert.equal(opened.ok, false);
  assert.equal(opened.code, 'not_found');
  assert.ok(ids(theirs).includes(letterUuid(3)));          // su propio borrador sí
});

test('una carta PROGRAMADA (publish_at futuro) es invisible para la otra persona hasta su hora y visible para su autora', async () => {
  const { service, as, advance } = make(U2);
  const at = new Date(NOW + 3600e3).toISOString();
  const r = await service.publish(input({ title: 'Para mañana' }), { publishAt: at });
  assert.equal(r.ok, true);
  assert.equal(r.scheduled, true);
  assert.equal(r.data.isScheduled, true);
  assert.equal(r.data.publishAt, at);
  assert.ok(ids(await service.list()).includes(r.data.id));                 // la autora la ve
  as(U1);
  assert.ok(!ids(await service.list()).includes(r.data.id));                // la otra persona NO
  assert.ok(!ids(await service.list()).includes(letterUuid(4)));            // ni la del fixture (2099)
  assert.equal((await service.get(r.data.id)).code, 'not_found');
  advance(3600e3 + 1000);                                                   // llega la hora
  assert.ok(ids(await service.list()).includes(r.data.id));
  const open = await service.get(r.data.id);
  assert.equal(open.ok, true);
  assert.equal(open.data.isScheduled, false);
  assert.ok(!ids(await service.list()).includes(letterUuid(4)));            // la de 2099 sigue oculta
});

test('publicar: un borrador propio pasa a publicado y la otra persona ya lo ve; sin publishAt es inmediato (publish_at null)', async () => {
  const { service, as, client } = make(U1);
  const draft = await service.saveDraft(input({ title: 'Mañana lo publico' }));
  as(U2);
  assert.ok(!ids(await service.list()).includes(draft.data.id));
  as(U1);
  const pub = await service.publish(draft.data.id);
  assert.equal(pub.ok, true);
  assert.equal(pub.data.status, 'published');
  assert.equal(pub.data.isDraft, false);
  assert.equal(pub.scheduled, false);
  assert.equal(client.tables.letters.find((l) => l.id === draft.data.id).publish_at, null);
  as(U2);
  assert.ok(ids(await service.list()).includes(draft.data.id));
  as(U1);
  const past = await service.publish(input({ title: 'Con fecha pasada' }), { publishAt: new Date(NOW - 1000).toISOString() });
  assert.equal(past.scheduled, false); // una hora pasada = ahora
  assert.equal(client.tables.letters.find((l) => l.id === past.data.id).publish_at, null);
  // Publicar una carta de otra persona no está permitido.
  assert.equal((await service.publish(letterUuid(3))).code, 'not_found'); // borrador ajeno: ni se ve
  assert.equal((await service.publish(letterUuid(5))).code, 'not_allowed'); // publicada ajena: se ve pero no es suya
});

test('publicar con id edita y vuelve a publicar la carta propia; saveDraft no despublica una ya publicada', async () => {
  const { service } = make(U1);
  const pub = await service.publish(input({ title: 'Primera versión' }));
  const again = await service.publish(input({ id: pub.data.id, title: 'Segunda versión', body: 'Texto corregido' }));
  assert.equal(again.ok, true);
  assert.equal(again.created, false);
  assert.equal(again.data.title, 'Segunda versión');
  assert.equal(again.data.status, 'published');
  const back = await service.saveDraft(input({ id: pub.data.id, title: 'Otra' }));
  assert.equal(back.ok, false);
  assert.equal(back.code, 'not_allowed');
  assert.match(back.error.message, /ya está publicada/);
});

/* ── Autoría y protección de columnas ───────────────────────────────────────────────────────────────────────────── */
test('solo el autor edita o borra; el otro recibe not_allowed SIN que se envíe la escritura', async () => {
  const { service, client } = make(U2);
  const before = client.writes().length;
  const edit = await service.saveDraft(input({ id: letterUuid(1), title: 'Quiero cambiarla' }));  // carta publicada de u1
  assert.equal(edit.code, 'not_allowed');
  const del = await service.remove(letterUuid(1));
  assert.equal(del.code, 'not_allowed');
  assert.equal(client.writes().length, before);
  assert.equal(client.tables.letters.find((l) => l.id === letterUuid(1)).title, 'Para ti, hoy');
  assert.equal((await service.remove(letterUuid(404))).code, 'not_found');
  assert.equal((await service.remove(letterUuid(2))).code, 'not_found'); // borrador ajeno: ni existe para ella
  const mine = await service.remove(letterUuid(5));
  assert.equal(mine.ok, true);
  assert.ok(!client.tables.letters.some((l) => l.id === letterUuid(5)));
});

test('protección: author_id, created_at, updated_at e id que lleguen en la entrada se ignoran (el autor sale de la sesión)', async () => {
  const { service, client } = make(U1);
  const r = await service.saveDraft({ ...input(), author_id: 'u2', created_at: '1999-01-01T00:00:00.000Z', updated_at: 'x', status: 'published', publish_at: '2000-01-01T00:00:00.000Z', foo: 1 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.ignored.sort(), ['author_id', 'created_at', 'foo', 'publish_at', 'status', 'updated_at']);
  const row = client.tables.letters.find((l) => l.id === r.data.id);
  assert.equal(row.author_id, 'u1');
  assert.equal(row.status, 'draft');
  assert.equal(row.publish_at, null);
  assert.notEqual(row.created_at, '1999-01-01T00:00:00.000Z');
  const createdAt = row.created_at;
  const edited = await service.saveDraft({ ...input({ title: 'Editada' }), id: r.data.id, created_at: '2001-01-01T00:00:00.000Z' });
  assert.equal(edited.ok, true);
  assert.equal(client.tables.letters.find((l) => l.id === r.data.id).created_at, createdAt);
  const wire = client.writes().at(-1);
  assert.deepEqual(Object.keys(wire.payload).sort(), ['chapter_id', 'body', 'kind', 'letter_date', 'publish_at', 'status', 'title'].sort());
});

test('el disparador de guarda de la base (simulado) impide cambiar id, autor y fecha de creación incluso al propio autor; otro autor no toca nada', async () => {
  const { client } = make(U1);
  const own = await client.from('letters').update({ author_id: 'u2' }).eq('id', letterUuid(1)).select('*');
  assert.equal(own.error.code, '42501');
  assert.match(own.error.message, /No se pueden cambiar/);
  assert.equal((await client.from('letters').update({ created_at: '2000-01-01T00:00:00.000Z' }).eq('id', letterUuid(1)).select('*')).error.code, '42501');
  assert.equal((await client.from('letters').update({ id: letterUuid(77) }).eq('id', letterUuid(1)).select('*')).error.code, '42501');
  client.setUser(U2);
  const other = await client.from('letters').update({ title: 'hackeada' }).eq('id', letterUuid(1)).select('*');
  assert.equal(other.error, null);
  assert.deepEqual(other.data, []); // RLS: 0 filas, sin error
  assert.equal(client.tables.letters.find((l) => l.id === letterUuid(1)).title, 'Para ti, hoy');
  const del = await client.from('letters').delete().eq('id', letterUuid(1)).select('id');
  assert.deepEqual(del.data, []);
});

test('si la base de datos filtra la escritura (0 filas) el servicio NO lo da por guardado', async () => {
  const { service, client } = make(U1);
  const stale = client.from.bind(client);
  client.from = (table) => {
    const b = stale(table);
    if (table !== 'letters') return b;
    const upd = b.update.bind(b);
    b.update = (p) => { const r = upd(p); r.eq('id', '00000000-0000-4000-8000-0000000000ff'); return r; }; // el WHERE no encuentra nada
    return b;
  };
  const r = await service.saveDraft(input({ id: letterUuid(2), title: 'No se guardará' }));
  assert.equal(r.ok, false);
  assert.equal(r.code, 'not_updated');
  const stub = createLetterService({ photos: { async getSession() { return { authed: true, userId: 'u1' }; }, async getClient() { return { from: () => ({ select() { return this; }, limit() { return Promise.resolve({ data: [], error: null }); }, insert() { return this; }, single() { return Promise.resolve({ data: null, error: null, status: 201 }); } }) }; } }, now: () => NOW });
  const none = await stub.saveDraft(input());
  assert.equal(none.ok, false);
  assert.equal(none.code, 'not_saved');
});

/* ── Defensa del lado del cliente ───────────────────────────────────────────────────────────────────────────────── */
test('aunque el RLS real fuera MÁS ABIERTO (sin políticas), el servicio no muestra borradores ajenos ni cartas programadas ajenas', async () => {
  const { service, client, as } = make(U1, { rls: 'open' });
  const raw = await client.from('letters').select('*');
  assert.equal(raw.data.length, 5, 'la base de datos «mal configurada» entrega todo');
  const mine = await service.list();
  assert.deepEqual(ids(mine).sort(), [letterUuid(1), letterUuid(2), letterUuid(5)].sort());
  assert.equal((await service.get(letterUuid(3))).code, 'not_found');
  assert.equal((await service.get(letterUuid(4))).code, 'not_found');
  as(U2);
  assert.deepEqual(ids(await service.list()).sort(), [letterUuid(1), letterUuid(3), letterUuid(4), letterUuid(5)].sort());
  assert.equal((await service.get(letterUuid(2))).code, 'not_found');
});

test('isVisibleTo: reglas puras (autor siempre; resto solo publicadas con fecha ya llegada)', () => {
  const row = (o) => ({ author_id: 'u1', status: 'published', publish_at: null, ...o });
  assert.equal(isVisibleTo(row(), 'u2', NOW), true);
  assert.equal(isVisibleTo(row({ status: 'draft' }), 'u2', NOW), false);
  assert.equal(isVisibleTo(row({ status: 'draft' }), 'u1', NOW), true);
  assert.equal(isVisibleTo(row({ publish_at: new Date(NOW + 1).toISOString() }), 'u2', NOW), false);
  assert.equal(isVisibleTo(row({ publish_at: new Date(NOW).toISOString() }), 'u2', NOW), true);
  assert.equal(isVisibleTo(row({ publish_at: 'no es fecha' }), 'u2', NOW), false);
  assert.equal(isVisibleTo(null, 'u1', NOW), false);
  assert.equal(isVisibleTo(row(), null, NOW), true); // publicada
  assert.equal(isVisibleTo(row({ status: 'draft' }), null, NOW), false);
});

test('sin permiso de escritura (no pertenece al par) el error es not_allowed y no se guarda nada', async () => {
  const { service, client } = make(U2, { participants: ['u1'] });
  const r = await service.saveDraft(input());
  assert.equal(r.ok, false);
  assert.equal(r.code, 'not_allowed');
  assert.equal(client.tables.letters.length, 5);
  assert.deepEqual(ids(await service.list()), []); // tampoco lee
});

/* ── Listado ──────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('list: filtros y orden (las cartas con fecha primero, de la más reciente a la más antigua; sin fecha al final)', async () => {
  const { service } = make(U1);
  await service.publish(input({ title: 'Con fecha antigua', kind: 'dated', letterDate: '2026-01-05' }));
  await service.publish(input({ title: 'Con fecha nueva', kind: 'dated', letterDate: '2026-12-24' }));
  const all = await service.list();
  assert.equal(all.ok, true);
  const dated = all.data.filter((l) => l.dateKey);
  assert.deepEqual(dated.map((l) => l.dateKey), [...dated.map((l) => l.dateKey)].sort().reverse());
  assert.equal(all.data.findIndex((l) => !l.dateKey) > all.data.map((l) => !!l.dateKey).lastIndexOf(true), true);
  assert.ok(all.data.every((l, i) => l.order === i && l.number === i + 1));
  assert.deepEqual(ids(await service.list({ kind: 'anniversary' })), [letterUuid(5)]);
  assert.deepEqual((await service.list({ status: 'draft' })).data.map((l) => l.isDraft), [true]);
  assert.deepEqual((await service.list({ mine: true })).data.every((l) => l.authorId === 'u1'), true);
  assert.deepEqual((await service.list({ from: '2026-12-01', to: '2026-12-31' })).data.map((l) => l.dateKey).sort(), ['2026-12-01', '2026-12-24']);
  assert.equal((await service.list({ limit: 2 })).data.length, 2);
  assert.equal((await service.list({ limit: 2 })).truncated, true);
});

/* ── Fotos asociadas ─────────────────────────────────────────────────────────────────────────────────────────────── */
test('fotos asociadas: se guardan por diferencias, se devuelven en orden y una foto inexistente no tira la carta', async () => {
  const { service, client } = make(U1, { photoIds: [1, 2, 3] });
  const r = await service.saveDraft(input({ photoIds: [1, 2] }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.photoIds, [1, 2]);
  assert.deepEqual((await service.get(r.data.id)).data.photoIds, [1, 2]);
  const upd = await service.saveDraft(input({ id: r.data.id, photoIds: [2, 3] }));
  assert.deepEqual(upd.data.photoIds, [2, 3]);
  assert.deepEqual(client.tables.letter_photos.map((p) => p.photo_id).sort(), [2, 3]);
  const keep = await service.saveDraft(input({ id: r.data.id, title: 'Sin tocar fotos' })); // sin photoIds: no se tocan
  assert.deepEqual(keep.data.photoIds, [2, 3]);
  const bad = await service.saveDraft(input({ id: r.data.id, photoIds: [2, 99] }));
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'invalid_reference');
  assert.equal(bad.partial, true);
  assert.equal(bad.data.id, r.data.id); // la carta sí quedó guardada
  const gone = await service.remove(r.data.id);
  assert.equal(gone.ok, true);
  assert.equal(client.tables.letter_photos.length, 0); // on delete cascade
});

/* ── Favoritos y lecturas ─────────────────────────────────────────────────────────────────────────────────────────── */
test('favoritos: alterna, funciona con cartas históricas, es por persona y exige un id estable', async () => {
  const { service, client, as } = make(U1);
  const on = await service.toggleFavorite('c1-001');
  assert.deepEqual([on.ok, on.data], [true, { id: 'c1-001', favorite: true }]);
  assert.deepEqual((await service.toggleFavorite('c1-001')).data.favorite, false);
  assert.equal((await service.toggleFavorite('c1-001', true)).data.favorite, true);
  const same = await service.toggleFavorite('c1-001', true);
  assert.equal(same.unchanged, true);
  assert.equal(client.tables.letter_favorites.length, 1);
  await service.toggleFavorite(letterUuid(1));
  await service.toggleFavorite('monthly-2026-04');
  assert.deepEqual((await service.listFavorites()).data.map((f) => f.id).sort(), ['c1-001', letterUuid(1), 'monthly-2026-04'].sort());
  as(U2);
  assert.deepEqual((await service.listFavorites()).data, []);      // los favoritos de u1 no los ve u2
  assert.equal((await service.toggleFavorite('c1-001')).data.favorite, true);
  assert.equal(client.tables.letter_favorites.length, 4);
  for (const bad of ['', '  ', 'con espacios', 'x'.repeat(65), null, undefined, 12]) assert.equal((await service.toggleFavorite(bad)).code, 'not_found', String(bad));
  as(U1);
  assert.equal((await service.toggleFavorite('c1-001', false)).data.favorite, false);
  assert.equal(client.tables.letter_favorites.filter((f) => f.user_id === 'u2').length, 1); // la de u2 sigue
});

test('lecturas: se marcan una vez (idempotente), por persona; borrar la carta limpia sus favoritos y lecturas', async () => {
  const { service, client, as } = make(U1);
  const own = await service.publish(input({ title: 'Se borrará' }));
  assert.equal((await service.markRead('c1-001')).already, false);
  assert.equal((await service.markRead('c1-001')).already, true);
  await service.markRead(own.data.id);
  await service.toggleFavorite(own.data.id);
  as(U2);
  await service.markRead(own.data.id);
  await service.toggleFavorite(own.data.id);
  assert.deepEqual((await service.listReads()).data.map((r) => r.id), [own.data.id]);
  as(U1);
  assert.deepEqual((await service.listReads()).data.map((r) => r.id).sort(), ['c1-001', own.data.id].sort());
  assert.equal(client.tables.letter_reads.length, 3);
  assert.equal((await service.remove(own.data.id)).ok, true);
  assert.ok(!client.tables.letter_reads.some((r) => r.letter_id === own.data.id));
  assert.ok(!client.tables.letter_favorites.some((r) => r.letter_id === own.data.id));
  assert.equal(client.tables.letter_reads.filter((r) => r.letter_id === 'c1-001').length, 1);
});

test('readRemote cumple el contrato de read-state: lo leído en la cuenta llega al dispositivo y viceversa', async () => {
  const { service, client } = make(U1);
  await service.markRead('c1-010');
  const memory = { data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; } };
  const state = createReadState({ storage: memory, now: () => NOW });
  state.markRead('c1-001'); // solo en este dispositivo
  assert.equal(state.scope().scope, 'device');
  const res = await state.attachRemote(service.readRemote());
  assert.equal(res.ok, true);
  assert.equal(state.scope().scope, 'account');
  assert.equal(state.isRead('c1-010'), true);                   // llegó de la cuenta
  assert.ok(client.tables.letter_reads.some((r) => r.letter_id === 'c1-001')); // subió a la cuenta
  state.markRead('c1-020');
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(client.tables.letter_reads.some((r) => r.letter_id === 'c1-020'));
  // Sin esquema: la sincronización falla de forma silenciosa y el alcance sigue siendo el del dispositivo.
  const legacy = make(U1, { schema: 'legacy' });
  const local = createReadState({ storage: null });
  local.markRead('c1-001');
  const failed = await local.attachRemote(legacy.service.readRemote());
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'letters_unavailable');
  assert.equal(local.scope().scope, 'device');
  assert.equal(local.isRead('c1-001'), true);
});

/* ── Errores de red y utilidades ──────────────────────────────────────────────────────────────────────────────────── */
test('un fallo de red NO lanza: devuelve { ok:false } con el mensaje', async () => {
  const { service, client } = make(U1);
  await service.capabilities();
  client.failures.push({ table: 'letters', op: 'insert', abort: true });
  const r = await service.saveDraft(input());
  assert.equal(r.ok, false);
  assert.match(r.error.message, /Failed to fetch/);
  client.failures.push({ table: 'letters', op: 'select', error: { message: 'boom', code: 'XX000' }, status: 500 });
  const l = await service.list();
  assert.equal(l.ok, false);
  assert.equal(l.code, 'XX000');
});

test('letterFromRow y isMissingTableError', () => {
  const row = { id: 'abc', title: 'T', body: ' texto ', kind: 'dated', status: 'published', author_id: 'u1', chapter_id: null, letter_date: '2026-03-27', publish_at: new Date(NOW + 5000).toISOString(), created_at: 'c', updated_at: 'u' };
  const l = letterFromRow(row, { photoIds: [1], nowMs: NOW, order: 3 });
  assert.deepEqual([l.id, l.collection, l.dateKey, l.text, l.body, l.isScheduled, l.isDraft, l.photoIds, l.order, l.number], ['abc', 'new-letters', '2026-03-27', ' texto ', 'texto', true, false, [1], 3, 4]);
  assert.ok(Object.isFrozen(l));
  assert.equal(letterFromRow({ ...row, letter_date: null }).dateKey, undefined);
  assert.equal(isMissingTableError({ code: 'PGRST205' }), true);
  assert.equal(isMissingTableError({ code: '42P01' }), true);
  assert.equal(isMissingTableError({ message: "Could not find the table 'public.letters' in the schema cache" }), true);
  assert.equal(isMissingTableError({ message: 'permission denied for table letters', code: '42501' }), false);
  assert.equal(isMissingTableError(null), false);
});

test('las cartas nuevas del servicio se pueden mostrar junto a las históricas (content.setCustomLetters)', async () => {
  const { service } = make(U1);
  const pub = await service.publish(input({ title: 'Nueva con fecha', kind: 'dated', letterDate: '2026-12-02', body: 'zarzaparrilla' }));
  const list = await service.list();
  const content = createLettersContent({ loadMessages: async () => ({ dailyMessages: ['Día 1: hola'] }), monthly: {}, today: () => '2026-12-02' });
  await content.load();
  content.setCustomLetters(list.data);
  assert.ok(content.byId(pub.data.id));
  assert.deepEqual(content.forDate('2026-12-02').map((l) => l.id), [pub.data.id]);
  assert.equal(content.search('zarzaparrilla').length, 1);
});

test('fixtures: u1/u2, un borrador de cada uno, una programada y dos publicadas', () => {
  const f = makeLetterFixtures();
  assert.equal(f.letters.length, 5);
  assert.deepEqual(f.letters.map((l) => `${l.author_id}:${l.status}${l.publish_at && Date.parse(l.publish_at) > NOW ? '+futuro' : ''}`), ['u1:published', 'u1:draft', 'u2:draft', 'u2:published+futuro', 'u2:published']);
});
