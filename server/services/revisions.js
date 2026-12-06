'use strict';
// Versiones de los textos (tabla content_revisions, sql/rincon.sql). Los originales no se tocan nunca: una edición es una fila nueva con el
// mismo identificador. Aquí, sin red: cuál es la versión vigente de cada texto y qué texto principal le toca a una fecha.

const effectiveAt = (r) => Date.parse(r.publish_at || r.published_at || r.created_at || '') || 0;

/**
 * La revisión vigente de cada identificador: la publicada (o retirada) más reciente cuya hora ya llegó. Igual que content_effective() en la base.
 * @param {object[]} rows  filas de content_revisions
 * @param {Date} now
 * @returns {Map<string, object>}  content_id → fila vigente
 */
function effectiveRevisions(rows, now = new Date()) {
  const limit = now.getTime();
  const best = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !['published', 'archived'].includes(r.status)) continue;
    const at = effectiveAt(r);
    if (!at || at > limit) continue;
    const prev = best.get(r.content_id);
    if (!prev || at > effectiveAt(prev) || (at === effectiveAt(prev) && Date.parse(r.created_at) > Date.parse(prev.created_at))) best.set(r.content_id, r);
  }
  return best;
}

/**
 * El texto PRINCIPAL de una fecha en una colección diaria, con las ediciones aplicadas. Un texto movido a otra fecha deja de ser de la suya;
 * uno movido aquí pasa a serlo. Un texto retirado no cuenta.
 * @param {{ id: string, date_key: string, body: string }[]} originals  textos originales de esa colección que caen en `dateKey`
 * @param {Map<string, object>} effective  salida de effectiveRevisions (solo de esa colección)
 * @returns {{ id: string, body: string, revised: boolean } | null}
 */
function mainTextFor(dateKey, originals, effective) {
  const here = [];
  for (const o of originals || []) {
    const rev = effective.get(o.id);
    if (!rev) { if (o.date_key === dateKey) here.push({ id: o.id, body: o.body, revised: false }); continue; }
    if (rev.status !== 'published') continue;
    if ((rev.date_key || o.date_key) === dateKey) here.push({ id: o.id, body: rev.body, revised: true });
  }
  for (const [id, rev] of effective) {
    if (rev.status !== 'published' || rev.date_key !== dateKey || rev.is_new) continue;
    if (!here.some((h) => h.id === id) && !(originals || []).some((o) => o.id === id)) here.push({ id, body: rev.body, revised: true });
  }
  here.sort((a, b) => a.id.localeCompare(b.id));
  const pick = here.find((h) => String(h.body || '').trim());
  return pick ? { ...pick, body: String(pick.body).trim() } : null;
}

module.exports = { effectiveRevisions, mainTextFor };
