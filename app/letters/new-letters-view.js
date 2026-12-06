// Colección «Cartas nuevas»: lista de lo que se han escrito desde la aplicación (más reciente primero), con borradores y programadas
// marcados, y las acciones de quien escribió cada una (editar, borrar con confirmación). Solo se monta con el esquema habilitado:
// los estados «sin sesión» y «aún no disponible» son honestos y no ofrecen un editor que no podría guardar nada.
import { h, announce } from '../utils/dom.js';
import { icon, clip } from './parts.js';
import { formatDateKey } from './dates.js';
import { lettersHash } from './route-state.js';
import { loadNewLetters } from './new-letters-data.js';

const stateBlock = (title, text, ...actions) => h('div', { class: 'lt-state' }, h('p', { class: 'lt-state__title' }, title), text ? h('p', {}, text) : null, ...actions);

function statusChip(letter) {
  if (letter.isDraft) return h('span', { class: 'lt-tag lt-tag--draft' }, 'Borrador');
  if (letter.isScheduled) return h('span', { class: 'lt-tag lt-tag--scheduled' }, 'Programada');
  return null;
}

function card(letter, { mine, onEdit, onDelete }) {
  const ex = clip(letter.body, 200);
  const when = letter.dateKey ? formatDateKey(letter.dateKey, 'full') : '';
  const who = letter.authorName ? `De ${letter.authorName}` : '';
  return h('li', { class: 'lt-nl' },
    h('a', { class: 'lt-nl__link', href: lettersHash({ collection: 'new-letters', letter: letter.id }), 'data-letter': letter.id },
      h('span', { class: 'lt-nl__top' }, h('h3', { class: 'lt-nl__title' }, letter.title || 'Carta sin título'), statusChip(letter)),
      [who, when].filter(Boolean).length ? h('span', { class: 'lt-nl__meta' }, [who, when].filter(Boolean).join(' · ')) : null,
      h('span', { class: 'lt-nl__excerpt' }, ex.truncated ? `${ex.text}…` : ex.text)),
    mine ? h('div', { class: 'lt-nl__actions' },
      h('button', { class: 'zg-btn zg-btn--ghost', type: 'button', 'data-edit': letter.id, onClick: () => onEdit(letter) }, icon('pencil'), 'Editar'),
      h('button', { class: 'zg-btn zg-btn--ghost lt-danger', type: 'button', 'data-delete': letter.id, onClick: () => onDelete(letter) }, icon('trash'), 'Borrar')) : null);
}

/**
 * @param {HTMLElement} host
 * @param {object} o
 * @param {object} o.content
 * @param {object} o.service        letter-service
 * @param {{ fetchProfileById: Function, getSession: Function }} o.photos
 * @param {(o?: { refresh?: boolean }) => Promise<object>} o.ensure  asegura el sondeo de capacidades (y la lista); devuelve capabilities
 * @param {() => string} o.today
 * @param {(count: number) => void} [o.onChanged]   avisa a la portada y a la cabecera (cuenta de cartas nuevas)
 * @returns {{ refresh: () => Promise<void>, destroy: () => void }}
 */
export function mountNewLetters(host, { content, service, photos, ensure, today, onChanged = () => {} }) {
  let alive = true;
  let userId = null;

  const paint = (...nodes) => { if (alive) host.replaceChildren(...nodes.filter(Boolean)); }; // replaceChildren(null) escribiría el texto «null»

  async function write(letter = null) {
    const [{ openLetterEditor }, confirmMod] = await Promise.all([import('./editor.js'), import('../gallery/confirm.js')]);
    const { saved } = await openLetterEditor({ service, letter, today, confirm: confirmMod.confirmDialog });
    if (saved) { await refresh({ quiet: true, force: true }); }
  }

  async function remove(letter) {
    const { confirmDialog } = await import('../gallery/confirm.js');
    const ok = await confirmDialog({ title: '¿Borrar esta carta?', meta: letter.title || 'Carta sin título', message: 'Se borra para siempre, también para quien la lee. No se puede deshacer.', confirmLabel: 'Borrar carta', cancelLabel: 'Conservarla', tone: 'danger' });
    if (!ok) return;
    const res = await service.remove(letter.id);
    if (!res.ok) { announce(res.error?.message || 'No pudimos borrar la carta.'); await refresh({ quiet: true, force: true, notice: res.error?.message || 'No pudimos borrar la carta.' }); return; }
    announce('Carta borrada');
    await refresh({ quiet: true, force: true });
  }

  function paintList(notice = '') {
    const letters = [...content.lettersOf('new-letters', { includeLocked: true })].reverse(); // la más reciente primero
    const writeBtn = h('button', { class: 'zg-btn zg-btn--primary zg-btn--pill', type: 'button', 'data-write': '', onClick: () => write(null) }, icon('pencil'), 'Escribir una carta');
    const bar = h('div', { class: 'lt-nlbar' }, h('p', { class: 'lt-nlbar__text' }, letters.length ? 'Lo más reciente primero. Los borradores solo los ves tú.' : ''), writeBtn);
    const note = notice ? h('p', { class: 'lt-notice', role: 'status' }, notice) : null;
    if (!letters.length) {
      paint(bar, note, stateBlock('Aún no hay cartas nuevas', 'Cuando una de las dos escriba y publique una carta, aparecerá aquí.'));
      onChanged(0);
      return;
    }
    paint(bar, note, h('ul', { class: 'lt-nls' }, letters.map((l) => card(l, { mine: !!userId && l.authorId === userId, onEdit: write, onDelete: remove }))));
    onChanged(letters.length);
  }

  async function refresh({ quiet = false, notice = '', force = false, reprobe = false } = {}) {
    if (!quiet) paint(h('p', { class: 'lt-state', role: 'status' }, 'Cargando las cartas nuevas…'));
    const caps = await ensure({ refresh: reprobe });
    if (!alive) return;
    if (caps.anon) {
      return paint(stateBlock('Inicia sesión para ver las cartas nuevas', 'Las cartas que se escriben desde la aplicación son solo para quienes tienen cuenta.'));
    }
    if (!caps.available) {
      return paint(stateBlock('Las cartas nuevas todavía no están disponibles', caps.schema === 'unknown'
        ? 'No pudimos comprobarlo ahora. Revisa tu conexión e inténtalo de nuevo.'
        : 'Escribir cartas nuevas se activará cuando se prepare la base de datos.',
      h('button', { class: 'zg-btn zg-btn--secondary', type: 'button', onClick: () => refresh({ force: true, reprobe: true }) }, 'Volver a intentar')));
    }
    if (!force && caps.loaded) { userId = caps.userId; return paintList(notice); } // el sondeo ya trajo la lista
    const res = await loadNewLetters({ service, content, profiles: (id) => photos.fetchProfileById(id), session: () => photos.getSession() });
    if (!alive) return;
    if (!res.ok) {
      return paint(stateBlock('No pudimos abrir las cartas nuevas', res.error?.message || 'Inténtalo de nuevo en un momento.',
        h('button', { class: 'zg-btn zg-btn--secondary', type: 'button', onClick: () => refresh({ force: true }) }, 'Reintentar')));
    }
    userId = res.userId;
    paintList(notice);
  }

  host.replaceChildren();
  refresh();
  return { refresh, destroy() { alive = false; host.replaceChildren(); } };
}
