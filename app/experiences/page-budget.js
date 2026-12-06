// Cuánto texto cabe en una página de la carta con voz según la pantalla. Es una estimación (sin DOM): reparte las páginas para que la hoja se
// ajuste a lo escrito sin quedar enorme ni obligar a desplazar. Si aun así algo no cabe, la hoja se desplaza sola. Medidas de 05-narrated.css.
const MIN_CHARS = 140;
const MAX_CHARS = 520;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Qué disposición usa la lectura con ese tamaño: 'movil' | 'tableta' | 'columnas' | 'apaisado' | 'escritorio' (las mismas condiciones que el CSS). */
export function readerLayout(width, height) {
  if (height <= 560 && width > height) return 'apaisado';
  if (width >= 1000) return 'escritorio';
  if (width >= 860 && width > height) return 'columnas';
  return width >= 600 ? 'tableta' : 'movil';
}

/** Caracteres por página para una pantalla de width × height (px CSS). */
export function pageBudget(width, height) {
  const layout = readerLayout(width, height);
  const paper = { movil: width - 24, tableta: Math.min(640, width - 40), columnas: width * 0.55, apaisado: width * 0.6, escritorio: clamp(width * 0.4, 480, 640) }[layout];
  const font = { movil: clamp(width * 0.046, 16.5, 19.5), tableta: 20, columnas: 20, apaisado: 17, escritorio: clamp(width * 0.0155, 20, 24) }[layout];
  const padding = { movil: 38, tableta: 64, columnas: 56, apaisado: 40, escritorio: 84 }[layout];
  const low = layout === 'movil' && height <= 700;
  const stage = low ? clamp(height * 0.25, 118, 190) : layout === 'movil' ? clamp(height * 0.29, 150, 260) : layout === 'tableta' ? clamp(height * 0.35, 200, 400) : 0;
  const chrome = layout === 'apaisado' ? 54 + 66 + 8 : 62 + 112 + 18;       // cabecera, controles y separaciones
  const inside = layout === 'apaisado' ? 78 : layout === 'movil' ? 104 : 118;   // «Para…», paginador y márgenes de la hoja
  const lines = (height - chrome - stage - inside) / (font * (low ? 1.5 : 1.62));
  const perLine = (paper - padding) / (font * 0.47);
  // Los párrafos dejan huecos y una página marcada en el guion puede pasarse un 20 %: de ahí el margen.
  return Math.round(clamp(lines * perLine * (layout === 'movil' || layout === 'apaisado' ? 0.82 : 0.74), MIN_CHARS, MAX_CHARS));
}
