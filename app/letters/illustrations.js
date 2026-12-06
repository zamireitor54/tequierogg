// Ilustraciones ligeras de Cartas 2.0: SVG estático escrito aquí (contenido de confianza, nunca datos del usuario). Sin imágenes, sin
// animaciones y sin degradados: los colores salen de las clases de app/design-system/letters/*.css (tokens de la paleta).

const HEART = 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z';

/** Solapa de sobre para la apertura del lector (decorativa, se retira al terminar la transición). */
export const ENVELOPE_FLAP = `<svg class="lt-flap__svg" viewBox="0 0 120 56" preserveAspectRatio="none" aria-hidden="true" focusable="false">
  <path class="lt-flap__shape" d="M0 0 H120 L60 56 Z"/>
  <circle class="lt-flap__seal" cx="60" cy="40" r="11"/>
  <path class="lt-flap__heart" transform="translate(54 34) scale(.5)" d="${HEART}"/>
</svg>`;

const ico = (body) => `<svg class="lt-ico" viewBox="0 0 64 64" aria-hidden="true" focusable="false">${body}</svg>`;

/** Ilustración de cada colección (se pinta en su tarjeta). */
export const COLLECTION_ART = Object.freeze({
  calendar: ico(`<rect x="8" y="13" width="48" height="43" rx="9"/><path d="M8 27h48M21 8v10M43 8v10"/>
    <circle class="f" cx="21" cy="38" r="2.2"/><circle class="f" cx="32" cy="38" r="2.2"/><circle class="f" cx="43" cy="38" r="2.2"/>
    <circle class="f" cx="21" cy="47" r="2.2"/><path class="a f" transform="translate(27.5 43) scale(.36)" d="${HEART}"/><circle class="f" cx="43" cy="47" r="2.2"/>`),
  months: ico(`<rect x="14" y="8" width="42" height="40" rx="8" opacity=".45"/><rect x="8" y="16" width="42" height="40" rx="8"/><path d="M8 29h42M20 12v8M38 12v8"/>
    <text class="t" x="29" y="49" text-anchor="middle">11</text>`),
  note: ico(`<path d="M13 9h28l11 11v32a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3V12a3 3 0 0 1 3-3z"/><path d="M41 9v11h11"/><path d="M19 31h24M19 39h24M19 47h13"/>
    <path class="a f" transform="translate(40 40) scale(.5)" d="${HEART}"/>`),
  hug: ico(`<circle cx="24" cy="32" r="17"/><circle cx="40" cy="32" r="17"/><path class="a f" transform="translate(26 26) scale(.5)" d="${HEART}"/>`),
  hundred: '<span class="lt-hundred" aria-hidden="true">100</span>',
  cake: ico(`<path d="M10 56V40a6 6 0 0 1 6-6h32a6 6 0 0 1 6 6v16"/><path d="M5 56h54"/><path d="M10 45c4.5 0 4.5 4 8.5 4s4-4 8-4 4.5 4 8.5 4 4-4 8-4 4.5 4 8.5 4"/>
    <path d="M22 34v-9M32 34v-9M42 34v-9"/><circle class="a f" cx="22" cy="20" r="3"/><circle class="a f" cx="32" cy="20" r="3"/><circle class="a f" cx="42" cy="20" r="3"/>`),
  quill: ico(`<path d="M48 8c-14 2-26 12-30 30l-4 12 12-4C44 42 52 28 48 8z"/><path d="M14 50 30 34"/><path class="a" d="M40 12c0 6 2 10 6 14"/>`),
});

/** Marca discreta del calendario: corazón pequeño (días con carta). */
export const HEART_MARK = `<svg class="lt-heart" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${HEART}"/></svg>`;

/** Sobre cerrado, sencillo y apagado, para los estados vacíos. */
export const EMPTY_ENVELOPE = `<svg class="lt-empty__art" viewBox="0 0 96 72" aria-hidden="true" focusable="false">
  <rect x="8" y="14" width="80" height="50" rx="8"/><path d="M10 18l38 26 38-26"/>
</svg>`;
