// Pruebas de «Nuestro pequeño mundo» (Más) y «Nuestro tiempo juntos» (/tiempo) con el arnés simulado (datos y red simulados).
// Uso:  bash tools/chrome-lock.sh node tests/e2e/world.mjs        (WORLD_SHOTS=0 omite las capturas; WORLD_PART=structure|nav|states|widths|network|time|timers|measure (o varias separadas por comas) ejecuta solo esas partes)
// Cubre: estructura y textos, Bento (tamaños distintos, sin solapes ni huecos), navegación Más → cada tarjeta/acción con PUNTERO REAL (ratón en escritorio,
// toque en móvil, comprobando con elementFromPoint que nada tapa la tarjeta) y TECLADO, atrás vuelve a Más, estados con/sin sesión, permiso de avisos y
// animaciones, 320…1920 px sin desbordes y con objetivos ≥ 44 px, ninguna petición a mapas/Leaflet, Inicio sin nada de «world», el detalle del tiempo
// (igualdad con Inicio, reloj en vivo, próximos aniversarios, fotos solo con vínculo real) y CERO temporizadores al salir o con la pestaña oculta.
import fs from 'node:fs';
import path from 'node:path';
import { launch, REPO, makePhotos, outDir } from './lib/harness.mjs';

const OUT = outDir('world');
fs.mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.WORLD_SHOTS !== '0';
const PART = process.env.WORLD_PART || 'all';
const want = (name) => PART === 'all' || PART.split(',').includes(name);

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + detail}`); };
const run = async (name, fn) => { if (!want(name)) return; console.log(`\n── ${name}`); try { await fn(); } catch (e) { t(name, false, (e.stack || e.message).split('\n').slice(0, 3).join(' | ')); } };

const NOW = '2026-12-03T15:30:00-05:00';   // jueves; el contador marca 10 meses y varios días
const MOBILE = [390, 844, { dpr: 1, mobile: true }];
const DESKTOP = [1440, 900, { dpr: 1 }];
const SIZES = [[320, 640, true], [360, 780, true], [390, 844, true], [430, 932, true], [768, 1024, false], [1024, 768, false], [1440, 900, false], [1920, 1080, false]];

const hash = (pg) => pg.eval('location.hash');
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const waitView = (pg, v) => pg.waitFor(`(() => { const e = document.querySelector('.zg-view[data-view=${v}]'); return e && !e.hidden && !e.querySelector(':scope > .zg-loading'); })()`, 20000);
const waitHash = (pg, h) => pg.waitFor(`location.hash === ${JSON.stringify(h)}`, 8000);
const text = (pg, sel) => pg.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; })()`);
const json = async (pg, expr) => JSON.parse(await pg.eval(`JSON.stringify(${expr})`));
const open = async (pg, route, view) => { await pg.goto(`/${route}`); await waitView(pg, view); await pg.sleep(350); };

/** Cuenta los temporizadores vivos (intervalos y disparos pendientes) para comprobar que nada queda corriendo fuera de la vista. */
const TIMERS = `(() => {
  const iv = new Set(); const to = new Map(); const si = window.setInterval, ci = window.clearInterval, st = window.setTimeout, ct = window.clearTimeout;
  window.setInterval = (f, ms, ...a) => { const id = si(f, ms, ...a); iv.add(id); return id; };
  window.clearInterval = (id) => { iv.delete(id); return ci(id); };
  window.setTimeout = (f, ms, ...a) => { let id; id = st((...x) => { to.delete(id); if (typeof f === 'function') f(...x); }, ms, ...a); to.set(id, ms); return id; };
  window.clearTimeout = (id) => { to.delete(id); return ct(id); };
  window.__timers = () => ({ intervals: iv.size, timeouts: to.size });
})();`;

/** Punto de referencia de un elemento (centro, tras llevarlo a la vista) y comprobación de que ESE enlace recibe el puntero en el centro y las esquinas. */
const center = (pg, sel) => pg.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`);
const hitsItself = (pg, sel) => pg.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect();
  return [[.5, .5], [.1, .15], [.9, .15], [.1, .85], [.9, .85]].every(([fx, fy]) => { const el = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy); return !!el && el.closest('a') === e; }); })()`);
async function tap(pg, sel) {
  const c = await center(pg, sel);
  await pg.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c.x, y: c.y }] });
  await pg.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await pg.sleep(300);
}

const TARGETS = [
  { sel: '.wd-card--places', href: '#/lugares', view: 'lugares', label: 'Nuestros lugares' },
  { sel: '.wd-card--time', href: '#/tiempo', view: 'tiempo', label: 'Nuestro tiempo juntos' },
  { sel: '.wd-card--books', href: '#/cuadernos', overlay: true, label: 'Nuestros cuadernos' },
  { sel: '.wd-card--gifts', href: '#/experiencias', view: 'experiencias', label: 'Experiencias especiales' },
  { sel: '.wd-row[href="#/rincon"]', href: '#/rincon', view: 'rincon', label: 'Mi pequeño rincón' },
  { sel: '.wd-row[href="#/notificaciones"]', href: '#/notificaciones', overlay: true, label: 'Notificaciones' },
  { sel: '.wd-row[href="#/cuenta"]', href: '#/cuenta', overlay: true, label: 'Cuenta' },
  { sel: '.wd-row[href="#/ajustes"]', href: '#/ajustes', view: 'ajustes', label: 'Configuración' },
];

/** Entra por una tarjeta con `how` (ratón, toque o teclado), comprueba la ruta y vuelve atrás: debe volver a Más. */
async function navigateAndBack(pg, tg, how) {
  const tag = `${how}: ${tg.label}`;
  if (how !== 'teclado') t(`${tag}: el puntero recibe el enlace en el centro y en las cuatro esquinas (nada lo tapa)`, await hitsItself(pg, tg.sel));
  if (how === 'ratón') await pg.click(tg.sel);
  else if (how === 'toque') await tap(pg, tg.sel);
  else {
    await pg.eval(`document.querySelector(${JSON.stringify(tg.sel)}).focus()`);
    await pg.press('Enter', { code: 'Enter', vk: 13, text: '\r' });
  }
  await pg.waitFor(`location.hash === ${JSON.stringify(tg.href)}`, 8000).catch(() => {});
  t(`${tag}: llega a ${tg.href}`, (await hash(pg)) === tg.href, await hash(pg));
  if (tg.view) {
    await waitView(pg, tg.view).catch(() => {});
    t(`${tag}: la vista ${tg.view} queda visible`, await pg.eval(`!!document.querySelector('.zg-view[data-view=${tg.view}]') && !document.querySelector('.zg-view[data-view=${tg.view}]').hidden`));
  } else {
    await pg.sleep(1400);   // el modal se carga bajo demanda
    t(`${tag}: la ruta superpuesta deja a Más como vista de fondo`, await pg.eval("!document.querySelector('.zg-view[data-view=mas]').hidden"));
  }
  await pg.eval('history.back()');
  await pg.waitFor("location.hash === '#/mas'", 8000).catch(() => {});
  await waitView(pg, 'mas').catch(() => {});
  await pg.sleep(250);
  t(`${tag}: atrás vuelve a Más`, (await hash(pg)) === '#/mas' && (await pg.eval("!document.querySelector('.zg-view[data-view=mas]').hidden && !document.querySelector('#zg-main').hasAttribute('inert')")), await hash(pg));
}

const pg = await launch({ gzip: true });
try {
  /* ── 1. Estructura, textos y Bento ───────────────────────────────────────────────────────── */
  await run('structure', async () => {
    await pg.viewport(...DESKTOP);
    await pg.prepare({ now: NOW });
    await open(pg, '#/mas', 'mas');
    t('título «Nuestro pequeño mundo.» con «mundo» en morado e itálica (Playfair)', await pg.eval(`(() => { const h1 = document.querySelector('.zg-view[data-view=mas] h1'); const em = h1 && h1.querySelector('em'); if (!em) return false; const c = getComputedStyle(em); const f = getComputedStyle(h1).fontFamily;
      return h1.textContent.trim() === 'Nuestro pequeño mundo.' && em.textContent === 'mundo' && c.fontStyle === 'italic' && c.color === 'rgb(121, 69, 184)' && /Playfair/.test(f) && document.querySelectorAll('.zg-view[data-view=mas] h1').length === 1; })()`));
    t('subtítulo «Todo lo que hemos construido juntos, en un mismo lugar.»', (await text(pg, '.wd-sub')) === 'Todo lo que hemos construido juntos, en un mismo lugar.');
    const cards = await json(pg, `[...document.querySelectorAll('.wd-card')].map((a) => ({ cls: a.className, href: a.getAttribute('href'), h2: a.querySelector('h2')?.textContent.trim(), action: a.querySelector('.wd-action')?.textContent.trim(), txt: a.textContent.replace(/\\s+/g, ' ').trim() }))`);
    t('cuatro tarjetas con su ruta y su acción (en orden de lectura: lugares, tiempo, cuadernos, experiencias)', JSON.stringify(cards.map((c) => [c.href, c.action])) === JSON.stringify([['#/lugares', 'Explorar nuestro mapa'], ['#/tiempo', 'Abrir nuestro tiempo'], ['#/cuadernos', 'Abrir nuestros diarios'], ['#/experiencias', 'Ver experiencias']]), JSON.stringify(cards.map((c) => [c.href, c.action])));
    const by = (re) => cards.find((c) => re.test(c.cls));
    t('Lugares: «Cada lugar guarda un pedacito de nosotros» → Explorar nuestro mapa → /lugares', /Cada lugar guarda un pedacito de nosotros/.test(by(/places/).txt) && by(/places/).action === 'Explorar nuestro mapa' && by(/places/).href === '#/lugares');
    t('Cuadernos: General, Geral y Zamir → Abrir nuestros diarios → /cuadernos', /General/.test(by(/books/).txt) && /Geral/.test(by(/books/).txt) && /Zamir/.test(by(/books/).txt) && by(/books/).action === 'Abrir nuestros diarios' && by(/books/).href === '#/cuadernos');
    t('Tiempo: contador real, «Desde el 11 de enero de 2026», acción → /tiempo', /\d+ (año|años|mes|meses|día|días)/.test(by(/time/).txt) && /Desde el 11 de enero de 2026/.test(by(/time/).txt) && by(/time/).href === '#/tiempo');
    t('Experiencias: regalos, cumpleaños, aniversarios y experiencias guardadas, SIN fechas ni sorpresas concretas', /regalos/i.test(by(/gifts/).txt) && /cumpleaños/.test(by(/gifts/).txt) && /aniversarios/.test(by(/gifts/).txt) && /experiencias guardadas/.test(by(/gifts/).txt) && !/\d/.test(by(/gifts/).txt) && by(/gifts/).href === '#/experiencias', by(/gifts/).txt);
    const space = await json(pg, `[...document.querySelectorAll('.wd-space .wd-row')].map((a) => [a.getAttribute('href'), a.querySelector('.wd-row__title').textContent.trim()])`);
    t('«Tu espacio»: Mi pequeño rincón, Notificaciones, Cuenta y Configuración con sus rutas', JSON.stringify(space) === JSON.stringify([['#/rincon', 'Mi pequeño rincón'], ['#/notificaciones', 'Notificaciones'], ['#/cuenta', 'Cuenta'], ['#/ajustes', 'Configuración']]) && (await text(pg, '.wd-space__title')) === 'Tu espacio', JSON.stringify(space));
    t('el mapa de «Nuestros lugares» es un dibujo SVG (sin Leaflet ni teselas ni imágenes de mapa)', await pg.eval(`(() => { const m = document.querySelector('.wd-places__map'); return !!m.querySelector('svg') && !m.querySelector('img, canvas, iframe') && !document.querySelector('.leaflet-container, link[href*="leaflet"], script[src*="leaflet"]'); })()`));
    t('las ilustraciones son decorativas (aria-hidden) y cada tarjeta tiene nombre accesible', await pg.eval(`[...document.querySelectorAll('.wd-card svg.wd-art')].every((s) => s.getAttribute('aria-hidden') === 'true') && [...document.querySelectorAll('.wd-card')].every((a) => a.textContent.trim().length > 10)`));

    // Bento a 1440: tamaños DISTINTOS con jerarquía, sin solapes ni huecos, centrado y alineado con la cabecera
    const b = await json(pg, `(() => { const r = (s) => { const e = document.querySelector(s).getBoundingClientRect(); return { l: e.left, r: e.right, t: e.top + scrollY, b: e.bottom + scrollY, w: e.width, h: e.height }; };
      return { places: r('.wd-card--places'), time: r('.wd-card--time'), books: r('.wd-card--books'), gifts: r('.wd-card--gifts'), space: r('.wd-space__list'), bar: (() => { const x = document.querySelector('.zg-header__bar'); const c = getComputedStyle(x); const e = x.getBoundingClientRect(); return { l: e.left + parseFloat(c.paddingLeft), r: e.right - parseFloat(c.paddingRight) }; })(), vw: innerWidth, rows: [...document.querySelectorAll('.wd-row')].map((e) => e.getBoundingClientRect().height) }; })()`);
    const sizes = new Set([b.places, b.time, b.books, b.gifts].map((c) => `${Math.round(c.w / 10)}x${Math.round(c.h / 10)}`));
    t('Bento 1440: al menos 3 tamaños distintos y jerarquía (lugares es la más alta; tiempo la más ancha de las pequeñas)', sizes.size >= 3 && b.places.h > b.books.h * 1.5 && b.time.w > b.books.w * 1.5, `${[...sizes]}`);
    t('Bento 1440: sin huecos — filas alineadas (arriba y abajo) y separación uniforme', Math.abs(b.places.t - b.time.t) < 1 && Math.abs(b.places.b - b.books.b) < 1 && Math.abs(b.books.b - b.gifts.b) < 1 && Math.abs(b.time.b + (b.books.t - b.time.b) - b.books.t) < 1 && (b.books.t - b.time.b) < 30 && (b.time.l - b.places.r) < 30 && Math.abs((b.time.l - b.places.r) - (b.books.t - b.time.b)) < 3, JSON.stringify(b));
    t('Bento 1440: ocupa todo el ancho útil, igual que la cabecera (no es una columna estrecha)', Math.abs(b.places.l - b.bar.l) < 1.5 && Math.abs(b.time.r - b.bar.r) < 1.5 && b.time.r - b.places.l > 1300, JSON.stringify([b.places.l, b.time.r, b.bar]));
    t('«Tu espacio» es claramente más pequeño: filas de 56–90 px frente a tarjetas de 250+ px', b.rows.every((h) => h >= 56 && h <= 90) && b.books.h > 250 && b.time.h >= 240, JSON.stringify(b.rows));
    if (SHOTS) await pg.shot(path.join(OUT, 'mas-1440-viewport.png'));

    // El texto de la acción en cada tarjeta es legible: contraste mínimo sobre su fondo (tarjeta morada incluida)
    const weak = await json(pg, `(() => {
      const lum = (c) => { const k = /^color\\(/.test(c) ? 255 : 1; const [r, g, b] = c.match(/[\\d.]+/g).slice(0, 3).map((v) => { v = Number(v) * k / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const bgOf = (e) => { for (let n = e; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (c && !/rgba\\(0, 0, 0, 0\\)|transparent/.test(c)) return c; } return 'rgb(255,255,255)'; };
      return [...document.querySelectorAll('.wd-card .wd-card__text, .wd-card .wd-action, .wd-card .wd-time__since, .wd-card .wd-time__next, .wd-row__sub')].map((e) => ({ s: e.className.slice(0, 28), fg: getComputedStyle(e).color, bg: bgOf(e), r: Math.round(ratio(getComputedStyle(e).color, bgOf(e)) * 100) / 100 })).filter((x) => x.r < 4.5); })()`);
    t('contraste: acción y texto sobre la tarjeta morada ≥ 4,5:1 y sobre las demás ≥ 4,5:1', weak.length === 0, JSON.stringify(weak));
  });

  /* ── 2. Navegación: puntero real (ratón y toque) y teclado ───────────────────────────────── */
  await run('nav', async () => {
    for (const [label, size, how] of [['escritorio', DESKTOP, 'ratón'], ['móvil', MOBILE, 'toque']]) {
      await pg.viewport(size[0], size[1], size[2]);
      await pg.prepare({ now: NOW });
      await open(pg, '#/mas', 'mas');
      console.log(`  (${label}: ${how})`);
      for (const tg of TARGETS) await navigateAndBack(pg, tg, how);
    }
    // Teclado (escritorio): orden de Tab y Enter, con anillo de foco visible
    await pg.viewport(...DESKTOP);
    await pg.prepare({ now: NOW });
    await open(pg, '#/mas', 'mas');
    await pg.eval(`document.querySelector('.wd-card--places').focus()`);
    const order = [];
    for (let i = 0; i < 8; i++) { order.push(await pg.eval("(document.activeElement.getAttribute('href') || '')")); await pg.press('Tab', { code: 'Tab', vk: 9 }); }
    t('Tab recorre las ocho entradas en orden visual: lugares, tiempo, cuadernos, experiencias, rincón, notificaciones, cuenta, configuración', JSON.stringify(order) === JSON.stringify(['#/lugares', '#/tiempo', '#/cuadernos', '#/experiencias', '#/rincon', '#/notificaciones', '#/cuenta', '#/ajustes']), JSON.stringify(order));
    t('el foco por teclado se ve (anillo de 2 px) en las tarjetas y en las filas', await pg.eval(`(() => { const ring = (e) => { e.focus(); const c = getComputedStyle(e); return c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 2; }; return ['.wd-card--places', '.wd-card--time', '.wd-card--books', '.wd-card--gifts', '.wd-row[href="#/cuenta"]'].every((s) => ring(document.querySelector(s))); })()`));
    await pg.viewport(...MOBILE);
    await pg.prepare({ now: NOW });
    await open(pg, '#/mas', 'mas');
    for (const tg of TARGETS.filter((x) => x.view || /cuenta/.test(x.href))) await navigateAndBack(pg, tg, 'teclado');
  });

  /* ── 3. Estados: con y sin sesión, permiso de avisos, animaciones ───────────────────────── */
  await run('states', async () => {
    await pg.viewport(...DESKTOP);
    const acct = () => json(pg, `(() => ({ sub: document.querySelector('.wd-row[href="#/cuenta"] .wd-row__sub').textContent, signed: document.querySelector('.wd-row[href="#/cuenta"] .wd-row__icon').dataset.signed, notif: document.querySelector('.wd-row[href="#/notificaciones"] .wd-row__sub').textContent, cfg: document.querySelector('.wd-row[href="#/ajustes"] .wd-row__sub').textContent }))()`);
    await pg.prepare({ now: NOW, authed: false });
    await open(pg, '#/mas', 'mas');
    let s = await acct();
    t('sin sesión: «Iniciar o cerrar sesión» y sin punto de sesión', s.sub === 'Iniciar o cerrar sesión' && s.signed === 'false', JSON.stringify(s));
    t('sin sesión: la tarjeta de lugares y las demás siguen ahí (Más no depende de la sesión)', (await pg.eval("document.querySelectorAll('.wd-card').length")) === 4);
    await pg.seedSession();
    await pg.eval("window.dispatchEvent(new CustomEvent('zg:overlay-closed'))");
    s = await acct();
    t('al cerrar Cuenta con sesión iniciada, el estado se actualiza sin recargar', s.sub === 'Sesión iniciada en este dispositivo' && s.signed === 'true', JSON.stringify(s));
    t('el punto de sesión es visible (morado, 12 px, junto al icono)', await pg.eval(`(() => { const c = getComputedStyle(document.querySelector('.wd-row[href="#/cuenta"] .wd-row__icon'), '::after'); return c.content !== 'none' && c.width === '12px' && c.backgroundColor === 'rgb(121, 69, 184)'; })()`));
    await pg.prepare({ now: NOW, authed: true });
    await open(pg, '#/mas', 'mas');
    s = await acct();
    t('con sesión desde la carga: «Sesión iniciada en este dispositivo»', s.signed === 'true' && /Sesión iniciada/.test(s.sub), JSON.stringify(s));

    await pg.prepare({ now: NOW, authed: false, script: `Object.defineProperty(window.Notification, 'permission', { get: () => 'granted', configurable: true });` });
    await open(pg, '#/mas', 'mas');
    t('permiso de avisos concedido → «Permitidas en este dispositivo»', (await acct()).notif === 'Permitidas en este dispositivo');
    await pg.prepare({ now: NOW, authed: false, script: `Object.defineProperty(window.Notification, 'permission', { get: () => 'denied', configurable: true });` });
    await open(pg, '#/mas', 'mas');
    t('permiso de avisos bloqueado → «Bloqueadas en este navegador»', (await acct()).notif === 'Bloqueadas en este navegador');
    await pg.prepare({ now: NOW, authed: false, script: `Object.defineProperty(window.Notification, 'permission', { get: () => 'default', configurable: true });` });
    await open(pg, '#/mas', 'mas');
    t('sin decidir → «Mensajitos diarios y hora de llegada»', (await acct()).notif === 'Mensajitos diarios y hora de llegada');
    await pg.prepare({ now: NOW, authed: false, storage: { 'zamge-motion': 'reduce' } });
    await open(pg, '#/mas', 'mas');
    t('animaciones reducidas se reflejan en Configuración', (await acct()).cfg === 'Animaciones reducidas');
    await pg.eval("localStorage.removeItem('zamge-motion')");
    await pg.prepare({ now: NOW, authed: false });
    await open(pg, '#/mas', 'mas');
    t('animaciones por defecto → «Animaciones y más»', (await acct()).cfg === 'Animaciones y más');

    // Configuración conserva su interruptor (la vista no es de este módulo, pero debe seguir funcionando con el nuevo Más)
    await pg.eval("location.hash = '#/ajustes'"); await waitView(pg, 'ajustes'); await pg.sleep(300);
    await pg.click('.zg-row--switch');
    t('Configuración: el interruptor «Reducir animaciones» sigue funcionando', await pg.eval("document.documentElement.dataset.motion === 'reduce' && document.querySelector('#pref-motion').checked"));
    await pg.eval("location.hash = '#/mas'"); await waitView(pg, 'mas'); await pg.sleep(300);
    t('y Más lo refleja al volver (animaciones reducidas)', (await acct()).cfg === 'Animaciones reducidas');
    await pg.eval("localStorage.removeItem('zamge-motion')");

    // Movimiento reducido: ninguna animación propia en el Bento
    await pg.prepare({ now: NOW, reducedMotion: true });
    await open(pg, '#/mas', 'mas');
    t('con prefers-reduced-motion no hay animaciones ni transiciones apreciables en el Bento', await pg.eval(`[...document.querySelectorAll('.wd-card, .wd-action__chip, .wd-row')].every((e) => { const c = getComputedStyle(e); return (c.animationName === 'none') && parseFloat(c.transitionDuration) < 0.01; })`));
  });

  /* ── 4. Anchos 320…1920: sin desbordes, objetivos ≥ 44 px, sin recortes ni huecos grandes ─── */
  await run('widths', async () => {
    const photos = makePhotos(8, { seed: 5 });
    photos[0].date = '2026-02-11'; photos[1].date = '2026-03-11';    // dos recuerdos en fechas especiales (para ver la sección de fotos)
    const wide = await launch({ gzip: true, photos });
    try {
      for (const [w, h, mobile] of SIZES) {
        await wide.viewport(w, h, { dpr: 1, mobile });
        await wide.prepare({ now: NOW });
        for (const [route, view] of [['#/mas', 'mas'], ['#/tiempo', 'tiempo']]) {
          await open(wide, route, view);
          if (view === 'tiempo') await wide.sleep(900);   // fotos
          const tag = `${w}px ${route}`;
          const m = await json(wide, `(() => {
            const root = document.querySelector('.zg-view[data-view=${view}]'); const vw = innerWidth;
            const rc = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top + scrollY, b: r.bottom + scrollY, w: r.width, h: r.height }; };
            const targets = [...root.querySelectorAll('a[href], button')].map((e) => ({ s: (e.className || e.tagName).toString().slice(0, 40), ...rc(e) }));
            const clipped = []; const outside = [];
            for (const e of root.querySelectorAll('h1, h2, p, strong, small, b, i, .wd-action, .wd-row__title, .wd-row__sub, .wt-ev__when, .wt-tile__l')) {
              const box = e.closest('.wd-card, .wd-row, .wt-hero, .wt-ev, .wt-photo, .wt-tile, .wd-head, .wt-head, .wd-space'); if (!box) continue;
              const r = e.getBoundingClientRect(); const br = box.getBoundingClientRect();
              if (r.width && (r.left < br.left - 0.5 || r.right > br.right + 0.5 || r.bottom > br.bottom + 0.5 || r.top < br.top - 0.5)) outside.push((e.className || e.tagName) + ' ' + e.textContent.slice(0, 20));
              if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && getComputedStyle(e).overflow !== 'visible') clipped.push((e.className || e.tagName) + ' ' + e.textContent.slice(0, 20));
            }
            const cards = [...root.querySelectorAll('.wd-card')].map(rc);
            const overlap = []; for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) { const a = cards[i], b = cards[j]; if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) overlap.push([i, j]); }
            const slack = [...root.querySelectorAll('.wd-card')].map((c) => { const r = c.getBoundingClientRect(); const leaves = [...c.querySelectorAll('svg.wd-art, .wd-card__eyebrow, h2, p, .wd-action')].map((k) => k.getBoundingClientRect()).filter((k) => k.height); const top = Math.min(...leaves.map((k) => k.top)); const bottom = Math.max(...leaves.map((k) => k.bottom)); return { s: c.className.slice(0, 30), above: Math.round(top - r.top), below: Math.round(r.bottom - bottom) }; });
            const heights = [...root.querySelectorAll('.wd-row')].map((e) => e.getBoundingClientRect().height);
            return { sw: document.documentElement.scrollWidth, vw, targets, clipped, outside, overlap, slack, heights, cards, overflowRight: [...root.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > vw + 0.5; }).map((e) => (e.className && e.className.baseVal === undefined ? e.className : e.tagName).toString().slice(0, 30)).slice(0, 5) }; })()`);
          t(`${tag}: sin desbordamiento horizontal`, m.sw <= m.vw && m.overflowRight.length === 0, `scrollWidth ${m.sw} / ${m.vw} ${m.overflowRight}`);
          t(`${tag}: todos los enlaces y botones miden ≥ 44 px (alto y ancho)`, m.targets.every((x) => x.h >= 43.5 && x.w >= 43.5), JSON.stringify(m.targets.filter((x) => x.h < 43.5 || x.w < 43.5)));
          t(`${tag}: ningún texto sale de su tarjeta ni queda recortado`, m.outside.length === 0 && m.clipped.length === 0, JSON.stringify([m.outside, m.clipped]));
          if (view === 'mas') {
            t(`${tag}: las tarjetas no se solapan`, m.overlap.length === 0, JSON.stringify(m.overlap));
            const biggest = Math.max(...m.slack.flatMap((s) => [s.above, s.below]));
            t(`${tag}: sin grandes superficies vacías dentro de las tarjetas (holgura ≤ 64 px)`, biggest <= 64, JSON.stringify(m.slack));
            if (w >= 360 && w < 1200) {
              const [time, places, books, gifts] = ['time', 'places', 'books', 'gifts'].map((k) => m.cards.find((_, i) => i === ['places', 'time', 'books', 'gifts'].indexOf(k)));
              t(`${tag}: móvil/tableta — tarjetas anchas y verticales de dimensiones distintas (no siete botones iguales)`, time.w > books.w * 1.6 && Math.abs(time.h - books.h) > 20 && Math.abs(books.w - gifts.w) < 1.5, JSON.stringify([time, places, books, gifts].map((c) => [Math.round(c.w), Math.round(c.h)])));
            }
            t(`${tag}: «Tu espacio» son cuatro filas de 56–110 px`, m.heights.length === 4 && m.heights.every((x) => x >= 56 && x <= 110), JSON.stringify(m.heights));
          }
          if (SHOTS) await wide.shot(path.join(OUT, `${view === 'mas' ? 'mas' : 'tiempo'}-${w}.png`), { full: true });
        }
      }
    } finally { await wide.close(); }
  });

  /* ── 5. Red: nada de mapas ni Leaflet en Más; Inicio no carga «world» ──────────────────── */
  await run('network', async () => {
    await pg.viewport(...DESKTOP);
    await pg.prepare({ now: NOW });
    pg.clearTiles();   // el registro de teselas NO se vacía al navegar: antes, otras partes visitaron «Lugares»
    await open(pg, '#/mas', 'mas');
    await pg.sleep(1500);
    const urls = pg.network().list.map((r) => r.url);
    t('Más no hace peticiones a Leaflet, teselas ni geocodificación', !urls.some((u) => /leaflet|unpkg|tile\.openstreetmap|nominatim/i.test(u)) && pg.tiles().length === 0 && pg.leafletRequests().length === 0 && !pg.external.some((x) => /tile|nominatim|unpkg/.test(x.host)), JSON.stringify(pg.external.slice(0, 4)));
    t('Más no consulta Supabase (es navegación pura) y no hay peticiones bloqueadas', !pg.external.some((x) => /supabase/.test(x.host)) && !pg.external.some((x) => x.action === 'BLOCKED'), JSON.stringify(pg.external.slice(0, 4)));
    const own = urls.filter((u) => /\/app\/world\/|world\.css/.test(u));
    t('Más pide su propio módulo y su hoja una sola vez', own.filter((u) => /world\.css/.test(u)).length === 1 && own.some((u) => /world\/index\.js/.test(u)), JSON.stringify(own));
    console.log(`  Más (carga en frío): ${pg.network().requests} peticiones, ${Math.round(pg.network().bytes / 1024)} KB`);
    t('sin errores de consola en Más', pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text)).length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
    await open(pg, '', 'home');
    await pg.sleep(1800);
    const home = pg.network().list.map((r) => r.url);
    t('Inicio no carga nada de «world» (ni módulos ni la hoja de estilos)', !home.some((u) => /\/app\/world\/|world\.css/.test(u)) && !(await pg.eval("!!document.querySelector('link[href*=\"world.css\"]')")), JSON.stringify(home.filter((u) => /world/.test(u))));
    await pg.eval("location.hash = '#/mas'"); await waitView(pg, 'mas'); await pg.sleep(400);
    await pg.eval("history.back()"); await waitView(pg, 'home'); await pg.sleep(300);
    t('Inicio sigue sin leaflet tras visitar Más', pg.leafletRequests().length === 0 && pg.tiles().length === 0);
  });

  /* ── 6. Nuestro tiempo juntos ────────────────────────────────────────────────────────────── */
  await run('time', async () => {
    await pg.viewport(...DESKTOP);
    // Igualdad con Inicio para varias fechas de referencia
    for (const now of [NOW, '2027-01-11T23:11:00-05:00', '2026-02-12T00:00:00-05:00', '2028-03-05T01:02:03-05:00']) {
      await pg.prepare({ now });
      await open(pg, '', 'home'); await pg.sleep(500);
      const home = norm(await text(pg, '#home-time-sub'));
      await open(pg, '#/mas', 'mas');
      const card = norm(await text(pg, '.wd-card--time .wd-time__value'));
      await open(pg, '#/tiempo', 'tiempo');
      const big = norm(await text(pg, '.wt-big'));
      t(`IGUALDAD (${now}): Inicio «${home}» = tarjeta de Más «${card}» = detalle «${big}»`, !!home && home === card && home === big, `${home} | ${card} | ${big}`);
    }

    await pg.prepare({ now: NOW });
    await open(pg, '#/tiempo', 'tiempo');
    t('título editorial «Nuestro tiempo juntos» con «tiempo» en morado e itálica y «Desde el 11 de enero de 2026.»', await pg.eval(`(() => { const h1 = document.querySelector('.zg-view[data-view=tiempo] h1'); const em = h1.querySelector('em'); return h1.textContent === 'Nuestro tiempo juntos' && getComputedStyle(em).fontStyle === 'italic' && getComputedStyle(em).color === 'rgb(121, 69, 184)'; })()`) && (await text(pg, '.wt-sub')) === 'Desde el 11 de enero de 2026.');
    t('titular original conservado: «Somos noviecitos hace 10 meses»', (await text(pg, '.wt-headline')) === 'Somos noviecitos hace 10 meses');
    t('tiempo total en grande con Playfair (≥ 48 px en escritorio)', await pg.eval(`(() => { const b = document.querySelector('.wt-big .wd-n b'); const c = getComputedStyle(b); return /Playfair/.test(c.fontFamily) && parseFloat(c.fontSize) >= 48; })()`));
    const tiles = () => json(pg, `[...document.querySelectorAll('.wt-tile__v')].map((e) => e.textContent)`);
    const a = await tiles();
    await pg.sleep(1300);
    const b = await tiles();
    t('horas, minutos y segundos: tres celdas de dos cifras que avanzan en vivo', a.length === 3 && a.every((v) => /^\d\d$/.test(v)) && a[2] !== b[2], JSON.stringify([a, b]));
    t('totales: «En total: N días · N horas» coherente (325 días y 7.8xx horas a 3-dic-2026 15:30)', /^En total: 325 días · 7[. ]?8\d\d horas$/.test(await text(pg, '.wt-totals')), await text(pg, '.wt-totals'));
    const ev = await json(pg, `[...document.querySelectorAll('.wt-ev')].map((e) => ({ cls: e.className, d: e.querySelector('.wt-ev__date').textContent, s: e.querySelector('strong').textContent, small: e.querySelector('small').textContent, w: e.querySelector('.wt-ev__when').textContent }))`);
    t('próximos aniversarios: 11 meses (11 dic, en 8 días), primer aniversario (11 ene 2027) y 13 meses', ev.length === 3 && ev[0].s === 'Nuestros 11 meses' && /^11dic/.test(ev[0].d) && ev[0].w === 'En 8 días' && /11 de diciembre de 2026/.test(ev[0].small) && ev[1].s === 'Nuestro primer aniversario' && /annual/.test(ev[1].cls) && /11ene/.test(ev[1].d) && ev[2].s === 'Nuestros 13 meses', JSON.stringify(ev));
    t('la tarjeta de Más resume el próximo: «Próximo: nuestros 11 meses · en 8 días»', await (async () => { await pg.eval("location.hash = '#/mas'"); await waitView(pg, 'mas'); return (await text(pg, '.wd-time__next')) === 'Próximo: nuestros 11 meses · en 8 días'; })());
    const plain = makePhotos(5, { seed: 3 });
    plain.forEach((p, i) => { p.date = ['2026-03-05', '2026-04-20', '2026-05-30', '', '2026-12-25'][i]; });   // ninguna cae en un día 11 (mesversario)
    const none = await launch({ gzip: true, photos: plain });
    try {
      await none.viewport(...DESKTOP); await none.prepare({ now: NOW });
      await open(none, '#/tiempo', 'tiempo'); await none.sleep(1200);
      t('sin fotos en fechas especiales, la sección de fotos NO aparece (no se inventa ninguna)', await none.eval("document.querySelector('#wt-photos-title').closest('section').hidden === true && document.querySelectorAll('.wt-photo').length === 0"));
    } finally { await none.close(); }

    // Hoy es un mesversario / fin de mes
    await pg.prepare({ now: '2026-12-11T10:00:00-05:00' });
    await open(pg, '#/tiempo', 'tiempo');
    t('el día del mesversario: «Hoy» y marca destacada', (await pg.eval("document.querySelector('.wt-ev--today .wt-ev__when')?.textContent")) === 'Hoy');
    await open(pg, '#/mas', 'mas');
    t('y la tarjeta de Más dice «Hoy: nuestros 11 meses»', (await text(pg, '.wd-time__next')) === 'Hoy: nuestros 11 meses');

    // Fotos con vínculo real
    const photos = makePhotos(6, { seed: 9 });
    photos.forEach((p, i) => { p.date = ['2026-02-11', '2026-03-11', '2026-02-12', '2026-05-05', '2026-12-11', ''][i]; });
    const withPhotos = await launch({ gzip: true, photos });
    try {
      await withPhotos.viewport(...DESKTOP);
      await withPhotos.prepare({ now: NOW });
      await open(withPhotos, '#/tiempo', 'tiempo');
      await withPhotos.waitFor("document.querySelectorAll('.wt-photo').length > 0", 8000).catch(() => {});
      const ph = await json(withPhotos, `[...document.querySelectorAll('.wt-photo')].map((a) => [a.getAttribute('href'), a.querySelector('strong').textContent, !!a.querySelector('img')])`);
      t('fotos tomadas en nuestras fechas especiales: solo las dos reales (11-feb y 11-mar), la futura y las demás no', ph.length === 2 && ph.every((x) => /^#\/recuerdos\?photo=\d+$/.test(x[0]) && x[2]) && new Set(ph.map((x) => x[1])).size === 2, JSON.stringify(ph));
      await withPhotos.click('.wt-photo');
      await withPhotos.waitFor("location.hash.startsWith('#/recuerdos')", 8000).catch(() => {});
      t('tocar una foto abre ese recuerdo en Recuerdos', (await hash(withPhotos)).startsWith('#/recuerdos'), await hash(withPhotos));
    } finally { await withPhotos.close(); }
    // Sin red hacia Supabase: la sección no aparece y no hay error visible
    const offline = await launch({ gzip: true });
    try {
      await offline.viewport(...DESKTOP); await offline.prepare({ now: NOW });
      offline.setOffline(true);
      await open(offline, '#/tiempo', 'tiempo'); await offline.sleep(900);
      t('sin red: la sección de fotos sigue oculta, el contador funciona y no hay errores de consola', await offline.eval("document.querySelector('#wt-photos-title').closest('section').hidden === true && document.querySelectorAll('.wt-tile__v').length === 3") && offline.consoleLog.filter((c) => !/Failed to load resource|photos|ERR_/.test(c.text)).length === 0, JSON.stringify(offline.consoleLog.slice(0, 3)));
    } finally { await offline.close(); }

    // Volver a Más desde el detalle
    await pg.prepare({ now: NOW });
    await open(pg, '#/mas', 'mas');
    await pg.click('.wd-card--time'); await waitView(pg, 'tiempo');
    await pg.click('.wt-back'); await waitHash(pg, '#/mas'); await waitView(pg, 'mas');
    t('la flecha de regreso del detalle vuelve a Más', (await hash(pg)) === '#/mas');
    if (SHOTS) {
      await pg.viewport(...DESKTOP); await pg.prepare({ now: NOW }); await open(pg, '#/tiempo', 'tiempo'); await pg.sleep(300);
      await pg.shot(path.join(OUT, 'tiempo-1440-viewport.png'));
    }
  });

  /* ── 7. Temporizadores: ninguno fuera de la vista ni con la pestaña oculta ────────────────── */
  await run('timers', async () => {
    await pg.viewport(...MOBILE);
    await pg.prepare({ now: NOW, script: TIMERS });
    await open(pg, '#/ajustes', 'ajustes'); await pg.sleep(1200);
    const base = await json(pg, 'window.__timers()');
    await open(pg, '#/mas', 'mas'); await pg.sleep(900);
    const mas = await json(pg, 'window.__timers()');
    const dbgMas = await pg.eval("import('/app/world/index.js').then((m) => m.default.debugState())");
    t('Más no usa ningún setInterval (un único disparo hasta el próximo cambio del contador)', mas.intervals === 0 && dbgMas.pending === true, JSON.stringify([mas, dbgMas]));
    await pg.eval("location.hash = '#/tiempo'"); await waitView(pg, 'tiempo'); await pg.sleep(1200);
    const dbgT = await pg.eval("import('/app/world/time.js').then((m) => m.default.debugState())");
    const dbgM2 = await pg.eval("import('/app/world/index.js').then((m) => m.default.debugState())");
    t('en Tiempo corre el segundero (1 temporizador) y el de Más ya se detuvo', dbgT.pending === true && dbgM2.pending === false, JSON.stringify([dbgT, dbgM2]));
    // Pestaña oculta: el segundero se detiene (no cambia el DOM) y al volver continúa
    const vis = (hidden) => pg.eval(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${hidden} }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    await vis(true); await pg.sleep(150);
    const hid = await pg.eval("import('/app/world/time.js').then((m) => m.default.debugState())");
    const s1 = await text(pg, '.zg-view[data-view=tiempo] .wt-clock'); await pg.sleep(1700); const s2 = await text(pg, '.zg-view[data-view=tiempo] .wt-clock');
    t('con la pestaña oculta el segundero se detiene (sin temporizador y el DOM no cambia)', hid.pending === false && s1 === s2, JSON.stringify([hid, s1, s2]));
    await vis(false); await pg.sleep(1700);
    const s3 = await text(pg, '.zg-view[data-view=tiempo] .wt-clock');
    t('al volver a la pestaña el segundero retoma y repinta', s3 !== s2 && (await pg.eval("import('/app/world/time.js').then((m) => m.default.debugState().pending)")) === true, `${s2} → ${s3}`);
    // Al salir de la vista: 0 temporizadores de este módulo y el DOM oculto no cambia
    await pg.eval("location.hash = '#/ajustes'"); await waitView(pg, 'ajustes'); await pg.sleep(300);   // un último disparo pudo caer justo antes de ocultarse
    const before = await text(pg, '.zg-view[data-view=tiempo] .wt-clock');
    await pg.sleep(1800);
    const after = await text(pg, '.zg-view[data-view=tiempo] .wt-clock');
    const out = await json(pg, 'window.__timers()');
    const dbgOut = await pg.eval("Promise.all([import('/app/world/time.js'), import('/app/world/index.js')]).then(([a, b]) => [a.default.debugState().pending, b.default.debugState().pending])");
    t('al salir de Tiempo y de Más: ninguno de sus temporizadores sigue armado y el reloj oculto no avanza', dbgOut[0] === false && dbgOut[1] === false && before === after, JSON.stringify([dbgOut, before, after]));
    t('y el total de temporizadores vuelve al de una vista sin reloj (0 intervalos; mismos disparos pendientes que en Configuración)', out.intervals === 0 && out.timeouts <= base.timeouts + 1, JSON.stringify([base, out]));
    // Con la pestaña oculta desde antes de abrir Más: no arma nada
    await vis(true);
    await pg.eval("location.hash = '#/mas'"); await waitView(pg, 'mas'); await pg.sleep(500);
    t('abrir Más con la pestaña oculta no arma el temporizador', (await pg.eval("import('/app/world/index.js').then((m) => m.default.debugState().pending)")) === false);
    await vis(false); await pg.sleep(300);
    t('y lo arma al volver a mostrarse', (await pg.eval("import('/app/world/index.js').then((m) => m.default.debugState().pending)")) === true);
  });

  /* ── 8. Medición dirigida: abrir y cerrar Más y Tiempo ×10 ────────────────────────────────── */
  await run('measure', async () => {
    await pg.viewport(...DESKTOP);
    await pg.prepare({ now: NOW, script: TIMERS });
    await open(pg, '#/ajustes', 'ajustes'); await pg.sleep(600);
    const nodes = () => pg.eval('document.getElementsByTagName("*").length');
    const heap = async () => { await pg.cdp.send('HeapProfiler.collectGarbage').catch(() => {}); return (await pg.metrics()).JSHeapUsedSize; };
    // calentamiento: primera apertura (descarga los módulos y la hoja)
    const reqBefore = pg.network().requests;
    await pg.eval("location.hash = '#/mas'"); await waitView(pg, 'mas'); await pg.sleep(300);
    await pg.eval("location.hash = '#/tiempo'"); await waitView(pg, 'tiempo'); await pg.sleep(900);
    await pg.eval("location.hash = '#/ajustes'"); await waitView(pg, 'ajustes'); await pg.sleep(300);
    const reqWarm = pg.network().requests;
    const n0 = await nodes(); const h0 = await heap(); const tm0 = await json(pg, 'window.__timers()');
    for (let i = 0; i < 10; i++) {
      await pg.eval("location.hash = '#/mas'"); await waitView(pg, 'mas'); await pg.sleep(120);
      await pg.eval("location.hash = '#/tiempo'"); await waitView(pg, 'tiempo'); await pg.sleep(250);
      await pg.eval("location.hash = '#/ajustes'"); await waitView(pg, 'ajustes'); await pg.sleep(120);
    }
    const n1 = await nodes(); const h1 = await heap(); const tm1 = await json(pg, 'window.__timers()');
    const reqAfter = pg.network().requests;
    console.log(`  MEDICIÓN ×10: peticiones tras el calentamiento ${reqWarm - reqBefore} (primera apertura) → ${reqAfter - reqWarm} en 10 ciclos; nodos ${n0} → ${n1}; memoria JS ${(h0 / 1048576).toFixed(2)} → ${(h1 / 1048576).toFixed(2)} MB; temporizadores ${JSON.stringify(tm0)} → ${JSON.stringify(tm1)}`);
    console.log(`  nodos propios: Más ${await pg.eval("document.querySelector('.zg-view[data-view=mas]').getElementsByTagName('*').length")}, Tiempo ${await pg.eval("document.querySelector('.zg-view[data-view=tiempo]').getElementsByTagName('*').length")}`);
    t('10 ciclos de abrir/cerrar Más y Tiempo: 0 peticiones nuevas', reqAfter - reqWarm === 0, `${reqAfter - reqWarm}`);
    t('10 ciclos: los nodos del documento no crecen (Más y Tiempo se montan una sola vez)', n1 - n0 <= 2, `${n0} → ${n1}`);
    t('10 ciclos: ni temporizadores ni intervalos nuevos', tm1.intervals === tm0.intervals && tm1.timeouts <= tm0.timeouts + 1, JSON.stringify([tm0, tm1]));
    t('10 ciclos: la memoria JS no deriva (< 1,5 MB)', h1 - h0 < 1.5 * 1048576, `${((h1 - h0) / 1048576).toFixed(2)} MB`);
  });
} finally { await pg.close(); }

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones superadas`);
if (failed.length) { console.log('Fallos:\n - ' + failed.map((f) => f.name).join('\n - ')); process.exitCode = 1; }
