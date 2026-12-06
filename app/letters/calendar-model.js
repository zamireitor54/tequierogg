// Modelo del calendario de Cartas 2.0 (PURO: sin DOM). Une el modelo de fechas (dates.js) con el contenido (content.js):
// qué se muestra al seleccionar un día, cómo se describe cada celda y con qué mes/día se abre el calendario.
// Regla de oro: un día SIN carta es un día sin carta (NO_LETTER_TEXT); jamás se «rellena» con la última.
import { CHAPTER_ONE, CHAPTER_TWO, NO_LETTER_TEXT, bogotaToday, chapterDay, chapterAt, chapterState, formatDateKey, monthKeyOf, isDateKey, addDays, chapterDateKey, shiftMonth } from './dates.js';

export { NO_LETTER_TEXT };

/** Leyenda del calendario (una sola fuente para la rejilla, las etiquetas accesibles y la leyenda visible). */
export const LEGEND = Object.freeze([
  { id: 'letter', label: 'Hay una carta' },
  { id: 'special', label: 'Fecha especial' },
  { id: 'today', label: 'Hoy' },
]);

/** Frase honesta de contexto de un día SIN carta: dónde cae respecto de los dos capítulos. Nunca promete texto que no existe. */
function emptyHint(dateKey, firstPhase) {
  if (firstPhase === 'upcoming') return `El primer capítulo empezó el ${formatDateKey(CHAPTER_ONE.start)}.`;
  const at = chapterAt(dateKey);
  if (at?.chapter === 2) return 'Este día es del segundo capítulo, que todavía no está disponible.';
  if (firstPhase === 'archive') {
    return chapterState(dateKey, CHAPTER_TWO) === 'archive' ? `El segundo capítulo terminó el ${formatDateKey(CHAPTER_TWO.end)}.` : `El primer capítulo terminó el ${formatDateKey(CHAPTER_ONE.end)}.`;
  }
  return '';
}

/**
 * Qué hay en un día.
 *   state: 'letters' (hay carta(s) y ya llegó el día) | 'locked' (existe pero el día aún no llega: no se muestra su texto) | 'empty'
 *   hint : frase de contexto honesta (p. ej. «El primer capítulo terminó el 16 de noviembre de 2026.») o ''
 */
export function selectionFor(dateKey, { content, today = bogotaToday() } = {}) {
  if (!isDateKey(dateKey)) return null;
  const letters = content ? content.forDate(dateKey, { today }) : [];
  const all = content ? content.forDate(dateKey, { today, includeLocked: true }) : [];
  const long = formatDateKey(dateKey, 'full');
  const phase = chapterState(dateKey);
  if (letters.length) return { dateKey, long, state: 'letters', letters, message: '', hint: '' };
  if (all.length) return { dateKey, long, state: 'locked', letters: [], message: `Esta carta se abrirá el ${formatDateKey(dateKey)}.`, hint: '' };
  return { dateKey, long, state: 'empty', letters: [], message: NO_LETTER_TEXT, hint: emptyHint(dateKey, phase) };
}

/**
 * Meses (AAAA-MM, orden cronológico) con cartas en el calendario: todos los del capítulo pedido, más los de las cartas del día 11 y las
 * nuevas con fecha. `available`: solo los que ya tienen alguna carta que llegó (hasta `today`); `all`: incluidos los que aún no llegan.
 * `chapter` (1 | 2) acota a ese capítulo (sus meses y las cartas con fecha dentro de él); sin `chapter` conserva el comportamiento histórico
 * (meses del primer capítulo más cualquier carta con fecha). El segundo capítulo solo cuenta los días que TIENEN texto cargado.
 */
export function lettersMonths({ content = null, today = bogotaToday(), chapter = null } = {}) {
  const all = new Set(); const available = new Set();
  const add = (mk, firstDay) => { if (!mk) return; all.add(mk); if (firstDay <= today) available.add(mk); };
  const ch = chapter === 2 ? CHAPTER_TWO : CHAPTER_ONE;
  const inRange = (key) => !chapter || (key >= ch.start && key <= ch.end);
  if (chapter === 2) {
    const dated = content?.chapterTwoDateKeys?.() || [];
    for (const key of dated) if (isDateKey(key)) add(monthKeyOf(key), key);
    if (!dated.length) for (let mk = monthKeyOf(ch.start); mk && mk <= monthKeyOf(ch.end); mk = shiftMonth(mk, 1)) add(mk, mk === monthKeyOf(ch.start) ? ch.start : `${mk}-01`);
  } else {
    for (let mk = monthKeyOf(ch.start); mk && mk <= monthKeyOf(ch.end); mk = shiftMonth(mk, 1)) {
      const first = `${mk}-01`;
      add(mk, first < ch.start ? ch.start : first); // el primer mes empieza el día en que empieza el capítulo
    }
  }
  for (const key of [...(content?.monthlyDateKeys?.() || []), ...(content?.customDateKeys?.() || [])]) if (isDateKey(key) && inRange(key)) add(monthKeyOf(key), key);
  const sort = (set) => [...set].sort();
  return { all: sort(all), available: sort(available) };
}

/**
 * Con qué se abre el calendario del primer capítulo.
 *  - Con un día pedido (enlace, notificación): el mes de ese día, seleccionado.
 *  - Durante el capítulo: el mes de hoy, con hoy seleccionado.
 *  - Fuera del periodo (hoy ya pasó el 16-nov-2026, o aún no empieza): un mes que SÍ tiene cartas, nunca una rejilla vacía: el último mes con
 *    cartas ya llegadas (nov-2026), o el primero si todavía no llegó ninguna. No se selecciona ningún día y «Hoy» sigue siendo la fecha real
 *    (el marcador de hoy y el botón «Hoy» no cambian; navegar a otros meses es libre).
 */
export function initialCalendar({ today = bogotaToday(), date = null, content = null, chapter = null } = {}) {
  if (date && isDateKey(date)) return { month: monthKeyOf(date), selected: date };
  const todayMonth = monthKeyOf(today);
  const ch = chapter === 2 ? CHAPTER_TWO : CHAPTER_ONE;
  if (chapterDay(today, ch) && (chapter !== 2 || (content?.chapterTwoDateKeys?.() || []).includes(today))) return { month: todayMonth, selected: today };
  const { all, available } = lettersMonths({ content, today, chapter });
  if (available.includes(todayMonth)) return { month: todayMonth, selected: null };
  return { month: available.length ? available[available.length - 1] : (all[0] || todayMonth), selected: null };
}

/**
 * Atajos reales de un capítulo para el panel sin selección: primer mensaje, último mensaje (o el de hoy) y uno al azar (siempre días del capítulo).
 * Con `content` solo se ofrecen días que TIENEN texto ya disponible (el segundo capítulo sin publicar no promete nada); sin él, el capítulo entero.
 */
export function chapterShortcuts(today = bogotaToday(), rand = Math.random, { chapter = 1, content = null } = {}) {
  const ch = chapter === 2 ? CHAPTER_TWO : CHAPTER_ONE;
  const collection = chapter === 2 ? 'chapter-two' : 'chapter-one';
  const days = content ? content.lettersOf(collection, { today }).map((l) => l.dateKey).filter(Boolean).sort() : null;
  const available = days ? days.length : Math.min(ch.days, Math.max(0, (chapterDay(today, ch)?.number ?? (chapterState(today, ch) === 'archive' ? ch.days : 0))));
  if (!available) return [];
  const keyAt = (i) => (days ? days[i] : chapterDateKey(i, ch));
  const first = keyAt(0);
  const last = keyAt(available - 1);
  const random = keyAt(Math.min(available - 1, Math.floor(rand() * available)));
  return [
    { id: 'first', label: 'Primer mensaje', dateKey: first, hint: formatDateKey(first, 'short') },
    { id: 'last', label: available === ch.days ? 'Último mensaje' : 'Mensaje de hoy', dateKey: last, hint: formatDateKey(last, 'short') },
    { id: 'random', label: 'Sorpréndeme', dateKey: random, hint: '' },
  ];
}

/** Descripción accesible de una celda del calendario. */
export function cellLabel(cell, letters = []) {
  if (!cell?.dateKey) return '';
  const parts = [formatDateKey(cell.dateKey, 'long')];
  if (cell.isToday) parts.push('hoy');
  const m = cell.marker;
  if (m?.locked) parts.push('tiene una carta que se abrirá ese día');
  else if (m?.hasLetter) parts.push(letters.length > 1 ? `${letters.length} cartas` : 'hay una carta');
  if (m?.specialLabel) parts.push(m.specialLabel.toLowerCase());
  return parts.join(', ');
}

/** Día siguiente/anterior para el teclado (flechas) dentro de una rejilla. */
export const moveDate = (dateKey, delta) => addDays(dateKey, delta);
