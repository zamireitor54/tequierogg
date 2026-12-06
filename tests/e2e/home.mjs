// Inicio (dirección definitiva): composición por ancho, «Palabras para mi niña» ligada a UNA fecha elegida en el calendario (carta real, recuerdo de
// hoy, día sin carta, carta que aún no llega; sin abrir ninguna página), navegación de mes/año, lector de Cartas abierto sobre Inicio con la fecha
// conservada, Cuadernos abierto sobre Inicio, accesos rápidos, pequeños detalles, móvil y rendimiento (sin «Momentos que guardamos», sin Universo, sin
// la interfaz de Cartas ni datos de Cuadernos hasta que se necesitan). Todo simulado con el arnés de tests/e2e/lib. Uso: node tests/e2e/home.mjs
import { launch, makePhotos, makeProfiles, outDir } from './lib/harness.mjs';
import { makeDiary, DIARY_PROFILES } from './lib/mock-notes.mjs';

const OUT = outDir('home');
const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 300)}`); };
const shot = async (pg, name, full = true) => { try { await pg.shot(`${OUT}/${name}.png`, { full }); } catch (e) { console.log('(captura omitida)', name, e.message); } };
const J = (v) => JSON.stringify(v);

const pg = await launch({ authed: true, photos: makePhotos(12, {}), profiles: makeProfiles(), notes: makeDiary(), gzip: true });
const ev = (s) => pg.eval(s);
const box = async (sel) => JSON.parse(await ev(`JSON.stringify((() => { const e = document.querySelector(${J(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top + scrollY, b: r.bottom + scrollY, w: r.width, h: r.height }; })())`));
const ready = async () => { await pg.waitFor(`document.querySelector('#home-msg:not([data-state=loading])') && document.querySelector('#home-time-sub').textContent.trim() && document.querySelector('.home-cal__day')`, 20000); await pg.sleep(500); };
const open = async (now) => { await pg.prepare({ session: { 'zamge-intro-seen': '1' }, ...(now ? { now } : {}) }); await pg.goto('/'); await ready(); };
const readerOpen = () => ev(`!!document.querySelector('dialog.lt-reader[open]')`);
const hash = () => ev('location.hash');
const atHome = async () => ['', '#/'].includes(await hash());
// Pulsación sin desplazar la página (pg.click hace scrollIntoView): enfoca el botón como lo haría un toque y lo activa.
const tap = (sel) => ev(`(() => { const e = document.querySelector(${J(sel)}); e.focus({ preventScroll: true }); e.click(); return true; })()`);
// Fecha elegida: fundido de salida 150 ms + cambio de alto 200 ms + fundido de entrada 200 ms.
const SETTLE = 560;
const day = (d) => ev(`document.querySelector('.home-cal__day[data-date="${d}"]').click()`);
const sel = () => ev(`document.querySelector('.home-cal__day.is-selected')?.dataset.date || null`);
const calTitle = () => ev(`document.querySelector('#home-cal-title').textContent`);
const cal = async (kind) => { await ev(`document.querySelector('[data-cal="${kind}"]').click()`); await pg.sleep(SETTLE); };
const card = async () => JSON.parse(await ev(`(() => { const q = (s) => document.querySelector(s); const vis = (e) => !!e && !e.hidden; return JSON.stringify({ state: q('#home-msg').dataset.state, title: q('#home-msg-title').textContent, chip: vis(q('#home-msg-chip')) ? q('#home-msg-chip').textContent : '', date: vis(q('#home-msg-date')) ? q('#home-msg-date').textContent : '', dateKey: vis(q('#home-msg-date')) ? q('#home-msg-date').getAttribute('datetime') : null, read: vis(q('#home-msg-read')) ? q('#home-msg-read').textContent : '', text: q('#home-msg-text').innerText.replace(/\\s+/g, ' ').trim(), note: vis(q('#home-msg-note')) ? q('#home-msg-note').textContent : '', cta: vis(q('#home-msg-cta')), goto: vis(q('#home-msg-goto')) ? { label: q('#home-msg-goto').textContent.trim(), date: q('#home-msg-goto').dataset.date } : null, back: vis(q('#home-msg-back')), picks: [...document.querySelectorAll('.home-msg__pick')].map((b) => b.textContent + ':' + b.getAttribute('aria-pressed')), swapping: q('#home-msg').classList.contains('is-swapping'), h: Math.round(q('#home-msg').getBoundingClientRect().height) }); })()`));
// ¿La tarjeta y el calendario hablan de la MISMA fecha? (carta → su fecha; recuerdo → es hoy; vacío/aún no llega → el título es esa fecha)
const coherent = async () => ev(`(async () => { const { formatDateKey, bogotaDateKey } = await import('/app/letters/dates.js'); const q = (s) => document.querySelector(s); const sel = q('.home-cal__day.is-selected')?.dataset.date; const st = q('#home-msg').dataset.state; if (!sel) return false; if (st === 'letter') return q('#home-msg-date').getAttribute('datetime') === sel; if (st === 'memory') return sel === bogotaDateKey(); return q('#home-msg-title').textContent === formatDateKey(sel, 'long'); })()`);

try {
  /* ── 1. Estructura: lo que debe estar y lo que ya no ─────────────────────────────────────── */
  await pg.viewport(1440, 900, { dpr: 1 });
  await open('2026-12-03T10:00:00-05:00');
  t('no existe «Momentos que guardamos» (ni su lista, paginador o tarjetas)', !(await ev(`!!document.querySelector('#home-memories, #home-memories-section, .home-memory, .home-pager, .home-memories') || /Momentos que guardamos/.test(document.querySelector('#view-home').textContent)`)));
  t('no hay enlaces ni accesos a Universo en Inicio', !(await ev(`!!document.querySelector('#view-home a[href*="universo"], #view-home [data-nav="universo"]') || /Universo/.test(document.querySelector('#view-home').textContent)`)));
  t('se conservan: frase principal, foto con dedicatoria, saludo, Un recuerdo contigo, tiempo juntos y pequeños detalles', await ev(`(() => { const v = document.querySelector('#view-home'); return /Qué bonito es coincidir contigo\\./.test(v.querySelector('.home-title').textContent) && !!v.querySelector('.home-photo__frame img') && !!v.querySelector('.home-dedication').textContent.trim() && /mi niña/.test(v.querySelector('#home-greeting').textContent) && !!v.querySelector('.home-recuerdo') && !!v.querySelector('#home-time') && /Pequeños detalles para ti/.test(v.textContent); })()`));
  t('un solo <h1> en la vista y todos los enlaces y botones tienen nombre', await ev(`document.querySelectorAll('#view-home h1').length === 1 && [...document.querySelectorAll('#view-home a, #view-home button')].every((e) => (e.textContent.trim() || e.getAttribute('aria-label')))`));

  /* ── 2. Mensaje del día: una carta real, con su fecha, nunca inventada ───────────────────── */
  const cardOf = () => ev(`JSON.stringify({ state: document.querySelector('#home-msg').dataset.state, label: document.querySelector('.home-msg__label').textContent, title: document.querySelector('#home-msg-title').textContent, chip: document.querySelector('#home-msg-chip').hidden ? '' : document.querySelector('#home-msg-chip').textContent, date: document.querySelector('#home-msg-date').hidden ? '' : document.querySelector('#home-msg-date').textContent, text: document.querySelector('#home-msg-text').innerText, cta: document.querySelector('#home-msg-cta').textContent.trim(), href: document.querySelector('#home-msg-cta').getAttribute('href') })`);
  const original = (id) => ev(`(async () => { const { lettersContent } = await import('/app/letters/content.js'); await lettersContent.load(); const l = lettersContent.byId(${J(id)}); return l ? l.body.replace(/\\s+/g, ' ') : null; })()`);

  let c = JSON.parse(await cardOf());
  t('fuera del primer capítulo (3-dic-2026): «Un recuerdo para leer hoy» con la fecha ORIGINAL', c.state === 'memory' && c.chip === 'Un recuerdo para leer hoy' && c.date === '3 de diciembre de 2025' && c.title === 'Día 17', J(c));
  t('rótulo «Palabras para mi niña ♡» y acción «Leer mi mensajito»', c.label === 'Palabras para mi niña ♡' && c.cta === 'Leer mi mensajito', J(c));
  const body = await original('c1-017');
  t('el extracto es el texto original de la carta (nada inventado ni reescrito)', !!body && body.includes(c.text.replace(/\s+/g, ' ').replace(/ …$/, '').trim()), J({ c, body: body && body.slice(0, 80) }));
  await shot(pg, 'inicio-memoria-1440');

  await open('2026-03-01T12:00:00-05:00');
  c = JSON.parse(await cardOf());
  t('durante el capítulo (1-mar-2026): el mensaje de ese día, sin rótulo de recuerdo', c.state === 'letter' && c.title === 'Día 105' && c.chip === 'Para hoy' && c.date === '1 de marzo de 2026', J(c));
  await open('2026-04-11T09:00:00-05:00');
  c = JSON.parse(await cardOf());
  t('el día 11 (11-abr-2026): la carta mensual gana al mensaje del capítulo', c.state === 'letter' && c.title === 'Feliz mes, mi cielo' && c.date === '11 de abril de 2026', J(c));
  t('el extracto de la carta mensual sigue siendo texto original, en párrafos', c.text.length > 100 && (await original('monthly-2026-04')).includes(c.text.replace(/\s+/g, ' ').replace(/ …$/, '').split('\n')[0].trim().slice(0, 60)));
  await open('2026-12-03T23:59:00-05:00');
  const lateNight = JSON.parse(await cardOf());
  await open('2026-12-03T00:01:00-05:00');
  const earlyMorning = JSON.parse(await cardOf());
  t('la elección es estable todo el día de Bogotá (00:01 y 23:59 → la misma carta)', lateNight.title === earlyMorning.title && lateNight.text === earlyMorning.text, J({ lateNight, earlyMorning }));
  await open('2026-12-04T00:01:00-05:00');
  t('y cambia a la medianoche de Bogotá', JSON.parse(await cardOf()).title !== lateNight.title);

  /* ── 3. Calendario compacto ──────────────────────────────────────────────────────────────── */
  await open('2026-04-11T09:00:00-05:00');
  const calInfo = JSON.parse(await ev(`(async () => {
    const { lettersContent } = await import('/app/letters/content.js'); await lettersContent.load();
    const days = [...document.querySelectorAll('.home-cal__day')];
    const withHeart = days.filter((d) => d.querySelector('.home-cal__heart')).map((d) => d.dataset.date);
    const expected = days.filter((d) => lettersContent.forDate(d.dataset.date, { today: '2026-04-11' }).length > 0).map((d) => d.dataset.date);
    return JSON.stringify({ title: document.querySelector('#home-cal-title').textContent, rows: document.querySelectorAll('.home-cal__grid [role=row]').length - 1, days: days.length, today: days.filter((d) => d.classList.contains('is-today')).map((d) => d.dataset.date), special: days.filter((d) => d.classList.contains('is-special')).map((d) => d.dataset.date), withHeart: withHeart.length, same: JSON.stringify(withHeart) === JSON.stringify(expected), currentLabel: days.find((d) => d.classList.contains('is-today'))?.getAttribute('aria-label') });
  })()`));
  t('escritorio: mes completo en 6 filas fijas con título «Abril 2026»', calInfo.title === 'Abril 2026' && calInfo.rows === 6 && calInfo.days === 42, J(calInfo));
  t('hoy está identificado (aro, aria-current y etiqueta) y la fecha especial (día 11) se distingue', J(calInfo.today) === J(['2026-04-11']) && calInfo.special.includes('2026-04-11') && /hoy/.test(calInfo.currentLabel) && /Nuestro mes/.test(calInfo.currentLabel), J(calInfo));
  t('el corazón aparece exactamente en los días con carta que ya llegó (ni futuros ni vacíos)', calInfo.withHeart > 10 && calInfo.same, J(calInfo));
  t('«Nuestra biblioteca» + accesos a Nuestro primer capítulo y Nuestros meses; «Cartas nuevas» oculto sin esquema', await ev(`(() => { const a = (s) => document.querySelector(s); return a('.home-cal__libbtn').getAttribute('href') === '#/cartas' && a('.home-chip[href="#/cartas?col=chapter-one"]') && a('.home-chip[href="#/cartas?col=months"]') && a('#home-chip-new').hidden; })()`));
  await pg.click('.home-cal__btn[data-cal="prev"]'); await pg.sleep(300);
  t('cambiar de mes: «Marzo 2026»; «Hoy» vuelve a abril', (await ev(`document.querySelector('#home-cal-title').textContent`)) === 'Marzo 2026');
  await pg.click('.home-cal__btn[data-cal="next"]'); await pg.click('.home-cal__btn[data-cal="next"]'); await pg.sleep(300);
  t('y hacia adelante: «Mayo 2026» sin corazones (aún no llegan)', (await ev(`document.querySelector('#home-cal-title').textContent`)) === 'Mayo 2026' && !(await ev(`!!document.querySelector('.home-cal__day .home-cal__heart')`)));
  await pg.click('.home-cal__btn[data-cal="today"]'); await pg.sleep(300);
  t('«Hoy» regresa al mes actual', (await ev(`document.querySelector('#home-cal-title').textContent`)) === 'Abril 2026');
  await pg.click('.home-cal__day[data-date="2026-04-12"]'); await pg.sleep(SETTLE);
  t('elegir un día no abre nada (ni lector ni cambio de ruta)', !(await readerOpen()) && (await atHome()), await hash());
  // Teclado: foco móvil y flechas (las flechas también eligen el día)
  await ev(`document.querySelector('.home-cal__day[tabindex="0"]').focus()`);
  await pg.press('ArrowRight', { code: 'ArrowRight', vk: 39 }); await pg.sleep(200);
  t('teclado: un solo tabindex=0 y las flechas mueven el foco y la selección', (await ev(`document.querySelectorAll('.home-cal__day[tabindex="0"]').length`)) === 1 && (await ev(`document.activeElement.dataset.date`)) === '2026-04-13' && (await sel()) === '2026-04-13', await ev(`document.activeElement.dataset.date`));
  await shot(pg, 'inicio-mensual-1440');

  /* ── 3b. UNA sola fecha elegida: calendario y tarjeta cambian juntos, sin abrir ninguna página ─ */
  await open('2026-12-03T10:00:00-05:00');
  const hasHeight = (await card()).h;
  t('al abrir: el día elegido es hoy (3-dic-2026) y se distinguen aro de hoy y relleno de elegido en el mismo día', await ev(`(() => { const b = document.querySelector('.home-cal__day[data-date="2026-12-03"]'); return b.classList.contains('is-today') && b.classList.contains('is-selected') && b.getAttribute('aria-current') === 'date' && /hoy · seleccionado/.test(b.getAttribute('aria-label')); })()`));
  await day('2026-12-01'); await pg.sleep(40);
  t('al elegir una fecha la tarjeta empieza a cambiar al instante (fundido corto, sin reconstruir)', (await card()).swapping === true);
  await pg.sleep(SETTLE);
  c = await card();
  t('fecha sin carta: «Todavía no hemos guardado palabras para este día», con su fecha como título y sin botón de leer', c.state === 'empty' && c.title === '1 de diciembre de 2026' && c.text === 'Todavía no hemos guardado palabras para este día' && c.cta === false, J(c));
  t('…ofrece releer la carta histórica de ese día de 2025 y volver a hoy; no se abrió el lector ni cambió la ruta', !!c.goto && c.goto.date === '2025-12-01' && c.back === true && !(await readerOpen()) && (await atHome()), J({ c, h: await hash() }));
  t('el calendario marca el día elegido (1-dic) y HOY sigue siendo 3-dic: son cosas distintas', (await sel()) === '2026-12-01' && (await ev(`document.querySelector('.home-cal__day.is-today').dataset.date`)) === '2026-12-03');
  t('la tarjeta nunca repite la carta de hoy como si fuera de otra fecha', !/Diecisiete días/.test(c.text) && c.chip === '' && c.date === '');
  t('escritorio: la tarjeta no cambia de alto entre estados (fila fija = calendario)', Math.abs(c.h - hasHeight) <= 2, J([c.h, hasHeight]));
  await shot(pg, 'inicio-fecha-vacia-1440', false);
  await ev(`document.querySelector('#home-msg-goto').click()`); await pg.sleep(SETTLE);
  c = await card();
  const b15 = await original('c1-015');
  t('«Leer lo que te escribí un día como este»: elige 1-dic-2025 (calendario en «Diciembre 2025») y muestra SU carta original', c.state === 'letter' && c.title === 'Día 15' && c.date === '1 de diciembre de 2025' && c.dateKey === '2025-12-01' && (await calTitle()) === 'Diciembre 2025' && (await sel()) === '2025-12-01' && !!b15 && b15.includes(c.text.replace(/ …$/, '').trim()), J(c));
  t('esa carta es del capítulo: chip «Primer capítulo · Día 15», «Por leer» y sin nota de recuerdo', c.chip === 'Primer capítulo · Día 15' && c.note === '' && /Por leer|Leída/.test(c.read), J(c));
  await ev(`document.querySelector('#home-msg-back').click()`); await pg.sleep(SETTLE);
  c = await card();
  t('«Volver a hoy»: vuelve el recuerdo de hoy y el calendario a «Diciembre 2026» con hoy elegido', c.state === 'memory' && c.title === 'Día 17' && (await calTitle()) === 'Diciembre 2026' && (await sel()) === '2026-12-03' && c.back === false, J(c));
  t('el recuerdo explica por qué se ve y su fecha original es 3-dic-2025; hay «Ir a esa fecha»', c.date === '3 de diciembre de 2025' && /todavía no hay palabras nuevas/i.test(c.note) && !!c.goto && c.goto.date === '2025-12-03' && c.goto.label === 'Ir a esa fecha', J(c));
  await ev(`document.querySelector('#home-msg-goto').click()`); await pg.sleep(SETTLE);
  c = await card();
  t('«Ir a esa fecha»: se navega al día original (3-dic-2025): misma carta, ahora como carta de ese día y con «Volver a hoy»', c.state === 'letter' && c.title === 'Día 17' && c.chip === 'Primer capítulo · Día 17' && c.dateKey === '2025-12-03' && c.back === true && c.note === '' && (await calTitle()) === 'Diciembre 2025' && (await sel()) === '2025-12-03', J(c));
  await cal('today'); c = await card();
  t('«Hoy» regresa al día y al mes actuales y la tarjeta al recuerdo de hoy', c.state === 'memory' && (await sel()) === '2026-12-03' && (await calTitle()) === 'Diciembre 2026', J(c));
  // Meses: el número del día se conserva y la tarjeta cambia con el calendario
  await cal('prev'); c = await card();
  t('mes anterior: «Noviembre 2026», sigue elegido el día 3 y la tarjeta muestra la carta del 3-nov (Día 352)', (await calTitle()) === 'Noviembre 2026' && (await sel()) === '2026-11-03' && c.state === 'letter' && c.title === 'Día 352' && c.date === '3 de noviembre de 2026' && (await coherent()), J(c));
  await cal('prev'); c = await card();
  t('otro mes atrás: «Octubre 2026», día 3 y su carta (3-oct) — nunca queda la carta del mes anterior', (await calTitle()) === 'Octubre 2026' && (await sel()) === '2026-10-03' && c.date === '3 de octubre de 2026' && (await coherent()), J(c));
  await cal('next'); await cal('next'); c = await card();
  t('de regreso por meses a diciembre: hoy elegido y su recuerdo', (await calTitle()) === 'Diciembre 2026' && (await sel()) === '2026-12-03' && c.state === 'memory' && (await coherent()), J(c));
  await day('2026-12-31'); await pg.sleep(SETTLE); await cal('prev'); c = await card();
  t('el día 31 en un mes de 30: cae en el último día (30-nov) y la tarjeta explica ese día sin carta', (await sel()) === '2026-11-30' && (await calTitle()) === 'Noviembre 2026' && c.state === 'empty' && c.title === '30 de noviembre de 2026' && (await coherent()), J(c));
  await ev(`(() => { const e = document.querySelector('.home-cal__day.is-selected'); e.focus({ preventScroll: true }); })()`);
  let coh = true; let trail = [];
  for (let i = 0; i < 18; i++) { await pg.press('ArrowLeft', { code: 'ArrowLeft', vk: 37 }); await pg.sleep(300); const ok = await coherent(); trail.push(`${await sel()}:${(await card()).state}`); if (!ok) { coh = false; break; } }
  t('recorriendo 18 días con el teclado (con y sin carta) calendario y tarjeta siempre coinciden', coh && (await sel()) === '2026-11-12', J(trail.slice(-4)));
  t('…y el recorrido pasó por días sin carta y con carta (el cambio de estado fue real)', trail.some((x) => x.endsWith(':empty')) && trail.some((x) => x.endsWith(':letter')), J(trail));
  // Varias cartas el mismo día y carta que aún no llega
  await open('2026-04-11T09:00:00-05:00');
  c = await card();
  t('un día con varias cartas (11-abr): elige entre ellas sin cambiar de fecha', c.picks.length === 2 && c.state === 'letter' && c.title === 'Feliz mes, mi cielo' && c.picks.some((x) => x.endsWith(':true')), J(c));
  await ev(`[...document.querySelectorAll('.home-msg__pick')].find((b) => b.getAttribute('aria-pressed') === 'false').click()`); await pg.sleep(SETTLE);
  const c2 = await card();
  t('…la otra carta es del mismo día (11-abr), con su propio texto', c2.title !== c.title && c2.dateKey === '2026-04-11' && c2.text !== c.text && (await sel()) === '2026-04-11', J(c2));
  await day('2026-04-12'); await pg.sleep(SETTLE);
  c = await card();
  const secret = await ev(`(async () => { const { lettersContent } = await import('/app/letters/content.js'); await lettersContent.load(); const l = lettersContent.forDate('2026-04-12', { today: '2026-04-11', includeLocked: true })[0]; return l ? l.body.slice(0, 40) : null; })()`);
  t('carta que aún no llega (12-abr con hoy = 11-abr): dice cuándo se abrirá y NO deja ver nada del texto', c.state === 'locked' && /Esta carta se abrirá el 12 de abril de 2026/.test(c.text) && c.cta === false && c.back === true && (!secret || !(await ev(`document.querySelector('#home-msg').innerText.includes(${J(secret)})`))), J({ c, secret }));
  await shot(pg, 'inicio-carta-bloqueada-1440', false);

  /* ── 4. El lector de Cartas se abre SOBRE Inicio ─────────────────────────────────────────── */
  await open('2026-12-03T10:00:00-05:00');
  const before = await ev(`JSON.stringify([...document.querySelectorAll('link[rel=stylesheet]')].map((l) => l.href.split('/').pop().split('?')[0]))`);
  t('antes de tocar: Inicio no ha cargado la interfaz de Cartas (ni estilos, ni lector)', !before.includes('letters.css') && !pg.network().list.some((r) => /\/letters\/(reader|index|home-view|calendar-view)\.js|letters\.css/.test(r.url)), before);
  await ev('window.scrollTo(0, 80)'); await pg.sleep(200);
  await tap('#home-msg-cta');
  await pg.waitFor(`document.querySelector('dialog.lt-reader[open]')`, 15000); await pg.sleep(500);
  const r1 = JSON.parse(await ev(`JSON.stringify({ title: document.querySelector('.lt-paper__title').textContent, sub: document.querySelector('.lt-paper__sub').textContent, back: document.querySelector('.lt-reader__back').textContent, hash: location.hash, cartas: !!document.querySelector('[data-view=cartas]:not([hidden])'), homeVisible: !document.querySelector('#view-home').hidden, text: document.querySelector('.lt-reader__body').innerText.replace(/\\s+/g, ' ') })`));
  t('«Leer mi mensajito» abre el lector inmersivo de Cartas sobre Inicio (misma ruta, Cartas sin montar)', ['', '#/'].includes(r1.hash) && !r1.cartas && r1.homeVisible && r1.title === 'Día 17', J(r1));
  t('el lector muestra el texto original completo, la fecha real y «Volver a Inicio»', body.startsWith(r1.text.slice(0, 60)) && /3 de diciembre de 2025/.test(r1.sub) && /Volver a Inicio/.test(r1.back), J(r1));
  await shot(pg, 'lector-sobre-inicio-1440', false);
  await pg.press('ArrowRight', { code: 'ArrowRight', vk: 39 }); await pg.sleep(500);
  t('siguiente (flecha →) pasa a la carta del día siguiente sin salir de Inicio', (await ev(`document.querySelector('.lt-paper__title').textContent`)) === 'Día 18' && (await atHome()));
  await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(900);
  t('Esc cierra el lector, Inicio queda en el mismo scroll y el foco vuelve al botón', !(await readerOpen()) && Math.abs((await ev('scrollY')) - 80) <= 2 && (await ev(`document.activeElement.id`)) === 'home-msg-cta', J({ y: await ev('scrollY'), f: await ev(`document.activeElement.id`) }));
  t('cerrar no deja entradas de historial sobrantes (la URL sigue en Inicio)', await atHome(), await hash());
  await pg.click('#home-msg-cta'); await pg.waitFor(`document.querySelector('dialog.lt-reader[open]')`, 8000); await pg.sleep(400);
  await ev('history.back()'); await pg.sleep(900);
  t('el botón Atrás del navegador cierra el lector y deja Inicio (no cambia de vista)', !(await readerOpen()) && (await atHome()) && !(await ev(`document.querySelector('#view-home').hidden`)));
  await pg.click('#home-msg-cta'); await pg.waitFor(`document.querySelector('dialog.lt-reader[open]')`, 8000); await pg.sleep(400);
  await pg.click('.lt-reader__back'); await pg.sleep(900);
  t('«Volver a Inicio» cierra el lector', !(await readerOpen()) && (await atHome()));
  // La fecha elegida se conserva al leer: otra fecha → su carta → cerrar → Inicio queda en esa fecha
  await open('2026-12-03T10:00:00-05:00');
  await cal('prev');
  await ev('window.scrollTo(0, 60)'); await pg.sleep(200);
  await tap('#home-msg-cta'); await pg.waitFor(`document.querySelector('dialog.lt-reader[open]')`, 15000); await pg.sleep(500);
  const r2 = JSON.parse(await ev(`JSON.stringify({ title: document.querySelector('.lt-paper__title').textContent, sub: document.querySelector('.lt-paper__sub').textContent, hash: location.hash })`));
  t('con otra fecha elegida (3-nov), «Leer mi mensajito» abre ESA carta con su fecha real', r2.title === 'Día 352' && /3 de noviembre de 2026/.test(r2.sub) && ['', '#/'].includes(r2.hash), J(r2));
  await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(900);
  c = await card();
  t('al cerrar el lector, Inicio sigue en la misma fecha: calendario «Noviembre 2026», 3-nov elegido y su carta en la tarjeta', !(await readerOpen()) && (await sel()) === '2026-11-03' && (await calTitle()) === 'Noviembre 2026' && c.title === 'Día 352' && Math.abs((await ev('scrollY')) - 60) <= 2, J({ c, sel: await sel(), y: await ev('scrollY') }));
  t('la tarjeta pasa a «Leída» tras leerla', c.read === 'Leída', J(c));
  await tap('#home-msg-cta'); await pg.waitFor(`document.querySelector('dialog.lt-reader[open]')`, 15000); await pg.sleep(500);
  await pg.press('ArrowRight', { code: 'ArrowRight', vk: 39 }); await pg.sleep(500);
  t('dentro del lector se puede pasar a la carta siguiente (Día 353)', (await ev(`document.querySelector('.lt-paper__title').textContent`)) === 'Día 353');
  await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(900);
  c = await card();
  t('al cerrar tras navegar dentro del lector, la selección se sincroniza con la última carta leída (4-nov, Día 353)', (await sel()) === '2026-11-04' && c.title === 'Día 353' && c.dateKey === '2026-11-04' && (await coherent()) && c.read === 'Leída', J({ c, sel: await sel() }));
  t('sin entradas de historial sobrantes y con Inicio en pantalla', (await atHome()) && !(await ev(`document.querySelector('#view-home').hidden`)));
  // Un día del calendario NO abre el lector: cambia la tarjeta; el botón abre esa carta
  await open('2026-04-11T09:00:00-05:00');
  await pg.click('.home-cal__day[data-date="2026-04-09"]'); await pg.sleep(SETTLE);
  const r3 = await card();
  t('tocar un día con carta (9-abr) NO abre el lector: cambia la tarjeta (título, fecha, texto) y Inicio no se mueve de ruta', !(await readerOpen()) && (await atHome()) && /^Día \d+$/.test(r3.title) && r3.date === '9 de abril de 2026' && r3.text.length > 20 && r3.cta === true, J(r3));
  await pg.click('#home-msg-cta'); await pg.waitFor(`document.querySelector('dialog.lt-reader[open]')`, 15000); await pg.sleep(500);
  t('el botón de la tarjeta abre esa misma carta en el lector', (await ev(`document.querySelector('.lt-paper__title').textContent`)) === r3.title && /9 de abril de 2026/.test(await ev(`document.querySelector('.lt-paper__sub').textContent`)));
  await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(800);
  t('al cerrar, el foco vuelve al botón que abrió y 9-abr sigue elegido', (await ev(`document.activeElement.id`)) === 'home-msg-cta' && (await sel()) === '2026-04-09');

  /* ── 5. Cuadernos se abre SOBRE Inicio ───────────────────────────────────────────────────── */
  await open('2026-12-03T10:00:00-05:00');
  t('tres cuadernos con su propia cubierta y enlace (General, Geral, Zamir)', await ev(`(() => { const l = [...document.querySelectorAll('.home-nb')]; return l.length === 3 && l.every((a) => a.querySelector('svg.home-nb__art')) && l.map((a) => a.getAttribute('href')).join() === '#/cuadernos?libreta=general,#/cuadernos?libreta=geral,#/cuadernos?libreta=zamir' && l.map((a) => a.querySelector('.home-nb__name').textContent).join() === 'General,Geral,Zamir'; })()`));
  t('Inicio no pidió notas hasta que se abren los cuadernos', !pg.requests.some((r) => /\/rest\/v1\/notes/.test(r.path)), J(pg.requests.filter((r) => /notes/.test(r.path)).map((r) => r.path)));
  const bk = await box('.home-books'); await ev(`window.scrollTo(0, ${Math.round(bk.t - 200)})`); await pg.sleep(250);
  const y0 = await ev('scrollY');
  await pg.click('.home-nb--ger');
  await pg.waitFor(`document.querySelector('.nb-frame')`, 25000); await pg.sleep(900);
  t('tocar un cuaderno abre Cuadernos 2.0 directamente sobre Inicio (la ruta es #/cuadernos y Inicio sigue de fondo)', (await hash()).startsWith('#/cuadernos') && !(await ev(`document.querySelector('#view-home').hidden`)) && !(await ev(`!!document.querySelector('[data-view=mas]:not([hidden])')`)), await hash());
  t('la pestaña activa sigue siendo Inicio (no salta a Más)', (await ev(`[...document.querySelectorAll('.zg-nav-top [aria-current=page]')].map((a) => a.dataset.nav).join()`)) === 'home');
  t('abre la libreta elegida (Geral) con sus notas', (await ev(`document.querySelectorAll('.nb-li').length`)) >= 1, await ev(`document.querySelectorAll('.nb-li').length`));
  t('las notas se pidieron al abrir (no antes)', pg.requests.some((r) => /\/rest\/v1\/notes/.test(r.path)));
  await shot(pg, 'cuadernos-sobre-inicio-1440', false);
  await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(1200);
  t('al cerrar, Inicio queda exactamente como estaba (ruta, scroll y vista)', (await atHome()) && Math.abs((await ev('scrollY')) - y0) <= 2 && !(await ev(`!!document.querySelector('.nb-frame')`)), J({ h: await hash(), y: await ev('scrollY'), y0 }));

  /* ── 6. Accesos rápidos, pequeños detalles y Un recuerdo contigo ─────────────────────────────────── */
  t('accesos rápidos: Recuerdos, Lugares, Cartas y Cuadernos', await ev(`[...document.querySelectorAll('.home-quick__item')].map((a) => a.getAttribute('href') + ':' + a.textContent.trim()).join() === '#/recuerdos:Recuerdos,#/lugares:Lugares,#/cartas:Cartas,#/cuadernos:Cuadernos'`));
  await pg.click('.home-quick__item[href="#/cuadernos"]'); await pg.waitFor(`document.querySelector('.nb-frame')`, 25000); await pg.sleep(600);
  t('«Cuadernos» de los accesos también abre sobre Inicio', (await hash()).startsWith('#/cuadernos') && !(await ev(`document.querySelector('#view-home').hidden`)));
  await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(900);
  await pg.click('.home-quick__item[href="#/lugares"]'); await pg.waitFor(`document.querySelector('[data-view=lugares]:not([hidden])')`, 25000); await pg.sleep(500);
  await pg.sleep(600);
  t('«Lugares» abre su vista y marca su propia pestaña', (await hash()) === '#/lugares' && (await ev(`[...document.querySelectorAll('.zg-nav-top [aria-current=page]')].map((a) => a.dataset.nav).join()`)) === 'lugares', J({ h: await hash(), cur: await ev(`[...document.querySelectorAll('[aria-current=page]')].map((a) => a.dataset.nav).join()`) }));
  await open('2026-12-03T10:00:00-05:00');
  t('pequeños detalles: enlaces a las colecciones de Cartas 2.0 (sin ventanas antiguas)', await ev(`[...document.querySelectorAll('.home-row')].map((a) => a.getAttribute('href')).join() === '#/cartas?col=reasons,#/cartas?col=hugs,#/cartas?col=love-notes,#/cartas?col=birthday' && !document.querySelector('.home-row[data-detail]')`));
  await pg.click('.home-row[href="#/cartas?col=reasons"]'); await pg.waitFor(`document.querySelector('[data-view=cartas]:not([hidden]) .lt-chead')`, 25000); await pg.sleep(500);
  t('«100 razones» abre esa colección en Cartas', (await hash()) === '#/cartas?col=reasons' && !(await ev(`!!document.querySelector('dialog.zg-sheet[open]')`)));
  await open('2026-12-03T10:00:00-05:00');
  // «Un recuerdo contigo ♡»: un recuerdo REAL de la galería (foto, fecha, lugar y mensaje solo si existen), otro distinto cada vez y el visor de Recuerdos
  const dbRows = pg.db.photos;
  const memoryNow = async () => JSON.parse(await ev(`JSON.stringify((() => { const q = (s) => document.querySelector(s); const vis = (e) => !!e && !e.hidden; const img = q('.zg-memory__photo img');
    return { src: img ? img.src : '', alt: img ? img.alt : '', date: vis(q('.zg-memory__date')) ? q('.zg-memory__date').textContent : '', place: vis(q('.zg-memory__place')) ? q('.zg-memory__place').textContent.trim() : '', msg: vis(q('.zg-memory__msg')) ? q('.zg-memory__msg').textContent : '',
      ded: q('.zg-memory__dedic').textContent, title: q('.zg-sheet__title').textContent, over: document.documentElement.scrollWidth - innerWidth, again: q('.zg-sheet__foot .zg-btn--secondary').textContent, full: q('.zg-sheet__foot .zg-btn--primary').textContent, fullOn: !q('.zg-sheet__foot .zg-btn--primary').hidden && !q('.zg-sheet__foot .zg-btn--primary').disabled }; })())`));
  const rowOf = (m) => dbRows.find((r) => { const k = String(r.url).split('/object/public/')[1]?.split('?')[0]; return !!k && m.src.includes(k); });
  const LONG = (d) => { const [y, mo, da] = d.split('-').map(Number); return `${da} de ${['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][mo - 1]} de ${y}`; };
  await pg.click('.home-recuerdo'); await pg.waitFor(`document.querySelector('dialog.zg-sheet[open]')`, 15000);
  await pg.waitFor(`document.querySelector('.zg-memory__photo')?.dataset.state === 'ready'`, 20000);
  const seenSrc = new Set();
  let honest = true; let detail = '';
  for (let i = 0; i < 5; i += 1) {
    const m = await memoryNow();
    const row = rowOf(m);
    const okRow = !!row
      && m.date === (row.date ? LONG(String(row.date).slice(0, 10)) : '')
      && m.place === (String(row.place || row.map_location || '').trim())
      && m.msg.trim() === String(row.caption || '').trim();
    if (!okRow) { honest = false; detail = J({ m, row: row && { date: row.date, place: row.place, caption: row.caption } }); }
    seenSrc.add(m.src);
    if (i < 4) { await ev(`document.querySelector('.zg-sheet__foot .zg-btn--secondary').click()`); await pg.waitFor(`document.querySelector('.zg-memory__photo')?.dataset.state === 'ready' && !document.querySelector('.zg-sheet__foot .zg-btn--secondary').disabled && document.querySelector('.zg-memory__photo img').src !== ${J(m.src)}`, 20000); }
  }
  t('«Un recuerdo contigo ♡» abre una hoja con una foto real y su título', (await memoryNow()).title === 'Un recuerdo contigo ♡' && !!(await memoryNow()).src, J(await memoryNow()));
  t('…con fecha, lugar y mensaje EXACTOS del recuerdo y nada inventado (sin dato, sin línea)', honest, detail);
  t('…«Mostrar otro recuerdo» da uno distinto cada vez (5 seguidos, ninguno repetido)', seenSrc.size === 5, J([...seenSrc].length));
  const m0 = await memoryNow();
  t('…con dedicatoria corta y los botones «Mostrar otro recuerdo» / «Ver recuerdo completo»', !!m0.ded.trim() && m0.again === 'Mostrar otro recuerdo' && m0.full === 'Ver recuerdo completo' && m0.fullOn, J(m0));
  t('…sin desbordes horizontales', m0.over <= 0, String(m0.over));
  const idOpened = rowOf(m0)?.id;
  await ev(`document.querySelector('.zg-sheet__foot .zg-btn--primary').click()`);
  await pg.waitFor(`!!document.querySelector('dialog.gw[open]')`, 25000);
  t('«Ver recuerdo completo» abre ESE recuerdo en el visor de Recuerdos', (await hash()) === `#/recuerdos?photo=${encodeURIComponent(String(idOpened))}` && !(await ev(`!!document.querySelector('dialog.zg-sheet[open]')`)), `${await hash()} ${idOpened}`);
  await pg.click('.gw__close'); await pg.waitFor(`!document.querySelector('dialog.gw[open]')`, 8000); await pg.sleep(900);
  t('al cerrar el visor se vuelve a Inicio (el origen real), sin hoja fantasma', (await atHome()) && (await ev(`document.documentElement.dataset.view`)) === 'home' && !(await ev(`!!document.querySelector('dialog[open]')`)), J({ h: await hash(), v: await ev(`document.documentElement.dataset.view`) }));
  await ev(`document.querySelector('.home-recuerdo').click()`); await pg.waitFor(`document.querySelector('dialog.zg-sheet[open]')`, 15000);
  await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(500);
  t('Esc cierra la hoja y deja la ruta en Inicio', (await atHome()) && !(await ev(`!!document.querySelector('dialog.zg-sheet[open]')`)), await hash());

  /* ── 7. Rendimiento y ciclo de vida ──────────────────────────────────────────────────────── */
  pg.mock.clearRequests(); // pg.requests acumula entre navegaciones: aquí solo cuenta esta carga de Inicio
  await open('2026-12-03T10:00:00-05:00');
  const net = pg.network().list;
  // Única excepción deliberada: con sesión, la foto impresa del mensaje pregunta (solo lectura, tras el primer pintado) si la fecha elegida tiene fotos de ESE día:
  // un rango de un día, 6 filas como máximo y 4 columnas. Nunca se descarga la galería ni se piden imágenes fuera de /img/.
  const galleryReq = pg.requests.filter((r) => /\/rest\/v1\/photos/.test(r.path) && !(r.method === 'GET' && /select=id,url,date,caption&date=gte\.\d{4}-\d{2}-\d{2}&date=lt\.\d{4}-\d{2}-\d{2}&order=created_at\.asc&limit=6$/.test(r.search || '')));
  t('Inicio no pide fotos de la galería: solo (con sesión) la consulta acotada de la foto del día elegido', galleryReq.length === 0 && pg.requests.filter((r) => /\/rest\/v1\/photos/.test(r.path)).length <= 2 && !net.some((r) => r.type === 'Image' && !/\/img\//.test(r.url) && !/^data:/.test(r.url)), J([galleryReq.map((r) => r.search), net.filter((r) => r.type === 'Image' && !/\/img\//.test(r.url) && !/^data:/.test(r.url)).map((r) => r.url).slice(0, 4)]));
  t('no se carga el motor de Universo, la rotación de recuerdos ni Leaflet', !net.some((r) => /nightsky|memories-rotator|leaflet/i.test(r.url)));
  const retired = net.filter((r) => /\/(js|css|archive|originales)\//.test(new URL(r.url).pathname)).map((r) => r.url);
  t('Inicio pide los textos desde content/historico/ (diarios y cartas mensuales) y nada de las carpetas retiradas', net.some((r) => /content\/historico\/diarios\.js/.test(r.url)) && net.some((r) => /content\/historico\/mensuales\.js/.test(r.url)) && retired.length === 0, J({ retired, textos: net.filter((r) => /content/.test(r.url)).map((r) => r.url) }));
  // Solo en localhost (vista previa) se sondea el archivo principal de borradores; el arnés responde 204 y nunca lee los reales.
  const drafts = net.filter((r) => /content-drafts/.test(r.url)).map((r) => new URL(r.url).pathname);
  t('en local solo se sondea un archivo de borradores del segundo año (en producción, ninguno)', drafts.length <= 1 && drafts.every((p) => p.endsWith('/diarios.json')), J(drafts));
  const heroRot = await ev(`(async () => { const m = await import('/app/home/home.js'); return { hero: !!m.getHeroRotator(), mem: typeof m.getMemoriesRotator } })()`);
  t('solo queda la rotación de la portada (no hay rotación de recuerdos)', heroRot.hero === true && heroRot.mem === 'undefined', J(heroRot));
  await ev(`location.hash = '#/tiempo'`); await pg.waitFor(`document.querySelector('[data-view=tiempo]:not([hidden])')`, 20000); await pg.sleep(500);
  t('sin errores de consola en toda la prueba', !pg.consoleLog.some((x) => x.kind === 'exception' || x.kind === 'error'), J(pg.consoleLog.filter((x) => x.kind === 'exception' || x.kind === 'error').slice(-3)));

  /* ── 8. Composición por ancho (escritorio, tableta y móvil) ─────────────────────────────── */
  const layoutOf = async () => ({ top: await box('.home-top'), msg: await box('.home-msg'), cal: await box('.home-cal'), hero: await box('.home-hero'), side: await box('.home-side'), time: await box('.home-time'), world: await box('.home-world'), books: await box('.home-books'), details: await box('.home-details'), cta: await box('#home-msg-cta'), nav: await box('.zg-nav-bottom'), foot: await box('.home-footer'), over: await ev('document.documentElement.scrollWidth - document.documentElement.clientWidth') });
  for (const w of [1280, 1440, 1920]) {
    await pg.viewport(w, 900, { dpr: 1 }); await open('2026-12-03T10:00:00-05:00');
    const L = await layoutOf();
    const ratio = L.msg.w / (L.msg.w + L.cal.w + 12);
    t(`${w}: fila 1 = mensaje ≈ 2/3 + calendario ≈ 1/3, a la misma altura`, ratio > 0.62 && ratio < 0.7 && Math.abs(L.msg.t - L.cal.t) <= 1 && Math.abs(L.msg.h - L.cal.h) <= 2, J({ ratio, msg: [L.msg.t, L.msg.h], cal: [L.cal.t, L.cal.h] }));
    t(`${w}: fila 2 = portada + (tiempo y accesos), a la misma altura y sin hueco`, L.hero.t >= L.msg.b && Math.abs(L.hero.t - L.side.t) <= 1 && Math.abs(L.hero.h - L.side.h) <= 2 && L.time.t >= L.side.t - 1 && L.world.b <= L.side.b + 1, J({ hero: [L.hero.t, L.hero.h], side: [L.side.t, L.side.h] }));
    t(`${w}: fila 3 = cuadernos + pequeños detalles, a la misma altura`, L.books.t >= L.hero.b && Math.abs(L.books.t - L.details.t) <= 1 && Math.abs(L.books.h - L.details.h) <= 2 && L.details.l > L.books.l, J({ books: [L.books.t, L.books.h], details: [L.details.t, L.details.h] }));
    t(`${w}: ningún bloque gigante (cada tarjeta ≤ 520 px de alto) y sin desbordamiento`, [L.msg, L.cal, L.hero, L.side, L.books, L.details].every((b) => b.h <= 520) && L.over <= 0, J({ hs: [L.msg.h, L.cal.h, L.hero.h, L.side.h, L.books.h, L.details.h], over: L.over }));
    if (w === 1440) t('1440: el mensaje y el calendario caben en la primera pantalla (900 px)', L.msg.b <= 900 && L.cal.b <= 900, J([L.msg.b, L.cal.b]));
    if (w === 1920) t('1920: el contenido útil no supera 1840 px', L.cal.r - L.msg.l <= 1840.5, String(L.cal.r - L.msg.l));
    if ([1280, 1440, 1920].includes(w)) await shot(pg, `inicio-${w}`);
  }
  for (const [w, h] of [[768, 1024], [1024, 768]]) {
    await pg.viewport(w, h, { dpr: 1, mobile: false }); await open('2026-12-03T10:00:00-05:00');
    const L = await layoutOf();
    if (w === 768) t('768: una columna (mensaje a todo el ancho y calendario debajo) y sin desbordamiento', L.cal.t >= L.msg.b && Math.abs(L.msg.w - L.cal.w) <= 1 && L.over <= 0 && L.hero.t >= L.cal.b, J({ msg: [L.msg.l, L.msg.w, L.msg.t, L.msg.h], cal: [L.cal.l, L.cal.w, L.cal.t], over: L.over }));
    else t('1024: mensaje y calendario en la misma fila (7/12 + 5/12) y sin desbordamiento', Math.abs(L.msg.t - L.cal.t) <= 1 && L.cal.l > L.msg.l && L.over <= 0 && L.hero.t >= L.msg.b, J({ msg: [L.msg.l, L.msg.w, L.msg.t], cal: [L.cal.l, L.cal.w, L.cal.t], over: L.over }));
    t(`${w}: tiempo y accesos en dos columnas; cuadernos y detalles en dos columnas`, Math.abs(L.time.t - L.world.t) <= 2 && L.world.l > L.time.l && Math.abs(L.books.t - L.details.t) <= 1 && L.details.l > L.books.l, J({ time: [L.time.l, L.time.t], world: [L.world.l, L.world.t] }));
    await shot(pg, `inicio-${w}`);
  }
  // Con letra grande del sistema nada se sale por la derecha (calendario, «Un recuerdo contigo», barra inferior)
  for (const [w, mobile] of [[320, true], [360, true], [390, true], [768, true]]) {
    await pg.viewport(w, 844, { dpr: 1, mobile }); await open('2026-12-03T10:00:00-05:00');
    for (const size of ['150%', '200%']) {
      await ev(`(() => { document.documentElement.style.fontSize = '${size}'; return true; })()`); await pg.sleep(400);
      const out = JSON.parse(await ev(`JSON.stringify((() => { const vw = document.documentElement.clientWidth; return { over: document.documentElement.scrollWidth - vw, inner: innerWidth, bad: [...document.querySelectorAll('.home-top *, .home-cal__head *, .zg-nav-bottom *')].filter((e) => !e.closest('svg') && e.getBoundingClientRect().width && e.getBoundingClientRect().right > vw + 0.5).map((e) => e.className || e.tagName).slice(0, 4) }; })())`));
      t(`${w} con letra al ${size}: sin desbordamiento`, out.over <= 0 && out.inner === w && !out.bad.length, J(out));
    }
    await ev(`(() => { document.documentElement.style.fontSize = ''; return true; })()`);
  }
  for (const w of [320, 360, 390, 430]) {
    await pg.viewport(w, 844, { dpr: 1, mobile: true }); await open('2026-12-03T10:00:00-05:00');
    const L = await layoutOf();
    const order = [L.top.t, L.msg.t, L.cal.t, L.hero.t, L.time.t, L.world.t, L.books.t, L.details.t];
    t(`${w}: orden móvil = encabezado → mensaje → calendario → portada → tiempo → accesos → cuadernos → detalles`, order.every((v, i) => i === 0 || v >= order[i - 1] - 1), J(order));
    t(`${w}: el mensaje y su botón se ven sin desplazarse (encima de la barra inferior) y no hay desbordamiento`, L.cta.b <= 844 - L.nav.h && L.over <= 0, J({ ctaB: L.cta.b, navH: L.nav.h, over: L.over }));
    const wk = JSON.parse(await ev(`JSON.stringify({ rows: document.querySelectorAll('.home-cal__grid [role=row]').length - 1, mode: document.querySelector('#home-cal').dataset.mode, expand: !document.querySelector('#home-cal-expand').hidden, dayMin: Math.min(...[...document.querySelectorAll('.home-cal__day')].map((d) => d.getBoundingClientRect().width)), dayH: Math.min(...[...document.querySelectorAll('.home-cal__day')].map((d) => d.getBoundingClientRect().height)) })`));
    t(`${w}: calendario en vista de semana (7 días, ≥ 44 px) con botón para ver el mes`, wk.rows === 1 && wk.mode === 'week' && wk.expand && wk.dayMin >= 43 && wk.dayH >= 44, J(wk));
    if (w === 390) {
      await pg.click('#home-cal-expand'); await pg.sleep(400);
      t('390: «Ver todo el mes» expande a la rejilla mensual y se puede volver a la semana', (await ev(`document.querySelectorAll('.home-cal__grid [role=row]').length - 1`)) === 6 && (await ev(`document.querySelector('#home-cal-expand').getAttribute('aria-expanded')`)) === 'true');
      await shot(pg, 'inicio-390-mes-expandido');
      await pg.click('#home-cal-expand'); await pg.sleep(300);
      t('390: de vuelta a la semana', (await ev(`document.querySelectorAll('.home-cal__grid [role=row]').length - 1`)) === 1);
      const targets = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('#view-home a, #view-home button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && e.closest('.home-photo__controls') === null; }).map((e) => { const r = e.getBoundingClientRect(); const a = getComputedStyle(e, '::after'); const ext = a.content !== 'none' ? Math.abs(parseFloat(a.top) || 0) * 2 : 0; return [e.className || e.tagName, Math.round(Math.max(r.height, 0) + ext)]; }).filter(([, h]) => h < 44))`));
      t('390: botones y enlaces con área táctil ≥ 44 px (salvo los controles de la foto)', targets.length === 0, J(targets));
    }
    await shot(pg, `inicio-${w}`);
  }

  /* ── 8b. Móvil: elegir una fecha se lee en el momento (sin abrir páginas, sin saltos, sin desbordes) ─ */
  for (const w of [320, 390, 430]) {
    await pg.viewport(w, 844, { dpr: 1, mobile: true }); await open('2026-12-03T10:00:00-05:00');
    const L0 = await box('.home-msg');
    const y0 = await ev('scrollY');
    await day('2026-12-01'); await pg.sleep(SETTLE);
    c = await card();
    const L1 = await box('.home-msg'); const K1 = await box('.home-cal');
    t(`${w}: tocar un día de la semana actualiza la tarjeta al momento (1-dic sin carta) sin abrir nada, sin mover la página`, c.state === 'empty' && !(await readerOpen()) && (await atHome()) && Math.abs((await ev('scrollY')) - y0) <= 1 && (await sel()) === '2026-12-01', J({ c, y0, y: await ev('scrollY') }));
    t(`${w}: la tarjeta crece o se encoge con su contenido y el calendario sigue debajo, sin solaparse ni desbordar`, K1.t >= L1.b - 1 && (await ev('document.documentElement.scrollWidth - document.documentElement.clientWidth')) <= 0, J({ msg: [L1.t, L1.b], cal: [K1.t, K1.b] }));
    const targetsEmpty = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('#home-msg a, #home-msg button')].filter((e) => !e.hidden && e.getBoundingClientRect().width > 0).map((e) => [e.id || e.className, Math.round(e.getBoundingClientRect().height)]).filter(([, h]) => h < 44))`));
    t(`${w}: en un día sin carta los botones de la tarjeta son táctiles (≥ 44 px)`, targetsEmpty.length === 0, J(targetsEmpty));
    await ev(`document.querySelector('#home-msg-goto').click()`); await pg.sleep(SETTLE);
    c = await card();
    t(`${w}: «Leer lo que te escribí…» lleva al día original y el calendario semanal sigue esa fecha (sin saltar al mes equivocado)`, c.state === 'letter' && c.dateKey === '2025-12-01' && (await sel()) === '2025-12-01' && (await ev(`!!document.querySelector('.home-cal__day.is-selected')`)) && (await coherent()), J(c));
    await ev(`document.querySelector('#home-msg-back').click()`); await pg.sleep(SETTLE);
    await cal('prev'); c = await card();
    t(`${w}: «‹» pasa a la semana anterior y la tarjeta sigue al día elegido (26-nov: sin carta)`, (await sel()) === '2026-11-26' && (await coherent()), J({ c, sel: await sel() }));
    await cal('today'); c = await card();
    t(`${w}: «Hoy» regresa a hoy y al recuerdo`, (await sel()) === '2026-12-03' && c.state === 'memory', J(c));
    // Sin hueco bajo el mensaje: el último botón queda a menos de 36 px del borde de la tarjeta, sea cual sea la fecha
    const gaps = [];
    for (const d of ['2026-12-01', '2026-11-26', '2026-12-03']) {
      await day(d).catch(() => {}); await pg.sleep(SETTLE);
      gaps.push(await ev(`(() => { const c = document.querySelector('#home-msg').getBoundingClientRect(); const last = [...document.querySelectorAll('#home-msg a, #home-msg button')].filter((e) => !e.hidden && e.getBoundingClientRect().width > 0).map((e) => e.getBoundingClientRect().bottom).sort((a, b) => b - a)[0]; return Math.round(c.bottom - last); })()`));
    }
    t(`${w}: sin espacio vacío de más bajo el mensaje (último botón a ≤ 36 px del borde de la tarjeta)`, gaps.every((g) => g >= 0 && g <= 36), J(gaps));
    if (w === 390) {
      // Mes expandido: se elige un día lejos de la tarjeta y la tarjeta se trae a la vista para leerla sin recorrer Inicio
      await cal('prev');
      await pg.click('#home-cal-expand'); await pg.sleep(400);
      const cb = await box('.home-msg');
      await ev(`window.scrollTo(0, ${Math.round(cb.b + 40)})`); await pg.sleep(250);
      t('390: con el mes expandido y la tarjeta fuera de pantalla, hay un día que tocar', (await box('.home-cal__day[data-date="2026-11-12"]')) !== null && (await ev(`document.querySelector('#home-msg').getBoundingClientRect().bottom`)) < 20);
      await ev(`document.querySelector('.home-cal__day[data-date="2026-11-12"]').click()`); await pg.sleep(1100);
      const vis = await ev(`(() => { const r = document.querySelector('#home-msg').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight }; })()`);
      c = await card();
      t('390: tocar un día del mes expandido muestra su mensaje en pantalla (la tarjeta se trae a la vista con suavidad) y no abre nada', vis.top >= 0 && vis.top < 200 && c.dateKey === '2026-11-12' && !(await readerOpen()) && (await atHome()), J({ vis, c }));
      await shot(pg, 'inicio-390-mes-elegido');
      await ev(`window.scrollTo(0, 0)`); await pg.sleep(200);
      await pg.click('#home-cal-expand'); await pg.sleep(300);
    }
    await shot(pg, `inicio-${w}-fecha`, false);
  }

  /* ── 9. Estabilidad visual: el mensaje y el calendario se rellenan sin empujar el resto (CLS) ─ */
  const cls = () => ev(`(() => new Promise((res) => { let v = 0; const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) v += e.value; }); po.observe({ type: 'layout-shift', buffered: true }); setTimeout(() => { po.disconnect(); res(Math.round(v * 1000) / 1000); }, 300); }))()`);
  // El día 11 hay dos cartas y un selector: en teléfono la tarjeta es ~90 px más alta que la reserva común y se admite hasta 0,1 («bueno» en Core Web Vitals).
  for (const [w, h, mobile, now, label, max] of [[390, 844, true, '2026-12-03T10:00:00-05:00', 'recuerdo', 0.05], [390, 844, true, '2026-04-11T09:00:00-05:00', 'carta mensual, dos cartas', 0.1], [320, 700, true, '2026-12-03T10:00:00-05:00', 'recuerdo', 0.05], [768, 1024, false, '2026-12-03T10:00:00-05:00', 'tableta', 0.05], [1440, 900, false, '2026-12-03T10:00:00-05:00', 'escritorio', 0.05]]) {
    await pg.viewport(w, h, { dpr: 1, mobile }); await open(now); await pg.sleep(1500);
    const v = await cls();
    t(`${w} (${label}): CLS de Inicio ≤ ${String(max).replace('.', ',')} (el mensaje y el calendario reservan su espacio)`, v <= max, String(v));
  }
} finally { await pg.close(); }

const fails = results.filter((r) => !r).length;
console.log(`\n${results.length - fails}/${results.length}`);
process.exit(fails ? 1 : 0);
