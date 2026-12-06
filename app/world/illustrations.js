// Ilustraciones propias de «Nuestro pequeño mundo»: SVG en línea, estáticas y ligeras (cada una < 3 KB; sin imágenes, sin bibliotecas, sin
// teselas ni peticiones, sin animación). Son contenido de confianza del repositorio (nunca llevan texto de usuario), por eso se arman
// con una plantilla. Los colores salen del CSS (clases `wd-*` en app/design-system/world/02-illustrations.css → tokens de la paleta).
const NS = 'xmlns="http://www.w3.org/2000/svg"';

function build(cls, viewBox, markup, { slice = false } = {}) {
  const t = document.createElement('template');
  t.innerHTML = `<svg ${NS} class="${cls}" viewBox="${viewBox}" ${slice ? 'preserveAspectRatio="xMidYMid slice" ' : ''}aria-hidden="true" focusable="false">${markup}</svg>`;
  return t.content.firstElementChild;
}

const HEART = 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z';
const PIN = 'M0 0C-7-11-15-18-15-28a15 15 0 1 1 30 0C15-18 7-11 0 0Z';
const SPARK = 'M0-9C1-3 3-1 9 0 3 1 1 3 0 9-1 3-3 1-9 0-3-1-1-3 0-9Z';

/** Mapa ligero de «Nuestros lugares»: manzanas, calles, un río, dos parques y una ruta de puntos entre tres marcadores. Lo importante queda en la
 *  franja central (el contenedor lo recorta con `slice` según su forma). Sin teselas ni Leaflet. */
export function placesArt() {
  return build('wd-art wd-art--map', '0 0 480 320', `
    <rect class="wd-map__land" width="480" height="320"/>
    <path class="wd-map__park" d="M22 52C44 26 104 24 130 54c20 26-8 58-48 62C44 120 6 90 22 52Z"/>
    <path class="wd-map__park" d="M338 222c24-24 78-26 100 4 18 26-6 58-52 62-40 2-72-34-48-66Z"/>
    <path class="wd-map__water" d="M-12 246C62 212 128 268 214 236S350 168 492 204V250C376 224 306 292 214 282S74 262-12 296Z"/>
    <g class="wd-map__blocks">
      <path d="M-10 78L490 52M-10 196L490 164M-10 262L490 288"/>
      <path d="M58-10L36 330M214-10L238 330M406-10L392 330"/>
    </g>
    <g class="wd-map__roads">
      <path d="M-12 128C92 110 176 162 262 120S410 66 492 96"/>
      <path d="M150-12C176 80 118 168 158 332"/>
      <path d="M332-12C312 74 352 150 332 332"/>
    </g>
    <path class="wd-map__route" d="M124 170C176 188 220 112 276 130S346 190 372 168"/>
    <g transform="translate(124 172)"><path class="wd-map__pin" d="${PIN}"/><path class="wd-map__heart" transform="translate(-6.5 -34.5) scale(.55)" d="${HEART}"/></g>
    <g transform="translate(276 134)"><path class="wd-map__pin" d="${PIN}"/><path class="wd-map__heart" transform="translate(-6.5 -34.5) scale(.55)" d="${HEART}"/></g>
    <g transform="translate(372 172)"><path class="wd-map__pin wd-map__pin--soft" d="${PIN}"/><path class="wd-map__heart wd-map__heart--soft" transform="translate(-6.5 -34.5) scale(.55)" d="${HEART}"/></g>
    <circle class="wd-map__dot" cx="214" cy="204" r="3.5"/><circle class="wd-map__dot" cx="64" cy="222" r="3"/><circle class="wd-map__dot" cx="430" cy="128" r="3"/>
  `, { slice: true });
}

/** Tres cuadernos (General, Geral, Zamir) con la identidad de cada libreta: lavanda, rosa y morado profundo. */
export function notebooksArt() {
  const book = (cls, x, rot, motif) => `
    <g class="wd-nb ${cls}" transform="translate(${x} 142) rotate(${rot})">
      <rect class="wd-nb__cover" x="-31" y="-96" width="62" height="96" rx="5"/>
      <path class="wd-nb__spine" d="M-20-96h-6a5 5 0 0 0-5 5v86a5 5 0 0 0 5 5h6Z"/>
      <path class="wd-nb__ribbon" d="M14-96v24l5-5 5 5v-24Z"/>
      <g class="wd-nb__motif" transform="translate(5 -48)">${motif}</g>
    </g>`;
  const leaf = '<path d="M-6 16C0 4 6-8 12-20"/><path d="M-3 10c-8-1-11-7-11-13 7 0 11 5 11 13zM2 0c7-3 9-9 8-15-7 2-9 9-8 15z"/>';
  const flower = '<g><ellipse cx="0" cy="-9" rx="5" ry="8"/><ellipse cx="0" cy="-9" rx="5" ry="8" transform="rotate(72)"/><ellipse cx="0" cy="-9" rx="5" ry="8" transform="rotate(144)"/><ellipse cx="0" cy="-9" rx="5" ry="8" transform="rotate(216)"/><ellipse cx="0" cy="-9" rx="5" ry="8" transform="rotate(288)"/></g><circle r="3"/>';
  const moon = '<path d="M6-16A15 15 0 1 0 14 8A11 11 0 0 1 6-16Z"/><path d="M-12-14v7M-15.500-10.500h7" />';
  return build('wd-art wd-art--books', '0 0 220 150', `
    <ellipse class="wd-nb__shadow" cx="110" cy="144" rx="92" ry="5"/>
    ${book('wd-nb--gen', 62, -9, leaf)}
    ${book('wd-nb--zam', 158, 9, moon)}
    ${book('wd-nb--ger', 110, 0, flower)}
  `);
}

/** Experiencias especiales: un regalo con lazo, un pastelito y destellos. Nada que anticipe una sorpresa concreta. */
export function giftsArt() {
  return build('wd-art wd-art--gifts', '0 0 220 150', `
    <ellipse class="wd-gift__shadow" cx="106" cy="140" rx="86" ry="5"/>
    <g transform="translate(78 140)">
      <rect class="wd-gift__box" x="-38" y="-52" width="76" height="52" rx="6"/>
      <rect class="wd-gift__lid" x="-44" y="-70" width="88" height="22" rx="6"/>
      <rect class="wd-gift__band" x="-7" y="-70" width="14" height="70"/>
      <path class="wd-gift__bow" d="M0-70C-8-90-30-92-30-80c0 10 18 10 30 10zM0-70C8-90 30-92 30-80c0 10-18 10-30 10z"/>
    </g>
    <g transform="translate(156 140)">
      <rect class="wd-cake__base" x="-26" y="-30" width="52" height="30" rx="5"/>
      <path class="wd-cake__icing" d="M-26-30h52v8c-6 5-8-2-13 3s-8-4-13 2-8-5-13 0-8 2-13-5z"/>
      <rect class="wd-cake__candle" x="-2" y="-46" width="4" height="16" rx="2"/>
      <path class="wd-cake__flame" d="M0-58c4 5 4 8 0 11-4-3-4-6 0-11z"/>
    </g>
    <path class="wd-gift__spark" transform="translate(184 52) scale(.9)" d="${SPARK}"/>
    <path class="wd-gift__spark wd-gift__spark--soft" transform="translate(30 70) scale(.7)" d="${SPARK}"/>
    <path class="wd-gift__spark wd-gift__spark--soft" transform="translate(120 26) scale(.55)" d="${SPARK}"/>
    <circle class="wd-gift__dot" cx="206" cy="92" r="2.5"/><circle class="wd-gift__dot" cx="16" cy="104" r="2"/>
  `);
}
