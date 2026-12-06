// Cuadernos 2.0 · pantalla completa sobre la vista actual (ruta superpuesta `#/cuadernos`).
// Aquí vive todo lo que toca el navegador: el <dialog> modal (capa superior, fondo inerte, Esc), el historial (botón «atrás» del móvil por etapas),
// el teclado virtual (visualViewport), la conexión, la sesión y la protección contra pérdida de lo escrito.
//
// API pública:  openNotebooksOverlay(ctx)  con  ctx = contexto del router ({ params, requestClose })  o  { notebook, noteId, requestClose? }.
//   · Sin destino abre las libretas (móvil) o la última libreta usada (escritorio).
//   · { notebook: 'geral' } abre esa libreta; { notebook, noteId } abre esa nota (lo usa Universo 2.0 desde una estrella de nota).
//   · Enlace equivalente: notebookHash({ notebook, noteId }) → '#/cuadernos?libreta=geral&nota=12' (core.js).
//   · Devuelve { close() }. Si ya está abierto, solo cambia de destino y devuelve el mismo manejador.
//
// Historial (una columna): cada etapa más profunda (libretas → lista → nota) añade UNA entrada con la MISMA URL (el router no la ve: el hash no
// cambia). «Atrás» sube una etapa; cerrar con la X retira esas entradas y recién entonces pide al router que cierre la ruta.
import { h } from '../utils/dom.js';
import { notebooksStyles } from './styles.js';
import { notesService } from './notes-service.js';
import { createController, stageOf, dirty } from './controller.js';
import { createView } from './view.js';
import { parseTarget, notebookById, formatShortDate, makeSnippet } from './core.js';

const SINGLE_QUERY = '(max-width: 819.98px)';
const STAGE_INDEX = { books: 0, list: 1, note: 2 };
const ROUTE_RE = /^#\/cuadernos(\?|$)/;

let active = null;

/** Diálogo propio para descartar cambios (reutiliza el confirm de Recuerdos: <dialog>, foco en la opción segura, Esc = seguir). */
async function confirmDiscard() {
  const { confirmDialog } = await import('../gallery/confirm.js');
  return confirmDialog({
    title: '¿Salir sin guardar?',
    message: 'Tienes cambios sin guardar en esta nota. Si sales ahora, se perderán.',
    confirmLabel: 'Descartar cambios',
    cancelLabel: 'Seguir escribiendo',
    tone: 'danger',
  });
}

/** Eliminar: aviso claro de que la nota es compartida y de quién la escribió; la opción segura es «Conservarla». */
async function confirmDelete({ note, author, notebook }) {
  const { confirmDialog } = await import('../gallery/confirm.js');
  const nb = notebookById(notebook);
  const snip = makeSnippet(note.content, '', 140);
  const lines = [`«${snip.truncatedStart ? '… ' : ''}${snip.text}${snip.truncatedEnd ? ' …' : ''}»`];
  if (author?.known) lines.push(author.isMine ? 'La escribiste tú.' : `La escribió ${author.label}: al eliminarla desaparece también de su cuaderno.`);
  lines.push('Se quitará del cuaderno para los dos. Esta acción no se puede deshacer.');
  return confirmDialog({
    title: '¿Eliminar esta nota?',
    meta: [nb?.name, formatShortDate(note.created_at)].filter(Boolean),
    message: lines.join('\n\n'),
    confirmLabel: 'Eliminar nota',
    cancelLabel: 'Conservarla',
    tone: 'danger',
  });
}

export async function openNotebooksOverlay(input = {}) {
  const target = parseTarget(input);
  const requestClose = typeof input.requestClose === 'function' ? input.requestClose : null;
  if (active) { active.update({ target, requestClose }); return active.handle; }
  await notebooksStyles().catch(() => {}); // sin la hoja el módulo sigue siendo usable (feo, pero funcional)
  if (active) { active.update({ target, requestClose }); return active.handle; }
  active = createOverlay({ target, requestClose });
  return active.handle;
}

function createOverlay({ target, requestClose: firstRequestClose }) {
  const win = window;
  const mq = typeof matchMedia === 'function' ? matchMedia(SINGLE_QUERY) : { matches: false, addEventListener() {}, removeEventListener() {} };
  const env = { single: mq.matches };
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let latestRequestClose = firstRequestClose;
  let closed = false;
  let closing = false;
  let applyingPop = false;
  let expectPop = null;
  let stack = [];  // etapa de cada entrada de historial de este overlay (índice = posición)
  let cur = 0;
  let vvCleanup = null;
  const cleanups = [];

  const controller = createController({
    service: notesService,
    confirmDiscard,
    confirmDelete,
    online: navigator.onLine !== false,
  });
  const view = createView({ controller, env, onClose: () => userClose(), onSignIn: () => openSignIn() });
  const dialog = h('dialog', { class: 'nb zg-native', 'aria-labelledby': view.titleId });
  dialog.append(view.root);
  (document.getElementById('zg-modal-root') || document.body).append(dialog);

  /* ── Historial ──────────────────────────────────────────────────────────────────────────── */
  const entryData = (s, i) => ({ i, nb: s.notebook, note: s.mode === 'read' && s.selectedId != null ? s.selectedId : null });
  const stamp = (s, push) => {
    const st = { ...(history.state || {}), zgNb: entryData(s, cur) };
    try { if (push) history.pushState(st, '', location.href); else history.replaceState(st, '', location.href); } catch { /* sin historial */ }
  };
  /** history.go(delta) cuyo popstate NO es del usuario: se espera aparte para no confundirlo con un «atrás» real. */
  function goIgnored(delta) {
    return new Promise((resolve) => {
      if (expectPop) { const r = expectPop.resolve; clearTimeout(expectPop.timer); expectPop = null; r(); }
      const slot = { resolve, timer: setTimeout(() => { if (expectPop === slot) { expectPop = null; resolve(); } }, 600) };
      expectPop = slot;
      try { history.go(delta); } catch { expectPop = null; clearTimeout(slot.timer); resolve(); }
    });
  }

  const onHistoryState = (s, changed) => {
    if (closed || applyingPop || !env.single) return;
    if (!(changed.has('notebook') || changed.has('mode') || changed.has('selectedId'))) return;
    const want = STAGE_INDEX[stageOf(s)];
    const have = stack[cur];
    if (want === have) { stamp(s, false); return; }
    if (want > have) { stack = stack.slice(0, cur + 1); stack.push(want); cur += 1; stamp(s, true); return; }
    // La interfaz subió de etapa sin que el navegador lo pidiera (botón ←, cancelar, eliminar): se retira la entrada que sobra.
    let j = cur - 1;
    while (j >= 0 && stack[j] !== want) j -= 1;
    if (j < 0) { stack[cur] = want; stamp(s, false); return; }
    const delta = j - cur;
    cur = j;
    goIgnored(delta).then(() => { if (!closed) stamp(controller.getState(), false); });
  };

  async function onPop() {
    if (closed) return;
    if (expectPop) { const r = expectPop.resolve; clearTimeout(expectPop.timer); expectPop = null; r(); return; }
    if (!ROUTE_RE.test(location.hash)) return; // salimos de la ruta: el router cierra este overlay con handle.close()
    const entry = history.state?.zgNb || null;
    const i = entry ? entry.i : 0;
    if (!env.single) { cur = Math.min(i, stack.length - 1); return; }
    if (i === cur) return;
    const data = entry || { i: 0, nb: null, note: null };
    if (i < cur && dirty(controller.getState())) {
      // Atrás con cambios sin guardar: se vuelve a donde estaba y se pregunta. Si se descartan, se retrocede de verdad.
      const from = cur;
      await goIgnored(from - i);
      if (closed) return;
      if (!(await controller.leaveOk())) return;
      await goIgnored(i - from);
    }
    cur = i;
    applyingPop = true;
    controller.restore({ notebook: data.nb, noteId: data.note });
    applyingPop = false;
    stack[cur] = STAGE_INDEX[stageOf(controller.getState())];
    view.focusStage();
  }

  /* ── Cerrar ─────────────────────────────────────────────────────────────────────────────── */
  async function userClose() {
    if (closed || closing) return;
    closing = true;
    try {
      if (!(await controller.leaveOk())) return;
      if (cur > 0) { const back = cur; cur = 0; await goIgnored(-back); }
      const toRouter = latestRequestClose;
      dispose({ restoreFocus: true });
      toRouter?.();
    } finally { closing = false; }
  }

  /** Esc y el gesto «atrás» del sistema: cancelar la edición, subir una etapa (móvil) o cerrar. */
  async function onEscape() {
    if (closed || closing) return;
    const s = controller.getState();
    if (s.mode === 'edit' || s.mode === 'new') { if (await controller.cancel()) view.focusStage(); return; }
    if (env.single && stageOf(s) !== 'books') { await controller.back(); view.focusStage(); return; }
    userClose();
  }

  function dispose({ restoreFocus = false } = {}) {
    if (closed) return;
    closed = true;
    if (active && active.dialog === dialog) active = null;
    for (const fn of cleanups.splice(0)) { try { fn(); } catch { /* ya limpio */ } }
    vvCleanup?.();
    if (expectPop) { clearTimeout(expectPop.timer); expectPop = null; }
    view.destroy();
    controller.destroy();
    try { if (dialog.open) dialog.close(); } catch { /* ya cerrado */ }
    dialog.remove();
    if (restoreFocus && opener && opener.isConnected) { try { opener.focus({ preventScroll: true }); } catch { /* sin foco posible */ } }
  }

  /* ── Sesión, conexión y nombres ─────────────────────────────────────────────────────────── */
  async function openSignIn() {
    try { await notesService.getClient(); } catch { /* el diálogo mostrará su propio error */ }
    const { openAuthDialog } = await import('../gallery/auth-ui.js');
    openAuthDialog();
  }
  const offAuth = notesService.onAuthChange((_event, session) => { if (!closed) controller.sessionChanged(session); });
  cleanups.push(offAuth);
  const on = (obj, type, fn, opts) => { obj.addEventListener(type, fn, opts); cleanups.push(() => obj.removeEventListener(type, fn, opts)); };
  on(win, 'online', () => { controller.setOnline(true); const s = controller.getState(); if (s.status === 'error' || s.error) controller.load({ silent: true }); });
  on(win, 'offline', () => controller.setOnline(false));
  on(win, 'profile:name-updated', (e) => controller.rememberProfile(e.detail || {}));
  on(win, 'popstate', onPop);
  // Cerrar la pestaña con cambios sin guardar: el navegador pregunta; si se oculta/descarta, queda un respaldo para recuperarlo.
  on(win, 'beforeunload', (e) => { if (dirty(controller.getState())) { controller.stashDraft(); e.preventDefault(); e.returnValue = ''; } });
  on(win, 'pagehide', () => controller.stashDraft());
  on(document, 'visibilitychange', () => { if (document.visibilityState === 'hidden') controller.stashDraft(); });
  on(dialog, 'cancel', (e) => { e.preventDefault(); onEscape(); });
  on(dialog, 'keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); onEscape(); } });

  /* ── Pantalla de una columna / dos paneles ──────────────────────────────────────────────── */
  const onMq = () => {
    env.single = mq.matches;
    view.setSingle();
    const s = controller.getState();
    if (!env.single && !s.notebook) controller.selectNotebook(controller.lastNotebook());
    if (env.single) { stack[cur] = STAGE_INDEX[stageOf(controller.getState())]; }
    syncViewport();
  };
  mq.addEventListener?.('change', onMq);
  cleanups.push(() => mq.removeEventListener?.('change', onMq));

  /** Móvil: el teclado virtual reduce el área visible; el diálogo se ajusta a ella para que el pie nunca quede tapado. */
  function syncViewport() {
    vvCleanup?.(); vvCleanup = null;
    dialog.style.removeProperty('--nb-vvh'); dialog.style.removeProperty('--nb-vvt');
    const vv = window.visualViewport;
    if (!vv || !env.single) return;
    let raf = 0;
    const apply = () => { raf = 0; dialog.style.setProperty('--nb-vvh', `${Math.round(vv.height)}px`); dialog.style.setProperty('--nb-vvt', `${Math.round(vv.offsetTop)}px`); };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
    vv.addEventListener('resize', schedule); vv.addEventListener('scroll', schedule);
    apply();
    vvCleanup = () => { if (raf) cancelAnimationFrame(raf); vv.removeEventListener('resize', schedule); vv.removeEventListener('scroll', schedule); };
  }

  /* ── Arranque ───────────────────────────────────────────────────────────────────────────── */
  view.setGoBack(async () => { await controller.back(); view.focusStage(); });
  dialog.showModal();
  syncViewport();
  const startNotebook = env.single ? null : controller.lastNotebook();
  const ready = controller.init({ target, startNotebook });
  stack = [STAGE_INDEX[stageOf(controller.getState())]];
  cur = 0;
  stamp(controller.getState(), false);
  cleanups.push(controller.subscribe(onHistoryState)); // desde aquí cada cambio de etapa se refleja en el historial
  view.focusInitial();
  ready.then(() => { if (!closed && target.noteId != null) view.focusStage(); });

  const handle = {
    close() {
      if (closed) return;
      controller.stashDraft(); // la ruta cambió por otro camino (historial, enlace): lo escrito queda de respaldo
      dispose();
    },
  };

  return {
    dialog,
    handle,
    /** Una segunda llamada a openNotebooks con la ruta ya abierta: solo cambia de destino (y de «requestClose», que el router renueva cada vez). */
    async update({ target: t, requestClose: rc }) {
      if (rc) latestRequestClose = rc;
      if (!t.notebook && t.noteId == null) return;
      if (!(await controller.leaveOk())) return;
      const s = controller.getState();
      const note = t.noteId != null ? s.notes.find((n) => String(n.id) === String(t.noteId)) : null;
      if (note) await controller.openNote(note.id);
      else if (t.notebook) await controller.selectNotebook(t.notebook);
    },
  };
}
