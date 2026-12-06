// Lógica pura de Inicio «vivo»: bolsa aleatoria (Fisher–Yates), dedicatorias, coordinador de transiciones y selección aleatoria.
// Uso:  node --test tests/unit/
import test from 'node:test';
import assert from 'node:assert/strict';
import { shuffle, createBag, createMotionCoordinator } from '../../app/utils/rotation.js';
import { DEDICATIONS, createDedicationPicker, withHeart } from '../../app/home/hero-rotator.js';
import { pickRandom, pickDaily, memoryKey } from '../../app/services/photos.js';

/** Generador reproducible para pruebas (mulberry32). */
const seeded = (seed) => () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

test('shuffle: Fisher–Yates conserva los elementos, no modifica el original y puede cambiar el orden', () => {
  const src = [1, 2, 3, 4, 5, 6, 7, 8];
  const out = shuffle(src, seeded(7));
  assert.deepEqual([...out].sort(), src);
  assert.deepEqual(src, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.notDeepEqual(out, src);
});

test('shuffle: distribución razonablemente uniforme (cada elemento aparece en cada posición)', () => {
  const rand = seeded(11);
  const counts = Array.from({ length: 4 }, () => Array(4).fill(0));
  for (let i = 0; i < 4000; i++) shuffle([0, 1, 2, 3], rand).forEach((v, pos) => { counts[v][pos]++; });
  for (const row of counts) for (const c of row) assert.ok(c > 800 && c < 1200, `desviación excesiva: ${c}`);
});

test('bolsa: recorre todos los elementos antes de repetir, ciclo tras ciclo, y nunca repite seguidos (ni al barajar de nuevo)', () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const bag = createBag([0, 1, 2, 3, 4, 5, 6, 7], { rand: seeded(seed) });
    const seq = Array.from({ length: 8 * 25 }, () => bag.next());
    for (let c = 0; c < 25; c++) assert.equal(new Set(seq.slice(c * 8, c * 8 + 8)).size, 8, `ciclo ${c} incompleto (semilla ${seed})`);
    seq.forEach((v, i) => { if (i) assert.notEqual(v, seq[i - 1], `repetición seguida en ${i} (semilla ${seed})`); });
  }
});

test('bolsa: peek es estable hasta consumir; consume arranca desde una foto concreta; remove descarta para siempre', () => {
  const bag = createBag(['a', 'b', 'c', 'd'], { rand: seeded(3) });
  const p = bag.peek();
  assert.equal(bag.peek(), p);
  assert.equal(bag.next(), p);
  bag.consume('a');                         // «a» ya está en pantalla: no vuelve hasta el próximo ciclo
  bag.remove('b');
  const seen = []; for (let i = 0; i < 20; i++) seen.push(bag.next());
  assert.ok(!seen.includes('b'));
  assert.deepEqual([...new Set(seen)].sort(), ['a', 'c', 'd']);
  assert.equal(createBag([]).next(), undefined);
  assert.equal(createBag(['solo']).next(), 'solo');
});

test('bolsa: skip salta los que ya están a la vista sin perderlos', () => {
  const bag = createBag([1, 2, 3, 4, 5, 6], { rand: seeded(5) });
  const visible = new Set([1, 2, 3]);
  const got = Array.from({ length: 12 }, () => bag.next({ skip: (x) => visible.has(x) }));
  assert.ok(got.every((x) => !visible.has(x)));
  assert.deepEqual([...new Set(got)].sort(), [4, 5, 6]);
  assert.equal(createBag([1, 2]).next({ skip: () => true }), undefined);
});

test('dedicatorias: biblioteca amplia (100–150), frases cortas, únicas y con nuestro tono', () => {
  assert.ok(DEDICATIONS.length >= 100 && DEDICATIONS.length <= 150, String(DEDICATIONS.length));
  assert.equal(new Set(DEDICATIONS).size, DEDICATIONS.length, 'sin frases repetidas');
  for (const d of DEDICATIONS) {
    assert.ok(d.length >= 8 && d.length <= 52, `longitud: ${d}`);
    assert.match(d, /^[A-ZÁÉÍÓÚÑ¿¡]/, `empieza con mayúscula: ${d}`);
    assert.match(d, /[.!?…]$/, `termina en signo: ${d}`);
    assert.ok(!/\s{2,}/.test(d) && d === d.trim());
  }
  for (const ejemplo of ['Qué suerte la mía de tenerte.', 'Mi casualidad favorita.', 'Mi niña hermosa.', 'Te elegiría otras mil veces.']) assert.ok(DEDICATIONS.includes(ejemplo), ejemplo);
  assert.equal(withHeart('Hola.'), 'Hola. ♡');
  assert.equal(withHeart(''), '');
});

test('dedicatorias: bolsa propia (sin repetir hasta recorrerlas todas) y respeta el ancho disponible', () => {
  const picker = createDedicationPicker({ rand: seeded(9) });
  const seen = Array.from({ length: DEDICATIONS.length }, () => picker.next());
  assert.equal(new Set(seen).size, DEDICATIONS.length, 'recorre toda la biblioteca antes de repetir');
  const narrow = createDedicationPicker({ rand: seeded(4) });
  const short = Array.from({ length: 60 }, () => narrow.next({ fits: (text) => text.length <= 30 }));
  assert.ok(short.every((p) => withHeart(p).length <= 30), 'en pantallas estrechas solo salen frases que caben');
  const none = createDedicationPicker({ rand: seeded(4), phrases: ['Una frase larga que no cabe.', 'Otra frase larguísima que tampoco.'] });
  assert.equal(none.next({ fits: () => false }), 'Una frase larga que no cabe.', 'si ninguna cabe, usa la más corta');
});

test('dedicatorias: son independientes de la foto (otra bolsa, otro orden)', () => {
  const photos = createBag(['a', 'b', 'c', 'd', 'e'], { rand: seeded(21) });
  const dedic = createDedicationPicker({ rand: seeded(22) });
  const pairs = Array.from({ length: 30 }, () => [photos.next(), dedic.next()]);
  const byPhoto = new Map();
  for (const [p, d] of pairs) byPhoto.set(p, new Set([...(byPhoto.get(p) || []), d]));
  assert.ok([...byPhoto.values()].every((s) => s.size > 1), 'una misma foto sale con frases distintas');
});

test('selección: pickRandom da n recuerdos distintos y cambia en cada llamada; pickDaily se conserva', () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ id: i }));
  const a = pickRandom(rows, 8, seeded(1)).map((r) => r.id);
  const b = pickRandom(rows, 8, seeded(2)).map((r) => r.id);
  assert.equal(a.length, 8); assert.equal(new Set(a).size, 8);
  assert.notDeepEqual(a, b);
  assert.equal(pickRandom(rows.slice(0, 3), 8).length, 3);
  assert.deepEqual(pickDaily(rows, 6, new Date(2026, 5, 10, 8)), pickDaily(rows, 6, new Date(2026, 5, 10, 22)));
  assert.equal(memoryKey({ id: 7, url: 'x' }), 'id:7');
  assert.equal(memoryKey({ id: '', url: 'https://x/y.jpg' }), 'url:https://x/y.jpg');
});

test('coordinador: una sola transición activa, con respiro entre ellas, y pausa compartida', async () => {
  const c = createMotionCoordinator({ minGapMs: 60, maxHoldMs: 500 });
  const order = [];
  const a = c.acquire('hero'); const b = c.acquire('memories');
  const ra = await a; order.push('hero:start');
  let bGot = false; b.then((r) => { bGot = !!r; order.push('memories:start'); });
  await new Promise((ok) => setTimeout(ok, 40));
  assert.equal(bGot, false, 'mientras la portada transiciona, los recuerdos esperan');
  assert.equal(c.busyOwner, 'hero');
  const t0 = Date.now(); ra(); ra();               // liberar dos veces es inofensivo
  const rb = await b;
  assert.ok(Date.now() - t0 >= 50, 'respiro mínimo entre transiciones');
  assert.equal(c.busyOwner, 'memories');
  rb();
  assert.equal(c.busyOwner, null);
  assert.deepEqual(order, ['hero:start', 'memories:start']);
  const pending = c.acquire('hero'); const cancelled = c.acquire('memories');
  c.cancel('memories');
  assert.equal(await cancelled, null);
  (await pending)();
  let events = 0; const off = c.onPausedChange(() => events++);
  c.setPaused(true); c.setPaused(true); assert.equal(c.paused, true); assert.equal(events, 1);
  c.setPaused(false); off(); c.setPaused(true); assert.equal(events, 2);
});

test('coordinador: el guardián libera un turno que nadie devuelve', async () => {
  const c = createMotionCoordinator({ minGapMs: 0, maxHoldMs: 60 });
  await c.acquire('hero');                           // nunca se libera
  const t0 = Date.now();
  const next = await c.acquire('memories');
  assert.ok(next && Date.now() - t0 >= 50);
  next();
});
