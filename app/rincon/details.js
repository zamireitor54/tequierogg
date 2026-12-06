// «Detalles y avisos»: enviar un detalle a la otra cuenta (el servidor elige a quién, aplica la frecuencia y respeta si quiere aviso), ver los
// recibidos y los enviados, y decidir si los detalles llegan con aviso al teléfono. A quien envía no se le muestra si el otro ya lo vio: sin
// presión ni confirmaciones de lectura.
import { h } from '../utils/dom.js';
import { card, cardHead, empty, chip, status, stamp, toggle, icon } from './parts.js';
import { DETAIL_KINDS, detailKind, NOTE_MAX } from './detail-kinds.js';
import { sharingChanged } from '../services/shared-activity.js';

export async function mountArea(host, { service, people }) {
  let alive = true;
  const partner = people.partner?.name || 'tu amor';
  const meId = people.me?.id;
  const note = h('textarea', { class: 'rc-input rc-note', rows: '2', maxlength: String(NOTE_MAX), placeholder: 'Unas palabras tuyas (opcional)', 'aria-label': 'Unas palabras para acompañar el detalle' });
  const sent = status();
  const received = h('div');
  const sentList = h('div');

  async function send(kind, btn) {
    const spec = detailKind(kind);
    for (const b of buttons) b.disabled = true;
    sent.textContent = 'Enviando…';
    try {
      const r = await service.sendDetail(kind, note.value.trim() || null);
      note.value = '';
      sent.textContent = r?.delivered ? `${spec.label} en camino ♡ Le llegó un aviso a su teléfono.` : `${spec.label} guardado ♡ Lo verá al entrar a ZAMGE.`;
      await paintLists();
    } catch (e) { sent.textContent = e?.message || 'No se pudo enviar.'; }
    for (const b of buttons) b.disabled = false;
    btn.focus({ preventScroll: true });
  }
  const buttons = DETAIL_KINDS.map((d) => {
    const b = h('button', { class: `rc-detail-btn rc-tone--${d.tone}`, type: 'button' }, icon(d.icon), h('span', {}, d.label));
    b.addEventListener('click', () => send(d.kind, b));
    return b;
  });

  const item = (d, mine) => {
    const spec = detailKind(d.kind);
    return h('li', { class: 'rc-dl' },
      h('a', { class: 'rc-dl__link', href: `#/detalle?id=${encodeURIComponent(d.id)}` },
        h('span', { class: `rc-dl__mark rc-tone--${spec?.tone || 'lilac'}` }, icon(spec?.icon || 'heart')),
        h('span', { class: 'rc-dl__body' },
          h('b', {}, spec?.title || 'Un detalle'),
          d.note ? h('span', { class: 'rc-dl__note' }, d.note) : null,
          h('time', {}, stamp(d.created_at))),
        !mine && !d.seen_at ? chip('Nuevo', 'rose') : null));
  };

  async function paintLists() {
    let list = [];
    try { list = await service.details({ limit: 80 }); } catch (e) { received.replaceChildren(empty(e.message)); return; }
    if (!alive) return;
    const toMe = list.filter((d) => d.to_user === meId);
    const fromMe = list.filter((d) => d.from_user === meId);
    received.replaceChildren(toMe.length ? h('ul', { class: 'rc-dls' }, ...toMe.slice(0, 30).map((d) => item(d, false))) : empty(`Cuando ${partner} te envíe un detalle, aparecerá aquí.`));
    sentList.replaceChildren(fromMe.length ? h('ul', { class: 'rc-dls' }, ...fromMe.slice(0, 30).map((d) => item(d, true))) : empty('Todavía no has enviado ninguno.'));
  }

  let sharing = null;
  try { sharing = await service.sharing(); } catch { /* sin opciones: el interruptor no se muestra */ }
  const pushNote = status();
  const wants = sharing ? toggle({
    label: 'Recibir un aviso en mi teléfono cuando me envíe un detalle', hint: 'Si lo apagas, los detalles igual te esperan aquí, sin aviso.', checked: sharing.mine.receive_details !== false,
    onChange: async (on, input) => {
      input.disabled = true;
      try { await service.saveSharing({ receive_details: on }); sharingChanged(); pushNote.textContent = on ? 'Listo: te avisaremos.' : 'Listo: sin avisos de detalles.'; } catch (e) { input.checked = !on; pushNote.textContent = e.message; }
      input.disabled = false;
    },
  }).el : null;

  host.replaceChildren(h('div', { class: 'rc-grid' },
    card('rc-send', cardHead(`Para ${partner}`, 'Un toque y le llega. Solo a su cuenta; nunca se envía nada automático a tu nombre.', 'heart'),
      h('div', { class: 'rc-detail-grid' }, ...buttons), note, sent),
    card('rc-received', cardHead('Recibidos', 'Tócalo para abrirlo otra vez.', 'gift'), received),
    card('rc-sent', cardHead('Enviados', '', 'mail'), sentList),
    card('rc-alerts', cardHead('Avisos', 'Tú decides qué llega a tu teléfono.', 'bell'),
      wants, pushNote,
      h('a', { class: 'rc-link', href: '#/notificaciones' }, 'Avisos del mensajito de cada día'))));
  await paintLists();
  return { destroy() { alive = false; } };
}
