// Portada de Cartas 2.0, en dos zonas y sin repetir nada:
//   1. «Nuestro primer capítulo» y «Nuestro segundo capítulo» (identidad, periodo, cantidad de mensajes y acceso al calendario de cada uno);
//   2. «Nuestra biblioteca»: UNA tarjeta por colección (meses, notitas, abrazos, razones, cumpleaños y, si existen, cartas nuevas). Dentro de cada
//      colección se elige Todos / Primer año / Segundo año, de modo que ningún registro aparece dos veces.
// El mensaje destacado de Inicio ya vive en Inicio («Palabras para mi niña»): esta portada no lo repite. Todo sale de los datos reales
// (catálogo y resúmenes calculados), nada se escribe a mano.
import { h } from '../utils/dom.js';
import { icon, staticHtml } from './parts.js';
import { COLLECTION_ART } from './illustrations.js';
import { libraryCards, libraryTotals } from './library-model.js';
import { lettersHash } from './route-state.js';
import { CHAPTER_ONE, CHAPTER_TWO, bogotaToday, chapterDay, chapterState, formatDateKey } from './dates.js';

/** Línea de estado de un capítulo respecto de «hoy» (Bogotá): nunca promete lo que no existe. */
export function chapterStatusLine(chapter, { today = bogotaToday(), available = 0, total = 0 } = {}) {
  const ch = chapter === 2 ? CHAPTER_TWO : CHAPTER_ONE;
  const state = chapterState(today, ch);
  const day = chapterDay(today, ch);
  if (state === 'upcoming') return `Empieza el ${formatDateKey(ch.start)}.`;
  if (state === 'daily') return available || chapter === 1 ? `Hoy es el Día ${day.number} de ${ch.days}.` : `Hoy es el Día ${day.number}; los mensajes se abrirán cuando estén disponibles.`;
  if (state === 'archive') return `Terminó el ${formatDateKey(ch.end)}; todos sus mensajes siguen aquí.`;
  return total ? '' : '';
}

function chapterBlock({ chapter, summary, today, available, draft }) {
  const ch = chapter === 2 ? CHAPTER_TWO : CHAPTER_ONE;
  const id = chapter === 2 ? 'chapter-two' : 'chapter-one';
  const title = chapter === 2 ? 'Nuestro segundo capítulo' : 'Nuestro primer capítulo';
  const count = ch.days; // el 365 es la identidad del capítulo (siempre sus 365 días); lo ya disponible va en el titular
  const status = chapterStatusLine(chapter, { today, available, total: summary.count || 0 });
  const headline = !summary.loaded ? `${count} días` : available >= count ? `${count} días, ${count} mensajes` : `${count} días, ${available} ya disponibles`;
  return h('section', { class: `lt-chapter lt-chapter--${chapter === 2 ? 'two' : 'one'}`, 'aria-labelledby': `lt-chapter-${chapter}-title`, 'data-chapter': id },
    h('div', { class: 'lt-chapter__top' },
      h('h2', { class: 'lt-eyebrow', id: `lt-chapter-${chapter}-title` }, title),
      h('p', { class: 'lt-chapter__num', 'aria-hidden': 'true' }, String(count)),
      h('p', { class: 'lt-chapter__headline' }, headline),
      h('p', { class: 'lt-chapter__period' }, summary.period),
      status ? h('p', { class: 'lt-chapter__status' }, status) : null,
      draft ? h('p', { class: 'lt-chapter__draft' }, 'Borrador para revisión: aún no está aprobado.') : null),
    h('a', { class: 'zg-btn zg-btn--secondary zg-btn--pill lt-chapter__cta', href: lettersHash({ collection: id }), 'data-chapter-cta': id }, icon('calendar'), chapter === 2 ? 'Abrir el segundo capítulo' : 'Explorar nuestro calendario'));
}

function collectionCard(card) {
  return h('a', { class: `lt-coll lt-coll--${card.tone} lt-coll--${card.area}`, href: lettersHash({ collection: card.id }), 'data-collection': card.id },
    staticHtml('div', 'lt-coll__art', COLLECTION_ART[card.art] || ''),
    h('div', { class: 'lt-coll__text' }, h('h3', { class: 'lt-coll__title' }, card.title), h('p', { class: 'lt-coll__desc' }, card.description)),
    h('div', { class: 'lt-coll__meta' },
      h('span', { class: 'lt-coll__count' }, card.countLabel, card.readLabel ? h('span', { class: 'lt-coll__read' }, `· ${card.readLabel}`) : null),
      h('span', { class: 'lt-coll__go' }, card.action, icon('chevronRight'))),
    card.yearsLabel ? h('p', { class: 'lt-coll__years' }, card.yearsLabel) : null);
}

/**
 * @param {object} o
 * @param {object} o.content      lettersContent (ya cargado)
 * @param {object} o.readState
 * @param {{ count: number }|null} [o.newLetters]  cartas nuevas visibles (solo con el esquema habilitado; count 0 ofrece escribir la primera)
 * @param {string} [o.newNote]    nota honesta (esquema sin migrar) si encaja
 * @param {string} [o.today]      «hoy» en Bogotá (las pruebas lo fijan)
 */
export function renderHome({ content, readState, newLetters = null, newNote = '', today = bogotaToday() }) {
  const catalog = content.catalog();
  const cards = libraryCards(catalog, {
    includeNew: newLetters,
    readCount: (id) => readState.countRead(content.lettersOf(id, { today }).map((l) => l.id)),
    yearsOf: (id) => content.yearsOf(id, { today }),
    countOfYear: (id, y) => content.lettersOf(id, { today }).filter((l) => (l.year || 1) === y).length,
  });
  const totals = libraryTotals(catalog);
  const info = content.chapterTwoInfo();
  const draft = (info.parts?.daily?.status || 'approved') !== 'approved';
  return h('div', { class: 'lt-home' },
    h('div', { class: 'lt-chapters' },
      chapterBlock({ chapter: 1, summary: content.summaryOf(1), today, available: content.lettersOf('chapter-one', { today }).length }),
      chapterBlock({ chapter: 2, summary: content.summaryOf(2), today, available: content.lettersOf('chapter-two', { today }).length, draft })),
    h('section', { class: 'lt-library', 'aria-labelledby': 'lt-library-title' },
      h('div', { class: 'lt-library__head' }, h('h2', { class: 'lt-section-title', id: 'lt-library-title' }, 'Nuestra biblioteca'), h('p', { class: 'lt-library__count' }, totals.label)),
      h('div', { class: `lt-shelf${newLetters ? ' lt-shelf--new' : ''}` }, cards.map(collectionCard)),
      newNote ? h('p', { class: 'lt-library__note' }, icon('pencil'), newNote) : null));
}
