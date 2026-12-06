// Confirmación accesible (reemplaza a confirm() y prompt() nativos). Devuelve una promesa que resuelve true solo si la
// persona acepta de forma explícita; Esc, el fondo y «Cancelar» resuelven false. El foco inicial va al botón seguro.
import { h } from '../utils/dom.js';
import { galleryStyles } from './styles.js';
import { createDialog, actionButton, icon, nextId } from './form-dialog.js';

const SAFE_PROTOCOLS = new Set(['https:', 'http:', 'blob:', 'data:']);

/** Miniatura que identifica el recuerdo: URL (texto), objeto { src|url, alt } o un nodo ya construido. */
function thumbNode(thumb) {
  if (!thumb) return null;
  const box = h('div', { class: 'gf-confirm__thumb' });
  if (thumb instanceof Node) { box.append(thumb); return box; }
  const src = typeof thumb === 'string' ? thumb : (thumb.src || thumb.url || '');
  let ok = false;
  try {
    const u = new URL(src, location.href);
    ok = SAFE_PROTOCOLS.has(u.protocol) && (u.protocol !== 'data:' || /^data:image\//i.test(src));
  } catch { ok = false; }
  if (!ok) return null;
  const img = h('img', { src, alt: (typeof thumb === 'object' && thumb.alt) || '', decoding: 'async', width: 64, height: 64 });
  img.addEventListener('error', () => { img.remove(); box.classList.add('is-empty'); box.append(icon('imageOff')); }, { once: true });
  box.append(img);
  return box;
}

/**
 * @param {object} o
 * @param {string} o.title
 * @param {string} [o.message]            texto de apoyo (se respetan los saltos de línea)
 * @param {string|string[]} [o.meta]      líneas pequeñas que identifican el recuerdo (nombre, lugar, fecha…)
 * @param {string} [o.confirmLabel]
 * @param {string} [o.cancelLabel]
 * @param {'danger'|'normal'} [o.tone]    'danger' para borrar
 * @param {string|{src:string,alt?:string}|Node} [o.thumb]
 * @returns {Promise<boolean>}
 */
export async function confirmDialog({ title, message = '', meta = null, confirmLabel = 'Aceptar', cancelLabel = 'Cancelar', tone = 'normal', thumb = null } = {}) {
  await galleryStyles().catch(() => {});
  return new Promise((resolve) => {
    const titleId = nextId('gf-confirm-title');
    const descId = nextId('gf-confirm-desc');
    const danger = tone === 'danger';
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
      dlg.close();
    };

    const dlg = createDialog({
      cls: `gf-dialog--confirm${danger ? ' gf-dialog--danger' : ''}`,
      role: 'alertdialog',
      labelledBy: titleId,
      describedBy: message ? descId : null,
      onRequestClose: () => settle(false),
      backdropCloses: true,
      onClosed: () => { if (!settled) { settled = true; resolve(false); } },
    });

    const cancel = actionButton({ label: cancelLabel, kind: 'secondary', onClick: () => settle(false), autofocus: true });
    const confirm = actionButton({ label: confirmLabel, kind: 'primary', cls: danger ? 'gf-btn--danger' : '', onClick: () => settle(true) });

    const visual = thumbNode(thumb) || (danger ? h('div', { class: 'gf-confirm__mark' }, icon('trash')) : null);
    const metaLines = [].concat(meta || []).filter(Boolean);

    dlg.dialog.append(
      h('div', { class: 'gf-confirm' },
        visual,
        h('div', { class: 'gf-confirm__text' },
          h('h2', { class: 'gf-confirm__title', id: titleId }, title),
          metaLines.length ? h('p', { class: 'gf-confirm__meta' }, metaLines.join(' · ')) : null,
          message ? h('p', { class: 'gf-confirm__msg', id: descId }, message) : null)),
      h('div', { class: 'gf-confirm__actions' }, cancel, confirm),
    );
    dlg.open();
    cancel.focus({ preventScroll: true });
  });
}
