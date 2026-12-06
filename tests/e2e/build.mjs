// La copia publicable COMPILADA (tools/build-site.mjs + tools/bundle-site.mjs), probada como la vería el navegador: datos y red simulados.
// Comprueba el presupuesto de Inicio, que cada sección carga sus trozos, que nada pide módulos sueltos y que los textos de siempre salen iguales.
// Uso: node tests/e2e/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { launch, makePhotos, makeProfiles, outDir, REPO } from './lib/harness.mjs';
import { buildSite } from '../../tools/build-site.mjs';
import { bundleSite } from '../../tools/bundle-site.mjs';

const OUT = outDir('build');
const site = path.join(OUT, 'sitio');
const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 400)}`); };

buildSite({ out: site });
const built = await bundleSite(site);
const same = (rel) => fs.readFileSync(path.join(REPO, ...rel.split('/'))).equals(fs.readFileSync(path.join(site, ...rel.split('/'))));
const historic = fs.readdirSync(path.join(REPO, 'content', 'historico')).map((n) => `content/historico/${n}`);
t('los textos de siempre se publican byte a byte', historic.length >= 3 && historic.every(same), historic.filter((f) => !same(f)).join());
t('env.js queda aparte y sin compilar (la vista previa y las pruebas ponen el suyo)', same('app/env.js') && fs.readFileSync(path.join(site, ...built.entry.split('/')), 'utf8').includes('"../env.js"'));
t('sin avisos del compilador', !built.warnings.length, built.warnings.join(' · '));

const pg = await launch({ root: site, gzip: true, photos: makePhotos(24, {}), profiles: makeProfiles(), authed: true });
const ev = (s) => pg.eval(s);
const loose = () => pg.network().list.filter((r) => r.url.startsWith(pg.origin) && /\/app\/(?!bundle\/|env\.js|design-system\/)[^?]*\.js/.test(r.url)).map((r) => r.url.replace(pg.origin, ''));
const errors = () => pg.consoleLog.filter((c) => (c.kind === 'exception' || c.kind === 'error') && !/Failed to load resource/.test(c.text));
const view = (v) => pg.waitFor(`(() => { const e = document.querySelector('[data-view=${v}]'); return !!e && !e.hidden && !e.querySelector(':scope > .zg-loading'); })()`, 20000);
const page = async (name, url, ready) => {
  await pg.goto(url);
  let ok = true;
  try { await pg.waitFor(ready, 20000); } catch { ok = false; }
  await pg.sleep(700);
  t(name, ok && !errors().length && !loose().length, JSON.stringify({ ok, errores: errors().slice(0, 2), sueltos: loose().slice(0, 4) }));
  await pg.shot(`${OUT}/${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}.png`);
};

try {
  await pg.viewport(390, 844, { dpr: 1, mobile: true });
  await pg.prepare({ session: { 'zamge-intro-seen': '1' } });
  await pg.goto('/');
  await pg.waitFor("document.getElementById('home-msg')?.dataset.state !== 'loading' && !!document.querySelector('#home-cal-grid .home-cal__day')", 20000);
  await pg.sleep(1500);
  const asked = pg.network().list.filter((r) => !r.url.startsWith('data:'));        // las imágenes escritas en el CSS no son peticiones
  t(`Inicio: menos de 35 peticiones al abrir, con sesión (${asked.length})`, asked.length < 35, asked.map((r) => r.url.replace(pg.origin, '').slice(0, 60)).join(' '));
  t('Inicio: sin módulos sueltos ni errores', !loose().length && !errors().length, JSON.stringify({ sueltos: loose(), errores: errors().slice(0, 3) }));
  await pg.shot(`${OUT}/inicio.png`);
  await pg.click('.home-recuerdo');
  await pg.waitFor("!!document.querySelector('dialog[open] .zg-memory__card')", 10000).catch(() => {});
  t('«Un recuerdo contigo» abre su hoja', await ev("!!document.querySelector('dialog[open] .zg-memory__card')"));

  await page('Recuerdos', '/#/recuerdos', "document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 6");
  await pg.click('.gg-grid .gg-card:not(.is-pending)');
  await pg.waitFor("!!document.querySelector('.gw__close')", 15000).catch(() => {});
  await pg.sleep(600);
  t('el visor de fotos abre desde la copia compilada', (await ev("!!document.querySelector('.gw__close')")) && !errors().length && !loose().length, JSON.stringify(errors().slice(0, 2)));
  await page('Lugares', '/#/lugares', "!!document.querySelector('[data-view=lugares] .leaflet-container')");
  await page('Cartas', '/#/cartas', "document.querySelectorAll('[data-view=cartas] .lt-coll[data-collection]').length >= 5");
  await page('Colección', '/#/cartas?col=reasons', "document.querySelector('[data-view=cartas]')?.textContent.length > 400");
  await page('Enlace de notificación', '/?calendarDay=130&openCalendar=1', "/letter=c1-131|d=2026-03-27/.test(location.hash) || !!document.querySelector('[data-view=cartas] .lt-day.is-selected')");
  await page('Más', '/#/mas', "!!document.querySelector('[data-view=mas]:not([hidden]) a')");
  await page('Cuadernos', '/#/cuadernos', "!!document.querySelector('dialog[open], [role=dialog]')");
  await page('Notificaciones', '/#/notificaciones', "!!document.querySelector('#push-settings-modal:not([hidden])')");
  await page('Tiempo juntos', '/#/tiempo', "!!document.querySelector('[data-view=tiempo]:not([hidden])')");
  await page('Ajustes', '/#/ajustes', "!!document.querySelector('[data-view=ajustes]:not([hidden])')");
  await page('Experiencias de prueba', '/#/experiencias?prueba=1', "!!document.querySelector('[data-view=experiencias]:not([hidden]) .ex-row')");
  await pg.click('[data-view=experiencias] [data-exp="prueba-bienvenida"]');
  await pg.waitFor("!!document.querySelector('dialog.ex-stage')", 10000).catch(() => {});
  await pg.sleep(600);
  t('una experiencia se abre desde la copia compilada', (await ev("!!document.querySelector('dialog.ex-stage')")) && !errors().length && !loose().length, JSON.stringify(errors().slice(0, 2)));
  await pg.goto('/'); await view('home');
} finally { await pg.close(); }

const fails = results.filter((r) => !r).length;
console.log(`\n${results.length - fails}/${results.length}`);
process.exit(fails ? 1 : 0);
