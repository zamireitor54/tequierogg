// «Mover a…»: lista corta de álbumes (con su portada y cantidad) + «Crear álbum nuevo» + «Sin álbum». No guarda nada: devuelve la elección.
// Mismo patrón de diálogo que el editor (form-dialog.js); en móvil es una hoja inferior.
import { h } from '../utils/dom.js';
import { createDialog, actionButton, dialogHeader, nextId } from './form-dialog.js';
import { galleryStyles } from './styles.js';
import { wirePhoto } from './card.js';
import { normalizeName, memoriesText } from './albums-core.js';
import { ic } from './albums-icons.js';

const SEARCHABLE_FROM = 8;

/**
 * @param {{ albums: object[], current?: string|null, count: number, coverOf?: (album)=>object|null, allowNone?: boolean, title?: string }} o
 *   current = álbum donde están ahora (queda deshabilitado: «Aquí»). count = cuántos recuerdos se mueven (solo para el subtítulo).
 * @returns {Promise<null | { type: 'album', album: object } | { type: 'none' } | { type: 'create' }>}
 */
export async function openAlbumChooser({ albums, current = null, count, coverOf, allowNone = true, title = 'Mover a…' }) {
  await galleryStyles().catch(() => {});
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => { if (settled) return; settled = true; resolve(value); dlg.close(); };
    const uid = nextId('ga-choose');
    const dlg = createDialog({
      cls: 'gf-dialog--album-move', labelledBy: `${uid}-title`, backdropCloses: true,
      onRequestClose: () => finish(null), onClosed: () => { if (!settled) { settled = true; resolve(null); } },
    });
    const { head } = dialogHeader({
      titleId: `${uid}-title`, title, subtitleId: `${uid}-sub`,
      subtitle: count === 1 ? 'Un recuerdo seleccionado' : `${memoriesText(count)} seleccionados`,
      onClose: () => finish(null),
    });

    const buttons = [];
    const row = (btn, extra = '') => { buttons.push(btn); return h('li', { class: `ga-choose__item ${extra}`.trim() }, btn); };

    const create = h('button', { class: 'ga-choice ga-choice--action', type: 'button', onClick: () => finish({ type: 'create' }) },
      h('span', { class: 'ga-choice__thumb ga-choice__thumb--action', 'aria-hidden': 'true' }, ic('folderPlus')),
      h('span', { class: 'ga-choice__text' }, h('span', { class: 'ga-choice__name' }, 'Crear álbum nuevo'), h('span', { class: 'ga-choice__sub' }, 'Y mover aquí los recuerdos')));

    const items = (albums || []).map((a) => {
      const here = current != null && String(a.id) === String(current);
      const thumb = h('span', { class: 'ga-choice__thumb', 'aria-hidden': 'true' });
      const cover = a.count > 0 && coverOf ? coverOf(a) : null;
      if (cover) {
        const img = h('img', { class: 'ga-choice__img', alt: '', width: 44, height: 44 });
        thumb.append(img);
        wirePhoto(img, cover, 88, { measureRatio: false, onBroken: () => { img.remove(); thumb.append(ic('imageOff')); } });
      } else thumb.append(ic('folder'));
      const btn = h('button', {
        class: `ga-choice${here ? ' is-here' : ''}`, type: 'button', 'data-album-id': a.id, 'data-text': normalizeName(a.name),
        'aria-disabled': here ? 'true' : null,
        'aria-label': `${a.name}, ${memoriesText(a.count)}${here ? ', álbum actual' : ''}`,
        onClick: () => { if (!here) finish({ type: 'album', album: a }); },
      }, thumb, h('span', { class: 'ga-choice__text' }, h('span', { class: 'ga-choice__name' }, a.name), h('span', { class: 'ga-choice__sub' }, here ? 'Aquí están ahora' : memoriesText(a.count))));
      return row(btn);
    });

    const none = allowNone ? h('button', { class: 'ga-choice ga-choice--none', type: 'button', onClick: () => finish({ type: 'none' }) },
      h('span', { class: 'ga-choice__thumb ga-choice__thumb--action', 'aria-hidden': 'true' }, ic('folderMinus')),
      h('span', { class: 'ga-choice__text' }, h('span', { class: 'ga-choice__name' }, 'Sin álbum'), h('span', { class: 'ga-choice__sub' }, 'Siguen en tu galería'))) : null;

    const empty = h('li', { class: 'ga-choose__empty', hidden: true }, 'Ningún álbum coincide.');
    const list = h('ul', { class: 'ga-choose', role: 'list', 'aria-label': 'Álbumes' },
      row(create), ...items, empty, ...(none ? [row(none, 'ga-choose__item--sep')] : []));

    let search = null;
    if ((albums || []).length > SEARCHABLE_FROM) {
      search = h('input', { class: 'gf-input ga-choose__search', type: 'search', placeholder: 'Buscar un álbum…', autocomplete: 'off', 'aria-label': 'Buscar un álbum', enterkeyhint: 'search' });
      search.addEventListener('input', () => {
        const q = normalizeName(search.value);
        let any = false;
        for (const it of items) {
          const hit = !q || it.firstElementChild.dataset.text.includes(q);
          it.hidden = !hit; any = any || hit;
        }
        empty.hidden = any || !q;
      });
    }

    const visible = () => buttons.filter((b) => !b.closest('[hidden]'));
    list.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
      const all = visible();
      const i = all.indexOf(document.activeElement);
      let n = i;
      if (e.key === 'ArrowDown') n = Math.min(all.length - 1, i + 1);
      else if (e.key === 'ArrowUp') n = Math.max(0, i - 1);
      else if (e.key === 'Home') n = 0;
      else n = all.length - 1;
      e.preventDefault();
      all[n]?.focus();
    });
    search?.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); visible()[0]?.focus(); } });

    const foot = h('footer', { class: 'gf-foot is-single' }, actionButton({ label: 'Cancelar', kind: 'secondary', onClick: () => finish(null) }));
    dlg.dialog.append(h('div', { class: 'ga-sheet' }, head, h('div', { class: 'gf-body ga-choose__body' }, search, list), foot));
    dlg.open();
    (search || buttons.find((b) => b.getAttribute('aria-disabled') !== 'true') || buttons[0])?.focus({ preventScroll: true });
  });
}
