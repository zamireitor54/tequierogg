// Correcciones de la carta con voz. El guion construido (paquete/guion.json) NO se toca ni se vuelve a transcribir: lo que se corrige se
// guarda aparte (guion/correcciones.json) y se aplica encima al servir la vista previa y al exportar. Puro: sin disco ni red.
//
// correcciones.json:
// { "version": 1,
//   "segments": { "s012": { "base": "texto de partida", "text": "texto corregido", "startMs": 61200 } },
//   "scenes": null | [ { id, startMs, layout, photos?, side?, dedication? } ],   // la lista completa, solo si se cambió alguna escena
//   "photos": { "A001": { "alt": "descripción" } },
//   "finale": null | { "photos": ["A001"] },
//   "highlights": { "s012": [ { from, to, style, phrase } ] },   // realces tuyos por tramo (lista vacía = ninguno); highlights.mjs
//   "autoHighlights": true,                                       // false: solo los tuyos
//   "variety": { "extra": ["A001"] },                             // fotos que además pueden salir en los tramos sin un recuerdo concreto
//   "doubts": { "s012:3": "revisada" }, "omitted": { "0": "añadida" | "descartada" } }   // solo para llevar la cuenta en el editor
import { unitsOf } from '../../app/experiences/reveal.js';
import { HIGHLIGHT_STYLES } from '../../app/experiences/highlights.js';
import { resolveHighlights } from './highlights.mjs';

export const CORRECTIONS_VERSION = 1;
const MIN_SEGMENT_MS = 120;
const SEGMENT_ID = /^s\d{3,4}$/;
const MAX_HIGHLIGHTS = 12;
const MAX_EXTRA_PHOTOS = 120;

export const emptyCorrections = () => ({ version: CORRECTIONS_VERSION, segments: {}, scenes: null, photos: {}, finale: null, highlights: {}, autoHighlights: true, variety: { extra: [] }, doubts: {}, omitted: {} });

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Deja solo lo que se entiende, con sus tipos: lo demás no se guarda. */
export function cleanCorrections(given) {
  const out = emptyCorrections();
  if (!isObject(given) || given.version !== CORRECTIONS_VERSION) return out;
  for (const [id, value] of Object.entries(isObject(given.segments) ? given.segments : {})) {
    if (!SEGMENT_ID.test(id) || !isObject(value) || typeof value.base !== 'string') continue;
    const entry = { base: value.base };
    if (typeof value.text === 'string') entry.text = value.text.replace(/\s+/g, ' ').trim();
    if (Number.isInteger(value.startMs) && value.startMs >= 0) entry.startMs = value.startMs;
    if ('text' in entry || 'startMs' in entry) out.segments[id] = entry;
  }
  if (Array.isArray(given.scenes) && given.scenes.length) {
    out.scenes = given.scenes.filter(isObject).map((s) => {
      const scene = { id: String(s.id || ''), startMs: Math.max(0, Math.round(Number(s.startMs) || 0)), layout: String(s.layout || '') };
      if (Array.isArray(s.photos) && s.photos.length) scene.photos = s.photos.map(String);
      if (s.side === 'izq' || s.side === 'der') scene.side = s.side;
      if (typeof s.dedication === 'string' && s.dedication.trim()) scene.dedication = s.dedication.trim();
      if (typeof s.fija === 'boolean') scene.fija = s.fija;
      return scene;
    }).sort((a, b) => a.startMs - b.startMs);
  }
  for (const [code, value] of Object.entries(isObject(given.photos) ? given.photos : {})) {
    if (typeof value?.alt === 'string' && value.alt.trim()) out.photos[code] = { alt: value.alt.replace(/\s+/g, ' ').trim() };
  }
  if (Array.isArray(given.finale?.photos)) out.finale = { photos: given.finale.photos.map(String) };
  for (const [id, list] of Object.entries(isObject(given.highlights) ? given.highlights : {})) {
    if (!SEGMENT_ID.test(id) || !Array.isArray(list)) continue;
    out.highlights[id] = list.filter((h) => isObject(h) && Number.isInteger(h.from) && Number.isInteger(h.to) && h.from >= 0 && h.to >= h.from
      && Object.hasOwn(HIGHLIGHT_STYLES, h.style) && typeof h.phrase === 'string' && h.phrase)
      .slice(0, MAX_HIGHLIGHTS).map((h) => ({ from: h.from, to: h.to, style: h.style, phrase: h.phrase.slice(0, 400) }));
  }
  if (given.autoHighlights === false) out.autoHighlights = false;
  if (Array.isArray(given.variety?.extra)) out.variety = { extra: [...new Set(given.variety.extra.map(String))].slice(0, MAX_EXTRA_PHOTOS) };
  for (const key of ['doubts', 'omitted']) {
    for (const [k, v] of Object.entries(isObject(given[key]) ? given[key] : {})) if (typeof v === 'string') out[key][k] = v.slice(0, 20);
  }
  return out;
}

const plain = (unit) => unit.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '') || unit.trim();

/** Parejas [i, j] de la subsecuencia común más larga entre dos listas de palabras. */
function matches(a, b) {
  const table = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  const pairs = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { pairs.push([i, j]); i++; j++; } else if (table[i + 1][j] >= table[i][j + 1]) i++; else j++;
  }
  return pairs;
}

/**
 * Comienzos de palabra para un texto corregido: las palabras que siguen conservan su momento exacto; las cambiadas heredan el de la que
 * sustituyen y las añadidas se reparten en el hueco que dejan sus vecinas.
 */
export function retimeWords(oldText, oldStarts, newText, startMs, endMs) {
  const before = unitsOf(oldText);
  const after = unitsOf(newText);
  if (!Array.isArray(oldStarts) || oldStarts.length !== before.length) return undefined;
  const pairs = [...matches(before.map(plain), after.map(plain)), [before.length, after.length]];
  const out = new Array(after.length);
  let i = 0;
  let j = 0;
  for (const [mi, mj] of pairs) {
    const gone = mi - i;
    const added = mj - j;
    if (added > 0) {
      if (gone === added) for (let k = 0; k < added; k++) out[j + k] = oldStarts[i + k];
      else {
        // Desde lo que ocupaban las sustituidas (o la palabra anterior) hasta la siguiente que se conserva.
        const from = gone > 0 ? oldStarts[i] : (j > 0 ? out[j - 1] : startMs);
        const to = mi < before.length ? oldStarts[mi] : endMs;
        const lead = gone > 0 || j === 0 ? 0 : 1;
        const step = Math.max(0, to - from) / (added + lead);
        for (let k = 0; k < added; k++) out[j + k] = Math.round(from + step * (k + lead));
      }
    }
    if (mj < after.length) out[mj] = oldStarts[mi];
    i = mi + 1;
    j = mj + 1;
  }
  let last = startMs;
  return out.map((t) => { last = Math.min(endMs, Math.max(last, Math.round(t))); return last; });
}

function moveStart(segments, index, startMs) {
  const seg = segments[index];
  const prev = segments[index - 1];
  const next = segments[index + 1];
  const low = prev ? prev.startMs + MIN_SEGMENT_MS : 0;
  const high = next ? next.startMs - MIN_SEGMENT_MS : Number.MAX_SAFE_INTEGER;
  const to = Math.round(Math.min(Math.max(startMs, low), Math.max(low, high)));
  const delta = to - seg.startMs;
  if (!delta) return;
  seg.startMs = to;
  seg.endMs = Math.max(to + MIN_SEGMENT_MS, Math.min(seg.endMs + delta, next ? next.startMs : seg.endMs + delta));
  if (seg.w) seg.w = seg.w.map((t) => Math.min(seg.endMs, Math.max(seg.startMs, t + delta)));
  if (prev && prev.endMs > to) {
    prev.endMs = to;
    if (prev.w) prev.w = prev.w.map((t) => Math.min(t, to));
  }
}

/** Pone en cada tramo sus realces de color (la propuesta automática y los tuyos). Cambia `manifest`; el texto no se toca. */
export function applyHighlights(manifest, given, { groups } = {}) {
  const segments = manifest.narration?.segments;
  if (!Array.isArray(segments) || !segments.every((s) => typeof s?.text === 'string')) return [];
  const fix = cleanCorrections(given);
  const { highlights, problems } = resolveHighlights(segments, { overrides: fix.highlights, automatic: fix.autoHighlights, groups });
  for (const segment of segments) { if (highlights[segment.id]) segment.hl = highlights[segment.id]; else delete segment.hl; }
  return problems;
}

/**
 * @param {object} manifest     guion construido (no se modifica)
 * @param {object} given        contenido de correcciones.json
 * @param {{ catalog?: Map<string,{width:number,height:number}> }} [ctx]  fotos disponibles además de las del guion
 * @returns {{ manifest: object, problems: string[] }}  lo que no se puede aplicar se explica y se deja como estaba
 */
export function applyCorrections(manifest, given, { catalog = new Map(), groups } = {}) {
  const fix = cleanCorrections(given);
  const out = structuredClone(manifest);
  const problems = [];
  const segments = out.narration?.segments || [];

  for (const [id, change] of Object.entries(fix.segments)) {
    const index = segments.findIndex((s) => s.id === id);
    const seg = segments[index];
    if (!seg) { problems.push(`${id}: ese tramo ya no existe.`); continue; }
    if (seg.text !== change.base) { problems.push(`${id}: el texto de partida cambió desde que lo corregiste; revísalo.`); continue; }
    if ('text' in change && change.text !== seg.text) {
      if (!change.text) problems.push(`${id}: un tramo no puede quedarse sin texto.`);
      else {
        const w = retimeWords(seg.text, seg.w, change.text, seg.startMs, seg.endMs);
        seg.text = change.text;
        if (w) seg.w = w; else delete seg.w;
      }
    }
    if ('startMs' in change) moveStart(segments, index, change.startMs);
  }

  if (fix.scenes) out.narration.scenes = fix.scenes;
  if (fix.finale && out.finale) out.finale.photos = fix.finale.photos;

  const extra = fix.variety.extra;
  if (extra.length) out.montage = { ...(out.montage || {}), pool: extra };
  const known = new Map((out.photos || []).map((p) => [p.id, p]));
  const original = new Set(known.keys());
  const replaced = !!(fix.scenes || fix.finale);        // solo entonces puede sobrar una foto del guion construido
  const used = new Set([...(out.narration?.scenes || []).flatMap((s) => s.photos || []), ...(out.finale?.photos || []), ...segments.map((s) => s.photo).filter(Boolean), ...(out.montage?.pool || [])]);
  for (const code of used) {
    if (known.has(code)) continue;
    const entry = catalog.get(code);
    const alt = fix.photos[code]?.alt;
    if (!entry) problems.push(`La foto ${code} no está entre las disponibles.`);
    else if (!alt) problems.push(`La foto ${code} necesita una descripción corta antes de usarla.`);
    else known.set(code, { id: code, file: `fotos/${code}.webp`, alt, width: entry.width, height: entry.height });
  }
  for (const [code, value] of Object.entries(fix.photos)) if (known.has(code)) known.set(code, { ...known.get(code), alt: value.alt });
  out.photos = [...known.values()].filter((p) => used.has(p.id) || (!replaced && original.has(p.id)));
  if (out.montage?.pool) out.montage.pool = out.montage.pool.filter((id) => known.has(id));
  problems.push(...applyHighlights(out, fix, { groups }));
  return { manifest: out, problems };
}

const DOUBT = /\{([^{}|]+)\|([^{}]+)\}/g;
const textLines = (source) => String(source || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !l.startsWith('@'));
export const segmentId = (index) => `s${String(index + 1).padStart(3, '0')}`;

/** Palabras marcadas como dudosas en la fuente editable (`{palabra|motivo}`): a qué tramo pertenecen y qué posición ocupan. */
export function parseDoubts(source) {
  const out = [];
  textLines(source).forEach((line, index) => {
    const text = line.slice(line.indexOf('|') + 1).trim();
    let clean = '';
    let from = 0;
    for (const m of text.matchAll(DOUBT)) {
      clean += text.slice(from, m.index);
      const before = unitsOf(clean.replace(/\s+/g, ' ').trimStart()).length;
      const glued = clean !== '' && !/\s$/.test(clean);
      out.push({ segmentId: segmentId(index), wordIndex: glued ? before - 1 : before, word: m[1].trim(), note: m[2].trim() });
      clean += m[1];
      from = m.index + m[0].length;
    }
  });
  return out;
}

/** Lo que se oyó y no está en el texto, según el informe de la construcción: «…: palabra (mm:ss.s); otra (mm:ss.s)». */
export function parseOmitted(report) {
  const item = /^(.*?)\s*\((\d+):(\d+(?:\.\d+)?)\)$/;
  for (const line of String(report || '').split(/\r?\n/)) {
    const parts = line.trim().split(/;\s*/);
    if (!parts.every((p) => item.test(p))) continue;
    return parts.map((part, i) => {
      const [, words, min, sec] = item.exec(part);
      return { index: i, text: (i === 0 ? words.slice(words.indexOf(': ') >= 0 ? words.indexOf(': ') + 2 : 0) : words).trim(), ms: Math.round((Number(min) * 60 + Number(sec)) * 1000) };
    });
  }
  return [];
}

/** Dónde iría una omisión: el tramo que suena en ese momento y el texto con las palabras puestas en su sitio. */
export function suggestInsertion(segments, { text, ms }) {
  let index = segments.findIndex((s, i) => ms < (segments[i + 1]?.startMs ?? Number.MAX_SAFE_INTEGER));
  if (index < 0) index = segments.length - 1;
  const seg = segments[index];
  const units = unitsOf(seg.text);
  let at = Array.isArray(seg.w) ? seg.w.findIndex((t) => t >= ms - 60) : -1;
  if (at < 0) at = units.length;
  const parts = units.map((u) => u.trim());
  parts.splice(at, 0, text);
  return { segmentId: seg.id, wordIndex: at, suggestion: parts.join(' ') };
}
