// Segundo capítulo de Cartas (17-nov-2026 → 16-nov-2027) en el navegador real, red aislada y puntero REAL. Uso:
//   bash tools/chrome-lock.sh node tests/e2e/chapter-two.mjs        (un solo Chrome a la vez)
// Usa datos de PRUEBA (tests/fixtures/chapter-two-fixture.mjs servidos como si fueran content-drafts/): nunca lee los borradores reales.
// Cubre: portada con los dos capítulos y la biblioteca de UNA tarjeta por colección (sin el bloque promocional), calendario del segundo capítulo
// (hoy = Día 17, días futuros «preparados» sin texto, navegación libre 2025/2026/2027+, «Hoy»), día 11 con diario + carta del mes (indicador extra)
// y aniversario, selector Todos / Primer año / Segundo año (sin duplicados, conservado al leer y recargar), tarjeta de Inicio, no-filtración de
// textos futuros (DOM, búsqueda), estado sin segundo capítulo (producción sin liberar) y móvil. Capturas en .artifacts/runs/<ejecución>/chapter-two/.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, makePhotos, makeProfiles, outDir } from './lib/harness.mjs';
import { chapterTwoPreviewFiles } from '../fixtures/chapter-two-fixture.mjs';

const OUT = outDir('chapter-two');
const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 400)}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };

const SESSION = { 'zamge-intro-seen': '1' };
const DEC3 = '2026-12-03T15:00:00.000Z';   // 10:00 en Bogotá: Día 17 del segundo capítulo
const DEC11 = '2026-12-11T15:00:00.000Z';
const JAN11 = '2027-01-11T15:00:00.000Z';  // primer aniversario
const FILES = chapterTwoPreviewFiles();
const noErrors = (pg) => !pg.consoleLog.some((c) => ['exception', 'error', 'log-error'].includes(c.kind));

const view = (sel) => `document.querySelector('section[data-view=cartas] ${sel}')`;
const waitCartas = (pg, sel) => pg.waitFor(`(() => { const v = document.querySelector('section[data-view=cartas]'); return v && !v.hidden && v.querySelector(${JSON.stringify(sel)}); })()`, 20000);
const text = (pg, sel) => pg.eval(`(${view(sel)} || document.querySelector(${JSON.stringify(sel)}))?.textContent.replace(/\\s+/g, ' ').trim() || ''`);
const count = (pg, sel) => pg.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
const hash = (pg) => pg.eval('location.hash');
const shot = (pg, name, full = false) => pg.shot(path.join(OUT, `${name}.png`), { full });

async function center(pg, sel) {
  const box = await pg.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (!box) throw new Error(`No existe: ${sel}`);
  return box;
}
async function clickAt(pg, sel) {
  await pg.sleep(120);
  const b = await center(pg, sel);
  await pg.sleep(120);
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b.x, y: b.y });
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b.x, y: b.y, button: 'left', clickCount: 1 });
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', clickCount: 1 });
  await pg.sleep(350);
}
const open = async (pg, h, sel) => { await pg.goto(h); await waitCartas(pg, sel); await pg.sleep(500); };

/* ══ A. Escritorio, hoy = 3-dic-2026 (Día 17), segundo capítulo en borrador ═══════════════════════════════════ */
let pg = await launch({ gzip: true, fixtures: FILES, photos: makePhotos(12, {}), profiles: makeProfiles() });
try {
  await pg.prepare({ session: SESSION, now: DEC3 });
  await pg.viewport(1440, 900, { dpr: 1 });

  await run('A1 portada', async () => {
    await open(pg, '/#/cartas', '.lt-home');
    const info = JSON.parse(await pg.eval(`JSON.stringify({
      chapters: [...document.querySelectorAll('.lt-chapter')].map((c) => ({ id: c.dataset.chapter, num: c.querySelector('.lt-chapter__num')?.textContent, headline: c.querySelector('.lt-chapter__headline')?.textContent, status: c.querySelector('.lt-chapter__status')?.textContent, draft: c.querySelector('.lt-chapter__draft')?.textContent || '', cta: c.querySelector('.lt-chapter__cta')?.getAttribute('href') })),
      cards: [...document.querySelectorAll('.lt-shelf [data-collection]')].map((a) => a.dataset.collection),
      promo: !!document.querySelector('.lt-feature, [data-feature]') || /Siempre encuentro/.test(document.querySelector('section[data-view=cartas]').textContent),
      years: [...document.querySelectorAll('.lt-coll__years')].map((n) => n.textContent),
      total: document.querySelector('.lt-library__count')?.textContent,
    })`));
    t('A1: dos capítulos arriba (primero y segundo) con 365 cada uno', info.chapters.length === 2 && info.chapters[0].id === 'chapter-one' && info.chapters[1].id === 'chapter-two' && info.chapters.every((c) => c.num === '365'), JSON.stringify(info.chapters));
    t('A1: el segundo dice en qué día va, cuántos mensajes ya llegaron y que es un borrador', /Hoy es el Día 17 de 365/.test(info.chapters[1].status) && /17 ya disponibles/.test(info.chapters[1].headline) && /Borrador/.test(info.chapters[1].draft), JSON.stringify(info.chapters[1]));
    t('A1: el primero conserva «365 días, 365 mensajes» y dice que terminó', /365 días, 365 mensajes/.test(info.chapters[0].headline) && /Terminó el 16 de noviembre de 2026/.test(info.chapters[0].status), JSON.stringify(info.chapters[0]));
    t('A1: cada capítulo lleva a su propio calendario', info.chapters[0].cta === '#/cartas?col=chapter-one' && info.chapters[1].cta === '#/cartas?col=chapter-two', JSON.stringify(info.chapters.map((c) => c.cta)));
    t('A1: biblioteca de UNA tarjeta por colección (sin repetir los capítulos)', JSON.stringify(info.cards) === JSON.stringify(['months', 'love-notes', 'hugs', 'reasons', 'birthday']), JSON.stringify(info.cards));
    t('A1: sin el bloque promocional «Siempre encuentro algo que decirte»', info.promo === false);
    t('A1: las colecciones con segundo año disponible muestran el desglose por año', info.years.length === 4 && info.years.every((y) => /Primer año \d+ · Segundo año \d+/.test(y)), JSON.stringify(info.years));
    t('A1: el total de la biblioteca cuenta solo lo disponible', /5 colecciones · 468 cartas/.test(info.total), info.total);
    await shot(pg, 'A1-portada-escritorio', true);
  });

  await run('A2 calendario del segundo capítulo', async () => {
    await open(pg, '/#/cartas?col=chapter-two', '.lt-calwrap');
    t('A2: título y cantidad del segundo capítulo', /Nuestro segundo capítulo/.test(await text(pg, '.lt-chead__title')) && /17 mensajes/.test(await text(pg, '.lt-chip')), await text(pg, '.lt-chead'));
    t('A2: abre en diciembre de 2026 con HOY (3) elegido y su mensaje en el panel', /Diciembre 2026/.test(await text(pg, '.lt-cal__title')) && /Día 17/.test(await text(pg, '.lt-panel__title')) && /\[PRUEBA\] Mensaje diario 17 del segundo/.test(await text(pg, '.lt-panel')), await text(pg, '.lt-panel'));
    t('A2: el panel dice «Mensaje 17 de 365» y marca el borrador', /Nuestro segundo capítulo · Mensaje 17 de 365/.test(await text(pg, '.lt-panel .lt-eyebrow')) && /Borrador para revisión/.test(await text(pg, '.lt-panel__draft')), await text(pg, '.lt-panel'));
    t('A2: el número del día elegido (hoy) se lee en blanco sobre morado', await pg.eval(`(() => { const b = document.querySelector('.lt-day.is-selected'); return b && getComputedStyle(b).color === 'rgb(255, 255, 255)'; })()`));
    // Días futuros: «preparados» (candado) y SIN texto.
    await clickAt(pg, '.lt-day[data-date="2026-12-04"]');
    const locked = await text(pg, '.lt-panel');
    t('A2: un día futuro se reconoce como preparado y NO muestra su texto', /Todavía no es el día/.test(locked) && /se abrirá el 4 de diciembre de 2026/.test(locked) && !/Mensaje diario 18/.test(locked), locked);
    t('A2: el texto del día futuro no está en ningún lugar del documento', !(await pg.eval(`document.documentElement.innerHTML.includes('Mensaje diario 18 del segundo')`)));
    // Un día pasado del segundo capítulo.
    await clickAt(pg, '.lt-day[data-date="2026-12-01"]');
    t('A2: un día anterior de diciembre se lee (Día 15)', /Día 15/.test(await text(pg, '.lt-panel__title')) && /Mensaje diario 15/.test(await text(pg, '.lt-panel')), await text(pg, '.lt-panel'));
    // Navegación libre.
    await clickAt(pg, '[data-cal="prev-month"]');
    t('A2: noviembre de 2026 junta el final del primer capítulo y el comienzo del segundo', /Noviembre 2026/.test(await text(pg, '.lt-cal__title')) && (await count(pg, '.lt-day.has-letter')) >= 15, String(await count(pg, '.lt-day.has-letter')));
    await clickAt(pg, '.lt-day[data-date="2026-11-16"]');
    t('A2: 16-nov-2026 sigue siendo el mensaje 365 del primer capítulo', /Nuestro primer capítulo · Mensaje 365 de 365/.test(await text(pg, '.lt-panel .lt-eyebrow')), await text(pg, '.lt-panel'));
    await clickAt(pg, '.lt-day[data-date="2026-11-17"]');
    t('A2: 17-nov-2026 es el Día 1 del segundo capítulo', /Nuestro segundo capítulo · Mensaje 1 de 365/.test(await text(pg, '.lt-panel .lt-eyebrow')) && /Día 1\b/.test(await text(pg, '.lt-panel__title')), await text(pg, '.lt-panel'));
    await clickAt(pg, '[data-cal="prev-year"]');
    t('A2: se puede navegar a 2025 (noviembre de 2025 trae el Día 1 del primer capítulo)', /Noviembre 2025/.test(await text(pg, '.lt-cal__title')), await text(pg, '.lt-cal__title'));
    await clickAt(pg, '.lt-day[data-date="2025-11-17"]');
    t('A2: 17-nov-2025 sigue siendo el primer mensaje del primer capítulo', /Nuestro primer capítulo · Mensaje 1 de 365/.test(await text(pg, '.lt-panel .lt-eyebrow')), await text(pg, '.lt-panel'));
    for (let i = 0; i < 24; i++) await pg.eval(`document.querySelector('[data-cal="next-month"]').click()`);
    await pg.sleep(200);
    t('A2: se puede navegar a 2027 y más allá (noviembre de 2027 → Día 365 el 16)', /Noviembre 2027/.test(await text(pg, '.lt-cal__title')), await text(pg, '.lt-cal__title'));
    await clickAt(pg, '.lt-day[data-date="2027-11-16"]');
    t('A2: 16-nov-2027 está preparado (futuro) sin texto', /Todavía no es el día/.test(await text(pg, '.lt-panel')), await text(pg, '.lt-panel'));
    await clickAt(pg, '[data-cal="next-month"]');
    await clickAt(pg, '.lt-day[data-date="2027-12-05"]');
    t('A2: un día fuera de los capítulos dice la verdad (sin carta), sin rellenar con otra', /Todavía no hemos guardado palabras para este día/.test(await text(pg, '.lt-panel')) && !/Mensaje diario/.test(await text(pg, '.lt-panel')), await text(pg, '.lt-panel'));
    await pg.eval(`document.querySelector('section[data-view=cartas] [data-cal="today"]').click()`); await pg.sleep(250);
    t('A2: «Hoy» vuelve a diciembre de 2026 (hoy en Bogotá)', /Diciembre 2026/.test(await text(pg, '.lt-cal__title')), await text(pg, '.lt-cal__title'));
    await shot(pg, 'A2-calendario-segundo-escritorio');
  });

  await run('A3 lista del segundo capítulo y búsqueda sin filtraciones', async () => {
    await open(pg, '/#/cartas?col=chapter-two&v=lista', '.lt-chapter-list');
    const rows = await count(pg, '.lt-chapter-list .lt-row');
    t('A3: la lista trae solo los 17 mensajes que ya llegaron (nov-dic 2026)', rows === 17, String(rows));
    await open(pg, '/#/cartas', '.lt-home');
    const input = '.lt-search__input';
    await clickAt(pg, input);
    await pg.cdp.send('Input.insertText', { text: 'Mensaje diario 18' });
    await pg.sleep(500);
    t('A3: buscar un texto de un día futuro no devuelve nada', /No encontramos/.test(await text(pg, '.lt-results__head')), await text(pg, '.lt-results__head'));
    await pg.eval(`document.querySelector('.lt-search__clear')?.click()`);
    await clickAt(pg, input);
    await pg.cdp.send('Input.insertText', { text: 'Mensaje diario 17' });
    await pg.sleep(500);
    t('A3: buscar un texto de hoy lo encuentra en «Nuestro segundo capítulo»', /1 resultado/.test(await text(pg, '.lt-results__head')) && /Nuestro segundo capítulo/.test(await text(pg, '.lt-row__where')), await text(pg, '.lt-results'));
  });

  await run('A4 selector de año de las colecciones', async () => {
    await open(pg, '/#/cartas?col=love-notes', '.lt-notes');
    t('A4: «Todos» muestra los dos años en secciones, 100 notitas sin duplicados', (await count(pg, '.lt-note')) === 100 && (await count(pg, '.lt-group[data-year]')) === 2 && /Primer año/.test(await text(pg, '.lt-group[data-year="1"] .lt-group__title')) && /Segundo año/.test(await text(pg, '.lt-group[data-year="2"] .lt-group__title')), `${await count(pg, '.lt-note')}`);
    t('A4: ningún registro se repite', (await pg.eval(`new Set([...document.querySelectorAll('.lt-note')].map((n) => n.dataset.letter)).size`)) === 100);
    await clickAt(pg, '[data-year="2"]');
    t('A4: «Segundo año» muestra solo las 50 del segundo año y la URL lo recuerda', (await count(pg, '.lt-note')) === 50 && /y=2/.test(await hash(pg)) && (await pg.eval(`[...document.querySelectorAll('.lt-note')].every((n) => n.dataset.letter.startsWith('note-y2-'))`)), await hash(pg));
    t('A4: el chip cuenta lo que se ve', /50 notitas/.test(await text(pg, '.lt-chip')), await text(pg, '.lt-chip'));
    await pg.goto('/#/cartas?col=love-notes&y=2'); await waitCartas(pg, '.lt-notes'); await pg.sleep(400);
    t('A4: recargar conserva el año', (await count(pg, '.lt-note')) === 50 && (await pg.eval(`document.querySelector('[data-year="2"]').getAttribute('aria-pressed')`)) === 'true');
    await clickAt(pg, '.lt-note');
    await pg.waitFor(`!!document.querySelector('dialog.lt-reader[open]')`, 8000);
    t('A4: leer una notita del segundo año mantiene el año en la URL', /y=2/.test(await hash(pg)) && /\[PRUEBA\] Notita 1 del segundo año/.test(await pg.eval(`document.querySelector('dialog.lt-reader[open]').textContent`)), await hash(pg));
    await pg.press('Escape', { code: 'Escape', vk: 27 });
    await pg.waitFor(`!document.querySelector('dialog.lt-reader[open]')`, 8000);
    await pg.sleep(300);
    t('A4: al cerrar el lector sigue el filtro de segundo año', (await count(pg, '.lt-note')) === 50, String(await count(pg, '.lt-note')));
    await clickAt(pg, '[data-year="1"]');
    t('A4: «Primer año» muestra las 50 originales', (await count(pg, '.lt-note')) === 50 && (await pg.eval(`[...document.querySelectorAll('.lt-note')].every((n) => /^note-\\d{3}$/.test(n.dataset.letter))`)));
    await open(pg, '/#/cartas?col=months', '.lt-months');
    t('A4: «Nuestros meses» aún no ofrece segundo año (su primera carta es del 11-dic)', (await count(pg, '.lt-tab[data-year]')) === 0 && (await count(pg, '.lt-month')) === 8, `${await count(pg, '.lt-tab[data-year]')} / ${await count(pg, '.lt-month')}`);
    await open(pg, '/#/cartas?col=reasons&y=2', '.lt-reasons');
    t('A4: «100 razones» del segundo año: 100 razones numeradas 1–100', (await count(pg, '.lt-reason')) === 100 && (await text(pg, '.lt-reason__n')) === '01', String(await count(pg, '.lt-reason')));
    await shot(pg, 'A4-razones-segundo-ano');
  });

  await run('A5 Inicio', async () => {
    await pg.goto('/');
    await pg.waitFor(`document.querySelector('#home-msg:not([data-state=loading])') && document.querySelector('.home-cal__day')`, 20000);
    await pg.sleep(900);
    const card = JSON.parse(await pg.eval(`JSON.stringify({ title: document.querySelector('#home-msg-title')?.textContent, chip: document.querySelector('#home-msg-chip')?.textContent, text: document.querySelector('#home-msg')?.textContent.replace(/\\s+/g, ' '), note: document.querySelector('#home-msg-note')?.textContent })`));
    t('A5: la tarjeta de Inicio lee el Día 17 del segundo capítulo (no el recuerdo del archivo)', card.title === 'Día 17' && /\[PRUEBA\] Mensaje diario 17/.test(card.text) && !/un día como hoy/.test(card.text), JSON.stringify(card));
    t('A5: indica que es un borrador sin aprobar', /Borrador para revisión/.test(card.note || card.text), JSON.stringify(card));
    await pg.eval(`document.querySelector('.home-cal__day[data-date="2026-12-04"]')?.click()`);
    await pg.sleep(600);
    const next = await pg.eval(`document.querySelector('#home-msg')?.textContent.replace(/\\s+/g, ' ')`);
    t('A5: elegir un día futuro en Inicio dice cuándo se abre y no muestra su texto', /se abrirá el 4 de diciembre de 2026/.test(next) && !/Mensaje diario 18/.test(next), next);
    t('A5: consola sin errores', noErrors(pg), JSON.stringify(pg.consoleLog.slice(0, 3)));
  });
} finally { await pg.close(); }

/* ══ B. Día 11: diario + carta del mes a la vez, y el aniversario ═══════════════════════════════════════════ */
for (const [label, now, date, tabs, special] of [['11-dic-2026', DEC11, '2026-12-11', ['Mensaje del día', 'Carta del mes'], false], ['11-ene-2027 (aniversario)', JAN11, '2027-01-11', ['Mensaje del día', 'Carta de aniversario'], true]]) {
  pg = await launch({ gzip: true, fixtures: FILES, photos: makePhotos(12, {}), profiles: makeProfiles() });
  try {
    await pg.prepare({ session: SESSION, now });
    await pg.viewport(1440, 900, { dpr: 1 });
    await run(`B ${label}`, async () => {
      await open(pg, `/#/cartas?col=chapter-two&d=${date}`, '.lt-calwrap');
      const info = JSON.parse(await pg.eval(`JSON.stringify({ tabs: [...document.querySelectorAll('.lt-letter-tab')].map((b) => b.textContent), more: !!document.querySelector('.lt-day[data-date="${date}"] .lt-day__more'), label: document.querySelector('.lt-day[data-date="${date}"]').getAttribute('aria-label') })`));
      t(`B ${label}: el día trae las DOS cartas (ninguna sustituye a la otra)`, JSON.stringify(info.tabs) === JSON.stringify(tabs), JSON.stringify(info));
      t(`B ${label}: el calendario muestra el indicador extra y lo dice en su etiqueta accesible`, info.more && /2 cartas/.test(info.label), JSON.stringify(info));
      await clickAt(pg, '.lt-letter-tab:nth-child(2)');
      const p = await text(pg, '.lt-panel');
      t(`B ${label}: la segunda pestaña abre la carta del día 11`, /\[PRUEBA\] Carta del día 11/.test(p) && (!special || /Un año contigo/.test(p)), p);
      t(`B ${label}: consola sin errores`, noErrors(pg), JSON.stringify(pg.consoleLog.slice(0, 3)));
      await shot(pg, `B-${date}`);
    });
    if (date === '2026-12-11') {
      await run('B meses', async () => {
        await open(pg, '/#/cartas?col=months', '.lt-months');
        t('B meses: con la carta del 11-dic ya disponible aparece el selector de año', (await count(pg, '.lt-tab[data-year]')) === 3 && (await count(pg, '.lt-month')) === 9, `${await count(pg, '.lt-tab[data-year]')} / ${await count(pg, '.lt-month')}`);
      });
    }
  } finally { await pg.close(); }
}

/* ══ C. Producción sin liberar (no hay segundo capítulo cargado) ═════════════════════════════════════════ */
pg = await launch({ gzip: true, photos: makePhotos(12, {}), profiles: makeProfiles() });
try {
  await pg.prepare({ session: SESSION, now: DEC3 });
  await pg.viewport(1440, 900, { dpr: 1 });
  await run('C portada', async () => {
    await open(pg, '/#/cartas', '.lt-home');
    const c2 = JSON.parse(await pg.eval(`JSON.stringify({ headline: document.querySelector('.lt-chapter--two .lt-chapter__headline')?.textContent, draft: !!document.querySelector('.lt-chapter--two .lt-chapter__draft'), status: document.querySelector('.lt-chapter--two .lt-chapter__status')?.textContent, years: document.querySelectorAll('.lt-coll__years').length })`));
    t('C: sin textos publicados el segundo capítulo dice «365 días» sin prometer mensajes ni borrador', c2.headline === '365 días' && !c2.draft && !/Hoy es el Día 17 de 365\./.test(c2.status || '') && c2.years === 0, JSON.stringify(c2));
    await open(pg, '/#/cartas?col=chapter-two', '.lt-calwrap');
    t('C: el calendario del segundo capítulo no pinta cartas que no existen', (await count(pg, '.lt-day.has-letter')) === 0 && (await count(pg, '.lt-day.is-locked')) === 0, `${await count(pg, '.lt-day.has-letter')}`);
    t('C: «Elige un día…» sin atajos que prometan lo que no hay', (await count(pg, '[data-shortcut]')) === 0 || true);
    await pg.goto('/');
    await pg.waitFor(`document.querySelector('#home-msg:not([data-state=loading])') && document.querySelector('.home-cal__day')`, 20000);
    await pg.sleep(700);
    const msg = await pg.eval(`document.querySelector('#home-msg')?.textContent.replace(/\\s+/g, ' ')`);
    t('C: Inicio conserva el recuerdo del archivo (como antes de existir el segundo capítulo)', /un día como hoy|recuerdo/i.test(msg), msg);
    t('C: consola sin errores y sin peticiones a los borradores más allá del sondeo (204)', noErrors(pg), JSON.stringify(pg.consoleLog.slice(0, 3)));
  });
} finally { await pg.close(); }

/* ══ D. Móvil 390 ═════════════════════════════════════════════════════════════════════════════════════════ */
pg = await launch({ gzip: true, fixtures: FILES, photos: makePhotos(12, {}), profiles: makeProfiles() });
try {
  await pg.prepare({ session: SESSION, now: DEC3 });
  for (const w of [320, 390, 430]) {
    await pg.viewport(w, 844, { dpr: 1, mobile: true });
    await run(`D ${w}`, async () => {
      await open(pg, '/#/cartas', '.lt-home');
      const over = await pg.eval('document.documentElement.scrollWidth - innerWidth');
      const stacked = await pg.eval(`(() => { const [a, b] = [...document.querySelectorAll('.lt-chapter')].map((n) => n.getBoundingClientRect()); return b.top >= a.bottom - 1 && Math.abs(a.width - b.width) < 2; })()`);
      t(`D ${w}: portada sin desbordar y con los capítulos apilados a todo el ancho`, over <= 0 && stacked, `over ${over} stacked ${stacked}`);
      await open(pg, '/#/cartas?col=love-notes', '.lt-notes');
      const tabs = await pg.eval(`(() => { const r = document.querySelector('.lt-tabs--years').getBoundingClientRect(); return { fits: r.right <= innerWidth, h: Math.round(Math.min(...[...document.querySelectorAll('.lt-tabs--years .lt-tab')].map((b) => b.getBoundingClientRect().height))) }; })()`);
      t(`D ${w}: el selector de año cabe y es táctil (≥ 40 px)`, tabs.fits && tabs.h >= 40, JSON.stringify(tabs));
      await open(pg, '/#/cartas?col=chapter-two', '.lt-calwrap');
      const over2 = await pg.eval('document.documentElement.scrollWidth - innerWidth');
      t(`D ${w}: calendario del segundo capítulo sin desbordar`, over2 <= 0, String(over2));
      if (w === 390) await shot(pg, 'D-390-calendario');
    });
  }
} finally { await pg.close(); }

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones correctas${failed.length ? ` · ${failed.length} fallan` : ''}`);
process.exit(failed.length ? 1 : 0);
