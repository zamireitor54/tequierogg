// Pruebas de app/gallery/album-service.js con un cliente de Supabase SIMULADO en memoria (fetch inyectado: sin red, sin credenciales,
// sin escrituras reales). Lo simulado NO prueba el RLS ni la base de datos reales.
// Uso: node --test "tests/unit/gallery-album-service.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlbumService, isMissingTableError, ALBUM_WRITABLE_COLUMNS, ALBUM_PROTECTED_COLUMNS, MOVE_BATCH_SIZE } from '../../app/gallery/album-service.js';
import { createPhotoService } from '../../app/gallery/photo-service.js';
import { albumsFakeClient } from './albums-fake-client.mjs';

const U1 = Object.freeze({ id: 'u1', email: 'prueba@example.com' });
const ALBUMS = [
  { id: 'a-ojitos', name: 'Ojitos', description: null, cover_photo_id: null, created_by: 'u1', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
  { id: 'a-salidas', name: 'Saliditas', description: 'Nuestras salidas', cover_photo_id: null, created_by: 'u1', created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' },
];
const photo = (id, o = {}) => ({ id, url: `https://x/${id}.jpg`, path: `recuerdos/${id}.jpg`, place: null, date: '2026-02-01', caption: null, album: `Viejo ${id}`, title: `Nombre ${id}`, album_id: null, created_at: `2026-01-${String(10 + (id % 18)).padStart(2, '0')}T00:00:00Z`, created_by: 'u1', author_name: 'Prueba', author_email: 'prueba@example.com', ...o });
const many = (n) => Array.from({ length: n }, (_, i) => photo(i + 1));

function setup({ schema = 'v2', user = U1, photos = many(5), albums = ALBUMS, rls } = {}) {
  const client = albumsFakeClient({ schema, photos, albums, user, rls });
  const photosSvc = createPhotoService({ client, win: null, storage: null });
  const svc = createAlbumService({ photos: photosSvc });
  return { client, svc, photosSvc };
}

test('fetchAlbums: lee la tabla ordenada por nombre con UNA petición (y respeta el rango)', async () => {
  const t = setup();
  const r = await t.svc.fetchAlbums();
  assert.equal(r.ok, true); assert.equal(r.missing, false);
  assert.deepEqual(r.data.map((a) => a.name), ['Ojitos', 'Saliditas']);
  const reads = t.client.reads('albums');
  assert.equal(reads.length, 1);
  assert.equal(reads[0].select, '*'); assert.equal(reads[0].order, 'name.asc');
  assert.equal(t.client.writes().length, 0, 'leer no escribe');
});

test('fetchAlbums: sin la tabla (base de datos sin migrar) responde missing:true sin lanzar', async () => {
  const t = setup({ schema: 'legacy', photos: many(3).map(({ title, album_id, ...p }) => p) });
  const r = await t.svc.fetchAlbums();
  assert.equal(r.ok, false); assert.equal(r.missing, true); assert.equal(r.code, 'PGRST205');
  assert.equal(isMissingTableError({ code: '42P01', message: 'relation "albums" does not exist' }), true);
  assert.equal(isMissingTableError({ code: 'PGRST205', message: "Could not find the table 'public.albums' in the schema cache" }), true);
  assert.equal(isMissingTableError({ code: '500', message: 'boom' }), false);
  assert.equal(isMissingTableError(null), false);
});

test('fetchAlbums: un fallo de red no lanza y no se confunde con «tabla inexistente»', async () => {
  const t = setup();
  t.client.failures.push({ table: 'albums', op: 'select', times: 1, abort: true });
  const r = await t.svc.fetchAlbums();
  assert.equal(r.ok, false); assert.equal(r.missing, false);
  t.client.failures.push({ table: 'albums', op: 'select', times: 1, error: { message: 'boom', code: 'XX' }, status: 500 });
  const r2 = await t.svc.fetchAlbums();
  assert.equal(r2.ok, false); assert.equal(r2.missing, false); assert.equal(r2.status, 500);
});

test('createAlbum: valida sin red, escribe nombre, descripción y autor; el duplicado lo rechaza la base de datos', async () => {
  const t = setup();
  const r = await t.svc.createAlbum({ name: '  Viaje   a Cartagena ', description: '  Mar y sol  ' });
  assert.equal(r.ok, true);
  const [w] = t.client.writes();
  assert.equal(w.op, 'insert'); assert.equal(w.table, 'albums');
  assert.deepEqual(w.payload, [{ name: 'Viaje a Cartagena', description: 'Mar y sol', created_by: 'u1' }]);
  assert.equal(r.data.name, 'Viaje a Cartagena');
  assert.match(r.data.id, /^[0-9a-f-]{36}$/);
  // Sin descripción → null
  assert.equal((await t.svc.createAlbum({ name: 'Otro' })).data.description, null);
  // Validaciones: ninguna petición nueva
  const n = t.client.writes().length;
  for (const bad of [{}, { name: '   ' }, { name: 'x'.repeat(200) }, { name: 'Bien', description: 'x'.repeat(600) }]) {
    const e = await t.svc.createAlbum(bad);
    assert.equal(e.ok, false); assert.match(e.code, /^invalid_/); assert.equal(typeof e.error.message, 'string');
  }
  assert.equal(t.client.writes().length, n);
  // Duplicado en la base de datos (índice único lower(btrim(name)))
  const dup = await t.svc.createAlbum({ name: 'ojitos ' });
  assert.equal(dup.ok, false); assert.equal(dup.code, 'duplicate_name'); assert.equal(dup.status, 409); assert.match(dup.error.message, /Ya existe/);
});

test('createAlbum / updateAlbum / deleteAlbum / movePhotos: sin sesión se rechazan antes de salir ninguna petición', async () => {
  const t = setup({ user: null });
  for (const r of [await t.svc.createAlbum({ name: 'X' }), await t.svc.updateAlbum('a-ojitos', { name: 'Y' }), await t.svc.deleteAlbum('a-ojitos'), await t.svc.movePhotos([1], 'a-ojitos')]) {
    assert.equal(r.ok, false); assert.equal(r.code, 'auth_required');
  }
  assert.equal(t.client.on('albums').length, 0);
  assert.equal(t.client.writes().length, 0);
});

test('updateAlbum: solo name, description y cover_photo_id (lista blanca); id, autor y fecha de creación se descartan; no toca photos', async () => {
  assert.deepEqual([...ALBUM_WRITABLE_COLUMNS], ['name', 'description', 'cover_photo_id']);
  for (const k of ALBUM_PROTECTED_COLUMNS) assert.ok(!ALBUM_WRITABLE_COLUMNS.includes(k), k);
  const t = setup({ photos: many(5).map((p, i) => ({ ...p, album_id: i < 3 ? 'a-ojitos' : null })) });
  const r = await t.svc.updateAlbum('a-ojitos', { name: ' Ojitos ♡ ', description: 'Sus ojos', id: 'otro', created_by: 'u2', created_at: '2001-01-01T00:00:00Z', foo: 1 });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.ignored].sort(), ['created_at', 'created_by', 'foo', 'id']);
  const [w] = t.client.writes();
  assert.equal(w.table, 'albums');
  assert.deepEqual(Object.keys(w.payload).sort(), ['description', 'name', 'updated_at']);
  assert.equal(w.payload.name, 'Ojitos ♡');
  assert.deepEqual(w.filters, [['id', 'eq.a-ojitos']]);
  assert.equal(t.client.writes().filter((x) => x.table === 'photos').length, 0, 'renombrar no escribe en photos');
  const row = t.client.tables.albums.find((a) => a.id === 'a-ojitos');
  assert.equal(row.created_by, 'u1'); assert.equal(row.created_at, '2026-01-01T00:00:00Z'); assert.equal(row.id, 'a-ojitos');
  // Solo campos protegidos / nada: sin petición
  const n = t.client.writes().length;
  const none = await t.svc.updateAlbum('a-ojitos', { id: 'x', created_by: 'u2' });
  assert.equal(none.ok, true); assert.equal(none.unchanged, true);
  for (const bad of [null, undefined, 'x', []]) assert.equal((await t.svc.updateAlbum('a-ojitos', bad)).unchanged, true);
  assert.equal(t.client.writes().length, n);
  // Validaciones
  assert.equal((await t.svc.updateAlbum('a-ojitos', { name: '  ' })).code, 'invalid_empty');
  assert.equal((await t.svc.updateAlbum('a-ojitos', { description: 'x'.repeat(600) })).code, 'invalid_description');
  assert.equal(t.client.writes().length, n);
});

test('updateAlbum: nombre repetido (409), portada inexistente (23503), álbum inexistente o RLS (0 filas) → fallos honestos', async () => {
  const t = setup();
  const dup = await t.svc.updateAlbum('a-salidas', { name: 'OJITOS' });
  assert.equal(dup.ok, false); assert.equal(dup.code, 'duplicate_name');
  assert.equal(t.client.tables.albums.find((a) => a.id === 'a-salidas').name, 'Saliditas', 'no cambió nada');
  const cover = await t.svc.updateAlbum('a-salidas', { cover_photo_id: 99999 });
  assert.equal(cover.ok, false); assert.equal(cover.code, 'album_missing');
  const ghost = await t.svc.updateAlbum('no-existe', { name: 'Algo' });
  assert.equal(ghost.ok, false); assert.equal(ghost.code, 'not_updated'); assert.equal(ghost.status, 403);
  const blocked = setup({ rls: { update: false } });
  const denied = await blocked.svc.updateAlbum('a-ojitos', { name: 'Nuevo nombre' });
  assert.equal(denied.ok, false); assert.equal(denied.code, 'not_updated');
  assert.equal(blocked.client.tables.albums[0].name, 'Ojitos');
  assert.equal((await t.svc.updateAlbum('', { name: 'x' })).code, 'not_found');
});

test('updateAlbum: cover_photo_id acepta una foto existente y null para volver a la portada derivada', async () => {
  const t = setup();
  const set = await t.svc.updateAlbum('a-ojitos', { cover_photo_id: 2 });
  assert.equal(set.ok, true); assert.equal(set.data.cover_photo_id, 2);
  const cleared = await t.svc.updateAlbum('a-ojitos', { cover_photo_id: null });
  assert.equal(cleared.ok, true); assert.equal(cleared.data.cover_photo_id, null);
  assert.equal((await t.svc.updateAlbum('a-ojitos', { cover_photo_id: '' })).data.cover_photo_id, null);
});

test('deleteAlbum: borra el álbum, NO los recuerdos (album_id pasa a NULL) y solo toca la tabla albums', async () => {
  const photos = many(6).map((p, i) => ({ ...p, album_id: i < 3 ? 'a-ojitos' : i === 3 ? 'a-salidas' : null }));
  const t = setup({ photos });
  const before = JSON.stringify(t.client.tables.photos.map((p) => [p.id, p.title, p.album, p.created_by, p.created_at, p.url]));
  const r = await t.svc.deleteAlbum('a-ojitos');
  assert.equal(r.ok, true);
  assert.deepEqual(t.client.writes().map((w) => [w.op, w.table]), [['delete', 'albums']], 'una sola petición, a albums');
  assert.equal(t.client.tables.albums.some((a) => a.id === 'a-ojitos'), false);
  assert.equal(t.client.tables.photos.length, 6, 'ningún recuerdo se elimina');
  assert.deepEqual(t.client.tables.photos.map((p) => p.album_id), [null, null, null, 'a-salidas', null, null], 'los de Ojitos quedan sin álbum; los demás intactos');
  assert.equal(JSON.stringify(t.client.tables.photos.map((p) => [p.id, p.title, p.album, p.created_by, p.created_at, p.url])), before, 'títulos, autor, fecha y archivo intactos');
  const again = await t.svc.deleteAlbum('a-ojitos');
  assert.equal(again.ok, false); assert.equal(again.code, 'not_deleted');
  const blocked = setup({ rls: { delete: false } });
  assert.equal((await blocked.svc.deleteAlbum('a-ojitos')).code, 'not_deleted');
  assert.equal(blocked.client.tables.albums.length, 2);
});

test('movePhotos: UNA petición con id=in.(…) que escribe solo album_id', async () => {
  const t = setup({ photos: many(10) });
  const r = await t.svc.movePhotos([1, 2, 3, 3, 4], 'a-ojitos');
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.updatedIds, [1, 2, 3, 4]); assert.deepEqual(r.data.failedIds, []);
  const w = t.client.writes();
  assert.equal(w.length, 1, 'una sola petición en lote');
  assert.equal(w[0].table, 'photos'); assert.equal(w[0].op, 'update');
  assert.deepEqual(w[0].payload, { album_id: 'a-ojitos' }, 'solo album_id (ni título, ni autor, ni fecha, ni archivo)');
  assert.deepEqual(w[0].filters, [['id', 'in.(1,2,3,4)']]);
  assert.deepEqual(t.client.tables.photos.map((p) => p.album_id).slice(0, 5), ['a-ojitos', 'a-ojitos', 'a-ojitos', 'a-ojitos', null]);
  assert.deepEqual(t.client.tables.photos.slice(0, 4).map((p) => p.title), ['Nombre 1', 'Nombre 2', 'Nombre 3', 'Nombre 4'], 'los nombres no cambian al mover');
  // Retirar del álbum (null)
  const out = await t.svc.movePhotos([1, 2], null);
  assert.equal(out.ok, true);
  assert.deepEqual(t.client.writes().at(-1).payload, { album_id: null });
  assert.equal(t.client.tables.photos[0].album_id, null);
});

test('movePhotos: lotes acotados (MOVE_BATCH_SIZE), fallo parcial con los lotes siguientes sin intentar', async () => {
  assert.equal(MOVE_BATCH_SIZE, 100);
  const t = setup({ photos: many(250) });
  const ok = await t.svc.movePhotos(Array.from({ length: 250 }, (_, i) => i + 1), 'a-ojitos');
  assert.equal(ok.ok, true); assert.equal(ok.data.updatedIds.length, 250);
  assert.deepEqual(t.client.writes().map((w) => w.filters[0][1].split(',').length), [100, 100, 50], 'tres lotes de 100, 100 y 50');
  // El segundo lote falla: el primero ya se guardó
  const t2 = setup({ photos: many(250) });
  t2.client.failures.push({ table: 'photos', op: 'update', times: 1, skip: 1, error: { message: 'boom', code: 'XX' }, status: 500 });
  const bad = await t2.svc.movePhotos(Array.from({ length: 250 }, (_, i) => i + 1), 'a-ojitos');
  assert.equal(bad.ok, false); assert.equal(bad.partial, true);
  assert.equal(bad.data.updatedIds.length, 100); assert.equal(bad.data.failedIds.length, 150);
  assert.equal(t2.client.writes().length, 2, 'después del fallo no se intenta el tercer lote');
});

test('movePhotos: álbum inexistente (FK), RLS (0 filas), ids vacíos, id legacy y sesión', async () => {
  const t = setup({ photos: many(3) });
  const fk = await t.svc.movePhotos([1], 'no-existe');
  assert.equal(fk.ok, false); assert.equal(fk.code, 'album_missing'); assert.deepEqual(fk.data.failedIds, [1]);
  assert.equal(t.client.tables.photos[0].album_id, null);
  const empty = await t.svc.movePhotos([], 'a-ojitos');
  assert.equal(empty.ok, true); assert.equal(empty.unchanged, true);
  assert.equal((await t.svc.movePhotos([null, undefined, ''], 'a-ojitos')).unchanged, true);
  const legacy = await t.svc.movePhotos([1], 'legacy:ojitos');
  assert.equal(legacy.ok, false); assert.equal(legacy.code, 'albums_unavailable');
  assert.equal(t.client.writes().length, 1, 'solo salió la petición del álbum inexistente');
  const blocked = setup({ photos: many(3), rls: { update: false } });
  const denied = await blocked.svc.movePhotos([1, 2], 'a-ojitos');
  assert.equal(denied.ok, false); assert.equal(denied.code, 'not_updated'); assert.deepEqual(denied.data.failedIds, [1, 2]);
});

test('el servicio nunca escribe columnas protegidas de photos ni de albums (revisión de todas las escrituras de un ciclo completo)', async () => {
  const t = setup({ photos: many(8) });
  const c = await t.svc.createAlbum({ name: 'Ciclo' });
  await t.svc.updateAlbum(c.data.id, { name: 'Ciclo 2', cover_photo_id: 3 });
  await t.svc.movePhotos([1, 2, 3], c.data.id);
  await t.svc.movePhotos([1], null);
  await t.svc.deleteAlbum(c.data.id);
  for (const w of t.client.writes()) {
    if (w.table === 'photos') assert.deepEqual(Object.keys(w.payload), ['album_id'], 'photos solo recibe album_id');
    if (w.table === 'albums' && w.op === 'update') assert.ok(Object.keys(w.payload).every((k) => [...ALBUM_WRITABLE_COLUMNS, 'updated_at'].includes(k)));
    if (w.table === 'albums' && w.op === 'insert') assert.ok(Object.keys(w.payload[0]).every((k) => ['name', 'description', 'created_by'].includes(k)));
  }
  assert.equal(t.client.tables.photos.length, 8);
  assert.ok(t.client.tables.photos.every((p) => p.title === `Nombre ${p.id}` && p.created_by === 'u1' && p.author_name === 'Prueba'));
});
