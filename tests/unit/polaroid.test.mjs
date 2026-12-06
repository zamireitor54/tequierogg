// Foto impresa (Polaroid) de «Palabras para mi niña»: reglas de elección (funciones puras de app/home/polaroid.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { POLAROID_NOTES, choosePolaroid, createMemoryPicker, createNotePicker, formatPolaroidDate, nextDateKey } from '../../app/home/polaroid.js';
import { POLAROID_PHOTOS, HERO_PHOTOS } from '../../app/config.js';
import { fetchPhotosOnDate } from '../../app/services/photos.js';

const pool = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, src: `${id}.webp`, alt: `foto ${id}` }));
const seeded = (seed = 5) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

test('formatPolaroidDate: «27 mar 2026» y vacío si la fecha no es válida', () => {
  assert.equal(formatPolaroidDate('2026-03-27'), '27 mar 2026');
  assert.equal(formatPolaroidDate('2027-01-05'), '5 ene 2027');
  for (const bad of ['', null, undefined, '2026-13-01', '2026-00-10', '2026-02-00', '27/03/2026', 'hoy']) assert.equal(formatPolaroidDate(bad), '', String(bad));
});

test('nextDateKey: pasa de mes y de año sin zonas horarias', () => {
  assert.equal(nextDateKey('2026-03-27'), '2026-03-28');
  assert.equal(nextDateKey('2026-12-31'), '2027-01-01');
  assert.equal(nextDateKey('2028-02-28'), '2028-02-29');
  assert.equal(nextDateKey('basura'), '');
});

test('choosePolaroid: con foto real del día gana la del día y el pie dice la fecha', () => {
  const memories = createMemoryPicker(pool, { rand: seeded() });
  const out = choosePolaroid({ dayPhoto: { id: 9, url: 'https://x/y.jpg' }, dateKey: '2026-03-27', memories, notes: createNotePicker() });
  assert.equal(out.kind, 'day');
  assert.equal(out.caption, '27 mar 2026');
});

test('choosePolaroid: sin foto del día sale un recuerdo y su pie NO menciona ninguna fecha', () => {
  const memories = createMemoryPicker(pool, { rand: seeded() });
  const notes = createNotePicker(POLAROID_NOTES, { rand: seeded(3) });
  for (let i = 0; i < 40; i++) {
    const out = choosePolaroid({ dayPhoto: null, dateKey: '2026-03-27', memories, notes });
    assert.equal(out.kind, 'memory');
    assert.ok(out.caption && !/\d/.test(out.caption), out.caption);
  }
});

test('choosePolaroid: una foto de día sin fecha válida no se presenta como «de ese día»', () => {
  const memories = createMemoryPicker(pool, { rand: seeded() });
  const out = choosePolaroid({ dayPhoto: { url: 'https://x/y.jpg' }, dateKey: '', memories, notes: createNotePicker() });
  assert.equal(out.kind, 'memory');
});

test('choosePolaroid: nunca entrega la foto de la portada (ni la siguiente) aunque la bolsa la ofrezca', () => {
  const memories = createMemoryPicker(pool, { rand: seeded(11) });
  for (let i = 0; i < 60; i++) {
    const out = choosePolaroid({ memories, avoid: ['a', 'b'], notes: createNotePicker() });
    assert.ok(!['a', 'b'].includes(out.photo.id), out.photo.id);
  }
});

test('createMemoryPicker: recorre todos antes de repetir y nunca repite seguidas', () => {
  const memories = createMemoryPicker(pool, { rand: seeded(2) });
  let last = null;
  for (let cycle = 0; cycle < 3; cycle++) {
    const seen = new Set();
    for (let i = 0; i < pool.length; i++) { const p = memories.next(); assert.ok(!seen.has(p.id)); assert.notEqual(p.id, last); seen.add(p.id); last = p.id; }
    assert.equal(seen.size, pool.length);
  }
});

test('createMemoryPicker: una foto defectuosa se descarta para siempre', () => {
  const memories = createMemoryPicker(pool, { rand: seeded(4) });
  memories.remove('c');
  assert.equal(memories.size, pool.length - 1);
  for (let i = 0; i < 30; i++) assert.notEqual(memories.next().id, 'c');
});

test('si todo lo que queda está vetado, no se inventa una foto: devuelve null', () => {
  const memories = createMemoryPicker(pool.slice(0, 1), { rand: seeded() });
  assert.equal(choosePolaroid({ memories, avoid: ['a'], notes: createNotePicker() }), null);
});

test('las frases del pie: cortas (≤ 14 caracteres), sin repetir y sin fechas ni números', () => {
  assert.equal(new Set(POLAROID_NOTES).size, POLAROID_NOTES.length);
  for (const n of POLAROID_NOTES) { assert.ok(n.length <= 14, `${n} (${n.length})`); assert.ok(!/\d/.test(n), n); }
  const picker = createNotePicker(POLAROID_NOTES, { rand: seeded(8) });
  const first = Array.from({ length: POLAROID_NOTES.length }, () => picker.next());
  assert.equal(new Set(first).size, POLAROID_NOTES.length, 'recorre todas antes de repetir');
});

test('POLAROID_PHOTOS: ids únicos, archivos con proporción fija y textos alternativos honestos', () => {
  assert.ok(POLAROID_PHOTOS.length >= 8);
  assert.equal(new Set(POLAROID_PHOTOS.map((p) => p.id)).size, POLAROID_PHOTOS.length);
  for (const p of POLAROID_PHOTOS) {
    assert.match(p.src, /^img\/home\/polaroid-[a-z]+-\d+\.webp$/, p.id);
    assert.ok(p.srcset.includes(p.src.split('/').pop()), p.id);
    assert.ok(p.alt && p.alt.length > 10, p.id);
    assert.ok(p.width / p.height > 0.7 && p.width / p.height < 1.1, `${p.id}: marco casi cuadrado`);
  }
});

test('POLAROID_PHOTOS comparte los ids de la portada para las mismas fotos (así se evita repetirlas) y suma recuerdos propios', () => {
  const heroIds = new Set(HERO_PHOTOS.map((p) => p.id));
  const shared = POLAROID_PHOTOS.filter((p) => heroIds.has(p.id));
  assert.ok(shared.length >= 4, 'comparte varias con la portada');
  assert.ok(POLAROID_PHOTOS.length > shared.length, 'y tiene recuerdos que la portada no usa');
});

test('fetchPhotosOnDate: consulta SOLO LECTURA de un día (rango [día, día+1)), con límite y sin fecha inválida', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return { ok: true, json: async () => [{ id: 1, url: 'https://x/a.jpg', date: '2026-03-27' }, { id: 2, url: 'ftp://x' }, null] }; };
  try {
    assert.deepEqual(await fetchPhotosOnDate('no-es-fecha'), []);
    assert.equal(calls.length, 0, 'una fecha inválida no consulta nada');
    const rows = await fetchPhotosOnDate('2026-12-31', { limit: 3 });
    assert.equal(rows.length, 1, 'solo URLs http(s)');
    const u = new URL(calls[0].url);
    assert.equal(u.pathname, '/rest/v1/photos');
    assert.deepEqual(u.searchParams.getAll('date'), ['gte.2026-12-31', 'lt.2027-01-01']);
    assert.equal(u.searchParams.get('limit'), '3');
    assert.ok(!calls[0].init.method || calls[0].init.method === 'GET', 'nunca escribe');
  } finally { globalThis.fetch = realFetch; }
});
