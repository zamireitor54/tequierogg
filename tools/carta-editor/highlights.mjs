// Propuesta automática de realces de color, calculada EN ESTE EQUIPO con una lista de expresiones cariñosas. No lee nada fuera de la carta, no
// envía nada y no toca el texto: devuelve rangos de palabras que el autor puede cambiar en el editor (pestaña «Colores»).
import { HIGHLIGHT_STYLES } from '../../app/experiences/highlights.js';
import { unitsOf } from '../../app/experiences/reveal.js';
import { pagesOf } from '../../app/experiences/narration.js';

// Las expresiones que se colorean en TU carta salen de tu grabación, así que no van en el código: están en
// private/carta-voz/realces-frases.json (las lee files.mjs). Sin ese archivo se usan estas, genéricas.
export const DEFAULT_GROUPS = Object.freeze([
  { style: 'amor', list: ['te quiero mucho', 'te quiero'], every: 1 },
  { style: 'idea', list: ['gracias por'], every: 6 },
  { style: 'ternura', list: ['mi amor'], every: 9 },
]);

/** Lo que viene del archivo privado: { version: 1, groups: [{ style, list, every, reach? }] }, en orden de preferencia. */
export function cleanGroups(raw) {
  if (raw?.version !== 1 || !Array.isArray(raw.groups)) throw new Error('El archivo de expresiones de los realces no tiene el formato esperado.');
  return raw.groups.filter((g) => Object.hasOwn(HIGHLIGHT_STYLES, g?.style) && Array.isArray(g.list)).map((g) => ({
    style: g.style,
    list: g.list.filter((p) => typeof p === 'string' && p.trim()),
    every: Number.isInteger(g.every) && g.every > 0 ? g.every : 1,
    ...(Number.isInteger(g.reach) && g.reach > 0 ? { reach: g.reach } : {}),
  }));
}
const CLOSES = /[.,;:!?…)»”]\s*$/;
export const MAX_SHARE = 0.11;          // de las palabras de la carta, como mucho
const MAX_BACKGROUNDS_PER_PAGE = 1;
const BACKGROUND_PAGE_SHARE = 0.4;      // no todas las páginas llevan fondo

export const plainWord = (unit) => String(unit).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const wordsOf = (segment) => unitsOf(segment.text).map(plainWord);

/** Índice de la primera aparición de `tokens` seguidos en `words`, desde `from` (−1 si no está). */
export function findPhrase(words, tokens, from = 0) {
  for (let i = from; i + tokens.length <= words.length; i++) if (tokens.every((t, k) => words[i + k] === t)) return i;
  return -1;
}

export const phraseAt = (segment, from, to) => wordsOf(segment).slice(from, to + 1).join(' ');

/** Propone los realces de toda la carta: { [idDeTramo]: [{ from, to, style }] }. Determinista. */
export function proposeHighlights(segments, { maxShare = MAX_SHARE, groups = DEFAULT_GROUPS } = {}) {
  const units = segments.map((s) => unitsOf(s.text));
  const words = segments.map(wordsOf);
  const total = words.reduce((n, w) => n + w.length, 0);
  const budget = Math.floor(total * maxShare);
  const taken = segments.map(() => []);
  let used = 0;
  const free = (i, from, to) => taken[i].every((h) => to < h.from || from > h.to);
  for (const { style, list, every, reach = 0 } of groups) {
    const lastUse = new Map();
    for (let i = 0; i < segments.length; i++) {
      for (const phrase of list) {
        const tokens = phrase.split(' ');
        const at = findPhrase(words[i], tokens);
        if (at < 0) continue;
        let to = at + tokens.length - 1;
        for (let more = 0; more < reach && to + 1 < words[i].length && !CLOSES.test(units[i][to]) && free(i, to + 1, to + 1); more++) to += 1;
        const size = to - at + 1;
        if (!free(i, at, to) || used + size > budget) continue;
        if (lastUse.has(phrase) && i - lastUse.get(phrase) < every) continue;
        taken[i].push({ from: at, to, style });
        lastUse.set(phrase, i);
        used += size;
      }
    }
  }
  // Fondo rosa pálido: solo en algunas páginas con una declaración de amor, y solo en su frase.
  const pages = pagesOf(segments);
  const allowed = Math.max(1, Math.floor(pages.length * BACKGROUND_PAGE_SHARE));
  let painted = 0;
  let lastPage = -2;
  pages.forEach((page, p) => {
    if (painted >= allowed || p - lastPage < 2) return;
    let count = 0;
    for (let i = page.from; i <= page.to && count < MAX_BACKGROUNDS_PER_PAGE; i++) {
      if (!taken[i].some((h) => h.style === 'amor') || words[i].length > 24) continue;
      taken[i].push({ from: 0, to: words[i].length - 1, style: 'fondo' });
      count += 1; painted += 1; lastPage = p;
    }
  });
  return Object.fromEntries(segments.map((s, i) => [s.id, taken[i].sort((a, b) => a.from - b.from || a.to - b.to)]).filter(([, list]) => list.length));
}

/**
 * Los realces que corresponden a la carta: la propuesta automática y, encima, lo que el autor dejó por tramo (una lista vacía = sin realce).
 * Cada realce del autor se ancla a sus palabras: si el texto cambió se busca donde quedaron, y si ya no están se avisa y se omite.
 */
export function resolveHighlights(segments, { overrides = {}, automatic = true, groups } = {}) {
  const auto = automatic ? proposeHighlights(segments, { groups }) : {};
  const out = {};
  const problems = [];
  for (const segment of segments) {
    if (!Object.hasOwn(overrides, segment.id)) { if (auto[segment.id]) out[segment.id] = auto[segment.id]; continue; }
    const words = wordsOf(segment);
    const list = [];
    for (const h of overrides[segment.id]) {
      if (!h.phrase) continue;
      const tokens = String(h.phrase).split(' ');
      const here = h.from + tokens.length <= words.length && tokens.every((t, k) => words[h.from + k] === t) ? h.from : findPhrase(words, tokens);
      if (here < 0) { problems.push(`${segment.id}: un realce tuyo ya no encuentra sus palabras; revísalo en «Colores».`); continue; }
      list.push({ from: here, to: here + tokens.length - 1, style: h.style });
    }
    if (list.length) out[segment.id] = list.sort((a, b) => a.from - b.from || a.to - b.to);
  }
  return { highlights: out, problems };
}

/** Solo números: cuánto queda realzado. */
export function highlightStats(segments, highlights) {
  const words = segments.map((s) => unitsOf(s.text).length);
  const total = words.reduce((a, b) => a + b, 0);
  const byStyle = {};
  let colored = 0;
  segments.forEach((s, i) => {
    const marked = new Set();
    for (const h of highlights[s.id] || []) {
      byStyle[h.style] = (byStyle[h.style] || 0) + 1;
      if (h.style !== 'fondo') for (let k = h.from; k <= Math.min(h.to, words[i] - 1); k++) marked.add(k);
    }
    colored += marked.size;
  });
  return { words: total, coloredWords: colored, share: total ? Math.round((colored / total) * 1000) / 10 : 0, segments: Object.keys(highlights).length, byStyle };
}
