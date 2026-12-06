// Auditoría de maquetación y arranque de ZAMGE 2.0 (datos simulados). Uso:  node tests/e2e/layout.mjs
// Para cada ruta y ancho, con carga limpia (como un enlace directo): comprueba que
//   · no hay desbordamiento horizontal ni zoom forzado del visor,
//   · solo hay UNA vista visible y es la correcta,
//   · la navegación inferior queda pegada al borde inferior (móvil) o no existe (escritorio),
//   · la pestaña activa es la esperada, no hay errores de consola ni peticiones externas bloqueadas.
import { launch } from './lib/harness.mjs';

const ROUTES = [
  { hash: '', view: 'home', nav: 'home' },
  { hash: '#/recuerdos', view: 'recuerdos', nav: 'recuerdos' },
  { hash: '#/cartas', view: 'cartas', nav: 'cartas' },
  { hash: '#/mas', view: 'mas', nav: 'mas' },
  { hash: '#/lugares', view: 'lugares', nav: 'lugares' },
  { hash: '#/tiempo', view: 'tiempo', nav: 'mas' },
  { hash: '#/experiencias', view: 'experiencias', nav: 'mas' },
  { hash: '#/ajustes', view: 'ajustes', nav: 'mas' },
];
const SIZES = [[320, 640, true], [360, 780, true], [390, 844, true], [430, 932, true], [768, 1024, false], [1024, 768, false], [1280, 720, false], [1440, 900, false], [1920, 1080, false]];

const pg = await launch({ gzip: true });
const problems = [];
let checks = 0;
const check = (ok, label) => { checks += 1; if (!ok) { problems.push(label); console.log('  ✗', label); } };

try {
  for (const [w, h, mobile] of SIZES) {
    await pg.viewport(w, h, { dpr: 1, mobile });
    await pg.prepare({});
    for (const r of ROUTES) {
      const tag = `${w}px ${r.hash || '#/'}`;
      await pg.goto(`/${r.hash}`);
      await pg.waitFor(`document.querySelector('[data-view=${r.view}]') && !document.querySelector('[data-view=${r.view}]').hidden && !document.querySelector('[data-view=${r.view}] .zg-loading')`, 20000).catch(() => {});
      await pg.sleep(900);
      const s = JSON.parse(await pg.eval(`JSON.stringify((() => {
        const views = [...document.querySelectorAll('.zg-view')].filter((v) => !v.hidden).map((v) => v.dataset.view);
        const nav = document.querySelector('.zg-nav-bottom');
        const nr = nav.getBoundingClientRect();
        const cur = [...document.querySelectorAll('.zg-nav-bottom [aria-current], .zg-nav-top [aria-current]')].map((a) => a.dataset.nav);
        const vv = window.visualViewport;
        return { views, scrollW: document.documentElement.scrollWidth, innerW: innerWidth, vvW: vv.width, navDisplay: getComputedStyle(nav).display, navBottom: nr.bottom, innerH: innerHeight, cur, hashNow: location.hash,
          bodyOverflow: getComputedStyle(document.body).overflowY, htmlScrollsY: document.scrollingElement === document.documentElement };
      })())`));
      check(s.views.length === 1 && s.views[0] === r.view, `${tag}: vistas visibles = [${s.views}] (esperada ${r.view})`);
      check(s.scrollW <= s.innerW && s.innerW === s.vvW, `${tag}: desbordamiento horizontal (scrollWidth ${s.scrollW}, ancho ${s.innerW}, visor ${s.vvW})`);
      if (mobile || w < 1024) check(s.navDisplay !== 'none' && Math.abs(s.navBottom - s.innerH) < 1.5, `${tag}: navegación inferior mal anclada (bottom ${s.navBottom} vs ${s.innerH})`);
      else check(s.navDisplay === 'none', `${tag}: la navegación inferior debe ocultarse en escritorio`);
      check(s.cur.length > 0 && s.cur.every((c) => c === r.nav), `${tag}: pestaña activa = [${s.cur}] (esperada ${r.nav})`);
      // La cabecera sticky debe seguir pegada al borde superior después de desplazarse (cuerpo con la altura del contenido).
      const stick = JSON.parse(await pg.eval(`(async () => { const room = document.documentElement.scrollHeight - innerHeight; if (room < 120) return JSON.stringify({ skip: true }); window.scrollTo(0, Math.min(innerHeight + 300, room)); await new Promise((r) => setTimeout(r, 200)); const top = document.querySelector('.zg-header').getBoundingClientRect().top; window.scrollTo(0, 0); return JSON.stringify({ top }); })()`));
      check(stick.skip || Math.abs(stick.top) < 1, `${tag}: la cabecera no queda pegada arriba al hacer scroll (top ${stick.top})`);
      check(s.bodyOverflow === 'visible' && s.htmlScrollsY, `${tag}: el scroll principal debe ser el del documento (body ${s.bodyOverflow})`);
      const errors = pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text));
      check(errors.length === 0, `${tag}: errores de consola → ${errors.map((e) => e.text).join(' | ').slice(0, 220)}`);
      check(!pg.external.some((x) => x.action === 'BLOCKED'), `${tag}: petición externa bloqueada → ${pg.external.filter((x) => x.action === 'BLOCKED').map((x) => x.host).join(',')}`);
    }
    console.log(`${w}px: hecho`);
  }
} finally { await pg.close(); }

console.log(`\n${checks} comprobaciones, ${problems.length} problema(s).`);
process.exit(problems.length ? 1 : 0);
