// Portadas ilustradas de las tres libretas. Los dibujos (SVG originales, sin imágenes ni bibliotecas) viven una sola vez en index.html como
// <symbol id="zg-nb-…">, fuera del sprite de iconos; aquí solo se referencian con <use>, así Inicio y Cuadernos comparten la misma portada.
//   General → flor (lavanda, morado suave y rosado) · Geral → fresa (rosado, crema y verde) · Zamir → sol (morado profundo y dorado).
const SVG_NS = 'http://www.w3.org/2000/svg';
const IDS = Object.freeze(['general', 'geral', 'zamir']);

/** Elemento <svg> con la portada completa de una libreta (decorativo: aria-hidden). Proporción 120 × 172. */
export function coverArt(id) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'nb-art');
  svg.setAttribute('viewBox', '0 0 120 172');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#zg-nb-${IDS.includes(id) ? id : 'general'}`);
  svg.append(use);
  return svg;
}

export const COVER_IDS = IDS;
