// Controlador de Cuadernos 2.0: el ÚNICO dueño del estado (sesión, notas, libreta, búsqueda, orden, nota abierta, borrador). Sin DOM: la vista solo
// pinta lo que dice `getState()` y llama a sus acciones; las confirmaciones (descartar, eliminar) se inyectan, así la lógica se prueba sin navegador.
//
// Reglas que cumple:
//  · Un borrador con cambios NUNCA se pierde sin preguntar (cambiar de libreta/nota, nueva nota, volver, cerrar) y un guardado que falla lo conserva.
//  · Una sola lectura de red abre todo (notas de las tres libretas + perfiles en paralelo); cambiar de libreta, buscar u ordenar es instantáneo.
//  · Escribir exige sesión; eliminar y editar siguen los permisos actuales (la base decide: sin permiso se dice claramente, sin «éxito» falso).
import { createDrafts } from './drafts.js';
import {
  NOTEBOOK_IDS, DEFAULT_NOTEBOOK, categoryOf, sameId, noteMatches, sortNotes, countByNotebook, resolveAuthor, contentToSave, validateDraft, isDirty,
  isNotebookId, isSort,
} from './core.js';

export const PREF_KEYS = Object.freeze({ sort: 'zg-notebooks-sort', last: 'zg-notebooks-last' });

const RECOVERED = Object.freeze({ kind: 'info', text: 'Recuperamos lo que escribiste y no alcanzaste a guardar.' });
const NO_SESSION = Object.freeze({ authed: false, userId: null, email: null });

/** Frases de error para la interfaz (el texto técnico de la base nunca se muestra tal cual). */
export function friendlyError(error, action = 'save') {
  const kind = error?.kind || 'unknown';
  if (kind === 'offline') return action === 'load' ? 'Sin conexión. Revisa tu internet e inténtalo de nuevo.' : 'Sin conexión. Tu texto sigue aquí: vuelve a intentarlo cuando regrese la señal.';
  if (kind === 'auth') return 'Tu sesión terminó. Inicia sesión otra vez; tu texto sigue aquí.';
  if (kind === 'denied' || kind === 'notfound') {
    if (action === 'delete') return 'No tienes permiso para eliminar esta nota, o ya no existe.';
    if (action === 'edit') return 'No tienes permiso para editar esta nota, o ya no existe. Tu texto sigue aquí.';
    return 'No se pudo guardar: no hay permiso para escribir aquí.';
  }
  if (action === 'load') return 'No pudimos abrir el cuadernito. Inténtalo de nuevo en un momento.';
  if (action === 'delete') return 'No se pudo eliminar la nota. Inténtalo de nuevo.';
  return 'No se pudo guardar. Tu texto sigue aquí; inténtalo de nuevo.';
}

// Selectores puros (los usa también la vista y las pruebas).
export function authorOf(state, note) { return resolveAuthor(note, state.profiles, state.session); }

export function visibleNotes(state) {
  if (!state.notebook) return [];
  const inBook = state.notes.filter((n) => categoryOf(n) === state.notebook);
  const found = state.query.trim() ? inBook.filter((n) => noteMatches(n, state.query, authorOf(state, n).label)) : inBook;
  return sortNotes(found, state.sort);
}
export const notesInNotebook = (state, id = state.notebook) => state.notes.filter((n) => categoryOf(n) === id);
export const selectedNote = (state) => (state.selectedId == null ? null : state.notes.find((n) => sameId(n.id, state.selectedId)) || null);
export const counts = (state) => countByNotebook(state.notes);
/** Etapa de la pantalla en móvil: libretas → lista → nota. */
export function stageOf(state) {
  if (!state.notebook) return 'books';
  return state.mode === 'idle' ? 'list' : 'note';
}
export const dirty = (state) => isDirty({ mode: state.mode, original: state.original, draft: state.draft });

/**
 * @param {object} deps
 * @param {object} deps.service            notes-service (list, profiles, create, update, remove, getSession, onAuthChange)
 * @param {Storage|null} [deps.storage]    preferencias de este navegador (orden y última libreta)
 * @param {() => Promise<boolean>} [deps.confirmDiscard]  ¿descartar los cambios sin guardar?
 * @param {(ctx: object) => Promise<boolean>} [deps.confirmDelete]  ¿eliminar esta nota?
 * @param {{read,write,clear}|null} [deps.drafts]  borradores de respaldo (por omisión, sessionStorage)
 * @param {boolean} [deps.online]
 */
export function createController(deps) {
  const service = deps.service;
  const storage = (() => { try { return deps.storage !== undefined ? deps.storage : globalThis.localStorage || null; } catch { return null; } })();
  const confirmDiscard = deps.confirmDiscard || (async () => true);
  const confirmDelete = deps.confirmDelete || (async () => true);
  const drafts = deps.drafts !== undefined ? deps.drafts : createDrafts();
  const listeners = new Set();
  let loadToken = 0;
  let destroyed = false;

  const pref = (key) => { try { return storage?.getItem(key) ?? null; } catch { return null; } };
  const setPref = (key, value) => { try { storage?.setItem(key, value); } catch { /* sin almacenamiento */ } };

  const savedSort = pref(PREF_KEYS.sort);
  let state = Object.freeze({
    status: 'loading', error: null, online: deps.online !== false, session: NO_SESSION, notes: [], profiles: { byId: {}, byEmail: {} },
    notebook: null, query: '', sort: isSort(savedSort) ? savedSort : 'recent',
    selectedId: null, mode: 'idle', draft: '', original: '', busy: null, formError: null, notice: null,
  });

  function commit(patch) {
    if (destroyed) return;
    const changed = new Set(Object.keys(patch).filter((k) => state[k] !== patch[k]));
    if (!changed.size) return;
    state = Object.freeze({ ...state, ...patch });
    for (const fn of [...listeners]) { try { fn(state, changed); } catch (e) { console.error('Error en un oyente de Cuadernos:', e?.message); } }
  }

  /** Clave del borrador en curso (una por nota abierta o por libreta con nota nueva). */
  const draftKey = (s = state) => (s.mode === 'new' ? `new:${s.notebook}` : s.mode === 'edit' ? `edit:${s.selectedId}` : null);
  const clearDraftFor = (s = state) => { const k = draftKey(s); if (k && drafts) drafts.clear(k); };

  /** ¿Se puede abandonar el contexto actual? Pregunta si hay cambios sin guardar; si se acepta, el borrador se descarta. */
  async function leaveOk() {
    if (!dirty(state)) return true;
    const ok = await confirmDiscard();
    if (ok) clearDraftFor();
    if (ok) commit({ draft: '', original: '', mode: 'idle', selectedId: state.mode === 'new' ? null : state.selectedId, formError: null });
    return ok;
  }

  /* ── Datos ──────────────────────────────────────────────────────────────────────────────── */
  /** Lee sesión y notas. Si ya hay notas y falla una relectura, se conservan (y se avisa con `error`). Devuelve { ok }. */
  async function load({ silent = false } = {}) {
    const token = ++loadToken;
    if (!silent && state.status !== 'ready') commit({ status: 'loading', error: null });
    let session = NO_SESSION;
    try { session = await service.getSession(); } catch { session = NO_SESSION; }
    if (token !== loadToken || destroyed) return { ok: false, stale: true };
    if (!session.authed) {
      commit({ session: { authed: false, userId: null, email: null }, status: 'nosession', error: null, notes: [], selectedId: null, mode: 'idle', draft: '', original: '' });
      return { ok: true, nosession: true };
    }
    const [res, profiles] = await Promise.all([service.list(), service.profiles()]);
    if (token !== loadToken || destroyed) return { ok: false, stale: true };
    const sess = { authed: true, userId: session.userId || null, email: session.email || null };
    if (!res.ok) {
      const error = res.error || { kind: 'unknown', message: 'Error' };
      if (state.status === 'ready' && state.notes.length) { commit({ session: sess, error, online: error.kind === 'offline' ? false : state.online }); return { ok: false, error }; }
      commit({ session: sess, status: 'error', error, online: error.kind === 'offline' ? false : state.online });
      return { ok: false, error };
    }
    const stillThere = state.selectedId != null && res.data.some((n) => sameId(n.id, state.selectedId));
    commit({
      session: sess, status: 'ready', error: null, online: true, notes: res.data, profiles,
      ...(stillThere || state.mode === 'new' || state.selectedId == null ? {} : { selectedId: null, mode: 'idle', draft: '', original: '' }), // la nota abierta ya no existe
    });
    return { ok: true };
  }

  /**
   * Arranque. `target` = { notebook, noteId } pedido por enlace; `startNotebook` = libreta con la que abrir en pantalla de dos paneles
   * (en móvil se empieza por las libretas salvo que haya destino).
   */
  async function init({ target = {}, startNotebook = null } = {}) {
    const first = isNotebookId(target.notebook) ? target.notebook : startNotebook;
    if (first) commit({ notebook: first });
    const res = await load();
    if (target.noteId != null && state.status === 'ready') {
      const note = state.notes.find((n) => sameId(n.id, target.noteId));
      if (note && categoryOf(note)) commit({ notebook: categoryOf(note), selectedId: note.id, mode: 'read' });
    }
    return res;
  }

  /* ── Navegación ─────────────────────────────────────────────────────────────────────────── */
  async function selectNotebook(id) {
    if (!isNotebookId(id)) return false;
    if (id === state.notebook && state.mode === 'idle') return true;
    if (id !== state.notebook && !(await leaveOk())) return false;
    setPref(PREF_KEYS.last, id);
    commit({ notebook: id, query: id === state.notebook ? state.query : '', ...(id === state.notebook ? {} : { selectedId: null, mode: 'idle', draft: '', original: '', formError: null, notice: null }) });
    return true;
  }
  async function goBooks() {
    if (!(await leaveOk())) return false;
    commit({ notebook: null, query: '', selectedId: null, mode: 'idle', draft: '', original: '', formError: null });
    return true;
  }
  async function openNote(id) {
    const note = state.notes.find((n) => sameId(n.id, id));
    if (!note || !categoryOf(note)) return false;
    if (state.mode !== 'idle' && !sameId(state.selectedId, id) && !(await leaveOk())) return false;
    if (state.mode === 'edit' && sameId(state.selectedId, id)) return true;
    commit({ notebook: categoryOf(note), selectedId: note.id, mode: 'read', draft: '', original: '', formError: null, notice: null });
    return true;
  }
  /** Cierra la nota abierta (o el borrador nuevo) y vuelve a la lista. */
  async function closeNote() {
    if (state.mode === 'idle') return true;
    if (!(await leaveOk())) return false;
    commit({ selectedId: null, mode: 'idle', draft: '', original: '', formError: null });
    return true;
  }
  /** Un paso atrás en pantalla de una columna: nota → lista → libretas. */
  async function back() {
    if (state.mode !== 'idle') return closeNote();
    if (state.notebook) return goBooks();
    return false;
  }

  function setQuery(query) { commit({ query: String(query ?? '') }); }
  function setSort(sort) {
    if (!isSort(sort)) return;
    setPref(PREF_KEYS.sort, sort);
    commit({ sort });
  }

  /* ── Escribir ───────────────────────────────────────────────────────────────────────────── */
  const canWrite = () => state.session.authed;

  async function startNew() {
    if (!canWrite()) return { ok: false, error: { kind: 'auth' } };
    if (!state.notebook) return { ok: false };
    if (state.mode === 'new') return { ok: true };
    if (state.mode === 'edit' && !(await leaveOk())) return { ok: false, cancelled: true };
    const saved = drafts?.read(`new:${state.notebook}`) ?? null;
    const restored = saved !== null && saved.trim() !== '';
    commit({ mode: 'new', selectedId: null, draft: restored ? saved : '', original: '', formError: null, notice: restored ? RECOVERED : null });
    return { ok: true, restored };
  }
  async function startEdit() {
    const note = selectedNote(state);
    if (!note || !canWrite()) return { ok: false };
    const original = String(note.content ?? '');
    const saved = drafts?.read(`edit:${note.id}`) ?? null;
    const restored = saved !== null && saved !== original && saved.trim() !== '';
    commit({ mode: 'edit', draft: restored ? saved : original, original, formError: null, notice: restored ? RECOVERED : null });
    return { ok: true, restored };
  }
  function setDraft(text) {
    if (state.mode !== 'new' && state.mode !== 'edit') return;
    commit({ draft: String(text ?? ''), formError: state.formError && state.formError.kind === 'validation' ? null : state.formError });
  }
  /** Descarta el borrador sin preguntar (la vista ya preguntó, o no había cambios). */
  function cancelEditing() {
    clearDraftFor();
    if (state.mode === 'new') commit({ mode: 'idle', selectedId: null, draft: '', original: '', formError: null });
    else if (state.mode === 'edit') commit({ mode: 'read', draft: '', original: '', formError: null });
  }
  /** Cancelar con aviso: pregunta solo si hay cambios. */
  async function cancel() {
    if (state.mode !== 'new' && state.mode !== 'edit') return true;
    if (dirty(state) && !(await confirmDiscard())) return false;
    cancelEditing();
    return true;
  }

  async function save() {
    if (state.busy || (state.mode !== 'new' && state.mode !== 'edit')) return { ok: false, busy: true };
    const check = validateDraft(state.draft);
    if (!check.ok) { commit({ formError: { kind: 'validation', message: check.error } }); return { ok: false, error: { kind: 'validation' } }; }
    if (state.mode === 'edit' && !dirty(state)) { cancelEditing(); return { ok: true, unchanged: true }; }
    const isNew = state.mode === 'new';
    const content = contentToSave(state.draft, { isNew });
    commit({ busy: 'saving', formError: null });
    if (isNew) {
      const before = new Set(state.notes.map((n) => String(n.id)));
      const res = await service.create({ content, category: state.notebook });
      if (!res.ok) { commit({ busy: null, formError: { kind: res.error?.kind || 'unknown', message: friendlyError(res.error, 'save') } }); return res; }
      const fresh = await service.list();
      if (!fresh.ok) {
        clearDraftFor({ ...state, mode: 'new' });
        commit({ busy: null, mode: 'idle', selectedId: null, draft: '', original: '', notice: { kind: 'warn', text: 'Guardada, pero no pudimos actualizar la lista. Ábrela de nuevo para verla.' } });
        return { ok: true, listStale: true };
      }
      const added = sortNotes(fresh.data.filter((n) => !before.has(String(n.id)) && categoryOf(n) === state.notebook), 'recent');
      const mine = added.find((n) => resolveAuthor(n, state.profiles, state.session).isMine) || added[0] || null;
      clearDraftFor({ ...state, mode: 'new' });
      commit({ busy: null, notes: fresh.data, mode: mine ? 'read' : 'idle', selectedId: mine ? mine.id : null, draft: '', original: '', query: '', notice: { kind: 'saved', text: 'Nota guardada.' } });
      return { ok: true, id: mine?.id ?? null, partial: !!res.partial };
    }
    const id = state.selectedId;
    const res = await service.update(id, content);
    if (!res.ok) { commit({ busy: null, formError: { kind: res.error?.kind || 'unknown', message: friendlyError(res.error, 'edit') } }); return res; }
    clearDraftFor();
    const notes = state.notes.map((n) => (sameId(n.id, id) ? { ...n, ...res.data } : n));
    commit({ busy: null, notes, mode: 'read', draft: '', original: '', notice: { kind: 'saved', text: 'Cambios guardados.' } });
    return { ok: true, id };
  }

  /** Elimina la nota abierta, tras la confirmación propia. { ok, cancelled? }. */
  async function removeSelected() {
    const note = selectedNote(state);
    if (!note || state.busy || !canWrite()) return { ok: false };
    const author = authorOf(state, note);
    const sure = await confirmDelete({ note, author, notebook: categoryOf(note) });
    if (!sure) return { ok: false, cancelled: true };
    commit({ busy: 'deleting', formError: null });
    const res = await service.remove(note.id);
    if (!res.ok) {
      commit({ busy: null, formError: { kind: res.error?.kind || 'unknown', message: friendlyError(res.error, 'delete') } });
      return res;
    }
    commit({ busy: null, notes: state.notes.filter((n) => !sameId(n.id, note.id)), selectedId: null, mode: 'idle', draft: '', original: '', notice: { kind: 'deleted', text: 'Nota eliminada.' } });
    return { ok: true, id: note.id };
  }

  /* ── Eventos externos ───────────────────────────────────────────────────────────────────── */
  function setOnline(online) { commit({ online: !!online }); }
  function clearNotice() { if (state.notice) commit({ notice: null }); }
  function clearFormError() { if (state.formError) commit({ formError: null }); }
  /** Un nombre de perfil cambió (evento `profile:name-updated`): se refleja en memoria sin releer nada. */
  function rememberProfile({ userId, id, email, displayName, display_name } = {}) {
    const name = String(displayName || display_name || '').trim();
    const uid = String(userId || id || '').trim();
    const mail = String(email || '').trim().toLowerCase();
    if (!name || (!uid && !mail)) return;
    const profiles = { byId: { ...state.profiles.byId }, byEmail: { ...state.profiles.byEmail } };
    if (uid) profiles.byId[uid] = name;
    if (mail) profiles.byEmail[mail] = name;
    commit({ profiles });
  }
  /** La sesión cambió (inicio o cierre): se relee todo si es otra persona. */
  async function sessionChanged(session) {
    const authed = !!session;
    const userId = session?.user?.id || null;
    if (authed === state.session.authed && (userId || null) === (state.session.userId || null)) return;
    await load();
  }
  /** Guarda el borrador en curso como respaldo (si hay cambios) o borra el respaldo (si no). Se llama cuando algo cierra Cuadernos sin avisar. */
  function stashDraft() {
    const k = draftKey();
    if (!k || !drafts) return;
    if (dirty(state)) drafts.write(k, state.draft); else drafts.clear(k);
  }
  /** Vuelve a un punto del historial (botón atrás/adelante del navegador): sin preguntar (quien llama ya lo hizo). */
  function restore({ notebook = null, noteId = null } = {}) {
    const note = noteId != null ? state.notes.find((n) => sameId(n.id, noteId)) : null;
    const here = notebook && isNotebookId(notebook) ? notebook : null;
    commit({ draft: '', original: '', formError: null, notebook: here, query: here === state.notebook ? state.query : '', selectedId: here && note ? note.id : null, mode: here && note ? 'read' : 'idle' });
  }
  /** Libreta recordada de la última vez (para abrir en pantalla de dos paneles). */
  function lastNotebook() { const v = pref(PREF_KEYS.last); return isNotebookId(v) ? v : DEFAULT_NOTEBOOK; }

  return {
    getState: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    destroy() { destroyed = true; listeners.clear(); loadToken += 1; },
    init, load, selectNotebook, goBooks, openNote, closeNote, back, setQuery, setSort,
    startNew, startEdit, setDraft, cancel, cancelEditing, save, removeSelected,
    stashDraft, restore, setOnline, clearNotice, clearFormError, rememberProfile, sessionChanged, lastNotebook, leaveOk,
    NOTEBOOK_IDS,
  };
}
