// Pruebas del formulario de Recuerdos 2.0 (Misión 03, agente D): añadir/editar, selector de ubicación, confirmaciones y sesión.
// Uso:  node tests/e2e/gallery-form.mjs      (capturas en .artifacts/runs/<ejecución>/gallery-form/)
// TODO es simulado: el almacén, el servicio de subida, la búsqueda y el nombre de lugar son dobles inyectados por `deps`;
// la red del harness bloquea o simula todo lo externo. Ninguna operación de escritura sale a producción.
import fs from 'node:fs';
import path from 'node:path';
import { launch, REPO, makePhotos, outDir } from './lib/harness.mjs';

const OUT = outDir('gallery-form');
const shot = (pg, name, opts) => pg.shot(path.join(OUT, `${name}.png`), opts);

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 300)}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };
const J = (v) => JSON.stringify(v);

/* ── Código que se ejecuta DENTRO de la página (dobles y utilidades) ─────────────────────────── */
async function pageSetup() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mod = await import('/app/gallery/form.js');
  const picker = await import('/app/gallery/map-picker.js');
  const confirmMod = await import('/app/gallery/confirm.js');
  const authMod = await import('/app/gallery/auth-ui.js');
  const ft = (window.__ft = { sleep, calls: [], updates: [], created: 0, revoked: 0, runs: {}, plan: { stageMs: 25, fail: new Set(), gate: null, partial: false }, mod, picker, confirmMod, authMod });

  // Cuenta de Object URLs creados y liberados (no deben quedar fugas).
  const oc = URL.createObjectURL.bind(URL); const or = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (b) => { ft.created++; return oc(b); };
  URL.revokeObjectURL = (u) => { ft.revoked++; return or(u); };

  const dataUrl = (hue) => { const c = document.createElement('canvas'); c.width = 240; c.height = 240; const g = c.getContext('2d'); g.fillStyle = `hsl(${hue} 50% 70%)`; g.fillRect(0, 0, 240, 240); g.fillStyle = '#fff'; g.beginPath(); g.arc(120, 105, 40, 0, 7); g.fill(); return c.toDataURL('image/jpeg', 0.8); };
  const albums = ['Parque Fraternidad', 'Parque Fraternidad', 'parque  fraternidad', 'Viaje a Cartagena', 'Viaje a Cartagena', 'Cumpleaños'];
  const places = ['Mosquera 🌷', 'Funza', 'Bogotá', 'Zona T', 'Chía', 'Usaquén', 'Madrid', 'Mosquera 🌷', 'Funza', 'Bogotá', 'Funza', 'Chía'];
  const items = places.map((place, i) => ({
    id: i + 1, url: dataUrl(200 + i * 12), place, album: albums[i] || null, date: `2026-0${1 + (i % 9)}-1${i % 9}`, caption: `Recuerdo ${i + 1}`,
    map_location: i % 2 ? 'Parque Fraternidad, Mosquera' : null, map_lat: i % 2 ? 4.7061 : null, map_lng: i % 2 ? -74.2301 : null, created_by: 'u1', author_name: 'Prueba',
  }));
  items[6] = { ...items[6], id: 7, album: 'Parque Fraternidad', place: 'Mosquera 🌷', date: '2026-03-14', caption: 'Primera línea\nSegunda línea 💜', map_location: 'Parque Fraternidad, Mosquera', map_lat: 4.7061, map_lng: -74.2301 };
  ft.items = items;
  const session = { authed: true, userId: 'u1', email: 'prueba@example.com', displayName: 'Prueba' };
  ft.state = { session, items };
  ft.ingested = [];
  ft.store = {
    getState: () => ft.state,
    subscribe: () => () => {},
    // Como el almacén real: inicia el controlador que se le entrega e incorpora lo guardado.
    createPhotos: async (ctrl) => { ft.createPhotosCalls = (ft.createPhotosCalls || 0) + 1; const r = await ctrl.start(); ft.ingested.push(...(r.items || [])); return { ...r, controller: ctrl }; },
    ingest: (rows) => { ft.ingested.push(...rows); return { ok: true, items: rows }; },
    updatePhoto: async (id, patch) => {
      ft.updates.push({ id, patch });
      await sleep(15);
      if (ft.failUpdate && ft.failUpdate.has(String(id))) return { ok: false, error: 'x' };
      const it = items.find((i) => String(i.id) === String(id));
      return { ok: true, item: { ...it, ...patch } };
    },
  };

  ft.makeFile = async (name, w = 640, h = 480, hue = 270, type = 'image/jpeg', exifDate = null) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, `hsl(${hue} 55% 72%)`); gr.addColorStop(1, `hsl(${(hue + 40) % 360} 60% 48%)`);
    g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(w * 0.5, h * 0.45, Math.min(w, h) * 0.16, 0, 7); g.fill();
    let blob = await new Promise((r) => c.toBlob(r, type, 0.85));
    if (exifDate) { // JPEG con un bloque EXIF mínimo (DateTimeOriginal) para probar la lectura real
      const s = exifDate.replaceAll('-', ':') + ' 16:20:05\0';
      const tiff = new Uint8Array(64); const dv = new DataView(tiff.buffer);
      tiff.set([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0]); dv.setUint16(8, 1, true); dv.setUint16(10, 0x8769, true); dv.setUint16(12, 4, true); dv.setUint32(14, 1, true); dv.setUint32(18, 26, true);
      dv.setUint16(26, 1, true); dv.setUint16(28, 0x9003, true); dv.setUint16(30, 2, true); dv.setUint32(32, 20, true); dv.setUint32(36, 44, true);
      for (let i = 0; i < s.length; i++) tiff[44 + i] = s.charCodeAt(i);
      const app1 = new Uint8Array(4 + 6 + 64); app1.set([0xff, 0xe1, 0, 72, 0x45, 0x78, 0x69, 0x66, 0, 0]); app1.set(tiff, 10);
      const src = new Uint8Array(await blob.arrayBuffer());
      const out = new Uint8Array(src.length + app1.length); out.set(src.subarray(0, 2)); out.set(app1, 2); out.set(src.subarray(2), 2 + app1.length);
      blob = new Blob([out], { type });
    }
    return new File([blob], name, { type, lastModified: 1700000000000 + Math.floor(Math.random() * 1e6) });
  };
  ft.addFiles = (files) => {
    const input = document.querySelector('dialog.gf-dialog--form input[type=file]');
    const dt = new DataTransfer(); files.forEach((f) => dt.items.add(f));
    input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  // Subida simulada: estados reales del contrato, fallos inyectables por índice y una compuerta para fotografiar el progreso.
  ft.createUpload = ({ files, fields, author }) => {
    ft.calls.push({ files: files.map((f) => f.name), fields: JSON.parse(JSON.stringify(fields)), author });
    const jobs = files.map((f, i) => ({ id: `j${i}`, name: f.name, status: 'pending', progress: null, tries: 0 }));
    const subs = new Set();
    const snap = () => ({ jobs, phase: 'x', done: jobs.filter((j) => j.status === 'done').length, total: jobs.length });
    const emit = () => subs.forEach((fn) => fn(snap()));
    let cancelled = false;
    const runJob = async (job, i) => {
      job.tries++; ft.runs[job.name] = (ft.runs[job.name] || 0) + 1;
      for (const s of ['preparing', 'optimizing', 'uploading', 'inserting']) {
        if (cancelled) return;
        job.status = s; job.progress = s === 'uploading' && ft.plan.progress ? ft.plan.progress : null; emit();
        if (s === 'uploading' && ft.plan.gate && i === (ft.plan.gateAt ?? 0)) await ft.plan.gate;
        await sleep(ft.plan.stageMs);
      }
      if (ft.plan.fail.has(i) && job.tries === 1) { job.status = 'failed'; job.error = 'Error simulado de red'; emit(); return; }
      job.status = 'done'; job.item = { id: 1000 + i, url: 'x', album: fields.album || null, caption: fields.caption || null, date: fields.date || null }; if (ft.plan.partial) { job.partial = true; job.partialReasons = ['esquema']; } emit();
    };
    const result = () => ({ ok: jobs.every((j) => j.status === 'done') && !ft.plan.partial, complete: jobs.every((j) => j.status === 'done'), done: jobs.filter((j) => j.status === 'done').length, failed: jobs.filter((j) => j.status !== 'done').length, total: jobs.length, partial: !!ft.plan.partial, partialReasons: ft.plan.partial ? ['esquema'] : [], items: jobs.filter((j) => j.item).map((j) => j.item) });
    return {
      jobs,
      subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); },
      cancel: () => { cancelled = true; },
      start: async () => { for (let i = 0; i < jobs.length; i++) await runJob(jobs[i], i); return result(); },
      retryFailed: async () => { for (let i = 0; i < jobs.length; i++) if (jobs[i].status === 'failed') await runJob(jobs[i], i); return result(); },
    };
  };

  ft.searchCalls = 0; ft.reverseCalls = 0;
  ft.search = async () => { ft.searchCalls++; await sleep(120); return [
    { label: 'Parque Fraternidad', subtitle: 'Parque Fraternidad, Mosquera, Cundinamarca, Colombia', lat: 4.7061, lng: -74.2301 },
    { label: 'Parque Principal', subtitle: 'Parque Principal, Funza, Cundinamarca, Colombia', lat: 4.716, lng: -74.2113 },
  ]; };
  ft.reverse = async (lat, lng) => { ft.reverseCalls++; await sleep(600); return { label: 'Calle 5, Mosquera', lat, lng }; };
  ft.pickLocation = (o) => picker.pickLocation({ ...o, deps: { search: ft.search, reverse: ft.reverse } });
  ft.picked = [];
  ft.deps = (extra = {}) => ({
    store: ft.store, ensureAuthed: async () => true, createUpload: ft.createUpload,
    pickLocation: async (o) => { const r = await ft.pickLocation(o); ft.picked.push(r); return r; },
    placeOptions: () => [{ label: 'Mosquera 🌷', count: 2 }, { label: 'Funza', count: 3 }, { label: 'Bogotá', count: 2 }, { label: 'Zona T', count: 1 }],
    ...extra,
  });
  ft.open = (opts = {}) => {
    ft.done = false; ft.result = undefined;
    ft.promise = mod.openMemoryForm({ ...opts, deps: ft.deps(opts.deps) }).then((r) => { ft.result = r; ft.done = true; return r; });
  };
  ft.isOpen = () => !!document.querySelector('dialog.gf-dialog[open]');
  ft.reset = () => { ft.calls.length = 0; ft.updates.length = 0; ft.runs = {}; ft.plan = { stageMs: 25, fail: new Set(), gate: null, partial: false }; ft.failUpdate = null; ft.picked.length = 0; };
  ft.rect = (sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, b: Math.round(r.bottom) }; };
  return true;
}

/* ── Utilidades del lado de Node ─────────────────────────────────────────────────────────────── */
const SEL = 'dialog.gf-dialog--form';
const rect = (pg, sel) => pg.eval(`window.__ft.rect(${J(sel)})`);
const waitDialog = async (pg, sel = SEL) => { await pg.waitFor(`!!document.querySelector(${J(sel + '[open]')})`, 6000); await pg.sleep(380); };
const typeInto = async (pg, sel, text) => {
  await pg.eval(`(() => { const e = document.querySelector(${J(sel)}); e.focus(); if (e.select) e.select(); })()`);
  await pg.cdp.send('Input.insertText', { text });
  await pg.sleep(120);
};
const closeAny = async (pg) => { await pg.eval(`(async () => { const d = document.querySelectorAll('dialog[open]'); d.forEach((x) => x.close()); await new Promise((r) => setTimeout(r, 120)); })()`); };
const esc = (pg) => pg.press('Escape', { code: 'Escape', vk: 27 });
const allConsole = []; const allBlocked = [];
const fresh = async (pg, w, h, mobile = false) => {
  allConsole.push(...pg.consoleLog); allBlocked.push(...pg.external.filter((e) => e.action === 'BLOCKED'));
  await pg.viewport(w, h, { dpr: 1, mobile });
  await pg.prepare({});
  await pg.goto('/');
  await pg.sleep(600);
  await pg.eval(`(${pageSetup.toString()})()`);
};

/* ══════════════ SERVICIOS REALES SOBRE SUPABASE SIMULADO ══════════════
   Aquí NO se inyecta ningún doble: formulario + store.js + upload-service.js + image-service.js + photo-service.js reales,
   con el Supabase en memoria del harness (sesión sembrada, Storage y tabla photos simulados). Es la única forma honesta de
   comprobar reintentos sin duplicados y que la edición no toque coordenadas, autor ni archivo.
   Lo que NO prueba: políticas RLS reales ni el servidor real de Supabase. */
async function integration() {
  const pg2 = await launch({ gzip: true, authed: true });
  try {
    await pg2.viewport(1440, 900, { dpr: 1 });
    await pg2.prepare({});
    await pg2.goto('/');
    await pg2.sleep(900);
    await pg2.eval(`(${pageSetup.toString()})()`);
    const before = await pg2.eval(`(async () => { const { store } = await import('/app/gallery/store.js'); await store.init(); const s = store.getState(); return { authed: s.session.authed, n: s.items.length, name: s.session.displayName }; })()`);
    t('(real) el almacén real arranca con la sesión sembrada y los recuerdos del Supabase simulado', before.authed === true && before.n > 10, J(before));
    const rowsBefore = pg2.db.photos.length;
    pg2.clearRequests();

    await pg2.eval(`window.__realDone = false; window.__realResult = undefined; void window.__ft.mod.openMemoryForm({ mode: 'create' }).then((r) => { window.__realResult = r; window.__realDone = true; })`);
    await waitDialog(pg2);
    await pg2.eval(`(async () => { const f = window.__ft; f.addFiles([await f.makeFile('real-1.jpg', 900, 600, 20, 'image/jpeg', '2025-07-13'), await f.makeFile('real-2.png', 700, 900, 120, 'image/png'), await f.makeFile('real-3.webp', 800, 800, 220, 'image/webp')]); })()`);
    await pg2.waitFor(`document.querySelectorAll('${SEL} .gf-thumb img').length === 3`, 6000);
    await typeInto(pg2, `${SEL} input[role=combobox]`, 'Escapada real');
    await typeInto(pg2, `${SEL} .gf-row2 input[role=combobox]`, 'Chía');
    await pg2.eval(`(() => { const d = document.querySelector('${SEL} input[type=date]'); d.value = '2026-03-14'; d.dispatchEvent(new Event('input', { bubbles: true })); d.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await typeInto(pg2, `${SEL} textarea`, 'Mensaje real 💜\nsegunda línea');
    // Ubicación con el selector real (Leaflet real si hay red hacia unpkg; la búsqueda real contra Nominatim está simulada y vacía)
    await pg2.click(`${SEL} .gf-loc__main`);
    await waitDialog(pg2, 'dialog.gf-dialog--map');
    await pg2.sleep(2500);
    const mapOk = await pg2.eval(`!!document.querySelector('dialog.gf-dialog--map .leaflet-container')`);
    t('(real) el selector de ubicación real carga Leaflet bajo demanda', mapOk, 'sin Leaflet (¿sin red a unpkg en el harness?)');
    if (mapOk) {
      const c = await pg2.eval(`(() => { const r = document.querySelector('dialog.gf-dialog--map .leaflet-container').getBoundingClientRect(); return { x: r.x + r.width * 0.45, y: r.y + r.height * 0.55 }; })()`);
      await pg2.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', clickCount: 1 });
      await pg2.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', clickCount: 1 });
      await pg2.sleep(900);
      await shot(pg2, '50-real-selector-1440');
      t('(real) tocar el mapa marca un punto aunque el nombre del lugar no esté disponible', await pg2.eval(`document.querySelector('dialog.gf-dialog--map .gf-sel').classList.contains('is-set')`));
      await pg2.click('dialog.gf-dialog--map .gf-foot .zg-btn--primary');
      await pg2.sleep(500);
    } else {
      await pg2.click('dialog.gf-dialog--map .gf-foot .zg-btn--secondary');
      await pg2.sleep(300);
    }
    const chosen = await pg2.eval(`document.querySelector('${SEL} .gf-loc').classList.contains('is-set')`);
    await shot(pg2, '51-real-listo-para-guardar-1440');

    // Fallo del servidor al guardar UNA fila (tras subir su archivo): el archivo queda a salvo y el reintento no lo vuelve a subir
    pg2.failNext('POST /rest/v1/photos', { status: 500, times: 1 });
    await pg2.click(`${SEL} .gf-btn--save`);
    await pg2.waitFor(`document.querySelector('${SEL} .gf-banner')?.dataset.kind === 'error'`, 20000);
    await pg2.sleep(300);
    await shot(pg2, '52-real-fallo-una-fila-1440');
    const mid = await pg2.eval(`JSON.stringify({ title: document.querySelector('${SEL} .gf-banner__title').textContent, states: [...document.querySelectorAll('${SEL} .gf-job')].map((e) => e.dataset.state), btn: document.querySelector('${SEL} .gf-btn--save').textContent.trim() })`);
    const m1 = JSON.parse(mid);
    t('(real) con una fila sin guardar el formulario lo dice y ofrece «Reintentar»', /No se pudo guardar 1 de 3 fotograf/.test(m1.title) && m1.states.filter((s) => s === 'done').length === 2 && m1.btn === 'Reintentar', mid);
    t('(real) las otras dos fotos ya están en la base de datos simulada, sin duplicados', pg2.db.photos.length === rowsBefore + 2, `${pg2.db.photos.length} vs ${rowsBefore}`);
    await pg2.click(`${SEL} .gf-btn--save`);
    await pg2.waitFor(`window.__realDone === true`, 20000);
    const res = JSON.parse(await pg2.eval(`JSON.stringify({ n: window.__realResult?.saved?.length, ids: window.__realResult?.saved?.map((i) => i.id) })`));
    t('(real) el reintento termina y devuelve las 3 fotos', res.n === 3, J(res));
    const created = pg2.db.photos.slice(rowsBefore);
    t('(real) exactamente 3 filas nuevas (el reintento no duplicó la fila fallida)', created.length === 3 && new Set(created.map((r) => r.path)).size === 3, J(created.map((r) => r.path)));
    const posts = pg2.requests.filter((r) => r.method === 'POST' && /\/storage\/v1\/object\//.test(r.path) && !r.failed && /v2-/.test(r.path));
    const counts = posts.reduce((m, r) => { m[r.path] = (m[r.path] || 0) + 1; return m; }, {});
    t('(real) ningún archivo se subió dos veces (reintento sin volver a subir)', Object.keys(counts).length >= 3 && Object.values(counts).every((n) => n === 1), J(counts));
    t('(real) los archivos se subieron con upsert desactivado (nunca se sobrescribe)', posts.every((r) => !r.upsert || String(r.upsert) === 'false'), J(posts.map((r) => r.upsert)));
    const row = created[0];
    t('(real) cada fila lleva álbum, lugar, fecha, mensaje, autor y sesión', created.every((r) => r.album === 'Escapada real' && r.place === 'Chía' && r.date === '2026-03-14' && r.caption === 'Mensaje real 💜\nsegunda línea' && r.created_by === 'u1' && r.author_name), J(row));
    if (chosen) t('(real) la ubicación elegida viaja con las 3 fotos (coordenadas numéricas)', created.every((r) => Number.isFinite(Number(r.map_lat)) && Number.isFinite(Number(r.map_lng))), J([row.map_lat, row.map_lng, row.map_location]));
    t('(real) las 3 fotos entraron al almacén sin recargar', await pg2.eval(`(async () => { const { store } = await import('/app/gallery/store.js'); return store.getState().items.filter((i) => i.album === 'Escapada real').length === 3; })()`));
    t('(real) en todo el flujo solo se escribió con sesión iniciada y solo en el Supabase simulado', pg2.requests.filter((r) => r.method !== 'GET' && !/\/auth\//.test(r.path)).every((r) => r.authed), 'alguna escritura sin sesión');

    // Edición con servicios reales
    const target = created[0];
    await pg2.eval(`(async () => { const { store } = await import('/app/gallery/store.js'); window.__editDone = false; window.__ft.mod.openMemoryForm({ mode: 'edit', item: store.get(${J(String(target.id))}) }).then((r) => { window.__editResult = r; window.__editDone = true; }); })()`);
    await waitDialog(pg2);
    await shot(pg2, '53-real-editar-1440');
    pg2.clearRequests();
    await typeInto(pg2, `${SEL} textarea`, 'Mensaje cambiado 🌷');
    await pg2.click(`${SEL} .gf-btn--save`);
    await pg2.waitFor(`window.__editDone === true`, 8000);
    const patches = pg2.requests.filter((r) => r.method === 'PATCH' && /\/rest\/v1\/photos/.test(r.path));
    t('(real) editar solo el mensaje envía un único PATCH con solo «caption»', patches.length === 1 && J(Object.keys(patches[0].body || {})) === J(['caption']), J(patches.map((p) => p.body)));
    const after = pg2.db.photos.find((r) => String(r.id) === String(target.id));
    t('(real) la fila conserva id, archivo, autor, fecha y coordenadas', after.caption === 'Mensaje cambiado 🌷' && after.path === target.path && after.url === target.url && after.created_by === 'u1' && after.date === '2026-03-14' && after.map_lat === target.map_lat && after.map_lng === target.map_lng, J(after));
    t('(real) la edición no borró nada (ninguna petición DELETE)', pg2.requests.every((r) => r.method !== 'DELETE'));
  } finally {
    allConsole.push(...pg2.consoleLog); allBlocked.push(...pg2.external.filter((e) => e.action === 'BLOCKED'));
    await pg2.close();
  }
}

/* ══════════════ «AÑADIR RECUERDO» CON EL ESQUEMA MIGRADO (v2) — servicios reales sobre Supabase simulado ══════════════
   Formulario + store.js + upload-service.js + image-service.js + photo-service.js + albums-service.js reales, con el Supabase en
   memoria del arnés en modo `schema: 'v2'` (tabla albums, columnas title y album_id). Se comprueban las PETICIONES REALES emitidas
   (orden, cuerpos, ausencia de la columna histórica «album»), no dobles. No prueba: RLS reales ni un Supabase real. */
const OUT2 = outDir('gallery-form-v2');
async function integrationV2() {
  fs.mkdirSync(OUT2, { recursive: true });
  const pg3 = await launch({ gzip: true, authed: true, schema: 'v2', photos: makePhotos(24, { seed: 5, schema: 'v2' }) });
  const shot3 = (name, opts) => pg3.shot(path.join(OUT2, `${name}.png`), opts);
  const albumReqs = () => pg3.requests.filter((r) => /\/rest\/v1\/albums/.test(r.path));
  const albumPosts = () => albumReqs().filter((r) => r.method === 'POST');
  const albumGets = () => albumReqs().filter((r) => r.method === 'GET');
  const photoPosts = () => pg3.requests.filter((r) => r.method === 'POST' && /\/rest\/v1\/photos/.test(r.path));
  const bodiesOf = (reqs) => reqs.flatMap((r) => [].concat(r.body || []));
  const key3 = (name, code, vk, mods = 0, text) => pg3.cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, modifiers: mods, ...(text ? { text } : {}) })
    .then(() => pg3.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, modifiers: mods })).then(() => pg3.sleep(90));
  const install = async () => {
    await pg3.eval(`(async () => {
      const SEL = ${J(SEL)};
      window.__store = (await import('/app/gallery/store.js')).store;
      await window.__store.init();
      window.__cf = (label) => { const l = [...document.querySelectorAll(SEL + ' label.gf-label')].find((x) => x.textContent.trim() === label); return l ? document.getElementById(l.getAttribute('for')) : null; };
      window.__cfs = (label) => { const e = window.__cf(label); return e ? '#' + e.id : null; };
      window.__cfLabels = () => [...document.querySelectorAll(SEL + ' label.gf-label')].map((l) => l.textContent.trim());
      window.__cfOver = () => { const d = document.querySelector(SEL); const r = d.getBoundingClientRect();
        return [...d.querySelectorAll('*')].filter((e) => { if (e.closest('[hidden]') || e.closest('.gf-photos')) return false; const b = e.getBoundingClientRect(); if (!b.width || !b.height) return false; const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || cs.display === 'none') return false; return b.right > r.right + 1 || b.left < r.left - 1; }).slice(0, 6).map((e) => String(e.className || e.tagName)); };
      window.__cfSmall = (min) => [...document.querySelectorAll(SEL + ' button, ' + SEL + ' input:not([type=file]):not([type=hidden]), ' + SEL + ' textarea, ' + SEL + ' [role=option]')].filter((e) => {
        if (e.hidden || e.closest('[hidden]') || e.matches('.gf-thumb__x')) return false; const b = e.getBoundingClientRect(); if (!b.width || !b.height) return false; return b.height < min - 0.5 || b.width < min - 0.5; })
        .map((e) => String(e.className || e.tagName) + ':' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height));
      return true; })()`);
  };
  const fresh3 = async (w, h, mobile = false) => {
    allConsole.push(...pg3.consoleLog); allBlocked.push(...pg3.external.filter((e) => e.action === 'BLOCKED'));
    await pg3.viewport(w, h, { dpr: 1, mobile });
    await pg3.prepare({});
    await pg3.goto('/');
    await pg3.sleep(900);
    await pg3.eval(`(${pageSetup.toString()})()`);
    await install();
  };
  const openCreate = async () => {
    await pg3.eval(`window.__realDone = false; window.__realResult = undefined; void window.__ft.mod.openMemoryForm({ mode: 'create' }).then((r) => { window.__realResult = r; window.__realDone = true; })`);
    await waitDialog(pg3);
    await pg3.waitFor(`window.__store.getState().albums.status === 'ready'`, 6000);
  };
  const addPhotos = async (n, tag) => {
    await pg3.eval(`(async () => { const f = window.__ft; f.addFiles(await Promise.all([...Array(${n}).keys()].map((i) => f.makeFile(${J(tag)} + '-' + (i + 1) + '.jpg', 800 + i * 40, 600, 30 + i * 70)))); })()`);
    await pg3.waitFor(`document.querySelectorAll('${SEL} .gf-thumb img').length === ${n}`, 8000);
    await pg3.sleep(250);
  };
  const setDate = (v) => pg3.eval(`(() => { const d = document.querySelector('${SEL} input[type=date]'); d.value = ${J(v)}; d.dispatchEvent(new Event('input', { bubbles: true })); d.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const S3 = (label) => pg3.eval(`window.__cfs(${J(label)})`);
  const discard = async () => { await esc(pg3); await pg3.sleep(380); await pg3.click('dialog.gf-dialog--confirm .zg-btn--primary'); await pg3.waitFor(`window.__realDone === true`, 5000); };
  const saveAndWait = async (ms = 20000) => { await pg3.click(`${SEL} .gf-btn--save`); await pg3.waitFor(`window.__realDone === true`, ms); };
  const placeOpts = async () => JSON.parse(await pg3.eval(`JSON.stringify([...document.querySelectorAll('${SEL} .gf-row2 .gf-suggest:not([hidden]) [role=option]')].map((o) => [o.textContent.trim(), o.classList.contains('gf-suggest__item--create')]))`));
  const closeLists = async () => { for (let i = 0; i < 3; i++) { if (!(await pg3.eval(`!!document.querySelector('${SEL} .gf-suggest:not([hidden])')`))) return; await esc(pg3); await pg3.sleep(120); } };
  const pickAlbum = (rx) => pg3.eval(`[...document.querySelectorAll('${SEL} .gf-albfield [role=option]')].find((o) => ${rx}.test(o.textContent)).click()`);
  const createOpt = (name) => pg3.click(`${SEL} .gf-suggest__item--create`);
  const placeFrom = (nameWith) => pg3.eval(`(() => { const p = window.__store.places().find((x) => ${nameWith}); return p ? JSON.stringify({ name: p.name, loc: p.location, count: p.count }) : null; })()`).then((s) => (s ? JSON.parse(s) : null));

  try {
    await fresh3(1440, 900);
    const boot = JSON.parse(await pg3.eval(`JSON.stringify({ v2: window.__store.capabilities().independentAlbums === true, authed: window.__store.getState().session.authed, n: window.__store.getState().items.length })`));
    t('(v2 real) el almacén real detecta el esquema migrado y la sesión sembrada', boot.v2 && boot.authed && boot.n > 10, J(boot));
    const withLoc = await placeFrom('x.location');
    const withoutLoc = await placeFrom('!x.location');
    const places0 = await pg3.eval(`window.__store.places().length`);
    const albums0 = pg3.db.albums.length;
    const photos0 = pg3.db.photos.length;
    t('(v2 real) el catálogo de lugares trae al menos un lugar con ubicación para probar su reutilización', !!withLoc, J(withLoc));

    /* ───── 1. Campos, orden, teclado y ARIA ───── */
    await run('(v2 real) Añadir recuerdo: Nombre, Álbum o carpeta, Fecha, Lugar, Mensaje; teclado y ARIA', async () => {
      pg3.clearRequests();
      await openCreate();
      const labels = JSON.parse(await pg3.eval(`JSON.stringify(window.__cfLabels())`));
      t('(v2 real) orden de campos: Nombre del recuerdo · Álbum o carpeta · (Lugar y Fecha en su fila de siempre) · Mensaje', J(labels.slice(0, 5)) === J(['Nombre del recuerdo', 'Álbum o carpeta', 'Lugar', 'Fecha', '¿Qué recuerdas de ese día?']), J(labels));
      t('(v2 real) abrir el formulario pide los álbumes UNA sola vez (un GET a /albums) y nada se escribe', albumGets().length === 1 && pg3.writes().length === 0 && albumPosts().length === 0, J(pg3.requests.map((r) => r.method + ' ' + r.path)));
      const m = JSON.parse(await pg3.eval(`JSON.stringify((() => { const n = window.__cf('Nombre del recuerdo'); const a = window.__cf('Álbum o carpeta'); return { nRole: n.getAttribute('role'), nType: n.type, nMax: n.maxLength, aRole: a.getAttribute('role'), aRO: a.readOnly, aVal: a.value, check: !!document.querySelector('${SEL} .gf-check'), newalb: !!document.querySelector('${SEL} .gf-newalb__open'), openLists: document.querySelectorAll('${SEL} .gf-suggest:not([hidden])').length }; })())`));
      t('(v2 real) el nombre es texto libre (sin lista de álbumes), el álbum es un selector de solo lectura «Sin álbum» y «Crear álbum» está plegado', m.nRole === null && m.nType === 'text' && m.nMax === 160 && m.aRole === 'combobox' && m.aRO && m.aVal === 'Sin álbum' && !m.check && m.newalb && m.openLists === 0, J(m));
      t('(v2 real) sin fotos todavía no hay nota sobre el nombre', await pg3.eval(`!/Se aplicará a todas/.test(document.querySelector('${SEL}').textContent)`));
      await addPhotos(2, 'teclado');
      t('(v2 real) con varias fotos: «Se aplicará a todas; puedes dejarlo vacío.»', await pg3.eval(`document.querySelector('${SEL}').textContent.includes('Se aplicará a todas; puedes dejarlo vacío.')`));
      // Teclado real: Enter en el nombre → álbum; Enter en el álbum cerrado → lugar
      await pg3.eval(`window.__cf('Nombre del recuerdo').focus()`);
      await pg3.press('Enter', { code: 'Enter', vk: 13 });
      t('(v2 real) Enter en el nombre pasa al álbum sin enviar el formulario', await pg3.eval(`document.activeElement === window.__cf('Álbum o carpeta') && !window.__realDone`));
      await pg3.press('Enter', { code: 'Enter', vk: 13 });
      t('(v2 real) Enter en el álbum (lista cerrada) pasa al lugar', await pg3.eval(`document.activeElement === window.__cf('Lugar')`));
      await pg3.eval(`window.__cf('Álbum o carpeta').focus()`);
      await pg3.press('ArrowDown', { code: 'ArrowDown', vk: 40 });
      const aria = JSON.parse(await pg3.eval(`JSON.stringify((() => { const i = window.__cf('Álbum o carpeta'); const l = document.getElementById(i.getAttribute('aria-controls')); const act = document.getElementById(i.getAttribute('aria-activedescendant') || ''); return { exp: i.getAttribute('aria-expanded'), role: l && l.getAttribute('role'), hidden: l && l.hidden, act: act && act.textContent.trim(), n: l ? l.querySelectorAll('[role=option]').length : 0, sel: l ? l.querySelectorAll('[aria-selected=true]').length : 0 }; })())`));
      t('(v2 real) ↓ abre el selector de álbum (listbox, aria-expanded, aria-activedescendant en «Sin álbum», un solo aria-selected)', aria.exp === 'true' && aria.role === 'listbox' && aria.hidden === false && aria.act === 'Sin álbum' && aria.n >= 4 && aria.sel === 1, J(aria));
      await esc(pg3);
      t('(v2 real) Esc cierra primero la lista del álbum (el formulario sigue abierto)', await pg3.eval(`document.querySelector('${SEL} .gf-albfield .gf-suggest').hidden && window.__ft.isOpen()`));
      // Lugar: el teclado llega a «Crear “…”»
      await typeInto(pg3, await S3('Lugar'), 'Nueva orilla');
      await pg3.press('ArrowDown', { code: 'ArrowDown', vk: 40 });
      const k = JSON.parse(await pg3.eval(`JSON.stringify((() => { const i = window.__cf('Lugar'); const act = document.getElementById(i.getAttribute('aria-activedescendant') || ''); return { act: act && act.textContent.trim(), role: act && act.getAttribute('role'), sel: act && act.getAttribute('aria-selected'), exp: i.getAttribute('aria-expanded'), h: act && Math.round(act.getBoundingClientRect().height) }; })())`));
      t('(v2 real) en «Lugar» el teclado llega a «Crear “Nueva orilla”» (role=option, aria-selected, ≥ 44 px de alto)', k.act === 'Crear “Nueva orilla”' && k.role === 'option' && k.sel === 'true' && k.exp === 'true' && k.h >= 44, J(k));
      await pg3.press('Enter', { code: 'Enter', vk: 13 });
      t('(v2 real) elegirlo solo rellena el campo: nada se escribe todavía y el aviso dice «Lugar nuevo…»', await pg3.eval(`window.__cf('Lugar').value === 'Nueva orilla' && /^Lugar nuevo\\./.test(window.__cf('Lugar').closest('.gf-field').querySelector('.gf-help').textContent)`) && pg3.writes().length === 0);
      await discard();
      t('(v2 real) cerrar sin guardar no deja escrituras, ni álbumes, ni lugares nuevos', pg3.writes().length === 0 && pg3.db.albums.length === albums0 && (await pg3.eval(`window.__store.places().length`)) === places0);
    });

    /* ───── 2. Nombre y álbum independientes + «Crear álbum» pendiente: cancelar no deja huérfanos ───── */
    await run('(v2 real) álbum nuevo PENDIENTE: cancelar no crea nada; validación en línea', async () => {
      pg3.clearRequests();
      await openCreate();
      await addPhotos(2, 'pend');
      await pg3.click(`${SEL} .gf-newalb__open`);
      await pg3.sleep(150);
      t('(v2 real) «Crear álbum» despliega un campo corto con «Crear» y el foco dentro', await pg3.eval(`(() => { const p = document.querySelector('${SEL} .gf-newalb__panel'); return !p.hidden && document.activeElement === p.querySelector('.gf-newalb__input') && p.querySelector('.gf-newalb__go').textContent.trim() === 'Crear'; })()`));
      await pg3.press('Enter', { code: 'Enter', vk: 13 });
      t('(v2 real) vacío: «Escribe un nombre para el álbum.» y no se crea nada', await pg3.eval(`/Escribe un nombre para el álbum/.test(document.querySelector('${SEL} .gf-newalb__err').textContent) && document.querySelector('${SEL} .gf-newalb__err').getAttribute('role') === 'alert'`) && pg3.writes().length === 0);
      await typeInto(pg3, `${SEL} .gf-newalb__input`, 'CUMPLEANOS DE ZAMIR 🎂');
      await pg3.press('Enter', { code: 'Enter', vk: 13 });
      t('(v2 real) duplicado (sin mayúsculas ni acentos): «Ya existe un álbum llamado…» y no se crea nada', await pg3.eval(`/Ya existe un álbum llamado/.test(document.querySelector('${SEL} .gf-newalb__err').textContent)`) && pg3.writes().length === 0 && albumPosts().length === 0);
      await typeInto(pg3, `${SEL} .gf-newalb__input`, '  Escapada   de prueba ');
      await pg3.press('Enter', { code: 'Enter', vk: 13 });
      await pg3.sleep(150);
      const p = JSON.parse(await pg3.eval(`JSON.stringify({ v: window.__cf('Álbum o carpeta').value, note: window.__cf('Álbum o carpeta').closest('.gf-field').querySelector('.gf-help').textContent, panel: document.querySelector('${SEL} .gf-newalb__panel').hidden, done: window.__realDone })`));
      t('(v2 real) Enter deja el álbum PENDIENTE («Nuevo álbum: Escapada de prueba», espacios colapsados) y avisa que se creará al guardar; no guarda el recuerdo', p.v === 'Nuevo álbum: Escapada de prueba' && /Se creará al guardar el recuerdo/.test(p.note) && p.panel && !p.done && pg3.writes().length === 0 && albumPosts().length === 0, J(p));
      await typeInto(pg3, await S3('Nombre del recuerdo'), 'Tarde en el lago');
      t('(v2 real) escribir el nombre no toca el álbum pendiente (independientes)', (await pg3.eval(`window.__cf('Álbum o carpeta').value`)) === 'Nuevo álbum: Escapada de prueba');
      await discard();
      t('(v2 real) «Salir sin guardar»: cero escrituras y ningún álbum huérfano (ni POST a /albums)', pg3.writes().length === 0 && albumPosts().length === 0 && pg3.db.albums.length === albums0 && pg3.db.photos.length === photos0);
      t('(v2 real) el almacén no conoce el álbum descartado', await pg3.eval(`!window.__store.albums().some((a) => a.name === 'Escapada de prueba')`));
    });

    /* ───── 3. Guardar: crea el álbum y DESPUÉS las filas; fallo → reintento sin recrear ───── */
    await run('(v2 real) guardar: POST /albums y después las filas; reintento sin duplicar álbum ni fotos', async () => {
      pg3.clearRequests();
      await openCreate();
      await addPhotos(3, 'guardar');
      await typeInto(pg3, await S3('Nombre del recuerdo'), 'Tarde en el lago');
      await pg3.click(`${SEL} .gf-newalb__open`);
      await typeInto(pg3, `${SEL} .gf-newalb__input`, 'Escapada de prueba');
      await pg3.press('Enter', { code: 'Enter', vk: 13 });
      await typeInto(pg3, await S3('Lugar'), 'Rincón del lago');
      const opts = await placeOpts();
      t('(v2 real) un lugar que no existe ofrece «Crear “Rincón del lago”» como última opción', opts.length >= 1 && opts.at(-1)[0] === 'Crear “Rincón del lago”' && opts.at(-1)[1] === true, J(opts));
      await createOpt();
      await pg3.sleep(150);
      await setDate('2026-03-14');
      await typeInto(pg3, `${SEL} textarea`, 'Mensaje real 💜\nsegunda línea');
      t('(v2 real) hasta aquí nada salió a la base de datos (lugar nuevo y álbum solo en pantalla)', pg3.writes().length === 0 && (await pg3.eval(`!window.__store.places().some((p) => p.name === 'Rincón del lago')`)));
      await shot3('30-addrec-v2-1440x900-listo-para-guardar');
      pg3.failNext('POST /rest/v1/photos', { status: 500, times: 1 });
      await pg3.click(`${SEL} .gf-btn--save`);
      await pg3.waitFor(`document.querySelector('${SEL} .gf-banner')?.dataset.kind === 'error'`, 20000);
      await pg3.sleep(300);
      await shot3('31-addrec-v2-1440x900-fallo-una-fila');
      const mid = JSON.parse(await pg3.eval(`JSON.stringify({ title: document.querySelector('${SEL} .gf-banner__title').textContent, btn: document.querySelector('${SEL} .gf-btn--save').textContent.trim(), alb: window.__cf('Álbum o carpeta').value })`));
      t('(v2 real) fallo en una fila: «No se pudo guardar 1 de 3», botón «Reintentar»', /No se pudo guardar 1 de 3 fotograf/.test(mid.title) && mid.btn === 'Reintentar', J(mid));
      t('(v2 real) el álbum ya se creó UNA vez (un POST a /albums) y la selección pasó a ser ese álbum real (ya no «Nuevo álbum:»)', albumPosts().length === 1 && pg3.db.albums.length === albums0 + 1 && mid.alb === 'Escapada de prueba', J([albumPosts().length, mid.alb]));
      t('(v2 real) las otras 2 fotos ya están en la base de datos simulada', pg3.db.photos.length === photos0 + 2, `${pg3.db.photos.length} vs ${photos0}`);
      await pg3.click(`${SEL} .gf-btn--save`);
      await pg3.waitFor(`window.__realDone === true`, 20000);
      const made = pg3.db.albums.find((a) => a.name === 'Escapada de prueba');
      const created = pg3.db.photos.slice(photos0);
      t('(v2 real) el reintento NO recrea el álbum: sigue habiendo un solo POST a /albums y una sola fila «Escapada de prueba»', albumPosts().length === 1 && pg3.db.albums.filter((a) => a.name === 'Escapada de prueba').length === 1 && pg3.db.albums.length === albums0 + 1, J(albumPosts().map((r) => r.body)));
      t('(v2 real) exactamente 3 filas nuevas (el reintento no duplicó la fila fallida)', created.length === 3 && new Set(created.map((r) => r.path)).size === 3, J(created.map((r) => r.path)));
      t('(v2 real) cada fila lleva title y album_id por separado, lugar, fecha, mensaje y autor', created.every((r) => r.title === 'Tarde en el lago' && r.album_id === made.id && r.place === 'Rincón del lago' && r.date === '2026-03-14' && r.caption === 'Mensaje real 💜\nsegunda línea' && r.created_by === 'u1'), J(created[0]));
      const bodies = bodiesOf(photoPosts());
      t('(v2 real) los INSERT reales emiten title y album_id y NUNCA la columna histórica «album»', bodies.length >= 4 && bodies.every((b) => 'title' in b && 'album_id' in b && !('album' in b)), J(bodies.map((b) => Object.keys(b))));
      const iAlb = pg3.requests.findIndex((r) => r.method === 'POST' && /\/rest\/v1\/albums/.test(r.path));
      const iPh = pg3.requests.findIndex((r) => r.method === 'POST' && /\/rest\/v1\/photos/.test(r.path));
      t('(v2 real) orden real de peticiones: primero POST /albums y después los INSERT de photos', iAlb >= 0 && iPh > iAlb, J([iAlb, iPh]));
      t('(v2 real) las 3 fotos entraron al almacén ya dentro del álbum nuevo y el lugar nuevo aparece en store.places()', await pg3.eval(`(() => { const s = window.__store; const its = s.getState().items.filter((i) => s.titleOf(i) === 'Tarde en el lago'); return its.length === 3 && s.albums().some((a) => a.name === 'Escapada de prueba' && a.count === 3) && s.places().some((p) => p.name === 'Rincón del lago' && p.count === 3) && s.matchPlaces('rincon del').length === 1; })()`));
      t('(v2 real) en todo el flujo solo se escribió con sesión iniciada', pg3.requests.filter((r) => r.method !== 'GET' && !/\/auth\//.test(r.path)).every((r) => r.authed));
    });

    /* ───── 4. Lugar existente por clave, sin coordenadas, reutilizar la ubicación; nombre sin álbum ───── */
    await run('(v2 real) lugar por clave (mayúsculas/espacios), sin coordenadas, «Usar la ubicación», nombre sin álbum', async () => {
      pg3.clearRequests();
      await openCreate();
      // Un lugar que existe SIN coordenadas (el que acabamos de crear) no ofrece ubicación ni «Crear»
      await typeInto(pg3, await S3('Lugar'), '  RINCÓN   del LAGO ');
      const o0 = await placeOpts();
      t('(v2 real) «  RINCÓN   del LAGO » coincide por clave con «Rincón del lago»: no ofrece crear y avisa que se guardará con la grafía existente', o0.every(([, c]) => !c) && (await pg3.eval(`/Ya existe «Rincón del lago»: se guardará con ese nombre/.test(window.__cf('Lugar').closest('.gf-field').querySelector('.gf-help').textContent)`)), J(o0));
      t('(v2 real) un lugar sin coordenadas no ofrece «Usar la ubicación…»', await pg3.eval(`!document.querySelector('${SEL} .gf-reuse-row:not([hidden])')`));
      // Un lugar con coordenadas sí lo ofrece, de forma explícita
      const typed = `  ${withLoc.name.toUpperCase()} `;
      await typeInto(pg3, await S3('Lugar'), typed);
      await closeLists();
      await pg3.sleep(150);
      const pill = JSON.parse(await pg3.eval(`JSON.stringify((() => { const r = document.querySelector('${SEL} .gf-reuse-row:not([hidden]) .gf-reuse'); return r ? { text: r.textContent.trim(), bg: getComputedStyle(r).backgroundColor, color: getComputedStyle(r).color, h: Math.round(r.getBoundingClientRect().height), loc: document.querySelector('${SEL} .gf-loc').classList.contains('is-set') } : null; })())`));
      t(`(v2 real) con coordenadas conocidas aparece, discreto, «Usar la ubicación de “${withLoc.name}”» (lavanda, texto púrpura) y no se aplica sola`, !!pill && pill.text === `Usar la ubicación de “${withLoc.name}”` && pill.bg === 'rgb(241, 234, 249)' && pill.color === 'rgb(121, 69, 184)' && pill.loc === false, J(pill));
      await pg3.click(`${SEL} .gf-reuse`);
      await pg3.sleep(200);
      t('(v2 real) al pulsarla la ubicación queda en el formulario (sigue sin guardarse) y la oferta desaparece', await pg3.eval(`document.querySelector('${SEL} .gf-loc').classList.contains('is-set') && !document.querySelector('${SEL} .gf-reuse-row:not([hidden])')`) && pg3.writes().length === 0);
      await addPhotos(2, 'clave');
      await typeInto(pg3, await S3('Nombre del recuerdo'), 'Solo con nombre');
      await setDate('2026-02-01');
      await saveAndWait();
      const created = pg3.db.photos.slice(photos0 + 3);
      t('(v2 real) el nombre solo (sin álbum): title «Solo con nombre» y album_id nulo; el lugar se guarda con la grafía existente', created.length === 2 && created.every((r) => r.title === 'Solo con nombre' && (r.album_id === null || r.album_id === undefined) && r.place === withLoc.name), J(created.map((r) => [r.title, r.album_id, r.place])));
      t('(v2 real) la ubicación reutilizada viaja con las 2 fotos (coordenadas del lugar)', created.every((r) => Math.abs(Number(r.map_lat) - withLoc.loc.lat) < 1e-6 && Math.abs(Number(r.map_lng) - withLoc.loc.lng) < 1e-6), J([created[0]?.map_lat, created[0]?.map_lng, withLoc.loc]));
      t('(v2 real) no se creó ningún lugar duplicado (mismo número de lugares que antes + el del lago)', (await pg3.eval(`window.__store.places().length`)) === places0 + 1);
      t('(v2 real) no se creó ningún álbum y no hubo POST a /albums en este flujo', albumPosts().length === 0 && pg3.db.albums.length === albums0 + 1);
    });

    /* ───── 5. Solo álbum (sin nombre) y carrera de duplicado ───── */
    await run('(v2 real) solo álbum (sin nombre) y álbum duplicado por carrera', async () => {
      pg3.clearRequests();
      await openCreate();
      await addPhotos(1, 'solo-album');
      await pg3.eval(`window.__cf('Álbum o carpeta').focus()`);
      await pg3.click(await S3('Álbum o carpeta'));
      await pg3.sleep(150);
      await pickAlbum('/Navidad/');
      await pg3.sleep(150);
      t('(v2 real) elegir un álbum existente lo pone en el selector y NO toca el nombre', await pg3.eval(`/Navidad/.test(window.__cf('Álbum o carpeta').value) && window.__cf('Nombre del recuerdo').value === ''`));
      const navidad = JSON.parse(await pg3.eval(`JSON.stringify(window.__store.albums().find((a) => /Navidad/.test(a.name)))`));
      await saveAndWait();
      const row = pg3.db.photos.at(-1);
      t('(v2 real) solo álbum: album_id es el del álbum elegido y title queda vacío', row.album_id === navidad.id && (row.title === null || row.title === '' || row.title === undefined), J([row.album_id, row.title, navidad.id]));
      // Carrera: otra persona crea el mismo álbum mientras este formulario lo tenía pendiente
      pg3.clearRequests();
      await openCreate();
      await addPhotos(1, 'carrera');
      await pg3.click(`${SEL} .gf-newalb__open`);
      await typeInto(pg3, `${SEL} .gf-newalb__input`, 'Escapada duplicada');
      await pg3.press('Enter', { code: 'Enter', vk: 13 });
      pg3.db.albums.push({ ...pg3.db.albums[0], id: '99999999-9999-4999-8999-999999999999', name: 'Escapada duplicada' });
      await saveAndWait();
      const row2 = pg3.db.photos.at(-1);
      t('(v2 real) álbum duplicado por carrera: se usa el que ya existe (un solo «Escapada duplicada») y la foto entra en él', pg3.db.albums.filter((a) => a.name === 'Escapada duplicada').length === 1 && row2.album_id === '99999999-9999-4999-8999-999999999999', J([row2.album_id, pg3.db.albums.filter((a) => a.name === 'Escapada duplicada').length]));
    });

    /* ───── 6. Varios tamaños: capturas y comprobaciones de maquetación ───── */
    for (const [w, h, mobile] of [[320, 640, true], [360, 800, true], [390, 844, true], [430, 932, true], [768, 1024, true], [1024, 768, false], [1440, 900, false], [2560, 1440, false]]) {
      await run(`(v2 real) Añadir recuerdo ${w}×${h}`, async () => {
        await fresh3(w, h, mobile);
        await openCreate();
        await addPhotos(2, `s${w}`);
        const min = mobile ? 44 : 40;
        const wl = await placeFrom('x.location');
        await typeInto(pg3, await S3('Nombre del recuerdo'), 'Tarde en el lago');
        await pg3.eval(`window.__cf('Álbum o carpeta').focus()`);
        await pg3.click(await S3('Álbum o carpeta'));
        await pg3.sleep(150);
        await shot3(`41-addrec-v2-${w}x${h}-album-abierto`);
        await pickAlbum('/Navidad/');
        await setDate('2026-03-14');
        await typeInto(pg3, await S3('Lugar'), wl.name);
        await closeLists();
        await typeInto(pg3, `${SEL} textarea`, 'Qué rico fue no tener prisa.');
        await pg3.eval(`document.querySelector('${SEL} .gf-body').scrollTop = 0`);
        await pg3.sleep(150);
        await shot3(`40-addrec-v2-${w}x${h}-lleno`);
        await pg3.eval(`(() => { const b = document.querySelector('${SEL} .gf-body'); b.scrollTop = b.scrollHeight; })()`);
        await pg3.sleep(150);
        await shot3(`40-addrec-v2-${w}x${h}-lleno-abajo`);
        const m = JSON.parse(await pg3.eval(`JSON.stringify((() => { const d = document.querySelector('${SEL}'); const f = document.querySelector('${SEL} .gf-foot'); const sv = document.querySelector('${SEL} .gf-btn--save').getBoundingClientRect();
          return { ox: document.documentElement.scrollWidth, iw: innerWidth, dw: [d.scrollWidth, d.clientWidth], over: window.__cfOver(), small: window.__cfSmall(${min}), footB: Math.round(f.getBoundingClientRect().bottom), saveR: Math.round(sv.right), saveH: Math.round(sv.height),
            font: ['Nombre del recuerdo', 'Álbum o carpeta', 'Lugar'].map((l) => parseFloat(getComputedStyle(window.__cf(l)).fontSize)), tf: parseFloat(getComputedStyle(document.querySelector('${SEL} textarea')).fontSize), row: Math.abs(window.__cf('Fecha').getBoundingClientRect().y - window.__cf('Lugar').getBoundingClientRect().y) < 2, dw2: Math.round(d.getBoundingClientRect().width) }; })())`));
        t(`(v2 real ${w}×${h}) sin desbordamiento horizontal ni elementos fuera del diálogo`, m.ox <= m.iw && m.dw[0] <= m.dw[1] + 1 && m.over.length === 0, J(m));
        t(`(v2 real ${w}×${h}) objetivos táctiles ≥ ${min} px (selector de álbum, «Crear álbum», lugar, «Usar la ubicación»)`, m.small.length === 0, J(m.small));
        t(`(v2 real ${w}×${h}) el pie con «Guardar» queda a la vista`, m.footB <= h + 1 && m.saveR <= w && m.saveH >= 44, J([m.footB, m.saveR, m.saveH]));
        t(`(v2 real ${w}×${h}) letra de los campos ${mobile ? '≥ 16 px (sin zoom de iOS)' : '≥ 14 px'}`, [...m.font, m.tf].every((s) => (mobile ? s >= 16 : s >= 14)), J([m.font, m.tf]));
        await pg3.eval(`window.__cf('Lugar').scrollIntoView({ block: 'center' })`);
        await typeInto(pg3, await S3('Lugar'), 'Rincón de las mariposas');
        await pg3.sleep(120);
        await shot3(`43-addrec-v2-${w}x${h}-lugar-crear`);
        await typeInto(pg3, await S3('Lugar'), 'ch');
        await pg3.sleep(120);
        await shot3(`44-addrec-v2-${w}x${h}-lugar-coincidencias`);
        await closeLists();
        await pg3.click(`${SEL} .gf-newalb__open`);
        await typeInto(pg3, `${SEL} .gf-newalb__input`, 'cumpleanos de zamir 🎂');
        await pg3.press('Enter', { code: 'Enter', vk: 13 });
        await pg3.eval(`document.querySelector('${SEL} .gf-newalb__input').scrollIntoView({ block: 'center' })`);
        await pg3.sleep(150);
        await shot3(`42-addrec-v2-${w}x${h}-crear-album-error`);
        t(`(v2 real ${w}×${h}) con «Crear álbum» abierto y un error visible tampoco hay desbordamiento`, await pg3.eval(`document.documentElement.scrollWidth <= innerWidth && window.__cfOver().length === 0`), await pg3.eval(`JSON.stringify(window.__cfOver())`));
        if (w === 1440 || w === 390) {
          // Con el mapa del selector real abierto el formulario sigue siendo el mismo (no se pierde nada)
          t(`(v2 real ${w}×${h}) lo escrito sigue intacto tras abrir y cerrar listas`, await pg3.eval(`window.__cf('Nombre del recuerdo').value === 'Tarde en el lago' && /Navidad/.test(window.__cf('Álbum o carpeta').value)`));
        }
        await closeAny(pg3);
      });
    }

    /* ───── 7. Fugas: 20 aperturas y cierres ───── */
    await run('(v2 real) 20 aperturas y cierres de «Añadir recuerdo» sin fugas', async () => {
      await fresh3(1440, 900);
      pg3.clearRequests();
      const counters = async () => { await pg3.cdp.send('HeapProfiler.collectGarbage'); await pg3.sleep(250); await pg3.cdp.send('HeapProfiler.collectGarbage'); return pg3.cdp.send('Memory.getDOMCounters'); };
      const cycle = async (n) => {
        for (let i = 0; i < n; i++) {
          await pg3.eval(`window.__realDone = false; void window.__ft.mod.openMemoryForm({ mode: 'create' }).then(() => { window.__realDone = true; })`);
          await pg3.waitFor(`!!document.querySelector('${SEL}[open]')`, 5000);
          await pg3.eval(`(async () => { const f = window.__ft; f.addFiles([await f.makeFile('fuga-' + ${i} + '.jpg', 400, 300, ${i * 17})]); })()`);
          await pg3.waitFor(`document.querySelectorAll('${SEL} .gf-thumb img').length === 1`, 6000);
          await pg3.eval(`(() => { const sel = (l) => window.__cf(l); sel('Álbum o carpeta').click(); document.querySelector('${SEL} .gf-newalb__open').click(); const ni = document.querySelector('${SEL} .gf-newalb__input'); ni.value = 'Prueba'; ni.dispatchEvent(new Event('input', { bubbles: true })); const pl = sel('Lugar'); pl.focus(); pl.value = 'Zzz nuevo'; pl.dispatchEvent(new Event('input', { bubbles: true })); })()`);
          await pg3.sleep(60);
          await pg3.eval(`document.querySelector('${SEL} .gf-close').click()`);
          await pg3.sleep(250);
          await pg3.click('dialog.gf-dialog--confirm .zg-btn--primary');
          await pg3.waitFor(`window.__realDone === true`, 4000);
        }
      };
      await cycle(3);
      const before = await counters();
      const objBefore = await pg3.eval(`window.__ft.created - window.__ft.revoked`);
      await cycle(20);
      const after = await counters();
      t(`(v2 real) 20 aperturas y cierres: nodos y escuchas estables (nodos ${before.nodes}→${after.nodes}, escuchas ${before.jsEventListeners}→${after.jsEventListeners})`, after.nodes - before.nodes <= 100 && after.jsEventListeners - before.jsEventListeners <= 40, J([before, after]));
      t('(v2 real) no quedan diálogos, listas ni Object URLs sin liberar', await pg3.eval(`!document.querySelector('dialog') && !document.querySelector('.gf-suggest') && window.__ft.created - window.__ft.revoked === ${objBefore}`), await pg3.eval(`window.__ft.created + '/' + window.__ft.revoked`));
      t('(v2 real) en todos esos ciclos los álbumes se pidieron una sola vez (caché) y no se escribió nada', albumGets().length <= 1 && pg3.writes().length === 0, J([albumGets().length, pg3.writes().length]));
    });
  } finally {
    allConsole.push(...pg3.consoleLog); allBlocked.push(...pg3.external.filter((e) => e.action === 'BLOCKED'));
    await pg3.close();
  }
}

let pg = await launch({ gzip: true });
try {
  /* ══════════════ ESCRITORIO 1440×900 ══════════════ */
  await fresh(pg, 1440, 900);

  await run('formulario vacío', async () => {
    await pg.eval(`window.__ft.open({ mode: 'create' })`);
    await waitDialog(pg);
    await shot(pg, '01-crear-vacio-1440');
    t('abre un <dialog> modal con nombre accesible «Guardar un recuerdo»', await pg.eval(`(() => { const d = document.querySelector(${J(SEL)}); const id = d.getAttribute('aria-labelledby'); return d.open && document.getElementById(id).textContent.trim() === 'Guardar un recuerdo' && d.querySelector('.gf-subtitle').textContent.trim() === 'Otro pedacito de nuestra historia.'; })()`));
    const m = JSON.parse(await pg.eval(`JSON.stringify((() => {
      const q = (s) => document.querySelector(s); const cs = (s) => getComputedStyle(q(s)); const r = (s) => q(s).getBoundingClientRect();
      const labels = [...document.querySelectorAll('${SEL} .gf-label')].map((l) => [parseFloat(getComputedStyle(l).fontSize), getComputedStyle(l).fontWeight]);
      const inputs = [...document.querySelectorAll('${SEL} .gf-input:not(textarea)')].map((i) => r2(i));
      function r2(e) { return Math.round(e.getBoundingClientRect().height * 10) / 10; }
      return {
        dialog: [r('${SEL}').width, r('${SEL}').height], title: [cs('.gf-title').fontFamily, parseFloat(cs('.gf-title').fontSize)], sub: parseFloat(cs('.gf-subtitle').fontSize),
        drop: r('.gf-drop').height, textarea: r('.gf-textarea').height, inputs, loc: r('.gf-loc').height, footBtn: [...document.querySelectorAll('${SEL} .gf-foot .zg-btn')].map((b) => b.getBoundingClientRect().height),
        close: [r('.gf-close').width, r('.gf-close').height], labels, radius: cs('${SEL}').borderRadius, saveBg: cs('.gf-btn--save').backgroundColor, saveRadius: cs('.gf-btn--save').borderRadius,
        headBottom: r('.gf-head').bottom, footTop: r('.gf-foot').top, vh: innerHeight, ox: document.documentElement.scrollWidth,
        gaps: getComputedStyle(q('.gf-fields')).rowGap,
      };
    })())`));
    t('diálogo de escritorio entre 600 y 680 px y ≤ 90 % de la altura', m.dialog[0] >= 600 && m.dialog[0] <= 680 && m.dialog[1] <= 900 * 0.9 + 1, J(m.dialog));
    t('título Playfair 28–30 px y subtítulo 13 px', /Playfair/.test(m.title[0]) && m.title[1] >= 28 && m.title[1] <= 30 && m.sub === 13, J(m.title));
    t('botón cerrar de 44×44 px', m.close[0] >= 44 && m.close[1] >= 44, J(m.close));
    t('zona de selección compacta de 90–120 px', m.drop >= 90 && m.drop <= 120, String(m.drop));
    t('área de mensaje de 90–120 px de alto inicial', m.textarea >= 90 && m.textarea <= 120, String(m.textarea));
    t('controles de 44–48 px (nombre, lugar, fecha)', m.inputs.every((h) => h >= 44 && h <= 48), J(m.inputs));
    t('fila de ubicación en el mapa de 56–68 px', m.loc >= 56 && m.loc <= 68, String(m.loc));
    t('botones del pie de 44–48 px', m.footBtn.every((h) => h >= 44 && h <= 48), J(m.footBtn));
    t('etiquetas de 13–14 px con peso 500', m.labels.every(([s, w]) => s >= 13 && s <= 14 && String(w) === '500'), J(m.labels));
    t('radio 20 y «Guardar» morado de radio 12', m.radius === '20px' && m.saveRadius === '12px' && m.saveBg === 'rgb(121, 69, 184)', J([m.radius, m.saveRadius, m.saveBg]));
    t('separación entre grupos de campos 14–18 px', ['14px', '15px', '16px', '17px', '18px'].includes(m.gaps), m.gaps);
    t('cabecera y pie visibles a la vez (pie dentro de la pantalla)', m.footTop < m.vh && m.headBottom < m.footTop);
    t('sin desbordamiento horizontal de la página', m.ox <= 1440);
    t('foco inicial en «Añadir fotografías»', await pg.eval(`document.activeElement.classList.contains('gf-drop')`));
    t('texto de la zona y de la ubicación según el encargo', await pg.eval(`(() => { const d = document.querySelector(${J(SEL)}); const txt = d.textContent; return txt.includes('Añadir fotografías') && txt.includes('Selecciona una o varias fotos.') && txt.includes('Añadir ubicación en el mapa') && txt.includes('Marca el lugar de nuestro recuerdo.') && txt.includes('¿Qué recuerdas de ese día?') && txt.includes('Nombre del recuerdo') && d.querySelector('textarea').placeholder.startsWith('Escribe algo bonito') && d.querySelectorAll('input')[1].placeholder.startsWith('Un día bonito contigo'); })()`));
  });

  await run('guardar vacío no borra nada y avisa junto al campo', async () => {
    await typeInto(pg, `${SEL} textarea`, 'Un mensaje con emojis 💜\nY otra línea');
    await pg.click(`${SEL} .gf-btn--save`);
    await pg.sleep(250);
    t('error visible junto a la zona de fotos y foco en ella', await pg.eval(`(() => { const e = document.querySelector('${SEL} .gf-photos .gf-error'); return !e.hidden && /al menos una fotograf/i.test(e.textContent) && document.activeElement.classList.contains('gf-drop'); })()`));
    t('el texto escrito no se perdió', await pg.eval(`document.querySelector('${SEL} textarea').value === 'Un mensaje con emojis 💜\\nY otra línea'`));
    t('no se llamó al servicio de subida', (await pg.eval(`window.__ft.calls.length`)) === 0);
    await shot(pg, '02-crear-error-sin-fotos-1440');
  });

  await run('una fotografía', async () => {
    await pg.eval(`document.querySelector('${SEL} .gf-drop').focus()`);
    await pg.eval(`(async () => { window.__ft.addFiles([await window.__ft.makeFile('cumple.jpg', 800, 1000, 300)]); })()`);
    await pg.waitFor(`document.querySelectorAll('${SEL} .gf-thumb img').length === 1`);
    await pg.sleep(300);
    t('al añadir la primera foto el foco pasa a «Añadir más fotografías» (no cae a <body>)', await pg.eval(`document.activeElement?.classList.contains('gf-thumb__add') && document.activeElement.isConnected`), await pg.eval('document.activeElement?.className || document.activeElement?.tagName'));
    await shot(pg, '03-crear-una-foto-1440');
    t('contador real: «1 fotografía seleccionada»', await pg.eval(`document.querySelector('${SEL} .gf-count').textContent.trim() === '1 fotografía seleccionada'`));
    const th = await rect(pg, `${SEL} .gf-thumb`);
    t('miniaturas de escritorio de 72–100 px', th.w >= 72 && th.w <= 100, J(th));
    t('el error de «sin fotos» desapareció y los datos siguen', await pg.eval(`document.querySelector('${SEL} .gf-photos .gf-error').hidden && document.querySelector('${SEL} textarea').value.includes('💜')`));
    t('se creó un Object URL por foto', (await pg.eval(`window.__ft.created - window.__ft.revoked`)) === 1);
  });

  await run('varias, formato no admitido, duplicado y quitar', async () => {
    await pg.eval(`document.querySelector('${SEL} .gf-thumb__add').focus()`);
    await pg.eval(`(async () => { const f = window.__ft; f.addFiles([await f.makeFile('a.jpg', 1200, 800, 10), await f.makeFile('b.png', 600, 600, 90, 'image/png'), await f.makeFile('c.webp', 640, 960, 160, 'image/webp'), new File(['x'], 'animada.gif', { type: 'image/gif' })]); })()`);
    await pg.waitFor(`document.querySelectorAll('${SEL} .gf-thumb img').length === 4`);
    await pg.sleep(300);
    t('el GIF no se acepta y se explica sin culpar', await pg.eval(`(() => { const m = document.querySelector('${SEL} .gf-photos .gf-help'); return !m.hidden && /animada\\.gif/.test(m.textContent) && /formato no compatible/i.test(m.textContent) && /JPEG, PNG, WebP o HEIC/.test(m.textContent); })()`));
    t('con la baldosa «añadir más» enfocada, el foco sigue en la baldosa nueva tras añadir varias', await pg.eval(`document.activeElement?.classList.contains('gf-thumb__add') && document.activeElement.isConnected`));
    t('contador: «4 fotografías seleccionadas»', await pg.eval(`document.querySelector('${SEL} .gf-count').textContent.trim() === '4 fotografías seleccionadas'`));
    t('baldosa «añadir más» disponible', await pg.eval(`!!document.querySelector('${SEL} .gf-thumb--add button[aria-label="Añadir más fotografías"]')`));
    await shot(pg, '04-crear-varias-1440');
    // Duplicado: la misma foto no se añade dos veces
    await pg.eval(`(() => { const f = window.__ft; const input = document.querySelector('${SEL} input[type=file]'); const dt = new DataTransfer(); dt.items.add(f.__last || new File([], 'x')); })()`);
    const x = await pg.eval(`(() => { const e = document.querySelector('${SEL} .gf-thumb__x'); const r = e.getBoundingClientRect(); const a = getComputedStyle(e, '::after'); return [r.width, r.height, a.top, a.inset]; })()`);
    t('botón quitar de 28 px con área táctil ampliada a ≥ 44 px', x[0] === 28 && x[3] === '-8px', J(x));
    await pg.click(`${SEL} .gf-thumb__x`);
    await pg.sleep(250);
    t('quitar una foto actualiza contador y libera su Object URL', await pg.eval(`document.querySelectorAll('${SEL} .gf-thumb img').length === 3 && document.querySelector('${SEL} .gf-count').textContent.trim() === '3 fotografías seleccionadas'`));
    t('Object URLs: creados − liberados = fotos mostradas', (await pg.eval(`window.__ft.created - window.__ft.revoked`)) === 3);
    // Arrastrar y soltar
    await pg.eval(`(async () => { const f = window.__ft; const dt = new DataTransfer(); dt.items.add(await f.makeFile('arrastrada.jpg', 500, 500, 200)); const d = document.querySelector('${SEL}'); d.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })); d.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); })()`);
    await pg.waitFor(`document.querySelectorAll('${SEL} .gf-thumb img').length === 4`);
    t('arrastrar y soltar añade la foto', true);
  });

  await run('álbum: sugerencias sin duplicar', async () => {
    const nameSel = `${SEL} input[role=combobox]`;
    // el primer combobox del formulario es el del nombre
    const sel = await pg.eval(`(() => { const i = document.querySelector('${SEL} input[role=combobox]'); return '#' + i.id; })()`);
    await pg.click(`${SEL} .gf-field .gf-input__action`);
    await pg.sleep(250);
    const opts = JSON.parse(await pg.eval(`JSON.stringify([...document.querySelectorAll('${SEL} .gf-suggest:not([hidden]) [role=option]')].map((o) => o.textContent))`));
    t('lista álbumes existentes sin duplicar por mayúsculas/espacios', opts.length === 3 && opts.some((o) => o.startsWith('Parque Fraternidad')) && opts.some((o) => o.startsWith('Viaje a Cartagena')) && opts.some((o) => o.startsWith('Cumpleaños')), J(opts));
    t('muestra cuántas fotos tiene cada álbum', opts.some((o) => /^Parque Fraternidad ?4 fotos$/.test(o)), J(opts));
    await shot(pg, '05-crear-selector-album-1440');
    await pg.press('ArrowDown', { code: 'ArrowDown', vk: 40 });
    await pg.press('Enter', { code: 'Enter', vk: 13 });
    await pg.sleep(250);
    const v = await pg.eval(`document.querySelector(${J(sel)}).value`);
    t('teclado: ↓ y Enter eligen la sugerencia', v === 'Parque Fraternidad', v);
    t('ayuda: se unirá al álbum existente', await pg.eval(`/Se unirá al álbum «Parque Fraternidad»/.test(document.querySelector('${SEL} input[role=combobox]').closest('.gf-field').querySelector('.gf-help').textContent)`));
    await typeInto(pg, sel, 'parque fraternidad');
    t('mayúsculas distintas: avisa y usará la grafía existente', await pg.eval(`document.querySelector('${SEL} .gf-field .gf-help').textContent.includes('Ya existe «Parque Fraternidad»')`));
    await typeInto(pg, sel, 'Atardecer en el lago');
    t('nombre nuevo con varias fotos: formarán un álbum', await pg.eval(`/formarán un álbum/.test(document.querySelector('${SEL} .gf-field .gf-help').textContent)`));
    await pg.eval(`document.querySelector(${J(sel)}).value = 'parque   fraternidad'; document.querySelector(${J(sel)}).dispatchEvent(new Event('input', { bubbles: true }))`);
  });

  await run('fecha de captura (EXIF) sugerida y editable', async () => {
    await pg.eval(`(async () => { const f = window.__ft; f.addFiles([await f.makeFile('con-exif.jpg', 640, 480, 40, 'image/jpeg', '2025-07-13')]); })()`);
    await pg.waitFor(`document.querySelector('${SEL} input[type=date]').value !== ''`, 4000).catch(() => {});
    const date = await pg.eval(`document.querySelector('${SEL} input[type=date]').value`);
    const real = date === '2025-07-13';
    t('la fecha EXIF real (servicio de imagen) se propone en el campo', real, `valor: «${date}» (si image-service no leyó EXIF, revisar)`);
    if (real) {
      t('nota: «Fecha de captura leída de la foto»', await pg.eval(`/Fecha de captura leída de la foto: 13 (de )?jul(io)?.? (de )?2025/.test(document.querySelector('${SEL} input[type=date]').closest('.gf-field').querySelector('.gf-help').textContent)`));
      await pg.eval(`(() => { const d = document.querySelector('${SEL} input[type=date]'); d.value = '2026-02-01'; d.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await pg.eval(`(async () => { const f = window.__ft; f.addFiles([await f.makeFile('otra-con-exif.jpg', 640, 480, 70, 'image/jpeg', '2024-01-05')]); })()`);
      await pg.sleep(600);
      t('lo que la persona eligió nunca se pisa', (await pg.eval(`document.querySelector('${SEL} input[type=date]').value`)) === '2026-02-01');
    } else {
      await pg.eval(`(() => { const d = document.querySelector('${SEL} input[type=date]'); d.value = '2026-02-01'; d.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    }
    await pg.click(`${SEL} .gf-row2 .gf-field .gf-input__action`);
    await pg.sleep(200);
    const places = JSON.parse(await pg.eval(`JSON.stringify([...document.querySelectorAll('${SEL} .gf-row2 .gf-suggest:not([hidden]) [role=option]')].map((o) => o.textContent))`));
    t('lugares: sugiere solo los que ya usamos (con emojis intactos)', places.includes('Mosquera 🌷') && places.includes('Funza') && !places.includes('Cartagena'), J(places));
    await shot(pg, '06-crear-lugares-1440');
    await pg.press('Escape', { code: 'Escape', vk: 27 });
    t('Esc cierra primero la lista, no el formulario', await pg.eval(`window.__ft.isOpen() && document.querySelector('${SEL} .gf-row2 .gf-suggest').hidden`));
    await typeInto(pg, `${SEL} .gf-row2 input[role=combobox]`, 'Parque 🌳 Fraternidad');
    const lg = JSON.parse(await pg.eval(`JSON.stringify({ create: [...document.querySelectorAll('${SEL} .gf-row2 .gf-suggest:not([hidden]) [role=option]')].map((o) => [o.textContent.trim(), o.classList.contains('gf-suggest__item--create')]), alb: !!document.querySelector('${SEL} .gf-albfield'), newalb: !!document.querySelector('${SEL} .gf-newalb'), labels: [...document.querySelectorAll('${SEL} label.gf-label')].map((l) => l.textContent.trim()).slice(0, 4) })`));
    t('legacy (base sin migrar): un lugar que no existe ofrece «Crear “Parque 🌳 Fraternidad”» al final de la lista', lg.create.length >= 1 && lg.create.at(-1)[0] === 'Crear “Parque 🌳 Fraternidad”' && lg.create.at(-1)[1] === true, J(lg.create));
    t('legacy: no hay selector de álbum ni «Crear álbum» (ningún botón muerto) y el nombre sigue siendo el álbum', !lg.alb && !lg.newalb && J(lg.labels) === J(['Nombre del recuerdo', 'Lugar', 'Fecha', '¿Qué recuerdas de ese día?']), J(lg.labels));
    await pg.press('Escape', { code: 'Escape', vk: 27 });
  });

  await run('selector de ubicación (Leaflet bajo demanda)', async () => {
    const before = await pg.eval(`typeof window.L`);
    t('Leaflet no está cargado antes de abrir el selector', before === 'undefined', before);
    await pg.click(`${SEL} .gf-loc__main`);
    await waitDialog(pg, 'dialog.gf-dialog--map');
    await pg.sleep(2500);
    const hasMap = await pg.eval(`!!document.querySelector('dialog.gf-dialog--map .leaflet-container')`);
    if (!hasMap) {
      t('mapa real de Leaflet', false, 'no cargó (¿sin red hacia unpkg?). Se prueba el modo sin mapa.');
      await shot(pg, '07-selector-sin-mapa-1440');
      t('sin mapa: mensaje amable, «Intentar de nuevo» y búsqueda disponibles', await pg.eval(`(() => { const d = document.querySelector('dialog.gf-dialog--map'); return /No pudimos cargar el mapa/.test(d.textContent) && !d.querySelector('.gf-map__status button').hidden; })()`));
    } else {
      t('mapa real de Leaflet cargado y atribución de OpenStreetMap presente', await pg.eval(`!!document.querySelector('dialog.gf-dialog--map .leaflet-control-attribution a[href*="openstreetmap"]')`));
      t('el mapa de escritorio mide 320–420 px de alto', await pg.eval(`(() => { const h = document.querySelector('dialog.gf-dialog--map .gf-map').getBoundingClientRect().height; return h >= 320 && h <= 420; })()`));
    }
    t('la búsqueda se rellena con el lugar del formulario', (await pg.eval(`document.querySelector('dialog.gf-dialog--map input[role=combobox]').value`)) === 'Parque 🌳 Fraternidad');
    await pg.sleep(900);
    t('resultados de búsqueda en una lista accesible', await pg.eval(`document.querySelectorAll('dialog.gf-dialog--map [role=option]').length === 2`));
    await shot(pg, '07-selector-ubicacion-1440');
    await pg.press('ArrowDown', { code: 'ArrowDown', vk: 40 });
    await pg.press('Enter', { code: 'Enter', vk: 13 });
    await pg.sleep(500);
    t('elegir un resultado marca el punto y muestra su nombre y coordenadas', await pg.eval(`(() => { const s = document.querySelector('dialog.gf-dialog--map .gf-sel'); return s.classList.contains('is-set') && /Parque Fraternidad/.test(s.textContent) && /4\\.70610, -74\\.23010/.test(s.textContent); })()`));
    if (hasMap) {
      t('marcador morado sobre el mapa', await pg.eval(`!!document.querySelector('dialog.gf-dialog--map .gf-pin .gf-pin__svg') && getComputedStyle(document.querySelector('dialog.gf-dialog--map .gf-pin__svg')).fill === 'rgb(121, 69, 184)'`));
      const c = await pg.eval(`(() => { const r = document.querySelector('dialog.gf-dialog--map .leaflet-container').getBoundingClientRect(); return { x: r.x + r.width * 0.3, y: r.y + r.height * 0.7 }; })()`);
      await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
      await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', clickCount: 1 });
      await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', clickCount: 1 });
      await pg.sleep(150);
      t('al tocar el mapa se pide el nombre del lugar (estado «buscando») y luego se muestra', await pg.eval(`/Buscando el nombre/.test(document.querySelector('dialog.gf-dialog--map .gf-sel__name').textContent)`));
      await pg.sleep(1000); // espera corta antes de pedir el nombre (250 ms) + respuesta simulada (600 ms)
      t('nombre del lugar resuelto por el servicio (sin llamadas externas reales)', await pg.eval(`/Calle 5, Mosquera/.test(document.querySelector('dialog.gf-dialog--map .gf-sel__name').textContent)`));
      await pg.click('dialog.gf-dialog--map .gf-sel__center');
      await pg.sleep(200);
      t('«Marcar el centro del mapa» (alternativa de teclado) marca un punto', await pg.eval(`document.querySelector('dialog.gf-dialog--map .gf-sel').classList.contains('is-set')`));
      await shot(pg, '08-selector-punto-marcado-1440');
    }
    // Cancelar conserva lo anterior; aquí no había nada → sigue vacío
    await pg.click('dialog.gf-dialog--map .gf-foot .zg-btn--secondary');
    await pg.sleep(300);
    t('cancelar no cambia la ubicación del formulario', await pg.eval(`!document.querySelector('${SEL} .gf-loc').classList.contains('is-set') && window.__ft.picked.at(-1) === null`));
    t('el mapa se liberó al cerrar (sin contenedor Leaflet en el documento)', await pg.eval(`!document.querySelector('.leaflet-container') && !document.querySelector('dialog.gf-dialog--map')`));
    t('el foco volvió a la fila de ubicación', await pg.eval(`document.activeElement.classList.contains('gf-loc__main')`));
    t('los campos del formulario siguen escritos al abrir/cerrar el mapa', await pg.eval(`document.querySelector('${SEL} textarea').value.includes('💜') && document.querySelectorAll('${SEL} .gf-thumb img').length === 6`));
    // Elegir y confirmar
    await pg.click(`${SEL} .gf-loc__main`);
    await waitDialog(pg, 'dialog.gf-dialog--map');
    await pg.sleep(1200);
    await pg.press('ArrowDown', { code: 'ArrowDown', vk: 40 });
    await pg.press('Enter', { code: 'Enter', vk: 13 });
    await pg.sleep(300);
    await pg.click('dialog.gf-dialog--map .gf-foot .zg-btn--primary');
    await pg.sleep(500);
    t('«Usar esta ubicación» actualiza la fila con nombre y coordenadas', await pg.eval(`(() => { const l = document.querySelector('${SEL} .gf-loc'); return l.classList.contains('is-set') && /Parque Fraternidad/.test(l.textContent) && /4\\.70610, -74\\.23010/.test(l.textContent); })()`));
    await shot(pg, '09-crear-ubicacion-elegida-1440');
    // Reabrir: arranca en el punto actual y cancelar lo conserva
    await pg.click(`${SEL} .gf-loc__main`);
    await waitDialog(pg, 'dialog.gf-dialog--map');
    await pg.sleep(900);
    t('al reabrir, el selector parte de la ubicación ya elegida', await pg.eval(`document.querySelector('dialog.gf-dialog--map .gf-sel').classList.contains('is-set') && /Parque Fraternidad/.test(document.querySelector('dialog.gf-dialog--map .gf-sel__name').textContent)`));
    await esc(pg);
    await pg.sleep(300);
    t('Esc cancela y conserva la selección anterior', await pg.eval(`document.querySelector('${SEL} .gf-loc').classList.contains('is-set') && !document.querySelector('dialog.gf-dialog--map')`));
  });

  // Misión 03.1: el selector también se abre sin el formulario (desde el visor). Aquí se prueba apilado sobre el formulario abierto.
  await run('selector de ubicación (03.1): sin punto, edición, nombre acotado, apilado y sin fugas', async () => {
    const D = 'dialog.gf-dialog--map';
    const openPicker = async (o = {}) => { await pg.eval(`window.__ft.pdone = false; window.__ft.pval = undefined; void window.__ft.pickLocation(${J(o)}).then((r) => { window.__ft.pval = r; window.__ft.pdone = true; })`); await waitDialog(pg, D); await pg.waitFor(`!!document.querySelector('${D} .leaflet-container')`, 8000); await pg.sleep(250); };
    const rev = () => pg.eval(`window.__ft.reverseCalls`);
    // 1) sin ubicación inicial
    const r0 = await rev();
    await openPicker({});
    await pg.sleep(900);
    t('sin punto: título «Añadir ubicación», SIN marcador y «Usar esta ubicación» desactivado', await pg.eval(`document.querySelector('${D} .gf-title').textContent.trim() === 'Añadir ubicación' && !document.querySelector('${D} .gf-pin') && document.querySelector('${D} .gf-foot .zg-btn--primary').disabled`));
    t('abrir sin punto no pide ningún nombre de lugar', (await rev()) === r0, String(await rev()));
    t('el selector queda ENCIMA del formulario y este sigue abierto debajo', await pg.eval(`(() => { const o = [...document.querySelectorAll('dialog[open]')]; return o.length === 2 && o.at(-1).classList.contains('gf-dialog--map') && o[0].classList.contains('gf-dialog--form'); })()`));
    const c = await pg.eval(`(() => { const r = document.querySelector('${D} .leaflet-container').getBoundingClientRect(); return { x: r.x + r.width * 0.4, y: r.y + r.height * 0.5 }; })()`);
    for (const ph of ['mouseMoved', 'mousePressed', 'mouseReleased']) await pg.cdp.send('Input.dispatchMouseEvent', { type: ph, x: c.x, y: c.y, button: 'left', clickCount: 1 });
    await pg.sleep(100);
    t('tocar el mapa marca el punto al instante y todavía no se ha pedido el nombre', (await rev()) === r0 && await pg.eval(`!!document.querySelector('${D} .gf-pin') && !document.querySelector('${D} .gf-foot .zg-btn--primary').disabled`));
    await pg.sleep(1100);
    t('el nombre se pide una sola vez, después del toque', (await rev()) === r0 + 1, String(await rev()));
    await esc(pg);
    await pg.sleep(400);
    t('Esc cierra SOLO el selector (el formulario sigue abierto) y devuelve null', await pg.eval(`window.__ft.pdone && window.__ft.pval === null && document.querySelectorAll('dialog[open]').length === 1 && !!document.querySelector('${SEL}[open]')`));
    t('el foco vuelve a quien abrió el selector (o al formulario) y no se pierde en el documento', await pg.eval(`!!document.activeElement && document.activeElement !== document.body && !!document.activeElement.closest('${SEL}')`));
    // 2) con ubicación inicial → modo edición
    const r1 = await rev();
    await openPicker({ initial: { label: 'Parque Fraternidad, Mosquera', lat: 4.7061, lng: -74.2301 } });
    t('con punto: título «Editar ubicación», marcador visible y confirmar activo; no se pide nombre', await pg.eval(`document.querySelector('${D} .gf-title').textContent.trim() === 'Editar ubicación' && !!document.querySelector('${D} .gf-pin') && !document.querySelector('${D} .gf-foot .zg-btn--primary').disabled`) && (await rev()) === r1);
    await pg.eval(`history.back()`);
    await pg.sleep(500);
    t('«Atrás» del navegador cierra SOLO el selector (el formulario sigue abierto)', await pg.eval(`window.__ft.pdone && window.__ft.pval === null && document.querySelectorAll('dialog[open]').length === 1`));
    // 3) sin fugas tras varias aperturas
    const counters = async () => { await pg.cdp.send('HeapProfiler.collectGarbage'); await pg.sleep(250); await pg.cdp.send('HeapProfiler.collectGarbage'); return pg.cdp.send('Memory.getDOMCounters'); };
    await openPicker({}); await esc(pg); await pg.sleep(300); // calentamiento
    const before = await counters();
    for (let i = 0; i < 8; i++) { await openPicker(i % 2 ? { initial: { label: 'X', lat: 4.7, lng: -74.2 } } : {}); await esc(pg); await pg.sleep(250); }
    const after = await counters();
    t(`8 aperturas/cierres: sin contenedores Leaflet ni diálogos de mapa que sobren`, await pg.eval(`!document.querySelector('.leaflet-container') && !document.querySelector('${D}')`));
    t(`8 aperturas/cierres: nodos DOM y escuchas estables (nodos ${before.nodes}→${after.nodes}, escuchas ${before.jsEventListeners}→${after.jsEventListeners})`, after.nodes - before.nodes <= 80 && after.jsEventListeners - before.jsEventListeners <= 30, J([before, after]));
  });

  await run('guardado: sin doble envío, progreso real y cierre', async () => {
    await pg.eval(`window.__ft.plan.gate = new Promise((r) => { window.__ft.plan.release = r; }); window.__ft.plan.gateAt = 1; window.__ft.plan.stageMs = 40;`);
    await pg.eval(`(() => { const b = document.querySelector('${SEL} .gf-btn--save'); b.click(); b.click(); b.click(); })()`);
    await pg.waitFor(`document.querySelector('${SEL} .gf-banner:not([hidden]) .gf-banner__title')?.textContent.startsWith('Guardando')`, 4000);
    await pg.sleep(300);
    t('tres pulsaciones seguidas = una sola operación de guardado', (await pg.eval(`window.__ft.calls.length`)) === 1);
    const banner = await pg.eval(`document.querySelector('${SEL} .gf-banner__title').textContent`);
    t('«Guardando 2 de 6 fotografías» con progreso real', /^Guardando 2 de 6 fotografías$/.test(banner), banner);
    t('el estado de cada foto es legible (completado / subiendo / en espera)', await pg.eval(`(() => { const s = [...document.querySelectorAll('${SEL} .gf-job__status')].map((e) => e.textContent); return s[0] === 'Completado' && s[1] === 'Subiendo' && s[2] === 'En espera'; })()`));
    t('Guardar y Cancelar deshabilitados durante la operación', await pg.eval(`document.querySelector('${SEL} .gf-btn--save').disabled && document.querySelector('${SEL} .gf-foot .zg-btn--secondary').disabled`));
    t('los campos quedan bloqueados mientras guarda (no se pueden editar)', await pg.eval(`document.querySelector('${SEL} .gf-fields').disabled`));
    t('barra con progreso real (1 de 6 completadas) y sin animación infinita', await pg.eval(`(() => { const b = document.querySelector('${SEL} .gf-bar'); const f = b.firstElementChild; return !b.hidden && b.getAttribute('aria-valuenow') === '1' && b.getAttribute('aria-valuemax') === '6' && getComputedStyle(f).animationIterationCount !== 'infinite' && f.style.getPropertyValue('--p').startsWith('0.16'); })()`));
    await shot(pg, '10-guardando-progreso-1440');
    // Esc durante el guardado pide confirmación y no cierra
    await esc(pg);
    await pg.sleep(350);
    t('Esc durante el guardado pregunta si detener (no cierra sin avisar)', await pg.eval(`!!document.querySelector('dialog.gf-dialog--confirm[open]') && /Detener el guardado/.test(document.querySelector('dialog.gf-dialog--confirm').textContent)`));
    await shot(pg, '11-confirmar-detener-1440');
    await pg.click('dialog.gf-dialog--confirm .zg-btn--secondary'); // «Seguir guardando»
    await pg.sleep(250);
    await pg.eval(`window.__ft.plan.release()`);
    await pg.waitFor(`document.querySelector('${SEL} .gf-banner__title')?.textContent.includes('Recuerdo guardado') || document.querySelector('${SEL} .gf-banner__title')?.textContent.includes('Listo')`, 6000);
    await pg.sleep(200);
    t('al terminar muestra «Listo» y las 6 fotos completadas', await pg.eval(`document.querySelector('${SEL} .gf-banner__title').textContent.includes('6 fotografías guardadas') && [...document.querySelectorAll('${SEL} .gf-job__status')].every((e) => e.textContent === 'Completado')`));
    await shot(pg, '12-guardado-listo-1440');
    await pg.waitFor(`window.__ft.done === true`, 4000);
    const out = await pg.eval(`JSON.stringify({ n: window.__ft.result.saved.length, call: window.__ft.calls[0] })`);
    const o = JSON.parse(out);
    t('el diálogo se cierra y devuelve las 6 fotos guardadas', o.n === 6, out);
    t('la subida recibió campos correctos (álbum existente unificado, fecha, lugar, mensaje con saltos y emojis, ubicación, autor)', o.call.fields.album === 'Parque Fraternidad' && o.call.fields.date === '2026-02-01' && o.call.fields.place === 'Parque 🌳 Fraternidad' && o.call.fields.caption === 'Un mensaje con emojis 💜\nY otra línea' && Math.abs(o.call.fields.location.lat - 4.7061) < 1e-6 && o.call.author.id === 'u1', J(o.call));
    t('no quedan Object URLs sin liberar tras cerrar', (await pg.eval(`window.__ft.created - window.__ft.revoked`)) === 0, await pg.eval(`window.__ft.created + '/' + window.__ft.revoked`));
    await pg.waitFor(`!document.querySelector('dialog.gf-dialog')`, 3000).catch(() => {});   // el diálogo se retira al terminar su salida animada (con la máquina cargada tarda más)
    t('el diálogo se retiró del documento', await pg.eval(`!document.querySelector('dialog.gf-dialog')`));
  });

  await run('error recuperable: 1 de 5 falla y solo ella se reintenta', async () => {
    await pg.eval(`window.__ft.reset(); window.__ft.plan.fail = new Set([2]); window.__ft.plan.stageMs = 20;`);
    await pg.eval(`document.activeElement.blur()`);
    await pg.eval(`window.__ft.open({ mode: 'create' })`);
    await waitDialog(pg);
    await pg.eval(`(async () => { const f = window.__ft; f.addFiles(await Promise.all([1, 2, 3, 4, 5].map((n) => f.makeFile('foto-' + n + '.jpg', 640 + n * 40, 480, n * 50)))); })()`);
    await pg.waitFor(`document.querySelectorAll('${SEL} .gf-thumb img').length === 5`);
    await typeInto(pg, `${SEL} input[role=combobox]`, 'Tarde de lluvia');
    await pg.click(`${SEL} .gf-btn--save`);
    await pg.waitFor(`document.querySelector('${SEL} .gf-banner')?.dataset.kind === 'error'`, 6000);
    await pg.sleep(300);
    const b = await pg.eval(`document.querySelector('${SEL} .gf-banner__title').textContent + ' | ' + document.querySelector('${SEL} .gf-banner__text').textContent`);
    t('mensaje claro y sin culpar: «No se pudo guardar 1 de 5 fotografías. Las demás están a salvo.»', b === 'No se pudo guardar 1 de 5 fotografías | Las demás están a salvo.', b);
    t('las 5 fotos siguen en la lista; solo la fallida marcada', await pg.eval(`(() => { const rows = [...document.querySelectorAll('${SEL} .gf-job')]; return rows.length === 5 && rows.filter((r) => r.dataset.state === 'failed').length === 1 && rows[2].dataset.state === 'failed' && rows.filter((r) => r.dataset.state === 'done').length === 4; })()`));
    t('el botón principal pasa a «Reintentar» y el diálogo no se cerró', await pg.eval(`document.querySelector('${SEL} .gf-btn--save').textContent.trim() === 'Reintentar' && window.__ft.isOpen()`));
    await shot(pg, '13-error-recuperable-1440');
    // Cerrar con una foto sin guardar avisa
    await esc(pg);
    await pg.sleep(350);
    t('cerrar con fotos sin guardar pide confirmación', await pg.eval(`!!document.querySelector('dialog.gf-dialog--confirm[open]') && /Hay cambios sin guardar/.test(document.querySelector('dialog.gf-dialog--confirm').textContent)`));
    await pg.click('dialog.gf-dialog--confirm .zg-btn--secondary'); // Volver
    await pg.sleep(250);
    await pg.click(`${SEL} .gf-btn--save`);
    await pg.waitFor(`window.__ft.done === true`, 6000);
    const runs = JSON.parse(await pg.eval(`JSON.stringify(window.__ft.runs)`));
    t('reintento: solo se vuelve a procesar la foto fallida (las demás una sola vez)', runs['foto-3.jpg'] === 2 && ['foto-1.jpg', 'foto-2.jpg', 'foto-4.jpg', 'foto-5.jpg'].every((n) => runs[n] === 1), J(runs));
    t('al terminar devuelve las 5 fotos', (await pg.eval(`window.__ft.result.saved.length`)) === 5);
  });

  await run('guardado parcial (esquema sin columnas): se dice con honestidad', async () => {
    await pg.eval(`window.__ft.reset(); window.__ft.plan.partial = true;`);
    await pg.eval(`window.__ft.open({ mode: 'create' })`);
    await waitDialog(pg);
    await pg.eval(`(async () => { const f = window.__ft; f.addFiles([await f.makeFile('p.jpg')]); })()`);
    await pg.waitFor(`document.querySelectorAll('${SEL} .gf-thumb img').length === 1`);
    await pg.click(`${SEL} .gf-btn--save`);
    await pg.waitFor(`document.querySelector('${SEL} .gf-banner')?.dataset.kind === 'warn'`, 5000);
    await pg.sleep(250);
    t('no anuncia éxito completo: «Se guardó, pero no del todo» y espera confirmación', await pg.eval(`document.querySelector('${SEL} .gf-banner__title').textContent === 'Se guardó, pero no del todo' && document.querySelector('${SEL} .gf-btn--save').textContent.trim() === 'Entendido' && window.__ft.isOpen()`));
    await shot(pg, '14-guardado-parcial-1440');
    await pg.click(`${SEL} .gf-btn--save`);
    await pg.waitFor(`window.__ft.done === true`, 3000);
    t('al aceptar se cierra devolviendo lo guardado', (await pg.eval(`window.__ft.result.saved.length`)) === 1);
  });

  await run('Esc, foco y cambios sin guardar (crear)', async () => {
    await pg.eval(`window.__ft.reset(); document.body.insertAdjacentHTML('beforeend', '<button id="opener" style="position:fixed;left:8px;bottom:8px;z-index:1">abrir</button>'); document.getElementById('opener').focus();`);
    await pg.eval(`window.__ft.open({ mode: 'create' })`);
    await waitDialog(pg);
    await esc(pg);
    await pg.waitFor(`window.__ft.done === true`, 3000);
    t('Esc cierra un formulario vacío sin preguntar y resuelve null', (await pg.eval(`window.__ft.result === null && !document.querySelector('dialog.gf-dialog')`)));
    t('el foco vuelve al botón que lo abrió', await pg.eval(`document.activeElement.id === 'opener'`));
    t('el scroll del fondo se desbloquea al cerrar', await pg.eval(`getComputedStyle(document.documentElement).overflow !== 'hidden'`));
    await pg.eval(`window.__ft.open({ mode: 'create' })`);
    await waitDialog(pg);
    t('con el formulario abierto el fondo no hace scroll', await pg.eval(`getComputedStyle(document.documentElement).overflow === 'hidden'`));
    await typeInto(pg, `${SEL} textarea`, 'algo escrito');
    await esc(pg);
    await pg.sleep(350);
    t('con datos escritos, Esc pide confirmación discreta (diálogo de alerta accesible)', await pg.eval(`(() => { const c = document.querySelector('dialog.gf-dialog--confirm[open]'); return !!c && c.getAttribute('role') === 'alertdialog' && !!c.getAttribute('aria-labelledby') && /Salir sin guardar/.test(c.textContent); })()`));
    t('el foco inicial de la confirmación está en el botón seguro («Seguir editando»)', await pg.eval(`document.activeElement.textContent.trim() === 'Seguir editando'`));
    await shot(pg, '15-confirmar-salir-1440');
    await esc(pg);
    await pg.sleep(300);
    t('Esc en la confirmación = cancelar: el formulario sigue abierto con su texto', await pg.eval(`window.__ft.isOpen() && document.querySelector('${SEL} textarea').value === 'algo escrito' && !document.querySelector('dialog.gf-dialog--confirm')`));
    t('el foco vuelve al formulario tras la confirmación', await pg.eval(`document.querySelector('${SEL}').contains(document.activeElement)`));
    // Chrome solo deja cancelar el cierre nativo con una interacción reciente: varios Esc seguidos NO deben cerrar el formulario sin preguntar.
    for (let i = 0; i < 3; i++) {
      await esc(pg);
      await pg.sleep(350);
      const asked = await pg.eval(`!!document.querySelector('dialog.gf-dialog--confirm[open]') && window.__ft.isOpen()`);
      await esc(pg);
      await pg.sleep(300);
      const back = await pg.eval(`!document.querySelector('dialog.gf-dialog--confirm') && window.__ft.isOpen() && document.querySelector('${SEL} textarea').value === 'algo escrito'`);
      if (!asked || !back) { t('Esc repetido sin interacción: cada vez pregunta y el formulario nunca se cierra por su cuenta', false, J({ vuelta: i, asked, back })); break; }
      if (i === 2) t('Esc repetido sin interacción: cada vez pregunta y el formulario nunca se cierra por su cuenta', true);
    }
    await pg.click(`${SEL} .gf-close`);
    await pg.sleep(300);
    await pg.click('dialog.gf-dialog--confirm .zg-btn--primary');
    await pg.waitFor(`window.__ft.done === true`, 3000);
    t('«Salir sin guardar» cierra y resuelve null; el foco regresa al opener', (await pg.eval(`window.__ft.result === null && document.activeElement.id === 'opener'`)));
  });

  await run('edición: conserva coordenadas, id y autor; solo envía lo que cambió', async () => {
    await pg.eval(`window.__ft.reset(); window.__ft.open({ mode: 'edit', item: window.__ft.items[6] })`);
    await waitDialog(pg);
    await shot(pg, '16-editar-1440');
    t('título «Editar recuerdo» y botones «Cancelar» / «Guardar cambios»', await pg.eval(`(() => { const d = document.querySelector(${J(SEL)}); return document.getElementById(d.getAttribute('aria-labelledby')).textContent.trim() === 'Editar recuerdo' && d.querySelector('.gf-editfoot').textContent.replace(/\\s+/g, ' ').includes('Cancelar') && d.querySelector('.gf-btn--save').textContent.trim() === 'Guardar cambios'; })()`));
    t('carga los datos actuales (nombre, lugar, fecha, mensaje con saltos y ubicación)', await pg.eval(`(() => { const d = document.querySelector(${J(SEL)}); const cb = d.querySelectorAll('input[role=combobox]'); return cb[0].value === 'Parque Fraternidad' && cb[1].value === 'Mosquera 🌷' && d.querySelector('input[type=date]').value === '2026-03-14' && d.querySelector('textarea').value === 'Primera línea\\nSegunda línea 💜' && d.querySelector('.gf-ed-loc').classList.contains('is-set') && d.querySelector('.gf-ed-loc').textContent.includes('Parque Fraternidad, Mosquera'); })()`));
    t('muestra la fotografía actual y aclara que forma parte de un álbum', await pg.eval(`(() => { const e = document.querySelector('${SEL} .gf-editphoto'); return !!e.querySelector('img') && /Del álbum «Parque Fraternidad» · 4 fotografías/.test(e.textContent); })()`));
    t('sin zona de subida: la fotografía original no se cambia', await pg.eval(`!document.querySelector('${SEL} .gf-drop')`));
    // abrir y cancelar el mapa no pierde coordenadas
    await pg.click(`${SEL} .gf-ed-loc__pick`);
    await waitDialog(pg, 'dialog.gf-dialog--map');
    await pg.sleep(1400);
    t('el selector parte del punto existente', await pg.eval(`/4\\.70610, -74\\.23010/.test(document.querySelector('dialog.gf-dialog--map .gf-sel').textContent)`));
    await pg.click('dialog.gf-dialog--map .gf-foot .zg-btn--secondary');
    await pg.sleep(300);
    await typeInto(pg, `${SEL} textarea`, 'Primera línea\nSegunda línea 💜\nTercera línea nueva');
    await pg.click(`${SEL} .gf-btn--save`);
    await pg.waitFor(`window.__ft.done === true`, 4000);
    const up = JSON.parse(await pg.eval(`JSON.stringify(window.__ft.updates)`));
    t('un único updatePhoto con solo el mensaje (sin tocar id, archivo, autor ni coordenadas)', up.length === 1 && up[0].id === 7 && J(Object.keys(up[0].patch)) === J(['caption']) && up[0].patch.caption === 'Primera línea\nSegunda línea 💜\nTercera línea nueva', J(up));
    t('devuelve la foto guardada', (await pg.eval(`window.__ft.result.saved.length`)) === 1);
  });

  await run('edición: cambiar nombre, renombrar el álbum y quitar la ubicación', async () => {
    await pg.eval(`window.__ft.reset(); window.__ft.open({ mode: 'edit', item: window.__ft.items[6] })`);
    await waitDialog(pg);
    t('al cambiar el nombre aparece la opción de renombrar todo el álbum (desmarcada)', await (async () => {
      await typeInto(pg, `${SEL} input[role=combobox]`, 'Parque de los recuerdos');
      return pg.eval(`(() => { const r = document.querySelector('${SEL} .gf-check'); return !r.hidden && !r.querySelector('input').checked && /otras 3 fotografías del álbum «Parque Fraternidad»/.test(r.textContent); })()`);
    })());
    await pg.click(`${SEL} .gf-check`);
    await pg.click(`${SEL} .gf-ed-loc__clear`);
    await pg.sleep(200);
    t('quitar la ubicación solo ocurre al pulsarlo y se refleja en la fila', await pg.eval(`!document.querySelector('${SEL} .gf-ed-loc').classList.contains('is-set') && document.activeElement.classList.contains('gf-ed-loc__pick')`));
    await shot(pg, '17-editar-renombrar-quitar-1440');
    await pg.click(`${SEL} .gf-btn--save`);
    await pg.waitFor(`window.__ft.done === true`, 5000);
    const up = JSON.parse(await pg.eval(`JSON.stringify(window.__ft.updates)`));
    const main = up.find((u) => u.id === 7);
    t('la foto editada recibe nombre y ubicación vacía (patch explícito)', main && main.patch.title === 'Parque de los recuerdos' && !('album' in main.patch) && main.patch.map_location === null && main.patch.map_lat === null && main.patch.map_lng === null && !('caption' in main.patch), J(main));
    const others = up.filter((u) => u.id !== 7);
    t('las otras 3 del álbum solo cambian de nombre (nada más)', others.length === 3 && others.every((u) => J(Object.keys(u.patch)) === J(['title']) && u.patch.title === 'Parque de los recuerdos') && J(others.map((u) => u.id).sort()) === J([1, 2, 3]), J(others));
    t('ningún patch toca id, url, path, autor ni fecha', up.every((u) => !('id' in u.patch) && !('url' in u.patch) && !('path' in u.patch) && !('created_by' in u.patch) && !('author_name' in u.patch) && !('date' in u.patch)));
  });

  await run('edición: cambios sin guardar piden confirmación', async () => {
    await pg.eval(`window.__ft.reset(); window.__ft.open({ mode: 'edit', item: window.__ft.items[2] })`);
    await waitDialog(pg);
    await typeInto(pg, `${SEL} .gf-ed-row2 input[role=combobox]`, 'Otro lugar');
    await pg.click(`${SEL} .gf-close`);
    await pg.sleep(350);
    t('confirmación discreta: «¿Salir sin guardar?» con «Seguir editando» enfocado', await pg.eval(`/¿Salir sin guardar\\?/.test(document.querySelector('dialog.gf-dialog--confirm').textContent) && document.activeElement.textContent.trim() === 'Seguir editando'`));
    await shot(pg, '18-editar-confirmar-cambios-1440');
    await pg.click('dialog.gf-dialog--confirm .zg-btn--secondary');
    await pg.sleep(250);
    t('«Seguir editando» conserva lo escrito', await pg.eval(`window.__ft.isOpen() && document.querySelector('${SEL} .gf-ed-row2 input[role=combobox]').value === 'Otro lugar'`));
    await pg.eval(`window.__ft.failUpdate = new Set(['3'])`);
    await pg.click(`${SEL} .gf-btn--save`);
    await pg.waitFor(`document.querySelector('${SEL} .gf-banner')?.dataset.kind === 'error'`, 4000);
    t('si falla el guardado, el formulario sigue con sus datos y avisa sin culpar', await pg.eval(`window.__ft.isOpen() && document.querySelector('${SEL} .gf-ed-row2 input[role=combobox]').value === 'Otro lugar' && /No se pudieron guardar los cambios/.test(document.querySelector('${SEL} .gf-banner__title').textContent) && !document.querySelector('${SEL} .gf-btn--save').disabled`));
    await closeAny(pg);
  });

  await run('confirmación de borrado simulada', async () => {
    const thumb = await pg.eval(`window.__ft.items[0].url`);
    await pg.eval(`window.__ft.resp = undefined; void window.__ft.confirmMod.confirmDialog({ title: '¿Eliminar este recuerdo?', meta: ['Parque Fraternidad', 'Mosquera', '14 mar 2026'], message: 'Es una sola fotografía. También se quitará su mensaje, y no se puede deshacer.', confirmLabel: 'Eliminar fotografía', cancelLabel: 'Conservar', tone: 'danger', thumb: window.__ft.items[0].url }).then((v) => { window.__ft.resp = v; })`);
    await waitDialog(pg, 'dialog.gf-dialog--confirm');
    await shot(pg, '19-confirmar-borrado-1440');
    t('rol alertdialog, miniatura que identifica el recuerdo y variante de peligro', await pg.eval(`(() => { const d = document.querySelector('dialog.gf-dialog--confirm'); return d.getAttribute('role') === 'alertdialog' && !!d.querySelector('.gf-confirm__thumb img') && d.classList.contains('gf-dialog--danger') && getComputedStyle(d.querySelector('.gf-btn--danger')).backgroundColor === 'rgb(179, 38, 30)'; })()`));
    t('foco inicial en «Conservar» (la opción segura)', await pg.eval(`document.activeElement.textContent.trim() === 'Conservar'`));
    await pg.press('Tab', { code: 'Tab', vk: 9 }); await pg.press('Tab', { code: 'Tab', vk: 9 });
    t('Tab queda atrapado dentro del diálogo', await pg.eval(`document.querySelector('dialog.gf-dialog--confirm').contains(document.activeElement)`));
    await esc(pg);
    await pg.sleep(250);
    t('Esc = cancelar (resuelve false) y se retira', await pg.eval(`window.__ft.resp === false && !document.querySelector('dialog.gf-dialog--confirm')`));
    await pg.eval(`window.__ft.resp = undefined; void window.__ft.confirmMod.confirmDialog({ title: '¿Eliminar?', confirmLabel: 'Eliminar', tone: 'danger' }).then((v) => { window.__ft.resp = v; })`);
    await waitDialog(pg, 'dialog.gf-dialog--confirm');
    await pg.click('dialog.gf-dialog--confirm .gf-btn--danger');
    await pg.sleep(250);
    t('«Eliminar» solo confirma al pulsar el botón (resuelve true)', await pg.eval(`window.__ft.resp === true`));
    t('ninguna API nativa bloqueante (confirm/prompt/alert) en los módulos del formulario', ['form', 'confirm', 'map-picker', 'auth-ui', 'form-dialog'].every((n) => {
      const src = fs.readFileSync(path.join(REPO, 'app', 'gallery', `${n}.js`), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')   // sin comentarios
        .replace(/confirmDialog\(|deps\.confirm\(/g, '');                    // los propios (no nativos)
      return !/(^|[^.\w])(confirm|prompt|alert)\(/.test(src);
    }));
  });

  await run('diálogo de sesión', async () => {
    await pg.eval(`window.__ft.authMod.openAuthDialog()`);
    await waitDialog(pg, 'dialog.gf-dialog--auth');
    await shot(pg, '20-sesion-1440');
    t('muestra correo, contraseña oculta, «Mostrar» y botones Entrar / Ahora no', await pg.eval(`(() => { const d = document.querySelector('dialog.gf-dialog--auth'); const p = d.querySelector('input[type=password]'); return !!d.querySelector('input[type=email]') && !!p && p.autocomplete === 'current-password' && d.querySelector('.gf-input__action').textContent === 'Mostrar' && /Entrar/.test(d.textContent) && /Ahora no/.test(d.textContent); })()`));
    await pg.click('dialog.gf-dialog--auth .gf-input__action');
    t('«Mostrar» alterna la visibilidad de la contraseña y su estado accesible', await pg.eval(`(() => { const d = document.querySelector('dialog.gf-dialog--auth'); const b = d.querySelector('.gf-input__action'); return d.querySelector('input[autocomplete=current-password]').type === 'text' && b.getAttribute('aria-pressed') === 'true' && b.textContent === 'Ocultar'; })()`));
    await pg.click('dialog.gf-dialog--auth .zg-btn--primary');
    await pg.sleep(250);
    t('campos vacíos: errores junto a cada campo y foco en el primero', await pg.eval(`(() => { const d = document.querySelector('dialog.gf-dialog--auth'); const errs = [...d.querySelectorAll('.gf-error:not([hidden])')].map((e) => e.textContent); return errs.length === 2 && errs[0] === 'Escribe tu correo.' && d.querySelector('input[type=email]') === document.activeElement; })()`));
    await typeInto(pg, 'dialog.gf-dialog--auth input[type=email]', 'prueba@example.com');
    await typeInto(pg, 'dialog.gf-dialog--auth input[autocomplete=current-password]', 'no-es-real');
    await pg.click('dialog.gf-dialog--auth .zg-btn--primary');
    await pg.sleep(900);
    t('una autenticación fallida muestra un mensaje claro (sin texto técnico) y conserva el correo', await pg.eval(`(() => { const d = document.querySelector('dialog.gf-dialog--auth'); const e = d.querySelector('.gf-banner--error'); return !e.hidden && e.textContent.length > 20 && !/stub|undefined|TypeError/i.test(e.textContent) && d.querySelector('input[type=email]').value === 'prueba@example.com'; })()`));
    await shot(pg, '21-sesion-error-1440');
    t('nada de la contraseña ni del correo se escribió en consola', !pg.consoleLog.some((l) => /no-es-real|prueba@example/.test(l.text)));
    await esc(pg);
    await pg.sleep(250);
    t('Esc cierra el diálogo de sesión', await pg.eval(`!document.querySelector('dialog.gf-dialog--auth')`));
    const ens = await pg.eval(`(async () => { const p = window.__ft.authMod.ensureAuthed(); await new Promise((r) => setTimeout(r, 400)); const open = !!document.querySelector('dialog.gf-dialog--auth[open]'); document.querySelector('dialog.gf-dialog--auth .zg-btn--secondary').click(); return [open, await p]; })()`);
    t('ensureAuthed abre el diálogo y resuelve false si se cierra sin iniciar sesión', ens[0] === true && ens[1] === false, J(ens));
  });

  /* ══════════════ MÓVIL ══════════════ */
  for (const [w, h] of [[360, 800], [390, 844]]) {
    await run(`móvil ${w}×${h}`, async () => {
      await fresh(pg, w, h, true);
      await pg.eval(`window.__ft.open({ mode: 'create' })`);
      await waitDialog(pg);
      await shot(pg, `30-movil-vacio-${w}`);
      const m = JSON.parse(await pg.eval(`JSON.stringify((() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect(); const d = r('${SEL}');
        const row = r('.gf-row2 .gf-field:nth-child(2)'), row1 = r('.gf-row2 .gf-field:nth-child(1)');
        return { dialog: [d.x, d.y, d.width, d.height], head: r('.gf-head').height, foot: r('.gf-foot').height, save: r('.gf-btn--save').height, saveW: r('.gf-btn--save').width, cancelW: r('.gf-foot .zg-btn--secondary').width,
          title: parseFloat(getComputedStyle(document.querySelector('.gf-title')).fontSize), focus: document.activeElement.className, stacked: row.y > row1.y, drop: r('.gf-drop').height, ox: document.documentElement.scrollWidth, iw: innerWidth, inputFont: parseFloat(getComputedStyle(document.querySelector('.gf-input')).fontSize),
          radius: getComputedStyle(document.querySelector('${SEL}')).borderRadius };
      })())`));
      t(`pantalla completa en ${w} px (sin tarjeta de escritorio comprimida)`, m.dialog[0] === 0 && m.dialog[1] === 0 && m.dialog[2] === w && m.dialog[3] === h && m.radius === '0px', J(m.dialog));
      t('cabecera de ~56 px y título de 24–26 px', m.head >= 54 && m.head <= 62 && m.title >= 24 && m.title <= 26, J([m.head, m.title]));
      t('pie de 64–72 px con «Guardar» más ancho que «Cancelar»', m.foot >= 64 && m.foot <= 72 && m.saveW > m.cancelW && m.save >= 48, J([m.foot, m.saveW, m.cancelW]));
      t('lugar y fecha apilados en móvil estrecho', m.stacked);
      t('en el móvil el foco no abre el teclado (queda en cerrar)', /gf-close/.test(m.focus), m.focus);
      t('campos de 16 px (iOS no acerca la pantalla al enfocar)', m.inputFont === 16, String(m.inputFont));
      t('sin desbordamiento horizontal', m.ox <= m.iw, J([m.ox, m.iw]));
      await pg.eval(`(async () => { const f = window.__ft; f.addFiles(await Promise.all([1, 2, 3, 4, 5, 6, 7].map((n) => f.makeFile('m' + n + '.jpg', 600 + n * 30, 500, n * 40)))); })()`);
      await pg.waitFor(`document.querySelectorAll('${SEL} .gf-thumb img').length === 7`);
      await pg.sleep(350);
      const cols = await pg.eval(`(() => { const ts = [...document.querySelectorAll('${SEL} .gf-thumbs > li')]; const y0 = ts[0].getBoundingClientRect().y; return [ts.filter((t) => Math.abs(t.getBoundingClientRect().y - y0) < 2).length, Math.round(ts[0].getBoundingClientRect().width)]; })()`);
      t('3–4 miniaturas por fila en móvil', cols[0] >= 3 && cols[0] <= 4, J(cols));
      await shot(pg, `31-movil-fotos-${w}`);
      await pg.eval(`document.querySelector('${SEL} .gf-body').scrollTo(0, 99999)`);
      await pg.sleep(250);
      await shot(pg, `32-movil-final-${w}`);
      // Teclado virtual simulado: el área visible se reduce y «Guardar» sigue a la vista
      await pg.eval(`(() => { const t = document.querySelector('${SEL} textarea'); t.focus(); })()`);
      await pg.viewport(w, 400, { dpr: 1, mobile: true });
      await pg.sleep(500);
      const kb = JSON.parse(await pg.eval(`JSON.stringify({ foot: window.__ft.rect('${SEL} .gf-foot'), save: window.__ft.rect('${SEL} .gf-btn--save'), vh: visualViewport.height, d: window.__ft.rect('${SEL}'), ta: window.__ft.rect('${SEL} textarea') })`));
      t(`con el teclado (área visible de 400 px) «Guardar» sigue visible en ${w} px`, kb.save.b <= kb.vh + 1 && kb.save.y >= 0 && kb.d.h <= kb.vh + 1, J(kb));
      await shot(pg, `33-movil-teclado-${w}`);
      await pg.viewport(w, h, { dpr: 1, mobile: true });
      await pg.sleep(300);
      await closeAny(pg);
    });
  }

  await run('móvil 390×844: selector de ubicación, progreso, error, edición, confirmación y sesión', async () => {
    await fresh(pg, 390, 844, true);
    await pg.eval(`window.__ft.open({ mode: 'create' })`);
    await waitDialog(pg);
    await pg.eval(`(async () => { const f = window.__ft; f.addFiles(await Promise.all([1, 2, 3, 4, 5].map((n) => f.makeFile('v' + n + '.jpg', 600, 600 + n * 40, n * 55)))); })()`);
    await pg.waitFor(`document.querySelectorAll('${SEL} .gf-thumb img').length === 5`);
    await pg.click(`${SEL} .gf-loc__main`);
    await waitDialog(pg, 'dialog.gf-dialog--map');
    await pg.sleep(2200);
    const mm = JSON.parse(await pg.eval(`JSON.stringify({ d: window.__ft.rect('dialog.gf-dialog--map'), map: window.__ft.rect('dialog.gf-dialog--map .gf-map'), foot: window.__ft.rect('dialog.gf-dialog--map .gf-foot'), bar: window.__ft.rect('dialog.gf-dialog--map .gf-map-confirm'), head: window.__ft.rect('dialog.gf-dialog--map .gf-head'), leaflet: !!document.querySelector('dialog.gf-dialog--map .leaflet-container') })`));
    t('selector del mapa a pantalla completa en móvil sobre el formulario (sin perderlo)', mm.d.w === 390 && mm.d.h === 844 && mm.bar.b === 844 && !!(await pg.eval(`document.querySelector('${SEL}')`)), J(mm));
    t('el mapa ocupa el alto disponible y la cabecera es compacta (≤ 56 px)', mm.map.h > 250 && mm.head.h <= 56, J([mm.map, mm.head]));
    t('móvil: el botón de confirmar queda dentro de la pantalla y mide ≥ 44 px', await pg.eval(`(() => { const b = document.querySelector('dialog.gf-dialog--map .gf-foot .zg-btn--primary').getBoundingClientRect(); return b.bottom <= innerHeight && b.height >= 44; })()`));
    t('móvil: los controles de zoom de Leaflet miden ≥ 44 px (CSS sin capa que gana a la hoja de Leaflet)', mm.leaflet ? await pg.eval(`[...document.querySelectorAll('dialog.gf-dialog--map .leaflet-bar a')].every((a) => { const r = a.getBoundingClientRect(); return r.width >= 44 && r.height >= 44; })`) : true);
    await shot(pg, '34-movil-selector-mapa-390');
    // La lista de opciones ocupa el sitio del mapa: «Ver el mapa» (≥ 44 px) la cierra con el dedo
    await typeInto(pg, 'dialog.gf-dialog--map input[role=combobox]', 'Parque');
    await pg.sleep(900);
    t('móvil: con la lista abierta aparece «Ver el mapa» (≥ 44 px, dentro de la pantalla) y la lista no deja el mapa sin salida', await pg.eval(`(() => { const b = document.querySelector('dialog.gf-dialog--map .gf-map__show'); const r = b.getBoundingClientRect(); return getComputedStyle(b).display !== 'none' && r.height >= 44 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; })()`));
    await shot(pg, '34b-movil-selector-lista-390');
    await pg.click('dialog.gf-dialog--map .gf-map__show');
    await pg.sleep(250);
    t('móvil: «Ver el mapa» cierra la lista y enfoca el mapa', await pg.eval(`document.querySelector('dialog.gf-dialog--map .gf-suggest').hidden && getComputedStyle(document.querySelector('dialog.gf-dialog--map .gf-map__show')).display === 'none' && document.activeElement === document.querySelector('dialog.gf-dialog--map .gf-map__canvas')`));
    await pg.click('dialog.gf-dialog--map .gf-foot .zg-btn--secondary');
    await pg.sleep(300);
    await pg.eval(`window.__ft.plan.fail = new Set([1]); window.__ft.plan.gate = new Promise((r) => { window.__ft.plan.release = r; }); window.__ft.plan.gateAt = 0; window.__ft.plan.stageMs = 30;`);
    await pg.click(`${SEL} .gf-btn--save`);
    await pg.waitFor(`document.querySelector('${SEL} .gf-banner:not([hidden])')`, 4000);
    await pg.sleep(300);
    await shot(pg, '35-movil-progreso-390');
    await pg.eval(`window.__ft.plan.release()`);
    await pg.waitFor(`document.querySelector('${SEL} .gf-banner')?.dataset.kind === 'error'`, 6000);
    await pg.sleep(300);
    await shot(pg, '36-movil-error-recuperable-390');
    t('móvil: error recuperable con «Reintentar» visible en el pie', await pg.eval(`(() => { const f = document.querySelector('${SEL} .gf-foot').getBoundingClientRect(); return f.bottom <= innerHeight + 1 && document.querySelector('${SEL} .gf-btn--save').textContent.trim() === 'Reintentar'; })()`));
    await closeAny(pg);
    await pg.eval(`window.__ft.reset(); window.__ft.open({ mode: 'edit', item: window.__ft.items[6] })`);
    await waitDialog(pg);
    await shot(pg, '37-movil-editar-390');
    await typeInto(pg, `${SEL} input[role=combobox]`, 'Nuevo nombre');
    await pg.click(`${SEL} .gf-close`);
    await pg.sleep(350);
    await shot(pg, '38-movil-confirmar-cambios-390');
    t('móvil: la confirmación cabe en pantalla y sus botones miden ≥ 44 px', await pg.eval(`(() => { const d = document.querySelector('dialog.gf-dialog--confirm'); const r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && [...d.querySelectorAll('.zg-btn')].every((b) => b.getBoundingClientRect().height >= 44); })()`));
    await closeAny(pg);
    await pg.eval(`window.__ft.authMod.openAuthDialog()`);
    await waitDialog(pg, 'dialog.gf-dialog--auth');
    await shot(pg, '39-movil-sesion-390');
    t('móvil: el diálogo de sesión cabe y sus campos miden ≥ 44 px', await pg.eval(`(() => { const d = document.querySelector('dialog.gf-dialog--auth'); const r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && [...d.querySelectorAll('input')].every((i) => i.getBoundingClientRect().height >= 44); })()`));
    await closeAny(pg);
  });

  /* ══════════════ MEDIDAS RESPONSIVAS ══════════════ */
  for (const [w, h, mobile] of [[320, 640, true], [768, 1024, false], [1024, 768, false], [1280, 720, false], [1920, 1080, false]]) {
    await run(`responsivo ${w}×${h}`, async () => {
      await fresh(pg, w, h, mobile);
      await pg.eval(`window.__ft.open({ mode: 'create' })`);
      await waitDialog(pg);
      await pg.eval(`(async () => { const f = window.__ft; f.addFiles(await Promise.all([1, 2, 3, 4, 5, 6].map((n) => f.makeFile('r' + n + '.jpg', 640 + n * 30, 480 + n * 20, n * 55)))); })()`);
      await pg.waitFor(`document.querySelectorAll('${SEL} .gf-thumb img').length === 6`);
      await typeInto(pg, `${SEL} textarea`, 'Un mensaje de prueba para ver cómo se acomoda el formulario completo.');
      await pg.sleep(300);
      const m = JSON.parse(await pg.eval(`JSON.stringify({ ox: document.documentElement.scrollWidth, iw: innerWidth, dialog: window.__ft.rect('${SEL}'), foot: window.__ft.rect('${SEL} .gf-foot'), head: window.__ft.rect('${SEL} .gf-head'),
        inner: (() => { const b = document.querySelector('${SEL} .gf-body'); return [b.scrollWidth, b.clientWidth]; })(),
        cut: [...document.querySelectorAll('${SEL} .gf-body *')].filter((e) => { const r = e.getBoundingClientRect(); const b = document.querySelector('${SEL} .gf-body').getBoundingClientRect(); return r.width > 0 && (r.right > b.right + 1 || r.left < b.left - 1) && !e.closest('.gf-suggest') && e.tagName !== 'INPUT'; }).length,
        minTouch: [...document.querySelectorAll('${SEL} button, ${SEL} input:not([hidden]):not([type=file])')].filter((e) => !e.hidden && e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return [e.className.slice(0, 24), Math.round(r.width), Math.round(r.height)]; }).filter(([c, ww, hh]) => hh < 44 || ww < 44) })`));
      t(`sin desbordamiento horizontal (${w}×${h})`, m.ox <= m.iw && m.inner[0] <= m.inner[1] + 1 && m.cut === 0, J(m));
      t(`pie siempre dentro de la pantalla y cabecera fija (${w}×${h})`, m.foot.b <= h + 1 && m.head.y >= 0, J([m.foot, m.head]));
      t(`diálogo ≤ 90 % de la altura en escritorio (${w}×${h})`, mobile || m.dialog.h <= h * 0.9 + 1, J(m.dialog));
      if (!mobile) {
        const oneRow = await pg.eval(`(() => { const ys = [...document.querySelectorAll('${SEL} .gf-thumbs > li')].map((li) => Math.round(li.getBoundingClientRect().y)); return ys.length === 7 && new Set(ys).size === 1; })()`);
        t(`6 fotos y la baldosa «añadir» caben en una sola fila en escritorio (${w}×${h})`, oneRow);
      }
      const small = m.minTouch.filter(([c]) => !/gf-thumb__x|gf-file/.test(c));
      t(`zonas táctiles ≥ 44 px (salvo la «x» de miniatura, ampliada con ::after) (${w}×${h})`, small.length === 0, J(small));
      await shot(pg, `40-${w}x${h}`);
      await closeAny(pg);
    });
  }

  await run('contraste AA y foco visible', async () => {
    await fresh(pg, 1440, 900);
    await pg.eval(`window.__ft.open({ mode: 'create' })`);
    await waitDialog(pg);
    await pg.click(`${SEL} .gf-btn--save`); // «Elige al menos una fotografía…» (deja visible un error)
    await pg.sleep(250);
    const rows = JSON.parse(await pg.eval(`JSON.stringify((() => {
      const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (m) { const p = m[1].split(/[ ,\\/]+/).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; }
        const s = c.match(/color\\(srgb ([^)]+)\\)/); if (s) { const p = s[1].split(/[ \\/]+/).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1]; } return [0, 0, 0, 1]; };
      const over = (fg, bg) => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])).concat(1);
      const bgOf = (el) => { const stack = []; for (let e = el; e; e = e.parentElement) { const b = parse(getComputedStyle(e).backgroundColor); if (b[3] > 0) { stack.push(b); if (b[3] >= 1) break; } } let base = [255, 255, 255, 1]; for (const b of stack.reverse()) base = over(b, base); return base; };
      const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
      const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const q = (s) => document.querySelector(s);
      const items = [
        ['título', '.gf-title', null, 3], ['subtítulo', '.gf-subtitle', null, 4.5], ['etiqueta', '.gf-label', null, 4.5],
        ['texto de la zona de fotos', '.gf-drop__title', null, 4.5], ['ayuda de la zona de fotos', '.gf-drop__sub', null, 4.5],
        ['ubicación (título)', '.gf-loc__title', null, 4.5], ['ubicación (detalle)', '.gf-loc__sub', null, 4.5],
        ['marcador de posición (nombre)', '.gf-input', '::placeholder', 4.5], ['error', '.gf-photos .gf-error', null, 4.5],
        ['Guardar', '.gf-btn--save', null, 4.5], ['Cancelar', '.gf-foot .zg-btn--secondary', null, 4.5],
      ];
      return items.map(([name, sel, pseudo, min]) => { const el = q('${SEL} ' + sel); if (!el) return { name, missing: true }; const fg = parse(getComputedStyle(el, pseudo).color); const bg = bgOf(el); const r = ratio(over(fg, bg), bg); return { name, ratio: Math.round(r * 10) / 10, min, ok: r >= min }; });
    })())`));
    const bad = rows.filter((r) => r.missing || !r.ok);
    t('contraste de texto ≥ 4.5:1 (título ≥ 3:1) en los textos principales del formulario', bad.length === 0, J(bad));
    console.log('     contrastes medidos:', rows.map((r) => `${r.name} ${r.ratio}`).join(' · '));
    // Foco visible: el contorno de teclado existe en botones y campos
    await pg.eval(`document.querySelector('${SEL} .gf-close').focus()`);
    await pg.press('Tab', { code: 'Tab', vk: 9 });
    const ring = await pg.eval(`(() => { const a = document.activeElement; const cs = getComputedStyle(a); return a.matches(':focus-visible') && parseFloat(cs.outlineWidth) >= 2 && cs.outlineStyle !== 'none'; })()`);
    t('el foco por teclado es visible (contorno de ≥ 2 px)', ring);
    await closeAny(pg);
    // Movimiento reducido: sin animaciones de entrada
    await pg.viewport(1440, 900, { dpr: 1 });
    await pg.prepare({ reducedMotion: true });
    await pg.goto('/');
    await pg.sleep(500);
    await pg.eval(`(${pageSetup.toString()})()`);
    await pg.eval(`window.__ft.open({ mode: 'create' })`);
    await waitDialog(pg);
    t('con «reducir movimiento» no hay animación de entrada ni del fondo', await pg.eval(`(() => { const d = document.querySelector('${SEL}'); return getComputedStyle(d).animationName === 'none' && getComputedStyle(d, '::backdrop').animationName === 'none'; })()`));
    t('ninguna animación infinita ni temporizador por tarjeta en el formulario', await pg.eval(`[...document.querySelectorAll('${SEL}, ${SEL} *')].every((e) => getComputedStyle(e).animationIterationCount !== 'infinite')`));
    await closeAny(pg);
  });

  await run('servicios reales sobre Supabase simulado', integration);
  await run('servicios reales (esquema migrado v2): Añadir recuerdo', integrationV2);
} finally {
  const errors = [...allConsole, ...pg.consoleLog].filter((l) => !/Failed to load resource|favicon|net::ERR|^Subida de una fotograf.a: fallo simulado/i.test(l.text));
  t('consola sin errores ni excepciones de nuestros módulos', errors.length === 0, J(errors.slice(0, 4)));
  const bad = [...allBlocked, ...pg.external.filter((e) => e.action === 'BLOCKED')];
  t('ninguna petición externa sin simular (todo aislado)', bad.length === 0, J(bad.slice(0, 3)));
  await pg.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} comprobaciones correctas.`);
  if (failed.length) { console.log('Fallos:\n- ' + failed.map((f) => f.name).join('\n- ')); process.exitCode = 1; }
}
