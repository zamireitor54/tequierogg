// Cliente de Supabase SIMULADO (estilo supabase-js) para las pruebas unitarias de álbumes. Usa el mismo motor que el simulador de
// navegador (tests/e2e/lib/mock-albums.mjs): filtros eq/neq/in/is, orden, rango, índice único del nombre, claves foráneas y
// `on delete set null`. Sin red, sin credenciales. No es una prueba de RLS real.
import { createAlbumsEngine, applySchema, albumUuid } from '../e2e/lib/mock-albums.mjs';
import { makePhotos, makeProfiles } from '../e2e/lib/mock-supabase.mjs';

export { applySchema, albumUuid };

const clone = (v) => (v === undefined ? v : structuredClone(v));

/**
 * @param {object} [o]
 * @param {'v2'|'legacy'} [o.schema]  v2 → photos con title/album_id y tabla albums; legacy → como antes (albums responde «tabla inexistente»).
 * @param {object[]} [o.photos]  Filas de photos (con v2, de makePhotos(n, { schema: 'v2' })).
 * @param {object[]} [o.albums]  Filas de albums (por omisión las que trae `photos.albums`).
 * @param {{id:string,email:string}|null} [o.user]  Sesión.
 * @param {{ insert?: boolean, update?: boolean, delete?: boolean }} [o.rls]  false → RLS impide (update/delete → 0 filas; insert → 42501).
 */
export function albumsFakeClient({ schema = 'v2', photos, albums, profiles = makeProfiles(), user = null, rls = {} } = {}) {
  const rows = clone(photos || makePhotos(54, { schema }));
  const tables = { photos: rows, albums: clone(albums || photos?.albums || []), profiles: clone(profiles) };
  const engine = createAlbumsEngine(tables, { schema });
  const log = [];
  const failures = [];
  const authListeners = new Set();
  const state = { session: user ? { user: { ...user }, access_token: 't' } : null };
  const files = new Set(rows.map((p) => p.path).filter(Boolean));

  /** Fallos inyectables: { table, op, times (por omisión 1), skip (peticiones que pasan antes de fallar), error, status, abort }. */
  const takeFailure = (table, op) => {
    for (const f of failures) {
      if (f.table !== table || f.op !== op || f.times === 0) continue;
      if (f.skip > 0) { f.skip -= 1; continue; }
      if (f.times > 0) f.times -= 1;
      return f;
    }
    return null;
  };

  function run(q) {
    log.push({ op: q.op, table: q.table, filters: q.filters.map((f) => [...f]), payload: clone(q.payload), select: q.select, order: q.order, limit: q.limit, offset: q.offset, single: q.single });
    const fail = takeFailure(q.table, q.op);
    if (fail) {
      if (fail.abort) return { throws: new TypeError('Failed to fetch') };
      return { value: { data: null, error: fail.error || { message: 'fallo simulado', code: 'MOCK' }, status: fail.status || 500 } };
    }
    if (q.table === 'profiles') {
      const t = tables.profiles;
      if (q.op === 'upsert') { for (const o of [].concat(q.payload)) { const i = t.findIndex((r) => r.id === o.id); if (i >= 0) Object.assign(t[i], o); else t.push({ ...o }); } return { value: { data: null, error: null, status: 201 } }; }
      let out = t.filter((r) => q.filters.every(([c, e]) => String(r[c]) === String(e).replace(/^eq\./, '')));
      if (q.order) { const [c] = q.order.split('.'); out = [...out].sort((a, b) => String(a[c]).localeCompare(String(b[c]))); }
      out = out.map(clone);
      return { value: { data: q.maybe ? out[0] || null : out, error: null, status: 200 } };
    }
    const denied = (op) => rls[op] === false;
    if (q.op === 'insert' && denied('insert')) return { value: { data: null, error: { message: `new row violates row-level security policy for table "${q.table}"`, code: '42501' }, status: 403 } };
    if ((q.op === 'update' || q.op === 'delete') && denied(q.op)) return { value: { data: q.returning ? [] : null, error: null, status: 200 } };
    const r = engine.exec({ ...q, single: q.single && q.op !== 'select' ? true : q.single });
    if (r.error) return { value: { data: null, error: r.error, status: r.status } };
    return { value: { data: q.returning || q.op === 'select' ? r.data : null, error: null, status: r.status } };
  }

  function builder(table) {
    const q = { table, op: 'select', filters: [], orders: [], order: null, limit: null, offset: null, single: false, maybe: false, payload: null, returning: false, select: undefined };
    const addOrder = (col, asc) => { q.orders.push(`${col}.${asc ? 'asc' : 'desc'}`); q.order = q.orders.join(','); };
    const b = {
      select(cols) { if (q.op === 'select') q.select = cols; else q.returning = true; return b; },
      order(col, o = {}) { addOrder(col, o.ascending !== false); return b; },
      range(a, z) { q.offset = a; q.limit = z - a + 1; return b; },
      limit(n) { q.limit = n; return b; },
      eq(c, v) { q.filters.push([c, `eq.${v}`]); return b; },
      neq(c, v) { q.filters.push([c, `neq.${v}`]); return b; },
      in(c, list) { q.filters.push([c, `in.(${list.join(',')})`]); return b; },
      is(c, v) { q.filters.push([c, `is.${v === null ? 'null' : v}`]); return b; },
      insert(p) { q.op = 'insert'; q.payload = p; return b; },
      update(p) { q.op = 'update'; q.payload = p; return b; },
      delete() { q.op = 'delete'; return b; },
      upsert(p) { q.op = 'upsert'; q.payload = p; return b; },
      single() { q.single = true; return b; },
      maybeSingle() { q.maybe = true; return b; },
      then(res, rej) {
        const out = run(q);
        return Promise.resolve().then(() => { if (out.throws) throw out.throws; return out.value; }).then(res, rej);
      },
    };
    return b;
  }

  const emit = (event, session) => { for (const fn of [...authListeners]) fn(event, session); };
  const client = {
    tables, log, failures, state, files,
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
        async upload(path) { files.add(path); return { data: { path }, error: null }; },
        async remove(paths) { return { data: paths.filter((p) => files.delete(p)).map((name) => ({ name })), error: null }; },
        getPublicUrl: (path) => ({ data: { publicUrl: `https://prueba.supabase.test/storage/v1/object/public/${bucket}/${path}` } }),
      }),
    },
    setUser(u) { state.session = u ? { user: { ...u }, access_token: 't' } : null; },
    writes: () => log.filter((l) => l.op !== 'select'),
    reads: (table) => log.filter((l) => l.op === 'select' && l.table === table),
    on: (table) => log.filter((l) => l.table === table),
  };
  return client;
}
