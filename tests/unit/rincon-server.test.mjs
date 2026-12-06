// «Mi pequeño rincón» en el servidor, con una base y un envío SIMULADOS (nada real): versiones vigentes y mensaje del día editado, detalles con
// destinatario correcto, preferencias y frecuencia, aviso de una carta solo para el autor y una vez, espacio digital solo para el autor y con
// caché, y las rutas exigen sesión.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { effectiveRevisions, mainTextFor } = require('../../server/services/revisions.js');
const { createRincon, PLAN_LIMITS } = require('../../server/services/rincon.js');
const { createChapterTwoMessages } = require('../../server/repositories/messages.js');
const { createApp } = require('../../server/app.js');
const { createAuthenticator } = require('../../server/services/session.js');
const { loadConfig } = require('../../server/config.js');

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const AUTOR = '00000000-0000-4000-8000-00000000000a';
const ELLA = '00000000-0000-4000-8000-00000000000b';
const quiet = { log() {}, warn() {}, error() {} };
const NOW = new Date('2026-12-06T12:00:00Z');

/** Base simulada: tablas en memoria y un constructor de consultas con lo que usa el servidor. */
function fakeDb(tables = {}, { rpc = {}, insertError = null } = {}) {
  const db = { tables, writes: [] };
  const query = (name) => {
    const filters = [];
    let op = 'select';
    let payload = null;
    let lim = Infinity;
    const rows = () => (db.tables[name] || []).filter((r) => filters.every((f) => f(r)));
    const run = () => {
      if (op === 'insert') {
        if (insertError) return { data: null, error: insertError };
        const row = { id: `id-${(db.tables[name] || []).length + 1}`, created_at: NOW.toISOString(), ...payload };
        (db.tables[name] ||= []).push(row);
        db.writes.push(['insert', name, row]);
        return { data: [row], error: null };
      }
      if (op === 'update') {
        const hit = rows();
        hit.forEach((r) => Object.assign(r, payload));
        db.writes.push(['update', name, payload, hit.length]);
        return { data: hit, error: null };
      }
      return { data: rows().slice(0, lim), error: null };
    };
    const b = {
      select() { return b; },
      insert(p) { op = 'insert'; payload = p; return b; },
      update(p) { op = 'update'; payload = p; return b; },
      eq(k, v) { filters.push((r) => r[k] === v); return b; },
      is(k, v) { filters.push((r) => (r[k] ?? null) === v); return b; },
      in(k, list) { filters.push((r) => list.includes(r[k])); return b; },
      lte(k, v) { filters.push((r) => r[k] != null && Date.parse(r[k]) <= Date.parse(v)); return b; },
      limit(n) { lim = n; return b; },
      async maybeSingle() { const { data, error } = run(); return { data: data?.[0] ?? null, error }; },
      async single() { const { data, error } = run(); return { data: data?.[0] ?? null, error }; },
      then(ok, ko) { return Promise.resolve(run()).then(ok, ko); },
    };
    return b;
  };
  return { db, client: { from: query, rpc: async (fn) => (rpc[fn] ? rpc[fn]() : { data: null, error: { message: 'sin función' } }) } };
}

const config = loadConfig({ ZAMGE_ALLOWED_USER_IDS: `${AUTOR},${ELLA}`, VAPID_PUBLIC_KEY: 'p', VAPID_PRIVATE_KEY: 'q', ZAMGE_SITE_URL: 'https://sitio.test' }, ROOT);
const fakeNotifier = () => { const sent = []; return { sent, sendToUser: async (userId, payload) => { sent.push({ userId, payload }); return { sent: [{ status: 'sent' }] }; } }; };

/* ── Versiones ─────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('versiones: vale la última publicada cuya hora ya llegó; borradores y programadas futuras no cuentan', () => {
  const rows = [
    { content_id: 'c2-021', status: 'published', body: 'v1', created_at: '2026-12-01T10:00:00Z', published_at: '2026-12-01T10:00:00Z' },
    { content_id: 'c2-021', status: 'published', body: 'v2', created_at: '2026-12-02T10:00:00Z', published_at: '2026-12-02T10:00:00Z' },
    { content_id: 'c2-021', status: 'draft', body: 'borrador', created_at: '2026-12-05T10:00:00Z' },
    { content_id: 'c2-021', status: 'published', body: 'mañana', created_at: '2026-12-03T10:00:00Z', publish_at: '2026-12-07T05:00:00Z' },
  ];
  assert.equal(effectiveRevisions(rows, NOW).get('c2-021').body, 'v2');
  assert.equal(effectiveRevisions(rows, new Date('2026-12-07T06:00:00Z')).get('c2-021').body, 'mañana', 'llegada su hora, la programada manda');
});

test('mensaje principal de una fecha: editado, movido a otra fecha o traído desde otra', () => {
  const originals = [{ id: 'c2-020', date_key: '2026-12-06', body: 'original 20' }];
  assert.deepEqual(mainTextFor('2026-12-06', originals, new Map()), { id: 'c2-020', body: 'original 20', revised: false });
  const edited = new Map([['c2-020', { status: 'published', body: 'editado 20', date_key: '2026-12-06' }]]);
  assert.equal(mainTextFor('2026-12-06', originals, edited).body, 'editado 20');
  const swapped = new Map([['c2-020', { status: 'published', body: 'original 20', date_key: '2026-12-07' }], ['c2-021', { status: 'published', body: 'original 21', date_key: '2026-12-06' }]]);
  assert.deepEqual(mainTextFor('2026-12-06', originals, swapped), { id: 'c2-021', body: 'original 21', revised: true }, 'intercambio: hoy toca el 21');
  const extra = new Map([['dedicatoria-x', { status: 'published', body: 'dedicatoria', date_key: '2026-12-06', is_new: true }]]);
  assert.equal(mainTextFor('2026-12-06', originals, extra).body, 'original 20', 'una dedicatoria adicional no sustituye al mensaje principal');
});

test('aviso diario del segundo capítulo: lleva la versión editada publicada', async () => {
  const { client } = fakeDb({
    chapter_two_texts: [{ id: 'c2-020', collection: 'chapter-two', date_key: '2026-12-06', body: 'original', status: 'approved' }],
    content_revisions: [{ content_id: 'c2-020', collection: 'chapter-two', status: 'published', body: 'la nueva versión', date_key: '2026-12-06', created_at: '2026-12-05T10:00:00Z', published_at: '2026-12-05T10:00:00Z' }],
  });
  const load = createChapterTwoMessages({ supabase: client, now: () => NOW, log: quiet });
  assert.equal(await load('2026-12-06'), 'la nueva versión');
});

/* ── Detalles ──────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('detalles: van SIEMPRE a la otra cuenta, con el nombre de quien envía y sin texto inventado', async () => {
  const { db, client } = fakeDb({ profiles: [{ id: AUTOR, display_name: 'Zamir Pabón' }, { id: ELLA, display_name: 'Geral' }], love_details: [], couple_sharing: [] });
  const notifier = fakeNotifier();
  const rincon = createRincon({ supabase: client, config, notifier, now: () => NOW, log: quiet });
  const r = await rincon.sendDetail(AUTOR, { kind: 'abracito', note: '  ' });
  assert.equal(r.delivered, 1);
  assert.equal(db.tables.love_details[0].to_user, ELLA);
  assert.equal(db.tables.love_details[0].note, null);
  assert.equal(notifier.sent[0].userId, ELLA);
  assert.match(notifier.sent[0].payload.body, /^Zamir te mandó un abracito/);
  assert.match(notifier.sent[0].payload.data.url, /#\/detalle\?id=id-1$/);
  await rincon.sendDetail(ELLA, { kind: 'besito' });
  assert.equal(notifier.sent[1].userId, AUTOR, 'y al revés: funciona desde las dos cuentas');
  await assert.rejects(rincon.sendDetail(AUTOR, { kind: 'cualquiera' }), (e) => e.status === 400);
});

test('detalles: quien no quiere avisos lo recibe en ZAMGE sin aviso; la frecuencia de la base se respeta (429)', async () => {
  const { client } = fakeDb({ profiles: [], love_details: [], couple_sharing: [{ user_id: ELLA, receive_details: false }] });
  const notifier = fakeNotifier();
  const rincon = createRincon({ supabase: client, config, notifier, now: () => NOW, log: quiet });
  const r = await rincon.sendDetail(AUTOR, { kind: 'pensando' });
  assert.deepEqual([r.delivered, r.reason, notifier.sent.length], [0, 'prefiere_sin_aviso', 0]);
  const limited = createRincon({ supabase: fakeDb({ love_details: [] }, { insertError: { code: 'P0001', message: 'demasiados detalles seguidos' } }).client, config, notifier, log: quiet });
  await assert.rejects(limited.sendDetail(AUTOR, { kind: 'besito' }), (e) => e.status === 429 && e.code === 'muy_seguido');
});

/* ── Aviso de una carta publicada ──────────────────────────────────────────────────────────────────────────────────────────── */

test('aviso de carta: solo el autor, solo publicada «con aviso», una sola vez y a la otra cuenta', async () => {
  const rev = { id: '11111111-1111-4111-8111-111111111111', content_id: 'carta-x', collection: 'new-letters', title: 'Para ti', status: 'published', notify: 'push', publish_at: null, published_at: NOW.toISOString(), pushed_at: null, created_by: AUTOR };
  const { client } = fakeDb({ zamge_roles: [{ user_id: AUTOR, role: 'author' }], content_revisions: [rev, { ...rev, id: '22222222-2222-4222-8222-222222222222', notify: 'silent' }] });
  const notifier = fakeNotifier();
  const rincon = createRincon({ supabase: client, config, notifier, now: () => NOW, log: quiet });
  await assert.rejects(rincon.announceRevision(ELLA, rev.id), (e) => e.status === 403);
  await assert.rejects(rincon.announceRevision(AUTOR, '22222222-2222-4222-8222-222222222222'), (e) => e.status === 409, 'publicada en silencio: no avisa');
  const r = await rincon.announceRevision(AUTOR, rev.id);
  assert.deepEqual([r.delivered, notifier.sent[0].userId], [1, ELLA]);
  assert.equal((await rincon.announceRevision(AUTOR, rev.id)).already, true);
  assert.equal(notifier.sent.length, 1);
});

/* ── Espacio digital ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('espacio digital: solo el autor, cifras de la base, límites publicados aparte y caché de 10 minutos', async () => {
  let calls = 0;
  const usage = { buckets: [{ bucket: 'recuerdos', files: 54, bytes: 15718048 }], database_bytes: 14101651 };
  const { client } = fakeDb({ zamge_roles: [{ user_id: AUTOR, role: 'author' }] }, { rpc: { rincon_storage_usage: () => { calls += 1; return { data: usage, error: null }; } } });
  let clock = NOW.getTime();
  const rincon = createRincon({ supabase: client, config, notifier: fakeNotifier(), now: () => new Date(clock), log: quiet });
  await assert.rejects(rincon.storageUsage(ELLA), (e) => e.status === 403);
  const first = await rincon.storageUsage(AUTOR);
  assert.deepEqual([first.usage, first.cached, first.limits.supabase.storageBytes, first.unavailable], [usage, false, 1024 ** 3, ['egress', 'vercel_usage']]);
  assert.equal((await rincon.storageUsage(AUTOR)).cached, true);
  clock += 11 * 60 * 1000;
  await rincon.storageUsage(AUTOR);
  await rincon.storageUsage(AUTOR, { fresh: true });
  assert.equal(calls, 3);
  assert.equal(PLAN_LIMITS.checkedOn, '2026-12-06');
});

/* ── Rutas ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test('rutas del rincón: sin sesión 401; con sesión de una cuenta ajena 403; el autor llega', async () => {
  const tokens = { 'a.a.a': { id: AUTOR }, 'b.b.b': { id: ELLA }, 'c.c.c': { id: '00000000-0000-4000-8000-00000000000c' } };
  const auth = { async getUser(t) { const user = tokens[t]; return user ? { data: { user }, error: null } : { data: { user: null }, error: { status: 401 } }; } };
  const authenticator = createAuthenticator({ auth, allowedUserIds: config.allowedUserIds, log: quiet });
  const { client } = fakeDb({ zamge_roles: [{ user_id: AUTOR, role: 'author' }] }, { rpc: { rincon_storage_usage: () => ({ data: { ok: 1 }, error: null }) } });
  const rincon = createRincon({ supabase: client, config, notifier: fakeNotifier(), now: () => NOW, log: quiet });
  const app = createApp({ config, subscriptions: {}, notifier: {}, authenticator, rincon, root: ROOT, log: quiet });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (route, token, body) => (await fetch(base + route, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })).status;
  try {
    assert.equal(await call('/api/rincon/espacio'), 401);
    assert.equal(await call('/api/detalles', null, { kind: 'abracito' }), 401);
    assert.equal(await call('/api/rincon/avisar', null, { revisionId: 'x' }), 401);
    assert.equal(await call('/api/rincon/espacio', 'c.c.c'), 403);
    assert.equal(await call('/api/rincon/espacio', 'b.b.b'), 403, 'la otra cuenta no ve el espacio');
    assert.equal(await call('/api/rincon/espacio', 'a.a.a'), 200);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
