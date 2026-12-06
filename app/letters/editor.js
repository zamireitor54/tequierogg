// Editor de cartas nuevas (Misión 04). Solo existe cuando letter-service.capabilities().available; sin el esquema ni se abre.
// <dialog> modal propio (foco atrapado, Esc, foco de vuelta). Lo que se escribe entra y sale por `value` (nunca innerHTML) y el texto no se
// reescribe: solo el título pierde espacios en los extremos (validateLetterInput). Guardar borrador y Publicar los hace letter-service, que
// verifica sesión, esquema y filas afectadas; aquí solo se muestra su mensaje honesto si algo falla.
import { h, announce } from '../utils/dom.js';
import { icon } from './parts.js';
import { TITLE_MAX, BODY_MAX, LETTER_KINDS, validateLetterInput } from './letter-service.js';

export const KIND_LABELS = Object.freeze({ single: 'Carta suelta', anniversary: 'Aniversario', monthly: 'Mes especial', dated: 'Con fecha' });
let uid = 0;

/** ¿Hay algo escrito distinto de lo inicial? (decide si se pide confirmar al descartar). */
export const isDirty = (initial, now) => ['title', 'body', 'kind', 'letterDate'].some((k) => String(initial[k] ?? '') !== String(now[k] ?? ''));

/**
 * @param {object} o
 * @param {object} o.service             letter-service (saveDraft, publish)
 * @param {object|null} [o.letter]       carta propia a editar (borrador o publicada); null = nueva
 * @param {() => string} o.today         fecha de hoy (Bogotá, AAAA-MM-DD)
 * @param {(opts: object) => Promise<boolean>} [o.confirm]  confirmDialog (descartar con cambios)
 * @returns {Promise<{ saved: object|null }>}  se resuelve al cerrarse
 */
export function openLetterEditor({ service, letter = null, today, confirm = async () => true }) {
  return new Promise((resolve) => {
    const id = ++uid;
    const published = !!letter && letter.status === 'published';
    const initial = { title: letter?.title || '', body: letter?.text ?? letter?.body ?? '', kind: letter?.kind || 'single', letterDate: letter?.dateKey || '' };
    let busy = false;
    let saved = null;
    let closing = false;

    const title = h('input', { class: 'lt-ed__input', id: `lt-ed-title-${id}`, type: 'text', maxlength: String(TITLE_MAX), autocomplete: 'off', required: true, 'aria-describedby': `lt-ed-err-${id}` });
    const body = h('textarea', { class: 'lt-ed__input lt-ed__area', id: `lt-ed-body-${id}`, rows: '10', maxlength: String(BODY_MAX), required: true, 'aria-describedby': `lt-ed-err-${id}` });
    const kind = h('select', { class: 'lt-ed__input', id: `lt-ed-kind-${id}` }, LETTER_KINDS.map((k) => h('option', { value: k }, KIND_LABELS[k] || k)));
    const date = h('input', { class: 'lt-ed__input', id: `lt-ed-date-${id}`, type: 'date', 'aria-describedby': `lt-ed-err-${id}` });
    title.value = initial.title; body.value = initial.body; kind.value = initial.kind; date.value = initial.letterDate;

    const dateLabel = h('label', { class: 'lt-ed__label', for: `lt-ed-date-${id}` });
    const syncDateLabel = () => { dateLabel.textContent = kind.value === 'dated' ? 'Fecha de la carta' : 'Fecha de la carta (opcional)'; };
    kind.addEventListener('change', () => { syncDateLabel(); if (kind.value === 'dated' && !date.value) date.value = today(); });
    syncDateLabel();

    const error = h('p', { class: 'lt-ed__error', id: `lt-ed-err-${id}`, role: 'alert', hidden: true });
    const showError = (message, field) => { error.textContent = message; error.hidden = false; field?.focus(); };
    const clearError = () => { error.hidden = true; error.textContent = ''; };

    const cancelBtn = h('button', { class: 'zg-btn zg-btn--ghost', type: 'button' }, 'Cancelar');
    const draftBtn = published ? null : h('button', { class: 'zg-btn zg-btn--secondary', type: 'button', 'data-action': 'draft' }, 'Guardar borrador');
    const publishBtn = h('button', { class: 'zg-btn zg-btn--primary', type: 'submit', 'data-action': 'publish' }, icon('mail'), published ? 'Publicar cambios' : 'Publicar');
    const buttons = [cancelBtn, draftBtn, publishBtn].filter(Boolean);

    const form = h('form', { class: 'lt-ed__form', novalidate: true },
      h('div', { class: 'lt-ed__field' }, h('label', { class: 'lt-ed__label', for: `lt-ed-title-${id}` }, 'Título'), title),
      h('div', { class: 'lt-ed__field' }, h('label', { class: 'lt-ed__label', for: `lt-ed-body-${id}` }, 'Tu carta'), body),
      h('div', { class: 'lt-ed__row' },
        h('div', { class: 'lt-ed__field' }, h('label', { class: 'lt-ed__label', for: `lt-ed-kind-${id}` }, 'Tipo'), kind),
        h('div', { class: 'lt-ed__field' }, dateLabel, date)),
      error,
      h('p', { class: 'lt-ed__hint' }, published
        ? 'Esta carta ya está publicada. Al publicar los cambios, quien la lee verá la versión nueva.'
        : 'Un borrador solo lo ves tú. Al publicar, la carta queda en «Cartas nuevas» para los dos.'),
      h('div', { class: 'lt-ed__actions' }, draftBtn ? [cancelBtn, draftBtn, publishBtn] : [cancelBtn, publishBtn]));

    const dialog = h('dialog', { class: 'lt-editor zg-native', 'aria-labelledby': `lt-ed-h-${id}` },
      h('div', { class: 'lt-ed' },
        h('header', { class: 'lt-ed__head' },
          h('h2', { class: 'lt-ed__title', id: `lt-ed-h-${id}` }, letter ? 'Editar carta' : 'Escribir una carta'),
          h('button', { class: 'lt-iconbtn', type: 'button', 'aria-label': 'Cerrar el editor', onClick: () => requestClose() }, icon('x'))),
        form));
    (document.getElementById('zg-modal-root') || document.body).append(dialog);

    const current = () => ({ title: title.value, body: body.value, kind: kind.value, letterDate: date.value });
    const setBusy = (v) => { busy = v; for (const b of buttons) b.disabled = v; dialog.toggleAttribute('aria-busy', v); };

    function finish() {
      if (closing) return;
      closing = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve({ saved });
    }

    async function requestClose() {
      if (busy || closing) return;
      if (!isDirty(initial, current())) return finish();
      const ok = await confirm({ title: '¿Descartar lo que escribiste?', message: 'La carta no se guardará.', confirmLabel: 'Descartar', cancelLabel: 'Seguir escribiendo', tone: 'danger' });
      if (ok) finish();
    }

    async function submit(publish) {
      if (busy) return;
      clearError();
      const input = { ...(letter?.id ? { id: letter.id } : {}), title: title.value, body: body.value, kind: kind.value, letterDate: date.value || null };
      const v = validateLetterInput(input);
      if (!v.ok) {
        const code = v.error.code;
        return showError(v.error.message, code === 'invalid_title' ? title : code === 'invalid_body' ? body : date);
      }
      setBusy(true);
      const res = publish ? await service.publish(input) : await service.saveDraft(input);
      if (!res?.ok) {
        setBusy(false);
        return showError(res?.error?.message || 'No pudimos guardar la carta. Inténtalo de nuevo.');
      }
      saved = res.data;
      announce(publish ? (res.scheduled ? 'Carta programada' : 'Carta publicada') : 'Borrador guardado');
      setBusy(false);
      finish();
    }

    form.addEventListener('submit', (e) => { e.preventDefault(); submit(true); });
    draftBtn?.addEventListener('click', () => submit(false));
    cancelBtn.addEventListener('click', () => requestClose());
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); requestClose(); });
    dialog.addEventListener('close', () => { if (!closing) finish(); });

    dialog.showModal();
    title.focus({ preventScroll: true });
  });
}
