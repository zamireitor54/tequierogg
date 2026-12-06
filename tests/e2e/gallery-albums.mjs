// Administración de álbumes (Misión 03.1, agente A2) en un navegador real, con el SDK de Supabase REAL y el Supabase SIMULADO del arnés
// (ninguna llamada llega a producción). Uso:  node tests/e2e/gallery-albums.mjs        (capturas en .artifacts/runs/<ejecución>/a2/)
// Cubre, con la interfaz de verdad (clics, teclado, diálogos nativos), en el esquema nuevo (`schema: 'v2'`) y en el antiguo (`'legacy'`):
//   crear un álbum vacío · renombrar (los nombres de los recuerdos no cambian) · añadir recuerdos · mover entre álbumes · quitar sin borrar ·
//   portada · eliminar el álbum (los recuerdos quedan) · «sin álbum» · duplicados · error de red con reintento y texto conservado · sin sesión ·
//   modo antiguo · cantidades reales · peticiones emitidas (solo columnas/tablas permitidas, por lotes) · 0 peticiones de álbumes al arrancar ·
//   visor (nombre y álbum, «Ver álbum», refresco en vivo, «Atrás» con cambios sin guardar y con el selector de mapa) · fugas ×20 · teclado ·
//   sin desbordamiento horizontal en 10 anchos · objetivos táctiles y contraste.
import path from 'node:path';
import { launch, makePhotos, REPO, outDir } from './lib/harness.mjs';

const OUT = outDir('gallery-albums');
const shot = (pg, name, o) => pg.shot(path.join(OUT, `${name}.png`), o);
const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 500)}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, String(e.stack || e.message).split('\n').slice(0, 3).join(' | ')); } };
const info = (s) => console.log(`     · ${s}`);
const J = (v) => JSON.stringify(v);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DESKTOP = [1440, 900, { dpr: 1 }];
const PHONE = [390, 844, { dpr: 2, mobile: true }];
const v2opts = (extra = {}) => ({ schema: 'v2', photos: makePhotos(54, { schema: 'v2' }), ...extra });

/* ── Utilidades dentro de la página ────────────────────────────────────────────────────────────── */
const q = (sel) => `document.querySelector(${J(sel)})`;
const count = (pg, sel) => pg.eval(`document.querySelectorAll(${J(sel)}).length`);
const text = (pg, sel) => pg.eval(`(${q(sel)}?.textContent || '').replace(/\\s+/g, ' ').trim()`);
const visible = (pg, sel) => pg.eval(`(() => { const e = ${q(sel)}; return !!e && !e.hidden && e.getClientRects().length > 0; })()`);
const inStore = (pg, body) => pg.eval(`import('/app/gallery/store.js').then(async ({ store }) => { ${body} })`);
const call = async (pg, body) => JSON.parse(await inStore(pg, body));
const typeIn = (pg, sel, value) => pg.eval(`(() => { const i = ${q(sel)}; i.focus(); i.value = ${J(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const clickText = (pg, scope, label) => pg.eval(`(() => { const b = [...document.querySelectorAll(${J(scope)})].find((x) => x.textContent.replace(/\\s+/g, ' ').trim().includes(${J(label)})); if (!b) return false; b.click(); return true; })()`);
const key = (pg, k, vk = 0, o = {}) => pg.press(k, { vk, ...o });
const focused = (pg) => pg.eval(`(() => { const a = document.activeElement; return a ? (a.className || a.tagName) + '|' + (a.dataset?.act || a.dataset?.albumMenu || a.getAttribute?.('aria-label') || '') : ''; })()`);
const toastText = (pg) => text(pg, '.ga-toast__text');
const waitToast = (pg, re, ms = 6000) => pg.waitFor(`/${re}/.test((${q('.ga-toast__text')}?.textContent || ''))`, ms);
const waitCards = (pg, n = 1) => pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= ${n}`, 15000);
const overflow = (pg) => pg.eval(`document.documentElement.scrollWidth <= innerWidth + 0`);
const exceptions = (pg) => pg.consoleLog.filter((c) => c.kind === 'exception');
const albumReqs = (pg) => pg.requests.filter((r) => r.path === '/rest/v1/albums' && r.method === 'GET');
const albumWrites = (pg) => pg.writes().filter((w) => w.path === '/rest/v1/albums');
const photoWrites = (pg) => pg.writes().filter((w) => w.path === '/rest/v1/photos');
const keys = (o) => Object.keys([].concat(o ?? {})[0] || {}).sort();
/** Columnas escritas en `albums`: el servicio sella siempre `updated_at` (columna permitida); lo que importa es QUÉ más se escribe. */
const akeys = (o) => keys(o).filter((k) => k !== 'updated_at');
/** Cabecera de un álbum: «N recuerdos» seguido (si hay fechas) de « · rango». */
const metaRe = (n) => new RegExp(`^${n} recuerdos?( ·|$)`);
const metaExpr = (n) => `${metaRe(n)}.test((${q('.ga-scope .gv-scope__meta')}?.textContent || '').replace(/\\s+/g, ' ').trim())`;
const metaIs = (pg, n) => pg.eval(metaExpr(n));
const waitMeta = (pg, n, ms = 6000) => pg.waitFor(metaExpr(n), ms);
const idsOf = (query) => String(query?.id || '').replace(/^(in\.\(|eq\.)/, '').replace(/\)$/, '').split(',').filter(Boolean);

const boot = async (pg, hash = '#/recuerdos', n = 6) => {
  await pg.prepare({});
  await pg.goto(`/${hash}`);
  await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= ${n}`, 25000);
  await pg.sleep(400);
};
const goAlbums = async (pg) => {
  await pg.click('#gv-tab-albums');
  await pg.waitFor(`document.querySelector('.ga-albums .gg-albumcell') || document.querySelector('.ga-albums .ga-empty') || document.querySelector('.ga-albums .gv-state')`, 12000);
  await pg.sleep(350);
};
const albumByName = (pg, name) => pg.db.albums.find((a) => a.name === name);
const openAlbumTile = async (pg, id) => {
  await pg.click(`.gg-albumcell[data-album-id="${id}"] .gg-album`);
  await pg.waitFor(`document.querySelector('.ga-scope') || document.querySelector('.gv-scope')`, 8000);
  await pg.sleep(350);
};
const dlgOpen = (pg, cls) => pg.eval(`!!document.querySelector('dialog.${cls}[open]')`);
const waitDlg = (pg, cls, ms = 6000) => pg.waitFor(`!!document.querySelector('dialog.${cls}[open]')`, ms);
const waitNoDlg = (pg, ms = 6000) => pg.waitFor(`!document.querySelector('dialog[open]')`, ms);

/** Contraste WCAG de un elemento: su color de texto contra el primer fondo opaco que encuentre hacia arriba. */
const CONTRAST = (sel) => `(() => {
  const el = document.querySelector(${J(sel)}); if (!el) return null;
  const parse = (c) => { let m = /^rgba?\\(([^)]+)\\)/.exec(c); if (m) { const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }; }
    m = /^color\\(srgb ([^)]+)\\)/.exec(c); if (m) { const p = m[1].split(/[ \\/]+/).filter(Boolean).map(Number); return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p[3] === undefined ? 1 : p[3] }; } return null; };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const L = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  let bg = null; for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0.95) { bg = c; break; } }
  bg = bg || { r: 252, g: 250, b: 253, a: 1 };
  const fg = parse(getComputedStyle(el).color);
  const mix = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) };
  const a = L(mix); const b = L(bg); return +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2);
})()`;
const box = (pg, sel) => pg.eval(`(() => { const e = ${q(sel)}; if (!e) return null; const r = e.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }; })()`);

/* ═══ 1. v2, escritorio, con sesión: todos los flujos con la interfaz real ═══════════════════════════════════════════════ */
let pg = await launch(v2opts({ authed: true }));
try {
  await pg.viewport(...DESKTOP);
  const photosBefore = JSON.stringify(pg.db.photos);

  await run('Inicio y Recuerdos no piden álbumes', async () => {
    await pg.prepare({});
    await pg.goto('/');
    await pg.sleep(1200);
    t('Inicio: 0 peticiones a la tabla albums', albumReqs(pg).length === 0, J(albumReqs(pg).length));
    pg.clearRequests();
    await boot(pg);
    t('Recuerdos «Todos» (sin buscar): 0 peticiones a albums al arrancar', albumReqs(pg).length === 0, J(albumReqs(pg).length));
    t('Recuerdos «Todos»: ningún control de administración ni aviso persistente fuera de Álbumes', (await count(pg, '.ga-menu, .ga-new, .ga-selbar, .ga-toast')) === 0);
    const it = await call(pg, `const it = store.getState().results.slice(0, 24).find((i) => i.album_id); return JSON.stringify({ id: it.id, title: store.titleOf(it), album: store.albumOf(it)?.name ?? null, raw: it.album });`);
    const alt = await pg.eval(`document.querySelector('.gg-card[data-id="${it.id}"] img')?.alt || ''`);
    t('Todos: la tarjeta muestra el NOMBRE del recuerdo (title), no el nombre del álbum', alt.includes(it.title) && !!it.title, J({ alt, it }));
    const badge = await pg.eval(`document.querySelector('.gg-card[data-id="${it.id}"] .gg-card__count')?.textContent || ''`);
    t('Todos: la insignia de álbum sale de album_id (sin pedir la tabla albums)', Number(badge) > 1 && albumReqs(pg).length === 0, badge);
  });

  await run('Vista Álbumes (v2)', async () => {
    pg.clearRequests();
    await goAlbums(pg);
    t('entrar en Álbumes pide la tabla albums UNA vez', albumReqs(pg).length === 1, J(albumReqs(pg).length));
    const n = pg.db.albums.length;
    t(`hay una tarjeta por álbum real (${n}) con su menú ⋯`, (await count(pg, '.gg-albumcell')) === n && (await count(pg, '.gg-albumcell > .ga-menu')) === n);
    t('contador «5 álbumes»', (await text(pg, '.ga-bar__count')) === `${n} álbumes`, await text(pg, '.ga-bar__count'));
    const free = pg.db.photos.filter((p) => !p.album_id).length;
    t(`los recuerdos sin álbum NO forman una tarjeta: solo el enlace «Ver recuerdos sin álbum (${free})»`, (await text(pg, '.ga-unalbumed')) === `Ver recuerdos sin álbum (${free})` && !(await pg.eval(`[...document.querySelectorAll('.gg-album')].some((a) => /sin álbum/i.test(a.textContent))`)));
    t('cantidades de cada tarjeta = recuerdos reales del álbum', await pg.eval(`[...document.querySelectorAll('.gg-albumcell')].every((c) => { const id = c.dataset.albumId; const n = ${J(Object.fromEntries(pg.db.albums.map((a) => [a.id, pg.db.photos.filter((p) => p.album_id === a.id).length])))}[id]; return c.querySelector('.gg-album__sub').textContent.startsWith(n + ' fotos'); })`));
    t('el botón «Nuevo álbum» existe y mide ≥ 44 px', (await box(pg, '.ga-new')).h >= 44);
    t('portadas: miniaturas (nunca el original)', await pg.eval(`[...document.querySelectorAll('.gg-cover__img')].every((i) => !i.getAttribute('src') || /resize|width|render|\\/object\\//.test(i.getAttribute('src')))`));
    await shot(pg, 'albums-1440');
    t('sin desbordamiento horizontal', await overflow(pg));
    t('sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
  });

  await run('Menú ⋯ (teclado y foco)', async () => {
    const first = pg.db.albums[0];
    await pg.click(`.gg-albumcell[data-album-id="${first.id}"] .ga-menu`);
    await pg.waitFor(`!!document.querySelector('.ga-menupop')`, 3000);
    t('el menú abre con role=menu, 4 acciones y el primer elemento enfocado', await pg.eval(`document.querySelector('.ga-menupop').getAttribute('role') === 'menu' && document.querySelectorAll('.ga-menuitem').length === 4 && document.activeElement.dataset.act === 'add'`));
    t('el botón ⋯ queda aria-expanded=true', await pg.eval(`${q(`.gg-albumcell[data-album-id="${first.id}"] .ga-menu`)}.getAttribute('aria-expanded') === 'true'`));
    t('textos: Añadir recuerdos · Renombrar · Cambiar portada · Eliminar álbum', (await pg.eval(`[...document.querySelectorAll('.ga-menuitem')].map((b) => b.querySelector('.ga-menuitem__text').firstChild.textContent).join('|')`)) === 'Añadir recuerdos|Renombrar|Cambiar portada|Eliminar álbum');
    t('los elementos del menú miden ≥ 44 px', await pg.eval(`[...document.querySelectorAll('.ga-menuitem')].every((b) => b.getBoundingClientRect().height >= 44)`));
    await shot(pg, 'menu-1440');
    await key(pg, 'ArrowDown', 40);
    t('↓ mueve a «Renombrar»', (await pg.eval('document.activeElement.dataset.act')) === 'rename');
    await key(pg, 'End', 35);
    t('Fin va a «Eliminar álbum»', (await pg.eval('document.activeElement.dataset.act')) === 'delete');
    await key(pg, 'Escape', 27);
    t('Esc cierra el menú y devuelve el foco al botón ⋯', !(await pg.eval(`!!document.querySelector('.ga-menupop')`)) && (await pg.eval(`document.activeElement.dataset.albumMenu`)) === first.id);
    await pg.click(`.gg-albumcell[data-album-id="${first.id}"] .ga-menu`);
    await pg.click('.ga-new');                                    // clic fuera: cierra el menú (y el clic llega a «Nuevo álbum»)
    await waitDlg(pg, 'gf-dialog--album');
    t('un clic fuera cierra el menú', !(await pg.eval(`!!document.querySelector('.ga-menupop')`)));
    await key(pg, 'Escape', 27);
    await waitNoDlg(pg);
  });

  /* — Crear un álbum vacío (sin subir fotos) — */
  await run('Crear álbum vacío', async () => {
    pg.clearRequests();
    await pg.click('.ga-new');
    await waitDlg(pg, 'gf-dialog--album');
    t('el diálogo es un <dialog> nativo, con título «Nuevo álbum» y foco en «Nombre del álbum»', await pg.eval(`(() => { const d = document.querySelector('dialog.gf-dialog--album[open]'); const i = document.activeElement; return d.tagName === 'DIALOG' && d.getAttribute('aria-labelledby') && d.querySelector('.gf-title').textContent === 'Nuevo álbum' && i.tagName === 'INPUT' && d.querySelector('label[for="' + i.id + '"]').textContent === 'Nombre del álbum'; })()`));
    t('campos: «Nombre del álbum» y «Descripción (opcional)»', (await pg.eval(`[...document.querySelectorAll('dialog.gf-dialog--album .gf-label')].map((l) => l.textContent).join('|')`)) === 'Nombre del álbum|Descripción (opcional)');
    await shot(pg, 'dialog-create-1440');
    // vacío: se avisa solo al guardar
    await pg.click('dialog.gf-dialog--album button[type=submit]');
    t('guardar vacío: error en línea y NINGUNA petición', (await visible(pg, 'dialog.gf-dialog--album .gf-error')) && albumWrites(pg).length === 0 && (await dlgOpen(pg, 'gf-dialog--album')), await text(pg, 'dialog.gf-dialog--album .gf-error'));
    await typeIn(pg, 'dialog.gf-dialog--album input.gf-input', 'Saliditas');
    await typeIn(pg, 'dialog.gf-dialog--album textarea', 'Un lugar para nosotros');
    await pg.click('dialog.gf-dialog--album button[type=submit]');
    await pg.waitFor(`document.querySelector('.ga-scope .gv-scope__title')?.textContent === 'Saliditas'`, 8000);
    const posts = albumWrites(pg);
    t('UN POST a albums con nombre y descripción (y ninguna escritura en photos)', posts.length === 1 && posts[0].method === 'POST' && [].concat(posts[0].body)[0].name === 'Saliditas' && [].concat(posts[0].body)[0].description === 'Un lugar para nosotros' && photoWrites(pg).length === 0, J(posts.map((p) => [p.method, p.body])));
    t('el álbum recién creado se abre solo y muestra su nombre, «Álbum» y su descripción', (await text(pg, '.ga-scope .gv-scope__kind')) === 'Álbum' && (await text(pg, '.ga-scope__desc')) === 'Un lugar para nosotros');
    t('cantidad real: «0 recuerdos»', (await text(pg, '.ga-scope .gv-scope__meta')) === '0 recuerdos', await text(pg, '.ga-scope .gv-scope__meta'));
    t('estado vacío amable con «Añadir recuerdos» (y no hay «Seleccionar» sin recuerdos)', (await text(pg, '.ga-empty .gv-state__title')) === 'Este álbum aún no tiene recuerdos.' && (await visible(pg, '.ga-empty .zg-btn--primary')) && (await count(pg, '.ga-select')) === 0);
    t('el toast confirma «Álbum “Saliditas” creado»', /Álbum “Saliditas” creado/.test(await toastText(pg)), await toastText(pg));
    t('toast: región viva persistente (role=status, aria-live=polite)', await pg.eval(`${q('.ga-live')}.getAttribute('role') === 'status' && ${q('.ga-live')}.getAttribute('aria-live') === 'polite'`));
    await shot(pg, 'album-empty-1440');
    t('foco: tras abrir el álbum el foco está dentro de la vista (no se pierde en <body>)', await pg.eval(`document.activeElement !== document.body`));
  });

  /* — Duplicado, error de red con reintento y texto conservado — */
  await run('Duplicados y error de red', async () => {
    await pg.click('.gv-back');
    await pg.waitFor(`document.querySelector('.ga-albums .ga-new')`, 6000);
    await pg.sleep(300);
    pg.clearRequests();
    await pg.click('.ga-new');
    await waitDlg(pg, 'gf-dialog--album');
    await typeIn(pg, 'dialog.gf-dialog--album input.gf-input', '  saliditas ');
    const dupMsg = await text(pg, 'dialog.gf-dialog--album .gf-error');
    t('duplicado (mayúsculas y espacios): error en línea «Ya existe un álbum llamado …»', /Ya existe un álbum llamado/.test(dupMsg) && /Saliditas/.test(dupMsg), dupMsg);
    t('duplicado: opción «Abrir ese álbum» visible', await visible(pg, '.ga-openexisting'));
    t('duplicado: el campo queda aria-invalid y describedby apunta al error', await pg.eval(`(() => { const i = ${q('dialog.gf-dialog--album input.gf-input')}; return i.getAttribute('aria-invalid') === 'true' && i.getAttribute('aria-describedby').includes('-err'); })()`));
    await pg.click('dialog.gf-dialog--album button[type=submit]');
    t('guardar un duplicado: NINGUNA petición y el diálogo sigue abierto con lo escrito', albumWrites(pg).length === 0 && (await dlgOpen(pg, 'gf-dialog--album')) && (await pg.eval(`${q('dialog.gf-dialog--album input.gf-input')}.value`)) === '  saliditas ');
    // «Abrir ese álbum»
    await pg.click('.ga-openexisting');
    await pg.waitFor(`document.querySelector('.ga-scope .gv-scope__title')?.textContent === 'Saliditas'`, 6000);
    t('«Abrir ese álbum» cierra el diálogo y abre el existente', !(await dlgOpen(pg, 'gf-dialog--album')));
    await pg.click('.gv-back');
    await pg.waitFor(`document.querySelector('.ga-albums .ga-new')`, 6000);
    await pg.sleep(300);

    // Error de red: el texto se conserva y se reintenta
    pg.clearRequests();
    pg.failNext(/\/rest\/v1\/albums/, { method: 'POST', status: 500, times: 1 });
    await pg.click('.ga-new');
    await waitDlg(pg, 'gf-dialog--album');
    await typeIn(pg, 'dialog.gf-dialog--album input.gf-input', 'Con tropiezo');
    await typeIn(pg, 'dialog.gf-dialog--album textarea', 'Se reintenta');
    await pg.click('dialog.gf-dialog--album button[type=submit]');
    await pg.waitFor(`!!document.querySelector('dialog.gf-dialog--album .ga-banner:not([hidden])')`, 8000);
    t('error de red: aviso claro «No se guardó» dentro del diálogo, que sigue abierto', (await text(pg, '.ga-banner .gf-banner__title')) === 'No se guardó' && (await dlgOpen(pg, 'gf-dialog--album')), await text(pg, '.ga-banner'));
    t('error de red: lo escrito se conserva', (await pg.eval(`${q('dialog.gf-dialog--album input.gf-input')}.value`)) === 'Con tropiezo' && (await pg.eval(`${q('dialog.gf-dialog--album textarea')}.value`)) === 'Se reintenta');
    t('error de red: el botón principal pasa a «Intentar nuevamente»', (await text(pg, 'dialog.gf-dialog--album button[type=submit]')) === 'Intentar nuevamente', await text(pg, 'dialog.gf-dialog--album button[type=submit]'));
    t('error de red: el álbum NO apareció en el estado ni en la base', !(await call(pg, `return JSON.stringify(store.albums().some((a) => a.name === 'Con tropiezo'));`)) && !albumByName(pg, 'Con tropiezo'));
    await pg.click('dialog.gf-dialog--album button[type=submit]');
    await pg.waitFor(`document.querySelector('.ga-scope .gv-scope__title')?.textContent === 'Con tropiezo'`, 8000);
    t('reintento: se crea (2 POST en total: el que falló y el bueno) y el álbum existe', albumWrites(pg).filter((w) => w.method === 'POST').length === 2 && !!albumByName(pg, 'Con tropiezo'));
    await pg.click('.gv-back');
    await pg.waitFor(`document.querySelector('.ga-albums .ga-new')`, 6000);
    await pg.sleep(300);
    t('álbumes vacíos: tarjeta con portada lavanda, carpeta lineal, «Álbum vacío» y «Añadir recuerdos» (sin hojas apiladas)', await pg.eval(`(() => { const c = document.querySelector('.gg-albumcell.is-empty'); return !!c && !!c.querySelector('.ga-cover--empty .ga-cover__folder svg') && /Álbum vacío/.test(c.querySelector('.gg-album__sub').textContent) && !!c.querySelector('.ga-addhere') && getComputedStyle(c.querySelector('.gg-album__sheet')).display === 'none'; })()`));
    await shot(pg, 'albums-with-empty-1440');
  });

  /* — Añadir recuerdos (selector) — */
  let salId = null;
  const SAL = () => salId;
  let addedIds = [];
  await run('Añadir recuerdos', async () => {
    salId = albumByName(pg, 'Saliditas').id;
    await openAlbumTile(pg, SAL());
    pg.clearRequests();
    const free = pg.db.photos.filter((p) => !p.album_id).length;
    const snapBefore = JSON.stringify(pg.db.photos);
    await pg.click('.ga-empty .zg-btn--primary');
    await waitDlg(pg, 'gf-dialog--album-pick');
    await pg.waitFor(`document.querySelectorAll('.ga-thumb').length > 3`, 8000);
    t('selector: título «Añadir recuerdos» y subtítulo con el álbum', (await text(pg, 'dialog.gf-dialog--album-pick .gf-title')) === 'Añadir recuerdos' && /Saliditas/.test(await text(pg, 'dialog.gf-dialog--album-pick .gf-subtitle')));
    t(`filtro rápido por omisión «Sin álbum (${free})» pulsado y «Todos (54)»`, (await text(pg, '.ga-pick__filter[data-filter=free]')) === `Sin álbum (${free})` && (await pg.eval(`${q('.ga-pick__filter[data-filter=free]')}.getAttribute('aria-pressed')`)) === 'true' && /^Todos \(/.test(await text(pg, '.ga-pick__filter[data-filter=all]')));
    t('solo miniaturas, por tandas y con carga diferida', await pg.eval(`[...document.querySelectorAll('.ga-thumb__img')].every((i) => i.loading === 'lazy') && document.querySelectorAll('.ga-thumb').length <= 90`));
    t('cada miniatura es un checkbox accesible con nombre (≥ 44 px)', await pg.eval(`[...document.querySelectorAll('.ga-thumb')].every((b) => b.getAttribute('role') === 'checkbox' && b.getAttribute('aria-label') && b.getBoundingClientRect().width >= 44 && b.getBoundingClientRect().height >= 44)`));
    t('sin selección: «Ninguno seleccionado» y «Añadir» deshabilitado', (await text(pg, '.ga-pick__summary')) === 'Ninguno seleccionado' && (await pg.eval(`${q('dialog.gf-dialog--album-pick .ga-pick__foot .zg-btn--primary')}.disabled`)));
    // 3 sin álbum
    const freeIds = (await pg.eval(`[...document.querySelectorAll('.ga-thumb')].slice(0, 3).map((b) => b.dataset.id)`));
    for (const id of freeIds) await pg.click(`.ga-thumb[data-id="${id}"]`);
    t('3 elegidas: «3 seleccionados» y aria-checked', (await text(pg, '.ga-pick__summary')) === '3 seleccionados' && (await pg.eval(`document.querySelectorAll('.ga-thumb[aria-checked=true]').length`)) === 3, await text(pg, '.ga-pick__summary'));
    // una de OTRO álbum: se avisa que se moverá
    await pg.click('.ga-pick__filter[data-filter=all]');
    await pg.sleep(250);
    const other = await pg.eval(`(() => { const b = [...document.querySelectorAll('.ga-thumb')].find((x) => x.querySelector('.ga-thumb__tag')); return b ? { id: b.dataset.id, tag: b.querySelector('.ga-thumb__tag').textContent } : null; })()`);
    t('en «Todos», las que están en otro álbum muestran su nombre', !!other && !!other.tag, J(other));
    await pg.click(`.ga-thumb[data-id="${other.id}"]`);
    t('el resumen avisa «1 se moverá desde otro álbum»', (await text(pg, '.ga-pick__summary')) === '4 seleccionados · 1 se moverá desde otro álbum', await text(pg, '.ga-pick__summary'));
    t('el botón dice «Añadir (4)»', (await text(pg, 'dialog.gf-dialog--album-pick .ga-pick__foot .zg-btn--primary')) === 'Añadir (4)');
    await shot(pg, 'picker-1440');
    // búsqueda dentro del selector
    await typeIn(pg, '.ga-pick__search', 'zzzz-nada');
    await pg.waitFor(`!${q('.ga-pick__empty')}.hidden`, 3000);
    t('búsqueda sin coincidencias: estado vacío claro', /No encontramos recuerdos/.test(await text(pg, '.ga-pick__empty')) && (await text(pg, '.ga-pick__summary')).startsWith('4 seleccionados'), await text(pg, '.ga-pick__empty'));
    await shot(pg, 'picker-empty-1440');
    await typeIn(pg, '.ga-pick__search', '');
    await pg.waitFor(`${q('.ga-pick__empty')}.hidden`, 3000);
    // guardar
    pg.clearRequests();
    await pg.click('dialog.gf-dialog--album-pick .ga-pick__foot .zg-btn--primary');
    await waitNoDlg(pg, 10000);
    await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length === 4`, 8000);
    const pw = photoWrites(pg);
    const selected = [...freeIds, other.id].map(String).sort();
    addedIds = selected;
    t('UN solo PATCH a photos (por lotes) con SOLO album_id y los 4 ids', pw.length === 1 && pw[0].method === 'PATCH' && J(keys(pw[0].body)) === J(['album_id']) && J(idsOf(pw[0].query).sort()) === J(selected) && pw[0].body.album_id === SAL(), J(pw.map((p) => [p.method, p.body, p.query])));
    t('en la base las 4 fotos pertenecen al álbum y su nombre (title) no cambió', pg.db.photos.filter((p) => p.album_id === SAL()).length === 4 && JSON.stringify(pg.db.photos.map((p) => p.title)) === JSON.stringify(JSON.parse(snapBefore).map((p) => p.title)));
    t('toast «4 recuerdos movidos a “Saliditas”» con «Deshacer»', /^4 recuerdos movidos a “Saliditas”/.test(await toastText(pg)) && (await visible(pg, '.ga-toast__act')) && (await text(pg, '.ga-toast__act')) === 'Deshacer', await toastText(pg));
    t('cantidad real en la cabecera: «4 recuerdos»', await metaIs(pg, 4), await text(pg, '.ga-scope .gv-scope__meta'));
    await shot(pg, 'album-4-1440');
    // Deshacer
    pg.clearRequests();
    await pg.click('.ga-toast__act');
    await pg.waitFor(`!!document.querySelector('.ga-albums, .ga-empty')`, 8000);
    await waitToast(pg, 'Cambio deshecho');
    t('Deshacer: cada recuerdo vuelve a su álbum anterior (el de otro álbum, a ese; los demás, sin álbum)', JSON.stringify(pg.db.photos) === snapBefore, 'la base no volvió a su estado');
    t('Deshacer: un lote por álbum de origen', photoWrites(pg).length === 2, J(photoWrites(pg).map((p) => [p.body, p.query])));
    // Añadir de nuevo, ahora solo 3 sin álbum («añadidos», no «movidos»)
    await pg.click('.ga-empty .zg-btn--primary');
    await waitDlg(pg, 'gf-dialog--album-pick');
    await pg.waitFor(`document.querySelectorAll('.ga-thumb').length > 3`, 8000);
    const again = await pg.eval(`[...document.querySelectorAll('.ga-thumb')].slice(0, 3).map((b) => b.dataset.id)`);
    for (const id of again) await pg.click(`.ga-thumb[data-id="${id}"]`);
    // teclado: Espacio sobre una miniatura la quita y la pone
    await pg.eval(`document.querySelector('.ga-thumb[data-id="${again[0]}"]').focus()`);
    await key(pg, ' ', 32, { code: 'Space' });
    t('teclado: Espacio sobre una miniatura enfocada (botón nativo) la alterna', (await text(pg, '.ga-pick__summary')) === '2 seleccionados', await text(pg, '.ga-pick__summary'));
    await key(pg, ' ', 32, { code: 'Space' });
    await key(pg, 'ArrowRight', 39);
    t('teclado: las flechas mueven el foco entre miniaturas', (await pg.eval(`document.activeElement.dataset.id`)) === again[1]);
    await key(pg, 'Escape', 27);
    await waitNoDlg(pg);
    t('Esc cierra el selector sin guardar y el foco vuelve a la vista', (await pg.eval('document.activeElement !== document.body')) && JSON.stringify(pg.db.photos) === snapBefore);
    await pg.click('.ga-empty .zg-btn--primary');
    await waitDlg(pg, 'gf-dialog--album-pick');
    await pg.waitFor(`document.querySelectorAll('.ga-thumb').length > 3`, 8000);
    const again2 = await pg.eval(`[...document.querySelectorAll('.ga-thumb')].slice(0, 3).map((b) => b.dataset.id)`);
    for (const id of again2) await pg.click(`.ga-thumb[data-id="${id}"]`);
    pg.clearRequests();
    await pg.click('dialog.gf-dialog--album-pick .ga-pick__foot .zg-btn--primary');
    await waitNoDlg(pg, 10000);
    await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length === 3`, 8000);
    addedIds = again2.map(String);
    t('solo recuerdos sin álbum: «3 recuerdos añadidos a “Saliditas”»', /^3 recuerdos añadidos a “Saliditas”/.test(await toastText(pg)), await toastText(pg));
  });

  /* — Selección: portada, quitar, mover — */
  await run('Selección, portada, quitar y mover', async () => {
    const cardSel = (id) => `.gg-card[data-id="${id}"]`;
    await pg.click('.ga-select');
    await pg.waitFor(`!!document.querySelector('.ga-selbar')`, 4000);
    t('«Seleccionar» activa el modo: botón aria-pressed, barra de acciones y tarjetas seleccionables', await pg.eval(`${q('.ga-select')}.getAttribute('aria-pressed') === 'true' && !!document.querySelector('.ga-selbar') && document.querySelectorAll('.gg-card.is-selectable').length === 3`));
    t('barra: role=toolbar con nombre y contador «Elige recuerdos»', await pg.eval(`${q('.ga-selbar')}.getAttribute('role') === 'toolbar' && !!${q('.ga-selbar')}.getAttribute('aria-label')`) && (await text(pg, '.ga-selbar__count')) === 'Elige recuerdos');
    t('«Mover a…», «Quitar del álbum» y «Usar como portada» deshabilitados sin selección', await pg.eval(`['move', 'remove', 'cover'].every((a) => ${q('.ga-selbar')}.querySelector('[data-act=' + a + ']').disabled)`));
    const [A, B, C] = addedIds;
    await pg.click(cardSel(A));
    t('tocar una tarjeta la elige (no abre el visor)', (await text(pg, '.ga-selbar__count')) === '1 seleccionado' && !(await pg.eval(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`)) && (await pg.eval(`${q(cardSel(A))}.getAttribute('aria-checked')`)) === 'true' && (await pg.eval(`${q(cardSel(A))}.getAttribute('role')`)) === 'checkbox');
    await pg.click(cardSel(B));
    t('con 2 elegidas: «Usar como portada» deshabilitada; «Mover a…» y «Quitar» disponibles', (await text(pg, '.ga-selbar__count')) === '2 seleccionados' && (await pg.eval(`${q('.ga-selbar [data-act=cover]')}.disabled`)) && !(await pg.eval(`${q('.ga-selbar [data-act=move]')}.disabled`)) && !(await pg.eval(`${q('.ga-selbar [data-act=remove]')}.disabled`)));
    await pg.click(cardSel(B));
    t('volver a tocar una tarjeta la quita de la selección', (await text(pg, '.ga-selbar__count')) === '1 seleccionado' && !(await pg.eval(`${q('.ga-selbar [data-act=cover]')}.disabled`)));
    t('objetivos táctiles de la barra ≥ 44 px', await pg.eval(`[...document.querySelectorAll('.ga-selbtn')].every((b) => b.getBoundingClientRect().height >= 44 && b.getBoundingClientRect().width >= 44)`));
    await shot(pg, 'selection-1440');
    // Portada
    pg.clearRequests();
    await pg.click('.ga-selbar [data-act=cover]');
    await waitToast(pg, 'Portada actualizada');
    const aw = albumWrites(pg);
    t('portada: UN PATCH a albums con SOLO cover_photo_id', aw.length === 1 && aw[0].method === 'PATCH' && J(akeys(aw[0].body)) === J(['cover_photo_id']) && String(aw[0].body.cover_photo_id) === String(A) && photoWrites(pg).length === 0, J(aw.map((p) => [p.body, p.query])));
    t('portada: el estado la marca como elegida y la selección termina', (await call(pg, `const a = store.albumById(${J(SAL())}); return JSON.stringify({ e: a.coverExplicit, id: String(a.coverPhotoId) });`)).e === true && (await count(pg, '.ga-selbar')) === 0);
    pg.clearRequests();
    await pg.click('.ga-toast__act');
    await waitToast(pg, 'Cambio deshecho');
    t('Deshacer la portada: vuelve a la automática (cover_photo_id = null)', albumWrites(pg).length === 1 && albumWrites(pg)[0].body.cover_photo_id === null && (await call(pg, `return JSON.stringify(store.albumById(${J(SAL())}).coverExplicit);`)) === false);

    // Quitar del álbum — con un fallo de red primero (reintento)
    await pg.click('.ga-select');
    await pg.waitFor(`!!document.querySelector('.ga-selbar')`, 4000);
    await pg.click(cardSel(C));
    pg.clearRequests();
    pg.failNext(/\/rest\/v1\/photos/, { method: 'PATCH', status: 500, times: 1 });
    await pg.click('.ga-selbar [data-act=remove]');
    await pg.waitFor(`!!document.querySelector('.ga-toast.is-error')`, 8000);
    t('quitar con fallo: mensaje claro, «Intentar nuevamente» y la selección se conserva', /No se pudieron|No pudimos|No se pudo/i.test(await toastText(pg)) && (await text(pg, '.ga-toast__act')) === 'Intentar nuevamente' && (await text(pg, '.ga-selbar__count')) === '1 seleccionado', J({ toast: await toastText(pg), act: await text(pg, '.ga-toast__act'), count: await text(pg, '.ga-selbar__count') }));
    t('quitar con fallo: el recuerdo sigue en el álbum (se revirtió lo optimista)', pg.db.photos.find((p) => String(p.id) === String(C)).album_id === SAL() && (await count(pg, '.gg-grid .gg-card')) === 3);
    await pg.click('.ga-toast__act');
    await waitToast(pg, 'quitado de “Saliditas”');
    const rw = photoWrites(pg).filter((w) => w.method === 'PATCH');
    const total = pg.db.photos.length;
    t('quitar: PATCH album_id = null con id=in.(…)', rw.length === 2 && rw[1].body.album_id === null && J(keys(rw[1].body)) === J(['album_id']) && idsOf(rw[1].query).join() === String(C), J(rw.map((p) => [p.body, p.query])));
    t('quitar NO borra el recuerdo: sigue en la base, con su nombre', pg.db.photos.length === total && !!pg.db.photos.find((p) => String(p.id) === String(C)) && pg.db.photos.find((p) => String(p.id) === String(C)).album_id === null && pg.db.photos.filter((p) => !p.url).length === 0);
    t('mensaje: «1 recuerdo quitado de “Saliditas”. Sigue en tu galería.»', /^1 recuerdo quitado de “Saliditas”\. Sigue en tu galería\./.test(await toastText(pg)), await toastText(pg));
    t('cantidad real: «2 recuerdos»', await metaIs(pg, 2), await text(pg, '.ga-scope .gv-scope__meta'));
    await pg.click('.ga-toast__act');
    await waitToast(pg, 'Cambio deshecho');
    await waitMeta(pg, 3);
    t('Deshacer «quitar»: el recuerdo vuelve al álbum', pg.db.photos.find((p) => String(p.id) === String(C)).album_id === SAL());

    // Mover a… (otro álbum)
    await pg.click('.ga-select');
    await pg.waitFor(`!!document.querySelector('.ga-selbar')`, 4000);
    await pg.click(cardSel(B));
    await pg.click('.ga-selbar [data-act=move]');
    await waitDlg(pg, 'gf-dialog--album-move');
    const others = pg.db.albums.filter((a) => a.id !== SAL()).length;
    t('«Mover a…»: lista con «Crear álbum nuevo» arriba, cada álbum con su cantidad, «Aquí están ahora» y «Sin álbum» al final', await pg.eval(`(() => { const rows = [...document.querySelectorAll('.ga-choice')]; return rows[0].textContent.includes('Crear álbum nuevo') && rows.at(-1).textContent.includes('Sin álbum') && rows.filter((r) => r.dataset.albumId).length === ${others + 1} && rows.some((r) => r.getAttribute('aria-disabled') === 'true' && r.textContent.includes('Aquí están ahora')); })()`));
    t('«Mover a…»: subtítulo «Un recuerdo seleccionado» y foco en una opción', (await text(pg, 'dialog.gf-dialog--album-move .gf-subtitle')) === 'Un recuerdo seleccionado' && (await pg.eval(`document.activeElement.classList.contains('ga-choice')`)));
    await shot(pg, 'move-1440');
    await key(pg, 'ArrowDown', 40);
    t('flechas: navegan por la lista', await pg.eval(`document.activeElement.classList.contains('ga-choice')`));
    const target = pg.db.albums.find((a) => a.name === 'Noche de películas');
    pg.clearRequests();
    await pg.click(`.ga-choice[data-album-id="${target.id}"]`);
    await waitToast(pg, 'movido a “Noche de películas”');
    const mw = photoWrites(pg);
    t('mover: UN PATCH a photos con SOLO album_id del destino', mw.length === 1 && mw[0].body.album_id === target.id && J(keys(mw[0].body)) === J(['album_id']) && idsOf(mw[0].query).join() === String(B), J(mw.map((p) => [p.body, p.query])));
    t('mover: el álbum de origen pierde uno y el destino gana uno (cantidades reales)', (await call(pg, `return JSON.stringify([store.albumById(${J(SAL())}).count, store.albumById(${J(target.id)}).count]);`)).join() === `2,${pg.db.photos.filter((p) => p.album_id === target.id).length}`);
    // Mover con «Sin álbum» desde el selector
    await pg.click('.ga-select');
    await pg.waitFor(`!!document.querySelector('.ga-selbar')`, 4000);
    await pg.click(cardSel(A));
    await pg.click('.ga-selbar [data-act=move]');
    await waitDlg(pg, 'gf-dialog--album-move');
    await pg.click('.ga-choice--none');
    await waitToast(pg, 'quedó sin álbum');
    t('«Sin álbum» desde «Mover a…»: «1 recuerdo quedó sin álbum»', pg.db.photos.find((p) => String(p.id) === String(A)).album_id === null, await toastText(pg));
    // Esc sale del modo selección
    await pg.click('.ga-select');
    await pg.waitFor(`!!document.querySelector('.ga-selbar')`, 4000);
    await pg.eval(`document.querySelector('.gg-card').focus()`);
    await key(pg, 'Escape', 27);
    t('Esc sale del modo selección y devuelve el foco a «Seleccionar»', (await count(pg, '.ga-selbar')) === 0 && (await pg.eval(`document.activeElement.classList.contains('ga-select')`)) && (await pg.eval(`${q('.ga-select')}.getAttribute('aria-pressed')`)) === 'false');
    // Espacio sobre una tarjeta la elige
    await pg.click('.ga-select');
    await pg.waitFor(`!!document.querySelector('.ga-selbar')`, 4000);
    await pg.eval(`document.querySelector('.gg-card').focus()`);
    await key(pg, ' ', 32, { code: 'Space' });
    t('teclado: Espacio sobre una tarjeta enfocada la elige', (await text(pg, '.ga-selbar__count')) === '1 seleccionado', await text(pg, '.ga-selbar__count'));
    await key(pg, 'Escape', 27);
  });

  /* — Renombrar el álbum (los recuerdos conservan su nombre) y eliminarlo — */
  await run('Renombrar y eliminar el álbum', async () => {
    const titlesBefore = JSON.stringify(pg.db.photos.map((p) => [p.id, p.title, p.album]));
    pg.clearRequests();
    await pg.click('.ga-menu--head');
    await pg.waitFor(`!!document.querySelector('.ga-menupop')`, 3000);
    await pg.click('.ga-menuitem[data-act=rename]');
    await waitDlg(pg, 'gf-dialog--album');
    t('renombrar: el diálogo viene con el nombre y la descripción actuales y el nombre seleccionado', await pg.eval(`(() => { const d = document.querySelector('dialog.gf-dialog--album'); const i = d.querySelector('input.gf-input'); return d.querySelector('.gf-title').textContent === 'Renombrar álbum' && i.value === 'Saliditas' && i.selectionStart === 0 && i.selectionEnd === 9 && d.querySelector('textarea').value === 'Un lugar para nosotros'; })()`));
    await shot(pg, 'dialog-rename-1440');
    await pg.eval(`document.querySelector('dialog.gf-dialog--album input.gf-input').select()`);
    await typeIn(pg, 'dialog.gf-dialog--album input.gf-input', 'Saliditas ♡');
    await pg.click('dialog.gf-dialog--album button[type=submit]');
    await pg.waitFor(`document.querySelector('.ga-scope .gv-scope__title')?.textContent === 'Saliditas ♡'`, 8000);
    const aw = albumWrites(pg);
    t('renombrar: UN PATCH a albums con SOLO name y NINGUNA escritura en photos', aw.length === 1 && aw[0].method === 'PATCH' && J(akeys(aw[0].body)) === J(['name']) && aw[0].body.name === 'Saliditas ♡' && photoWrites(pg).length === 0, J(aw.map((p) => [p.body, p.query])));
    t('renombrar: los nombres de los recuerdos NO cambian (title y album histórico intactos)', JSON.stringify(pg.db.photos.map((p) => [p.id, p.title, p.album])) === titlesBefore);
    t('renombrar: aviso «Álbum renombrado: “Saliditas ♡”»', /Álbum renombrado: “Saliditas ♡”/.test(await toastText(pg)), await toastText(pg));
    // Renombrar a un nombre que ya existe: error en línea
    await pg.click('.ga-menu--head');
    await pg.waitFor(`!!document.querySelector('.ga-menupop')`, 3000);
    await pg.click('.ga-menuitem[data-act=rename]');
    await waitDlg(pg, 'gf-dialog--album');
    await typeIn(pg, 'dialog.gf-dialog--album input.gf-input', 'noche de PELÍCULAS');
    t('renombrar a un nombre existente (sin distinguir acentos ni mayúsculas): error en línea', /Ya existe un álbum llamado/.test(await text(pg, 'dialog.gf-dialog--album .gf-error')), await text(pg, 'dialog.gf-dialog--album .gf-error'));
    await key(pg, 'Escape', 27);
    await waitNoDlg(pg);
    t('Esc cierra el diálogo sin guardar y devuelve el foco al ⋯', (await pg.eval(`document.activeElement.classList.contains('ga-menu')`)) && albumWrites(pg).length === 1);

    // Eliminar
    const inAlbum = pg.db.photos.filter((p) => p.album_id === SAL()).map((p) => p.id);
    const nPhotos = pg.db.photos.length;
    const albumTitlesBefore = inAlbum.map((id) => pg.db.photos.find((p) => p.id === id)?.title ?? null);
    pg.clearRequests();
    await pg.click('.ga-menu--head');
    await pg.waitFor(`!!document.querySelector('.ga-menupop')`, 3000);
    await pg.click('.ga-menuitem[data-act=delete]');
    await waitDlg(pg, 'gf-dialog--confirm');
    const msg = await text(pg, 'dialog.gf-dialog--confirm .gf-confirm__msg');
    t('eliminar: confirmación propia «Los recuerdos no se borran; quedarán sin álbum.»', /Los recuerdos no se borran; quedarán sin álbum\./.test(msg) && (await text(pg, 'dialog.gf-dialog--confirm .gf-confirm__title')) === 'Eliminar álbum', msg);
    t('eliminar: la confirmación muestra el nombre y cuántos recuerdos tiene', new RegExp(`Saliditas ♡ · ${inAlbum.length} recuerdo`).test(await text(pg, 'dialog.gf-dialog--confirm .gf-confirm__meta')), await text(pg, 'dialog.gf-dialog--confirm .gf-confirm__meta'));
    t('eliminar: el foco inicial va al botón seguro (Cancelar)', (await pg.eval(`document.activeElement.textContent.trim()`)) === 'Cancelar');
    await shot(pg, 'delete-1440');
    await clickText(pg, 'dialog.gf-dialog--confirm .zg-btn', 'Eliminar álbum');
    await pg.waitFor(`!!document.querySelector('.ga-albums')`, 8000);
    t('eliminar: UN DELETE a albums y nada más', albumWrites(pg).filter((w) => w.method === 'DELETE').length === 1 && pg.writes().length === 1, J(pg.writes().map((w) => [w.method, w.path])));
    t('eliminar: los recuerdos NO se borran (misma cantidad) y quedan sin álbum con su nombre', pg.db.photos.length === nPhotos && inAlbum.every((id) => pg.db.photos.find((p) => p.id === id)?.album_id === null) && J(inAlbum.map((id) => pg.db.photos.find((p) => p.id === id)?.title ?? null)) === J(albumTitlesBefore), J({ nPhotos, now: pg.db.photos.length, rows: inAlbum.map((id) => pg.db.photos.find((p) => p.id === id)) }));
    t('eliminar: la vista vuelve a Álbumes y avisa que los recuerdos siguen en la galería', /eliminado\. Los recuerdos siguen en tu galería\./.test(await toastText(pg)) && !albumByName(pg, 'Saliditas ♡') && (await count(pg, '.gg-albumcell')) === pg.db.albums.length, await toastText(pg));
    t('el foco no se pierde tras eliminar', await pg.eval(`document.activeElement !== document.body`));
  });

  /* — Sin álbum: filtro, selección y mover — */
  await run('Recuerdos sin álbum', async () => {
    const free0 = pg.db.photos.filter((p) => !p.album_id).length;
    await pg.click('.ga-unalbumed');
    await pg.waitFor(`document.querySelector('.ga-scope .gv-scope__title')?.textContent === 'Recuerdos sin álbum'`, 6000);
    await waitCards(pg, 3);
    t(`el enlace aplica el filtro «Sin álbum»: ${free0} recuerdos, chip con el nombre y cabecera propia`, (await call(pg, `return JSON.stringify([store.getState().query.album, store.getState().counts.results]);`)).join() === `__sin_album__,${free0}` && (await text(pg, '.gv-chips')).includes('Sin álbum') && (await metaIs(pg, free0)), await text(pg, '.ga-scope .gv-scope__meta'));
    t('cabecera «Sin álbum»: «Seleccionar» sí, ⋯ y «Añadir recuerdos» no', (await count(pg, '.ga-select')) === 1 && (await count(pg, '.ga-menu--head')) === 0 && (await count(pg, '.ga-scope .ga-act')) === 1);
    await shot(pg, 'unalbumed-1440');
    await pg.click('.ga-select');
    await pg.waitFor(`!!document.querySelector('.ga-selbar')`, 4000);
    t('sin álbum: la barra solo ofrece «Mover a…» (no hay «Quitar» ni «Portada»)', (await count(pg, '.ga-selbar [data-act=remove], .ga-selbar [data-act=cover]')) === 0 && (await count(pg, '.ga-selbar [data-act=move]')) === 1);
    const firstId = await pg.eval(`document.querySelector('.gg-grid .gg-card').dataset.id`);
    await pg.click(`.gg-card[data-id="${firstId}"]`);
    await pg.click('.ga-selbar [data-act=move]');
    await waitDlg(pg, 'gf-dialog--album-move');
    t('sin álbum: «Mover a…» no ofrece «Sin álbum» (ya no tienen)', (await count(pg, '.ga-choice--none')) === 0);
    const dest = pg.db.albums.find((a) => a.name === 'Picnic en el Parque Principal');
    await pg.click(`.ga-choice[data-album-id="${dest.id}"]`);
    await waitToast(pg, 'movido a “Picnic en el Parque Principal”');
    await waitMeta(pg, free0 - 1);
    t('al mover, la lista «Sin álbum» pierde ese recuerdo y la selección termina', pg.db.photos.find((p) => String(p.id) === String(firstId)).album_id === dest.id && (await count(pg, '.ga-selbar')) === 0);
    await pg.click('.ga-scope .gv-back');
    await pg.waitFor(`document.querySelector('.ga-albums .ga-new')`, 6000);
    t('«Volver a Álbumes» quita el filtro y regresa a la vista de álbumes', (await call(pg, `return JSON.stringify(store.getState().query.album);`)) === '' && (await count(pg, '.gv-chips .gv-chip')) === 0, J({ q: await call(pg, `return JSON.stringify(store.getState().query);`), chips: await text(pg, '.gv-chips'), view: await pg.eval(`document.querySelector('.gv-body')?.firstElementChild?.className`) }));
  });

  /* — Filtros, búsqueda y combinaciones — */
  await run('Filtros y búsqueda por álbum', async () => {
    await pg.click('#gv-tab-all');
    await waitCards(pg, 6);
    await pg.click('[data-ctl=album]');
    await pg.waitFor(`!!document.querySelector('.gv-pop[id="gv-pop-album"]:not([hidden]) .gv-opt')`, 4000);
    const opts = await pg.eval(`[...document.querySelectorAll('#gv-pop-album .gv-opt')].map((o) => [o.dataset.value, o.querySelector('.gv-opt__label').textContent, o.querySelector('.gv-opt__meta')?.textContent ?? null])`);
    const real = pg.db.albums.filter((a) => pg.db.photos.some((p) => p.album_id === a.id));
    t('el selector de álbum lista «Todos los álbumes», «Sin álbum» y cada álbum por id con su cantidad (sin los vacíos)', opts[0][1] === 'Todos los álbumes' && opts[1][0] === '__sin_album__' && opts[1][1] === 'Sin álbum' && opts.length === 2 + real.length && real.every((a) => opts.some(([v, , m]) => v === a.id && m === String(pg.db.photos.filter((p) => p.album_id === a.id).length))), J(opts));
    const cum = pg.db.albums.find((a) => a.name.startsWith('Cumpleaños'));
    await pg.click(`#gv-pop-album .gv-opt[data-value="${cum.id}"]`);
    await pg.waitFor(`document.querySelector('.gv-chip .gv-chip__text')?.textContent === ${J(cum.name)}`, 4000);
    const members = pg.db.photos.filter((p) => p.album_id === cum.id);
    t('filtrar por álbum: el chip lleva el NOMBRE (no el id) y los resultados son sus recuerdos', (await call(pg, 'return JSON.stringify(store.getState().counts.results);')) === members.length && (await text(pg, '[data-ctl=album] .gv-ctl__label')) === cum.name);
    // Combinar con lugar y fecha
    const place = members[0].place;
    const both = members.filter((p) => p.place === place).length;
    await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setQuery({ place: ${J(place)} }))`);
    await pg.sleep(300);
    t('álbum + lugar: la intersección exacta', (await call(pg, 'return JSON.stringify(store.getState().counts.results);')) === both, `${both}`);
    const yr = String(members[0].date).slice(0, 4);
    await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setQuery({ year: ${J(yr)} }))`);
    await pg.sleep(300);
    t('álbum + lugar + año coincide con la base', (await call(pg, 'return JSON.stringify(store.getState().counts.results);')) === members.filter((p) => p.place === place && String(p.date).startsWith(yr)).length);
    await pg.click('.gv-chip-clear');
    await pg.sleep(300);
    // «Sin álbum» desde el selector
    await pg.click('[data-ctl=album]');
    await pg.waitFor(`!!document.querySelector('#gv-pop-album:not([hidden]) .gv-opt')`, 4000);
    await pg.click('#gv-pop-album .gv-opt[data-value="__sin_album__"]');
    await pg.waitFor(`document.querySelector('.gv-chip .gv-chip__text')?.textContent === 'Sin álbum'`, 4000);
    t('«Sin álbum» en el selector: chip «Sin álbum» y solo recuerdos sin álbum', (await call(pg, `const r = store.getState().results; return JSON.stringify(r.length > 0 && r.every((i) => !store.albumIdOf(i)));`)) === true);
    await pg.click('.gv-chip-clear');
    await pg.sleep(250);

    // Búsqueda por título y por nombre de álbum (carga perezosa de la lista)
    await pg.prepare({});
    await pg.goto('/#/recuerdos');
    await waitCards(pg, 6);
    pg.clearRequests();
    const pick = pg.db.albums.find((a) => a.name.startsWith('Picnic'));
    const some = pg.db.photos.find((p) => p.album_id === pick.id);
    await pg.eval(`(() => { const i = document.querySelector('.gv-search__input'); i.focus(); i.value = 'recuerdo ${some.id} '; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await pg.sleep(700);
    const byTitle = await call(pg, `return JSON.stringify(store.getState().results.map((i) => String(i.id)));`);
    t('buscar por el TÍTULO del recuerdo lo encuentra', byTitle.includes(String(some.id)), J(byTitle));
    await typeIn(pg, '.gv-search__input', 'picnic parque');
    await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card').length >= ${pg.db.photos.filter((p) => p.album_id === pick.id).length}`, 6000);
    await pg.sleep(500);
    const byAlbum = await call(pg, `return JSON.stringify(store.getState().results.map((i) => String(i.id)));`);
    const memberIds = pg.db.photos.filter((p) => p.album_id === pick.id).map((p) => String(p.id));
    t('buscar por el NOMBRE DEL ÁLBUM encuentra todos sus recuerdos aunque sus títulos sean otros', memberIds.every((id) => byAlbum.includes(id)), J({ byAlbum, memberIds }));
    t('la lista de álbumes se pidió SOLO al escribir (una petición, no al arrancar)', albumReqs(pg).length === 1, J(albumReqs(pg).length));
    await pg.eval(`(() => { const i = document.querySelector('.gv-search__input'); i.focus(); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await pg.sleep(500);

    // Fechas y Lugares: nombre individual
    await pg.click('#gv-tab-places');
    await pg.waitFor(`document.querySelector('.gg-tiles--places .gg-place__main')`, 8000);
    await pg.click('.gg-tiles--places .gg-place__main');
    await waitCards(pg, 2);
    const pcard = await call(pg, `const it = store.getState().results[0]; return JSON.stringify({ id: String(it.id), title: store.titleOf(it), album: it.album });`);
    t('Lugares (abierto un lugar): las tarjetas muestran el nombre individual (title)', (await pg.eval(`document.querySelector('.gg-card[data-id="${pcard.id}"] img')?.alt || ''`)).includes(pcard.title) || !pcard.title, J(pcard));
    await pg.click('#gv-tab-dates');
    await pg.waitFor(`document.querySelector('.gd-photo, .gd-month')`, 8000);
    const dnames = await pg.eval(`[...document.querySelectorAll('.gd-photo img')].slice(0, 6).map((i) => i.alt)`);
    t('Fechas: las fotos se describen con el nombre individual y no con el nombre del álbum', dnames.length > 0 && (await call(pg, `const alts = ${J(dnames)}; const albums = store.getState().items.filter((i) => i.album_id).map((i) => i.album); return JSON.stringify(alts.every((a) => !albums.includes(a)));`)) === true, J(dnames));
  });

  /* — Peticiones: solo lo permitido — */
  await run('Peticiones emitidas', async () => {
    const w = pg.requests.filter((r) => r.method !== 'GET' && r.method !== 'HEAD' && r.method !== 'OPTIONS' && !r.path.startsWith('/auth/'));
    t('todas las escrituras de la sesión fueron a albums o photos (nada de Storage, profiles ni otras tablas)', w.every((r) => r.path === '/rest/v1/albums' || r.path === '/rest/v1/photos'), J([...new Set(w.map((r) => r.path))]));
    t('PATCH a photos: solo la columna album_id', w.filter((r) => r.path === '/rest/v1/photos').every((r) => J(keys(r.body)) === J(['album_id'])));
    t('PATCH a albums: solo name / description / cover_photo_id', w.filter((r) => r.path === '/rest/v1/albums' && r.method === 'PATCH').every((r) => akeys(r.body).every((k) => ['name', 'description', 'cover_photo_id'].includes(k))));
    t('POST a albums: solo name / description / created_by', w.filter((r) => r.method === 'POST').every((r) => r.path === '/rest/v1/albums' && keys(r.body).every((k) => ['name', 'description', 'created_by'].includes(k))));
    t('DELETE: solo sobre albums y siempre con filtro id', w.filter((r) => r.method === 'DELETE').every((r) => r.path === '/rest/v1/albums' && /^eq\./.test(r.query?.id || '')));
    t('la sesión terminó sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
  });
} finally { await pg.close(); }

/* ═══ 2. v2: visor (nombre y álbum, «Ver álbum», refresco en vivo, «Atrás») ══════════════════════════════════════════ */
pg = await launch(v2opts({ authed: true }));
try {
  await pg.viewport(...DESKTOP);
  await run('Visor con álbumes', async () => {
    await boot(pg);
    pg.clearRequests();
    const A = pg.db.albums.find((a) => a.name.startsWith('Picnic'));
    const mem = pg.db.photos.filter((p) => p.album_id === A.id);
    const first = mem[0];
    await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setQuery({ text: '' }))`);
    await pg.eval(`document.querySelector('.gg-card[data-id="${first.id}"]')?.scrollIntoView({ block: 'center' })`);
    await pg.click(`.gg-card[data-id="${first.id}"]`);
    await pg.waitFor(`!!document.querySelector('dialog.gw[open], .gw')`, 8000);
    await pg.waitFor(`!${q('.gw__album')}.hidden`, 8000);
    t('visor: al abrir un recuerdo con álbum se pide la lista de álbumes UNA vez', albumReqs(pg).length === 1, J(albumReqs(pg).length));
    t('visor: el título es el NOMBRE del recuerdo y la tarjeta de álbum dice el álbum y su cantidad real', (await text(pg, '.gw__title')) === first.title && (await text(pg, '.gw__album-info strong')) === A.name && (await text(pg, '.gw__album-info span')) === `${mem.length} fotos`, J([await text(pg, '.gw__title'), await text(pg, '.gw__album-info strong'), await text(pg, '.gw__album-info span')]));
    t('visor: el subtítulo de contexto es legible (nombre del álbum, nunca un identificador)', !/[0-9a-f]{8}-[0-9a-f]{4}/.test(await text(pg, '.gw__pos-label')) && !/__sin_album__/.test(await text(pg, '.gw__pos-label')), await text(pg, '.gw__pos-label'));
    await shot(pg, 'viewer-album-1440');

    // Refresco en vivo: renombrar el álbum con el visor abierto → la tarjeta se actualiza sin cerrar ni recargar la foto
    await pg.eval(`(() => { const im = document.querySelector('.gw__slide img'); if (im) im.dataset.probe = 'misma'; })()`);
    await call(pg, `const r = await store.updateAlbum(${J(A.id)}, { name: 'Picnic en vivo' }); return JSON.stringify(r.ok);`);
    await pg.waitFor(`(${q('.gw__album-info strong')}?.textContent || '') === 'Picnic en vivo'`, 6000);
    t('visor abierto + renombrar el álbum: la tarjeta de álbum se refresca sin cerrar el visor', await pg.eval(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`) && (await text(pg, '.gw__album-info strong')) === 'Picnic en vivo');
    t('…y sin recargar la foto (es el mismo <img>)', await pg.eval(`document.querySelector('.gw__slide img')?.dataset.probe === 'misma'`));
    t('…y el título del recuerdo no cambió', (await text(pg, '.gw__title')) === first.title);
    const freeOne = pg.db.photos.find((p) => !p.album_id);
    await call(pg, `const r = await store.movePhotos([${J(freeOne.id)}], ${J(A.id)}); return JSON.stringify(r.ok);`);
    await pg.waitFor(`(${q('.gw__album-info span')}?.textContent || '') === '${mem.length + 1} fotos'`, 6000);
    t('visor abierto + mover un recuerdo al álbum: el conteo de la tarjeta se actualiza', (await text(pg, '.gw__album-info span')) === `${mem.length + 1} fotos`, await text(pg, '.gw__album-info span'));
    await call(pg, `await store.movePhotos([${J(freeOne.id)}], null); return '1';`);
    await pg.waitFor(`(${q('.gw__album-info span')}?.textContent || '') === '${mem.length} fotos'`, 6000);
    // Quitar el recuerdo mostrado de su álbum: la tarjeta de álbum desaparece
    await call(pg, `const r = await store.movePhotos([${J(first.id)}], null); return JSON.stringify(r.ok);`);
    await pg.waitFor(`${q('.gw__album')}.hidden`, 6000);
    t('visor abierto + quitar el recuerdo mostrado de su álbum: la tarjeta de álbum desaparece (nada inventado)', await visible(pg, '.gw__title') && (await pg.eval(`${q('.gw__album')}.hidden`)));
    await call(pg, `await store.movePhotos([${J(first.id)}], ${J(A.id)}); return '1';`);
    await pg.waitFor(`!${q('.gw__album')}.hidden`, 6000);

    // «Ver álbum» abre el álbum por id
    await pg.click('.gw__album-btn');
    await pg.waitFor(`document.querySelector('.ga-scope .gv-scope__title')?.textContent === 'Picnic en vivo'`, 8000);
    t('«Ver álbum» cierra el visor y abre el álbum POR ID (cabecera con su nombre)', !(await pg.eval(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`)) && !/photo=/.test(await pg.eval('location.hash')) && (await call(pg, `return JSON.stringify(store.getState().scope);`)).value === A.id);
    t('el álbum abierto muestra la cantidad real de recuerdos', (await text(pg, '.ga-scope .gv-scope__meta')).startsWith(`${mem.length + 0} recuerdos`) || (await text(pg, '.ga-scope .gv-scope__meta')).startsWith(`${pg.db.photos.filter((p) => p.album_id === A.id).length} recuerdos`));
    // Desde el álbum abierto, el visor lleva como contexto el nombre del álbum
    const inA = pg.db.photos.find((p) => p.album_id === A.id);
    await waitCards(pg, 2);
    await pg.click(`.gg-card[data-id="${inA.id}"]`);
    await pg.waitFor(`!!document.querySelector('.gw')`, 6000);
    t('visor abierto desde un álbum: el subtítulo es el nombre del álbum (no un id)', (await text(pg, '.gw__pos-label')) === 'Picnic en vivo', await text(pg, '.gw__pos-label'));
    await key(pg, 'Escape', 27);
    await pg.waitFor(`!document.querySelector('.gw')`, 6000);
    await pg.click('.ga-scope .gv-back');
    await pg.waitFor(`document.querySelector('.gg-grid .gg-card') && !document.querySelector('.ga-scope')`, 6000);
  });

  await run('«Atrás» con cambios sin guardar y con el selector de mapa', async () => {
    await pg.click('#gv-tab-all');
    await waitCards(pg, 6);
    const id = await pg.eval(`document.querySelector('.gg-grid .gg-card:not(.is-pending)').dataset.id`);
    await pg.click(`.gg-card[data-id="${id}"]`);
    await pg.waitFor(`!!document.querySelector('.gw')`, 6000);
    t('abrir el visor añade una entrada de historial con ?photo=', /photo=/.test(await pg.eval('location.hash')));
    // 1) Selector de mapa dentro del visor + Atrás: cierra SOLO el selector
    const hasLocBtn = await pg.waitFor(`[...document.querySelectorAll('.gw__loc-slot button')].some((b) => /ubicación/i.test(b.textContent))`, 8000).then(() => true).catch(() => false);
    if (hasLocBtn) {
      const labels = await pg.eval(`[...document.querySelectorAll('.gw__loc-slot button')].map((b) => b.textContent.replace(/\\s+/g, ' ').trim() + (b.hidden ? '(oculto)' : ''))`);
      const clicked = await pg.eval(`(() => { const b = [...document.querySelectorAll('.gw__loc-slot button')].find((x) => /(Añadir|Editar) ubicación/.test(x.textContent) && x.getClientRects().length > 0); if (!b) return false; b.click(); return true; })()`);
      const opened = await waitDlg(pg, 'gf-dialog--map', 15000).then(() => true).catch(() => false);
      t('el selector de mapa del visor se abre', opened, J({ labels, clicked, dialogs: await pg.eval(`[...document.querySelectorAll('dialog[open]')].map((d) => d.className)`), log: pg.consoleLog.slice(-4) }));
      if (opened) {
        await pg.sleep(600);
        const lenBefore = await pg.eval('history.length');
        await pg.eval('history.back()');
        await pg.waitFor(`!document.querySelector('dialog.gf-dialog--map[open]')`, 6000);
        await pg.sleep(300);
        t('mapa dentro del visor + «Atrás»: se cierra el selector y el visor SIGUE abierto en el mismo recuerdo', (await pg.eval(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`)) && (await pg.eval('location.hash')).includes(`photo=${id}`), `${await pg.eval('location.hash')} · historial ${lenBefore}`);
      } else await pg.eval(`document.querySelectorAll('dialog.gf-dialog[open]').forEach((d) => d.close())`);
    } else t('el visor ofrece añadir/editar ubicación', false, 'sin botón de ubicación');

    // 2) Edición con cambios + Atrás: pregunta, restaura la entrada y no cierra
    pg.clearRequests();
    await clickText(pg, '.gw__edit', 'Editar');
    await pg.waitFor(`!!document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`, 8000);
    await pg.eval(`(() => { const i = document.querySelector('.gw__edit-pane .gf-input'); i.focus(); i.value = i.value + ' (cambio sin guardar)'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    t('con cambios sin guardar el visor lo sabe', await pg.eval(`import('/app/gallery/viewer.js').then((m) => m.hasUnsavedEdits())`));
    const lenBefore = await pg.eval('history.length');
    await pg.eval('history.back()');
    await waitDlg(pg, 'gf-dialog--confirm', 6000);
    t('«Atrás» con cambios: pregunta «¿Salir sin guardar?» y el visor SIGUE abierto', (await text(pg, 'dialog.gf-dialog--confirm .gf-confirm__title')) === '¿Salir sin guardar?' && (await pg.eval(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`)));
    t('«Atrás» con cambios: la entrada del historial se restauró (la URL conserva ?photo=)', (await pg.eval('location.hash')).includes(`photo=${id}`), await pg.eval('location.hash'));
    await shot(pg, 'viewer-back-guard-1440');
    await clickText(pg, 'dialog.gf-dialog--confirm .zg-btn', 'Seguir editando');
    await pg.waitFor(`!document.querySelector('dialog.gf-dialog--confirm[open]')`, 6000);     // el propio visor es un <dialog open>
    t('«Seguir editando»: el visor sigue abierto, en edición y con lo escrito', (await pg.eval(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen() && m.isViewerEditing() && m.hasUnsavedEdits())`)) && (await pg.eval('location.hash')).includes(`photo=${id}`));
    t('«Seguir editando»: el historial no creció sin control (≤ +1 entrada)', (await pg.eval('history.length')) <= lenBefore + 1, `${lenBefore} → ${await pg.eval('history.length')}`);
    await pg.eval('history.back()');
    await waitDlg(pg, 'gf-dialog--confirm', 6000);
    await clickText(pg, 'dialog.gf-dialog--confirm .zg-btn', 'Salir sin guardar');
    await pg.waitFor(`!document.querySelector('.gw')`, 8000);
    await pg.sleep(300);
    t('«Salir sin guardar»: el visor se cierra y la ruta vuelve a #/recuerdos', !(await pg.eval(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`)) && !/photo=/.test(await pg.eval('location.hash')) && (await pg.eval('location.hash')).startsWith('#/recuerdos'), await pg.eval('location.hash'));
    t('…y no se escribió nada en la base', pg.writes().length === 0, J(pg.writes().map((w) => [w.method, w.path])));
    // 3) Sin cambios: Atrás cierra el visor como siempre
    await pg.click(`.gg-card[data-id="${id}"]`);
    await pg.waitFor(`!!document.querySelector('.gw')`, 6000);
    await pg.eval('history.back()');
    await pg.waitFor(`!document.querySelector('.gw')`, 6000);
    t('sin cambios: «Atrás» cierra el visor sin preguntar', !(await dlgOpen(pg, 'gf-dialog--confirm')));
  });
} finally { await pg.close(); }

/* ═══ 3. v2, móvil y responsive ════════════════════════════════════════════════════════════════════════════════ */
pg = await launch(v2opts({ authed: true }));
try {
  await pg.viewport(...PHONE);
  await run('Móvil 390×844', async () => {
    await boot(pg);
    await call(pg, `await store.ensureAlbums(); const r = await store.createAlbum({ name: 'Para después', description: 'Todavía sin fotos' }); return JSON.stringify(r.ok);`);
    await goAlbums(pg);
    await pg.eval(`document.querySelector('.gg-albumcell.is-empty')?.scrollIntoView({ block: 'center' })`);
    await pg.sleep(300);
    await shot(pg, 'albums-390');
    t('móvil: el álbum vacío muestra su acción «Añadir recuerdos» a 44 px o más', (await box(pg, '.gg-albumcell.is-empty .ga-addhere')).h >= 44);
    await pg.eval('window.scrollTo(0, 0)');
    t('móvil: sin desbordamiento horizontal en Álbumes', await overflow(pg));
    t('móvil: «Nuevo álbum», ⋯ y «Ver recuerdos sin álbum» miden ≥ 44 px', (await box(pg, '.ga-new')).h >= 44 && (await box(pg, '.ga-menu')).w >= 44 && (await box(pg, '.ga-menu')).h >= 44 && (await box(pg, '.ga-unalbumed')).h >= 44);
    await pg.click('.ga-new');
    await waitDlg(pg, 'gf-dialog--album');
    await pg.sleep(350);
    const d = await box(pg, 'dialog.gf-dialog--album');
    t('móvil: el diálogo de crear es una hoja inferior (pegada al borde de abajo, a todo el ancho)', d.b >= 844 - 2 && d.l === 0 && d.r === 390, J(d));
    t('móvil: la hoja cabe en pantalla y se ve el pie con «Guardar»', d.t >= 0 && (await box(pg, 'dialog.gf-dialog--album button[type=submit]')).b <= 844);
    await shot(pg, 'dialog-create-390');
    await typeIn(pg, 'dialog.gf-dialog--album input.gf-input', 'Hoja móvil');
    await key(pg, 'Enter', 13, { text: '\r' });
    await pg.waitFor(`document.querySelector('.ga-scope .gv-scope__title')?.textContent === 'Hoja móvil'`, 8000);
    t('móvil: Enter en el campo guarda el álbum', !!albumByName(pg, 'Hoja móvil'));
    await shot(pg, 'album-empty-390');
    t('móvil: álbum vacío sin desbordamiento', await overflow(pg));
    await pg.click('.ga-empty .zg-btn--primary');
    await waitDlg(pg, 'gf-dialog--album-pick');
    await pg.waitFor(`document.querySelectorAll('.ga-thumb').length > 3`, 8000);
    await pg.sleep(300);
    const pk = await box(pg, 'dialog.gf-dialog--album-pick');
    t('móvil: el selector va a pantalla completa', pk.w === 390 && pk.h >= 844 - 2 && pk.t === 0, J(pk));
    t('móvil: miniaturas de al menos 44 px en 3 columnas', await pg.eval(`[...document.querySelectorAll('.ga-thumb')].every((b) => b.getBoundingClientRect().width >= 44)`) && (await pg.eval(`getComputedStyle(document.querySelector('.ga-pick__grid')).gridTemplateColumns.split(' ').length`)) === 3);
    const ids = await pg.eval(`[...document.querySelectorAll('.ga-thumb')].slice(0, 4).map((b) => b.dataset.id)`);
    for (const id of ids) await pg.click(`.ga-thumb[data-id="${id}"]`);
    await shot(pg, 'picker-390');
    await pg.click('dialog.gf-dialog--album-pick .ga-pick__foot .zg-btn--primary');
    await waitNoDlg(pg, 10000);
    await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length === 4`, 8000);
    await shot(pg, 'album-390');
    await pg.click('.ga-select');
    await pg.waitFor(`!!document.querySelector('.ga-selbar')`, 4000);
    await pg.click(`.gg-card[data-id="${ids[0]}"]`);
    await pg.click(`.gg-card[data-id="${ids[1]}"]`);
    await pg.sleep(250);
    const bar = await box(pg, '.ga-selbar');
    const nav = await box(pg, '.zg-nav-bottom');
    t('móvil: la barra de selección queda justo sobre la navegación inferior, sin taparla', bar.b <= nav.t + 1 && bar.l === 0 && bar.r === 390, J({ bar, nav }));
    t('móvil: botones de la barra ≥ 44 px y sin desbordamiento', (await pg.eval(`[...document.querySelectorAll('.ga-selbtn')].every((b) => b.getBoundingClientRect().height >= 44 && b.getBoundingClientRect().width >= 44)`)) && (await overflow(pg)));
    await shot(pg, 'selection-390');
    await pg.click('.ga-selbar [data-act=move]');
    await waitDlg(pg, 'gf-dialog--album-move');
    await pg.sleep(350);
    const mv = await box(pg, 'dialog.gf-dialog--album-move');
    t('móvil: «Mover a…» es una hoja inferior', mv.b >= 844 - 2 && mv.l === 0 && mv.r === 390, J(mv));
    await shot(pg, 'move-390');
    await key(pg, 'Escape', 27);
    await waitNoDlg(pg);
    t('móvil: Esc en «Mover a…» no cambia la selección', (await text(pg, '.ga-selbar__count')) === '2 seleccionados');
    await pg.click('.ga-selbar [data-act=remove]');
    await waitToast(pg, 'quitados de “Hoja móvil”');
    await pg.sleep(300);
    const tb = await box(pg, '.ga-toast');
    t('móvil: el aviso es legible, cabe en pantalla y sus botones miden ≥ 44 px', tb.l >= 0 && tb.r <= 390 && (await pg.eval(`[...document.querySelectorAll('.ga-toast button')].every((b) => b.getBoundingClientRect().height >= 44)`)), J(tb));
    await shot(pg, 'toast-390');
    // Estado de selección persistente al cambiar de tamaño
    t('móvil: sin excepciones', exceptions(pg).length === 0, J(exceptions(pg)));
  });

  await run('Responsive: 10 anchos sin desbordamiento', async () => {
    const WIDTHS = [[320, 640], [360, 740], [390, 844], [430, 932], [768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080], [2560, 1440]];
    const hoja = albumByName(pg, 'Hoja móvil');
    for (const [w, h] of WIDTHS) {
      await pg.viewport(w, h, { dpr: 1, mobile: w < 768 });
      await pg.sleep(350);
      await pg.eval(`import('/app/gallery/store.js').then(({ store }) => { store.closeScope(); store.setMode('albums'); })`);
      await pg.waitFor(`document.querySelector('.ga-albums .gg-albumcell')`, 6000);
      await pg.sleep(300);
      const ok1 = await overflow(pg);
      const cell = await box(pg, '.gg-albumcell');
      const ok2 = cell.w >= 100;
      await pg.eval(`import('/app/gallery/store.js').then(({ store }) => { store.openScope({ type: 'album', value: ${J(hoja.id)} }); })`);
      await pg.waitFor(`document.querySelector('.ga-scope')`, 6000);
      await waitCards(pg, 1);
      await pg.sleep(250);
      const ok3 = await overflow(pg);
      await pg.eval(`document.querySelector('.ga-toast__x')?.click()`);     // un aviso anterior puede tapar el mosaico: se descarta
      await pg.click('.ga-select');
      await pg.waitFor(`!!document.querySelector('.ga-selbar')`, 4000);
      await pg.click('.gg-grid .gg-card');
      await pg.sleep(150);
      const selOn = (await text(pg, '.ga-selbar__count')) === '1 seleccionado';
      const barBox = await box(pg, '.ga-selbar');
      const ok4 = (await overflow(pg)) && barBox.l >= 0 && barBox.r <= w && selOn;
      if ([320, 768, 1920].includes(w)) await shot(pg, `selection-${w}`);
      await key(pg, 'Escape', 27);
      // El menú ⋯ de la cabecera del álbum (se trae a la vista antes de pulsar, para que ningún desplazamiento coincida con el clic)
      await pg.eval(`document.querySelector('.ga-menu--head').scrollIntoView({ block: 'center' })`);
      await pg.sleep(300);
      await pg.eval(`window.__ev = []; for (const k of ['scroll', 'resize', 'focusout', 'pointerdown', 'click']) window.addEventListener(k, () => window.__ev.push(k + '@' + Math.round(scrollY) + '/' + innerWidth + 'x' + innerHeight), true);`);
      await pg.click('.ga-menu--head');
      const menuOpen = await pg.waitFor(`!!document.querySelector('.ga-menupop')`, 3000).then(() => true).catch(() => false);
      if (!menuOpen) info(`${w}×${h}: el menú no abrió: ${J(await pg.eval(`(() => { const b = document.querySelector('.ga-menu--head'); const r = b.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { ev: window.__ev, rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], topIsBtn: b.contains(top), top: top && (top.className || top.tagName), expanded: b.getAttribute('aria-expanded'), active: document.activeElement.className || document.activeElement.tagName, selecting: document.querySelector('.gv').classList.contains('ga-selecting') }; })()`))}`);
      const pop = menuOpen ? await box(pg, '.ga-menupop') : null;
      const ok5 = !!pop && pop.l >= 0 && pop.r <= w && pop.t >= 0 && pop.b <= h;
      if (menuOpen && [320, 768, 1920].includes(w)) await shot(pg, `menu-${w}`);
      await key(pg, 'Escape', 27);
      await pg.eval(`import('/app/gallery/store.js').then(({ store }) => { store.closeScope(); })`);
      await pg.waitFor(`document.querySelector('.ga-albums .gg-albumcell')`, 6000);
      await pg.click('.ga-new');
      await waitDlg(pg, 'gf-dialog--album');
      await pg.sleep(300);
      const dl = await box(pg, 'dialog.gf-dialog--album');
      const ok6 = dl.l >= 0 && dl.r <= w && dl.t >= 0 && dl.b <= h + 1 && (await overflow(pg));
      if ([320, 768, 1920].includes(w)) await shot(pg, `dialog-create-${w}`);
      await key(pg, 'Escape', 27);
      await waitNoDlg(pg);
      t(`${w}×${h}: Álbumes, álbum, selección, menú y diálogo sin desbordamiento y dentro de la pantalla`, ok1 && ok2 && ok3 && ok4 && ok5 && ok6, J({ ok1, ok2, ok3, ok4, ok5, ok6, barBox, pop, dl, cell }));
    }
    await pg.viewport(...PHONE);
    await pg.sleep(300);
  });

  await run('Objetivos táctiles y contraste', async () => {
    await pg.eval(`import('/app/gallery/store.js').then(({ store }) => { store.closeScope(); store.setMode('albums'); })`);
    await pg.waitFor(`document.querySelector('.ga-albums .gg-albumcell')`, 6000);
    await pg.sleep(300);
    const pairs = [['.ga-bar__count', 'contador de álbumes'], ['.gg-album__sub', 'subtítulo de tarjeta'], ['.ga-unalbumed', 'enlace «sin álbum»'], ['.ga-new', 'Nuevo álbum']];
    for (const [sel, label] of pairs) {
      const c = await pg.eval(CONTRAST(sel));
      t(`contraste ≥ 4,5:1 · ${label} (${c})`, c !== null && c >= 4.5, String(c));
    }
    await pg.click('.ga-menu');
    await pg.waitFor(`!!document.querySelector('.ga-menupop')`, 3000);
    for (const [sel, label] of [['.ga-menuitem', 'elemento del menú'], ['.ga-menuitem[data-act=delete]', 'Eliminar álbum']]) {
      const c = await pg.eval(CONTRAST(sel));
      t(`contraste ≥ 4,5:1 · ${label} (${c})`, c !== null && c >= 4.5, String(c));
    }
    await key(pg, 'Escape', 27);
    await pg.eval(`import('/app/gallery/store.js').then(({ store }) => { store.openScope({ type: 'album', value: ${J(albumByName(pg, 'Hoja móvil').id)} }); })`);
    await pg.waitFor(`document.querySelector('.ga-scope')`, 6000);
    await waitCards(pg, 1);
    const c2 = await pg.eval(CONTRAST('.gv-scope__meta'));
    t(`contraste ≥ 4,5:1 · cantidad de la cabecera (${c2})`, c2 >= 4.5);
    await pg.click('.ga-select');
    await pg.waitFor(`!!document.querySelector('.ga-selbar')`, 4000);
    await pg.click('.gg-grid .gg-card');
    for (const [sel, label] of [['.ga-selbar__count', 'contador de la selección'], ['.ga-selbtn[data-act=move]', 'botón «Mover a…»'], ['.ga-selbtn.is-quiet', 'botón «Cancelar»']]) {
      const c = await pg.eval(CONTRAST(sel));
      t(`contraste ≥ 4,5:1 · ${label} (${c})`, c !== null && c >= 4.5, String(c));
    }
    await pg.click('.ga-selbar [data-act=remove]');
    await waitToast(pg, 'quitado');
    const ct = await pg.eval(CONTRAST('.ga-toast__text'));
    const ca = await pg.eval(CONTRAST('.ga-toast__act'));
    t(`contraste ≥ 4,5:1 · texto del aviso (${ct}) y «Deshacer» (${ca})`, ct >= 4.5 && ca >= 4.5);
    await key(pg, 'Escape', 27);
  });
} finally { await pg.close(); }

/* ═══ 4. v2, escritorio: fugas ×20 (diálogos, menú, selector y selección se abren y cierran sin dejar nada) ══════════ */
pg = await launch(v2opts({ authed: true }));
try {
  await pg.viewport(...DESKTOP);
  await run('Fugas ×20', async () => {
    await boot(pg);
    await goAlbums(pg);
    const A = pg.db.albums[0];
    const snapNodes = async () => {
      try { await pg.cdp.send('HeapProfiler.collectGarbage'); } catch { /* sin GC explícito */ }
      await pg.sleep(150);
      const m = await pg.metrics();
      return { listeners: m.JSEventListeners, nodes: m.Nodes, dom: await pg.eval('document.querySelectorAll("*").length') };
    };
    // Una ronda: n veces menú ⋯, diálogo de crear, selector de miniaturas y modo selección (cada uno abre y cierra).
    const round = async (n) => {
      for (let i = 0; i < n; i++) {
        await pg.click(`.gg-albumcell[data-album-id="${A.id}"] .ga-menu`);
        await pg.waitFor(`!!document.querySelector('.ga-menupop')`, 3000);
        await key(pg, 'Escape', 27);
      }
      for (let i = 0; i < n; i++) {
        await pg.click('.ga-new');
        await waitDlg(pg, 'gf-dialog--album');
        await key(pg, 'Escape', 27);
        await waitNoDlg(pg);
      }
      await openAlbumTile(pg, A.id);
      await waitCards(pg, 1);
      for (let i = 0; i < n; i++) {
        await pg.click('.ga-scope .ga-act:not(.ga-select)');
        await waitDlg(pg, 'gf-dialog--album-pick');
        await pg.waitFor(`document.querySelectorAll('.ga-thumb').length > 0`, 6000);
        await key(pg, 'Escape', 27);
        await waitNoDlg(pg);
      }
      for (let i = 0; i < n; i++) {
        await pg.click('.ga-select');
        await pg.waitFor(`!!document.querySelector('.ga-selbar')`, 3000);
        await pg.click('.gg-grid .gg-card');
        await pg.click('.ga-selbar [data-act=cancel]');
        await pg.waitFor(`!document.querySelector('.ga-selbar')`, 3000);
      }
      await pg.click('.ga-scope .gv-back');
      await pg.waitFor(`document.querySelector('.ga-albums .ga-new')`, 6000);
      await pg.sleep(300);
    };
    await round(3);                       // calentamiento: módulos perezosos, primeras apariciones y cachés
    const warm = await snapNodes();
    await round(20);                      // 20 × (menú + diálogo + selector + selección)
    const mid = await snapNodes();
    await round(20);                      // otras 20: si algo se acumulara por vuelta, esta segunda tanda lo mostraría igual que la primera
    const end = await snapNodes();
    const base = mid;
    info(`escuchas ${warm.listeners} → ${mid.listeners} → ${end.listeners} · DOM ${warm.dom} → ${mid.dom} → ${end.dom} · nodos ${warm.nodes} → ${mid.nodes} → ${end.nodes}`);
    t('tras 160 aperturas/cierres no queda ningún diálogo, menú, barra ni aviso en el DOM', (await count(pg, 'dialog')) === 0 && (await count(pg, '.ga-menupop, .ga-selbar, .ga-toast')) === 0 && (await count(pg, '.gg-card.is-selectable')) === 0);
    t(`escuchas de eventos estables en la 2.ª tanda de 20 (${base.listeners} → ${end.listeners})`, end.listeners - base.listeners <= 10, J({ warm, base, end }));
    t(`elementos del DOM estables en la 2.ª tanda (${base.dom} → ${end.dom})`, Math.abs(end.dom - base.dom) <= 10, J({ warm, base, end }));
    t(`nodos vivos estables tras la recolección en la 2.ª tanda (${base.nodes} → ${end.nodes})`, end.nodes - base.nodes <= 250, J({ warm, base, end }));
    t('el modo selección no deja la clase ni el listener de teclado (Esc ya no hace nada)', !(await pg.eval(`document.querySelector('.gv').classList.contains('ga-selecting')`)));
    t('sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
  });
} finally { await pg.close(); }

/* ═══ 5. v2 sin sesión ══════════════════════════════════════════════════════════════════════════════════════════ */
pg = await launch(v2opts({ authed: false }));
try {
  await pg.viewport(...DESKTOP);
  await run('Sin sesión', async () => {
    await pg.prepare({ authed: false });
    await pg.goto('/#/recuerdos');
    await waitCards(pg, 6);
    await goAlbums(pg);
    pg.clearRequests();
    await pg.click('.ga-new');
    await waitDlg(pg, 'gf-dialog--auth', 8000);
    t('sin sesión: «Nuevo álbum» abre el inicio de sesión existente (no el formulario del álbum)', !(await dlgOpen(pg, 'gf-dialog--album')));
    await key(pg, 'Escape', 27);
    await waitNoDlg(pg);
    t('sin sesión: al cancelar el inicio no se abre nada y no sale ninguna escritura', !(await dlgOpen(pg, 'gf-dialog--album')) && pg.writes().length === 0);
    const A = pg.db.albums[0];
    await pg.click(`.gg-albumcell[data-album-id="${A.id}"] .ga-menu`);
    await pg.waitFor(`!!document.querySelector('.ga-menupop')`, 3000);
    await pg.click('.ga-menuitem[data-act=delete]');
    await waitDlg(pg, 'gf-dialog--auth', 8000);
    t('sin sesión: «Eliminar álbum» también pide iniciar sesión y no borra', pg.writes().length === 0 && pg.db.albums.some((a) => a.id === A.id));
    await key(pg, 'Escape', 27);
    await waitNoDlg(pg);
    t('sin sesión: la vista de álbumes sigue siendo navegable (abrir un álbum)', await openAlbumTile(pg, A.id).then(() => true), '');
    t('sin sesión: sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
    await shot(pg, 'no-session-1440');
  });
} finally { await pg.close(); }

/* ═══ 5b. v2 sin ningún álbum y con todos los recuerdos ya en álbumes: estados vacíos ═══════════════════════════════ */
pg = await launch({ schema: 'v2', photos: makePhotos(14, { schema: 'v2', albums: false }), authed: true });
try {
  await pg.viewport(...DESKTOP);
  await run('Estados vacíos (v2)', async () => {
    await boot(pg, '#/recuerdos', 6);
    const total = pg.db.photos.length;
    await goAlbums(pg);
    t('sin álbumes: «Todavía no hay álbumes.» y «Nuevo álbum» como acción principal (sin tarjetas inventadas)', (await text(pg, '.ga-empty .gv-state__title')) === 'Todavía no hay álbumes.' && (await count(pg, '.ga-empty .zg-btn--primary')) === 1 && (await count(pg, '.gg-albumcell')) === 0, await text(pg, '.ga-albums'));
    t(`sin álbumes: sigue el enlace «Ver recuerdos sin álbum (${total})»: todos están sueltos`, (await text(pg, '.ga-unalbumed')) === `Ver recuerdos sin álbum (${total})`);
    await shot(pg, 'albums-none-1440');
    await pg.click('.ga-empty .zg-btn--primary');
    await waitDlg(pg, 'gf-dialog--album');
    await typeIn(pg, 'dialog.gf-dialog--album input.gf-input', 'El primero');
    await key(pg, 'Enter', 13, { text: '\r' });
    await pg.waitFor(`document.querySelector('.ga-scope .gv-scope__title')?.textContent === 'El primero'`, 8000);
    t('crear el primer álbum desde el estado vacío: lo crea y lo abre', !!albumByName(pg, 'El primero') && (await text(pg, '.ga-empty .gv-state__title')) === 'Este álbum aún no tiene recuerdos.');
    const id = albumByName(pg, 'El primero').id;
    const r = await call(pg, `const r = await store.movePhotos(store.getState().items.map((i) => i.id), ${J(id)}); return JSON.stringify([r.ok, r.moved]);`);
    t('todos los recuerdos pasan al álbum (un lote por cada 100)', r[0] === true && r[1] === total && pg.db.photos.every((p) => p.album_id === id), J(r));
    await waitCards(pg, 3);
    await call(pg, `store.closeScope(); store.setMode('albums'); return '1';`);
    await pg.waitFor(`document.querySelector('.ga-albums .gg-albumcell')`, 6000);
    t('con todos los recuerdos en álbumes ya no hay enlace «Ver recuerdos sin álbum»', (await count(pg, '.ga-unalbumed')) === 0);
    await call(pg, `store.setQuery({ album: store.NO_ALBUM_KEY }); return '1';`);
    await pg.waitFor(`/ya tienen álbum/.test(document.querySelector('.gv-state__title')?.textContent || '')`, 6000);
    t('filtro «Sin álbum» sin resultados: «Todos tus recuerdos ya tienen álbum.»', (await text(pg, '.gv-state__title')) === 'Todos tus recuerdos ya tienen álbum.', await text(pg, '.gv-state__title'));
    await shot(pg, 'unalbumed-none-1440');
    // prefers-reduced-motion: ni el diálogo, ni el menú, ni el aviso se animan
    await pg.prepare({ reducedMotion: true });
    await pg.goto('/#/recuerdos');
    await waitCards(pg, 3);
    await goAlbums(pg);
    await pg.click('.ga-menu');
    await pg.waitFor(`!!document.querySelector('.ga-menupop')`, 3000);
    const menuAnim = await pg.eval(`getComputedStyle(document.querySelector('.ga-menupop')).animationName`);
    await key(pg, 'Escape', 27);
    await pg.click('.ga-new');
    await waitDlg(pg, 'gf-dialog--album');
    const dlgAnim = await pg.eval(`getComputedStyle(document.querySelector('dialog.gf-dialog--album')).animationName`);
    await typeIn(pg, 'dialog.gf-dialog--album input.gf-input', 'Sin animaciones');
    await key(pg, 'Enter', 13, { text: '\r' });
    await pg.waitFor(`!!document.querySelector('.ga-toast')`, 8000);
    const toastAnim = await pg.eval(`getComputedStyle(document.querySelector('.ga-toast')).animationName`);
    t('prefers-reduced-motion: el menú, la hoja del diálogo y el aviso no se animan', menuAnim === 'none' && dlgAnim === 'none' && toastAnim === 'none', J({ menuAnim, dlgAnim, toastAnim }));
    t('sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
  });
} finally { await pg.close(); }

/* ═══ 6. Modo antiguo (sin migrar) ══════════════════════════════════════════════════════════════════════════════ */
pg = await launch({ schema: 'legacy', photos: makePhotos(54, { albums: 8 }), authed: true });
try {
  await pg.viewport(...DESKTOP);
  await run('Modo antiguo (legacy)', async () => {
    await boot(pg);
    await pg.click('#gv-tab-albums');
    await pg.waitFor(`document.querySelector('.gg-tiles--albums .gg-album')`, 12000);
    await pg.sleep(500);
    t('legacy: las tarjetas de álbum son las derivadas de siempre', (await count(pg, '.gg-tiles--albums .gg-album')) > 0);
    t('legacy: nota honesta «La administración de álbumes se activa al actualizar la base de datos.»', (await text(pg, '.ga-note--legacy')) === 'La administración de álbumes se activa al actualizar la base de datos.', await text(pg, '.ga-note--legacy'));
    t('legacy: SIN controles de administración (ni «Nuevo álbum», ni ⋯, ni «sin álbum», ni «Añadir recuerdos»): no hay botones muertos', (await count(pg, '.ga-new, .ga-menu, .ga-unalbumed, .ga-addhere, .gg-albumcell')) === 0);
    t('legacy: NO se pide la tabla albums (ni al arrancar ni al entrar en Álbumes)', pg.requests.filter((r) => r.path === '/rest/v1/albums').length === 0, J(pg.requests.filter((r) => r.path === '/rest/v1/albums').length));
    await shot(pg, 'legacy-albums-1440');
    const tile = await pg.eval(`document.querySelector('.gg-tiles--albums .gg-album').dataset.key`);
    await pg.click(`.gg-album[data-key="${tile}"]`);
    await pg.waitFor(`document.querySelector('.gv-scope')`, 6000);
    await waitCards(pg, 1);
    t('legacy: abrir un álbum muestra la cabecera de siempre (sin «Seleccionar», «Añadir recuerdos» ni ⋯)', (await count(pg, '.gv-scope__title')) === 1 && (await count(pg, '.ga-scope, .ga-select, .ga-menu--head, .ga-act')) === 0 && (await text(pg, '.gv-scope__kind')) === 'Álbum');
    await shot(pg, 'legacy-album-1440');
    t('legacy: tocar una tarjeta abre el visor (no hay modo selección)', await pg.click('.gg-grid .gg-card').then(() => pg.waitFor(`!!document.querySelector('.gw')`, 6000)).then(() => true));
    t('legacy: el visor muestra el nombre y la tarjeta del álbum como siempre', (await text(pg, '.gw__title')).length > 0 && !(await pg.eval(`${q('.gw__album')}.hidden`)));
    await key(pg, 'Escape', 27);
    await pg.waitFor(`!document.querySelector('.gw')`, 6000);
    // Filtro por álbum por NOMBRE, sin «Sin álbum»
    await pg.click('.gv-scope .gv-back');
    await pg.click('#gv-tab-all');
    await waitCards(pg, 6);
    await pg.click('[data-ctl=album]');
    await pg.waitFor(`!!document.querySelector('#gv-pop-album:not([hidden]) .gv-opt')`, 4000);
    const opts = await pg.eval(`[...document.querySelectorAll('#gv-pop-album .gv-opt')].map((o) => [o.dataset.value, o.querySelector('.gv-opt__label').textContent])`);
    t('legacy: el selector de álbum lista nombres (valor = nombre) y NO ofrece «Sin álbum»', opts.length > 1 && opts.slice(1).every(([v, l]) => v === l) && !opts.some(([v]) => v === '__sin_album__'), J(opts.slice(0, 4)));
    await pg.click(`#gv-pop-album .gv-opt[data-value="${opts[1][0]}"]`);
    await pg.waitFor(`document.querySelector('.gv-chip .gv-chip__text')?.textContent === ${J(opts[1][1])}`, 4000);
    t('legacy: el chip de filtro lleva el nombre del álbum', true);
    await pg.click('.gv-chip-clear');
    const r = await call(pg, `const a = await store.createAlbum({ name: 'No' }); const b = await store.movePhotos([1], null); const c = await store.ensureAlbums(); return JSON.stringify([a.code, b.code, c.supported, store.capabilities().independentAlbums]);`);
    t('legacy: las operaciones de álbumes responden albums_unavailable sin red', J(r) === J(['albums_unavailable', 'albums_unavailable', false, false]) && pg.writes().length === 0 && pg.requests.filter((x) => x.path === '/rest/v1/albums').length === 0, J(r));
    t('legacy: sin excepciones en consola', exceptions(pg).length === 0, J(exceptions(pg)));
    await pg.viewport(...PHONE);
    await pg.sleep(300);
    await pg.click('#gv-tab-albums');
    await pg.waitFor(`document.querySelector('.ga-note--legacy')`, 6000);
    t('legacy móvil: sin desbordamiento horizontal', await overflow(pg));
    await shot(pg, 'legacy-albums-390');
  });
} finally { await pg.close(); }

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones correctas${failed.length ? ` — ${failed.length} FALLAN` : ''}.`);
process.exit(failed.length ? 1 : 0);
