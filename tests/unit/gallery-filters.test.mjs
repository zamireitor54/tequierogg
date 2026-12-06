// Pruebas de app/gallery/filters-core.js (funciones puras). Ejecutar:  node --test "tests/unit/gallery-filters.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  normalize, sanitizeSearchText, parseLocalDate, parseDateParts, dateKey, formatDateShort, formatDateLong, formatMonthYear, formatDateRange,
  itemTimestamp, isV2Path, buildSearchKey, prepareItem, matches, matchesScope, filterItems, sortItems, buildFacets,
  groupAlbums, groupDates, groupPlaces, onThisDay, hasActiveFilters, activeFilters, emptyQuery,
} from '../../app/gallery/filters-core.js';
import { makePhotos } from '../e2e/lib/mock-supabase.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const mk = (o) => prepareItem({ url: `https://x/${o.id}.jpg`, created_at: '2026-01-01T00:00:00Z', ...o });
const ids = (list) => list.map((x) => x.id);

/* ── normalize / sanitize ─────────────────────────────────────────────────────────────────── */
test('normalize: sin acentos, minúsculas, espacios simples; conserva emojis', () => {
  assert.equal(normalize('  Cumpleaños   de ZAMIR 🎂 '), 'cumpleanos de zamir 🎂');
  assert.equal(normalize('Bogotá · Usaquén'), 'bogota · usaquen');
  assert.equal(normalize('CANCIÓN'), 'cancion');
  assert.equal(normalize(null), '');
  assert.equal(normalize(undefined), '');
  assert.equal(normalize(42), '42');
});

test('sanitizeSearchText: descarta correos (autocompletado del navegador) y acota la longitud', () => {
  assert.equal(sanitizeSearchText('prueba@example.com'), '');
  assert.equal(sanitizeSearchText('  ella@gmail.com '), '');
  assert.equal(sanitizeSearchText('cumpleaños'), 'cumpleaños');
  assert.equal(sanitizeSearchText('a'.repeat(500)).length, 120);
  assert.equal(sanitizeSearchText(null), '');
});

/* ── Fechas locales ───────────────────────────────────────────────────────────────────────── */
test('parseLocalDate: día local a las 12:00 y rechaza fechas que no existen', () => {
  const d = parseLocalDate('2026-07-13');
  assert.equal(d.getFullYear(), 2026); assert.equal(d.getMonth(), 6); assert.equal(d.getDate(), 13); assert.equal(d.getHours(), 12);
  assert.ok(parseLocalDate('2024-02-29'), 'bisiesto válido');
  for (const bad of ['2026-02-29', '2026-02-30', '2026-13-01', '2026-00-10', '2026-07-00', '2026-7-1', '13/07/2026', '', null, undefined, 20260713, 'hola']) {
    assert.equal(parseLocalDate(bad), null, String(bad));
  }
  assert.equal(parseLocalDate('2026-07-13T10:20:30Z').getDate(), 13, 'solo se mira la parte de fecha');
  assert.deepEqual(parseDateParts('2026-07-13'), { y: 2026, m: 7, d: 13 });
  assert.equal(dateKey('2026-07-13T05:00:00+00:00'), '2026-07-13');
  assert.equal(dateKey('2026-02-31'), '');
});

test('parseLocalDate: sin desfase UTC en ninguna zona horaria (América, Pacífico, UTC+14)', () => {
  const src = pathToFileURL(path.resolve(HERE, '../../app/gallery/filters-core.js')).href;
  const code = `import(${JSON.stringify(src)}).then((m) => { const d = m.parseLocalDate('2026-07-13'); const e = m.itemTimestamp({ date: '2026-03-01' }); console.log(JSON.stringify([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), new Date(e).getDate(), m.formatDateLong('2026-12-31')])); })`;
  for (const tz of ['America/Bogota', 'America/Los_Angeles', 'Pacific/Auckland', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/Madrid', 'UTC']) {
    const r = spawnSync(process.execPath, ['-e', code], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
    assert.equal(r.status, 0, `${tz}: ${r.stderr}`);
    assert.deepEqual(JSON.parse(r.stdout), [2026, 6, 13, 12, 1, '31 de diciembre de 2026'], tz);
  }
});

test('formato de fechas (es-CO)', () => {
  assert.equal(formatDateShort('2026-07-13'), '13 jul 2026');
  assert.equal(formatDateLong('2026-07-13'), '13 de julio de 2026');
  assert.equal(formatDateShort('2026-02-30'), '');
  assert.equal(formatDateLong(''), '');
  assert.equal(formatMonthYear(2026, 12), 'Diciembre de 2026');
  assert.equal(formatMonthYear(2026, 13), '');
  assert.equal(formatDateRange('2026-07-13', '2026-07-13'), '13 jul 2026');
  assert.equal(formatDateRange('2026-07-13', '2026-07-20'), '13 – 20 jul 2026');
  assert.equal(formatDateRange('2026-06-30', '2026-07-02'), '30 jun – 2 jul 2026');
  assert.equal(formatDateRange('2025-12-12', '2026-01-03'), '12 dic 2025 – 3 ene 2026');
  assert.equal(formatDateRange('', ''), '');
});

/* ── Derivados ────────────────────────────────────────────────────────────────────────────── */
test('prepareItem: _ts (día a las 12:00 o alta), _key, _dk, _v2 y _ratio conservado', () => {
  const a = prepareItem({ id: 1, url: 'u', date: '2026-07-13', created_at: '2026-01-02T00:00:00Z', path: 'recuerdos/v2-abc.webp', _ratio: 1.5 });
  assert.equal(a._ts, new Date(2026, 6, 13, 12).getTime());
  assert.equal(a._dk, '2026-07-13');
  assert.equal(a._v2, true);
  assert.equal(a._ratio, 1.5);
  const b = prepareItem({ id: 2, url: 'u', created_at: '2026-01-02T00:00:00Z', path: 'recuerdos/1700000_abc.jpg' });
  assert.equal(b._ts, Date.parse('2026-01-02T00:00:00Z'));
  assert.equal(b._dk, '');
  assert.equal(b._v2, false);
  assert.equal(b._ratio, null);
  assert.equal(itemTimestamp({}), 0);
  assert.equal(isV2Path('', 'https://s/storage/v1/object/public/recuerdos/recuerdos/v2-x1.png?t=1'), true);
  assert.equal(isV2Path('recuerdos/v2.jpg'), false);
});

/* ── Búsqueda ─────────────────────────────────────────────────────────────────────────────── */
const sample = [
  mk({ id: 1, album: 'Cumpleaños de Zamir 🎂', place: 'Funza 🌳', map_location: 'Funza', caption: 'Pastel de más\nY una canción', date: '2026-07-13', author_name: 'Ella' }),
  mk({ id: 2, album: 'Viaje a Cartagena 🌴', place: 'Cartagena de Indias', caption: 'Nos perdimos buscando el café ☕', date: '2025-12-02' }),
  mk({ id: 3, album: null, place: 'Bogotá D.C.', caption: null, date: null, created_at: '2026-05-05T10:00:00Z' }),
  mk({ id: 4, album: 'Viaje a Cartagena 🌴', place: 'Cartagena de Indias', caption: 'Atardecer', date: '2025-12-04' }),
  mk({ id: 5, album: 'Atardecer en la Zona T', place: 'Zona T', caption: 'Año nuevo', date: '2026-01-01' }),
];

test('matches: parcial, sin acentos, todos los términos, todos los campos', () => {
  assert.ok(matches(sample[0], 'cumple'));
  assert.ok(matches(sample[0], 'CUMPLEAÑOS'));
  assert.ok(matches(sample[0], 'cumpleanos'), 'sin tilde encuentra «Cumpleaños»');
  assert.ok(matches(sample[0], 'cancion'), 'mensaje multilínea');
  assert.ok(matches(sample[0], 'pastel cancion'), 'varios términos, aunque estén en líneas distintas');
  assert.ok(!matches(sample[0], 'pastel cartagena'), 'todos los términos');
  assert.ok(matches(sample[0], 'funza'), 'lugar');
  assert.ok(matches(sample[0], 'ella'), 'autor');
  assert.ok(matches(sample[1], '☕'), 'emoji del mensaje');
  assert.ok(matches(sample[1], '🌴'), 'emoji del álbum');
  assert.ok(matches(sample[2], 'bogota'), 'lugar con acento y punto');
  assert.ok(matches(sample[4], 'ano nuevo'), 'ñ se compara como n');
  assert.ok(matches(sample[0], ''), 'sin texto todo coincide');
  assert.ok(matches(sample[0], '   '));
  assert.ok(!matches(sample[0], 'nada de esto'));
});

test('matches: fecha en varios formatos', () => {
  for (const q of ['2026-07-13', '13/07/2026', '13-07-2026', 'julio', 'jul', '2026', '13 jul 2026', '13 de julio de 2026', 'julio 2026', '2026-07']) {
    assert.ok(matches(sample[0], q), q);
  }
  assert.ok(!matches(sample[0], 'agosto'));
  assert.ok(!matches(sample[0], '2025'));
  assert.ok(!matches(sample[2], '2026-05'), 'sin fecha real no se busca por la fecha de alta');
  assert.ok(matches(sample[1], 'diciembre 2025'));
});

test('matches: no busca por correos (ni de autor) y descarta un correo escrito en el buscador', () => {
  const it = mk({ id: 9, author_name: 'Ella', author_email: 'ella@example.com', caption: 'hola' });
  assert.ok(!matches(it, 'example.com'));
  assert.ok(matches(it, 'ella@example.com'), 'un correo en el buscador se ignora: no filtra');
});

test('buildSearchKey: separa los campos para no unir palabras de campos distintos', () => {
  const k = buildSearchKey({ album: 'ab', place: 'cd' });
  assert.ok(!k.includes('abcd'));
});

/* ── Filtros ──────────────────────────────────────────────────────────────────────────────── */
test('filterItems: filtros combinados (texto + lugar + álbum + año + mes + intervalo)', () => {
  assert.deepEqual(ids(filterItems(sample, { text: 'atardecer' })), [4, 5]);
  assert.deepEqual(ids(filterItems(sample, { text: 'atardecer', place: 'zona t' })), [5], 'lugar sin distinguir mayúsculas');
  assert.deepEqual(ids(filterItems(sample, { album: 'viaje a cartagena 🌴' })), [2, 4]);
  assert.deepEqual(ids(filterItems(sample, { album: 'VIAJE A CARTAGENA 🌴', text: 'café' })), [2]);
  assert.deepEqual(ids(filterItems(sample, { place: 'Cartagena de Indias', year: '2025' })), [2, 4]);
  assert.deepEqual(ids(filterItems(sample, { year: '2026' })), [1, 5]);
  assert.deepEqual(ids(filterItems(sample, { year: 2025, month: '12' })), [2, 4]);
  assert.deepEqual(ids(filterItems(sample, { month: 1 })), [5], 'mes sin año = ese mes de cualquier año');
  assert.deepEqual(ids(filterItems(sample, { from: '2025-12-03', to: '2026-01-01' })), [4, 5]);
  assert.deepEqual(ids(filterItems(sample, { from: '2026-01-01', to: '2025-12-03' })), [4, 5], 'desde > hasta se invierte');
  assert.deepEqual(ids(filterItems(sample, { from: '2026-07-13' })), [1]);
  assert.deepEqual(ids(filterItems(sample, { to: '2025-12-02' })), [2]);
  assert.deepEqual(ids(filterItems(sample, { text: 'zzz' })), []);
});

test('filterItems: por fecha solo cuentan fechas reales (un recuerdo sin fecha queda fuera) y sin filtros devuelve todo', () => {
  assert.ok(!ids(filterItems(sample, { year: '2026' })).includes(3));
  assert.ok(!ids(filterItems(sample, { from: '2000-01-01' })).includes(3));
  const all = filterItems(sample, {});
  assert.deepEqual(ids(all), ids(sample));
  assert.notEqual(all, sample, 'devuelve una copia');
  assert.deepEqual(ids(filterItems(sample, { text: '   ', place: '', year: 'abc', month: '13' })), ids(sample), 'valores no válidos no filtran');
});

test('filterItems: alcance (scope) de álbum, lugar y fecha', () => {
  assert.deepEqual(ids(filterItems(sample, {}, { type: 'album', value: 'Viaje a Cartagena 🌴' })), [2, 4]);
  assert.deepEqual(ids(filterItems(sample, {}, { type: 'place', value: 'zona t' })), [5]);
  assert.deepEqual(ids(filterItems(sample, {}, { type: 'date', value: '2025-12' })), [2, 4]);
  assert.deepEqual(ids(filterItems(sample, {}, { type: 'date', value: '2026' })), [1, 5]);
  assert.deepEqual(ids(filterItems(sample, { text: 'atardecer' }, { type: 'album', value: 'Viaje a Cartagena 🌴' })), [4], 'el alcance se suma a los filtros');
  assert.ok(matchesScope(sample[0], null));
});

test('hasActiveFilters / activeFilters / emptyQuery', () => {
  assert.equal(hasActiveFilters(emptyQuery()), false);
  assert.equal(hasActiveFilters({ ...emptyQuery(), sort: 'random', seed: 9 }), false, 'el orden no es un filtro');
  assert.equal(hasActiveFilters({ text: 'a@b.com' }), false, 'un correo se ignora');
  assert.equal(hasActiveFilters({ place: 'x' }), true);
  const q = { ...emptyQuery(), text: 'hola', place: 'Funza 🌳', album: 'Álbum', year: '2026', month: '7', from: '2026-07-01', to: '2026-07-31' };
  const f = activeFilters(q);
  assert.deepEqual(f.map((x) => x.key), ['text', 'place', 'album', 'year', 'month', 'range']);
  assert.equal(f.find((x) => x.key === 'month').label, 'Julio');
  assert.equal(f.find((x) => x.key === 'range').label, '1 – 31 jul 2026');
  assert.deepEqual(f.find((x) => x.key === 'range').patch, { from: '', to: '' });
});

/* ── Orden ────────────────────────────────────────────────────────────────────────────────── */
test('sortItems: recientes y antiguos son inversos exactos; sin fecha usa el alta; no muta', () => {
  const before = ids(sample);
  const recent = sortItems(sample, { sort: 'recent' });
  assert.deepEqual(ids(sample), before, 'no muta la entrada');
  // 1 (13-jul-2026) > 3 (alta 5-may-2026) > 5 (1-ene-2026) > 4 (4-dic-2025) > 2 (2-dic-2025)
  assert.deepEqual(ids(recent), [1, 3, 5, 4, 2]);
  assert.deepEqual(ids(sortItems(sample, { sort: 'oldest' })), [2, 4, 5, 3, 1]);
  assert.deepEqual(ids(sortItems(sample, {})), [1, 3, 5, 4, 2], 'por defecto: más recientes');
});

test('sortItems: desempates estables (mismo día → alta más nueva → posición)', () => {
  const same = [
    mk({ id: 'a', date: '2026-03-03', created_at: '2026-03-04T10:00:00Z' }),
    mk({ id: 'b', date: '2026-03-03', created_at: '2026-03-04T12:00:00Z' }),
    mk({ id: 'c', date: '2026-03-03', created_at: '2026-03-04T12:00:00Z' }),
  ];
  assert.deepEqual(ids(sortItems(same, { sort: 'recent' })), ['b', 'c', 'a']);
  assert.deepEqual(ids(sortItems(same, { sort: 'oldest' })), ['a', 'c', 'b']);
});

test('sortItems «al azar»: determinista por semilla, estable al reordenar la entrada y distinto con otra semilla', () => {
  const many = makePhotos(300, {}).map(prepareItem);
  const a = ids(sortItems(many, { sort: 'random', seed: 1234 }));
  const b = ids(sortItems(many, { sort: 'random', seed: 1234 }));
  assert.deepEqual(a, b, 'misma semilla, mismo orden');
  assert.deepEqual(ids(sortItems([...many].reverse(), { sort: 'random', seed: 1234 })), a, 'no depende del orden de entrada');
  const c = ids(sortItems(many, { sort: 'random', seed: 99 }));
  assert.notDeepEqual(a, c, 'otra semilla, otro orden');
  assert.equal(new Set(a).size, 300);
  // Añadir o quitar un recuerdo no baraja los demás.
  const without = ids(sortItems(many.filter((x) => x.id !== 10), { sort: 'random', seed: 1234 }));
  assert.deepEqual(without, a.filter((x) => x !== 10));
  // No es simplemente el orden cronológico.
  assert.notDeepEqual(a, ids(sortItems(many, { sort: 'recent' })));
  // Reparto razonable: la mitad de arriba contiene fotos de todo el rango, no solo las primeras.
  const firstHalf = new Set(a.slice(0, 150));
  const low = [...firstHalf].filter((id) => id <= 150).length;
  assert.ok(low > 50 && low < 100, `reparto desequilibrado: ${low}`);
});

/* ── Facetas y grupos ─────────────────────────────────────────────────────────────────────── */
test('buildFacets: lugares y álbumes reales (grafía más frecuente), años y meses solo con fechas reales', () => {
  const items = [
    mk({ id: 1, place: 'Bogotá', album: 'Paseo', date: '2026-01-05' }),
    mk({ id: 2, place: 'bogota', album: 'paseo', date: '2026-01-20' }),
    mk({ id: 3, place: 'Bogotá', album: 'Paseo', date: '2025-12-31' }),
    mk({ id: 4, place: 'Chía', album: '', date: null }),
    mk({ id: 5, place: '', album: 'Solo', date: '2026-03-03' }),
  ];
  const f = buildFacets(items);
  assert.deepEqual(f.places, ['Bogotá', 'Chía'], 'Bogotá y bogota son el mismo lugar');
  assert.deepEqual(f.albums, [{ name: 'Paseo', count: 3 }, { name: 'Solo', count: 1 }]);
  assert.deepEqual(f.years, [2026, 2025]);
  assert.deepEqual(f.months, [{ year: 2026, month: 3, count: 1 }, { year: 2026, month: 1, count: 2 }, { year: 2025, month: 12, count: 1 }]);
  assert.deepEqual(buildFacets([]), { places: [], albums: [], years: [], months: [] });
});

test('groupAlbums: nombre real, cantidad, portada reciente, intervalo; no inventa grupos', () => {
  const g = groupAlbums(sample);
  assert.deepEqual(g.map((x) => x.label), ['Cumpleaños de Zamir 🎂', 'Atardecer en la Zona T', 'Viaje a Cartagena 🌴'], 'recientes primero');
  const trip = g.find((x) => x.label.startsWith('Viaje'));
  assert.equal(trip.count, 2); assert.equal(trip.key, normalize('Viaje a Cartagena 🌴'));
  assert.equal(trip.cover.id, 4, 'portada = el más reciente');
  assert.equal(trip.from, '2025-12-02'); assert.equal(trip.to, '2025-12-04');
  assert.deepEqual(ids(trip.items), [2, 4], 'conserva el orden recibido');
  assert.ok(!g.some((x) => x.items.some((i) => i.id === 3)), 'sin álbum no forma grupo');
  assert.equal(groupAlbums(sample, { includeUnnamed: true, unnamedLabel: 'Sueltos' }).at(-1).label, 'Sueltos');
  assert.deepEqual(groupAlbums(sample, { order: 'oldest' }).map((x) => x.count), [2, 1, 1]);
  assert.deepEqual(groupAlbums(sample, { order: 'name' }).map((x) => x.label), ['Atardecer en la Zona T', 'Cumpleaños de Zamir 🎂', 'Viaje a Cartagena 🌴']);
  assert.deepEqual(groupAlbums(sample, { order: 'count' })[0].label, 'Viaje a Cartagena 🌴');
  assert.deepEqual(groupAlbums([]), []);
});

test('groupAlbums: la portada ignora recuerdos sin foto', () => {
  const g = groupAlbums([mk({ id: 1, album: 'X', date: '2026-02-02', url: '' }), mk({ id: 2, album: 'X', date: '2026-01-01' })]);
  assert.equal(g[0].cover.id, 2);
  const none = groupAlbums([mk({ id: 1, album: 'X', url: '' })]);
  assert.equal(none[0].cover, null);
});

test('groupDates: un grupo por mes con fechas reales, «Diciembre de 2026», sin fechas inventadas', () => {
  const items = [
    mk({ id: 1, date: '2026-12-01' }), mk({ id: 2, date: '2026-12-24' }), mk({ id: 3, date: '2026-11-02' }),
    mk({ id: 4, date: null }), mk({ id: 5, date: '2025-12-31' }),
  ];
  const g = groupDates(items);
  assert.deepEqual(g.map((x) => x.label), ['Diciembre de 2026', 'Noviembre de 2026', 'Diciembre de 2025']);
  assert.deepEqual(g.map((x) => x.key), ['2026-12', '2026-11', '2025-12']);
  assert.deepEqual(g[0], { ...g[0], year: 2026, month: 12, count: 2, from: '2026-12-01', to: '2026-12-24' });
  assert.ok(!g.some((x) => x.items.some((i) => i.id === 4)));
  assert.equal(groupDates(items, { includeUndated: true }).at(-1).label, 'Sin fecha');
  assert.deepEqual(groupDates(items, { order: 'oldest' }).map((x) => x.key), ['2025-12', '2026-11', '2026-12']);
});

test('groupPlaces: lugares reales, portada, coordenadas solo si existen', () => {
  const items = [
    mk({ id: 1, place: 'Funza 🌳', date: '2026-01-05', map_location: 'Funza', map_lat: 4.7165, map_lng: -74.2118 }),
    mk({ id: 2, place: 'funza 🌳', date: '2026-02-05' }),
    mk({ id: 3, place: 'Chía', date: '2026-03-05', map_lat: 0, map_lng: 0 }),
    mk({ id: 4, place: null, date: '2026-04-05' }),
  ];
  const g = groupPlaces(items);
  assert.equal(g.length, 2);
  const funza = g.find((x) => x.label.startsWith('Funza'));
  assert.equal(funza.count, 2); assert.equal(funza.cover.id, 2);
  assert.deepEqual(funza.coords, { lat: 4.7165, lng: -74.2118 });
  assert.equal(funza.mapLabel, 'Funza');
  assert.equal(g.find((x) => x.label === 'Chía').coords, null, '0,0 no es una coordenada real');
});

test('onThisDay: mismo día del mes en meses o años anteriores; sin fecha no entra', () => {
  const items = [
    mk({ id: 1, date: '2025-12-02' }), mk({ id: 2, date: '2026-10-02' }), mk({ id: 3, date: '2026-12-02' }),
    mk({ id: 4, date: '2026-11-03' }), mk({ id: 5, date: null }), mk({ id: 6, date: '2024-12-02' }),
  ];
  const r = onThisDay(items, new Date(2026, 11, 2, 9));
  assert.deepEqual(r.map((x) => [x.item.id, x.monthsAgo, x.anniversary]), [[2, 2, false], [1, 12, true], [6, 24, true]]);
});

/* ── Rendimiento ──────────────────────────────────────────────────────────────────────────── */
test('rendimiento: 1000 recuerdos filtran y ordenan en pocos ms tras indexar', () => {
  const items = makePhotos(1000, {}).map(prepareItem);
  const q = { text: 'cartagena', place: '', album: '', year: '2026', month: '', from: '', to: '', sort: 'recent', seed: 1 };
  filterItems(items, q); // calienta
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) sortItems(filterItems(items, q), q);
  const per = (performance.now() - t0) / 20;
  assert.ok(per < 20, `filtrar+ordenar tardó ${per.toFixed(2)} ms`);
  const t1 = performance.now();
  const g = groupAlbums(sortItems(filterItems(items, {}), { sort: 'recent' }));
  groupDates(items); groupPlaces(items); buildFacets(items);
  assert.ok(performance.now() - t1 < 80, 'agrupar y facetas de 1000');
  assert.ok(g.length > 0);
});
