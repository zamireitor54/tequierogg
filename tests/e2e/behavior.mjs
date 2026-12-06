// Pruebas de comportamiento de ZAMGE 2.0 (datos simulados, red aislada). Uso:  node tests/e2e/behavior.mjs
// Cubre: navegación completa, atrás/adelante, recarga, enlaces de notificación, estado honesto de las cartas, sin auto-scroll,
// modales (inert, foco, teclado, historial), contador, huevos de pascua, movimiento reducido, miniaturas con plan B,
// estado vacío sin sesión, sin botones flotantes, accesibilidad básica y trabajo en reposo (temporizadores).
import { launch } from './lib/harness.mjs';

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + detail}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };

const MOBILE = [390, 844, { dpr: 1, mobile: true }];
const DESKTOP = [1440, 900, { dpr: 1 }];
const hash = (pg) => pg.eval('location.hash');
const visibleViews = (pg) => pg.eval("[...document.querySelectorAll('.zg-view')].filter(v => !v.hidden).map(v => v.dataset.view).join(',')");
const waitView = (pg, v) => pg.waitFor(`(() => { const e = document.querySelector('[data-view=${v}]'); return e && !e.hidden && !e.querySelector(':scope > .zg-loading'); })()`, 20000);

let pg = await launch({ gzip: true });
try {
  /* ── 1. Navegación con la barra inferior (móvil) y la superior (escritorio) ─────────────── */
  await run('nav', async () => {
    for (const [label, size, sel] of [['móvil', MOBILE, '.zg-nav-bottom'], ['escritorio', DESKTOP, '.zg-nav-top']]) {
      await pg.viewport(size[0], size[1], size[2]);
      await pg.prepare({});
      await pg.goto('/');
      for (const [nav, view, h] of [['recuerdos', 'recuerdos', '#/recuerdos'], ['lugares', 'lugares', '#/lugares'], ['cartas', 'cartas', '#/cartas'], ['mas', 'mas', '#/mas'], ['home', 'home', '#/']]) {
        await pg.click(`${sel} [data-nav=${nav}]`);
        await waitView(pg, view);
        const [hh, vv] = [await hash(pg), await visibleViews(pg)];
        t(`${label}: tocar «${nav}» → ${h}, una sola vista`, (hh === h || (h === '#/' && (hh === '#/' || hh === ''))) && vv === view, `hash=${hh} vistas=${vv}`);
      }
    }
  });

  /* ── 2. Atrás / adelante / recarga ───────────────────────────────────────────────────────── */
  await run('historial', async () => {
    await pg.viewport(...MOBILE.slice(0, 2), MOBILE[2]);
    await pg.prepare({});
    await pg.goto('/');
    for (const n of ['recuerdos', 'lugares', 'cartas']) { await pg.click(`.zg-nav-bottom [data-nav=${n}]`); await waitView(pg, n); }
    await pg.eval('history.back()'); await pg.sleep(500); await waitView(pg, 'lugares');
    t('atrás vuelve a Lugares', (await hash(pg)) === '#/lugares' && (await visibleViews(pg)) === 'lugares', await hash(pg));
    await pg.eval('history.back()'); await pg.sleep(500); await waitView(pg, 'recuerdos');
    t('atrás vuelve a Recuerdos', (await hash(pg)) === '#/recuerdos' && (await visibleViews(pg)) === 'recuerdos');
    await pg.eval('history.forward()'); await pg.sleep(500); await waitView(pg, 'lugares');
    t('adelante vuelve a Lugares', (await hash(pg)) === '#/lugares' && (await visibleViews(pg)) === 'lugares');
    await pg.reload(); await waitView(pg, 'lugares');
    t('recargar en #/lugares conserva la vista y oculta Inicio', (await hash(pg)) === '#/lugares' && (await visibleViews(pg)) === 'lugares', await visibleViews(pg));
    await pg.goto('/#/ruta-que-no-existe'); await waitView(pg, 'home');
    t('ruta desconocida cae en Inicio', (await visibleViews(pg)) === 'home');
  });

  /* ── 3. Cartas: sin auto-scroll, estado de archivo honesto, enlace de notificación ───────── */
  await run('cartas', async () => {
    await pg.prepare({});
    await pg.goto('/#/cartas'); await waitView(pg, 'cartas'); await pg.waitFor("document.querySelector('[data-view=cartas] .lt-home')", 15000); await pg.sleep(1200);
    t('Cartas: la carga normal NO desplaza la página', (await pg.eval('window.scrollY')) === 0, `scrollY=${await pg.eval('window.scrollY')}`);
    t('Cartas (hoy, tras el 16-nov-2026): la portada muestra el primer capítulo y la biblioteca, no una carta 365 «nueva»', await pg.eval("/Nuestro primer capítulo/.test(document.querySelector('[data-view=cartas] .lt-chapter')?.textContent || '') && document.querySelectorAll('[data-view=cartas] .lt-coll[data-collection]').length === 5 && !document.querySelector('[data-view=cartas] #unlock-all')"));

    await pg.goto('/?calendarDay=130&openCalendar=1'); await waitView(pg, 'cartas'); await pg.waitFor("document.querySelector('[data-view=cartas] .lt-cal')", 15000); await pg.sleep(1200);
    t('enlace de notificación → #/cartas y limpia la URL', (await hash(pg)).startsWith('#/cartas') && !(await pg.eval('location.search')), `${await hash(pg)} ${await pg.eval('location.search')}`);
    const sel = await pg.eval("document.querySelector('[data-view=cartas] .lt-day.is-selected')?.dataset.date || ''");
    t('el día 130 (Día 131) corresponde al 27/03/2026 y queda seleccionado en el calendario', sel === '2026-03-27', sel);
    const dayText = await pg.eval("document.querySelector('[data-view=cartas] .lt-panel')?.textContent.replace(/\\s+/g, ' ').trim().length || 0");
    t('enlace de notificación abre el día pedido (mensaje visible en el panel)', dayText > 40, `len=${dayText}`);
    const month = await pg.eval("document.querySelector('[data-view=cartas] .lt-cal__title')?.textContent || ''");
    t('enlace de notificación abre el calendario en el mes de ese día', month === 'Marzo 2026', month);
    t('enlace de notificación no desplaza la página por su cuenta', (await pg.eval('window.scrollY')) === 0, `scrollY=${await pg.eval('window.scrollY')}`);
  });

  /* ── 3b. Carrera: salir de una ruta overlay mientras aún carga no deja el modal abierto sobre otra ruta ── */
  await run('carrera overlay', async () => {
    await pg.prepare({});
    await pg.goto('/'); await pg.sleep(800);
    await pg.eval("location.hash = '#/cuenta'; setTimeout(() => { location.hash = '#/lugares'; }, 30);");
    await pg.sleep(4500);
    const s = JSON.parse(await pg.eval(`JSON.stringify({ modalOpen: !!document.querySelector('dialog.gf-dialog--auth[open]'), inert: document.querySelector('#zg-main')?.hasAttribute('inert'), views: [...document.querySelectorAll('.zg-view')].filter((v) => !v.hidden).map((v) => v.dataset.view).join(','), hash: location.hash })`));
    t('al cambiar de ruta mientras cargaba el modal de cuenta, no queda abierto ni deja el fondo inerte', !s.modalOpen && !s.inert && s.views === 'lugares', JSON.stringify(s));
  });

  /* ── 4. Inicio: estado de las cartas según la fecha, hero, fuentes, flotantes, accesibilidad ─ */
  await run('inicio', async () => {
    await pg.prepare({ now: '2026-03-01T12:00:00-05:00' });
    await pg.goto('/'); await pg.sleep(900);
    await pg.waitFor("document.querySelector('#home-msg:not([data-state=loading])')", 15000);
    t('Inicio (durante el capítulo): el mensaje del día es el del primer capítulo (Día 105)', (await pg.eval("document.querySelector('#home-msg').dataset.state")) === 'letter' && (await pg.eval("document.querySelector('#home-msg-title').textContent")) === 'Día 105', await pg.eval("document.querySelector('#home-msg-title').textContent"));
    await pg.prepare({});
    await pg.goto('/'); await pg.sleep(900);
    await pg.waitFor("document.querySelector('#home-msg:not([data-state=loading])')", 15000);
    t('Inicio (archivo): un recuerdo para leer hoy, nunca presentado como escrito hoy', (await pg.eval("document.querySelector('#home-msg').dataset.state")) === 'memory' && /recuerdo para leer hoy/i.test(await pg.eval("document.querySelector('#home-msg-chip').textContent")));
    const s = JSON.parse(await pg.eval(`JSON.stringify((() => {
      const h1 = document.querySelector('.home-title'); const cs = getComputedStyle(h1); const fills = getComputedStyle(h1).webkitTextFillColor;
      const fixed = [...document.querySelectorAll('body *')].filter((e) => { const c = getComputedStyle(e); return c.position === 'fixed' && !e.classList.contains('zg-skip') && c.display !== 'none' && c.visibility !== 'hidden' && e.getBoundingClientRect().width > 0; }).map((e) => e.className || e.tagName);
      const h1s = document.querySelectorAll('h1').length;
      const imgsNoAlt = [...document.querySelectorAll('img')].filter((i) => !i.hasAttribute('alt')).length;
      const unnamed = [...document.querySelectorAll('a, button')].filter((e) => !(e.textContent.trim() || e.getAttribute('aria-label'))).length;
      const meta = document.querySelector('meta[name=viewport]')?.content || '';
      return { color: cs.color, fills, opacity: cs.opacity, fixed, h1s, imgsNoAlt, unnamed, meta, playfair: document.fonts.check('600 20px "Playfair Display"'), poppins: document.fonts.check('400 16px Poppins'), lang: document.documentElement.lang,
        skip: !!document.querySelector('.zg-skip'), main: !!document.querySelector('main#zg-main'), custom: getComputedStyle(document.body).cursor };
    })())`));
    t('el título de Inicio es visible (color sólido, sin texto transparente)', s.opacity === '1' && !/rgba\(0, 0, 0, 0\)|transparent/.test(s.color) && !/rgba\(0, 0, 0, 0\)/.test(s.fills), JSON.stringify(s));
    t('no hay botones flotantes: solo la barra inferior es fixed', s.fixed.length === 1 && /zg-nav-bottom/.test(s.fixed[0]), s.fixed.join(' | '));
    t('un solo <h1>, imágenes con alt, enlaces con nombre', s.h1s === 1 && s.imgsNoAlt === 0 && s.unnamed === 0, JSON.stringify({ h1s: s.h1s, imgsNoAlt: s.imgsNoAlt, unnamed: s.unnamed }));
    t('el zoom del usuario no está bloqueado', !/user-scalable\s*=\s*(no|0)|maximum-scale/i.test(s.meta), s.meta);
    t('idioma es, enlace «Saltar al contenido» y <main>', s.lang === 'es' && s.skip && s.main, JSON.stringify({ lang: s.lang, skip: s.skip, main: s.main }));
    t('no hay cursor personalizado', s.custom === 'auto' || s.custom === 'default', s.custom);
  });

  /* ── 5. Hojas (<dialog>) y modales antiguos: foco, teclado, historial, inert ─────────────── */
  await run('hojas', async () => {
    await pg.prepare({});
    await pg.goto('/'); await pg.sleep(600);
    await pg.click('.home-recuerdo');
    await pg.waitFor("document.querySelector('dialog.zg-sheet[open]')");
    t('«Un recuerdo contigo» abre una hoja nativa', true);
    t('la hoja tiene título accesible', await pg.eval("!!document.querySelector('dialog.zg-sheet[open] [id], dialog.zg-sheet[open][aria-labelledby]')"));
    await pg.press('Escape', { code: 'Escape', vk: 27 });
    await pg.sleep(400);
    t('Esc cierra la hoja y devuelve el foco al botón que la abrió', (await pg.eval("!document.querySelector('dialog.zg-sheet[open]')")) && (await pg.eval("document.activeElement?.hasAttribute('data-memory') || false")), await pg.eval('document.activeElement?.outerHTML?.slice(0,80)'));
    t('la hoja cerrada no deja basura en el historial (sigue en Inicio)', ['', '#/'].includes(await hash(pg)), await hash(pg));
  });

  await run('modal cuenta', async () => {
    await pg.goto('/#/cuenta');
    await pg.waitFor("document.querySelector('dialog.gf-dialog--auth[open]')", 20000); await pg.sleep(500);
    t('el diálogo de cuenta es modal nativo (el resto de la página queda inerte) y el foco está dentro', await pg.eval("(() => { const d = document.querySelector('dialog.gf-dialog--auth'); return d.matches(':modal') && d.contains(document.activeElement); })()"));
    t('con el diálogo abierto el scroll de la página está bloqueado', await pg.eval("getComputedStyle(document.documentElement).overflow === 'hidden' || getComputedStyle(document.documentElement).overflowY === 'hidden'"));
    t('el diálogo queda en la capa superior, por encima de la cabecera y la navegación', await pg.eval("(() => { const d = document.querySelector('dialog.gf-dialog--auth'); const r = d.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!top && d.contains(top); })()"));
    await pg.click('dialog.gf-dialog--auth .gf-close');
    await pg.waitFor("!document.querySelector('dialog.gf-dialog--auth')", 6000);
    await pg.sleep(500);
    t('al cerrar el diálogo la ruta sale de #/cuenta y la página vuelve a ser interactiva', (await hash(pg)) !== '#/cuenta' && !(await pg.eval("document.querySelector('#zg-main').hasAttribute('inert')")) && (await pg.eval("getComputedStyle(document.documentElement).overflow !== 'hidden'")), await hash(pg));
  });

  /* ── 6. Contador: sin trabajo oculto ─────────────────────────────────────────────────────── */
  await run('contador', async () => {
    await pg.prepare({});
    await pg.goto('/'); await pg.sleep(800);
    const summary = await pg.eval("document.querySelector('#home-time-sub').textContent");
    t('el resumen del contador en Inicio tiene formato "N meses y N días"', /\d+ (mes|meses)( y \d+ (día|días))?|\d+ (día|días)/.test(summary), summary);
    await pg.goto('/#/tiempo'); await waitView(pg, 'tiempo'); await pg.sleep(300);
    const a = await pg.eval("document.querySelector('[data-view=tiempo]').innerText");
    await pg.sleep(1300);
    const b = await pg.eval("document.querySelector('[data-view=tiempo]').innerText");
    t('el contador detallado avanza (segundos) mientras la vista está abierta', a !== b, 'sin cambios en 1,3 s');
  });

  /* ── 7. Trabajo en reposo: temporizadores activos ───────────────────────────────────────── */
  await run('reposo', async () => {
    await pg.viewport(...MOBILE.slice(0, 2), MOBILE[2]);
    await pg.prepare({});
    await pg.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const A = new Set(); const si = window.setInterval, ci = window.clearInterval; window.setInterval = (f, ms, ...a) => { const id = si(f, ms, ...a); A.add(id); return id; }; window.clearInterval = (id) => { A.delete(id); return ci(id); }; window.__intervals = () => [...A].length; })();` });
    await pg.goto('/'); await pg.sleep(3000);
    const home = await pg.eval('window.__intervals()');
    t('Inicio en reposo: como máximo 1 temporizador (reloj del resumen, 1/min)', home <= 1, `activos=${home}`);
    await pg.eval("location.hash = '#/mas'"); await pg.sleep(1200);
    const mas = await pg.eval('window.__intervals()');
    t('en «Más» no queda ningún temporizador activo', mas === 0, `activos=${mas}`);
  });

  /* ── 8. Movimiento reducido ──────────────────────────────────────────────────────────────── */
  await run('movimiento reducido', async () => {
    await pg.prepare({ reducedMotion: true });
    await pg.goto('/#/mas'); await pg.sleep(900);
    const anim = await pg.eval("getComputedStyle(document.querySelector('[data-view=mas]')).animationName");
    t('con prefers-reduced-motion no hay animación de entrada', anim === 'none' || anim === '', anim);
  });

  /* ── 9. Huevo de pascua (Konami) ─────────────────────────────────────────────────────────── */
  await run('konami', async () => {
    await pg.prepare({});
    await pg.goto('/'); await pg.sleep(800); // el módulo se descarga con la primera tecla (las teclas intermedias se encolan)
    for (const [k, code, vk] of [['ArrowUp', 'ArrowUp', 38], ['ArrowUp', 'ArrowUp', 38], ['ArrowDown', 'ArrowDown', 40], ['ArrowDown', 'ArrowDown', 40], ['ArrowLeft', 'ArrowLeft', 37], ['ArrowRight', 'ArrowRight', 39], ['ArrowLeft', 'ArrowLeft', 37], ['ArrowRight', 'ArrowRight', 39], ['b', 'KeyB', 66], ['a', 'KeyA', 65]]) await pg.press(k, { code, vk });
    await pg.sleep(400);
    t('código Konami lanza la lluvia de corazones', await pg.eval("[...document.body.children].some((e) => e.getAttribute('aria-hidden') === 'true' && getComputedStyle(e).position === 'fixed' && e.children.length > 0)"));
  });
} finally { await pg.close(); }

/* Inicio (composición, mensaje del día, calendario, cuadernos, accesos y rendimiento): tests/e2e/home.mjs.
   «Momentos que guardamos» (recuerdos en Inicio) ya no existe. Las miniaturas con plan B se prueban en la galería (gallery*.mjs). */

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} comprobaciones, ${failed.length} fallo(s).`);
process.exit(failed.length ? 1 : 0);
