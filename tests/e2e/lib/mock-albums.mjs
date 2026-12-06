// Álbumes independientes SIMULADOS (Misión 03.1). Solo Node, nada sale a la red. Complementa a mock-supabase.mjs (que se engancha con
// unas pocas líneas aditivas) y sirve también a las pruebas unitarias (tests/unit/albums-fake-client.mjs).
//
//  · `schema: 'v2' | 'legacy'` (opción de createMockSupabase / launch; por omisión legacy = comportamiento de siempre):
//      v2     → `photos` admite `title` y `album_id`, y existe la tabla `albums`.
//      legacy → `photos` NO tiene esas columnas y `/rest/v1/albums` responde como PostgREST sin la tabla (404 PGRST205).
//  · Tabla `albums`: select (eq/neq/in/is/not, order, limit/offset), insert, PATCH (también por lote `id=in.(…)` sobre `photos`),
//    DELETE con `on delete set null` hacia `photos.album_id`, índice único `lower(btrim(name))` (409 · 23505), nombre obligatorio (23502),
//    portada que debe ser una foto existente (23503) y `cover_photo_id` en NULL si la foto se borra (también `on delete set null`).
//  · makePhotos(n, { schema: 'v2', … }) → mismas fotos con `title` y `album_id` coherentes (ver applySchema); en legacy solo `album`.
// No simula el RLS real (solo la política sencilla de mock.rls): jamás da por verificado el RLS de producción.

const pad12 = (n) => String(n).padStart(12, '0');
/** UUID determinista para los álbumes de prueba. */
export const albumUuid = (n) => `00000000-0000-4000-8000-${pad12(n)}`;

export const ALBUM_COLUMNS = Object.freeze(['id', 'name', 'description', 'cover_photo_id', 'created_by', 'created_at', 'updated_at']);
export const V2_PHOTO_COLUMNS = Object.freeze(['title', 'album_id']);

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const dbKey = (s) => String(s ?? '').trim().toLowerCase(); // el índice real: lower(btrim(name)) (no quita acentos)

/* ═══ Datos: de makePhotos al esquema v2 ═══════════════════════════════════════════════════════ */

/**
 * Pasa recuerdos del arnés al esquema v2, como lo haría la migración. Con schema 'legacy' (o sin él) devuelve las mismas filas.
 *  · Álbumes: valores DISTINTOS de `album` (sin distinguir mayúsculas ni acentos, con la primera grafía) con al menos `minMembers` recuerdos
 *    (por omisión 2: un nombre que solo tiene una foto es un recuerdo individual, no un álbum). `album_id` apunta a su álbum.
 *  · `title`: 'distinct' (por omisión: cada foto de un álbum con su propio nombre y los recuerdos individuales conservan el suyo),
 *    'copy' (title = album: variante A del backfill) o 'null' (variante B).
 *  · La columna histórica `album` NO se toca nunca.
 * El arreglo devuelto lleva una propiedad no enumerable `albums` con las filas de la tabla (la recoge createMockSupabase).
 */
export function applySchema(photos, opts = {}) {
  if (opts.schema !== 'v2') return photos;
  const minMembers = opts.minMembers ?? 2;
  const mode = opts.titles ?? 'distinct';
  const groups = new Map();
  for (const p of photos) {
    const k = norm(p.album);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, { name: String(p.album).trim(), ids: [] });
    groups.get(k).ids.push(p.id);
  }
  const albums = [];
  const albumIdByKey = new Map();
  for (const [k, g] of groups) {
    if (g.ids.length < minMembers) continue;
    const id = albumUuid(albums.length + 1);
    albumIdByKey.set(k, id);
    albums.push({ id, name: g.name, description: null, cover_photo_id: null, created_by: 'u1', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' });
  }
  const out = photos.map((p) => {
    const k = norm(p.album);
    const album_id = albumIdByKey.get(k) ?? null;
    let title = null;
    if (mode === 'copy') title = p.album ?? null;
    else if (mode === 'distinct') title = !p.album ? null : (album_id ? `Recuerdo ${p.id} · ${String(p.album).trim()}` : p.album);
    return { ...p, title, album_id };
  });
  Object.defineProperty(out, 'albums', { value: albums, enumerable: false, configurable: true });
  return out;
}

/* ═══ Filtros PostgREST mínimos ════════════════════════════════════════════════════════════════ */

function predicate(col, expr) {
  let neg = false; let e = String(expr);
  if (e.startsWith('not.')) { neg = true; e = e.slice(4); }
  const dot = e.indexOf('.');
  if (dot < 0) throw new Error(`filtro no soportado: ${col}=${expr}`);
  const op = e.slice(0, dot); const val = e.slice(dot + 1);
  const unq = (s) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, '$1') : s);
  let fn;
  switch (op) {
    case 'eq': fn = (r) => r[col] != null && String(r[col]) === val; break;
    case 'neq': fn = (r) => r[col] == null || String(r[col]) !== val; break;
    case 'in': { const list = val.replace(/^\(|\)$/g, '').split(',').map((s) => unq(s.trim())); fn = (r) => r[col] != null && list.includes(String(r[col])); break; }
    case 'is': fn = (r) => (val === 'null' ? r[col] == null : val === 'true' ? r[col] === true : r[col] === false); break;
    default: throw new Error(`operador no soportado por el simulador de álbumes: ${op}`);
  }
  return neg ? (r) => !fn(r) : fn;
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
const pgErr = (status, code, message) => ({ status, data: null, error: { code, message, details: null, hint: null } });

/* ═══ Motor (tablas en memoria) ════════════════════════════════════════════════════════════════ */

/**
 * @param {{ photos: object[], albums: object[] }} tables  Arreglos que se modifican en sitio (los mismos que ve el resto del simulador).
 * @param {{ schema?: 'v2'|'legacy', photoColumns?: string[] }} [cfg]
 * @returns {{ exec(q): {status:number, data:any, error:object|null} }}
 *   q = { table: 'photos'|'albums', op: 'select'|'insert'|'update'|'delete', filters: [col, expr][], payload?, order?, limit?, offset?, select?, single? }
 */
export function createAlbumsEngine(tables, cfg = {}) {
  const schema = cfg.schema === 'legacy' ? 'legacy' : 'v2';
  const photoColumns = cfg.photoColumns || null;
  const now = () => new Date().toISOString();
  let seq = tables.albums.length;

  const selectCols = (row, select) => {
    if (!select || select === '*') return row;
    const cols = select.split(',').map((s) => s.trim()).filter(Boolean);
    if (!cols.length || cols.includes('*')) return row;
    return Object.fromEntries(cols.map((c) => [c, row[c] === undefined ? null : row[c]]));
  };
  const sortRows = (rows, order) => {
    if (!order) return rows;
    const specs = String(order).split(',').map((s) => { const [col, ...m] = s.split('.'); return { col, desc: m.includes('desc') }; });
    return [...rows].sort((a, b) => {
      for (const { col, desc } of specs) {
        const av = a[col]; const bv = b[col];
        if (av == null && bv == null) continue;
        if (av == null) return desc ? -1 : 1;
        if (bv == null) return desc ? 1 : -1;
        const c = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), 'es');
        if (c) return desc ? -c : c;
      }
      return 0;
    });
  };
  const badColumn = (table, payload) => {
    if (table === 'albums') return Object.keys(payload).find((k) => !ALBUM_COLUMNS.includes(k));
    if (schema === 'legacy') return Object.keys(payload).find((k) => V2_PHOTO_COLUMNS.includes(k));
    return photoColumns ? Object.keys(payload).find((k) => !photoColumns.includes(k)) : undefined;
  };
  const columnError = (table, col) => pgErr(400, 'PGRST204', `Could not find the '${col}' column of '${table}' in the schema cache`);
  const albumExists = (id) => tables.albums.some((a) => String(a.id) === String(id));
  const photoExists = (id) => tables.photos.some((p) => String(p.id) === String(id));
  const nameTaken = (name, exceptId) => tables.albums.some((a) => String(a.id) !== String(exceptId ?? '') && dbKey(a.name) === dbKey(name));

  /** `on delete set null` de photos.album_id → albums.id y de albums.cover_photo_id → photos.id (se aplica al leer/escribir `albums`). */
  const syncCovers = () => { for (const a of tables.albums) if (a.cover_photo_id != null && !photoExists(a.cover_photo_id)) a.cover_photo_id = null; };

  function exec(q) {
    if (q.table === 'albums' && schema === 'legacy') return pgErr(404, 'PGRST205', "Could not find the table 'public.albums' in the schema cache");
    const rows = tables[q.table];
    if (!rows) return pgErr(404, 'PGRST205', `Could not find the table 'public.${q.table}' in the schema cache`);
    let target;
    try {
      target = (q.filters || []).filter(([k]) => !RESERVED.has(k)).reduce((acc, [k, v]) => acc.filter(predicate(k, v)), rows);
    } catch (e) { return pgErr(400, 'PGRST100', String(e.message)); }
    const respond = (list, status = 200) => {
      const out = list.map((r) => selectCols(structuredClone(r), q.select));
      if (q.single) return out.length === 1 ? { status, data: out[0], error: null } : pgErr(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned');
      return { status, data: out, error: null };
    };

    if (q.op === 'select') {
      if (q.table === 'albums') syncCovers();
      const sorted = sortRows(target, q.order);
      const off = Number(q.offset) || 0;
      const lim = q.limit == null ? undefined : off + Number(q.limit);
      return respond(sorted.slice(off, lim));
    }

    if (q.op === 'insert') {
      const list = Array.isArray(q.payload) ? q.payload : [q.payload];
      if (!list.length || list.some((x) => !x || typeof x !== 'object')) return pgErr(400, 'PGRST102', 'Empty or invalid json');
      const staged = [];
      for (const item of list) {
        const bad = badColumn(q.table, item);
        if (bad) return columnError(q.table, bad);
        if (q.table === 'albums') {
          if (item.name == null || String(item.name).trim() === '') return pgErr(400, '23502', 'null value in column "name" of relation "albums" violates not-null constraint');
          if (nameTaken(item.name) || staged.some((s) => dbKey(s.name) === dbKey(item.name))) return pgErr(409, '23505', 'duplicate key value violates unique constraint "albums_name_unique_idx"');
          if (item.cover_photo_id != null && !photoExists(item.cover_photo_id)) return pgErr(409, '23503', 'insert or update on table "albums" violates foreign key constraint "albums_cover_photo_id_fkey"');
          staged.push({ id: albumUuid(++seq), description: null, cover_photo_id: null, created_by: null, created_at: now(), updated_at: now(), ...item });
        } else {
          if (item.album_id != null && !albumExists(item.album_id)) return pgErr(409, '23503', 'insert or update on table "photos" violates foreign key constraint "photos_album_id_fkey"');
          const nums = [...rows, ...staged].map((r) => Number(r.id)).filter(Number.isFinite);
          const row = { id: (nums.length ? Math.max(...nums) : 1000) + 1, created_at: now(), ...item };
          if (schema === 'v2') { if (!('title' in row)) row.title = null; if (!('album_id' in row)) row.album_id = null; }
          staged.push(row);
        }
      }
      rows.push(...staged);
      return respond(staged, 201);
    }

    if (q.op === 'update') {
      const patch = q.payload;
      if (!patch || typeof patch !== 'object') return pgErr(400, 'PGRST102', 'Empty or invalid json');
      if (!(q.filters || []).some(([k]) => !RESERVED.has(k))) return pgErr(400, '21000', 'UPDATE requires a WHERE clause');
      const bad = badColumn(q.table, patch);
      if (bad) return columnError(q.table, bad);
      if (q.table === 'albums') {
        if ('name' in patch) {
          if (patch.name == null || String(patch.name).trim() === '') return pgErr(400, '23502', 'null value in column "name" of relation "albums" violates not-null constraint');
          if (target.length > 1) return pgErr(409, '23505', 'duplicate key value violates unique constraint "albums_name_unique_idx"');
          if (target.length === 1 && nameTaken(patch.name, target[0].id)) return pgErr(409, '23505', 'duplicate key value violates unique constraint "albums_name_unique_idx"');
        }
        if (patch.cover_photo_id != null && !photoExists(patch.cover_photo_id)) return pgErr(409, '23503', 'insert or update on table "albums" violates foreign key constraint "albums_cover_photo_id_fkey"');
        if ('id' in patch && target.some((r) => String(r.id) !== String(patch.id))) return pgErr(400, '42501', 'no se puede cambiar el identificador (simulador)');
      } else if (patch.album_id != null && !albumExists(patch.album_id)) {
        return pgErr(409, '23503', 'insert or update on table "photos" violates foreign key constraint "photos_album_id_fkey"');
      }
      for (const r of target) Object.assign(r, patch);
      return respond(target, 200);
    }

    if (q.op === 'delete') {
      if (!(q.filters || []).some(([k]) => !RESERVED.has(k))) return pgErr(400, '21000', 'DELETE requires a WHERE clause');
      const ids = new Set(target);
      for (let i = rows.length - 1; i >= 0; i--) if (ids.has(rows[i])) rows.splice(i, 1);
      if (q.table === 'albums') for (const p of tables.photos) if (p.album_id != null && !albumExists(p.album_id)) p.album_id = null; // on delete set null
      if (q.table === 'photos') syncCovers(); // albums.cover_photo_id → photos.id también es on delete set null
      return respond(target, 200);
    }
    return pgErr(400, 'PGRST000', `operación desconocida: ${q.op}`);
  }

  return { exec, syncCovers };
}

/* ═══ Enganche HTTP con mock-supabase ══════════════════════════════════════════════════════════ */

/** Respuesta de `/rest/v1/albums` cuando el esquema es legacy (la tabla no existe). */
export function albumsMissingResponse() {
  return { status: 404, type: 'application/json', body: JSON.stringify({ code: 'PGRST205', message: "Could not find the table 'public.albums' in the schema cache", details: null, hint: "Perhaps you meant the table 'public.photos'" }) };
}

/**
 * Plugin del esquema v2 para createMockSupabase. Lo crea mock-supabase.mjs con { opts, photos, COLUMNS }:
 *  · añade `title` y `album_id` a COLUMNS.photos y completa las filas existentes con null;
 *  · expone `rows` (tabla albums), `rest(rec, user)` (la ruta /rest/v1/albums) y `attach(mock)` (para leer mock.rls).
 */
export function createAlbumsPlugin({ opts, photos, COLUMNS }) {
  COLUMNS.photos = [...COLUMNS.photos, ...V2_PHOTO_COLUMNS.filter((c) => !COLUMNS.photos.includes(c))];
  for (const r of photos) { if (!('title' in r)) r.title = null; if (!('album_id' in r)) r.album_id = null; }
  const rows = structuredClone(opts.albums || opts.photos?.albums || []);
  const engine = createAlbumsEngine({ photos, albums: rows }, { schema: 'v2', photoColumns: COLUMNS.photos });
  let mockRef = null;

  function rest(rec, user) {
    const { method, params, headers } = rec;
    const rls = (mockRef && mockRef.rls) || { read: 'public', insert: 'authed', update: 'authed', delete: 'authed' };
    const allowed = (op) => rls[op] === 'public' || (rls[op] === 'authed' && !!user);
    const prefer = Object.fromEntries(String(headers.prefer || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const i = s.indexOf('='); return i < 0 ? [s, true] : [s.slice(0, i), s.slice(i + 1)]; }));
    const wantsRows = prefer.return === 'representation';
    const single = /pgrst\.object\+json/i.test(headers.accept || '');
    const json = (status, body, extra) => ({ status, type: 'application/json', body: JSON.stringify(body), headers: extra });
    const fail = (e) => json(e.status, e.error);
    const filters = [...params.entries()].filter(([k]) => !RESERVED.has(k));
    const q = { table: 'albums', filters, order: params.get('order'), limit: params.get('limit'), offset: params.get('offset'), select: params.get('select'), single };

    if (method === 'GET' || method === 'HEAD') {
      if (rls.read === 'deny' || (rls.read === 'authed' && !user)) return json(401, { code: '42501', message: 'JWT required', details: null, hint: null });
      const r = engine.exec({ ...q, op: 'select' });
      if (r.error) return fail(r);
      const body = method === 'HEAD' ? '' : JSON.stringify(r.data);
      return { status: 200, type: 'application/json', body, headers: { 'Content-Range': Array.isArray(r.data) && r.data.length ? `0-${r.data.length - 1}/${r.data.length}` : '*/0' } };
    }
    if (method === 'POST') {
      if (!allowed('insert')) return json(user ? 403 : 401, { code: '42501', message: 'new row violates row-level security policy for table "albums"', details: null, hint: null });
      const r = engine.exec({ ...q, op: 'insert', payload: rec.json, single });
      if (r.error) return fail(r);
      return wantsRows ? json(201, r.data) : { status: 201, type: 'application/json', body: '' };
    }
    if (method === 'PATCH' || method === 'DELETE') {
      const op = method === 'PATCH' ? 'update' : 'delete';
      if (!allowed(op)) return wantsRows ? json(200, single ? null : []) : { status: 204, type: 'application/json', body: '' }; // RLS filtra: 0 filas, sin error
      const r = engine.exec({ ...q, op, payload: rec.json, single: false });
      if (r.error) return fail(r);
      return wantsRows ? json(200, r.data) : { status: 204, type: 'application/json', body: '' };
    }
    return json(405, { message: 'método no soportado' });
  }

  return { rows, engine, rest, attach(mock) { mockRef = mock; } };
}
