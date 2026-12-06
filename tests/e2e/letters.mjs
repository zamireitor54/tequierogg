// Cartas 2.0 · interfaz (Misión 04). Navegador real, red aislada, puntero y teclado REALES (CDP). Uso:
//   bash tools/chrome-lock.sh node tests/e2e/letters.mjs        (un solo Chrome a la vez)
// Cubre: portada con los 603 mensajes reales y las cantidades del oráculo (tools/verify-letters.mjs), abrir la carta protagonista, las seis
// colecciones, búsqueda global y por colección, calendario (mes de hoy, 2026-11, meses futuros, 17-nov-2026 sin carta, 16-nov → carta 365,
// 17-nov-2025 → carta 1, sin saltos de scroll en escritorio), lector inmersivo móvil (volver al mismo mes y scroll), enlaces profundos
// (calendarDay=0/364/130 y vacío), carta larga, textos del usuario sin HTML, cartas nuevas con el esquema v2 simulado (editor, borradores,
// publicar, borrar con confirmación), esquema ausente (nota honesta, sin escrituras) y consola limpia.
// Capturas en .artifacts/runs/<ejecución>/letters/ (ignorada por git).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, outDir } from './lib/harness.mjs';
import { makeLetterFixtures, letterUuid } from './lib/mock-letters.mjs';
import { buildSnapshot, readSources, ROOT } from '../../tools/verify-letters.mjs';

const OUT = outDir('letters');
const SNAP = await buildSnapshot();
const EXPECT = Object.fromEntries(Object.entries(SNAP.collections).map(([k, c]) => [k, c.count]));
const SOURCES = await readSources(ROOT);

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + detail}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };
const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

const NOW = '2026-12-02T20:00:00.000Z';            // 2 dic 2026 · 15:00 en Bogotá: ya terminó el primer capítulo
const MID = '2026-03-27T17:00:00.000Z';            // 27 mar 2026: dentro del primer capítulo (día 131)
const SESSION = { 'zamge-intro-seen': '1' };
const DESKTOP = [1440, 900, { dpr: 1 }];
const MOBILE = [390, 844, { dpr: 1, mobile: true }];
const SIZES = [[320, 640, true], [360, 740, true], [390, 844, true], [430, 932, true], [768, 1024, false], [1024, 768, false], [1440, 900, false], [1920, 1080, false]];

/* ── Ayudantes ──────────────────────────────────────────────────────────────────────────────────────────────────────── */
const view = (sel) => `document.querySelector('section[data-view=cartas] ${sel}')`;
const waitCartas = (pg, sel = '.lt-body > *') => pg.waitFor(`(() => { const v = document.querySelector('section[data-view=cartas]'); return v && !v.hidden && v.querySelector(${JSON.stringify(sel)}); })()`, 20000);
const hash = (pg) => pg.eval('location.hash');
const readerOpen = (pg) => pg.eval("!!document.querySelector('dialog.lt-reader[open]')");
const waitReader = (pg, open = true) => pg.waitFor(`${open ? '' : '!'}document.querySelector('dialog.lt-reader[open]')`, 8000);
const text = (pg, sel) => pg.eval(`(${view(sel)} || document.querySelector(${JSON.stringify(sel)}))?.textContent.replace(/\\s+/g, ' ').trim() || ''`);
const count = (pg, sel) => pg.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
const scrollY = (pg) => pg.eval('Math.round(window.scrollY)');

/** Centro de un elemento SIN desplazar la página (un clic real que no mueve nada por su cuenta). */
async function center(pg, sel) {
  const box = await pg.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, vh: innerHeight, vw: innerWidth }; })()`);
  if (!box) throw new Error(`No existe: ${sel}`);
  if (box.y < 0 || box.y > box.vh || box.x < 0 || box.x > box.vw) throw new Error(`Fuera de pantalla: ${sel} (${Math.round(box.x)},${Math.round(box.y)})`);
  return box;
}
async function clickAt(pg, sel) {
  const b = await center(pg, sel);
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b.x, y: b.y });
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b.x, y: b.y, button: 'left', clickCount: 1 });
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', clickCount: 1 });
  await pg.sleep(300);
}
async function tapAt(pg, sel) {
  const b = await center(pg, sel);
  await pg.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x, y: b.y }] });
  await pg.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await pg.sleep(350);
}
/** Lleva el elemento al centro de la pantalla (un gesto de desplazar, no un clic) y devuelve el scrollY resultante. */
async function scrollCenter(pg, sel) {
  await pg.eval(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`);
  await pg.sleep(250);
  return scrollY(pg);
}
/** Clic real en el primer botón/enlace visible con ese texto exacto dentro de un ámbito. */
async function clickText(pg, scope, label) {
  const tag = await pg.eval(`(() => { const root = document.querySelector(${JSON.stringify(scope)}); if (!root) return null; const el = [...root.querySelectorAll('button, a')].find((n) => n.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(label)} && n.getClientRects().length); if (!el) return null; el.setAttribute('data-e2e-click', '1'); return true; })()`);
  if (!tag) throw new Error(`No hay «${label}» en ${scope}`);
  try { await clickAt(pg, '[data-e2e-click="1"]'); } finally { await pg.eval("document.querySelector('[data-e2e-click]')?.removeAttribute('data-e2e-click')").catch(() => {}); }
}
async function type(pg, selector, value) {
  await clickAt(pg, selector);
  await pg.cdp.send('Input.insertText', { text: value });
  await pg.sleep(250);
}
const key = (pg, k, code = k, vk = 0, text) => pg.press(k, { code, vk, text });
const ESC = (pg) => key(pg, 'Escape', 'Escape', 27);
const noErrors = (pg, allow = () => false) => !pg.consoleLog.some((c) => ['exception', 'error', 'log-error'].includes(c.kind) && !allow(c));
const overflow = (pg) => pg.eval('document.documentElement.scrollWidth - innerWidth');
const importIn = (pg, mod, expr) => pg.eval(`import('/app/letters/${mod}.js').then((m) => (${expr})(m))`);
const shot = (pg, name, full = false) => pg.shot(path.join(OUT, `${name}.png`), { full });

const SENTINEL = '</b><img src=x onerror="window.__xss=1">';
const longBody = Array.from({ length: 14 }, (_, i) => `Párrafo ${i + 1}. ${'Te escribo despacio para que cada palabra tenga tiempo de llegar hasta ti. '.repeat(4)}`).join('\n\n');
function fixtures() {
  const f = makeLetterFixtures();
  f.letters.push(
    { ...f.letters[0], id: letterUuid(6), title: 'Una carta muy larga', body: longBody, kind: 'single', letter_date: null, created_at: '2026-12-02T09:00:00.000Z', updated_at: '2026-12-02T09:00:00.000Z' },
    { ...f.letters[0], id: letterUuid(7), title: `<b>negrita</b> ${SENTINEL}`, body: `Línea 1\nLínea 2 con <script>window.__xss=2</script> y ${SENTINEL}`, kind: 'single', letter_date: null, created_at: '2026-12-02T10:00:00.000Z', updated_at: '2026-12-02T10:00:00.000Z' },
  );
  return f;
}

/* ══ A. Sin base de datos de cartas nuevas, sin sesión ═════════════════════════════════════════════════════════════════ */
let pg = await launch({ gzip: true });
try {
  await run('portada', async () => {
    await pg.viewport(...DESKTOP.slice(0, 2), DESKTOP[2]);
    await pg.prepare({ now: NOW, session: SESSION });
    await pg.goto('/#/cartas'); await waitCartas(pg, '.lt-home');
    const info = JSON.parse(await pg.eval(`JSON.stringify((() => {
      const $ = (s) => document.querySelector('section[data-view=cartas] ' + s);
      const rect = (s) => { const r = $(s)?.getBoundingClientRect(); return r ? { w: r.width, h: r.height, y: r.y } : null; };
      return {
        h1: $('.lt-title')?.textContent, em: $('.lt-title em')?.textContent, emColor: getComputedStyle($('.lt-title em')).color, h1Color: getComputedStyle($('.lt-title')).color,
        sub: $('.lt-sub')?.textContent, chapter: rect('.lt-chapter--one'), chapter2: rect('.lt-chapter--two'),
        promo: !!$('.lt-feature, [data-feature]') || /Siempre encuentro/.test(document.querySelector('section[data-view=cartas]').textContent),
        ids: [...document.querySelectorAll('section[data-view=cartas] .lt-chapter')].map((c) => c.dataset.chapter), hrefs: [...document.querySelectorAll('section[data-view=cartas] .lt-chapter__cta')].map((a) => a.getAttribute('href')),
        status2: $('.lt-chapter--two .lt-chapter__status')?.textContent || '', headline2: $('.lt-chapter--two .lt-chapter__headline')?.textContent, num2: $('.lt-chapter--two .lt-chapter__num')?.textContent,
        num: $('.lt-chapter--one .lt-chapter__num')?.textContent, headline: $('.lt-chapter--one .lt-chapter__headline')?.textContent, period: $('.lt-chapter--one .lt-chapter__period')?.textContent, chapterCta: $('.lt-chapter--one .lt-chapter__cta')?.textContent.trim(),
        cards: [...document.querySelectorAll('section[data-view=cartas] [data-collection]')].map((a) => ({ id: a.dataset.collection, count: a.querySelector('.lt-coll__count')?.textContent, w: Math.round(a.getBoundingClientRect().width), h: Math.round(a.getBoundingClientRect().height), art: !!a.querySelector('.lt-coll__art svg, .lt-hundred'), go: a.querySelector('.lt-coll__go')?.textContent.trim(), tone: a.className })),
        libraryH: Math.round($('.lt-shelf')?.getBoundingClientRect().height || 0), total: $('.lt-library__count')?.textContent, note: !!$('.lt-library__note'), search: !!$('.lt-search__input'),
      };
    })())`));
    t('portada: título «Nuestras cartas.» con «cartas» morado cursiva', /^Nuestras cartas\.$/.test(info.h1) && info.em === 'cartas' && info.emColor !== info.h1Color, JSON.stringify([info.h1, info.emColor, info.h1Color]));
    t('portada: subtítulo «Todo lo que mi corazón ha querido decirte.»', info.sub === 'Todo lo que mi corazón ha querido decirte.', info.sub);
    t('portada: sin el bloque promocional «Siempre encuentro algo que decirte» (ya vive en Inicio)', info.promo === false);
    t('portada: arriba, «Nuestro primer capítulo» y «Nuestro segundo capítulo», cada uno con su calendario', JSON.stringify(info.ids) === JSON.stringify(['chapter-one', 'chapter-two']) && JSON.stringify(info.hrefs) === JSON.stringify(['#/cartas?col=chapter-one', '#/cartas?col=chapter-two']), JSON.stringify([info.ids, info.hrefs]));
    t('portada: el 365, «365 días, 365 mensajes» y el periodo exacto', info.num === '365' && info.headline === '365 días, 365 mensajes' && info.period === '17 de noviembre de 2025 al 16 de noviembre de 2026', JSON.stringify([info.num, info.headline, info.period]));
    t('portada: botón «Explorar nuestro calendario»', info.chapterCta === 'Explorar nuestro calendario', info.chapterCta);
    t('portada: el segundo capítulo (sin textos publicados en esta prueba) dice «365 días» sin prometer mensajes', info.num2 === '365' && info.headline2 === '365 días', JSON.stringify([info.num2, info.headline2, info.status2]));
    t('portada: los dos capítulos son del mismo ancho y van lado a lado (escritorio)', Math.abs(info.chapter.w - info.chapter2.w) < 2 && Math.abs(info.chapter.y - info.chapter2.y) < 2, JSON.stringify([info.chapter, info.chapter2]));
    t('portada: cinco colecciones (una tarjeta cada una, sin repetir los capítulos) con su arte, acción y cantidad real', info.cards.length === 5 && info.cards.every((c) => c.art && c.go && parseInt(c.count, 10) === EXPECT[c.id]) && !info.cards.some((c) => c.id.startsWith('chapter')), JSON.stringify(info.cards.map((c) => [c.id, c.count])));
    t('portada: «5 colecciones · 238 cartas» (suma real, sin contar los capítulos)', info.total === '5 colecciones · 238 cartas', info.total);
    t('portada: biblioteca compacta (ninguna tarjeta pasa de 230 px de alto) y la cuadrícula completa mide ≤ 480 px (escritorio 1440)', info.cards.every((c) => c.h <= 230) && info.libraryH <= 480, JSON.stringify([info.cards.map((c) => Math.round(c.h)), info.libraryH]));
    t('portada: tarjetas de tamaños distintos y tonos propios', new Set(info.cards.map((c) => c.w)).size >= 2 && new Set(info.cards.map((c) => c.tone.match(/lt-coll--(deep|lavender|white|rose|pink|paper)/)?.[1])).size === 5, JSON.stringify(info.cards.map((c) => `${c.w}x${c.h}`)));
    t('portada: buscador visible y, sin sesión ni esquema, ninguna nota ni tarjeta de cartas nuevas', info.search && !info.note && !info.cards.some((c) => c.id === 'new-letters'));
    t('portada: sin sesión no hay NINGUNA petición a la tabla de cartas', pg.find({ path: /rest\/v1\/letters/ }).length === 0);
    await shot(pg, 'portada-1440', true);
  });

  await run('lector desde la portada', async () => {
    await pg.goto('/#/cartas?col=love-notes'); await waitCartas(pg, '.lt-notes'); await pg.sleep(300);
    await pg.eval(`window.__op = []; new MutationObserver(() => { const r = document.querySelector('.lt-reader'); if (r && r.classList.contains('is-opening') && !window.__op.length) { const p = r.querySelector('.lt-paper'); window.__op.push(getComputedStyle(p).animationDuration, getComputedStyle(p).animationName); } }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });`);
    const id = await pg.eval(`${view('.lt-note')}.dataset.letter`);
    await clickAt(pg, 'section[data-view=cartas] .lt-note');
    await waitReader(pg);
    const opened = JSON.parse(await pg.eval(`JSON.stringify((() => {
      const d = document.querySelector('dialog.lt-reader[open]'); const p = d.querySelector('.lt-prose p'); const cs = getComputedStyle(p);
      const ctx = document.createElement('canvas').getContext('2d'); ctx.font = cs.fontSize + ' ' + cs.fontFamily; const ch = ctx.measureText('0').width;
      return { title: d.querySelector('.lt-paper__title')?.textContent, focus: document.activeElement?.id, font: parseFloat(cs.fontSize), ws: cs.whiteSpace, chars: p.getBoundingClientRect().width / ch, read: d.querySelector('.lt-paper__read')?.textContent.trim(),
        text: [...d.querySelectorAll('.lt-prose p')].map((x) => x.textContent).join(' '), back: d.querySelector('[data-reader-back]')?.textContent.trim(), labelled: d.getAttribute('aria-labelledby'), modal: d.matches(':modal'),
        bg: getComputedStyle(d.querySelector('.lt-paper')).backgroundColor, bgSource: getComputedStyle(d).getPropertyValue('--lt-paper').trim() };
    })())`));
    const real = await pg.eval(`import('/app/letters/content.js').then((m) => m.lettersContent.byId(${JSON.stringify(id)}).body)`);
    t('lector: la URL lleva la carta (enlace compartible) y es un diálogo modal accesible', (await hash(pg)).includes(`letter=${id}`) && opened.modal && opened.labelled === 'lt-reader-title', await hash(pg));
    t('lector: título en Playfair (h2 con texto) y el foco entra al título', !!opened.title && opened.focus === 'lt-reader-title', JSON.stringify([opened.title, opened.focus]));
    t('lector: texto idéntico al original (sin reescribir) con los saltos de línea conservados', norm(opened.text) === norm(real) && opened.ws === 'pre-line', `${opened.ws} · ${norm(opened.text).slice(0, 60)}`);
    t('lector: letra ≥ 16 px y columna de lectura de 60–70 caracteres', opened.font >= 16 && opened.chars >= 55 && opened.chars <= 70.5, `${opened.font}px · ${opened.chars.toFixed(1)} ch`);
    t('lector: papel marfil del token --lt-paper (#fffaf2)', opened.bgSource === '#fffaf2' && opened.bg === 'rgb(255, 250, 242)', `${opened.bgSource} ${opened.bg}`);
    t('lector: marca de lectura rotulada como «solo en este dispositivo»', /Leída · solo en este dispositivo/.test(opened.read), opened.read);
    const op = await pg.eval('window.__op');
    t('lector: la apertura del sobre dura ≤ 400 ms y solo ocurre al abrir', op.length === 2 && parseFloat(op[0]) > 0 && parseFloat(op[0]) <= 0.4, JSON.stringify(op));
    await shot(pg, 'lector-1440');
    await ESC(pg);
    await waitReader(pg, false);
    await pg.sleep(250);
    t('Esc cierra el lector, quita la carta de la URL y devuelve el foco a la notita que lo abrió', (await hash(pg)) === '#/cartas?col=love-notes' && (await pg.eval("document.activeElement?.dataset.letter || ''")) === id, `${await hash(pg)} foco=${await pg.eval('document.activeElement?.outerHTML.slice(0, 60)')}`);
    t('cerrar el lector deja la página donde estaba', (await scrollY(pg)) === 0);
  });

  await run('movimiento reducido', async () => {
    await pg.prepare({ now: NOW, session: SESSION, reducedMotion: true });
    await pg.goto('/#/cartas?col=love-notes'); await waitCartas(pg, '.lt-notes'); await pg.sleep(300);
    await clickAt(pg, 'section[data-view=cartas] .lt-note'); await waitReader(pg);
    t('prefers-reduced-motion: el lector se abre sin la animación del sobre', !(await pg.eval("document.querySelector('.lt-reader').classList.contains('is-opening')")) && (await pg.eval("getComputedStyle(document.querySelector('.lt-paper')).animationName")) === 'none');
    await ESC(pg); await waitReader(pg, false);
    await pg.prepare({ now: NOW, session: SESSION });
    await pg.goto('/#/cartas?col=love-notes'); await waitCartas(pg, '.lt-notes'); await pg.sleep(300);
    await pg.eval("document.documentElement.dataset.motion = 'reduce'");
    await clickAt(pg, 'section[data-view=cartas] .lt-note'); await waitReader(pg);
    t('html[data-motion="reduce"]: tampoco hay animación del sobre', !(await pg.eval("document.querySelector('.lt-reader').classList.contains('is-opening')")));
    await ESC(pg); await waitReader(pg, false);
    await pg.eval("delete document.documentElement.dataset.motion");
  });

  await run('colecciones', async () => {
    await pg.prepare({ now: NOW, session: SESSION });
    await pg.goto('/#/cartas'); await waitCartas(pg, '.lt-home');
    const checks = {
      months: ['.lt-month', 8, 'Nuestros meses'],
      'love-notes': ['.lt-note', 50, 'Notitas de amor'],
      hugs: ['.lt-note', 50, 'Para cuando necesites un abrazo'],
      reasons: ['.lt-reason', 100, '100 razones'],
      birthday: ['.lt-note', 30, 'Nuestros cumpleaños'],
    };
    for (const [id, [sel, n, title]] of Object.entries(checks)) {
      await clickAt(pg, `section[data-view=cartas] [data-collection="${id}"]`).catch(async () => { await pg.click(`section[data-view=cartas] [data-collection="${id}"]`); });
      await waitCartas(pg, '.lt-collection');
      const got = await count(pg, `section[data-view=cartas] ${sel}`);
      const h1 = await text(pg, '.lt-chead__title');
      t(`colección «${id}»: URL, título «${title}» y ${n} ${n === 1 ? 'calendario' : 'cartas'} (oráculo ${EXPECT[id]})`, (await hash(pg)).includes(`col=${id}`) && h1 === title && got === n, `${await hash(pg)} · ${h1} · ${got}`);
      await pg.eval('history.back()'); await pg.sleep(500);
      await waitCartas(pg, '.lt-home');
    }
    for (const [id, title, rows] of [['chapter-one', 'Nuestro primer capítulo', 1], ['chapter-two', 'Nuestro segundo capítulo', 1]]) {
      await clickAt(pg, `section[data-view=cartas] [data-chapter-cta="${id}"]`);
      await waitCartas(pg, '.lt-collection');
      const h1 = await text(pg, '.lt-chead__title');
      t(`capítulo «${id}»: URL, título «${title}» y su calendario`, (await hash(pg)).includes(`col=${id}`) && h1 === title && (await count(pg, 'section[data-view=cartas] .lt-calwrap')) === rows, `${await hash(pg)} · ${h1}`);
      await pg.eval('history.back()'); await pg.sleep(500);
      await waitCartas(pg, '.lt-home');
    }
    await clickAt(pg, 'section[data-view=cartas] [data-collection="reasons"]'); await waitCartas(pg, '.lt-reason');
    const nums = await pg.eval("[...document.querySelectorAll('section[data-view=cartas] .lt-reason__n')].map((e) => e.textContent)");
    t('«100 razones»: numeradas 01 … 100 en su orden original', nums.length === 100 && nums[0] === '01' && nums[99] === '100' && nums[41] === '42', `${nums[0]} … ${nums[nums.length - 1]}`);
    const reasonText = await text(pg, '.lt-reason:nth-child(1) .lt-reason__text');
    const origin = SOURCES.mod.hundredReasons[0];
    t('«100 razones»: la primera razón es el texto original', norm(reasonText.replace(/^Razón 1: /, '')) === norm(origin), reasonText.slice(0, 60));
    // Buscar dentro de la colección
    await type(pg, 'section[data-view=cartas] .lt-collection .lt-search__input', 'razón');
    await pg.sleep(400);
    const expected = await pg.eval(`import('/app/letters/content.js').then((m) => m.lettersContent.search('razón', { collections: ['reasons'], limit: 100 }).length)`);
    const rows = await count(pg, 'section[data-view=cartas] .lt-cresults .lt-row');
    t('búsqueda dentro de una colección: solo esa colección y el mismo número que el motor', expected > 0 && rows === expected && (await pg.eval(`document.querySelector('section[data-view=cartas] .lt-cbody').hidden`)), `${rows}/${expected}`);
    await clickAt(pg, 'section[data-view=cartas] .lt-collection .lt-search__clear'); await pg.sleep(250);
    t('borrar la búsqueda devuelve la colección completa', (await count(pg, 'section[data-view=cartas] .lt-reason')) === 100 && (await pg.eval(`document.querySelector('section[data-view=cartas] .lt-cresults').hidden`)));
    await pg.eval('history.back()'); await pg.sleep(500); await waitCartas(pg, '.lt-home');

    // Búsqueda global con extractos (al volver, la portada recupera su posición: se sube para teclear)
    await pg.scrollTo(0);
    await type(pg, 'section[data-view=cartas] .lt-head .lt-search__input', 'abrazo');
    await pg.sleep(450);
    const global = JSON.parse(await pg.eval(`JSON.stringify({ n: document.querySelectorAll('section[data-view=cartas] .lt-results .lt-row').length, marks: document.querySelectorAll('section[data-view=cartas] .lt-results mark').length, where: [...new Set([...document.querySelectorAll('section[data-view=cartas] .lt-row__where')].map((e) => e.textContent))], head: document.querySelector('section[data-view=cartas] .lt-results__head')?.textContent })`));
    const expectedGlobal = await pg.eval(`import('/app/letters/content.js').then((m) => m.lettersContent.search('abrazo', { limit: 100 }).length)`);
    t('búsqueda global: resultados de varias colecciones con la coincidencia resaltada', global.n === expectedGlobal && global.n >= 2 && global.marks >= 1 && global.where.length >= 2, JSON.stringify(global));
    await clickAt(pg, 'section[data-view=cartas] .lt-results .lt-row'); await waitReader(pg);
    t('un resultado de búsqueda abre su carta', (await hash(pg)).includes('letter='));
    await ESC(pg); await waitReader(pg, false); await pg.sleep(200);
    t('al cerrar, la búsqueda sigue ahí', (await count(pg, 'section[data-view=cartas] .lt-results .lt-row')) === expectedGlobal);
    await type(pg, 'section[data-view=cartas] .lt-head .lt-search__input', 'zzzxx');
    await pg.sleep(450);
    t('búsqueda sin coincidencias: mensaje honesto', /No encontramos «abrazozzzxx»|No encontramos/.test(await text(pg, '.lt-results__head')));
    await clickAt(pg, 'section[data-view=cartas] .lt-head .lt-search__clear'); await pg.sleep(300);
    t('borrar la búsqueda global vuelve a la portada', (await count(pg, 'section[data-view=cartas] .lt-home')) === 1);
  });

  await run('calendario escritorio', async () => {
    await pg.prepare({ now: NOW, session: SESSION });
    await pg.goto('/#/cartas?col=chapter-one'); await waitCartas(pg, '.lt-cal');
    const NO_LETTER = await importIn(pg, 'dates', '(m) => m.NO_LETTER_TEXT');
    const info = JSON.parse(await pg.eval(`JSON.stringify((() => {
      const $ = (s) => document.querySelector('section[data-view=cartas] ' + s);
      const ths = [...document.querySelectorAll('section[data-view=cartas] .lt-grid th')].map((e) => e.getBoundingClientRect().width);
      const tds = [...document.querySelectorAll('section[data-view=cartas] .lt-grid tbody tr:first-child td')].map((e) => e.getBoundingClientRect().width);
      return { title: $('.lt-cal__title')?.textContent, ths, tds, first: document.querySelector('section[data-view=cartas] .lt-grid th')?.getAttribute('aria-label'), today: $('.lt-day.is-today')?.dataset.date,
        special: { cls: $('[data-date="2026-12-11"]')?.className, label: $('[data-date="2026-12-11"]')?.getAttribute('aria-label') }, legend: [...document.querySelectorAll('section[data-view=cartas] .lt-legend__item')].map((e) => e.textContent.trim()),
        shortcuts: [...document.querySelectorAll('section[data-view=cartas] [data-shortcut]')].map((e) => e.textContent.trim()), selected: document.querySelectorAll('section[data-view=cartas] .lt-day.is-selected').length,
        hearts: document.querySelectorAll('section[data-view=cartas] .lt-day.has-letter').length, todayInMonth: document.querySelectorAll('section[data-view=cartas] .lt-day.is-today').length, heartsOnEmptyDays: [...document.querySelectorAll('section[data-view=cartas] .lt-day.has-letter')].filter((e) => e.dataset.date > '2026-11-16').length };
    })())`));
    t('calendario: hoy (2-dic-2026) está fuera del periodo y NO se abre en un mes vacío: abre en noviembre de 2026, el último con cartas', info.title === 'Noviembre 2026' && info.hearts === 16 && info.heartsOnEmptyDays === 0, JSON.stringify([info.title, info.hearts]));
    t('calendario: abierto fuera del periodo no se marca ninguna carta como «de hoy» ni se selecciona nada', info.todayInMonth === 0 && info.selected === 0 && !(await pg.eval(`!!document.querySelector('section[data-view=cartas] .lt-day.is-selected, section[data-view=cartas] .lt-day.is-today')`)), JSON.stringify([info.todayInMonth, info.selected]));
    t('calendario: siete columnas de igual ancho y la semana empieza en lunes', info.ths.length === 7 && Math.max(...info.ths) - Math.min(...info.ths) < 1 && Math.max(...info.tds) - Math.min(...info.tds) < 1 && /lunes/i.test(info.first), JSON.stringify([info.ths.map(Math.round), info.first]));
    // Navegación libre a meses posteriores: diciembre sigue siendo «hoy» (la fecha real) y no tiene ninguna carta
    await clickAt(pg, 'section[data-view=cartas] [data-cal="next-month"]');
    const dec = JSON.parse(await pg.eval(`JSON.stringify({ title: document.querySelector('section[data-view=cartas] .lt-cal__title')?.textContent, today: document.querySelector('section[data-view=cartas] .lt-day.is-today')?.dataset.date, hearts: document.querySelectorAll('section[data-view=cartas] .lt-day.has-letter').length, selected: document.querySelectorAll('section[data-view=cartas] .lt-day.is-selected').length, special: { cls: document.querySelector('[data-date="2026-12-11"]')?.className, label: document.querySelector('[data-date="2026-12-11"]')?.getAttribute('aria-label') } })`));
    t('calendario: diciembre de 2026 es navegable, marca el día de hoy real (2-dic) y no tiene ninguna carta', dec.title === 'Diciembre 2026' && dec.today === '2026-12-02' && dec.hearts === 0 && dec.selected === 0, JSON.stringify(dec));
    t('calendario: fecha especial (el día 11 de «nuestro mes») sin corazón porque ese día no hay carta', /is-special/.test(dec.special.cls) && !/has-letter/.test(dec.special.cls) && /nuestro mes/i.test(dec.special.label || ''), JSON.stringify(dec.special));
    await clickAt(pg, 'section[data-view=cartas] [data-cal="prev-month"]');
    t('calendario: «Hoy» desde noviembre lleva al mes real de hoy (diciembre) sin seleccionar carta', await (async () => { await clickAt(pg, 'section[data-view=cartas] [data-cal="today"]'); return (await text(pg, '.lt-cal__title')) === 'Diciembre 2026' && (await pg.eval(`document.querySelector('section[data-view=cartas] .lt-day.is-today')?.dataset.date`)) === '2026-12-02'; })());
    t('calendario: leyenda con carta, fecha especial y hoy', info.legend.length === 3, info.legend.join('|'));
    t('calendario: tras el capítulo no hay una carta preseleccionada y se ofrecen atajos reales', info.selected === 0 && info.shortcuts.length === 3 && /Primer mensaje/.test(info.shortcuts[0]) && /Último mensaje/.test(info.shortcuts[1]), JSON.stringify(info.shortcuts));
    t('calendario: nunca muestra la última carta como si fuera nueva', !/Mensaje 365 de 365/.test(await text(pg, '.lt-panel')));

    await pg.scrollTo(60);
    const y0 = await scrollY(pg);
    const h0 = await pg.eval('document.documentElement.scrollHeight');
    const hist0 = await pg.eval('history.length');
    await clickAt(pg, 'section[data-view=cartas] [data-cal="prev-month"]');
    t('calendario: «Mes anterior» pasa a noviembre de 2026 sin mover la página', (await text(pg, '.lt-cal__title')) === 'Noviembre 2026' && (await scrollY(pg)) === y0, `${await text(pg, '.lt-cal__title')} y=${await scrollY(pg)}/${y0}`);
    t('calendario: 16-nov-2026 tiene corazón (carta 365) y 17-nov-2026 no', (await pg.eval(`document.querySelector('[data-date="2026-11-16"]').classList.contains('has-letter') && !document.querySelector('[data-date="2026-11-17"]').classList.contains('has-letter')`)));
    await clickAt(pg, 'section[data-view=cartas] [data-date="2026-11-16"]');
    const p16 = await text(pg, '.lt-panel');
    t('16-nov-2026 → carta 365 en el panel, sin salto de scroll, sin entrada nueva de historial', /Mensaje 365 de 365/.test(p16) && (await scrollY(pg)) === y0 && (await pg.eval('history.length')) === hist0 && /d=2026-11-16/.test(await hash(pg)) && !/letter=/.test(await hash(pg)), `${p16.slice(0, 80)} y=${await scrollY(pg)} h=${await hash(pg)}`);
    t('seleccionar una fecha no cambia la altura de la página (sin saltos)', (await pg.eval('document.documentElement.scrollHeight')) === h0, `${h0} → ${await pg.eval('document.documentElement.scrollHeight')}`);
    await clickAt(pg, 'section[data-view=cartas] [data-date="2026-11-17"]');
    const p17 = await text(pg, '.lt-panel');
    t('17-nov-2026 (Día 1 del segundo capítulo, sin textos publicados en esta prueba) → «no hay carta» honesto (NO_LETTER_TEXT), no la 365', p17.includes(NO_LETTER) && !/Mensaje 365 de 365/.test(p17) && /es del segundo capítulo, que todavía no está disponible/.test(p17), p17.slice(0, 160));
    t('el scroll sigue igual tras elegir un día sin carta', (await scrollY(pg)) === y0 && (await pg.eval('document.documentElement.scrollHeight')) === h0);
    await shot(pg, 'calendario-1440');

    await clickAt(pg, 'section[data-view=cartas] [data-cal="prev-year"]');
    t('calendario: «Año anterior» → noviembre de 2025', (await text(pg, '.lt-cal__title')) === 'Noviembre 2025');
    t('17-nov-2025 tiene corazón y 16-nov-2025 no', await pg.eval(`document.querySelector('[data-date="2025-11-17"]').classList.contains('has-letter') && !document.querySelector('[data-date="2025-11-16"]').classList.contains('has-letter')`));
    await clickAt(pg, 'section[data-view=cartas] [data-date="2025-11-17"]');
    t('17-nov-2025 → carta 1 («Mensaje 1 de 365»)', /Mensaje 1 de 365/.test(await text(pg, '.lt-panel')), (await text(pg, '.lt-panel')).slice(0, 80));
    await clickAt(pg, 'section[data-view=cartas] [data-date="2025-11-16"]');
    t('16-nov-2025 (antes del capítulo) → sin carta y lo explica', (await text(pg, '.lt-panel')).includes(NO_LETTER) && /empezó el 17 de noviembre de 2025/.test(await text(pg, '.lt-panel')));
    for (let i = 0; i < 2; i += 1) await clickAt(pg, 'section[data-view=cartas] [data-cal="next-year"]');
    t('calendario: meses futuros navegables (noviembre de 2027) y sus días aparecen como futuros', (await text(pg, '.lt-cal__title')) === 'Noviembre 2027' && (await pg.eval(`document.querySelector('[data-date="2027-11-17"]').classList.contains('is-future')`)));
    await clickAt(pg, 'section[data-view=cartas] [data-date="2027-11-17"]');
    t('un día de 2027 → sin carta honesto', (await text(pg, '.lt-panel')).includes(NO_LETTER));
    await clickAt(pg, 'section[data-view=cartas] [data-cal="today"]');
    t('«Hoy» vuelve a diciembre de 2026', (await text(pg, '.lt-cal__title')) === 'Diciembre 2026');

    // Teclado
    await pg.eval(`document.querySelector('section[data-view=cartas] [data-date="2026-12-02"]').focus()`);
    await key(pg, 'ArrowRight', 'ArrowRight', 39);
    t('teclado: flecha derecha pasa al día siguiente', (await pg.eval('document.activeElement?.dataset.date')) === '2026-12-03', await pg.eval('document.activeElement?.dataset.date'));
    await key(pg, 'ArrowDown', 'ArrowDown', 40);
    t('teclado: flecha abajo pasa a la semana siguiente', (await pg.eval('document.activeElement?.dataset.date')) === '2026-12-10');
    await key(pg, 'Enter', 'Enter', 13, '\r');
    t('teclado: Enter elige el día', (await pg.eval(`document.querySelector('[data-date="2026-12-10"]').classList.contains('is-selected')`)));

    // Dos cartas el mismo día + lector desde el panel
    await clickAt(pg, 'section[data-view=cartas] [data-cal="prev-month"]');
    await clickAt(pg, 'section[data-view=cartas] [data-date="2026-11-11"]');
    t('11-nov-2026: dos cartas (mensaje del día y carta del mes) en pestañas', (await count(pg, 'section[data-view=cartas] .lt-letter-tab')) === 2);
    await clickAt(pg, 'section[data-view=cartas] [data-letter-index="1"]');
    t('la pestaña de «Nuestros meses» muestra la carta mensual', /Feliz mes, mi cielo/.test(await text(pg, '.lt-panel')), (await text(pg, '.lt-panel')).slice(0, 80));
    const hist1 = await pg.eval('history.length');
    await clickAt(pg, 'section[data-view=cartas] [data-open-reader]'); await waitReader(pg);
    t('«Leer en pantalla completa» abre el lector con su propia entrada de historial', (await pg.eval('history.length')) === hist1 + 1 && /letter=monthly-2026-11/.test(await hash(pg)), `${await hash(pg)}`);
    await key(pg, 'ArrowLeft', 'ArrowLeft', 37);
    t('lector por fecha: flecha izquierda pasa a la carta anterior (la del día) y reemplaza la URL', /d=2026-11-11/.test(await hash(pg)) && /letter=c1-360/.test(await hash(pg)) && (await pg.eval('history.length')) === hist1 + 1, await hash(pg));
    await key(pg, 'ArrowRight', 'ArrowRight', 39); await key(pg, 'ArrowRight', 'ArrowRight', 39);
    t('lector por fecha: siguiente avanza al día siguiente', /d=2026-11-12/.test(await hash(pg)), await hash(pg));
    await ESC(pg); await waitReader(pg, false); await pg.sleep(300);
    t('al cerrar, el calendario sigue en noviembre de 2026 y con la fecha elegida', (await text(pg, '.lt-cal__title')) === 'Noviembre 2026' && (await pg.eval(`!!document.querySelector('.lt-day.is-selected')`)));
  });

  await run('enlaces de notificación', async () => {
    const cases = [[0, '2025-11-17', 'Mensaje 1 de 365', 'Noviembre 2025'], [364, '2026-11-16', 'Mensaje 365 de 365', 'Noviembre 2026'], [130, '2026-03-27', 'Mensaje 131 de 365', 'Marzo 2026']];
    for (const [n, date, label, month] of cases) {
      await pg.prepare({ now: NOW, session: SESSION });
      await pg.goto(`/?calendarDay=${n}&openCalendar=1`); await waitCartas(pg, '.lt-cal'); await pg.sleep(500);
      const st = JSON.parse(await pg.eval(`JSON.stringify({ search: location.search, selected: document.querySelector('section[data-view=cartas] .lt-day.is-selected')?.dataset.date, month: document.querySelector('section[data-view=cartas] .lt-cal__title')?.textContent, panel: document.querySelector('section[data-view=cartas] .lt-panel')?.textContent.replace(/\\s+/g, ' '), y: Math.round(scrollY) })`));
      t(`enlace calendarDay=${n} (${date}): abre ese día, URL limpia, sin saltos`, st.search === '' && st.selected === date && st.month === month && st.panel.includes(label) && st.y === 0, JSON.stringify(st).slice(0, 200));
    }
    await pg.prepare({ now: NOW, session: SESSION });
    await pg.goto('/?calendarDay=&openCalendar=1'); await waitCartas(pg, '.lt-body > *'); await pg.sleep(400);
    t('calendarDay vacío NO es el día 0: se ignora', (await pg.eval('location.search')) === '' && (await count(pg, 'section[data-view=cartas] .lt-day.is-selected')) === 0 && !(await readerOpen(pg)), await hash(pg));
    for (const bad of ['365', '-1', '12.5', 'abc']) {
      await pg.goto(`/?calendarDay=${bad}&openCalendar=1`); await waitCartas(pg, '.lt-body > *'); await pg.sleep(250);
      t(`calendarDay=${bad} no abre ninguna carta (nunca recorta al último día)`, (await count(pg, 'section[data-view=cartas] .lt-day.is-selected')) === 0 && !(await readerOpen(pg)));
    }
    await pg.prepare({ now: NOW, session: SESSION });
    await pg.goto('/#/cartas?col=chapter-one&d=2026-11-16&letter=c1-365'); await waitReader(pg);
    t('enlace directo / recarga con una carta en la URL abre esa carta', /Día 365/.test(await text(pg, 'dialog.lt-reader .lt-paper__title')) && (await text(pg, '.lt-cal__title')) === 'Noviembre 2026');
    await pg.reload(); await waitReader(pg);
    t('recargar con el lector abierto lo vuelve a abrir en la misma carta', /Día 365/.test(await text(pg, 'dialog.lt-reader .lt-paper__title')));
    await ESC(pg); await waitReader(pg, false);
    t('Esc sobre un enlace directo cierra y limpia la URL (sin salir de Cartas)', !/letter=/.test(await hash(pg)) && /#\/cartas/.test(await hash(pg)));
    await pg.goto('/#/cartas?letter=no-existe-123'); await waitCartas(pg, '.lt-body > *'); await pg.sleep(300);
    t('una carta que no existe no abre nada y se quita de la URL', !(await readerOpen(pg)) && !/letter=/.test(await hash(pg)), await hash(pg));
    await pg.goto('/#/cartas?col=chapter-one&d=2026-04-11&letter=c1-146'); await waitReader(pg);
    await pg.prepare({ now: '2026-03-10T17:00:00Z', session: SESSION });
    await pg.goto('/#/cartas?col=chapter-one&d=2026-04-11&letter=monthly-2026-04'); await waitCartas(pg, '.lt-cal'); await pg.sleep(300);
    t('una carta que todavía no llega no se abre por enlace directo', !(await readerOpen(pg)));
  });

  await run('textos reales', async () => {
    await pg.prepare({ now: NOW, session: SESSION });
    const samples = [['c1-001', SOURCES.mod.dailyMessages[0]], ['c1-365', SOURCES.mod.dailyMessages[364]], ['hug-001', SOURCES.mod.comfortMessages[0]], ['reason-100', SOURCES.mod.hundredReasons[99]], ['birthday-030', SOURCES.mod.birthdayMessages[29]], ['note-050', SOURCES.mod.loveNotes[49]]];
    for (const [id, source] of samples) {
      await pg.goto(`/#/cartas?letter=${id}`); await waitReader(pg);
      const shown = await pg.eval("[...document.querySelectorAll('dialog.lt-reader .lt-prose p')].map((p) => p.textContent).join(' ')");
      const title = await text(pg, 'dialog.lt-reader .lt-paper__title');
      // El primer capítulo trae el prefijo «Día N:» dentro del texto: el lector lo muestra como título («Día N») y el resto es el texto original.
      const prefix = source.match(/^Día\s+(\d+)\s*:\s*/i);
      const expected = prefix ? source.slice(prefix[0].length) : source;
      t(`la carta ${id} se muestra con su texto original (emojis y apodos incluidos)${prefix ? ` y «Día ${prefix[1]}» como título` : ''}`, norm(shown) === norm(expected) && (!prefix || title === `Día ${prefix[1]}`), `${title} · ${norm(shown).slice(0, 50)} ≠ ${norm(expected).slice(0, 50)}`);
    }
    await pg.goto('/#/cartas?col=hugs&letter=hug-001'); await waitReader(pg);
    await key(pg, 'ArrowRight', 'ArrowRight', 39);
    t('por colección: siguiente avanza a la carta 2 («2 de 50») y reemplaza la URL', /letter=hug-002/.test(await hash(pg)) && /2 de 50/.test(await text(pg, 'dialog.lt-reader .lt-reader__pos')), `${await hash(pg)} ${await text(pg, 'dialog.lt-reader .lt-reader__pos')}`);
    await ESC(pg); await waitReader(pg, false);
  });

  await run('sin desbordes ni objetivos pequeños', async () => {
    const vistas = ['#/cartas', '#/cartas?col=chapter-one', '#/cartas?col=chapter-one&v=lista', '#/cartas?col=reasons', '#/cartas?col=months', '#/cartas?col=hugs'];
    for (const [w, h, mobile] of SIZES) {
      await pg.viewport(w, h, { dpr: 1, mobile });
      await pg.prepare({ now: NOW, session: SESSION });
      const bad = [];
      for (const v of vistas) {
        await pg.goto('/' + v); await waitCartas(pg, '.lt-body > *'); await pg.sleep(250);
        const ov = await overflow(pg);
        if (ov > 0) bad.push(`${v}:+${ov}`);
      }
      t(`${w} px: ninguna vista de Cartas se desborda horizontalmente`, bad.length === 0, bad.join(' '));
      if (mobile) {
        await pg.goto('/#/cartas'); await waitCartas(pg, '.lt-home');
        const small = JSON.parse(await pg.eval(`JSON.stringify([...document.querySelectorAll('section[data-view=cartas] a[href], section[data-view=cartas] button, section[data-view=cartas] input')].filter((e) => e.getClientRects().length && !e.classList.contains('zg-skip')).map((e) => { const r = e.getBoundingClientRect(); return { t: (e.className || e.tagName).toString().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }; }).filter((x) => x.h < 44 || x.w < 44))`));
        await pg.goto('/#/cartas?col=chapter-one'); await waitCartas(pg, '.lt-cal'); await pg.sleep(200);
        const cal = JSON.parse(await pg.eval(`JSON.stringify([...document.querySelectorAll('section[data-view=cartas] .lt-day, section[data-view=cartas] .lt-step .lt-iconbtn, section[data-view=cartas] .lt-pill, section[data-view=cartas] .lt-tab, section[data-view=cartas] .lt-back')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return { t: e.className.toString().slice(0, 24), w: Math.round(r.width * 10) / 10, h: Math.round(r.height) }; }).filter((x) => x.h < 44 || x.w < 43.9))`));
        t(`${w} px: portada y calendario con objetivos táctiles ≥ 44 px`, small.length === 0 && cal.length === 0, JSON.stringify([small.slice(0, 3), cal.slice(0, 3)]));
        await pg.goto('/#/cartas'); await waitCartas(pg, '.lt-home');
        const hs = JSON.parse(await pg.eval(`JSON.stringify([...document.querySelectorAll('section[data-view=cartas] [data-collection]')].map((a) => Math.round(a.getBoundingClientRect().height)))`));
        t(`${w} px: biblioteca compacta en móvil (5 tarjetas, ninguna vacía ni de más de 250 px)`, hs.length === 5 && hs.every((x) => x >= 120 && x <= 250), JSON.stringify(hs));
      }
    }
    await pg.viewport(...DESKTOP.slice(0, 2), DESKTOP[2]);
  });

  await run('lector sobre Inicio (reader-overlay)', async () => {
    // Contrato para Inicio: openLetterReader(letter, { backLabel, onClose }) sobre CUALQUIER vista, sin route-state ni el router de Cartas.
    await pg.viewport(...DESKTOP.slice(0, 2), DESKTOP[2]);
    await pg.prepare({ now: NOW, session: SESSION });
    await pg.goto('/'); await pg.waitFor("document.documentElement.dataset.view === 'home'", 15000); await pg.sleep(600);
    const hash0 = await hash(pg);
    const hist0 = await pg.eval('history.length');
    await pg.eval("document.querySelector('.zg-nav-top [data-nav=home]')?.focus()");
    const opener = await pg.eval('document.activeElement?.outerHTML.slice(0, 80)');
    const open = `(async () => {
      const c = await import('/app/letters/content.js'); await c.lettersContent.load();
      const l = c.lettersContent.forDate('2026-03-27', { today: '2026-12-02' })[0]; window.__lid = l.id;
      const m = await import('/app/letters/reader-overlay.js');
      window.__h = await m.openLetterReader(l, { backLabel: 'Volver a Inicio', onClose: () => { window.__closed = (window.__closed || 0) + 1; } });
      return l.id;
    })()`;
    pg.clearRequests();
    const lid = await pg.eval(open);
    await pg.waitFor("!!document.querySelector('dialog.lt-reader[open]')", 6000);
    const o = JSON.parse(await pg.eval(`JSON.stringify((() => { const d = document.querySelector('dialog.lt-reader[open]'); const lab = document.getElementById(d.getAttribute('aria-labelledby')); return {
      modal: d.matches(':modal'), title: lab?.textContent, labelOk: !!lab && d.contains(lab), back: d.querySelector('[data-reader-back]')?.textContent.trim(), body: d.querySelector('.lt-prose')?.textContent.length || 0,
      cartasMounted: !!document.querySelector('section[data-view=cartas] .lt-home, section[data-view=cartas] .lt-collection'), focus: document.activeElement === lab, ids: [...document.querySelectorAll('[id=lt-reader-title]')].length }; })())`));
    t('Inicio: el lector se abre como diálogo modal con título accesible, rótulo «Volver a Inicio» y el texto de la carta', o.modal && o.labelOk && /Día 131/.test(o.title) && o.back === 'Volver a Inicio' && o.body > 10 && o.focus, JSON.stringify(o));
    t('Inicio: no monta la vista de Cartas, no cambia el hash y añade SU entrada de historial (el estado lo marca)', !o.cartasMounted && (await hash(pg)) === hash0 && (await pg.eval('history.state && history.state.ztLetterReader')) === lid, `${await hash(pg)} state=${await pg.eval('JSON.stringify(history.state)')} h=${await pg.eval('history.length')}/${hist0}`);
    t('Inicio: marca la carta como leída solo en este dispositivo', await pg.eval(`(JSON.parse(localStorage.getItem('zamge.letters.read.v1') || '{}').read || {})[${JSON.stringify(lid)}] > 0`));
    t('Inicio: abrir el lector no hace peticiones a la tabla de cartas', pg.find({ path: /rest\/v1\/letters/ }).length === 0);
    await ESC(pg);
    await pg.waitFor("!document.querySelector('dialog.lt-reader[open]')", 4000);
    await pg.sleep(300);
    t('Inicio: Esc cierra el lector con su entrada de historial, avisa a onClose y deja el hash y la vista como estaban', (await hash(pg)) === hash0 && (await pg.eval('window.__closed')) === 1 && (await pg.eval("document.documentElement.dataset.view")) === 'home', `closed=${await pg.eval('window.__closed')} ${await hash(pg)}`);
    t('Inicio: al cerrar el foco vuelve a quien lo abrió', (await pg.eval('document.activeElement?.outerHTML.slice(0, 80)')) === opener, await pg.eval('document.activeElement?.outerHTML.slice(0, 80)'));
    // Segunda apertura: «Volver a Inicio» y el botón Atrás del navegador
    await pg.eval(open); await pg.waitFor("!!document.querySelector('dialog.lt-reader[open]')", 6000);
    t('Inicio: la segunda apertura reutiliza el mismo diálogo (no duplica el DOM)', (await count(pg, 'dialog.lt-reader')) === 1);
    await clickAt(pg, 'dialog.lt-reader [data-reader-back]');
    await pg.waitFor("!document.querySelector('dialog.lt-reader[open]')", 4000);
    t('Inicio: «Volver a Inicio» cierra el lector', (await pg.eval('window.__closed')) === 2 && (await hash(pg)) === hash0);
    await pg.eval(open); await pg.waitFor("!!document.querySelector('dialog.lt-reader[open]')", 6000);
    await pg.eval('history.back()');
    await pg.waitFor("!document.querySelector('dialog.lt-reader[open]')", 4000);
    t('Inicio: el botón Atrás del navegador cierra el lector sin salir de Inicio', (await pg.eval('window.__closed')) === 3 && (await hash(pg)) === hash0 && (await pg.eval("document.documentElement.dataset.view")) === 'home');
    // El lector de #/cartas y el de Inicio conviven: cada uno con su propio título (aria-labelledby no apunta al del otro)
    await pg.goto('/#/cartas?col=love-notes'); await waitCartas(pg, '.lt-notes'); await pg.sleep(300);
    await clickAt(pg, 'section[data-view=cartas] .lt-note'); await waitReader(pg);
    await ESC(pg); await pg.sleep(500);
    await pg.eval(open); await pg.waitFor("!!document.querySelector('dialog.lt-reader[open]')", 6000);
    const ids = JSON.parse(await pg.eval("JSON.stringify([...document.querySelectorAll('dialog.lt-reader')].map((d) => [d.open, d.getAttribute('aria-labelledby'), document.getElementById(d.getAttribute('aria-labelledby'))?.closest('dialog') === d]))"));
    t('lectores de #/cartas y de Inicio a la vez en el DOM: cada aria-labelledby apunta a SU título', ids.length === 2 && ids.every((x) => x[2]) && new Set(ids.map((x) => x[1])).size === 2, JSON.stringify(ids));
    await ESC(pg); await pg.sleep(500);
  });

  t('A: consola sin errores ni excepciones', noErrors(pg), JSON.stringify(pg.consoleLog.slice(0, 3)));
} finally { await pg.close(); }

/* ══ A2. Móvil táctil: lector inmersivo, volver al mismo mes y scroll ═════════════════════════════════════════════════ */
pg = await launch({ gzip: true });
try {
  await run('móvil', async () => {
    await pg.viewport(...MOBILE.slice(0, 2), MOBILE[2]);
    await pg.prepare({ now: NOW, session: SESSION });
    await pg.goto('/#/cartas?col=chapter-one&d=2026-03-12'); await waitCartas(pg, '.lt-cal'); await pg.sleep(300);
    t('móvil: el calendario abre en el mes de la fecha pedida y no abre el lector solo', (await text(pg, '.lt-cal__title')) === 'Marzo 2026' && !(await readerOpen(pg)));
    t('móvil: con un día con carta el panel no ocupa pantalla (la carta se lee en el lector)', await pg.eval(`getComputedStyle(document.querySelector('section[data-view=cartas] .lt-panel')).display === 'none' || document.querySelector('section[data-view=cartas] .lt-panel').hidden`));
    const y0 = await scrollCenter(pg, 'section[data-view=cartas] [data-date="2026-03-15"]');
    const expectId = await importIn(pg, 'content', "(m) => m.lettersContent.forDate('2026-03-15', { today: '2026-12-02' })[0].id");
    await tapAt(pg, 'section[data-view=cartas] [data-date="2026-03-15"]'); await waitReader(pg);
    t('móvil: tocar un día con carta abre el lector inmersivo con su entrada de historial', new RegExp(`letter=${expectId}`).test(await hash(pg)) && /d=2026-03-15/.test(await hash(pg)), await hash(pg));
    const fit = JSON.parse(await pg.eval(`JSON.stringify({ w: document.querySelector('dialog.lt-reader').getBoundingClientRect().width, h: document.querySelector('dialog.lt-reader').getBoundingClientRect().height, iw: innerWidth, ih: innerHeight, behind: Math.round(scrollY) })`));
    t('móvil: el lector ocupa toda la pantalla y la página de atrás no se mueve', fit.w === fit.iw && fit.h === fit.ih && Math.abs(fit.behind - y0) <= 2, JSON.stringify(fit));
    await shot(pg, 'lector-390');
    await tapAt(pg, 'dialog.lt-reader [data-reader-back]'); await waitReader(pg, false); await pg.sleep(300);
    t('móvil: «Volver al calendario» regresa al MISMO mes, al mismo punto de la página y con la fecha elegida', (await text(pg, '.lt-cal__title')) === 'Marzo 2026' && Math.abs((await scrollY(pg)) - y0) <= 2 && (await pg.eval('document.activeElement?.dataset.date')) === '2026-03-15' && !/letter=/.test(await hash(pg)), `${await text(pg, '.lt-cal__title')} y=${await scrollY(pg)}/${y0} foco=${await pg.eval('document.activeElement?.dataset.date')} ${await hash(pg)}`);
    await tapAt(pg, 'section[data-view=cartas] [data-date="2026-03-16"]'); await waitReader(pg);
    await pg.eval('history.back()'); await waitReader(pg, false); await pg.sleep(300);
    t('móvil: el botón atrás del navegador cierra el lector y deja el calendario donde estaba', (await text(pg, '.lt-cal__title')) === 'Marzo 2026' && Math.abs((await scrollY(pg)) - y0) <= 2 && /#\/cartas/.test(await hash(pg)), `y=${await scrollY(pg)}/${y0} ${await hash(pg)}`);
    await pg.eval('history.forward()'); await waitReader(pg); await pg.sleep(250);
    t('móvil: adelante vuelve a abrir esa misma carta', /d=2026-03-16/.test(await hash(pg)) && (await readerOpen(pg)));
    await pg.reload(); await waitReader(pg);
    t('móvil: recargar con el lector abierto abre esa carta directamente', /d=2026-03-16/.test(await hash(pg)) && /Día 1\d\d/.test(await text(pg, 'dialog.lt-reader .lt-paper__title')), await text(pg, 'dialog.lt-reader .lt-paper__title'));
    await ESC(pg); await waitReader(pg, false);
    // Un día sin carta: el panel SÍ aparece en móvil
    await pg.goto('/#/cartas?col=chapter-one&d=2026-11-17'); await waitCartas(pg, '.lt-cal'); await pg.sleep(300);
    const NO_LETTER = await importIn(pg, 'dates', '(m) => m.NO_LETTER_TEXT');
    t('móvil: un día sin carta muestra el mensaje honesto (no abre el lector)', !(await readerOpen(pg)) && (await text(pg, '.lt-panel')).includes(NO_LETTER) && (await pg.eval(`document.querySelector('section[data-view=cartas] .lt-panel').getClientRects().length > 0`)));
    // Enlace de notificación en móvil: directo a la carta
    await pg.goto('/?calendarDay=130&openCalendar=1'); await waitReader(pg); await pg.sleep(300);
    t('móvil: el enlace de una notificación abre directamente la carta de ese día', /d=2026-03-27/.test(await hash(pg)) && /letter=c1-131/.test(await hash(pg)), await hash(pg));
    await tapAt(pg, 'dialog.lt-reader [data-reader-close]'); await waitReader(pg, false);
    t('móvil: tras cerrar, el calendario queda en marzo de 2026 con el 27 elegido', (await text(pg, '.lt-cal__title')) === 'Marzo 2026' && (await pg.eval("document.querySelector('section[data-view=cartas] .lt-day.is-selected')?.dataset.date")) === '2026-03-27');
    // Colecciones con el dedo
    await pg.goto('/#/cartas'); await waitCartas(pg, '.lt-home');
    await pg.eval("document.querySelector('section[data-view=cartas] [data-collection=\"hugs\"]').scrollIntoView({ block: 'center' })"); await pg.sleep(200);
    await tapAt(pg, 'section[data-view=cartas] [data-collection="hugs"]'); await waitCartas(pg, '.lt-note');
    t('móvil: tocar una colección la abre (50 cartas)', (await count(pg, 'section[data-view=cartas] .lt-note')) === 50);
    await tapAt(pg, 'section[data-view=cartas] .lt-note'); await waitReader(pg);
    t('móvil: tocar una notita abre su lector', /letter=hug-001/.test(await hash(pg)));
    await shot(pg, 'lector-notita-390');
    await ESC(pg); await waitReader(pg, false);
    await pg.eval('history.back()'); await pg.sleep(400);
    await waitCartas(pg, '.lt-home');
    t('móvil: atrás desde una colección vuelve a la portada', (await hash(pg)) === '#/cartas');
  });
  t('A2: consola sin errores ni excepciones', noErrors(pg), JSON.stringify(pg.consoleLog.slice(0, 3)));
} finally { await pg.close(); }

/* ══ B. Esquema de cartas nuevas v2 simulado, con sesión ═══════════════════════════════════════════════════════════════ */
pg = await launch({ gzip: true, lettersSchema: 'v2', authed: true, letters: fixtures() });
try {
  await run('cartas nuevas', async () => {
    await pg.viewport(...DESKTOP.slice(0, 2), DESKTOP[2]);
    await pg.prepare({ now: NOW, session: SESSION });
    await pg.goto('/#/cartas'); await waitCartas(pg, '.lt-home');
    await pg.waitFor("document.querySelector('section[data-view=cartas] [data-collection=\"new-letters\"]')", 12000);
    const card = await text(pg, '[data-collection="new-letters"]');
    t('con el esquema: aparece la colección «Cartas nuevas» con las que ve esta persona (sin borradores ni programadas ajenas)', /Cartas nuevas/.test(card) && /5 cartas/.test(card) && (await count(pg, 'section[data-view=cartas] [data-collection]')) === 6 && !(await count(pg, 'section[data-view=cartas] .lt-library__note')), card);
    t('la lectura del esquema fue UNA petición y no hubo ninguna escritura', pg.find({ method: 'GET', path: /rest\/v1\/letters/ }).length >= 1 && pg.writes().filter((w) => /letters/.test(w.path || w.url || '')).length === 0);
    await shot(pg, 'portada-nuevas-1440', true);
    await clickAt(pg, 'section[data-view=cartas] [data-collection="new-letters"]').catch(() => pg.click('section[data-view=cartas] [data-collection="new-letters"]'));
    await waitCartas(pg, '.lt-nl');
    const titles = await pg.eval("[...document.querySelectorAll('section[data-view=cartas] .lt-nl__title')].map((e) => e.textContent)");
    t('la lista muestra las cartas visibles (la del otro programada y el borrador del otro NO)', titles.includes('Para ti, hoy') && titles.includes('Borrador de u1') && titles.includes('Ya publicada') && !titles.includes('Borrador de u2') && !titles.includes('Para el futuro'), titles.join(' | '));
    t('el borrador propio lleva su etiqueta y solo las propias tienen Editar y Borrar', (await count(pg, 'section[data-view=cartas] .lt-tag--draft')) === 1 && (await count(pg, 'section[data-view=cartas] [data-edit]')) === 4 && (await count(pg, 'section[data-view=cartas] [data-delete]')) === 4, `${await count(pg, 'section[data-view=cartas] [data-edit]')}`);

    const hostText = await text(pg, '.lt-nlhost');
    t('la lista no deja texto suelto («null») y la cabecera cuenta las cartas reales, no 0', !/\bnull\b|undefined/.test(hostText) && (await text(pg, '.lt-chead .lt-chip')) === '5 cartas', `${await text(pg, '.lt-chead .lt-chip')} · ${hostText.slice(0, 60)}`);

    // Escribir y guardar borrador
    await clickAt(pg, 'section[data-view=cartas] [data-write]');
    await pg.waitFor("document.querySelector('dialog.lt-editor[open]')", 8000);
    await pg.sleep(200);
    t('el editor es un diálogo modal con el foco en el título', (await pg.eval("document.activeElement?.id?.startsWith('lt-ed-title')")) && (await pg.eval("document.querySelector('dialog.lt-editor').matches(':modal')")));
    await clickText(pg, 'dialog.lt-editor', 'Publicar');
    t('publicar vacío muestra el error en un aviso (sin escribir nada)', /título/i.test(await text(pg, 'dialog.lt-editor .lt-ed__error')) && pg.writes().length === 0, await text(pg, 'dialog.lt-editor .lt-ed__error'));
    await type(pg, 'dialog.lt-editor input[type=text]', 'Carta de prueba');
    await type(pg, 'dialog.lt-editor textarea', 'Primera línea\nSegunda línea con <b>etiquetas</b> que no deben interpretarse.');
    await shot(pg, 'editor-1440');
    await clickText(pg, 'dialog.lt-editor', 'Guardar borrador');
    await pg.waitFor("!document.querySelector('dialog.lt-editor[open]')", 8000);
    await pg.sleep(500);
    const posts = pg.find({ method: 'POST', path: /rest\/v1\/letters/ });
    t('guardar borrador: una escritura real (POST) y la lista pasa a 6 con una etiqueta más de borrador', posts.length === 1 && (await count(pg, 'section[data-view=cartas] .lt-nl')) === 6 && (await count(pg, 'section[data-view=cartas] .lt-tag--draft')) === 2, `posts=${posts.length} n=${await count(pg, 'section[data-view=cartas] .lt-nl')}`);
    t('el texto con etiquetas se guarda y se muestra TAL CUAL (nada se interpreta)', (await pg.eval("[...document.querySelectorAll('section[data-view=cartas] .lt-nl__excerpt')].some((e) => e.textContent.includes('<b>etiquetas</b>'))")) && (await count(pg, 'section[data-view=cartas] .lt-nl b')) === 0);

    // Editar el borrador y publicarlo
    const editId = await pg.eval("[...document.querySelectorAll('section[data-view=cartas] .lt-nl')].find((li) => li.querySelector('.lt-nl__title').textContent === 'Carta de prueba').querySelector('[data-edit]').dataset.edit");
    await clickAt(pg, `section[data-view=cartas] [data-edit="${editId}"]`);
    await pg.waitFor("document.querySelector('dialog.lt-editor[open]')", 8000);
    t('editar un borrador abre el editor con su título y su texto', (await pg.eval("document.querySelector('dialog.lt-editor input[type=text]').value")) === 'Carta de prueba' && /Segunda línea/.test(await pg.eval("document.querySelector('dialog.lt-editor textarea').value")));
    await type(pg, 'dialog.lt-editor input[type=text]', ' (editada)');
    await clickText(pg, 'dialog.lt-editor', 'Publicar');
    await pg.waitFor("!document.querySelector('dialog.lt-editor[open]')", 8000); await pg.sleep(500);
    t('publicar: la etiqueta de borrador desaparece y hay escritura de actualización', (await count(pg, 'section[data-view=cartas] .lt-tag--draft')) === 1 && pg.writes().some((w) => w.method === 'PATCH'), `${await count(pg, 'section[data-view=cartas] .lt-tag--draft')}`);

    // Descartar con cambios pide confirmación
    const writesBefore = pg.writes().length;
    await clickAt(pg, 'section[data-view=cartas] [data-write]'); await pg.waitFor("document.querySelector('dialog.lt-editor[open]')", 8000);
    await type(pg, 'dialog.lt-editor input[type=text]', 'Algo a medias');
    await ESC(pg); await pg.sleep(500);
    t('Esc con texto escrito pregunta antes de descartar', /¿Descartar lo que escribiste\?/.test(await text(pg, 'dialog.gf-dialog--confirm')) && (await pg.eval("!!document.querySelector('dialog.lt-editor[open]')")));
    await clickText(pg, 'dialog.gf-dialog--confirm', 'Seguir escribiendo'); await pg.sleep(300);
    t('«Seguir escribiendo» conserva el editor y lo escrito', (await pg.eval("!!document.querySelector('dialog.lt-editor[open]')")) && (await pg.eval("document.querySelector('dialog.lt-editor input[type=text]').value")) === 'Algo a medias');
    await ESC(pg); await pg.sleep(400);
    await clickText(pg, 'dialog.gf-dialog--confirm', 'Descartar'); await pg.sleep(400);
    t('«Descartar» cierra el editor sin escribir nada', !(await pg.eval("!!document.querySelector('dialog.lt-editor[open]')")) && pg.writes().length === writesBefore);

    // Leer una carta nueva (autor real) y su estado
    const own = await pg.eval("document.querySelector('section[data-view=cartas] .lt-nl__link').dataset.letter");
    await clickAt(pg, `section[data-view=cartas] [data-letter="${own}"]`); await waitReader(pg);
    t('lector de una carta nueva: autor real del perfil y navegación por colección', /Escrita por/.test(await text(pg, 'dialog.lt-reader .lt-paper__author')) && /\d+ de \d+/.test(await text(pg, 'dialog.lt-reader .lt-reader__pos')), `${await text(pg, 'dialog.lt-reader .lt-paper__author')} · ${await text(pg, 'dialog.lt-reader .lt-reader__pos')}`);
    await ESC(pg); await waitReader(pg, false);

    // Borrar con confirmación
    const victim = await pg.eval("[...document.querySelectorAll('section[data-view=cartas] .lt-nl')].find((li) => li.querySelector('.lt-nl__title').textContent.startsWith('Carta de prueba')).querySelector('[data-delete]').dataset.delete");
    await clickAt(pg, `section[data-view=cartas] [data-delete="${victim}"]`); await pg.sleep(600);
    t('borrar pide confirmación explícita (diálogo propio, no el del navegador)', /¿Borrar esta carta\?/.test(await text(pg, 'dialog.gf-dialog--confirm')));
    await clickText(pg, 'dialog.gf-dialog--confirm', 'Conservarla'); await pg.sleep(300);
    t('«Conservarla» no borra nada', !pg.writes().some((w) => w.method === 'DELETE') && (await count(pg, 'section[data-view=cartas] .lt-nl')) === 6);
    await clickAt(pg, `section[data-view=cartas] [data-delete="${victim}"]`); await pg.sleep(600);
    await clickText(pg, 'dialog.gf-dialog--confirm', 'Borrar carta'); await pg.sleep(900);
    t('«Borrar carta» borra de verdad (DELETE) y la lista baja a 5', pg.writes().some((w) => w.method === 'DELETE') && (await count(pg, 'section[data-view=cartas] .lt-nl')) === 5, `${await count(pg, 'section[data-view=cartas] .lt-nl')}`);
  });

  await run('carta larga y textos del usuario', async () => {
    await pg.prepare({ now: NOW, session: SESSION });
    await pg.goto(`/#/cartas?col=new-letters&letter=${letterUuid(6)}`); await waitReader(pg);
    const m = JSON.parse(await pg.eval(`JSON.stringify((() => { const d = document.querySelector('dialog.lt-reader[open]'); return { sh: d.scrollHeight, ch: d.clientHeight, paras: d.querySelectorAll('.lt-prose p').length, last: d.querySelector('.lt-prose p:last-child')?.textContent.slice(0, 12) }; })())`));
    t('carta larga: 14 párrafos completos y el lector se desplaza de forma natural (sin cortar)', m.paras === 14 && m.sh > m.ch * 2 && m.last === 'Párrafo 14. ', JSON.stringify(m));
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 450, deltaX: 0, deltaY: 1500 }); await pg.sleep(500);
    const after = JSON.parse(await pg.eval(`JSON.stringify((() => { const d = document.querySelector('dialog.lt-reader[open]'); const bar = d.querySelector('.lt-reader__bar').getBoundingClientRect(); return { top: Math.round(d.scrollTop), scrolled: d.classList.contains('is-scrolled'), barTop: Math.round(bar.top), page: Math.round(scrollY) }; })())`));
    t('carta larga: rueda del ratón desplaza el lector, la barra queda fija arriba y la página de atrás no se mueve', after.top > 500 && after.scrolled && after.barTop === 0 && after.page === 0, JSON.stringify(after));
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 450, deltaX: 0, deltaY: 6000 }); await pg.sleep(500);
    t('carta larga: al final se alcanzan el pie y la navegación', await pg.eval(`(() => { const r = document.querySelector('dialog.lt-reader .lt-paper__foot').getBoundingClientRect(); return r.bottom <= innerHeight + 1; })()`));
    await shot(pg, 'lector-largo-1440');
    await ESC(pg); await waitReader(pg, false);

    await pg.goto(`/#/cartas?col=new-letters&letter=${letterUuid(7)}`); await waitReader(pg);
    const xss = JSON.parse(await pg.eval(`JSON.stringify({ title: document.querySelector('dialog.lt-reader .lt-paper__title').textContent, imgs: document.querySelectorAll('dialog.lt-reader img, dialog.lt-reader script, dialog.lt-reader b').length, flag: window.__xss ?? null, body: document.querySelector('dialog.lt-reader .lt-prose').textContent })`));
    t('textos del usuario con HTML/scripts: se muestran como texto, sin ejecutar nada', xss.flag === null && xss.imgs === 0 && xss.title.includes('<b>negrita</b>') && xss.body.includes('<script>'), JSON.stringify(xss).slice(0, 200));
    t('textos del usuario: los saltos de línea se conservan (white-space: pre-line)', (await pg.eval("getComputedStyle(document.querySelector('dialog.lt-reader .lt-prose p')).whiteSpace")) === 'pre-line');
    await ESC(pg); await waitReader(pg, false);
  });
  t('B: consola sin errores ni excepciones', noErrors(pg), JSON.stringify(pg.consoleLog.slice(0, 3)));
} finally { await pg.close(); }

/* ══ C. Sesión pero SIN las tablas de cartas nuevas (base de datos sin migrar) ═════════════════════════════════════════ */
pg = await launch({ gzip: true, authed: true });
try {
  await run('sin esquema', async () => {
    await pg.viewport(...DESKTOP.slice(0, 2), DESKTOP[2]);
    await pg.prepare({ now: NOW, session: SESSION });
    await pg.goto('/#/cartas'); await waitCartas(pg, '.lt-home');
    await pg.waitFor("document.querySelector('section[data-view=cartas] .lt-library__note')", 12000);
    t('sin esquema: nota discreta y honesta, sin tarjeta ni editor', /Escribir cartas nuevas se activará cuando se prepare la base de datos/.test(await text(pg, '.lt-library__note')) && (await count(pg, 'section[data-view=cartas] [data-collection="new-letters"]')) === 0 && (await count(pg, 'section[data-view=cartas] [data-write]')) === 0);
    const reads = pg.find({ path: /rest\/v1\/letters/ });
    t('sin esquema: una sola lectura de sondeo y ninguna escritura', reads.length === 1 && pg.writes().length === 0, `lecturas=${reads.length}`);
    await shot(pg, 'portada-sin-esquema-1440', true);
    pg.clearRequests();
    await pg.goto('/#/cartas'); await waitCartas(pg, '.lt-home');
    await pg.waitFor("document.querySelector('section[data-view=cartas] .lt-library__note')", 12000);
    t('al volver a entrar en la misma pestaña no se repite la lectura que ya dio 404', pg.find({ path: /rest\/v1\/letters/ }).length === 0, `${pg.find({ path: /rest\/v1\/letters/ }).length}`);
    await pg.goto('/#/cartas?col=new-letters'); await waitCartas(pg, '.lt-collection'); await pg.sleep(900);
    t('enlace directo a «Cartas nuevas» sin esquema: estado honesto y sin editor', /todavía no están disponibles/.test(await text(pg, '.lt-nlhost')) && (await count(pg, 'section[data-view=cartas] [data-write]')) === 0, await text(pg, '.lt-nlhost'));
    t('C: sin excepciones (el 404 esperado de la tabla ausente no es un error de la página)', noErrors(pg, (c) => /letters|404|Failed to load resource/i.test(c.text)), JSON.stringify(pg.consoleLog.filter((c) => !/letters|404/i.test(c.text)).slice(0, 3)));
  });
} finally { await pg.close(); }

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} comprobaciones, ${failed.length} fallo(s).`);
process.exit(failed.length ? 1 : 0);
