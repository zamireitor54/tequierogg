// Pruebas de app/gallery/albums-core.js (módulo puro): textos de confirmación, reglas de selección, plan para deshacer, composición de las
// tarjetas de Álbumes, candidatos del selector y validación del formulario. Datos simulados; ni DOM ni red.
// Uso: node --test "tests/unit/gallery-albums-admin.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_NOTE, plural, memoriesText, photosText, quoted, albumCountLabel, albumHeaderMeta, unalbumedLinkLabel, albumsCountText, albumSig,
  moveMessage, partialMessage, deleteAlbumMessage, planUndo, toggleId, pruneIds, selectionLabel, selectionActions, menuItemsFor,
  composeAlbumTiles, isFiltering, matchesMemory, pickerCandidates, pickerSummary, pickerSubmitLabel, checkAlbumForm, failureFor, actionFailure,
  NO_ALBUM_KEY, ALBUM_NAME_MAX,
} from '../../app/gallery/albums-core.js';

test('plurales y textos de cantidad', () => {
  assert.equal(plural(1, 'foto', 'fotos'), '1 foto');
  assert.equal(plural(0, 'foto', 'fotos'), '0 fotos');
  assert.equal(memoriesText(2), '2 recuerdos');
  assert.equal(photosText(1), '1 foto');
  assert.equal(albumsCountText(1), '1 álbum');
  assert.equal(albumsCountText(3), '3 álbumes');
  assert.equal(quoted('  Ojitos '), '“Ojitos”');
  assert.equal(unalbumedLinkLabel(12), 'Ver recuerdos sin álbum (12)');
});

test('albumCountLabel y albumHeaderMeta: «N de M» solo cuando hay filtros', () => {
  assert.equal(albumCountLabel(5, 5), '5 fotos');
  assert.equal(albumCountLabel(5), '5 fotos');
  assert.equal(albumCountLabel(2, 5), '2 de 5 fotos');
  assert.equal(albumCountLabel(1, 1), '1 foto');
  assert.equal(albumHeaderMeta({ shown: 12, total: 12, range: 'jun 2025 – ago 2026' }), '12 recuerdos · jun 2025 – ago 2026');
  assert.equal(albumHeaderMeta({ shown: 2, total: 12 }), '2 de 12 recuerdos');
  assert.equal(albumHeaderMeta({ shown: 0, total: 0 }), '0 recuerdos');
});

test('albumSig cambia con nombre, descripción, cantidad y portada', () => {
  const a = { id: 'a1', name: 'Ojitos', description: null, count: 3, coverPhotoId: 7, coverExplicit: true };
  const base = albumSig(a);
  assert.notEqual(albumSig({ ...a, name: 'Ojitos 2' }), base);
  assert.notEqual(albumSig({ ...a, description: 'x' }), base);
  assert.notEqual(albumSig({ ...a, count: 4 }), base);
  assert.notEqual(albumSig({ ...a, coverPhotoId: 8 }), base);
  assert.equal(albumSig({ ...a }), base);
  assert.equal(albumSig(null), '');
});

test('moveMessage: añadir, mover, quitar y los casos sin cambios, en singular y plural', () => {
  assert.equal(moveMessage({ kind: 'add', moved: 3, albumName: 'Ojitos' }), '3 recuerdos añadidos a “Ojitos”');
  assert.equal(moveMessage({ kind: 'add', moved: 1, albumName: 'Ojitos' }), '1 recuerdo añadido a “Ojitos”');
  assert.equal(moveMessage({ kind: 'move', moved: 3, toName: 'Ojitos' }), '3 recuerdos movidos a “Ojitos”');
  assert.equal(moveMessage({ kind: 'move', moved: 1, toName: 'Saliditas' }), '1 recuerdo movido a “Saliditas”');
  assert.equal(moveMessage({ kind: 'move', moved: 2 }), '2 recuerdos quedaron sin álbum');
  assert.equal(moveMessage({ kind: 'move', moved: 1 }), '1 recuerdo quedó sin álbum');
  assert.equal(moveMessage({ kind: 'remove', moved: 1, albumName: 'Ojitos' }), '1 recuerdo quitado de “Ojitos”. Sigue en tu galería.');
  assert.equal(moveMessage({ kind: 'remove', moved: 4, albumName: 'Ojitos' }), '4 recuerdos quitados de “Ojitos”. Siguen en tu galería.');
  assert.equal(moveMessage({ kind: 'add', moved: 0, albumName: 'Ojitos' }), 'Esos recuerdos ya estaban en “Ojitos”.');
  assert.equal(moveMessage({ kind: 'remove', moved: 0, albumName: 'Ojitos' }), 'Esos recuerdos no estaban en ningún álbum.');
});

test('partialMessage y deleteAlbumMessage', () => {
  assert.equal(partialMessage(2, 1), 'Se movieron 2, pero 1 no se pudo guardar. Inténtalo de nuevo.');
  assert.equal(partialMessage(1, 3), 'Se movió 1, pero 3 no se pudieron guardar. Inténtalo de nuevo.');
  assert.equal(deleteAlbumMessage({ count: 5 }), 'Los recuerdos no se borran; quedarán sin álbum.');
  assert.equal(deleteAlbumMessage({ count: 1 }), 'Los recuerdos no se borran; quedarán sin álbum.');
  assert.match(deleteAlbumMessage({ count: 0 }), /vacío/);
});

test('planUndo: cada recuerdo vuelve a su álbum, en un lote por álbum; los que ya estaban en el destino no se revierten', () => {
  const prev = [{ id: 1, albumId: 'A' }, { id: 2, albumId: 'B' }, { id: 3, albumId: null }, { id: 4, albumId: 'A' }, { id: 5, albumId: 'C' }];
  assert.deepEqual(planUndo(prev, 'C'), [{ albumId: 'A', ids: [1, 4] }, { albumId: 'B', ids: [2] }, { albumId: null, ids: [3] }]);
  assert.deepEqual(planUndo(prev, null), [{ albumId: 'A', ids: [1, 4] }, { albumId: 'B', ids: [2] }, { albumId: 'C', ids: [5] }]);
  assert.deepEqual(planUndo([{ id: 9, albumId: 'A' }], 'A'), []);
  assert.deepEqual(planUndo([], 'A'), []);
  assert.deepEqual(planUndo(null, 'A'), []);
  // ids numéricos y de texto se tratan igual para el destino
  assert.deepEqual(planUndo([{ id: 1, albumId: 7 }], '7'), []);
});

test('selección: alternar, depurar y etiqueta', () => {
  let s = new Set();
  s = toggleId(s, 5);
  assert.deepEqual([...s], ['5']);
  s = toggleId(s, '5');
  assert.equal(s.size, 0);
  const a = toggleId(toggleId(new Set(), 1), 2);
  assert.equal(pruneIds(a, new Set(['1', '2', '3'])), a, 'sin cambios: el mismo conjunto');
  assert.deepEqual([...pruneIds(a, new Set(['2']))], ['2']);
  assert.deepEqual([...pruneIds(a, ['1'])], ['1']);
  assert.equal(selectionLabel(0), 'Elige recuerdos');
  assert.equal(selectionLabel(1), '1 seleccionado');
  assert.equal(selectionLabel(3), '3 seleccionados');
});

test('selectionActions: quitar y portada solo dentro de un álbum; portada solo con uno', () => {
  assert.deepEqual(selectionActions({ count: 0, inAlbum: true }), { move: false, remove: false, cover: false, showRemove: true, showCover: true });
  assert.deepEqual(selectionActions({ count: 1, inAlbum: true }), { move: true, remove: true, cover: true, showRemove: true, showCover: true });
  assert.equal(selectionActions({ count: 3, inAlbum: true }).cover, false);
  assert.equal(selectionActions({ count: 3, inAlbum: true }).remove, true);
  const free = selectionActions({ count: 2, inAlbum: false });
  assert.deepEqual([free.move, free.remove, free.cover, free.showRemove, free.showCover], [true, false, false, false, false]);
});

test('menuItemsFor: Cambiar portada deshabilitado en un álbum vacío', () => {
  const full = menuItemsFor({ count: 3 });
  assert.deepEqual(full.map((i) => i.id), ['add', 'rename', 'cover', 'delete']);
  assert.equal(full.find((i) => i.id === 'cover').disabled, false);
  assert.equal(full.find((i) => i.id === 'delete').danger, true);
  const empty = menuItemsFor({ count: 0 });
  assert.equal(empty.find((i) => i.id === 'cover').disabled, true);
  assert.match(empty.find((i) => i.id === 'cover').hint, /Añade recuerdos/);
});

const A = (id, name, count, extra = {}) => ({ id, name, count, description: null, coverPhotoId: null, coverExplicit: false, createdAt: '2026-01-01T00:00:00.000Z', legacy: false, ...extra });
const G = (id, count, extra = {}) => ({ id, key: id, label: id, count, cover: { id: `c-${id}` }, from: '2026-01-02', to: '2026-02-03', items: [], ...extra });

test('composeAlbumTiles sin filtros: todos los álbumes (vacíos primero, el último creado arriba), con su cantidad real', () => {
  const albums = [A('a', 'Ojitos', 3), A('b', 'Vacío viejo', 0, { createdAt: '2026-01-01T00:00:00.000Z' }), A('c', 'Una sola', 1), A('d', 'Vacío nuevo', 0, { createdAt: '2026-05-01T00:00:00.000Z' })];
  const groups = [G('c', 1), G('a', 3)];                                 // el orden de los grupos manda entre los que tienen recuerdos
  const tiles = composeAlbumTiles({ albums, groups, query: { text: '' } });
  assert.deepEqual(tiles.map((t) => t.id), ['d', 'b', 'c', 'a']);
  assert.deepEqual(tiles.map((t) => [t.count, t.total, t.empty]), [[0, 0, true], [0, 0, true], [1, 1, false], [3, 3, false]]);
  assert.equal(tiles[3].cover.id, 'c-a');
  assert.equal(tiles[0].cover, null);
});

test('composeAlbumTiles con filtros: solo álbumes con resultados («N de M»); un vacío solo si lo único activo es el texto y coincide', () => {
  const albums = [A('a', 'Ojitos', 5), A('b', 'Saliditas', 4), A('e', 'Ojos vacíos', 0)];
  const groups = [G('a', 2)];
  const byPlace = composeAlbumTiles({ albums, groups, query: { text: '', place: 'Cartagena' } });
  assert.deepEqual(byPlace.map((t) => [t.id, t.count, t.total]), [['a', 2, 5]]);
  const byText = composeAlbumTiles({ albums, groups, query: { text: 'ojo' } });
  assert.deepEqual(byText.map((t) => t.id), ['e', 'a'], 'un álbum vacío cuyo nombre coincide con la búsqueda sí aparece');
  const mixed = composeAlbumTiles({ albums, groups, query: { text: 'ojo', year: '2026' } });
  assert.deepEqual(mixed.map((t) => t.id), ['a']);
  assert.equal(isFiltering({ text: '  ' }), false);
  assert.equal(isFiltering({ album: NO_ALBUM_KEY }), true);
});

test('matchesMemory busca por clave del recuerdo y por nombre del álbum, sin acentos', () => {
  const it = { _key: 'la nina de mis ojos\nbogota' };   // la clave del almacén ya viene normalizada (sin acentos)
  assert.equal(matchesMemory(it, 'NIÑA ojos'), true);
  assert.equal(matchesMemory(it, 'ojitos', 'Ojítos'), true);
  assert.equal(matchesMemory(it, 'ojitos'), false);
  assert.equal(matchesMemory(it, '   '), true);
  assert.equal(matchesMemory({}, 'x'), false);
});

test('pickerCandidates: excluye lo que ya está en el álbum; los conteos no dependen del filtro ni del texto', () => {
  const items = [
    { id: 1, album_id: null, _key: 'playa' }, { id: 2, album_id: 'A', _key: 'parque' }, { id: 3, album_id: 'B', _key: 'cine' },
    { id: 4, album_id: null, _key: 'cine centro' }, { id: 5, album_id: 'B', _key: 'cena' },
  ];
  const albumIdOf = (it) => (it.album_id ? String(it.album_id) : null);
  const albumNameOf = (it) => ({ A: 'Ojitos', B: 'Saliditas' })[it.album_id] || '';
  const base = { items, albumId: 'A', albumIdOf, albumNameOf };
  const all = pickerCandidates({ ...base, filter: 'all' });
  assert.deepEqual(all.list.map((i) => i.id), [1, 3, 4, 5]);
  assert.deepEqual([all.freeCount, all.allCount], [2, 4]);
  const free = pickerCandidates({ ...base, filter: 'free' });
  assert.deepEqual(free.list.map((i) => i.id), [1, 4]);
  assert.deepEqual([free.freeCount, free.allCount], [2, 4]);
  const cine = pickerCandidates({ ...base, filter: 'all', text: 'cine' });
  assert.deepEqual(cine.list.map((i) => i.id), [3, 4]);
  assert.deepEqual([cine.freeCount, cine.allCount], [2, 4]);
  const byAlbum = pickerCandidates({ ...base, filter: 'all', text: 'salidita' });
  assert.deepEqual(byAlbum.list.map((i) => i.id), [3, 5], 'también se busca por el nombre del álbum al que pertenecen');
  assert.deepEqual(pickerCandidates({ ...base, filter: 'free', text: 'salidita' }).list, []);
});

test('pickerSummary y etiquetas del botón', () => {
  assert.equal(pickerSummary({ count: 0, moving: 0 }), 'Ninguno seleccionado');
  assert.equal(pickerSummary({ count: 1, moving: 0 }), '1 seleccionado');
  assert.equal(pickerSummary({ count: 4, moving: 0 }), '4 seleccionados');
  assert.equal(pickerSummary({ count: 3, moving: 1 }), '3 seleccionados · 1 se moverá desde otro álbum');
  assert.equal(pickerSummary({ count: 3, moving: 2 }), '3 seleccionados · 2 se moverán desde otros álbumes');
  assert.equal(pickerSubmitLabel(0), 'Añadir');
  assert.equal(pickerSubmitLabel(5), 'Añadir (5)');
});

test('checkAlbumForm: mismas reglas que el almacén (vacío, largo, duplicado sin mayúsculas ni acentos, descripción)', () => {
  const albums = [A('a', 'Ojitos', 1), A('b', 'Cielo', 2)];
  assert.equal(checkAlbumForm({ name: '  ', description: '', albums }).ok, false);
  assert.match(checkAlbumForm({ name: '  ', description: '', albums }).errors.name, /Escribe un nombre/);
  const dup = checkAlbumForm({ name: '  OJÍTOS ', description: '', albums });
  assert.equal(dup.ok, false);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.duplicateId, 'a');
  assert.match(dup.errors.name, /Ya existe un álbum llamado «Ojitos»/);
  assert.equal(checkAlbumForm({ name: 'ojitos', description: '', albums, exceptId: 'a' }).ok, true, 'renombrar conservando su propio nombre no es duplicado');
  assert.equal(checkAlbumForm({ name: 'x'.repeat(ALBUM_NAME_MAX + 1), description: '', albums }).ok, false);
  const ok = checkAlbumForm({ name: '  Viaje   a  Cartagena ', description: '  Mar  ', albums });
  assert.deepEqual([ok.ok, ok.name, ok.description], [true, 'Viaje a Cartagena', 'Mar']);
  assert.equal(checkAlbumForm({ name: 'Bien', description: 'y'.repeat(501), albums }).ok, false);
  assert.equal(checkAlbumForm({ name: 'Bien', description: '   ', albums }).description, null);
});

test('failureFor: cada código del almacén se muestra donde corresponde y solo los fallos de red piden reintento', () => {
  assert.deepEqual(failureFor({ code: 'duplicate_name', error: 'Ya existe un álbum llamado «Ojitos».', duplicateId: 'a' }), { target: 'name', message: 'Ya existe un álbum llamado «Ojitos».', kind: 'duplicate', duplicateId: 'a' });
  assert.equal(failureFor({ code: 'invalid_name', error: 'Escribe un nombre para el álbum.' }).target, 'name');
  assert.equal(failureFor({ code: 'invalid_description', error: 'Larga.' }).target, 'description');
  const auth = failureFor({ code: 'auth_required', error: 'x' });
  assert.deepEqual([auth.target, auth.kind], ['banner', 'auth']);
  assert.equal(failureFor({ code: 'albums_unavailable', error: 'x' }).message, ADMIN_NOTE);
  const net = failureFor({ code: 'create_failed', error: 'No pudimos guardar el álbum. Inténtalo de nuevo.' });
  assert.deepEqual([net.target, net.kind, net.message], ['banner', 'retry', 'No pudimos guardar el álbum. Inténtalo de nuevo.']);
  assert.equal(failureFor(null).kind, 'retry');
});

test('actionFailure: sesión, modo sin migrar, parcial y texto del almacén', () => {
  assert.match(actionFailure({ code: 'auth_required' }), /sesión terminó/);
  assert.equal(actionFailure({ code: 'albums_unavailable' }), ADMIN_NOTE);
  assert.equal(actionFailure({ code: 'move_failed', partial: true, moved: 2, failed: 1 }), 'Se movieron 2, pero 1 no se pudo guardar. Inténtalo de nuevo.');
  assert.equal(actionFailure({ code: 'move_failed', error: 'No pudimos mover los recuerdos.' }), 'No pudimos mover los recuerdos.');
  assert.equal(actionFailure({}, 'Plan B'), 'Plan B');
});
