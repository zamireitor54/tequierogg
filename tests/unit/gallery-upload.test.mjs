// Pruebas de app/gallery/upload-service.js: máquina de estados por foto, idempotencia, fallos parciales, reintentos sin duplicar,
// conciliación, doble envío, cancelación y esquema sin columnas. SIN red ni Supabase: todo con dobles inyectados
// (los servicios reales jamás se importan aquí). Uso: node --test "tests/unit/gallery-upload.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpload, makeOpId, pathsFor, reconcilePending, pendingUploads, PENDING_KEY } from '../../app/gallery/upload-service.js';

class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
}

const BATCH = 'lote-de-prueba';
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** Base de datos y Storage simulados, con fallos programables. NUNCA toca la red. */
function makePhotos(script = {}) {
  const rows = [];
  const files = new Map();
  const calls = [];
  const removed = [];
  let nextId = 100;
  const count = (op, key) => calls.filter((c) => c.op === op && (key === undefined || c.path === key)).length;
  const api = {
    rows, files, calls, removed, script, count,
    async getSession() {
      if (script.noGetSession) throw new Error('getSession no disponible en esta versión');
      return script.noSession ? { authed: false, userId: null, email: null } : { authed: true, userId: 'u-sesion', email: 'sesion@example.com' };
    },
    async getClient() {
      return { auth: { getSession: async () => ({ data: { session: script.noSession ? null : { user: { id: 'u-sesion', email: 'sesion@example.com' } } } }) } };
    },
    publicUrl: (p) => `https://prueba.supabase.test/storage/v1/object/public/recuerdos/${p}`,
    async uploadFile(path, blob, opts = {}) {
      calls.push({ op: 'upload', path, opts, size: blob.size, type: opts.contentType });
      if (script.upload) { const r = await script.upload(path, count('upload', path), opts, api); if (r) return r; }
      if (files.has(path)) return { ok: false, status: 409, error: 'The resource already exists' };
      files.set(path, blob);
      return { ok: true };
    },
    async findByPath(path) {
      calls.push({ op: 'find', path });
      if (script.find) { const r = await script.find(path, count('find'), api); if (r) return r; }
      return { ok: true, item: rows.find((r) => r.path === path) || null };
    },
    async insertPhoto(row, opts) {
      calls.push({ op: 'insert', row, opts });
      if (script.insert) { const r = await script.insert(row, count('insert'), api); if (r) return r; }
      const created = { id: nextId++, created_at: '2026-12-02T10:00:00Z', ...row };
      rows.push(created);
      return { ok: true, item: created };
    },
    async removeFile(path) { removed.push(path); return { ok: true }; },
  };
  return api;
}

function makeImage({ big = true, failFor = [], width = 4000, height = 3000 } = {}) {
  return {
    prepared: [],
    ratios: [],
    async prepareForUpload(file, o = {}) {
      this.prepared.push(file.name);
      if (failFor.includes(file.name)) throw Object.assign(new Error('No pude abrir esa imagen en este dispositivo.'), { code: 'decodificar' });
      if (/heic/i.test(file.name)) o.onPhase?.('converting');
      o.onPhase?.('optimizing');
      return {
        original: new Blob([new Uint8Array(1000)], { type: 'image/jpeg' }), originalType: 'image/jpeg', ext: 'jpg', width, height, takenAt: '2024-07-13',
        ...(big ? { display: new Blob([new Uint8Array(200)], { type: 'image/webp' }), thumb: new Blob([new Uint8Array(50)], { type: 'image/webp' }) } : {}),
        derivatives: big ? { display: 'listo', thumb: 'listo' } : { display: 'omitido', thumb: 'omitido' },
      };
    },
    rememberRatio(id, r) { this.ratios.push([id, r]); },
  };
}

const LOC = { label: 'Parque Principal', lat: 4.7162, lng: -74.2126 };
const FIELDS = { album: 'Viaje', place: 'Mosquera', date: '2026-07-13', caption: 'Un día ♡\ncon emojis 🌷', location: LOC };

function setup({ photos: pscript, image: iopts, files = ['a.jpg', 'b.jpg'], fields = FIELDS, author = { id: 'u1', name: 'Yo', email: 'yo@example.com' }, concurrency, timeouts, storage = new FakeStorage() } = {}) {
  const photos = makePhotos(pscript);
  const image = makeImage(iopts);
  const location = { stored: [], storeLocation(id, loc) { this.stored.push([id, loc]); } };
  const list = files.map((n, i) => new File([`contenido-${i}`], n, { type: 'image/jpeg', lastModified: 1000 + i }));
  const deps = { photos, image, location, storage, timeouts, uuid: () => BATCH };
  const ctrl = createUpload({ files: list, fields, author, deps, concurrency });
  const op = (i) => makeOpId(BATCH, i, list[i]);
  const paths = (i) => pathsFor(op(i));
  return { photos, image, location, storage, ctrl, list, deps, op, paths };
}

function track(ctrl) {
  const seq = [];
  const progress = [];
  ctrl.subscribe((snap) => snap.jobs.forEach((j, i) => {
    seq[i] ||= [];
    progress[i] ||= [];
    if (seq[i].at(-1) !== j.status) seq[i].push(j.status);
    progress[i].push(j.progress);
  }));
  return { seq, progress };
}

const pendingItems = (storage) => Object.values(JSON.parse(storage.getItem(PENDING_KEY) || '{"items":{}}').items);

/* ── Identificadores y rutas ───────────────────────────────────────────────────────────────── */
test('opId estable y determinista; rutas v2 con derivados', () => {
  const f = new File(['x'], 'IMG 1.jpg', { type: 'image/jpeg', lastModified: 5 });
  const a = makeOpId('lote', 0, f);
  assert.equal(a, makeOpId('lote', 0, f), 'mismos datos → mismo identificador');
  assert.notEqual(a, makeOpId('lote', 1, f));
  assert.notEqual(a, makeOpId('otro-lote', 0, f), 'volver a elegir la misma foto en otro intento NO choca con la anterior');
  assert.notEqual(a, makeOpId('lote', 0, new File(['x'], 'IMG 2.jpg', { type: 'image/jpeg', lastModified: 5 })));
  assert.match(a, /^[0-9a-z]{22}$/, 'solo caracteres seguros para una ruta');
  assert.deepEqual(pathsFor(a, 'png'), { original: `recuerdos/v2-${a}.png`, display: `recuerdos/v2-${a}-1440.webp`, thumb: `recuerdos/v2-${a}-480.webp` });
  assert.equal(pathsFor(a).original, `recuerdos/v2-${a}.jpg`);
});

/* ── Camino feliz ──────────────────────────────────────────────────────────────────────────── */
test('flujo normal: estados exactos, rutas deterministas, filas completas y nada borrado', async () => {
  const t = setup();
  const { seq, progress } = track(t.ctrl);
  assert.equal(t.ctrl.phase, 'idle');
  assert.deepEqual(t.ctrl.jobs.map((j) => [j.status, j.progress]), [['pending', null], ['pending', null]]);
  const res = await t.ctrl.start();

  const expected = ['pending', 'preparing', 'optimizing', 'uploading', 'uploaded', 'inserting', 'done'];
  assert.deepEqual(seq[0], expected);
  assert.deepEqual(seq[1], expected);
  assert.equal(t.ctrl.phase, 'finished');
  assert.deepEqual({ ok: res.ok, complete: res.complete, done: res.done, failed: res.failed, total: res.total, partial: res.partial, uploadedOnly: res.uploadedOnly, cancelled: res.cancelled },
    { ok: true, complete: true, done: 2, failed: 0, total: 2, partial: false, uploadedOnly: 0, cancelled: false });
  assert.equal(res.items.length, 2);

  // Storage: original → miniatura → visualización, en rutas deterministas, con su tipo y sin sobrescribir
  const uploads = t.photos.calls.filter((c) => c.op === 'upload');
  assert.deepEqual(uploads.slice(0, 3).map((c) => c.path), [t.paths(0).original, t.paths(0).thumb, t.paths(0).display]);
  assert.deepEqual(uploads.slice(0, 3).map((c) => c.type), ['image/jpeg', 'image/webp', 'image/webp']);
  assert.ok(uploads.every((c) => c.opts.upsert === false), 'nunca se sobrescribe');
  assert.equal(uploads.length, 6);
  assert.deepEqual(t.ctrl.jobs.map((j) => j.id), [t.op(0), t.op(1)], 'el id del job es el opId');

  // Base de datos: la fila completa, con autor y ubicación
  assert.equal(t.photos.rows.length, 2);
  assert.deepEqual(t.photos.calls.find((c) => c.op === 'insert').opts, { fallback: true }, 'se pide a photo-service el reintento con columnas mínimas si el esquema es antiguo');
  assert.deepEqual(Object.fromEntries(Object.entries(t.photos.rows[0]).filter(([k]) => !['id', 'created_at'].includes(k))), {
    url: `https://prueba.supabase.test/storage/v1/object/public/recuerdos/${t.paths(0).original}`,
    path: t.paths(0).original,
    place: 'Mosquera', date: '2026-07-13', caption: 'Un día ♡\ncon emojis 🌷', album: 'Viaje',
    map_location: 'Parque Principal', map_lat: 4.7162, map_lng: -74.2126,
    created_by: 'u1', author_email: 'yo@example.com', author_name: 'Yo',
  });

  // progreso solo con datos reales: null mientras se prepara; después, fracción de bytes confirmados; termina en 1
  const real = new Set([null, 0, 1000 / 1250, 1050 / 1250, 1]);
  for (const list of progress) {
    assert.ok(list.every((v) => real.has(v)), `valores de progreso inventados: ${[...new Set(list)]}`);
    const nums = list.filter((v) => v !== null);
    assert.deepEqual(nums, [...nums].sort((a, b) => a - b), 'monótono');
    assert.equal(list.at(-1), 1);
  }
  const preparing = t.ctrl.jobs; // al final todo está en 1
  assert.ok(preparing.every((j) => j.progress === 1 && j.status === 'done'));

  // efectos locales: ubicación (claves heredadas), proporción real y sin fichas pendientes
  assert.deepEqual(t.location.stored.map(([id]) => id), [100, 101]);
  assert.deepEqual(t.location.stored[0][1], { label: 'Parque Principal', lat: 4.7162, lng: -74.2126 });
  assert.deepEqual(t.image.ratios, [[100, 4 / 3], [101, 4 / 3]]);
  assert.deepEqual(pendingItems(t.storage), []);
  assert.deepEqual(t.photos.removed, [], 'jamás se borra un archivo');
  assert.equal(t.ctrl.jobs[0].takenAt, '2024-07-13', 'la fecha EXIF se expone para sugerirla, no se aplica sola');
  assert.equal(t.photos.rows[0].date, '2026-07-13', 'la fecha de la fila es la que eligió el usuario');
});

test('foto HEIC: pasa por «converting» y luego «optimizing»', async () => {
  const t = setup({ files: ['IMG_1.HEIC'] });
  const { seq } = track(t.ctrl);
  const res = await t.ctrl.start();
  assert.deepEqual(seq[0], ['pending', 'preparing', 'converting', 'optimizing', 'uploading', 'uploaded', 'inserting', 'done']);
  assert.equal(res.ok, true);
});

test('imagen pequeña: solo el original (sin derivados que subir) y el resultado sigue siendo completo', async () => {
  const t = setup({ image: { big: false }, files: ['p.jpg'] });
  const res = await t.ctrl.start();
  assert.equal(res.ok, true);
  assert.deepEqual(t.photos.calls.filter((c) => c.op === 'upload').map((c) => c.path), [t.paths(0).original]);
});

/* ── Fallos parciales y reintento solo de lo incompleto ────────────────────────────────────── */
test('un archivo falla al subir y los demás se guardan; el reintento solo repite lo incompleto', async () => {
  const failPaths = new Set();
  const t = setup({ files: ['a.jpg', 'b.jpg', 'c.jpg'], photos: { upload: (path) => (failPaths.has(path) ? { ok: false, status: 500, error: 'boom interno' } : undefined) } });
  failPaths.add(t.paths(1).original);
  const res = await t.ctrl.start();

  assert.equal(res.ok, false, 'si algo falló, nunca se anuncia éxito completo');
  assert.deepEqual([res.done, res.failed, res.total, res.complete], [2, 1, 3, false]);
  assert.deepEqual(t.ctrl.jobs.map((j) => j.status), ['done', 'failed', 'done']);
  assert.match(t.ctrl.jobs[1].error, /No se pudo subir la fotografía/);
  assert.ok(!/boom/.test(t.ctrl.jobs[1].error), 'el detalle técnico no se muestra al usuario');
  assert.equal(t.photos.rows.length, 2, 'lo ya guardado se conserva');
  assert.equal(t.ctrl.phase, 'incomplete');
  assert.equal(res.items.length, 2);

  failPaths.clear();
  const before = t.photos.calls.length;
  const again = await t.ctrl.retryFailed();
  const newCalls = t.photos.calls.slice(before);
  const touched = new Set(newCalls.filter((c) => c.op === 'upload').map((c) => c.path));
  assert.deepEqual([...touched].sort(), [t.paths(1).original, t.paths(1).thumb, t.paths(1).display].sort(), 'solo se vuelve a subir la que faltaba');
  assert.equal(newCalls.filter((c) => c.op === 'insert').length, 1);
  assert.deepEqual([again.ok, again.done, again.failed], [true, 3, 0]);
  assert.equal(t.photos.rows.length, 3);
  assert.equal(t.ctrl.jobs[1].attempts, 2);
  assert.equal(t.ctrl.jobs[0].attempts, 1, 'las demás ni se tocaron');
  assert.deepEqual(t.photos.removed, []);
});

test('una foto que no se puede preparar no frena a las demás', async () => {
  const t = setup({ files: ['a.jpg', 'mala.jpg', 'c.jpg'], image: { failFor: ['mala.jpg'] } });
  const res = await t.ctrl.start();
  assert.deepEqual(t.ctrl.jobs.map((j) => j.status), ['done', 'failed', 'done']);
  assert.equal(t.ctrl.jobs[1].error, 'No pude abrir esa imagen en este dispositivo.');
  assert.equal(t.ctrl.jobs[1].uploaded, false);
  assert.equal(res.ok, false);
  assert.equal(t.photos.rows.length, 2);
  assert.equal(t.photos.calls.filter((c) => c.op === 'upload' && c.path.includes(t.op(1))).length, 0, 'de la fallida no se subió nada');
});

/* ── Archivo subido + fila fallida ─────────────────────────────────────────────────────────── */
test('archivo subido y fila fallida: queda «uploaded», se anota en localStorage y se reintenta SIN volver a subir', async () => {
  const state = { failInsert: true };
  const t = setup({ files: ['a.jpg'], photos: { insert: () => (state.failInsert ? { ok: false, status: 400, error: 'new row violates row-level security policy' } : undefined) } });
  const res = await t.ctrl.start();

  const job = t.ctrl.jobs[0];
  assert.equal(job.status, 'uploaded');
  assert.equal(job.uploaded, true);
  assert.match(job.error, /se subió, pero falta guardar el recuerdo/);
  assert.deepEqual([res.ok, res.done, res.failed, res.uploadedOnly, res.complete], [false, 0, 1, 1, false]);
  assert.equal(t.photos.rows.length, 0);
  assert.equal(t.photos.files.size, 3, 'los archivos siguen a salvo en Storage');
  assert.equal(t.photos.calls.filter((c) => c.op === 'find').length, 1, 'antes de insertar se comprueba la ruta');

  const pending = pendingItems(t.storage);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].opId, t.op(0));
  assert.equal(pending[0].path, t.paths(0).original);
  assert.equal(pending[0].row.caption, 'Un día ♡\ncon emojis 🌷');
  assert.ok(JSON.stringify(pending[0]).length < 2000, 'la ficha no contiene Blobs ni datos pesados');

  state.failInsert = false;
  const uploadsBefore = t.photos.calls.filter((c) => c.op === 'upload').length;
  const again = await t.ctrl.retryFailed();
  assert.equal(t.photos.calls.filter((c) => c.op === 'upload').length, uploadsBefore, 'el reintento no vuelve a subir nada');
  assert.deepEqual([again.ok, again.done, again.uploadedOnly], [true, 1, 0]);
  assert.equal(t.photos.rows.length, 1);
  assert.deepEqual(pendingItems(t.storage), [], 'la ficha se retira al confirmar la fila');
  assert.equal(t.ctrl.jobs[0].error, undefined);
});

test('respuesta perdida: la fila SÍ se guardó pero el servicio no contestó → se detecta y no se duplica', async () => {
  const t = setup({
    files: ['a.jpg'],
    photos: { insert: (row, n, api) => { if (n === 1) { api.rows.push({ id: 500, ...row }); return { ok: false, error: 'Failed to fetch' }; } } },
  });
  const res = await t.ctrl.start();
  assert.equal(t.photos.rows.length, 1, 'una sola fila');
  assert.equal(t.photos.calls.filter((c) => c.op === 'insert').length, 1, 'no se insertó una segunda vez');
  assert.equal(t.ctrl.jobs[0].item.id, 500);
  assert.deepEqual([res.ok, res.done], [true, 1]);
  assert.deepEqual(pendingItems(t.storage), []);
});

test('respuesta perdida y sin poder comprobar: nunca se inserta a ciegas; al comprobar, se reconcilia sin duplicar', async () => {
  const state = { blindFind: true };
  const t = setup({
    files: ['a.jpg'],
    photos: {
      insert: (row, n, api) => { if (n === 1) { api.rows.push({ id: 700, ...row }); return { ok: false, error: 'Failed to fetch' }; } },
      find: (path, n) => {
        if (state.blindFind && n >= 2) return { ok: false, error: 'Failed to fetch' }; // 1.ª consulta (previa) bien; las siguientes, sin red
      },
    },
  });
  const first = await t.ctrl.start();
  assert.equal(t.ctrl.jobs[0].status, 'uploaded');
  assert.equal(first.ok, false);

  const second = await t.ctrl.retryFailed();
  assert.equal(t.photos.calls.filter((c) => c.op === 'insert').length, 1, 'sin poder comprobar, NO se vuelve a insertar (evita duplicados)');
  assert.match(t.ctrl.jobs[0].error, /No se pudo comprobar si el recuerdo ya se guardó/);
  assert.equal(second.ok, false);

  state.blindFind = false;
  const third = await t.ctrl.retryFailed();
  assert.equal(t.photos.rows.length, 1, 'sigue habiendo una sola fila');
  assert.equal(t.photos.calls.filter((c) => c.op === 'insert').length, 1);
  assert.deepEqual([third.ok, third.done], [true, 1]);
  assert.equal(t.ctrl.jobs[0].item.id, 700);
});

test('insertar dos veces la misma operación no crea dos filas (reintento tras éxito y ruta ya existente)', async () => {
  const t = setup({ files: ['a.jpg'] });
  await t.ctrl.start();
  assert.equal(t.photos.rows.length, 1);
  // otra "instancia" con la misma operación (mismo lote/archivo) → misma ruta → se reconcilia con la fila existente
  const clone = createUpload({ files: t.list, fields: FIELDS, author: { id: 'u1' }, deps: t.deps });
  const res = await clone.start();
  assert.equal(t.photos.rows.length, 1, 'misma operación: sin fila duplicada');
  assert.equal(res.items[0].id, t.photos.rows[0].id);
  assert.equal(res.ok, true);
  assert.equal(t.photos.calls.filter((c) => c.op === 'insert').length, 1);
});

/* ── Doble envío ───────────────────────────────────────────────────────────────────────────── */
test('doble envío: start() repetido devuelve la misma operación y no sube nada dos veces', async () => {
  const t = setup();
  const p1 = t.ctrl.start();
  const p2 = t.ctrl.start();
  assert.equal(p1, p2, 'mientras corre, es la misma promesa');
  const r1 = await p1;
  const uploadsAfter = t.photos.calls.filter((c) => c.op === 'upload').length;
  const r3 = await t.ctrl.start();
  assert.deepEqual([r3.done, r3.total, r3.ok], [r1.done, r1.total, r1.ok]);
  const r4 = await t.ctrl.retryFailed();
  assert.equal(r4.ok, true);
  assert.equal(t.photos.calls.filter((c) => c.op === 'upload').length, uploadsAfter, 'terminado: ni start() ni retryFailed() repiten trabajo');
  assert.equal(t.photos.calls.filter((c) => c.op === 'insert').length, 2);
  assert.equal(t.photos.rows.length, 2);
});

/* ── Cancelación ───────────────────────────────────────────────────────────────────────────── */
test('cancel(): lo guardado se conserva, lo que no empezó queda pendiente y se puede reanudar', async () => {
  const t = setup();
  const off = t.ctrl.subscribe((snap) => { if (snap.jobs[0].status === 'done' && snap.phase === 'running') t.ctrl.cancel(); });
  const res = await t.ctrl.start();
  off();
  assert.equal(t.ctrl.phase, 'cancelled');
  assert.deepEqual([res.ok, res.cancelled, res.done, res.failed], [false, true, 1, 1]);
  assert.deepEqual(t.ctrl.jobs.map((j) => j.status), ['done', 'pending']);
  assert.equal(t.photos.rows.length, 1);
  assert.equal(t.photos.calls.filter((c) => c.path === t.paths(1).original).length, 0, 'la segunda ni se tocó');
  assert.deepEqual(t.photos.removed, []);

  const resumed = await t.ctrl.retryFailed();
  assert.deepEqual([resumed.ok, resumed.done, resumed.cancelled], [true, 2, false]);
  assert.equal(t.photos.rows.length, 2);
  assert.equal(t.photos.calls.filter((c) => c.op === 'upload' && c.path === t.paths(0).original).length, 1, 'la primera no se volvió a subir');
});

test('cancel() durante una subida en vuelo: la foto queda «failed» (cancelada), sin fila y sin archivos huérfanos borrados', async () => {
  const t = setup({
    files: ['a.jpg', 'b.jpg'],
    photos: {
      upload: (path, n, opts) => (path.endsWith('.jpg') && n === 1 && !t.photos.files.size
        ? new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true }))
        : undefined),
    },
  });
  const run = t.ctrl.start();
  await tick(10);
  assert.equal(t.ctrl.jobs[0].status, 'uploading');
  t.ctrl.cancel();
  const res = await run;
  assert.equal(t.ctrl.jobs[0].status, 'failed');
  assert.equal(t.ctrl.jobs[0].error, 'Cancelado.');
  assert.equal(t.ctrl.jobs[1].status, 'pending');
  assert.equal(t.photos.rows.length, 0);
  assert.equal(res.cancelled, true);
  assert.deepEqual(t.photos.removed, []);
});

/* ── Esquema sin columnas ──────────────────────────────────────────────────────────────────── */
for (const [name, err] of [
  ['PostgREST (schema cache)', { ok: false, status: 400, code: 'PGRST204', error: "Could not find the 'map_lat' column of 'photos' in the schema cache" }],
  ['Postgres (column … does not exist)', { ok: false, status: 400, code: '42703', error: 'column "author_name" of relation "photos" does not exist' }],
]) {
  test(`columnas inexistentes (${name}): reintenta con las mínimas, avisa partial y guarda la ubicación en localStorage`, async () => {
    const t = setup({ files: ['a.jpg'], photos: { insert: (row) => ('created_by' in row ? err : undefined) } });
    const res = await t.ctrl.start();
    assert.equal(t.photos.calls.filter((c) => c.op === 'insert').length, 2, 'primero completo, luego mínimo');
    assert.deepEqual(Object.keys(t.photos.rows[0]).filter((k) => !['id', 'created_at'].includes(k)).sort(), ['album', 'caption', 'date', 'path', 'place', 'url']);
    assert.equal(t.ctrl.jobs[0].status, 'done');
    assert.equal(t.ctrl.jobs[0].partial, true);
    assert.deepEqual(t.ctrl.jobs[0].partialReasons, ['esquema']);
    assert.deepEqual([res.ok, res.complete, res.partial, res.done, res.failed], [false, true, true, 1, 0], 'guardada, pero NUNCA éxito completo');
    assert.deepEqual(res.partialReasons, ['esquema']);
    // lo que la base no guarda se conserva en este dispositivo y se refleja en el recuerdo
    assert.deepEqual(t.location.stored, [[100, LOC]]);
    assert.equal(res.items[0].map_location, 'Parque Principal');
    assert.equal(res.items[0].map_lat, 4.7162);
    assert.equal(res.items[0].caption, 'Un día ♡\ncon emojis 🌷');
  });
}

test('esquema antiguo resuelto por photo-service (fallback con partial:true): el job lo refleja igual', async () => {
  const t = setup({
    files: ['a.jpg'],
    photos: {
      insert: (row, n, api) => {
        const created = { id: 300, url: row.url, path: row.path, place: row.place, date: row.date, caption: row.caption, album: row.album };
        api.rows.push(created);
        return { ok: true, row: created, data: created, partial: true, dropped: ['map_location', 'map_lat', 'map_lng', 'created_by'] };
      },
    },
  });
  const res = await t.ctrl.start();
  assert.equal(t.photos.calls.filter((c) => c.op === 'insert').length, 1, 'no se reintenta dos veces');
  assert.deepEqual(t.ctrl.jobs[0].partialReasons, ['esquema']);
  assert.deepEqual([res.ok, res.complete, res.partial], [false, true, true]);
  assert.deepEqual(t.location.stored, [[300, LOC]], 'la ubicación queda en este dispositivo');
  assert.equal(res.items[0].map_lat, 4.7162);
  assert.equal(res.items[0].created_by, undefined, 'el recuerdo en memoria no finge columnas que la base no guardó');
});

/* ── Derivados ─────────────────────────────────────────────────────────────────────────────── */
test('fallo de un derivado: el recuerdo SE guarda (partial: derivados) y el reintento solo vuelve a subir ese derivado', async () => {
  const state = { failThumb: true };
  const t = setup({ files: ['a.jpg'], photos: { upload: (path) => (state.failThumb && path.endsWith('-480.webp') ? { ok: false, status: 500, error: 'x' } : undefined) } });
  const res = await t.ctrl.start();
  assert.equal(t.ctrl.jobs[0].status, 'done');
  assert.equal(t.photos.rows.length, 1, 'el fallo de un derivado no impide guardar el recuerdo');
  assert.deepEqual(t.ctrl.jobs[0].partialReasons, ['derivados']);
  assert.deepEqual(t.ctrl.jobs[0].derivatives, { display: 'subido', thumb: 'fallo' });
  assert.deepEqual([res.ok, res.complete, res.partial], [false, true, true]);
  assert.deepEqual(res.partialReasons, ['derivados']);

  state.failThumb = false;
  const before = t.photos.calls.length;
  const again = await t.ctrl.retryFailed();
  const newCalls = t.photos.calls.slice(before);
  assert.deepEqual(newCalls.map((c) => [c.op, c.path]), [['upload', t.paths(0).thumb]], 'solo el derivado que faltaba');
  assert.deepEqual([again.ok, again.partial], [true, false]);
  assert.deepEqual(t.ctrl.jobs[0].derivatives, { display: 'subido', thumb: 'subido' });
  assert.equal(t.photos.rows.length, 1);
});

test('derivados que no se pudieron generar (WebP no disponible): se guarda con aviso y no hay nada que reintentar', async () => {
  const t = setup({ files: ['a.jpg'], image: { big: false } });
  t.image.prepareForUpload = async (file, o) => ({
    original: new Blob([new Uint8Array(10)], { type: 'image/jpeg' }), originalType: 'image/jpeg', ext: 'jpg', width: 4000, height: 3000,
    derivatives: { display: 'no-disponible', thumb: 'no-disponible' },
  });
  const res = await t.ctrl.start();
  assert.deepEqual([res.ok, res.complete, res.partial], [false, true, true]);
  assert.deepEqual(res.partialReasons, ['derivados']);
  const before = t.photos.calls.length;
  await t.ctrl.retryFailed();
  assert.equal(t.photos.calls.length, before, 'sin Blobs no se reintenta nada');
});

test('«ya existe» (409) cuenta como subido: la foto continúa y no se sobrescribe', async () => {
  const t = setup({ files: ['a.jpg'] });
  t.photos.files.set(t.paths(0).original, new Blob(['ya estaba']));
  const res = await t.ctrl.start();
  assert.equal(res.ok, true);
  assert.equal(await t.photos.files.get(t.paths(0).original).text(), 'ya estaba', 'el archivo existente no se tocó');
  assert.equal(t.photos.rows.length, 1);
});

/* ── Autoría al CREAR (Misión 03.1): aquí se fija el autor y nunca más ─────────────────────── */
test('crear fija a quien sube como autor (aunque la sesión sea otra) y no envía id ni created_at: los pone la base de datos', async () => {
  // El autor indicado (quien sube, con su nombre) manda sobre la sesión del cliente ('u-sesion'): nunca se mezcla con otra persona.
  const t = setup({ files: ['a.jpg'], author: { id: 'u1', name: 'Niña Linda 💜', email: 'ella@example.com' } });
  const res = await t.ctrl.start();
  assert.equal(res.ok, true);
  const sent = t.photos.calls.find((c) => c.op === 'insert').row;
  assert.deepEqual([sent.created_by, sent.author_name, sent.author_email], ['u1', 'Niña Linda 💜', 'ella@example.com']);
  for (const key of ['id', 'created_at', 'updated_at', 'author_id', 'user_id']) assert.ok(!(key in sent), `la fila nueva no envía ${key}`);
  assert.equal(t.photos.rows[0].created_by, 'u1');
  assert.equal(res.items[0].author_name, 'Niña Linda 💜');
  // Sin nombre (perfil sin nombre guardado): created_by y correo van igual; el nombre se resuelve después con el perfil y no se inventa
  const t2 = setup({ files: ['a.jpg'], author: { id: 'u1', email: 'ella@example.com' } });
  await t2.ctrl.start();
  const sent2 = t2.photos.calls.find((c) => c.op === 'insert').row;
  assert.deepEqual([sent2.created_by, sent2.author_name, sent2.author_email], ['u1', null, 'ella@example.com']);
});

/* ── Sesión, tiempos y progreso ────────────────────────────────────────────────────────────── */
test('sin sesión: no se sube nada (el servicio también rechaza, no solo el candado visual); con sesión, se reanuda', async () => {
  const t = setup({ author: null, photos: { noSession: true } });
  const res = await t.ctrl.start();
  assert.equal(res.ok, false);
  assert.ok(t.ctrl.jobs.every((j) => j.status === 'failed' && /Inicia sesión/.test(j.error)));
  assert.equal(t.photos.calls.filter((c) => c.op === 'upload' || c.op === 'insert').length, 0);
  assert.equal(t.image.prepared.length, 0, 'ni siquiera se procesan las fotos');
  t.photos.script.noSession = false;
  const again = await t.ctrl.retryFailed();
  assert.equal(again.ok, true);
  assert.equal(t.photos.rows[0].created_by, 'u-sesion', 'el autor sale de la sesión si no se indicó');
  // un photo-service sin getSession() también sirve: se consulta el cliente
  const t2 = setup({ files: ['a.jpg'], author: null, photos: { noGetSession: true } });
  assert.equal((await t2.ctrl.start()).ok, true);
  assert.equal(t2.photos.rows[0].created_by, 'u-sesion');
});

test('tiempo agotado al subir: la foto falla, se cancela la petición colgada y el reintento funciona', async () => {
  const signals = [];
  const state = { hang: true };
  const t = setup({
    files: ['a.jpg'], timeouts: { original: 25, derivative: 25, db: 25 },
    photos: { upload: (path, n, opts) => { if (state.hang) { signals.push(opts.signal); return new Promise(() => {}); } } },
  });
  const res = await t.ctrl.start();
  assert.equal(t.ctrl.jobs[0].status, 'failed');
  assert.match(t.ctrl.jobs[0].error, /No se pudo subir la fotografía/);
  assert.equal(signals[0].aborted, true);
  assert.equal(res.ok, false);
  state.hang = false;
  assert.equal((await t.ctrl.retryFailed()).ok, true);
});

test('progreso con bytes en vuelo: solo si photo-service los informa; nunca supera 1', async () => {
  const t = setup({
    files: ['a.jpg'],
    photos: { upload: async (path, n, opts) => { if (path.endsWith('.jpg')) { opts.onProgress(500, 1000); opts.onProgress(2, 1); opts.onProgress(NaN, 0); } } },
  });
  const { progress } = track(t.ctrl);
  await t.ctrl.start();
  assert.ok(progress[0].includes(0.4), 'mitad del original = 500/1250');
  assert.ok(progress[0].every((v) => v === null || (v >= 0 && v <= 1)));
});

test('un subscriber que lanza no rompe la subida y darse de baja funciona', async () => {
  const t = setup({ files: ['a.jpg'] });
  const originalWarn = console.warn;
  console.warn = () => {};
  let seen = 0;
  const off = t.ctrl.subscribe(() => { seen++; throw new Error('escucha defectuosa'); });
  try {
    const res = await t.ctrl.start();
    assert.equal(res.ok, true);
  } finally { console.warn = originalWarn; }
  assert.ok(seen > 3);
  off();
  const n = seen;
  await t.ctrl.retryFailed();
  assert.equal(seen, n);
  assert.equal(typeof t.ctrl.subscribe(null), 'function');
});

/* ── Campos ────────────────────────────────────────────────────────────────────────────────── */
test('campos: se limpian y validan sin tocar emojis ni saltos de línea', async () => {
  const t = setup({
    files: ['a.jpg'],
    fields: { album: '   ', place: '  Casa 🏠 ', date: '2026-02-31', caption: '  Hola\n\n♡  ', location: { label: '', lat: 0, lng: 0 } },
  });
  await t.ctrl.start();
  const row = t.photos.rows[0];
  assert.equal(row.album, null);
  assert.equal(row.place, 'Casa 🏠');
  assert.equal(row.date, null, 'una fecha imposible no se guarda');
  assert.equal(row.caption, 'Hola\n\n♡');
  assert.deepEqual([row.map_location, row.map_lat, row.map_lng], [null, null, null]);
  assert.deepEqual(t.location.stored, [], 'sin ubicación no se escribe nada en localStorage');

  const t2 = setup({ files: ['a.jpg'], fields: { place: 'X', location: { label: 'Sitio', lat: '4.5', lng: '-74' } } });
  await t2.ctrl.start();
  assert.deepEqual([t2.photos.rows[0].map_lat, t2.photos.rows[0].map_lng], [4.5, -74]);
  const t3 = setup({ files: ['a.jpg'], fields: { location: { label: 'Sitio', lat: 200, lng: 5 } } });
  await t3.ctrl.start();
  assert.deepEqual([t3.photos.rows[0].map_location, t3.photos.rows[0].map_lat, t3.photos.rows[0].map_lng], ['Sitio', null, null]);
  const t4 = setup({ files: ['a.jpg'], fields: undefined });
  t4.ctrl.jobs; // sin fields: valores por omisión
  const t5 = createUpload({ files: [], deps: t.deps });
  const empty = await t5.start();
  assert.deepEqual([empty.ok, empty.total, empty.done], [false, 0, 0], 'nada que guardar no es un éxito');
});

/* ── Orden y concurrencia ──────────────────────────────────────────────────────────────────── */
test('concurrency 2: ambas se guardan y result.items conserva el orden de selección', async () => {
  let active = 0;
  let max = 0;
  const t = setup({
    concurrency: 2,
    photos: { upload: async (path) => { active++; max = Math.max(max, active); await tick(path.includes('v2-') && path.endsWith('.jpg') ? 15 : 1); active--; } },
  });
  t.photos.script.upload = async (path) => { active++; max = Math.max(max, active); await tick(path === t.paths(0).original ? 25 : 1); active--; };
  const res = await t.ctrl.start();
  assert.equal(res.ok, true);
  assert.ok(max <= 2 && max >= 2);
  assert.deepEqual(res.items.map((i) => i.path), [t.paths(0).original, t.paths(1).original]);
});

/* ── Conciliación de fichas pendientes ─────────────────────────────────────────────────────── */
async function pendingScenario() {
  const state = { failInsert: true };
  const t = setup({ files: ['a.jpg'], photos: { insert: () => (state.failInsert ? { ok: false, status: 400, error: 'denegado' } : undefined) } });
  await t.ctrl.start();
  state.failInsert = false;
  return t;
}

test('reconcilePending: guarda la fila de una foto ya subida (otra sesión) sin volver a subir ni duplicar', async () => {
  const t = await pendingScenario();
  assert.equal((await pendingUploads({ storage: t.storage })).length, 1);
  const uploads = t.photos.calls.filter((c) => c.op === 'upload').length;
  const out = await reconcilePending({ deps: t.deps });
  assert.deepEqual([out.saved.length, out.remaining, out.failed], [1, 0, 0]);
  assert.equal(t.photos.calls.filter((c) => c.op === 'upload').length, uploads, 'no sube nada');
  assert.equal(t.photos.rows.length, 1);
  assert.equal(t.photos.rows[0].path, t.paths(0).original);
  assert.deepEqual(t.location.stored.at(-1), [t.photos.rows[0].id, LOC]);
  const again = await reconcilePending({ deps: t.deps });
  assert.deepEqual([again.saved.length, again.remaining], [0, 0]);
  assert.equal(t.photos.rows.length, 1, 'ejecutarla dos veces no duplica');
});

test('reconcilePending: si la fila ya existía (respuesta perdida) no inserta; si sigue fallando, conserva la ficha', async () => {
  const t = await pendingScenario();
  const rec = pendingItems(t.storage)[0];
  t.photos.rows.push({ id: 900, ...rec.row });
  const out = await reconcilePending({ deps: t.deps });
  assert.deepEqual([out.saved.length, out.remaining], [1, 0]);
  assert.equal(t.photos.rows.length, 1);
  assert.equal(t.photos.calls.filter((c) => c.op === 'insert').length, 1, 'solo el intento fallido original');

  const t2 = await pendingScenario();
  t2.photos.script.insert = () => ({ ok: false, status: 401, error: 'JWT expired' });
  const out2 = await reconcilePending({ deps: t2.deps });
  assert.deepEqual([out2.saved.length, out2.remaining, out2.failed], [0, 1, 1]);
  assert.equal(pendingItems(t2.storage)[0].attempts, 2, 'la ficha se conserva y cuenta el intento');
  assert.equal(t2.photos.rows.length, 0);
});

test('fichas pendientes: tope de entradas y almacenamiento ausente no rompen la subida', async () => {
  const none = setup({ files: ['a.jpg'], storage: null });
  const res = await none.ctrl.start();
  assert.equal(res.ok, true, 'sin localStorage la subida funciona igual');
  const broken = setup({ files: ['a.jpg'], storage: { getItem() { throw new Error('x'); }, setItem() { throw new Error('lleno'); } } });
  assert.equal((await broken.ctrl.start()).ok, true);
  const storage = new FakeStorage();
  for (let i = 0; i < 60; i++) {
    const s = setup({ files: ['a.jpg'], storage, photos: { insert: () => ({ ok: false, status: 400, error: 'no' }) } });
    s.ctrl = createUpload({ files: [new File(['z'], `f${i}.jpg`, { type: 'image/jpeg', lastModified: i })], fields: FIELDS, author: { id: 'u1' }, deps: { ...s.deps, uuid: () => `lote-${i}` } });
    await s.ctrl.start();
  }
  assert.equal(pendingItems(storage).length, 50, 'tope de 50 fichas');
});
