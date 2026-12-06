// Selector compacto de recuerdos: «Añadir recuerdos» a un álbum (multiselección) y «Cambiar portada» (una sola foto del propio álbum).
// Solo miniaturas (pipeline existente: card.wirePhoto → image-service), con carga diferida y por tandas; búsqueda y filtro rápido «Sin álbum / Todos».
// Los recuerdos que ya están en otro álbum muestran cuál es y avisan de que se MOVERÁN. No guarda por sí mismo: llama a `onSubmit` y, si falla,
// se queda abierto con la selección intacta y la opción de reintentar.
import { h } from '../utils/dom.js';
import { createDialog, actionButton, dialogHeader, nextId, setButtonLabel, icon } from './form-dialog.js';
import { galleryStyles } from './styles.js';
import { store } from './store.js';
import { wirePhoto, shortDateOf } from './card.js';
import { toggleId, pickerCandidates, pickerSummary, pickerSubmitLabel, actionFailure, PICKER_BATCH } from './albums-core.js';
import { ic } from './albums-icons.js';

const finePointer = () => typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;

/**
 * @param {object} o
 * @param {'add'|'cover'} [o.mode]
 * @param {object} o.album  álbum de destino (de store.albums())
 * @param {(arg: string[] | { photoId?: string|number, auto?: boolean }) => Promise<{ ok: boolean, error?: string, code?: string, moved?: number, failed?: number, partial?: boolean }>} o.onSubmit
 * @returns {Promise<boolean>} true si se guardó
 */
export async function openMemoryPicker({ mode = 'add', album, onSubmit }) {
  await galleryStyles().catch(() => {});
  const cover = mode === 'cover';
  return new Promise((resolve) => {
    const uid = nextId('ga-pick');
    let saved = false;
    let busy = false;
    let failed = false;
    let selected = new Set();
    let filter = 'all';
    let text = '';
    let list = [];
    let shown = 0;
    let io = null;
    let timer = 0;
    let current = null;                                  // miniatura con tabindex 0 (una sola parada de tabulador)

    const finish = (value) => { if (saved) return; saved = true; resolve(value); dlg.close(); };
    const dlg = createDialog({
      cls: 'gf-dialog--album-pick', labelledBy: `${uid}-title`,
      onRequestClose: () => { if (!busy) finish(false); },
      onClosed: () => { io?.disconnect(); io = null; clearTimeout(timer); if (!saved) { saved = true; resolve(false); } },
    });
    const { head } = dialogHeader({
      titleId: `${uid}-title`, title: cover ? 'Cambiar portada' : 'Añadir recuerdos',
      subtitleId: `${uid}-sub`, subtitle: cover ? `Elige la foto que representa “${album.name}”` : `A “${album.name}”`,
      onClose: () => { if (!busy) finish(false); },
    });

    /* Candidatos */
    const members = () => store.getState().items.filter((it) => it.url && store.albumIdOf(it) === String(album.id));
    const compute = () => {
      if (cover) return { list: members(), freeCount: 0, allCount: 0 };
      return pickerCandidates({
        items: store.getState().items, albumId: album.id, filter, text,
        albumIdOf: (it) => store.albumIdOf(it), albumNameOf: (it) => store.albumOf(it)?.name || '',
      });
    };
    const base = compute();
    const counts = { free: base.freeCount, all: base.allCount };
    filter = !cover && counts.free > 0 ? 'free' : 'all';

    /* Herramientas */
    const search = h('input', { class: 'ga-pick__search', type: 'search', placeholder: 'Buscar recuerdos…', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search', 'aria-label': 'Buscar recuerdos' });
    const searchBox = h('div', { class: 'ga-pick__searchbox' }, h('span', { class: 'gv-ico', 'aria-hidden': 'true' }, ic('search')), search);
    const mkFilter = (key) => {
      const b = h('button', { class: 'gv-chipbtn ga-pick__filter', type: 'button', 'data-filter': key, 'aria-pressed': 'false' });
      b.addEventListener('click', () => { if (b.disabled) return; filter = key; paintFilters(); render(); });
      return b;
    };
    const fFree = mkFilter('free');
    const fAll = mkFilter('all');
    const filters = h('div', { class: 'ga-pick__filters', role: 'group', 'aria-label': 'Qué recuerdos mostrar' }, fFree, fAll);
    function paintFilters() {
      fFree.textContent = `Sin álbum (${counts.free})`;
      fAll.textContent = `Todos (${counts.all})`;
      fFree.setAttribute('aria-pressed', String(filter === 'free'));
      fAll.setAttribute('aria-pressed', String(filter === 'all'));
      fFree.disabled = counts.free === 0;
    }
    const tools = h('div', { class: 'ga-pick__tools' }, cover ? null : searchBox, cover ? null : filters);

    /* Rejilla */
    const grid = h('div', { class: 'ga-pick__grid', role: 'group', 'aria-label': cover ? 'Recuerdos del álbum' : 'Recuerdos para añadir' });
    const sentinel = h('div', { class: 'ga-pick__sentinel', 'aria-hidden': 'true' });
    const empty = h('div', { class: 'ga-pick__empty', hidden: true });
    const scroller = h('div', { class: 'gf-body ga-pick__scroll' }, grid, sentinel, empty);

    const summary = h('p', { class: 'ga-pick__summary', role: 'status', 'aria-live': 'polite' });
    const banner = h('div', { class: 'gf-banner ga-banner', 'data-kind': 'error', role: 'alert', hidden: true },
      h('span', { class: 'gf-banner__icon', 'aria-hidden': 'true' }, icon('alertCircle')),
      h('div', { class: 'gf-banner__copy' }, h('strong', { class: 'gf-banner__title' }, 'No se guardó'), h('span', { class: 'gf-banner__text' })));
    const setBanner = (t) => { banner.hidden = !t; banner.querySelector('.gf-banner__text').textContent = t || ''; };

    const cancelBtn = actionButton({ label: 'Cancelar', kind: 'secondary', onClick: () => { if (!busy) finish(false); } });
    const submitBtn = actionButton({ label: cover ? 'Usar esta portada' : 'Añadir', kind: 'primary', onClick: () => submit() });
    const autoBtn = cover && album.coverExplicit ? actionButton({ label: 'Portada automática', kind: 'secondary', cls: 'ga-pick__auto', onClick: () => submit({ auto: true }) }) : null;
    const foot = h('footer', { class: 'gf-foot ga-pick__foot' }, autoBtn, cancelBtn, submitBtn);

    const movingCount = () => (cover ? 0 : [...selected].filter((id) => store.albumIdOf(store.get(id))).length);
    function paintSummary() {
      const n = selected.size;
      summary.textContent = cover ? (n ? 'Portada elegida' : 'Elige una foto') : pickerSummary({ count: n, moving: movingCount() });
      if (!busy) {
        submitBtn.disabled = n === 0 || (cover && String(album.coverPhotoId) === [...selected][0] && album.coverExplicit);
        setButtonLabel(submitBtn, failed ? 'Intentar nuevamente' : cover ? 'Usar esta portada' : pickerSubmitLabel(n));
      }
    }

    /* Miniaturas */
    function setCurrent(el) {
      if (current && current !== el) current.tabIndex = -1;
      current = el;
      if (el) el.tabIndex = 0;
    }
    function thumb(item) {
      const id = String(item.id);
      const other = cover ? null : store.albumOf(item);
      const label = [store.titleOf(item) || 'Recuerdo sin nombre', shortDateOf(item), other ? `en el álbum ${other.name}` : '', cover && album.coverExplicit && String(album.coverPhotoId) === id ? 'portada actual' : ''].filter(Boolean).join(', ');
      const img = h('img', { class: 'ga-thumb__img', alt: '', width: 120, height: 120 });
      const btn = h('button', {
        class: 'ga-thumb', type: 'button', role: cover ? 'radio' : 'checkbox', 'aria-checked': String(selected.has(id)), 'aria-label': label, 'data-id': id, tabindex: '-1',
      }, img,
      h('span', { class: 'ga-thumb__ph', 'aria-hidden': 'true' }, ic('imageOff')),
      h('span', { class: 'ga-thumb__check', 'aria-hidden': 'true' }, ic('check')),
      other ? h('span', { class: 'ga-thumb__tag', 'aria-hidden': 'true' }, other.name) : null,
      cover && album.coverExplicit && String(album.coverPhotoId) === id ? h('span', { class: 'ga-thumb__tag ga-thumb__tag--now', 'aria-hidden': 'true' }, 'Portada actual') : null);
      if (selected.has(id)) btn.classList.add('is-on');
      wirePhoto(img, item, 160, { measureRatio: false, onBroken: () => btn.classList.add('is-broken') });
      return btn;
    }
    function mountMore() {
      if (shown >= list.length) return;
      const next = list.slice(shown, shown + PICKER_BATCH);
      shown += next.length;
      const frag = document.createDocumentFragment();
      for (const it of next) frag.append(thumb(it));
      grid.append(frag);
      if (!current) setCurrent(grid.firstElementChild);
      if (shown >= list.length) { io?.disconnect(); io = null; }
    }
    function render() {
      const r = compute();
      list = r.list;
      shown = 0;
      grid.replaceChildren();
      current = null;
      io?.disconnect(); io = null;
      scroller.scrollTop = 0;
      mountMore();
      const none = list.length === 0;
      empty.hidden = !none;
      grid.hidden = none;
      if (none) {
        let msg;
        const showAll = !cover && filter === 'free' && !text && counts.all > 0;
        if (cover) msg = 'Este álbum no tiene fotos.';
        else if (text) msg = 'No encontramos recuerdos con esa búsqueda.';
        else if (showAll) msg = 'Todos tus recuerdos ya tienen álbum.';
        else msg = 'Todos los recuerdos ya están en este álbum.';
        empty.replaceChildren(h('p', {}, msg), ...(showAll ? [h('button', { class: 'gv-linkbtn', type: 'button', onClick: () => { filter = 'all'; paintFilters(); render(); } }, 'Ver todos los recuerdos')] : []));
      } else if (shown < list.length && typeof IntersectionObserver === 'function') {
        io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) mountMore(); }, { root: scroller, rootMargin: '600px 0px' });
        io.observe(sentinel);
      }
      paintSummary();
    }

    grid.addEventListener('click', (e) => {
      const b = e.target instanceof Element ? e.target.closest('.ga-thumb') : null;
      if (!b || busy) return;
      const id = b.dataset.id;
      failed = false; setBanner('');
      if (cover) {
        for (const o of grid.querySelectorAll('.ga-thumb.is-on')) { o.classList.remove('is-on'); o.setAttribute('aria-checked', 'false'); }
        selected = new Set([id]);
        b.classList.add('is-on'); b.setAttribute('aria-checked', 'true');
      } else {
        selected = toggleId(selected, id);
        const on = selected.has(id);
        b.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(on));
      }
      setCurrent(b);
      paintSummary();
    });
    grid.addEventListener('focusin', (e) => { const b = e.target instanceof Element ? e.target.closest('.ga-thumb') : null; if (b) setCurrent(b); });
    grid.addEventListener('keydown', (e) => {
      const k = e.key;
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(k)) return;
      const cells = [...grid.children];
      const i = cells.indexOf(document.activeElement);
      if (i < 0) return;
      const top = cells[0].offsetTop;
      const cols = Math.max(1, cells.findIndex((c) => c.offsetTop !== top) < 0 ? cells.length : cells.findIndex((c) => c.offsetTop !== top));
      let n = i;
      if (k === 'ArrowRight') n = i + 1; else if (k === 'ArrowLeft') n = i - 1;
      else if (k === 'ArrowDown') n = i + cols; else if (k === 'ArrowUp') n = i - cols;
      else if (k === 'Home') n = 0; else n = cells.length - 1;
      e.preventDefault();
      if (n >= cells.length && shown < list.length) { mountMore(); }
      const target = [...grid.children][Math.max(0, Math.min(grid.children.length - 1, n))];
      target?.focus();
    });
    search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => { text = search.value.trim(); render(); }, 120);
    });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && search.value) { e.preventDefault(); e.stopPropagation(); search.value = ''; text = ''; render(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); (current || grid.firstElementChild)?.focus(); }
    });

    async function submit(extra = null) {
      if (busy) return;
      const arg = cover ? (extra || { photoId: [...selected][0] }) : [...selected];
      if (!extra && !selected.size) return;
      busy = true;
      for (const el of [submitBtn, cancelBtn, autoBtn, search]) if (el) el.disabled = true;
      grid.setAttribute('aria-busy', 'true');
      setButtonLabel(submitBtn, 'Guardando…');
      setBanner('');
      let res;
      try { res = await onSubmit(arg); } catch (e) { res = { ok: false, error: 'No pudimos guardar el cambio. Revisa tu conexión e inténtalo de nuevo.' }; }
      busy = false;
      grid.removeAttribute('aria-busy');
      for (const el of [cancelBtn, autoBtn, search]) if (el) el.disabled = false;
      if (res?.ok) { finish(true); return; }
      failed = true;
      setBanner(actionFailure(res, 'No pudimos guardar el cambio. Inténtalo de nuevo.'));
      submitBtn.disabled = false;
      paintSummary();
      submitBtn.focus({ preventScroll: true });
    }

    dlg.dialog.append(h('div', { class: 'ga-sheet ga-sheet--pick' }, head, tools, banner, scroller, h('div', { class: 'ga-pick__bar' }, summary), foot));
    dlg.open();
    paintFilters();
    render();
    if (!cover && finePointer()) search.focus({ preventScroll: true });
    else (current || cancelBtn).focus({ preventScroll: true });
  });
}
