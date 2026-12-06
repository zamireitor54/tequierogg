// «Mi pequeño rincón» en el navegador, sin red y con datos INVENTADOS: el modelo de «Mis palabras» (historial, días, intercambio en un solo
// lote, comparación por palabras), el resumen honesto de la actividad compartida (abrir ≠ leer; sin datos, «Sin información compartida») y el
// servicio con un cliente simulado (la base decide; sin servidor no se finge nada).
import test from 'node:test';
import assert from 'node:assert/strict';
import { indexRevisions, pendingList, dayContents, monthMarks, swapBatch, dedicationId, newTextId, wordDiff, bogotaLocalToIso, isoToBogotaLocal, sameText } from '../../app/rincon/words-model.js';
import { summarizeActivity, letterProgress, stateChips } from '../../app/rincon/activity.js';
import { createRinconService, DEFAULT_SHARING, SHARE_OPTIONS } from '../../app/rincon/service.js';

const NOW = Date.parse('2026-12-06T15:00:00Z');
const rev = (o) => ({ id: `r-${Math.random().toString(36).slice(2, 8)}`, status: 'published', publish_at: null, created_at: '2026-12-05T10:00:00Z', title: null, date_key: null, body: 'x', notify: 'silent', is_new: false, ...o });

test('historial por texto: borradores, lo programado que aún no llega y la lista de pendientes', () => {
  const rows = [
    rev({ content_id: 'c2-020', status: 'draft', created_at: '2026-12-06T09:00:00Z', date_key: '2026-12-06' }),
    rev({ content_id: 'c2-020', created_at: '2026-12-05T09:00:00Z' }),
    rev({ content_id: 'ded-2026-12-24-2', collection: 'new-letters', publish_at: '2026-12-24T11:00:00Z', date_key: '2026-12-24', is_new: true }),
    rev({ content_id: 'MAL ID' }),
  ];
  const idx = indexRevisions(rows, NOW);
  assert.equal(idx.size, 2, 'un id no válido no entra');
  assert.equal(idx.get('c2-020').history.length, 2);
  assert.equal(idx.get('c2-020').drafts.length, 1);
  assert.equal(idx.get('ded-2026-12-24-2').scheduled.length, 1);
  assert.deepEqual(pendingList(idx).map((p) => p.kind), ['scheduled', 'draft'], 'lo programado primero');
  const day = dayContents([], idx, '2026-12-24');
  assert.equal(day.pending.length, 1, 'un texto nuevo programado ya aparece en su día');
  assert.ok(monthMarks([], idx, '2026-12').get('2026-12-24').pending);
});

test('un día: el mensaje principal es el diario; la dedicatoria y la carta del 11 van aparte', () => {
  const letters = [
    { id: 'c2-020', collection: 'chapter-two', dateKey: '2026-12-06', body: 'principal', order: 19 },
    { id: 'ded-2026-12-06-2', collection: 'new-letters', dateKey: '2026-12-06', body: 'otra', dedication: true, isNew: true, order: 3 },
    { id: 'monthly-2026-12', collection: 'months', dateKey: '2026-12-06', body: 'mes', order: 0 },
  ];
  const d = dayContents(letters, new Map(), '2026-12-06');
  assert.equal(d.main.id, 'c2-020');
  assert.deepEqual(d.others.map((l) => l.id), ['monthly-2026-12', 'ded-2026-12-06-2']);
  const m = monthMarks(letters, new Map(), '2026-12').get('2026-12-06');
  assert.deepEqual([m.main, m.extra, m.edited], [true, 2, true]);
});

test('intercambiar dos días: un lote de dos revisiones (todo o nada), en silencio y sin título fijo para los diarios', () => {
  const a = { id: 'c2-020', collection: 'chapter-two', dateKey: '2026-12-06', body: 'veinte', title: 'Día 20' };
  const b = { id: 'c2-021', collection: 'chapter-two', dateKey: '2026-12-07', body: 'veintiuno', title: 'Día 21' };
  const batch = swapBatch(a, b);
  assert.deepEqual(batch.map((i) => [i.content_id, i.date_key, i.title, i.notify, i.status]), [['c2-020', '2026-12-07', null, 'silent', 'published'], ['c2-021', '2026-12-06', null, 'silent', 'published']]);
  assert.throws(() => swapBatch(a, a));
  assert.throws(() => swapBatch(a, { ...b, dateKey: '2026-12-06' }));
});

test('identificadores nuevos: válidos para la base y sin chocar', () => {
  const re = /^[a-z0-9][a-z0-9-]{1,63}$/;
  assert.equal(dedicationId('2026-12-06', ['ded-2026-12-06-2']), 'ded-2026-12-06-3');
  for (const c of ['love-notes', 'hugs', 'reasons', 'birthday', 'months', 'new-letters']) assert.match(newTextId(c, NOW, 7), re);
  assert.notEqual(newTextId('reasons', NOW, 1), newTextId('reasons', NOW, 2));
  assert.throws(() => newTextId('otra'));
});

test('comparar con el original por palabras: una corrección de ortografía es un cambio pequeño y nada se pierde', () => {
  const parts = wordDiff('Te quiero muchisimo, mi amor.', 'Te quiero muchísimo, mi amor.');
  assert.deepEqual(parts.filter((p) => p.op !== 'same').map((p) => [p.op, p.text]), [['del', 'muchisimo,'], ['add', 'muchísimo,']]);
  assert.equal(parts.filter((p) => p.op !== 'add').map((p) => p.text).join(''), 'Te quiero muchisimo, mi amor.', 'sin lo añadido queda el original');
  assert.equal(parts.filter((p) => p.op !== 'del').map((p) => p.text).join(''), 'Te quiero muchísimo, mi amor.', 'sin lo quitado queda el nuevo');
  const big = wordDiff('a '.repeat(3000), 'b '.repeat(3000), { maxCells: 1000 });
  assert.ok(big.some((p) => p.op === 'del') && big.some((p) => p.op === 'add'), 'un texto enorme no bloquea: se marca entero');
  assert.ok(sameText(' hola ', 'hola'));
});

test('hora de Bogotá (UTC−5, sin horario de verano) ida y vuelta', () => {
  assert.equal(bogotaLocalToIso('2026-12-24T06:00'), '2026-12-24T11:00:00.000Z');
  assert.equal(isoToBogotaLocal('2026-12-24T11:00:00.000Z'), '2026-12-24T06:00');
  assert.equal(bogotaLocalToIso('mañana'), null);
});

test('actividad compartida: abrir no es leer, lo leído se confirma aparte y sin datos se dice «Sin información compartida»', () => {
  const sum = summarizeActivity([
    { kind: 'open', ref: 'c2-020', day: '2026-12-06', occurred_at: '2026-12-06T12:00:00Z' },
    { kind: 'open', ref: 'c2-020', day: '2026-12-06', occurred_at: '2026-12-06T13:00:00Z' },
    { kind: 'favorite', ref: 'c2-019', day: '2026-12-05' },
    { kind: 'visit', ref: '2026-12-06', day: '2026-12-06' },
  ]);
  assert.deepEqual(stateChips(sum.byRef.get('c2-020')).map((c) => c.text), ['Abierto 2 veces'], 'abierto, sin afirmar lectura');
  assert.deepEqual(stateChips(sum.byRef.get('c2-019')).map((c) => c.text), ['Favorito compartido']);
  assert.deepEqual(stateChips(null).map((c) => c.text), ['Sin información compartida']);
  assert.deepEqual(sum.visits, ['2026-12-06']);
  const read = summarizeActivity([{ kind: 'read', ref: 'c2-018', day: '2026-12-04', occurred_at: null }]);
  assert.match(stateChips(read.byRef.get('c2-018'))[0].text, /^Lectura confirmada · /, 'sin hora compartida, solo el día');
});

test('la carta narrada: terminada solo si llegó un «complete» (que exige haberla escuchado); el resto es avance', () => {
  assert.equal(letterProgress([]), null);
  const p = letterProgress([
    { ref: 'carta-bienvenida', day: '2026-12-05', occurred_at: '2026-12-05T01:00:00Z', detail: { state: 'open' } },
    { ref: 'carta-bienvenida', day: '2026-12-05', occurred_at: '2026-12-05T01:01:00Z', detail: { state: 'start', positionMs: 0, durationMs: 1365000, heardMs: 0 } },
    { ref: 'carta-bienvenida', day: '2026-12-05', occurred_at: '2026-12-05T01:20:00Z', detail: { state: 'progress', positionMs: 1365000, durationMs: 1365000, heardMs: 300000 } },
  ]);
  assert.deepEqual([p.opened, p.started, p.completed, p.plays], [true, true, false, 1], 'llegar al final saltando no es terminarla');
  assert.ok(Math.abs(p.heardRatio - 300000 / 1365000) < 1e-9);
});

function fakeClient({ userId = 'u-yo', rows = {}, rpc = {}, token = 'tok' } = {}) {
  const calls = [];
  const builder = (table) => {
    const q = { table, ops: [] };
    const api = new Proxy({}, {
      get(_, op) {
        if (op === 'then') return (res, rej) => Promise.resolve({ data: rows[table] ?? [], error: null }).then(res, rej);
        if (op === 'maybeSingle' || op === 'single') return () => Promise.resolve({ data: (rows[table] ?? [])[0] ?? null, error: null });
        return (...args) => { q.ops.push([op, ...args]); calls.push([table, op, ...args]); return api; };
      },
    });
    return api;
  };
  return {
    calls,
    client: {
      from: builder,
      rpc: (name, args) => { calls.push(['rpc', name, args]); return Promise.resolve(rpc[name] ?? { data: null, error: { message: 'no' } }); },
      auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null } }) },
    },
    userId,
  };
}

test('servicio: autor según la base (un error es «no»), opciones de las dos personas y guardar solo booleanos propios', async () => {
  const f = fakeClient({ rows: { couple_sharing: [{ user_id: 'u-yo', share_reads: true }, { user_id: 'u-otra', share_opens: true }] }, rpc: { zamge_is_author: { data: true, error: null } } });
  const svc = createRinconService({ connect: async () => ({ client: f.client, userId: f.userId }), apiBase: '' });
  assert.equal(await svc.isAuthor(), true);
  const s = await svc.sharing();
  assert.equal(s.mine.share_reads, true);
  assert.equal(s.theirs.share_opens, true);
  assert.equal(s.mine.receive_details, true, 'por omisión los detalles avisan');
  await svc.saveSharing({ share_visits: true, user_id: 'u-otra', share_reads: 'sí' });
  const up = f.calls.find((c) => c[0] === 'couple_sharing' && c[1] === 'upsert');
  assert.equal(up[2].user_id, 'u-yo', 'siempre la cuenta propia');
  assert.equal(up[2].share_visits, true);
  assert.equal('share_reads' in up[2], false, 'lo que no es booleano no se guarda');
  const g = fakeClient({ rpc: { zamge_is_author: { data: null, error: { message: 'x' } } } });
  assert.equal(await createRinconService({ connect: async () => ({ client: g.client, userId: 'u' }) }).isAuthor(), false);
  assert.equal(Object.keys(DEFAULT_SHARING).length, SHARE_OPTIONS.length + 1);
});

test('servicio: sin servidor no se finge nada; con servidor va con la sesión de quien pide', async () => {
  const f = fakeClient();
  const none = createRinconService({ connect: async () => ({ client: f.client, userId: 'u' }), apiBase: '' });
  await assert.rejects(none.sendDetail('abracito'), (e) => e.code === 'sin_servidor');
  const seen = [];
  const svc = createRinconService({ connect: async () => ({ client: f.client, userId: 'u' }), apiBase: 'https://servidor.invalid', fetch: async (url, init) => { seen.push([url, init]); return { ok: true, json: async () => ({ id: 'd1', delivered: 0 }) }; } });
  const r = await svc.sendDetail('besito', 'hola');
  assert.equal(r.id, 'd1');
  assert.equal(seen[0][0], 'https://servidor.invalid/api/detalles');
  assert.equal(seen[0][1].headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(seen[0][1].body), { kind: 'besito', note: 'hola' });
  const err = createRinconService({ connect: async () => ({ client: f.client, userId: 'u' }), apiBase: 'https://servidor.invalid', fetch: async () => ({ ok: false, status: 429, json: async () => ({ error: 'Espera un momentico.', code: 'muy_seguido' }) }) });
  await assert.rejects(err.sendDetail('besito'), (e) => e.code === 'muy_seguido' && e.message === 'Espera un momentico.');
});
