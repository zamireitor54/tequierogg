// Editor de «Mis palabras para ella» (solo el autor; la base lo exige). <dialog> modal: Esc, foco atrapado y devuelto, nada de innerHTML con
// texto. Nunca toca un original: guardar es escribir una revisión (borrador, publicada, programada o retirada) y el historial las conserva todas.
// La vista previa usa el MISMO lector de Cartas (openLetterReader con preview: sin marcas de lectura ni actividad compartida).
import { h, announce } from '../utils/dom.js';
import { icon, chip, stamp, longDate, COLLECTION_LABELS } from './parts.js';
import { isDaily, swapBatch, wordDiff, sameText, bogotaLocalToIso, isoToBogotaLocal } from './words-model.js';

const TITLE_MAX = 160;
const BODY_MAX = 20000;
let uid = 0;

const STATUS_LABEL = { draft: 'Borrador', published: 'Publicada', archived: 'Retirada' };
const NOTIFY_LABEL = { silent: 'en silencio', push: 'con aviso', surprise: 'como sorpresa' };

function rowChips(r, now = Date.now()) {
  const scheduled = r.status === 'published' && r.publish_at && Date.parse(r.publish_at) > now;
  return [
    chip(scheduled ? `Programada · ${stamp(r.publish_at)}` : STATUS_LABEL[r.status] || r.status, r.status === 'draft' ? 'muted' : scheduled ? 'rose' : 'strong'),
    r.status !== 'draft' ? chip(NOTIFY_LABEL[r.notify] || 'en silencio') : null,
    r.pushed_at ? chip(`Aviso enviado · ${stamp(r.pushed_at)}`) : null,
    r.restored_from ? chip('Restaurada') : null,
  ];
}

function diffView(before, after) {
  const parts = wordDiff(before, after);
  if (parts.every((p) => p.op === 'same')) return h('p', { class: 'rc-diff rc-diff--same' }, 'Es igual al original.');
  return h('p', { class: 'rc-diff' }, ...parts.map((p) => (p.op === 'same' ? document.createTextNode(p.text) : h(p.op === 'add' ? 'ins' : 'del', {}, p.text))));
}

/**
 * @param {object} o
 * @param {object} o.service      rinconService
 * @param {object} o.content      lettersContent (cargado)
 * @param {Map} o.index           indexRevisions(...)
 * @param {object|null} [o.letter]  texto vigente a editar
 * @param {{ id: string, collection: string, dateKey?: string, dedication?: boolean }|null} [o.create]  texto nuevo
 * @param {(o: object) => Promise<boolean>} o.confirm
 * @returns {Promise<{ changed: boolean }>}
 */
export function openWordEditor({ service, content, index, letter = null, create = null, confirm }) {
  return new Promise((resolve) => {
    const id = ++uid;
    const contentId = letter?.id || create.id;
    const collection = letter?.collection || create.collection;
    const isNew = letter ? !!letter.isNew : true;
    const daily = isDaily(collection) && !letter?.dedication && !create?.dedication;
    const entry = index.get(contentId) || { history: [], drafts: [], scheduled: [] };
    const draftRow = entry.drafts[0] || null;
    const original = letter ? (letter.original || (letter.revised ? null : { title: letter.title ?? null, body: letter.body, dateKey: letter.dateKey || null })) : null;
    const start = draftRow || null;
    // Título propio: el de la última versión publicada (los diarios no tienen: su «Día N» sigue a la fecha); en un original, el suyo (p. ej. el mes).
    const ownTitle = letter?.revised || isNew ? (rowTitle(contentId) || '') : (daily ? '' : letter?.title || '');
    const initial = {
      title: start ? (start.title || '') : ownTitle,
      body: start ? start.body : (letter?.body || ''),
      dateKey: start?.date_key ? String(start.date_key).slice(0, 10) : (letter?.dateKey || create?.dateKey || ''),
    };
    let changed = false;
    let busy = false;
    let closing = false;

    /* ── Campos ── */
    const title = h('input', { class: 'rc-input', id: `rc-ed-t-${id}`, type: 'text', maxlength: String(TITLE_MAX), autocomplete: 'off', placeholder: daily ? 'Día N (se pone solo)' : 'Opcional' });
    const body = h('textarea', { class: 'rc-input rc-ed__area', id: `rc-ed-b-${id}`, rows: '12', maxlength: String(BODY_MAX), spellcheck: 'true', lang: 'es' });
    const date = h('input', { class: 'rc-input', id: `rc-ed-d-${id}`, type: 'date' });
    title.value = initial.title; body.value = initial.body; date.value = initial.dateKey;
    const hasDate = collection === 'months' || collection === 'new-letters' || daily;
    if (daily) date.disabled = true; // un mensaje diario cambia de día solo intercambiándose con otro (uno principal por fecha)

    const count = h('span', { class: 'rc-ed__count', 'aria-live': 'polite' });
    const syncCount = () => { count.textContent = `${body.value.length.toLocaleString('es-CO')} caracteres`; };
    body.addEventListener('input', syncCount); syncCount();

    // Cómo se publica
    const mode = (v) => h('input', { type: 'radio', name: `rc-ed-m-${id}`, value: v, class: 'rc-radio__input' });
    const modes = { now: mode('now'), push: mode('push'), schedule: mode('schedule'), surprise: mode('surprise') };
    const when = h('input', { class: 'rc-input', type: 'datetime-local', id: `rc-ed-w-${id}` });
    const whenPush = h('input', { type: 'checkbox', class: 'rc-check' });
    const pending = entry.scheduled[0] || null;
    if (start?.publish_at) when.value = isoToBogotaLocal(start.publish_at);
    (start?.publish_at ? modes.schedule : modes.now).checked = true;
    const radio = (input, label, hint) => h('label', { class: 'rc-radio' }, input, h('span', {}, h('b', {}, label), hint ? h('small', {}, hint) : null));
    const scheduleBox = h('div', { class: 'rc-ed__when', hidden: true },
      h('label', { for: `rc-ed-w-${id}` }, 'Día y hora (Bogotá)'), when,
      daily ? null : h('label', { class: 'rc-check__row' }, whenPush, h('span', {}, 'Avisarle cuando llegue (el aviso sale con el diario de las 6:00 a. m. siguiente a esa hora)')));
    const syncMode = () => { scheduleBox.hidden = !(modes.schedule.checked || modes.surprise.checked); };
    for (const m of Object.values(modes)) m.addEventListener('change', syncMode);
    const modeBox = h('fieldset', { class: 'rc-ed__modes' }, h('legend', {}, 'Cómo llega'),
      radio(modes.now, 'Ahora, en silencio', daily ? 'El aviso diario ya usa la versión publicada.' : 'Aparece sin avisar.'),
      daily ? null : radio(modes.push, 'Ahora, con aviso a su teléfono', 'Un solo aviso, si ella lo tiene activado.'),
      radio(modes.schedule, 'Programarlo', 'Queda guardado y aparece a esa hora.'),
      isNew ? radio(modes.surprise, 'Como sorpresa', 'Sin aviso ni pista: lo descubre cuando llegue su momento.') : null,
      scheduleBox);
    syncMode();

    const error = h('p', { class: 'rc-ed__error', role: 'alert', hidden: true });
    const info = h('p', { class: 'rc-status', role: 'status' });
    const fail = (msg, field) => { error.textContent = msg; error.hidden = false; field?.focus(); };
    const clear = () => { error.hidden = true; error.textContent = ''; info.textContent = ''; };

    /* ── Acciones ── */
    const previewBtn = h('button', { class: 'rc-btn rc-btn--quiet', type: 'button' }, icon('bookOpen'), 'Vista previa');
    const draftBtn = h('button', { class: 'rc-btn rc-btn--quiet', type: 'button' }, draftRow ? 'Actualizar borrador' : 'Guardar borrador');
    const publishBtn = h('button', { class: 'rc-btn rc-btn--primary', type: 'submit' }, icon('check'), 'Publicar');
    const syncPublishLabel = () => { publishBtn.lastChild.textContent = modes.schedule.checked || (modes.surprise.checked && when.value) ? 'Programar' : 'Publicar'; };
    for (const m of Object.values(modes)) m.addEventListener('change', syncPublishLabel);
    when.addEventListener('input', syncPublishLabel); syncPublishLabel();
    const buttons = [previewBtn, draftBtn, publishBtn];

    /* ── Historial, original, intercambio, retirar ── */
    const extra = [];
    if (original) {
      const cmp = h('div', { class: 'rc-ed__cmp', hidden: true });
      const cmpBtn = h('button', { class: 'rc-link', type: 'button', onClick: () => { cmp.hidden = !cmp.hidden; if (!cmp.hidden) cmp.replaceChildren(diffView(original.body, body.value)); } }, 'Comparar con el original');
      const backBtn = letter?.revised ? h('button', { class: 'rc-link', type: 'button', onClick: () => restore({ title: daily ? null : original.title, body: original.body, date_key: original.dateKey }, null, 'el original') }, 'Volver al original') : null;
      extra.push(h('div', { class: 'rc-ed__tools' }, cmpBtn, backBtn), cmp);
    }
    if (daily && letter?.dateKey) {
      const other = h('input', { class: 'rc-input', type: 'date', 'aria-label': 'Día con el que intercambiar' });
      const swapInfo = h('p', { class: 'rc-fact' });
      const swapGo = h('button', { class: 'rc-btn rc-btn--quiet', type: 'button', disabled: true }, icon('arrowUpDown'), 'Intercambiar');
      let target = null;
      other.addEventListener('change', () => {
        const all = content.letters();
        target = all.find((l) => l.dateKey === other.value && isDaily(l.collection) && !l.dedication && l.id !== letter.id) || null;
        swapInfo.textContent = target ? `Pasará al ${longDate(other.value)} y el mensaje de ese día («${target.body.slice(0, 70)}…») pasará al ${longDate(letter.dateKey)}.` : other.value ? 'Ese día no tiene mensaje diario para intercambiar.' : '';
        swapGo.disabled = !target;
      });
      swapGo.addEventListener('click', async () => {
        if (!target || busy) return;
        if (!(await confirm({ title: 'Intercambiar los dos días', message: `Los dos mensajes cambian de día a la vez (todo o nada). Los originales se conservan y puedes deshacerlo intercambiándolos de nuevo.`, confirmLabel: 'Intercambiar' }))) return;
        const titles = { [letter.id]: rowTitle(letter.id), [target.id]: rowTitle(target.id) };
        await run(async () => { await service.publishBatch(swapBatch(letter, target, { titles })); }, 'Listo: los dos días quedaron intercambiados.');
      });
      extra.push(h('details', { class: 'rc-ed__more' }, h('summary', {}, 'Cambiar de día (intercambiar con otro)'),
        h('p', { class: 'rc-fact rc-fact--soft' }, 'Cada día tiene un solo mensaje principal: para cambiarlo de fecha se intercambia con el de otro día.'),
        h('div', { class: 'rc-ed__swap' }, other, swapGo), swapInfo));
    }
    if (entry.history.length) {
      extra.push(h('details', { class: 'rc-ed__more' }, h('summary', {}, `Historial (${entry.history.length} ${entry.history.length === 1 ? 'versión' : 'versiones'})`),
        h('ol', { class: 'rc-history' }, ...entry.history.map((r) => h('li', { class: 'rc-history__item' },
          h('div', { class: 'rc-history__meta' }, h('time', {}, stamp(r.created_at)), r.date_key ? h('span', {}, longDate(String(r.date_key).slice(0, 10))) : null),
          h('div', { class: 'rc-chips' }, ...rowChips(r)),
          h('p', { class: 'rc-history__text' }, r.status === 'archived' ? '(retirado)' : `${r.body.slice(0, 140)}${r.body.length > 140 ? '…' : ''}`),
          h('div', { class: 'rc-history__acts' },
            h('button', { class: 'rc-link', type: 'button', onClick: () => preview({ title: r.title, body: r.body, dateKey: r.date_key ? String(r.date_key).slice(0, 10) : initial.dateKey }) }, 'Ver'),
            r.status !== 'draft' && r.status !== 'archived' ? h('button', { class: 'rc-link', type: 'button', onClick: () => restore({ title: r.title, body: r.body, date_key: r.date_key }, r.id, 'esa versión') }, 'Restaurar esta versión') : null,
            r.status === 'draft' ? h('button', { class: 'rc-link rc-link--danger', type: 'button', onClick: () => dropDraft(r) }, 'Borrar borrador') : null))))));
    }
    if (isNew && letter) {
      extra.push(h('button', { class: 'rc-link rc-link--danger', type: 'button', onClick: async () => {
        if (!(await confirm({ title: 'Retirar este texto', message: 'Deja de verse para los dos. Queda en el historial y puedes restaurarlo.', confirmLabel: 'Retirar', tone: 'danger' }))) return;
        await run(() => service.publishBatch([{ content_id: contentId, collection, date_key: letter.dateKey || null, title: letter.title || null, body: letter.body, status: 'archived', notify: 'silent', is_new: true }]), 'Retirado. Sigue en el historial.');
      } }, 'Retirar este texto'));
    }
    if (pending) extra.unshift(h('p', { class: 'rc-fact' }, `Ya hay una versión programada para el ${stamp(pending.publish_at)}. Si publicas otra, la más reciente en su hora es la que vale.`));

    function rowTitle(cid) {
      const eff = index.get(cid)?.history.find((r) => r.status === 'published' && (!r.publish_at || Date.parse(r.publish_at) <= Date.now()));
      return eff?.title || null;
    }

    const head = letter
      ? [COLLECTION_LABELS[collection] || 'Texto', letter.dedication ? 'Dedicatoria' : null, letter.dateKey ? longDate(letter.dateKey) : (letter.number ? `N.º ${letter.number}` : null)].filter(Boolean).join(' · ')
      : (create.dedication ? `Dedicatoria · ${longDate(create.dateKey)}` : `Nuevo · ${COLLECTION_LABELS[collection] || 'Texto'}`);

    const form = h('form', { class: 'rc-ed__form', novalidate: true },
      draftRow ? h('p', { class: 'rc-fact' }, `Abriste tu borrador del ${stamp(draftRow.created_at)}.`) : null,
      hasDate ? h('div', { class: 'rc-field' }, h('label', { for: `rc-ed-d-${id}` }, daily ? 'Día' : 'Fecha'), date) : null,
      h('div', { class: 'rc-field' }, h('label', { for: `rc-ed-t-${id}` }, 'Título'), title),
      h('div', { class: 'rc-field' }, h('label', { for: `rc-ed-b-${id}` }, 'Tus palabras'), body, count),
      modeBox, error, info,
      h('div', { class: 'rc-ed__actions' }, ...buttons),
      ...extra);

    const dialog = h('dialog', { class: 'rc-editor zg-native', 'aria-labelledby': `rc-ed-h-${id}` },
      h('div', { class: 'rc-ed' },
        h('header', { class: 'rc-ed__head' },
          h('div', {}, h('p', { class: 'rc-eyebrow' }, head), h('h2', { class: 'rc-ed__title', id: `rc-ed-h-${id}` }, letter ? 'Editar tus palabras' : 'Escribir algo nuevo')),
          h('button', { class: 'rc-iconbtn', type: 'button', 'aria-label': 'Cerrar el editor', onClick: () => requestClose() }, icon('x'))),
        form));
    (document.getElementById('zg-modal-root') || document.body).append(dialog);

    const dirty = () => !sameText(title.value, initial.title) || !sameText(body.value, initial.body) || date.value !== initial.dateKey;
    const setBusy = (v) => { busy = v; for (const b of buttons) b.disabled = v; dialog.toggleAttribute('aria-busy', v); };

    function finish() {
      if (closing) return;
      closing = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve({ changed });
    }
    async function requestClose() {
      if (busy || closing) return;
      if (!dirty()) return finish();
      if (await confirm({ title: '¿Descartar los cambios?', message: 'Lo que escribiste no se guardará (guárdalo como borrador si quieres seguir luego).', confirmLabel: 'Descartar', cancelLabel: 'Seguir escribiendo', tone: 'danger' })) finish();
    }

    async function run(task, okMsg) {
      if (busy) return false;
      clear(); setBusy(true);
      try { await task(); changed = true; announce(okMsg); setBusy(false); finish(); return true; } catch (e) { setBusy(false); fail(e?.message || 'No se pudo guardar.'); return false; }
    }

    function values() {
      const t = title.value.trim();
      const b = body.value.replace(/\s+$/, '');
      if (!b.trim()) { fail('Escribe algo antes de guardar.', body); return null; }
      if (t.length > TITLE_MAX) { fail('El título es demasiado largo.', title); return null; }
      if (hasDate && !daily && (collection !== 'new-letters' || create?.dedication || letter?.dedication) && !date.value) { fail('Elige la fecha.', date); return null; }
      if (collection === 'months' && date.value && date.value !== initial.dateKey) {
        const clash = content.letters().find((l) => l.collection === 'months' && l.dateKey === date.value && l.id !== contentId);
        if (clash) { fail('Ese día ya tiene su carta del mes. Elige otro día.', date); return null; }
      }
      let publishAt = null;
      if (modes.schedule.checked || (modes.surprise.checked && when.value)) {
        publishAt = bogotaLocalToIso(when.value);
        if (!publishAt) { fail('Elige el día y la hora.', when); return null; }
        if (Date.parse(publishAt) <= Date.now()) { fail('Esa hora ya pasó: elige una futura o publícalo ahora.', when); return null; }
      }
      const notify = modes.push.checked || (modes.schedule.checked && whenPush.checked) ? 'push' : modes.surprise.checked ? 'surprise' : 'silent';
      return { content_id: contentId, collection, date_key: hasDate ? (date.value || null) : null, title: t || null, body: b, publish_at: publishAt, notify, is_new: isNew };
    }

    async function save(status) {
      const v = values();
      if (!v) return;
      if (status === 'published' && letter && sameText(v.body, letter.body) && sameText(v.title || '', initial.title) && v.date_key === (letter.dateKey || null) && !v.publish_at) {
        return fail('No hay cambios que publicar.');
      }
      const okMsg = status === 'draft' ? 'Borrador guardado: solo lo ves tú.' : v.publish_at ? `Programado para el ${stamp(v.publish_at)}.` : 'Publicado.';
      await run(async () => {
        let revId;
        if (draftRow) {
          const patch = { title: v.title, body: v.body, date_key: v.date_key, publish_at: v.publish_at, notify: v.notify, status };
          await service.updateDraft(draftRow.id, patch);
          revId = draftRow.id;
        } else {
          [revId] = await service.publishBatch([{ ...v, status }]);
        }
        if (status === 'published' && v.notify === 'push' && !v.publish_at && revId) {
          try { const r = await service.announce(revId); announce(r?.delivered ? 'Aviso enviado a su teléfono.' : 'Publicado. El aviso no salió (ella no tiene avisos activos en un teléfono).'); } catch (e) { announce(`Publicado. El aviso no salió: ${e.message}`); }
        }
      }, okMsg);
    }

    async function restore(src, fromId, what) {
      if (!(await confirm({ title: `Restaurar ${what}`, message: 'Se publica como una versión nueva (en silencio). Nada se borra: todo sigue en el historial.', confirmLabel: 'Restaurar' }))) return;
      await run(() => service.publishBatch([{ content_id: contentId, collection, date_key: src.date_key ? String(src.date_key).slice(0, 10) : (letter?.dateKey || null), title: src.title || null, body: src.body, status: 'published', notify: 'silent', is_new: isNew, restored_from: fromId }]), 'Restaurado.');
    }

    async function dropDraft(r) {
      if (!(await confirm({ title: 'Borrar este borrador', message: 'Solo se borra el borrador. Lo publicado no cambia.', confirmLabel: 'Borrar', tone: 'danger' }))) return;
      await run(() => service.deleteDraft(r.id), 'Borrador borrado.');
    }

    async function preview(over = null) {
      const { openLetterReader } = await import('../letters/reader-overlay.js');
      const dk = over?.dateKey ?? (date.value || letter?.dateKey || null);
      const base = letter || { id: contentId, collection, number: 1, year: 2, order: 0 };
      const t = (over ? over.title : title.value.trim()) || (daily ? (letter?.title || null) : (create?.dedication || letter?.dedication ? 'Una dedicatoria más' : null));
      await openLetterReader({ ...base, id: base.id || contentId, title: t, body: String(over ? over.body : body.value), text: String(over ? over.body : body.value), ...(dk ? { dateKey: dk } : {}), preview: true, isDraft: false, isScheduled: false }, { backLabel: 'Volver al editor', animate: false });
    }

    form.addEventListener('submit', (e) => { e.preventDefault(); save('published'); });
    draftBtn.addEventListener('click', () => save('draft'));
    previewBtn.addEventListener('click', () => { if (!body.value.trim()) return fail('Escribe algo para verlo.', body); preview(); });
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); requestClose(); });
    dialog.addEventListener('close', () => { if (!closing) finish(); });
    dialog.showModal();
    body.focus({ preventScroll: true });
  });
}
