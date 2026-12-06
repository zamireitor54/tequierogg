// Piezas comunes de los formularios de Recuerdos 2.0: las usan el formulario de «Guardar un recuerdo» (form.js, crear) y el
// editor de un recuerdo (createMemoryEditor en form.js, que vive en el diálogo de edición y dentro del panel del visor).
// Aquí no hay estado de formulario: solo utilidades puras y los campos con etiqueta, ayuda y error (incluido el combobox accesible,
// el selector de ÁLBUM con «Crear álbum» en línea y el campo LUGAR con «Crear lugar»; ver createAlbumField / createPlaceField).
import { h } from '../utils/dom.js';
import { icon } from './form-dialog.js';
import { validateAlbumName, ALBUM_NAME_MAX } from './memory-names.js';
import {
  buildPlaceCatalog, matchPlaces as matchCatalog, resolvePlaceInput, suggestLocation as suggestCatalog, validatePlaceName, placeKey, PLACE_NAME_MAX,
} from './places.js';

export const MAX_SUGGESTIONS = 50;
/** Valor de `album_id` en un parche mientras el álbum nuevo aún no existe (el editor lo crea al guardar y lo sustituye por su id real). */
export const PENDING_ALBUM = '__album_nuevo__';

/* ── Utilidades puras ──────────────────────────────────────────────────────────────────────────── */
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const collapse = (s) => String(s ?? '').trim().replace(/\s{2,}/g, ' ');
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Álbumes existentes sin duplicar por mayúsculas, acentos ni espacios. El nombre mostrado es la grafía más usada. */
export function albumIndex(items) {
  const byKey = new Map();
  for (const it of items) {
    const name = String(it?.album ?? '').trim();
    if (!name) continue;
    const key = norm(name);
    let e = byKey.get(key);
    if (!e) { e = { key, count: 0, names: new Map() }; byKey.set(key, e); }
    e.count += 1;
    e.names.set(name, (e.names.get(name) || 0) + 1);
  }
  return [...byKey.values()].map((e) => {
    let best = ''; let bestN = -1;
    for (const [n, c] of e.names) if (c > bestN) { best = n; bestN = c; }
    return { key: e.key, name: best, variants: [...e.names.keys()], count: e.count };
  });
}

/** ¿El texto coincide con un álbum que ya existe? Si coincide solo en mayúsculas/espacios, se usa la grafía existente. */
export function findAlbum(text, index) {
  const key = norm(text);
  if (!key) return null;
  const e = index.find((a) => a.key === key);
  if (!e) return null;
  const exact = e.variants.includes(text);
  return { name: exact ? text : e.name, count: e.count, exact };
}

/** Lugares reales ya usados (sin inventar), sin duplicados por mayúsculas/acentos. */
export function placeList(items, deps) {
  const out = []; const seen = new Set();
  const push = (v) => {
    const label = String((v && typeof v === 'object' ? (v.label ?? v.name ?? v.place ?? v.value) : v) ?? '').trim();
    const key = norm(label);
    if (!label || seen.has(key)) return;
    seen.add(key); out.push(label);
  };
  try { (deps.placeOptions?.(items, { limit: 300 }) || []).forEach(push); } catch { /* se usan los lugares del estado */ }
  items.forEach((it) => push(it?.place));
  return out;
}

export function sameLoc(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const eq = (x, y) => (Number.isFinite(x) && Number.isFinite(y) ? Math.abs(x - y) < 1e-7 : !Number.isFinite(x) && !Number.isFinite(y));
  return (a.label || '') === (b.label || '') && eq(a.lat, b.lat) && eq(a.lng, b.lng);
}

/** Ubicación de un recuerdo: la de la base de datos o, si falta, la guardada en este dispositivo (como en 1.0). */
export function locationOf(item, deps) {
  let label = String(item?.map_location ?? '').trim();
  let lat = num(item?.map_lat);
  let lng = num(item?.map_lng);
  if (!(Number.isFinite(lat) && Number.isFinite(lng))) {
    let s = null;
    try { s = deps.storedLocation?.(item?.id) || null; } catch { s = null; }
    if (s) {
      const sl = num(s.lat ?? s.point?.lat);
      const sg = num(s.lng ?? s.point?.lng);
      if (Number.isFinite(sl) && Number.isFinite(sg)) { lat = sl; lng = sg; }
      if (!label) label = String(s.label ?? s.location ?? '').trim();
    }
  }
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
  if (!label && !hasCoords) return null;
  return { label, lat: hasCoords ? lat : null, lng: hasCoords ? lng : null };
}

export const coordsOf = (l) => (Number.isFinite(l?.lat) && Number.isFinite(l?.lng) ? `${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}` : '');

/* ── Edición: valores y parche ─────────────────────────────────────────────────────────────────── */
/** Nombre individual de un recuerdo tal como se muestra: `store.titleOf` (v2: `title`; legacy: el `album` histórico) o, sin almacén, `album`. */
export function nameOf(store, item) {
  try { if (typeof store?.titleOf === 'function') return String(store.titleOf(item) ?? ''); } catch { /* se usa el respaldo */ }
  return collapse(item?.album);
}

/**
 * Valores comparables de un recuerdo: espacios al borde fuera, fecha de 10 caracteres. `title` = nombre del recuerdo: en v2 solo se
 * recorta (es texto libre); en legacy (donde ES el álbum) también se colapsan los espacios internos. `albumId` solo existe en v2
 * (null = sin álbum); si no se indica, el valor no entra en la comparación ni en el parche.
 * @param {{ title?: string, albumId?: string|null, place?: string, date?: string, caption?: string }} [v]
 * @param {{ v2?: boolean }} [o]
 */
export function editValues({ title, albumId, place, date, caption } = {}, { v2 = false } = {}) {
  const out = { title: v2 ? String(title ?? '').trim() : collapse(title), place: String(place ?? '').trim(), date: String(date ?? '').slice(0, 10), caption: String(caption ?? '').trim() };
  if (albumId !== undefined) out.album_id = albumId === null || albumId === '' ? null : String(albumId);
  return out;
}

/**
 * Parche mínimo de una edición: SOLO lo que cambió respecto del original (vacío = null). La ubicación va en bloque (map_*).
 * `title` es el nombre del recuerdo (el almacén lo lleva a `album` en legacy) y `album_id` el álbum (null = sacarlo del álbum).
 * Nunca incluye autor, fecha de subida, id ni archivo: lo único que existe aquí son los campos editables.
 * @param {{ orig: object, next: object, origLoc?: object|null, nextLoc?: object|null }} o  orig/next ya normalizados (editValues)
 */
export function editPatch({ orig, next, origLoc = null, nextLoc = null }) {
  const patch = {};
  if (next.title !== orig.title) patch.title = next.title || null;
  if ('album_id' in next && 'album_id' in orig && next.album_id !== orig.album_id) patch.album_id = next.album_id;
  if (next.place !== orig.place) patch.place = next.place || null;
  if (next.date !== orig.date) patch.date = next.date || null;
  if (next.caption !== orig.caption) patch.caption = next.caption || null;
  if (!sameLoc(nextLoc, origLoc)) {
    patch.map_location = nextLoc?.label || null;
    patch.map_lat = Number.isFinite(nextLoc?.lat) ? nextLoc.lat : null;
    patch.map_lng = Number.isFinite(nextLoc?.lng) ? nextLoc.lng : null;
  }
  return patch;
}

/* ── Campo con etiqueta, ayuda y error ─────────────────────────────────────────────────────────── */
export function fieldShell(id, labelText) {
  const help = h('p', { class: 'gf-help', id: `${id}-help` });
  const err = h('p', { class: 'gf-error', id: `${id}-err`, role: 'alert', hidden: true });
  const slot = h('div', { class: 'gf-slot' });
  const root = h('div', { class: 'gf-field' }, h('label', { class: 'gf-label', for: id }, labelText), slot, help, err);
  let control = null;
  return {
    root, slot, help, err,
    attach(el, { append = true } = {}) { control = el; el.setAttribute('aria-describedby', `${id}-help ${id}-err`); if (append) slot.append(el); return el; },
    setHelp(t) { help.textContent = t || ''; help.hidden = !t; },
    setError(msg) {
      err.textContent = msg || '';
      err.hidden = !msg;
      if (!control) return;
      if (msg) control.setAttribute('aria-invalid', 'true'); else control.removeAttribute('aria-invalid');
    },
  };
}

/**
 * Combobox accesible (nombre/álbum histórico y lugar): campo de texto + lista de sugerencias reales.
 * @param {object} o
 * @param {Function} [o.options]        () => [{ value, hint? }] (se filtra por lo escrito)
 * @param {Function} [o.source]         (texto, todas) => [{ value, hint?, kind?, label? }]: sustituye a `options` (el origen filtra y ordena).
 *                                      Una opción `kind: 'create'` es la acción «Crear “…”» (va al final, lleva icono y fondo lavanda).
 * @param {Function} [o.hasOptions]     () => ¿hay algo que desplegar? (muestra u oculta el botón de la flecha; por omisión, options().length)
 * @param {Function} [o.onSelect]       (opción) => elegir una sugerencia a su manera (por omisión pone `value` en el campo)
 * @param {Function} [o.onChange]       cambió el texto (por escribir o por elegir una sugerencia)
 * @param {Function} [o.onEnter]        Enter sin sugerencia resaltada (si se da, Enter NO envía el formulario)
 * @param {string}   [o.enterKeyHint]   texto de la tecla Enter del teclado virtual («next»…)
 * @param {boolean}  [o.openOnFocus]    abrir la lista al enfocar el campo vacío con puntero fino (por omisión sí)
 * @param {object}   [ctx]
 * @param {Array}    [ctx.registry]     aquí se registra el combo (para cerrar sus listas con Esc)
 * @param {AbortSignal} [ctx.signal]    al abortarse se retiran TODAS las escuchas del combo
 */
export function makeCombo({ id, label, placeholder, value, options = null, source = null, hasOptions = null, maxlength, toggleLabel, onChange, onEnter, onSelect = null, enterKeyHint, openOnFocus = true }, { registry = null, signal = null } = {}) {
  const opt = signal ? { signal } : undefined;
  const shell = fieldShell(id, label);
  const input = h('input', {
    id, class: 'gf-input', type: 'text', role: 'combobox', autocomplete: 'off', placeholder, value, maxlength, enterkeyhint: enterKeyHint,
    'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': `${id}-list`,
  });
  const toggle = h('button', { type: 'button', class: 'gf-input__action gf-input__action--icon', 'aria-label': toggleLabel, tabindex: '-1' });
  toggle.append(icon('chevronDown'));
  const list = h('ul', { class: 'gf-suggest', id: `${id}-list`, role: 'listbox', 'aria-label': label, hidden: true });
  let shown = []; let idx = -1;

  const anyOptions = () => (hasOptions ? !!hasOptions() : (options?.().length || 0) > 0);
  const refreshToggle = () => { toggle.hidden = !anyOptions(); };

  function candidates(all) {
    if (source) return (source(input.value, all) || []).slice(0, MAX_SUGGESTIONS + 1);
    const q = all ? '' : norm(input.value);
    return (options?.() || []).filter((o) => !q || norm(o.value).includes(q)).slice(0, MAX_SUGGESTIONS);
  }

  function close() {
    list.hidden = true; idx = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function paint(all) {
    shown = candidates(all);
    const q = norm(input.value);
    if (!shown.length || (!all && shown.length === 1 && shown[0].kind !== 'create' && norm(shown[0].value) === q)) { close(); return; }
    list.replaceChildren(...shown.map((o, i) => {
      const li = o.kind === 'create'
        ? h('li', { class: 'gf-suggest__item gf-suggest__item--create', role: 'option', id: `${id}-opt-${i}`, 'aria-selected': 'false' },
          icon('mapPin'), h('span', { class: 'gf-suggest__text' }, o.label || o.value))
        : h('li', { class: 'gf-suggest__item', role: 'option', id: `${id}-opt-${i}`, 'aria-selected': 'false' },
          h('span', { class: 'gf-suggest__text' }, o.value),
          o.hint ? h('span', { class: 'gf-suggest__hint' }, o.hint) : null);
      li.addEventListener('mousedown', (e) => e.preventDefault(), opt);
      li.addEventListener('click', () => choose(i), opt);
      return li;
    }));
    list.hidden = false; idx = -1;
    input.setAttribute('aria-expanded', 'true');
  }
  function highlight(i) {
    const lis = [...list.children];
    if (!lis.length) return;
    idx = (i + lis.length) % lis.length;
    lis.forEach((li, k) => li.setAttribute('aria-selected', String(k === idx)));
    input.setAttribute('aria-activedescendant', lis[idx].id);
    lis[idx].scrollIntoView({ block: 'nearest' });
  }
  function choose(i) {
    const o = shown[i];
    if (!o) return;
    if (onSelect) onSelect(o); else input.value = o.value;
    close();
    onChange?.();
  }
  input.addEventListener('input', () => { onChange?.(); if (document.activeElement === input) paint(false); }, opt);
  input.addEventListener('focus', () => {
    refreshToggle();
    if (openOnFocus && !input.value && matchMedia('(pointer: fine)').matches) paint(true);
  }, opt);
  input.addEventListener('blur', () => close(), opt);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) paint(!input.value); highlight(idx + 1); }
    else if (e.key === 'ArrowUp') { if (!list.hidden) { e.preventDefault(); highlight(idx - 1); } }
    else if (e.key === 'Enter' && !e.isComposing) {
      if (!list.hidden && idx >= 0) { e.preventDefault(); choose(idx); }
      else if (onEnter) { e.preventDefault(); close(); onEnter(); }
    }
    else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); close(); }
  }, opt);
  toggle.addEventListener('mousedown', (e) => e.preventDefault(), opt);
  toggle.addEventListener('click', () => { if (!list.hidden) { close(); return; } if (matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true }); paint(true); }, opt);

  const wrap = h('div', { class: 'gf-input-wrap gf-input-wrap--combo' }, input, toggle);
  shell.attach(input, { append: false });
  shell.slot.replaceChildren(wrap, list);
  refreshToggle();
  const combo = { ...shell, input, close, isOpen: () => !list.hidden, refreshToggle };
  registry?.push(combo);
  return combo;
}

/* ══════════════════════════════════════════════════════════════════════════════════════════════════
   LUGAR — escribir libremente, elegir uno que ya existe o crear uno nuevo (solo texto: no hay tabla de lugares)
   ══════════════════════════════════════════════════════════════════════════════════════════════════ */

/**
 * Catálogo de lugares del almacén (store.places / matchPlaces / resolvePlace / suggestLocationFor). Si el almacén no los tiene (un
 * doble de pruebas), se arma el mismo catálogo con places.js a partir de los recuerdos cargados: nunca se piden datos a la red.
 */
export function placesApi(store) {
  if (typeof store?.places === 'function' && typeof store?.matchPlaces === 'function' && typeof store?.resolvePlace === 'function') {
    return {
      places: () => store.places(),
      match: (q, o) => store.matchPlaces(q, o),
      resolve: (t) => store.resolvePlace(t),
      suggest: (it, name) => (typeof store.suggestLocationFor === 'function' ? store.suggestLocationFor(it, name) : suggestCatalog(store.places(), it, name)),
    };
  }
  let memo = null; let memoItems = null;
  const cat = () => {
    const items = store?.getState?.().items || [];
    if (memoItems !== items) { memo = buildPlaceCatalog(items); memoItems = items; }
    return memo;
  };
  return {
    places: cat,
    match: (q, o) => matchCatalog(cat(), q, o),
    resolve: (t) => resolvePlaceInput(cat(), t),
    suggest: (it, name) => suggestCatalog(cat(), it, name),
  };
}

/**
 * Campo «Lugar»: combobox con los lugares que ya usamos (filtrados al escribir) y, cuando lo escrito es un lugar NUEVO, una acción
 * final «Crear “…”» (role=option, alcanzable con el teclado). NADA se guarda aquí: elegir «Crear» solo deja el nombre en el campo y se
 * guarda con el recuerdo. Si lo escrito coincide con uno existente (espacios, mayúsculas, acentos), se usa SU grafía.
 * Con un lugar que ya tiene coordenadas y un recuerdo SIN ubicación, ofrece «Usar la ubicación de “…”» (acción explícita; nunca pisa
 * una ubicación existente).
 * @param {object} o
 * @param {object} o.store
 * @param {string} o.id
 * @param {string} [o.value]                  lugar inicial
 * @param {() => boolean} [o.hasLocation]     ¿el formulario ya tiene una ubicación (guardada o pendiente)?
 * @param {(loc: {label:string,lat:number,lng:number}) => void} [o.onUseLocation]  el usuario eligió reutilizar la ubicación del lugar
 * @param {string} [o.newNote]                aviso bajo el campo cuando el lugar es nuevo
 */
export function createPlaceField({
  store, id, value = '', label = 'Lugar', signal = null, registry = null, onChange = null, onEnter = null, enterKeyHint = 'next',
  hasLocation = () => false, onUseLocation = null, newNote = 'Lugar nuevo. Se guardará con este recuerdo.',
}) {
  const api = placesApi(store);
  let initial = String(value ?? '');
  let initialTrim = initial.trim();
  let createdKey = '';

  const createOption = (typed) => {
    if (api.resolve(typed).kind !== 'new') return null;
    const v = validatePlaceName(typed);
    return v.ok ? { kind: 'create', value: v.name, label: `Crear “${v.name}”` } : null;
  };

  const combo = makeCombo({
    id, label, placeholder: '¿Dónde fue?', value: initial, maxlength: Math.max(PLACE_NAME_MAX, initial.length), toggleLabel: 'Ver lugares que ya usamos',
    enterKeyHint,
    hasOptions: () => api.places().length > 0,
    source: (q, all) => {
      const found = api.match(all ? '' : q, { limit: MAX_SUGGESTIONS }).map((p) => ({ value: p.name }));
      const make = createOption(input.value);
      return make ? [...found, make] : found;
    },
    onSelect: (o) => { input.value = o.value; if (o.kind === 'create') createdKey = placeKey(o.value); },
    onChange: () => { combo.setError(''); refresh(); onChange?.(); },
    onEnter,
  }, { registry, signal });
  const { input } = combo;

  const reuseLabel = h('span', { class: 'gf-reuse__text' });
  const reuseBtn = h('button', { type: 'button', class: 'gf-pill gf-reuse' }, icon('mapPin'), reuseLabel);
  const reuseRow = h('div', { class: 'gf-reuse-row', hidden: true }, reuseBtn);
  combo.root.append(reuseRow);
  let reuseLoc = null;
  reuseBtn.addEventListener('click', () => {
    if (!reuseLoc) return;
    const loc = reuseLoc;
    onUseLocation?.({ label: String(loc.label || ''), lat: Number(loc.lat), lng: Number(loc.lng) });
    refresh();
    input.focus({ preventScroll: true });
  }, signal ? { signal } : undefined);

  /** Lo que se guardaría con lo escrito: lo original si no se tocó; la grafía existente si coincide; el texto limpio si es nuevo. */
  function getValue() {
    const typed = input.value.trim();
    if (typed === initialTrim) return typed;
    const r = api.resolve(typed);
    if (r.kind === 'empty') return '';
    if (r.kind === 'existing' && !r.exact) return r.name;
    return validatePlaceName(typed).name || typed;
  }

  /** ¿Se puede guardar? (vacío vale; solo se rechaza un nombre demasiado largo). */
  function validate() {
    const typed = input.value;
    if (!typed.trim() || typed.trim() === initialTrim) { combo.setError(''); return true; }
    const v = validatePlaceName(typed);
    combo.setError(v.ok ? '' : v.error);
    return v.ok;
  }

  function refresh() {
    const typed = input.value;
    const r = api.resolve(typed);
    let text = '';
    if (typed.trim() !== initialTrim) {
      if (r.kind === 'new' && createdKey && r.key === createdKey) text = newNote;
      else if (r.kind === 'existing' && !r.exact) text = `Ya existe «${r.name}»: se guardará con ese nombre.`;
    }
    combo.setHelp(text);
    reuseLoc = null;
    if (r.kind === 'existing' && !hasLocation()) {
      const s = api.suggest(null, r.name);
      if (s?.reusable && s.location) reuseLoc = s.location;
    }
    if (reuseLoc) reuseLabel.textContent = `Usar la ubicación de “${r.name}”`;
    reuseRow.hidden = !reuseLoc;
    combo.refreshToggle();
  }

  /** Vuelve al valor original (cancelar). */
  function reset() {
    input.value = initial; createdKey = ''; combo.setError(''); combo.close(); refresh();
  }
  /** Lo guardado pasa a ser lo original (tras guardar). */
  function rebase(v) {
    initial = String(v ?? ''); initialTrim = initial.trim();
    reset();
  }

  refresh();
  return { ...combo, getValue, validate, refresh, reset, rebase };
}

/* ══════════════════════════════════════════════════════════════════════════════════════════════════
   ÁLBUM — selector compacto («Sin álbum» + álbumes existentes) con «Crear álbum» en línea
   ══════════════════════════════════════════════════════════════════════════════════════════════════ */

// Iconos de carpeta propios del selector (trazo lineal Lucide, ISC): no hace falta ampliar el sprite compartido.
const FOLDER_PATH = '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>';
const GLYPHS = { folder: FOLDER_PATH, folderPlus: `<path d="M12 10v6"/><path d="M9 13h6"/>${FOLDER_PATH}` };
function glyph(name, cls = '') {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="zg-icon ${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${GLYPHS[name]}</svg>`;
  return t.content.firstElementChild;
}

/**
 * Selector de álbum (v2). Elegir una opción solo cambia el valor del formulario; «Crear álbum» despliega un campo corto y deja el álbum
 * nuevo PENDIENTE («Nuevo álbum: X»): no existe hasta que el anfitrión llama a `ensureCreated()` (al guardar). Cancelar no deja nada.
 * @param {object} o
 * @param {object} o.store                  necesita albums(), albumById(), getState().albums, createAlbum()
 * @param {string} o.id
 * @param {string|null} [o.initialId]       álbum actual (null = sin álbum)
 * @param {string} [o.saveNote]             aviso mientras hay un álbum pendiente
 * @param {(msg: string) => void} [o.say]   anuncio para lectores de pantalla
 * @param {Function} [o.onChange]           cambió el valor
 * @param {Function} [o.onEnter]            Enter sobre el selector cerrado (pasa al siguiente campo)
 */
export function createAlbumField({
  store, id, label = 'Álbum o carpeta', initialId = null, saveNote = 'Se creará al guardar los cambios.', signal = null, registry = null,
  onChange = null, onEnter = null, say = null,
}) {
  const opt = signal ? { signal } : undefined;
  const norm0 = (v) => (v === null || v === undefined || v === '' ? null : String(v));
  let orig = norm0(initialId);
  let cur = orig;            // id elegido (null = sin álbum)
  let pending = '';          // nombre del álbum nuevo que se creará al guardar
  let shown = []; let idx = -1;
  let typed = ''; let typedTimer = null;
  let retrying = false;
  signal?.addEventListener('abort', () => clearTimeout(typedTimer), { once: true });

  const shell = fieldShell(id, label);
  const input = h('input', {
    id, class: 'gf-input gf-album__input', type: 'text', readonly: true, role: 'combobox', autocomplete: 'off', 'aria-haspopup': 'listbox',
    'aria-expanded': 'false', 'aria-controls': `${id}-list`, enterkeyhint: 'next',
  });
  const toggle = h('button', { type: 'button', class: 'gf-input__action gf-input__action--icon gf-album__toggle', 'aria-label': 'Ver álbumes', tabindex: '-1' }, icon('chevronDown'));
  const lead = h('span', { class: 'gf-input__lead gf-album__lead', 'aria-hidden': 'true' }, glyph('folder'));
  const list = h('ul', { class: 'gf-suggest gf-album__list', id: `${id}-list`, role: 'listbox', 'aria-label': label, hidden: true });
  shell.attach(input, { append: false });
  shell.slot.replaceChildren(h('div', { class: 'gf-input-wrap gf-input-wrap--combo gf-album__wrap' }, lead, input, toggle), list);
  shell.root.classList.add('gf-albfield');

  const status = () => store.getState?.().albums?.status || 'idle';
  const albumList = () => { try { return (store.albums?.() || []).filter((a) => !a.legacy); } catch { return []; } };
  const nameFor = (aid) => { try { return store.albumById?.(aid)?.name || ''; } catch { return ''; } };
  const available = () => status() !== 'unsupported';

  function labelNow() {
    if (pending) return `Nuevo álbum: ${pending}`;
    if (cur === null) return 'Sin álbum';
    return nameFor(cur) || (status() === 'ready' ? 'Álbum que ya no está' : 'Cargando…');
  }

  function buildOptions() {
    const out = [{ key: 'none', id: null, text: 'Sin álbum' }];
    if (pending) out.push({ key: 'pending', pending: true, id: null, text: `Nuevo álbum: ${pending}` });
    for (const a of albumList()) out.push({ key: a.id, id: a.id, text: a.name, hint: plural(a.count, 'foto', 'fotos') });
    return out;
  }
  const isCurrent = (o) => (o.pending ? !!pending : !pending && o.id === cur);

  /* ── Lista ── */
  const optionEls = () => [...list.querySelectorAll('[role="option"]')];
  function closeList() {
    list.hidden = true; idx = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function highlight(i) {
    const lis = optionEls();
    if (!lis.length) return;
    idx = (i + lis.length) % lis.length;
    lis.forEach((li, k) => li.setAttribute('aria-selected', String(k === idx)));
    input.setAttribute('aria-activedescendant', lis[idx].id);
    lis[idx].scrollIntoView({ block: 'nearest' });
  }
  function openList(at = 'current') {
    shown = buildOptions();
    const st = status();
    const lis = shown.map((o, i) => {
      const li = h('li', { class: 'gf-suggest__item gf-album__opt', role: 'option', id: `${id}-opt-${i}`, 'aria-selected': 'false' },
        glyph(o.pending ? 'folderPlus' : 'folder', 'gf-album__optico'),
        h('span', { class: 'gf-suggest__text' }, o.text),
        o.hint ? h('span', { class: 'gf-suggest__hint' }, o.hint) : null,
        isCurrent(o) ? icon('check', 'gf-album__check') : null);
      if (isCurrent(o)) li.dataset.current = 'true';
      li.addEventListener('mousedown', (e) => e.preventDefault(), opt);
      li.addEventListener('click', () => choose(i), opt);
      return li;
    });
    const note = st === 'loading' || st === 'idle' ? 'Cargando álbumes…' : st === 'error' ? 'No se pudieron cargar los álbumes.' : (albumList().length ? '' : 'Todavía no hay álbumes: crea el primero abajo.');
    list.replaceChildren(...lis, ...(note ? [h('li', { class: 'gf-suggest__note', role: 'presentation' }, note)] : []));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    const cu = shown.findIndex(isCurrent);
    highlight(at === 'first' ? 0 : at === 'last' ? shown.length - 1 : Math.max(0, cu));
  }
  function choose(i) {
    const o = shown[i];
    if (!o) return;
    if (!o.pending) { cur = o.id; pending = ''; }
    closeList();
    paint();
    say?.(`Álbum: ${o.text}`);
    onChange?.();
  }

  /* ── Estado visible ── */
  const retryBtn = h('button', { type: 'button', class: 'gf-album__retry' }, 'Reintentar');
  function paintHelp() {
    const st = status();
    if (st === 'error') { shell.help.replaceChildren('No pudimos cargar los álbumes. ', retryBtn); shell.help.hidden = false; return; }
    shell.setHelp(pending ? saveNote : '');
  }
  function paint() {
    input.value = labelNow();
    shell.root.hidden = !available();
    paintHelp();
  }
  retryBtn.addEventListener('click', async () => {
    if (retrying) return;
    retrying = true;
    shell.help.replaceChildren('Cargando álbumes…');
    try { await store.ensureAlbums?.({ force: true }); } catch { /* el estado ya cuenta el fallo */ }
    retrying = false;
    paint();
  }, opt);

  /* ── Teclado y ratón del selector ── */
  const toggleList = () => { if (!list.hidden) closeList(); else openList(); };
  input.addEventListener('click', toggleList, opt);
  toggle.addEventListener('mousedown', (e) => e.preventDefault(), opt);
  toggle.addEventListener('click', () => { if (matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true }); toggleList(); }, opt);
  input.addEventListener('blur', () => closeList(), opt);
  input.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'ArrowDown') { e.preventDefault(); if (list.hidden) openList(); else highlight(idx + 1); }
    else if (k === 'ArrowUp') { e.preventDefault(); if (list.hidden) openList(); else highlight(idx - 1); }
    else if (k === 'Home' && !list.hidden) { e.preventDefault(); highlight(0); }
    else if (k === 'End' && !list.hidden) { e.preventDefault(); highlight(optionEls().length - 1); }
    else if (k === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (!list.hidden && idx >= 0) choose(idx);
      else if (list.hidden && onEnter) onEnter();
      else if (list.hidden) openList();
    }
    else if (k === ' ' && !e.isComposing) { e.preventDefault(); if (list.hidden) openList(); else if (idx >= 0) choose(idx); }
    else if (k === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); closeList(); }
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      typed = (typed + k).toLowerCase();
      clearTimeout(typedTimer);
      typedTimer = setTimeout(() => { typed = ''; }, 700);
      if (list.hidden) openList();
      const n = optionEls().length;
      const start = typed.length === 1 ? idx + 1 : Math.max(idx, 0);
      for (let step = 0; step < n; step += 1) {
        const j = (start + step) % n;
        if (norm(shown[j]?.text).startsWith(norm(typed))) { highlight(j); break; }
      }
    }
  }, opt);

  /* ── Crear álbum en línea ── */
  const openBtn = h('button', { type: 'button', class: 'gf-newalb__open', 'aria-controls': `${id}-new`, 'aria-expanded': 'false' }, glyph('folderPlus'), h('span', null, 'Crear álbum'));
  const nameIn = h('input', {
    type: 'text', id: `${id}-newname`, class: 'gf-input gf-newalb__input', maxlength: String(ALBUM_NAME_MAX), placeholder: 'Nombre del álbum', autocomplete: 'off',
    enterkeyhint: 'done', 'aria-label': 'Nombre del álbum nuevo', 'aria-describedby': `${id}-newerr`,
  });
  const goBtn = h('button', { type: 'button', class: 'gf-newalb__go' }, 'Crear');
  const noBtn = h('button', { type: 'button', class: 'gf-newalb__cancel', 'aria-label': 'Cancelar el álbum nuevo' }, icon('x'));
  const nerr = h('p', { class: 'gf-error gf-newalb__err', id: `${id}-newerr`, role: 'alert', hidden: true });
  const panel = h('div', { class: 'gf-newalb__panel', id: `${id}-new`, role: 'group', 'aria-label': 'Crear un álbum nuevo', hidden: true },
    h('div', { class: 'gf-newalb__fields' }, nameIn, goBtn, noBtn), nerr);
  shell.root.append(h('div', { class: 'gf-newalb' }, openBtn, panel));

  const panelOpen = () => !panel.hidden;
  function setNewError(msg) {
    nerr.textContent = msg || ''; nerr.hidden = !msg;
    if (msg) nameIn.setAttribute('aria-invalid', 'true'); else nameIn.removeAttribute('aria-invalid');
  }
  function openPanel() {
    if (panelOpen()) return;
    closeList();
    panel.hidden = false; openBtn.hidden = true; openBtn.setAttribute('aria-expanded', 'true');
    nameIn.value = pending;
    setNewError('');
    nameIn.focus({ preventScroll: true });
    nameIn.scrollIntoView({ block: 'nearest' });
  }
  function closePanel({ focus = false } = {}) {
    const had = panelOpen();
    const inside = panel.contains(document.activeElement);
    panel.hidden = true; openBtn.hidden = false; openBtn.setAttribute('aria-expanded', 'false');
    setNewError('');
    nameIn.value = '';
    if (had && (focus || inside)) openBtn.focus({ preventScroll: true });
  }
  function confirmNew() {
    const v = validateAlbumName(nameIn.value, albumList());
    if (!v.ok) { setNewError(v.error); nameIn.focus({ preventScroll: true }); return false; }
    pending = v.name; cur = null;
    panel.hidden = true; openBtn.hidden = false; openBtn.setAttribute('aria-expanded', 'false');
    setNewError(''); nameIn.value = '';
    paint();
    say?.(`Álbum nuevo: ${pending}. ${saveNote}`);
    onChange?.();
    input.focus({ preventScroll: true });
    return true;
  }
  openBtn.addEventListener('click', openPanel, opt);
  goBtn.addEventListener('click', confirmNew, opt);
  noBtn.addEventListener('click', () => closePanel({ focus: true }), opt);
  nameIn.addEventListener('input', () => {
    if (!nameIn.value.trim()) { setNewError(''); return; }
    const v = validateAlbumName(nameIn.value, albumList());
    setNewError(v.ok ? '' : v.error);
  }, opt);
  nameIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); confirmNew(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePanel({ focus: true }); }
  }, opt);

  /* ── Crear de verdad (al guardar) ── */
  /**
   * Si hay un álbum pendiente lo crea (store.createAlbum). Con «ya existe» usa el existente. Al crearse, la selección pasa a ser ese
   * álbum: reintentar un guardado fallido NO lo vuelve a crear. → { ok:true, id } | { ok:false, error, code }
   */
  async function ensureCreated() {
    if (!pending) return { ok: true, id: cur };
    let res;
    try { res = await store.createAlbum({ name: pending }); } catch (e) { res = { ok: false, error: 'No se pudo crear el álbum. Revisa tu conexión e inténtalo de nuevo.', code: 'create_failed' }; }
    if (res?.ok && res.album) { cur = String(res.album.id); pending = ''; paint(); return { ok: true, id: cur, created: true }; }
    if (res?.code === 'duplicate_name') {
      // Ya existe (alguien lo creó mientras tanto): se usa ese. Si el almacén no dijo cuál, se vuelve a leer la lista y se busca por nombre.
      const find = () => albumList().find((a) => norm(a.name) === norm(pending))?.id;
      let dupId = res.duplicateId ?? find();
      if ((dupId === undefined || dupId === null) && typeof store.ensureAlbums === 'function') {
        try { await store.ensureAlbums({ force: true }); } catch { /* sin lista no hay forma de saber cuál es */ }
        dupId = find();
      }
      if (dupId !== undefined && dupId !== null) { cur = String(dupId); pending = ''; paint(); return { ok: true, id: cur, existing: true }; }
    }
    return { ok: false, error: res?.error || 'No se pudo crear el álbum.', code: res?.code || 'create_failed' };
  }

  const api = {
    root: shell.root, input, available,
    getValue: () => (pending ? PENDING_ALBUM : cur),
    isPending: () => !!pending,
    pendingName: () => pending,
    focus: () => input.focus({ preventScroll: true }),
    /** Vuelve a pintar desde el almacén (llegaron los álbumes); si la lista está abierta, también la lista. */
    refresh() { paint(); if (!list.hidden) openList(); },
    ensureCreated,
    /** Lo guardado pasa a ser lo original. */
    rebase() { orig = cur; paint(); },
    /** Vuelve al álbum original y descarta un álbum pendiente. */
    restore() { cur = orig; pending = ''; closeList(); closePanel(); paint(); },
    isOpen: () => !list.hidden || panelOpen(),
    close() { closeList(); closePanel(); },
  };
  registry?.push(api);
  paint();
  return api;
}
