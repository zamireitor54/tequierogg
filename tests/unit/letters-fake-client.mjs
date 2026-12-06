// Cliente de Supabase SIMULADO (estilo supabase-js) para las pruebas unitarias de las cartas nuevas. Usa el mismo motor que el simulador de
// navegador (tests/e2e/lib/mock-letters.mjs): políticas propuestas (borradores y cartas programadas solo del autor, escritura solo del autor,
// favoritos y lecturas propios), restricciones, claves foráneas y disparadores de guarda. Sin red, sin credenciales.
// No es una prueba del RLS real de Supabase: modela las políticas PROPUESTAS de sql/cartas-nuevas.sql.
import { createLettersEngine, makeLetterFixtures } from '../e2e/lib/mock-letters.mjs';

const clone = (v) => (v === undefined ? v : structuredClone(v));

/**
 * @param {object} [o]
 * @param {'v2'|'legacy'} [o.schema]  v2 → las tablas existen; legacy → responden «tabla inexistente» (PGRST205).
 * @param {{id:string,email?:string}|null} [o.user]  Sesión (null = sin sesión).
 * @param {'proposed'|'open'} [o.rls]  open → SIN políticas (base mal configurada).
 * @param {object} [o.tables]  Filas iniciales (por omisión makeLetterFixtures()).
 * @param {string[]|null} [o.participants]  Ids del par (null → cualquiera con sesión).
 * @param {(string|number)[]} [o.photoIds]  Fotos existentes (clave foránea de letter_photos).
 * @param {number} [o.nowMs]  Reloj de la base de datos.
 */
export function lettersFakeClient({ schema = 'v2', user = null, rls = 'proposed', tables, participants = null, photoIds, nowMs } = {}) {
  const data = clone(tables || makeLetterFixtures());
  const engine = createLettersEngine(data, { schema, rls, participants, photoIds });
  const log = [];
  const failures = [];
  const state = { session: user ? { user: { ...user }, access_token: 't' } : null, nowMs: nowMs ?? Date.now() };

  /** Fallos inyectables: { table, op, times (nº de veces; sin él, siempre), skip, error, status, abort }. */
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
    const r = engine.exec({ ...q, single: q.single && q.op !== 'select' ? true : q.single }, { user: state.session ? { id: state.session.user.id } : null, nowMs: state.nowMs });
    if (r.error) return { value: { data: null, error: r.error, status: r.status } };
    return { value: { data: q.returning || q.op === 'select' ? r.data : null, error: null, status: r.status } };
  }

  function builder(table) {
    const q = { table, op: 'select', filters: [], orders: [], order: null, limit: null, offset: null, single: false, maybe: false, payload: null, returning: false, select: undefined };
    const addOrder = (col, o = {}) => {
      const nulls = o.nullsFirst === true ? '.nullsfirst' : o.nullsFirst === false ? '.nullslast' : '';
      q.orders.push(`${col}.${o.ascending === false ? 'desc' : 'asc'}${nulls}`);
      q.order = q.orders.join(',');
    };
    const b = {
      select(cols) { if (q.op === 'select') q.select = cols; else q.returning = true; return b; },
      order(col, o) { addOrder(col, o); return b; },
      range(a, z) { q.offset = a; q.limit = z - a + 1; return b; },
      limit(n) { q.limit = n; return b; },
      eq(c, v) { q.filters.push([c, `eq.${v}`]); return b; },
      neq(c, v) { q.filters.push([c, `neq.${v}`]); return b; },
      gt(c, v) { q.filters.push([c, `gt.${v}`]); return b; },
      gte(c, v) { q.filters.push([c, `gte.${v}`]); return b; },
      lt(c, v) { q.filters.push([c, `lt.${v}`]); return b; },
      lte(c, v) { q.filters.push([c, `lte.${v}`]); return b; },
      in(c, list) { q.filters.push([c, `in.(${list.join(',')})`]); return b; },
      is(c, v) { q.filters.push([c, `is.${v === null ? 'null' : v}`]); return b; },
      insert(p) { q.op = 'insert'; q.payload = p; return b; },
      update(p) { q.op = 'update'; q.payload = p; return b; },
      delete() { q.op = 'delete'; return b; },
      single() { q.single = true; return b; },
      maybeSingle() { q.maybe = true; return b; },
      then(res, rej) {
        const out = run(q);
        return Promise.resolve().then(() => { if (out.throws) throw out.throws; return out.value; }).then(res, rej);
      },
    };
    return b;
  }

  const client = {
    tables: data, log, failures, state,
    from: (table) => builder(table),
    auth: { async getSession() { return { data: { session: state.session }, error: null }; } },
    setUser(u) { state.session = u ? { user: { ...u }, access_token: 't' } : null; },
    setNow(ms) { state.nowMs = ms; },
    writes: () => log.filter((l) => l.op !== 'select'),
    reads: (table) => log.filter((l) => l.op === 'select' && l.table === table),
    on: (table) => log.filter((l) => l.table === table),
  };
  return client;
}

/** Servicio base (getClient/getSession) como el de photo-service, sobre el cliente simulado. */
export function fakeBase(client) {
  return {
    async getClient() { return client; },
    async getSession() { const s = client.state.session; return s ? { authed: true, userId: s.user.id, email: s.user.email || null } : { authed: false, userId: null, email: null }; },
  };
}
