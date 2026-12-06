// Pruebas de app/gallery/store.js + photo-service.js con un cliente de Supabase SIMULADO en memoria (sin red, sin credenciales,
// sin escrituras reales). Cubre: carga, estado coherente, filtros/orden/grupos memoizados, un solo superGallery:items por cambio de
// DATOS (nunca por filtros), mutaciones (crear/editar/borrar sin borrado optimista), sesión, sesión anunciada por eventos y rendimiento.
// Lo simulado NO prueba RLS ni Supabase reales (eso solo se verifica contra producción con permiso de la dueña).
// Uso: node --test "tests/unit/gallery-store.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, buildUpdate, PREFS_KEY } from '../../app/gallery/store.js';
import { createPhotoService, LOCATION_STORAGE_KEYS, UPDATABLE_COLUMNS } from '../../app/gallery/photo-service.js';
import { PROTECTED_FIELDS, authorLine, authorOf, uploadedAt, memoryDate } from '../../app/gallery/authorship.js';
import { normalize } from '../../app/gallery/filters-core.js';
import { makePhotos, makeProfiles } from '../e2e/lib/mock-supabase.mjs';

/* ── Dobles ───────────────────────────────────────────────────────────────────────────────── */
class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const U1 = Object.freeze({ id: 'u1', email: 'prueba@example.com' });
const OLD_SCHEMA = ['map_location', 'map_lat', 'map_lng', 'created_by', 'author_email', 'author_name'];

/** Ventana de mentira: guarda cada evento que se emite. */
function fakeWin() {
  const target = new EventTarget();
  target.log = [];
  const dispatch = target.dispatchEvent.bind(target);
  target.dispatchEvent = (ev) => { target.log.push({ type: ev.type, detail: ev.detail }); return dispatch(ev); };
  return target;
}

/**
 * Cliente de Supabase simulado (solo lo que usa photo-service): from().select/insert/update/delete/upsert + filtros eq, auth y Storage.
 * Opciones: photos, profiles, user, rls {update, delete}, missing (columnas que «no existen»), photoDelays (ms por lectura de photos).
 */
function fakeClient({ photos = [], profiles = [], user = null, rls = {}, missing = [] } = {}) {
  const db = { photos: photos.map(clone), profiles: profiles.map(clone) };
  const log = [];
  const failures = [];
  const photoDelays = [];
  const authListeners = new Set();
  const files = new Set(db.photos.map((p) => p.path));
  const uploads = [];
  const removes = [];
  const state = { session: user ? { user: { ...user }, access_token: 't' } : null, nextId: 1000, storageFail: false, removeReturnsEmpty: false };

  const take = (table, op) => {
    const f = failures.find((x) => x.table === table && x.op === op && x.times !== 0);
    if (!f) return null;
    if (f.times > 0) f.times -= 1;
    return f;
  };
  const strip = (row) => { if (!missing.length) return row; const o = { ...row }; for (const k of missing) delete o[k]; return o; };
  const cmp = (a, b) => (a === b ? 0 : a === null || a === undefined ? -1 : b === null || b === undefined ? 1 : a < b ? -1 : 1);

  function execute(q) {
    const entry = { op: q.op, table: q.table, filters: q.filters.map((f) => [...f]), payload: clone(q.payload), cols: q.cols, orders: q.orders.map((o) => [...o]), range: q.range, opts: q.opts };
    log.push(entry);
    const fail = take(q.table, q.op);
    if (fail) {
      if (fail.abort) return { throws: new TypeError('Failed to fetch') };
      return { value: { data: null, error: fail.error, status: fail.status || 500 } };
    }
    const rows = db[q.table] || [];
    const match = (r) => q.filters.every(([c, v]) => String(r[c]) === String(v));
    const bad = (obj) => {
      const list = Array.isArray(obj) ? obj : [obj];
      return missing.find((c) => list.some((o) => o && c in o));
    };
    if (q.op === 'select') {
      let out = rows.filter(match).map((r) => strip(clone(r)));
      out.sort((a, b) => { for (const [c, asc] of q.orders) { const d = cmp(a[c], b[c]); if (d) return asc ? d : -d; } return 0; });
      if (q.range) out = out.slice(q.range[0], q.range[1] + 1);
      if (q.limit !== null) out = out.slice(0, q.limit);
      if (q.single) return { value: out.length === 1 ? { data: out[0], error: null, status: 200 } : { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' }, status: 406 } };
      if (q.maybe) return { value: { data: out[0] || null, error: null, status: 200 } };
      return { value: { data: out, error: null, status: 200 } };
    }
    if (q.op === 'insert') {
      const col = bad(q.payload);
      if (col) return { value: { data: null, error: { message: `Could not find the '${col}' column of 'photos' in the schema cache`, code: 'PGRST204' }, status: 400 } };
      if (rls.insert === false) return { value: { data: null, error: { message: 'new row violates row-level security policy for table "photos"', code: '42501' }, status: 403 } };
      const created = q.payload.map((r) => ({ id: state.nextId++, created_at: new Date().toISOString(), ...r }));
      db[q.table].push(...created);
      return { value: { data: q.single ? created[0] : created, error: null, status: 201 } };
    }
    if (q.op === 'update') {
      const col = bad(q.payload);
      if (col) return { value: { data: null, error: { message: `Could not find the '${col}' column of 'photos' in the schema cache`, code: 'PGRST204' }, status: 400 } };
      const affected = rls.update === false ? [] : rows.filter(match);
      for (const r of affected) Object.assign(r, q.payload);
      return { value: { data: q.returning ? affected.map((r) => strip(clone(r))) : null, error: null, status: 200 } };
    }
    if (q.op === 'delete') {
      const affected = rls.delete === false ? [] : rows.filter(match);
      db[q.table] = rows.filter((r) => !affected.includes(r));
      return { value: { data: q.returning ? affected.map((r) => ({ id: r.id })) : null, error: null, status: 200 } };
    }
    if (q.op === 'upsert') {
      const list = [].concat(q.payload);
      for (const obj of list) {
        const i = rows.findIndex((r) => r.id === obj.id);
        if (i >= 0) Object.assign(rows[i], obj); else rows.push({ ...obj });
      }
      return { value: { data: null, error: null, status: 201 } };
    }
    return { value: { data: null, error: { message: 'operación desconocida' }, status: 400 } };
  }

  function builder(table) {
    const q = { table, op: 'select', filters: [], orders: [], range: null, limit: null, single: false, maybe: false, payload: null, returning: false, opts: null, cols: undefined };
    const b = {
      select(cols) { if (q.op === 'select') q.cols = cols; else q.returning = true; return b; },
      order(col, o = {}) { q.orders.push([col, o.ascending !== false]); return b; },
      range(a, z) { q.range = [a, z]; return b; },
      limit(n) { q.limit = n; return b; },
      eq(c, v) { q.filters.push([c, v]); return b; },
      insert(r) { q.op = 'insert'; q.payload = r; return b; },
      update(p) { q.op = 'update'; q.payload = p; return b; },
      delete() { q.op = 'delete'; return b; },
      upsert(p, o) { q.op = 'upsert'; q.payload = p; q.opts = o; return b; },
      single() { q.single = true; return b; },
      maybeSingle() { q.maybe = true; return b; },
      then(res, rej) {
        // La respuesta se calcula al pedirla (como el servidor) y tarda lo que diga photoDelays en llegar.
        const delay = q.table === 'photos' && q.op === 'select' ? (photoDelays.length ? photoDelays.shift() : 0) : 0;
        const out = execute(q);
        const done = Promise.resolve().then(async () => { if (delay) await sleep(delay); if (out.throws) throw out.throws; return out.value; });
        return done.then(res, rej);
      },
    };
    return b;
  }

  const emit = (event, session) => { for (const fn of [...authListeners]) fn(event, session); };
  const client = {
    db, log, failures, photoDelays, files, uploads, removes, state,
    from: (table) => builder(table),
    auth: {
      async getSession() { return { data: { session: state.session }, error: null }; },
      onAuthStateChange(cb) { authListeners.add(cb); return { data: { subscription: { unsubscribe: () => authListeners.delete(cb) } } }; },
      async signInWithPassword({ email, password }) {
        if (password !== 'ok') return { data: { session: null, user: null }, error: { message: 'Invalid login credentials', code: 'invalid_credentials', status: 400 } };
        state.session = { user: { id: 'u1', email }, access_token: 't' };
        emit('SIGNED_IN', state.session);
        return { data: { session: state.session, user: state.session.user }, error: null };
      },
      async signOut() { state.session = null; emit('SIGNED_OUT', null); return { error: null }; },
    },
    storage: {
      from: (bucket) => ({
        async upload(path, body, opts = {}) {
          uploads.push({ bucket, path, opts });
          if (files.has(path) && !opts.upsert) return { data: null, error: { message: 'The resource already exists', statusCode: '409', status: 400 } };
          files.add(path);
          return { data: { path }, error: null };
        },
        async remove(paths) {
          removes.push({ bucket, paths: [...paths] });
          if (state.storageFail) return { data: null, error: { message: 'storage caído' } };
          if (state.removeReturnsEmpty) return { data: [], error: null };
          return { data: paths.filter((p) => files.delete(p)).map((name) => ({ name })), error: null };
        },
        getPublicUrl: (path) => ({ data: { publicUrl: `https://prueba.supabase.test/storage/v1/object/public/${bucket}/${path}` } }),
      }),
    },
    setUser(u) { state.session = u ? { user: { ...u }, access_token: 't' } : null; },
    emitAuth: emit,
    writes: () => log.filter((l) => l.op !== 'select'),
    reads: (table) => log.filter((l) => l.op === 'select' && l.table === table),
  };
  return client;
}

/** LCG determinista para la semilla del orden «al azar». */
function lcg(seed = 7) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }

function setup({ photos = makePhotos(54), profiles = makeProfiles(), user = null, rls, missing, storage = new FakeStorage(), loadUpload } = {}) {
  const client = fakeClient({ photos, profiles, user, rls, missing });
  const win = fakeWin();
  const service = createPhotoService({ client, win, storage });
  const store = createStore({ service, win, storage, random: lcg(11), loadUpload });
  const events = (type) => win.log.filter((e) => e.type === type);
  return { client, win, storage, service, store, events, items: () => events('superGallery:items') };
}

const quiet = async (fn) => {
  const w = console.warn; const e = console.error;
  console.warn = () => {}; console.error = () => {};
  try { return await fn(); } finally { console.warn = w; console.error = e; }
};
const waitFor = async (cond, ms = 400) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('waitFor: tiempo agotado'); await sleep(5); } };

/* ── Carga y estado ───────────────────────────────────────────────────────────────────────── */
test('init: carga 54 recuerdos con las consultas de 1.0, estado coherente y un solo superGallery:items', async () => {
  const t = setup();
  assert.equal(t.store.getState().status, 'idle');
  await t.store.init();
  const s = t.store.getState();
  assert.equal(s.status, 'ready');
  assert.equal(s.error, null);
  assert.equal(s.items.length, 54);
  assert.equal(s.byId.size, 54);
  assert.deepEqual({ ...s.counts }, { total: 54, results: 54 });
  assert.equal(s.results.length, 54);
  assert.equal(t.store.get(1).id, 1);
  assert.equal(t.store.get('1'), t.store.get(1));
  assert.equal(t.store.get(99999), null);
  assert.equal(t.items().length, 1, 'un solo superGallery:items al cargar');
  assert.equal(t.items()[0].detail.items, s.items);
  // Mismas consultas que la primera versión
  const [pq] = t.client.reads('photos');
  assert.equal(pq.cols, '*');
  assert.deepEqual(pq.orders[0], ['created_at', false]);
  const [fq] = t.client.reads('profiles');
  assert.equal(fq.cols, 'id, email, display_name');
  assert.deepEqual(fq.orders, [['display_name', true]]);
  assert.equal(t.client.writes().length, 0, 'cargar no escribe nada');
  assert.equal(t.win.supabaseClient, undefined, 'el cliente no se publica como global');
  // Campos derivados
  const it = s.items[0];
  assert.equal(typeof it._ts, 'number'); assert.equal(typeof it._key, 'string'); assert.equal(typeof it._v2, 'boolean');
  // Orden por defecto: recientes primero
  for (let i = 1; i < s.results.length; i += 1) assert.ok(s.results[i - 1]._ts >= s.results[i]._ts);
  // Facetas (de TODOS los recuerdos)
  assert.ok(s.facets.years.every(Number.isInteger));
  assert.equal(s.facets.albums.reduce((n, a) => n + a.count, 0), s.items.filter((x) => x.album).length);
});

test('init es idempotente y las instantáneas del estado son de solo lectura', async () => {
  const t = setup();
  const a = t.store.init(); const b = t.store.init();
  assert.equal(a, b);
  await a; await t.store.init();
  assert.equal(t.client.reads('photos').length, 1);
  const s = t.store.getState();
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.query) && Object.isFrozen(s.session) && Object.isFrozen(s.counts));
  assert.throws(() => { s.status = 'x'; }, TypeError);
});

test('init con error: status error con mensaje en español, sin lanzar; refresh recupera y emite una vez', async () => {
  const t = setup();
  t.client.failures.push({ table: 'photos', op: 'select', times: 1, error: { message: 'boom', code: 'XX' }, status: 500 });
  await quiet(() => t.store.init());
  let s = t.store.getState();
  assert.equal(s.status, 'error');
  assert.match(s.error, /No pudimos cargar/);
  assert.equal(s.items.length, 0);
  assert.equal(t.items().length, 0);
  const r = await t.store.refresh();
  assert.ok(r.ok);
  s = t.store.getState();
  assert.equal(s.status, 'ready'); assert.equal(s.error, null); assert.equal(s.items.length, 54);
  assert.equal(t.items().length, 1);
});

test('init si el SDK no carga: status error, sin lanzar', async () => {
  const win = fakeWin();
  const service = createPhotoService({ win, storage: new FakeStorage(), loadSdk: async () => { throw new Error('sin red'); } });
  const store = createStore({ service, win, storage: new FakeStorage() });
  await quiet(() => store.init());
  assert.equal(store.getState().status, 'error');
  assert.match(store.getState().error, /No pudimos cargar/);
});

test('notificaciones: claves cambiadas, immediate, baja y orden con reentrada', async () => {
  const t = setup();
  const calls = [];
  const off = t.store.subscribe((s, ch) => calls.push([...ch].sort().join(',')));
  await t.store.init();
  assert.deepEqual(calls, ['status', 'items,results,status'], 'anónimo: cargando y listo');
  off();
  t.store.setQuery({ text: 'a' });
  assert.equal(calls.length, 2, 'tras darse de baja no recibe nada');

  let got = null;
  t.store.subscribe((s, ch) => { got = [s.status, ch.size]; }, { immediate: true });
  assert.equal(got[0], 'ready'); assert.ok(got[1] >= 8);

  const t2 = setup();
  const seen = [];
  let nested = false;
  t2.store.subscribe((s) => { if (!nested && s.status === 'ready') { nested = true; t2.store.setQuery({ text: 'madrid' }); } });
  t2.store.subscribe((s) => seen.push(s.query.text));
  await t2.store.init();
  assert.deepEqual(seen.slice(-2), ['', 'madrid'], 'las notificaciones llegan en orden, sin entrelazarse');

  const t3 = setup();
  const okSeen = [];
  t3.store.subscribe(() => { throw new Error('oyente roto'); });
  t3.store.subscribe((s) => okSeen.push(s.status));
  await quiet(() => t3.store.init());
  assert.deepEqual(okSeen, ['loading', 'ready'], 'un oyente que falla no impide los demás');
});

/* ── Filtros, orden, alcance, modo, densidad ──────────────────────────────────────────────── */
test('filtros: counts total vs results, sin superGallery:items, facetas estables y resultados con la misma identidad si no cambian', async () => {
  const t = setup({ photos: makePhotos(120, {}) });
  await t.store.init();
  const base = t.store.getState();
  const evs = t.items().length;
  t.store.setQuery({ text: 'madrid' });
  const s = t.store.getState();
  assert.equal(s.counts.total, 120);
  assert.ok(s.counts.results > 0 && s.counts.results < 120);
  assert.equal(s.counts.results, s.results.length);
  assert.ok(s.results.every((it) => it._key.includes('madrid')));
  assert.equal(s.items, base.items, 'los datos no cambian al filtrar');
  assert.equal(s.facets, base.facets, 'las facetas son de todos los recuerdos');
  t.store.setQuery({ place: 'Mosquera' });
  t.store.setQuery({ year: 2025, month: '6' });
  t.store.setQuery({ from: '2026-03-01', to: '2026-01-01' });
  assert.equal(t.store.getState().query.from, '2026-01-01', 'rango invertido se corrige');
  t.store.clearFilters();
  const cleared = t.store.getState();
  assert.equal(cleared.results.length, 120);
  assert.equal(cleared.query.text, ''); assert.equal(cleared.query.year, ''); assert.equal(cleared.query.sort, 'recent');
  assert.equal(t.items().length, evs, 'ningún filtro emite superGallery:items');

  // Misma consulta efectiva → no notifica
  let n = 0; t.store.subscribe(() => { n += 1; });
  t.store.setQuery({ text: '' }); t.store.setQuery({ year: 'x' }); t.store.setQuery({ text: 'ella@gmail.com' });
  assert.equal(n, 0, 'un correo del autocompletado se descarta y no cambia nada');

  // Dos búsquedas sin resultados comparten el mismo arreglo vacío (results no cambia)
  t.store.setQuery({ text: 'zzzzzz' });
  const changed = []; t.store.subscribe((_s, ch) => changed.push([...ch]));
  t.store.setQuery({ text: 'qqqqqq' });
  assert.ok(!changed[0].includes('results'));
});

test('orden: reshuffle solo reordena en «al azar»; la semilla no refiltra', async () => {
  const t = setup({ photos: makePhotos(60, {}) });
  await t.store.init();
  const seeds = []; const changes = [];
  t.store.subscribe((s, ch) => { seeds.push(s.query.seed); changes.push([...ch]); });
  t.store.reshuffle();
  assert.ok(changes[0].includes('query') && !changes[0].includes('results'), 'en recientes no cambia el orden');
  t.store.setQuery({ sort: 'oldest' });
  const old = t.store.getState().results;
  for (let i = 1; i < old.length; i += 1) assert.ok(old[i - 1]._ts <= old[i]._ts);
  t.store.setQuery({ sort: 'random' });
  const a = t.store.getState().results.map((x) => x.id);
  t.store.reshuffle();
  const b = t.store.getState().results.map((x) => x.id);
  assert.notDeepEqual(a, b, 'al azar con otra semilla da otro orden');
  assert.deepEqual([...a].sort((x, y) => x - y), [...b].sort((x, y) => x - y), 'mismos recuerdos');
  assert.notEqual(seeds.at(-1), seeds.at(-2));
  t.store.setQuery({ sort: 'inexistente' });
  assert.equal(t.store.getState().query.sort, 'random');
});

test('alcance y modo: openScope filtra, setMode lo cierra, clearFilters lo conserva', async () => {
  const t = setup({ photos: makePhotos(80, {}) });
  await t.store.init();
  const album = t.store.getState().facets.albums[0].name;
  t.store.setMode('albums');
  t.store.openScope({ type: 'album', value: album });
  let s = t.store.getState();
  assert.equal(s.mode, 'albums');
  assert.deepEqual({ ...s.scope }, { type: 'album', value: album });
  assert.ok(s.results.length > 0 && s.results.every((it) => normalize(it.album) === normalize(album)));
  assert.equal(s.counts.total, 80);
  t.store.setQuery({ text: 'zzzz-no-existe' });
  t.store.clearFilters();
  s = t.store.getState();
  assert.equal(s.mode, 'albums'); assert.ok(s.scope, 'clearFilters conserva modo y alcance');
  assert.equal(s.query.text, '');
  t.store.openScope({ type: 'fecha', value: 'x' }); t.store.openScope({ type: 'date', value: '2026-13' }); t.store.openScope({ type: 'album', value: '  ' });
  assert.equal(t.store.getState().scope.value, album, 'alcances inválidos se ignoran');
  t.store.closeScope();
  assert.equal(t.store.getState().scope, null);
  assert.equal(t.store.getState().results.length, 80);
  t.store.openScope({ type: 'date', value: '2026-06' });
  assert.ok(t.store.getState().results.every((it) => it.date?.startsWith('2026-06')));
  t.store.setMode('places');
  assert.equal(t.store.getState().scope, null, 'cambiar de modo cierra el alcance');
  t.store.setMode('nada');
  assert.equal(t.store.getState().mode, 'places');
});

test('densidad: se guarda en zamge.gallery.prefs.v1 y se recupera; tolera almacenamiento roto', async () => {
  const storage = new FakeStorage();
  const t = setup({ storage });
  assert.equal(t.store.getState().density, 'clean');
  t.store.setDensity('detailed');
  assert.deepEqual(JSON.parse(storage.getItem(PREFS_KEY)), { density: 'detailed' });
  assert.equal(PREFS_KEY, 'zamge.gallery.prefs.v1');
  t.store.setDensity('inventada');
  assert.equal(t.store.getState().density, 'detailed');
  const t2 = setup({ storage });
  assert.equal(t2.store.getState().density, 'detailed');
  storage.setItem(PREFS_KEY, '{no es json');
  assert.equal(setup({ storage }).store.getState().density, 'clean');
  const broken = { getItem: () => { throw new Error('bloqueado'); }, setItem: () => { throw new Error('bloqueado'); } };
  const t3 = setup({ storage: broken });
  t3.store.setDensity('detailed');
  assert.equal(t3.store.getState().density, 'detailed');
});

test('grupos: álbumes, fechas y lugares sobre los resultados, memoizados', async () => {
  const t = setup({ photos: makePhotos(90, {}) });
  await t.store.init();
  const al = t.store.groups.albums();
  assert.ok(al.length > 1);
  assert.equal(t.store.groups.albums(), al, 'misma lista → mismo resultado');
  assert.ok(al.every((g) => g.key && g.label && g.count === g.items.length && g.cover));
  assert.ok(Object.isFrozen(al));
  const dates = t.store.groups.dates();
  assert.ok(dates.length > 1 && dates.every((g) => typeof g.label === 'string' && g.count > 0));
  const places = t.store.groups.places();
  assert.ok(places.length > 1);
  const total = (gs) => gs.reduce((n, g) => n + g.count, 0);
  assert.ok(total(places) <= 90);
  t.store.setQuery({ text: 'madrid' });
  const filtered = t.store.groups.places();
  assert.notEqual(filtered, places);
  assert.ok(total(filtered) <= t.store.getState().results.length);
  const explicit = t.store.groups.albums(t.store.getState().items);
  assert.equal(explicit.reduce((n, g) => n + g.count, 0), t.store.getState().items.filter((x) => x.album).length);
});

test('rendimiento: 1000 recuerdos filtran en menos de 20 ms tras el primer índice', async () => {
  const t = setup({ photos: makePhotos(1000, {}) });
  const t0 = performance.now();
  await t.store.init();
  const initMs = performance.now() - t0;
  assert.equal(t.store.getState().items.length, 1000);
  t.store.setQuery({ text: 'calentar' }); t.store.setQuery({ text: '' }); // primer recorrido
  const times = [];
  const run = (fn) => { const a = performance.now(); fn(); times.push(performance.now() - a); };
  for (const text of ['ma', 'cum', 'bog', '2025', 'atardecer', 'lluvia', 'zzz', '']) run(() => t.store.setQuery({ text }));
  run(() => t.store.setQuery({ sort: 'oldest' }));
  run(() => t.store.setQuery({ sort: 'random' }));
  run(() => t.store.reshuffle());
  run(() => t.store.setQuery({ sort: 'recent', year: 2025 }));
  run(() => t.store.clearFilters());
  run(() => t.store.setMode('albums'));
  run(() => t.store.groups.albums());
  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  assert.ok(median < 20, `mediana ${median.toFixed(2)} ms (carga inicial ${initMs.toFixed(0)} ms)`);
  assert.ok(sorted.at(-1) < 100, `peor caso ${sorted.at(-1).toFixed(2)} ms`);
});

/* ── Autores y ubicaciones heredadas ──────────────────────────────────────────────────────── */
test('autor y ubicación: el perfil manda; el mapa local solo completa si hay punto guardado', async () => {
  const photos = makePhotos(6).map((p, i) => ({ ...p, id: i + 1, map_location: null, map_lat: null, map_lng: null, created_by: i === 5 ? 'x9' : 'u1', author_name: 'Nombre viejo' }));
  const storage = new FakeStorage();
  storage.setItem(LOCATION_STORAGE_KEYS.points, JSON.stringify({ 1: { lat: 4.5, lng: -74.1 }, 3: { lat: 'x', lng: 1 } }));
  storage.setItem(LOCATION_STORAGE_KEYS.labels, JSON.stringify({ 1: 'Parque', 2: 'Solo etiqueta', 3: 'Punto roto' }));
  const t = setup({ photos, storage, profiles: [{ id: 'u1', email: 'prueba@example.com', display_name: 'Zamir' }] });
  await t.store.init();
  assert.equal(t.store.get(1).author_name, 'Zamir');
  assert.equal(t.store.get(6).author_name, 'Nombre viejo', 'sin perfil se queda con el nombre de la foto');
  assert.equal(t.store.get(1).map_location, 'Parque'); assert.equal(t.store.get(1).map_lat, 4.5);
  assert.equal(t.store.get(2).map_location, null, 'etiqueta sin punto no se usa');
  assert.equal(t.store.get(3).map_location, null, 'punto no numérico no se usa');
  // La carga nunca reescribe lo guardado en el navegador
  assert.equal(JSON.parse(storage.getItem(LOCATION_STORAGE_KEYS.points))['3'].lat, 'x');
});

/* ── buildUpdate ──────────────────────────────────────────────────────────────────────────── */
test('buildUpdate: solo lo pedido, textos limpios, fecha local válida, coordenadas en pareja', () => {
  assert.deepEqual(buildUpdate({ caption: '  hola  ', album: '   ', place: null }, {}).db, { caption: 'hola', album: null, place: null });
  assert.deepEqual(buildUpdate({ date: '2026-07-13' }, {}).db, { date: '2026-07-13' });
  assert.deepEqual(buildUpdate({ date: '' }, {}).db, { date: null });
  const bad = buildUpdate({ date: '2026-02-31' }, {});
  assert.equal(bad.error.ok, false); assert.equal(bad.error.code, 'invalid_date');
  assert.deepEqual(buildUpdate({ id: 7, url: 'x', created_at: 'y', path: 'z', _ts: 1, foo: 1 }, {}).db, {}, 'solo columnas editables');
  assert.deepEqual(buildUpdate({ created_by: 'u2', author_email: 'a@b.co', author_name: 'Otra' }, {}).db, {}, 'el autor ya no es editable (Misión 03.1)');
  assert.deepEqual(buildUpdate({ map_lat: 5 }, { map_lat: 1, map_lng: 2 }).db, { map_lat: 5, map_lng: 2 });
  assert.deepEqual(buildUpdate({ map_lat: '4.5', map_lng: '-74' }, {}).db, { map_lat: 4.5, map_lng: -74 });
  assert.deepEqual(buildUpdate({ map_lat: 'x' }, { map_lat: 1, map_lng: 2 }).db, { map_lat: null, map_lng: null });
  assert.deepEqual(buildUpdate({ map_location: 'Café' }, { map_lat: 1, map_lng: 2 }).db, { map_location: 'Café' }, 'solo el nombre: no toca coordenadas');
  assert.equal(buildUpdate({ map_location: 'A' }, {}).mapTouched, true);
  assert.equal(buildUpdate({ caption: 'A' }, {}).mapTouched, false);
});

/* ── updatePhoto ──────────────────────────────────────────────────────────────────────────── */
test('updatePhoto: escribe solo lo indicado, conserva coordenadas, un solo superGallery:items, otros recuerdos intactos', async () => {
  const t = setup({ user: U1 });
  await t.store.init();
  const before = t.store.get(1);
  const other = t.store.get(2);
  const ev0 = t.items().length;
  const res = await t.store.updatePhoto(1, { caption: '  Nuevo texto  ', place: 'Bogotá' });
  assert.equal(res.ok, true);
  const [upd] = t.client.writes();
  assert.equal(upd.op, 'update');
  assert.deepEqual(upd.payload, { caption: 'Nuevo texto', place: 'Bogotá' }, 'sin coordenadas ni nada más');
  assert.deepEqual(upd.filters, [['id', 1]]);
  const after = t.store.get(1);
  assert.equal(res.item, after);
  assert.equal(after.caption, 'Nuevo texto'); assert.equal(after.place, 'Bogotá');
  assert.ok(after._key.includes('bogota') && after._key.includes('nuevo texto'));
  assert.equal(after.map_lat, before.map_lat); assert.equal(after.map_location, before.map_location);
  assert.equal(t.store.get(2), other, 'los demás objetos no se tocan');
  assert.equal(t.items().length, ev0 + 1);
  assert.equal(t.storage.getItem(LOCATION_STORAGE_KEYS.points), null, 'sin tocar el mapa no se escribe en el navegador');
  assert.equal(t.store.getState().results.find((r) => r.id === 1), after);
  // Sin cambios reales: no se escribe de nuevo ni se emite
  const again = await t.store.updatePhoto(1, {});
  assert.equal(again.ok, true); assert.equal(again.unchanged, true);
  assert.equal(t.client.writes().length, 1);
  assert.equal(t.items().length, ev0 + 1);
});

test('updatePhoto: ubicación — guarda solo la de esa foto en el navegador, nunca pierde las demás, y avisa al mapa', async () => {
  const storage = new FakeStorage();
  storage.setItem(LOCATION_STORAGE_KEYS.points, JSON.stringify({ 7: { lat: 1, lng: 2 }, 9: { lat: 3, lng: 4 } }));
  storage.setItem(LOCATION_STORAGE_KEYS.labels, JSON.stringify({ 7: 'Siete', 9: 'Nueve' }));
  const t = setup({ user: U1, storage });
  await t.store.init();
  const res = await t.store.updatePhoto(1, { map_location: 'Cartagena', map_lat: 10.4, map_lng: -75.5 });
  assert.equal(res.ok, true);
  assert.deepEqual(t.client.writes()[0].payload, { map_location: 'Cartagena', map_lat: 10.4, map_lng: -75.5 });
  let points = JSON.parse(storage.getItem(LOCATION_STORAGE_KEYS.points));
  let labels = JSON.parse(storage.getItem(LOCATION_STORAGE_KEYS.labels));
  assert.deepEqual(points['1'], { lat: 10.4, lng: -75.5 });
  assert.deepEqual(points['7'], { lat: 1, lng: 2 }); assert.deepEqual(points['9'], { lat: 3, lng: 4 });
  assert.equal(labels['1'], 'Cartagena'); assert.equal(labels['7'], 'Siete');
  const focus = t.events('memory-map:focus-place');
  assert.equal(focus.length, 1);
  assert.deepEqual(focus[0].detail, { place: 'Cartagena', photoId: 1 });
  // Borrarla
  const cleared = await t.store.updatePhoto(1, { map_location: null, map_lat: null, map_lng: null });
  assert.equal(cleared.ok, true);
  points = JSON.parse(storage.getItem(LOCATION_STORAGE_KEYS.points));
  labels = JSON.parse(storage.getItem(LOCATION_STORAGE_KEYS.labels));
  assert.ok(!('1' in points) && !('1' in labels));
  assert.deepEqual(points['7'], { lat: 1, lng: 2 }, 'las otras ubicaciones siguen ahí');
  assert.equal(t.store.get(1).map_location, null); assert.equal(t.store.get(1).map_lat, null);
  assert.equal(t.events('memory-map:focus-place').length, 1, 'al borrar no hay lugar al que ir');
});

test('updatePhoto: validaciones y rechazos sin escribir ni emitir', async () => {
  const t = setup({ user: U1, rls: { update: false } });
  await t.store.init();
  const ev0 = t.items().length;
  const snapshot = t.store.getState();
  assert.equal((await t.store.updatePhoto(99999, { caption: 'x' })).code, 'not_found');
  const bad = await t.store.updatePhoto(1, { date: '2026-02-31' });
  assert.equal(bad.ok, false); assert.equal(bad.code, 'invalid_date'); assert.match(bad.error, /fecha/i);
  assert.equal(t.client.writes().length, 0);
  // RLS filtra sin dar error → 0 filas → fallo honesto, el estado local no cambia
  const denied = await quiet(() => t.store.updatePhoto(1, { caption: 'No debería verse' }));
  assert.equal(denied.ok, false); assert.equal(denied.code, 'not_updated');
  assert.equal(t.store.get(1).caption, snapshot.items.find((x) => x.id === 1).caption);
  assert.equal(t.items().length, ev0);
  assert.equal(t.store.getState().items, snapshot.items);
  // Sin sesión
  const anon = setup();
  await anon.store.init();
  const r = await anon.store.updatePhoto(1, { caption: 'x' });
  assert.equal(r.ok, false); assert.equal(r.code, 'auth_required'); assert.match(r.error, /sesión/i);
  assert.equal(anon.client.writes().length, 0, 'sin sesión no llega ninguna escritura');
});

test('updatePhoto con esquema antiguo: guarda lo básico, avisa partial y conserva la ubicación en este navegador', async () => {
  const t = setup({ user: U1, missing: OLD_SCHEMA });
  await t.store.init();
  const res = await t.store.updatePhoto(1, { caption: 'Texto', map_location: 'Zipaquirá', map_lat: 5.02, map_lng: -74.0 });
  assert.equal(res.ok, true); assert.equal(res.partial, true);
  const updates = t.client.writes();
  assert.equal(updates.length, 2, 'primero el intento completo, luego el mínimo');
  assert.deepEqual(updates[1].payload, { caption: 'Texto' });
  assert.ok(updates.every((u) => Object.keys(u.payload).every((k) => UPDATABLE_COLUMNS.includes(k))), 'ni el intento completo lleva autor, alta, id ni archivo');
  assert.equal(t.store.get(1).caption, 'Texto');
  assert.equal(t.store.get(1).map_location, 'Zipaquirá', 'la ubicación se ve aunque la base no la guarde');
  assert.deepEqual(JSON.parse(t.storage.getItem(LOCATION_STORAGE_KEYS.points))['1'], { lat: 5.02, lng: -74 });
  // Al recargar sigue ahí (viene del navegador)
  await t.store.refresh();
  assert.equal(t.store.get(1).map_location, 'Zipaquirá');
});

/* ── Autoría y fechas: lo que una edición NO puede cambiar (Misión 03.1) ──────────────────────── */
// Un parche «malicioso» o equivocado: intenta cambiar autor, fecha de alta, id y archivo.
const PROTECTED_PATCH = Object.freeze({
  id: 999, created_at: '2001-01-01T00:00:00Z', created_by: 'u2', author_id: 'u2', user_id: 'u2', author_name: 'Intrusa', author_email: 'intrusa@example.com',
  url: 'https://x/otra.jpg', path: 'recuerdos/otra.jpg',
});
const PROTECTED_KEYS = Object.keys(PROTECTED_PATCH);
const protectedOf = (row) => Object.fromEntries(PROTECTED_FIELDS.map((k) => [k, row[k]]));
const sortedKeys = (o) => Object.keys(o).sort();
const BOG = { timeZone: 'America/Bogota' };

test('buildUpdate: autor, fecha de alta, id y archivo jamás entran a la actualización (ni para borrarlos); undefined = no enviado', () => {
  const built = buildUpdate({ ...PROTECTED_PATCH, caption: 'Hola', place: undefined }, { map_lat: 1, map_lng: 2 });
  assert.deepEqual(built.db, { caption: 'Hola' });
  assert.deepEqual([...built.ignored].sort(), [...PROTECTED_KEYS].sort(), 'lista lo descartado');
  for (const key of PROTECTED_FIELDS) assert.deepEqual(buildUpdate({ [key]: 'x' }, {}).db, {}, key);
  assert.deepEqual(buildUpdate({ created_by: null, author_name: '', author_email: null }, {}).db, {}, 'ni siquiera para vaciar el autor');
  for (const key of UPDATABLE_COLUMNS) assert.ok(!PROTECTED_FIELDS.includes(key), key);
  assert.deepEqual(buildUpdate({ map_lat: undefined, caption: 'x' }, { map_lat: 1, map_lng: 2 }), { db: { caption: 'x' }, mapTouched: false, ignored: [] }, 'una coordenada undefined no borra las coordenadas');
  for (const bad of [null, undefined, 'x', 5, [], [PROTECTED_PATCH]]) assert.deepEqual(buildUpdate(bad, {}).db, {});
  assert.deepEqual(buildUpdate({ caption: 'a' }, {}).ignored, []);
});

test('updatePhoto: un parche con autor, fecha de alta, id y archivo NO los cambia ni llega al servicio; lo editable sí se guarda', async () => {
  const t = setup({ user: U1 });
  await t.store.init();
  const before = t.store.get(1);
  const prot = protectedOf(before);
  const dbBefore = clone(t.client.db.photos.find((p) => p.id === 1));
  const ev0 = t.items().length;
  const res = await t.store.updatePhoto(1, { ...PROTECTED_PATCH, caption: 'Solo esto', date: '2026-08-01' });
  assert.equal(res.ok, true);
  assert.deepEqual([...res.ignored].sort(), [...PROTECTED_KEYS].sort());
  const writes = t.client.writes();
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].payload, { caption: 'Solo esto', date: '2026-08-01' }, 'al servicio solo llega lo editable');
  assert.deepEqual(writes[0].filters, [['id', 1]]);
  const dbRow = t.client.db.photos.find((p) => p.id === 1);
  for (const key of PROTECTED_FIELDS) assert.equal(dbRow[key], dbBefore[key], `la base de datos conserva ${key}`);
  const after = t.store.get(1);
  assert.deepEqual(protectedOf(after), prot, 'en memoria también');
  assert.equal(after.caption, 'Solo esto'); assert.equal(after.date, '2026-08-01');
  assert.equal(authorLine(after).text, authorLine(before).text);
  assert.deepEqual(uploadedAt(after, BOG), uploadedAt(before, BOG), 'la fecha de subida no cambia al editar el recuerdo');
  assert.equal(memoryDate(after).iso, '2026-08-01', 'la fecha del recuerdo sí');
  assert.equal(t.items().length, ev0 + 1);

  // Un parche que solo trae campos protegidos no escribe nada ni emite nada
  const none = await t.store.updatePhoto(2, { ...PROTECTED_PATCH });
  assert.equal(none.ok, true); assert.equal(none.unchanged, true);
  assert.deepEqual([...none.ignored].sort(), [...PROTECTED_KEYS].sort());
  assert.equal(t.client.writes().length, 1, 'ninguna petición nueva');
  assert.equal(t.items().length, ev0 + 1);
});

test('photo-service.updatePhoto: lista blanca de columnas — descarta autor, alta, id y archivo aunque otro llamador los envíe', async () => {
  const t = setup({ user: U1 });
  const res = await t.service.updatePhoto(1, { ...PROTECTED_PATCH, _ts: 5, foo: 1, caption: 'k', map_lat: 4.5 });
  assert.equal(res.ok, true);
  assert.deepEqual(t.client.writes()[0].payload, { caption: 'k', map_lat: 4.5 });
  assert.deepEqual([...res.ignored].sort(), [...PROTECTED_KEYS, '_ts', 'foo'].sort());
  const dbRow = t.client.db.photos.find((p) => p.id === 1);
  assert.equal(dbRow.created_by, 'u1'); assert.equal(dbRow.id, 1); assert.equal(dbRow.author_name, 'Prueba');
  // Solo protegidos (o un parche que no es un objeto): no sale ninguna petición
  const n = t.client.writes().length;
  for (const patch of [PROTECTED_PATCH, null, undefined, 'x', 5, [], { caption: undefined }]) {
    const r = await t.service.updatePhoto(1, patch);
    assert.equal(r.ok, true, JSON.stringify(patch)); assert.equal(r.unchanged, true);
  }
  assert.equal(t.client.writes().length, n);
  // Sin sesión tampoco (y se rechaza antes de mirar el parche)
  const anon = setup();
  const denied = await anon.service.updatePhoto(1, { caption: 'x' });
  assert.equal(denied.ok, false); assert.equal(denied.code, 'auth_required');
  assert.equal(anon.client.writes().length, 0);
});

test('updatePhoto: aunque el servicio devolviera otro autor, otra fecha de alta, otro id o archivo, el recuerdo en memoria conserva los suyos', async () => {
  const client = fakeClient({ photos: makePhotos(10), profiles: makeProfiles(), user: U1 });
  const win = fakeWin(); const storage = new FakeStorage();
  const service = createPhotoService({ client, win, storage });
  const tampered = {
    ...service,
    async updatePhoto(...args) { const r = await service.updatePhoto(...args); return { ...r, row: { ...r.row, ...PROTECTED_PATCH } }; },
  };
  const store = createStore({ service: tampered, win, storage, random: lcg(11) });
  await store.init();
  const before = store.get(4);
  const prot = protectedOf(before);
  const res = await store.updatePhoto(4, { caption: 'Cambio legítimo' });
  assert.equal(res.ok, true);
  const after = store.get(4);
  assert.equal(after.caption, 'Cambio legítimo');
  assert.deepEqual(protectedOf(after), prot);
  assert.equal(authorOf(after).name, 'Prueba');
  assert.equal(store.get(999), null, 'el id devuelto por el servicio no crea ni mueve recuerdos');
});

test('conserva created_at y autor en cualquier edición, incluida «solo ubicación» (escribe únicamente map_location, map_lat y map_lng)', async () => {
  const t = setup({ user: U1 });
  await t.store.init();
  const before = t.store.get(3);
  const prot = protectedOf(before);
  const keep = { caption: before.caption, album: before.album, date: before.date, place: before.place };
  // Solo ubicación (con un parche que además intenta cambiar el autor)
  const r1 = await t.store.updatePhoto(3, { map_location: 'Chía', map_lat: '4.86', map_lng: -74.03, ...PROTECTED_PATCH });
  assert.equal(r1.ok, true);
  assert.deepEqual(sortedKeys(t.client.writes()[0].payload), ['map_lat', 'map_lng', 'map_location']);
  assert.deepEqual(t.client.writes()[0].payload, { map_location: 'Chía', map_lat: 4.86, map_lng: -74.03 });
  let now = t.store.get(3);
  assert.deepEqual({ caption: now.caption, album: now.album, date: now.date, place: now.place }, keep, 'nombre, mensaje, fecha y lugar no se tocan');
  assert.deepEqual(protectedOf(now), prot);
  // Solo coordenadas
  await t.store.updatePhoto(3, { map_lat: 5, map_lng: -75 });
  assert.deepEqual(sortedKeys(t.client.writes()[1].payload), ['map_lat', 'map_lng']);
  // Borrar la ubicación: las tres columnas en null y nada más
  await t.store.updatePhoto(3, { map_location: null, map_lat: null, map_lng: null });
  assert.deepEqual(t.client.writes()[2].payload, { map_location: null, map_lat: null, map_lng: null });
  // Ediciones de cualquier otro tipo
  for (const patch of [{ caption: null }, { album: 'Otro álbum' }, { place: '' }, { date: '' }, { date: '2024-02-29' }, { caption: 'x', album: 'y', place: 'z', date: '2025-05-05' }]) {
    const r = await t.store.updatePhoto(3, { ...patch, ...PROTECTED_PATCH });
    assert.equal(r.ok, true, JSON.stringify(patch));
    now = t.store.get(3);
    assert.deepEqual(protectedOf(now), prot, JSON.stringify(patch));
    assert.deepEqual(uploadedAt(now, BOG), uploadedAt(before, BOG), JSON.stringify(patch));
  }
  assert.ok(t.client.writes().every((w) => Object.keys(w.payload).every((k) => UPDATABLE_COLUMNS.includes(k))), 'ninguna escritura llevó una columna protegida');
  const row = t.client.db.photos.find((p) => p.id === 3);
  for (const key of PROTECTED_FIELDS) assert.equal(row[key], protectedOf(before)[key], key);
});

test('autoría en los datos: registrado, histórico sin autor y perfil ausente — nada se inventa ni se confunde con la sesión', async () => {
  const base = makePhotos(8);
  const blank = { created_by: null, author_name: null, author_email: null };
  const photos = [
    { ...base[0], id: 1, ...blank, created_by: 'u2' },                                    // el perfil de u2 da el nombre
    { ...base[1], id: 2, ...blank, created_at: null },                                    // histórico: sin autor y sin fecha de subida
    { ...base[2], id: 3, ...blank, created_by: 'fantasma' },                              // perfil ausente y sin dato
    { ...base[3], id: 4, ...blank, created_by: 'fantasma', author_name: 'Nombre guardado 🌷' }, // perfil ausente, nombre guardado en la foto
    { ...base[4], id: 5, ...blank, created_by: 'fantasma', author_email: 'sola.firma@example.com' }, // solo el correo
    { ...base[5], id: 6, created_by: 'u1', author_name: 'Nombre viejo', author_email: null },        // el perfil manda sobre lo guardado
    { ...base[6], id: 7, ...blank, created_by: 'u1', author_name: '   ' },                // nombre en blanco: el perfil da el nombre
    { ...base[7], id: 8, ...blank, author_id: 'u2' },                                     // contrato antiguo: author_id
  ];
  const t = setup({ user: U1, photos }); // quien tiene la sesión es u1
  await t.store.init();
  const line = (id) => authorLine(t.store.get(id));
  assert.deepEqual(line(1), { text: 'Lo subió Ella ♡', known: true });
  assert.deepEqual(line(2), { text: 'Autor no registrado', known: false }, 'aunque haya una sesión abierta, no se le atribuye');
  assert.deepEqual(line(3), { text: 'Autor no registrado', known: false });
  assert.deepEqual(line(4), { text: 'Lo subió Nombre guardado 🌷 ♡', known: true });
  assert.deepEqual(line(5), { text: 'Lo subió Sola Firma ♡', known: true });
  assert.deepEqual(line(6), { text: 'Lo subió Prueba ♡', known: true });
  assert.deepEqual(line(7), { text: 'Lo subió Prueba ♡', known: true });
  assert.deepEqual(line(8), { text: 'Lo subió Ella ♡', known: true });
  // Los datos se conservan tal cual: el almacén no rellena ni inventa nada en lo que no hay
  const hist = t.store.get(2);
  assert.equal(hist.created_by, null); assert.equal(hist.author_name, null); assert.equal(hist.author_email, null); assert.equal(hist.created_at, null);
  assert.deepEqual(uploadedAt(hist, BOG), { iso: null, text: 'No registrada' });
  assert.ok(memoryDate(hist), 'la fecha del recuerdo es otra cosa y sigue ahí');
  assert.equal(uploadedAt(t.store.get(1), BOG).text.length > 0, true);
  // Con otra sesión, o sin ella, los autores son los mismos
  await t.store.signOut();
  await t.store.refresh();
  for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) assert.deepEqual(line(id), authorLine(t.store.get(id)));
  assert.deepEqual(line(2), { text: 'Autor no registrado', known: false });
  assert.deepEqual(line(1), { text: 'Lo subió Ella ♡', known: true });
  assert.equal(t.client.writes().length, 0, 'leer y resolver autores no escribe nada');
});

test('cambio de nombre de perfil: solo escribe en profiles; cambia la visualización, no el autor original ni nada de photos', async () => {
  const t = setup({ user: U1 });
  await t.store.init();
  const dbBefore = clone(t.client.db.photos);
  const origin = t.store.getState().items.map((i) => [i.id, i.created_by, i.created_at, i.url, i.path]);
  const res = await t.store.saveDisplayName('Zami nuevo 💜');
  assert.equal(res.ok, true);
  assert.deepEqual(t.client.writes().map((w) => [w.op, w.table]), [['upsert', 'profiles']], 'una sola escritura, en profiles');
  assert.deepEqual(t.client.db.photos, dbBefore, 'photos no se toca');
  assert.deepEqual(t.store.getState().items.map((i) => [i.id, i.created_by, i.created_at, i.url, i.path]), origin, 'autor original, alta y archivo intactos');
  const mine = t.store.getState().items.filter((i) => i.created_by === 'u1');
  assert.ok(mine.length > 0 && mine.every((i) => authorLine(i).text === 'Lo subió Zami nuevo 💜 ♡'));
  assert.ok(t.store.getState().items.filter((i) => i.created_by === 'u2').every((i) => authorLine(i).text === 'Lo subió Ella ♡'));
  assert.equal(t.client.db.photos.find((p) => p.created_by === 'u1').author_name, 'Prueba', 'lo guardado en la foto sigue como estaba (el perfil manda al mostrar)');
  // Tras recargar sigue igual (sale del perfil guardado)
  await t.store.refresh();
  assert.ok(t.store.getState().items.filter((i) => i.created_by === 'u1').every((i) => authorLine(i).text === 'Lo subió Zami nuevo 💜 ♡'));
  assert.equal(t.client.writes().length, 1);
});

test('crear sigue fijando autor y archivo (solo al crear): insertPhoto envía created_by y author_*, nunca id ni created_at', async () => {
  const t = setup({ user: U1 });
  await t.store.init();
  const r = await t.service.insertPhoto({
    id: 777, created_at: '1999-01-01T00:00:00Z', url: 'https://x/z', path: 'recuerdos/v2-z.jpg', place: 'Suba', _ts: 3,
    created_by: 'u1', author_name: 'Prueba', author_email: 'prueba@example.com',
  });
  assert.equal(r.ok, true);
  const [w] = t.client.writes();
  assert.deepEqual(w.payload, [{ url: 'https://x/z', path: 'recuerdos/v2-z.jpg', place: 'Suba', created_by: 'u1', author_email: 'prueba@example.com', author_name: 'Prueba' }]);
  assert.notEqual(r.row.id, 777, 'el id lo asigna la base de datos');
  assert.notEqual(r.row.created_at, '1999-01-01T00:00:00Z', 'created_at lo pone la base de datos');
  assert.equal(r.row.created_by, 'u1');
  const item = t.store.get(r.row.id);
  assert.equal(authorLine(item).text, 'Lo subió Prueba ♡', 'el recuerdo nuevo entra al almacén con su autor');
  assert.equal(uploadedAt(item, BOG).iso, r.row.created_at.replace(/Z$/, 'Z'), 'y con su fecha de subida (la que puso la base de datos)');
});

/* ── deletePhoto ──────────────────────────────────────────────────────────────────────────── */
test('deletePhoto: sin borrado optimista; verifica filas y solo entonces quita el archivo (y derivados v2)', async () => {
  const photos = makePhotos(20, { v2: 1 });
  const t = setup({ user: U1, photos });
  await t.store.init();
  const item = t.store.getState().items.find((x) => x._v2);
  assert.ok(item, 'hay un recuerdo v2');
  const stem = item.path.replace(/\.[a-z0-9]+$/i, '');
  for (const f of [`${stem}-1440.webp`, `${stem}-480.webp`]) t.client.files.add(f);
  const ev0 = t.items().length;
  const res = await t.store.deletePhoto(item.id);
  assert.equal(res.ok, true); assert.equal(res.fileRemoved, true);
  assert.equal(t.store.get(item.id), null);
  assert.equal(t.store.getState().items.length, 19);
  assert.equal(t.store.getState().counts.total, 19);
  assert.equal(t.items().length, ev0 + 1);
  const del = t.client.writes().find((w) => w.op === 'delete');
  assert.deepEqual(del.filters, [['id', item.id]]);
  assert.equal(t.client.removes.length, 1);
  assert.deepEqual(t.client.removes[0].paths, [item.path, `${stem}-1440.webp`, `${stem}-480.webp`]);
  assert.equal(t.client.removes[0].bucket, 'recuerdos');
  assert.ok(![...t.client.files].some((f) => f.startsWith(stem)), 'el original y los derivados ya no están');
});

test('deletePhoto: si no se borró ninguna fila (RLS) → ok:false, NO se toca el archivo ni el estado', async () => {
  const t = setup({ user: U1, rls: { delete: false } });
  await t.store.init();
  const snapshot = t.store.getState();
  const ev0 = t.items().length;
  const res = await quiet(() => t.store.deletePhoto(1));
  assert.equal(res.ok, false); assert.equal(res.code, 'not_deleted'); assert.equal(typeof res.error, 'string');
  assert.equal(t.client.removes.length, 0, 'el archivo no se toca');
  assert.equal(t.store.getState().items, snapshot.items);
  assert.ok(t.store.get(1));
  assert.equal(t.items().length, ev0);
  assert.equal((await t.store.deletePhoto(424242)).code, 'not_found');
  const anon = setup();
  await anon.store.init();
  const r = await anon.store.deletePhoto(1);
  assert.equal(r.ok, false); assert.equal(r.code, 'auth_required');
  assert.equal(anon.client.writes().length, 0);
  assert.equal(anon.client.removes.length, 0);
});

test('deletePhoto: archivo compartido por otro recuerdo no se borra; si Storage falla, la fila ya no existe y se avisa', async () => {
  const photos = makePhotos(5).map((p, i) => ({ ...p, id: i + 1, path: i < 2 ? 'recuerdos/compartida.jpg' : p.path }));
  const t = setup({ user: U1, photos });
  await t.store.init();
  const r1 = await t.store.deletePhoto(1);
  assert.equal(r1.ok, true); assert.equal(r1.fileRemoved, false);
  assert.equal(t.client.removes.length, 0, 'otro recuerdo usa el mismo archivo');
  t.client.state.storageFail = true;
  const r2 = await quiet(() => t.store.deletePhoto(2));
  assert.equal(r2.ok, true); assert.equal(r2.fileRemoved, false); assert.match(r2.warning, /archivo/);
  assert.equal(t.store.get(2), null);
});

/* ── createPhotos / ingest ────────────────────────────────────────────────────────────────── */
function fakeUploadModule(t, { fail = false } = {}) {
  return async () => ({
    createUpload: (args) => {
      const subs = new Set();
      const ctrl = {
        args,
        subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
        async start() {
          const items = [];
          for (const f of args.files) {
            if (fail) continue;
            const r = await t.service.insertPhoto({ url: `https://x/${f}`, path: `recuerdos/v2-${f}.jpg`, place: args.fields?.place || null, caption: args.fields?.caption || null, created_by: args.author?.id, author_name: args.author?.name, author_email: args.author?.email });
            items.push(r.row);
            subs.forEach((fn) => fn({ phase: 'running', done: items.length, total: args.files.length }));
          }
          return { ok: !fail && items.length === args.files.length, done: items.length, failed: args.files.length - items.length, total: args.files.length, partial: false, items };
        },
      };
      return ctrl;
    },
  });
}

test('createPhotos: delega en upload-service, pasa el autor de la sesión y entra al estado con UN solo superGallery:items', async () => {
  const holder = {};
  const t = setup({ user: U1, loadUpload: (...a) => holder.load(...a) });
  holder.load = fakeUploadModule(t);
  await t.store.init();
  const ev0 = t.items().length;
  const progress = [];
  const res = await t.store.createPhotos({ files: ['a', 'b', 'c'], fields: { place: 'Chía', caption: 'Nuevo' } }, { onProgress: (s) => progress.push(s.done) });
  assert.equal(res.ok, true); assert.equal(res.done, 3); assert.equal(res.items.length, 3);
  assert.ok(res.controller);
  assert.deepEqual(res.controller.args.author, { id: 'u1', name: 'Prueba', email: 'prueba@example.com' });
  assert.deepEqual(progress, [1, 2, 3]);
  assert.equal(t.items().length, ev0 + 1, 'tres fotos, un solo evento');
  const s = t.store.getState();
  assert.equal(s.items.length, 57); assert.equal(s.counts.total, 57);
  assert.ok(res.items.every((it) => s.byId.get(String(it.id)) === it));
  assert.equal(s.items[0].place, 'Chía');
  assert.equal(res.items[0].author_name, 'Prueba');
  // Un File[] y un controlador ya creado también valen
  const r2 = await t.store.createPhotos(['d'], { fields: { place: 'Cota' } });
  assert.equal(r2.ok, true); assert.equal(t.store.getState().items.length, 58);
  const ctrl = (await holder.load()).createUpload({ files: ['e'], fields: {} });
  const r3 = await t.store.createPhotos(ctrl);
  assert.equal(r3.ok, true); assert.equal(t.store.getState().items.length, 59);
});

test('createPhotos: upload-service no disponible → ok:false; fallo parcial → ok:false con lo guardado', async () => {
  const t = setup({ user: U1, loadUpload: async () => { throw new Error('no existe'); } });
  await t.store.init();
  const r = await t.store.createPhotos({ files: ['a'], fields: {} });
  assert.equal(r.ok, false); assert.equal(r.code, 'unavailable'); assert.equal(typeof r.error, 'string');
  const t2 = setup({ user: U1, loadUpload: async () => ({}) });
  await t2.store.init();
  assert.equal((await t2.store.createPhotos({ files: ['a'] })).ok, false);
  const holder = {};
  const t3 = setup({ user: U1, loadUpload: (...a) => holder.load(...a) });
  holder.load = fakeUploadModule(t3, { fail: true });
  await t3.store.init();
  const ev0 = t3.items().length;
  const r3 = await t3.store.createPhotos({ files: ['a', 'b'], fields: {} });
  assert.equal(r3.ok, false); assert.equal(r3.failed, 2);
  assert.equal(t3.items().length, ev0, 'sin nada guardado no se emite');
});

test('ingest e inserciones directas: un evento por cambio de datos, sin duplicar ni reemitir lo conocido', async () => {
  const t = setup({ user: U1 });
  await t.store.init();
  const ev0 = t.items().length;
  // Subida usada directamente (sin createPhotos): photo-service avisa y el almacén incorpora cada fila
  const r = await t.service.insertPhoto({ url: 'https://x/z', path: 'recuerdos/v2-z.jpg', place: 'Suba', created_by: 'u1' });
  assert.equal(r.ok, true);
  assert.equal(t.store.getState().items.length, 55);
  assert.equal(t.items().length, ev0 + 1);
  assert.equal(t.store.get(r.row.id).author_name, 'Prueba');
  t.store.ingest([r.row]);
  t.store.ingest(r.row);
  t.store.ingest([]);
  t.store.ingest([{ place: 'sin id' }]);
  assert.equal(t.items().length, ev0 + 1, 'lo ya conocido no se reemite');
  assert.equal(t.store.getState().items.length, 55);
  t.store.ingest([{ ...r.row, caption: 'Editada afuera' }]);
  assert.equal(t.items().length, ev0 + 2);
  assert.equal(t.store.get(r.row.id).caption, 'Editada afuera');
});

/* ── refresh ──────────────────────────────────────────────────────────────────────────────── */
test('refresh: sin cambios no emite ni cambia la identidad; con cambios reemplaza solo lo distinto y conserva _ratio', async () => {
  const t = setup();
  await t.store.init();
  const s0 = t.store.getState();
  const ev0 = t.items().length;
  const calm = await t.store.refresh();
  assert.equal(calm.ok, true); assert.equal(calm.changed, false);
  assert.equal(t.store.getState(), s0, 'ni siquiera hay un estado nuevo');
  assert.equal(t.items().length, ev0);
  // image-service guarda la proporción en el objeto; sobrevive a la recarga si la URL es la misma
  t.store.get(5)._ratio = 1.5;
  const row = t.client.db.photos.find((p) => p.id === 5);
  row.caption = 'Cambió en otro dispositivo';
  const r = await t.store.refresh();
  assert.equal(r.ok, true); assert.equal(r.changed, true);
  const s1 = t.store.getState();
  assert.equal(s1.items.length, 54);
  assert.equal(t.items().length, ev0 + 1);
  assert.equal(t.store.get(5).caption, 'Cambió en otro dispositivo');
  assert.equal(t.store.get(5)._ratio, 1.5);
  const same = s0.items.filter((it) => it.id !== 5);
  assert.ok(same.every((it) => t.store.get(it.id) === it), 'los demás objetos son los mismos');
  // Un recuerdo nuevo y otro borrado en otro dispositivo
  t.client.db.photos.splice(t.client.db.photos.findIndex((p) => p.id === 6), 1);
  t.client.db.photos.push({ ...makePhotos(1)[0], id: 500, caption: 'Nueva' });
  await t.store.refresh();
  assert.equal(t.store.get(6), null); assert.ok(t.store.get(500));
  assert.equal(t.items().length, ev0 + 2);
});

test('refresh: si falla pero había datos, se conservan (ready); respuestas desordenadas no pisan a la más nueva', async () => {
  const t = setup();
  await t.store.init();
  const s0 = t.store.getState();
  t.client.failures.push({ table: 'photos', op: 'select', times: 1, error: { message: 'boom', code: 'XX' }, status: 500 });
  const r = await quiet(() => t.store.refresh());
  assert.equal(r.ok, false);
  assert.equal(t.store.getState().status, 'ready');
  assert.equal(t.store.getState().items, s0.items);

  // r1 sale primero pero llega tarde con datos viejos; r2 sale después con datos nuevos
  t.client.photoDelays.push(80, 0);
  const row = t.client.db.photos.find((p) => p.id === 3);
  const p1 = t.store.refresh();
  row.caption = 'Versión nueva';
  const p2 = t.store.refresh();
  const [a, b] = await Promise.all([p1, p2]);
  assert.equal(a.stale, true);
  assert.equal(b.ok, true);
  assert.equal(t.store.get(3).caption, 'Versión nueva');
});

test('refresh en vuelo no resucita un recuerdo borrado mientras tanto', async () => {
  const t = setup({ user: U1 });
  await t.store.init();
  t.client.photoDelays.push(80); // la lectura trae todavía el recuerdo 3
  const pending = t.store.refresh();
  const del = await t.store.deletePhoto(3);
  assert.equal(del.ok, true);
  await pending;
  assert.equal(t.store.get(3), null, 'la respuesta vieja se descarta y se vuelve a leer');
  assert.equal(t.store.getState().items.length, 53);
});

/* ── Sesión ───────────────────────────────────────────────────────────────────────────────── */
test('sesión al iniciar: con sesión guardada se refleja con el nombre del perfil', async () => {
  const t = setup({ user: U1 });
  await t.store.init();
  assert.deepEqual({ ...t.store.getState().session }, { authed: true, userId: 'u1', email: 'prueba@example.com', displayName: 'Prueba' });
  const anon = setup();
  await anon.store.init();
  assert.deepEqual({ ...anon.store.getState().session }, { authed: false, userId: null, email: null, displayName: null });
});

test('signIn: ok actualiza la sesión y recarga una vez; credenciales malas no la cambian y nunca lanzan', async () => {
  const t = setup();
  await t.store.init();
  const reads0 = t.client.reads('photos').length;
  const bad = await t.store.signIn('prueba@example.com', 'mala');
  assert.equal(bad.ok, false); assert.equal(bad.code, 'invalid_credentials');
  assert.match(bad.error, /invalid/i, 'error lleva el texto técnico para que la interfaz lo traduzca');
  assert.match(bad.message, /no son correctos/);
  assert.equal(t.store.getState().session.authed, false);
  assert.equal((await t.store.signIn('', '')).code, 'missing');
  const ok = await t.store.signIn('  prueba@example.com ', 'ok');
  assert.equal(ok.ok, true);
  assert.equal(t.store.getState().session.authed, true);
  assert.equal(t.store.getState().session.displayName, 'Prueba');
  await sleep(40);
  assert.equal(t.client.reads('photos').length, reads0 + 1, 'una sola recarga (el evento de sesión del SDK no la repite)');
  const out = await t.store.signOut();
  assert.equal(out.ok, true);
  assert.equal(t.store.getState().session.authed, false);
  await sleep(40);
  assert.equal(t.client.reads('photos').length, reads0 + 2);
});

test('sesión: eventos de otra pestaña actualizan el estado; renovar el token no hace nada', async () => {
  const t = setup({ user: U1 });
  await t.store.init();
  const reads0 = t.client.reads('photos').length;
  const events = [];
  t.store.subscribe((_s, ch) => events.push([...ch]));
  t.client.emitAuth('TOKEN_REFRESHED', { user: { ...U1 } });
  t.client.emitAuth('SIGNED_IN', { user: { ...U1 } });
  await sleep(30);
  assert.equal(events.length, 0); assert.equal(t.client.reads('photos').length, reads0);
  t.client.setUser(null);
  t.client.emitAuth('SIGNED_OUT', null);
  await waitFor(() => !t.store.getState().session.authed);
  await waitFor(() => t.client.reads('photos').length === reads0 + 1);
  t.client.setUser({ id: 'u2', email: 'ella@example.com' });
  t.client.emitAuth('SIGNED_IN', { user: { id: 'u2', email: 'ella@example.com' } });
  await waitFor(() => t.store.getState().session.userId === 'u2');
  await waitFor(() => t.store.getState().session.displayName === 'Ella');
});

test('saveDisplayName: requiere sesión, guarda el perfil propio, actualiza sesión y recuerdos, emite una vez y avisa a Notas', async () => {
  const anon = setup();
  await anon.store.init();
  assert.equal((await anon.store.saveDisplayName('Zami')).code, 'auth_required');
  assert.equal(anon.client.writes().length, 0);

  const t = setup({ user: U1 });
  await t.store.init();
  assert.equal((await t.store.saveDisplayName('   ')).code, 'missing');
  const ev0 = t.items().length;
  const res = await t.store.saveDisplayName('  Zami  ');
  assert.equal(res.ok, true); assert.equal(res.displayName, 'Zami');
  const up = t.client.writes()[0];
  assert.equal(up.op, 'upsert'); assert.equal(up.table, 'profiles');
  assert.deepEqual(up.payload, { id: 'u1', email: 'prueba@example.com', display_name: 'Zami' });
  assert.deepEqual(up.opts, { onConflict: 'id' });
  assert.equal(t.store.getState().session.displayName, 'Zami');
  const mine = t.store.getState().items.filter((x) => x.created_by === 'u1');
  assert.ok(mine.length > 0 && mine.every((x) => x.author_name === 'Zami'));
  assert.ok(t.store.getState().items.filter((x) => x.created_by === 'u2').every((x) => x.author_name === 'Ella'));
  assert.equal(t.items().length, ev0 + 1);
  const ev = t.events('profile:name-updated');
  assert.equal(ev.length, 1);
  assert.deepEqual(ev[0].detail, { userId: 'u1', email: 'prueba@example.com', displayName: 'Zami' });
  // Un perfil nuevo se lee por id sin pedir de nuevo (caché)
  const p = await t.service.fetchProfileById('u1');
  assert.equal(p.display_name, 'Zami');
});

/* ── Sin globales: solo eventos ───────────────────────────────────────────────────────────── */
test('el almacén no publica globales; cada cambio de sesión se anuncia a la cabecera con zg:session', async () => {
  const t = setup({ user: U1 });
  await t.store.init();
  for (const name of ['galleryModule', 'supabaseClient', 'fetchProfileById']) assert.equal(t.win[name], undefined, name);
  t.client.emitAuth('SIGNED_OUT', null);
  t.client.emitAuth('SIGNED_IN', { user: { ...U1 } });
  assert.deepEqual(t.events('zg:session').slice(-2).map((e) => e.detail), [{ signedIn: false }, { signedIn: true }]);
  const reads = t.client.reads('profiles').length;
  assert.equal((await t.service.fetchProfileById('u2')).display_name, 'Ella');
  await t.service.fetchProfileById('u2');
  assert.equal(t.client.reads('profiles').length, reads, 'perfil en caché: no se vuelve a pedir');
  assert.equal(await t.service.fetchProfileById(''), null);
});

test('superGallery:items lleva la lista actual en detail.items y se emite una vez por cambio de datos', async () => {
  const t = setup({ user: U1 });
  await t.store.init();
  const seen = [];
  t.win.addEventListener('superGallery:items', (e) => seen.push(e.detail.items.length));
  await t.store.updatePhoto(1, { caption: 'a' });
  await t.store.deletePhoto(2);
  t.store.setQuery({ text: 'x' }); t.store.setMode('dates'); t.store.setDensity('detailed'); t.store.reshuffle();
  await t.store.refresh();
  assert.deepEqual(seen, [54, 53]);
});
