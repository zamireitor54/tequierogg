// Pruebas de la lógica pura de los formularios de Recuerdos 2.0 (sin navegador): utilidades de app/gallery/form-fields.js que usa el
// editor de un recuerdo (createMemoryEditor, app/gallery/form.js). El comportamiento con DOM, foco, teclado y Supabase simulado se prueba en
// tests/e2e/gallery-form.mjs y tests/e2e/gallery-panel-edit.mjs.  Uso:  node --test tests/unit/gallery-form.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  norm, collapse, plural, num, todayISO, albumIndex, findAlbum, placeList, sameLoc, locationOf, coordsOf, editValues, editPatch, nameOf, placesApi, PENDING_ALBUM,
} from '../../app/gallery/form-fields.js';

const ORIG = editValues({ title: 'Parque Fraternidad', place: 'Mosquera 🌷', date: '2026-03-14', caption: 'Primera línea\nSegunda línea 💜' });
const ORIG2 = editValues({ title: 'Nuestro día', albumId: '7', place: 'Mosquera 🌷', date: '2026-03-14', caption: 'Hola' }, { v2: true });
const LOC = { label: 'Parque Fraternidad, Mosquera', lat: 4.7061, lng: -74.2301 };

/* ── Texto ──────────────────────────────────────────────────────────────────────────────────────── */
test('norm: sin acentos, sin mayúsculas, espacios simples', () => {
  assert.equal(norm('  Cartagená   De  Indias '), 'cartagena de indias');
  assert.equal(norm(null), '');
  assert.equal(norm('Mosquera 🌷'), 'mosquera 🌷');
});

test('collapse: recorta y junta espacios repetidos (los emojis y los saltos sueltos no se tocan)', () => {
  assert.equal(collapse('  parque   fraternidad '), 'parque fraternidad');
  assert.equal(collapse(undefined), '');
  assert.equal(collapse('Noche 🌙'), 'Noche 🌙');
});

test('plural y num', () => {
  assert.equal(plural(1, 'fotografía', 'fotografías'), '1 fotografía');
  assert.equal(plural(3, 'fotografía', 'fotografías'), '3 fotografías');
  assert.equal(plural(0, 'fotografía', 'fotografías'), '0 fotografías');
  assert.ok(Number.isNaN(num(null)) && Number.isNaN(num('')) && Number.isNaN(num(undefined)));
  assert.equal(num('4.5'), 4.5);
  assert.equal(num(0), 0);
});

test('todayISO: AAAA-MM-DD del día local', () => {
  assert.match(todayISO(), /^\d{4}-\d{2}-\d{2}$/);
});

/* ── Álbumes y lugares ─────────────────────────────────────────────────────────────────────────── */
test('albumIndex: no duplica por mayúsculas/acentos/espacios y muestra la grafía más usada', () => {
  const idx = albumIndex([{ album: 'Parque Fraternidad' }, { album: 'parque  fraternidad' }, { album: 'Parque Fraternidad' }, { album: 'Noche' }, { album: '  ' }, { album: null }, {}]);
  assert.equal(idx.length, 2);
  const p = idx.find((a) => a.key === 'parque fraternidad');
  assert.equal(p.name, 'Parque Fraternidad');
  assert.equal(p.count, 3);
  assert.equal(p.variants.length, 2);
});

test('findAlbum: coincidencia exacta o por grafía; sin texto o sin coincidencia es null', () => {
  const idx = albumIndex([{ album: 'Parque Fraternidad' }, { album: 'Viaje' }]);
  assert.equal(findAlbum('', idx), null);
  assert.equal(findAlbum('Otro', idx), null);
  assert.deepEqual(findAlbum('Parque Fraternidad', idx), { name: 'Parque Fraternidad', count: 1, exact: true });
  assert.deepEqual(findAlbum('parque fraternidad', idx), { name: 'Parque Fraternidad', count: 1, exact: false });
});

test('placeList: solo lugares reales, sin duplicados por mayúsculas/acentos y con la lista del servicio primero', () => {
  const items = [{ place: 'Chía' }, { place: 'chia' }, { place: 'Mosquera 🌷' }, { place: null }, { place: '  ' }];
  const list = placeList(items, { placeOptions: () => [{ label: 'Funza' }, 'Zona T', { name: 'Mosquera 🌷' }] });
  assert.deepEqual(list, ['Funza', 'Zona T', 'Mosquera 🌷', 'Chía']);
  assert.deepEqual(placeList(items, {}), ['Chía', 'Mosquera 🌷']);
  assert.deepEqual(placeList(items, { placeOptions: () => { throw new Error('servicio caído'); } }), ['Chía', 'Mosquera 🌷']);
});

/* ── Ubicación ──────────────────────────────────────────────────────────────────────────────────── */
test('sameLoc: dos ubicaciones son la misma con el mismo nombre y coordenadas (tolerancia de 1e-7)', () => {
  assert.equal(sameLoc(null, null), true);
  assert.equal(sameLoc(LOC, null), false);
  assert.equal(sameLoc(null, LOC), false);
  assert.equal(sameLoc(LOC, { ...LOC }), true);
  assert.equal(sameLoc(LOC, { ...LOC, lat: LOC.lat + 1e-9 }), true);
  assert.equal(sameLoc(LOC, { ...LOC, lat: LOC.lat + 1e-5 }), false);
  assert.equal(sameLoc(LOC, { ...LOC, label: 'Otro' }), false);
  assert.equal(sameLoc({ label: 'Solo nombre', lat: null, lng: null }, { label: 'Solo nombre', lat: null, lng: null }), true);
});

test('locationOf: la de la base de datos; si faltan coordenadas, la guardada en el dispositivo; si no hay nada, null', () => {
  assert.deepEqual(locationOf({ id: 1, map_location: ' Chía ', map_lat: '4.85', map_lng: -74.05 }, {}), { label: 'Chía', lat: 4.85, lng: -74.05 });
  assert.equal(locationOf({ id: 1 }, {}), null);
  assert.equal(locationOf({ id: 1, map_location: null, map_lat: null, map_lng: null }, {}), null);
  assert.deepEqual(locationOf({ id: 2, map_location: 'Chía' }, {}), { label: 'Chía', lat: null, lng: null });
  const deps = { storedLocation: (id) => (id === 3 ? { label: 'Guardada aquí', lat: 4.1, lng: -74.1 } : null) };
  assert.deepEqual(locationOf({ id: 3 }, deps), { label: 'Guardada aquí', lat: 4.1, lng: -74.1 });
  assert.equal(locationOf({ id: 4 }, deps), null);
  // un servicio que falla no rompe nada
  assert.equal(locationOf({ id: 5 }, { storedLocation: () => { throw new Error('x'); } }), null);
});

test('coordsOf: cinco decimales o vacío', () => {
  assert.equal(coordsOf(LOC), '4.70610, -74.23010');
  assert.equal(coordsOf({ label: 'x', lat: null, lng: null }), '');
  assert.equal(coordsOf(null), '');
});

/* ── Valores y parche de la edición ────────────────────────────────────────────────────────────── */
test('editValues (legacy): espacios al borde fuera, nombre con espacios simples, fecha de 10 caracteres, vacío = cadena vacía', () => {
  assert.deepEqual(editValues({ title: '  a   b ', place: ' Chía ', date: '2026-03-14T00:00:00Z', caption: '  hola \n' }), { title: 'a b', place: 'Chía', date: '2026-03-14', caption: 'hola' });
  assert.deepEqual(editValues({}), { title: '', place: '', date: '', caption: '' });
  assert.deepEqual(editValues(), { title: '', place: '', date: '', caption: '' });
  assert.deepEqual(editValues({ title: null, place: null, date: null, caption: null }), { title: '', place: '', date: '', caption: '' });
});

test('editValues (v2): el nombre es texto libre (solo se recorta) y el álbum viaja aparte (null = sin álbum)', () => {
  assert.deepEqual(editValues({ title: '  a   b ', albumId: 12, place: 'x', date: '2026-03-14', caption: '' }, { v2: true }), { title: 'a   b', album_id: '12', place: 'x', date: '2026-03-14', caption: '' });
  assert.deepEqual(editValues({ title: '', albumId: null }, { v2: true }).album_id, null);
  assert.deepEqual(editValues({ title: 'x', albumId: '' }, { v2: true }).album_id, null);
  assert.equal('album_id' in editValues({ title: 'x' }, { v2: true }), false, 'sin albumId no entra en la comparación');
});

test('nameOf: usa store.titleOf y, sin almacén o si falla, el album histórico', () => {
  assert.equal(nameOf({ titleOf: (it) => `T:${it.title}` }, { title: 'Hola', album: 'viejo' }), 'T:Hola');
  assert.equal(nameOf(null, { album: '  Parque   Fraternidad ' }), 'Parque Fraternidad');
  assert.equal(nameOf({ titleOf: () => { throw new Error('x'); } }, { album: 'Noche' }), 'Noche');
  assert.equal(nameOf({}, {}), '');
});

test('editPatch: sin cambios, parche vacío', () => {
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG }, origLoc: LOC, nextLoc: { ...LOC } }), {});
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG } }), {});
  assert.deepEqual(editPatch({ orig: ORIG2, next: { ...ORIG2 } }), {});
});

test('editPatch: solo lo que cambió, y vacío se guarda como null', () => {
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG, caption: 'Nuevo' }, origLoc: LOC, nextLoc: LOC }), { caption: 'Nuevo' });
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG, caption: '' }, origLoc: LOC, nextLoc: LOC }), { caption: null });
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG, date: '' }, origLoc: LOC, nextLoc: LOC }), { date: null });
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG, title: 'Otro', place: 'Chía' }, origLoc: LOC, nextLoc: LOC }), { title: 'Otro', place: 'Chía' });
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG, place: '' }, origLoc: LOC, nextLoc: LOC }), { place: null });
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG, title: '' }, origLoc: LOC, nextLoc: LOC }), { title: null });
});

test('editPatch (v2): nombre y álbum son independientes — cada uno solo viaja si cambió', () => {
  assert.deepEqual(editPatch({ orig: ORIG2, next: { ...ORIG2, title: 'Otro nombre' } }), { title: 'Otro nombre' });
  assert.deepEqual(editPatch({ orig: ORIG2, next: { ...ORIG2, album_id: '9' } }), { album_id: '9' });
  assert.deepEqual(editPatch({ orig: ORIG2, next: { ...ORIG2, album_id: null } }), { album_id: null }, 'sacar del álbum = null');
  assert.deepEqual(editPatch({ orig: ORIG2, next: { ...ORIG2, title: 'N', album_id: '9' } }), { title: 'N', album_id: '9' });
  assert.deepEqual(editPatch({ orig: ORIG2, next: { ...ORIG2, album_id: PENDING_ALBUM } }), { album_id: PENDING_ALBUM }, 'álbum pendiente de crear');
  // Sin álbum original: elegir uno nuevo SÍ es un cambio; dejarlo en «sin álbum» no.
  const none = editValues({ title: 'x', albumId: null }, { v2: true });
  assert.deepEqual(editPatch({ orig: none, next: { ...none } }), {});
  assert.deepEqual(editPatch({ orig: none, next: { ...none, album_id: '3' } }), { album_id: '3' });
  // Si el álbum no está disponible (tabla ausente) el valor no se envía: ni siquiera compite.
  const { album_id: _drop, ...noAlbum } = ORIG2;
  assert.deepEqual(editPatch({ orig: ORIG2, next: noAlbum }), {});
});

test('editPatch: la ubicación viaja en bloque (map_*) y solo si cambió; quitarla pone las tres a null', () => {
  const moved = { label: 'Chía', lat: 4.8582, lng: -74.0586 };
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG }, origLoc: LOC, nextLoc: moved }), { map_location: 'Chía', map_lat: 4.8582, map_lng: -74.0586 });
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG }, origLoc: LOC, nextLoc: null }), { map_location: null, map_lat: null, map_lng: null });
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG }, origLoc: null, nextLoc: moved }), { map_location: 'Chía', map_lat: 4.8582, map_lng: -74.0586 });
  assert.deepEqual(editPatch({ orig: ORIG, next: { ...ORIG }, origLoc: null, nextLoc: { label: 'Solo nombre', lat: null, lng: null } }), { map_location: 'Solo nombre', map_lat: null, map_lng: null });
});

test('editPatch: SOLO puede contener campos editables (jamás autor, fecha de subida, id, archivo)', () => {
  const EDITABLE = new Set(['title', 'album_id', 'place', 'date', 'caption', 'map_location', 'map_lat', 'map_lng']);
  const everything = editPatch({
    orig: ORIG2,
    next: { title: 'a', album_id: '99', place: 'b', date: '2000-01-01', caption: 'c' },
    origLoc: LOC,
    nextLoc: { label: 'x', lat: 1, lng: 2 },
  });
  assert.deepEqual(new Set(Object.keys(everything)), EDITABLE);
  // aunque a los valores se les cuelguen campos ajenos, el parche no los recoge
  const dirty = { ...ORIG, created_by: 'u9', author_name: 'X', created_at: '2000-01-01', id: 99, url: 'u', path: 'p', caption: 'otro' };
  const p = editPatch({ orig: ORIG, next: dirty });
  assert.deepEqual(p, { caption: 'otro' });
});

test('flujo de un álbum con otra grafía (legacy): sin tocar el campo, no hay cambio', () => {
  // El recuerdo se guardó como «parque  fraternidad» (dos espacios, minúsculas). Abrir el editor y no tocar el nombre no debe
  // reescribirlo: editValues compara contra el valor normalizado de ambos lados.
  const o = editValues({ title: 'parque  fraternidad' });
  const n = editValues({ title: 'parque  fraternidad' });
  assert.deepEqual(editPatch({ orig: o, next: n }), {});
});

/* ── Lugares: catálogo (el del almacén o, sin él, el derivado de los recuerdos) ─────────────────── */
const MEMORIES = [
  { id: 1, place: 'Chía', created_at: '2026-01-01T00:00:00Z', map_lat: 4.86, map_lng: -74.03, map_location: 'Chía, Cundinamarca' },
  { id: 2, place: 'chía', created_at: '2026-01-02T00:00:00Z' },
  { id: 3, place: 'Mosquera 🌷', created_at: '2026-01-03T00:00:00Z' },
  { id: 4, place: 'Casa', created_at: '2026-01-04T00:00:00Z' },
];

test('placesApi (sin almacén de lugares): encuentra, resuelve y sugiere ubicación sin red', () => {
  const api = placesApi({ getState: () => ({ items: MEMORIES }) });
  assert.deepEqual(api.places().map((p) => p.name).sort(), ['Casa', 'Chía', 'Mosquera 🌷']);
  assert.deepEqual(api.match('ch', { limit: 5 }).map((p) => p.name), ['Chía']);
  const nuevo = api.resolve('  Nuestro   rinconcito ');
  assert.equal(nuevo.kind, 'new');
  assert.equal(nuevo.name, 'Nuestro rinconcito');
  const dup = api.resolve('CHIA');
  assert.equal(dup.kind, 'existing');
  assert.equal(dup.name, 'Chía', 'usa la grafía existente (sin duplicar por acentos ni mayúsculas)');
  assert.equal(dup.exact, false);
  assert.equal(api.resolve('   ').kind, 'empty');
  // Un lugar con coordenadas se puede reutilizar en un recuerdo sin ubicación; si ya tiene una, no.
  assert.equal(api.suggest(null, 'Chía').reusable, true);
  assert.equal(api.suggest({ id: 9, map_lat: 1, map_lng: 2 }, 'Chía').reusable, false);
  assert.equal(api.suggest({ id: 9, map_lat: 1, map_lng: 2 }, 'Chía').reason, 'item_has_location');
  assert.equal(api.suggest(null, 'Mosquera 🌷').reason, 'place_without_location', 'un lugar puede existir sin coordenadas');
  assert.equal(api.suggest(null, 'Lugar que no existe').reason, 'unknown_place');
});

test('placesApi (con almacén): delega en store.places / matchPlaces / resolvePlace / suggestLocationFor', () => {
  const calls = [];
  const store = {
    places: () => (calls.push('places'), []),
    matchPlaces: (q, o) => (calls.push(['match', q, o]), []),
    resolvePlace: (t) => (calls.push(['resolve', t]), { kind: 'empty' }),
    suggestLocationFor: (it, n) => (calls.push(['suggest', it, n]), { reusable: false }),
  };
  const api = placesApi(store);
  api.places(); api.match('x', { limit: 3 }); api.resolve('y'); api.suggest(null, 'z');
  assert.deepEqual(calls, ['places', ['match', 'x', { limit: 3 }], ['resolve', 'y'], ['suggest', null, 'z']]);
});

test('PENDING_ALBUM: no se parece a ningún identificador real de álbum', () => {
  assert.equal(typeof PENDING_ALBUM, 'string');
  assert.ok(!/^\d+$/.test(PENDING_ALBUM) && !/^[0-9a-f-]{32,36}$/i.test(PENDING_ALBUM) && !PENDING_ALBUM.startsWith('legacy:'));
});
