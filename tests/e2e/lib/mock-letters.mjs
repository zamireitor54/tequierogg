// Cartas nuevas SIMULADAS (Misión 04 · Cartas 2.0). Solo Node, nada sale a la red. Mismo patrón que mock-albums.mjs:
//
//  · `schema: 'v2' | 'legacy'`:
//      v2     → existen letters, letter_chapters, letter_photos, letter_favorites, letter_reads y letter_participants.
//      legacy → ninguna de esas tablas existe y `/rest/v1/letters…` responde como PostgREST sin la tabla (404 PGRST205): la base de datos
//               sin migrar. Es lo que ve la aplicación hoy.
//  · `rls: 'proposed' | 'open'`:
//      proposed → implementa en JS las políticas PROPUESTAS de sql/cartas-nuevas.sql: borradores y cartas con publish_at futuro solo para su
//                 autor; publicadas para el par; escritura solo del autor; favoritos y lecturas solo propios; id, autor y created_at protegidos.
//      open     → SIN RLS (una base mal configurada): sirve para demostrar que el servicio también se defiende del lado del cliente.
//  · El motor es puro (tables en memoria) y sirve a las pruebas unitarias (tests/unit/letters-fake-client.mjs) y, con createLettersPlugin, al
//    arnés de navegador (mock-supabase.mjs: opciones `lettersSchema` y `letters`).
// Esto modela las políticas propuestas: NO prueba el RLS real de Supabase, que sigue sin verificar hasta que se autorice la migración.

const pad12 = (n) => String(n).padStart(12, '0');
/** UUID determinista para las cartas de prueba. */
export const letterUuid = (n) => `00000000-0000-4000-8000-${pad12(n)}`;
export const chapterUuid = (n) => `00000000-0000-4000-9000-${pad12(n)}`;

export const LETTER_TABLES = Object.freeze(['letters', 'letter_chapters', 'letter_photos', 'letter_favorites', 'letter_reads', 'letter_participants']);
export const LETTER_COLUMNS = Object.freeze(['id', 'chapter_id', 'title', 'body', 'kind', 'letter_date', 'author_id', 'status', 'publish_at', 'created_at', 'updated_at']);
const COLUMNS = {
  letters: LETTER_COLUMNS,
  letter_chapters: ['id', 'title', 'description', 'starts_on', 'ends_on', 'position', 'created_by', 'created_at', 'updated_at'],
  letter_photos: ['letter_id', 'photo_id', 'position', 'created_at'],
  letter_favorites: ['user_id', 'letter_id', 'created_at'],
  letter_reads: ['user_id', 'letter_id', 'read_at'],
  letter_participants: ['user_id', 'added_at'],
};
const PK = { letters: ['id'], letter_chapters: ['id'], letter_photos: ['letter_id', 'photo_id'], letter_favorites: ['user_id', 'letter_id'], letter_reads: ['user_id', 'letter_id'], letter_participants: ['user_id'] };
const KINDS = ['single', 'anniversary', 'monthly', 'dated'];
const STATUSES = ['draft', 'published'];
const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const pgErr = (status, code, message) => ({ status, data: null, error: { code, message, details: null, hint: null } });
const rlsErr = (table) => pgErr(403, '42501', `new row violates row-level security policy for table "${table}"`);
const missing = (table) => pgErr(404, 'PGRST205', `Could not find the table 'public.${table}' in the schema cache`);
const check = (table, name) => pgErr(400, '23514', `new row for relation "${table}" violates check constraint "${name}"`);

/* ═══ Datos de prueba ══════════════════════════════════════════════════════════════════════════════ */

/**
 * Cartas de prueba para el par u1 (él) y u2 (ella):
 *   1 publicada de u1 · 2 borrador de u1 · 3 borrador de u2 · 4 de u2 PROGRAMADA (publish_at en 2099) · 5 publicada de u2 (publish_at pasado)
 */
export function makeLetterFixtures() {
  const base = { chapter_id: null, kind: 'single', letter_date: null, created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T10:00:00.000Z' };
  return {
    letters: [
      { ...base, id: letterUuid(1), title: 'Para ti, hoy', body: 'Texto de la carta uno, publicada por u1.', author_id: 'u1', status: 'published', publish_at: null, kind: 'dated', letter_date: '2026-12-01' },
      { ...base, id: letterUuid(2), title: 'Borrador de u1', body: 'Esto todavía no es para nadie.', author_id: 'u1', status: 'draft', publish_at: null },
      { ...base, id: letterUuid(3), title: 'Borrador de u2', body: 'Esto es de u2 y solo suyo.', author_id: 'u2', status: 'draft', publish_at: null },
      { ...base, id: letterUuid(4), title: 'Para el futuro', body: 'Carta de u2 programada.', author_id: 'u2', status: 'published', publish_at: '2099-01-01T00:00:00.000Z' },
      { ...base, id: letterUuid(5), title: 'Ya publicada', body: 'Carta de u2 ya publicada.', author_id: 'u2', status: 'published', publish_at: '2026-01-01T00:00:00.000Z', kind: 'anniversary' },
    ],
    letter_chapters: [],
    letter_photos: [],
    letter_favorites: [],
    letter_reads: [],
    letter_participants: [{ user_id: 'u1', added_at: '2026-12-01T00:00:00.000Z' }, { user_id: 'u2', added_at: '2026-12-01T00:00:00.000Z' }],
  };
}

/* ═══ Filtros PostgREST mínimos ════════════════════════════════════════════════════════════════════ */

function predicate(col, expr) {
  let neg = false; let e = String(expr);
  if (e.startsWith('not.')) { neg = true; e = e.slice(4); }
  const dot = e.indexOf('.');
  if (dot < 0) throw new Error(`filtro no soportado: ${col}=${expr}`);
  const op = e.slice(0, dot); const val = e.slice(dot + 1);
  const unq = (s) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, '$1') : s);
  const cmp = (r, f) => r[col] != null && f(typeof r[col] === 'number' ? r[col] : String(r[col]), typeof r[col] === 'number' ? Number(val) : val);
  let fn;
  switch (op) {
    case 'eq': fn = (r) => r[col] != null && String(r[col]) === val; break;
    case 'neq': fn = (r) => r[col] == null || String(r[col]) !== val; break;
    case 'gt': fn = (r) => cmp(r, (a, b) => a > b); break;
    case 'gte': fn = (r) => cmp(r, (a, b) => a >= b); break;
    case 'lt': fn = (r) => cmp(r, (a, b) => a < b); break;
    case 'lte': fn = (r) => cmp(r, (a, b) => a <= b); break;
    case 'in': { const list = val.replace(/^\(|\)$/g, '').split(',').map((s) => unq(s.trim())); fn = (r) => r[col] != null && list.includes(String(r[col])); break; }
    case 'is': fn = (r) => (val === 'null' ? r[col] == null : val === 'true' ? r[col] === true : r[col] === false); break;
    default: throw new Error(`operador no soportado por el simulador de cartas: ${op}`);
  }
  return neg ? (r) => !fn(r) : fn;
}
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);

/* ═══ Motor (tablas en memoria) ════════════════════════════════════════════════════════════════════ */

/**
 * @param {Record<string, object[]>} tables  Arreglos que se modifican en sitio.
 * @param {{ schema?: 'v2'|'legacy', rls?: 'proposed'|'open', participants?: string[]|null, photoIds?: Iterable<string|number> }} [cfg]
 *        participants: ids del par (null → cualquier usuario con sesión). photoIds: fotos que existen (para la clave foránea de letter_photos; null → no se comprueba).
 * @returns {{ exec(q, ctx?): {status:number, data:any, error:object|null} }}
 *   q = { table, op: 'select'|'insert'|'update'|'delete', filters: [col, expr][], payload?, order?, limit?, offset?, select?, single?, maybe? }
 *   ctx = { user: {id}|null, nowMs?: number }
 */
export function createLettersEngine(tables, cfg = {}) {
  const schema = cfg.schema === 'legacy' ? 'legacy' : 'v2';
  const open = cfg.rls === 'open';
  const participants = cfg.participants === undefined ? null : cfg.participants;
  const photoIds = cfg.photoIds ? new Set([...cfg.photoIds].map(String)) : null;
  let seq = (tables.letters || []).length + 100;
  let chapterSeq = (tables.letter_chapters || []).length;

  const isoNow = (ctx) => new Date(ctx.nowMs ?? Date.now()).toISOString();
  const uid = (ctx) => ctx.user?.id ?? null;
  const isPair = (ctx) => !!ctx.user && (participants === null || participants.includes(ctx.user.id));
  const visibleLetter = (r, ctx) => isPair(ctx) && (r.author_id === uid(ctx) || (r.status === 'published' && (r.publish_at == null || Date.parse(r.publish_at) <= (ctx.nowMs ?? Date.now()))));
  const ownLetter = (id, ctx) => (tables.letters || []).some((l) => l.id === id && l.author_id === uid(ctx) && isPair(ctx));

  /** Políticas propuestas (sql/cartas-nuevas.sql §6). */
  const POLICY = {
    letters: { select: visibleLetter, insert: (r, c) => isPair(c) && r.author_id === uid(c), update: (r, c) => isPair(c) && r.author_id === uid(c), delete: (r, c) => isPair(c) && r.author_id === uid(c) },
    letter_chapters: { select: (r, c) => isPair(c), insert: (r, c) => isPair(c) && r.created_by === uid(c), update: (r, c) => isPair(c) && r.created_by === uid(c), delete: (r, c) => isPair(c) && r.created_by === uid(c) },
    letter_photos: {
      select: (r, c) => isPair(c) && (tables.letters || []).some((l) => l.id === r.letter_id && visibleLetter(l, c)),
      insert: (r, c) => ownLetter(r.letter_id, c), update: (r, c) => ownLetter(r.letter_id, c), delete: (r, c) => ownLetter(r.letter_id, c),
    },
    letter_favorites: { select: (r, c) => isPair(c) && r.user_id === uid(c), insert: (r, c) => isPair(c) && r.user_id === uid(c), update: () => false, delete: (r, c) => isPair(c) && r.user_id === uid(c) },
    letter_reads: { select: (r, c) => isPair(c) && r.user_id === uid(c), insert: (r, c) => isPair(c) && r.user_id === uid(c), update: () => false, delete: (r, c) => isPair(c) && r.user_id === uid(c) },
    letter_participants: { select: (r, c) => r.user_id === uid(c), insert: () => false, update: () => false, delete: () => false },
  };
  const allowed = (table, op, row, ctx) => open || POLICY[table][op](row, ctx);

  const selectCols = (row, select) => {
    if (!select || select === '*') return row;
    const cols = select.split(',').map((s) => s.trim()).filter(Boolean);
    if (!cols.length || cols.includes('*')) return row;
    return Object.fromEntries(cols.map((c) => [c, row[c] === undefined ? null : row[c]]));
  };
  const sortRows = (rows, order) => {
    if (!order) return rows;
    const specs = String(order).split(',').map((s) => { const [col, ...m] = s.split('.'); return { col, desc: m.includes('desc'), nullsFirst: m.includes('nullsfirst') ? true : m.includes('nullslast') ? false : null }; });
    return [...rows].sort((a, b) => {
      for (const { col, desc, nullsFirst } of specs) {
        const av = a[col]; const bv = b[col];
        if (av == null && bv == null) continue;
        const nf = nullsFirst ?? desc; // PostgreSQL: nulos al final en ascendente y al principio en descendente
        if (av == null) return nf ? -1 : 1;
        if (bv == null) return nf ? 1 : -1;
        const c = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), 'es');
        if (c) return desc ? -c : c;
      }
      return 0;
    });
  };

  /** Restricciones de la tabla (las mismas de sql/cartas-nuevas.sql). Devuelve un error de PostgREST o null. */
  function constraints(table, row) {
    if (table === 'letters') {
      if (row.title == null || String(row.title).trim() === '') return check(table, 'letters_title_length');
      if (String(row.title).trim().length > 160) return check(table, 'letters_title_length');
      if (row.body == null || String(row.body).trim() === '' || String(row.body).length > 20000) return check(table, 'letters_body_length');
      if (!KINDS.includes(row.kind)) return check(table, 'letters_kind_check');
      if (!STATUSES.includes(row.status)) return check(table, 'letters_status_check');
      if (row.letter_date != null && !DATE_RE.test(String(row.letter_date))) return pgErr(400, '22007', `invalid input syntax for type date: "${row.letter_date}"`);
      if (row.kind === 'dated' && row.letter_date == null) return check(table, 'letters_dated_needs_date');
      if (row.status !== 'published' && row.publish_at != null) return check(table, 'letters_publish_at_needs_published');
      if (row.chapter_id != null && !(tables.letter_chapters || []).some((c) => c.id === row.chapter_id)) return pgErr(409, '23503', 'insert or update on table "letters" violates foreign key constraint "letters_chapter_id_fkey"');
    }
    if (table === 'letter_chapters') {
      if (row.title == null || String(row.title).trim() === '' || String(row.title).trim().length > 120) return check(table, 'letter_chapters_title_length');
      if (row.ends_on && row.starts_on && row.ends_on < row.starts_on) return check(table, 'letter_chapters_dates');
    }
    if (table === 'letter_photos') {
      if (!(tables.letters || []).some((l) => l.id === row.letter_id)) return pgErr(409, '23503', 'insert or update on table "letter_photos" violates foreign key constraint "letter_photos_letter_id_fkey"');
      if (photoIds && !photoIds.has(String(row.photo_id))) return pgErr(409, '23503', 'insert or update on table "letter_photos" violates foreign key constraint "letter_photos_photo_id_fkey"');
    }
    if ((table === 'letter_favorites' || table === 'letter_reads') && !ID_RE.test(String(row.letter_id ?? ''))) return check(table, `${table}_letter_id_check`);
    return null;
  }

  const keyOf = (table, row) => PK[table].map((c) => String(row[c])).join('|');

  function exec(q, ctx = {}) {
    const table = q.table;
    if (schema === 'legacy' || !LETTER_TABLES.includes(table)) return missing(table);
    const rows = tables[table] || (tables[table] = []);
    if (!open && !ctx.user && table !== 'letter_participants') return pgErr(401, '42501', `permission denied for table ${table}`); // anon: sin permisos (revoke)
    let target;
    try {
      target = (q.filters || []).filter(([k]) => !RESERVED.has(k)).reduce((acc, [k, v]) => acc.filter(predicate(k, v)), rows);
    } catch (e) { return pgErr(400, 'PGRST100', String(e.message)); }
    const respond = (list, status = 200) => {
      const out = list.map((r) => selectCols(structuredClone(r), q.select));
      if (q.single) return out.length === 1 ? { status, data: out[0], error: null } : pgErr(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned');
      if (q.maybe) return out.length <= 1 ? { status, data: out[0] ?? null, error: null } : pgErr(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned');
      return { status, data: out, error: null };
    };

    if (q.op === 'select') {
      const visible = target.filter((r) => allowed(table, 'select', r, ctx));
      const sorted = sortRows(visible, q.order);
      const off = Number(q.offset) || 0;
      const lim = q.limit == null ? undefined : off + Number(q.limit);
      return respond(sorted.slice(off, lim));
    }

    if (q.op === 'insert') {
      const list = Array.isArray(q.payload) ? q.payload : [q.payload];
      if (!list.length || list.some((x) => !x || typeof x !== 'object')) return pgErr(400, 'PGRST102', 'Empty or invalid json');
      const staged = [];
      for (const item of list) {
        const bad = Object.keys(item).find((k) => !COLUMNS[table].includes(k));
        if (bad) return pgErr(400, 'PGRST204', `Could not find the '${bad}' column of '${table}' in the schema cache`);
        const t = isoNow(ctx);
        let row;
        if (table === 'letters') {
          // Disparador de guarda (BEFORE INSERT): created_at y updated_at los pone la base; el autor por omisión es auth.uid().
          row = { id: letterUuid(++seq), chapter_id: null, kind: 'single', letter_date: null, status: 'draft', publish_at: null, ...item, author_id: item.author_id ?? uid(ctx), created_at: t, updated_at: t };
        } else if (table === 'letter_chapters') {
          row = { id: chapterUuid(++chapterSeq), description: null, starts_on: null, ends_on: null, position: 0, ...item, created_by: item.created_by ?? uid(ctx), created_at: t, updated_at: t };
        } else if (table === 'letter_photos') {
          row = { position: 0, ...item, created_at: t };
        } else if (table === 'letter_favorites') {
          row = { ...item, user_id: item.user_id ?? uid(ctx), created_at: t };
        } else if (table === 'letter_reads') {
          row = { ...item, user_id: item.user_id ?? uid(ctx), read_at: t };
        } else row = { ...item };
        if (!allowed(table, 'insert', row, ctx)) return rlsErr(table);
        const err = constraints(table, row);
        if (err) return err;
        if ([...rows, ...staged].some((r) => keyOf(table, r) === keyOf(table, row))) return pgErr(409, '23505', `duplicate key value violates unique constraint "${table}_pkey"`);
        staged.push(row);
      }
      rows.push(...staged);
      return respond(staged, 201);
    }

    if (q.op === 'update') {
      const patch = q.payload;
      if (!patch || typeof patch !== 'object') return pgErr(400, 'PGRST102', 'Empty or invalid json');
      if (!(q.filters || []).some(([k]) => !RESERVED.has(k))) return pgErr(400, '21000', 'UPDATE requires a WHERE clause');
      const bad = Object.keys(patch).find((k) => !COLUMNS[table].includes(k));
      if (bad) return pgErr(400, 'PGRST204', `Could not find the '${bad}' column of '${table}' in the schema cache`);
      const mine = target.filter((r) => allowed(table, 'update', r, ctx)); // RLS: lo que no se puede tocar simplemente no aparece
      const updated = [];
      for (const r of mine) {
        const next = { ...r, ...patch };
        // Disparador de guarda (BEFORE UPDATE): id, autor y fecha de creación no cambian jamás; updated_at lo pone la base.
        if (table === 'letters' && (next.id !== r.id || next.author_id !== r.author_id || next.created_at !== r.created_at)) return pgErr(403, '42501', 'No se pueden cambiar el id, el autor ni la fecha de creación de una carta');
        if (table === 'letters' || table === 'letter_chapters') next.updated_at = isoNow(ctx);
        if (!open && !allowed(table, 'update', next, ctx)) return rlsErr(table); // WITH CHECK
        const err = constraints(table, next);
        if (err) return err;
        updated.push([r, next]);
      }
      for (const [r, next] of updated) Object.assign(r, next);
      return respond(updated.map(([r]) => r), 200);
    }

    if (q.op === 'delete') {
      if (!(q.filters || []).some(([k]) => !RESERVED.has(k))) return pgErr(400, '21000', 'DELETE requires a WHERE clause');
      const mine = new Set(target.filter((r) => allowed(table, 'delete', r, ctx)));
      for (let i = rows.length - 1; i >= 0; i--) if (mine.has(rows[i])) rows.splice(i, 1);
      if (table === 'letters') { // on delete cascade (letter_photos) y disparador de limpieza (favoritos y lecturas de esa carta, de cualquier persona)
        const gone = new Set([...mine].map((r) => r.id));
        for (const t of ['letter_photos', 'letter_favorites', 'letter_reads']) {
          const arr = tables[t] || [];
          for (let i = arr.length - 1; i >= 0; i--) if (gone.has(arr[i].letter_id)) arr.splice(i, 1);
        }
      }
      return respond([...mine], 200);
    }
    return pgErr(400, 'PGRST000', `operación desconocida: ${q.op}`);
  }

  return { exec, isPair, visibleLetter };
}

/* ═══ Enganche HTTP con mock-supabase ══════════════════════════════════════════════════════════════ */

/** Respuesta de `/rest/v1/letters…` cuando el esquema es legacy (las tablas no existen). */
export function lettersMissingResponse(path = '/rest/v1/letters') {
  const table = String(path).replace(/^\/rest\/v1\//, '');
  return { status: 404, type: 'application/json', body: JSON.stringify({ code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache`, details: null, hint: null }) };
}

/**
 * Plugin del esquema v2 para createMockSupabase (HTTP). Se activa con la opción `lettersSchema: 'v2'` y recibe `letters` (filas iniciales o
 * makeLetterFixtures()). Expone `tables` (para inspeccionar), `engine` y `rest(rec, table, user)`.
 *   opts.lettersParticipants (ids del par, por omisión cualquiera con sesión) · opts.lettersRls ('proposed' | 'open')
 */
export function createLettersPlugin({ opts = {}, photos = [] } = {}) {
  const seed = opts.letters || makeLetterFixtures();
  const tables = structuredClone({ letters: [], letter_chapters: [], letter_photos: [], letter_favorites: [], letter_reads: [], letter_participants: [], ...seed });
  const engine = createLettersEngine(tables, { schema: 'v2', rls: opts.lettersRls, participants: opts.lettersParticipants ?? null, photoIds: photos.map((p) => p.id) });

  function rest(rec, table, user) {
    const { method, params, headers } = rec;
    const prefer = Object.fromEntries(String(headers.prefer || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const i = s.indexOf('='); return i < 0 ? [s, true] : [s.slice(0, i), s.slice(i + 1)]; }));
    const wantsRows = prefer.return === 'representation';
    const single = /pgrst\.object\+json/i.test(headers.accept || '');
    const json = (status, body, extra) => ({ status, type: 'application/json', body: JSON.stringify(body), headers: extra });
    const fail = (e) => json(e.status, e.error);
    const filters = [...params.entries()].filter(([k]) => !RESERVED.has(k));
    const q = { table, filters, order: params.get('order'), limit: params.get('limit'), offset: params.get('offset'), select: params.get('select'), single };
    const ctx = { user: user ? { id: user.id } : null };
    if (method === 'GET' || method === 'HEAD') {
      const r = engine.exec({ ...q, op: 'select' }, ctx);
      if (r.error) return fail(r);
      return { status: 200, type: 'application/json', body: method === 'HEAD' ? '' : JSON.stringify(r.data), headers: { 'Content-Range': Array.isArray(r.data) && r.data.length ? `0-${r.data.length - 1}/${r.data.length}` : '*/0' } };
    }
    if (method === 'POST') {
      const r = engine.exec({ ...q, op: 'insert', payload: rec.json, single }, ctx);
      if (r.error) return fail(r);
      return wantsRows ? json(201, r.data) : { status: 201, type: 'application/json', body: '' };
    }
    if (method === 'PATCH' || method === 'DELETE') {
      const r = engine.exec({ ...q, op: method === 'PATCH' ? 'update' : 'delete', payload: rec.json, single: false }, ctx);
      if (r.error) return fail(r);
      return wantsRows ? json(200, r.data) : { status: 204, type: 'application/json', body: '' };
    }
    return json(405, { message: 'método no soportado' });
  }
  return { tables, engine, rest, attach() {} };
}
