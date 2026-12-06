// Revisar y volver a ver la carta, de punta a punta, en la vista previa local de verdad y en un Chrome de verdad, con una carta FICTICIA:
// corregir en /__revision/, guardar, ver el resultado y empezar de cero las veces que haga falta. Uso: node tests/e2e/carta-editor.mjs
import fs from 'node:fs';
import path from 'node:path';
import { launch, outDir, makePhotos } from './lib/harness.mjs';
import { createPreviewServer } from '../../tools/dev-static.mjs';
import { SUPABASE } from '../../app/config.js';
import { letterTree } from '../fixtures/carta-fixture.mjs';

const OUT = outDir('carta-editor');
const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 300)}`); };

const tree = letterTree();
const original = fs.readFileSync(path.join(tree.dir, 'guion.json'));
const corrections = path.join(tree.root, 'guion', 'correcciones.json');
let mock = null;
const preview = createPreviewServer({
  privateDir: tree.dir,
  upstream: SUPABASE.projectUrl,
  log: () => {},
  fetchImpl: async (target, init) => {
    const r = await mock.handle({ method: init.method, url: new URL(target), headers: init.headers, raw: init.body || null });
    return new Response(r.status === 204 || init.method === 'HEAD' ? null : r.body ?? '', { status: r.status ?? 200, headers: { 'content-type': r.type || 'application/json', ...(r.headers || {}) } });
  },
});
await new Promise((ok) => preview.listen(0, '127.0.0.1', ok));
const DEV = `http://127.0.0.1:${preview.address().port}`;

const PARTNER = 'zamge.experiences.seen.v1:cuenta-de-ella:carta-bienvenida';
const MINE = 'zamge.experiences.seen.v1:vista-previa:carta-previa';
const pg = await launch({ photos: makePhotos(6), passthrough: [DEV] });
mock = pg.mock;
const open = async (url) => {
  await pg.cdp.send('Page.navigate', { url: 'about:blank' });
  await pg.sleep(150);
  pg.consoleLog.length = 0;
  await pg.cdp.send('Page.navigate', { url: DEV + url });
};
const problems = () => pg.consoleLog.filter((c) => c.kind === 'exception' || /Content Security Policy/i.test(c.text));
const text = (selector) => pg.eval(`(document.querySelector(${JSON.stringify(selector)})?.textContent || '').replace(/\\s+/g, ' ').trim()`);
const tabs = () => text('#tabs');
const press = (label, within = '#panel') => pg.eval(`(() => { const b = [...document.querySelectorAll('${within} button')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) return false; b.click(); return true; })()`);
const type = (selector, value) => pg.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const goTab = (name) => press(name, '#tabs');
const stored = (key) => pg.eval(`localStorage.getItem(${JSON.stringify(key)})`);
const stage = () => pg.eval("document.querySelector('dialog.ex-stage')?.dataset.stage || ''");

try {
  await pg.viewport(390, 844, { dpr: 1, mobile: true });
  await pg.prepare({ reducedMotion: true, authed: false, script: `if (!localStorage.getItem('${PARTNER}')) localStorage.setItem('${PARTNER}', '{"v":2,"at":1,"pos":5000}')` });

  await open('/__revision/');
  await pg.waitFor("document.querySelectorAll('#tabs button').length === 6", 15000);
  t('editor: muestra lo que queda por revisar', /Dudas · 3 pendientes/.test(await tabs()) && /Omitidas · 2 pendientes/.test(await tabs()) && /Escenas · 3/.test(await tabs()), await tabs());
  t('editor: sin desbordes en el móvil y la voz cargada', await pg.eval("document.documentElement.scrollWidth <= innerWidth && !!document.getElementById('voz').getAttribute('src')"));
  await type('#panel .ed-card textarea', 'Esta carta es de prueba.');
  t('dudas: al cambiar la frase queda corregida', /Corregida/.test(await text('#panel .ed-card')), await text('#panel .ed-card'));
  await pg.eval("[...document.querySelectorAll('#panel .ed-card')][1].querySelector('.ed-row:last-child button').click()");
  t('dudas: «Está bien así» la da por revisada', /Dudas · 1 pendientes/.test(await tabs()), await tabs());
  await pg.shot(`${OUT}/dudas.png`);

  await goTab('Omitidas');
  await press('Añadirla en su sitio');
  await press('No hace falta');
  t('omitidas: añadir o descartar', /Omitidas · 0 pendientes/.test(await tabs()), await tabs());

  await goTab('Colores');
  await press('Ver todas las frases');
  await pg.eval("(() => { const words = document.querySelectorAll('#panel .ed-card .ed-word'); words[0].click(); return true; })()");
  await pg.sleep(150);
  await pg.eval("(() => { document.querySelectorAll('#panel .ed-card .ed-word')[1].click(); return true; })()");
  await type('#panel select[aria-label="Color del realce"]', 'ternura');
  await press('Poner color');
  t('colores: se elige un trozo y se pinta', await pg.eval("document.querySelectorAll('#panel .ed-card')[0].querySelectorAll('.ed-word.nx-h-ternura').length === 2"), await text('#panel .ed-card'));
  await pg.shot(`${OUT}/colores.png`);

  await goTab('Escenas');
  await type('#panel select[aria-label="Composición"]', 'una');
  await press('+ Añadir foto');
  await pg.waitFor("document.getElementById('picker').open && document.querySelectorAll('#picker .ed-thumb').length === 3", 5000);
  await pg.eval("document.querySelector('#picker .ed-thumb[aria-label=\"Foto F003\"]').click()");
  t('escenas: una foto nueva pide su descripción', await pg.eval("!!document.querySelector('input[aria-label=\"Descripción de la foto F003\"]')"));
  await type('input[aria-label="Descripción de la foto F003"]', 'Cuadro de ejemplo tres');
  await pg.eval("(() => { const e = document.querySelectorAll('#panel .ed-card')[1].querySelector('input.ed-time'); e.value = '00:07.0'; e.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await pg.shot(`${OUT}/escenas.png`);
  await pg.click('#save');
  await pg.waitFor("/Guardado/.test(document.getElementById('state').textContent)", 10000);
  const saved = JSON.parse(fs.readFileSync(corrections, 'utf8'));
  t('guardar: escribe solo tus correcciones', saved.segments.s001.text === 'Esta carta es de prueba.' && /muy/.test(saved.segments.s003.text) && saved.scenes[0].photos[0] === 'F003' && saved.scenes[1].startMs === 7000 && Object.values(saved.highlights)[0]?.[0]?.style === 'ternura', JSON.stringify(saved).slice(0, 300));
  t('guardar: el guion construido queda intacto', fs.readFileSync(path.join(tree.dir, 'guion.json')).equals(original));
  t('guardar: al recargar sigue revisado', /Dudas · 1 pendientes/.test(await tabs()) && /Omitidas · 0 pendientes/.test(await tabs()), await tabs());
  t('editor: sin excepciones ni bloqueos de la política', !problems().length, JSON.stringify(problems().slice(0, 3)));

  await open('/?previa=carta&desde=cero');
  await pg.waitFor("document.querySelector('dialog.ex-stage')?.dataset.stage === 'envelope'", 20000);
  t('carta: empieza con el sobre cerrado y «desde cero» sale de la dirección', await pg.eval("location.search === '?previa=carta'"), await pg.eval('location.search'));
  await pg.sleep(300);
  await pg.click('.nx-cta');
  await pg.waitFor("document.querySelector('dialog.ex-stage')?.dataset.stage === 'reader'", 15000);
  await pg.waitFor("/Esta carta es de prueba/.test(document.querySelector('dialog.ex-stage').textContent)", 10000);
  t('carta: se ve tu corrección', true);
  t('carta: se ve el color que pusiste', await pg.eval("!!document.querySelector('dialog.ex-stage .nx-w.nx-h-ternura')"));
  await pg.waitFor("!!document.querySelector('dialog.ex-stage img[src*=\"F003.webp\"]')", 10000);
  t('carta: se ve la foto que cambiaste', true);
  let playing = true;
  try { await pg.waitFor("(() => { const a = document.querySelector('dialog.ex-stage audio'); return !!a && !a.paused && a.currentTime > 4; })()", 15000); } catch { playing = false; }
  t('carta: la voz suena', playing, await pg.eval("JSON.stringify((() => { const a = document.querySelector('dialog.ex-stage audio'); return a && { t: a.currentTime, paused: a.paused, error: a.error?.code, ready: a.readyState, net: a.networkState, dur: a.duration, src: a.currentSrc.slice(-30), muted: a.muted, act: navigator.userActivation?.hasBeenActive, notice: document.querySelector('dialog.ex-stage [role=status]')?.textContent }; })())"));
  await pg.shot(`${OUT}/carta.png`);
  await pg.click('.nx-close');
  await pg.waitFor("!document.querySelector('dialog.ex-stage')", 5000);
  t('carta: al cerrar guarda por dónde ibas', JSON.parse(await stored(MINE) || '{}').pos > 3000, await stored(MINE));

  const banner = () => pg.eval(`JSON.stringify((() => { const s = document.getElementById('home-letter'); if (!s || s.hidden) return null; const b = s.querySelector('.home-letter__cta').getBoundingClientRect(); return { state: s.dataset.state, text: s.textContent, h: Math.round(b.height), order: s.previousElementSibling?.className === 'home-top' && s.nextElementSibling?.id === 'home-msg', over: document.documentElement.scrollWidth - innerWidth }; })())`).then((j) => JSON.parse(j));
  await open('/?previa=carta');
  await pg.waitFor("document.getElementById('home-letter')?.dataset.state === 'progress'", 20000);
  await pg.sleep(500);
  let card = await banner();
  t('carta a medias: aviso en Inicio, debajo del saludo, sin abrirse sola', card.order && /Continuar escuchando/.test(card.text) && /00:0\d de 00:\d\d/.test(card.text) && card.h >= 44 && card.over <= 0 && !(await pg.eval("!!document.querySelector('dialog.ex-stage')")), JSON.stringify(card));
  await pg.shot(`${OUT}/inicio-a-medias.png`);
  await open('/');
  await pg.waitFor("document.getElementById('home-letter')?.dataset.state === 'progress'", 20000);
  t('el aviso sigue en la pestaña aunque la dirección ya no diga ?previa=carta', true);
  await pg.click('.home-letter__cta');
  await pg.waitFor("document.querySelector('dialog.ex-stage')?.dataset.stage === 'continue'", 15000);
  t('«Desde cero» está a la vista y mide al menos 44 px', await pg.eval("(() => { const r = document.querySelector('.nx-reset').getBoundingClientRect(); return r.height >= 44 && r.right <= innerWidth && getComputedStyle(document.querySelector('.nx-reset')).visibility === 'visible'; })()"));
  await pg.shot(`${OUT}/a-medias.png`);
  await pg.click('.nx-reset');
  await pg.waitFor("document.querySelector('dialog.ex-stage')?.dataset.stage === 'envelope'", 5000);
  t('«Desde cero»: vuelve al sobre y olvida el avance de prueba', (await stored(MINE)) === null, await stored(MINE));
  for (let round = 1; round <= 2; round++) {
    await pg.sleep(200);
    await pg.click('.nx-cta');
    await pg.waitFor("document.querySelector('dialog.ex-stage')?.dataset.stage === 'reader'", 15000);
    await pg.sleep(1200);
    await pg.click('.nx-more');
    await pg.sleep(250);
    await pg.click('.nx-reset--menu');
    await pg.waitFor("document.querySelector('dialog.ex-stage')?.dataset.stage === 'envelope'", 5000);
    t(`se puede volver a empezar (vez ${round + 1}) y la voz anterior queda parada`, !(await pg.eval("[...document.querySelectorAll('audio')].some((a) => !a.paused)")) && (await stage()) === 'envelope');
  }
  await pg.click('.nx-close');
  await pg.waitFor("!document.querySelector('dialog.ex-stage')", 5000);
  card = await banner();
  t('tras «desde cero» el aviso invita a abrirla', card.state === 'new' && /Abrir mi carta/.test(card.text), JSON.stringify(card));
  await open('/?previa=carta');                                   // tras «desde cero» vuelve a ser la primera vez: se ofrece sola una vez
  await pg.waitFor("document.querySelector('dialog.ex-stage')?.dataset.stage === 'envelope'", 20000);
  await pg.click('.nx-close');
  await open('/?previa=carta');
  await pg.waitFor("!!document.querySelector('#home-letter .home-letter__cta')", 20000);
  await pg.sleep(600);
  t('ya ofrecida una vez: no se vuelve a abrir sola', !(await pg.eval("!!document.querySelector('dialog.ex-stage')")));
  await pg.eval(`(() => { localStorage.setItem(${JSON.stringify(MINE)}, JSON.stringify({ v: 2, at: 1, done: true, doneAt: 2, pos: 0, dur: 20000 })); location.hash = '#/cartas'; return true; })()`);
  await pg.sleep(300);
  await pg.eval("(() => { location.hash = '#/'; return true; })()");
  await pg.waitFor("document.getElementById('home-letter')?.dataset.state === 'done'", 5000);
  card = await banner();
  t('completada: «Volver a escuchar» y «Leer nuestra carta»', /Volver a escuchar/.test(card.text) && /Leer nuestra carta/.test(card.text), JSON.stringify(card));
  await pg.shot(`${OUT}/inicio-completada.png`);
  await pg.click('.home-letter__read');
  await pg.waitFor("document.querySelector('dialog.ex-stage')?.dataset.stage === 'reader'", 15000);
  await pg.sleep(600);
  t('«Leer nuestra carta»: se abre entera y sin voz', await pg.eval("!!document.querySelector('dialog.ex-stage .nx-w') && ![...document.querySelectorAll('audio')].some((a) => !a.paused)"));
  await pg.click('.nx-close');
  await pg.waitFor("!document.querySelector('dialog.ex-stage')", 5000);
  await pg.click('.home-letter__reset');
  t('«Desde cero» en el aviso (solo vista previa)', (await banner()).state === 'new' && (await stored(MINE)) === null, await stored(MINE));
  await open('/?previa=carta&desde=cero');
  await pg.waitFor("document.querySelector('dialog.ex-stage')?.dataset.stage === 'envelope'", 20000);
  t('el enlace «desde cero» sirve siempre', true);
  t('el estado de tu pareja no se toca', (await stored(PARTNER)) === '{"v":2,"at":1,"pos":5000}', await stored(PARTNER));
  t('nada se escribe en Supabase', !mock.writes().length, JSON.stringify(mock.writes().map((w) => `${w.method} ${w.path}`)));
  t('carta: sin excepciones ni bloqueos de la política', !problems().length, JSON.stringify(problems().slice(0, 3)));
} finally {
  await pg.close();
  preview.closeAllConnections?.();
  preview.close();
  tree.remove();
}

const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} comprobaciones fallaron` : `\nTodo en orden (${results.length})`);
process.exit(failed ? 1 : 0);
