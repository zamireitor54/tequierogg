// Fechas con puntero REAL y restauración de posición (hallazgos del QA independiente de la Misión 03.1):
//  · «Explorar mes» recibe clics y toques reales (antes el cuerpo del mes cubría la cabecera y solo funcionaba .click() programático);
//  · «Volver a Fechas» regresa al punto donde se estaba (Fechas monta por tandas: la página aún es corta al volver).
// Uso: node tests/e2e/gallery-dates-pointer.mjs   (todo simulado: arnés de tests/e2e/lib)
import { launch, makePhotos, makeProfiles } from './lib/harness.mjs';

const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 300)}`); };
const pad = (n) => String(n).padStart(2, '0');
const RATIOS = [1.5, 0.75, 1, 0.6667, 1.7778, 0.5625, 1.3333, 0.8];

// 2026: nov 1, jul 2, jun 4, may 1, abr 1, feb 40 · 2025: dic 6, oct 3, sep 5, ago 2, jun 1
const PLAN = [[2026, 11, 1], [2026, 7, 2], [2026, 6, 4], [2026, 5, 1], [2026, 4, 1], [2026, 2, 40], [2025, 12, 6], [2025, 10, 3], [2025, 9, 5], [2025, 8, 2], [2025, 6, 1]];
const total = PLAN.reduce((s, p) => s + p[2], 0);
const photos = makePhotos(total, { ratios: RATIOS, ext: 'png', albums: 6, noDate: 0 });
let k = 0;
for (const [y, m, n] of PLAN) for (let i = 0; i < n; i += 1, k += 1) photos[k].date = `${y}-${pad(m)}-${pad(1 + ((i * 3) % 27))}`;

const pg = await launch({ photos, profiles: makeProfiles() });
const state = () => pg.eval(`JSON.stringify({ viewer: !!document.querySelector('.gw[open], dialog.gw'), scope: document.querySelector('.gv-scope__title')?.textContent || null, back: !!document.querySelector('.gv-back') })`).then(JSON.parse);
const target = (label, what) => pg.eval(`(() => {
  const m = [...document.querySelectorAll('section.gd-month')].find((x) => x.getAttribute('aria-label').startsWith(${JSON.stringify(label)}));
  if (!m) return null;
  window.scrollTo({ top: m.getBoundingClientRect().top + scrollY - 160, behavior: 'instant' });
  const el = ${what === 'go' ? `m.querySelector('.gd-month__go')` : `m.querySelector('.gd-more')`};
  if (!el) return null;
  const r = el.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2;
  const top = document.elementFromPoint(x, y);
  return { x, y, hit: !!top && (top === el || el.contains(top)) };
})()`);
const mouse = async (x, y) => {
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
};
const touch = async (x, y) => {
  await pg.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await pg.sleep(60);
  await pg.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};

try {
  await pg.prepare({ session: { 'zamge-intro-seen': '1' } });
  for (const [w, h, mobile] of [[390, 844, true], [1440, 900, false]]) {
    await pg.viewport(w, h, { dpr: 1, mobile });
    await pg.goto('/#/recuerdos');
    await pg.waitFor(`document.querySelector('#gv-tab-dates')`, 25000); await pg.sleep(600);
    await pg.click('#gv-tab-dates');
    await pg.waitFor(`document.querySelectorAll('section.gd-month').length >= 6`, 25000); await pg.sleep(1500);
    const pointer = mobile ? touch : mouse;

    for (const [label, what] of [['Febrero de 2026', 'go'], ['Noviembre de 2026', 'go'], ['Febrero de 2026', 'more']]) {
      const p = await target(label, what);
      if (!p) { t(`[${w}] ${label}: existe el control «${what}»`, false); continue; }
      t(`[${w}] ${label}: el punto central de «${what}» pertenece a ese control (no lo tapa otro elemento)`, p.hit, JSON.stringify(p));
      await pointer(p.x, p.y); await pg.sleep(1000);
      const st = await state();
      t(`[${w}] ${label}: «${what}» abre el mes con ${mobile ? 'un toque' : 'un clic'} real`, st.back && !!st.scope, JSON.stringify(st));
      if (st.back) { await pg.click('.gv-back'); await pg.sleep(1200); }
    }

    // «Volver a Fechas» restaura la posición (Septiembre de 2025, bien abajo)
    await pg.eval(`[...document.querySelectorAll('section.gd-month')].find((x) => x.getAttribute('aria-label').startsWith('Septiembre de 2025')).scrollIntoView({ block: 'start' })`);
    await pg.sleep(800);
    const y0 = await pg.eval('scrollY');
    await pg.eval(`[...document.querySelectorAll('section.gd-month')].find((x) => x.getAttribute('aria-label').startsWith('Septiembre de 2025')).querySelector('.gd-month__go').click()`);
    await pg.sleep(1200);
    const yIn = await pg.eval('scrollY');
    await pg.click('.gv-back'); await pg.sleep(2500);
    const yBack = await pg.eval('scrollY');
    t(`[${w}] «Volver a Fechas» deja la página donde estaba (${y0} → dentro ${yIn} → ${yBack})`, y0 > 300 && Math.abs(yBack - y0) <= 150, `${y0} → ${yBack}`);
  }
  t('consola limpia', pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text)).length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
} finally { await pg.close(); }
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} comprobaciones correctas`);
process.exit(ok === results.length ? 0 : 1);
