// Diálogo nativo de sesión (reemplaza al modal antiguo #upload-auth-modal). Solo interfaz: la autenticación real vive en
// store.js (signIn / signOut / saveDisplayName). Nunca se escribe en consola ni se conserva la contraseña.
import { h, announce } from '../utils/dom.js';
import { store } from './store.js';
import { galleryStyles } from './styles.js';
import { createDialog, actionButton, setButtonLabel, dialogHeader, icon, nextId } from './form-dialog.js';

let current = null; // { handle, dialog } mientras haya un diálogo abierto

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Traduce los errores de la autenticación a frases claras (sin culpar y sin mostrar texto técnico). */
function friendlyError(error) {
  const text = String((error && error.message) || error || '');
  if (/invalid.*(login|credential)|credenciales/i.test(text)) return 'El correo o la contraseña no coinciden. Revísalos e inténtalo de nuevo.';
  if (/network|fetch|conexi|offline|timeout/i.test(text)) return 'No pudimos conectarnos. Revisa tu internet e inténtalo otra vez.';
  if (/rate|too many|429|demasiad/i.test(text)) return 'Hubo demasiados intentos. Espera un momento y vuelve a probar.';
  return 'No se pudo iniciar sesión. Inténtalo de nuevo en un momento.';
}

/**
 * Abre el diálogo de sesión / cuenta. Si ya hay uno abierto, devuelve el mismo.
 * @returns {{ close: () => void, closed: Promise<void> }}
 */
export function openAuthDialog() {
  if (current) return current.handle;

  let resolveClosed;
  const closed = new Promise((r) => { resolveClosed = r; });
  let earlyClose = false;
  let offStore = () => {};

  const titleId = nextId('gf-auth-title');
  const subId = nextId('gf-auth-sub');
  const dlg = createDialog({
    cls: 'gf-dialog--auth',
    labelledBy: titleId,
    describedBy: subId,
    backdropCloses: true,
    onClosed: () => { offStore(); current = null; resolveClosed(); },
  });
  const handle = { close: () => { earlyClose = true; dlg.close(); }, closed };
  current = { handle, dialog: dlg };

  // La vista que se muestra depende de la sesión: acceso (sin sesión), nombre (con sesión pero sin nombre) o cuenta.
  let view = null;           // 'login' | 'name' | 'account'
  let editingName = false;
  let flash = '';            // mensaje breve tras una acción (p. ej. «Sesión cerrada»)
  let emailDraft = '';
  let busy = false;

  const shell = h('div', { class: 'gf-auth' });
  dlg.dialog.append(shell);

  const session = () => store.getState().session || { authed: false };
  const wantedView = () => {
    const s = session();
    if (!s.authed) return 'login';
    if (editingName || !s.displayName) return 'name';
    return 'account';
  };

  function render() {
    const next = wantedView();
    // Conserva lo escrito mientras la vista no cambia.
    if (view === 'login') { const e = shell.querySelector('input[type="email"]'); if (e) emailDraft = e.value; }
    view = next;
    shell.replaceChildren();
    if (view === 'login') renderLogin();
    else if (view === 'name') renderName();
    else renderAccount();
  }

  function frame({ title, subtitle, body, foot }) {
    const { head } = dialogHeader({ titleId, title, subtitleId: subId, subtitle, onClose: () => dlg.close() });
    shell.append(head, h('div', { class: 'gf-auth__body' }, body), h('footer', { class: 'gf-foot gf-foot--auth' }, foot));
  }

  function textField({ id, label, type = 'text', autocomplete, value = '', inputmode = null, trailing = null }) {
    const input = h('input', { id, class: 'gf-input', type, autocomplete, value, inputmode, spellcheck: 'false', autocapitalize: 'none', 'aria-describedby': `${id}-err` });
    const err = h('p', { class: 'gf-error', id: `${id}-err`, role: 'alert', hidden: true });
    const wrap = h('div', { class: trailing ? 'gf-input-wrap gf-input-wrap--action' : 'gf-input-wrap' }, input, trailing);
    return { input, err, root: h('div', { class: 'gf-field' }, h('label', { class: 'gf-label', for: id }, label), wrap, err) };
  }
  const showErr = (f, msg) => {
    f.err.textContent = msg || '';
    f.err.hidden = !msg;
    if (msg) f.input.setAttribute('aria-invalid', 'true'); else f.input.removeAttribute('aria-invalid');
  };

  /* ── Iniciar sesión ── */
  function renderLogin() {
    const idBase = nextId('gf-auth-f');
    const toggle = h('button', { type: 'button', class: 'gf-input__action', 'aria-pressed': 'false', 'aria-label': 'Mostrar contraseña' }, 'Mostrar');
    const email = textField({ id: `${idBase}-mail`, label: 'Correo', type: 'email', autocomplete: 'username', value: emailDraft, inputmode: 'email' });
    const pass = textField({ id: `${idBase}-pass`, label: 'Contraseña', type: 'password', autocomplete: 'current-password', trailing: toggle });
    const status = h('p', { class: 'gf-form-msg', role: 'status' }, flash);
    flash = '';
    const formErr = h('p', { class: 'gf-banner gf-banner--error', role: 'alert', hidden: true });

    toggle.addEventListener('click', () => {
      const show = pass.input.type === 'password';
      pass.input.type = show ? 'text' : 'password';
      toggle.textContent = show ? 'Ocultar' : 'Mostrar';
      toggle.setAttribute('aria-pressed', String(show));
      toggle.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
    });

    const submit = actionButton({ label: 'Entrar', iconName: 'logIn', kind: 'primary', type: 'submit' });
    const later = actionButton({ label: 'Ahora no', kind: 'secondary', onClick: () => dlg.close() });

    const form = h('form', { class: 'gf-auth__form', novalidate: true }, formErr, email.root, pass.root, status);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      showErr(email, ''); showErr(pass, ''); formErr.hidden = true;
      const mail = email.input.value.trim();
      const secret = pass.input.value;
      let bad = null;
      if (!mail) { showErr(email, 'Escribe tu correo.'); bad = email; }
      else if (!EMAIL_RE.test(mail)) { showErr(email, 'Ese correo no parece válido.'); bad = email; }
      if (!secret) { showErr(pass, 'Escribe tu contraseña.'); bad ||= pass; }
      if (bad) { bad.input.focus(); return; }

      busy = true;
      submit.disabled = true;
      setButtonLabel(submit, 'Entrando…');
      let res;
      try { res = await store.signIn(mail, secret); } catch { res = { ok: false, error: 'network' }; }
      busy = false;
      if (!res || !res.ok) {
        submit.disabled = false;
        setButtonLabel(submit, 'Entrar');
        formErr.textContent = friendlyError(res?.error);
        formErr.hidden = false;
        pass.input.focus();
        return;
      }
      pass.input.value = '';
      emailDraft = '';
      announce('Sesión iniciada');
      // Con nombre ya guardado se cierra solo; si falta, se pide en el paso siguiente.
      if (session().displayName) dlg.close(); else render();
    });

    frame({
      title: 'Iniciar sesión',
      subtitle: 'Para guardar y editar nuestros recuerdos.',
      body: form,
      foot: [later, submit],
    });
    // El botón de enviar vive en el pie: se asocia al formulario por su atributo form.
    form.id = `${idBase}-form`;
    submit.setAttribute('form', form.id);
  }

  /* ── Nombre visible ── */
  function renderName() {
    const idBase = nextId('gf-auth-n');
    const s = session();
    const name = textField({ id: `${idBase}-name`, label: 'Nombre con el que quieres aparecer', autocomplete: 'nickname', value: s.displayName || '' });
    const formErr = h('p', { class: 'gf-banner gf-banner--error', role: 'alert', hidden: true });
    const save = actionButton({ label: 'Guardar nombre', iconName: 'check', kind: 'primary', type: 'submit' });
    const skip = actionButton({ label: s.displayName ? 'Cancelar' : 'Más tarde', kind: 'secondary', onClick: () => { if (s.displayName) { editingName = false; render(); } else dlg.close(); } });
    const form = h('form', { class: 'gf-auth__form', novalidate: true, id: `${idBase}-form` }, formErr, name.root);
    save.setAttribute('form', form.id);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      showErr(name, ''); formErr.hidden = true;
      const value = name.input.value.trim();
      if (!value) { showErr(name, 'Escribe tu nombre.'); name.input.focus(); return; }
      busy = true; save.disabled = true; setButtonLabel(save, 'Guardando…');
      let res;
      try { res = await store.saveDisplayName(value); } catch { res = { ok: false }; }
      busy = false;
      if (!res || !res.ok) {
        save.disabled = false; setButtonLabel(save, 'Guardar nombre');
        formErr.textContent = 'No se pudo guardar el nombre. Inténtalo de nuevo.';
        formErr.hidden = false;
        return;
      }
      editingName = false;
      flash = 'Nombre guardado.';
      announce('Nombre guardado');
      render();
    });
    frame({
      title: s.displayName ? 'Tu nombre' : 'Un último detalle',
      subtitle: s.displayName ? 'Así aparecerás en los recuerdos que guardes.' : 'Pon el nombre con el que quieres aparecer en nuestros recuerdos.',
      body: form,
      foot: [skip, save],
    });
  }

  /* ── Cuenta ── */
  function renderAccount() {
    const s = session();
    const out = actionButton({ label: 'Cerrar sesión', iconName: 'logIn', kind: 'secondary', onClick: async () => {
      if (busy) return;
      busy = true; out.disabled = true;
      try { await store.signOut(); } catch { /* el estado de sesión manda */ }
      busy = false;
      flash = 'Sesión cerrada.';
      announce('Sesión cerrada');
      render();
    } });
    const done = actionButton({ label: 'Listo', kind: 'primary', onClick: () => dlg.close() });
    const rename = h('button', { type: 'button', class: 'zg-link', onClick: () => { editingName = true; render(); } }, 'Cambiar nombre');
    const body = h('div', { class: 'gf-account' },
      h('div', { class: 'gf-account__badge', 'aria-hidden': 'true' }, icon('heart')),
      h('div', { class: 'gf-account__text' },
        h('p', { class: 'gf-account__name' }, s.displayName || 'Sesión iniciada'),
        s.email ? h('p', { class: 'gf-account__mail' }, s.email) : null),
      rename,
      flash ? h('p', { class: 'gf-form-msg', role: 'status' }, flash) : null);
    flash = '';
    frame({ title: 'Tu sesión', subtitle: 'Puedes guardar y editar recuerdos.', body, foot: [out, done] });
  }

  render();
  offStore = store.subscribe((_state, changed) => {
    if (!current || (changed && !changed.has('session'))) return;
    if (busy) return; // la propia acción actualizará la vista
    if (wantedView() !== view) render();
  }) || (() => {});

  galleryStyles().catch(() => {}).then(() => {
    if (earlyClose || !current || current.dialog !== dlg) return;
    dlg.open();
    const first = dlg.dialog.querySelector('input, .zg-btn');
    first?.focus({ preventScroll: true });
  });
  return handle;
}

/** true si ya hay sesión o si se inicia en el diálogo; false si se cierra sin iniciar. */
export async function ensureAuthed() {
  if (store.getState().session?.authed) return true;
  const handle = openAuthDialog();
  await handle.closed;
  return !!store.getState().session?.authed;
}
