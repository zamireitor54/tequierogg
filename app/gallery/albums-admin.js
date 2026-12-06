// Administración de álbumes (Misión 03.1, agente A2): el CONTROLADOR que une la interfaz (menú ⋯, diálogos, selector, selección, avisos) con `store`.
// Todo lo que cambia pasa por `store` (createAlbum / updateAlbum / setAlbumCover / deleteAlbum / movePhotos): aquí no hay localStorage ni estado
// duplicado de los álbumes. Solo funciona con el esquema nuevo (`store.capabilities().independentAlbums`); sin migrar, index.js ni lo usa.
//
// Qué posee este módulo (y libera en destroy/closeAll): el menú ⋯ (listeners solo mientras está abierto), el modo selección (barra + un listener de
// teclado solo mientras está activo) y el aviso con «Deshacer» (un temporizador). Los diálogos son <dialog> nativos de form-dialog.js.
import { h, announce } from '../utils/dom.js';
import { store } from './store.js';
import { ensureAuthed } from './auth-ui.js';
import { confirmDialog } from './confirm.js';
import { openAlbumDialog } from './album-dialog.js';
import { openAlbumChooser } from './album-chooser.js';
import { openMemoryPicker } from './album-picker.js';
import { ic } from './albums-icons.js';
import {
  ADMIN_NOTE, menuItemsFor, moveMessage, planUndo, toggleId, pruneIds, selectionLabel, selectionActions,
  deleteAlbumMessage, actionFailure, quoted, memoriesText,
} from './albums-core.js';

const MENU_ICONS = { add: 'imagePlus', rename: 'pencil', cover: 'image', delete: 'trash' };
const TOAST_MS = 5000;
const TOAST_ACTION_MS = 9000;

/**
 * @param {object} o
 * @param {HTMLElement} o.root   contenedor de la vista (`.gv`): aquí viven el aviso y el menú (posición fija)
 * @param {object} o.host        lo que solo la vista sabe hacer:
 *   openAlbum(id)         abre el álbum (alcance)
 *   closeAlbumScope(id)   el álbum abierto dejó de existir: sale del alcance
 *   cards()               tarjetas del mosaico actual (a.gg-card[data-id])
 *   cardFor(id)           una tarjeta por id
 *   mountBar(el)          coloca la barra de selección en el cuerpo (devuelve false si no hay mosaico)
 *   focusAlbumControl(id) devuelve el foco al ⋯ del álbum (la tarjeta pudo reconstruirse)
 */
export function createAlbumsAdmin({ root, host }) {
  const sel = { active: false, ids: new Set(), albumId: null, key: '', bar: null };
  let menu = null;
  let busy = false;
  let dead = false;
  let toastTimer = 0;
  let toastSeq = 0;

  const supported = () => !!store.capabilities().independentAlbums;

  /* ── Aviso discreto con «Deshacer» (región viva persistente: se anuncia sin mover el foco) ─────────── */
  const live = h('div', { class: 'ga-live', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  {
    const anchor = root.querySelector(':scope > .gv-body');
    if (anchor) root.insertBefore(live, anchor); else root.append(live);
  }

  function hideToast(seq) {
    if (seq != null && seq !== toastSeq) return;
    clearTimeout(toastTimer); toastTimer = 0;
    live.replaceChildren();
  }

  /**
   * @param {string} message
   * @param {{ undo?: ()=>Promise<any>, action?: { label: string, run: ()=>any }, tone?: ''|'error'|'note', ms?: number }} [o]
   */
  function toast(message, { undo = null, action = null, tone = '', ms } = {}) {
    if (dead) return;
    const seq = ++toastSeq;
    clearTimeout(toastTimer);
    const act = undo ? { label: 'Deshacer', run: undo, undo: true } : action;
    const shell = h('div', { class: `ga-toast${tone ? ` is-${tone}` : ''}` }, h('span', { class: 'ga-toast__text' }, message));
    let btn = null;
    if (act) {
      btn = h('button', { class: 'ga-toast__act', type: 'button' }, act.undo ? ic('undo') : null, h('span', {}, act.label));
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        let res = null;
        try { res = await act.run(); } catch { res = { ok: false, error: 'No pudimos completar la acción. Inténtalo de nuevo.' }; }
        if (seq !== toastSeq) return;
        if (res && res.ok === false) toast(actionFailure(res, 'No pudimos completar la acción. Inténtalo de nuevo.'), { tone: 'error' });
        else if (act.undo) toast('Cambio deshecho.');
        else hideToast(seq);
      });
      shell.append(btn);
    }
    const close = h('button', { class: 'ga-toast__x', type: 'button', 'aria-label': 'Cerrar aviso' }, ic('x'));
    close.addEventListener('click', () => hideToast(seq));
    shell.append(close);
    const arm = () => { clearTimeout(toastTimer); toastTimer = setTimeout(() => hideToast(seq), ms ?? (act ? TOAST_ACTION_MS : TOAST_MS)); };
    shell.addEventListener('pointerenter', () => { clearTimeout(toastTimer); });
    shell.addEventListener('pointerleave', arm);
    shell.addEventListener('focusin', () => { clearTimeout(toastTimer); });
    shell.addEventListener('focusout', (e) => { if (!shell.contains(e.relatedTarget)) arm(); });
    live.replaceChildren(shell);
    arm();
  }

  /* ── Preparación común: sesión, álbumes cargados (perezoso, una petición) y esquema nuevo ─────────────── */
  async function ready(retry) {
    if (!(await ensureAuthed())) return false;
    let r;
    try { r = await store.ensureAlbums(); } catch { r = { ok: false, error: 'No pudimos cargar los álbumes. Inténtalo de nuevo.' }; }
    if (!r?.ok) {
      toast(r?.error || 'No pudimos cargar los álbumes. Inténtalo de nuevo.', { tone: 'error', action: retry ? { label: 'Intentar nuevamente', run: retry } : null });
      return false;
    }
    if (!supported()) { toast(ADMIN_NOTE, { tone: 'note' }); return false; }
    return true;
  }

  const albumGone = () => toast('Ese álbum ya no está.', { tone: 'error' });

  /* ── Flujos de un álbum ─────────────────────────────────────────────────────────────────────────── */
  /** «Nuevo álbum»: lo crea vacío (sin subir fotos) y, con `open`, entra en él para añadir recuerdos. */
  async function newAlbum({ open = true, origin = null } = {}) {
    if (!(await ready(() => newAlbum({ open, origin })))) return null;
    const res = await openAlbumDialog({ mode: 'create' });
    if (!res) { if (origin?.isConnected) origin.focus({ preventScroll: true }); return null; }
    if (res.open) { host.openAlbum(res.open); return null; }
    toast(`Álbum ${quoted(res.album.name)} creado`);
    if (open) host.openAlbum(res.album.id);
    return res.album;
  }

  async function renameAlbum(id) {
    if (!(await ready(() => renameAlbum(id)))) return;
    const album = store.albumById(id);
    if (!album) { albumGone(); return; }
    const res = await openAlbumDialog({ mode: 'rename', album });
    if (!res) { host.focusAlbumControl(id); return; }
    if (res.open) { host.openAlbum(res.open); return; }
    if (!res.unchanged) toast(`Álbum renombrado: ${quoted(res.album.name)}`);
    host.focusAlbumControl(id);
  }

  async function deleteAlbum(id) {
    if (!(await ready(() => deleteAlbum(id)))) return;
    const album = store.albumById(id);
    if (!album) { albumGone(); return; }
    const ok = await confirmDialog({
      title: 'Eliminar álbum', meta: [`${album.name} · ${memoriesText(album.count)}`], message: deleteAlbumMessage(album),
      confirmLabel: 'Eliminar álbum', cancelLabel: 'Cancelar', tone: 'danger',
    });
    if (!ok) { host.focusAlbumControl(id); return; }
    const res = await store.deleteAlbum(id);
    if (!res?.ok) {
      toast(actionFailure(res, 'No pudimos eliminar el álbum. Inténtalo de nuevo.'), { tone: 'error', action: { label: 'Intentar nuevamente', run: () => deleteAlbum(id) } });
      return;
    }
    host.closeAlbumScope(id);
    toast(`Álbum ${quoted(album.name)} eliminado. Los recuerdos siguen en tu galería.`);
  }

  /** «Añadir recuerdos»: selector de miniaturas; los que están en otro álbum se MUEVEN (el selector ya lo avisa). */
  async function addMemories(id) {
    if (!(await ready(() => addMemories(id)))) return;
    const album = store.albumById(id);
    if (!album) { albumGone(); return; }
    const prev = new Map();                              // estado anterior de los recuerdos (se conserva el primero si se reintenta)
    let last = null; let target = album;
    const saved = await openMemoryPicker({
      mode: 'add', album,
      onSubmit: async (ids) => {
        for (const k of ids) if (!prev.has(String(k))) prev.set(String(k), store.albumIdOf(store.get(k)));
        last = await store.movePhotos(ids, album.id);
        target = store.albumById(album.id) || album;
        return last;
      },
    });
    if (!saved || !last?.ok) { host.focusAlbumControl(id); return; }
    const before = [...prev].map(([k, albumId]) => ({ id: k, albumId }));
    const fromOther = before.some((p) => p.albumId && p.albumId !== String(album.id));
    toast(moveMessage({ kind: fromOther ? 'move' : 'add', moved: last.moved || 0, albumName: target.name, toName: target.name }),
      last.moved ? { undo: () => undoMove(before, album.id) } : {});
    host.focusAlbumControl(id);
  }

  /** «Cambiar portada»: elige una foto del propio álbum (o vuelve a la portada automática). */
  async function changeCover(id) {
    if (!(await ready(() => changeCover(id)))) return;
    const album = store.albumById(id);
    if (!album) { albumGone(); return; }
    const before = album.coverExplicit ? album.coverPhotoId : null;
    let last = null;
    const saved = await openMemoryPicker({
      mode: 'cover', album,
      onSubmit: async (arg) => { last = await store.setAlbumCover(album.id, arg?.auto ? null : arg.photoId); return last; },
    });
    if (!saved || !last?.ok) { host.focusAlbumControl(id); return; }
    toast(last.unchanged ? 'Esa ya era la portada.' : 'Portada actualizada.', last.unchanged ? {} : { undo: () => store.setAlbumCover(album.id, before) });
    host.focusAlbumControl(id);
  }

  /** Revierte un movimiento: cada recuerdo vuelve a su álbum anterior (un lote por álbum). */
  async function undoMove(prev, target) {
    for (const g of planUndo(prev, target)) {
      const r = await store.movePhotos(g.ids, g.albumId);
      if (!r.ok) return r;
    }
    return { ok: true };
  }

  /* ── Menú «⋯» de un álbum ───────────────────────────────────────────────────────────────────────── */
  function closeMenu({ restore = false } = {}) {
    if (!menu) return;
    const m = menu;
    menu = null;
    m.off();
    m.el.remove();
    m.btn.setAttribute('aria-expanded', 'false');
    if (restore && m.btn.isConnected) m.btn.focus({ preventScroll: true });
  }

  function runMenuAction(act, id) {
    if (act === 'add') addMemories(id);
    else if (act === 'rename') renameAlbum(id);
    else if (act === 'cover') changeCover(id);
    else if (act === 'delete') deleteAlbum(id);
  }

  function openMenu(btn, albumId) {
    if (dead || !supported()) return;
    if (menu && menu.btn === btn) { closeMenu({ restore: true }); return; }
    closeMenu();
    const album = store.albumById(albumId);
    if (!album) return;
    const items = menuItemsFor(album);
    const el = h('div', { class: 'ga-menupop', role: 'menu', 'aria-label': `Acciones de ${album.name}` });
    const buttons = items.map((it) => {
      const b = h('button', {
        class: `ga-menuitem${it.danger ? ' is-danger' : ''}`, type: 'button', role: 'menuitem', tabindex: '-1', 'data-act': it.id,
        'aria-disabled': it.disabled ? 'true' : null,
      }, h('span', { class: 'ga-menuitem__ico', 'aria-hidden': 'true' }, ic(MENU_ICONS[it.id] || 'folder')),
      h('span', { class: 'ga-menuitem__text' }, it.label, it.hint ? h('small', { class: 'ga-menuitem__hint' }, it.hint) : null));
      b.addEventListener('click', () => {
        if (it.disabled) return;
        closeMenu();
        btn.focus({ preventScroll: true });
        runMenuAction(it.id, albumId);
      });
      return b;
    });
    el.append(...buttons);
    root.append(el);

    // Posición fija junto al botón: a la derecha de su borde, hacia abajo y, si no cabe, hacia arriba (sin salirse de la pantalla).
    const r = btn.getBoundingClientRect();
    const w = el.offsetWidth;
    const hh = el.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    let left = r.right - w;
    left = Math.max(8, Math.min(left, vw - w - 8));
    let top = r.bottom + 6;
    if (top + hh > vh - 8) top = Math.max(8, r.top - hh - 6);
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    btn.setAttribute('aria-expanded', 'true');

    const enabled = () => buttons.filter((b) => b.getAttribute('aria-disabled') !== 'true');
    const onKey = (e) => {
      const list = enabled();
      const i = list.indexOf(document.activeElement);
      let n = -1;
      if (e.key === 'ArrowDown') n = Math.min(list.length - 1, i + 1);
      else if (e.key === 'ArrowUp') n = Math.max(0, i - 1);
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = list.length - 1;
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu({ restore: true }); return; }
      else if (e.key === 'Tab') { e.preventDefault(); closeMenu({ restore: true }); return; }
      else return;
      e.preventDefault();
      list[n]?.focus({ preventScroll: true });
    };
    const onDown = (e) => { if (!el.contains(e.target) && !btn.contains(e.target)) closeMenu(); };
    const onFocusOut = (e) => { if (e.relatedTarget && !el.contains(e.relatedTarget) && e.relatedTarget !== btn) closeMenu(); };
    // El menú es de posición fija: se cierra si la página se desplaza de verdad o cambia de ANCHO. Un desplazamiento mínimo, o el cambio de alto
    // de la barra de direcciones del móvil, no deben cerrarlo en las narices de quien lo acaba de abrir.
    const y0 = window.scrollY;
    const w0 = window.innerWidth;
    const onScroll = () => { if (Math.abs(window.scrollY - y0) > 24) closeMenu(); };
    const onResize = () => { if (window.innerWidth !== w0) closeMenu(); };
    el.addEventListener('keydown', onKey);
    el.addEventListener('focusout', onFocusOut);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    const off = () => {
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
    menu = { el, btn, off };
    enabled()[0]?.focus({ preventScroll: true });
  }

  /* ── Modo selección ─────────────────────────────────────────────────────────────────────────────── */
  const inAlbum = () => sel.albumId != null;

  function paintCard(card, id) {
    if (!card) return;
    if (sel.active) {
      const on = sel.ids.has(id);
      card.setAttribute('role', 'checkbox');
      card.setAttribute('aria-checked', String(on));
      card.classList.add('is-selectable');
      card.classList.toggle('is-selected', on);
    } else {
      card.removeAttribute('role');
      card.removeAttribute('aria-checked');
      card.classList.remove('is-selectable', 'is-selected');
    }
  }
  function refreshCards() {
    for (const a of host.cards()) paintCard(a, a.dataset.id);
  }
  /** Una tarjeta nueva del mosaico (cardFactory) hereda el estado de la selección. */
  function decorate(card, item) { if (sel.active) paintCard(card, String(item.id)); }

  function syncSelectButton() {
    const b = root.querySelector('.ga-select');
    if (!b) return;
    b.setAttribute('aria-pressed', String(sel.active));
    const label = b.querySelector('span');
    const text = sel.active ? 'Cancelar selección' : 'Seleccionar';
    if (label && label.textContent !== text) label.textContent = text;
  }

  function buildBar() {
    const count = h('span', { class: 'ga-selbar__count', role: 'status', 'aria-live': 'polite' }, selectionLabel(0));
    const mk = (id, label, iconName, onClick, cls = '') => {
      const b = h('button', { class: `ga-selbtn ${cls}`.trim(), type: 'button', 'data-act': id }, ic(iconName), h('span', { class: 'ga-selbtn__label' }, label));
      b.addEventListener('click', onClick);
      return b;
    };
    const move = mk('move', 'Mover a…', 'folderInput', () => moveSelection());
    const remove = inAlbum() ? mk('remove', 'Quitar del álbum', 'folderMinus', () => removeSelection()) : null;
    const cover = inAlbum() ? mk('cover', 'Usar como portada', 'image', () => coverFromSelection()) : null;
    const done = mk('cancel', 'Cancelar', 'x', () => exitSelect({ focus: true }), 'is-quiet');
    const el = h('div', { class: 'ga-selbar', role: 'toolbar', 'aria-label': 'Acciones de la selección' },
      count, h('div', { class: 'ga-selbar__actions' }, move, remove, cover, done));
    return { el, count, move, remove, cover, done };
  }

  function paintBar() {
    const bar = sel.bar;
    if (!bar) return;
    const n = sel.ids.size;
    const a = selectionActions({ count: n, inAlbum: inAlbum() });
    bar.count.textContent = selectionLabel(n);
    bar.move.disabled = busy || !a.move;
    if (bar.remove) bar.remove.disabled = busy || !a.remove;
    if (bar.cover) {
      bar.cover.disabled = busy || !a.cover;
      bar.cover.title = a.cover ? '' : 'Elige un solo recuerdo para usarlo como portada';
    }
    bar.done.disabled = busy;
    bar.el.toggleAttribute('aria-busy', busy);
  }

  const onSelectKey = (e) => {
    if (!sel.active) return;
    if (e.key === 'Escape' && !menu) { e.preventDefault(); exitSelect({ focus: true }); return; }
    if ((e.key === ' ' || e.key === 'Spacebar') && e.target instanceof Element) {
      const card = e.target.closest('a.gg-card[data-id]');
      if (card && !e.defaultPrevented) { e.preventDefault(); toggle(card.dataset.id); }
    }
  };

  /** Entra (o sale, si ya estaba) del modo selección. ctx = { albumId?: string|null, key: string } */
  function toggleSelectMode(ctx) {
    if (sel.active) { exitSelect({ focus: true }); return; }
    if (!host.mountBar) return;
    sel.active = true; sel.ids = new Set(); sel.albumId = ctx?.albumId ?? null; sel.key = ctx?.key || '';
    sel.bar = buildBar();
    if (host.mountBar(sel.bar.el) === false) { sel.active = false; sel.bar = null; return; }
    root.classList.add('ga-selecting');
    root.addEventListener('keydown', onSelectKey);
    refreshCards();
    paintBar();
    syncSelectButton();
    announce('Modo de selección activado. Toca los recuerdos que quieras elegir.');
  }

  function exitSelect({ focus = false } = {}) {
    if (!sel.active) return;
    sel.active = false;
    sel.ids = new Set();
    root.classList.remove('ga-selecting');
    root.removeEventListener('keydown', onSelectKey);
    sel.bar?.el.remove();
    sel.bar = null;
    refreshCards();
    syncSelectButton();
    if (focus) {
      const b = root.querySelector('.ga-select');
      if (b) b.focus({ preventScroll: true });
    }
  }

  function toggle(id) {
    if (!sel.active || busy) return;
    sel.ids = toggleId(sel.ids, id);
    paintCard(host.cardFor(String(id)), String(id));
    paintBar();
  }

  /** Tras cada pintado de la vista: la selección deja de valer si cambió el alcance o salió del mosaico; y se purga lo que ya no está. */
  function sync(st, { onGrid, key }) {
    if (sel.active) {
      if (!onGrid || key !== sel.key) exitSelect();
      else {
        const next = pruneIds(sel.ids, new Set(st.results.map((it) => String(it.id))));
        if (next !== sel.ids) { sel.ids = next; refreshCards(); paintBar(); }
      }
    }
    syncSelectButton();
  }

  /* ── Acciones de la barra ───────────────────────────────────────────────────────────────────────── */
  async function runMove(ids, target, { kind, albumName = '', toName = '' }) {
    busy = true; paintBar();
    const prev = ids.map((id) => ({ id, albumId: store.albumIdOf(store.get(id)) }));
    let res;
    try { res = await store.movePhotos(ids, target); } catch { res = { ok: false, error: 'No pudimos mover los recuerdos. Revisa tu conexión e inténtalo de nuevo.' }; }
    busy = false;
    if (res?.ok) {
      const moved = res.moved || 0;
      toast(moveMessage({ kind, moved, albumName, toName }), moved ? { undo: () => undoMove(prev, target) } : {});
      exitSelect({ focus: true });
      return res;
    }
    // Falló: el mosaico revirtió lo optimista (los recuerdos salieron un instante de la lista y volvieron). La selección debe seguir ahí para reintentar.
    if (sel.active) { sel.ids = new Set(ids.map(String).filter((id) => store.get(id))); refreshCards(); }
    paintBar();
    toast(actionFailure(res, 'No pudimos mover los recuerdos. Inténtalo de nuevo.'), {
      tone: 'error', action: { label: 'Intentar nuevamente', run: () => runMove(ids, target, { kind, albumName, toName }) },
    });
    return res;
  }

  async function moveSelection() {
    const ids = [...sel.ids];
    if (!ids.length || busy) return;
    if (!(await ready(() => moveSelection()))) return;
    const albumName = inAlbum() ? (store.albumById(sel.albumId)?.name || '') : '';
    const hasAlbum = ids.some((id) => store.albumIdOf(store.get(id)));
    const choice = await openAlbumChooser({
      albums: store.albums(), current: sel.albumId, count: ids.length, allowNone: hasAlbum,
      coverOf: (a) => (a.coverPhotoId != null ? store.get(a.coverPhotoId) : null),
    });
    if (!choice) { sel.bar?.move.focus({ preventScroll: true }); return; }
    let target = null; let toName = '';
    if (choice.type === 'album') { target = choice.album.id; toName = choice.album.name; }
    else if (choice.type === 'create') {
      const res = await openAlbumDialog({ mode: 'create' });
      if (!res) { sel.bar?.move.focus({ preventScroll: true }); return; }
      if (res.open) { exitSelect(); host.openAlbum(res.open); return; }
      target = res.album.id; toName = res.album.name;
    }
    await runMove(ids, target, { kind: 'move', albumName, toName });
  }

  async function removeSelection() {
    const ids = [...sel.ids];
    if (!ids.length || busy || !inAlbum()) return;
    if (!(await ready(() => removeSelection()))) return;
    await runMove(ids, null, { kind: 'remove', albumName: store.albumById(sel.albumId)?.name || '' });
  }

  async function coverFromSelection() {
    const ids = [...sel.ids];
    if (ids.length !== 1 || busy || !inAlbum()) return;
    if (!(await ready(() => coverFromSelection()))) return;
    const album = store.albumById(sel.albumId);
    if (!album) { albumGone(); return; }
    const before = album.coverExplicit ? album.coverPhotoId : null;
    busy = true; paintBar();
    let res;
    try { res = await store.setAlbumCover(album.id, ids[0]); } catch { res = { ok: false, error: 'No pudimos cambiar la portada. Revisa tu conexión e inténtalo de nuevo.' }; }
    busy = false;
    if (res?.ok) {
      toast(res.unchanged ? 'Esa ya era la portada.' : 'Portada actualizada.', res.unchanged ? {} : { undo: () => store.setAlbumCover(album.id, before) });
      exitSelect({ focus: true });
      return;
    }
    paintBar();
    toast(actionFailure(res, 'No pudimos cambiar la portada. Inténtalo de nuevo.'), { tone: 'error', action: { label: 'Intentar nuevamente', run: () => coverFromSelection() } });
  }

  /* ── Ciclo de vida ──────────────────────────────────────────────────────────────────────────────── */
  function closeAll() {
    closeMenu();
    exitSelect();
    hideToast();
  }

  return {
    supported, ready, newAlbum, renameAlbum, deleteAlbum, addMemories, changeCover, openMenu, closeMenu,
    toggleSelectMode, exitSelect, toggle, decorate, sync, toast,
    get selecting() { return sel.active; },
    get busy() { return busy; },
    closeAll,
    destroy() { dead = true; closeAll(); live.remove(); },
  };
}
