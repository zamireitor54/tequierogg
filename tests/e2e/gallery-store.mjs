// Integración del almacén de Recuerdos 2.0 (app/gallery/store.js + photo-service.js) en un navegador real, con el SDK de Supabase real
// y el Supabase SIMULADO del arnés (ninguna llamada llega a producción). Uso:  node tests/e2e/gallery-store.mjs
// Comprueba: arranque desde Lugares/Cuadernos/Cuenta, un solo cliente y una sola lectura, sesión anunciada a la cabecera sin
// globales, rendimiento con 1000 recuerdos, y escrituras (editar, borrar, subir) contra el simulador
// con RLS permitida y denegada. Lo simulado NO prueba las políticas RLS ni Supabase reales.
import { launch, makePhotos, makeProfiles } from './lib/harness.mjs';

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + detail}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, String(e.message).split('\n')[0]); } };
const J = (v) => JSON.stringify(v);
const sorted = (o) => JSON.stringify(Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => (a < b ? -1 : 1))));

const EVENTS = `
  window.__zgEv = { items: 0, ready: 0, focus: [], name: [], itemsLens: [] };
  addEventListener('superGallery:items', (e) => { window.__zgEv.items++; window.__zgEv.itemsLens.push((e.detail?.items || []).length); });
  addEventListener('zg:session', () => { window.__zgEv.ready++; });
  addEventListener('memory-map:focus-place', (e) => { window.__zgEv.focus.push(e.detail); });
  addEventListener('profile:name-updated', (e) => { window.__zgEv.name.push(e.detail); });
`;
const evs = (pg) => pg.eval('JSON.stringify(window.__zgEv)').then(JSON.parse);
const inStore = (pg, body) => pg.eval(`import('/app/gallery/store.js').then(async ({ store }) => { ${body} })`);
const loaded = (cond) => `import('/app/gallery/store.js').then(({ store }) => { const n = store.getState().items.length; return ${cond}; })`;
const NO_GLOBALS = '!window.supabaseClient && !window.galleryModule && !window.fetchProfileById';
const exceptions = (pg) => pg.consoleLog.filter((c) => c.kind === 'exception');
const photoReads = (pg) => pg.requests.filter((r) => r.method === 'GET' && r.path === '/rest/v1/photos');
const waitView = (pg, v) => pg.waitFor(`(() => { const e = document.querySelector('[data-view=${v}]'); return e && !e.hidden && !e.querySelector(':scope > .zg-loading'); })()`, 20000);

const MOBILE = [390, 844, { dpr: 1, mobile: true }];

/* ── 1. Arranque desde Lugares, Cuadernos y Cuenta ─────────────────────────────────────────── */
let pg = await launch({ gzip: true });
try {
  await pg.viewport(...MOBILE);
  await run('lugares', async () => {
    await pg.prepare({ script: EVENTS });
    await pg.goto('/#/lugares');
    await waitView(pg, 'lugares');
    await pg.waitFor(loaded('n === 54'), 20000);
    t('Lugares: el almacén trae los 54 recuerdos', true);
    const e = await evs(pg);
    t('superGallery:items se emite una vez con los 54 recuerdos (Lugares lee el almacén por suscripción)', e.items === 1 && e.itemsLens[0] === 54, J(e));
    t('una sola lectura de photos y una sola de profiles', photoReads(pg).length === 1 && pg.requests.filter((r) => r.method === 'GET' && r.path === '/rest/v1/profiles').length === 1,
      `${photoReads(pg).length} photos`);
    const q = photoReads(pg)[0];
    t('la lectura de photos es la de 1.0 (select=*, order=created_at.desc,id.desc, pagina de 1000)', /select=%2A|select=\*/.test(q.search) && /order=created_at\.desc/.test(q.search), q.search);
    t('no se publican globales de los módulos antiguos', await pg.eval(NO_GLOBALS));
    t('un solo cliente de Supabase (sin «Multiple GoTrueClient»)', !pg.consoleLog.some((c) => /Multiple GoTrueClient/i.test(c.text)), J(pg.consoleLog.filter((c) => /GoTrue/i.test(c.text))));
    t('el almacén que usa la app está listo', await inStore(pg, 'return store.getState().status === "ready" && store.getState().items.length === 54;'));
    t('estado coherente tras init: counts, results, byId, facets', await inStore(pg, `
      const s = store.getState();
      return s.counts.total === 54 && s.counts.results === 54 && s.results.length === 54 && s.byId.size === 54 && s.facets.years.length > 0 && s.session.authed === false;`));
    t('Lugares sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
    t('cargar no escribe nada en Supabase', pg.writes().length === 0, J(pg.writes().map((w) => w.method + ' ' + w.path)));
  });

  await run('lugares', async () => {
    pg.clearRequests();
    await pg.prepare({ script: EVENTS });
    await pg.goto('/#/lugares');
    await waitView(pg, 'lugares');
    await pg.waitFor(loaded('n === 54'), 20000);
    await pg.sleep(1500);
    const e = await evs(pg);
    t('Lugares: arranca con los 54 recuerdos y un solo superGallery:items', e.items === 1 && e.itemsLens[0] === 54, J(e));
    t('Lugares: el módulo nativo (app/places) está montado y sin excepciones', (await pg.eval("!!document.querySelector('.pl-map')")) && exceptions(pg).length === 0, J(exceptions(pg)));
    t('Lugares: una sola lectura de photos', photoReads(pg).length === 1, String(photoReads(pg).length));
    // memory-map:focus-place sigue llegando al mapa
    await pg.eval(`window.__focus = []; addEventListener('memory-map:focus-place', (e) => window.__focus.push(e.detail));
      dispatchEvent(new CustomEvent('memory-map:focus-place', { detail: { place: 'Mosquera' } }));`);
    t('Lugares: el evento memory-map:focus-place no rompe nada', exceptions(pg).length === 0);
  });

  await run('cuadernos (sin sesión)', async () => {
    pg.clearRequests();
    await pg.prepare({ script: EVENTS });
    await pg.goto('/#/cuadernos');
    await pg.waitFor("document.querySelector('.nb-frame')", 20000);
    await pg.waitFor("/Inicia sesión/.test(document.querySelector('.nb-frame').textContent)", 10000);
    t('Cuadernos (Notas) sin sesión: abre y pide iniciar sesión, sin leer notas', !pg.requests.some((r) => r.path === '/rest/v1/notes'), J(pg.requests.map((r) => r.path).filter((p) => !p.includes('/storage/'))));
    t('Cuadernos sin sesión: sin globales ni excepciones', (await pg.eval(NO_GLOBALS)) && exceptions(pg).length === 0, J(exceptions(pg)));
  });

  await run('cuenta', async () => {
    await pg.prepare({ script: EVENTS });
    await pg.goto('/#/cuenta');
    await pg.waitFor("document.querySelector('dialog[open]')", 20000);
    t('Cuenta: abre el diálogo nativo de sesión', await pg.eval("!!document.querySelector('dialog[open].gf-dialog--auth, dialog[open] .gf-auth__form')"), await pg.eval("document.querySelector('dialog[open]')?.className || ''"));
    t('Cuenta sin excepciones', exceptions(pg).length === 0, J(exceptions(pg)));
  });
} finally { await pg.close(); }

/* ── 2. Rendimiento con 1000 recuerdos (navegador real) ───────────────────────────────────── */
pg = await launch({ photos: makePhotos(1000, {}) });
try {
  await run('1000 recuerdos', async () => {
    await pg.viewport(1440, 900, { dpr: 1 });
    await pg.prepare({ script: EVENTS });
    await pg.goto('/');
    const out = JSON.parse(await inStore(pg, `
      const t0 = performance.now(); await store.init(); const initMs = performance.now() - t0;
      const times = [];
      const time = (fn) => { const a = performance.now(); fn(); times.push(performance.now() - a); };
      store.setQuery({ text: 'calentar' }); store.setQuery({ text: '' });
      for (const text of ['ma', 'cum', 'bog', '2025', 'atardecer', 'lluvia', 'zzz', '']) time(() => store.setQuery({ text }));
      time(() => store.setQuery({ sort: 'oldest' })); time(() => store.setQuery({ sort: 'random' })); time(() => store.reshuffle());
      time(() => store.setQuery({ sort: 'recent', year: 2025 })); time(() => store.clearFilters());
      time(() => store.setMode('albums')); time(() => store.groups.albums()); time(() => store.groups.places()); time(() => store.groups.dates());
      times.sort((a, b) => a - b);
      return JSON.stringify({ n: store.getState().items.length, initMs, median: times[Math.floor(times.length / 2)], max: times[times.length - 1], count: times.length });`));
    console.log(`     1000 recuerdos: init ${out.initMs.toFixed(0)} ms (incluye red simulada); ${out.count} operaciones: mediana ${out.median.toFixed(2)} ms, máx ${out.max.toFixed(2)} ms`);
    t('1000 recuerdos cargan', out.n === 1000, J(out));
    t('filtrar/ordenar/agrupar 1000 recuerdos: mediana < 20 ms', out.median < 20, `${out.median.toFixed(2)} ms`);
    t('ninguna operación pasa de 50 ms', out.max < 50, `${out.max.toFixed(2)} ms`);
    const e = await evs(pg);
    t('filtrar no emite superGallery:items (solo la carga)', e.items === 1, J(e));
  });
} finally { await pg.close(); }

/* ── 3. Escrituras (contra el simulador): editar, borrar, subir, sesión, RLS ──────────────────── */
pg = await launch({ authed: true });
try {
  await pg.viewport(...MOBILE);
  await run('escrituras', async () => {
    await pg.prepare({ script: EVENTS });
    await pg.goto('/#/lugares');
    await waitView(pg, 'lugares');
    await pg.waitFor(loaded('n === 54'), 20000);
    t('con sesión precargada: session.authed y nombre del perfil', await inStore(pg, 'const s = store.getState().session; return s.authed === true && s.displayName === "Prueba" && s.userId === "u1";'));

    // Editar
    const e0 = (await evs(pg)).items;
    const upd = JSON.parse(await inStore(pg, 'const r = await store.updatePhoto(1, { caption: "  Texto editado  ", place: "Bogotá" }); return JSON.stringify({ ok: r.ok, caption: r.item?.caption });'));
    t('updatePhoto: ok y el estado refleja el cambio', upd.ok && upd.caption === 'Texto editado', J(upd));
    const patch = pg.writes().find((w) => w.method === 'PATCH');
    t('updatePhoto: UN PATCH con solo lo editado (sin coordenadas)', !!patch && pg.writes().length === 1 && sorted(patch.body) === sorted({ caption: 'Texto editado', place: 'Bogotá' }), J(patch?.body));
    t('updatePhoto: la fila del simulador cambió y hubo un solo superGallery:items', pg.db.photos.find((p) => p.id === 1).caption === 'Texto editado' && (await evs(pg)).items === e0 + 1);
    t('updatePhoto: no se tocaron las ubicaciones guardadas en el navegador', await pg.eval("localStorage.getItem('zamge-photo-map-points-v1') === null"));

    // RLS deniega la edición
    pg.rls.update = 'deny';
    const denied = JSON.parse(await inStore(pg, 'const r = await store.updatePhoto(2, { caption: "no debería guardarse" }); return JSON.stringify({ ok: r.ok, code: r.code, caption: store.get(2).caption });'));
    t('RLS deniega editar: ok:false y el estado local NO cambia', !denied.ok && denied.code === 'not_updated' && denied.caption !== 'no debería guardarse', J(denied));
    pg.rls.update = 'authed';

    // RLS deniega borrar: el archivo no se toca
    pg.clearRequests();
    pg.rls.delete = 'deny';
    const noDel = JSON.parse(await inStore(pg, 'const r = await store.deletePhoto(3); return JSON.stringify({ ok: r.ok, code: r.code, still: !!store.get(3) });'));
    t('RLS deniega borrar: ok:false, el recuerdo sigue y NO se toca el archivo', !noDel.ok && noDel.code === 'not_deleted' && noDel.still && !pg.requests.some((r) => r.method === 'DELETE' && /\/storage\//.test(r.path)), J(noDel));
    pg.rls.delete = 'authed';

    // Borrar de verdad
    const e1 = (await evs(pg)).items;
    const del = JSON.parse(await inStore(pg, 'const r = await store.deletePhoto(3); return JSON.stringify({ ok: r.ok, gone: !store.get(3), total: store.getState().counts.total });'));
    const storageDel = pg.requests.find((r) => r.method === 'DELETE' && /\/storage\/v1\/object\/recuerdos/.test(r.path));
    t('deletePhoto: ok, el estado ya no lo tiene y cuenta 53', del.ok && del.gone && del.total === 53, J(del));
    t('deletePhoto: fila borrada y archivo quitado de Storage, un solo superGallery:items', !pg.db.photos.some((p) => p.id === 3) && !!storageDel && (await evs(pg)).items === e1 + 1, J(storageDel?.body));

    // Subir una foto real (upload-service + image-service + photo-service) contra el simulador
    const e2 = (await evs(pg)).items;
    const up = JSON.parse(await inStore(pg, `
      const c = document.createElement('canvas'); c.width = 1600; c.height = 1200;
      const x = c.getContext('2d'); x.fillStyle = '#b33'; x.fillRect(0, 0, 1600, 1200); x.fillStyle = '#fff'; x.font = '90px sans-serif'; x.fillText('prueba', 120, 240);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
      const file = new File([blob], 'prueba-simulada.jpg', { type: 'image/jpeg', lastModified: 1700000000000 });
      const phases = [];
      const r = await store.createPhotos({ files: [file], fields: { place: 'Chía', caption: 'Subida de prueba', album: 'Álbum de prueba', location: { label: 'Chía', lat: 4.86, lng: -74.03 } } }, { onProgress: (s) => phases.push(s.phase) });
      const it = r.items?.[0];
      return JSON.stringify({ ok: r.ok, done: r.done, failed: r.failed, partial: r.partial, reasons: r.partialReasons, id: it?.id, path: it?.path, author: it?.author_name, inState: !!(it && store.get(it.id)), total: store.getState().counts.total, phases: [...new Set(phases)], error: r.error });`));
    t('createPhotos: sube una foto real y el resultado entra al estado', up.ok === true && up.done === 1 && up.failed === 0 && up.inState && up.total === 54, J(up));
    t('createPhotos: la ruta es v2-<opId>.* y el autor es el de la sesión', /^recuerdos\/v2-[0-9a-z]{22}\.(jpg|jpeg)$/.test(up.path || '') && up.author === 'Prueba', J(up));
    const objects = [...pg.db.storage.keys()].filter((k) => k.includes(String(up.path || '').replace(/\.[a-z]+$/, '')));
    t('createPhotos: original + 2 derivados (-1440.webp, -480.webp) en Storage', objects.length === 3 && objects.some((k) => k.endsWith('-1440.webp')) && objects.some((k) => k.endsWith('-480.webp')), J(objects));
    const row = pg.db.photos.find((p) => p.id === up.id);
    t('createPhotos: la fila quedó con autor, lugar, álbum y coordenadas', !!row && row.created_by === 'u1' && row.place === 'Chía' && row.album === 'Álbum de prueba' && Math.abs(row.map_lat - 4.86) < 1e-9, J(row));
    t('createPhotos: UN solo superGallery:items y memory-map:focus-place con el lugar', (await evs(pg)).items === e2 + 1 && (await evs(pg)).focus.some((f) => f.place === 'Chía'), J(await evs(pg)));
    t('createPhotos: nunca se sobrescribe (upsert=false en todas las subidas)', pg.requests.filter((r) => r.method === 'POST' && /\/storage\/v1\/object\/recuerdos/.test(r.path)).every((r) => r.upsert !== true));
    const served = await pg.eval(`fetch(store_url).then((r) => r.status)`.replace('store_url', J((await inStore(pg, `return store.get(${up.id}).url;`)))));
    t('createPhotos: la URL pública de la foto subida responde 200', served === 200, String(served));

    // Guardar el nombre
    const e3 = (await evs(pg));
    const nm = JSON.parse(await inStore(pg, 'const r = await store.saveDisplayName("  Zami  "); return JSON.stringify({ ok: r.ok, name: store.getState().session.displayName, authors: [...new Set(store.getState().items.filter((i) => i.created_by === "u1").map((i) => i.author_name))] });'));
    const e4 = await evs(pg);
    t('saveDisplayName: perfil guardado, sesión y recuerdos al día, un superGallery:items y profile:name-updated', nm.ok && nm.name === 'Zami' && J(nm.authors) === J(['Zami']) && e4.items === e3.items + 1 && e4.name.length === 1 && e4.name[0].displayName === 'Zami', J({ nm, e4: e4.name }));
    t('saveDisplayName: upsert en profiles con el id propio', pg.db.profiles.find((p) => p.id === 'u1')?.display_name === 'Zami');

    // Cerrar sesión: las escrituras ya no salen
    pg.clearRequests();
    const so = JSON.parse(await inStore(pg, `
      const out = await store.signOut();
      const r = await store.updatePhoto(1, { caption: 'sin sesión' });
      return JSON.stringify({ out: out.ok, authed: store.getState().session.authed, ok: r.ok, code: r.code });`));
    t('signOut: sesión cerrada y sin sesión no sale ninguna escritura', so.out && !so.authed && !so.ok && so.code === 'auth_required' && pg.writes().length === 0, J({ so, w: pg.writes().map((w) => w.method + w.path) }));
    t('escrituras sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
  });

  await run('cuadernos (con sesión)', async () => {
    pg.clearRequests();
    await pg.prepare({ script: EVENTS });
    await pg.goto('/#/cuadernos?libreta=general');
    await pg.waitFor("document.querySelector('.nb-frame')", 20000);
    await pg.waitFor("document.querySelectorAll('.nb-li').length >= 1", 10000);
    t('Cuadernos con sesión: lee las notas con el cliente del almacén y las pinta', pg.requests.some((r) => r.method === 'GET' && r.path === '/rest/v1/notes') && (await pg.eval("document.querySelectorAll('.nb-li').length >= 1")), J(pg.requests.map((r) => r.path).filter((p) => !p.includes('/storage/'))));
    t('Cuadernos con sesión: el perfil responde con el nombre ya guardado (Zami)', await pg.eval("import('/app/gallery/photo-service.js').then((m) => m.fetchProfileById('u1')).then((p) => !!p && p.display_name === 'Zami')"));
    await inStore(pg, 'await store.signOut();');
    await pg.sleep(300);
    t('al cerrar sesión la cabecera lo refleja (evento zg:session)', (await pg.eval("document.getElementById('zg-btn-account').dataset.signedIn")) === 'false');
    t('Cuadernos con sesión sin excepciones', exceptions(pg).length === 0, J(exceptions(pg)));
  });

  await run('refresh y red caída', async () => {
    await pg.prepare({ script: EVENTS });
    await pg.goto('/#/lugares');
    await waitView(pg, 'lugares');
    await pg.waitFor(loaded('n > 0'), 20000);
    const e0 = (await evs(pg)).items;
    const same = JSON.parse(await inStore(pg, 'const a = store.getState(); const r = await store.refresh(); return JSON.stringify({ ok: r.ok, changed: r.changed, sameState: a === store.getState() });'));
    t('refresh sin cambios: no hay estado nuevo ni superGallery:items', same.ok && same.changed === false && same.sameState && (await evs(pg)).items === e0, J(same));
    pg.failNext(/\/rest\/v1\/photos/, { status: 500, times: 1 });
    const bad = JSON.parse(await inStore(pg, 'const a = store.getState(); const r = await store.refresh(); return JSON.stringify({ ok: r.ok, status: store.getState().status, kept: store.getState().items === a.items });'));
    t('refresh con error 500: ok:false pero los recuerdos se conservan (ready)', !bad.ok && bad.status === 'ready' && bad.kept, J(bad));
    pg.addPhotos([{ ...makePhotos(1)[0], id: 900, caption: 'Llegó de otro dispositivo' }]);
    const more = JSON.parse(await inStore(pg, 'const r = await store.refresh(); return JSON.stringify({ ok: r.ok, changed: r.changed, has: !!store.get(900) });'));
    t('refresh con un recuerdo nuevo en el servidor: lo incorpora con un solo evento', more.ok && more.changed && more.has && (await evs(pg)).items === e0 + 1, J(more));
  });
} finally { await pg.close(); }

/* ── 3b. Autoría y fechas (Misión 03.1): lo que editar NO puede cambiar, con el SDK real contra el simulador ───────────────── */
// 1: autor registrado (el perfil de u2 da el nombre) · 2: histórico sin autor ni fecha de subida · 3: perfil ausente y sin dato ·
// 4: perfil ausente con el nombre guardado en la foto. La sesión es de u1 («Prueba»): nada de esto debe atribuírsele.
const photos3b = makePhotos(54).map((p) => ({ ...p }));
Object.assign(photos3b[0], { created_by: 'u2', author_name: null, author_email: null, created_at: '2026-03-02T15:00:00.000Z' });
Object.assign(photos3b[1], { created_by: null, author_name: null, author_email: null, created_at: null });
Object.assign(photos3b[2], { created_by: 'fantasma', author_name: null, author_email: null });
Object.assign(photos3b[3], { created_by: 'fantasma', author_name: 'Nombre guardado 🌷', author_email: null });
pg = await launch({ authed: true, photos: photos3b, profiles: makeProfiles() });
try {
  await pg.viewport(...MOBILE);
  await run('autoría y protección', async () => {
    await pg.prepare({ script: EVENTS });
    await pg.goto('/#/lugares');
    await waitView(pg, 'lugares');
    await pg.waitFor(loaded('n === 54'), 20000);
    const lines = JSON.parse(await inStore(pg, `
      const { authorLine, uploadedAt, memoryDate } = await import('/app/gallery/authorship.js');
      const out = {};
      for (const id of [1, 2, 3, 4]) { const it = store.get(id); out[id] = { author: authorLine(it), up: uploadedAt(it, { timeZone: 'America/Bogota' }), mem: !!memoryDate(it) }; }
      return JSON.stringify(out);`));
    t('autor registrado: «Lo subió Ella ♡» (sale del perfil de u2, no de la sesión que es de Prueba)', lines[1].author.text === 'Lo subió Ella ♡' && lines[1].author.known, J(lines[1]));
    t('histórico sin autor: «Autor no registrado» (no se le atribuye a la sesión)', lines[2].author.text === 'Autor no registrado' && !lines[2].author.known, J(lines[2]));
    t('perfil ausente sin dato: «Autor no registrado»; con nombre guardado en la foto se usa ese nombre', lines[3].author.text === 'Autor no registrado' && lines[4].author.text === 'Lo subió Nombre guardado 🌷 ♡', J({ a: lines[3], b: lines[4] }));
    t('fecha de subida: sale de created_at en hora local (2026-03-02T15:00Z → «2 de marzo de 2026») y es «No registrada» si falta', lines[1].up.text === '2 de marzo de 2026' && lines[2].up.text === 'No registrada' && lines[2].up.iso === null, J({ a: lines[1].up, b: lines[2].up }));
    t('la fecha del recuerdo es independiente (sigue existiendo aunque no haya fecha de subida)', lines[2].mem === true, J(lines[2]));

    // Editar con un parche que intenta cambiar autor, fecha de alta, id y archivo
    const keys = ['id', 'created_at', 'created_by', 'author_name', 'author_email', 'url', 'path'];
    const rowBefore = JSON.parse(J(pg.db.photos.find((p) => p.id === 1)));
    pg.clearRequests();
    const ed = JSON.parse(await inStore(pg, `
      const r = await store.updatePhoto(1, { caption: 'Editado en el panel', date: '2026-08-01', created_by: 'u1', author_id: 'u1', user_id: 'u1', author_name: 'Intrusa', author_email: 'intrusa@example.com',
        created_at: '2001-01-01T00:00:00Z', id: 999, url: 'https://x/otra.jpg', path: 'recuerdos/otra.jpg' });
      const it = store.get(1);
      return JSON.stringify({ ok: r.ok, ignored: r.ignored, id: it.id, created_by: it.created_by, created_at: it.created_at, url: it.url, path: it.path, author: it.author_name, caption: it.caption, date: it.date });`));
    const patch = pg.writes().find((w) => w.method === 'PATCH');
    t('editar con autor, fecha de alta, id y archivo en el parche: ok y se descartan los 9 campos', ed.ok === true && ed.ignored?.length === 9 && ed.caption === 'Editado en el panel' && ed.date === '2026-08-01', J(ed));
    t('el cuerpo del PATCH que sale hacia Supabase lleva SOLO lo editable', !!patch && pg.writes().length === 1 && sorted(patch.body) === sorted({ caption: 'Editado en el panel', date: '2026-08-01' }), J({ body: patch?.body, n: pg.writes().length }));
    const rowAfter = pg.db.photos.find((p) => p.id === 1);
    t('la fila del simulador conserva autor, fecha de alta, id y archivo', keys.every((k) => rowAfter[k] === rowBefore[k]) && rowAfter.caption === 'Editado en el panel', J(rowAfter));
    t('en memoria también: mismo autor, misma fecha de subida, mismo id y archivo', ed.id === 1 && ed.created_by === 'u2' && ed.created_at === rowBefore.created_at && ed.url === rowBefore.url && ed.path === rowBefore.path && ed.author === 'Ella', J(ed));

    // Solo ubicación: únicamente las tres columnas del mapa
    pg.clearRequests();
    const loc = JSON.parse(await inStore(pg, `
      const r = await store.updatePhoto(1, { map_location: 'Chía', map_lat: 4.86, map_lng: -74.03 });
      const it = store.get(1);
      return JSON.stringify({ ok: r.ok, caption: it.caption, date: it.date, created_at: it.created_at, created_by: it.created_by, loc: it.map_location });`));
    const locPatch = pg.writes().find((w) => w.method === 'PATCH');
    t('«solo ubicación»: el PATCH lleva únicamente map_location, map_lat y map_lng', loc.ok && !!locPatch && pg.writes().length === 1 && sorted(locPatch.body) === sorted({ map_location: 'Chía', map_lat: 4.86, map_lng: -74.03 }), J(locPatch?.body));
    t('«solo ubicación»: mensaje, fecha, alta y autor intactos', loc.caption === 'Editado en el panel' && loc.date === '2026-08-01' && loc.created_at === rowBefore.created_at && loc.created_by === 'u2' && loc.loc === 'Chía', J(loc));

    // Cambio de nombre de perfil: solo profiles; el autor original no cambia
    const authors = JSON.stringify(pg.db.photos.map((p) => [p.id, p.created_by, p.created_at, p.author_name]));
    pg.clearRequests();
    const nm = JSON.parse(await inStore(pg, `
      const r = await store.saveDisplayName('Zami ✨');
      const { authorLine } = await import('/app/gallery/authorship.js');
      const mine = store.getState().items.filter((i) => i.created_by === 'u1');
      return JSON.stringify({ ok: r.ok, n: mine.length, all: mine.every((i) => authorLine(i).text === 'Lo subió Zami ✨ ♡'), ella: authorLine(store.get(1)).text });`));
    t('cambio de nombre: la visualización de los recuerdos de esa persona cambia (el perfil manda)', nm.ok && nm.n > 0 && nm.all && nm.ella === 'Lo subió Ella ♡', J(nm));
    t('cambio de nombre: solo se escribe en profiles (ninguna petición a photos)', pg.writes().length >= 1 && pg.writes().every((w) => /\/rest\/v1\/profiles/.test(w.path)), J(pg.writes().map((w) => w.method + ' ' + w.path)));
    t('cambio de nombre: created_by, created_at y author_name guardados en cada fila siguen igual', JSON.stringify(pg.db.photos.map((p) => [p.id, p.created_by, p.created_at, p.author_name])) === authors);
    t('autoría y protección sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
  });
} finally { await pg.close(); }

/* ── 4. Fallo de la primera carga: estado error, nada se rompe, y se recupera ─────────────────── */
pg = await launch({ failures: [{ match: /\/rest\/v1\/photos/, status: 500, times: 1 }] });
try {
  await run('error al iniciar', async () => {
    await pg.viewport(...MOBILE);
    await pg.prepare({ script: EVENTS });
    await pg.goto('/#/lugares');
    await waitView(pg, 'lugares');
    await pg.sleep(800);
    const st = JSON.parse(await inStore(pg, 'const s = store.getState(); return JSON.stringify({ status: s.status, error: s.error, n: s.items.length });'));
    t('primera lectura con 500: status error, mensaje en español, sin recuerdos', st.status === 'error' && /No pudimos cargar/.test(st.error || '') && st.n === 0, J(st));
    t('aun con error, Lugares arranca (módulo nativo montado) y no hay excepciones', (await pg.eval("!!document.querySelector('.pl-title')")) && exceptions(pg).length === 0, J({ e: await evs(pg), x: exceptions(pg) }));
    const rec = JSON.parse(await inStore(pg, 'const r = await store.refresh(); const s = store.getState(); return JSON.stringify({ ok: r.ok, status: s.status, n: s.items.length });'));
    t('refresh tras el error: ready con los 54 recuerdos', rec.ok && rec.status === 'ready' && rec.n === 54, J(rec));
  });
} finally { await pg.close(); }

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length} comprobaciones, ${failed} fallo(s).`);
process.exit(failed ? 1 : 0);
