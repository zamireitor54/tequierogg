// Lectura narrada: esquema de tramos, tramo activo por tiempo, palabras visibles, foto por tiempo, reanudación y reloj (voz real o vista previa).
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeIndexAt, compositionAt, createNarrationClock, isSpeakingAt, narrationEnd, pageOfSegment, pagesOf, photoIndexAt, resumePoint, validateNarration, wordsShownAt } from '../../app/experiences/narration.js';

const segs = [
  { id: 'a', startMs: 0, endMs: 4000, text: 'Querida niña, hoy empieza algo.' },
  { id: 'b', startMs: 5000, endMs: 9000, text: 'Gracias por quedarte.', photo: 'f2' },
  { id: 'c', startMs: 9000, endMs: 15000, text: 'Y esto apenas comienza.', paragraph: true },
];
const narration = { version: 1, segments: segs };
const photoIds = ['f1', 'f2', 'f3'];

test('validateNarration: un esquema correcto pasa', () => {
  assert.deepEqual(validateNarration(narration, { photoIds, audioDurationMs: 15200 }), { ok: true, errors: [] });
});

test('validateNarration: detecta lo que está mal (versión, ids, tiempos, solapes, texto, fotos, duración)', () => {
  const bad = (patch, opts) => validateNarration({ ...narration, ...patch }, { photoIds, ...opts });
  assert.ok(!bad({ version: 2 }).ok);
  assert.ok(!bad({ segments: [] }).ok);
  assert.ok(!bad({ segments: [segs[0], { ...segs[1], id: 'a' }] }).ok, 'id repetido');
  assert.ok(!bad({ segments: [{ ...segs[0], endMs: 0 }] }).ok, 'endMs ≤ startMs');
  assert.ok(!bad({ segments: [{ ...segs[0], startMs: -1 }] }).ok, 'negativo');
  assert.ok(!bad({ segments: [{ ...segs[0], startMs: 1.5 }] }).ok, 'no entero');
  assert.ok(!bad({ segments: [segs[0], { ...segs[1], startMs: 3000 }] }).ok, 'solapado');
  assert.ok(!bad({ segments: [{ ...segs[0], text: '   ' }] }).ok, 'texto vacío');
  assert.ok(!bad({ segments: [{ ...segs[0], text: 'x'.repeat(1300) }] }).ok, 'texto largo');
  assert.ok(!bad({ segments: [{ ...segs[0], photo: 'zzz' }] }).ok, 'foto inexistente');
  assert.ok(!bad({}, { audioDurationMs: 9000 }).ok, 'termina después del audio');
  assert.ok(!bad({ photoEveryMs: 100 }).ok, 'ritmo de fotos fuera de rango');
  assert.ok(!validateNarration(null).ok);
});

test('activeIndexAt: antes del primero -1; en el silencio sigue el último leído; al final, el último', () => {
  assert.equal(activeIndexAt(segs, -1), -1);
  assert.equal(activeIndexAt(segs, 0), 0);
  assert.equal(activeIndexAt(segs, 3999), 0);
  assert.equal(activeIndexAt(segs, 4500), 0, 'silencio entre a y b: sigue a');
  assert.equal(activeIndexAt(segs, 5000), 1);
  assert.equal(activeIndexAt(segs, 9000), 2);
  assert.equal(activeIndexAt(segs, 99999), 2);
  assert.equal(activeIndexAt([], 10), -1);
});

test('isSpeakingAt y narrationEnd', () => {
  assert.equal(isSpeakingAt(segs, 2000), true);
  assert.equal(isSpeakingAt(segs, 4500), false);
  assert.equal(isSpeakingAt(segs, 15000), false);
  assert.equal(narrationEnd(segs), 15000);
  assert.equal(narrationEnd([]), 0);
});

test('wordsShownAt: reparto lineal dentro del tramo y completo al terminar', () => {
  const s = segs[0];
  assert.equal(wordsShownAt(s, 5, 0), 0);
  assert.equal(wordsShownAt(s, 5, 1), 1);
  assert.equal(wordsShownAt(s, 5, 2000), 3);
  assert.equal(wordsShownAt(s, 5, 4000), 5);
  assert.equal(wordsShownAt(s, 5, 9999), 5);
  assert.equal(wordsShownAt(null, 5, 10), 0);
  assert.equal(wordsShownAt(s, 0, 10), 0);
  for (let t = 0; t <= 4000; t += 100) assert.ok(wordsShownAt(s, 5, t) >= wordsShownAt(s, 5, Math.max(0, t - 100)), 'nunca retrocede');
});

test('photoIndexAt: la foto nombrada por el tramo manda; si no, rota por tiempo; sin fotos, null', () => {
  assert.equal(photoIndexAt({ segments: segs, photoIds, t: 6000 }), 1, 'tramo b nombra f2');
  assert.equal(photoIndexAt({ segments: segs, photoIds, t: 100, everyMs: 8000 }), 0);
  assert.equal(photoIndexAt({ segments: segs, photoIds, t: 10000, everyMs: 4000 }), 2, 'rota (10000/4000=2)');
  assert.equal(photoIndexAt({ segments: segs, photoIds: [], t: 0 }), null);
  assert.equal(photoIndexAt({ segments: segs, photoIds, t: -50 }), 0);
});

test('resumePoint: no reanuda al principio ni al final y retrocede 2 s', () => {
  assert.equal(resumePoint(1000, 60000), 0);
  assert.equal(resumePoint(20000, 60000), 18000);
  assert.equal(resumePoint(58000, 60000), 0, 'casi al final: se vuelve a empezar');
  assert.equal(resumePoint(NaN, 60000), 0);
  assert.equal(resumePoint(5000, NaN), 3000);
});

/* ── Reloj ────────────────────────────────────────────────────────────────────────────────── */
const fakeEnv = () => {
  let t = 0; let queue = []; let id = 0;
  return {
    env: { now: () => t, raf: (f) => { queue.push([++id, f]); return id; }, caf: (n) => { queue = queue.filter(([i]) => i !== n); } },
    advance(ms) { t += ms; const q = queue; queue = []; q.forEach(([, f]) => f(t)); },
    get pending() { return queue.length; },
  };
};

test('reloj virtual (vista previa): avanza con el tiempo, se pausa, salta y termina; sin cuadros pendientes en pausa', async () => {
  const f = fakeEnv(); const ticks = []; let ended = 0; const states = [];
  const clock = createNarrationClock({ endMs: 1000, onTick: (ms) => ticks.push(ms), onEnd: () => { ended += 1; }, onState: (p) => states.push(p), env: f.env });
  assert.equal(clock.virtual, true);
  assert.equal(clock.playing, false);
  await clock.play();
  f.advance(400); assert.equal(clock.position, 400);
  clock.pause(); assert.equal(f.pending, 0, 'en pausa no queda ningún cuadro pendiente');
  f.advance(5000); assert.equal(clock.position, 400, 'en pausa no avanza');
  clock.seek(800); assert.equal(clock.position, 800);
  await clock.play(); f.advance(100); assert.equal(clock.position, 900);
  f.advance(200);
  assert.equal(ended, 1); assert.equal(clock.ended, true); assert.equal(clock.playing, false);
  assert.equal(clock.position, 1000);
  assert.deepEqual(states.slice(0, 2), [true, false]);
  await clock.play();     // «volver a empezar» tras terminar
  assert.equal(clock.position < 1000, true);
  clock.destroy(); assert.equal(f.pending, 0);
});

test('reloj con voz real: lee audio.currentTime, no inventa tiempo y obedece a los eventos del audio', async () => {
  const f = fakeEnv();
  const handlers = {};
  const audio = {
    currentTime: 0, duration: 12, paused: true, ended: false,
    addEventListener: (type, fn) => { handlers[type] = fn; }, removeEventListener: (type) => { delete handlers[type]; },
    play: async () => { audio.paused = false; handlers.play?.(); }, pause: () => { audio.paused = true; handlers.pause?.(); },
  };
  const ticks = [];
  const clock = createNarrationClock({ audio, endMs: 99999, onTick: (ms) => ticks.push(ms), env: f.env });
  assert.equal(clock.virtual, false);
  assert.equal(clock.duration, 12000, 'la duración es la de la grabación, no la del plan');
  await clock.play();
  audio.currentTime = 2.5; f.advance(16);
  assert.equal(ticks.at(-1), 2500);
  audio.currentTime = 7; handlers.seeked(); assert.equal(ticks.at(-1), 7000);
  clock.seek(3000); assert.equal(audio.currentTime, 3);
  clock.pause(); assert.equal(clock.playing, false); assert.equal(f.pending, 0);
  await clock.play(); audio.ended = true; handlers.ended(); assert.equal(clock.ended, true);
  clock.destroy(); assert.equal(Object.keys(handlers).length, 0, 'destroy quita todos los oyentes del audio');
});

test('reloj con voz real: si el navegador no deja reproducir (sin gesto) play() devuelve false y no se rompe', async () => {
  const audio = { currentTime: 0, duration: 5, addEventListener() {}, removeEventListener() {}, play: async () => { throw new Error('NotAllowedError'); }, pause() {} };
  const clock = createNarrationClock({ audio, endMs: 5000, onTick() {}, env: fakeEnv().env });
  assert.equal(await clock.play(), false);
  assert.equal(clock.playing, false);
});

test('palabras con tiempos reales: validación y aparición exacta (sin reparto lineal)', () => {
  const timed = { id: 't', startMs: 1000, endMs: 5000, text: 'Hola mi niña hermosa', w: [1000, 1200, 1300, 4200] };
  assert.ok(validateNarration({ version: 1, segments: [timed] }).ok);
  for (const w of [[1000, 1200, 1300], [900, 1200, 1300, 4200], [1000, 1300, 1200, 4200], [1000, 1200, 1300, 5001], [1000, 1.5, 1300, 4200], 'no']) {
    assert.ok(!validateNarration({ version: 1, segments: [{ ...timed, w }] }).ok, JSON.stringify(w));
  }
  assert.equal(wordsShownAt(timed, 4, 999), 0);
  assert.equal(wordsShownAt(timed, 4, 1000), 1);
  assert.equal(wordsShownAt(timed, 4, 1299), 2);
  assert.equal(wordsShownAt(timed, 4, 4199), 3, 'una pausa larga no adelanta palabras');
  assert.equal(wordsShownAt(timed, 4, 4200), 4);
  assert.equal(wordsShownAt(timed, 4, 9000), 4);
});

test('escenas: validación de composiciones, fotos y orden', () => {
  const ids = ['f1', 'f2', 'f3', 'f4'];
  const ok = [{ id: 'e1', startMs: 0, layout: 'carta' }, { id: 'e2', startMs: 4000, layout: 'dos', photos: ['f1', 'f2'], dedication: 'Mi lugar', side: 'der' }, { id: 'e3', startMs: 9000, layout: 'collage', photos: ['f1', 'f2', 'f3'] }];
  const check = (scenes) => validateNarration({ ...narration, scenes }, { photoIds: ['f1', 'f2', 'f3', 'f4'] }).ok;
  assert.ok(check(ok));
  assert.ok(!check([]));
  assert.ok(!check([ok[0], { ...ok[1], id: 'e1' }]), 'id repetido');
  assert.ok(!check([ok[1], { ...ok[0], startMs: 4000 }]), 'tiempos que no crecen');
  assert.ok(!check([{ id: 'x', startMs: 0, layout: 'mosaico' }]), 'composición desconocida');
  assert.ok(!check([{ id: 'x', startMs: 0, layout: 'dos', photos: ['f1'] }]), 'faltan fotos');
  assert.ok(!check([{ id: 'x', startMs: 0, layout: 'carta', photos: ['f1'] }]), 'la carta sola no lleva fotos');
  assert.ok(!check([{ id: 'x', startMs: 0, layout: 'una', photos: ['zz'] }]), 'foto inexistente');
  assert.ok(!check([{ id: 'x', startMs: 0, layout: 'dos', photos: [ids[0], ids[0]] }]), 'foto repetida');
  assert.ok(!check([{ id: 'x', startMs: 0, layout: 'carta', dedication: 'x'.repeat(91) }]));
  assert.ok(!check([{ id: 'x', startMs: 0, layout: 'carta', side: 'arriba' }]));
});

test('compositionAt: la escena vigente manda; sin escenas, una foto por tramo o rotación', () => {
  const scenes = [{ id: 'e1', startMs: 1000, layout: 'carta', dedication: 'Hola' }, { id: 'e2', startMs: 6000, layout: 'dos', photos: ['f3', 'f1'] }];
  const at = (t) => compositionAt({ segments: segs, scenes, photoIds, t });
  assert.deepEqual(at(0), { key: 'e1', index: 0, layout: 'carta', photos: [], dedication: 'Hola', side: null });
  assert.equal(at(5999).key, 'e1');
  assert.deepEqual(at(6000).photos, [2, 0]);
  assert.equal(at(999999).key, 'e2');
  const derived = compositionAt({ segments: segs, photoIds, t: 6000 });
  assert.deepEqual([derived.layout, derived.photos, derived.key], ['una', [1], 'foto-1']);
  assert.equal(compositionAt({ segments: segs, photoIds: [], t: 6000 }).layout, 'carta');
});

test('páginas: las marcas del guion siempre cortan y lo que no cabe se reparte parejo, sin partir tramos', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, startMs: i * 1000, endMs: i * 1000 + 900, text: 'palabras '.repeat(12).trim(), paragraph: i % 4 === 0 }));
  const auto = pagesOf(many, { maxChars: 400 });
  assert.ok(auto.length > 3);
  assert.equal(auto[0].from, 0);
  assert.equal(auto.at(-1).to, many.length - 1);
  auto.forEach((p, i) => { if (i) assert.equal(p.from, auto[i - 1].to + 1); assert.ok(many.slice(p.from, p.to + 1).reduce((n, s) => n + s.text.length + 1, 0) <= 400 + 110, 'la página cabe'); });
  const marked = many.map((s, i) => ({ ...s, page: i === 10 || i === 20 }));
  const authored = pagesOf(marked, { maxChars: 2000 });
  assert.deepEqual(authored, [{ from: 0, to: 9 }, { from: 10, to: 19 }, { from: 20, to: 29 }]);
  const phone = pagesOf(marked, { maxChars: 400 });
  assert.ok(phone.length >= 9 && [0, 10, 20].every((i) => phone.some((p) => p.from === i)), 'las marcas se respetan y se subdivide');
  const sizes = phone.map((p) => marked.slice(p.from, p.to + 1).reduce((n, s) => n + s.text.length + 1, 0));
  assert.ok(Math.max(...sizes) <= 520 && Math.min(...sizes) >= 200, `partes parejas: ${sizes}`);
  assert.deepEqual(pagesOf([]), []);
  assert.equal(pageOfSegment(authored, -1), 0);
  assert.equal(pageOfSegment(authored, 15), 1);
  assert.equal(pageOfSegment(authored, 30), 2);
});
