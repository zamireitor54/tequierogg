// Pruebas de app/gallery/memory-names.js (módulo puro): nombre del recuerdo, álbum, validaciones y portada. Datos simulados.
// Uso: node --test "tests/unit/gallery-memory-names.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  titleOf, albumKeyOf, normalizeName, isV2Row, validateAlbumName, validateAlbumDescription, validateTitle, derivedCover, resolveCover,
  legacyAlbumId, isLegacyId, collapse, clean, NO_ALBUM_KEY, ALBUM_NAME_MAX, ALBUM_DESCRIPTION_MAX, TITLE_MAX,
} from '../../app/gallery/memory-names.js';

test('normalizeName: sin acentos, minúsculas y espacios simples; conserva emojis', () => {
  assert.equal(normalizeName('  Canción   de CUNA 🌙 '), 'cancion de cuna 🌙');
  assert.equal(normalizeName('Ojítos'), normalizeName('ojitos'));
  assert.equal(normalizeName(null), '');
  assert.equal(normalizeName(undefined), '');
});

test('clean / collapse: recorta, colapsa espacios internos y trata lo invisible como vacío', () => {
  assert.equal(clean('  hola  mundo '), 'hola  mundo');
  assert.equal(collapse('  hola   mundo '), 'hola mundo');
  assert.equal(clean('​ ﻿'), '');
  assert.equal(clean(5), '');
  assert.equal(clean(null), '');
});

test('isV2Row: solo cuando la fila trae title y album_id (aunque valgan null)', () => {
  assert.equal(isV2Row({ id: 1, album: 'x' }), false);
  assert.equal(isV2Row({ id: 1, title: null, album_id: null }), true);
  assert.equal(isV2Row({ id: 1, title: 'x' }), false);
  assert.equal(isV2Row(null), false);
});

test('titleOf legacy: el nombre es `album` (recortado) o vacío', () => {
  assert.equal(titleOf({ album: '  Ojitos ' }), 'Ojitos');
  assert.equal(titleOf({ album: null }), '');
  assert.equal(titleOf({}), '');
  assert.equal(titleOf(null), '');
  assert.equal(titleOf({ album: 'Ojitos' }, { independentAlbums: false }), 'Ojitos');
});

test('titleOf v2: el nombre es `title`; `album` solo es respaldo si title nunca se asignó y no hay álbum', () => {
  assert.equal(titleOf({ title: ' La niña de mis ojos... ', album_id: 'a1', album: 'Ojitos' }), 'La niña de mis ojos...');
  assert.equal(titleOf({ title: 'X', album_id: null, album: 'Viejo' }), 'X', 'title manda sobre el histórico');
  assert.equal(titleOf({ title: null, album_id: null, album: 'Escrito por un cliente antiguo' }), 'Escrito por un cliente antiguo', 'respaldo histórico');
  assert.equal(titleOf({ title: null, album_id: 'a1', album: 'Ojitos' }), '', 'si está en un álbum, el texto histórico NO es su nombre (variante B del backfill)');
  assert.equal(titleOf({ title: '', album_id: null, album: 'Viejo' }), '', 'vacío a propósito: no cae al respaldo');
  assert.equal(titleOf({ title: '   ', album_id: null, album: 'Viejo' }), '', 'solo espacios cuenta como vacío a propósito');
  assert.equal(titleOf({ title: null, album_id: null, album: null }), '');
});

test('titleOf: `caps` manda sobre la forma de la fila', () => {
  const v2row = { title: 'Nombre', album_id: null, album: 'Texto viejo' };
  assert.equal(titleOf(v2row, { independentAlbums: false }), 'Texto viejo');
  assert.equal(titleOf({ album: 'Solo legacy' }, { independentAlbums: true }), 'Solo legacy', 'sin title asignado y sin álbum: respaldo');
  assert.equal(titleOf(v2row, { independentAlbums: true }), 'Nombre');
});

test('albumKeyOf: album_id en v2, legacy:<nombre normalizado> en legacy y vacío si no tiene (no se inventa agrupación)', () => {
  assert.equal(albumKeyOf({ title: null, album_id: 'a1' }), 'a1');
  assert.equal(albumKeyOf({ title: null, album_id: 7 }), '7');
  assert.equal(albumKeyOf({ title: 'x', album_id: null, album: 'Ojitos' }), '', 'en v2 el texto histórico no forma álbum');
  assert.equal(albumKeyOf({ album: 'Ojítos ' }), 'legacy:ojitos');
  assert.equal(albumKeyOf({ album: '' }), '');
  assert.equal(albumKeyOf({}), '');
  assert.equal(albumKeyOf({ album: 'Ojitos' }, { independentAlbums: true }), '');
  assert.equal(legacyAlbumId('Ojítos'), 'legacy:ojitos');
  assert.equal(legacyAlbumId('  '), '');
  assert.ok(isLegacyId('legacy:x') && !isLegacyId('a1') && !isLegacyId(null));
  assert.equal(typeof NO_ALBUM_KEY, 'string');
});

test('validateAlbumName: vacío, longitud y duplicados sin distinguir mayúsculas ni acentos', () => {
  const albums = [{ id: 'a1', name: 'Ojitos' }, { id: 'a2', name: 'Saliditas ☀️' }];
  assert.deepEqual(validateAlbumName('  Viaje   a Cartagena ', albums), { ok: true, name: 'Viaje a Cartagena' });
  for (const empty of ['', '   ', null, undefined, '​']) {
    const r = validateAlbumName(empty, albums);
    assert.equal(r.ok, false); assert.equal(r.code, 'empty'); assert.match(r.error, /nombre/i);
  }
  const long = validateAlbumName('x'.repeat(ALBUM_NAME_MAX + 1), albums);
  assert.equal(long.ok, false); assert.equal(long.code, 'too_long');
  assert.equal(validateAlbumName('x'.repeat(ALBUM_NAME_MAX), albums).ok, true);
  for (const dup of ['ojitos', 'OJITOS', 'Ójitos', ' Ojítos  ']) {
    const r = validateAlbumName(dup, albums);
    assert.equal(r.ok, false, dup); assert.equal(r.code, 'duplicate'); assert.equal(r.duplicateId, 'a1'); assert.match(r.error, /Ya existe/);
  }
  assert.equal(validateAlbumName('Ojitos', albums, { exceptId: 'a1' }).ok, true, 'al renombrar, el propio álbum no cuenta');
  assert.equal(validateAlbumName('Ojitos', albums, { exceptId: 'a2' }).ok, false);
  assert.equal(validateAlbumName('Ojitos', albums, { exceptId: 'a1' }).name, 'Ojitos');
  assert.equal(validateAlbumName('Nuevo', undefined).ok, true);
});

test('validateAlbumDescription y validateTitle: opcionales, recortados y acotados', () => {
  assert.deepEqual(validateAlbumDescription(null), { ok: true, value: null });
  assert.deepEqual(validateAlbumDescription('   '), { ok: true, value: null });
  assert.deepEqual(validateAlbumDescription('  Nuestras salidas '), { ok: true, value: 'Nuestras salidas' });
  assert.equal(validateAlbumDescription('x'.repeat(ALBUM_DESCRIPTION_MAX + 1)).ok, false);
  assert.deepEqual(validateTitle('  Un día bonito '), { ok: true, value: 'Un día bonito' });
  assert.deepEqual(validateTitle(''), { ok: true, value: null });
  assert.equal(validateTitle('x'.repeat(TITLE_MAX + 1)).ok, false);
  assert.equal(validateTitle('x'.repeat(TITLE_MAX)).ok, true);
});

const m = (id, o = {}) => ({ id, url: `https://x/${id}.jpg`, _ts: Date.parse(`2026-0${id}-01`), created_at: `2026-0${id}-01T00:00:00Z`, ...o });

test('derivedCover: el recuerdo más reciente con foto; ignora los que no tienen foto; null si no hay', () => {
  assert.equal(derivedCover([m(1), m(3), m(2)]).id, 3);
  assert.equal(derivedCover([m(1), m(5, { url: '' }), m(2)]).id, 2);
  assert.equal(derivedCover([m(5, { url: '' })]), null);
  assert.equal(derivedCover([]), null);
  assert.equal(derivedCover(undefined), null);
  // Empate de fecha: gana el alta más nueva y luego el id mayor
  const a = m(1, { _ts: 5, created_at: '2026-01-01T00:00:00Z' }); const b = m(2, { _ts: 5, created_at: '2026-02-01T00:00:00Z' });
  assert.equal(derivedCover([a, b]).id, 2);
});

test('resolveCover: vale la elegida solo si sigue en el álbum y tiene foto; si no, la derivada', () => {
  const members = [m(1), m(2), m(3)];
  assert.deepEqual({ id: resolveCover(1, members).id, explicit: resolveCover(1, members).explicit }, { id: 1, explicit: true });
  assert.deepEqual({ id: resolveCover('2', members).id, explicit: resolveCover('2', members).explicit }, { id: 2, explicit: true }, 'compara como texto');
  const out = resolveCover(9, members);
  assert.equal(out.id, 3); assert.equal(out.explicit, false, 'la elegida ya no está en el álbum: derivada');
  assert.equal(resolveCover(null, members).id, 3);
  assert.equal(resolveCover(1, [m(1, { url: '' }), m(2)]).id, 2, 'la elegida sin foto no sirve');
  assert.deepEqual(resolveCover(null, []), { item: null, id: null, explicit: false });
});
