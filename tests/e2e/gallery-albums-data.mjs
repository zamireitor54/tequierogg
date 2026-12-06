// Datos de álbumes independientes (Misión 03.1) en un navegador real, con el SDK de Supabase REAL y el Supabase SIMULADO del arnés
// (ninguna llamada llega a producción). Uso:  node tests/e2e/gallery-albums-data.mjs
// Comprueba, en AMBOS modos, que el nombre del recuerdo (photos.title) y el álbum (tabla albums + photos.album_id) son independientes,
// que cada operación escribe SOLO lo que debe (cuerpo y filtros del PATCH/POST/DELETE), que la persistencia es real (tras recargar el
// estado sale de la base de datos y no del navegador) y que en el modo antiguo (sin migrar) todo sigue como hasta hoy.
// Lo simulado NO prueba las políticas RLS ni la base de datos reales (ver docs/albums-migracion.md).
import { launch, makePhotos } from './lib/harness.mjs';

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + detail}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, String(e.stack || e.message).split('\n').slice(0, 3).join(' | ')); } };
const J = (v) => JSON.stringify(v);
const sorted = (o) => JSON.stringify(Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => (a < b ? -1 : 1))));
const one = (b) => [].concat(b)[0];

const EVENTS = `
  window.__zgEv = { items: 0, albums: 0, itemsLens: [] };
  addEventListener('superGallery:items', (e) => { window.__zgEv.items++; window.__zgEv.itemsLens.push((e.detail?.items || []).length); });
  addEventListener('superGallery:albums', () => { window.__zgEv.albums++; });
`;
const evs = (pg) => pg.eval('JSON.stringify(window.__zgEv)').then(JSON.parse);
const inStore = (pg, body) => pg.eval(`import('/app/gallery/store.js').then(async ({ store }) => { ${body} })`);
const call = async (pg, body) => JSON.parse(await inStore(pg, body));
const exceptions = (pg) => pg.consoleLog.filter((c) => c.kind === 'exception');
const albumReads = (pg) => pg.requests.filter((r) => r.path === '/rest/v1/albums');
// Tráfico propio de estas operaciones: cualquier acceso a albums o cualquier escritura (las lecturas de fondo de otras pantallas no cuentan).
const albumTraffic = (pg) => pg.requests.filter((r) => r.path.startsWith('/rest/') && (r.path === '/rest/v1/albums' || r.method !== 'GET'));
const photoWrites = (pg) => pg.writes().filter((w) => w.path === '/rest/v1/photos');
const albumWrites = (pg) => pg.writes().filter((w) => w.path === '/rest/v1/albums');
const waitView = (pg, v) => pg.waitFor(`(() => { const e = document.querySelector('[data-view=${v}]'); return e && !e.hidden && !e.querySelector(':scope > .zg-loading'); })()`, 20000);
const boot = async (pg, n = 54) => {
  await pg.prepare({ script: EVENTS });
  await pg.goto('/#/lugares');
  await waitView(pg, 'lugares');
  await pg.waitFor(`import('/app/gallery/store.js').then(({ store }) => store.getState().items.length === ${n})`, 20000);
};
const MOBILE = [390, 844, { dpr: 1, mobile: true }];
const v2opts = (extra = {}) => ({ schema: 'v2', photos: makePhotos(54, { schema: 'v2' }), ...extra });
const snap = (pg) => J(pg.db.photos);

/* ── 1. v2 sin sesión: detección sin peticiones extra, álbumes bajo demanda, nada se escribe ─────────────────────────────── */
let pg = await launch(v2opts());
try {
  await pg.viewport(...MOBILE);
  await run('v2 lectura', async () => {
    await boot(pg);
    await pg.sleep(600);
    t('v2: el arranque NO pide la tabla albums (la detección sale de la primera página de photos)', albumReads(pg).length === 0, J(albumReads(pg).map((r) => r.search)));
    const caps = await call(pg, 'return JSON.stringify({ ...store.capabilities(), status: store.getState().albums.status, n: store.albums().length });');
    t('v2: capabilities.independentAlbums = true y los álbumes aún sin cargar', caps.independentAlbums === true && caps.status === 'idle' && caps.n === 0, J(caps));
    t('v2: una sola lectura de photos y una sola de profiles', pg.requests.filter((r) => r.method === 'GET' && r.path === '/rest/v1/photos').length === 1 && pg.requests.filter((r) => r.method === 'GET' && r.path === '/rest/v1/profiles').length === 1);

    const e0 = await evs(pg);
    const loaded = await call(pg, `
      const r = await store.ensureAlbums(); await store.ensureAlbums();
      const al = store.albums();
      return JSON.stringify({ ok: r.ok, supported: r.supported, names: al.map((a) => a.name), counts: al.map((a) => [a.id, a.count]), unalbumed: store.unalbumed().length, total: store.getState().counts.total });`);
    t('v2: ensureAlbums hace UNA sola petición GET /rest/v1/albums (cacheada)', albumReads(pg).length === 1 && loaded.ok && loaded.supported, J({ n: albumReads(pg).length, loaded }));
    const db = pg.db.albums;
    t('v2: los álbumes del estado son los de la tabla, con su cantidad real de recuerdos', loaded.names.length === db.length && db.every((a) => loaded.counts.some(([id, n]) => id === a.id && n === pg.db.photos.filter((p) => p.album_id === a.id).length)), J({ loaded, db: db.map((a) => a.name) }));
    t('v2: los recuerdos sin álbum no se inventan una agrupación', loaded.unalbumed === pg.db.photos.filter((p) => !p.album_id).length && loaded.unalbumed > 0, J(loaded));
    const e1 = await evs(pg);
    t('v2: cargar álbumes emite UN superGallery:albums y ningún superGallery:items', e1.albums === e0.albums + 1 && e1.items === e0.items, J({ e0, e1 }));
    t('v2: el nombre del recuerdo es title (no el del álbum): dos recuerdos del mismo álbum tienen nombres distintos', await inStore(pg, `
      const a = store.albums().find((x) => x.count >= 2); const m = store.getState().items.filter((i) => store.albumIdOf(i) === a.id);
      return new Set(m.map((i) => store.titleOf(i))).size === m.length && m.every((i) => store.titleOf(i) !== a.name);`));
    // Sin sesión no se puede escribir y no sale ninguna petición
    pg.clearRequests();
    const anon = await call(pg, `
      const out = [await store.createAlbum({ name: 'No debería crearse' }), await store.updatePhoto(1, { title: 'x' }), await store.movePhotos([1], null), await store.deleteAlbum(store.albums()[0].id)];
      return JSON.stringify(out.map((r) => [r.ok, r.code]));`);
    t('sin sesión: crear, renombrar, mover y eliminar devuelven auth_required y NO salen peticiones', anon.every(([ok, code]) => !ok && code === 'auth_required') && albumTraffic(pg).length === 0, J({ anon, w: pg.writes().length }));
    t('v2 lectura sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
  });
} finally { await pg.close(); }

/* ── 2. v2 con sesión: cada operación escribe solo lo suyo y la persistencia es real ───────────────────────────────────── */
pg = await launch(v2opts({ authed: true }));
try {
  await pg.viewport(...MOBILE);
  await run('v2 escrituras', async () => {
    await boot(pg);
    await call(pg, 'await store.ensureAlbums(); return "{}";');
    const [A1, A2] = pg.db.albums;
    const P = pg.db.photos.find((p) => p.album_id === A1.id);
    const before = JSON.parse(snap(pg));
    const albumsBefore = J(pg.db.albums);
    pg.clearRequests();

    // a) Renombrar el RECUERDO: solo title; ni álbum ni otras fotos
    const e0 = await evs(pg);
    const a = await call(pg, `const r = await store.updatePhoto(${P.id}, { title: '  Nombre nuevo ✨ ' }); const it = store.get(${P.id}); return JSON.stringify({ ok: r.ok, title: it.title, album_id: it.album_id, album: it.album });`);
    const w = pg.writes();
    t('renombrar el recuerdo: UN PATCH a photos con solo title y filtro id=eq', a.ok && w.length === 1 && w[0].method === 'PATCH' && w[0].path === '/rest/v1/photos' && sorted(w[0].body) === sorted({ title: 'Nombre nuevo ✨' }) && w[0].query.id === `eq.${P.id}`, J(w.map((x) => [x.method, x.path, x.body, x.query])));
    const row = pg.db.photos.find((p) => p.id === P.id);
    t('renombrar el recuerdo: en la base el título cambió y su álbum y el texto histórico NO', row.title === 'Nombre nuevo ✨' && row.album_id === A1.id && row.album === P.album, J(row));
    t('renombrar el recuerdo: las demás 53 fotos y la tabla albums quedaron idénticas', J(pg.db.photos.filter((p) => p.id !== P.id)) === J(before.filter((p) => p.id !== P.id)) && J(pg.db.albums) === albumsBefore);
    t('renombrar el recuerdo: el álbum sigue siendo el mismo en el estado y hay un solo superGallery:items', a.album_id === A1.id && (await evs(pg)).items === e0.items + 1, J(await evs(pg)));

    // b) Cambiar de álbum: solo album_id; el nombre no cambia
    pg.clearRequests();
    const b = await call(pg, `const r = await store.updatePhoto(${P.id}, { album_id: ${J(A2.id)} }); const it = store.get(${P.id}); return JSON.stringify({ ok: r.ok, title: it.title, album: store.albumOf(it)?.name, c1: store.albumById(${J(A1.id)}).count, c2: store.albumById(${J(A2.id)}).count });`);
    const wb = pg.writes();
    t('cambiar de álbum: UN PATCH a photos con solo album_id', b.ok && wb.length === 1 && wb[0].path === '/rest/v1/photos' && sorted(wb[0].body) === sorted({ album_id: A2.id }) && wb[0].query.id === `eq.${P.id}`, J(wb.map((x) => [x.path, x.body, x.query])));
    t('cambiar de álbum: el nombre del recuerdo NO cambió y los conteos de los dos álbumes se actualizaron', b.title === 'Nombre nuevo ✨' && b.album === A2.name && pg.db.photos.find((p) => p.id === P.id).title === 'Nombre nuevo ✨'
      && b.c1 === pg.db.photos.filter((p) => p.album_id === A1.id).length && b.c2 === pg.db.photos.filter((p) => p.album_id === A2.id).length, J(b));

    // c) Quitarlo del álbum sin borrar el recuerdo
    pg.clearRequests();
    const c = await call(pg, `const r = await store.movePhotos([${P.id}], null); return JSON.stringify({ ok: r.ok, moved: r.moved, total: store.getState().counts.total, title: store.get(${P.id}).title, aid: store.albumIdOf(store.get(${P.id})) });`);
    t('quitar del álbum: PATCH album_id=null (id=in.(…)), el recuerdo sigue y conserva su nombre', c.ok && c.moved === 1 && c.total === 54 && c.title === 'Nombre nuevo ✨' && c.aid === null && pg.writes().length === 1 && pg.writes()[0].body.album_id === null && pg.db.photos.find((p) => p.id === P.id).album_id === null, J({ c, w: pg.writes().map((x) => x.body) }));

    // d) Crear un álbum vacío
    pg.clearRequests();
    const photosBeforeCreate = snap(pg);
    const d = await call(pg, `const r = await store.createAlbum({ name: '  Viaje   a Cartagena ', description: ' Mar y sol ' }); const al = store.albumById(r.album?.id); return JSON.stringify({ ok: r.ok, id: r.album?.id, name: al?.name, description: al?.description, count: al?.count, n: store.albums().length });`);
    const wd = pg.writes();
    t('crear álbum vacío: UN POST a albums con nombre, descripción y created_by (sin tocar photos)', d.ok && wd.length === 1 && wd[0].method === 'POST' && wd[0].path === '/rest/v1/albums' && sorted(one(wd[0].body)) === sorted({ name: 'Viaje a Cartagena', description: 'Mar y sol', created_by: 'u1' }), J(wd.map((x) => [x.method, x.path, x.body])));
    t('crear álbum vacío: existe en la base, cuenta 0 y no hay ningún recuerdo nuevo ni modificado', d.name === 'Viaje a Cartagena' && d.count === 0 && !!pg.db.albums.find((x) => x.id === d.id) && snap(pg) === photosBeforeCreate && d.n === pg.db.albums.length, J(d));
    const NEW = d.id;

    // e) Nombre repetido: el cliente lo rechaza sin petición; y si otra sesión lo creó antes, la base de datos lo rechaza
    pg.clearRequests();
    const e = await call(pg, `const r = await store.createAlbum({ name: 'VIAJE a cartagena' }); return JSON.stringify({ ok: r.ok, code: r.code });`);
    t('nombre duplicado (mayúsculas y espacios): rechazado en el cliente SIN petición', !e.ok && e.code === 'duplicate_name' && albumTraffic(pg).length === 0, J(e));
    pg.db.albums.push({ id: '99999999-0000-4000-8000-000000000001', name: 'Creado en otro celular', description: null, cover_photo_id: null, created_by: 'u2', created_at: '2026-02-01T00:00:00Z', updated_at: '2026-02-01T00:00:00Z' });
    const nAlbums = await call(pg, 'return JSON.stringify(store.albums().length);');
    const e2 = await call(pg, `const r = await store.createAlbum({ name: 'creado en otro celular' }); return JSON.stringify({ ok: r.ok, code: r.code, n: store.albums().length });`);
    t('nombre duplicado creado antes en otro dispositivo: la base lo rechaza (409) y el estado local no cambia', !e2.ok && e2.code === 'duplicate_name' && e2.n === nAlbums && albumWrites(pg).length === 1, J({ e2, nAlbums }));
    const rf = await call(pg, 'await store.refresh(); return JSON.stringify(store.albums().some((a) => a.name === "Creado en otro celular"));');
    t('refresh: el álbum creado en otro dispositivo aparece', rf === true);

    // f) Renombrar un ÁLBUM: solo albums; ningún recuerdo cambia
    pg.clearRequests();
    const photosBeforeRename = snap(pg);
    const f = await call(pg, `
      const items0 = store.getState().items; const ev0 = window.__zgEv.items;
      const r = await store.updateAlbum(${J(A1.id)}, { name: '  Ojitos ♡ ', description: 'Sus ojos' });
      return JSON.stringify({ ok: r.ok, sameItems: store.getState().items === items0, items: window.__zgEv.items - ev0, name: store.albumById(${J(A1.id)}).name, group: store.groups.albums().find((g) => g.id === ${J(A1.id)})?.label });`);
    const wf = pg.writes();
    t('renombrar el álbum: UN PATCH a albums (name, description, updated_at), ningún PATCH a photos', f.ok && wf.length === 1 && wf[0].path === '/rest/v1/albums' && wf[0].query.id === `eq.${A1.id}` && J(Object.keys(wf[0].body).sort()) === J(['description', 'name', 'updated_at']) && wf[0].body.name === 'Ojitos ♡' && photoWrites(pg).length === 0, J(wf.map((x) => [x.path, x.body, x.query])));
    t('renombrar el álbum: ningún recuerdo cambió (ni en la base ni en memoria) y no hay superGallery:items', snap(pg) === photosBeforeRename && f.sameItems && f.items === 0 && f.name === 'Ojitos ♡' && f.group === 'Ojitos ♡', J(f));
    const dup = await call(pg, `const r = await store.updateAlbum(${J(A2.id)}, { name: 'ojitos ♡' }); return JSON.stringify([r.ok, r.code, r.duplicateId]);`);
    t('renombrar a un nombre existente: duplicate_name con el id del otro álbum', dup[0] === false && dup[1] === 'duplicate_name' && dup[2] === A1.id, J(dup));

    // g) Mover en lote: UNA petición con id=in.(…)
    pg.clearRequests();
    const loose = pg.db.photos.filter((p) => !p.album_id && p.id !== P.id).slice(0, 3).map((p) => p.id); // P (ya sin álbum) se reserva para las pruebas de rechazo
    const titlesBefore = J(pg.db.photos.map((p) => [p.id, p.title]));
    const g = await call(pg, `const r = await store.movePhotos(${J([...loose, loose[0], 999999])}, ${J(NEW)}); return JSON.stringify({ ok: r.ok, moved: r.moved, skipped: r.skipped, count: store.albumById(${J(NEW)}).count });`);
    const wg = pg.writes();
    const inIds = String(wg[0]?.query?.id || '').replace(/^in\.\(|\)$/g, '').split(',').map(Number).sort();
    t('mover 3 recuerdos: UNA petición PATCH photos con id=in.(…) y solo album_id (repetidos y desconocidos se omiten)', g.ok && g.moved === 3 && g.skipped === 1 && wg.length === 1 && J(inIds) === J([...loose].sort()) && sorted(wg[0].body) === sorted({ album_id: NEW }), J({ g, w: wg.map((x) => [x.query, x.body]) }));
    t('mover: la base y el conteo reflejan el cambio y NINGÚN nombre de recuerdo cambió', g.count === 3 && loose.every((id) => pg.db.photos.find((p) => p.id === id).album_id === NEW) && J(pg.db.photos.map((p) => [p.id, p.title])) === titlesBefore, J(g));

    // h) Portada
    pg.clearRequests();
    const h = await call(pg, `
      const r = await store.setAlbumCover(${J(NEW)}, ${loose[0]});
      const bad = await store.setAlbumCover(${J(NEW)}, ${P.id});
      const a = store.albumById(${J(NEW)});
      return JSON.stringify({ ok: r.ok, bad: [bad.ok, bad.code], cover: a.coverPhotoId, explicit: a.coverExplicit, group: store.groups.albums().find((g) => g.id === ${J(NEW)})?.cover?.id });`);
    t('portada: se guarda cover_photo_id en albums (una petición) y una foto ajena al álbum se rechaza sin petición', h.ok && h.bad[0] === false && h.bad[1] === 'invalid_cover' && albumWrites(pg).length === 1 && pg.db.albums.find((x) => x.id === NEW).cover_photo_id === loose[0] && photoWrites(pg).length === 0, J({ h, w: pg.writes().map((x) => x.body) }));
    t('portada: el estado y los grupos usan la elegida', h.cover === loose[0] && h.explicit === true && h.group === loose[0], J(h));

    // i) RLS deniega: nada cambia en el estado
    pg.rls.update = 'deny';
    const i1 = await call(pg, `const r = await store.updateAlbum(${J(NEW)}, { name: 'No debería guardarse' }); const m = await store.movePhotos([${P.id}], ${J(NEW)}); return JSON.stringify({ r: [r.ok, r.code], m: [m.ok, m.code], name: store.albumById(${J(NEW)}).name, aid: store.albumIdOf(store.get(${P.id})) });`);
    t('RLS deniega editar álbumes y mover: not_updated y el estado local NO cambia', i1.r[0] === false && i1.r[1] === 'not_updated' && i1.m[0] === false && i1.m[1] === 'not_updated' && i1.name === 'Viaje a Cartagena' && i1.aid === null, J(i1));
    pg.rls.update = 'authed';
    pg.rls.delete = 'deny';
    const i2 = await call(pg, `const r = await store.deleteAlbum(${J(NEW)}); return JSON.stringify({ ok: r.ok, code: r.code, still: !!store.albumById(${J(NEW)}), count: store.albumById(${J(NEW)})?.count });`);
    t('RLS deniega eliminar el álbum: not_deleted, sigue existiendo con sus 3 recuerdos', !i2.ok && i2.code === 'not_deleted' && i2.still && i2.count === 3 && pg.db.albums.some((x) => x.id === NEW), J(i2));
    pg.rls.delete = 'authed';

    // j) Fallo del servidor en una escritura de álbum: revierte
    pg.failNext(/\/rest\/v1\/albums/, { status: 500, times: 1 });
    const j = await call(pg, `const n = store.albums().length; const r = await store.createAlbum({ name: 'No se crea' }); return JSON.stringify({ ok: r.ok, same: store.albums().length === n, msg: r.error });`);
    t('fallo 500 al crear un álbum: ok:false con mensaje en español y el estado no cambia', !j.ok && j.same && /álbum/i.test(j.msg || ''), J(j));
    pg.failNext(/\/rest\/v1\/photos/, { status: 500, times: 1 });
    const j2 = await call(pg, `const ev = window.__zgEv.items; const r = await store.movePhotos([${P.id}], ${J(NEW)}); return JSON.stringify({ ok: r.ok, aid: store.albumIdOf(store.get(${P.id})), ev: window.__zgEv.items - ev });`);
    t('fallo 500 al mover: el recuerdo vuelve a donde estaba y no se emite superGallery:items', !j2.ok && j2.aid === null && j2.ev === 0 && pg.db.photos.find((p) => p.id === P.id).album_id === null, J(j2));

    // k) Campos protegidos: el PATCH a photos lleva solo lo editable
    pg.clearRequests();
    const keys = ['id', 'created_at', 'created_by', 'author_name', 'author_email', 'url', 'path'];
    const rowBefore = J(keys.map((k) => pg.db.photos.find((p) => p.id === P.id)[k]));
    const k = await call(pg, `const r = await store.updatePhoto(${P.id}, { title: 'Con intentos', album_id: ${J(A2.id)}, created_by: 'u2', author_id: 'u2', user_id: 'u2', author_name: 'Intrusa', author_email: 'i@example.com', created_at: '2001-01-01T00:00:00Z', id: 999, url: 'https://x/otra.jpg', path: 'recuerdos/otra.jpg' }); return JSON.stringify({ ok: r.ok, ignored: r.ignored });`);
    const wk = pg.writes();
    t('campos protegidos: el PATCH lleva SOLO title y album_id (autor, alta, id y archivo se descartan)', k.ok && k.ignored.length === 9 && wk.length === 1 && sorted(wk[0].body) === sorted({ title: 'Con intentos', album_id: A2.id }), J({ k, w: wk.map((x) => x.body) }));
    t('campos protegidos: la fila conserva autor, fecha de alta, id y archivo', J(keys.map((kk) => pg.db.photos.find((p) => p.id === P.id)[kk])) === rowBefore);

    // k2) Catálogo de lugares: derivado de los recuerdos; un lugar nuevo solo se persiste al guardar el recuerdo que lo usa
    pg.clearRequests();
    const pl = await call(pg, `
      const cat0 = store.places(); const r0 = store.resolvePlace('  Nuestro   rinconcito ');
      const same = store.places() === cat0;
      const wroteBefore = window.__zgEv.items;
      const saved = await store.updatePhoto(${P.id}, { place: r0.name });
      const cat1 = store.places();
      return JSON.stringify({ kind0: r0.kind, name0: r0.name, same, ok: saved.ok, n0: cat0.length, n1: cat1.length, created: cat1.find((p) => p.key === 'nuestro rinconcito'), again: store.resolvePlace('NUESTRO rinconcito.').kind, ev: window.__zgEv.items - wroteBefore });`);
    const wp = pg.writes();
    t('lugares: escribir un lugar nuevo no escribe nada; al guardar el recuerdo UN PATCH solo con place y el lugar aparece con las coordenadas REALES de ese recuerdo (o sin ellas si no las tiene)', pl.kind0 === 'new' && pl.name0 === 'Nuestro rinconcito' && pl.same && pl.ok && pl.n1 === pl.n0 + 1 && pl.created?.count === 1 && J(pl.created?.location ? [pl.created.location.lat, pl.created.location.lng] : null) === J(Number.isFinite(Number(P.map_lat)) && Number.isFinite(Number(P.map_lng)) ? [Number(P.map_lat), Number(P.map_lng)] : null) && pl.again === 'existing' && pl.ev === 1
      && wp.length === 1 && wp[0].path === '/rest/v1/photos' && sorted(wp[0].body) === sorted({ place: 'Nuestro rinconcito' }) && !pg.requests.some((r) => /places|lugares/.test(r.path)), J({ pl, w: wp.map((x) => [x.path, x.body]) }));

    // l) Subir un recuerdo nuevo con nombre y álbum (upload-service + photo-service)
    pg.clearRequests();
    const up = await call(pg, `
      const c = document.createElement('canvas'); c.width = 800; c.height = 600; const x = c.getContext('2d'); x.fillStyle = '#36a'; x.fillRect(0, 0, 800, 600);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
      const file = new File([blob], 'v2.jpg', { type: 'image/jpeg', lastModified: 1700000000000 });
      const before = store.albumById(${J(A1.id)}).count;
      const r = await store.createPhotos({ files: [file], fields: { title: '  Nuestro día  ', album_id: ${J(A1.id)}, album: 'texto que no debe escribirse', place: 'Chía', location: { label: 'Chía', lat: 4.86, lng: -74.03 } } });
      const it = r.items?.[0];
      return JSON.stringify({ ok: r.ok, done: r.done, id: it?.id, title: it && store.titleOf(it), aid: it && store.albumIdOf(it), inc: store.albumById(${J(A1.id)}).count - before, total: store.getState().counts.total });`);
    const ins = pg.writes().find((x) => x.method === 'POST' && x.path === '/rest/v1/photos');
    const insBody = one(ins?.body || {});
    t('subir recuerdo v2: la fila se inserta con title y album_id y SIN la columna histórica album', up.ok && up.done === 1 && !!insBody && insBody.title === 'Nuestro día' && insBody.album_id === A1.id && !('album' in insBody), J({ up, insBody }));
    const newRow = pg.db.photos.find((p) => p.id === up.id);
    t('subir recuerdo v2: en la base queda con nombre y álbum, el álbum cuenta uno más y el total sube a 55', !!newRow && newRow.title === 'Nuestro día' && newRow.album_id === A1.id && newRow.album == null && up.inc === 1 && up.total === 55 && up.aid === A1.id, J({ up, newRow }));

    // m) Eliminar un álbum NO elimina recuerdos
    pg.clearRequests();
    const members = pg.db.photos.filter((p) => p.album_id === NEW).map((p) => p.id);
    const totalBefore = pg.db.photos.length;
    const titleSnap = J(pg.db.photos.map((p) => [p.id, p.title, p.album, p.created_by, p.created_at, p.url, p.path]));
    const m = await call(pg, `const r = await store.deleteAlbum(${J(NEW)}); return JSON.stringify({ ok: r.ok, unassigned: r.unassigned, total: store.getState().counts.total, gone: !store.albumById(${J(NEW)}), loose: ${J(members)}.every((id) => store.albumIdOf(store.get(id)) === null && !!store.get(id)) });`);
    const wm = pg.writes();
    t('eliminar álbum: UNA petición DELETE a albums y NINGUNA a photos ni a Storage', m.ok && wm.length === 1 && wm[0].method === 'DELETE' && wm[0].path === '/rest/v1/albums' && wm[0].query.id === `eq.${NEW}` && !pg.requests.some((r) => r.method === 'DELETE' && /storage/.test(r.path)), J(wm.map((x) => [x.method, x.path, x.query])));
    t('eliminar álbum: los recuerdos siguen (total igual), con su nombre, autor y archivo; solo perdieron album_id', members.length === 3 && m.unassigned === 3 && pg.db.photos.length === totalBefore && m.total === totalBefore && m.gone && m.loose
      && members.every((id) => pg.db.photos.find((p) => p.id === id).album_id === null) && J(pg.db.photos.map((p) => [p.id, p.title, p.album, p.created_by, p.created_at, p.url, p.path])) === titleSnap, J(m));

    t('v2 escrituras sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
  });

  await run('v2 persistencia', async () => {
    // Estado esperado según la BASE DE DATOS simulada; tras recargar el navegador debe coincidir exactamente (no hay copia local)
    const expect = J(pg.db.photos.map((p) => [p.id, (p.title ?? '').trim(), p.album_id]));
    const expectAlbums = J(pg.db.albums.map((a) => [a.id, a.name, a.description]).sort());
    await pg.reload();
    await pg.waitFor("import('/app/gallery/store.js').then(({ store }) => store.getState().items.length > 0)", 20000);
    const got = await call(pg, `
      await store.ensureAlbums();
      const s = store.getState();
      return JSON.stringify({ items: s.items.map((p) => [p.id, (p.title ?? '').trim(), p.album_id]), albums: store.albums().map((a) => [a.id, a.name, a.description]).sort() });`);
    const byId = (list) => J([...list].sort((a, b) => a[0] - b[0]));
    t('persistencia: tras recargar, los nombres y el álbum de cada recuerdo salen de la base de datos', byId(got.items) === byId(JSON.parse(expect)), 'distinto');
    t('persistencia: tras recargar, los álbumes (nombre y descripción) salen de la base de datos', J(got.albums) === expectAlbums, J({ got: got.albums, expectAlbums }));
    const ls = await pg.eval(`JSON.stringify(Object.keys(localStorage).concat(Object.keys(sessionStorage)).filter((k) => /album|title|titulo|memoria/i.test(k)))`);
    t('persistencia: no se guarda nada de álbumes ni nombres en localStorage/sessionStorage del navegador', ls === '[]', ls);
  });
} finally { await pg.close(); }

/* ── 3. Modo antiguo (sin migrar): todo igual que hoy, sin tocar la tabla albums ───────────────────────────────────── */
pg = await launch({ authed: true });
try {
  await pg.viewport(...MOBILE);
  await run('legacy', async () => {
    await boot(pg);
    const caps = await call(pg, 'const r = await store.ensureAlbums(); return JSON.stringify({ ...store.capabilities(), ok: r.ok, supported: r.supported, status: r.status });');
    t('legacy: independentAlbums=false y ensureAlbums NO hace ninguna petición a albums', caps.independentAlbums === false && caps.ok && caps.supported === false && caps.status === 'unsupported' && albumReads(pg).length === 0, J({ caps, n: albumReads(pg).length }));
    const al = await call(pg, `const al = store.albums(); return JSON.stringify({ n: al.length, legacy: al.every((a) => a.legacy && a.id.startsWith('legacy:')), sum: al.reduce((n, a) => n + a.count, 0), withAlbum: store.getState().items.filter((i) => i.album).length });`);
    t('legacy: los álbumes se derivan del texto `album` (ids legacy:…, conteos reales)', al.n > 0 && al.legacy && al.sum === al.withAlbum, J(al));
    pg.clearRequests();
    const blocked = await call(pg, `const out = [await store.createAlbum({ name: 'X' }), await store.deleteAlbum('legacy:x'), await store.movePhotos([1], 'legacy:x'), await store.updateAlbum('legacy:x', { name: 'Y' })]; return JSON.stringify(out.map((r) => [r.ok, r.code]));`);
    t('legacy: crear, mover, renombrar y eliminar álbumes devuelven albums_unavailable SIN peticiones', blocked.every(([ok, code]) => !ok && code === 'albums_unavailable') && albumTraffic(pg).length === 0, J(blocked));
    const before = JSON.parse(snap(pg));
    pg.clearRequests();
    const nm = await call(pg, `const r = await store.updatePhoto(1, { title: '  Nombre antiguo  ', album_id: 'x' }); return JSON.stringify({ ok: r.ok, ignored: r.ignored, album: store.get(1).album });`);
    const w = pg.writes();
    t('legacy: updatePhoto({ title }) guarda el nombre en la columna `album` y descarta album_id (UN PATCH)', nm.ok && w.length === 1 && sorted(w[0].body) === sorted({ album: 'Nombre antiguo' }) && nm.ignored.includes('album_id') && nm.album === 'Nombre antiguo', J({ nm, w: w.map((x) => x.body) }));
    t('legacy: la base de datos no recibe columnas nuevas y las demás fotos no cambian', J(pg.db.photos.filter((p) => p.id !== 1)) === J(before.filter((p) => p.id !== 1)) && !('title' in pg.db.photos[0]) && !('album_id' in pg.db.photos[0]));
    pg.clearRequests();
    const old = await call(pg, `const r = await store.updatePhoto(2, { album: 'Como siempre' }); return JSON.stringify({ ok: r.ok });`);
    t('legacy: updatePhoto({ album }) sigue funcionando como siempre', old.ok && pg.writes().length === 1 && sorted(pg.writes()[0].body) === sorted({ album: 'Como siempre' }) && pg.db.photos.find((p) => p.id === 2).album === 'Como siempre', J(pg.writes().map((x) => x.body)));
    // Filtro por álbum igual que hoy (por nombre), y por id derivado
    const fl = await call(pg, `
      const first = store.getState().items.find((i) => i.album && i.id > 2); store.setQuery({ album: first.album });
      const a = store.getState().results.length; store.setQuery({ album: store.albumIdOf(first) }); const b = store.getState().results.length;
      store.clearFilters();
      return JSON.stringify({ a, b, same: a === b, all: store.getState().items.filter((i) => (i.album || '').trim().toLowerCase() === first.album.trim().toLowerCase()).length });`);
    t('legacy: el filtro por álbum da lo mismo por nombre que por id derivado', fl.a > 0 && fl.same && fl.a === fl.all, J(fl));
    // Subida: el nombre va a `album` y no se escriben title ni album_id
    pg.clearRequests();
    const up = await call(pg, `
      const c = document.createElement('canvas'); c.width = 800; c.height = 600; const x = c.getContext('2d'); x.fillStyle = '#a63'; x.fillRect(0, 0, 800, 600);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
      const r = await store.createPhotos({ files: [new File([blob], 'legacy.jpg', { type: 'image/jpeg', lastModified: 1700000000000 })], fields: { title: 'Mi nombre', album_id: 'x', place: 'Chía' } });
      return JSON.stringify({ ok: r.ok, id: r.items?.[0]?.id });`);
    const ins = one(pg.writes().find((x) => x.method === 'POST' && x.path === '/rest/v1/photos')?.body || {});
    t('legacy: subir con title guarda `album` y nunca escribe title ni album_id', up.ok && ins.album === 'Mi nombre' && !('title' in ins) && !('album_id' in ins), J({ up, ins }));
    t('legacy sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
  });
} finally { await pg.close(); }

/* ── 4. Migración a medias: columnas nuevas pero sin tabla albums → se trata como modo antiguo ─────────────────────── */
{
  const half = makePhotos(54, { schema: 'v2' });
  pg = await launch({ photos: half, photosColumns: ['id', 'url', 'path', 'place', 'map_location', 'map_lat', 'map_lng', 'date', 'caption', 'album', 'created_at', 'created_by', 'author_email', 'author_name', 'title', 'album_id'], authed: true });
  try {
    await pg.viewport(...MOBILE);
    await run('migración a medias', async () => {
      await boot(pg);
      const a = await call(pg, `const before = store.capabilities().independentAlbums; const r = await store.ensureAlbums(); return JSON.stringify({ before, after: store.capabilities().independentAlbums, status: r.status, supported: r.supported, again: (await store.ensureAlbums()).status });`);
      t('sin tabla albums (404 PGRST205): una petición de sondeo y el almacén cae a modo antiguo', a.before === true && a.after === false && a.status === 'unsupported' && a.supported === false && albumReads(pg).length === 1, J({ a, n: albumReads(pg).length }));
      const names = await call(pg, `const it = store.getState().items.find((i) => i.album); return JSON.stringify({ title: store.titleOf(it), album: it.album });`);
      t('sin tabla albums: el nombre vuelve a ser la columna `album` (sin inventar nada)', names.title === names.album.trim(), J(names));
      t('migración a medias sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
    });
  } finally { await pg.close(); }
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length} comprobaciones, ${failed} fallo(s).`);
process.exit(failed ? 1 : 0);
