// Datos de PRUEBA del segundo capítulo (no son los borradores reales: esos viven en content-drafts/ y no se versionan). Siguen el MISMO formato que
// los archivos de content-drafts/segundo-capitulo/ y que lee app/letters/chapter-two.js. Los textos son marcadores neutros y reconocibles.
const addDays = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const pad3 = (n) => String(n).padStart(3, '0');

export const MONTHS_Y2 = ['2026-12-11', '2027-01-11', '2027-02-11', '2027-03-11', '2027-04-11', '2027-05-11', '2027-06-11', '2027-07-11', '2027-08-11', '2027-09-11', '2027-10-11', '2027-11-11'];

/**
 * @param {{ status?:'draft'|'review'|'approved', approvedBy?:string, only?:string[] }} [o]
 * @returns {Record<string, object>}  { daily, months, 'love-notes', hugs, reasons, birthday } → contenido de cada archivo
 */
export function chapterTwoFixture({ status = 'draft', approvedBy = null, only = null } = {}) {
  const head = (collection) => ({ schema: 1, collection, chapter: 2, status, contentVersion: 1, ...(status === 'approved' ? { approvedBy: approvedBy || 'Prueba' } : {}) });
  const flat = (collection, prefix, count, label) => ({ ...head(collection), items: Array.from({ length: count }, (_, i) => ({ id: `${prefix}${pad3(i + 1)}`, number: i + 1, text: `[PRUEBA] ${label} ${i + 1} del segundo año.`, mood: 'ternura', form: 'corto' })) });
  const all = {
    daily: { ...head('daily'), items: Array.from({ length: 365 }, (_, i) => ({ id: `c2-${pad3(i + 1)}`, number: i + 1, dateKey: addDays('2026-11-17', i), text: `[PRUEBA] Mensaje diario ${i + 1} del segundo capítulo.`, mood: 'ternura', form: 'corto' })) },
    months: { ...head('months'), items: MONTHS_Y2.map((dateKey, i) => ({ id: `monthly-${dateKey.slice(0, 7)}`, number: i + 1, dateKey, title: dateKey === '2027-01-11' ? 'Un año contigo [PRUEBA]' : `Mes ${i + 1} [PRUEBA]`, kind: dateKey === '2027-01-11' ? 'anniversary' : 'monthly', text: `[PRUEBA] Carta del día 11 número ${i + 1} del segundo año.\n\nSegundo párrafo de prueba.`, mood: 'ternura', form: 'carta' })) },
    'love-notes': flat('love-notes', 'note-y2-', 50, 'Notita'),
    hugs: flat('hugs', 'hug-y2-', 50, 'Abrazo'),
    reasons: flat('reasons', 'reason-y2-', 100, 'Razón'),
    birthday: flat('birthday', 'birthday-y2-', 30, 'Cumpleaños'),
  };
  if (!only) return all;
  return Object.fromEntries(Object.entries(all).filter(([k]) => only.includes(k)));
}

/** Los archivos tal como se sirven en local (ruta → JSON), para el modo vista previa del cargador. */
export function chapterTwoPreviewFiles(options) {
  const names = { daily: 'diarios.json', months: 'mensuales.json', 'love-notes': 'notitas.json', hugs: 'abrazos.json', reasons: 'razones.json', birthday: 'cumpleanos.json' };
  return Object.fromEntries(Object.entries(chapterTwoFixture(options)).map(([k, v]) => [`content-drafts/segundo-capitulo/${names[k]}`, v]));
}
