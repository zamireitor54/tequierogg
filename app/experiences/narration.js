// Lectura narrada de una experiencia: el texto sigue a la VOZ REAL (audio.currentTime). Módulo SIN DOM: se prueba en Node.
//
// Esquema (versión 1) de `def.narration`:
// {
//   version: 1,
//   segments: [
//     { id: 'seg-01',              // estable y único
//       startMs: 0, endMs: 6400,   // tramo de la grabación en el que se dice (milisegundos desde el inicio del audio; endMs > startMs)
//       text: '…',                 // lo que se lee (textContent, nunca HTML)
//       photo?: 'foto-1',          // id de una foto de def.photos que acompaña este tramo (si falta, la rotación sigue su ritmo)
//       paragraph?: true,          // empieza un párrafo nuevo (para dar aire al texto)
//       page?: true,               // empieza una página nueva de la carta (si ningún tramo lo marca, se pagina solo)
//       w?: [0, 420, …],           // comienzo (ms) de CADA palabra de `text`, medido en la grabación; sin él se reparten dentro del tramo
//       hl?: [{from,to,style}] },  // realces de color por rango de palabras (highlights.js); no cambian texto ni tiempos
//   ],
//   scenes?: [                     // composición de fotos por momentos (si falta, una foto por tramo o por rotación)
//     { id: 'esc-01', startMs: 0, layout: 'carta' | 'una' | 'dos' | 'protagonista' | 'collage', photos?: ['foto-1'],
//       dedication?: '…', side?: 'izq' | 'der' }
//   ],
//   photoEveryMs?: 7000            // ritmo de la rotación de fotos para los tramos que no nombran una (por omisión 8000)
// }
// Reglas: los tramos van ordenados y NO se solapan (puede haber silencios entre ellos); el último puede terminar en la duración del audio.
// Los tiempos salen de la grabación real (transcripción local revisada): aquí no se «calculan» ni se inventan; solo se validan y se leen.
//
// Reloj: la fuente de tiempo es `audio.currentTime` (voz real). En MODO VISTA PREVIA (sin archivo de voz) hay un reloj virtual silencioso que
// recorre esos mismos tiempos para ver el flujo de lectura: la interfaz lo rotula siempre («Vista previa sin voz») y nunca suena nada.

import { unitsOf } from './reveal.js';
import { validHighlights } from './highlights.js';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const MAX_TEXT = 1200;
const MAX_DEDICATION = 90;
export const DEFAULT_PHOTO_EVERY_MS = 8000;
export const DEFAULT_PAGE_CHARS = 520;
/** Cuántas fotos admite cada composición: [mínimo, máximo]. */
export const SCENE_LAYOUTS = Object.freeze({ carta: [0, 0], una: [1, 1], dos: [2, 2], protagonista: [1, 1], collage: [3, 4] });

/** Valida el bloque `narration` de una experiencia. */
export function validateNarration(narration, { photoIds = [], audioDurationMs = null } = {}) {
  const errors = [];
  if (!narration || typeof narration !== 'object') return { ok: false, errors: ['narration no es un objeto.'] };
  if (narration.version !== 1) errors.push('narration.version debe ser 1.');
  const segs = narration.segments;
  if (!Array.isArray(segs) || segs.length === 0) { errors.push('narration.segments debe ser una lista con al menos un tramo.'); return { ok: false, errors }; }
  const seen = new Set();
  let prevEnd = -1;
  segs.forEach((s, i) => {
    const w = `tramo ${i + 1}`;
    if (!s || typeof s !== 'object') { errors.push(`${w}: no es un objeto.`); return; }
    if (typeof s.id !== 'string' || !ID_RE.test(s.id)) errors.push(`${w}: id no válido.`);
    else if (seen.has(s.id)) errors.push(`${w}: id repetido (${s.id}).`); else seen.add(s.id);
    if (!Number.isInteger(s.startMs) || !Number.isInteger(s.endMs) || s.startMs < 0) errors.push(`${w}: startMs y endMs deben ser enteros ≥ 0.`);
    else {
      if (s.endMs <= s.startMs) errors.push(`${w}: endMs debe ser mayor que startMs.`);
      if (s.startMs < prevEnd) errors.push(`${w}: se solapa con el anterior (debe empezar en ${prevEnd} ms o después).`);
      prevEnd = s.endMs;
      if (audioDurationMs != null && s.endMs > audioDurationMs + 250) errors.push(`${w}: termina después del final del audio (${audioDurationMs} ms).`);
    }
    if (typeof s.text !== 'string' || !s.text.trim() || s.text.length > MAX_TEXT) errors.push(`${w}: texto vacío o demasiado largo.`);
    if (s.photo != null && !photoIds.includes(s.photo)) errors.push(`${w}: la foto «${s.photo}» no existe en photos.`);
    if (s.w != null && !validWordStarts(s)) errors.push(`${w}: «w» debe dar un comienzo por palabra, en orden y dentro del tramo.`);
    if (s.hl != null && (typeof s.text !== 'string' || !validHighlights(s.hl, unitsOf(s.text).length))) errors.push(`${w}: «hl» debe señalar palabras que existan, con un estilo conocido.`);
  });
  if (narration.scenes != null) validateScenes(narration.scenes, photoIds, errors);
  if (narration.photoEveryMs != null && (!Number.isInteger(narration.photoEveryMs) || narration.photoEveryMs < 2500 || narration.photoEveryMs > 60000)) errors.push('photoEveryMs debe estar entre 2500 y 60000.');
  return { ok: errors.length === 0, errors };
}

function validWordStarts(s) {
  if (!Array.isArray(s.w) || s.w.length !== unitsOf(s.text).length) return false;
  return s.w.every((t, i) => Number.isInteger(t) && t >= s.startMs && t <= s.endMs && (i === 0 || t >= s.w[i - 1]));
}

function validateScenes(scenes, photoIds, errors) {
  if (!Array.isArray(scenes) || scenes.length === 0) { errors.push('narration.scenes debe ser una lista con al menos una escena.'); return; }
  const seen = new Set();
  let prev = -1;
  scenes.forEach((c, i) => {
    const w = `escena ${i + 1}`;
    if (!c || typeof c !== 'object') { errors.push(`${w}: no es un objeto.`); return; }
    if (typeof c.id !== 'string' || !ID_RE.test(c.id) || seen.has(c.id)) errors.push(`${w}: id no válido o repetido.`); else seen.add(c.id);
    if (!Number.isInteger(c.startMs) || c.startMs < 0 || c.startMs <= prev) errors.push(`${w}: startMs debe ser un entero y crecer escena a escena.`); else prev = c.startMs;
    const range = SCENE_LAYOUTS[c.layout];
    if (!range) { errors.push(`${w}: composición desconocida (${c.layout}).`); return; }
    const list = c.photos || [];
    if (!Array.isArray(list) || list.length < range[0] || list.length > range[1]) errors.push(`${w}: «${c.layout}» pide entre ${range[0]} y ${range[1]} fotos.`);
    else if (list.some((id) => !photoIds.includes(id))) errors.push(`${w}: nombra una foto que no existe en photos.`);
    else if (new Set(list).size !== list.length) errors.push(`${w}: repite una foto dentro de la misma escena.`);
    if (c.dedication != null && (typeof c.dedication !== 'string' || c.dedication.length > MAX_DEDICATION)) errors.push(`${w}: la dedicatoria es demasiado larga.`);
    if (c.side != null && c.side !== 'izq' && c.side !== 'der') errors.push(`${w}: side debe ser "izq" o "der".`);
  });
}

/** Duración total que cubren los tramos (fin del último). */
export const narrationEnd = (segments) => (segments?.length ? segments[segments.length - 1].endMs : 0);

/**
 * Tramo activo a los `t` ms: el último que ya empezó. Entre dos tramos (silencio) sigue siendo «el último leído»: el texto no parpadea.
 * Antes del primero devuelve -1. Búsqueda binaria (los tramos están ordenados).
 */
export function activeIndexAt(segments, t) {
  let lo = 0; let hi = (segments?.length || 0) - 1; let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].startMs <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/** ¿Se está diciendo ahora? (dentro de [startMs, endMs) de ese tramo) */
export const isSpeakingAt = (segments, t) => { const i = activeIndexAt(segments, t); return i >= 0 && t < segments[i].endMs; };

/** Cuántas palabras del tramo activo deben verse a los `t` ms: las que ya empezaron (si el tramo trae `w`) o un reparto lineal. Al terminar, todas. */
export function wordsShownAt(segment, totalWords, t) {
  if (!segment || totalWords <= 0) return 0;
  if (t >= segment.endMs) return totalWords;
  if (segment.w?.length === totalWords) { let n = 0; while (n < totalWords && segment.w[n] <= t) n += 1; return n; }
  if (t <= segment.startMs) return 0;
  return Math.min(totalWords, Math.max(1, Math.ceil(((t - segment.startMs) / (segment.endMs - segment.startMs)) * totalWords)));
}

/** Foto que acompaña el instante `t`: la del tramo (si la nombra) o la rotación por tiempo. null si no hay fotos. */
export function photoIndexAt({ segments, photoIds, t, everyMs = DEFAULT_PHOTO_EVERY_MS }) {
  if (!photoIds?.length) return null;
  const i = activeIndexAt(segments, t);
  const named = i >= 0 ? segments[i].photo : null;
  if (named) return photoIds.indexOf(named);
  return Math.floor(Math.max(0, t) / Math.max(1000, everyMs)) % photoIds.length;
}

/**
 * Composición de fotos a los `t` ms. Con `scenes` manda la última escena que ya empezó (antes de la primera, la primera); sin ellas se deriva
 * una escena de «una» foto del tramo o de la rotación. `photos` son índices de def.photos; `key` cambia solo cuando cambia lo que se ve.
 * @returns {{ key: string, index: number, layout: string, photos: number[], dedication: string|null, side: string|null }}
 */
export function compositionAt({ segments, scenes, photoIds, t, everyMs = DEFAULT_PHOTO_EVERY_MS }) {
  if (scenes?.length) {
    const index = Math.max(0, activeIndexAt(scenes, t));
    const c = scenes[index];
    return { key: c.id, index, layout: c.layout, photos: (c.photos || []).map((id) => photoIds.indexOf(id)), dedication: c.dedication || null, side: c.side || null };
  }
  const i = photoIndexAt({ segments, photoIds, t, everyMs });
  return i == null
    ? { key: 'sin-fotos', index: -1, layout: 'carta', photos: [], dedication: null, side: null }
    : { key: `foto-${i}`, index: i, layout: 'una', photos: [i], dedication: null, side: null };
}

/**
 * Páginas de la carta: rangos [from, to] de tramos. Las marcas `page` del guion siempre cortan; un bloque que no cabe en `maxChars` (la pantalla
 * de un teléfono admite menos que la de un escritorio) se reparte en partes parejas, cortando preferiblemente al final de una frase.
 */
export function pagesOf(segments, { maxChars = DEFAULT_PAGE_CHARS } = {}) {
  if (!segments?.length) return [];
  const blocks = [0];
  segments.forEach((s, i) => { if (i > 0 && s.page) blocks.push(i); });
  const pages = [];
  blocks.forEach((from, b) => {
    const to = (blocks[b + 1] ?? segments.length) - 1;
    const size = (i) => segments[i].text.length + 1;
    let total = 0;
    for (let i = from; i <= to; i++) total += size(i);
    let parts = total <= maxChars * 1.2 ? 1 : Math.ceil(total / maxChars);
    let start = from;
    let acc = 0;
    for (let i = from; i < to && parts > 1; i++) {
      acc += size(i);
      const target = total / parts;                           // lo que queda, repartido entre las partes que faltan
      const sentenceEnd = /[.!?…:]["»”)]?\s*$/.test(segments[i].text);
      if ((acc >= target * 0.75 && sentenceEnd) || acc + size(i + 1) / 2 >= target) { pages.push({ from: start, to: i }); start = i + 1; total -= acc; acc = 0; parts -= 1; }
    }
    pages.push({ from: start, to });
  });
  return pages;
}

/** Índice de la página que contiene el tramo `i` (antes del primero, la primera). */
export function pageOfSegment(pages, i) {
  const k = pages.findIndex((p) => i >= p.from && i <= p.to);
  return k < 0 ? (i < 0 ? 0 : pages.length - 1) : k;
}

/** Reanudación: no se reanuda al final (completada) ni en los primeros 3 s (se empieza de cero); se retrocede 2 s para recuperar el hilo. */
export function resumePoint(positionMs, durationMs) {
  if (!Number.isFinite(positionMs) || positionMs < 3000) return 0;
  if (Number.isFinite(durationMs) && durationMs > 0 && positionMs >= durationMs - 2500) return 0;
  return Math.max(0, Math.round(positionMs) - 2000);
}

/**
 * Reloj de la lectura. Con `audio` (voz real) lee `audio.currentTime`; sin audio es el reloj virtual de la VISTA PREVIA (silencioso).
 * Un solo bucle `requestAnimationFrame` mientras corre; nada cuando está en pausa. `onTick(ms)` se llama a cada cuadro y en cada salto.
 * @param {object} o
 * @param {HTMLAudioElement|null} [o.audio]
 * @param {number} o.endMs                duración que debe recorrer la vista previa
 * @param {(ms:number)=>void} o.onTick
 * @param {()=>void} [o.onEnd]
 * @param {(playing:boolean)=>void} [o.onState]
 * @param {{now:()=>number, raf:(f:FrameRequestCallback)=>number, caf:(n:number)=>void}} [o.env]  solo pruebas
 */
export function createNarrationClock({ audio = null, endMs, onTick, onEnd = () => {}, onState = () => {}, env = {} }) {
  const now = env.now || (() => performance.now());
  const raf = env.raf || ((f) => requestAnimationFrame(f));
  const caf = env.caf || ((n) => cancelAnimationFrame(n));
  let handle = 0;
  let playing = false;
  let virtual = 0;          // ms (solo vista previa)
  let startedAt = 0;
  let ended = false;
  const off = [];

  const position = () => (audio ? Math.round(audio.currentTime * 1000) : Math.round(virtual + (playing ? now() - startedAt : 0)));
  const duration = () => (audio && Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration * 1000) : endMs);
  const frame = () => {
    handle = 0;
    const p = position();
    onTick(p);
    if (!audio && p >= endMs) { finish(); return; }
    if (playing) handle = raf(frame);
  };
  const loop = () => { if (!handle && playing) handle = raf(frame); };
  function finish() {
    if (ended) return;
    ended = true; playing = false;
    if (handle) { caf(handle); handle = 0; }
    if (!audio) virtual = endMs;
    onTick(Math.min(position(), duration()));
    onState(false);
    onEnd();
  }
  function setPlaying(on) { if (on === playing) return; playing = on; onState(on); if (on) { ended = false; loop(); } else if (handle) { caf(handle); handle = 0; onTick(position()); } }

  if (audio) {
    const on = (type, fn) => { audio.addEventListener(type, fn); off.push(() => audio.removeEventListener(type, fn)); };
    on('play', () => setPlaying(true));
    on('playing', () => setPlaying(true));
    on('pause', () => { if (!audio.ended) setPlaying(false); });
    on('ended', finish);
    on('seeked', () => onTick(position()));
    on('timeupdate', () => { if (!playing) onTick(position()); });   // con la voz en pausa el reloj no corre, pero un salto se refleja
  }

  return {
    get playing() { return playing; },
    get position() { return position(); },
    get duration() { return duration(); },
    get ended() { return ended; },
    get virtual() { return !audio; },
    /** Empieza o reanuda. Con voz real, el navegador exige el gesto de la persona: la promesa puede rechazarse y se devuelve false. */
    async play() {
      if (audio) { try { await audio.play(); return true; } catch { return false; } }
      if (virtual >= endMs) virtual = 0;
      startedAt = now(); setPlaying(true); return true;
    },
    pause() {
      if (audio) { audio.pause(); return; }
      if (playing) { virtual += now() - startedAt; setPlaying(false); }
    },
    toggle() { return playing ? (this.pause(), Promise.resolve(false)) : this.play(); },
    /** Salta a `ms` (con voz real mueve la grabación; en la vista previa, el reloj virtual). */
    seek(ms) {
      const to = Math.max(0, Math.min(Math.round(ms), duration()));
      ended = false;
      if (audio) { try { audio.currentTime = to / 1000; } catch { /* aún sin metadatos */ } } else { virtual = to; if (playing) startedAt = now(); }
      onTick(to);
    },
    destroy() {
      if (handle) caf(handle); handle = 0;
      playing = false;
      off.splice(0).forEach((f) => f());
    },
  };
}
