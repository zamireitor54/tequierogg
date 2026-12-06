// Versiones editadas desde «Mi pequeño rincón» (tabla content_revisions, sql/rincon.sql) aplicadas ENCIMA de los textos originales. Sin DOM.
// Los originales no cambian nunca: la carta editada conserva su id, su colección y su orden, y guarda el original en `original` (para comparar
// o volver a él). Un texto nuevo (is_new) se suma al final de su colección. Lo que llega es solo lo vigente (content_effective()).
// Para quien no es el autor, la base oculta el texto de lo que se movió a un día que aún no llega (llega con cuerpo vacío: solo cambia la fecha) y
// entrega completo lo que se movió a un día ya llegado aunque su original sea de una fecha futura (entonces no está en la lista: se crea aquí).
import { isDateKey, storyYearOf, chapterDay, CHAPTER_ONE, CHAPTER_TWO } from './dates.js';

const CHAPTER_OF = { 'chapter-one': CHAPTER_ONE, 'chapter-two': CHAPTER_TWO };
export const DEDICATION_TITLE = 'Una dedicatoria más';
/** «Día N» del día que ocupa ahora un mensaje diario movido (su título sigue a la fecha, como en el calendario). */
function dayLabel(collection, dateKey) {
  const ch = CHAPTER_OF[collection];
  const d = ch && dateKey ? chapterDay(dateKey, ch) : null;
  return d ? { title: `Día ${d.number}`, number: d.number, order: d.index } : null;
}

const COLLECTIONS = new Set(['chapter-one', 'chapter-two', 'months', 'love-notes', 'hugs', 'reasons', 'birthday', 'new-letters']);
const ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** Filas válidas de content_effective(), sin nada que no se pueda mostrar con seguridad. */
export function normalizeRevisionRows(rows) {
  return (Array.isArray(rows) ? rows : []).filter((r) => r && ID_RE.test(String(r.content_id || '')) && COLLECTIONS.has(r.collection)
    && (r.status === 'published' || r.status === 'archived') && typeof r.body === 'string')
    .map((r) => ({ ...r, date_key: r.date_key ? String(r.date_key).slice(0, 10) : null }));
}

/**
 * @param {object[]} letters  cartas ya construidas (originales del primer y segundo año y cartas nuevas)
 * @param {object[]} rows     filas normalizadas (normalizeRevisionRows)
 * @returns {object[]}  nuevas cartas congeladas (las que no tienen revisión son las MISMAS instancias)
 */
export function applyRevisions(letters, rows) {
  if (!rows?.length) return letters;
  const pending = new Map(rows.map((r) => [r.content_id, r]));
  const out = [];
  for (const l of letters) {
    const r = pending.get(l.id);
    if (!r) { out.push(l); continue; }
    pending.delete(l.id);
    if (r.status === 'archived') { if (!r.is_new) out.push(l); continue; }   // un original no se puede retirar: queda tal cual
    const dateKey = r.date_key && isDateKey(r.date_key) ? r.date_key : l.dateKey;
    const hidden = !r.body.trim();                                           // movido a un día que aún no llega: solo la fecha
    const moved = dateKey && dateKey !== l.dateKey && !r.title ? dayLabel(l.collection, dateKey) : null;
    out.push(Object.freeze({
      ...l,
      title: hidden ? (moved?.title ?? l.title) : (r.title ?? moved?.title ?? l.title),
      body: hidden ? l.body : r.body.trim(),
      ...(moved ? { number: moved.number } : {}),
      ...(dateKey ? { dateKey } : {}),
      revised: true,
      revisionId: r.revision_id || null,
      original: Object.freeze({ title: l.title ?? null, body: l.body, dateKey: l.dateKey || null }),
    }));
  }
  const next = {};
  for (const l of out) next[l.collection] = Math.max(next[l.collection] ?? 0, (l.order ?? -1) + 1);
  // Un original que esta cuenta aún no tenía (su fecha no había llegado) y que se movió a un día que ya llegó.
  for (const r of [...pending.values()]) {
    if (r.is_new || r.status !== 'published' || !r.body.trim() || !CHAPTER_OF[r.collection] || !isDateKey(r.date_key || '')) continue;
    const day = dayLabel(r.collection, r.date_key);
    if (!day) continue;
    pending.delete(r.content_id);
    out.push(Object.freeze({
      id: r.content_id, collection: r.collection, title: r.title || day.title, text: r.body, body: r.body.trim(), dateKey: r.date_key,
      order: day.order, number: day.number, year: r.collection === 'chapter-two' ? 2 : 1, ...(r.collection === 'chapter-two' ? { chapter: 2 } : {}),
      revised: true, revisionId: r.revision_id || null,
    }));
  }
  const added = [...pending.values()].filter((r) => r.is_new && r.status === 'published' && r.body.trim())
    .sort((a, b) => String(a.effective_at || '').localeCompare(String(b.effective_at || '')) || a.content_id.localeCompare(b.content_id));
  for (const r of added) {
    const order = next[r.collection] ?? 0;
    next[r.collection] = order + 1;
    const dateKey = r.date_key && isDateKey(r.date_key) ? r.date_key : undefined;
    // Dedicatoria: una carta más en un día que ya tiene su mensaje (va DESPUÉS del principal; ver home/daily-letter.js).
    const dedication = r.collection === 'new-letters' && !!dateKey;
    out.push(Object.freeze({
      id: r.content_id, collection: r.collection, title: r.title || (dedication ? DEDICATION_TITLE : null), text: r.body, body: r.body.trim(), ...(dateKey ? { dateKey } : {}),
      order, number: order + 1, year: (dateKey && storyYearOf(dateKey)) || 2, isNew: true, dedication, revised: false, revisionId: r.revision_id || null,
    }));
  }
  return out;
}
