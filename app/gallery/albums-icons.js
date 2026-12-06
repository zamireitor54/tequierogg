// Iconos lineales de la administración de álbumes (estilo Lucide, mismo trazo que components/icons.js). Son SVG en línea (no usan el sprite
// de index.html) para no depender del integrador; los que ya existen en el sistema se piden a iconSvg().
import { iconSvg } from '../components/icons.js';

const FOLDER = '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>';
const PATHS = {
  folder: FOLDER,
  folderPlus: `${FOLDER}<path d="M12 10v6"/><path d="M9 13h6"/>`,
  folderInput: '<path d="M2 9V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-1"/><path d="M2 13h10"/><path d="m9 16 3-3-3-3"/>',
  folderMinus: `${FOLDER}<path d="M9 13h6"/>`,
  ellipsis: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  squareCheck: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 12 2 2 4-4"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>',
};

/** Elemento <svg> de un icono (decorativo, aria-hidden). `cls` = clases extra. */
export function ic(name, cls = '') {
  const t = document.createElement('template');
  t.innerHTML = PATHS[name]
    ? `<svg class="zg-icon ${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`
    : iconSvg(name, { cls });
  return t.content.firstElementChild;
}

/** Envoltorio `<span class="gv-ico">` con el icono (como los iconos del resto de la vista). */
export function icoSpan(name, cls = '') {
  const s = document.createElement('span');
  s.className = `gv-ico ${cls}`.trim();
  s.setAttribute('aria-hidden', 'true');
  s.append(ic(name));
  return s;
}
