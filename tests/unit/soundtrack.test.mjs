// Música de fondo de la carta (app/experiences/soundtrack.js) con una banda sonora y un guion INVENTADOS: fragmentos, fundidos, agache con la
// voz, derechos y el controlador con canales de mentira (sin red, sin audio real).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSoundtrack, cueLevel, cuesNear, duckAt, envelopeAt, normalizeSoundtrack } from '../../app/experiences/soundtrack.js';

const raw = {
  version: 1,
  mix: { gain: 1, duck: 0.5, minPauseMs: 1800, riseMs: 1000, fallMs: 500 },
  tracks: [
    { id: 'a', src: '/pista-a.m4a', rights: 'pendiente' },
    { id: 'b', src: '/pista-b.m4a', rights: 'autorizada' },
  ],
  cues: [
    { id: 'uno', track: 'a', startMs: 0, endMs: 60000, offsetMs: 0, gain: 0.1, fadeInMs: 4000, fadeOutMs: 5000, opening: true },
    { id: 'dos', track: 'b', startMs: 90000, endMs: 150000, offsetMs: 20000, gain: 0.08, fadeInMs: 5000, fadeOutMs: 6000 },
  ],
};
// Voz: habla de 1 a 10 s, pausa larga de 10 a 14 s, habla de 14 a 30 s, respiración corta de 30 a 31 s, habla de 31 a 40 s.
const segments = [{ startMs: 1000, endMs: 10000 }, { startMs: 14000, endMs: 30000 }, { startMs: 31000, endMs: 40000 }];

test('sin derechos acreditados una pista no suena fuera de la vista previa local', () => {
  const pub = normalizeSoundtrack(raw);
  assert.deepEqual(pub.cues.map((c) => c.id), ['dos']);
  const local = normalizeSoundtrack(raw, { allowUnlicensed: true });
  assert.deepEqual(local.cues.map((c) => c.id), ['uno', 'dos']);
  assert.equal(normalizeSoundtrack({ ...raw, tracks: [raw.tracks[0]] }), null);
  assert.equal(normalizeSoundtrack({ version: 2 }), null);
});

test('fundidos: entra y sale suave, y fuera del fragmento no suena', () => {
  const [uno] = normalizeSoundtrack(raw, { allowUnlicensed: true }).cues;
  assert.equal(envelopeAt(uno, -1), 0);
  assert.equal(envelopeAt(uno, 0), 0);
  assert.equal(envelopeAt(uno, 2000), 0.5);
  assert.equal(envelopeAt(uno, 30000), 1);
  assert.equal(envelopeAt(uno, 57500), 0.5);
  assert.equal(envelopeAt(uno, 60000), 0);
});

test('agache: baja con la voz, sube en la pausa larga y no en una respiración corta', () => {
  const mix = { duck: 0.5, minPauseMs: 1800, riseMs: 1000, fallMs: 500 };
  assert.equal(duckAt(segments, 5000, mix), 0.5);               // hablando
  assert.equal(duckAt(segments, 12000, mix), 1);                // en mitad de la pausa larga
  assert.ok(duckAt(segments, 10500, mix) > 0.5 && duckAt(segments, 10500, mix) < 1);   // subiendo
  assert.ok(duckAt(segments, 13800, mix) < 1);                  // vuelve a bajar antes de que regrese la voz
  assert.equal(duckAt(segments, 30500, mix), 0.5);              // respiración corta: sigue agachada
  assert.equal(duckAt(segments, 45000, mix), 1);                // terminó la voz
});

test('el volumen nunca pasa de la ganancia del fragmento y con voz queda a la mitad', () => {
  const st = normalizeSoundtrack(raw, { allowUnlicensed: true });
  const [uno] = st.cues;
  for (let ms = 0; ms < 60000; ms += 250) assert.ok(cueLevel(uno, ms, segments, st.mix) <= uno.gain + 1e-9);
  assert.equal(cueLevel(uno, 20000, segments, st.mix), 0.05);
  assert.equal(cueLevel(uno, 12000, segments, st.mix), 0.1);
});

test('solo se piden las pistas cercanas', () => {
  const { cues } = normalizeSoundtrack(raw, { allowUnlicensed: true });
  assert.deepEqual(cuesNear(cues, 30000).map((c) => c.id), ['uno']);
  assert.deepEqual(cuesNear(cues, 70000).map((c) => c.id), []);
  assert.deepEqual(cuesNear(cues, 85000).map((c) => c.id), ['dos']);
});

/* ── Controlador con canales de mentira ─────────────────────────────────────────────────────────────────────────── */
function fakeDom() {
  const made = [];
  class FakeAudio {
    constructor() { this.attrs = {}; this.paused = true; this.currentTime = 0; this.readyState = 4; this.volume = 1; this.dataset = {}; this.listeners = {}; made.push(this); }
    set src(v) { this.attrs.src = v; } get src() { return this.attrs.src; }
    getAttribute(k) { return this.attrs[k] ?? null; } removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); } load() {}
    play() { this.paused = false; return Promise.resolve(); } pause() { this.paused = true; } remove() { this.removed = true; }
    fire(t) { (this.listeners[t] || []).forEach((f) => f()); }
  }
  globalThis.document = { createElement: () => new FakeAudio() };
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  return { made, host: { append() {} } };
}

test('controlador: sigue a la voz, se pausa con ella, recoloca tras un salto y una pista rota no rompe nada', () => {
  const { made, host } = fakeDom();
  const st = normalizeSoundtrack(raw, { allowUnlicensed: true });
  const timers = [];
  const m = createSoundtrack({ soundtrack: st, segments, host, volumeWorks: true, env: { AudioContext: null, setTimeout: (f) => { timers.push(f); return timers.length; }, clearTimeout: () => {} } });
  m.prime();
  assert.equal(m.state.primed, true);
  m.sync(20000, true);
  const a = made.find((x) => x.src === '/pista-a.m4a');
  assert.ok(a && !a.paused, 'suena el primer fragmento');
  assert.equal(a.volume, 0.05);                                 // con voz: la mitad de su ganancia
  assert.ok(Math.abs(a.currentTime - 20) < 0.01, 'colocada en su punto');
  m.sync(20500, false);
  assert.equal(a.paused, true, 'se pausa con la voz');
  m.sync(50000, true);                                          // salto adelante
  assert.ok(Math.abs(a.currentTime - 50) < 0.01, 'recolocada tras el salto');
  m.sync(91000, true);                                          // segundo fragmento (otra pista, desde 20 s de la pista)
  const b = made.find((x) => x.src === '/pista-b.m4a');
  assert.ok(b && !b.paused && Math.abs(b.currentTime - 21) < 0.01);
  b.fire('error');                                              // la pista falla: se calla y no se vuelve a pedir
  m.sync(95000, true);
  assert.deepEqual(m.state.failed, ['b']);
  assert.ok(!made.some((x) => x.src === '/pista-b.m4a' && !x.paused));
  m.setEnabled(false);
  assert.equal(JSON.parse(globalThis.localStorage.getItem('zamge.carta.musica')).on, false, 'la preferencia se recuerda');
  m.destroy();
  assert.ok(made.every((x) => x.paused));
});

test('sin Web Audio y sin volumen ajustable (iPhone antiguo) la música no suena: nunca más fuerte que la voz', () => {
  const { made, host } = fakeDom();
  const m = createSoundtrack({ soundtrack: normalizeSoundtrack(raw, { allowUnlicensed: true }), segments, host, volumeWorks: false, env: { AudioContext: null } });
  m.prime();
  m.sync(20000, true);
  assert.equal(m.available, false);
  assert.equal(made.length, 0);
});
