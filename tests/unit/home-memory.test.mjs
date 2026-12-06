// «Un recuerdo contigo ♡» (app/home/memory-model.js): solo se muestra lo que el recuerdo realmente tiene y la baraja no repite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { longDate, describeMemory, createDeck, usable, MEMORY_DEDICATIONS } from '../../app/home/memory-model.js';

const photo = (id, extra = {}) => ({ id, url: `https://x.supabase.co/storage/v1/object/public/recuerdos/${id}.jpg`, ...extra });

test('fecha larga: solo con un día real; sin fecha no se inventa ninguna', () => {
  assert.equal(longDate('2026-07-13'), '13 de julio de 2026');
  assert.equal(longDate('2026-07-13T00:00:00+00:00'), '13 de julio de 2026');   // el día local, sin pasar por UTC
  assert.equal(longDate('2026-02-30'), '');
  assert.equal(longDate(''), '');
  assert.equal(longDate(null), '');
  assert.equal(longDate(undefined), '');
});

test('un recuerdo real muestra su fecha, su lugar y su mensaje solo si existen', () => {
  const full = describeMemory(photo(7, { date: '2026-03-27', place: ' Chía ', caption: '\nQué día tan lindo ♡\n\n' }));
  assert.deepEqual({ date: full.date, place: full.place, message: full.message, viewable: full.viewable, id: full.id }, { date: '27 de marzo de 2026', place: 'Chía', message: 'Qué día tan lindo ♡', viewable: true, id: '7' });
  assert.match(full.alt, /Chía/);
  assert.match(full.alt, /27 de marzo de 2026/);

  const bare = describeMemory(photo(8, { date: null, place: '  ', caption: '   \n' }));
  assert.equal(bare.date, '');
  assert.equal(bare.place, '');
  assert.equal(bare.message.trim(), '');
  assert.equal(bare.alt, 'Un recuerdo nuestro');

  // el lugar puede venir de `map_location` (igual que en el visor)
  assert.equal(describeMemory(photo(9, { map_location: 'Villa de Leyva' })).place, 'Villa de Leyva');
  // la fecha de subida (`created_at`) NUNCA se usa como fecha del recuerdo
  assert.equal(describeMemory(photo(10, { created_at: '2026-01-02T10:00:00Z' })).date, '');
});

test('un recuerdo curado no tiene datos de galería ni se puede abrir en el visor', () => {
  const d = describeMemory({ id: 'roja', curated: true, alt: 'Nosotros dos' });
  assert.equal(d.viewable, false);
  assert.equal(d.date, '');
  assert.equal(d.place, '');
  assert.equal(d.message, '');
  assert.equal(d.alt, 'Nosotros dos');
  assert.equal(describeMemory(null), null);
});

test('solo entran fotos con id y URL http(s)', () => {
  assert.equal(usable(photo(1)), true);
  assert.equal(usable({ id: 1, url: 'javascript:alert(1)' }), false);
  assert.equal(usable({ id: '', url: 'https://a/b.jpg' }), false);
  assert.equal(usable({ url: 'https://a/b.jpg' }), false);
  assert.equal(usable(null), false);
});

test('la baraja recorre todos antes de repetir y nunca repite seguido (ni entre aperturas)', () => {
  const items = Array.from({ length: 6 }, (_, i) => photo(i + 1));
  let seed = 7;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let last = '';
  for (let round = 0; round < 40; round += 1) {
    const deck = createDeck(items, { rand, lastId: last });
    const seen = [];
    for (let i = 0; i < 6; i += 1) seen.push(String(deck.next().id));
    assert.equal(new Set(seen).size, 6, `una pasada completa no repite (${seen})`);
    assert.notEqual(seen[0], last, 'la primera de una apertura no es la última de la anterior');
    last = deck.lastId;
  }
  const deck = createDeck(items, { rand });
  let prev = '';
  for (let i = 0; i < 200; i += 1) { const id = String(deck.next().id); assert.notEqual(id, prev); prev = id; }
});

test('un solo recuerdo: se muestra y «otro» sigue siendo ese (sin colgarse); uno defectuoso se descarta', () => {
  const one = createDeck([photo(1)]);
  assert.equal(String(one.next().id), '1');
  assert.equal(String(one.next().id), '1');
  const deck = createDeck([photo(1), photo(2), photo(3)]);
  deck.drop(2);
  assert.equal(deck.size, 2);
  const seen = new Set(Array.from({ length: 30 }, () => String(deck.next().id)));
  assert.deepEqual([...seen].sort(), ['1', '3']);
  assert.equal(createDeck([]).next(), null);
});

test('las dedicatorias son cortas (Sacramento solo rinde en frases breves)', () => {
  for (const d of MEMORY_DEDICATIONS) assert.ok(d.length <= 28, d);
  assert.ok(MEMORY_DEDICATIONS.length >= 6);
});
