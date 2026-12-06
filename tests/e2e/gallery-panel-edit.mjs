// Pruebas del editor embebible de un recuerdo (Misión 03.1, agente F): createMemoryEditor de app/gallery/form.js.
// Uso:  node tests/e2e/gallery-panel-edit.mjs      (capturas en .artifacts/runs/<ejecución>/gallery-panel-edit/)
// Se monta el editor en un anfitrión de laboratorio dentro de la página (un panel blanco o una hoja inferior, como hará el visor) con el
// almacén REAL, photo-service real y el Supabase simulado del arnés (sesión sembrada, tabla photos en memoria): así se comprueba de
// verdad qué PATCH sale hacia la base de datos (solo lo que cambió; jamás autor, fecha de subida, id ni archivo).
// El selector de ubicación es un doble inyectado en casi todas las pruebas y el real (Leaflet simulado) en una. Nada sale a producción.
// Dos bloques: LEGACY (base de datos sin migrar: el nombre ES el álbum, como siempre) y V2 (nombre y álbum independientes, «Crear álbum» en
// línea y lugar creable; capturas en .artifacts/runs/<ejecución>/f2/). Filtro:  ONLY=legacy node tests/e2e/gallery-panel-edit.mjs   |   ONLY=v2 …
import fs from 'node:fs';
import path from 'node:path';
import { launch, REPO, makePhotos, outDir } from './lib/harness.mjs';

const OUT = outDir('gallery-panel-edit');
const shot = (pg, name, opts) => pg.shot(path.join(OUT, `${name}.png`), opts);

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 400)}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };
const J = (v) => JSON.stringify(v);
const ONLY = process.env.ONLY || '';

/* ── Datos simulados con casos concretos (la base de datos del arnés se siembra con ellos) ───────── */
const LONG = Array.from({ length: 40 }, (_, i) => `Línea ${i + 1} de un mensaje muy largo que ocupa varias líneas dentro del panel 💜`).join('\n');
function dataset() {
  const base = makePhotos(24, { seed: 5 });
  const set = (id, over) => Object.assign(base.find((p) => p.id === id), over);
  set(1, { album: 'Parque Fraternidad', place: 'Mosquera 🌷', date: '2026-03-14', caption: 'Primera línea\nSegunda línea 💜', map_location: 'Parque Fraternidad, Mosquera', map_lat: 4.7061, map_lng: -74.2301, created_by: 'u2', author_name: 'Ella', author_email: 'ella@example.com', created_at: '2026-01-12T10:30:00.000Z' });
  set(2, { album: 'Parque Fraternidad' });
  set(3, { album: 'Parque Fraternidad' });
  set(4, { album: 'parque  fraternidad' });           // grafía distinta del mismo álbum: tocar OTRO campo no debe reescribirla
  set(5, { album: null, place: null, date: null, caption: null, map_location: null, map_lat: null, map_lng: null, created_by: 'u1', author_name: 'Prueba' });
  set(6, { album: 'Viaje a Cartagena 🌴', caption: LONG });
  set(7, { created_by: null, author_name: null, author_email: null, created_at: null }); // sin autor ni fecha de subida históricos
  set(8, { album: 'Noche de lluvia', place: 'Chía', date: '2026-02-01' });
  set(9, { album: 'Noche de lluvia' });
  set(10, { album: 'Noche de lluvia' });
  set(12, { album: 'casa  de   campo' });     // grafía distinta del mismo álbum: tocar OTRO campo no debe reescribirla
  set(13, { album: 'Casa de campo' });
  set(11, { album: 'Un nombre muy largo para un álbum que no cabe en una sola línea del panel de edición del recuerdo', place: 'Un lugar con un nombre larguísimo, en las afueras de un pueblo que casi nadie conoce', caption: 'Corto', map_location: 'Carrera 100 con calle 200, barrio Las Palmas, Chía, Cundinamarca, Colombia', map_lat: 4.8582, map_lng: -74.0586 });
  return base;
}
const EDITABLE = new Set(['album', 'place', 'date', 'caption', 'map_location', 'map_lat', 'map_lng']); // columnas de una base de datos sin migrar

/* ── Código que se ejecuta DENTRO de la página ────────────────────────────────────────────────── */
async function pageSetup() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const [mod, styles, storeMod, picker] = await Promise.all([import('/app/gallery/form.js'), import('/app/gallery/styles.js'), import('/app/gallery/store.js'), import('/app/gallery/map-picker.js')]);
  await styles.galleryStyles();
  const store = storeMod.store;
  await store.init();
  const fe = (window.__fe = { mod, store, picker, sleep, dirty: [], busy: [], saved: [], cancelled: 0, confirms: [], confirmAnswer: true, picks: [], nextPick: undefined, ed: null, host: null, scroll: null, mountMs: 0, escSeen: 0 });
  fe.search = async () => [
    { label: 'Parque Fraternidad', subtitle: 'Parque Fraternidad, Mosquera, Cundinamarca, Colombia', lat: 4.7061, lng: -74.2301 },
    { label: 'Parque Principal', subtitle: 'Parque Principal, Funza, Cundinamarca, Colombia', lat: 4.716, lng: -74.2113 },
  ];
  fe.reverse = async (lat, lng) => ({ label: 'Calle 5, Mosquera', lat, lng });
  fe.reset = () => { fe.dirty.length = 0; fe.busy.length = 0; fe.saved.length = 0; fe.cancelled = 0; fe.confirms.length = 0; fe.confirmAnswer = true; fe.picks.length = 0; fe.nextPick = undefined; fe.escSeen = 0; };

  const mk = (kind) => {
    const overlay = document.createElement('div');
    overlay.id = 'lab-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:99990;background:#100d1b;';
    const host = document.createElement('aside');
    host.id = 'lab-host';
    const sheet = kind === 'sheet';
    host.style.cssText = sheet
      ? 'position:fixed;left:0;right:0;bottom:0;z-index:99991;display:flex;flex-direction:column;box-sizing:border-box;max-height:calc(100dvh - 56px);background:#fff;border-radius:22px 22px 0 0;box-shadow:0 -8px 30px rgba(0,0,0,.3);overflow:hidden;'
      : `position:fixed;top:14px;right:14px;z-index:99991;display:flex;flex-direction:column;box-sizing:border-box;width:${fe.w || 380}px;max-height:calc(100dvh - 28px);background:#fff;border-radius:18px;overflow:hidden;`;
    const head = document.createElement('div');
    head.style.cssText = `padding:${sheet ? '14px 16px 0' : '20px 20px 0'};font:600 11px Poppins,sans-serif;letter-spacing:.08em;color:#59318b;`;
    head.textContent = 'NUESTRO RECUERDO (laboratorio)';
    const scroll = document.createElement('div');
    scroll.id = 'lab-scroll';
    scroll.style.cssText = `flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:${sheet ? '12px 16px 16px' : '12px 20px 18px'};`;
    return { overlay, host, head, scroll, sheet };
  };

  fe.unmount = () => { try { fe.ed?.destroy(); } catch { /* ya liberado */ } document.getElementById('lab-overlay')?.remove(); document.getElementById('lab-host')?.remove(); fe.ed = null; fe.host = null; fe.scroll = null; };
  fe.mount = (id, o = {}) => {
    fe.unmount();
    fe.w = o.w || 380;
    const item = store.get(id);
    const { overlay, host, head, scroll, sheet } = mk(o.kind || 'panel');
    const base = { ...(o.noAuth ? { store: { ...store, getState: () => ({ ...store.getState(), session: { authed: false } }) }, ensureAuthed: async () => false } : {}) };
    const deps = {
      confirm: async (q) => { fe.confirms.push(q); return fe.confirmAnswer; },
      ...(o.real ? { pickLocation: (p) => picker.pickLocation({ ...p, deps: { search: fe.search, reverse: fe.reverse } }) } : { pickLocation: async (p) => { fe.picks.push(p); return fe.nextPick === undefined ? null : fe.nextPick; } }),
      ...base,
    };
    const t0 = performance.now();
    const ed = mod.createMemoryEditor({
      item, showHeading: !!o.heading, confirmCancel: !!o.confirmCancel, deps,
      onDirtyChange: (d) => fe.dirty.push(d), onSaved: (it, info) => fe.saved.push({ it, info }), onCancel: () => { fe.cancelled++; }, onBusyChange: (b) => fe.busy.push(b),
    });
    fe.mountMs = performance.now() - t0;
    scroll.append(ed.body);
    if (sheet) { ed.footer.style.setProperty('--pe-pad-x', '16px'); ed.footer.style.setProperty('--pe-pad-bottom', 'calc(8px + env(safe-area-inset-bottom, 0px))'); }
    host.append(head, scroll, ed.footer);
    document.body.append(overlay, host);
    fe.ed = ed; fe.host = host; fe.scroll = scroll;
    return true;
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fe.escSeen++; });

  const rc = (e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, r: Math.round(r.right), b: Math.round(r.bottom) }; };
  fe.q = (s) => fe.host.querySelector(s);
  // Control de un campo por el texto de su etiqueta (en v2 el nombre ya no es un combobox).
  fe.f = (label) => { const l = [...fe.host.querySelectorAll('label.gf-label')].find((x) => x.textContent.trim() === label); return l ? document.getElementById(l.getAttribute('for')) : null; };
  fe.sel = (label) => { const e = fe.f(label); return e ? '#' + e.id : null; };
  fe.rect = (s) => { const e = s === '#lab-host' ? fe.host : fe.host.querySelector(s); return e ? rc(e) : null; };
  fe.values = () => ({
    name: fe.q('input[role=combobox]').value,
    date: fe.q('input[type=date]').value,
    place: fe.host.querySelectorAll('input[role=combobox]')[1].value,
    caption: fe.q('textarea').value,
  });
  // Elementos visibles que se salen del anfitrión por los lados (las listas de sugerencias flotantes no cuentan).
  fe.overflowers = () => {
    const hr = fe.host.getBoundingClientRect();
    return [...fe.host.querySelectorAll('*')].filter((e) => {
      if (e.closest('.gf-suggest') || e.closest('[hidden]') || e.closest('.gf-ed-sr')) return false;
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      return r.right > hr.right + 1 || r.left < hr.left - 1;
    }).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 30)}`);
  };
  fe.small = (min) => [...fe.host.querySelectorAll('button, input:not([type=checkbox]), textarea, label.gf-check')].filter((e) => !e.closest('[hidden]') && e.getClientRects().length)
    .map((e) => { const r = e.getBoundingClientRect(); return [`${e.tagName.toLowerCase()}.${String(e.className).replace(/zg-btn |gf-btn /g, '').slice(0, 26)}`, Math.round(r.width), Math.round(r.height)]; })
    .filter(([, w, h]) => h < min || w < min);
  return true;
}

/* ── Utilidades del lado de Node ──────────────────────────────────────────────────────────────── */
const H = '#lab-host';
const mount = async (pg, id, o = {}) => { await pg.eval(`window.__fe.reset(); window.__fe.mount(${id}, ${J(o)})`); await pg.sleep(150); };
const unmount = (pg) => pg.eval(`window.__fe.unmount()`);
const typeInto = async (pg, sel, text) => {
  await pg.eval(`(() => { const e = document.querySelector(${J(sel)}); e.focus(); if (e.select) e.select(); })()`);
  await pg.cdp.send('Input.insertText', { text });
  await pg.sleep(90);
};
const setVal = (pg, sel, value) => pg.eval(`(() => { const e = document.querySelector(${J(sel)}); e.value = ${J(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
const patches = (pg) => pg.requests.filter((r) => r.method === 'PATCH' && /\/rest\/v1\/photos/.test(r.path));
const allPatchBodies = [];
const patchIds = (pg) => patches(pg).map((r) => /id=eq\.(\d+)/.exec(r.search || r.url || '')?.[1]).map(Number);
const key = (pg, name, code, vk, mods = 0, text) => pg.cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, modifiers: mods, ...(text ? { text } : {}) })
  .then(() => pg.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, modifiers: mods })).then(() => pg.sleep(90));
const dbRow = (pg, id) => pg.db.photos.find((r) => String(r.id) === String(id));
const allConsole = []; const allBlocked = [];
const fresh = async (pg, w, h, mobile = false) => {
  allConsole.push(...pg.consoleLog); allBlocked.push(...pg.external.filter((e) => e.action === 'BLOCKED'));
  await pg.viewport(w, h, { dpr: 1, mobile });
  await pg.prepare({});
  await pg.goto('/');
  await pg.sleep(700);
  await pg.eval(`(${pageSetup.toString()})()`);
};
const collectPatches = (pg) => { for (const r of patches(pg)) allPatchBodies.push({ n: r.n, body: r.body }); };

/* ══════════════════════════════════════════════════════════════════════════════════════════════ */
const seed = dataset();
let pg = null;
async function legacySuite() {
  pg = await launch({ gzip: true, authed: true, photos: seed });
  try {
  await fresh(pg, 1440, 900);
  const authed = await pg.eval(`window.__fe.store.getState().session.authed && window.__fe.store.getState().items.length`);
  t('el almacén real arranca con sesión y con los recuerdos del Supabase simulado', authed >= 20, String(authed));

  /* ───────── Estructura: orden, etiquetas, sin zona de subida ni campos de autor/subida ───────── */
  await run('estructura', async () => {
    pg.clearRequests();
    await mount(pg, 1, { heading: true });
    t('montar el editor no hace NINGUNA petición a Supabase (ni siquiera lee)', pg.requests.length === 0, J(pg.requests.map((r) => `${r.method} ${r.path}`)));
    const mountMs = await pg.eval(`window.__fe.mountMs`);
    t(`montaje barato (${mountMs.toFixed(1)} ms medidos dentro de la página; tope 40 ms)`, mountMs < 40, String(mountMs));
    await shot(pg, '01-escritorio-1440-edicion-id1');
    const m = JSON.parse(await pg.eval(`JSON.stringify((() => {
      const fe = window.__fe; const q = (s) => fe.q(s); const labels = [...fe.host.querySelectorAll('.gf-editor .gf-label')].map((l) => l.textContent.trim());
      const ys = ['input[role=combobox]', 'input[type=date]', '.gf-field:nth-of-type(1)'].length;
      const ctl = [...fe.host.querySelectorAll('.gf-editor input:not([type=checkbox]), .gf-editor textarea')];
      const y = (el) => Math.round(el.getBoundingClientRect().y);
      const fields = { name: q('input[role=combobox]'), date: q('input[type=date]'), place: fe.host.querySelectorAll('input[role=combobox]')[1], msg: q('textarea'), loc: q('.gf-ed-loc') };
      const ids = [...fe.host.querySelectorAll('[id]')].map((e) => e.id);
      const labelFor = [...fe.host.querySelectorAll('label[for]')].map((l) => !!document.getElementById(l.getAttribute('for')));
      return { labels, nControls: ctl.length, y: Object.fromEntries(Object.entries(fields).map(([k, e]) => [k, y(e)])), file: !!fe.q('input[type=file]'), drop: !!fe.q('.gf-drop'), select: !!fe.q('select'),
        text: fe.host.textContent, dupIds: ids.length - new Set(ids).size, labelFor, heading: fe.q('.gf-editor__title')?.textContent.trim(), headFont: getComputedStyle(fe.q('.gf-editor__title')).fontFamily };
    })())`));
    t('orden de los campos: Nombre · Fecha · Lugar · Mensaje · Ubicación geográfica', J(m.labels) === J(['Nombre del recuerdo', 'Fecha del recuerdo', 'Lugar', 'Mensaje', 'Ubicación geográfica']), J(m.labels));
    t('el orden visual coincide con el del DOM (de arriba abajo)', m.y.name < m.y.date && m.y.date < m.y.place && m.y.place < m.y.msg && m.y.msg < m.y.loc, J(m.y));
    t('cuatro campos de texto (nombre, fecha, lugar, mensaje): sin duplicados', m.nControls === 4 && m.dupIds === 0, J([m.nControls, m.dupIds]));
    t('sin zona de subida, sin selector de archivo, sin lista desplegable de autor', !m.file && !m.drop && !m.select);
    t('sin autor ni fecha de subida entre los controles (solo etiquetas de los 5 campos)', !/Lo subió|Fecha de subida|Autor|Subido/i.test(m.text), m.text.slice(0, 200));
    t('cada etiqueta apunta a un control que existe (label for)', m.labelFor.length >= 4 && m.labelFor.every(Boolean), J(m.labelFor));
    t('cabecera interna opcional «Editando nuestro recuerdo» en Playfair (showHeading)', m.heading === 'Editando nuestro recuerdo' && /Playfair/.test(m.headFont), J([m.heading, m.headFont]));
    await mount(pg, 1);
    t('por omisión NO lleva cabecera interna (la pone el visor)', await pg.eval(`!window.__fe.q('.gf-editor__title')`));
    const v = JSON.parse(await pg.eval(`JSON.stringify(window.__fe.values())`));
    t('valores iniciales = los del recuerdo (nombre, fecha, lugar con emoji, mensaje con salto de línea)', v.name === 'Parque Fraternidad' && v.date === '2026-03-14' && v.place === 'Mosquera 🌷' && v.caption === 'Primera línea\nSegunda línea 💜', J(v));
    const loc = JSON.parse(await pg.eval(`JSON.stringify({ title: window.__fe.q('.gf-ed-loc__title').textContent, sub: window.__fe.q('.gf-ed-loc__sub').textContent, pick: window.__fe.q('.gf-ed-loc__pick').getAttribute('aria-label'), vis: window.__fe.q('.gf-ed-loc__pick').textContent.trim(), clear: !window.__fe.q('.gf-ed-loc__clear').hidden })`));
    t('con ubicación: nombre del punto, coordenadas «4.70610, -74.23010», «Cambiar ubicación» y quitar', loc.title === 'Parque Fraternidad, Mosquera' && loc.sub === '4.70610, -74.23010' && loc.pick === 'Cambiar ubicación' && /Cambiar ubicación/.test(loc.vis) && loc.clear, J(loc));
    await mount(pg, 5);
    const loc5 = JSON.parse(await pg.eval(`JSON.stringify({ title: window.__fe.q('.gf-ed-loc__title').textContent, subHidden: window.__fe.q('.gf-ed-loc__sub').hidden, pick: window.__fe.q('.gf-ed-loc__pick').getAttribute('aria-label'), clear: window.__fe.q('.gf-ed-loc__clear').hidden })`));
    t('sin ubicación: «Sin ubicación», «Elegir ubicación» y sin botón de quitar', loc5.title === 'Sin ubicación' && loc5.subHidden && loc5.pick === 'Elegir ubicación' && loc5.clear, J(loc5));
    const v5 = JSON.parse(await pg.eval(`JSON.stringify(window.__fe.values())`));
    t('un recuerdo sin datos abre con los campos vacíos (nunca «null» ni «undefined»)', v5.name === '' && v5.date === '' && v5.place === '' && v5.caption === '', J(v5));
    await mount(pg, 1);
    const f = JSON.parse(await pg.eval(`JSON.stringify((() => {
      const fe = window.__fe; const cs = (e) => getComputedStyle(e); const q = (s) => fe.q(s);
      const cancel = q('.gf-ed-cancel'); const save = q('.gf-ed-save'); const rc = (e) => e.getBoundingClientRect();
      const inputs = [...fe.host.querySelectorAll('.gf-editor .gf-input:not(textarea)')].map((e) => Math.round(rc(e).height * 10) / 10);
      return { cancel: [rc(cancel).x, rc(cancel).y, rc(cancel).width, rc(cancel).height], save: [rc(save).x, rc(save).y, rc(save).width, rc(save).height], cText: cancel.textContent.trim(), sText: save.textContent.trim(),
        cBg: cs(cancel).backgroundColor, cBorder: cs(cancel).borderColor, cBw: cs(cancel).borderTopWidth, sBg: cs(save).backgroundColor, sColor: cs(save).color, radius: cs(save).borderRadius, inputs,
        inputFont: parseFloat(cs(q('input[role=combobox]')).fontSize), labelFont: parseFloat(cs(q('.gf-label')).fontSize), inputBorder: cs(q('input[role=combobox]')).borderTopColor, inputBg: cs(q('input[role=combobox]')).backgroundColor, inputRadius: cs(q('input[role=combobox]')).borderRadius,
        btnFont: cs(save).fontFamily, footTop: rc(q('.gf-editfoot')).y, hostB: rc(fe.host).bottom, vh: innerHeight };
    })())`));
    t('«Cancelar» y «Guardar cambios» lado a lado, en la misma fila y de 44 px de alto', Math.abs(f.cancel[1] - f.save[1]) < 1.5 && f.cancel[0] < f.save[0] && f.cancel[3] === 44 && f.save[3] === 44 && f.cText === 'Cancelar' && f.sText === 'Guardar cambios', J(f));
    t('«Cancelar» fondo blanco con borde delicado y «Guardar» fondo morado #7945B8', f.cBg === 'rgb(255, 255, 255)' && f.cBw === '1px' && f.sBg === 'rgb(121, 69, 184)', J([f.cBg, f.cBw, f.sBg]));
    t('campos blancos de 44 px, radio 12, Poppins, etiquetas de 13 px', f.inputs.every((h) => h === 44) && f.inputBg === 'rgb(255, 255, 255)' && f.inputRadius === '12px' && /Poppins/.test(f.btnFont) && f.labelFont === 13, J([f.inputs, f.inputRadius, f.labelFont]));
    t('escritorio: letra de los campos de 14.5 px (16 px en táctil)', f.inputFont === 14.5, String(f.inputFont));
    t('el pie queda dentro de la pantalla', f.hostB <= f.vh && f.footTop < f.hostB);
    // Accesibilidad básica
    const a = JSON.parse(await pg.eval(`JSON.stringify((() => {
      const fe = window.__fe; const all = [...fe.host.querySelectorAll('input, textarea, button')].filter((e) => !e.closest('[hidden]'));
      const noName = all.filter((e) => { const n = (e.getAttribute('aria-label') || '').trim() || (e.labels && e.labels[0]?.textContent.trim()) || e.textContent.trim(); return !n; }).map((e) => e.className);
      const desc = [...fe.host.querySelectorAll('[aria-describedby]')].every((e) => e.getAttribute('aria-describedby').split(' ').every((id) => !!document.getElementById(id)));
      return { noName, desc, errRole: [...fe.host.querySelectorAll('.gf-error')].every((e) => e.getAttribute('role') === 'alert'), group: fe.q('.gf-editor').getAttribute('role'), label: fe.q('.gf-editor').getAttribute('aria-label') };
    })())`));
    t('todos los controles tienen nombre accesible; aria-describedby apunta a ayuda y error reales; errores con role=alert', a.noName.length === 0 && a.desc && a.errRole, J(a));
    t('el editor es un grupo con nombre accesible (aria-label cuando no hay cabecera)', a.group === 'group' && a.label === 'Editando nuestro recuerdo', J(a));
  });


  /* ───────── LEGACY intacto: nada del esquema nuevo aparece y el nombre sigue siendo el álbum ───────── */
  await run('legacy: sin selector de álbum ni «Crear álbum»; la lista no se abre sola; el parche sigue siendo de «album»', async () => {
    pg.clearRequests();
    await mount(pg, 5);
    const m = JSON.parse(await pg.eval(`JSON.stringify({ alb: !!window.__fe.q('.gf-albfield'), newalb: !!window.__fe.q('.gf-newalb'), open: !!window.__fe.q('.gf-newalb__open'), labels: [...window.__fe.host.querySelectorAll('.gf-editor .gf-label')].map((l) => l.textContent.trim()), nameRole: window.__fe.q('input[role=combobox]').getAttribute('role'), rename: !!window.__fe.q('.gf-check') })`));
    t('legacy: no hay selector de álbum, ni «Crear álbum», ni botones muertos; el nombre sigue siendo el combobox de álbumes y la casilla de renombrar existe', !m.alb && !m.newalb && !m.open && J(m.labels) === J(['Nombre del recuerdo', 'Fecha del recuerdo', 'Lugar', 'Mensaje', 'Ubicación geográfica']) && m.nameRole === 'combobox' && m.rename, J(m));
    t('legacy: abrir el editor no pide los álbumes (ninguna petición)', pg.requests.length === 0, J(pg.requests.map((r) => `${r.method} ${r.path}`)));
    await pg.eval(`window.__fe.q('input[role=combobox]').focus()`);
    await pg.sleep(150);
    t('legacy: enfocar el nombre vacío ya NO abre la lista de álbumes (solo la flecha, escribir o ↓)', await pg.eval(`!window.__fe.q('.gf-suggest:not([hidden])')`));
    await key(pg, 'ArrowDown', 'ArrowDown', 40);
    t('legacy: ↓ sí la abre (el teclado sigue funcionando)', await pg.eval(`!!window.__fe.q('.gf-suggest:not([hidden])')`));
    await key(pg, 'Escape', 'Escape', 27);
    // El nombre sigue yendo a «album» (el almacén convierte title → album)
    await typeInto(pg, `${H} input[role=combobox]`, 'Un nombre en legacy');
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.saved.length === 1`, 6000);
    const p = patches(pg);
    t('legacy: guardar el nombre escribe SOLO la columna «album» (sin title ni album_id)', p.length === 1 && J(p[0].body) === J({ album: 'Un nombre en legacy' }), J(p.map((x) => x.body)));
    collectPatches(pg);
    // Lugar creable también en legacy (el campo es el mismo)
    pg.clearRequests();
    await mount(pg, 7);
    const place = await pg.eval(`window.__fe.sel('Lugar')`);
    await typeInto(pg, place, 'Rincón nuevo de prueba');
    const c = JSON.parse(await pg.eval(`JSON.stringify({ text: window.__fe.q('.gf-suggest__item--create')?.textContent.trim(), last: [...window.__fe.host.querySelectorAll('.gf-ed-row2 .gf-suggest [role=option]')].at(-1)?.classList.contains('gf-suggest__item--create') })`));
    t('legacy: lo escrito que no existe ofrece «Crear “…”» al final de la lista', c.text === 'Crear “Rincón nuevo de prueba”' && c.last === true, J(c));
    await pg.eval(`window.__fe.host.querySelector('.gf-suggest__item--create').click()`);
    await pg.sleep(120);
    t('legacy: elegirlo pone el nombre en el campo y NO guarda nada', await pg.eval(`window.__fe.f('Lugar').value === 'Rincón nuevo de prueba' && window.__fe.ed.isDirty()`) && pg.writes().length === 0);
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.saved.length === 1`, 6000);
    const p2 = patches(pg);
    t('legacy: «Guardar cambios» escribe el lugar nuevo como texto (PATCH {place})', p2.length === 1 && J(p2[0].body) === J({ place: 'Rincón nuevo de prueba' }), J(p2.map((x) => x.body)));
    collectPatches(pg);
  });

  /* ───────── Sucio, restaurar, cancelar ───────── */
  await run('sucio, cancelar y restaurar', async () => {
    pg.clearRequests();
    await mount(pg, 1);
    const st = () => pg.eval(`JSON.stringify({ dirty: window.__fe.ed.isDirty(), events: window.__fe.dirty })`).then(JSON.parse);
    t('recién abierto: no hay cambios y no se emitió nada', J(await st()) === J({ dirty: false, events: [] }));
    await pg.eval(`(() => { const t = window.__fe.q('textarea'); t.value = t.value + '   \\n  '; t.dispatchEvent(new Event('input', { bubbles: true })); const n = window.__fe.q('input[role=combobox]'); n.value = '  ' + n.value + '  '; n.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    t('los espacios al borde (nombre y mensaje) NO cuentan como cambio', J(await st()) === J({ dirty: false, events: [] }), J(await st()));
    await typeInto(pg, `${H} input[role=combobox]`, 'Parque de los recuerdos');
    let s = await st();
    t('cambiar el nombre → hay cambios y se emite onDirtyChange(true) una sola vez', s.dirty && J(s.events) === J([true]), J(s));
    await typeInto(pg, `${H} textarea`, 'Otro mensaje');
    t('seguir escribiendo no repite el aviso', J((await st()).events) === J([true]));
    await typeInto(pg, `${H} input[role=combobox]`, 'Parque Fraternidad');
    await typeInto(pg, `${H} textarea`, 'Primera línea\nSegunda línea 💜');
    s = await st();
    t('volver a los valores originales → sin cambios y se emite onDirtyChange(false)', !s.dirty && J(s.events) === J([true, false]), J(s));
    await mount(pg, 5);
    await typeInto(pg, `${H} textarea`, '   ');
    t('vacío = null: escribir solo espacios en un mensaje vacío no es un cambio', (await st()).dirty === false);
    // Cancelar restaura TODO (campos y ubicación pendiente)
    await mount(pg, 1);
    await pg.eval(`window.__fe.nextPick = { label: 'Chía, Cundinamarca', lat: 4.8582, lng: -74.0586 }`);
    await typeInto(pg, `${H} input[role=combobox]`, 'Nombre cambiado');
    await setVal(pg, `${H} input[type=date]`, '2025-12-24');
    await typeInto(pg, `${H} .gf-ed-row2 input[role=combobox]`, 'Lugar cambiado');
    await typeInto(pg, `${H} textarea`, 'Mensaje cambiado\ncon dos líneas');
    await pg.click(`${H} .gf-ed-loc__pick`);
    await pg.sleep(150);
    t('con todo modificado y una ubicación pendiente el editor está sucio', await pg.eval(`window.__fe.ed.isDirty()`));
    await shot(pg, '02-escritorio-1440-sucio-ubicacion-pendiente');
    await pg.click(`${H} .gf-ed-cancel`);
    await pg.sleep(200);
    const c = JSON.parse(await pg.eval(`JSON.stringify({ v: window.__fe.values(), dirty: window.__fe.ed.isDirty(), cancelled: window.__fe.cancelled, saved: window.__fe.saved.length, locTitle: window.__fe.q('.gf-ed-loc__title').textContent, note: window.__fe.q('.gf-ed-loc__note').hidden, events: window.__fe.dirty, rename: window.__fe.q('.gf-check').hidden, help: window.__fe.host.querySelector('.gf-help:not([hidden])')?.textContent || '' })`));
    t('«Cancelar» restaura nombre, fecha, lugar y mensaje originales y llama a onCancel una vez', c.v.name === 'Parque Fraternidad' && c.v.date === '2026-03-14' && c.v.place === 'Mosquera 🌷' && c.v.caption === 'Primera línea\nSegunda línea 💜' && c.cancelled === 1, J(c));
    t('«Cancelar» restaura la ubicación original (y quita el aviso de «pendiente»)', c.locTitle === 'Parque Fraternidad, Mosquera' && c.note, J(c));
    t('tras cancelar no hay cambios, no se guardó nada y se avisó (true → false)', !c.dirty && c.saved === 0 && c.events.at(-1) === false && c.help === '', J(c));
    t('cancelar no escribió nada en la base de datos', patches(pg).length === 0);
    await shot(pg, '03-escritorio-1440-tras-cancelar');
    // cancel() por API
    await typeInto(pg, `${H} textarea`, 'x');
    await pg.eval(`window.__fe.ed.cancel()`);
    t('cancel() por API hace lo mismo (restaura y avisa)', await pg.eval(`window.__fe.values().caption === 'Primera línea\\nSegunda línea 💜' && window.__fe.cancelled === 2`));
  });

  /* ───────── Guardar bien ───────── */
  await run('guardar bien: solo el mensaje', async () => {
    pg.clearRequests();
    const before = structuredClone(dbRow(pg, 1));
    await mount(pg, 1);
    await typeInto(pg, `${H} textarea`, 'Mensaje nuevo ✨\ncon un salto');
    pg.mock.latency = 500;
    await pg.eval(`window.__fe.q('.gf-ed-save').click()`);
    await pg.sleep(180);
    const mid = JSON.parse(await pg.eval(`JSON.stringify({ label: window.__fe.q('.gf-ed-save').textContent.trim(), dis: window.__fe.q('.gf-ed-save').disabled, busy: window.__fe.q('.gf-ed-save').getAttribute('aria-busy'), rootBusy: window.__fe.q('.gf-editor').getAttribute('aria-busy'), cancelDis: window.__fe.q('.gf-ed-cancel').disabled, fieldsDis: window.__fe.q('fieldset').disabled, banner: window.__fe.q('.gf-banner__title').textContent, busyEv: window.__fe.busy, phase: window.__fe.q('.gf-editfoot').dataset.phase })`));
    t('mientras guarda: «Guardando…», botón deshabilitado y aria-busy; Cancelar y campos bloqueados', mid.label === 'Guardando…' && mid.dis && mid.busy === 'true' && mid.rootBusy === 'true' && mid.cancelDis && mid.fieldsDis && mid.phase === 'saving', J(mid));
    t('onBusyChange(true) al empezar y el aviso «Guardando los cambios»', J(mid.busyEv) === J([true]) && mid.banner === 'Guardando los cambios', J(mid));
    await shot(pg, '04-escritorio-1440-guardando');
    // sin doble envío: más pulsaciones durante el guardado
    await pg.eval(`(() => { const b = window.__fe.q('.gf-ed-save'); b.click(); b.click(); window.__fe.ed.save(); })()`);
    await pg.waitFor(`window.__fe.saved.length === 1`, 6000);
    pg.mock.latency = 0;
    await pg.sleep(150);
    t('varias pulsaciones durante el guardado = UNA sola petición PATCH', patches(pg).length === 1, String(patches(pg).length));
    const p = patches(pg)[0];
    t('el PATCH lleva SOLO «caption» (nada de nombre, lugar, fecha, ubicación, autor ni fechas)', J(Object.keys(p.body)) === J(['caption']) && p.body.caption === 'Mensaje nuevo ✨\ncon un salto', J(p.body));
    const after = dbRow(pg, 1);
    const same = ['id', 'url', 'path', 'created_at', 'created_by', 'author_name', 'author_email', 'album', 'place', 'date', 'map_location', 'map_lat', 'map_lng'].every((k) => J(after[k]) === J(before[k]));
    t('la fila conserva id, archivo, autor, fecha de subida, álbum, lugar, fecha y coordenadas', same && after.caption === 'Mensaje nuevo ✨\ncon un salto', J(after));
    const r = JSON.parse(await pg.eval(`JSON.stringify({ n: window.__fe.saved.length, id: window.__fe.saved[0].it.id, cap: window.__fe.saved[0].it.caption, inStore: window.__fe.store.get(1).caption, info: window.__fe.saved[0].info, busy: window.__fe.busy, dirty: window.__fe.ed.isDirty(), events: window.__fe.dirty, label: window.__fe.q('.gf-ed-save').textContent.trim(), bannerKind: window.__fe.q('.gf-banner').dataset.kind, bannerTitle: window.__fe.q('.gf-banner__title').textContent })`));
    t('onSaved se llama UNA vez con el recuerdo que devolvió el almacén (ya con el mensaje nuevo)', r.n === 1 && r.id === 1 && r.cap === 'Mensaje nuevo ✨\ncon un salto' && r.info.saved.length === 1 && r.info.incomplete === false, J(r));
    t('el almacén compartido quedó actualizado (store.get)', r.inStore === 'Mensaje nuevo ✨\ncon un salto');
    t('onBusyChange(false) al terminar; sin cambios pendientes; «Cambios guardados»', J(r.busy) === J([true, false]) && !r.dirty && r.bannerKind === 'ok' && r.bannerTitle === 'Cambios guardados', J(r));
    await shot(pg, '05-escritorio-1440-guardado');
    collectPatches(pg);
  });

  /* ───────── Ubicación pendiente ───────── */
  await run('ubicación: pendiente hasta «Guardar cambios»', async () => {
    pg.clearRequests();
    const before = structuredClone(dbRow(pg, 5));
    await mount(pg, 5);
    await typeInto(pg, `${H} textarea`, 'Lo escribí antes de elegir el lugar');
    await typeInto(pg, `${H} .gf-ed-row2 input[role=combobox]`, 'Chía');
    await pg.eval(`window.__fe.nextPick = null`);
    await pg.click(`${H} .gf-ed-loc__pick`);
    await pg.sleep(150);
    t('si la persona cancela el selector nada cambia (ni el punto ni lo escrito)', await pg.eval(`window.__fe.picks.length === 1 && window.__fe.q('.gf-ed-loc__title').textContent === 'Sin ubicación' && window.__fe.values().caption === 'Lo escribí antes de elegir el lugar' && !window.__fe.q('.gf-ed-loc__note') .textContent`));
    const call = JSON.parse(await pg.eval(`JSON.stringify(window.__fe.picks[0])`));
    t('el selector recibe el punto actual (ninguno) y el lugar escrito como pista de búsqueda', call.initial === null && call.initialPlace === 'Chía', J(call));
    await pg.eval(`window.__fe.nextPick = { label: 'Chía, Cundinamarca', lat: 4.8582, lng: -74.0586 }`);
    await pg.click(`${H} .gf-ed-loc__pick`);
    await pg.sleep(150);
    const o = JSON.parse(await pg.eval(`JSON.stringify({ title: window.__fe.q('.gf-ed-loc__title').textContent, sub: window.__fe.q('.gf-ed-loc__sub').textContent, pick: window.__fe.q('.gf-ed-loc__pick').getAttribute('aria-label'), note: window.__fe.q('.gf-ed-loc__note').textContent, noteHidden: window.__fe.q('.gf-ed-loc__note').hidden, dirty: window.__fe.ed.isDirty(), v: window.__fe.values(), focus: document.activeElement.className })`));
    t('al confirmar, el punto queda PENDIENTE en el editor con su nombre y coordenadas', o.title === 'Chía, Cundinamarca' && o.sub === '4.85820, -74.05860' && o.pick === 'Cambiar ubicación' && o.dirty, J(o));
    t('se avisa «se guardará con Guardar cambios» y se conserva lo escrito en los demás campos', !o.noteHidden && /Guardar cambios/.test(o.note) && o.v.caption === 'Lo escribí antes de elegir el lugar' && o.v.place === 'Chía', J(o));
    t('al elegir el punto NO se guardó nada (cero peticiones de escritura)', patches(pg).length === 0 && pg.writes().length === 0, J(pg.writes().map((w) => `${w.method} ${w.path}`)));
    await shot(pg, '06-escritorio-1440-ubicacion-pendiente');
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.saved.length === 1`, 6000);
    const p = patches(pg);
    t('«Guardar cambios» envía UN PATCH con mensaje, lugar y la ubicación (map_*) junto', p.length === 1 && J(Object.keys(p[0].body).sort()) === J(['caption', 'map_lat', 'map_lng', 'map_location', 'place'].sort()) && p[0].body.map_lat === 4.8582 && p[0].body.map_location === 'Chía, Cundinamarca', J(p[0]?.body));
    const after = dbRow(pg, 5);
    t('el recuerdo quedó con la ubicación y conserva autor, fecha de subida, archivo e id', after.map_lat === 4.8582 && after.created_by === before.created_by && after.created_at === before.created_at && after.url === before.url && after.path === before.path && after.id === before.id, J(after));
    collectPatches(pg);

    // solo la ubicación → solo map_*
    pg.clearRequests();
    await mount(pg, 2);
    await pg.eval(`window.__fe.nextPick = { label: 'Funza', lat: 4.7165, lng: -74.2118 }`);
    await pg.click(`${H} .gf-ed-loc__pick`);
    await pg.sleep(150);
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.saved.length === 1`, 6000);
    const p2 = patches(pg);
    t('cambiar SOLO la ubicación escribe solo map_location, map_lat y map_lng', p2.length === 1 && J(Object.keys(p2[0].body).sort()) === J(['map_lat', 'map_lng', 'map_location']), J(p2[0]?.body));
    collectPatches(pg);

    // quitar la ubicación
    pg.clearRequests();
    await mount(pg, 3);
    await pg.eval(`window.__fe.nextPick = { label: 'Chía', lat: 4.8, lng: -74.0 }`);
    await pg.click(`${H} .gf-ed-loc__clear`).catch(() => {});
    const hadLoc = await pg.eval(`!window.__fe.q('.gf-ed-loc__clear').hidden`);
    if (hadLoc) {
      await pg.click(`${H} .gf-ed-loc__clear`);
      const q = JSON.parse(await pg.eval(`JSON.stringify({ title: window.__fe.q('.gf-ed-loc__title').textContent, note: window.__fe.q('.gf-ed-loc__note').textContent, focus: document.activeElement.classList.contains('gf-ed-loc__pick'), pick: window.__fe.q('.gf-ed-loc__pick').getAttribute('aria-label'), dirty: window.__fe.ed.isDirty() })`));
      t('quitar la ubicación: «Sin ubicación», aviso «se quitará al guardar» y el foco pasa a «Elegir ubicación»', q.title === 'Sin ubicación' && /se quitará/.test(q.note) && q.focus && q.pick === 'Elegir ubicación' && q.dirty, J(q));
      t('quitarla tampoco guarda nada todavía', patches(pg).length === 0);
      await pg.click(`${H} .gf-ed-save`);
      await pg.waitFor(`window.__fe.saved.length === 1`, 6000);
      const p3 = patches(pg);
      t('al guardar, las tres columnas de ubicación van a null en un solo PATCH', p3.length === 1 && J(p3[0].body) === J({ map_location: null, map_lat: null, map_lng: null }), J(p3[0]?.body));
      collectPatches(pg);
    } else t('(el recuerdo 3 no tenía ubicación: se omite quitarla)', true);
  });

  /* ───────── Error de guardado y reintento ───────── */
  await run('error de guardado: conserva lo escrito y permite reintentar', async () => {
    pg.clearRequests();
    await mount(pg, 6);
    await typeInto(pg, `${H} .gf-ed-row2 input[role=combobox]`, 'Lugar tras el error');
    await typeInto(pg, `${H} input[role=combobox]`, 'Nombre tras el error');
    pg.failNext('PATCH /rest/v1/photos', { status: 500, times: 1 });
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.q('.gf-banner')?.dataset.kind === 'error'`, 6000);
    await pg.sleep(250);
    const e = JSON.parse(await pg.eval(`JSON.stringify({ title: window.__fe.q('.gf-banner__title').textContent, text: window.__fe.q('.gf-banner__text').textContent, v: window.__fe.values(), saved: window.__fe.saved.length, busy: window.__fe.busy, label: window.__fe.q('.gf-ed-save').textContent.trim(), dis: window.__fe.q('.gf-ed-save').disabled, fieldsDis: window.__fe.q('fieldset').disabled, focus: document.activeElement.classList.contains('gf-banner'), dirty: window.__fe.ed.isDirty(), cancelDis: window.__fe.q('.gf-ed-cancel').disabled })`));
    t('mensaje claro y sin culpar: «No se pudieron guardar los cambios… Lo que escribiste sigue aquí.»', e.title === 'No se pudieron guardar los cambios' && /Revisa tu conexión/.test(e.text) && /Lo que escribiste sigue aquí/.test(e.text) && !/culpa|error tuyo/i.test(e.text), J(e));
    t('lo escrito se conserva, no se llamó a onSaved y el editor sigue con cambios pendientes', e.v.name === 'Nombre tras el error' && e.v.place === 'Lugar tras el error' && e.v.caption === LONG.trim() && e.saved === 0 && e.dirty, J(e));
    t('puede reintentar: «Guardar cambios» y campos habilitados; onBusyChange true → false', e.label === 'Guardar cambios' && !e.dis && !e.fieldsDis && !e.cancelDis && J(e.busy) === J([true, false]), J(e));
    t('el foco pasa al aviso (para que se lea el error)', e.focus);
    await shot(pg, '07-escritorio-1440-error-guardado');
    const firstBody = patches(pg)[0].body;
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.saved.length === 1`, 6000);
    const ps = patches(pg);
    t('el reintento envía exactamente el mismo parche y esta vez se guarda', ps.length === 2 && J(ps[1].body) === J(firstBody) && J(Object.keys(firstBody).sort()) === J(['album', 'place']), J(ps.map((p) => p.body)));
    t('tras reintentar queda guardado en la base de datos simulada', dbRow(pg, 6).album === 'Nombre tras el error' && dbRow(pg, 6).place === 'Lugar tras el error');
    collectPatches(pg);
    // Códigos con frase clara (sesión): se muestra esa frase, no «revisa tu conexión»
    await mount(pg, 9, { noAuth: true });
    await typeInto(pg, `${H} textarea`, 'Sin sesión');
    pg.clearRequests();
    await pg.click(`${H} .gf-ed-save`);
    await pg.sleep(300);
    const na = JSON.parse(await pg.eval(`JSON.stringify({ text: window.__fe.q('.gf-banner__text').textContent, kind: window.__fe.q('.gf-banner').dataset.kind, saved: window.__fe.saved.length, v: window.__fe.values().caption })`));
    t('sin sesión al guardar: error de autenticación claro, nada escrito y lo escrito sigue ahí', na.kind === 'error' && /Inicia sesión para guardar cambios/.test(na.text) && na.saved === 0 && na.v === 'Sin sesión' && patches(pg).length === 0, J(na));
  });

  /* ───────── Renombrar el álbum en las otras fotos ───────── */
  await run('renombrar el álbum (y su fallo parcial)', async () => {
    pg.clearRequests();
    await mount(pg, 1);
    await typeInto(pg, `${H} input[role=combobox]`, 'Parque de los recuerdos');
    const r = JSON.parse(await pg.eval(`JSON.stringify({ rename: window.__fe.q('.gf-check').textContent.trim(), hidden: window.__fe.q('.gf-check').hidden, checked: window.__fe.q('.gf-check input').checked, help: window.__fe.host.querySelector('.gf-field .gf-help:not([hidden])')?.textContent })`));
    t('al cambiar el nombre aparece (desmarcada) la opción de renombrar las otras 3 del álbum, con gramática correcta', !r.hidden && !r.checked && r.rename === 'Cambiar el nombre también en las otras 3 fotografías del álbum «Parque Fraternidad»', J(r));
    t('y se avisa: «Esta fotografía dejará de pertenecer al álbum…»', r.help === 'Esta fotografía dejará de pertenecer al álbum «Parque Fraternidad».', r.help);
    await shot(pg, '08-escritorio-1440-renombrar-album');
    await pg.click(`${H} .gf-check`);
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.saved.length === 1`, 8000);
    const ps = patches(pg);
    t('4 PATCH: la foto editada y las otras 3, cada una SOLO con «album»', ps.length === 4 && ps.every((p) => J(Object.keys(p.body)) === J(['album']) && p.body.album === 'Parque de los recuerdos') && J(patchIds(pg).sort()) === J([1, 2, 3, 4]), J(ps.map((p) => [p.search, p.body])));
    const s = JSON.parse(await pg.eval(`JSON.stringify({ n: window.__fe.saved.length, savedIds: window.__fe.saved[0].info.saved.map((i) => i.id), item: window.__fe.saved[0].it.id, title: window.__fe.q('.gf-banner__title').textContent, text: window.__fe.q('.gf-banner__text').textContent, store: [1, 2, 3, 4].map((i) => window.__fe.store.get(i).album) })`));
    t('onSaved UNA vez: item = la editada; info.saved = las 4; el almacén las tiene todas renombradas', s.n === 1 && s.item === 1 && J(s.savedIds.sort()) === J([1, 2, 3, 4]) && s.store.every((a) => a === 'Parque de los recuerdos') && s.title === 'Álbum actualizado' && /4 fotografías/.test(s.text), J(s));
    collectPatches(pg);

    // Fallo parcial: la última del álbum falla una vez
    pg.clearRequests();
    await mount(pg, 8);
    await typeInto(pg, `${H} input[role=combobox]`, 'Noche de lluvia y té');
    const gram = await pg.eval(`window.__fe.q('.gf-check').textContent.trim()`);
    t('con dos fotos más en el álbum: «las otras 2 fotografías»', /las otras 2 fotografías del álbum «Noche de lluvia»/.test(gram), gram);
    await pg.click(`${H} .gf-check`);
    pg.failNext(/PATCH \/rest\/v1\/photos\?.*id=eq\.10(&|$)/, { status: 500, times: 1 });
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.q('.gf-editfoot').dataset.phase === 'failed'`, 8000);
    await pg.sleep(250);
    const f = JSON.parse(await pg.eval(`JSON.stringify({ title: window.__fe.q('.gf-banner__title').textContent, text: window.__fe.q('.gf-banner__text').textContent, cancel: window.__fe.q('.gf-ed-cancel').textContent.trim(), save: window.__fe.q('.gf-ed-save').textContent.trim(), saved: window.__fe.saved.length, dirty: window.__fe.ed.isDirty(), fieldsDis: window.__fe.q('fieldset').disabled, ed: window.__fe.ed.saved.map((i) => i.id) })`));
    t('una del álbum falla: lo dice sin culpar y ofrece «Reintentar» y «Cerrar»; la principal ya está guardada', /No se pudo actualizar 1 fotografía del álbum/.test(f.title) && /Puedes reintentar solo las que faltan/.test(f.text) && f.save === 'Reintentar' && f.cancel === 'Cerrar' && J(f.ed.sort()) === J([8, 9]), J(f));
    t('onSaved aún no se llamó y el editor cuenta como «con cambios pendientes»', f.saved === 0 && f.dirty && f.fieldsDis, J(f));
    await shot(pg, '09-escritorio-1440-album-fallo-parcial');
    const nBefore = patches(pg).length;
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.saved.length === 1`, 8000);
    const retry = patches(pg).slice(nBefore);
    t('«Reintentar» solo vuelve a pedir la que faltaba y entonces se llama a onSaved con las 3', retry.length === 1 && patchIds(pg).at(-1) === 10 && (await pg.eval(`window.__fe.saved[0].info.saved.length`)) === 3, J(patchIds(pg)));
    collectPatches(pg);
    // «Cerrar» con una pendiente: pregunta y cierra con lo guardado
    pg.clearRequests();
    await mount(pg, 9);
    await typeInto(pg, `${H} input[role=combobox]`, 'Otro nombre más');
    await pg.click(`${H} .gf-check`);
    pg.failNext(/PATCH \/rest\/v1\/photos\?.*id=eq\.10(&|$)/, { status: 500, times: 1 });
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.q('.gf-editfoot').dataset.phase === 'failed'`, 8000);
    await pg.click(`${H} .gf-ed-cancel`);
    await pg.sleep(200);
    const cl = JSON.parse(await pg.eval(`JSON.stringify({ asked: window.__fe.confirms.map((c) => c.title), saved: window.__fe.saved.length, inc: window.__fe.saved[0]?.info.incomplete, ids: window.__fe.saved[0]?.info.saved.map((i) => i.id) })`));
    t('«Cerrar» con una foto sin actualizar pide confirmación y, si se acepta, entrega lo guardado (incomplete)', J(cl.asked) === J(['Hay cambios sin guardar']) && cl.saved === 1 && cl.inc === true && J([...cl.ids].sort((a, b) => a - b)) === J([8, 9]), J(cl));
    collectPatches(pg);
  });

  /* ───────── Datos con y sin autor/fecha de subida, álbum con otra grafía ───────── */
  await run('autor y fecha de subida intactos; el nombre sin tocar no se reescribe', async () => {
    pg.clearRequests();
    const snap = (id) => structuredClone(dbRow(pg, id));
    const keep = ['id', 'url', 'path', 'created_at', 'created_by', 'author_name', 'author_email'];
    for (const id of [12, 7, 11]) {
      const before = snap(id);
      await mount(pg, id);
      const dirty0 = await pg.eval(`window.__fe.ed.isDirty()`);
      if (id === 12) t('un álbum guardado con otra grafía («casa  de   campo») abre con espacios simples y sin aparecer como cambiado', !dirty0 && (await pg.eval(`window.__fe.values().name`)) === 'casa de campo', String(dirty0));
      await typeInto(pg, `${H} textarea`, `Mensaje editado de ${id}`);
      await pg.click(`${H} .gf-ed-save`);
      await pg.waitFor(`window.__fe.saved.length === 1`, 6000);
      const ps = patches(pg).filter((p) => String(p.search).includes(`id=eq.${id}`));
      const after = dbRow(pg, id);
      t(`recuerdo ${id}${id === 7 ? ' (sin autor ni fecha de subida)' : id === 11 ? ' (textos muy largos)' : ' (álbum con otra grafía: no se reescribe)'}: PATCH solo con «caption»; autor, fecha de subida, id y archivo intactos`, ps.length === 1 && J(Object.keys(ps[0].body)) === J(['caption']) && keep.every((k) => J(after[k]) === J(before[k])), J([ps.map((p) => p.body), after]));
    }
    // Un parche nunca contiene nada fuera de lo editable (revisado sobre TODOS los PATCH de la prueba)
    collectPatches(pg);
    const bad = allPatchBodies.filter((p) => Object.keys(p.body || {}).some((k) => !EDITABLE.has(k)));
    t(`ninguno de los ${allPatchBodies.length} PATCH de la prueba incluye autor, created_at, id, url ni path`, allPatchBodies.length >= 8 && bad.length === 0, J(bad));
    const unchanged = pg.db.photos.filter((r) => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].includes(r.id)).every((r) => {
      const o = seed.find((s) => s.id === r.id);
      return ['id', 'url', 'path', 'created_at', 'created_by', 'author_name', 'author_email'].every((k) => J(r[k]) === J(o[k]));
    });
    t('al terminar, las 11 filas editadas conservan su autor, fecha de subida, id y archivo originales', unchanged);
  });

  /* ───────── Teclado: Enter, Ctrl+Enter, Esc ───────── */
  await run('teclado: Enter no guarda; Esc cierra solo la lista; Ctrl+Enter guarda', async () => {
    pg.clearRequests();
    await mount(pg, 2);
    await pg.eval(`window.__fe.q('input[role=combobox]').focus()`);
    await typeInto(pg, `${H} input[role=combobox]`, 'Nombre con Enter');
    await key(pg, 'Enter', 'Enter', 13, 0, '\r');
    t('Enter en el nombre NO guarda y pasa a la fecha', patches(pg).length === 0 && (await pg.eval(`document.activeElement.type === 'date'`)), await pg.eval(`document.activeElement.tagName + document.activeElement.type`));
    await key(pg, 'Enter', 'Enter', 13, 0, '\r');
    t('Enter en la fecha NO guarda y pasa al lugar', patches(pg).length === 0 && (await pg.eval(`document.activeElement === window.__fe.host.querySelectorAll('input[role=combobox]')[1]`)));
    await key(pg, 'Enter', 'Enter', 13, 0, '\r');
    t('Enter en el lugar NO guarda y pasa al mensaje', patches(pg).length === 0 && (await pg.eval(`document.activeElement.tagName === 'TEXTAREA'`)));
    await typeInto(pg, `${H} textarea`, 'uno');
    await pg.eval(`(() => { const t = window.__fe.q('textarea'); t.focus(); t.setSelectionRange(3, 3); })()`);
    await key(pg, 'Enter', 'Enter', 13, 0, '\r');
    const tv = await pg.eval(`window.__fe.q('textarea').value`);
    t('Enter en el mensaje = salto de línea (no guarda)', tv === 'uno\n' && patches(pg).length === 0, J(tv));
    // Ctrl+Enter
    await pg.eval(`window.__fe.q('textarea').focus()`);
    await key(pg, 'Enter', 'Enter', 13, 2);
    await pg.waitFor(`window.__fe.saved.length === 1`, 6000);
    t('Ctrl+Enter en el mensaje guarda (un solo PATCH con lo cambiado)', patches(pg).length === 1 && J(Object.keys(patches(pg)[0].body).sort()) === J(['album', 'caption']), J(patches(pg).map((p) => p.body)));
    collectPatches(pg);
    // Esc con la lista abierta: la cierra y NO llega al resto de la página (el visor no se cierra por esto)
    await mount(pg, 2);
    await pg.eval(`window.__fe.escSeen = 0`);
    await pg.click(`${H} .gf-field .gf-input__action`);
    await pg.sleep(200);
    t('la lista de álbumes se abre con el botón de la derecha (sin duplicar por mayúsculas)', await pg.eval(`!window.__fe.q('.gf-suggest').hidden && window.__fe.host.querySelectorAll('.gf-suggest:not([hidden]) [role=option]').length >= 5`));
    await shot(pg, '10-escritorio-1440-lista-albumes');
    await pg.eval(`window.__fe.q('input[role=combobox]').focus()`);
    await pg.press('Escape', { code: 'Escape', vk: 27 });
    t('Esc con la lista abierta la cierra y no sube al visor (nada que descartar)', await pg.eval(`window.__fe.q('.gf-suggest').hidden && window.__fe.escSeen === 0`), await pg.eval(`window.__fe.escSeen`));
    await pg.press('Escape', { code: 'Escape', vk: 27 });
    t('con la lista cerrada, Esc llega al anfitrión (el visor decidirá con confirmación) y el editor no hace nada por sí solo', await pg.eval(`window.__fe.escSeen === 1 && !window.__fe.ed.isDirty() && window.__fe.saved.length === 0 && window.__fe.cancelled === 0`));
    // Elegir una sugerencia
    await typeInto(pg, `${H} input[role=combobox]`, 'Noche');
    await pg.press('ArrowDown', { code: 'ArrowDown', vk: 40 });
    await key(pg, 'Enter', 'Enter', 13, 0, '\r');
    const joined = JSON.parse(await pg.eval(`JSON.stringify({ name: window.__fe.q('input[role=combobox]').value, help: window.__fe.host.querySelector('.gf-field .gf-help:not([hidden])')?.textContent || '', dirty: window.__fe.ed.isDirty(), focus: document.activeElement.tagName })`));
    t('elegir un álbum existente con el teclado: se une a él y avisa «Se unirá al álbum…»', /^Se unirá al álbum «/.test(joined.help) && joined.dirty, J(joined));
    // lugares reales
    await pg.click(`${H} .gf-ed-row2 .gf-input__action`);
    await pg.sleep(200);
    const places = JSON.parse(await pg.eval(`JSON.stringify([...window.__fe.host.querySelectorAll('.gf-ed-row2 .gf-suggest:not([hidden]) [role=option]')].map((o) => o.textContent))`));
    t('lugares: solo los que ya usamos (con emojis intactos), sin inventar', places.length >= 4 && places.includes('Mosquera 🌷') && places.includes('Chía') && !places.includes('Cartagena'), J(places));
    await pg.press('Escape', { code: 'Escape', vk: 27 });
  });

  /* ───────── Mensaje de altura adaptable ───────── */
  await run('mensaje: textarea de altura adaptable', async () => {
    const h = () => pg.eval(`(() => { const t = window.__fe.q('textarea'); const w = t.parentElement.getBoundingClientRect(); return { box: Math.round(t.getBoundingClientRect().height * 10) / 10, wrap: Math.round(w.height * 10) / 10, sh: t.scrollHeight, ch: t.clientHeight, ov: getComputedStyle(t).overflowY, resize: getComputedStyle(t).resize }; })()`).then((x) => x);
    await mount(pg, 11); // mensaje de una línea
    const a = await h();
    t('mensaje corto: altura mínima de ~3 líneas (88–100 px), sin barra de desplazamiento', a.box >= 88 && a.box <= 100 && a.sh <= a.ch + 1 && a.resize === 'none', J(a));
    await pg.eval(`(() => { const t = window.__fe.q('textarea'); t.value = ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis'].join('\\n'); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await pg.sleep(120);
    const b = await h();
    t('al escribir más líneas el campo CRECE con el contenido (sin tope aún)', b.box > a.box + 30 && b.box < 240 && b.sh <= b.ch + 1 && b.wrap === b.box, J([a, b]));
    await mount(pg, 6); // 40 líneas
    const c = await h();
    t('mensaje muy largo: tope de 15 rem (240 px) y scroll interno (el panel no se estira sin fin)', c.box === 240 && c.sh > c.ch + 50 && c.ov === 'auto' && c.wrap === 240, J(c));
    await shot(pg, '11-escritorio-1440-mensaje-largo');
    await pg.eval(`(() => { const t = window.__fe.q('textarea'); t.value = 'ok'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await pg.sleep(120);
    const d = await h();
    t('al borrar el texto el campo vuelve a su altura mínima', d.box >= 88 && d.box <= 100, J(d));
    // El scroll del contenedor no salta al encoger/crecer (no se mide con altura 0 temporal)
    await mount(pg, 6);
    await pg.eval(`(() => { const s = window.__fe.scroll; s.scrollTop = s.scrollHeight; window.__fe.top0 = s.scrollTop; const t = window.__fe.q('textarea'); t.value += '\\nuna línea más'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await pg.sleep(120);
    t('escribir con el scroll al final no lo hace saltar', await pg.eval(`Math.abs(window.__fe.scroll.scrollTop - window.__fe.top0) <= 1`), await pg.eval(`[window.__fe.top0, window.__fe.scroll.scrollTop]`));
  });

  /* ───────── Validación de la fecha ───────── */
  await run('fecha: error asociado, foco al campo, nada se guarda', async () => {
    pg.clearRequests();
    await mount(pg, 2);
    await setVal(pg, `${H} input[type=date]`, '2999-01-01');
    await pg.click(`${H} .gf-ed-save`);
    await pg.sleep(250);
    const e = JSON.parse(await pg.eval(`JSON.stringify((() => { const d = window.__fe.q('input[type=date]'); const err = document.getElementById(d.getAttribute('aria-describedby').split(' ').find((i) => i.endsWith('-err'))); return { invalid: d.getAttribute('aria-invalid'), msg: err.textContent, role: err.getAttribute('role'), hidden: err.hidden, focus: document.activeElement === d }; })())`));
    t('fecha futura: «La fecha no puede ser posterior a hoy.», aria-invalid, error con role=alert y foco en el campo', e.invalid === 'true' && e.msg === 'La fecha no puede ser posterior a hoy.' && e.role === 'alert' && !e.hidden && e.focus, J(e));
    t('no se envió nada a la base de datos', patches(pg).length === 0);
    await shot(pg, '12-escritorio-1440-error-fecha');
    await setVal(pg, `${H} input[type=date]`, '2026-04-01');
    t('al corregir la fecha el error desaparece', await pg.eval(`window.__fe.q('.gf-ed-row2 .gf-error').hidden`));
    await setVal(pg, `${H} input[type=date]`, '');
    t('quitar la fecha es un cambio válido (date → null)', await pg.eval(`window.__fe.ed.isDirty()`));
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.saved.length === 1`, 6000);
    t('el PATCH lleva date: null y nada más', J(patches(pg)[0]?.body) === J({ date: null }), J(patches(pg)[0]?.body));
    collectPatches(pg);
  });

  /* ───────── Sin cambios y confirmación de salida ───────── */
  await run('sin cambios, requestClose y confirmCancel', async () => {
    pg.clearRequests();
    await mount(pg, 3);
    await pg.click(`${H} .gf-ed-save`);
    await pg.sleep(250);
    t('«Guardar cambios» sin nada que guardar no escribe nada y se comporta como cancelar (onCancel, sin onSaved)', patches(pg).length === 0 && (await pg.eval(`window.__fe.cancelled === 1 && window.__fe.saved.length === 0`)));
    t('requestClose sin cambios cierra sin preguntar', (await pg.eval(`window.__fe.ed.requestClose()`)) === true && (await pg.eval(`window.__fe.confirms.length`)) === 0);
    await typeInto(pg, `${H} textarea`, 'cambio');
    await pg.eval(`window.__fe.confirmAnswer = false; window.__fe.__r = undefined; window.__fe.ed.requestClose().then((v) => { window.__fe.__r = v; })`);
    await pg.sleep(150);
    const q = JSON.parse(await pg.eval(`JSON.stringify({ r: window.__fe.__r, ask: window.__fe.confirms[0], v: window.__fe.q('textarea').value, dirty: window.__fe.ed.isDirty() })`));
    t('requestClose con cambios pregunta «¿Salir sin guardar?» («Seguir editando» / «Salir sin guardar»); si se rechaza, todo sigue ahí', q.r === false && q.ask.title === '¿Salir sin guardar?' && q.ask.cancelLabel === 'Seguir editando' && q.ask.confirmLabel === 'Salir sin guardar' && q.v === 'cambio' && q.dirty, J(q));
    await pg.eval(`window.__fe.confirmAnswer = true`);
    t('y si se acepta resuelve true', (await pg.eval(`window.__fe.ed.requestClose()`)) === true);
    // Con confirmCancel (como en el diálogo) «Cancelar» pregunta antes
    await mount(pg, 3, { confirmCancel: true });
    await typeInto(pg, `${H} textarea`, 'otro cambio');
    await pg.eval(`window.__fe.confirmAnswer = false`);
    await pg.click(`${H} .gf-ed-cancel`);
    await pg.sleep(200);
    t('con confirmCancel, «Cancelar» con cambios pregunta y, si se rechaza, no restaura', await pg.eval(`window.__fe.confirms.length === 1 && window.__fe.cancelled === 0 && window.__fe.q('textarea').value === 'otro cambio'`));
    await pg.eval(`window.__fe.confirmAnswer = true`);
    await pg.click(`${H} .gf-ed-cancel`);
    await pg.sleep(200);
    t('y si se acepta, restaura y cancela', await pg.eval(`window.__fe.cancelled === 1 && window.__fe.q('textarea').value !== 'otro cambio' && !window.__fe.ed.isDirty()`));
  });

  /* ───────── Selector de ubicación REAL apilado sobre el editor ───────── */
  await run('selector real (Leaflet simulado) apilado sobre el editor', async () => {
    pg.clearRequests();
    await mount(pg, 1, { real: true });
    await typeInto(pg, `${H} textarea`, 'Texto escrito antes de abrir el mapa');
    await pg.click(`${H} .gf-ed-loc__pick`);
    await pg.waitFor(`!!document.querySelector('dialog.gf-dialog--map[open]')`, 8000);
    await pg.sleep(900);
    t('el selector es otro diálogo nativo ENCIMA y el editor sigue montado con sus campos', await pg.eval(`document.querySelectorAll('dialog[open]').length === 1 && !!window.__fe.host.isConnected && window.__fe.q('textarea').value === 'Texto escrito antes de abrir el mapa'`));
    await pg.click('dialog.gf-dialog--map .gf-foot .zg-btn--secondary');
    await pg.sleep(400);
    t('cancelar el selector real: nada cambia y el foco vuelve a «Cambiar ubicación»', await pg.eval(`window.__fe.q('.gf-ed-loc__title').textContent === 'Parque Fraternidad, Mosquera' && window.__fe.q('textarea').value === 'Texto escrito antes de abrir el mapa' && document.activeElement.classList.contains('gf-ed-loc__pick') && !document.querySelector('dialog.gf-dialog--map')`), await pg.eval(`document.activeElement.className`));
    t('cancelar el selector no guardó nada', patches(pg).length === 0);
    await pg.click(`${H} .gf-ed-loc__pick`);
    await pg.waitFor(`!!document.querySelector('dialog.gf-dialog--map[open]')`, 8000);
    await pg.sleep(700);
    await typeInto(pg, 'dialog.gf-dialog--map input[role=combobox]', 'Parque');
    await pg.sleep(1100);
    await pg.press('ArrowDown', { code: 'ArrowDown', vk: 40 });
    await pg.press('ArrowDown', { code: 'ArrowDown', vk: 40 });
    await key(pg, 'Enter', 'Enter', 13, 0, '\r');
    await pg.sleep(400);
    await pg.click('dialog.gf-dialog--map .gf-foot .zg-btn--primary');
    await pg.sleep(500);
    const r = JSON.parse(await pg.eval(`JSON.stringify({ title: window.__fe.q('.gf-ed-loc__title').textContent, sub: window.__fe.q('.gf-ed-loc__sub').textContent, dirty: window.__fe.ed.isDirty(), cap: window.__fe.q('textarea').value, open: !!document.querySelector('dialog[open]') })`));
    t('al confirmar en el selector real el punto queda pendiente en el editor (con lo escrito intacto) y nada se guardó aún', /^Parque Principal/.test(r.title) && /^4\.71600, -74\.21130$/.test(r.sub) && r.dirty && r.cap === 'Texto escrito antes de abrir el mapa' && !r.open && patches(pg).length === 0, J(r));
    await pg.click(`${H} .gf-ed-save`);
    await pg.waitFor(`window.__fe.saved.length === 1`, 6000);
    const p = patches(pg);
    t('«Guardar cambios» escribe mensaje y ubicación (map_*) en un solo PATCH', p.length === 1 && J(Object.keys(p[0].body).sort()) === J(['caption', 'map_lat', 'map_lng', 'map_location']) && p[0].body.map_lat === 4.716, J(p[0]?.body));
    collectPatches(pg);
  });

  /* ───────── Sin fugas ───────── */
  await run('destroy: idempotente y sin fugas', async () => {
    pg.clearRequests();
    await mount(pg, 1);
    await pg.eval(`window.__fe.ed.destroy(); window.__fe.ed.destroy(); window.__fe.dirty.length = 0`);
    await typeInto(pg, `${H} textarea`, 'después de destruir');
    await pg.eval(`window.__fe.q('.gf-ed-save').click(); window.__fe.q('.gf-ed-cancel').click()`);
    await pg.sleep(200);
    const d = JSON.parse(await pg.eval(`JSON.stringify({ dirtyEvents: window.__fe.dirty, saved: window.__fe.saved.length, cancelled: window.__fe.cancelled, isDirty: window.__fe.ed.isDirty(), busy: window.__fe.ed.isBusy() })`));
    t('destroy() dos veces no falla y después ya no hay avisos (ni dirty, ni saved, ni cancel) ni escrituras', d.dirtyEvents.length === 0 && d.saved === 0 && d.cancelled === 0 && !d.isDirty && !d.busy && pg.writes().length === 0, J(d));
    t('tras destroy, save() no hace nada', J(await pg.eval(`window.__fe.ed.save()`)) === J({ ok: false, skipped: 'destroyed' }));
    const counters = async () => { await pg.cdp.send('HeapProfiler.collectGarbage'); await pg.sleep(250); await pg.cdp.send('HeapProfiler.collectGarbage'); return pg.cdp.send('Memory.getDOMCounters'); };
    const cycle = async (n) => { for (let i = 0; i < n; i++) { await pg.eval(`(async () => { const fe = window.__fe; fe.mount(${[1, 5, 6][i % 3]}); const t = fe.q('textarea'); t.value += ' x'; t.dispatchEvent(new Event('input', { bubbles: true })); fe.q('.gf-ed-loc__pick').click(); await fe.sleep(20); fe.ed.cancel(); fe.unmount(); })()`); } };
    await cycle(3);
    const before = await counters();
    await cycle(30);
    await pg.eval(`window.__fe.unmount()`);
    const after = await counters();
    t(`30 montajes/destrucciones: nodos DOM y escuchas estables (nodos ${before.nodes}→${after.nodes}, escuchas ${before.jsEventListeners}→${after.jsEventListeners})`, after.nodes - before.nodes <= 120 && after.jsEventListeners - before.jsEventListeners <= 40, J([before, after]));
    t('no quedan anfitriones ni listas de sugerencias de pruebas anteriores en el documento', await pg.eval(`!document.getElementById('lab-host') && !document.querySelector('.gf-editor')`));
  });

  /* ══════════════ RESPONSIVO: 320 · 360 · 390 · 430 · 768 · 1440 ══════════════ */
  for (const [w, h, mobile, kind] of [[320, 640, true, 'sheet'], [360, 800, true, 'sheet'], [390, 844, true, 'sheet'], [430, 932, true, 'sheet'], [768, 1024, true, 'sheet'], [1440, 900, false, 'panel']]) {
    await run(`responsivo ${w}×${h}`, async () => {
      await fresh(pg, w, h, mobile);
      const cases = [[1, 'normal'], [11, 'textos-largos'], [6, 'mensaje-largo'], [5, 'vacio']];
      const rows = [];
      for (const [id, tag] of cases) {
        await mount(pg, id, { kind, w: 360, heading: false });
        await pg.eval(`window.__fe.scroll.scrollTop = 0`);
        const m = JSON.parse(await pg.eval(`JSON.stringify({ ox: document.documentElement.scrollWidth, iw: innerWidth, over: window.__fe.overflowers(), sx: [window.__fe.scroll.scrollWidth, window.__fe.scroll.clientWidth],
          small: window.__fe.small(${mobile ? 44 : 40}), foot: window.__fe.rect('.gf-editfoot'), host: window.__fe.rect('#lab-host'), cancel: window.__fe.rect('.gf-ed-cancel'), save: window.__fe.rect('.gf-ed-save'),
          font: parseFloat(getComputedStyle(window.__fe.q('input[role=combobox]')).fontSize), taFont: parseFloat(getComputedStyle(window.__fe.q('textarea')).fontSize), loc: window.__fe.rect('.gf-ed-loc'), locSet: window.__fe.q('.gf-ed-loc').classList.contains('is-set'),
          pickText: [...window.__fe.host.querySelectorAll('.gf-ed-loc__pick span')].filter((s) => getComputedStyle(s).display !== 'none').map((s) => s.textContent).join(''), scrolls: window.__fe.scroll.scrollHeight > window.__fe.scroll.clientHeight + 1 })`));
        rows.push([id, tag, m]);
        if (id === 1 || id === 11 || id === 6) await shot(pg, `20-${w}x${h}-${tag}`);
      }
      const bad = (f) => rows.filter(([, , m]) => f(m)).map(([id, tag]) => `${id}:${tag}`);
      t(`sin desbordamiento horizontal ni elementos fuera del panel (${w}×${h})`, bad((m) => m.ox > m.iw || m.over.length || m.sx[0] > m.sx[1] + 1).length === 0, J(rows.map(([id, , m]) => [id, m.ox, m.iw, m.over, m.sx])));
      t(`objetivos táctiles ≥ ${mobile ? 44 : 40} px (${w}×${h})`, bad((m) => m.small.length).length === 0, J(rows.map(([id, , m]) => [id, m.small])));
      t(`Cancelar y Guardar lado a lado, de ≥ 44 px, dentro de la pantalla (${w}×${h})`, bad((m) => Math.abs(m.cancel.y - m.save.y) > 1.5 || m.cancel.h < 44 || m.save.h < 44 || m.cancel.r > m.save.x || m.foot.b > h + 1 || m.save.r > w).length === 0, J(rows.map(([id, , m]) => [id, m.cancel, m.save, m.foot])));
      t(`letra de los campos ${mobile ? '≥ 16 px (sin zoom de iOS)' : 'de 14.5 px'} (${w}×${h})`, bad((m) => (mobile ? m.font < 16 || m.taFont < 16 : m.font !== 14.5)).length === 0, J(rows.map(([id, , m]) => [id, m.font, m.taFont])));
      if (w >= 1440) t('escritorio: el contenido normal cabe SIN scroll interno (recuerdo normal y vacío)', !rows.find(([id]) => id === 1)[2].scrolls && !rows.find(([id]) => id === 5)[2].scrolls, J(rows.map(([id, , m]) => [id, m.scrolls, m.host])));
      if (w === 320) t('320 px: con punto, el nombre del lugar no se corta (texto arriba, botones abajo a lo ancho) y el botón dice «Cambiar ubicación»', rows.filter(([id]) => id === 1 || id === 11).every(([, , m]) => /Cambiar ubicación/.test(m.pickText)), J(rows.map(([id, , m]) => [id, m.pickText, m.loc])));
    });
  }

  /* ───────── Capturas de estados con teclado virtual simulado y tablet ───────── */
  await run('teclado virtual simulado', async () => {
    await fresh(pg, 390, 844, true);
    await mount(pg, 1, { kind: 'sheet' });
    await pg.eval(`window.__fe.q('textarea').focus()`);
    await pg.viewport(390, 400, { dpr: 1, mobile: true });
    await pg.sleep(400);
    const k = JSON.parse(await pg.eval(`JSON.stringify({ foot: window.__fe.rect('.gf-editfoot'), save: window.__fe.rect('.gf-ed-save'), host: window.__fe.rect('#lab-host'), vh: visualViewport.height, scrollH: [window.__fe.scroll.scrollHeight, window.__fe.scroll.clientHeight], ta: window.__fe.rect('textarea'), sc: window.__fe.rect('#lab-scroll') })`));
    t('con el área visible reducida a 400 px, Guardar y Cancelar siguen a la vista y el contenido se desplaza dentro de su zona', k.save.b <= k.vh + 1 && k.save.y >= 0 && k.host.b <= k.vh + 1 && k.scrollH[0] > k.scrollH[1], J(k));
    await shot(pg, '30-390x400-teclado-virtual');
    await pg.eval(`window.__fe.scroll.scrollTop = 99999`);
    await pg.sleep(150);
    await shot(pg, '31-390x400-teclado-virtual-final');
    await pg.viewport(320, 360, { dpr: 1, mobile: true });
    await pg.sleep(300);
    const k2 = JSON.parse(await pg.eval(`JSON.stringify({ save: window.__fe.rect('.gf-ed-save'), cancel: window.__fe.rect('.gf-ed-cancel'), vh: visualViewport.height, ox: document.documentElement.scrollWidth })`));
    t('320×360 (teclado en el móvil más pequeño): los dos botones siguen visibles y sin desborde', k2.save.b <= k2.vh + 1 && k2.cancel.b <= k2.vh + 1 && k2.ox <= 320, J(k2));
    await shot(pg, '32-320x360-teclado-virtual');
  });

  await run('capturas de estados clave (móvil)', async () => {
    await fresh(pg, 390, 844, true);
    await mount(pg, 1, { kind: 'sheet' });
    await typeInto(pg, `${H} input[role=combobox]`, 'Nuestro parque de Mosquera');
    await pg.click(`${H} .gf-check`);
    await pg.eval(`window.__fe.nextPick = { label: 'Chía, Cundinamarca', lat: 4.8582, lng: -74.0586 }`);
    await pg.click(`${H} .gf-ed-loc__pick`);
    await pg.sleep(150);
    await shot(pg, '40-390x844-renombrar-ubicacion-pendiente');
    pg.failNext('PATCH /rest/v1/photos', { status: 500, times: 1 });
    await pg.click(`${H} .gf-ed-save`);
    try { await pg.waitFor(`window.__fe.q('.gf-banner')?.dataset.kind === 'error'`, 8000); } catch (e) { throw new Error(`${e.message} · estado: ${await pg.eval(`JSON.stringify({ phase: window.__fe.q('.gf-editfoot').dataset.phase, banner: window.__fe.q('.gf-banner').textContent, saved: window.__fe.saved.length, writes: window.__fe.host && 1 })`)} · escrituras: ${JSON.stringify(pg.writes().map((w) => [w.method, w.search, w.status]))}`); }
    await pg.sleep(250);
    await shot(pg, '41-390x844-error-guardado');
    await pg.eval(`window.__fe.ed.cancel()`);
    await mount(pg, 5, { kind: 'sheet', heading: true });
    await shot(pg, '42-390x844-recuerdo-vacio-con-cabecera');
  });
  } finally {
    allConsole.push(...pg.consoleLog); allBlocked.push(...pg.external.filter((e) => e.action === 'BLOCKED'));
    await pg.close();
    pg = null;
  }
}

/* ══════════════════════════════════════════════════════════════════════════════════════════════
   EDITOR 03.1 · SEGUNDA ENTREGA: nombre y álbum independientes (v2), «Crear álbum» en línea y lugar creable
   Esquema v2 simulado (photos.title + photos.album_id + tabla albums). Las peticiones son las REALES que emite el almacén.
   ══════════════════════════════════════════════════════════════════════════════════════════════ */
const OUT2 = outDir('gallery-panel-edit-v2');
const shot2 = (pg, name, opts) => pg.shot(path.join(OUT2, `${name}.png`), opts);
const albumReqs = (pg) => pg.requests.filter((r) => /\/rest\/v1\/albums/.test(r.path));
const albumGets = (pg) => albumReqs(pg).filter((r) => r.method === 'GET');
const albumPosts = (pg) => albumReqs(pg).filter((r) => r.method === 'POST');
const S = (pg, label) => pg.eval(`window.__fe.sel(${J(label)})`);
const EDITABLE_V2 = new Set(['title', 'album_id', 'place', 'date', 'caption', 'map_location', 'map_lat', 'map_lng']);

function datasetV2() {
  const base = makePhotos(24, { seed: 5, schema: 'v2' });
  const set = (id, over) => Object.assign(base.find((p) => p.id === id), over);
  set(1, { title: 'Nuestro primer cumpleaños', caption: 'Soplaste las velas 🎂', place: 'Zona T', date: '2025-06-30', created_by: 'u2', author_name: 'Ella', author_email: 'ella@example.com', created_at: '2026-01-12T10:30:00.000Z' });
  set(3, { place: 'Bogotá D.C.', map_location: null, map_lat: null, map_lng: null });     // lugar con coordenadas en otras fotos, pero ESTA sin ubicación
  set(5, { place: null, date: null, caption: null, map_location: null, map_lat: null, map_lng: null });
  set(13, { place: 'Bogotá D.C.', map_location: 'Plaza de Bolívar, Bogotá', map_lat: 4.5981, map_lng: -74.0760 });                 // ya tiene ubicación
  set(17, { place: 'Funza 🌳', map_location: null, map_lat: null, map_lng: null });       // «Funza 🌳»: lugar SIN coordenadas en ninguna foto
  set(21, { place: 'Funza 🌳', map_location: null, map_lat: null, map_lng: null });
  set(20, { place: null, map_location: null, map_lat: null, map_lng: null, title: null, album: null });
  set(22, { place: null, map_location: null, map_lat: null, map_lng: null });
  return base;
}

async function v2Suite() {
  const seedV2 = datasetV2();
  const bodies0 = allPatchBodies.length;
  const pgv = await launch({ gzip: true, authed: true, schema: 'v2', photos: seedV2 });
  try {
    await fresh(pgv, 1440, 900);
    const info = JSON.parse(await pgv.eval(`JSON.stringify((() => { const s = window.__fe.store; return { caps: s.capabilities(), authed: s.getState().session.authed, n: s.getState().items.length }; })())`));
    t('(v2) el almacén real detecta el esquema migrado (independentAlbums) y la sesión', info.caps.independentAlbums === true && info.authed && info.n >= 20, J(info));

    /* ───────── Estructura y peticiones ───────── */
    await run('(v2) estructura: seis campos en orden, nombre libre, sin lista que se abra sola', async () => {
      pgv.clearRequests();
      await mount(pgv, 1, { heading: true });
      await pgv.waitFor(`window.__fe.store.getState().albums.status === 'ready'`, 6000);
      await pgv.sleep(150);
      const all = pgv.requests.map((r) => `${r.method} ${r.path}`);
      t('abrir el editor (v2) pide los álbumes UNA vez (un solo GET a /albums) y nada más', albumGets(pgv).length === 1 && all.length === 1, J(all));
      await mount(pgv, 2);
      await pgv.sleep(200);
      t('al abrirlo otra vez no vuelve a pedirlos (caché)', albumGets(pgv).length === 1 && pgv.requests.length === 1, J(pgv.requests.map((r) => `${r.method} ${r.path}`)));
      await mount(pgv, 1, { heading: true });
      await pgv.sleep(250);
      const m = JSON.parse(await pgv.eval(`JSON.stringify((() => {
        const fe = window.__fe; const labels = [...fe.host.querySelectorAll('.gf-editor .gf-label')].map((l) => l.textContent.trim());
        const y = (el) => Math.round(el.getBoundingClientRect().y);
        const f = (l) => fe.f(l);
        const name = f('Nombre del recuerdo');
        const ids = [...fe.host.querySelectorAll('[id]')].map((e) => e.id);
        return { labels, y: { name: y(name), album: y(f('Álbum o carpeta')), date: y(f('Fecha del recuerdo')), place: y(f('Lugar')), msg: y(f('Mensaje')), loc: y(fe.q('.gf-ed-loc')) },
          nameRole: name.getAttribute('role'), nameType: name.type, nameVal: name.value, nameList: !!fe.q('.gf-suggest:not([hidden])'), rename: !!fe.host.querySelector('.gf-check:not([hidden])'),
          albumVal: f('Álbum o carpeta').value, albumRole: f('Álbum o carpeta').getAttribute('role'), albumRO: f('Álbum o carpeta').readOnly, dup: ids.length - new Set(ids).size,
          lead: !!fe.q('.gf-album__lead svg'), toggleBg: getComputedStyle(fe.q('.gf-album__toggle')).backgroundColor, open: !!fe.q('.gf-newalb__open') && !fe.q('.gf-newalb__open').hidden, panelHidden: fe.q('.gf-newalb__panel').hidden,
          openText: fe.q('.gf-newalb__open').textContent.trim(), text: fe.host.textContent };
      })())`));
      t('orden: Nombre · Álbum o carpeta · Fecha · Lugar · Mensaje · Ubicación geográfica', J(m.labels) === J(['Nombre del recuerdo', 'Álbum o carpeta', 'Fecha del recuerdo', 'Lugar', 'Mensaje', 'Ubicación geográfica']), J(m.labels));
      t('el orden visual coincide (nombre < álbum < fecha ≤ lugar < mensaje < ubicación)', m.y.name < m.y.album && m.y.album < m.y.date && m.y.date <= m.y.place && m.y.place < m.y.msg && m.y.msg < m.y.loc, J(m.y));
      t('«Nombre del recuerdo» es texto libre (no combobox) con el nombre del recuerdo (title), sin lista y sin casilla de «renombrar»', m.nameRole === null && m.nameType === 'text' && m.nameVal === 'Nuestro primer cumpleaños' && !m.nameList && !m.rename, J(m));
      t('«Álbum o carpeta»: selector de solo lectura con el álbum actual, carpeta lineal y acción lavanda (#F1EAF9)', m.albumVal === 'Cumpleaños de Zamir 🎂' && m.albumRole === 'combobox' && m.albumRO && m.lead && m.toggleBg === 'rgb(241, 234, 249)', J(m));
      t('debajo, «Crear álbum» (plegado) y sin ids duplicados', m.open && m.panelHidden && m.openText === 'Crear álbum' && m.dup === 0, J(m));
      t('sin autor ni fecha de subida en el cuerpo del editor (el visor ya los muestra)', !/Lo subió|Fecha de subida|Subido el/i.test(m.text), m.text.slice(0, 160));
      // enfocar el nombre con puntero fino no abre ninguna lista
      await pgv.eval(`window.__fe.f('Nombre del recuerdo').focus()`);
      await pgv.sleep(150);
      t('enfocar el nombre NO abre ninguna lista (la lista de álbumes ya no se abre sola)', await pgv.eval(`!window.__fe.q('.gf-suggest:not([hidden])')`));
      await pgv.eval(`window.__fe.f('Álbum o carpeta').focus()`);
      await pgv.sleep(100);
      t('enfocar el álbum tampoco abre la lista (se abre con un toque, la flecha o el teclado)', await pgv.eval(`!window.__fe.q('.gf-suggest:not([hidden])')`));
      await shot2(pgv, '01-editor-v2-1440x900-seis-campos');
      t('arranca limpio: sin cambios', (await pgv.eval(`window.__fe.ed.isDirty()`)) === false);
    });

    /* ───────── Nombre y álbum son independientes (parches REALES) ───────── */
    await run('(v2) nombre y álbum independientes: cada PATCH lleva solo lo que cambió', async () => {
      pgv.clearRequests();
      await mount(pgv, 1);
      await pgv.waitFor(`window.__fe.store.getState().albums.status === 'ready'`, 6000);
      const nameSel = await S(pgv, 'Nombre del recuerdo');
      await typeInto(pgv, nameSel, 'Una tarde de helado 🍦');
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.saved.length === 1`, 6000);
      let p = patches(pgv);
      t('cambiar SOLO el nombre → PATCH {title} y nada más (ni álbum, ni otras fotos)', p.length === 1 && J(p[0].body) === J({ title: 'Una tarde de helado 🍦' }) && J(patchIds(pgv)) === J([1]), J(p.map((x) => [x.search, x.body])));
      t('el álbum de la foto y las demás fotos del álbum no cambiaron', dbRow(pgv, 1).album_id === '00000000-0000-4000-8000-000000000001' && dbRow(pgv, 9).title === 'Recuerdo 9 · Cumpleaños de Zamir 🎂' && dbRow(pgv, 12).title === 'Recuerdo 12 · Cumpleaños de Zamir 🎂');
      collectPatches(pgv);

      pgv.clearRequests();
      await mount(pgv, 1);
      const albSel = await S(pgv, 'Álbum o carpeta');
      await pgv.click(albSel);
      await pgv.sleep(150);
      const opts = JSON.parse(await pgv.eval(`JSON.stringify([...window.__fe.host.querySelectorAll('.gf-albfield [role=option]')].map((o) => [o.textContent.trim(), o.dataset.current === 'true']))`));
      t('la lista ofrece «Sin álbum» y los 4 álbumes existentes con su cantidad de fotos', opts.length === 5 && opts[0][0] === 'Sin álbum' && opts.some(([x]) => /^Navidad en casa 🎄2 fotos$/.test(x)) && opts.some(([x]) => /^Año Nuevo en Chía4 fotos$/.test(x)), J(opts));
      t('el álbum actual está marcado', opts.filter(([, c]) => c).length === 1 && /Cumpleaños de Zamir/.test(opts.find(([, c]) => c)[0]), J(opts));
      await shot2(pgv, '02-editor-v2-1440x900-selector-de-album-abierto');
      const target = JSON.parse(await pgv.eval(`JSON.stringify([...window.__fe.host.querySelectorAll('.gf-albfield [role=option]')].findIndex((o) => /Navidad en casa/.test(o.textContent)))`));
      await pgv.eval(`window.__fe.host.querySelectorAll('.gf-albfield [role=option]')[${target}].click()`);
      await pgv.sleep(150);
      t('elegir un álbum lo pone en el selector, cierra la lista y NO toca el nombre', await pgv.eval(`window.__fe.f('Álbum o carpeta').value === 'Navidad en casa 🎄' && window.__fe.q('.gf-albfield .gf-suggest').hidden && window.__fe.f('Nombre del recuerdo').value === 'Una tarde de helado 🍦' && window.__fe.ed.isDirty()`));
      t('mover de álbum no guarda nada todavía', pgv.writes().length === 0);
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.saved.length === 1`, 6000);
      p = patches(pgv);
      t('cambiar SOLO el álbum → PATCH {album_id} y nada más (el nombre no se envía)', p.length === 1 && J(Object.keys(p[0].body)) === J(['album_id']) && p[0].body.album_id === pgv.db.albums.find((a) => a.name === 'Navidad en casa 🎄').id, J(p.map((x) => x.body)));
      t('la columna histórica «album» no se escribe en v2 y el nombre sigue igual', !('album' in p[0].body) && dbRow(pgv, 1).title === 'Una tarde de helado 🍦');
      collectPatches(pgv);

      // «Sin álbum» → album_id null; y ambos a la vez
      pgv.clearRequests();
      await mount(pgv, 2);
      await typeInto(pgv, await S(pgv, 'Nombre del recuerdo'), 'Noche buena');
      await pgv.eval(`window.__fe.f('Álbum o carpeta').focus()`);
      await key(pgv, 'ArrowDown', 'ArrowDown', 40);
      await key(pgv, 'Home', 'Home', 36);
      await key(pgv, 'Enter', 'Enter', 13, 0, '\r');
      t('con el teclado: ↓ abre, Inicio va a «Sin álbum» y Enter lo elige', await pgv.eval(`window.__fe.f('Álbum o carpeta').value === 'Sin álbum' && window.__fe.q('.gf-albfield .gf-suggest').hidden`));
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.saved.length === 1`, 6000);
      p = patches(pgv);
      t('nombre + «Sin álbum» → un PATCH {title, album_id: null}', p.length === 1 && J(p[0].body) === J({ title: 'Noche buena', album_id: null }), J(p.map((x) => x.body)));
      collectPatches(pgv);
    });

    /* ───────── Selector de álbum: teclado y ARIA ───────── */
    await run('(v2) selector de álbum: teclado, roles y activedescendant', async () => {
      await mount(pgv, 9);
      pgv.clearRequests();
      const sel = await S(pgv, 'Álbum o carpeta');
      await pgv.eval(`window.__fe.f('Álbum o carpeta').focus(); window.__fe.escSeen = 0`);
      const st = () => pgv.eval(`JSON.stringify((() => { const i = window.__fe.f('Álbum o carpeta'); const l = window.__fe.q('.gf-albfield .gf-suggest'); const act = i.getAttribute('aria-activedescendant'); const el = act && document.getElementById(act);
        return { exp: i.getAttribute('aria-expanded'), hidden: l.hidden, role: l.getAttribute('role'), ctl: i.getAttribute('aria-controls') === l.id, act: el ? el.textContent.trim() : null, sel: [...l.querySelectorAll('[aria-selected=true]')].length, n: l.querySelectorAll('[role=option]').length, label: l.getAttribute('aria-label') }; })())`).then(JSON.parse);
      await key(pgv, 'ArrowDown', 'ArrowDown', 40);
      let s = await st();
      t('↓ abre la lista (role=listbox, aria-expanded=true, aria-controls) y resalta el álbum actual', s.exp === 'true' && !s.hidden && s.role === 'listbox' && s.ctl && /Cumpleaños de Zamir/.test(s.act) && s.sel === 1 && s.n === 5 && s.label === 'Álbum o carpeta', J(s));
      await key(pgv, 'ArrowDown', 'ArrowDown', 40);
      s = await st();
      t('↓ mueve la selección (un solo aria-selected) y actualiza aria-activedescendant', s.sel === 1 && s.act && !/Cumpleaños de Zamir/.test(s.act), J(s));
      await key(pgv, 'End', 'End', 35);
      s = await st();
      t('Fin va a la última opción', /^Picnic en el Parque Principal/.test(s.act), J(s));
      await key(pgv, 'Home', 'Home', 36);
      s = await st();
      t('Inicio va a «Sin álbum»', s.act === 'Sin álbum', J(s));
      await key(pgv, 'ArrowUp', 'ArrowUp', 38);
      s = await st();
      t('↑ desde el principio da la vuelta a la última', /^Picnic en el Parque Principal/.test(s.act), J(s));
      await pgv.eval(`window.__fe.escSeen = 0`);
      await key(pgv, 'Escape', 'Escape', 27);
      s = await st();
      t('Esc cierra la lista, no la elige y NO sube al visor', s.hidden && s.exp === 'false' && s.act === null && (await pgv.eval(`window.__fe.escSeen === 0 && !window.__fe.ed.isDirty()`)), J(s));
      await key(pgv, 'Escape', 'Escape', 27);
      t('con la lista cerrada, Esc llega al anfitrión', (await pgv.eval(`window.__fe.escSeen`)) === 1);
      await pgv.eval(`window.__fe.f('Álbum o carpeta').focus()`);
      await key(pgv, 'N', 'KeyN', 78, 0, 'N');
      s = await st();
      t('escribir una letra abre la lista y salta a la primera opción que empieza así (mecanografía rápida)', !s.hidden && /^Navidad/.test(s.act), J(s));
      await key(pgv, 'Enter', 'Enter', 13, 0, '\r');
      t('Enter elige la opción resaltada y el foco se queda en el selector', await pgv.eval(`window.__fe.f('Álbum o carpeta').value === 'Navidad en casa 🎄' && document.activeElement === window.__fe.f('Álbum o carpeta')`));
      await key(pgv, 'Enter', 'Enter', 13, 0, '\r');
      t('Enter con la lista cerrada pasa al siguiente campo (la fecha) sin guardar', (await pgv.eval(`document.activeElement.type === 'date'`)) && patches(pgv).length === 0, J([await pgv.eval(`document.activeElement.tagName + '.' + document.activeElement.className`), patches(pgv).length]));
      await pgv.eval(`window.__fe.f('Álbum o carpeta').focus()`);
      await key(pgv, ' ', 'Space', 32, 0, ' ');
      t('Espacio abre la lista', await pgv.eval(`!window.__fe.q('.gf-albfield .gf-suggest').hidden`));
      await key(pgv, 'Tab', 'Tab', 9);
      t('Tab cierra la lista y avanza el foco', await pgv.eval(`window.__fe.q('.gf-albfield .gf-suggest').hidden && document.activeElement !== window.__fe.f('Álbum o carpeta')`));
      // Un toque en el campo y en la flecha abre y cierra
      await pgv.click(sel);
      t('un clic en el campo abre la lista', await pgv.eval(`!window.__fe.q('.gf-albfield .gf-suggest').hidden`));
      await pgv.click(`${H} .gf-album__toggle`);
      t('y la flecha lavanda la cierra', await pgv.eval(`window.__fe.q('.gf-albfield .gf-suggest').hidden`));
    });

    /* ───────── Crear álbum en línea ───────── */
    await run('(v2) «Crear álbum» en línea: validación, pendiente, cancelar y crear al guardar', async () => {
      pgv.clearRequests();
      const albumsBefore = pgv.db.albums.length;
      await mount(pgv, 5);
      await pgv.waitFor(`window.__fe.store.getState().albums.status === 'ready'`, 6000);
      await pgv.click(`${H} .gf-newalb__open`);
      await pgv.sleep(150);
      const o = JSON.parse(await pgv.eval(`JSON.stringify({ panel: !window.__fe.q('.gf-newalb__panel').hidden, opener: window.__fe.q('.gf-newalb__open').hidden, focus: document.activeElement === window.__fe.q('.gf-newalb__input'), ph: window.__fe.q('.gf-newalb__input').placeholder, max: window.__fe.q('.gf-newalb__input').maxLength, go: window.__fe.q('.gf-newalb__go').textContent.trim(), goH: Math.round(window.__fe.q('.gf-newalb__go').getBoundingClientRect().height), aria: window.__fe.q('.gf-newalb__input').getAttribute('aria-label') })`));
      t('«Crear álbum» despliega un campo corto con «Crear» y cancelar, con el foco dentro (máx. 80)', o.panel && o.opener && o.focus && o.go === 'Crear' && o.goH >= 44 && o.max === 80 && o.ph === 'Nombre del álbum' && o.aria === 'Nombre del álbum nuevo', J(o));
      await shot2(pgv, '03-editor-v2-1440x900-crear-album-en-linea');
      await pgv.click(`${H} .gf-newalb__go`);
      await pgv.sleep(100);
      let e = JSON.parse(await pgv.eval(`JSON.stringify({ msg: window.__fe.q('.gf-newalb__err').textContent, role: window.__fe.q('.gf-newalb__err').getAttribute('role'), inv: window.__fe.q('.gf-newalb__input').getAttribute('aria-invalid'), desc: document.getElementById(window.__fe.q('.gf-newalb__input').getAttribute('aria-describedby')) === window.__fe.q('.gf-newalb__err'), still: !window.__fe.q('.gf-newalb__panel').hidden })`));
      t('vacío: «Escribe un nombre para el álbum.» junto al campo (role=alert, aria-invalid) y el panel sigue abierto', e.msg === 'Escribe un nombre para el álbum.' && e.role === 'alert' && e.inv === 'true' && e.desc && e.still, J(e));
      await typeInto(pgv, `${H} .gf-newalb__input`, 'cumpleanos de zamir 🎂');
      e = JSON.parse(await pgv.eval(`JSON.stringify({ msg: window.__fe.q('.gf-newalb__err').textContent, hidden: window.__fe.q('.gf-newalb__err').hidden })`));
      t('duplicado (sin distinguir mayúsculas ni acentos): «Ya existe un álbum llamado «Cumpleaños de Zamir 🎂».»', e.msg === 'Ya existe un álbum llamado «Cumpleaños de Zamir 🎂».' && !e.hidden, J(e));
      await key(pgv, 'Enter', 'Enter', 13, 0, '\r');
      t('Enter con un duplicado no crea nada y no guarda el recuerdo', await pgv.eval(`window.__fe.q('.gf-albfield input[role=combobox]').value === 'Sin álbum' && !window.__fe.q('.gf-newalb__panel').hidden`) && pgv.writes().length === 0);
      await pgv.eval(`(() => { const i = window.__fe.q('.gf-newalb__input'); i.value = 'x'.repeat(95); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      t('demasiado largo: el campo admite 80 y, si se supera por otra vía, se avisa', await pgv.eval(`/hasta 80 caracteres/.test(window.__fe.q('.gf-newalb__err').textContent)`));
      await typeInto(pgv, `${H} .gf-newalb__input`, '  Nuestro   rincón secreto ');
      t('un nombre válido no muestra error', await pgv.eval(`window.__fe.q('.gf-newalb__err').hidden`));
      await key(pgv, 'Enter', 'Enter', 13, 0, '\r');
      await pgv.sleep(150);
      const pend = JSON.parse(await pgv.eval(`JSON.stringify({ value: window.__fe.q('.gf-albfield input[role=combobox]').value, help: window.__fe.q('.gf-albfield .gf-help').textContent, helpHidden: window.__fe.q('.gf-albfield .gf-help').hidden, panelHidden: window.__fe.q('.gf-newalb__panel').hidden, opener: !window.__fe.q('.gf-newalb__open').hidden, dirty: window.__fe.ed.isDirty(), focus: document.activeElement === window.__fe.q('.gf-albfield input[role=combobox]'), saved: window.__fe.saved.length })`));
      t('Enter (o «Crear») deja el álbum PENDIENTE: «Nuevo álbum: Nuestro rincón secreto» (espacios colapsados), con aviso de que se creará al guardar', pend.value === 'Nuevo álbum: Nuestro rincón secreto' && pend.help === 'Se creará al guardar los cambios.' && !pend.helpHidden && pend.panelHidden && pend.opener && pend.dirty && pend.focus && pend.saved === 0, J(pend));
      t('Enter dentro del campo del álbum NO guardó el recuerdo y todavía NO se creó nada en la base de datos', patches(pgv).length === 0 && albumPosts(pgv).length === 0 && pgv.writes().length === 0 && pgv.db.albums.length === albumsBefore, J(pgv.writes().map((w) => `${w.method} ${w.path}`)));
      await pgv.click(await S(pgv, 'Álbum o carpeta'));
      const lst = JSON.parse(await pgv.eval(`JSON.stringify([...window.__fe.host.querySelectorAll('.gf-albfield [role=option]')].map((o) => [o.textContent.trim(), o.dataset.current === 'true']))`));
      t('la lista muestra «Sin álbum», el pendiente «Nuevo álbum: …» (marcado) y los existentes', lst.length === 6 && lst[1][0] === 'Nuevo álbum: Nuestro rincón secreto' && lst[1][1] === true, J(lst));
      await shot2(pgv, '04-editor-v2-1440x900-album-pendiente');
      await key(pgv, 'Escape', 'Escape', 27);
      // Cancelar no deja huérfanos
      await pgv.click(`${H} .gf-ed-cancel`);
      await pgv.sleep(200);
      t('«Cancelar» descarta el álbum pendiente: vuelve a «Sin álbum», sin escrituras y sin álbumes huérfanos', await pgv.eval(`window.__fe.q('.gf-albfield input[role=combobox]').value === 'Sin álbum' && !window.__fe.ed.isDirty()`) && pgv.writes().length === 0 && pgv.db.albums.length === albumsBefore);
      // Cerrar el panel sin confirmar no crea nada
      await pgv.click(`${H} .gf-newalb__open`);
      await typeInto(pgv, `${H} .gf-newalb__input`, 'Borrador que no se confirma');
      await key(pgv, 'Escape', 'Escape', 27);
      t('Esc dentro del campo lo pliega, devuelve el foco a «Crear álbum» y no cambia nada (el visor no lo ve)', await pgv.eval(`window.__fe.q('.gf-newalb__panel').hidden && document.activeElement === window.__fe.q('.gf-newalb__open') && !window.__fe.ed.isDirty() && window.__fe.escSeen === 0`));
      await pgv.click(`${H} .gf-newalb__open`);
      await typeInto(pgv, `${H} .gf-newalb__input`, 'Otro borrador');
      await pgv.click(`${H} .gf-newalb__cancel`);
      t('la × cancela el campo sin crear nada', await pgv.eval(`window.__fe.q('.gf-newalb__panel').hidden && !window.__fe.ed.isDirty()`) && pgv.writes().length === 0);
      // Crear de verdad al guardar
      await pgv.click(`${H} .gf-newalb__open`);
      await typeInto(pgv, `${H} .gf-newalb__input`, 'Nuestro rincón secreto');
      await pgv.click(`${H} .gf-newalb__go`);
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.saved.length === 1`, 8000);
      const w = pgv.writes().map((x) => `${x.method} ${x.path}`);
      t('«Guardar cambios» crea el álbum (POST /albums) y DESPUÉS guarda el recuerdo (PATCH) — en ese orden', J(w) === J(['POST /rest/v1/albums', 'PATCH /rest/v1/photos']), J(w));
      const created = pgv.db.albums.find((a) => a.name === 'Nuestro rincón secreto');
      const pp = patches(pgv);
      t('el álbum existe una sola vez en la base de datos y el PATCH lleva SOLO {album_id: <su id>}', !!created && pgv.db.albums.length === albumsBefore + 1 && pp.length === 1 && J(pp[0].body) === J({ album_id: created.id }), J([created, pp.map((x) => x.body)]));
      t('el recuerdo quedó dentro del álbum nuevo; el selector lo muestra como álbum real (ya no «Nuevo álbum:») y el almacén lo conoce', dbRow(pgv, 5).album_id === created.id && (await pgv.eval(`window.__fe.f('Álbum o carpeta').value === 'Nuestro rincón secreto' && window.__fe.store.albums().some((a) => a.name === 'Nuestro rincón secreto' && a.count === 1)`)));
      collectPatches(pgv);
    });

    /* ───────── Reintento sin duplicar, fallos y carreras ───────── */
    await run('(v2) álbum nuevo: reintento sin duplicarlo, fallo al crear y «ya existe»', async () => {
      // 1) el álbum se crea y el PATCH falla: al reintentar NO se crea otra vez
      pgv.clearRequests();
      await mount(pgv, 13);
      await pgv.waitFor(`window.__fe.store.getState().albums.status === 'ready'`, 6000);
      await pgv.click(`${H} .gf-newalb__open`);
      await typeInto(pgv, `${H} .gf-newalb__input`, 'Segundo álbum');
      await key(pgv, 'Enter', 'Enter', 13, 0, '\r');
      pgv.failNext('PATCH /rest/v1/photos', { status: 500, times: 1 });
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.q('.gf-banner')?.dataset.kind === 'error'`, 8000);
      await pgv.sleep(200);
      const e1 = JSON.parse(await pgv.eval(`JSON.stringify({ v: window.__fe.f('Álbum o carpeta').value, help: window.__fe.q('.gf-albfield .gf-help').hidden, dirty: window.__fe.ed.isDirty(), title: window.__fe.q('.gf-banner__title').textContent, text: window.__fe.q('.gf-banner__text').textContent })`));
      t('si el segundo paso falla se avisa («Lo que escribiste sigue aquí»), el álbum ya está creado y la selección es ese álbum', e1.title === 'No se pudieron guardar los cambios' && /sigue aquí/.test(e1.text) && e1.v === 'Segundo álbum' && e1.help && e1.dirty, J(e1));
      t('en este punto hay un POST /albums y un PATCH fallido', albumPosts(pgv).length === 1 && patches(pgv).length === 1);
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.saved.length === 1`, 8000);
      const created = pgv.db.albums.filter((a) => a.name === 'Segundo álbum');
      t('al reintentar NO se crea otro álbum (sigue habiendo un solo POST /albums) y el PATCH usa el id del creado', albumPosts(pgv).length === 1 && created.length === 1 && patches(pgv).length === 2 && patches(pgv).every((p) => J(p.body) === J({ album_id: created[0].id })), J([albumPosts(pgv).length, created.length, patches(pgv).map((p) => p.body)]));
      collectPatches(pgv);

      // 2) falla CREAR el álbum: no se guarda nada del recuerdo, el pendiente se conserva y el reintento funciona
      pgv.clearRequests();
      await mount(pgv, 20);
      await pgv.waitFor(`window.__fe.store.getState().albums.status === 'ready'`, 6000);
      await typeInto(pgv, await S(pgv, 'Nombre del recuerdo'), 'Con álbum nuevo');
      await pgv.click(`${H} .gf-newalb__open`);
      await typeInto(pgv, `${H} .gf-newalb__input`, 'Tercer álbum');
      await key(pgv, 'Enter', 'Enter', 13, 0, '\r');
      pgv.failNext('POST /rest/v1/albums', { status: 500, times: 1 });
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.q('.gf-banner')?.dataset.kind === 'error'`, 8000);
      await pgv.sleep(200);
      const e2 = JSON.parse(await pgv.eval(`JSON.stringify({ title: window.__fe.q('.gf-banner__title').textContent, text: window.__fe.q('.gf-banner__text').textContent, v: window.__fe.f('Álbum o carpeta').value, name: window.__fe.f('Nombre del recuerdo').value, label: window.__fe.q('.gf-ed-save').textContent.trim(), phase: window.__fe.q('.gf-editfoot').dataset.phase, busy: window.__fe.busy })`));
      t('si falla CREAR el álbum: mensaje claro, nada del recuerdo se guarda (cero PATCH), lo escrito y el pendiente siguen', e2.title === 'No se pudieron guardar los cambios' && /No se pudo guardar el álbum/.test(e2.text) && /sigue aquí/.test(e2.text) && patches(pgv).length === 0 && e2.v === 'Nuevo álbum: Tercer álbum' && e2.name === 'Con álbum nuevo' && e2.label === 'Guardar cambios' && e2.phase === 'edit' && J(e2.busy) === J([true, false]), J(e2));
      t('y no quedó ningún álbum a medias en la base de datos', !pgv.db.albums.some((a) => a.name === 'Tercer álbum'));
      await shot2(pgv, '05-editor-v2-1440x900-error-al-crear-album');
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.saved.length === 1`, 8000);
      t('reintentar crea el álbum una vez y guarda {title, album_id}', albumPosts(pgv).length === 2 && pgv.db.albums.filter((a) => a.name === 'Tercer álbum').length === 1 && J(Object.keys(patches(pgv)[0].body).sort()) === J(['album_id', 'title']), J(patches(pgv).map((p) => p.body)));
      collectPatches(pgv);

      // 3) carrera: otro dispositivo creó el mismo álbum mientras tanto → se usa el existente (duplicate_name)
      pgv.clearRequests();
      await mount(pgv, 21);
      await pgv.waitFor(`window.__fe.store.getState().albums.status === 'ready'`, 6000);
      await pgv.click(`${H} .gf-newalb__open`);
      await typeInto(pgv, `${H} .gf-newalb__input`, 'Album Carrera');
      await key(pgv, 'Enter', 'Enter', 13, 0, '\r');
      pgv.db.albums.push({ id: '00000000-0000-4000-8000-0000000000aa', name: 'album carrera', description: null, cover_photo_id: null, created_by: 'u1', created_at: '2026-02-01T00:00:00.000Z', updated_at: '2026-02-01T00:00:00.000Z' });
      const nAlb = pgv.db.albums.length;
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.saved.length === 1`, 8000);
      const pr = patches(pgv);
      t('«ya existe» (duplicate_name) al crear: se usa el álbum existente, sin duplicar y sin error', pgv.db.albums.length === nAlb && pr.length === 1 && J(pr[0].body) === J({ album_id: '00000000-0000-4000-8000-0000000000aa' }), J([pgv.db.albums.length, nAlb, pr.map((x) => x.body)]));
      collectPatches(pgv);
    });

    /* ───────── Lugar: elegir, crear, duplicar por clave ───────── */
    await run('(v2) lugar: coincidencias al escribir y «Crear “…”» al final', async () => {
      pgv.clearRequests();
      await mount(pgv, 22);
      const placeSel = await S(pgv, 'Lugar');
      await typeInto(pgv, placeSel, 'ch');
      const a = JSON.parse(await pgv.eval(`JSON.stringify([...window.__fe.host.querySelectorAll('.gf-ed-row2 .gf-suggest:not([hidden]) [role=option]')].map((o) => [o.textContent.trim(), o.classList.contains('gf-suggest__item--create')]))`));
      t('al escribir se filtran los lugares que ya existen (Chía) y, al final, «Crear “ch”» porque es un lugar nuevo', a.length >= 2 && a[0][0] === 'Chía' && a.at(-1)[0] === 'Crear “ch”' && a.at(-1)[1] === true && a.slice(0, -1).every(([, c]) => !c), J(a));
      await typeInto(pgv, placeSel, 'Nuestro rinconcito');
      const b = JSON.parse(await pgv.eval(`JSON.stringify((() => { const l = window.__fe.q('.gf-ed-row2 .gf-suggest'); const o = [...l.querySelectorAll('[role=option]')]; const c = l.querySelector('.gf-suggest__item--create'); const cs = c && getComputedStyle(c); const r = c && c.getBoundingClientRect();
        return { hidden: l.hidden, n: o.length, text: c && c.textContent.trim(), role: c && c.getAttribute('role'), h: r && Math.round(r.height), bg: cs && cs.backgroundColor, color: cs && cs.color, icon: !!(c && c.querySelector('svg')), iconColor: c && getComputedStyle(c.querySelector('svg')).color, last: o.at(-1) === c, weight: cs && cs.fontWeight }; })())`));
      t('sin coincidencias: la lista tiene solo la acción «Crear “Nuestro rinconcito”» (role=option, ≥ 44 px, fondo lavanda #F1EAF9, texto #7945B8, icono de ubicación)', !b.hidden && b.n === 1 && b.text === 'Crear “Nuestro rinconcito”' && b.role === 'option' && b.h >= 44 && b.bg === 'rgb(241, 234, 249)' && b.color === 'rgb(121, 69, 184)' && b.icon && b.iconColor === 'rgb(121, 69, 184)' && b.last, J(b));
      await shot2(pgv, '06-editor-v2-1440x900-lugar-crear');
      await key(pgv, 'ArrowDown', 'ArrowDown', 40);
      const k = JSON.parse(await pgv.eval(`JSON.stringify((() => { const i = window.__fe.f('Lugar'); const act = document.getElementById(i.getAttribute('aria-activedescendant') || ''); return { act: act && act.textContent.trim(), sel: act && act.getAttribute('aria-selected'), exp: i.getAttribute('aria-expanded') }; })())`));
      t('con el teclado se llega a «Crear…» (↓): aria-activedescendant y aria-selected', k.act === 'Crear “Nuestro rinconcito”' && k.sel === 'true' && k.exp === 'true', J(k));
      await key(pgv, 'Enter', 'Enter', 13, 0, '\r');
      const c = JSON.parse(await pgv.eval(`JSON.stringify({ v: window.__fe.f('Lugar').value, open: !window.__fe.q('.gf-ed-row2 .gf-suggest').hidden, help: window.__fe.q('.gf-ed-row2 .gf-field:last-child .gf-help').textContent, dirty: window.__fe.ed.isDirty(), focus: document.activeElement === window.__fe.f('Lugar'), saved: window.__fe.saved.length, form: !!window.__fe.q('.gf-editor'), dialogs: document.querySelectorAll('dialog[open]').length })`));
      t('elegir «Crear…» pone el nombre en el campo, cierra la lista y avisa «Lugar nuevo…»; no abre ventanas ni sale del formulario', c.v === 'Nuestro rinconcito' && !c.open && /^Lugar nuevo\./.test(c.help) && c.dirty && c.focus && c.saved === 0 && c.form && c.dialogs === 0, J(c));
      t('NADA se guardó todavía (cero escrituras) y el lugar nuevo aún no está en el catálogo', pgv.writes().length === 0 && (await pgv.eval(`!window.__fe.store.places().some((p) => p.name === 'Nuestro rinconcito')`)));
      await shot2(pgv, '07-editor-v2-1440x900-lugar-nuevo-elegido');
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.saved.length === 1`, 6000);
      const p = patches(pgv);
      t('«Guardar cambios» escribe el lugar nuevo como texto: PATCH {place} y nada más (no hay tabla de lugares)', p.length === 1 && J(p[0].body) === J({ place: 'Nuestro rinconcito' }) && pgv.writes().length === 1 && dbRow(pgv, 22).place === 'Nuestro rinconcito', J(p.map((x) => x.body)));
      t('después aparece en el catálogo del almacén (store.places) y en las coincidencias', await pgv.eval(`window.__fe.store.places().some((pl) => pl.name === 'Nuestro rinconcito' && pl.count === 1) && window.__fe.store.matchPlaces('rincon').length === 1`));
      collectPatches(pgv);
      // Ya existe: escribirlo de nuevo NO ofrece crearlo
      await mount(pgv, 5);
      await typeInto(pgv, await S(pgv, 'Lugar'), 'Nuestro rinconcito');
      await pgv.sleep(100);
      t('escribir un lugar que ya existe NO ofrece «Crear…» (la lista se cierra: es la única coincidencia)', await pgv.eval(`!window.__fe.q('.gf-suggest__item--create') && window.__fe.q('.gf-ed-row2 .gf-suggest').hidden && !window.__fe.q('.gf-ed-row2 .gf-field:last-child .gf-help').textContent`));
      // Duplicado por clave (espacios, mayúsculas, acentos): se usa la grafía existente
      const before = await pgv.eval(`window.__fe.store.places().length`);
      await typeInto(pgv, await S(pgv, 'Lugar'), '  CHIA ');
      const d = JSON.parse(await pgv.eval(`JSON.stringify({ help: window.__fe.q('.gf-ed-row2 .gf-field:last-child .gf-help').textContent, create: !!window.__fe.q('.gf-suggest__item--create'), v: window.__fe.f('Lugar').value })`));
      t('«  CHIA » coincide por clave con «Chía»: no ofrece crear y avisa que se guardará con la grafía existente', d.create === false && d.help === 'Ya existe «Chía»: se guardará con ese nombre.', J(d));
      pgv.clearRequests();
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.saved.length === 1`, 6000);
      const p2 = patches(pgv);
      t('al guardar se envía «Chía» (la grafía existente), sin crear un lugar duplicado', p2.length === 1 && J(p2[0].body) === J({ place: 'Chía' }) && (await pgv.eval(`window.__fe.store.places().length`)) === before, J([p2.map((x) => x.body), before]));
      collectPatches(pgv);
      // Los nombres históricos de otras fotos no se tocan
      const histBefore = seedV2.find((r) => r.id === 11).place; // «Mosquera»
      t('los nombres de lugar históricos de otras fotos no se tocaron', dbRow(pgv, 11).place === histBefore && dbRow(pgv, 15).place === seedV2.find((r) => r.id === 15).place);
      // Validación
      await mount(pgv, 20);
      await pgv.eval(`(() => { const i = window.__fe.f('Lugar'); i.value = 'L'.repeat(200); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      pgv.clearRequests();
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.sleep(250);
      const long = JSON.parse(await pgv.eval(`JSON.stringify({ msg: window.__fe.q('.gf-ed-row2 .gf-field:last-child .gf-error').textContent, inv: window.__fe.f('Lugar').getAttribute('aria-invalid'), focus: document.activeElement === window.__fe.f('Lugar') })`));
      t('un lugar de más de 160 caracteres se rechaza junto al campo (aria-invalid, foco) y no se envía nada', /hasta 160 caracteres/.test(long.msg) && long.inv === 'true' && long.focus && patches(pgv).length === 0, J(long));
      await typeInto(pgv, await S(pgv, 'Lugar'), '   ');
      t('solo espacios = vacío: no es un cambio ni ofrece crear nada', await pgv.eval(`!window.__fe.ed.isDirty() && !window.__fe.q('.gf-suggest__item--create')`));
    });

    /* ───────── Reutilizar la ubicación de un lugar ───────── */
    await run('(v2) lugar con coordenadas: «Usar la ubicación de…» solo si el recuerdo no tiene ninguna', async () => {
      pgv.clearRequests();
      // id 3: «Bogotá D.C.» (otras fotos tienen coordenadas) pero ESTA no tiene ubicación
      await mount(pgv, 3);
      const sg = JSON.parse(await pgv.eval(`JSON.stringify(window.__fe.store.suggestLocationFor(window.__fe.store.get(3), 'Bogotá D.C.'))`));
      t('(dato) el catálogo ofrece una ubicación reutilizable para «Bogotá D.C.» en un recuerdo sin ubicación', sg.reusable === true && sg.reason === 'reusable', J(sg));
      const r0 = JSON.parse(await pgv.eval(`JSON.stringify({ hidden: window.__fe.q('.gf-reuse-row').hidden, text: window.__fe.q('.gf-reuse').textContent.trim(), h: Math.round(window.__fe.q('.gf-reuse').getBoundingClientRect().height), bg: getComputedStyle(window.__fe.q('.gf-reuse')).backgroundColor, color: getComputedStyle(window.__fe.q('.gf-reuse')).color, loc: window.__fe.q('.gf-ed-loc__title').textContent })`));
      t('lo ofrece de forma discreta: «Usar la ubicación de “Bogotá D.C.”» (lavanda, texto púrpura), con la ubicación aún en «Sin ubicación»', !r0.hidden && r0.text === 'Usar la ubicación de “Bogotá D.C.”' && r0.bg === 'rgb(241, 234, 249)' && r0.color === 'rgb(121, 69, 184)' && r0.h >= 40 && r0.loc === 'Sin ubicación', J(r0));
      await shot2(pgv, '08-editor-v2-1440x900-usar-ubicacion-del-lugar');
      t('no la aplica sola: mientras no se pulsa, no hay cambios', (await pgv.eval(`window.__fe.ed.isDirty()`)) === false);
      await pgv.click(`${H} .gf-reuse`);
      await pgv.sleep(120);
      const r1 = JSON.parse(await pgv.eval(`JSON.stringify({ hidden: window.__fe.q('.gf-reuse-row').hidden, title: window.__fe.q('.gf-ed-loc__title').textContent, sub: window.__fe.q('.gf-ed-loc__sub').textContent, note: window.__fe.q('.gf-ed-loc__note').textContent, dirty: window.__fe.ed.isDirty(), focus: document.activeElement === window.__fe.f('Lugar'), place: window.__fe.f('Lugar').value })`));
      t('al pulsarla, la ubicación del lugar queda PENDIENTE en el formulario («se guardará con Guardar cambios»), la oferta desaparece y el foco vuelve al lugar', r1.hidden === true && r1.title && r1.title !== 'Sin ubicación' && /\d\.\d{5}, -\d+\.\d{5}/.test(r1.sub) && /Guardar cambios/.test(r1.note) && r1.dirty && r1.focus && r1.place === 'Bogotá D.C.', J(r1));
      t('aplicarla no escribió nada todavía', pgv.writes().length === 0);
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.saved.length === 1`, 6000);
      const p = patches(pgv);
      t('«Guardar cambios»: PATCH solo con la ubicación (map_*), sin tocar el lugar', p.length === 1 && J(Object.keys(p[0].body).sort()) === J(['map_lat', 'map_lng', 'map_location']) && Number.isFinite(p[0].body.map_lat), J(p.map((x) => x.body)));
      collectPatches(pgv);
      // id 13: ya tiene ubicación → nunca se ofrece ni se pisa
      await mount(pgv, 13);
      const ph = await pgv.eval(`window.__fe.q('.gf-reuse-row').hidden`);
      await typeInto(pgv, await S(pgv, 'Lugar'), 'Chía');
      await pgv.sleep(100);
      const sg2 = JSON.parse(await pgv.eval(`JSON.stringify(window.__fe.store.suggestLocationFor(window.__fe.store.get(13), 'Chía'))`));
      t('un recuerdo que YA tiene ubicación nunca recibe la oferta (ni con su lugar ni con otro con coordenadas)', ph === true && (await pgv.eval(`window.__fe.q('.gf-reuse-row').hidden`)) === true && sg2.reason === 'item_has_location', J([ph, sg2.reason]));
      pgv.clearRequests();
      await pgv.click(`${H} .gf-ed-save`);
      await pgv.waitFor(`window.__fe.saved.length === 1`, 6000);
      const p3 = patches(pgv);
      t('y al guardar el nuevo lugar la ubicación existente NO se sobrescribe (PATCH solo {place})', p3.length === 1 && J(p3[0].body) === J({ place: 'Chía' }) && dbRow(pgv, 13).map_lat === 4.5981, J(p3.map((x) => x.body)));
      collectPatches(pgv);
      // lugar sin coordenadas en ninguna foto: existe, pero no hay nada que ofrecer
      await mount(pgv, 5);
      await typeInto(pgv, await S(pgv, 'Lugar'), 'Funza 🌳');
      await pgv.sleep(100);
      const sg3 = JSON.parse(await pgv.eval(`JSON.stringify(window.__fe.store.suggestLocationFor(null, 'Funza 🌳'))`));
      t('un lugar que existe SIN coordenadas se puede elegir y no ofrece ninguna ubicación', sg3.reason === 'place_without_location' && (await pgv.eval(`window.__fe.q('.gf-reuse-row').hidden && !window.__fe.q('.gf-suggest__item--create')`)), J(sg3));
      await typeInto(pgv, await S(pgv, 'Lugar'), 'Un sitio inventado');
      t('un lugar nuevo tampoco ofrece ubicación', await pgv.eval(`window.__fe.q('.gf-reuse-row').hidden`));
      await typeInto(pgv, await S(pgv, 'Lugar'), 'Chía');
      await pgv.sleep(100);
      t('al escribir un lugar con coordenadas en un recuerdo sin ubicación, la oferta aparece y al quitar el texto desaparece', (await pgv.eval(`!window.__fe.q('.gf-reuse-row').hidden`)) && (await (async () => { await typeInto(pgv, await S(pgv, 'Lugar'), 'Otro sitio'); return pgv.eval(`window.__fe.q('.gf-reuse-row').hidden`); })()));
    });

    /* ───────── Cancelar, Esc y guardia de cambios con los campos nuevos ───────── */
    await run('(v2) cancelar restaura nombre, álbum, lugar y ubicación; Esc cierra las listas nuevas', async () => {
      pgv.clearRequests();
      await mount(pgv, 12);
      const base = JSON.parse(await pgv.eval(`JSON.stringify({ name: window.__fe.f('Nombre del recuerdo').value, album: window.__fe.f('Álbum o carpeta').value, place: window.__fe.f('Lugar').value })`));
      await typeInto(pgv, await S(pgv, 'Nombre del recuerdo'), 'Nombre cambiado');
      await pgv.click(`${H} .gf-newalb__open`);
      await typeInto(pgv, `${H} .gf-newalb__input`, 'Álbum de prueba');
      await key(pgv, 'Enter', 'Enter', 13, 0, '\r');
      await typeInto(pgv, await S(pgv, 'Lugar'), 'Lugar totalmente nuevo');
      await pgv.eval(`window.__fe.nextPick = { label: 'Chía', lat: 4.86, lng: -74.03 }`);
      await pgv.click(`${H} .gf-ed-loc__pick`);
      await pgv.sleep(120);
      t('con nombre, álbum pendiente, lugar y ubicación cambiados el editor está sucio', await pgv.eval(`window.__fe.ed.isDirty()`));
      await pgv.click(`${H} .gf-ed-cancel`);
      await pgv.sleep(200);
      const c = JSON.parse(await pgv.eval(`JSON.stringify({ name: window.__fe.f('Nombre del recuerdo').value, album: window.__fe.f('Álbum o carpeta').value, place: window.__fe.f('Lugar').value, dirty: window.__fe.ed.isDirty(), help: window.__fe.q('.gf-albfield .gf-help').hidden, placeHelp: window.__fe.q('.gf-ed-row2 .gf-field:last-child .gf-help').textContent, cancelled: window.__fe.cancelled })`));
      t('«Cancelar» restaura el nombre, el álbum (sin pendiente), el lugar y avisa una vez; sin escrituras ni álbumes nuevos', c.name === base.name && c.album === base.album && c.album === 'Cumpleaños de Zamir 🎂' && c.place === base.place && c.place === 'Zona T' && !c.dirty && c.help && c.placeHelp === '' && c.cancelled === 1 && pgv.writes().length === 0, J(c));
      // Esc con la lista del lugar abierta y con el panel de «Crear álbum»: closePopups
      await pgv.eval(`window.__fe.escSeen = 0`);
      await pgv.click(`${H} .gf-newalb__open`);
      t('closePopups() (lo que usa el visor con Esc) informa y pliega «Crear álbum»', (await pgv.eval(`window.__fe.ed.closePopups()`)) === true && (await pgv.eval(`window.__fe.q('.gf-newalb__panel').hidden`)));
      t('sin nada abierto closePopups() devuelve false', (await pgv.eval(`window.__fe.ed.closePopups()`)) === false);
      await pgv.click(`${H} .gf-album__toggle`);
      t('con la lista del álbum abierta closePopups() también informa y la cierra', (await pgv.eval(`window.__fe.ed.closePopups()`)) === true && (await pgv.eval(`window.__fe.q('.gf-albfield .gf-suggest').hidden`)));
      // requestClose con álbum pendiente pregunta
      await pgv.click(`${H} .gf-newalb__open`);
      await typeInto(pgv, `${H} .gf-newalb__input`, 'Pendiente que se pierde');
      await key(pgv, 'Enter', 'Enter', 13, 0, '\r');
      await pgv.eval(`window.__fe.confirmAnswer = false; window.__fe.__r = undefined; window.__fe.ed.requestClose().then((v) => { window.__fe.__r = v; })`);
      await pgv.sleep(150);
      t('cerrar con un álbum pendiente cuenta como cambios sin guardar: pregunta «¿Salir sin guardar?»', await pgv.eval(`window.__fe.__r === false && window.__fe.confirms.at(-1).title === '¿Salir sin guardar?'`));
    });

    /* ───────── Composición: fecha y lugar en una fila según el ancho del contenedor ───────── */
    await run('(v2) composición: fecha y lugar comparten fila con ≥ 480 px de contenedor', async () => {
      const rowOf = async (w, kind = 'panel') => { await mount(pgv, 1, { w, kind }); await pgv.sleep(150); return JSON.parse(await pgv.eval(`JSON.stringify((() => { const d = window.__fe.f('Fecha del recuerdo').getBoundingClientRect(); const p = window.__fe.f('Lugar').getBoundingClientRect(); const e = window.__fe.q('.gf-editor').getBoundingClientRect(); return { same: Math.abs(d.y - p.y) < 2, dx: Math.round(d.right), px: Math.round(p.x), cw: Math.round(e.width) }; })())`)); };
      const narrow = await rowOf(380);
      t('panel de 380 px (contenedor ≈ 340): fecha y lugar apilados', narrow.same === false && narrow.cw < 480, J(narrow));
      const wide = await rowOf(520);
      t('panel de 520 px (contenedor = 480): fecha y lugar en la misma fila', wide.same === true && wide.cw >= 480 && wide.px > wide.dx, J(wide));
      const wider = await rowOf(700);
      t('contenedor ancho (700 px): siguen en la misma fila', wider.same === true, J(wider));
    });

    /* ───────── Sin fugas ───────── */
    await run('(v2) sin fugas: 20 montajes con listas y «Crear álbum» abiertos', async () => {
      await fresh(pgv, 1440, 900);
      pgv.clearRequests();
      const counters = async () => { await pgv.cdp.send('HeapProfiler.collectGarbage'); await pgv.sleep(250); await pgv.cdp.send('HeapProfiler.collectGarbage'); return pgv.cdp.send('Memory.getDOMCounters'); };
      const cycle = async (n) => { for (let i = 0; i < n; i++) { await pgv.eval(`(async () => { const fe = window.__fe; fe.mount(${[1, 5, 3][i % 3]}); fe.q('.gf-album__toggle').click(); fe.q('.gf-newalb__open').click(); const ni = fe.q('.gf-newalb__input'); ni.value = 'Prueba'; ni.dispatchEvent(new Event('input', { bubbles: true })); const pl = fe.f('Lugar'); pl.focus(); pl.value = 'Sitio nuevo'; pl.dispatchEvent(new Event('input', { bubbles: true })); await fe.sleep(15); fe.ed.cancel(); fe.unmount(); })()`); } };
      await cycle(3);
      const before = await counters();
      await cycle(20);
      await pgv.eval(`window.__fe.unmount()`);
      const after = await counters();
      t(`20 montajes/destrucciones: nodos y escuchas estables (nodos ${before.nodes}→${after.nodes}, escuchas ${before.jsEventListeners}→${after.jsEventListeners})`, after.nodes - before.nodes <= 100 && after.jsEventListeners - before.jsEventListeners <= 40, J([before, after]));
      t('no quedan editores, listas ni paneles en el documento', await pgv.eval(`!document.querySelector('.gf-editor') && !document.querySelector('.gf-suggest') && !document.getElementById('lab-host')`));
      t('en esos montajes los álbumes se pidieron una sola vez en total (caché)', albumGets(pgv).length <= 1, String(albumGets(pgv).length));
    });

    /* ═════ Responsivo v2 y capturas de revisión (.artifacts/runs/<ejecución>/f2) ═════ */
    for (const [w, h, mobile, kind, ew] of [[320, 640, true, 'sheet'], [360, 800, true, 'sheet'], [390, 844, true, 'sheet'], [430, 932, true, 'sheet'], [768, 1024, true, 'sheet'], [1024, 768, false, 'panel', 380], [1440, 900, false, 'panel', 380], [2560, 1440, false, 'panel', 380]]) {
      await run(`(v2) responsivo ${w}×${h}`, async () => {
        await fresh(pgv, w, h, mobile);
        const rows = [];
        for (const [id, tag] of [[1, 'normal'], [5, 'vacio'], [3, 'con-lugar']]) {
          await mount(pgv, id, { kind, w: ew || 360 });
          await pgv.waitFor(`window.__fe.store.getState().albums.status === 'ready'`, 6000);
          await pgv.eval(`window.__fe.scroll.scrollTop = 0`);
          await pgv.sleep(120);
          const m = JSON.parse(await pgv.eval(`JSON.stringify({ ox: document.documentElement.scrollWidth, iw: innerWidth, over: window.__fe.overflowers(), sx: [window.__fe.scroll.scrollWidth, window.__fe.scroll.clientWidth], small: window.__fe.small(${mobile ? 44 : 40}),
            foot: window.__fe.rect('.gf-editfoot'), save: window.__fe.rect('.gf-ed-save'), font: parseFloat(getComputedStyle(window.__fe.f('Nombre del recuerdo')).fontSize), albumFont: parseFloat(getComputedStyle(window.__fe.f('Álbum o carpeta')).fontSize),
            row: Math.abs(window.__fe.f('Fecha del recuerdo').getBoundingClientRect().y - window.__fe.f('Lugar').getBoundingClientRect().y) < 2, cw: Math.round(window.__fe.q('.gf-editor').getBoundingClientRect().width) })`));
          rows.push([id, tag, m]);
          if (id === 1) await shot2(pgv, `10-v2-${w}x${h}-editor`);
          if (id === 3) await shot2(pgv, `11-v2-${w}x${h}-usar-ubicacion`);
        }
        const bad = (f) => rows.filter(([, , m]) => f(m)).map(([id, tag]) => `${id}:${tag}`);
        t(`sin desbordamiento horizontal ni elementos fuera del panel (${w}×${h})`, bad((m) => m.ox > m.iw || m.over.length || m.sx[0] > m.sx[1] + 1).length === 0, J(rows.map(([id, , m]) => [id, m.ox, m.iw, m.over, m.sx])));
        t(`objetivos táctiles ≥ ${mobile ? 44 : 40} px, incluidos selector, «Crear álbum» y «Usar la ubicación» (${w}×${h})`, bad((m) => m.small.length).length === 0, J(rows.map(([id, , m]) => [id, m.small])));
        t(`el pie (Cancelar/Guardar) queda a la vista (${w}×${h})`, bad((m) => m.foot.b > h + 1 || m.save.r > w || m.save.h < 44).length === 0, J(rows.map(([id, , m]) => [id, m.foot, m.save])));
        t(`letra de los campos ${mobile ? '≥ 16 px (sin zoom de iOS), también en el selector de álbum' : 'de 14.5 px'} (${w}×${h})`, bad((m) => (mobile ? m.font < 16 || m.albumFont < 16 : m.font !== 14.5 || m.albumFont !== 14.5)).length === 0, J(rows.map(([id, , m]) => [id, m.font, m.albumFont])));
        if (w >= 768) t(`(${w}×${h}) con el contenedor de ${rows[0][2].cw} px fecha y lugar ${rows[0][2].cw >= 480 ? 'comparten fila' : 'van apilados (la fila doble empieza en 480 px)'}`, rows.every(([, , m]) => m.row === (m.cw >= 480)), J(rows.map(([id, , m]) => [id, m.cw, m.row])));
        // Estados para revisar con los ojos
        await mount(pgv, 5, { kind, w: ew || 360 });
        await pgv.waitFor(`window.__fe.store.getState().albums.status === 'ready'`, 6000);
        await typeInto(pgv, await S(pgv, 'Lugar'), 'Rincón de las mariposas');
        await pgv.eval(`window.__fe.f('Lugar').scrollIntoView({ block: 'center' })`);
        await pgv.sleep(150);
        await shot2(pgv, `12-v2-${w}x${h}-lugar-crear`);
        await typeInto(pgv, await S(pgv, 'Lugar'), 'ch');
        await pgv.sleep(100);
        await shot2(pgv, `13-v2-${w}x${h}-lugar-coincidencias`);
        await key(pgv, 'Escape', 'Escape', 27);
        await pgv.click(await S(pgv, 'Álbum o carpeta'));
        await pgv.eval(`window.__fe.f('Álbum o carpeta').scrollIntoView({ block: 'center' })`);
        await pgv.sleep(150);
        await shot2(pgv, `14-v2-${w}x${h}-selector-album`);
        await key(pgv, 'Escape', 'Escape', 27);
        await pgv.click(`${H} .gf-newalb__open`);
        await typeInto(pgv, `${H} .gf-newalb__input`, 'cumpleanos de zamir 🎂');
        await pgv.eval(`window.__fe.q('.gf-newalb__input').scrollIntoView({ block: 'center' })`);
        await pgv.sleep(150);
        await shot2(pgv, `15-v2-${w}x${h}-crear-album-error`);
        t(`(${w}×${h}) con el campo de «Crear álbum» abierto y un error visible tampoco hay desbordamiento`, await pgv.eval(`document.documentElement.scrollWidth <= innerWidth && window.__fe.overflowers().length === 0`), await pgv.eval(`JSON.stringify(window.__fe.overflowers())`));
      });
    }
    const mine = allPatchBodies.slice(bodies0);
    const badV2 = mine.filter((p) => Object.keys(p.body || {}).some((k) => !EDITABLE_V2.has(k)));
    t(`ninguno de los ${mine.length} PATCH del editor v2 incluye autor, fechas, id, url, path ni la columna histórica «album»`, mine.length >= 12 && badV2.length === 0, J(badV2));
  } finally {
    allConsole.push(...pgv.consoleLog); allBlocked.push(...pgv.external.filter((e) => e.action === 'BLOCKED'));
    await pgv.close();
  }
}

/* ══════════════════════════════════════════════════════════════════════════════════════════════ */
try {
  if (!ONLY || ONLY === 'legacy') await legacySuite();
  if (!ONLY || ONLY === 'v2') await v2Suite();
} finally {
  const errors = allConsole.filter((l) => !/Failed to load resource|favicon|net::ERR/i.test(l.text));
  t('consola sin errores ni excepciones de nuestros módulos', errors.length === 0, J(errors.slice(0, 4)));
  const bad = allBlocked;
  t('ninguna petición externa sin simular (todo aislado)', bad.length === 0, J(bad.slice(0, 3)));
  if (pg) await pg.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} comprobaciones correctas.`);
  if (failed.length) { console.log('Fallos:\n- ' + failed.map((f) => f.name).join('\n- ')); process.exitCode = 1; }
}
