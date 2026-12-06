// Recorrido «Recorriendo nuestra historia»: decisiones puras de app/places/tour-core.js (candidatos reales, cola sin repetición,
// variedad de lugares, historial, tiempo de permanencia). Se ejecuta con `node --test tests/unit/places-tour.test.mjs`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dwellFor, candidatesFrom, shuffled, arrangeRound, createQueue, DWELL_MIN_MS, DWELL_MAX_MS, HISTORY_MAX } from '../../app/places/tour-core.js';
import { buildModel } from '../../app/places/model.js';

/** Generador determinista (mulberry32) para que cada prueba sea reproducible. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const photo = (id, place, lat, lng, extra = {}) => ({ id, url: `https://x.test/${id}.jpg`, place, map_lat: lat, map_lng: lng, date: '2026-02-01', ...extra });
const cand = (id, placeKey) => ({ id, placeKey });

test('dwellFor: 10 s sin mensaje o con mensaje corto, hasta 15 s con mensaje largo, nunca fuera de ese rango', () => {
  assert.equal(dwellFor(''), DWELL_MIN_MS);
  assert.equal(dwellFor(undefined), DWELL_MIN_MS);
  assert.equal(dwellFor(null), DWELL_MIN_MS);
  assert.equal(dwellFor('   \n  '), DWELL_MIN_MS);
  assert.equal(dwellFor('Te quiero mucho'), DWELL_MIN_MS);
  assert.equal(dwellFor('a'.repeat(300)), DWELL_MAX_MS);
  assert.equal(dwellFor('a'.repeat(5000)), DWELL_MAX_MS);
  const mid = dwellFor('a'.repeat(180));
  assert.ok(mid > DWELL_MIN_MS && mid < DWELL_MAX_MS, `a medio camino: ${mid}`);
  let prev = 0;
  for (let n = 0; n <= 400; n += 20) { const d = dwellFor('a'.repeat(n)); assert.ok(d >= prev, 'no decrece con el largo'); assert.ok(d >= DWELL_MIN_MS && d <= DWELL_MAX_MS); assert.equal(d % 100, 0); prev = d; }
});

test('candidatesFrom: solo recuerdos reales con coordenadas reales y fotografía; sin repetir ni inventar', () => {
  const items = [
    photo('1', 'Mosquera', 4.7, -74.2),
    photo('2', 'Mosquera', 4.7, -74.2),
    photo('3', 'Parque de la 93', 4.676, -74.048),
    photo('4', 'Cartagena', null, null),                       // lugar con nombre pero sin coordenadas: «por ubicar», no entra
    photo('5', 'Sin foto', 4.6, -74.1, { url: '' }),           // sin fotografía: no entra
    photo('6', 'Cero', 0, 0),                                  // (0,0) no es una ubicación real
    photo('7', 'Texto', 'abc', 'def'),
    { id: '8', place: 'Sin url', map_lat: 4.5, map_lng: -74.0 },
    photo('9', 'Fuera', 123, 10),                              // latitud fuera de rango
  ];
  const model = buildModel(items);
  const list = candidatesFrom(model);
  assert.deepEqual(list.map((c) => c.id).sort(), ['1', '2', '3']);
  for (const c of list) {
    assert.ok(Number.isFinite(c.lat) && Number.isFinite(c.lng));
    assert.ok(c.pinId.startsWith(`${c.placeKey}|`));
    assert.ok(c.item && String(c.item.id) === c.id);
  }
  const moz = list.filter((c) => c.placeKey === list.find((x) => x.id === '1').placeKey);
  assert.equal(moz.length, 2);
  assert.equal(moz[0].pinId, moz[1].pinId, 'dos recuerdos del mismo punto comparten marcador');
  assert.deepEqual(candidatesFrom(null), []);
  assert.deepEqual(candidatesFrom({ located: [] }), []);
});

test('candidatesFrom: hasPhoto personalizado y coordenadas válidas aunque el modelo lo traiga raro', () => {
  const model = buildModel([photo('1', 'A', 4.1, -74.1), photo('2', 'B', 4.2, -74.2)]);
  assert.deepEqual(candidatesFrom(model, { hasPhoto: (it) => it.id === '2' }).map((c) => c.id), ['2']);
  const raw = { located: [{ key: 'x', points: [{ key: 'p', lat: 'a', lng: 3, items: [{ id: 1, url: 'u' }] }, { key: 'q', lat: 0, lng: 0, items: [{ id: 2, url: 'u' }] }, { key: 'r', lat: 4, lng: -74, items: [{ id: 3, url: 'u' }, { id: 3, url: 'u' }] }] }] };
  assert.deepEqual(candidatesFrom(raw).map((c) => c.id), ['3'], 'sin duplicados ni coordenadas falsas');
});

test('shuffled: misma longitud y mismos elementos, no modifica el original y es reproducible con la misma semilla', () => {
  const src = Array.from({ length: 20 }, (_, i) => i);
  const a = shuffled(src, seeded(7));
  assert.deepEqual([...a].sort((x, y) => x - y), src);
  assert.deepEqual(src, Array.from({ length: 20 }, (_, i) => i));
  assert.deepEqual(shuffled(src, seeded(7)), a);
  assert.notDeepEqual(shuffled(src, seeded(8)), a);
});

test('arrangeRound: sin dos seguidos del mismo lugar cuando es posible, y la ronda no empieza por lo último mostrado', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const cands = [...'abcdefgh'].map((c, i) => cand(`m${i}`, i < 4 ? 'A' : i < 7 ? 'B' : 'C'));
    const round = arrangeRound(cands, { rng: seeded(seed), afterPlace: 'A', afterId: 'm0' });
    assert.equal(round.length, cands.length);
    assert.equal(new Set(round.map((c) => c.id)).size, cands.length);
    assert.notEqual(round[0].placeKey, 'A', `semilla ${seed}: no empieza por el lugar anterior`);
    assert.notEqual(round[0].id, 'm0');
    for (let i = 1; i < round.length - 2; i++) assert.notEqual(round[i].placeKey, round[i - 1].placeKey, `semilla ${seed}: posición ${i}`);
  }
});

test('arrangeRound: con un solo lugar no hay alternativa y no falla; con un solo recuerdo devuelve ese', () => {
  const same = [cand('a', 'A'), cand('b', 'A'), cand('c', 'A')];
  const r = arrangeRound(same, { rng: seeded(3), afterPlace: 'A', afterId: 'a' });
  assert.equal(r.length, 3);
  assert.notEqual(r[0].id, 'a');
  assert.deepEqual(arrangeRound([cand('z', 'Z')], { afterPlace: 'Z', afterId: 'z' }).map((c) => c.id), ['z']);
  assert.deepEqual(arrangeRound([]), []);
});

test('cola: no repite nada hasta agotar el conjunto y luego prepara otra ronda completa', () => {
  const cands = Array.from({ length: 9 }, (_, i) => cand(`m${i}`, `L${i % 3}`));
  const q = createQueue({ rng: seeded(11) }).sync(cands);
  const first = Array.from({ length: 9 }, () => q.next().id);
  assert.equal(new Set(first).size, 9, 'la primera ronda tiene los 9 recuerdos, una vez cada uno');
  const second = Array.from({ length: 9 }, () => q.next().id);
  assert.equal(new Set(second).size, 9, 'la segunda ronda también');
  assert.notEqual(second[0], first[8], 'la nueva ronda no empieza por el último mostrado');
  assert.equal(q.debug().rounds, 2);
});

test('cola: nunca dos seguidos del mismo lugar (incluso al cambiar de ronda) si hay otro lugar', () => {
  const cands = [cand('a1', 'A'), cand('a2', 'A'), cand('a3', 'A'), cand('b1', 'B'), cand('b2', 'B'), cand('c1', 'C')];
  for (let seed = 1; seed <= 40; seed++) {
    const q = createQueue({ rng: seeded(seed) }).sync(cands);
    let last = null;
    let consecutive = 0;
    for (let i = 0; i < 30; i++) {
      const c = q.next();
      if (last && last.placeKey === c.placeKey) consecutive += 1;
      last = c;
    }
    assert.ok(consecutive <= 1, `semilla ${seed}: ${consecutive} repeticiones seguidas de lugar en 30 pasos`);
  }
});

test('cola: un único recuerdo se repite sin fallar; vacía devuelve null', () => {
  const q = createQueue({ rng: seeded(1) });
  assert.equal(q.next(), null);
  assert.equal(q.peek(), null);
  assert.equal(q.prev(), null);
  q.sync([cand('solo', 'A')]);
  assert.equal(q.next().id, 'solo');
  assert.equal(q.next().id, 'solo');
  assert.equal(q.size, 1);
});

test('cola: peek anuncia lo mismo que devolverá next (sirve para precargar solo la siguiente foto)', () => {
  const cands = Array.from({ length: 5 }, (_, i) => cand(`m${i}`, `L${i}`));
  const q = createQueue({ rng: seeded(5) }).sync(cands);
  for (let i = 0; i < 14; i++) {
    const p = q.peek();
    assert.equal(q.peek(), p, 'peek es estable');
    assert.equal(q.next().id, p.id);
  }
});

test('cola: anterior y siguiente recorren el historial sin sortear de nuevo', () => {
  const cands = Array.from({ length: 6 }, (_, i) => cand(`m${i}`, `L${i % 2}`));
  const q = createQueue({ rng: seeded(21) }).sync(cands);
  const a = q.next(); const b = q.next(); const c = q.next();
  assert.equal(q.current.id, c.id);
  assert.ok(q.hasPrev);
  assert.equal(q.prev().id, b.id);
  assert.equal(q.prev().id, a.id);
  assert.equal(q.prev(), null, 'no hay anterior al primero');
  assert.equal(q.current.id, a.id);
  assert.equal(q.next().id, b.id, 'adelante repite el historial');
  assert.equal(q.next().id, c.id);
  const d = q.next();
  assert.ok(![a.id, b.id, c.id].includes(d.id), 'al salir del historial vuelve a sortear lo que no se mostró');
});

test('cola: el historial está acotado', () => {
  const cands = Array.from({ length: 5 }, (_, i) => cand(`m${i}`, `L${i}`));
  const q = createQueue({ rng: seeded(2), historyMax: 8 }).sync(cands);
  for (let i = 0; i < 100; i++) q.next();
  assert.ok(q.debug().history.length <= 8);
  assert.ok(HISTORY_MAX >= 20);
});

test('cola: sync quita lo borrado, añade lo nuevo y conserva el recuerdo actual', () => {
  const cands = Array.from({ length: 5 }, (_, i) => cand(`m${i}`, `L${i}`));
  const q = createQueue({ rng: seeded(9) }).sync(cands);
  const cur = q.next();
  q.sync(cands.filter((c) => c.id !== cur.id));
  assert.equal(q.current, null, 'el recuerdo actual dejó de existir');
  const seen = new Set();
  for (let i = 0; i < 4; i++) seen.add(q.next().id);
  assert.equal(seen.size, 4);
  assert.ok(!seen.has(cur.id));
  q.sync([...cands, cand('nuevo', 'Z')]);
  const ids = new Set(Array.from({ length: 10 }, () => q.next().id));
  assert.ok(ids.has('nuevo'));
  q.sync([]);
  assert.equal(q.next(), null);
  assert.equal(q.size, 0);
});

test('cola: setCurrent recupera un recuerdo concreto (volver del visor) sin repetirlo en la ronda', () => {
  const cands = Array.from({ length: 5 }, (_, i) => cand(`m${i}`, `L${i}`));
  const q = createQueue({ rng: seeded(4) }).sync(cands);
  assert.equal(q.setCurrent('m3').id, 'm3');
  assert.equal(q.current.id, 'm3');
  const rest = Array.from({ length: 4 }, () => q.next().id);
  assert.ok(!rest.includes('m3'), 'm3 ya se mostró en esta ronda');
  assert.equal(new Set(rest).size, 4);
  assert.equal(q.setCurrent('nada'), null);
});
