// Mensaje diario de Inicio: qué carta se muestra hoy y qué parte de ella se enseña (módulo PURO: sin DOM ni red).
//
// Reglas (todas con la fecha de Bogotá; la elección es estable durante todo el día y cambia a la medianoche de Bogotá):
//   1. una carta NUEVA publicada y autorizada para hoy (nunca borradores, programadas ni cartas que aún no llegan);
//   2. la carta MENSUAL de ese día (el 11 de cada mes);
//   3. el mensaje del CAPÍTULO de ese mismo día (primero o segundo: cada uno cuenta su propio día; el 3-dic-2026 es el Día 17 del segundo);
//   4. si no hay nada con la fecha de hoy: un recuerdo del archivo, la carta que se escribió un día como hoy (mismo mes y día) en
//      el primer capítulo. Se rotula «Un recuerdo para leer hoy» y conserva SU fecha original: jamás se presenta como escrita hoy.
// Desde la sincronización con el calendario, la tarjeta sigue la FECHA ELEGIDA (`resolveDay`): una sola fuente de estado con el calendario.
//   · día con carta(s) legible(s)  → esa carta (si hay varias, la de más prioridad primero y las demás como hermanas);
//   · hoy sin carta                → el recuerdo del archivo (como arriba), rotulado y con acción para ir a su fecha original;
//   · día sin carta                → «Todavía no hemos guardado palabras para este día» (NO_LETTER_TEXT de Cartas) + sugerencia histórica real;
//   · día cuya carta aún no llega  → «Esta carta se abrirá el …», sin su texto.
// No se generan cartas ni se reescribe ningún texto: el extracto sale de las palabras originales, cortado por párrafos o frases completas
// (solo si una sola frase excede el límite se corta en el último espacio y se añade «…»; nunca a mitad de una palabra).
import { CHAPTER_ONE, CHAPTER_TWO, NO_LETTER_TEXT, chapterDay, formatDateKey, parseDateKey, toDateKey, isDateKey } from '../letters/dates.js';
import { paragraphsOf } from '../letters/content.js';
import { titleOf } from '../letters/reader-model.js';
import { selectionFor } from '../letters/calendar-model.js';

export const MEMORY_CHIP = 'Un recuerdo para leer hoy';
export const TODAY_CHIP = 'Para hoy';
export const CARD_LABEL = 'Palabras para mi niña ♡';
export const READ_CTA = 'Leer mi mensajito';
/** Extracto por omisión (caracteres de texto, sin contar el rótulo). Una carta más corta se enseña completa. */
export const EXCERPT_CHARS = 300;

/** FNV-1a de 32 bits: la misma carta todo el día sin usar azar. */
function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** ¿Se puede enseñar hoy? Las nuevas solo si están publicadas y autorizadas; las históricas, solo si su día ya llegó. */
export function isReadableToday(letter, todayKey) {
  if (!letter || typeof letter.id !== 'string') return false;
  if (letter.isDraft || letter.isScheduled) return false;
  return !letter.dateKey || letter.dateKey <= todayKey;
}

/**
 * Recuerdo del archivo para una fecha: la carta del primer capítulo escrita en el mismo mes y día (en otro año), o null si ese día no existe en
 * el capítulo. Con el 29 de febrero (o un capítulo ajeno a este calendario) se elige una carta del capítulo por la fecha, siempre la misma.
 */
export function memoryFor(content, dateKey, todayKey = dateKey) {
  const day = parseDateKey(dateKey);
  const start = parseDateKey(CHAPTER_ONE.start);
  if (!day || !start) return null;
  for (const year of [start.year, start.year + 1]) {
    const key = toDateKey(year, day.month, day.day);
    if (!isDateKey(key) || key === dateKey || key > todayKey) continue;
    const letter = content.forDate(key, { today: todayKey }).find((l) => l.collection === 'chapter-one');
    if (letter && isReadableToday(letter, todayKey)) return letter;
  }
  const pool = content.lettersOf('chapter-one', { today: todayKey }).filter((l) => isReadableToday(l, todayKey));
  return pool.length ? pool[fnv1a(`${dateKey}|memory`) % pool.length] : null;
}

const PRIORITY = ['new-letters', 'months', 'chapter-two', 'chapter-one'];
// Una dedicatoria escrita desde el rincón acompaña al mensaje del día: va después de todo lo demás, nunca lo sustituye.
const priorityOf = (l) => { if (l.dedication) return PRIORITY.length; const i = PRIORITY.indexOf(l.collection); return i < 0 ? PRIORITY.length : i; };

/** Cartas legibles de un día, la más prioritaria primero (nueva > mensual > capítulo). El diario y la carta del día 11 conviven: ninguno sustituye al otro. */
export function lettersOfDay(content, dateKey, todayKey) {
  if (!content || !isDateKey(dateKey) || !isDateKey(todayKey)) return [];
  return content.forDate(dateKey, { today: todayKey }).filter((l) => isReadableToday(l, todayKey)).sort((a, b) => priorityOf(a) - priorityOf(b));
}

/** Carta que se sugiere para volver a leer cuando el día elegido no tiene ninguna: la del mismo día de otro año; si no, la primera del capítulo. */
function suggestionFor(content, dateKey, todayKey) {
  const same = memoryFor(content, dateKey, todayKey);
  if (same?.dateKey && same.dateKey !== dateKey) return { kind: 'same-day', letter: same };
  const first = content.forDate(CHAPTER_ONE.start, { today: todayKey }).find((l) => l.collection === 'chapter-one' && isReadableToday(l, todayKey));
  return first && first.dateKey !== dateKey ? { kind: 'first', letter: first } : null;
}

/**
 * Qué muestra la tarjeta para la fecha elegida (PURO). Una sola fuente de estado con el calendario: `selected` manda.
 * @param {object} content  lettersContent ya cargado (con o sin cartas nuevas)
 * @param {string} selected  'YYYY-MM-DD' elegido en el calendario
 * @param {string} todayKey  'YYYY-MM-DD' de Bogotá
 * @param {{ pinnedId?: string|null }} [o]  carta elegida entre varias del mismo día
 * @returns {{ kind: 'letter'|'memory'|'locked'|'empty', dateKey: string, isToday: boolean, letter?: object, siblings?: object[], source?: string, message?: string, hint?: string, suggestion?: object|null } | null}
 */
export function resolveDay(content, selected, todayKey, { pinnedId = null } = {}) {
  if (!content || !isDateKey(selected) || !isDateKey(todayKey)) return null;
  const isToday = selected === todayKey;
  const sel = selectionFor(selected, { content, today: todayKey });
  const letters = lettersOfDay(content, selected, todayKey);
  if (letters.length) {
    const letter = letters.find((l) => l.id === pinnedId) || letters[0];
    const source = letter.collection === 'new-letters' ? 'new' : letter.collection === 'months' ? 'monthly' : 'chapter';
    return { kind: 'letter', dateKey: selected, isToday, letter, siblings: letters, source };
  }
  if (sel?.state === 'locked') return { kind: 'locked', dateKey: selected, isToday, message: sel.message, hint: '' };
  if (isToday) {
    const memory = memoryFor(content, selected, todayKey);
    if (memory) return { kind: 'memory', dateKey: selected, isToday, letter: memory, siblings: [memory], source: 'memory' };
  }
  return { kind: 'empty', dateKey: selected, isToday, message: NO_LETTER_TEXT, hint: sel?.hint || '', suggestion: suggestionFor(content, selected, todayKey) };
}

/**
 * Compatibilidad: la carta de HOY (lo que Inicio mostraba antes de poder elegir fecha).
 * @returns {{ letter: object, source: 'new'|'monthly'|'chapter'|'memory', isMemory: boolean } | null}
 */
export function pickDailyLetter(content, todayKey) {
  const view = resolveDay(content, todayKey, todayKey);
  return view?.letter ? { letter: view.letter, source: view.source, isMemory: view.kind === 'memory' } : null;
}

/* ── Extracto ─────────────────────────────────────────────────────────────────────────────────── */

const SENTENCE = /[^.!?…]+(?:[.!?…]+["”»)\]]*)\s*|[^.!?…]+$/g;

/** Frases completas de `text` que caben en `budget`; si ni la primera cabe, corte en el último espacio con «…». */
function takeSentences(text, budget) {
  const sentences = (text.match(SENTENCE) || [text]).map((s) => s.trim()).filter(Boolean);
  let out = '';
  for (const s of sentences) {
    const next = out ? `${out} ${s}` : s;
    if (next.length > budget) break;
    out = next;
  }
  if (out) return out;
  const cut = text.slice(0, Math.max(0, budget));
  const space = cut.lastIndexOf(' ');
  const safe = space >= budget * 0.4 ? cut.slice(0, space) : '';
  return safe ? `${safe.replace(/[\s,;:.\-–—]+$/, '')}…` : '';
}

/**
 * Parte de la carta que se enseña en Inicio. Completa si cabe; si no, los primeros párrafos; si el primer párrafo es largo, sus primeras
 * frases. `truncated` indica que hay más texto (el lector lo muestra completo); `partial`, que el último párrafo se cortó por dentro (entonces
 * se señala con «…»). Nunca devuelve texto que no esté en la carta.
 * @returns {{ paragraphs: string[], truncated: boolean, partial: boolean }}
 */
export function excerptFor(body, { maxChars = EXCERPT_CHARS } = {}) {
  const paras = paragraphsOf(body).map((p) => p.trim()).filter(Boolean);
  const out = [];
  let used = 0;
  for (const p of paras) {
    if (used + p.length <= maxChars) { out.push(p); used += p.length; continue; }
    // No cabe entero: si aún hay muy poco, se toman frases completas de este párrafo; si no, se corta en el límite del párrafo anterior.
    let partial = false;
    if (used < Math.min(120, maxChars / 2)) {
      const part = takeSentences(p, maxChars - used);
      if (part) { out.push(part); partial = true; }
    }
    return { paragraphs: out, truncated: true, partial };
  }
  return { paragraphs: out, truncated: false, partial: false };
}

export const MEMORY_NOTE = 'Hoy todavía no hay palabras nuevas: te dejo lo que te escribí un día como hoy.';
/** Texto del segundo capítulo sin aprobar (solo se ve en la vista previa local). */
export const DRAFT_NOTE = 'Borrador para revisión: este mensaje aún no está aprobado.';
export const BACK_TO_TODAY = 'Volver a hoy';

/** Rótulo de contexto de una carta: «Para hoy», «Primer capítulo · Día 17», «Segundo capítulo · Día 17», «Nuestro mes», «Nuestro aniversario» o «Carta nueva». */
export function contextChip(letter, { isToday = false } = {}) {
  if (isToday) return TODAY_CHIP;
  if (letter.collection === 'chapter-one') { const d = letter.dateKey ? chapterDay(letter.dateKey) : null; return d ? `Primer capítulo · Día ${d.number}` : 'Primer capítulo'; }
  if (letter.collection === 'chapter-two') { const d = letter.dateKey ? chapterDay(letter.dateKey, CHAPTER_TWO) : null; return d ? `Segundo capítulo · Día ${d.number}` : 'Segundo capítulo'; }
  if (letter.collection === 'months') return letter.variant === 'anniversary' ? 'Nuestro aniversario' : 'Nuestro mes';
  if (letter.dedication) return letter.title || 'Una dedicatoria más';
  if (letter.collection === 'new-letters') return 'Carta nueva';
  return '';
}

/** Nombre corto de una carta hermana (varias en un mismo día): su título original o su número. */
const siblingLabel = (letter) => (letter.dedication ? (letter.title || 'Una dedicatoria más') : letter.collection === 'months' ? (letter.variant === 'anniversary' ? 'Nuestro aniversario' : 'Nuestro mes') : letter.collection === 'chapter-one' ? 'Primer capítulo' : letter.collection === 'chapter-two' ? 'Segundo capítulo' : letter.collection === 'new-letters' ? 'Carta nueva' : titleOf(letter));

/**
 * Todo lo que pinta la tarjeta del mensaje para la vista de `resolveDay` (puro: sin DOM).
 * @param {object|null} view  resultado de resolveDay
 * @param {{ maxChars?: number, isRead?: (id: string) => boolean }} [o]
 */
export function cardModelOf(view, { maxChars = EXCERPT_CHARS, isRead = () => false } = {}) {
  if (!view) return null;
  const base = { kind: view.kind, label: CARD_LABEL, selectedKey: view.dateKey, isToday: view.isToday, cta: null, goto: null, siblings: [], note: '', paragraphs: [], truncated: false, partial: false, read: null, draft: false, chip: '', date: '', dateKey: null, title: '', id: null };
  const longSel = formatDateKey(view.dateKey, 'long');
  if (view.kind === 'locked') return { ...base, title: longSel, note: view.message, back: view.isToday ? null : BACK_TO_TODAY };
  if (view.kind === 'empty') {
    const sg = view.suggestion;
    const goto = sg ? { dateKey: sg.letter.dateKey, label: sg.kind === 'same-day' ? 'Leer lo que te escribí un día como este' : 'Leer nuestra primera carta', aria: sg.kind === 'same-day' ? `Leer lo que te escribí el ${formatDateKey(sg.letter.dateKey, 'long')}` : `Leer nuestra primera carta, del ${formatDateKey(sg.letter.dateKey, 'long')}` } : null;
    return { ...base, title: longSel, note: view.message, hint: view.hint || '', goto, back: view.isToday ? null : BACK_TO_TODAY };
  }
  const { letter } = view;
  const { paragraphs, truncated, partial } = excerptFor(letter.body, { maxChars });
  const isMemory = view.kind === 'memory';
  return {
    ...base,
    id: letter.id,
    source: view.source,
    isMemory,
    title: titleOf(letter),
    chip: isMemory ? MEMORY_CHIP : contextChip(letter, { isToday: view.isToday }),
    date: letter.dateKey ? formatDateKey(letter.dateKey, 'long') : '',
    dateKey: letter.dateKey || null,
    paragraphs, truncated, partial,
    read: !!isRead(letter.id),
    draft: !!letter.draft, // texto del segundo capítulo aún sin aprobar: la tarjeta lo indica
    cta: READ_CTA,
    note: isMemory ? MEMORY_NOTE : letter.draft ? DRAFT_NOTE : '',
    goto: isMemory && letter.dateKey ? { dateKey: letter.dateKey, label: 'Ir a esa fecha', aria: `Ir al ${formatDateKey(letter.dateKey, 'long')}, la fecha original de esta carta` } : null,
    back: !view.isToday ? BACK_TO_TODAY : null,
    siblings: (view.siblings || []).length > 1 ? view.siblings.map((l) => ({ id: l.id, label: siblingLabel(l), active: l.id === letter.id })) : [],
  };
}
