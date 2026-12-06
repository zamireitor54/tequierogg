// Formularios de un recuerdo (Recuerdos 2.0).
//   openMemoryForm({ mode: 'create' })        → «Guardar un recuerdo»: fotos, nombre, lugar, fecha, ubicación y mensaje (diálogo)
//   openMemoryForm({ mode: 'edit', item })    → «Editar recuerdo»: diálogo que ALOJA el editor (createMemoryEditor)
//   createMemoryEditor({ item, ... })         → el editor en sí (sin diálogo): lo usan el diálogo de edición y el panel del visor
// Resuelve { saved: Item[] } al cerrarse con algo guardado, o null si se cancela. El guardado de fotos lo hace upload-service (por foto,
// con reintento solo de las incompletas); la edición, store.updatePhoto (solo el parche de lo que cambió: nunca autor, fecha de subida,
// id ni archivo). Nada se escribe sin sesión. Las piezas comunes (campos, combobox, parche) viven en form-fields.js.
import { h, announce } from '../utils/dom.js';
import { store as realStore } from './store.js';
import { galleryStyles } from './styles.js';
import { ensureAuthed as realEnsureAuthed } from './auth-ui.js';
import { confirmDialog } from './confirm.js';
import { pickLocation } from './map-picker.js';
import { createDialog, actionButton, setButtonLabel, setButtonIcon, dialogHeader, icon, nextId } from './form-dialog.js';
import {
  norm, collapse, plural, todayISO, albumIndex, findAlbum, locationOf, coordsOf, sameLoc,
  editValues, editPatch, fieldShell, makeCombo, nameOf, createAlbumField, createPlaceField, PENDING_ALBUM,
} from './form-fields.js';
import { validateTitle, TITLE_MAX } from './memory-names.js';
import { authorLine, uploadedAt, NO_UPLOAD_DATE_TEXT } from './authorship.js';

const MAX_FILES = 40;           // tope por tanda: evita agotar la memoria del móvil al preparar y subir
const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,.jpg,.jpeg,.png,.webp';
const fileKey = (f) => `${f.name}|${f.size}|${f.lastModified}`;

let active = null;

/* ── Servicios (carga diferida; el formulario los usa solo al abrirse) ─────────────────────────── */
let servicesPromise = null;
function loadServices() {
  servicesPromise ||= Promise.all([
    import('./image-service.js').catch(() => null),
    import('./upload-service.js').catch(() => null),
    import('./location-service.js').catch(() => null),
  ]).then(([image, upload, location]) => ({ image, upload, location }));
  return servicesPromise;
}

function buildDeps(over, svc) {
  const o = over || {};
  const image = svc.image || {};
  return {
    store: o.store || realStore,
    ensureAuthed: o.ensureAuthed || realEnsureAuthed,
    confirm: o.confirm || confirmDialog,
    pickLocation: o.pickLocation || pickLocation,
    createUpload: o.createUpload || svc.upload?.createUpload || null,
    checkImageSupport: o.checkImageSupport || image.checkImageSupport || null,
    isSupportedImage: o.isSupportedImage || image.isSupportedImage || ((f) => /^image\/(jpe?g|png|webp|heic|heif)$/i.test(f?.type || '')),
    imageKind: o.imageKind || image.imageKind || (() => null),
    readExifDate: o.readExifDate || image.readExifDate || (async () => null),
    thumbSource: o.thumbSource || image.thumbSource || null,
    placeOptions: o.placeOptions || svc.location?.placeOptions || null,
    storedLocation: o.storedLocation || svc.location?.storedLocation || null,
  };
}

/** 'YYYY-MM-DD' → «13 jul 2026» (siempre como fecha local, nunca con new Date('YYYY-MM-DD')). */
function fmtDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }).replace(/\./g, '');
}

/* ── Textos de estado de cada fotografía ───────────────────────────────────────────────────────── */
const STATUS_TEXT = {
  pending: 'En espera', preparing: 'Preparando', converting: 'Convirtiendo formato', optimizing: 'Optimizando',
  uploading: 'Subiendo', uploaded: 'Guardando información', inserting: 'Guardando información', done: 'Completado', failed: 'No se guardó',
};
const BUSY_STATES = new Set(['preparing', 'converting', 'optimizing', 'uploading', 'uploaded', 'inserting']);

/* ── Punto de entrada del diálogo ──────────────────────────────────────────────────────────────── */
/**
 * @param {{ mode?: 'create'|'edit', item?: object, defaults?: object, deps?: object }} [opts]  deps: solo pruebas
 * @returns {Promise<{ saved: object[] }|null>}
 */
export function openMemoryForm(opts = {}) {
  if (active) return active; // un solo formulario a la vez
  active = run(opts).finally(() => { active = null; });
  return active;
}

async function run({ mode = 'create', item = null, defaults = {}, deps: over = null } = {}) {
  const isEdit = mode === 'edit';
  if (isEdit && !item) return null;
  const [svc] = await Promise.all([loadServices(), galleryStyles().catch(() => {})]);
  const deps = buildDeps(over, svc);
  // Escribir exige sesión: se pide aquí y se vuelve a comprobar al guardar (el servicio también lo rechaza).
  if (!deps.store.getState().session?.authed) {
    if (!(await deps.ensureAuthed())) return null;
  }
  // Las sugerencias de álbum y lugar salen de los recuerdos ya cargados: si aún no están, se espera un momento (sin bloquear).
  if (!(deps.store.getState().items || []).length && typeof deps.store.init === 'function') {
    await Promise.race([Promise.resolve(deps.store.init()).catch(() => {}), new Promise((r) => setTimeout(r, 2500))]);
  }
  // v2: la lista de álbumes se pide UNA vez al abrir el formulario (cacheada; en legacy no hay ninguna petición). Sin bloquear: si tarda, se abre igual.
  if (independentAlbums(deps.store) && typeof deps.store.ensureAlbums === 'function') {
    await Promise.race([Promise.resolve().then(() => deps.store.ensureAlbums()).catch(() => {}), new Promise((r) => setTimeout(r, 2500))]);
  }
  return new Promise((resolve) => (isEdit ? buildEditDialog({ item, deps, resolve }) : buildCreateForm({ defaults: defaults || {}, deps, resolve })));
}

/* ══════════════════════════════════════════════════════════════════════════════════════════════════
   EDITOR DE UN RECUERDO — un solo motor para el diálogo de edición y para el panel del visor
   ══════════════════════════════════════════════════════════════════════════════════════════════════ */

let locationSvc = null;
let locationLoading = null;
/** Sugerencias de lugar ordenadas por uso: se piden una sola vez; mientras no lleguen se usan los lugares de los recuerdos. */
function warmLocationService() {
  locationLoading ||= import('./location-service.js').then((m) => { locationSvc = m; return m; }).catch(() => null);
  return locationLoading;
}

function buildEditorDeps(over) {
  const o = over || {};
  return {
    store: o.store || realStore,
    ensureAuthed: o.ensureAuthed || realEnsureAuthed,
    confirm: o.confirm || confirmDialog,
    pickLocation: o.pickLocation || pickLocation,
    placeOptions: o.placeOptions || ((items, opts) => locationSvc?.placeOptions?.(items, opts)),
    storedLocation: o.storedLocation || ((id) => locationSvc?.storedLocation?.(id)),
  };
}

/** Únicos campos que una edición puede escribir (autor, fecha de subida, id y archivo no están: ni en pantalla ni en el parche). */
const EDITABLE_PATCH = new Set(['title', 'album_id', 'place', 'date', 'caption', 'map_location', 'map_lat', 'map_lng']);
const onlyEditable = (patch) => Object.fromEntries(Object.entries(patch || {}).filter(([k]) => EDITABLE_PATCH.has(k)));
// Fallos del almacén cuyo texto ya es una frase clara en español (los demás se cuentan como «revisa tu conexión»).
const CLEAR_ERROR_CODES = new Set(['auth_required', 'invalid_date', 'invalid_title', 'not_found', 'not_updated', 'albums_unavailable']);
const independentAlbums = (store) => { try { return store?.capabilities?.().independentAlbums === true; } catch { return false; } };

/**
 * Editor de un recuerdo: los campos (nombre, fecha, lugar, mensaje, ubicación) y su pie (Cancelar | Guardar cambios), sin diálogo.
 * Quien lo aloja coloca `body` en su zona con scroll y `footer` fuera de ella (siempre a la vista), y llama a `destroy()` al salir.
 *
 * @param {object} o
 * @param {object} o.item                         recuerdo del almacén (se edita una copia de sus valores; el original no se muta)
 * @param {(dirty: boolean) => void} [o.onDirtyChange]  cambió «hay cambios sin guardar»
 * @param {(item: object, info: { saved: object[], partial: boolean, incomplete: boolean }) => void} [o.onSaved]  guardado: item = lo que devolvió store.updatePhoto
 *        (info.saved incluye también las otras fotos si se renombró el álbum; incomplete = alguna del álbum no se actualizó y se cerró igual)
 * @param {() => void} [o.onCancel]               se canceló (valores restaurados) o no había nada que guardar
 * @param {(busy: boolean) => void} [o.onBusyChange]    empieza/termina un guardado
 * @param {boolean} [o.showHeading=false]         cabecera interna «Editando nuestro recuerdo» (el visor ya pone la suya)
 * @param {boolean} [o.confirmCancel=false]       «Cancelar» con cambios pregunta antes (lo usa el diálogo; el panel restaura sin preguntar)
 * @param {object} [o.deps]                       solo pruebas (store, ensureAuthed, confirm, pickLocation, placeOptions, storedLocation)
 * @returns {{ body: HTMLElement, footer: HTMLElement, isDirty(): boolean, isBusy(): boolean, save(): Promise<object>, cancel(): void,
 *   focusFirst(o?: { force?: boolean }): void, requestClose(): Promise<boolean>, closePopups(): boolean, destroy(): void,
 *   readonly saved: object[], readonly item: object }}
 */
export function createMemoryEditor({
  item, onDirtyChange = null, onSaved = null, onCancel = null, onBusyChange = null, deps: over = null, showHeading = false, confirmCancel = false,
} = {}) {
  if (!item || item.id === undefined || item.id === null) throw new TypeError('createMemoryEditor necesita el recuerdo a editar (item con id).');
  const deps = buildEditorDeps(over);
  if (!over?.placeOptions) warmLocationService();
  const { store } = deps;

  const ac = new AbortController();           // todas las escuchas del editor cuelgan de esta señal: destroy() las retira de una vez
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal: ac.signal });
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };
  const combos = [];
  let destroyed = false;
  let cur = item;                             // el recuerdo tal como está ahora (cambia al guardar)
  let phase = 'edit';                         // 'edit' | 'saving' | 'failed' (faltan fotos del álbum por renombrar) | 'done'
  let busy = false;                           // un guardado en curso (sin dobles envíos)
  let asking = false;                         // hay una confirmación abierta
  let stopped = false;                        // se pidió detener el renombrado del álbum
  let lastDirty = false;
  let saved = [];
  let pending = [];                           // fotos del álbum que faltan por renombrar
  let renameTarget = '';
  let renameTotal = 0;
  let pickerOpen = false;

  const safe = (fn, ...args) => { try { fn?.(...args); } catch (e) { console.warn('Error en un aviso del editor', e?.message); } };
  const itemsNow = () => store.getState().items || [];

  /* ── Modo: v2 (nombre y álbum independientes) o legacy (el nombre ES el álbum, como siempre) ── */
  const indep = independentAlbums(store);

  /* ── Datos perezosos (montaje barato: nada se calcula hasta que hace falta) ── */
  let albumsMemo = null;
  const albums = () => (albumsMemo ||= albumIndex(itemsNow()));   // solo legacy: los nombres de álbum que ya existen
  let othersMemo = null;
  const others = () => (othersMemo ||= (!indep && orig.title
    ? itemsNow().filter((it) => String(it?.id) !== String(cur.id) && norm(it?.album) === norm(orig.title)) // mismo criterio que la vista de álbumes
    : []));

  /* ── Ubicación (se arma antes que el lugar: «Usar la ubicación de…» necesita saber si ya hay una) ── */
  const initLoc = locationOf(item, deps);
  let origLoc = initLoc ? { ...initLoc } : null;
  const st = { location: initLoc ? { ...initLoc } : null };

  /* ── Campos ── */
  const ids = { title: nextId('gf-ed-title'), loc: nextId('gf-ed-loc'), note: nextId('gf-ed-note') };
  const titleText = indep ? nameOf(store, item) : collapse(nameOf(store, item)); // legacy: el nombre ES el álbum (se muestra con espacios simples, como siempre)

  // Nombre del recuerdo. v2: texto libre e independiente del álbum. Legacy: sigue siendo el álbum (lista de los que ya existen,
  // que ya NO se abre sola al enfocar: solo con la flecha, al escribir o con ↓).
  let nameField;
  let nameInput;
  if (indep) {
    const nameId = nextId('gf-name');
    nameField = fieldShell(nameId, 'Nombre del recuerdo');
    nameInput = nameField.attach(h('input', {
      id: nameId, class: 'gf-input', type: 'text', placeholder: 'Un día bonito contigo…', value: titleText, autocomplete: 'off',
      maxlength: String(Math.max(TITLE_MAX, titleText.length)), enterkeyhint: 'next',
    }));
    on(nameInput, 'input', () => { nameField.setError(''); emitDirty(); });
    on(nameInput, 'keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); afterName(); } });
  } else {
    nameField = makeCombo({
      id: nextId('gf-name'), label: 'Nombre del recuerdo', placeholder: 'Un día bonito contigo…', value: titleText,
      options: () => albums().map((a) => ({ value: a.name, hint: plural(a.count, 'foto', 'fotos') })),
      maxlength: Math.max(TITLE_MAX, titleText.length), toggleLabel: 'Ver álbumes que ya existen', enterKeyHint: 'next', openOnFocus: false,
      onChange: () => { nameField.setError(''); paintNameHelp(); paintRenameRow(); emitDirty(); },
      onEnter: () => afterName(),
    }, { registry: combos, signal: ac.signal });
    nameInput = nameField.input;
  }
  const afterName = () => (albumField?.available() ? albumField.focus() : dateInput.focus({ preventScroll: true }));

  // Álbum o carpeta (solo v2): selector compacto + «Crear álbum» en línea. Los álbumes se piden UNA vez al abrir el editor.
  const albumId0 = indep ? (typeof store.albumIdOf === 'function' ? store.albumIdOf(item) : null) : undefined;
  const albumField = indep ? createAlbumField({
    store, id: nextId('gf-album'), initialId: albumId0, saveNote: 'Se creará al guardar los cambios.', signal: ac.signal, registry: combos,
    say: (t) => say(t), onChange: () => emitDirty(), onEnter: () => dateInput.focus({ preventScroll: true }),
  }) : null;
  const albumActive = () => !!albumField && albumField.available();
  function loadAlbums() {
    if (!albumField || typeof store.ensureAlbums !== 'function') return;
    Promise.resolve().then(() => store.ensureAlbums()).catch(() => null).then(() => { if (!destroyed) { albumField.refresh(); emitDirty(); } });
  }

  const dateId = nextId('gf-date');
  const dateShell = fieldShell(dateId, 'Fecha del recuerdo');
  const rawDate = String(item.date ?? '').slice(0, 10);
  const dateInput = dateShell.attach(h('input', { id: dateId, class: 'gf-input gf-input--date', type: 'date', lang: 'es-CO', value: rawDate, max: rawDate > todayISO() ? rawDate : todayISO() }));
  on(dateInput, 'input', () => { dateShell.setError(''); emitDirty(); });
  on(dateInput, 'change', () => { dateShell.setError(''); emitDirty(); });
  on(dateInput, 'keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); placeInput.focus({ preventScroll: true }); } });

  // Lugar: escribir libremente, elegir uno existente o «Crear “…”» (no se guarda nada hasta «Guardar cambios»).
  const placeField = createPlaceField({
    store, id: nextId('gf-place'), value: String(item.place ?? ''), signal: ac.signal, registry: combos,
    onChange: () => emitDirty(), onEnter: () => msgInput.focus({ preventScroll: true }),
    hasLocation: () => !!st.location, onUseLocation: (loc) => useLocation(loc),
  });
  const placeInput = placeField.input;

  const msgId = nextId('gf-msg');
  const msgShell = fieldShell(msgId, 'Mensaje');
  const msgInput = msgShell.attach(h('textarea', { id: msgId, class: 'gf-input gf-textarea', rows: '1', placeholder: 'Escribe algo bonito…', lang: 'es', autocomplete: 'off' }), { append: false });
  msgInput.value = String(item.caption ?? ''); // por propiedad: conserva saltos de línea y emojis tal cual
  // Altura adaptable SIN medir en JS: el contenedor replica el texto en un pseudoelemento invisible y el textarea ocupa su misma celda
  // (crece con el contenido hasta el tope del CSS y luego hace scroll interno; no hay observadores ni saltos del scroll).
  const grow = h('div', { class: 'gf-autogrow' }, msgInput);
  const syncGrow = () => { grow.dataset.replicatedValue = msgInput.value; };
  msgShell.slot.append(grow);
  syncGrow();
  on(msgInput, 'input', () => { syncGrow(); emitDirty(); });
  on(msgInput, 'keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); save(); } }); // Enter = salto de línea; Ctrl/⌘+Enter guarda

  /* Valores originales (los del DOM ya saneados por el navegador: un valor no válido no cuenta como cambio) */
  let orig = editValues({ title: nameInput.value, albumId: albumId0, place: placeInput.value, date: dateInput.value, caption: msgInput.value }, { v2: indep });
  let raw = { title: nameInput.value, date: dateInput.value, caption: msgInput.value };

  /* Legacy: cambiar el nombre también en las otras fotos del álbum */
  const renameChk = h('input', { type: 'checkbox', id: nextId('gf-all'), class: 'gf-check__box' });
  const renameText = h('span', { class: 'gf-check__text' });
  const renameRow = h('label', { class: 'gf-check', for: renameChk.id, hidden: true }, renameChk, renameText);

  function albumValue() {
    const text = collapse(nameInput.value);
    if (text === orig.title) return { value: orig.title, kind: orig.title ? 'same' : 'empty' }; // sin tocar: ni se normaliza la grafía
    if (!text) return { value: '', kind: 'empty' };
    const m = findAlbum(text, albums());
    if (m) return { value: m.name, kind: 'join', count: m.count, exact: m.exact };
    return { value: text, kind: 'new' };
  }

  function paintNameHelp() {
    if (indep) return;
    const a = albumValue();
    let text = '';
    if (a.kind === 'join') {
      if (norm(a.value) !== norm(orig.title)) text = a.exact ? `Se unirá al álbum «${a.value}» (${plural(a.count, 'fotografía', 'fotografías')}).` : `Ya existe «${a.value}»: se guardará con ese nombre (${plural(a.count, 'fotografía', 'fotografías')}).`;
    } else if (a.kind === 'new' && orig.title && others().length) {
      text = `Esta fotografía dejará de pertenecer al álbum «${orig.title}».`;
    }
    nameField.setHelp(text);
  }

  function paintRenameRow() {
    if (indep) { renameRow.hidden = true; return; }
    const a = albumValue();
    const n = a.kind === 'join' || a.kind === 'new' ? others().length : 0;
    const show = n > 0 && a.value !== orig.title;
    if (show) renameText.textContent = `Cambiar el nombre también en ${n === 1 ? 'la otra fotografía' : `las otras ${n} fotografías`} del álbum «${orig.title}»`;
    renameRow.hidden = !show;
    if (!show) renameChk.checked = false;
  }

  /* Ubicación geográfica: fila compacta (punto actual + «Elegir/Cambiar ubicación» + quitar) */
  const locIcon = h('span', { class: 'gf-ed-loc__icon', 'aria-hidden': 'true' }, icon('mapPin'));
  const locTitle = h('strong', { class: 'gf-ed-loc__title' });
  const locSub = h('span', { class: 'gf-ed-loc__sub' });
  const pickLong = h('span', { class: 'gf-ed-loc__long' });
  const pickShort = h('span', { class: 'gf-ed-loc__short', 'aria-hidden': 'true' });
  const locPick = h('button', { type: 'button', class: 'zg-btn zg-btn--secondary gf-btn gf-ed-loc__pick' }, pickLong, pickShort);
  const locClear = h('button', { type: 'button', class: 'gf-ed-loc__clear', 'aria-label': 'Quitar la ubicación' }, icon('x'));
  const locRow = h('div', { class: 'gf-ed-loc', role: 'group', 'aria-labelledby': ids.loc },
    locIcon, h('span', { class: 'gf-ed-loc__text' }, locTitle, locSub), h('div', { class: 'gf-ed-loc__actions' }, locPick, locClear));
  const locNote = h('p', { class: 'gf-help gf-ed-loc__note', id: ids.note, hidden: true });
  locRow.setAttribute('aria-describedby', ids.note);
  const locField = h('div', { class: 'gf-field gf-ed-locfield' }, h('span', { class: 'gf-label', id: ids.loc }, 'Ubicación geográfica'), locRow, locNote);

  function paintLocation() {
    const loc = st.location;
    const c = coordsOf(loc);
    locRow.classList.toggle('is-set', !!loc);
    locClear.hidden = !loc;
    locTitle.textContent = loc ? (loc.label || c || 'Punto en el mapa') : 'Sin ubicación';
    const sub = !loc ? '' : (loc.label && c ? c : (c ? '' : 'Sin punto exacto en el mapa'));
    locSub.textContent = sub;
    locSub.hidden = !sub;
    const label = loc ? 'Cambiar ubicación' : 'Elegir ubicación';
    pickLong.textContent = label;
    pickShort.textContent = loc ? 'Cambiar' : 'Elegir';
    locPick.setAttribute('aria-label', label);
    const changed = !sameLoc(loc, origLoc);
    locNote.textContent = changed ? (loc ? 'La nueva ubicación se guardará con «Guardar cambios».' : 'La ubicación se quitará al guardar los cambios.') : '';
    locNote.hidden = !changed;
    placeField.refresh(); // «Usar la ubicación de…» solo se ofrece mientras el recuerdo no tiene ninguna
  }

  /** «Usar la ubicación de “X”»: el punto del lugar queda PENDIENTE en el formulario (se guarda con «Guardar cambios»). */
  function useLocation(loc) {
    if (phase !== 'edit' || destroyed || st.location) return;
    st.location = { label: String(loc.label || ''), lat: Number(loc.lat), lng: Number(loc.lng) };
    paintLocation();
    emitDirty();
    say(`Se usará la ubicación de «${placeInput.value.trim()}». Se guardará con «Guardar cambios».`);
  }

  async function openPicker() {
    if (phase !== 'edit' || pickerOpen || destroyed) return;
    pickerOpen = true;
    let picked = null;
    try {
      const hasCoords = Number.isFinite(st.location?.lat) && Number.isFinite(st.location?.lng);
      picked = await deps.pickLocation({
        initial: hasCoords ? { label: st.location.label || '', lat: st.location.lat, lng: st.location.lng } : null,
        initialPlace: st.location?.label || placeInput.value.trim(),
      });
    } catch (e) { console.warn('No se pudo abrir el selector de ubicación', e?.message); } finally { pickerOpen = false; }
    if (destroyed || !picked) return; // cancelar conserva lo que había; elegir solo deja el punto PENDIENTE (se guarda con «Guardar cambios»)
    st.location = { label: String(picked.label || ''), lat: Number(picked.lat), lng: Number(picked.lng) };
    paintLocation();
    emitDirty();
    say(`Ubicación elegida: ${st.location.label || coordsOf(st.location)}. Se guardará con «Guardar cambios».`);
  }
  on(locPick, 'click', openPicker);
  on(locClear, 'click', () => {
    if (phase !== 'edit') return;
    st.location = null; paintLocation(); emitDirty(); say('Ubicación quitada. Se quitará al guardar los cambios.');
    locPick.focus({ preventScroll: true });
  });

  /* ── Aviso de estado (guardando, error recuperable, éxito) y región para lectores de pantalla ── */
  const banner = h('div', { class: 'gf-banner', hidden: true, tabindex: '-1' });
  const bannerIcon = h('span', { class: 'gf-banner__icon', 'aria-hidden': 'true' });
  const bannerTitle = h('strong', { class: 'gf-banner__title' });
  const bannerText = h('span', { class: 'gf-banner__text' });
  const bar = h('div', { class: 'gf-bar', role: 'progressbar', 'aria-label': 'Fotografías actualizadas', 'aria-valuemin': '0', hidden: true }, h('span', { class: 'gf-bar__fill' }));
  banner.append(bannerIcon, h('div', { class: 'gf-banner__copy' }, bannerTitle, bannerText, bar));

  function setBanner(kind, titleText, text = '', iconName = null) {
    banner.hidden = !titleText;
    banner.dataset.kind = kind;
    bannerTitle.textContent = titleText || '';
    bannerText.textContent = text;
    bannerText.hidden = !text;
    bannerIcon.replaceChildren(...(iconName ? [icon(iconName)] : []));
    bannerIcon.hidden = !iconName;
    if (kind !== 'progress') bar.hidden = true;
  }

  // Dentro de un diálogo modal la región global (#zg-live) queda inerte: el editor lleva la suya.
  const sr = h('p', { class: 'gf-ed-sr', role: 'status', 'aria-live': 'polite' });
  function say(text) {
    sr.textContent = '';
    later(() => { sr.textContent = text; }, 40);
  }

  /* ── Pie: Cancelar | Guardar cambios ── */
  const cancelBtn = actionButton({ label: 'Cancelar', kind: 'secondary', cls: 'gf-ed-cancel', onClick: () => onCancelClick() });
  const saveBtn = actionButton({ label: 'Guardar cambios', kind: 'primary', cls: 'gf-btn--save gf-ed-save', onClick: () => save() });
  const footer = h('footer', { class: 'gf-editfoot zg-native', 'data-phase': 'edit' }, banner, h('div', { class: 'gf-editfoot__actions' }, cancelBtn, saveBtn));

  function paintFooter() {
    footer.dataset.phase = phase;
    cancelBtn.hidden = phase === 'done';
    cancelBtn.disabled = phase === 'saving' || asking;
    saveBtn.disabled = phase === 'saving' || phase === 'done' || asking;
    if (phase === 'saving') saveBtn.setAttribute('aria-busy', 'true'); else saveBtn.removeAttribute('aria-busy');
    root.setAttribute('aria-busy', String(phase === 'saving'));
    if (phase === 'edit') { setButtonLabel(cancelBtn, 'Cancelar'); setButtonLabel(saveBtn, 'Guardar cambios'); setButtonIcon(saveBtn, null); }
    else if (phase === 'saving') { setButtonLabel(saveBtn, 'Guardando…'); setButtonIcon(saveBtn, null); }
    else if (phase === 'failed') { setButtonLabel(cancelBtn, 'Cerrar'); setButtonLabel(saveBtn, pending.length > 1 ? `Reintentar (${pending.length})` : 'Reintentar'); setButtonIcon(saveBtn, 'rotateCcw'); }
    else { setButtonLabel(saveBtn, 'Listo'); setButtonIcon(saveBtn, 'check'); }
    fieldsEl.disabled = phase !== 'edit';
  }

  function setPhase(next) {
    const was = phase === 'saving';
    phase = next;
    paintFooter();
    emitDirty();
    if (was !== (next === 'saving')) safe(onBusyChange, next === 'saving');
  }

  /* ── Ensamblado ── */
  const heading = showHeading
    ? h('h2', { class: 'gf-editor__title', id: ids.title }, 'Editando ', h('em', { class: 'gf-title__em' }, 'nuestro recuerdo'))
    : null;
  const fieldsEl = h('fieldset', { class: 'gf-fields gf-ed-fields' },
    nameField.root, indep ? albumField.root : renameRow,
    h('div', { class: 'gf-ed-row2' }, dateShell.root, placeField.root),
    msgShell.root, locField);
  // `zg-native`: el reinicio de estilos de la aplicación (botones sin borde, márgenes de párrafos…) vale en cualquier anfitrión, también fuera de un diálogo.
  const root = h('div', { class: 'gf-editor zg-native', role: 'group', tabindex: '-1', 'aria-busy': 'false' }, heading, fieldsEl, sr);
  if (heading) root.setAttribute('aria-labelledby', ids.title); else root.setAttribute('aria-label', 'Editando nuestro recuerdo');

  /* ── Estado «sucio» ── */
  const currentValues = () => ({
    title: indep ? nameInput.value.trim() : albumValue().value,
    ...(albumActive() ? { album_id: albumField.getValue() } : {}),   // sin álbumes disponibles (tabla ausente) no se toca el álbum
    place: placeField.getValue(), date: dateInput.value, caption: msgInput.value.trim(),
  });
  const currentPatch = () => editPatch({ orig, next: currentValues(), origLoc, nextLoc: st.location });

  function isDirty() {
    if (destroyed) return false;
    if (phase === 'failed') return true; // quedan fotos del álbum sin actualizar
    if (phase === 'done') return false;
    return Object.keys(currentPatch()).length > 0;
  }
  function emitDirty() {
    if (destroyed) return;
    const d = isDirty();
    if (d === lastDirty) return;
    lastDirty = d;
    safe(onDirtyChange, d);
  }

  /* ── Restaurar / cancelar ── */
  function restore() {
    nameInput.value = raw.title; dateInput.value = raw.date; msgInput.value = raw.caption;
    placeField.reset();
    albumField?.restore();
    st.location = origLoc ? { ...origLoc } : null;
    renameChk.checked = false;
    combos.forEach((c) => c.close());
    nameField.setError(''); dateShell.setError('');
    setBanner('', '');
    syncGrow(); paintNameHelp(); paintRenameRow(); paintLocation();
    if (phase !== 'edit') setPhase('edit'); else paintFooter();
    emitDirty();
  }

  function cancel() {
    if (destroyed || phase === 'saving' || phase === 'done') return;
    if (phase === 'failed') { finishIncomplete(); return; } // lo principal ya está guardado: solo se cierra
    restore();
    safe(onCancel);
  }

  async function onCancelClick() {
    if (asking || phase === 'saving') return;
    if (phase === 'failed' || (confirmCancel && isDirty())) { if (!(await requestClose())) return; }
    cancel();
  }

  /** Pide confirmación cuando cerrar perdería algo. Resuelve true si se puede cerrar (y detiene lo que estuviera en marcha). */
  async function requestClose() {
    if (destroyed || asking) return false;
    let ask = null;
    if (phase === 'saving') {
      ask = { title: '¿Detener el guardado?', message: 'Lo que ya se guardó se conserva. Lo que falte no se guardará.', confirmLabel: 'Detener y cerrar', cancelLabel: 'Seguir guardando' };
    } else if (phase === 'failed') {
      ask = { title: 'Hay cambios sin guardar', message: `No se actualizaron ${plural(pending.length, 'fotografía', 'fotografías')} del álbum. Si cierras ahora, quedarán como estaban.`, confirmLabel: 'Cerrar de todos modos', cancelLabel: 'Volver' };
    } else if (isDirty()) {
      ask = { title: '¿Salir sin guardar?', message: 'Tienes cambios sin guardar. Si sales ahora, se perderán.', confirmLabel: 'Salir sin guardar', cancelLabel: 'Seguir editando' };
    }
    if (!ask) return true;
    asking = true; paintFooter();
    let ok = false;
    try { ok = !!(await deps.confirm({ ...ask, tone: 'normal' })); } catch { ok = false; }
    asking = false;
    if (destroyed) return ok;
    paintFooter();
    if (ok && phase === 'saving') stopped = true;
    return ok;
  }

  /* ── Guardar ── */
  function validate() {
    let first = null; let firstMsg = '';
    const bad = (el, msg) => { if (!first) { first = el; firstMsg = msg; } };
    nameField.setError(''); dateShell.setError('');
    const t = validateTitle(nameInput.value);
    if (!t.ok) { nameField.setError(t.error); bad(nameInput, t.error); }
    if (dateInput.validity.badInput) { dateShell.setError('Esa fecha no es válida.'); bad(dateInput, 'Esa fecha no es válida.'); }
    else if (dateInput.value && dateInput.value > todayISO() && dateInput.value !== orig.date) { dateShell.setError('La fecha no puede ser posterior a hoy.'); bad(dateInput, 'La fecha no puede ser posterior a hoy.'); }
    if (!placeField.validate()) bad(placeInput, placeField.err.textContent);
    if (first) { first.focus({ preventScroll: true }); first.scrollIntoView({ block: 'center' }); say(firstMsg); }
    return !first;
  }

  const safeUpdate = async (id, patch) => {
    try { return (await store.updatePhoto(id, onlyEditable(patch))) || { ok: false }; } catch (e) { console.warn('No se pudo actualizar', e?.message); return { ok: false }; }
  };
  const failText = (res) => (CLEAR_ERROR_CODES.has(res?.code) && typeof res.error === 'string' && res.error
    ? `${res.error} Lo que escribiste sigue aquí.`
    : 'Revisa tu conexión e inténtalo de nuevo. Lo que escribiste sigue aquí.');

  function showSaveError(text) {
    setBanner('error', 'No se pudieron guardar los cambios', text, 'alertCircle');
    say(`No se pudieron guardar los cambios. ${text}`);
    banner.focus({ preventScroll: true });
  }

  async function save() {
    if (destroyed) return { ok: false, skipped: 'destroyed' };
    if (busy || asking) return { ok: false, skipped: 'busy' };   // sin dobles envíos
    if (phase === 'done') return { ok: true, skipped: 'done' };
    busy = true;
    try {
      if (phase === 'failed') return await retryOthers();
      if (!validate()) return { ok: false, invalid: true };
      const patch = currentPatch();
      if (!Object.keys(patch).length) { restore(); safe(onCancel); return { ok: true, unchanged: true }; } // nada que guardar
      if (!store.getState().session?.authed && !(await deps.ensureAuthed())) {
        if (!destroyed) showSaveError('Inicia sesión para guardar cambios. Lo que escribiste sigue aquí.');
        return { ok: false, auth: true };
      }
      if (destroyed) return { ok: false, skipped: 'destroyed' };
      return await saveEdit(patch);
    } finally {
      busy = false;
      if (!destroyed && phase === 'edit') paintFooter();
    }
  }

  async function saveEdit(patch0) {
    let patch = patch0;
    const a = indep ? null : albumValue();
    const renameAll = !indep && renameChk.checked && !renameRow.hidden && 'title' in patch;
    const todo = renameAll ? others().slice() : [];
    setPhase('saving');
    setBanner('progress', 'Guardando los cambios', '', 'upload');
    // Un álbum nuevo que se eligió con «Crear álbum» se crea AHORA (no antes) y el recuerdo se guarda ya dentro de él. Si el segundo
    // paso falla, la selección ya es el álbum creado: al reintentar no se vuelve a crear.
    if (patch.album_id === PENDING_ALBUM) {
      const made = await albumField.ensureCreated();
      if (destroyed) return { ok: false, skipped: 'destroyed' };
      if (!made.ok) {
        setPhase('edit');
        showSaveError(`${made.error || 'No se pudo crear el álbum.'} Lo que escribiste sigue aquí.`);
        return { ok: false, error: made.error || null, code: made.code || null };
      }
      patch = { ...patch, album_id: made.id };
    }
    const res = await safeUpdate(cur.id, patch);
    if (destroyed) return { ok: false, skipped: 'destroyed' };
    if (!res.ok) {
      setPhase('edit');
      showSaveError(failText(res));
      return { ok: false, error: res.error || null, code: res.code || null };
    }
    saved = [res.item || { ...cur, ...patch, ...(indep ? {} : { album: patch.title ?? null }) }];
    cur = saved[0];
    const partial = !!res.partial;
    rebase(patch, a);
    if (renameAll && todo.length) {
      pending = todo; renameTarget = patch.title; renameTotal = todo.length + 1;
      return await runOthers({ partial });
    }
    finishSaved({ partial, mapTouched: 'map_lat' in patch });
    return { ok: true, item: cur, saved: [...saved], partial };
  }

  /** Lo guardado pasa a ser lo «original»: ya no hay cambios pendientes. */
  function rebase(patch, a) {
    if ('title' in patch) { const v = indep ? String(patch.title ?? '') : a.value; orig.title = v; raw.title = v; nameInput.value = v; }
    if ('album_id' in patch) { orig.album_id = patch.album_id; albumField.rebase(); }
    if ('place' in patch) { orig.place = patch.place ?? ''; placeField.rebase(orig.place); }
    if ('date' in patch) { orig.date = patch.date ?? ''; raw.date = dateInput.value; }
    if ('caption' in patch) { orig.caption = patch.caption ?? ''; raw.caption = msgInput.value; }
    if ('map_lat' in patch) origLoc = st.location ? { ...st.location } : null;
    othersMemo = null; albumsMemo = null;
    renameChk.checked = false;
    paintNameHelp(); paintRenameRow(); paintLocation();
  }

  function finishSaved({ partial = false, mapTouched = false, total = 0 } = {}) {
    setPhase('done');
    const localOnly = partial && mapTouched;
    setBanner('ok', total > 1 ? 'Álbum actualizado' : 'Cambios guardados', total > 1 ? `Se cambió el nombre en ${plural(total, 'fotografía', 'fotografías')}.` : (localOnly ? 'La ubicación quedó guardada solo en este dispositivo.' : ''), 'check');
    say(total > 1 ? 'Álbum actualizado' : (localOnly ? 'Cambios guardados. La ubicación quedó solo en este dispositivo.' : 'Cambios guardados'));
    safe(onSaved, cur, { saved: [...saved], partial, incomplete: false });
  }

  /** Cierra con lo principal ya guardado, aunque falten fotos del álbum por renombrar (la persona lo decidió). */
  function finishIncomplete() {
    if (destroyed) return;
    setPhase('done');
    safe(onSaved, cur, { saved: [...saved], partial: false, incomplete: true });
  }

  async function runOthers({ partial = false } = {}) {
    const list = [...pending];
    const failed = [];
    let renamed = renameTotal - list.length;       // la principal + las que ya estaban hechas
    for (const other of list) {
      if (destroyed || stopped) return { ok: false, skipped: 'stopped' };
      setBanner('progress', `Actualizando el álbum: ${renamed} de ${renameTotal}`, 'Cambiando el nombre en las demás fotografías…', 'upload');
      bar.hidden = false; bar.setAttribute('aria-valuemax', String(renameTotal)); bar.setAttribute('aria-valuenow', String(renamed));
      bar.firstElementChild.style.setProperty('--p', String(renamed / renameTotal));
      const r = await safeUpdate(other.id, { title: renameTarget });
      if (r.ok) { renamed += 1; saved.push(r.item || { ...other, album: renameTarget }); } else failed.push(other);
    }
    if (destroyed || stopped) return { ok: false, skipped: 'stopped' };
    pending = failed;
    if (!failed.length) {
      finishSaved({ partial, total: renameTotal });
      return { ok: true, item: cur, saved: [...saved], partial };
    }
    setPhase('failed');
    setBanner('error', `No se pudo actualizar ${plural(failed.length, 'fotografía', 'fotografías')} del álbum`, 'Las demás ya tienen el nombre nuevo. Puedes reintentar solo las que faltan.', 'alertCircle');
    say('No se actualizaron todas las fotografías del álbum');
    banner.focus({ preventScroll: true });
    return { ok: false, incomplete: true, saved: [...saved] };
  }

  async function retryOthers() {
    setPhase('saving');
    return runOthers();
  }

  /* ── Foco, popups y fin de vida ── */
  function focusFirst({ force = false } = {}) {
    if (destroyed) return;
    const bad = fieldsEl.querySelector('[aria-invalid="true"]');
    if (bad) { bad.focus({ preventScroll: true }); bad.scrollIntoView({ block: 'center' }); return; }
    // Con puntero táctil, enfocar un campo abre el teclado (lo primero que tapa el pie): se enfoca el editor; `force` lo evita.
    const fine = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
    (fine || force ? nameInput : root).focus({ preventScroll: true });
  }

  function closePopups() {
    const open = combos.some((c) => c.isOpen());
    combos.forEach((c) => c.close());
    return open;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    ac.abort();
    timers.forEach(clearTimeout);
    timers.clear();
    combos.forEach((c) => c.close());
    combos.length = 0;
    onDirtyChange = onSaved = onCancel = onBusyChange = null;
    albumsMemo = othersMemo = null;
    saved = []; pending = []; cur = null;
  }

  /* ── Arranque ── */
  [nameField, dateShell, msgShell].forEach((sh) => sh.setHelp('')); // sin ayuda: el párrafo vacío no debe dejar un hueco extra entre campos
  paintLocation();
  paintNameHelp();
  paintRenameRow();
  paintFooter();
  loadAlbums();       // v2: los álbumes se piden UNA vez al abrir el editor (legacy: ninguna petición)

  return {
    body: root, footer,
    isDirty, isBusy: () => phase === 'saving', save, cancel, focusFirst, requestClose, closePopups, destroy,
    get saved() { return [...saved]; },
    get item() { return cur; },
  };
}

/* ══════════════════════════════════════════════════════════════════════════════════════════════════
   DIÁLOGO DE EDICIÓN — aloja el editor (el mismo que usa el panel del visor)
   ══════════════════════════════════════════════════════════════════════════════════════════════════ */
function buildEditDialog({ item, deps, resolve }) {
  const v2 = independentAlbums(deps.store);
  const albumRec = v2 && typeof deps.store.albumIdOf === 'function' ? deps.store.albumById?.(deps.store.albumIdOf(item)) : null;
  const albumNorm = v2 ? '' : norm(item.album);
  const albumName = v2 ? (albumRec?.name || '') : collapse(item.album);
  const inAlbum = v2 ? (albumRec?.count || 0) : (albumNorm ? (deps.store.getState().items || []).filter((it) => norm(it?.album) === albumNorm).length : 0);
  const ids = { title: nextId('gf-f-title'), sub: nextId('gf-f-sub') };
  let finished = false;
  let closing = false;
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };

  const ed = createMemoryEditor({
    item, deps, confirmCancel: true,
    onSaved: (_item, info) => { if (info.incomplete) dlg.close(); else later(() => dlg.close(), 700); },
    onCancel: () => dlg.close(),
  });

  const dlg = createDialog({
    cls: 'gf-dialog--form',
    labelledBy: ids.title,
    describedBy: ids.sub,
    onRequestClose: () => {
      if (ed.closePopups()) return;
      requestClose();
    },
    onViewport: () => {
      const a = document.activeElement;
      if (a && a !== document.body && body.contains(a)) a.scrollIntoView({ block: 'nearest' });
    },
    onClosed: () => finish(),
  });

  /** Fotografía actual (miniatura) y de qué álbum forma parte; el archivo original no se cambia. */
  function editPhoto() {
    const img = h('img', { class: 'gf-editphoto__img', alt: '', decoding: 'async', width: 72, height: 72 });
    const src = deps.thumbSource?.(item, 72);
    const original = String(item.url || '');
    const fallbackTo = () => { img.removeAttribute('srcset'); img.removeAttribute('sizes'); img.src = original; };
    img.addEventListener('error', () => { if (original && img.getAttribute('src') !== original) fallbackTo(); else { img.remove(); box.classList.add('is-empty'); box.append(icon('imageOff')); } });
    if (src?.src) { if (src.srcset) { img.srcset = src.srcset; if (src.sizes) img.sizes = src.sizes; } img.src = src.src; } else if (original) img.src = original;
    const box = h('div', { class: 'gf-editphoto__thumb' }, img);
    const album = albumName;
    const hasAlbumId = v2 && typeof deps.store.albumIdOf === 'function' && !!deps.store.albumIdOf(item);
    const sub = album && inAlbum > 1 ? `Del álbum «${album}» · ${plural(inAlbum, 'fotografía', 'fotografías')}` : (album ? `Álbum «${album}»` : (hasAlbumId ? 'Dentro de un álbum' : 'Recuerdo individual'));
    // Autor original y fecha de subida: solo lectura y discretos (no se pueden cambiar).
    const up = uploadedAt(item);
    const meta = `${authorLine(item).text} · ${up.text === NO_UPLOAD_DATE_TEXT ? 'Fecha de subida no registrada' : `Subido el ${up.text}`}`;
    return h('section', { class: 'gf-photos gf-editphoto', 'aria-label': 'Fotografía' }, box,
      h('div', { class: 'gf-editphoto__text' }, h('strong', { class: 'gf-editphoto__title' }, 'Esta fotografía'), h('span', { class: 'gf-editphoto__sub' }, sub),
        h('span', { class: 'gf-editphoto__sub gf-editphoto__meta' }, meta)));
  }

  const { head, close: closeBtn } = dialogHeader({
    titleId: ids.title, title: ['Editar ', h('em', { class: 'gf-title__em' }, 'recuerdo')], subtitleId: ids.sub,
    subtitle: 'Cambia lo que quieras; la fotografía no se toca.', onClose: () => requestClose(),
  });
  const body = h('div', { class: 'gf-body' }, editPhoto(), ed.body);
  const form = h('div', { class: 'gf-form' }, body, ed.footer);
  dlg.dialog.append(head, form);

  // Soltar un archivo sobre el diálogo no debe abrirlo en el navegador (aquí la fotografía no se cambia).
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  dlg.dialog.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  dlg.dialog.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });

  async function requestClose() {
    if (closing || finished) return;
    closing = true;
    const ok = await ed.requestClose();
    closing = false;
    if (ok) dlg.close();
  }

  function finish() {
    if (finished) return;
    finished = true;
    const savedItems = ed.saved;      // lo que ya estaba guardado se devuelve igual que si hubiera terminado
    timers.forEach(clearTimeout);
    timers.clear();
    ed.destroy();
    if (dlg.isOpen) dlg.close();
    resolve(savedItems.length ? { saved: savedItems } : null);
  }

  dlg.open();
  // Foco inicial: en el móvil no se abre el teclado (sería lo primero que tapa el pie); en escritorio, al primer control útil.
  if (matchMedia('(pointer: fine)').matches) ed.focusFirst(); else closeBtn.focus({ preventScroll: true });
}

/* ══════════════════════════════════════════════════════════════════════════════════════════════════
   FORMULARIO DE «GUARDAR UN RECUERDO» (fotos + campos)
   ══════════════════════════════════════════════════════════════════════════════════════════════════ */
function buildCreateForm({ defaults, deps, resolve }) {
  const { store } = deps;
  const items = store.getState().items || [];
  const indep = independentAlbums(store);       // v2: nombre y álbum independientes · legacy: el nombre ES el álbum
  const albums = indep ? [] : albumIndex(items); // solo legacy: los nombres de álbum que ya existen

  const orig = {
    title: indep ? String(defaults.title ?? defaults.album ?? '').trim() : collapse(defaults.title ?? defaults.album),
    album_id: indep && defaults.album_id !== undefined && defaults.album_id !== null && defaults.album_id !== '' ? String(defaults.album_id) : null,
    place: String(defaults.place ?? ''), date: String(defaults.date ?? '').slice(0, 10), caption: String(defaults.caption ?? ''),
  };
  const initLoc = defaults.location && Number.isFinite(Number(defaults.location.lat)) ? { label: String(defaults.location.label ?? ''), lat: Number(defaults.location.lat), lng: Number(defaults.location.lng) } : null;

  const st = {
    files: [],            // { id, file, url, exifDate, el }
    location: initLoc ? { ...initLoc } : null,
    dateTouched: false,
    suggestedDate: null,
    phase: 'edit',        // 'edit' | 'saving' | 'failed' | 'partial' | 'done'
    busy: false,
    closing: false,
    finished: false,
    ctrl: null,
    offCtrl: null,
    rows: [],
    saved: [],
    addChain: Promise.resolve(),
    timers: new Set(),
  };
  const later = (fn, ms) => { const t = setTimeout(() => { st.timers.delete(t); fn(); }, ms); st.timers.add(t); return t; };

  const ids = { title: nextId('gf-f-title'), sub: nextId('gf-f-sub') };
  const title = ['Guardar un ', h('em', { class: 'gf-title__em' }, 'recuerdo')];
  const subtitle = 'Otro pedacito de nuestra historia.';

  const dlg = createDialog({
    cls: 'gf-dialog--form',
    labelledBy: ids.title,
    describedBy: ids.sub,
    onRequestClose: () => {
      if (anyPopupOpen()) { closePopups(); return; }
      requestClose();
    },
    onViewport: () => {
      const a = document.activeElement;
      if (a && a !== document.body && body.contains(a)) a.scrollIntoView({ block: 'nearest' });
    },
    onClosed: () => finish(),
  });

  /* ── Nombre del recuerdo, álbum y lugar ── */
  const combos = [];
  const anyPopupOpen = () => combos.some((c) => c.isOpen());
  const closePopups = () => combos.forEach((c) => c.close());

  // v2: el nombre es texto libre (cada foto tiene el suyo) y el álbum se elige aparte. Legacy: el nombre sigue siendo el álbum (lista
  // de los que ya existen, que ya NO se abre sola al enfocar).
  let nameField;
  let nameInput;
  if (indep) {
    const nameId = nextId('gf-name');
    nameField = fieldShell(nameId, 'Nombre del recuerdo');
    nameInput = nameField.attach(h('input', {
      id: nameId, class: 'gf-input', type: 'text', placeholder: 'Un día bonito contigo…', value: orig.title, autocomplete: 'off',
      maxlength: String(Math.max(TITLE_MAX, orig.title.length)), enterkeyhint: 'next',
    }));
    nameInput.addEventListener('input', () => nameField.setError(''));
    nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); (albumField?.available() ? albumField.focus() : placeField.input.focus({ preventScroll: true })); } });
  } else {
    nameField = makeCombo({
      id: nextId('gf-name'), label: 'Nombre del recuerdo', placeholder: 'Un día bonito contigo…', value: orig.title,
      options: () => albums.map((a) => ({ value: a.name, hint: plural(a.count, 'foto', 'fotos') })), maxlength: Math.max(TITLE_MAX, orig.title.length),
      toggleLabel: 'Ver álbumes que ya existen', openOnFocus: false,
      onChange: () => { nameField.setError(''); paintNameHelp(); },
    }, { registry: combos });
    nameInput = nameField.input;
  }

  function albumValue() {
    const text = collapse(nameInput.value);
    if (!text) return { value: '', kind: 'empty' };
    const m = findAlbum(text, albums);
    if (m) return { value: m.name, kind: 'join', count: m.count, exact: m.exact };
    return { value: text, kind: 'new' };
  }

  function paintNameHelp() {
    const n = st.files.length;
    let text = '';
    if (indep) {
      if (n > 1) text = 'Se aplicará a todas; puedes dejarlo vacío.';
    } else {
      const a = albumValue();
      if (a.kind === 'join') {
        text = a.exact ? `Se unirá al álbum «${a.value}» (${plural(a.count, 'fotografía', 'fotografías')}).` : `Ya existe «${a.value}»: se guardará con ese nombre (${plural(a.count, 'fotografía', 'fotografías')}).`;
      } else if (a.kind === 'new') {
        text = n > 1 ? `Estas ${n} fotografías formarán un álbum con este nombre.` : 'Un recuerdo individual con este nombre.';
      } else if (n > 1) {
        text = 'Sin nombre, cada fotografía se guardará suelta.';
      }
    }
    nameField.setHelp(text);
  }

  // Álbum o carpeta (solo v2): se aplica a todas las fotos de la tanda. Un álbum nuevo se crea al confirmar el guardado, no antes.
  const albumField = indep ? createAlbumField({
    store, id: nextId('gf-album'), initialId: orig.album_id, saveNote: 'Se creará al guardar el recuerdo.', signal: null, registry: combos,
    say: (t) => announce(t), onEnter: () => placeField.input.focus({ preventScroll: true }),
  }) : null;
  const albumActive = () => !!albumField && albumField.available();
  if (albumField && typeof store.ensureAlbums === 'function') {
    Promise.resolve().then(() => store.ensureAlbums()).catch(() => null).then(() => { if (!st.finished) albumField.refresh(); });
  }

  // Lugar: escribir libremente, elegir uno existente o «Crear “…”» (no se guarda nada hasta confirmar el guardado).
  const placeField = createPlaceField({
    store, id: nextId('gf-place'), value: orig.place, registry: combos,
    newNote: 'Lugar nuevo. Se guardará con estas fotografías.',
    hasLocation: () => !!st.location,
    onUseLocation: (loc) => { if (st.phase !== 'edit' || st.location) return; st.location = { label: String(loc.label || ''), lat: Number(loc.lat), lng: Number(loc.lng) }; paintLocation(); announce('Se usará la ubicación del lugar. Se guardará con el recuerdo.'); },
  });

  /* ── Fecha (con la de captura de la foto como sugerencia) ── */
  const dateId = nextId('gf-date');
  const dateShell = fieldShell(dateId, 'Fecha');
  const dateInput = dateShell.attach(h('input', { id: dateId, class: 'gf-input gf-input--date', type: 'date', lang: 'es-CO', value: orig.date, max: orig.date > todayISO() ? orig.date : todayISO() }));
  dateInput.addEventListener('input', () => { st.dateTouched = true; paintDateNote(); });

  function paintDateNote() {
    if (!st.suggestedDate || dateInput.value !== st.suggestedDate) { dateShell.setHelp(''); return; }
    const distinct = new Set(st.files.map((f) => f.exifDate).filter(Boolean)).size;
    dateShell.setHelp(distinct > 1
      ? `Tus fotos son de distintos días: sugerimos la más antigua (${fmtDate(st.suggestedDate)}).`
      : `Fecha de captura leída de la foto: ${fmtDate(st.suggestedDate)}. Puedes cambiarla.`);
  }

  /** Sugiere la fecha de captura (EXIF) si es fiable: nunca pisa lo que la persona escribió. */
  function recomputeDate() {
    const today = todayISO();
    const dates = st.files.map((f) => f.exifDate).filter((d) => d && d <= today).sort();
    const next = dates[0] || null;
    const prev = st.suggestedDate;
    st.suggestedDate = next;
    if (!st.dateTouched && (dateInput.value === '' || dateInput.value === prev)) dateInput.value = next || '';
    paintDateNote();
  }

  /* ── Ubicación en el mapa ── */
  const locTitle = h('strong', { class: 'gf-loc__title' });
  const locSub = h('span', { class: 'gf-loc__sub' });
  const locIcon = h('span', { class: 'gf-loc__icon', 'aria-hidden': 'true' }, icon('mapPin'));
  const locMain = h('button', { type: 'button', class: 'gf-loc__main', onClick: openPicker }, locIcon, h('span', { class: 'gf-loc__text' }, locTitle, locSub), icon('chevronRight', 'gf-loc__chev'));
  const locClear = h('button', { type: 'button', class: 'gf-loc__clear', 'aria-label': 'Quitar la ubicación', onClick: () => { st.location = null; paintLocation(); announce('Ubicación quitada'); locMain.focus({ preventScroll: true }); } });
  locClear.append(icon('x'));
  const locRow = h('div', { class: 'gf-loc' }, locMain, locClear);

  function paintLocation() {
    const loc = st.location;
    locRow.classList.toggle('is-set', !!loc);
    locClear.hidden = !loc;
    if (!loc) {
      locTitle.textContent = 'Añadir ubicación en el mapa';
      locSub.textContent = 'Marca el lugar de nuestro recuerdo.';
    } else {
      const c = coordsOf(loc);
      locTitle.textContent = loc.label || c || 'Punto en el mapa';
      locSub.textContent = c ? `${c} · Toca para cambiarla` : 'Sin punto exacto. Toca para marcarlo en el mapa.';
    }
    locMain.setAttribute('aria-label', `${locTitle.textContent}. ${locSub.textContent}`);
    placeField.refresh(); // «Usar la ubicación de…» solo se ofrece mientras no haya ninguna
  }

  async function openPicker() {
    if (st.phase !== 'edit') return;
    const hasCoords = Number.isFinite(st.location?.lat) && Number.isFinite(st.location?.lng);
    const picked = await deps.pickLocation({
      initial: hasCoords ? { label: st.location.label || '', lat: st.location.lat, lng: st.location.lng } : null,
      initialPlace: st.location?.label || placeField.input.value.trim(),
    });
    if (!picked) return; // cancelar conserva la selección anterior
    st.location = { label: String(picked.label || ''), lat: Number(picked.lat), lng: Number(picked.lng) };
    paintLocation();
    announce(`Ubicación elegida: ${st.location.label || coordsOf(st.location)}`);
  }

  /* ── Mensaje ── */
  const msgId = nextId('gf-msg');
  const msgShell = fieldShell(msgId, '¿Qué recuerdas de ese día?');
  const msgInput = msgShell.attach(h('textarea', { id: msgId, class: 'gf-input gf-textarea', rows: '4', placeholder: 'Escribe algo bonito…' }));
  msgInput.value = orig.caption; // por propiedad: conserva saltos de línea y emojis tal cual

  /* ── Fotografías: selección y miniaturas ── */
  const photosHost = h('section', { class: 'gf-photos', 'aria-label': 'Fotografías' });
  const photoErr = h('p', { class: 'gf-error', role: 'alert', hidden: true });
  const photoMsg = h('p', { class: 'gf-help gf-help--warn', role: 'status', hidden: true });
  const fileInput = h('input', { type: 'file', class: 'gf-file', accept: ACCEPT, multiple: true, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  fileInput.addEventListener('change', () => { addFiles(Array.from(fileInput.files || [])); fileInput.value = ''; });

  const dropBtn = h('button', { type: 'button', class: 'gf-drop', onClick: () => fileInput.click() },
    icon('imagePlus', 'gf-drop__icon'),
    h('span', { class: 'gf-drop__title' }, 'Añadir fotografías'),
    h('span', { class: 'gf-drop__sub' }, 'Selecciona una o varias fotos.'));

  function setPhotoMsg(text) { photoMsg.textContent = text || ''; photoMsg.hidden = !text; }
  function setPhotoErr(text) { photoErr.textContent = text || ''; photoErr.hidden = !text; }

  function buildThumb(e) {
    const img = h('img', { src: e.url, alt: '', decoding: 'async', draggable: 'false' });
    const li = h('li', { class: 'gf-thumb', title: e.file.name });
    img.addEventListener('error', () => {
      img.remove();
      li.classList.add('is-nopreview');
      li.prepend(h('span', { class: 'gf-thumb__ph' }, icon('image'), h('span', null, (e.file.name.split('.').pop() || '').slice(0, 5).toUpperCase())));
    }, { once: true });
    const x = h('button', { type: 'button', class: 'gf-thumb__x', 'aria-label': `Quitar ${e.file.name}`, onClick: () => removeFile(e.id) });
    x.append(icon('x'));
    li.append(img, x);
    return li;
  }

  const addTile = h('li', { class: 'gf-thumb gf-thumb--add' },
    h('button', { type: 'button', class: 'gf-thumb__add', 'aria-label': 'Añadir más fotografías', onClick: () => fileInput.click() }, icon('plus')));
  const count = h('p', { class: 'gf-count', role: 'status' });
  const grid = h('ul', { class: 'gf-thumbs' });

  function paintPhotos() {
    if (st.phase !== 'edit') return;
    const keepFocus = document.activeElement === dropBtn || addTile.contains(document.activeElement);   // al añadir fotos se reconstruye la zona: el foco no debe caer a <body>
    photosHost.replaceChildren();
    if (!st.files.length) {
      photosHost.append(dropBtn, photoErr, photoMsg, fileInput);
      if (keepFocus) dropBtn.focus({ preventScroll: true });
    } else {
      count.textContent = `${plural(st.files.length, 'fotografía seleccionada', 'fotografías seleccionadas')}`;
      grid.replaceChildren(...st.files.map((f) => f.el), ...(st.files.length < MAX_FILES ? [addTile] : []));
      photosHost.append(count, grid, photoErr, photoMsg, fileInput);
      if (keepFocus) (grid.querySelector('.gf-thumb__add') || grid.querySelector('button'))?.focus({ preventScroll: true });
    }
    paintNameHelp();
  }

  function makeEntry(file) {
    const e = { id: nextId('gf-p'), file, url: URL.createObjectURL(file), exifDate: undefined, el: null };
    e.el = buildThumb(e);
    Promise.resolve().then(() => deps.readExifDate(file)).then((d) => { e.exifDate = d || null; }).catch(() => { e.exifDate = null; }).finally(() => { if (!st.finished) recomputeDate(); });
    return e;
  }

  function removeFile(id) {
    if (st.phase !== 'edit') return;
    const i = st.files.findIndex((f) => f.id === id);
    if (i < 0) return;
    const [gone] = st.files.splice(i, 1);
    URL.revokeObjectURL(gone.url);
    setPhotoMsg('');
    paintPhotos();
    recomputeDate();
    announce(`Fotografía quitada. ${st.files.length ? plural(st.files.length, 'seleccionada', 'seleccionadas') : 'Ninguna seleccionada'}.`);
    const target = grid.children[Math.min(i, grid.children.length - 1)]?.querySelector('button') || dropBtn;
    target.focus({ preventScroll: true });
  }

  async function supports(file) {
    try {
      if (deps.checkImageSupport) return await deps.checkImageSupport(file);
      return { ok: !!deps.isSupportedImage(file) };
    } catch { return { ok: false, reason: 'no-imagen' }; }
  }

  function addFiles(list) {
    if (st.phase !== 'edit') return Promise.resolve();
    st.addChain = st.addChain.then(() => addFilesNow(list)).catch((e) => console.warn('No se pudieron añadir las fotos', e?.message));
    return st.addChain;
  }

  async function addFilesNow(list) {
    const incoming = Array.from(list || []);
    if (!incoming.length) return;
    setPhotoErr('');
    const known = new Set(st.files.map((f) => fileKey(f.file)));
    const unsupported = []; const heicFailed = []; let dups = 0; let tooMany = false; let added = 0;
    for (const file of incoming) {
      if (st.finished || st.phase !== 'edit') return;
      if (st.files.length >= MAX_FILES) { tooMany = true; break; }
      const key = fileKey(file);
      if (known.has(key)) { dups += 1; continue; }
      if (deps.imageKind(file) === 'heic') setPhotoMsg('Preparando el formato HEIC…');
      const res = await supports(file);
      if (!res.ok) { (res.reason === 'heic-no-disponible' ? heicFailed : unsupported).push(file.name); continue; }
      known.add(key);
      st.files.push(makeEntry(file));
      added += 1;
    }
    const msgs = [];
    const q = (n) => `«${n}»`;
    if (unsupported.length) msgs.push(unsupported.length === 1 ? `No se añadió ${q(unsupported[0])}: formato no compatible. Usa JPEG, PNG, WebP o HEIC.` : `No se añadieron ${unsupported.length} archivos: formato no compatible. Usa JPEG, PNG, WebP o HEIC.`);
    if (heicFailed.length) msgs.push(heicFailed.length === 1 ? `No se pudo preparar ${q(heicFailed[0])} (HEIC). Revisa tu conexión e inténtalo de nuevo.` : `No se pudieron preparar ${heicFailed.length} fotos HEIC. Revisa tu conexión e inténtalo de nuevo.`);
    if (dups) msgs.push(dups === 1 ? 'Esa fotografía ya estaba en la lista.' : `${dups} fotografías ya estaban en la lista.`);
    if (tooMany) msgs.push(`Puedes guardar hasta ${MAX_FILES} fotografías a la vez.`);
    setPhotoMsg(msgs.join(' '));
    paintPhotos();
    recomputeDate();
    if (added) announce(`${plural(added, 'fotografía añadida', 'fotografías añadidas')}. ${plural(st.files.length, 'seleccionada', 'seleccionadas')}.`);
    if (added) setPhotoErr('');
  }

  // Arrastrar y soltar (escritorio): toda la ventana del formulario acepta archivos.
  let dragDepth = 0;
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  dlg.dialog.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth += 1; if (st.phase === 'edit') photosHost.classList.add('is-drop'); });
  dlg.dialog.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  dlg.dialog.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) photosHost.classList.remove('is-drop'); });
  dlg.dialog.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0; photosHost.classList.remove('is-drop');
    addFiles(Array.from(e.dataTransfer.files || []));
  });

  /* ── Progreso ── */
  const banner = h('div', { class: 'gf-banner', hidden: true });
  const bannerIcon = h('span', { class: 'gf-banner__icon', 'aria-hidden': 'true' });
  const bannerTitle = h('strong', { class: 'gf-banner__title' });
  const bannerText = h('span', { class: 'gf-banner__text' });
  const bar = h('div', { class: 'gf-bar', role: 'progressbar', 'aria-label': 'Fotografías guardadas', 'aria-valuemin': '0', hidden: true }, h('span', { class: 'gf-bar__fill' }));
  banner.append(bannerIcon, h('div', { class: 'gf-banner__copy' }, bannerTitle, bannerText, bar));
  banner.setAttribute('tabindex', '-1');

  function setBanner(kind, titleText, text = '', iconName = null) {
    banner.hidden = !titleText;
    banner.dataset.kind = kind;
    bannerTitle.textContent = titleText || '';
    bannerText.textContent = text;
    bannerText.hidden = !text;
    bannerIcon.replaceChildren(...(iconName ? [icon(iconName)] : []));
    bannerIcon.hidden = !iconName;
    if (kind !== 'progress') bar.hidden = true;
  }

  function enterSavingList() {
    photosHost.className = 'gf-photos gf-photos--jobs';
    const ul = h('ul', { class: 'gf-jobs' });
    st.rows = st.files.map((f) => {
      const img = h('img', { src: f.url, alt: '', decoding: 'async' });
      img.addEventListener('error', () => { img.remove(); thumb.append(icon('image')); }, { once: true });
      const thumb = h('span', { class: 'gf-job__thumb' }, img);
      const name = h('span', { class: 'gf-job__name' }, f.file.name);
      const status = h('span', { class: 'gf-job__status' });
      const mini = h('span', { class: 'gf-job__bar', hidden: true }, h('span', { class: 'gf-job__fill' }));
      const mark = h('span', { class: 'gf-job__mark', 'aria-hidden': 'true' });
      const li = h('li', { class: 'gf-job' }, thumb, h('span', { class: 'gf-job__text' }, name, status, mini), mark);
      ul.append(li);
      return { li, status, mini, mark, last: '' };
    });
    photosHost.replaceChildren(ul);
  }

  function paintJobs(jobs) {
    const total = jobs.length;
    const settled = st.phase !== 'saving'; // terminada la tanda, todo lo que no quedó guardado se muestra como pendiente de reintento
    let done = 0; let failed = 0; let activeJob = null;
    jobs.forEach((job, i) => {
      const row = st.rows[i];
      if (!row) return;
      const raw = job.status || 'pending';
      const s = settled && raw !== 'done' ? 'failed' : raw;
      if (s === 'done') done += 1;
      if (s === 'failed') failed += 1;
      if (!activeJob && BUSY_STATES.has(s)) activeJob = job;
      row.li.dataset.state = s;
      const text = s === 'failed'
        ? (raw === 'uploaded' ? 'Se subió, falta guardar el recuerdo. Puedes reintentar.' : 'No se guardó. Puedes reintentar.')
        : (STATUS_TEXT[s] || s);
      if (row.last !== text) { row.status.textContent = text; row.last = text; }
      if (s === 'failed' && job.error) row.status.title = String(job.error).slice(0, 200);
      const real = typeof job.progress === 'number' && Number.isFinite(job.progress) && BUSY_STATES.has(s);
      row.mini.hidden = !real;
      if (real) row.mini.firstElementChild.style.setProperty('--p', String(Math.max(0, Math.min(1, job.progress))));
      row.mark.replaceChildren(...(s === 'done' ? [icon('check')] : s === 'failed' ? [icon('alertCircle')] : []));
    });
    if (st.phase === 'saving') {
      const n = Math.min(total, done + failed + (activeJob || done + failed < total ? 1 : 0));
      const phaseText = activeJob ? (STATUS_TEXT[activeJob.status] || 'Guardando') : (done + failed < total ? 'En espera' : 'Terminando');
      if (total > 1) {
        setBanner('progress', `Guardando ${n} de ${total} fotografías`, `${phaseText}…`, 'upload');
        bar.hidden = false;
        bar.setAttribute('aria-valuemax', String(total));
        bar.setAttribute('aria-valuenow', String(done));
        bar.firstElementChild.style.setProperty('--p', String(done / total));
      } else {
        setBanner('progress', 'Guardando tu fotografía', `${phaseText}…`, 'upload');
      }
      const key = `${n}|${phaseText}`;
      if (key !== st.lastAnnounce) { st.lastAnnounce = key; announce(total > 1 ? `Guardando ${n} de ${total} fotografías. ${phaseText}` : `${phaseText}`); }
    }
  }

  /* ── Pie ── */
  const cancelBtn = actionButton({ label: 'Cancelar', kind: 'secondary', onClick: () => requestClose() });
  const saveBtn = actionButton({ label: 'Guardar recuerdo', iconName: 'heart', kind: 'primary', type: 'submit', cls: 'gf-btn--save' });
  const foot = h('footer', { class: 'gf-foot' }, cancelBtn, saveBtn);

  function paintFooter() {
    const failedN = st.ctrl ? st.ctrl.jobs.filter((j) => j.status === 'failed').length : 0;
    cancelBtn.hidden = st.phase === 'partial' || st.phase === 'done';
    cancelBtn.disabled = st.phase === 'saving';
    saveBtn.disabled = st.phase === 'saving' || st.closing;
    foot.classList.toggle('is-single', cancelBtn.hidden);
    if (st.phase === 'edit') { setButtonLabel(cancelBtn, 'Cancelar'); setButtonLabel(saveBtn, 'Guardar recuerdo'); setButtonIcon(saveBtn, 'heart'); }
    else if (st.phase === 'saving') { setButtonLabel(saveBtn, 'Guardando…'); setButtonIcon(saveBtn, null); }
    else if (st.phase === 'failed') { setButtonLabel(cancelBtn, 'Cerrar'); setButtonLabel(saveBtn, failedN > 1 ? `Reintentar (${failedN})` : 'Reintentar'); setButtonIcon(saveBtn, 'rotateCcw'); }
    else { setButtonLabel(saveBtn, st.phase === 'partial' ? 'Entendido' : 'Listo'); setButtonIcon(saveBtn, 'check'); }
    fields.disabled = st.phase !== 'edit';
    // Mientras se guarda o queda algo por reintentar, la lista de fotografías es lo único que importa: los campos
    // (ya enviados) se ocultan para no sugerir que se pueden cambiar.
    fields.hidden = st.phase !== 'edit';
  }

  /* ── Ensamblado ── */
  const { head, close: closeBtn } = dialogHeader({ titleId: ids.title, title, subtitleId: ids.sub, subtitle, onClose: () => requestClose() });
  const fields = h('fieldset', { class: 'gf-fields' },
    nameField.root,
    ...(albumField ? [albumField.root] : []),
    h('div', { class: 'gf-row2' }, placeField.root, dateShell.root),
    h('div', { class: 'gf-field' }, h('span', { class: 'gf-label', id: `${ids.title}-loc` }, 'Ubicación en el mapa'), locRow),
    msgShell.root);
  locRow.setAttribute('role', 'group');
  locRow.setAttribute('aria-labelledby', `${ids.title}-loc`);
  const body = h('div', { class: 'gf-body' }, photosHost, fields);
  // El aviso de estado queda fuera de la zona con scroll: siempre visible, sin tapar nada de la lista.
  const form = h('form', { class: 'gf-form', novalidate: true }, banner, body, foot);
  dlg.dialog.append(head, form);

  form.addEventListener('submit', (e) => { e.preventDefault(); onSubmit(); });

  /* ── Estado «sucio» y cierre ── */
  function values() {
    return {
      title: indep ? nameInput.value.trim() : collapse(nameInput.value),
      album_id: albumField ? albumField.getValue() : null,
      place: placeField.getValue(), date: dateInput.value, caption: msgInput.value.trim(),
    };
  }
  function isDirty() {
    if (st.phase === 'failed') return true; // quedan fotografías sin guardar
    if (st.phase === 'partial' || st.phase === 'done') return false;
    const v = values();
    if (st.files.length) return true;
    const o = { title: orig.title, album_id: orig.album_id, place: orig.place.trim(), date: orig.date, caption: orig.caption.trim() };
    if (v.title !== o.title || (albumActive() && v.album_id !== o.album_id) || v.place !== o.place || v.date !== o.date || v.caption !== o.caption) return true;
    return !sameLoc(st.location, initLoc);
  }

  async function requestClose() {
    if (st.closing || st.finished) return;
    let ask = null;
    if (st.phase === 'saving') {
      ask = { title: '¿Detener el guardado?', message: 'Las fotografías que ya se guardaron se conservan. Las que faltan no se guardarán.', confirmLabel: 'Detener y cerrar', cancelLabel: 'Seguir guardando' };
    } else if (isDirty()) {
      if (st.phase === 'failed') {
        const n = st.ctrl ? st.ctrl.jobs.filter((j) => j.status === 'failed').length : 0;
        ask = { title: 'Hay cambios sin guardar', message: `No se guardaron ${plural(n, 'fotografía', 'fotografías')}. Si cierras ahora, tendrás que elegirlas de nuevo.`, confirmLabel: 'Cerrar de todos modos', cancelLabel: 'Volver' };
      } else {
        ask = { title: '¿Salir sin guardar?', message: st.files.length ? 'Las fotografías que elegiste y lo que escribiste no se guardarán.' : 'Lo que escribiste no se guardará.', confirmLabel: 'Salir sin guardar', cancelLabel: 'Seguir editando' };
      }
    }
    if (ask) {
      st.closing = true; paintFooter();
      const ok = await deps.confirm({ ...ask, tone: 'normal' });
      st.closing = false;
      if (!ok) { paintFooter(); return; }
      if (st.phase === 'saving') { try { st.ctrl?.cancel?.(); } catch { /* ya terminó */ } }
    }
    dlg.close();
  }

  function finish() {
    if (st.finished) return;
    st.finished = true;
    // Si se cerró a mitad de un guardado, lo que ya estaba listo se conserva y se devuelve igual que si hubiera terminado.
    if (st.ctrl && !st.saved.length) st.saved = st.ctrl.jobs.filter((j) => j.status === 'done' && j.item).map((j) => j.item);
    st.offCtrl?.();
    st.timers.forEach(clearTimeout);
    st.timers.clear();
    st.files.forEach((f) => URL.revokeObjectURL(f.url));
    if (dlg.isOpen) dlg.close();
    resolve(st.saved.length ? { saved: st.saved } : null);
  }

  /* ── Guardar ── */
  function validate() {
    let first = null;
    const bad = (el, setter, msg) => { setter(msg); first ||= el; };
    photoErr.hidden = true;
    if (!st.files.length) bad(dropBtn, setPhotoErr, 'Elige al menos una fotografía para guardar el recuerdo.');
    nameField.setError(''); dateShell.setError('');
    const t = validateTitle(nameInput.value);
    if (!t.ok) bad(nameInput, (m) => nameField.setError(m), t.error);
    if (dateInput.validity.badInput) bad(dateInput, (m) => dateShell.setError(m), 'Esa fecha no es válida.');
    else if (dateInput.value && dateInput.value > todayISO() && dateInput.value !== orig.date) bad(dateInput, (m) => dateShell.setError(m), 'La fecha no puede ser posterior a hoy.');
    if (!placeField.validate()) first ||= placeField.input;
    if (first) { first.focus({ preventScroll: true }); first.scrollIntoView({ block: 'center' }); }
    return !first;
  }

  async function onSubmit() {
    if (st.busy || st.closing) return; // sin dobles envíos
    if (st.phase === 'partial' || st.phase === 'done') { finish(); return; }
    st.busy = true;
    try {
      if (st.phase === 'failed') { await retry(); return; }
      if (!validate()) return;
      if (!store.getState().session?.authed && !(await deps.ensureAuthed())) return;
      await saveCreate();
    } finally {
      st.busy = false;
      if (st.phase === 'edit') paintFooter();
    }
  }

  function currentAuthor() {
    const s = store.getState().session || {};
    return { id: s.userId || null, name: s.displayName || null, email: s.email || null };
  }

  async function saveCreate() {
    if (!deps.createUpload) { setBanner('error', 'No se puede guardar ahora', 'El servicio de guardado no está disponible. Tus fotografías siguen aquí.', 'alertCircle'); return; }
    // Un álbum nuevo elegido con «Crear álbum» se crea AHORA (al confirmar), antes de subir; si falla, no se sube nada y todo sigue aquí.
    // Con un fallo posterior (la subida), la selección ya es el álbum creado: reintentar no lo vuelve a crear.
    if (albumField && albumField.isPending()) {
      setBanner('progress', 'Creando el álbum…', '', 'upload');
      const made = await albumField.ensureCreated();
      if (st.finished) return;
      if (!made.ok) {
        setBanner('error', 'No se pudo crear el álbum', `${made.error || 'Inténtalo de nuevo.'} Tus fotografías siguen aquí.`, 'alertCircle');
        announce(`No se pudo crear el álbum. ${made.error || ''}`);
        banner.focus({ preventScroll: true });
        return;
      }
      setBanner('', '');
    }
    const v = values();
    // v2: `title` y `album_id` por separado (upload-service reconoce el esquema por la presencia de estas claves). Legacy: `album` = nombre.
    const fields_ = indep && albumActive()
      ? { title: v.title, album_id: v.album_id, place: v.place, date: v.date, caption: v.caption }
      : { album: indep ? v.title : albumValue().value, place: v.place, date: v.date, caption: v.caption };
    if (st.location && Number.isFinite(st.location.lat)) fields_.location = { label: st.location.label, lat: st.location.lat, lng: st.location.lng };
    let ctrl;
    try { ctrl = deps.createUpload({ files: st.files.map((f) => f.file), fields: fields_, author: currentAuthor() }); }
    catch (e) { console.warn('No se pudo preparar el guardado', e?.message); setBanner('error', 'No se pudo preparar el guardado', 'Inténtalo de nuevo. Tus fotografías siguen aquí.', 'alertCircle'); return; }
    st.ctrl = ctrl;
    setPhase('saving');
    enterSavingList();
    st.offCtrl = ctrl.subscribe?.((snap) => paintJobs(snap?.jobs || ctrl.jobs)) || null;
    paintJobs(ctrl.jobs);
    let result = null;
    // El almacén inicia la subida y, al terminar, incorpora al estado lo guardado (aunque el diálogo ya se haya cerrado).
    try { result = typeof store.createPhotos === 'function' ? await store.createPhotos(ctrl) : await ctrl.start(); }
    catch (e) { console.warn('El guardado se interrumpió', e?.message); }
    await onUploadResult(result);
  }

  async function retry() {
    if (!st.ctrl?.retryFailed) return;
    setPhase('saving');
    paintJobs(st.ctrl.jobs);
    let result = null;
    try { result = await st.ctrl.retryFailed(); } catch (e) { console.warn('El reintento se interrumpió', e?.message); }
    // Reintentar solo toca lo que faltaba; lo que se complete ahora entra al almacén sin repetir lo que ya estaba.
    try { if (result?.items?.length) store.ingest?.(result.items); } catch (e) { console.warn('No se pudo actualizar la galería', e?.message); }
    await onUploadResult(result);
  }

  async function onUploadResult(result) {
    if (st.finished) return;
    const jobs = st.ctrl.jobs;
    paintJobs(jobs);
    const total = jobs.length;
    const doneJobs = jobs.filter((j) => j.status === 'done');
    const failedN = total - doneJobs.length;
    const fromJobs = doneJobs.map((j) => j.item).filter(Boolean);
    st.saved = fromJobs.length ? fromJobs : (result?.items || []);
    const partial = !!(result?.partial || jobs.some((j) => j.partial));
    if (failedN === 0) {
      if (partial) {
        const reasons = new Set([...(result?.partialReasons || []), ...jobs.flatMap((j) => j.partialReasons || [])]);
        const noDerived = reasons.has('derivados');
        const noSchema = reasons.has('esquema') || !noDerived;
        const parts = [];
        if (noSchema) parts.push('La galería no aceptó algunos datos (como la ubicación o quién lo subió). La ubicación quedó guardada solo en este dispositivo.');
        if (noDerived) parts.push('Las versiones ligeras de la foto no se generaron: se ve igual, pero puede tardar más en cargar.');
        setPhase('partial');
        setBanner('warn', 'Se guardó, pero no del todo', `${parts.join(' ')} Las fotografías están a salvo.`, 'alertCircle');
        announce('Guardado con avisos');
      } else {
        setPhase('done');
        setBanner('ok', total === 1 ? '¡Recuerdo guardado!' : `¡Listo! ${total} fotografías guardadas`, '', 'check');
        announce(total === 1 ? 'Recuerdo guardado' : `${total} fotografías guardadas`);
        later(() => finish(), 900);
      }
    } else {
      setPhase('failed');
      const which = failedN === 1 ? 'No se pudo guardar' : 'No se pudieron guardar';
      const copy = failedN === total ? (total === 1 ? 'No se pudo guardar la fotografía' : 'No se pudo guardar ninguna fotografía') : `${which} ${failedN} de ${total} fotografías`;
      setBanner('error', copy, failedN === total ? 'Siguen aquí: revisa tu conexión y vuelve a intentarlo.' : 'Las demás están a salvo.', 'alertCircle');
      announce(copy);
      banner.focus({ preventScroll: true });
    }
  }

  function setPhase(phase) {
    st.phase = phase; st.lastAnnounce = ''; paintFooter();
    if (phase === 'saving') body.scrollTop = 0;
  }

  /* ── Arranque ── */
  [dateShell, msgShell].forEach((sh) => sh.setHelp('')); // sin ayuda: el párrafo vacío no debe dejar un hueco extra entre campos
  paintLocation();
  paintPhotos();
  paintNameHelp();
  paintFooter();
  recomputeDate();
  dlg.open();
  // Foco inicial: en el móvil no se abre el teclado (sería lo primero que tapa el pie); en escritorio, al primer control útil.
  const fine = matchMedia('(pointer: fine)').matches;
  (fine ? dropBtn : closeBtn).focus({ preventScroll: true });
}
