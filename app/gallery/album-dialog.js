// Diálogo pequeño de «Nuevo álbum» / «Renombrar álbum» (nombre + descripción opcional). Mismo patrón y estilo que el editor aprobado
// (form-dialog.js / form.css): <dialog> nativo, foco atrapado, Esc, y en móvil una hoja inferior. Lo escrito se conserva si algo falla.
// Todo pasa por `store` (createAlbum / updateAlbum); las reglas de nombre son las de memory-names.js, las mismas del editor del recuerdo.
import { h } from '../utils/dom.js';
import { createDialog, actionButton, dialogHeader, nextId, setButtonLabel, icon } from './form-dialog.js';
import { fieldShell } from './form-fields.js';
import { galleryStyles } from './styles.js';
import { store } from './store.js';
import { ensureAuthed } from './auth-ui.js';
import { ALBUM_NAME_MAX, ALBUM_DESCRIPTION_MAX, checkAlbumForm, failureFor } from './albums-core.js';

/**
 * @param {{ mode?: 'create'|'rename', album?: object|null }} o   album = el álbum que se renombra (de store.albums())
 * @returns {Promise<null | { album: object, unchanged?: boolean } | { open: string }>}
 *   null = cancelado · { album } = guardado · { open: id } = la persona eligió abrir el álbum que ya existía con ese nombre
 */
export async function openAlbumDialog({ mode = 'create', album = null } = {}) {
  await galleryStyles().catch(() => {});
  const renaming = mode === 'rename' && !!album;
  return new Promise((resolve) => {
    const uid = nextId('ga-album');
    const titleId = `${uid}-title`;
    let settled = false;
    let busy = false;
    let failed = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
      dlg.close();
    };

    const dlg = createDialog({
      cls: 'gf-dialog--album',
      labelledBy: titleId,
      onRequestClose: () => { if (!busy) finish(null); },
      onClosed: () => { if (!settled) { settled = true; resolve(null); } },
    });

    const { head } = dialogHeader({
      titleId,
      title: renaming ? 'Renombrar álbum' : 'Nuevo álbum',
      subtitleId: `${uid}-sub`,
      subtitle: renaming ? 'Los recuerdos conservan su propio nombre.' : 'Una carpeta para reunir recuerdos que ya tienes.',
      onClose: () => { if (!busy) finish(null); },
      closeLabel: 'Cerrar',
    });

    /* Campos */
    const nameShell = fieldShell(`${uid}-name`, 'Nombre del álbum');
    const nameInput = nameShell.attach(h('input', {
      id: `${uid}-name`, class: 'gf-input', type: 'text', maxlength: ALBUM_NAME_MAX, autocomplete: 'off', autocapitalize: 'sentences',
      enterkeyhint: 'next', placeholder: 'Ej.: Saliditas', value: renaming ? album.name : '', spellcheck: 'true',
    }));
    const descShell = fieldShell(`${uid}-desc`, 'Descripción (opcional)');
    const descInput = descShell.attach(h('textarea', {
      id: `${uid}-desc`, class: 'gf-input gf-textarea ga-desc', rows: 3, maxlength: ALBUM_DESCRIPTION_MAX,
      placeholder: 'Una frase para recordar de qué trata', spellcheck: 'true',
    }));
    descInput.value = renaming ? (album.description || '') : '';

    const openBtn = h('button', { class: 'gv-linkbtn ga-openexisting', type: 'button', hidden: true }, 'Abrir ese álbum');
    nameShell.root.append(openBtn);
    let duplicateId = null;
    const showNameError = (message, dupId = null) => {
      nameShell.setError(message);
      duplicateId = dupId;
      openBtn.hidden = !(dupId != null && message);
    };
    const paintCounter = () => {
      const n = descInput.value.length;
      descShell.setHelp(n > ALBUM_DESCRIPTION_MAX - 120 ? `${n}/${ALBUM_DESCRIPTION_MAX}` : '');
    };

    /* Aviso general (red, sesión) */
    const banner = h('div', { class: 'gf-banner ga-banner', 'data-kind': 'error', role: 'alert', hidden: true },
      h('span', { class: 'gf-banner__icon', 'aria-hidden': 'true' }, icon('alertCircle')),
      h('div', { class: 'gf-banner__copy' }, h('strong', { class: 'gf-banner__title' }, 'No se guardó'), h('span', { class: 'gf-banner__text' })));
    const setBanner = (text) => { banner.hidden = !text; banner.querySelector('.gf-banner__text').textContent = text || ''; };

    /* Pie */
    const cancelBtn = actionButton({ label: 'Cancelar', kind: 'secondary', onClick: () => { if (!busy) finish(null); } });
    const saveBtn = actionButton({ label: renaming ? 'Guardar' : 'Crear álbum', kind: 'primary', type: 'submit' });
    const foot = h('footer', { class: 'gf-foot' }, cancelBtn, saveBtn);

    const setBusy = (on) => {
      busy = on;
      for (const el of [nameInput, descInput, cancelBtn, saveBtn]) el.disabled = on;
      saveBtn.setAttribute('aria-busy', String(on));
      setButtonLabel(saveBtn, on ? (renaming ? 'Guardando…' : 'Creando…') : failed ? 'Intentar nuevamente' : (renaming ? 'Guardar' : 'Crear álbum'));
    };

    /* Validación en línea: el duplicado se avisa al escribir; «vacío» solo al guardar. */
    const liveCheck = () => {
      failed = false; setBanner('');
      if (!busy) setButtonLabel(saveBtn, renaming ? 'Guardar' : 'Crear álbum');
      const r = checkAlbumForm({ name: nameInput.value, description: descInput.value, albums: store.albums(), exceptId: renaming ? album.id : undefined });
      if (r.duplicate) showNameError(r.errors.name, r.duplicateId);
      else if (r.errors.name && nameInput.value.trim()) showNameError(r.errors.name);
      else showNameError('');
      descShell.setError(r.errors.description || '');
      paintCounter();
    };
    nameInput.addEventListener('input', liveCheck);
    descInput.addEventListener('input', liveCheck);
    openBtn.addEventListener('click', () => { if (duplicateId != null) finish({ open: String(duplicateId) }); });

    async function submit() {
      if (busy) return;
      const r = checkAlbumForm({ name: nameInput.value, description: descInput.value, albums: store.albums(), exceptId: renaming ? album.id : undefined });
      showNameError(r.errors.name || '', r.duplicate ? r.duplicateId : null);
      descShell.setError(r.errors.description || '');
      if (!r.ok) { (r.errors.name ? nameInput : descInput).focus({ preventScroll: true }); return; }
      let patch = null;
      if (renaming) {
        patch = {};
        if (r.name !== album.name) patch.name = r.name;
        if ((r.description ?? null) !== (album.description ?? null)) patch.description = r.description;
        if (!Object.keys(patch).length) { finish({ album, unchanged: true }); return; }
      }
      setBusy(true);
      setBanner('');
      let res;
      try {
        res = renaming ? await store.updateAlbum(album.id, patch) : await store.createAlbum({ name: r.name, description: r.description });
      } catch (e) {
        res = { ok: false, code: 'network', error: 'No pudimos guardar el álbum. Revisa tu conexión e inténtalo de nuevo.' };
      }
      if (res?.ok) { setBusy(false); finish({ album: res.album, unchanged: !!res.unchanged }); return; }
      const f = failureFor(res);
      failed = f.kind === 'retry' || f.kind === 'auth';
      if (f.target === 'name') showNameError(f.message, f.kind === 'duplicate' ? f.duplicateId : null);
      else if (f.target === 'description') descShell.setError(f.message);
      else setBanner(f.message);
      setBusy(false);
      if (f.kind === 'auth') {                       // la sesión terminó: se inicia de nuevo y se reintenta sin perder lo escrito
        setButtonLabel(saveBtn, 'Iniciar sesión y guardar');
        failed = true;
      }
      (f.target === 'description' ? descInput : f.target === 'name' ? nameInput : saveBtn).focus({ preventScroll: true });
    }

    const form = h('form', { class: 'gf-form', novalidate: true },
      banner,
      h('div', { class: 'gf-body' }, h('div', { class: 'gf-fields' }, nameShell.root, descShell.root)),
      foot);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      if (failed && saveBtn.textContent.includes('Iniciar sesión')) {
        if (!(await ensureAuthed())) return;
      }
      submit();
    });

    dlg.dialog.append(h('div', { class: 'ga-sheet' }, head, form));
    dlg.open();
    paintCounter();
    nameInput.focus({ preventScroll: true });
    if (renaming) nameInput.select();
  });
}
