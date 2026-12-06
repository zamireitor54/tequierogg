// Montaje fotográfico de la carta con voz: de las escenas del guion sale, con una semilla, la secuencia completa de composiciones. Sin DOM.
//
// · Una escena de un RECUERDO CONCRETO conserva sus fotos (marcada con `fija: true`, o reconocida por llevar dedicatoria, ser protagonista
//   o hablar de un momento determinado). `fija: false` la libera.
// · Las demás son genéricas: se parten en tramos de 8–14 s cortando SOLO entre frases (mejor en una pausa) y sus fotos salen de una bolsa
//   barajada sin reposición, evitando las usadas hace poco. Nunca se repite una foto dentro de una composición ni en dos seguidas.
// · Todo se calcula de una vez: la misma semilla da el mismo montaje, así que al retroceder o avanzar se ve lo mismo en ese momento.
import { activeIndexAt } from './narration.js';

const MIN_SLOT_MS = 7000;
const SLOT_MS = [8500, 13500];
const QUIET_MAX_MS = 20000;          // una pausa de solo palabras no se alarga más sin foto
const RECENT_MAX = 9;
const NEEDS = Object.freeze({ carta: 0, una: 1, protagonista: 1, dos: 2, collage: 3 });
const VARIATIONS = Object.freeze(['una', 'dos', 'una', 'collage', 'protagonista', 'dos', 'una']);
const CONCRETE = /\b(recuerdo|recuerdas|te acuerdas|me acuerdo|ese dia|aquel dia|esa noche|aquella noche|la primera vez|cuando fuimos|cuando nos|ese momento|aquel momento|esa foto|esta foto|nuestra primera|nuestro primer|cumpleanos|viaje|paseo|nos conocimos|salimos|fuimos)\b/;

const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Semilla nueva (entero positivo de 31 bits). */
export function newSeed(random = Math.random) { return 1 + Math.floor(random() * 2147483000); }

function generator(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const segmentsWithin = (segments, from, to) => segments.filter((s) => s.startMs < to && s.endMs > from);

/** 'fija' (recuerdo concreto) o 'libre' (genérica). */
export function sceneKind(scene, segments, endMs) {
  if (scene.fija === true) return 'fija';
  if (scene.fija === false) return 'libre';
  if (scene.dedication || scene.layout === 'protagonista') return 'fija';
  const said = plain(segmentsWithin(segments, scene.startMs, endMs).map((s) => s.text).join(' '));
  return CONCRETE.test(said) ? 'fija' : 'libre';
}

/** Momentos en los que se puede cambiar de foto dentro de [from, to): comienzos de frase, repartidos y preferiblemente tras un silencio. */
export function cutPoints(segments, from, to, rand) {
  const cuts = [];
  let last = from;
  while (to - last > SLOT_MS[1]) {
    const ideal = last + SLOT_MS[0] + rand() * (SLOT_MS[1] - SLOT_MS[0]);
    let best = null;
    let score = Infinity;
    for (let i = 1; i < segments.length; i++) {
      const at = segments[i].startMs;
      if (at < last + MIN_SLOT_MS || at > to - MIN_SLOT_MS) continue;
      const gap = Math.max(0, at - segments[i - 1].endMs);
      const heavy = segments[i - 1].hl?.some((h) => h.style === 'amor' || h.style === 'fondo') ? 2500 : 0;   // no cortar justo en lo más sentido
      const value = Math.abs(at - ideal) - Math.min(gap, 3000) * 1.5 + heavy;
      if (value < score) { score = value; best = at; }
    }
    if (best == null) break;
    cuts.push(best);
    last = best;
  }
  return cuts;
}

function createBag(pool, rand) {
  let bag = [];
  const refill = () => {
    bag = [...pool];
    for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
  };
  const recent = [];
  const limit = Math.min(RECENT_MAX, Math.max(0, Math.floor(pool.length * 0.6)));
  return {
    remember(ids) {
      for (const id of ids) { const at = recent.indexOf(id); if (at >= 0) recent.splice(at, 1); recent.push(id); }
      while (recent.length > limit) recent.shift();
    },
    /** `n` fotos distintas, sin las de `never` y evitando las recientes mientras haya otras. */
    take(n, never) {
      const out = [];
      const ok = (id, relaxed) => !out.includes(id) && !never.has(id) && (relaxed || !recent.includes(id));
      for (const relaxed of [false, true]) {
        for (let round = 0; round < 2 && out.length < n; round++) {
          if (!bag.length || round > 0) refill();
          for (let i = 0; i < bag.length && out.length < n;) {
            if (ok(bag[i], relaxed)) out.push(...bag.splice(i, 1)); else i++;
          }
        }
        if (out.length === n) break;
      }
      return out;
    },
  };
}

/**
 * @param {object} o
 * @param {Array} o.scenes     escenas del guion (se devuelven tal cual si no hay con qué variar)
 * @param {Array} o.segments   tramos de la narración
 * @param {string[]} o.pool    fotos autorizadas para variar
 * @param {number} o.totalMs
 * @param {number} o.seed
 * @param {boolean} [o.original]  true: el montaje del guion, sin variaciones
 * @returns {Array} escenas { id, startMs, layout, photos, dedication?, side?, from, kind }
 */
export function planMontage({ scenes, segments, pool, totalMs, seed, original = false }) {
  if (!scenes?.length || original || !pool || pool.length < 4) return scenes || null;
  const rand = generator(seed);
  const bag = createBag(pool, rand);
  const spans = scenes.map((scene, i) => {
    const startMs = scene.startMs;
    const endMs = scenes[i + 1]?.startMs ?? Math.max(totalMs, startMs + 1);
    return { scene, startMs, endMs, kind: sceneKind(scene, segments, endMs) };
  });
  const out = [];
  let previous = [];
  let variation = Math.floor(rand() * VARIATIONS.length);
  let side = rand() < 0.5 ? 'izq' : 'der';
  const push = (entry) => { out.push(entry); previous = entry.photos || []; bag.remember(previous); };

  spans.forEach(({ scene, startMs, endMs, kind }, i) => {
    const quiet = scene.layout === 'carta';
    const base = { from: scene.id, kind };
    if (kind === 'fija' || (quiet && endMs - startMs <= QUIET_MAX_MS)) { push({ ...scene, ...base }); return; }
    const next = spans[i + 1];
    const upcoming = next?.kind === 'fija' ? (next.scene.photos || []) : [];
    const starts = [startMs, ...cutPoints(segments, startMs, endMs, rand)];
    starts.forEach((at, k) => {
      let layout = scene.layout;
      if (quiet) layout = k === 0 ? 'carta' : 'una';
      else if (k > 0 || layout === 'carta') { variation = (variation + 1) % VARIATIONS.length; layout = VARIATIONS[variation]; }
      let want = layout === 'collage' && scene.layout === 'collage' && k === 0 ? (scene.photos?.length || 3) : NEEDS[layout];
      if (want > pool.length - 1) { layout = 'una'; want = 1; }
      const never = new Set([...previous, ...(k === starts.length - 1 ? upcoming : [])]);
      const photos = want ? bag.take(want, never) : [];
      if (photos.length < want) layout = photos.length >= 3 ? 'collage' : photos.length === 2 ? 'dos' : photos.length ? 'una' : 'carta';
      side = side === 'izq' ? 'der' : 'izq';
      const entry = { id: k ? `${scene.id}-v${k}` : scene.id, startMs: at, layout, photos, ...base };
      if (layout !== 'dos' || rand() < 0.4) entry.side = side;
      if (k === 0 && scene.dedication) entry.dedication = scene.dedication;
      push(entry);
    });
  });
  return out;
}

/** Fotos que pueden variar: las autorizadas en el guion (`montage.pool`) o, si no lo dice, las que el propio guion ya usa en sus escenas. */
export function poolOf(def) {
  const known = new Set((def.photos || []).map((p) => p.id));
  const listed = def.montage?.pool;
  const used = (def.narration?.scenes || []).flatMap((s) => s.photos || []);
  return [...new Set([...used, ...(Array.isArray(listed) ? listed : [])])].filter((id) => known.has(id));
}

/** Resumen de un montaje (solo números): para revisar la variedad sin mirar las fotos. */
export function montageStats(plan, totalMs) {
  const uses = new Map();
  let consecutive = 0;
  let inside = 0;
  let near = 0;
  const recent = [];
  plan.forEach((c, i) => {
    const photos = c.photos || [];
    if (new Set(photos).size !== photos.length) inside += 1;
    const before = plan[i - 1]?.photos || [];
    if (c.kind !== 'fija' && photos.some((id) => before.includes(id))) consecutive += 1;
    if (c.kind !== 'fija') near += photos.filter((id) => recent.includes(id)).length;
    photos.forEach((id) => { uses.set(id, (uses.get(id) || 0) + 1); recent.push(id); });
    while (recent.length > 6) recent.shift();
  });
  const lengths = plan.map((c, i) => (plan[i + 1]?.startMs ?? totalMs) - c.startMs);
  const free = lengths.filter((_, i) => plan[i].kind !== 'fija');
  return {
    compositions: plan.length,
    fixed: plan.filter((c) => c.kind === 'fija').length,
    photos: uses.size,
    maxUses: Math.max(0, ...uses.values()),
    repeatedInside: inside,
    repeatedConsecutive: consecutive,
    repeatedWithinSix: near,
    averageFreeSeconds: free.length ? Math.round(free.reduce((a, b) => a + b, 0) / free.length / 100) / 10 : 0,
    longestFreeSeconds: free.length ? Math.round(Math.max(...free) / 100) / 10 : 0,
    layouts: plan.reduce((all, c) => ({ ...all, [c.layout]: (all[c.layout] || 0) + 1 }), {}),
  };
}

/** Composición en la que cae el instante `t` (para pruebas e informes). */
export const compositionIndexAt = (plan, t) => Math.max(0, activeIndexAt(plan, t));
