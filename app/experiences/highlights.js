// Realces de color de la carta con voz: rangos de PALABRAS de un tramo con un estilo. No cambian el texto ni sus tiempos: solo cómo se pinta
// cada palabra cuando aparece. Sin DOM.
//   segment.hl = [{ from: 3, to: 5, style: 'idea' }]   (índices de unitsOf(segment.text), ambos inclusive)
export const HIGHLIGHT_STYLES = Object.freeze({
  idea: 'Idea central (morado)',
  amor: 'Declaración de amor (cereza)',
  ternura: 'Ternura (rosa oscuro)',
  linea: 'Subrayado fino',
  fondo: 'Pasaje especial (fondo rosa pálido)',
});

export function validHighlights(list, words) {
  return Array.isArray(list) && list.every((h) => h && Number.isInteger(h.from) && Number.isInteger(h.to) && h.from >= 0 && h.to >= h.from && h.to < words && Object.hasOwn(HIGHLIGHT_STYLES, h.style));
}

/** Clases de cada palabra de un tramo (cadena vacía si no lleva realce). `fondo` puede convivir con un color. */
export function highlightClasses(segment, words) {
  const out = Array.from({ length: words }, () => []);
  for (const h of segment.hl || []) {
    for (let i = Math.max(0, h.from); i <= Math.min(words - 1, h.to); i++) {
      const cls = `nx-h-${h.style}`;
      if (!out[i].includes(cls)) out[i].push(cls);
    }
    // El fondo y el subrayado no dejan un resto en el espacio final de su última palabra.
    if ((h.style === 'fondo' || h.style === 'linea') && out[h.to]) out[h.to].push(`nx-h-end-${h.style}`);
  }
  return out.map((c) => c.join(' '));
}
