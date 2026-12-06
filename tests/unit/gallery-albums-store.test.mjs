// Álbumes independientes (Misión 03.1) en el almacén, filters-core, photo-service y upload-service, en AMBOS modos:
//   v2 (base de datos migrada: title + album_id + tabla albums) y legacy (sin migrar: `album` es nombre y agrupación).
// Todo con un cliente de Supabase SIMULADO en memoria (tests/unit/albums-fake-client.mjs): sin red, sin credenciales, sin escrituras reales.
// Lo simulado NO prueba el RLS ni la base de datos reales.
// Uso: node --test "tests/unit/gallery-albums-store.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, buildUpdate, NO_ALBUM_KEY } from '../../app/gallery/store.js';
import { createPhotoService, UPDATABLE_COLUMNS, UPDATABLE_COLUMNS_V2, UPDATABLE_COLUMNS_LEGACY, PERSISTED_COLUMNS } from '../../app/gallery/photo-service.js';
import { createUpload } from '../../app/gallery/upload-service.js';
import { PROTECTED_FIELDS, authorLine, uploadedAt } from '../../app/gallery/authorship.js';
import { prepareItem, filterItems, buildFacets, groupAlbums, activeFilters, matchesScope, matchesAlbum } from '../../app/gallery/filters-core.js';
import { albumsFakeClient } from './albums-fake-client.mjs';
import { makePhotos } from '../e2e/lib/mock-supabase.mjs';

/* ── Dobles ───────────────────────────────────────────────────────────────────────────────── */
class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}
function fakeWin() {
  const target = new EventTarget();
  target.log = [];
  const dispatch = target.dispatchEvent.bind(target);
  target.dispatchEvent = (ev) => { target.log.push({ type: ev.type, detail: ev.detail }); return dispatch(ev); };
  return target;
}
function lcg(seed = 7) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }
const quiet = async (fn) => {
  const w = console.warn; const e = console.error;
  console.warn = () => {}; console.error = () => {};
  try { return await fn(); } finally { console.warn = w; console.error = e; }
};
const U1 = Object.freeze({ id: 'u1', email: 'prueba@example.com' });
const ids = (list) => list.map((x) => x.id);
const sortedIds = (list) => ids(list).sort((a, b) => a - b);

const ALBUM_ROWS = [
  { id: 'a-ojitos', name: 'Ojitos', description: null, cover_photo_id: null, created_by: 'u1', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
  { id: 'a-salidas', name: 'Saliditas', description: 'Nuestras salidas', cover_photo_id: null, created_by: 'u1', created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' },
  { id: 'a-vacio', name: 'Álbum vacío', description: null, cover_photo_id: null, created_by: 'u1', created_at: '2026-01-03T00:00:00Z', updated_at: '2026-01-03T00:00:00Z' },
];
const row = (id, o = {}) => ({
  id, url: `https://x/${id}.jpg`, path: `recuerdos/${id}.jpg`, place: id === 3 ? 'Parque' : null, map_location: null, map_lat: null, map_lng: null,
  date: `2026-02-${String(10 + id).padStart(2, '0')}`, caption: null, album: null, title: null, album_id: null,
  created_at: `2026-01-${String(10 + id).padStart(2, '0')}T00:00:00Z`, created_by: 'u1', author_email: 'prueba@example.com', author_name: 'Prueba', ...o,
});
/** 1, 2 y 7 en «Ojitos» (cada una con su nombre), 3 en «Saliditas»; 4 suelta con nombre; 5 escrita por un cliente antiguo; 6 sin nombre a propósito. */
const fixture = () => [
  row(1, { title: 'La niña de mis ojos...', album: 'Ojitos', album_id: 'a-ojitos' }),
  row(2, { title: 'Sus ojos de mañana', album: 'Ojitos', album_id: 'a-ojitos' }),
  row(3, { title: 'Nuestro día en el parque', album: 'Saliditas', album_id: 'a-salidas' }),
  row(4, { title: 'Foto suelta', album: 'Foto suelta' }),
  row(5, { title: null, album: 'Escrita por un cliente antiguo' }),
  row(6, { title: '', album: 'Histórico viejo' }),
  row(7, { title: 'Tercera de Ojitos', album: 'Ojitos', album_id: 'a-ojitos' }),
];

function setup({ schema = 'v2', user = U1, photos = fixture(), albums = ALBUM_ROWS, rls, loadUpload } = {}) {
  const client = albumsFakeClient({ schema, photos, albums, user, rls });
  const win = fakeWin();
  const storage = new FakeStorage();
  const service = createPhotoService({ client, win, storage });
  const store = createStore({ service, win, storage, random: lcg(11), loadUpload });
  const events = (type) => win.log.filter((e) => e.type === type);
  return { client, win, storage, service, store, events, items: () => events('superGallery:items'), albumEvents: () => events('superGallery:albums') };
}
const ready = async (opts) => { const t = setup(opts); await t.store.init(); await t.store.ensureAlbums(); t.client.log.length = 0; return t; };
const albumNames = (store) => store.albums().map((a) => a.name);
const counts = (store) => Object.fromEntries(store.albums().map((a) => [a.id, a.count]));

/* ═══ Modo v2 ═════════════════════════════════════════════════════════════════════════════════ */

test('v2: se detecta con la primera página de photos; al arrancar NO se pide la tabla albums ni hay peticiones extra', async () => {
  const t = setup();
  assert.deepEqual({ ...t.store.capabilities() }, { independentAlbums: false }, 'antes de cargar no se afirma nada');
  await t.store.init();
  assert.deepEqual({ ...t.store.capabilities() }, { independentAlbums: true });
  assert.equal(t.service.getSchema(), 'v2');
  assert.equal(t.client.on('albums').length, 0, 'ninguna petición a albums en el arranque');
  assert.equal(t.client.reads('photos').length, 1); assert.equal(t.client.reads('profiles').length, 1);
  assert.equal(t.client.log.length, 2, 'solo photos y profiles');
  assert.equal(t.client.writes().length, 0);
  assert.equal(t.store.getState().albums.status, 'idle');
  assert.deepEqual(t.store.albums(), [], 'sin cargar, aún no hay lista');
  assert.equal(t.items().length, 1); assert.equal(t.albumEvents().length, 0);
  // Campos derivados del nombre y del álbum
  const it = t.store.get(1);
  assert.equal(it._title, 'La niña de mis ojos...'); assert.equal(it._ak, 'a-ojitos');
  assert.equal(t.store.titleOf(it), 'La niña de mis ojos...');
  assert.equal(t.store.titleOf(t.store.get(5)), 'Escrita por un cliente antiguo', 'title nunca asignado y sin álbum: respaldo histórico');
  assert.equal(t.store.titleOf(t.store.get(6)), '', 'title vacío a propósito: sin nombre');
  assert.equal(t.store.albumIdOf(t.store.get(4)), null);
});

test('v2: ensureAlbums hace UNA petición cacheada; álbumes por nombre con cantidad real, vacíos incluidos; un solo superGallery:albums', async () => {
  const t = setup();
  await t.store.init();
  const [a, b] = [t.store.ensureAlbums(), t.store.ensureAlbums()];
  assert.equal(a, b, 'misma promesa');
  const r = await a;
  assert.deepEqual({ ok: r.ok, supported: r.supported, status: r.status }, { ok: true, supported: true, status: 'ready' });
  await t.store.ensureAlbums();
  assert.equal(t.client.reads('albums').length, 1, 'una sola petición');
  assert.deepEqual(albumNames(t.store), ['Álbum vacío', 'Ojitos', 'Saliditas']);
  assert.deepEqual(t.store.albums().map((x) => x.count), [0, 3, 1]);
  const ojitos = t.store.albumById('a-ojitos');
  assert.deepEqual({ id: ojitos.id, name: ojitos.name, description: ojitos.description, legacy: ojitos.legacy, createdAt: ojitos.createdAt }, { id: 'a-ojitos', name: 'Ojitos', description: null, legacy: false, createdAt: '2026-01-01T00:00:00Z' });
  assert.equal(t.store.albumById('a-salidas').description, 'Nuestras salidas');
  assert.ok(Object.isFrozen(t.store.albums()) && Object.isFrozen(ojitos));
  assert.equal(t.store.albums(), t.store.albums(), 'memoizado');
  assert.equal(t.store.albumOf(t.store.get(1)).name, 'Ojitos');
  assert.equal(t.store.albumOf(t.store.get(4)), null, 'sin álbum: no se inventa una agrupación');
  assert.deepEqual(sortedIds(t.store.unalbumed()), [4, 5, 6]);
  assert.equal(t.albumEvents().length, 1); assert.equal(t.albumEvents()[0].detail.albums.length, 3);
  assert.equal(t.items().length, 1, 'cargar álbumes no emite superGallery:items');
  assert.equal(t.client.writes().length, 0);
  assert.equal(t.store.getState().albums.status, 'ready');
  assert.deepEqual(t.store.getState().facets.albums.map((x) => [x.id, x.name, x.count]), [['a-vacio', 'Álbum vacío', 0], ['a-ojitos', 'Ojitos', 3], ['a-salidas', 'Saliditas', 1]]);
});

test('v2: renombrar un recuerdo NO cambia su álbum ni toca otras fotos (una sola petición, solo title)', async () => {
  const t = await ready();
  const before = t.store.getState().items;
  const others = [2, 3, 4, 7].map((id) => t.store.get(id));
  const ev0 = t.items().length;
  const r = await t.store.updatePhoto(1, { title: '  Ojitos de mi vida  ' });
  assert.equal(r.ok, true);
  const w = t.client.writes();
  assert.equal(w.length, 1);
  assert.deepEqual([w[0].table, w[0].op, w[0].payload, w[0].filters], ['photos', 'update', { title: 'Ojitos de mi vida' }, [['id', 'eq.1']]]);
  const it = t.store.get(1);
  assert.equal(it.title, 'Ojitos de mi vida'); assert.equal(t.store.titleOf(it), 'Ojitos de mi vida');
  assert.equal(it.album_id, 'a-ojitos', 'el álbum no cambia'); assert.equal(it.album, 'Ojitos', 'el texto histórico no se sobrescribe');
  assert.equal(t.store.albumOf(it).name, 'Ojitos');
  assert.deepEqual([2, 3, 4, 7].map((id) => t.store.get(id)), others, 'otras fotos intactas (mismos objetos)');
  assert.ok(others.every((o, i) => t.store.get([2, 3, 4, 7][i]) === o));
  assert.notEqual(t.store.getState().items, before);
  assert.deepEqual(counts(t.store), { 'a-vacio': 0, 'a-ojitos': 3, 'a-salidas': 1 });
  const db = t.client.tables.photos.find((p) => p.id === 1);
  assert.equal(db.title, 'Ojitos de mi vida'); assert.equal(db.album_id, 'a-ojitos'); assert.equal(db.album, 'Ojitos');
  assert.equal(t.items().length, ev0 + 1);
  // Dejar el recuerdo sin nombre a propósito escribe '' (null significaría «nunca asignado» y volvería a verse el texto histórico)
  const blank = await t.store.updatePhoto(1, { title: '   ' });
  assert.equal(blank.ok, true);
  assert.deepEqual(t.client.writes().at(-1).payload, { title: '' });
  assert.equal(t.store.titleOf(t.store.get(1)), '');
  assert.equal((await t.store.updatePhoto(1, { title: null })).unchanged, true, 'null y vacío son lo mismo: sin cambios');
});

test('v2: cambiar un recuerdo de álbum NO cambia su nombre; el conteo y las portadas siguen', async () => {
  const t = await ready();
  const title = t.store.get(1).title;
  const r = await t.store.updatePhoto(1, { album_id: 'a-salidas' });
  assert.equal(r.ok, true);
  assert.deepEqual(t.client.writes().map((w) => [w.table, w.payload]), [['photos', { album_id: 'a-salidas' }]]);
  assert.equal(t.store.get(1).title, title);
  assert.equal(t.store.albumOf(t.store.get(1)).name, 'Saliditas');
  assert.deepEqual(counts(t.store), { 'a-vacio': 0, 'a-ojitos': 2, 'a-salidas': 2 });
  // Retirarlo del álbum sin eliminar el recuerdo
  assert.equal((await t.store.updatePhoto(1, { album_id: null })).ok, true);
  assert.equal(t.client.writes().at(-1).payload.album_id, null);
  assert.equal(t.store.albumOf(t.store.get(1)), null);
  assert.ok(t.store.unalbumed().some((x) => x.id === 1));
  assert.equal(t.store.get(1).title, title);
  assert.equal(t.store.getState().counts.total, 7, 'el recuerdo sigue existiendo');
  // Álbum que ya no existe → la base de datos lo rechaza y el estado no cambia
  t.store.getState();
  const gone = await t.store.updatePhoto(2, { album_id: 'a-fantasma' });
  assert.equal(gone.ok, false); assert.equal(gone.code, 'not_found');
  assert.equal(t.store.get(2).album_id, 'a-ojitos');
});

test('v2: renombrar un ÁLBUM solo escribe en albums; los nombres de los recuerdos y todos los objetos de recuerdos quedan intactos', async () => {
  const t = await ready();
  const itemsBefore = t.store.getState().items;
  const titles = t.store.getState().items.map((i) => [i.id, i.title, i.album, i.album_id]);
  const changes = [];
  t.store.subscribe((_s, ch) => changes.push([...ch].sort().join(',')));
  const itemEv = t.items().length; const albEv = t.albumEvents().length;
  const r = await t.store.updateAlbum('a-ojitos', { name: '  Ojitos ♡ ', description: 'Sus ojos' });
  assert.equal(r.ok, true); assert.equal(r.album.name, 'Ojitos ♡'); assert.equal(r.album.description, 'Sus ojos');
  const w = t.client.writes();
  assert.equal(w.length, 1); assert.equal(w[0].table, 'albums');
  assert.deepEqual(Object.keys(w[0].payload).sort(), ['description', 'name', 'updated_at']);
  assert.equal(t.store.getState().items, itemsBefore, 'ni un solo recuerdo se tocó (ni en memoria)');
  assert.deepEqual(t.store.getState().items.map((i) => [i.id, i.title, i.album, i.album_id]), titles);
  assert.deepEqual([...t.client.tables.photos].sort((x, y) => y.id - x.id).map((p) => [p.id, p.title, p.album, p.album_id]), [...titles].sort((x, y) => y[0] - x[0]), 'ni en la base de datos');
  assert.ok(changes.length >= 1 && changes.every((c) => !c.includes('items')), `notificaciones sin items: ${changes}`);
  assert.ok(changes.some((c) => c.includes('albums')));
  assert.equal(t.items().length, itemEv, 'no hay superGallery:items'); assert.equal(t.albumEvents().length, albEv + 1);
  assert.equal(t.store.albumOf(t.store.get(1)).name, 'Ojitos ♡');
  assert.equal(t.store.groups.albums().find((g) => g.id === 'a-ojitos').label, 'Ojitos ♡', 'los grupos se actualizan con el nombre nuevo');
  // La búsqueda por el nombre nuevo encuentra a sus miembros
  t.store.setQuery({ text: 'ojitos ♡' });
  assert.deepEqual(sortedIds(t.store.getState().results), [1, 2, 7]);
  // Sin cambios reales: no hay petición
  const n = t.client.writes().length;
  const same = await t.store.updateAlbum('a-ojitos', { name: 'Ojitos ♡' });
  assert.equal(same.ok, true); assert.equal(same.unchanged, true); assert.equal(t.client.writes().length, n);
});

test('v2: nombres de álbum — vacío, demasiado largo y duplicados (mayúsculas, acentos, espacios) se rechazan SIN petición', async () => {
  const t = await ready();
  for (const [name, code] of [['', 'invalid_name'], ['   ', 'invalid_name'], ['x'.repeat(200), 'invalid_name'], ['ojitos', 'duplicate_name'], ['OJITOS', 'duplicate_name'], ['  Ojítos  ', 'duplicate_name'], ['album   VACIO', 'duplicate_name']]) {
    const r = await t.store.createAlbum({ name });
    assert.equal(r.ok, false, name); assert.equal(r.code, code, name); assert.equal(typeof r.error, 'string');
  }
  assert.equal(t.client.log.length, 0, 'ninguna petición');
  const dup = await t.store.updateAlbum('a-salidas', { name: 'ojitos' });
  assert.equal(dup.ok, false); assert.equal(dup.code, 'duplicate_name'); assert.equal(dup.duplicateId, 'a-ojitos');
  assert.equal((await t.store.updateAlbum('a-salidas', { name: '  ' })).code, 'invalid_name');
  assert.equal((await t.store.updateAlbum('a-salidas', { description: 'x'.repeat(600) })).code, 'invalid_description');
  assert.equal((await t.store.createAlbum({ name: 'Bien', description: 'x'.repeat(600) })).code, 'invalid_description');
  assert.equal(t.client.log.length, 0);
  assert.equal((await t.store.updateAlbum('no-existe', { name: 'Algo' })).code, 'not_found');
  assert.equal(t.client.log.length, 0);
});

test('v2: crear un álbum vacío (sin subir fotos), contarlo, y su descripción opcional', async () => {
  const t = await ready();
  const albEv = t.albumEvents().length;
  const r = await t.store.createAlbum({ name: '  Viaje   a Cartagena ', description: '  Mar y sol ' });
  assert.equal(r.ok, true);
  assert.equal(r.album.name, 'Viaje a Cartagena'); assert.equal(r.album.description, 'Mar y sol'); assert.equal(r.album.count, 0); assert.equal(r.album.coverPhotoId, null);
  assert.deepEqual(t.client.writes().map((w) => [w.table, w.op]), [['albums', 'insert']]);
  assert.deepEqual(t.client.writes()[0].payload, [{ name: 'Viaje a Cartagena', description: 'Mar y sol', created_by: 'u1' }]);
  assert.deepEqual(albumNames(t.store), ['Álbum vacío', 'Ojitos', 'Saliditas', 'Viaje a Cartagena']);
  assert.equal(t.albumEvents().length, albEv + 1); assert.equal(t.items().length, 1);
  assert.equal((await t.store.createAlbum({ name: 'Sin descripción' })).album.description, null);
  assert.equal(t.client.tables.photos.length, 7, 'ningún recuerdo nuevo');
  // El nombre repetido en otro dispositivo (otra sesión lo creó antes): la base de datos lo rechaza y el estado no cambia
  t.client.tables.albums.push({ id: 'a-otro', name: 'Creado en otro celular', description: null, cover_photo_id: null, created_by: 'u2', created_at: 'x', updated_at: 'x' });
  const before = t.store.albums();
  const race = await t.store.createAlbum({ name: 'creado en otro celular' });
  assert.equal(race.ok, false); assert.equal(race.code, 'duplicate_name');
  assert.equal(t.store.albums(), before);
});

test('v2: eliminar un álbum NO elimina recuerdos: quedan sin álbum con su nombre; solo se toca albums', async () => {
  const t = await ready();
  const before = t.store.get(1);
  const itemEv = t.items().length; const albEv = t.albumEvents().length;
  const r = await t.store.deleteAlbum('a-ojitos');
  assert.equal(r.ok, true); assert.equal(r.unassigned, 3);
  assert.deepEqual(t.client.writes().map((w) => [w.table, w.op]), [['albums', 'delete']], 'una sola petición, a albums');
  assert.equal(t.client.tables.photos.length, 7);
  assert.deepEqual(t.client.tables.photos.filter((p) => [1, 2, 7].includes(p.id)).map((p) => p.album_id), [null, null, null], 'la base de datos (FK on delete set null)');
  assert.equal(t.store.getState().counts.total, 7);
  assert.deepEqual([1, 2, 7].map((id) => t.store.albumIdOf(t.store.get(id))), [null, null, null]);
  assert.equal(t.store.titleOf(t.store.get(1)), 'La niña de mis ojos...', 'conservan su nombre');
  assert.equal(t.store.get(1).created_at, before.created_at); assert.equal(t.store.get(1).url, before.url);
  assert.deepEqual(albumNames(t.store), ['Álbum vacío', 'Saliditas']);
  assert.deepEqual(sortedIds(t.store.unalbumed()), [1, 2, 4, 5, 6, 7]);
  assert.equal(t.items().length, itemEv + 1); assert.equal(t.albumEvents().length, albEv + 1);
  // Álbum vacío: sin recuerdos que soltar, sin superGallery:items
  const e = await t.store.deleteAlbum('a-vacio');
  assert.equal(e.ok, true); assert.equal(e.unassigned, 0); assert.equal(t.items().length, itemEv + 1);
  assert.equal((await t.store.deleteAlbum('a-vacio')).code, 'not_found');
});

test('v2: mover en lote — UNA petición id=in.(…) con solo album_id; omite repetidos, desconocidos y los que ya están; no toca nombres', async () => {
  const t = await ready();
  const titles = t.store.getState().items.map((i) => [i.id, i.title]);
  const itemEv = t.items().length;
  const r = await t.store.movePhotos([4, 5, 6, 999, 4, 3], 'a-salidas');
  assert.equal(r.ok, true); assert.equal(r.moved, 3); assert.equal(r.skipped, 2, '999 no existe y 3 ya estaba');
  const w = t.client.writes();
  assert.equal(w.length, 1);
  assert.deepEqual([w[0].table, w[0].payload, w[0].filters], ['photos', { album_id: 'a-salidas' }, [['id', 'in.(4,5,6)']]]);
  assert.deepEqual(t.store.getState().items.map((i) => [i.id, i.title]), titles, 'los nombres no cambian');
  assert.deepEqual(counts(t.store), { 'a-vacio': 0, 'a-ojitos': 3, 'a-salidas': 4 });
  assert.equal(t.items().length, itemEv + 1, 'un solo superGallery:items');
  // Mover otra vez a donde ya están: ni una petición
  const again = await t.store.movePhotos([4, 5], 'a-salidas');
  assert.deepEqual([again.ok, again.moved, again.unchanged], [true, 0, true]); assert.equal(t.client.writes().length, 1);
  // Retirar del álbum (sin eliminar el recuerdo)
  const out = await t.store.movePhotos([4, 5], null);
  assert.equal(out.ok, true); assert.equal(out.moved, 2);
  assert.equal(t.client.writes().at(-1).payload.album_id, null);
  assert.equal(t.store.getState().counts.total, 7);
  // Álbum inexistente
  assert.equal((await t.store.movePhotos([1], 'a-fantasma')).code, 'not_found');
  assert.equal(t.client.writes().length, 2);
});

test('v2: mover 250 recuerdos usa lotes de 100 y emite UN solo superGallery:items', async () => {
  const photos = Array.from({ length: 250 }, (_, i) => row(i + 1, { title: `Nombre ${i + 1}` }));
  const t = await ready({ photos });
  const ev0 = t.items().length;
  const r = await t.store.movePhotos(photos.map((p) => p.id), 'a-ojitos');
  assert.equal(r.ok, true); assert.equal(r.moved, 250);
  assert.deepEqual(t.client.writes().map((w) => w.filters[0][1].split(',').length), [100, 100, 50]);
  assert.equal(t.store.albumById('a-ojitos').count, 250);
  assert.equal(t.items().length, ev0 + 1);
});

test('v2: mover — si el servidor lo rechaza, VUELVEN a su álbum y no se emite superGallery:items; fallo parcial conserva lo guardado', async () => {
  const t = await ready();
  const names = [];
  t.store.subscribe((s, ch) => { if (ch.has('items')) names.push(s.items.filter((i) => [4, 5].includes(i.id)).map((i) => i.album_id)); });
  t.client.failures.push({ table: 'photos', op: 'update', times: 1, error: { message: 'boom', code: 'XX' }, status: 500 });
  const ev0 = t.items().length;
  const r = await quiet(() => t.store.movePhotos([4, 5], 'a-ojitos'));
  assert.equal(r.ok, false); assert.equal(r.code, 'XX'); assert.match(r.error, /No se pudieron mover/); assert.equal(r.failed, 2); assert.equal(r.moved, 0);
  assert.deepEqual(names, [['a-ojitos', 'a-ojitos'], [null, null]], 'primero optimista, luego revertido');
  assert.deepEqual([4, 5].map((id) => t.store.get(id).album_id), [null, null]);
  assert.deepEqual(counts(t.store), { 'a-vacio': 0, 'a-ojitos': 3, 'a-salidas': 1 });
  assert.equal(t.items().length, ev0, 'ningún superGallery:items con un fallo total');
  assert.equal(t.client.tables.photos.find((p) => p.id === 4).album_id, null);
  // Parcial: 250 recuerdos, falla el 2.º lote
  const photos = Array.from({ length: 250 }, (_, i) => row(i + 1));
  const p = await ready({ photos });
  p.client.failures.push({ table: 'photos', op: 'update', times: 1, skip: 1, error: { message: 'boom', code: 'XX' }, status: 500 });
  const out = await quiet(() => p.store.movePhotos(photos.map((x) => x.id), 'a-ojitos'));
  assert.equal(out.ok, false); assert.equal(out.partial, true); assert.equal(out.moved, 100); assert.equal(out.failed, 150);
  assert.equal(p.store.albumById('a-ojitos').count, 100, 'lo guardado se conserva; el resto vuelve');
  assert.equal(p.client.tables.photos.filter((x) => x.album_id === 'a-ojitos').length, 100);
  assert.equal(p.items().length, 2, 'se emite una vez por lo que sí se guardó (carga + lote)');
  // RLS: 0 filas afectadas = no es éxito
  const d = await ready({ rls: { update: false } });
  const denied = await quiet(() => d.store.movePhotos([4], 'a-ojitos'));
  assert.equal(denied.ok, false); assert.equal(denied.code, 'not_updated'); assert.equal(d.store.get(4).album_id, null);
});

test('v2: renombrar o eliminar un álbum con el servidor caído revierte (sin superGallery:albums) y no pisa cambios posteriores', async () => {
  const t = await ready();
  const seen = [];
  t.store.subscribe((_s, ch) => { if (ch.has('albums')) seen.push(t.store.albumById('a-ojitos')?.name ?? null); });
  const albEv = t.albumEvents().length;
  t.client.failures.push({ table: 'albums', op: 'update', times: 1, error: { message: 'boom', code: 'XX' }, status: 500 });
  const r = await quiet(() => t.store.updateAlbum('a-ojitos', { name: 'Nuevo nombre' }));
  assert.equal(r.ok, false); assert.match(r.error, /No se pudo guardar el álbum/);
  assert.deepEqual(seen, ['Nuevo nombre', 'Ojitos'], 'optimista y luego revertido');
  assert.equal(t.store.albumById('a-ojitos').name, 'Ojitos');
  assert.equal(t.albumEvents().length, albEv);
  // Eliminar con fallo: el álbum y sus miembros vuelven
  t.client.failures.push({ table: 'albums', op: 'delete', times: 1, abort: true });
  const itemEv = t.items().length;
  const d = await quiet(() => t.store.deleteAlbum('a-ojitos'));
  assert.equal(d.ok, false); assert.match(d.error, /No se pudo eliminar/);
  assert.deepEqual(albumNames(t.store), ['Álbum vacío', 'Ojitos', 'Saliditas']);
  assert.deepEqual([1, 2, 7].map((id) => t.store.albumIdOf(t.store.get(id))), ['a-ojitos', 'a-ojitos', 'a-ojitos']);
  assert.equal(t.albumEvents().length, albEv); assert.equal(t.items().length, itemEv);
  // RLS: 0 filas
  const x = await ready({ rls: { delete: false } });
  const denied = await quiet(() => x.store.deleteAlbum('a-ojitos'));
  assert.equal(denied.ok, false); assert.equal(denied.code, 'not_deleted'); assert.equal(x.store.albumById('a-ojitos').count, 3);
  const y = await ready({ rls: { update: false } });
  assert.equal((await quiet(() => y.store.updateAlbum('a-ojitos', { name: 'Otro' }))).code, 'not_updated');
  assert.equal(y.store.albumById('a-ojitos').name, 'Ojitos');
});

test('v2: portada — elegida (solo de ese álbum), derivada, se mantiene al mover, retirar o eliminar la foto', async () => {
  const t = await ready();
  assert.deepEqual([t.store.albumById('a-ojitos').coverPhotoId, t.store.albumById('a-ojitos').coverExplicit], [7, false], 'derivada: el recuerdo más reciente con foto');
  assert.equal(t.store.albumById('a-vacio').coverPhotoId, null, 'álbum vacío: sin portada');
  const r = await t.store.setAlbumCover('a-ojitos', 2);
  assert.equal(r.ok, true);
  assert.deepEqual(t.client.writes().map((w) => [w.table, Object.keys(w.payload).sort(), w.payload.cover_photo_id]), [['albums', ['cover_photo_id', 'updated_at'], 2]]);
  assert.deepEqual([t.store.albumById('a-ojitos').coverPhotoId, t.store.albumById('a-ojitos').coverExplicit], [2, true]);
  assert.equal(t.store.groups.albums().find((g) => g.id === 'a-ojitos').cover.id, 2);
  // Una foto de otro álbum o sin álbum no puede ser portada: ninguna petición
  const n = t.client.writes().length;
  for (const id of [3, 4, 999]) { const bad = await t.store.setAlbumCover('a-ojitos', id); assert.equal(bad.ok, false); assert.equal(bad.code, 'invalid_cover'); }
  assert.equal(t.client.writes().length, n);
  // La foto elegida sale del álbum: la portada vuelve a ser la derivada (sin escribir nada)
  await t.store.movePhotos([2], null);
  const a = t.store.albumById('a-ojitos');
  assert.deepEqual([a.coverPhotoId, a.coverExplicit, a.count], [7, false, 2]);
  assert.equal(t.client.tables.albums.find((x) => x.id === 'a-ojitos').cover_photo_id, 2, 'no se escribe nada para limpiarla (respaldo derivado)');
  // Si vuelve al álbum, vuelve a ser la portada elegida
  await t.store.movePhotos([2], 'a-ojitos');
  assert.deepEqual([t.store.albumById('a-ojitos').coverPhotoId, t.store.albumById('a-ojitos').coverExplicit], [2, true]);
  // Eliminar la foto: la base de datos pone cover_photo_id en NULL (FK) y la derivada ocupa su lugar
  assert.equal((await t.store.deletePhoto(2)).ok, true);
  assert.equal(t.client.tables.albums.find((x) => x.id === 'a-ojitos').cover_photo_id, null, 'FK on delete set null');
  assert.deepEqual([t.store.albumById('a-ojitos').coverPhotoId, t.store.albumById('a-ojitos').count], [7, 2]);
  // Quitar la elegida
  await t.store.setAlbumCover('a-ojitos', 1);
  assert.equal(t.store.albumById('a-ojitos').coverPhotoId, 1);
  assert.equal((await t.store.setAlbumCover('a-ojitos', null)).ok, true);
  assert.deepEqual([t.store.albumById('a-ojitos').coverPhotoId, t.store.albumById('a-ojitos').coverExplicit], [7, false]);
});

test('v2: búsqueda, filtros y alcance por nombre del recuerdo, nombre del álbum, identificador y «sin álbum»', async () => {
  const t = setup();
  await t.store.init();
  const res = () => sortedIds(t.store.getState().results);
  t.store.setQuery({ text: 'niña' }); assert.deepEqual(res(), [1], 'por nombre del recuerdo');
  t.store.setQuery({ text: 'cliente antiguo' }); assert.deepEqual(res(), [5], 'respaldo histórico (title nunca asignado)');
  t.store.setQuery({ text: 'histórico viejo' }); assert.deepEqual(res(), [], 'sin nombre a propósito: el texto histórico no se busca');
  t.store.setQuery({ text: 'parque' }); assert.deepEqual(res(), [3], 'por lugar');
  t.store.setQuery({ text: 'saliditas' }); assert.deepEqual(res(), [], 'el nombre del álbum aún no se conoce (los álbumes no están cargados)');
  await t.store.ensureAlbums();
  assert.deepEqual(res(), [3], 'al cargar los álbumes la búsqueda por su nombre ya funciona');
  t.store.setQuery({ text: 'ojitos' }); assert.deepEqual(res(), [1, 2, 7], 'por nombre de álbum (y por el título de 7)');
  t.store.clearFilters();
  t.store.setQuery({ album: 'a-ojitos' }); assert.deepEqual(res(), [1, 2, 7], 'por identificador');
  t.store.setQuery({ album: 'OJITOS' }); assert.deepEqual(res(), [1, 2, 7], 'compatibilidad: por nombre del álbum');
  t.store.setQuery({ album: NO_ALBUM_KEY }); assert.deepEqual(res(), [4, 5, 6], '«Sin álbum»');
  assert.deepEqual(activeFilters(t.store.getState().query, { albumLabel: t.store.albumLabel })[0].label, 'Sin álbum');
  t.store.setQuery({ album: 'a-ojitos' });
  assert.equal(activeFilters(t.store.getState().query, { albumLabel: t.store.albumLabel })[0].label, 'Ojitos');
  t.store.clearFilters();
  t.store.openScope({ type: 'album', value: 'a-salidas' }); assert.deepEqual(res(), [3]);
  t.store.closeScope();
  // Grupos: solo álbumes con recuerdos en los resultados, con su nombre real; los sin álbum NO forman un grupo falso
  const groups = t.store.groups.albums();
  assert.deepEqual(groups.map((g) => g.label).sort(), ['Ojitos', 'Saliditas']);
  assert.ok(groups.every((g) => g.id && g.legacy === false && g.count === g.items.length && g.cover));
  assert.equal(groups.reduce((n, g) => n + g.count, 0), 4, 'las 3 fotos sin álbum no están en ningún grupo');
});

test('v2: el texto histórico `album` no se acepta al escribir (ni se espeja): se informa en ignored y no sale ninguna petición', async () => {
  const t = await ready();
  const r = await t.store.updatePhoto(1, { album: 'Texto viejo' });
  assert.equal(r.ok, true); assert.equal(r.unchanged, true); assert.deepEqual(r.ignored, ['album']);
  assert.equal(t.client.writes().length, 0);
  const mixed = await t.store.updatePhoto(1, { album: 'Texto viejo', title: 'Solo el nombre' });
  assert.equal(mixed.ok, true); assert.deepEqual(mixed.ignored, ['album']);
  assert.deepEqual(t.client.writes().map((w) => w.payload), [{ title: 'Solo el nombre' }]);
  assert.equal(t.client.tables.photos.find((p) => p.id === 1).album, 'Ojitos', 'la columna histórica nunca se sobrescribe');
  const legacyId = await t.store.updatePhoto(1, { album_id: 'legacy:ojitos' });
  assert.equal(legacyId.ok, false); assert.equal(legacyId.code, 'albums_unavailable');
  assert.deepEqual(buildUpdate({ album: 'x', title: 'y', album_id: 'z' }, {}, 'v2').db, { title: 'y', album_id: 'z' });
  assert.deepEqual(buildUpdate({ album: 'x', title: 'y', album_id: 'z' }, {}, 'legacy').db, { album: 'x' });
  assert.deepEqual(buildUpdate({ title: 'y', album_id: 'z' }, {}, 'legacy'), { db: { album: 'y' }, mapTouched: false, ignored: ['album_id'] }, 'legacy: el nombre del recuerdo ES album');
  assert.equal(buildUpdate({ title: 'x'.repeat(200) }, {}, 'v2').error.code, 'invalid_title');
});

test('v2: autor, fecha de subida, id y archivo siguen protegidos al editar nombre y álbum (la base de datos conserva los suyos)', async () => {
  const t = await ready();
  const PATCH = { id: 999, created_at: '2001-01-01T00:00:00Z', created_by: 'u2', author_id: 'u2', user_id: 'u2', author_name: 'Intrusa', author_email: 'i@example.com', url: 'https://x/otra.jpg', path: 'recuerdos/otra.jpg' };
  const before = { ...t.store.get(1) };
  const dbBefore = structuredClone(t.client.tables.photos.find((p) => p.id === 1));
  const r = await t.store.updatePhoto(1, { ...PATCH, title: 'Nuevo', album_id: 'a-salidas' });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.ignored].sort(), Object.keys(PATCH).sort());
  assert.deepEqual(t.client.writes().map((w) => w.payload), [{ title: 'Nuevo', album_id: 'a-salidas' }], 'a la base de datos solo llega lo editable');
  for (const k of PROTECTED_FIELDS) {
    assert.equal(t.client.tables.photos.find((p) => p.id === 1)[k], dbBefore[k], `base de datos: ${k}`);
    if (k in before) assert.equal(t.store.get(1)[k], before[k], `memoria: ${k}`);
  }
  assert.equal(authorLine(t.store.get(1)).text, authorLine(before).text);
  assert.deepEqual(uploadedAt(t.store.get(1), { timeZone: 'America/Bogota' }), uploadedAt(before, { timeZone: 'America/Bogota' }));
  assert.equal(t.store.get(1).date, before.date, 'la fecha del recuerdo no cambia al cambiar nombre o álbum');
  for (const list of [UPDATABLE_COLUMNS, UPDATABLE_COLUMNS_V2, UPDATABLE_COLUMNS_LEGACY]) for (const k of PROTECTED_FIELDS) assert.ok(!list.includes(k), k);
  // Álbumes: ningún movimiento de álbum toca autor ni fecha
  await t.store.movePhotos([1, 2, 3], 'a-vacio');
  await t.store.updateAlbum('a-vacio', { name: 'Renombrado' });
  await t.store.deleteAlbum('a-vacio');
  for (const w of t.client.writes()) if (w.table === 'photos') assert.deepEqual(Object.keys(w.payload).sort(), w.payload.title !== undefined ? ['album_id', 'title'] : ['album_id']);
  assert.ok(t.client.tables.photos.every((p) => p.created_by === 'u1' && p.author_name === 'Prueba'));
  assert.equal(t.client.tables.photos.find((p) => p.id === 3).date, '2026-02-13');
});

test('v2: sin sesión ninguna operación de álbumes llega a la red (ni lectura de albums)', async () => {
  const t = setup({ user: null });
  await t.store.init();
  t.client.log.length = 0;
  for (const r of [await t.store.createAlbum({ name: 'X' }), await t.store.updateAlbum('a-ojitos', { name: 'Y' }), await t.store.deleteAlbum('a-ojitos'), await t.store.movePhotos([1], 'a-ojitos'), await t.store.setAlbumCover('a-ojitos', 1)]) {
    assert.equal(r.ok, false); assert.equal(r.code, 'auth_required'); assert.match(r.error, /sesión/i);
  }
  assert.equal(t.client.log.length, 0);
  // Leer los álbumes sí es posible sin sesión (como las fotos)
  assert.equal((await t.store.ensureAlbums()).ok, true);
  assert.equal(t.store.albums().length, 3);
});

test('v2: ensureAlbums con error no rompe nada y permite reintentar; refresh vuelve a leer los álbumes solo si ya estaban cargados', async () => {
  const t = setup();
  await t.store.init();
  t.client.failures.push({ table: 'albums', op: 'select', times: 1, abort: true });
  const bad = await quiet(() => t.store.ensureAlbums());
  assert.equal(bad.ok, false); assert.equal(bad.status, 'error'); assert.match(bad.error, /No pudimos cargar los álbumes/);
  assert.equal(t.store.getState().albums.status, 'error');
  assert.equal(t.store.getState().status, 'ready'); assert.equal(t.store.getState().items.length, 7, 'las fotos siguen ahí');
  assert.deepEqual({ ...t.store.capabilities() }, { independentAlbums: true });
  const ok = await t.store.ensureAlbums();
  assert.equal(ok.ok, true); assert.equal(t.store.getState().albums.status, 'ready');
  t.client.log.length = 0;
  await t.store.refresh();
  assert.deepEqual(t.client.log.map((l) => l.table), ['photos', 'profiles', 'albums'], 'con los álbumes cargados, refresh los actualiza');
  // Otro dispositivo creó un álbum
  t.client.tables.albums.push({ id: 'a-nuevo', name: 'De otro celular', description: null, cover_photo_id: null, created_by: 'u2', created_at: 'x', updated_at: 'x' });
  await t.store.refresh();
  assert.ok(albumNames(t.store).includes('De otro celular'));
  const fresh = setup(); await fresh.store.init(); fresh.client.log.length = 0; await fresh.store.refresh();
  assert.deepEqual(fresh.client.log.map((l) => l.table), ['photos', 'profiles'], 'sin cargar los álbumes, refresh no los pide');
});

test('v2: crear recuerdos escribe title y album_id (nunca album); upload-service arma la fila v2 y el respaldo para esquemas antiguos', async () => {
  let captured = null;
  const loadUpload = async () => ({ createUpload: (args) => { captured = args; return { subscribe() { return () => {}; }, async start() { return { ok: true, done: 0, failed: 0, total: 0, items: [] }; } }; } });
  const t = await ready({ loadUpload });
  await t.store.createPhotos({ files: [], fields: { title: 'Nuestro día', album_id: 'a-ojitos', album: 'x', place: 'Chía' } });
  assert.deepEqual(captured.fields, { place: 'Chía', title: 'Nuestro día', album_id: 'a-ojitos' });
  await t.store.createPhotos({ files: [], fields: { place: 'Chía' } });
  assert.deepEqual(captured.fields, { place: 'Chía', title: null, album_id: null });
  await t.store.createPhotos({ files: [], fields: { title: 'T', album_id: 'legacy:x' } });
  assert.equal(captured.fields.album_id, null, 'un id derivado no es un álbum real');

  // upload-service con dobles: la fila v2 y el respaldo
  const inserted = [];
  const mk = (fields) => createUpload({
    files: [{ name: 'a.jpg', size: 1, lastModified: 1 }], fields, author: { id: 'u1', name: 'Prueba', email: 'p@e.co' },
    deps: {
      photos: {
        async getSession() { return { authed: true, userId: 'u1', email: 'p@e.co' }; },
        publicUrl: (p) => `https://x/${p}`, async uploadFile() { return { ok: true }; }, async findByPath() { return { ok: true, row: null }; },
        async insertPhoto(rowData) { inserted.push(rowData); return { ok: true, row: { id: 50, ...rowData } }; },
      },
      image: { async prepareForUpload() { return { original: new Blob(['x'], { type: 'image/jpeg' }), width: 10, height: 10, ext: 'jpg' }; } },
      location: {}, storage: null,
    },
  });
  const v2 = await mk({ title: '  La niña  ', album_id: 'a-ojitos', place: 'Chía' }).start();
  assert.equal(v2.ok, true);
  assert.equal(inserted[0].title, 'La niña'); assert.equal(inserted[0].album_id, 'a-ojitos'); assert.ok(!('album' in inserted[0]), 'v2 no escribe album');
  const legacy = await mk({ album: 'Nombre y álbum', place: 'Chía' }).start();
  assert.equal(legacy.ok, true);
  assert.equal(inserted[1].album, 'Nombre y álbum'); assert.ok(!('title' in inserted[1]) && !('album_id' in inserted[1]), 'legacy no escribe title ni album_id');
  const noAlbum = await mk({ title: 'Solo nombre', album_id: null }).start();
  assert.equal(noAlbum.ok, true); assert.equal(inserted[2].album_id, null); assert.equal(inserted[2].title, 'Solo nombre');
});

/* ═══ Modo legacy (base de datos sin migrar) ══════════════════════════════════════════════════ */

const legacySetup = (o = {}) => setup({ schema: 'legacy', photos: makePhotos(54), albums: [], ...o });

test('legacy: se comporta como hoy — independentAlbums=false, ensureAlbums NO hace ninguna petición y los álbumes se derivan de `album`', async () => {
  const t = legacySetup();
  await t.store.init();
  assert.deepEqual({ ...t.store.capabilities() }, { independentAlbums: false });
  assert.equal(t.service.getSchema(), 'legacy');
  const r = await t.store.ensureAlbums();
  assert.deepEqual({ ok: r.ok, supported: r.supported, status: r.status }, { ok: true, supported: false, status: 'unsupported' });
  assert.equal(t.client.on('albums').length, 0, 'sin la tabla no se pide nada');
  const al = t.store.albums();
  const withAlbum = t.store.getState().items.filter((i) => i.album);
  assert.ok(al.length > 0 && al.every((a) => a.legacy === true && a.id.startsWith('legacy:') && a.description === null && a.createdAt === null));
  assert.equal(al.reduce((n, a) => n + a.count, 0), withAlbum.length);
  assert.deepEqual(al.map((a) => a.name), [...al.map((a) => a.name)].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true })));
  const first = withAlbum[0];
  assert.equal(t.store.albumOf(first).id, `legacy:${first.album.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()}`);
  assert.equal(t.store.titleOf(first), first.album.trim(), 'en legacy el nombre es album');
  assert.equal(t.store.unalbumed().length, 54 - withAlbum.length);
  const g = t.store.groups.albums();
  assert.ok(g.every((x) => x.legacy === true && x.id && x.label && x.count === x.items.length));
  // El filtro y el alcance siguen siendo por texto (y también aceptan el id derivado)
  t.store.setQuery({ album: first.album });
  assert.ok(t.store.getState().results.length > 0 && t.store.getState().results.every((i) => i.album === first.album || i.album.toLowerCase() === first.album.toLowerCase()));
  t.store.setQuery({ album: albumsIdOf(first) });
  assert.ok(t.store.getState().results.length > 0);
  t.store.setQuery({ album: NO_ALBUM_KEY });
  assert.equal(t.store.getState().results.length, 54 - withAlbum.length);
  assert.equal(t.client.writes().length, 0);
  assert.equal(t.client.reads('albums').length, 0);
  function albumsIdOf(it) { return t.store.albumIdOf(it); }
});

test('legacy: no se puede crear, renombrar, mover ni eliminar álbumes (sin peticiones) y la interfaz recibe un aviso claro', async () => {
  const t = legacySetup();
  await t.store.init();
  t.client.log.length = 0;
  for (const r of [await t.store.createAlbum({ name: 'X' }), await t.store.updateAlbum('legacy:x', { name: 'Y' }), await t.store.deleteAlbum('legacy:x'), await t.store.movePhotos([1], 'legacy:x'), await t.store.setAlbumCover('legacy:x', 1)]) {
    assert.equal(r.ok, false); assert.equal(r.code, 'albums_unavailable'); assert.match(r.error, /todavía no están activados/);
  }
  assert.equal(t.client.log.length, 0);
});

test('legacy: updatePhoto guarda el nombre en `album` (title → album) y descarta album_id; `album` sigue funcionando como siempre', async () => {
  const t = legacySetup();
  await t.store.init();
  const r = await t.store.updatePhoto(1, { title: '  Nombre nuevo  ', album_id: 'x', caption: 'hola' });
  assert.equal(r.ok, true); assert.deepEqual(r.ignored, ['album_id']);
  assert.deepEqual(t.client.writes().map((w) => w.payload), [{ album: 'Nombre nuevo', caption: 'hola' }]);
  assert.equal(t.store.get(1).album, 'Nombre nuevo');
  const old = await t.store.updatePhoto(2, { album: 'Como antes' });
  assert.equal(old.ok, true);
  assert.deepEqual(t.client.writes().at(-1).payload, { album: 'Como antes' });
  assert.ok(!('title' in t.client.tables.photos[0]) && !('album_id' in t.client.tables.photos[0]), 'la base de datos sin migrar no recibe columnas nuevas');
  // crear recuerdos: el nombre va a `album`
  let captured = null;
  const t2 = legacySetup({ loadUpload: async () => ({ createUpload: (args) => { captured = args; return { async start() { return { ok: true, items: [] }; } }; } }) });
  await t2.store.init();
  await t2.store.createPhotos({ files: [], fields: { title: 'Mi nombre', album_id: 'x', place: 'Chía' } });
  assert.deepEqual(captured.fields, { place: 'Chía', album: 'Mi nombre' });
});

test('legacy: tabla vacía y columnas v2 sin tabla albums → el almacén cae a legacy al sondearla (una petición) y recalcula los nombres', async () => {
  // Fotos con title/album_id pero sin tabla albums (migración a medias): se trata como legacy
  const t = setup({ schema: 'legacy', photos: fixture(), albums: [] });
  await t.store.init();
  assert.equal(t.store.capabilities().independentAlbums, true, 'por las columnas parecería v2');
  assert.equal(t.store.titleOf(t.store.get(1)), 'La niña de mis ojos...');
  const r = await t.store.ensureAlbums();
  assert.deepEqual({ ok: r.ok, supported: r.supported, status: r.status }, { ok: true, supported: false, status: 'unsupported' });
  assert.equal(t.client.reads('albums').length, 1);
  assert.equal(t.store.capabilities().independentAlbums, false);
  assert.equal(t.store.titleOf(t.store.get(1)), 'Ojitos', 'sin la tabla, el nombre vuelve a ser album');
  assert.equal(t.store.albums().every((a) => a.legacy), true);
  await t.store.ensureAlbums();
  assert.equal(t.client.reads('albums').length, 1, 'no vuelve a preguntar');
  // Tabla de fotos vacía + base migrada: el modo se descubre al sondear la tabla
  const e = setup({ photos: [], albums: ALBUM_ROWS });
  await e.store.init();
  assert.equal(e.store.capabilities().independentAlbums, false, 'sin filas no se puede saber');
  await e.store.ensureAlbums();
  assert.equal(e.store.capabilities().independentAlbums, true);
  const made = await e.store.createAlbum({ name: 'Primero' });
  assert.equal(made.ok, true);
});

/* ═══ filters-core (puro) ═════════════════════════════════════════════════════════════════════ */

test('filters-core: matchesAlbum / matchesScope / filterItems por identificador, nombre y «sin álbum», en v2 y en legacy', () => {
  const v2 = [row(1, { title: 'Uno', album_id: 'a1', album: 'Ojitos' }), row(2, { title: 'Dos', album_id: null, album: 'Ojitos' }), row(3, { title: 'Tres', album_id: 'a2' })].map((x) => prepareItem(x, { independentAlbums: true }));
  const ctx = { albumNameOf: (it) => ({ a1: 'ojitos', a2: 'saliditas' }[it._ak] || '') };
  assert.deepEqual(ids(filterItems(v2, { album: 'a1' }, null, ctx)), [1]);
  assert.deepEqual(ids(filterItems(v2, { album: 'Ojitos' }, null, ctx)), [1], 'en v2 el texto histórico `album` no forma álbum');
  assert.deepEqual(ids(filterItems(v2, { album: NO_ALBUM_KEY }, null, ctx)), [2]);
  assert.deepEqual(ids(filterItems(v2, { text: 'saliditas' }, null, ctx)), [3], 'busca por el nombre del álbum con ctx');
  assert.deepEqual(ids(filterItems(v2, { text: 'saliditas' })), [], 'sin ctx el nombre del álbum no se conoce');
  assert.deepEqual(ids(filterItems(v2, { text: 'uno ojitos' }, null, ctx)), [1], 'todos los términos: título y nombre del álbum');
  assert.deepEqual(ids(filterItems(v2, {}, { type: 'album', value: 'a2' }, ctx)), [3]);
  assert.equal(matchesScope(v2[0], { type: 'album', value: 'a1' }), true);
  assert.equal(matchesAlbum(v2[1], NO_ALBUM_KEY), true);
  const legacy = [row(1, { album: 'Ojitos' }), row(2, { album: 'ojítos' }), row(3, { album: null })].map((x) => { const { title, album_id, ...rest } = x; return prepareItem(rest); });
  assert.deepEqual(ids(filterItems(legacy, { album: 'OJITOS' })), [1, 2]);
  assert.deepEqual(ids(filterItems(legacy, { album: 'legacy:ojitos' })), [1, 2]);
  assert.deepEqual(ids(filterItems(legacy, { album: NO_ALBUM_KEY })), [3]);
  assert.deepEqual(ids(filterItems(legacy, { text: 'ojitos' })), [1, 2], 'legacy: el nombre/álbum sigue buscándose como siempre');
});

test('filters-core: buildFacets y groupAlbums de v2 usan los álbumes del almacén; legacy no cambia', () => {
  const albums = [{ id: 'a1', name: 'Ojitos', description: null, coverPhotoId: null, count: 2 }, { id: 'a2', name: 'Vacío', description: 'd', coverPhotoId: null, count: 0 }];
  const items = [row(1, { album_id: 'a1', title: 'x', date: '2026-01-01' }), row(2, { album_id: 'a1', title: 'y', date: '2026-03-01' }), row(3, { album_id: null, title: 'z' })].map((x) => prepareItem(x, { independentAlbums: true }));
  assert.deepEqual(buildFacets(items, { independent: true, albums }).albums, [{ id: 'a1', name: 'Ojitos', count: 2 }, { id: 'a2', name: 'Vacío', count: 0 }]);
  assert.deepEqual(buildFacets(items, { independent: true }).albums, [], 'sin álbumes cargados: vacío');
  const g = groupAlbums(items, { independent: true, albums: [{ ...albums[0], coverPhotoId: 1 }, albums[1]] });
  assert.deepEqual(g.map((x) => [x.id, x.label, x.count, x.legacy, x.cover.id, x.coverPhotoId]), [['a1', 'Ojitos', 2, false, 1, 1]], 'solo álbumes con recuerdos; portada elegida');
  assert.equal(groupAlbums(items, { independent: true, albums, includeUnnamed: true, unnamedLabel: 'Sin álbum' }).at(-1).label, 'Sin álbum');
  const legacyItems = [row(1, { album: 'Paseo' }), row(2, { album: 'paseo' })].map((x) => { const { title, album_id, ...rest } = x; return prepareItem(rest); });
  assert.deepEqual(buildFacets(legacyItems).albums, [{ name: 'Paseo', count: 2 }]);
  assert.deepEqual(groupAlbums(legacyItems).map((x) => [x.id, x.legacy, x.label, x.count]), [['legacy:paseo', true, 'Paseo', 2]]);
});

/* ═══ photo-service ═══════════════════════════════════════════════════════════════════════════ */

test('photo-service: las columnas escribibles dependen del esquema detectado (v2: title y album_id, no album; legacy: al revés)', async () => {
  const v2 = setup();
  assert.equal(v2.service.getSchema(), null, 'antes de leer no se sabe');
  await v2.service.fetchPhotos();
  assert.equal(v2.service.getSchema(), 'v2');
  const a = await v2.service.updatePhoto(1, { title: 'x', album_id: 'a-salidas', album: 'viejo', caption: 'k' });
  assert.deepEqual(v2.client.writes()[0].payload, { title: 'x', album_id: 'a-salidas', caption: 'k' });
  assert.deepEqual(a.ignored, ['album']);
  const ins = await v2.service.insertPhoto({ id: 77, url: 'https://x/n.jpg', path: 'recuerdos/n.jpg', title: 'T', album_id: 'a-ojitos', album: 'No debe escribirse', created_by: 'u1', author_name: 'P', author_email: 'p@e.co' });
  assert.equal(ins.ok, true);
  assert.deepEqual(Object.keys(v2.client.writes().at(-1).payload[0]).sort(), ['album_id', 'author_email', 'author_name', 'created_by', 'path', 'title', 'url']);

  const old = legacySetup();
  await old.service.fetchPhotos();
  assert.equal(old.service.getSchema(), 'legacy');
  const b = await old.service.updatePhoto(1, { album: 'x', title: 'y', album_id: 'z' });
  assert.deepEqual(old.client.writes()[0].payload, { album: 'x' });
  assert.deepEqual([...b.ignored].sort(), ['album_id', 'title']);
  await old.service.insertPhoto({ url: 'https://x/n.jpg', path: 'recuerdos/n.jpg', album: 'Nombre', title: 'no', album_id: 'no' });
  assert.deepEqual(Object.keys(old.client.writes().at(-1).payload[0]).sort(), ['album', 'path', 'url']);

  const unknown = setup();
  await unknown.service.updatePhoto(1, { album: 'a', title: 'b', album_id: 'a-ojitos' });
  assert.deepEqual(unknown.client.writes()[0].payload, { album: 'a', title: 'b', album_id: 'a-ojitos' }, 'sin saber el esquema se aceptan las dos listas');
  unknown.service.setSchema('v2');
  assert.equal(unknown.service.getSchema(), 'v2');
  unknown.service.setSchema('inventado');
  assert.equal(unknown.service.getSchema(), 'v2');
  assert.ok(PERSISTED_COLUMNS.includes('title') && PERSISTED_COLUMNS.includes('album_id') && PERSISTED_COLUMNS.includes('album'));
});

test('subscribe: una edición de nombre notifica items; una de álbum notifica albums; el estado es de solo lectura', async () => {
  const t = await ready();
  const log = [];
  t.store.subscribe((_s, ch) => log.push([...ch].sort().join(',')));
  await t.store.updatePhoto(1, { title: 'Otro nombre' });
  await t.store.updateAlbum('a-salidas', { description: 'Cambiada' });
  assert.ok(log[0].includes('items') && !log[0].includes('albums'));
  assert.ok(log.at(-1).includes('albums') && !log.at(-1).includes('items'));
  const s = t.store.getState();
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.albums) && Object.isFrozen(s.capabilities));
  assert.throws(() => { s.capabilities.independentAlbums = false; }, TypeError);
  let seen = null;
  t.store.subscribe((st, ch) => { seen = [st.albums.status, ch.has('albums'), ch.has('capabilities')]; }, { immediate: true });
  assert.deepEqual(seen, ['ready', true, true]);
});
