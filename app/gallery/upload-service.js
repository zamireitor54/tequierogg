// Subida de recuerdos de Recuerdos 2.0: máquina de estados por foto, idempotente y honesta
// (docs/gallery-architecture.md §5 y §8).
//
//   pending → preparing → converting|optimizing → uploading → uploaded → inserting → done | failed
//
// Qué garantiza (y qué NO):
//  · Subir el archivo (Storage) y guardar la fila (base de datos) son dos servicios independientes: NO es una transacción.
//    Por eso cada foto lleva un identificador de operación estable (opId) y rutas deterministas:
//       recuerdos/v2-<opId>.<ext>   (original)      recuerdos/v2-<opId>-1440.webp   recuerdos/v2-<opId>-480.webp   (derivados)
//  · Un reintento nunca vuelve a subir lo que ya se subió («ya existe» cuenta como subido) ni duplica filas: antes de insertar
//    se consulta la ruta (findByPath) y, tras una respuesta perdida, se vuelve a comprobar.
//  · Si el archivo subió pero la fila falló, la foto queda `uploaded` con su error y se anota en localStorage
//    (zamge.upload.pending.v1) para reintentar o conciliar sin volver a subir (reconcilePending()).
//  · Si el esquema no admite columnas (error de «column»/«schema cache») se reintenta con las mínimas y se marca `partial`;
//    la ubicación queda en localStorage (claves heredadas). Un fallo de los derivados (WebP/miniatura) NO impide guardar: `partial`.
//  · Nunca se borra ni se sobrescribe ningún archivo (upsert siempre false; removeFile no se usa).
//  · `progress` solo contiene datos reales: fracción de bytes confirmados (y de bytes en vuelo si photo-service informa progreso);
//    null mientras se desconoce.
//
// Las dependencias se inyectan (deps) para poder probar con dobles; sin inyectar se importan de forma diferida.

export const PENDING_KEY = 'zamge.upload.pending.v1';
const PENDING_CAP = 50;
const DEFAULT_TIMEOUTS = Object.freeze({ original: 300000, derivative: 120000, db: 30000 });
const COLUMN_ERROR = /(column|columna).*(created_by|author_email|author_name|map_location|map_lat|map_lng|title|album_id)|schema cache|could not find the .* column|does not exist/i;
const MESSAGES = Object.freeze({
  noAuth: 'Inicia sesión para guardar recuerdos.',
  noService: 'El servicio de guardado no está disponible ahora. Inténtalo de nuevo en un momento.',
  prepare: 'No pude preparar esa fotografía.',
  upload: 'No se pudo subir la fotografía. Revisa tu conexión e inténtalo de nuevo.',
  forbidden: 'No tienes permiso para guardar. Inicia sesión de nuevo e inténtalo otra vez.',
  tooLarge: 'La fotografía es demasiado grande para subirla.',
  insert: 'La fotografía se subió, pero falta guardar el recuerdo. Puedes reintentar sin volver a subirla.',
  unknownState: 'No se pudo comprobar si el recuerdo ya se guardó. Reintenta para evitar duplicados.',
  cancelled: 'Cancelado.',
});

/* ── Utilidades ───────────────────────────────────────────────────────────────────────────── */
/** Hash de 53 bits (cyrb53). Solo para derivar identificadores estables; no es criptográfico. */
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Identificador de operación (22 caracteres [0-9a-z]) derivado de forma determinista del lote, la posición y el archivo. */
export function makeOpId(batchId, index, file) {
  const s = `${batchId}|${index}|${file?.name ?? ''}|${file?.size ?? 0}|${file?.lastModified ?? 0}`;
  return cyrb53(s, 0x9e37).toString(36).padStart(11, '0') + cyrb53(s, 0x85eb).toString(36).padStart(11, '0');
}

/** Rutas deterministas de una operación (dentro del bucket «recuerdos», como las fotos históricas). */
export function pathsFor(opId, ext = 'jpg') {
  const base = `recuerdos/v2-${opId}`;
  return { original: `${base}.${ext}`, display: `${base}-1440.webp`, thumb: `${base}-480.webp` };
}

const clean = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s || null;
};

function validDay(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? m[0] : null;
}

const finiteOrNull = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

function normalizeFields(fields = {}) {
  const loc = fields.location && typeof fields.location === 'object' ? fields.location : null;
  // Esquema v2 (Misión 03.1): si vienen las claves `title` o `album_id` (aunque sean null) la fila lleva el nombre del recuerdo y el álbum por
  // separado y NO escribe `album`; si no, es el esquema anterior (`album` = nombre y agrupación a la vez). El almacén decide según la base de datos.
  const v2 = Object.prototype.hasOwnProperty.call(fields, 'title') || Object.prototype.hasOwnProperty.call(fields, 'album_id');
  const lat = finiteOrNull(loc?.lat);
  const lng = finiteOrNull(loc?.lng);
  const coords = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6);
  return {
    v2,
    album: clean(fields.album),
    title: clean(fields.title),
    album_id: clean(fields.album_id),
    place: clean(fields.place),
    date: validDay(fields.date),
    caption: clean(fields.caption),
    location: loc && (clean(loc.label) || coords) ? { label: clean(loc.label) || '', lat: coords ? lat : null, lng: coords ? lng : null } : null,
  };
}

/** Resultado de un servicio → { ok, ... }. Tolera servicios que lanzan, que devuelven {error} o datos sueltos. */
function norm(res) {
  if (res && typeof res === 'object' && typeof res.ok === 'boolean') return res;
  if (res && typeof res === 'object' && res.error) {
    return { ok: false, error: String(res.error.message || res.error), status: res.error.status ?? res.status, code: res.error.code ?? res.code };
  }
  return { ok: true, data: res };
}

/** Fila devuelta por un servicio ({ item } | { data } | { row } | la propia fila | arreglo). */
function rowOf(res) {
  let v = res?.item ?? res?.row ?? res?.photo ?? res?.data ?? (res && 'id' in res ? res : null);
  if (Array.isArray(v)) v = v[0];
  return v && typeof v === 'object' ? v : null;
}

const isAlreadyExists = (res) => res?.status === 409 || res?.status === '409' || /already exists|duplicate/i.test(`${res?.error || ''} ${res?.code || ''}`);
const isColumnError = (res) => !res?.ok && (COLUMN_ERROR.test(String(res?.error || '')) || res?.code === 'PGRST204' || res?.code === '42703');
const isAmbiguous = (res) => !res?.ok && (res.timeout || res.thrown || res.status === undefined || res.status === null || res.status === 0 || res.status === 408 || Number(res.status) >= 500);

function withTimeout(fn, ms) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, error: 'Tiempo de espera agotado', timeout: true }), ms); });
  return Promise.race([Promise.resolve().then(fn), timeout]).finally(() => clearTimeout(timer));
}

async function call(fn, ms) {
  try { return norm(await withTimeout(fn, ms)); } catch (e) {
    return { ok: false, error: String(e?.message || e || 'Error'), status: e?.status, code: e?.code, thrown: true };
  }
}

/* ── Fila pendiente en localStorage ───────────────────────────────────────────────────────── */
function createPendingStore(getStorage) {
  const read = () => {
    try {
      const v = JSON.parse(getStorage()?.getItem(PENDING_KEY) || 'null');
      return v && v.v === 1 && v.items && typeof v.items === 'object' ? v : { v: 1, items: {} };
    } catch { return { v: 1, items: {} }; }
  };
  const write = (data) => { try { getStorage()?.setItem(PENDING_KEY, JSON.stringify(data)); return true; } catch { return false; } };
  return {
    list: () => Object.values(read().items),
    put(record) {
      const data = read();
      data.items[record.opId] = record;
      const keys = Object.keys(data.items);
      for (const k of keys.slice(0, Math.max(0, keys.length - PENDING_CAP))) delete data.items[k];
      return write(data);
    },
    remove(opId) {
      const data = read();
      if (!(opId in data.items)) return;
      delete data.items[opId];
      write(data);
    },
  };
}

/* ── Dependencias ─────────────────────────────────────────────────────────────────────────── */
async function resolveDeps(deps = {}) {
  const photos = deps.photos || await import('./photo-service.js');
  const image = deps.image || await import('./image-service.js');
  const location = deps.location || await import('./location-service.js');
  const storage = deps.storage !== undefined ? deps.storage : (() => { try { return globalThis.localStorage || null; } catch { return null; } })();
  const getStorage = typeof storage === 'function' ? storage : () => storage;
  return { photos, image, location, getStorage, pending: createPendingStore(getStorage), timeouts: { ...DEFAULT_TIMEOUTS, ...(deps.timeouts || {}) } };
}

const urlOf = (photos, path) => {
  const v = photos.publicUrl(path);
  return typeof v === 'string' ? v : (v?.publicUrl ?? v?.data?.publicUrl ?? '');
};

/* ── Guardar la fila (compartido por la subida y la conciliación) ─────────────────────────── */
/**
 * Inserta la fila de una foto ya subida sin duplicar. Devuelve { ok, item?, partial?, reasons?, error?, unknown? }.
 * `state.maybeInserted`: una inserción anterior pudo haberse completado sin que lo supiéramos (respuesta perdida).
 */
async function saveRow(d, { path, row, minimalRow, location }, state = {}) {
  const t = d.timeouts.db;
  // 1) ¿ya existe? (reintento, respuesta perdida, conciliación)
  const pre = await call(() => d.photos.findByPath(path), t);
  const existing = pre.ok ? rowOf(pre) : null;
  if (existing) {
    const reconciledReasons = new Set(state.reasons || []);
    let item = { ...row, ...existing };
    // Si la fila ya existía sin las columnas nuevas (el esquema no las tiene), se conserva la ubicación aquí, como en 1.0.
    if (location && !('map_lat' in existing) && !('map_location' in existing)) {
      reconciledReasons.add('esquema');
      item = { ...item, map_location: location.label || null, map_lat: location.lat, map_lng: location.lng };
    }
    return { ok: true, item, reconciled: true, partial: reconciledReasons.size > 0 || !!state.partial, reasons: [...reconciledReasons] };
  }
  if (pre.ok) state.maybeInserted = false; // comprobado: aún no hay fila, así que ninguna inserción anterior se completó
  if (!pre.ok && state.maybeInserted) return { ok: false, error: MESSAGES.unknownState, unknown: true };

  // 2) insertar (con las columnas mínimas si el esquema no admite las nuevas)
  let sent = row;
  const reasons = new Set(state.reasons || []);
  // photo-service puede reintentar él mismo con las columnas mínimas (fallback) y lo avisa con partial; si no, lo hacemos aquí.
  let res = await call(() => d.photos.insertPhoto(row, { fallback: true }), t);
  if (res.ok && res.partial) {
    sent = minimalRow;
    reasons.add('esquema');
  } else if (isColumnError(res)) {
    sent = minimalRow;
    reasons.add('esquema');
    res = await call(() => d.photos.insertPhoto(minimalRow), t);
  }

  if (!res.ok) {
    if (isAmbiguous(res)) {
      state.maybeInserted = true;
      const post = await call(() => d.photos.findByPath(path), t);
      const found = post.ok ? rowOf(post) : null;
      if (found) return { ok: true, item: { ...sent, ...found }, reconciled: true, partial: reasons.size > 0, reasons: [...reasons] };
      if (post.ok) state.maybeInserted = false; // se comprobó: no se insertó
    }
    return { ok: false, error: MESSAGES.insert, detail: String(res.error || '').slice(0, 200), unknown: !!state.maybeInserted };
  }

  state.maybeInserted = false;
  let item = { ...sent, ...(rowOf(res) || {}) };
  if (reasons.has('esquema')) {
    // Lo que la base no guarda se conserva en este dispositivo (como en 1.0) y se muestra desde aquí.
    if (location?.label) item.map_location = location.label;
    if (location && location.lat !== null) { item.map_lat = location.lat; item.map_lng = location.lng; }
  }
  if (item.id === undefined || item.id === null) {
    const again = await call(() => d.photos.findByPath(path), t);
    const found = again.ok ? rowOf(again) : null;
    if (found) item = { ...item, ...found };
  }
  return { ok: true, item, partial: reasons.size > 0, reasons: [...reasons] };
}

/* ── Controlador de una subida ────────────────────────────────────────────────────────────── */
/**
 * @param {object} opts
 * @param {File[]} opts.files
 * @param {{ album?, title?, album_id?, place?, date?, caption?, location?: { label, lat, lng } }} [opts.fields]  v2: title y album_id; antes: album
 * @param {{ id?, name?, email? }} [opts.author]
 * @param {object} [opts.deps]  { photos, image, location, storage, timeouts, uuid } (solo pruebas; por omisión, los módulos reales)
 * @param {number} [opts.concurrency=1] fotos procesadas a la vez (1 = en orden, lo más amable con un móvil)
 * @returns {{ jobs, phase, start(), retryFailed(), cancel(), subscribe(fn), result() }}
 *   phase: 'idle' | 'running' | 'finished' (todo guardado) | 'incomplete' (algo falló; se puede reintentar) | 'cancelled'
 */
export function createUpload({ files = [], fields = {}, author = null, deps = {}, concurrency = 1 } = {}) {
  const list = Array.from(files || []);
  const f = normalizeFields(fields);
  const batchId = String(deps.uuid ? deps.uuid() : (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`));
  const listeners = new Set();
  const jobs = list.map((file, index) => ({
    id: makeOpId(batchId, index, file),
    name: String(file?.name || `foto-${index + 1}`),
    status: 'pending',
    progress: null,
    error: undefined,
    partial: false,
    reasons: [],
    item: undefined,
    path: null,
    uploaded: false,
    attempts: 0,
    takenAt: undefined,
    derivatives: undefined,
    maybeInserted: false,
  }));
  const ctx = new Map(jobs.map((j, i) => [j.id, { file: list[i], prepared: null, plan: null, rows: null, total: 0, sent: 0, live: 0, derivMissing: [], derivLost: false }]));
  let phase = 'idle';
  let cancelled = false;
  let abort = new AbortController();
  let running = null;
  let depsPromise = null;
  let lastProgressEmit = 0;

  /* ── Vista pública ── */
  const view = (j) => {
    const o = {
      id: j.id, name: j.name, status: j.status, progress: j.progress, partial: j.partial, uploaded: j.uploaded,
      path: j.path, attempts: j.attempts,
    };
    if (j.error) o.error = j.error;
    if (j.item) o.item = j.item;
    if (j.reasons.length) o.partialReasons = [...j.reasons];
    if (j.takenAt) o.takenAt = j.takenAt;
    if (j.derivatives) o.derivatives = { ...j.derivatives };
    return o;
  };
  const counts = () => {
    const done = jobs.filter((j) => j.status === 'done').length;
    return { done, failed: jobs.length - done, total: jobs.length };
  };
  const snapshot = () => ({ jobs: jobs.map(view), phase, ...counts(), partial: jobs.some((j) => j.partial) });
  const emit = () => {
    if (!listeners.size) return;
    const snap = snapshot();
    for (const fn of [...listeners]) { try { fn(snap); } catch (e) { console.warn('Escucha de subida con error:', e?.message); } }
  };
  const setStatus = (j, status, extra = {}) => { j.status = status; Object.assign(j, extra); emit(); };
  const addReason = (j, reason) => { if (!j.reasons.includes(reason)) j.reasons.push(reason); j.partial = true; };

  const setProgress = (j, c, force = false) => {
    if (!c.total) return;
    const value = Math.max(0, Math.min(1, (c.sent + c.live) / c.total));
    const now = Date.now();
    if (!force && value < 1 && now - lastProgressEmit < 120) { j.progress = value; return; }
    lastProgressEmit = now;
    j.progress = value;
    emit();
  };

  const getDeps = () => (depsPromise ||= resolveDeps(deps));

  /* ── Autor: nunca se guarda sin sesión (el servicio también lo rechaza, no solo el candado visual) ── */
  async function resolveAuthor(d) {
    let id = author?.id || null;
    let email = author?.email || null;
    if (!id) {
      try {
        const s = await d.photos.getSession?.();
        if (s?.authed && s.userId) { id = s.userId; email = email || s.email || null; }
      } catch { /* se prueba con el cliente */ }
    }
    if (!id) {
      try {
        const client = await d.photos.getClient?.();
        const { data } = (await client?.auth?.getSession?.()) || {};
        id = data?.session?.user?.id || null;
        email = email || data?.session?.user?.email || null;
      } catch { /* sin sesión */ }
    }
    return id ? { id, email, name: author?.name || null } : null;
  }

  function buildRows(j, who, url, path) {
    const loc = f.location;
    // minimalRow = lo que acepta un esquema sin migrar: ahí el nombre del recuerdo (title) vive en `album`.
    const minimalRow = { url, path, place: f.place, date: f.date, caption: f.caption, album: f.album ?? f.title };
    const row = {
      ...minimalRow,
      map_location: loc?.label || null,
      map_lat: loc ? loc.lat : null,
      map_lng: loc ? loc.lng : null,
      created_by: who.id,
      author_email: who.email,
      author_name: who.name,
    };
    if (f.v2) { delete row.album; row.title = f.title; row.album_id = f.album_id; } // v2: `album` (texto histórico) ya no se escribe
    return { row, minimalRow };
  }

  const guardCancel = () => { if (cancelled) throw Object.assign(new Error(MESSAGES.cancelled), { cancelled: true }); };

  /* ── Subir un archivo (Storage) ── */
  async function uploadStep(d, j, c, step) {
    const blob = step.blob;
    const timeout = step.kind === 'original' ? d.timeouts.original : d.timeouts.derivative;
    c.live = 0;
    const ctl = new AbortController();
    const onCancel = () => ctl.abort();
    abort.signal.addEventListener('abort', onCancel, { once: true });
    const res = await call(() => d.photos.uploadFile(step.path, blob, {
      contentType: step.type,
      upsert: false, // nunca se sobrescribe nada
      signal: ctl.signal,
      onProgress: (a, b) => {
        const frac = b > 0 ? a / b : a;
        if (Number.isFinite(frac) && frac >= 0 && frac <= 1) { c.live = frac * blob.size; setProgress(j, c); }
      },
    }), timeout);
    abort.signal.removeEventListener('abort', onCancel);
    if (res.timeout) ctl.abort(); // si el servicio lo respeta, no queda una subida colgada; si llegara a terminar, el reintento verá «ya existe»
    c.live = 0;
    if (res.ok || isAlreadyExists(res)) { c.sent += blob.size; setProgress(j, c, true); return { ok: true, existed: !res.ok }; }
    return res;
  }

  function uploadError(res) {
    if (res.status === 401 || res.status === 403) return MESSAGES.forbidden;
    if (res.status === 413) return MESSAGES.tooLarge;
    return MESSAGES.upload;
  }

  function persistPending(d, j, c, rows) {
    d.pending.put({
      opId: j.id, path: j.path, name: j.name, at: Date.now(), attempts: j.attempts,
      row: rows.row, minimalRow: rows.minimalRow, location: f.location,
      width: c.prepared?.width, height: c.prepared?.height,
    });
  }

  /* ── Una foto, de principio a fin; cada paso se salta si ya está hecho ── */
  async function runJob(d, j, who, mode) {
    const c = ctx.get(j.id);
    j.attempts++;
    j.error = undefined;

    // Reintento de derivados de una foto ya guardada (solo si aún están en memoria).
    if (j.status === 'done') {
      if (mode === 'retry' && c?.derivMissing.length && c.prepared) await retryDerivatives(d, j, c);
      return;
    }

    try {
      if (!j.uploaded) {
        guardCancel();
        if (!c.prepared) {
          setStatus(j, 'preparing', { progress: null });
          try {
            c.prepared = await d.image.prepareForUpload(c.file, {
              preview: false, // el Object URL de vista previa es del formulario; aquí no se crea ninguno
              onPhase: (phaseName) => { if (phaseName === 'converting' || phaseName === 'optimizing') setStatus(j, phaseName); },
            });
          } catch (e) {
            const known = ['no-imagen', 'heic-no-disponible', 'heic-fallo', 'decodificar'].includes(e?.code);
            throw Object.assign(new Error(known ? e.message : MESSAGES.prepare), { detail: e?.message });
          }
          if (c.prepared.takenAt) j.takenAt = c.prepared.takenAt;
        }
        guardCancel();

        const p = c.prepared;
        const paths = pathsFor(j.id, p.ext || 'jpg');
        j.path = paths.original;
        c.plan = [
          { kind: 'original', blob: p.original, path: paths.original, type: p.originalType || p.original?.type || 'image/jpeg' },
          ...(p.thumb ? [{ kind: 'thumb', blob: p.thumb, path: paths.thumb, type: 'image/webp' }] : []),
          ...(p.display ? [{ kind: 'display', blob: p.display, path: paths.display, type: 'image/webp' }] : []),
        ];
        c.total = c.plan.reduce((s, st) => s + (st.blob?.size || 0), 0);
        c.sent = 0;
        c.live = 0;

        setStatus(j, 'uploading', { progress: 0 });
        const original = await uploadStep(d, j, c, c.plan[0]);
        if (!original.ok) {
          guardCancel(); // si fue cancelada, no es un fallo de red
          throw Object.assign(new Error(uploadError(original)), { detail: original.error });
        }
        j.uploaded = true;
        const url = urlOf(d.photos, j.path);
        c.rows = buildRows(j, who, url, j.path);
        persistPending(d, j, c, c.rows); // desde aquí, aunque se cierre la página, se puede conciliar sin volver a subir

        // Derivados: su fallo no impide guardar el recuerdo.
        j.derivatives = { ...(p.derivatives || {}) };
        for (const status of Object.values(j.derivatives)) {
          if (status === 'fallo' || status === 'no-disponible') { c.derivLost = true; addReason(j, 'derivados'); } // no se generó: no hay nada que reintentar
        }
        for (const step of c.plan.slice(1)) {
          guardCancel();
          const r = await uploadStep(d, j, c, step);
          j.derivatives[step.kind] = r.ok ? 'subido' : 'fallo';
          if (!r.ok) { c.derivMissing.push(step.kind); addReason(j, 'derivados'); } // se generó pero no subió: se puede reintentar
        }
        setStatus(j, 'uploaded', { progress: 1 });
      } else if (!c.rows) {
        // Foto subida en una vuelta anterior de este mismo controlador: las filas ya se conservaron en la ficha pendiente.
        const url = urlOf(d.photos, j.path);
        c.rows = buildRows(j, who, url, j.path);
      }

      guardCancel(); // si se cancela aquí, queda `uploaded` y anotada para conciliar; nada se pierde
      setStatus(j, 'inserting');
      const saved = await saveRow(d, { path: j.path, row: c.rows.row, minimalRow: c.rows.minimalRow, location: f.location },
        { maybeInserted: j.maybeInserted, reasons: j.reasons, partial: j.partial });
      j.maybeInserted = !!saved.unknown;
      if (!saved.ok) throw Object.assign(new Error(saved.error), { detail: saved.detail, keepUploaded: true });

      for (const r of saved.reasons || []) addReason(j, r);
      j.item = saved.item;
      afterSaved(d, j, c);
      setStatus(j, 'done', { progress: 1 });
      if (!c.derivMissing.length) { c.prepared = null; c.plan = null; } // libera los Blobs
    } catch (e) {
      if (e?.cancelled) {
        // Cancelada: lo ya subido se conserva y queda anotado; lo que no empezó sigue pendiente.
        if (j.uploaded) setStatus(j, 'uploaded');
        else if (j.status !== 'pending') setStatus(j, 'failed', { error: MESSAGES.cancelled });
        return;
      }
      if (j.uploaded && e?.keepUploaded) setStatus(j, 'uploaded', { error: e.message }); // archivo a salvo, registro pendiente
      else setStatus(j, 'failed', { error: e?.message || MESSAGES.upload });
      if (e?.detail) console.warn('Subida de una fotografía:', String(e.detail).slice(0, 120));
    }
  }

  function afterSaved(d, j, c) {
    const item = j.item;
    if (item && item.id !== undefined && item.id !== null) {
      try { if (f.location) d.location.storeLocation?.(item.id, f.location); } catch { /* sin almacenamiento */ }
      try {
        const p = c.prepared;
        if (p?.width > 0 && p?.height > 0) d.image.rememberRatio?.(item.id, p.width / p.height);
      } catch { /* solo es una pista de diseño */ }
    }
    d.pending.remove(j.id);
  }

  async function retryDerivatives(d, j, c) {
    const wanted = c.plan?.filter((s) => s.kind !== 'original' && c.derivMissing.includes(s.kind)) || [];
    for (const step of wanted) {
      const r = await uploadStep(d, j, c, step);
      if (r.ok) {
        j.derivatives = { ...(j.derivatives || {}), [step.kind]: 'subido' };
        c.derivMissing = c.derivMissing.filter((k) => k !== step.kind);
      }
    }
    if (!c.derivMissing.length) {
      if (!c.derivLost) j.reasons = j.reasons.filter((r) => r !== 'derivados');
      j.partial = j.reasons.length > 0;
      c.prepared = null;
      c.plan = null;
    }
    emit();
  }

  /* ── Resultado ── */
  function buildResult() {
    const { done, failed, total } = counts();
    const partial = jobs.some((j) => j.partial);
    const reasons = [...new Set(jobs.flatMap((j) => j.reasons))];
    return {
      // ok = TODO guardado y sin ninguna limitación. Con `partial` o con fallos nunca se anuncia éxito completo.
      ok: total > 0 && failed === 0 && !partial && !cancelled,
      complete: total > 0 && failed === 0, // todas las filas quedaron guardadas (aunque haya avisos)
      done, failed, total, partial,
      partialReasons: reasons, // 'esquema' | 'derivados'
      uploadedOnly: jobs.filter((j) => j.status === 'uploaded').length, // archivo subido, registro pendiente
      cancelled,
      items: jobs.filter((j) => j.status === 'done' && j.item).map((j) => j.item),
    };
  }

  /* ── Ejecución ── */
  async function run(mode) {
    let d;
    try { d = await getDeps(); } catch {
      for (const j of jobs) if (j.status !== 'done') { j.status = 'failed'; j.error = MESSAGES.noService; }
      phase = 'incomplete';
      depsPromise = null; // permite reintentar cuando el módulo exista
      emit();
      return buildResult();
    }
    cancelled = false;
    abort = new AbortController();
    phase = 'running';
    emit();

    const who = await resolveAuthor(d);
    if (!who) {
      for (const j of jobs) if (j.status !== 'done') { j.status = 'failed'; j.error = MESSAGES.noAuth; }
      phase = 'incomplete';
      emit();
      return buildResult();
    }

    const queue = jobs.filter((j) => j.status !== 'done' || (mode === 'retry' && ctx.get(j.id)?.derivMissing.length));
    const worker = async () => {
      while (queue.length && !cancelled) {
        const j = queue.shift();
        await runJob(d, j, who, mode);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(Number(concurrency) || 1, 4)) }, worker));

    const { failed } = counts();
    phase = cancelled ? 'cancelled' : failed === 0 ? 'finished' : 'incomplete';
    emit();
    return buildResult();
  }

  function begin(mode) {
    if (running) return running; // protección contra doble envío: la misma operación en curso
    running = run(mode).finally(() => { running = null; });
    return running;
  }

  return {
    get jobs() { return jobs.map(view); },
    get phase() { return phase; },
    /** Empieza (o continúa lo que falte). Llamarla de nuevo mientras corre, o cuando ya terminó todo, no repite nada. */
    start() {
      if (running) return running;
      if (phase === 'finished') return Promise.resolve(buildResult());
      return begin(phase === 'idle' ? 'start' : 'retry');
    },
    /** Reintenta SOLO lo incompleto: lo que falló, lo subido sin registro y los derivados que faltaron. No vuelve a subir lo ya subido. */
    retryFailed() { return begin('retry'); },
    /** Detiene lo que no ha empezado. Lo ya guardado se conserva; un paso en curso termina (no se puede abortar a mitad de una escritura). */
    cancel() {
      if (cancelled) return;
      cancelled = true;
      try { abort.abort(); } catch { /* ya abortado */ }
      emit();
    },
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    result: buildResult,
  };
}

/* ── Conciliación de fotos subidas cuya fila no se guardó (otra sesión, otra pestaña) ─────── */
/** Fichas pendientes en este dispositivo: [{ opId, path, name, at, attempts, ... }]. */
export async function pendingUploads(deps = {}) {
  const d = await resolveDeps({ ...deps, photos: deps.photos || {}, image: deps.image || {}, location: deps.location || {} });
  return d.pending.list();
}

/**
 * Intenta guardar la fila de cada foto cuyo archivo ya está en Storage (sin volver a subir nada y sin duplicar).
 * Requiere sesión iniciada: sin ella la base de datos rechaza la escritura y las fichas se conservan.
 * Devuelve { saved: Item[], remaining: number, failed: number }.
 */
export async function reconcilePending({ deps = {} } = {}) {
  const d = await resolveDeps(deps);
  const saved = [];
  let failed = 0;
  for (const rec of d.pending.list()) {
    if (!rec?.path || !rec.row) { failed++; continue; }
    const res = await saveRow(d, { path: rec.path, row: rec.row, minimalRow: rec.minimalRow || rec.row, location: rec.location }, { maybeInserted: false });
    if (!res.ok) { failed++; d.pending.put({ ...rec, attempts: (rec.attempts || 0) + 1 }); continue; }
    if (res.item?.id !== undefined && res.item?.id !== null) {
      try { if (rec.location) d.location.storeLocation?.(res.item.id, rec.location); } catch { /* sin almacenamiento */ }
      try { if (rec.width > 0 && rec.height > 0) d.image.rememberRatio?.(res.item.id, rec.width / rec.height); } catch { /* pista de diseño */ }
    }
    d.pending.remove(rec.opId);
    saved.push(res.item);
  }
  return { saved, remaining: d.pending.list().length, failed };
}
