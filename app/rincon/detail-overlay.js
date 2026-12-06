// #/detalle?id=… — la pequeña experiencia de un detalle (desde el aviso del teléfono o desde «Recibidos»). Un <dialog> blanco con el color
// suave del detalle, su nombre, quién lo envió y SU nota (si escribió una). Una sola ráfaga de corazones (≈1 s, transform/opacity, finita;
// nada con movimiento reducido; excepción documentada en docs/experiencias-especiales.md). Al abrirlo quien lo recibió, queda visto.
import { h } from '../utils/dom.js';
import { rinconStyles } from './styles.js';
import { rinconService } from './service.js';
import { icon, stamp, fill } from './parts.js';
import { detailKind } from './detail-kinds.js';

const HEARTS = 9;
const UUID_RE = /^[0-9a-f-]{36}$/i;

function burst() {
  const reduce = document.documentElement.dataset.motion === 'reduce' || matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduce) return null;
  const wrap = h('div', { class: 'rc-burst', 'aria-hidden': 'true' });
  for (let i = 0; i < HEARTS; i += 1) {
    const heart = h('span', { class: 'rc-burst__heart' });
    heart.append(icon('heart'));
    const angle = (360 / HEARTS) * i + (i % 2 ? 12 : -8);
    heart.style.setProperty('--a', `${angle}deg`);
    heart.style.setProperty('--d', `${88 + (i % 3) * 22}px`);
    heart.style.setProperty('--s', String(0.7 + (i % 4) * 0.12));
    wrap.append(heart);
  }
  wrap.addEventListener('animationend', (e) => { if (e.target === wrap.lastElementChild) wrap.remove(); });
  return wrap;
}

export async function openDetail({ params = {}, requestClose } = {}) {
  await rinconStyles();
  const id = String(params.id || '');
  const close = h('button', { class: 'rc-iconbtn rc-detail__close', type: 'button', 'aria-label': 'Cerrar' }, icon('x'));
  const box = h('div', { class: 'rc-detail__box' }, h('p', { class: 'rc-empty' }, 'Abriendo…'));
  const dialog = h('dialog', { class: 'rc-detail zg-native', 'aria-label': 'Un detalle para ti' }, close, box);
  (document.getElementById('zg-modal-root') || document.body).append(dialog);
  let closed = false;
  const finish = (byUser) => {
    if (closed) return;
    closed = true;
    if (dialog.open) dialog.close();
    dialog.remove();
    if (byUser) requestClose?.();
  };
  close.addEventListener('click', () => finish(true));
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(true); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) finish(true); });
  dialog.showModal();

  try {
    if (!UUID_RE.test(id)) throw new Error('Ese detalle no existe.');
    const [d, people] = await Promise.all([rinconService.detail(id), rinconService.people()]);
    if (!d) throw new Error('Ese detalle no existe o no es para esta cuenta.');
    const spec = detailKind(d.kind) || { title: 'Un detalle', icon: 'heart', tone: 'lilac', verb: 'te envió un detalle' };
    const mine = d.from_user === people.me.id;
    const who = mine ? 'Tú' : people.partner?.name || 'Tu amor';
    dialog.classList.add(`rc-tone--${spec.tone}`);
    fill(box,
      h('div', { class: 'rc-detail__mark' }, icon(spec.icon), burst()),
      h('h2', { class: 'rc-detail__title' }, spec.title, h('span', { class: 'rc-detail__heart' }, ' ♡')),
      h('p', { class: 'rc-detail__from' }, mine ? `Lo enviaste el ${stamp(d.created_at)}` : `${who} ${spec.verb} · ${stamp(d.created_at)}`),
      d.note ? h('blockquote', { class: 'rc-detail__note' }, d.note) : null,
      h('div', { class: 'rc-detail__acts' },
        d.kind === 'cartita' && !mine ? h('a', { class: 'rc-btn rc-btn--primary', href: '#/cartas' }, icon('mail'), 'Ver mis cartas') : null,
        h('a', { class: `rc-btn ${d.kind === 'cartita' && !mine ? 'rc-btn--quiet' : 'rc-btn--primary'}`, href: '#/rincon?area=detalles' }, icon('heart'), mine ? 'Volver a los detalles' : 'Responder con un detalle')));
    if (!mine && !d.seen_at) void rinconService.markDetailSeen(d.id);
  } catch (e) {
    box.replaceChildren(h('p', { class: 'rc-detail__from' }, e?.code === 'sin_sesion' ? 'Entra con tu cuenta para abrirlo.' : e?.message || 'No se pudo abrir.'),
      h('div', { class: 'rc-detail__acts' }, h('a', { class: 'rc-btn rc-btn--primary', href: e?.code === 'sin_sesion' ? '#/cuenta' : '#/' }, e?.code === 'sin_sesion' ? 'Entrar' : 'Ir a Inicio')));
  }
  return { close: () => finish(false) };
}
