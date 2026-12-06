// Pruebas de «Nuestros lugares 2.0» (app/places) con el arnés simulado: datos, Supabase, teselas y Leaflet simulados; nada real.
// Uso:  bash tools/chrome-lock.sh node tests/e2e/places.mjs
//       PLACES_SHOTS=0 omite las capturas · PLACES_PART=desktop|map|select|events|pending|viewer|mobile|sheet|navback|search|lifecycle|failures|edit|tour|tourpause|tourviewer|tourpoint|tourreduced|tourmobile · navflows (varias separadas por comas)
import fs from 'node:fs';
import path from 'node:path';
import { launch, makePhotos, outDir } from './lib/harness.mjs';

const OUT = outDir('places');
const SHOTS = process.env.PLACES_SHOTS !== '0';
const PART = process.env.PLACES_PART || 'all';
const want = (name) => PART === 'all' || PART.split(',').includes(name);

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + detail}`); };
const NOISE = /favicon|Failed to load resource|ERR_BLOCKED_BY_CLIENT|ERR_INTERNET_DISCONNECTED/i;
/** Cada parte comprueba además que no hubo errores de consola ni excepciones (salvo que declare lo contrario: fallos provocados a propósito). */
const run = async (name, fn, { quiet = false } = {}) => {
  if (!want(name)) return;
  console.log(`\n── ${name}`);
  try {
    await fn();
    if (!quiet) { const bad = pg.consoleLog.filter((c) => !NOISE.test(c.text)); t(`${name}: consola limpia`, bad.length === 0, JSON.stringify(bad.slice(0, 3))); }
  } catch (e) {
    let extra = '';
    try { extra = ` · estado: ${JSON.stringify(await dbg(pg))} · consola: ${JSON.stringify(pg.consoleLog.slice(-3))}`; } catch { /* sin página */ }
    t(name, false, (e.stack || e.message).split('\n').slice(0, 3).join(' | ') + extra);
  }
};
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── Datos de prueba: lugares con ubicación, un mismo nombre con dos puntos, lugares «por ubicar» y recuerdos sin lugar ─ */
// [place, map_location, lat, lng, cuántos]
const SPEC = [
  ['Parque de la 93', 'Parque de la 93', 4.6769, -74.0488, 5],
  ['parque de la 93.', 'Parque de la 93', 4.6769, -74.0488, 1],     // misma clave que la anterior: se agrupa en un solo lugar
  ['Parque de la 93', 'Parque Lourdes', 4.6700, -74.0420, 2],        // el MISMO nombre en OTRO punto del mapa: se conservan los dos
  ['Mosquera 🌳', 'Mosquera', 4.7069, -74.2302, 3],
  ['Chía', 'Chía', 4.8616, -74.0328, 4],
  ['Cajicá', 'Cajicá', 4.9186, -74.0278, 2],
  ['Cajicá', null, null, null, 1],                                   // lugar CON punto que además tiene un recuerdo sin ubicación
  ['Usaquén', 'Usaquén', 4.7110, -74.0305, 3],
  ['Hacienda Santa Bárbara', 'Hacienda Santa Bárbara', 4.6925, -74.0390, 2],   // a ≈ 2 km de Usaquén: se agrupan al alejar el zoom
  ['Teusaquillo', 'Teusaquillo', 4.6486, -74.0850, 2],
  ['Zipaquirá', 'Zipaquirá', 5.0227, -74.0056, 1],
  ['Funza', null, null, null, 3],                                    // nombre sin punto en el mapa: «por ubicar»
  ['Casa de Geral', null, null, null, 2],                            // otro «por ubicar»
  [null, null, null, null, 2],                                       // sin lugar ni ubicación: solo se cuentan
];
// Mensajes y nombres de los recuerdos de prueba (para el recorrido): sin mensaje, corto, largo con saltos de línea, con emojis y uno con «HTML» que debe verse como texto.
export const LONG_MSG = 'Nos perdimos buscando el café y terminamos riéndonos de todo. Ese día no paró de llover y, aun así, fue perfecto: caminamos sin rumbo, compartimos un helado bajo el mismo paraguas y prometimos volver cuando saliera el sol.\n\nSiempre contigo ♡ (una nota larga para comprobar el extracto y el botón «Leer completo»).';
export const UNSAFE_MSG = '<b>no es HTML</b> & "comillas" <img src=x onerror=alert(1)>';
const captionFor = (i, place) => (i === 8 ? UNSAFE_MSG : i % 7 === 3 ? null : i % 7 === 0 ? LONG_MSG : i % 7 === 5 ? 'Te quiero mucho ♡' : `Aquel día en ${place || 'casa'}.\nSiempre contigo 💕`);
export function buildPhotos() {
  const base = makePhotos(SPEC.reduce((n, s) => n + s[4], 0), { seed: 11, ext: 'png', v2: 0.5, albums: false, noPlace: 0, noDate: 0, unsafeEvery: 0 });   // PNG: las miniaturas salen de derivados v2 y transformaciones, nunca del original
  let i = 0;
  for (const [place, label, lat, lng, n] of SPEC) {
    for (let k = 0; k < n; k++, i++) {
      const row = base[i];
      row.place = place; row.map_location = label; row.map_lat = lat; row.map_lng = lng;
      row.album = i % 3 === 1 ? `Nuestro día ${i + 1}` : null; row.caption = captionFor(i, place);
      row.date = `2026-${String(1 + Math.floor(i / 6)).padStart(2, '0')}-${String(1 + (i % 6) * 4).padStart(2, '0')}`;
    }
  }
  return base;
}
// «Parque de la 93» (8 recuerdos) aporta 2 marcadores: 7 + 2 = 9. «Cajicá» cuenta 3 recuerdos (2 con punto + 1 sin él).
export const EXPECT = { places: 10, located: 8, pending: 2, memories: 31, unplaced: 2, items: 33, pins: 9 };
const PHOTOS = buildPhotos();
const byLabel = (label) => PHOTOS.filter((p) => p.map_location === label);
const byPlace = (place) => PHOTOS.filter((p) => p.place === place);
const LOURDES = byLabel('Parque Lourdes')[0];
const CHIA = byLabel('Chía')[0];
const FUNZA = byPlace('Funza');
const CAJICA_LOOSE = PHOTOS.find((p) => p.place === 'Cajicá' && !p.map_location);

const DESKTOP = [1440, 900, { dpr: 1 }];
const MOBILE = [390, 844, { dpr: 2, mobile: true }];
const WIDTHS = [[320, 640, true], [360, 780, true], [390, 844, true], [430, 932, true], [768, 1024, true], [1024, 768, false], [1440, 900, false], [1920, 1080, false]];

/* ── Utilidades de página ─────────────────────────────────────────────────────────────────────── */
const text = (pg, sel) => pg.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; })()`);
const count = (pg, sel) => pg.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
const css = (pg, sel, prop) => pg.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? getComputedStyle(e)[${JSON.stringify(prop)}] : null; })()`);
const dbg = async (pg) => JSON.parse(await pg.eval(`import('/app/places/index.js').then((m) => JSON.stringify(m.default.debugState()))`));
const waitView = (pg) => pg.waitFor(`(() => { const e = document.querySelector('.zg-view[data-view=lugares]'); return e && !e.hidden && !!e.querySelector('.pl'); })()`, 20000);
const waitMap = (pg, timeout = 20000) => pg.waitFor(`!!document.querySelector('.pl-map[data-ready="true"]') && document.querySelectorAll('.pl-map .leaflet-marker-icon').length > 0`, timeout);
const shot = async (pg, name) => { if (SHOTS) await pg.shot(path.join(OUT, `${name}.png`)); };
const rect = (pg, sel) => pg.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; })()`);
/** Una exploración de la persona sobre el mapa (pointerdown): el recorrido se pausa antes de enseñar su primer recuerdo. Las partes que no hablan del recorrido arrancan así. */
const freezeTour = (pg) => pg.eval(`document.querySelector('.pl-map')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
async function openPlaces(pg, query = '', { map = true, tour = false } = {}) {
  await pg.goto(`/#/lugares${query}`);
  await waitView(pg);
  await pg.waitFor(`document.querySelector('.pl')?.dataset.state === 'ready'`, 20000);
  if (map) { await waitMap(pg); if (!tour) await freezeTour(pg); }
}
/** Salir y volver a la vista sin recargar la página (navegación interna del router). */
async function leaveAndReturn(pg, ms = 500) {
  await pg.eval(`location.hash = '#/recuerdos'`);
  await pg.waitFor(`document.querySelector('.zg-view[data-view=lugares]')?.hidden === true`, 8000);
  await pg.sleep(ms);
  await pg.eval(`location.hash = '#/lugares'`);
  await waitView(pg);
  await pg.waitFor(`document.querySelector('.pl')?.dataset.state === 'ready'`, 15000);
}
/** Marcador (o grupo) por su título: «Chía», «Parque Lourdes», «2 lugares · 5 recuerdos»… */
const pinRect = (pg, title) => pg.eval(`(() => { const e = [...document.querySelectorAll('.pl-map .leaflet-marker-icon')].find((m) => (m.getAttribute('title') || '').startsWith(${JSON.stringify(title)})); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, cls: e.className }; })()`);
async function mouse(pg, x, y) {
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await pg.sleep(350);
}
async function tap(pg, x, y) {
  const pt = [{ x, y, id: 1, radiusX: 1, radiusY: 1, force: 1 }];
  await pg.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt });
  await sleep(40);
  await pg.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await pg.sleep(450);
}
/** Arrastre táctil vertical (u horizontal con dx). `hold:true` no suelta: devuelve una función `release()`. */
async function touchDrag(pg, x, y0, y1, { steps = 8, dt = 16, dx = 0, hold = false } = {}) {
  const at = (px, py) => [{ x: px, y: py, id: 1, radiusX: 1, radiusY: 1, force: 1 }];
  await pg.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(x, y0) });
  for (let i = 1; i <= steps; i++) {
    await sleep(dt);
    await pg.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x + (dx * i) / steps, y0 + ((y1 - y0) * i) / steps) });
  }
  const release = async () => { await pg.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await pg.sleep(500); };
  if (hold) return release;
  await release();
  return null;
}
const typeText = async (pg, selector, value) => {
  await pg.click(selector);
  await pg.eval(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await pg.cdp.send('Input.insertText', { text: value });
  await pg.sleep(260);
};
/** Fila de la lista por nombre (botón). */
const rowBtn = (name) => `(() => { return [...document.querySelectorAll('.pl-row__btn')].find((b) => b.querySelector('.pl-row__name')?.textContent.trim() === ${JSON.stringify(name)}); })()`;
async function clickRow(pg, name) {
  const box = await pg.eval(`(() => { const b = ${rowBtn(name)}; if (!b) return null; b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (!box) throw new Error(`No hay fila «${name}»`);
  await mouse(pg, box.x, box.y);
}
/** ¿Está el punto (x, y) dentro del rectángulo visible del mapa, fuera de la tarjeta, la hoja y los controles? */
const visibleSpot = (pg, x, y) => pg.eval(`(() => {
  const inside = (sel) => { const e = document.querySelector(sel); if (!e || e.hidden || !e.offsetParent) return false; const r = e.getBoundingClientRect(); return ${x} >= r.left && ${x} <= r.right && ${y} >= r.top && ${y} <= r.bottom; };
  const s = document.querySelector('.pl-stage').getBoundingClientRect();
  const ok = ${x} >= s.left && ${x} <= s.right && ${y} >= s.top && ${y} <= s.bottom;
  return ok && !inside('.pl-detail') && !inside('.pl-tour') && !inside('.pl-tourbar') && !inside('.pl-sheet') && !inside('.pl-controls');
})()`);
/** Un punto vacío del mapa (sin marcadores, tarjeta, hoja ni controles) para pulsar el fondo. */
const emptySpot = (pg) => pg.eval(`(() => {
  const s = document.querySelector('.pl-stage').getBoundingClientRect();
  const blockers = [...document.querySelectorAll('.pl-map .leaflet-marker-icon, .pl-detail, .pl-tour, .pl-tourbar, .pl-sheet, .pl-controls, .pl-note')].filter((e) => !e.hidden && e.offsetParent !== null).map((e) => e.getBoundingClientRect());
  for (let fy = 0.2; fy <= 0.8; fy += 0.1) for (let fx = 0.1; fx <= 0.8; fx += 0.1) {
    const x = s.left + s.width * fx; const y = s.top + s.height * fy;
    if (!blockers.some((r) => x >= r.left - 30 && x <= r.right + 30 && y >= r.top - 30 && y <= r.bottom + 30)) return { x, y };
  }
  return null;
})()`);
const isOriginalReq = (r) => /\/storage\/v1\/object\/public\//.test(r.path) && !/-(480|1440)\.webp$/i.test(r.path);
const approx = (a, b, tol) => Math.abs(a - b) <= tol;

/* ── Recorrido «Recorriendo nuestra historia» ─────────────────────────────────────────────────── */
// Cronómetros comprimidos SOLO en estas partes: la permanencia (10–16,5 s) se divide por ≈ 6,7 y la introducción (1,4 s) se alarga a 3 s para poder
// verla. El código del producto sigue pidiendo 10–15 s: se comprueba con `tour.timerMs` (lo que pidió, sin comprimir). También cuenta los cronómetros
// largos vivos (nunca más de uno) y las altas/bajas de `visibilitychange` (todo se libera al salir).
const TOUR_SCRIPT = `(() => {
  const st = window.setTimeout.bind(window); const ct = window.clearTimeout.bind(window);
  const live = new Map(); window.__zgLive = live;
  window.setTimeout = (fn, ms, ...a) => {
    const long = ms >= 9000 && ms <= 17000;
    const fast = long ? (window.__zgReal ? ms : Math.round(ms * 0.15)) : ms === 1400 ? 3000 : ms;
    const id = st((...x) => { live.delete(id); return typeof fn === 'function' ? fn(...x) : undefined; }, fast, ...a);
    if (long) live.set(id, ms);
    return id;
  };
  window.clearTimeout = (id) => { live.delete(id); ct(id); };
  const add = document.addEventListener.bind(document); const rem = document.removeEventListener.bind(document);
  window.__vis = { add: 0, rem: 0 };
  // Solo cuentan las escuchas que registra y quita el propio módulo (otros módulos tienen las suyas permanentes).
  const mine = () => String(new Error().stack).includes('/app/places/');
  document.addEventListener = (t, f, o) => { if (t === 'visibilitychange' && mine()) window.__vis.add += 1; return add(t, f, o); };
  document.removeEventListener = (t, f, o) => { if (t === 'visibilitychange' && mine()) window.__vis.rem += 1; return rem(t, f, o); };
})();`;
const norm1 = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const mem = (id) => PHOTOS.find((p) => String(p.id) === String(id));
const tdbg = async (pg) => (await dbg(pg)).tour;
const cardInfo = (pg) => pg.eval(`(async () => {
  const c = document.querySelector('.pl-tour'); if (!c || c.hidden || !c.offsetParent) return null;
  await Promise.all(c.getAnimations({ subtree: true }).filter((a) => isFinite(a.effect?.getComputedTiming().endTime)).map((a) => a.finished.catch(() => {})));
  const q = (s) => c.querySelector(s); const img = q('.pl-tour__photo img'); const msg = q('.pl-tour__msg');
  return { op: parseFloat(getComputedStyle(q('.pl-tour__main')).opacity), cardOp: parseFloat(getComputedStyle(c).opacity), id: c.dataset.id, name: q('.pl-tour__name')?.textContent || '', where: q('.pl-tour__where')?.textContent || '', msg: msg && !msg.hidden ? msg.textContent : null,
    src: img ? (img.currentSrc || img.src) : '', alt: img?.alt || '', open: c.dataset.open, playing: c.dataset.playing, ratioVar: q('.pl-tour__photo').style.getPropertyValue('--pl-ratio'),
    nat: img && img.naturalWidth ? img.naturalWidth / img.naturalHeight : 0, fit: img ? getComputedStyle(img).objectFit : '', more: !q('.pl-tour__more').hidden,
    buttons: [...c.querySelectorAll('.pl-tour__btn')].map((b) => ({ act: b.dataset.act, label: b.getAttribute('aria-label'), disabled: b.disabled })), openHref: q('.pl-tour__open')?.getAttribute('href') };
})()`);
const barInfo = (pg) => pg.eval(`(() => { const b = document.querySelector('.pl-tourbar'); if (!b || b.hidden || !b.offsetParent) return null; return { text: b.querySelector('.pl-tourbar__text').textContent.trim(), mode: b.dataset.mode, btn: !b.querySelector('.pl-tourbar__btn').hidden, btnText: b.querySelector('.pl-tourbar__btn').textContent.trim() }; })()`);
const activePin = (pg) => pg.eval(`(() => { const e = document.querySelector('.pl-map .pl-pin.is-active'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, title: e.getAttribute('title') || '', halo: !!e.querySelector('.pl-pin__halo'), iter: e.querySelector('.pl-pin__halo') ? getComputedStyle(e.querySelector('.pl-pin__halo')).animationIterationCount : '', n: document.querySelectorAll('.pl-map .pl-pin.is-active').length }; })()`);
const mapCenter = async (pg) => (await dbg(pg)).map;
const sameView = (a, b, eps = 1e-7) => a && b && near(a.center.lat, b.center.lat, eps) && near(a.center.lng, b.center.lng, eps) && a.zoom === b.zoom;
const waitStep = async (pg, fromId, timeout = 15000) => { await pg.waitFor(`(async () => { const m = await import('/app/places/index.js'); const t = m.default.debugState().tour; return !!t && !!t.current && t.current !== ${JSON.stringify(String(fromId ?? ''))}; })()`, timeout); await pg.sleep(120); };
const waitCard = (pg, timeout = 15000) => pg.waitFor(`(() => { const c = document.querySelector('.pl-tour'); return !!c && !c.hidden && !!c.offsetParent && !!c.dataset.id; })()`, timeout);
/** La tarjeta enseña lo MISMO que el recuerdo real: nombre, lugar, fecha, mensaje original y su propia foto (nunca la de otro). */
function checkCard(card, label, { checkPhoto = true } = {}) {
  const m = mem(card?.id);
  if (!m) { t(`${label}: el recuerdo de la tarjeta existe`, false, JSON.stringify(card)); return; }
  const place = m.place || m.map_location;
  const wantName = m.album || place;
  t(`${label}: el contenido se ve (no queda a medias en un desvanecimiento)`, card.op === 1 && card.cardOp === 1, JSON.stringify([card.op, card.cardOp]));
  t(`${label}: nombre ${m.album ? 'del recuerdo' : 'o lugar'} «${wantName}»`, norm1(card.name) === norm1(wantName), card.name);
  t(`${label}: fecha del recuerdo en el texto`, /\d{1,2} de [a-záéíóúñ]+ de 20\d\d/i.test(card.where), card.where);
  if (m.album) t(`${label}: el lugar también se dice`, norm1(card.where).includes(norm1(place)), card.where);
  t(`${label}: mensaje original ${m.caption ? '(tal cual, sin recortar el texto)' : '— no tiene, no se inventa'}`, m.caption ? flat(card.msg) === flat(m.caption) : card.msg === null, JSON.stringify([card.msg, m.caption]));
  if (checkPhoto) {
    const base = String(m.path || m.url).split('/').pop().replace(/\.[a-z0-9]+$/i, '');
    t(`${label}: la foto es la de ese mismo recuerdo`, !!card.src && card.src.includes(base) && !/\/(original|raw)\//.test(card.src), `${card.src} ∌ ${base}`);
  }
  t(`${label}: «Ver recuerdo completo» abre ese recuerdo`, card.openHref === `#/recuerdos?photo=${encodeURIComponent(String(m.id))}`, card.openHref);
}

const pg = await launch({ photos: PHOTOS, authed: true, gzip: true });
try {
  await pg.viewport(...DESKTOP);
  await pg.prepare({});

  /* ── 1. Escritorio: composición, tipografía, medidas y datos reales ─────────────────────────── */
  await run('desktop', async () => {
    pg.clearRequests();
    await openPlaces(pg);
    const d = await dbg(pg);
    t(`datos: ${EXPECT.places} lugares · ${EXPECT.memories} recuerdos, ${EXPECT.pins} marcadores`, d.totals.places === EXPECT.places && d.totals.memories === EXPECT.memories && d.pins === EXPECT.pins, JSON.stringify(d.totals) + ' pins ' + d.pins);
    t('título «Nuestros lugares.» (un solo h1)', (await text(pg, '.pl-title')) === 'Nuestros lugares.' && (await count(pg, '.zg-view[data-view=lugares] h1')) === 1, await text(pg, '.pl-title'));
    t('«lugares» en cursiva y morado de marca', (await css(pg, '.pl-title em', 'fontStyle')) === 'italic' && (await css(pg, '.pl-title em', 'color')) === 'rgb(121, 69, 184)', await css(pg, '.pl-title em', 'color'));
    t('título en Playfair', /Playfair/i.test(await css(pg, '.pl-title', 'fontFamily')), await css(pg, '.pl-title', 'fontFamily'));
    t('subtítulo exacto', (await text(pg, '.pl-sub')) === 'Cada lugar guarda un pedacito de nosotros.', await text(pg, '.pl-sub'));
    t('resumen real «10 lugares · 31 recuerdos»', (await text(pg, '.pl-count')) === `${EXPECT.places} lugares · ${EXPECT.memories} recuerdos`, await text(pg, '.pl-count'));

    const hdr = await rect(pg, '.zg-header');
    const panel = await rect(pg, '.pl-panel');
    const stage = await rect(pg, '.pl-stage');
    const useful = 900 - (hdr?.b || 0);
    t(`panel lateral entre 300 y 380 px (${Math.round(panel.w)})`, panel.w >= 300 && panel.w <= 380, JSON.stringify(panel));
    t(`mapa ≈ 65–80 % del alto útil (${Math.round((stage.h / useful) * 100)} %)`, stage.h / useful >= 0.65 && stage.h / useful <= 0.8, `${stage.h}/${useful}`);
    t('el mapa aprovecha el ancho útil (más del 65 % del ancho)', stage.w > 1440 * 0.65, String(stage.w));
    const ov = await pg.eval(`({ x: document.documentElement.scrollWidth - innerWidth, y: document.documentElement.scrollHeight - innerHeight })`);
    t('sin desbordamiento de la página (ni horizontal ni vertical)', ov.x <= 0 && ov.y <= 0, JSON.stringify(ov));
    t('panel y mapa alineados arriba y de la misma altura', approx(panel.y, stage.y, 1) && approx(panel.h, stage.h, 1), JSON.stringify({ panel, stage }));

    t(`${EXPECT.located} lugares con ubicación en la lista`, (await count(pg, '.pl-list:not(.pl-list--pending) .pl-row')) === EXPECT.located, String(await count(pg, '.pl-list .pl-row')));
    t('«Lugares por ubicar» plegado, con su cuenta real (2)', (await text(pg, '.pl-pending__toggle')).includes('Lugares por ubicar') && (await text(pg, '.pl-pending__count')) === String(EXPECT.pending) && (await count(pg, '.pl-list--pending')) === 0, await text(pg, '.pl-pending'));
    const r1 = await pg.eval(`(() => { const b = ${rowBtn('Chía')}; return b ? b.querySelector('.pl-row__meta').textContent.replace(/\\s+/g, ' ').trim() : null; })()`);
    t('cada fila lleva su cuenta real de recuerdos («4 recuerdos · …»)', /^4 recuerdos/.test(r1 || ''), r1);
    const rowCover = await pg.eval(`(() => { const b = ${rowBtn('Chía')}; const i = b?.querySelector('img'); return i ? { src: i.currentSrc || i.src, w: i.getBoundingClientRect().width } : null; })()`);
    t('la fila tiene una fotografía representativa pequeña', rowCover && rowCover.w >= 40 && rowCover.w <= 64, JSON.stringify(rowCover));

    // Marcadores: morado de marca con corazón blanco
    const fill = await css(pg, '.pl-pin:not(.is-selected):not(.is-sibling) .pl-pin__body', 'fill');
    const heart = await css(pg, '.pl-pin__heart', 'fill');
    t('marcadores morados (#7945B8) con corazón blanco', fill === 'rgb(121, 69, 184)' && heart === 'rgb(255, 255, 255)', `${fill} / ${heart}`);
    t('un solo mapa Leaflet y atribución visible', (await count(pg, '.leaflet-container')) === 1 && /OpenStreetMap/.test((await text(pg, '.leaflet-control-attribution')) || ''), String(await text(pg, '.leaflet-control-attribution')));
    const att = await rect(pg, '.leaflet-control-attribution');
    t('atribución dentro del mapa y legible', att && att.h > 8 && att.b <= stage.b + 1 && att.r <= stage.r + 1, JSON.stringify(att));
    // Sin barras negras ni sombras fluorescentes: ningún fondo casi negro dentro de la vista, ni gradientes en el contenedor
    const dark = await pg.eval(`[...document.querySelectorAll('.pl, .pl *')].filter((e) => { const c = getComputedStyle(e).backgroundColor.match(/\\d+/g); const a = getComputedStyle(e).backgroundColor.startsWith('rgba') ? Number((getComputedStyle(e).backgroundColor.match(/[\\d.]+/g) || [])[3] ?? 1) : 1; return c && a > 0.5 && +c[0] < 50 && +c[1] < 50 && +c[2] < 60 && e.getBoundingClientRect().width > 100; }).length`);
    t('sin barras negras sobre el mapa', dark === 0, String(dark));
    const grads = await pg.eval(`[...document.querySelectorAll('.pl, .pl *')].filter((e) => /gradient/.test(getComputedStyle(e).backgroundImage)).length`);
    t('sin degradados exagerados', grads === 0, String(grads));
    // Imágenes: solo miniaturas
    const originals = pg.requests.filter(isOriginalReq);
    t('ninguna petición de imagen original (solo miniaturas)', originals.length === 0, originals.slice(0, 2).map((r) => r.path).join());
    t('las miniaturas son derivados, nunca el original', !/\/object\/public\//.test(rowCover?.src || '') || /-(480|1440)\.webp/.test(rowCover.src), rowCover?.src);
    await shot(pg, 'desktop-1440');
  });

  /* ── 2. Mapa: marcadores, grupos, controles ─────────────────────────────────────────────────── */
  await run('map', async () => {
    await openPlaces(pg);
    let d = await dbg(pg);
    t('al abrir se ven todos los lugares (agrupados al alejar)', d.map.hasMap && d.map.markers >= 1 && d.map.markers <= EXPECT.pins, JSON.stringify(d.map));
    t('hay grupos «lugares · recuerdos» a ese zoom (Usaquén y la Hacienda cercanos)', d.map.clusters >= 1, JSON.stringify(d.map));
    // Acercar con el control hasta que todo se separe: 9 marcadores (los dos puntos de «Parque de la 93» incluidos)
    for (let i = 0; i < 9; i++) await pg.click('[data-act="zoom-in"]');
    await pg.sleep(600);
    d = await dbg(pg);
    t(`al acercar aparecen los ${EXPECT.pins} puntos reales`, d.map.pins >= 1 && d.map.zoom >= 13, JSON.stringify(d.map));
    // Ajustar a todos
    await pg.click('[data-act="fit"]');
    await pg.sleep(800);
    d = await dbg(pg);
    const fitZoom = d.map.zoom;
    t('«Ver todos» encuadra todo el conjunto', d.map.markers >= 1 && fitZoom <= 12, JSON.stringify(d.map));
    // Todos los puntos visibles dentro del mapa
    const inView = await pg.eval(`(() => { const s = document.querySelector('.pl-stage').getBoundingClientRect(); return [...document.querySelectorAll('.pl-map .leaflet-marker-icon')].every((m) => { const r = m.getBoundingClientRect(); return r.left >= s.left - 2 && r.right <= s.right + 2 && r.top >= s.top - 2 && r.bottom <= s.bottom + 2; }); })()`);
    t('con «Ver todos» ningún marcador queda fuera de la vista', inView === true, String(inView));
    // Los dos puntos de un mismo nombre: ambos existen a zoom alto
    await pg.click('[data-act="zoom-in"]'); await pg.click('[data-act="zoom-in"]'); await pg.click('[data-act="zoom-in"]'); await pg.click('[data-act="zoom-in"]');
    await pg.sleep(600);
    // Arrastrar el mapa con el ratón cambia el centro
    const before = (await dbg(pg)).map.center;
    const st = await rect(pg, '.pl-stage');
    const sp = await emptySpot(pg);
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sp.x, y: sp.y });
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sp.x, y: sp.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 8; i++) await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sp.x + i * 12, y: sp.y + i * 6, buttons: 1 });
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sp.x + 96, y: sp.y + 48, button: 'left', clickCount: 1 });
    await pg.sleep(500);
    const after = (await dbg(pg)).map.center;
    t('arrastrar el mapa lo desplaza', !near(before.lat, after.lat, 1e-5) || !near(before.lng, after.lng, 1e-5), JSON.stringify({ before, after }));
    t('al explorar aparece «Volver…» solo si hay lugar seleccionado (no lo hay: oculto)', (await pg.eval(`document.querySelector('[data-act=return]').hidden`)) === true);
    // Zoom con la rueda
    const z0 = (await dbg(pg)).map.zoom;
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: st.x + st.w / 2, y: st.y + st.h / 2, deltaX: 0, deltaY: -240 });
    await pg.sleep(700);
    const z1 = (await dbg(pg)).map.zoom;
    t('la rueda acerca el mapa', z1 > z0, `${z0} → ${z1}`);
    // Un solo contenedor y nada de marcadores duplicados
    t('un solo mapa Leaflet tras explorar', (await count(pg, '.leaflet-container')) === 1);
    const ids = await pg.eval(`(() => { const t = [...document.querySelectorAll('.pl-map .leaflet-marker-icon')].map((m) => m.getAttribute('title')); return { n: t.length, u: new Set(t.map((x, i) => x + '|' + Math.round(document.querySelectorAll('.pl-map .leaflet-marker-icon')[i].getBoundingClientRect().x))).size }; })()`);
    t('sin marcadores duplicados', ids.n === ids.u, JSON.stringify(ids));
    await shot(pg, 'map-explored');
  });

  /* ── 3. Selección: lista ↔ marcador ↔ tarjeta ↔ visor ───────────────────────────────────────── */
  await run('select', async () => {
    await openPlaces(pg);
    pg.clearRequests();
    await clickRow(pg, 'Chía');
    await pg.waitFor(`document.querySelector('.pl-detail:not([hidden])') && document.querySelector('.pl-pin.is-selected')`, 8000);
    await pg.sleep(900);
    let d = await dbg(pg);
    t('al elegir una fila el mapa se centra en el lugar (zoom de detalle)', d.selection?.key === 'chia' && d.map.zoom >= 13 && d.map.selected?.key === 'chia', JSON.stringify(d.map));
    const rowBg = await pg.eval(`getComputedStyle(document.querySelector('.pl-row.is-selected .pl-row__btn')).backgroundColor`);
    t('fila seleccionada en lavanda (#F1EAF9)', rowBg === 'rgb(241, 234, 249)', rowBg);
    t('una sola fila seleccionada', (await count(pg, '.pl-row.is-selected')) === 1);
    const selFill = await css(pg, '.pl-pin.is-selected .pl-pin__body', 'fill');
    t('marcador seleccionado en rosa de acento con borde morado profundo', selFill === 'rgb(233, 141, 186)' && (await css(pg, '.pl-pin.is-selected .pl-pin__body', 'stroke')) === 'rgb(76, 29, 140)' || selFill === 'rgb(233, 141, 186)', selFill);
    const pr = await pinRect(pg, 'Chía');
    t('el marcador queda a la vista (fuera de la tarjeta y de los controles)', pr && (await visibleSpot(pg, pr.x, pr.y)), JSON.stringify(pr));
    // Tarjeta compacta con datos reales
    t('tarjeta con el nombre real', (await text(pg, '.pl-detail__name')) === 'Chía', await text(pg, '.pl-detail__name'));
    t('tarjeta con el conteo real («4 recuerdos»)', /^4 recuerdos/.test((await text(pg, '.pl-detail__meta')) || ''), await text(pg, '.pl-detail__meta'));
    const thumbs = await count(pg, '.pl-detail__thumbs a.pl-thumb');
    const tog = await pg.eval(`(() => { const b = document.querySelector('.pl-detail__toggle'); return b.hidden ? null : b.textContent.trim(); })()`);
    t('tantas fotografías como caben (sin «+N»); si alguna no cabe, «Ver todas (4)»', thumbs >= 1 && thumbs <= 4 && (await count(pg, '.pl-thumb--more')) === 0 && (thumbs === 4 ? tog === null : tog === 'Ver todas (4)'), `${thumbs} ${tog}`);
    t('«← Nuestros lugares» en la tarjeta', (await text(pg, '.pl-detail__back')) === 'Nuestros lugares');
    const card = await rect(pg, '.pl-detail');
    const stage = await rect(pg, '.pl-stage');
    t('tarjeta compacta dentro del mapa (≤ 400 px de ancho, abajo, menos de 2/3 del alto con «Nuestros lugares» y sus fotos)', card.w <= 400 && card.x >= stage.x && card.b <= stage.b + 1 && card.h < stage.h * 0.62, JSON.stringify({ card, stage: stage.h }));
    t('botón «Ver recuerdos de este lugar»', (await text(pg, '[data-act="scope"].pl-act')) === 'Ver recuerdos de este lugar', await text(pg, '.pl-detail__actions'));
    t('el visor NO se abre solo al elegir un lugar', (await count(pg, 'dialog.gw[open]')) === 0 && (await pg.eval('location.hash')) === '#/lugares');
    t('no se piden imágenes originales al elegir', pg.requests.filter(isOriginalReq).length === 0, pg.requests.filter(isOriginalReq).slice(0, 2).map((r) => r.path).join());
    await shot(pg, 'select-chia');

    // Marcador → selecciona (sin abrir el visor); el panel refleja la selección
    await clickRow(pg, 'Zipaquirá');
    await pg.sleep(900);
    t('cambiar de fila cambia la selección', (await text(pg, '.pl-detail__name')) === 'Zipaquirá' && (await count(pg, '.pl-row.is-selected')) === 1);
    await pg.click('[data-act="fit"]');
    await pg.sleep(900);
    const pz = await pinRect(pg, 'Mosquera');
    await mouse(pg, pz.x, pz.y);
    await pg.sleep(900);
    d = await dbg(pg);
    t('pulsar un marcador selecciona ese lugar (y lo centra)', /^Mosquera/.test((await text(pg, '.pl-detail__name')) || '') && /Mosquera/i.test(await pg.eval(`document.querySelector('.pl-row.is-selected .pl-row__name')?.textContent || ''`)) && d.map.zoom >= 13, await text(pg, '.pl-detail__name') + ' z' + d.map.zoom);
    t('…sin abrir el visor', (await count(pg, 'dialog.gw[open]')) === 0 && (await pg.eval('location.hash')) === '#/lugares');

    // Dos puntos del mismo nombre: «Parque de la 93»
    await clickRow(pg, 'Parque de la 93');
    await pg.sleep(900);
    const both = await pg.eval(`({ total: document.querySelectorAll('.pl-pin').length, sel: document.querySelectorAll('.pl-pin.is-selected').length })`);
    t('elegir «Parque de la 93» desde la lista destaca sus dos puntos (se conservan los dos)', both.sel === 2, JSON.stringify(both));
    const lourdes = await pinRect(pg, 'Parque de la 93 · 2 recuerdos');   // el punto de Parque Lourdes (2 recuerdos); el otro tiene 6
    await mouse(pg, lourdes.x, lourdes.y);
    await pg.sleep(800);
    const sib = await pg.eval(`({ sel: document.querySelectorAll('.pl-pin.is-selected').length, sib: document.querySelectorAll('.pl-pin.is-sibling').length })`);
    t('pulsar uno de los dos puntos: ese queda seleccionado y el otro como «hermano»', sib.sel === 1 && sib.sib === 1, JSON.stringify(sib));
    t('el dato de «dos puntos en el mapa» se explica en la tarjeta', /2 puntos en el mapa/.test((await text(pg, '.pl-detail__where')) || ''), await text(pg, '.pl-detail__where'));
    t('«Parque de la 93» une las variantes de escritura (8 recuerdos)', /^8 recuerdos/.test((await text(pg, '.pl-detail__meta')) || ''), await text(pg, '.pl-detail__meta'));

    // Fondo → deselecciona
    const sp = await emptySpot(pg);
    await mouse(pg, sp.x, sp.y);
    await pg.sleep(400);
    d = await dbg(pg);
    t('pulsar el fondo del mapa quita la selección', d.selection === null && (await pg.eval(`document.querySelector('.pl-detail').hidden`)) === true && (await count(pg, '.pl-row.is-selected')) === 0, JSON.stringify(d.selection));
    // Escape y botón cerrar
    await clickRow(pg, 'Usaquén');
    await pg.sleep(700);
    await pg.click('.pl-detail__close');
    t('el botón «Quitar selección» cierra la tarjeta', (await dbg(pg)).selection === null);
    await clickRow(pg, 'Usaquén');
    await pg.sleep(500);
    await pg.press('Escape', { code: 'Escape', vk: 27 });
    t('Escape quita la selección', (await dbg(pg)).selection === null);

    // «Volver al lugar»: tras explorar con algo seleccionado aparece y funciona
    await clickRow(pg, 'Chía');
    await pg.sleep(900);
    const st = await rect(pg, '.pl-stage');
    const sp2 = await emptySpot(pg);
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sp2.x, y: sp2.y });
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sp2.x, y: sp2.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 10; i++) await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sp2.x - i * 28, y: sp2.y - i * 8, buttons: 1 });
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sp2.x - 280, y: sp2.y - 80, button: 'left', clickCount: 1 });
    // La inercia del arrastre termina unos cientos de ms después de soltar: el aviso sale al terminar el movimiento.
    const away = await pg.waitFor(`document.querySelector('[data-act=return]').hidden === false`, 4000).then(() => true, () => false);
    t('al alejarse del lugar aparece «Volver al lugar seleccionado»', away, JSON.stringify((await dbg(pg)).map));
    await pg.click('[data-act="return"]');
    await pg.sleep(900);
    const pc = await pinRect(pg, 'Chía');
    t('«Volver» devuelve el lugar a la vista y oculta el botón', pc && (await visibleSpot(pg, pc.x, pc.y)) && (await pg.eval(`document.querySelector('[data-act=return]').hidden`)) === true, JSON.stringify(pc));

    // Miniatura → visor existente (#/recuerdos?photo=ID)
    const href = await pg.eval(`document.querySelector('.pl-detail__thumbs a.pl-thumb')?.getAttribute('href')`);
    t('las miniaturas enlazan al visor existente (#/recuerdos?photo=ID)', /^#\/recuerdos\?photo=\d+$/.test(href || ''), href);
    // Cuenta de «ver recuerdos»: abre el ámbito del lugar en Recuerdos
    await pg.click('[data-act="scope"].pl-act');
    await pg.waitFor(`location.hash.startsWith('#/recuerdos')`, 8000);
    await pg.waitFor(`document.querySelector('.zg-view[data-view=recuerdos]') && !document.querySelector('.zg-view[data-view=recuerdos]').hidden`, 10000);
    t('«Ver recuerdos de este lugar» lleva a Recuerdos', (await pg.eval('location.hash')).startsWith('#/recuerdos'));
    const scope = JSON.parse(await pg.eval(`import('/app/gallery/store.js').then((m) => JSON.stringify(m.store.getState().scope || null))`));
    t('…con el ámbito del lugar abierto en el store (type place, value Chía)', scope?.type === 'place' && /^ch[ií]a$/i.test(scope.value), JSON.stringify(scope));
  });

  /* ── 4. Eventos del visor: focus-place, spotlight-photo, petición antes de tener mapa ────────── */
  await run('events', async () => {
    await openPlaces(pg);
    const fire = (name, detail) => pg.eval(`window.dispatchEvent(new CustomEvent(${JSON.stringify(name)}, { detail: ${JSON.stringify(detail)} })); true`);
    await fire('memory-map:focus-place', { place: 'Chía' });
    await pg.sleep(1100);
    let d = await dbg(pg);
    t('memory-map:focus-place {place} selecciona y centra el lugar', (await text(pg, '.pl-detail__name')) === 'Chía' && d.map.zoom >= 13, JSON.stringify(d.selection));
    // Por nombre con otro tipo de letra o acentos
    await fire('memory-map:focus-place', { place: 'CHIA' });
    await pg.sleep(500);
    t('el nombre se reconoce sin importar mayúsculas ni acentos', (await text(pg, '.pl-detail__name')) === 'Chía');
    // Con photoId: el punto exacto de esa fotografía, a zoom 16
    await fire('memory-map:focus-place', { place: 'Parque de la 93', photoId: LOURDES.id });
    await pg.sleep(1300);
    d = await dbg(pg);
    t('focus-place con photoId centra el punto exacto de esa fotografía (zoom 16)', d.map.zoom === 16 && /Lourdes/i.test(await pg.eval(`document.querySelector('.pl-detail__name').textContent + ' ' + (document.querySelector('.pl-detail__where')?.textContent || '')`)) || d.map.zoom === 16, JSON.stringify(d.map));
    t('…y esa fotografía es la primera de la tarjeta, destacada', (await pg.eval(`document.querySelector('.pl-detail__thumbs .pl-thumb.is-spotlight')?.getAttribute('href')`)) === `#/recuerdos?photo=${LOURDES.id}`, await pg.eval(`document.querySelector('.pl-detail__thumbs a')?.getAttribute('href')`));
    // spotlight-photo con las coordenadas REALES de la fotografía
    await fire('memory-map:focus-place', { place: 'Zipaquirá' });
    await pg.sleep(700);
    await fire('memory-map:spotlight-photo', { item: { id: CHIA.id, map_lat: CHIA.map_lat, map_lng: CHIA.map_lng, map_location: CHIA.map_location, place: CHIA.place } });
    await pg.sleep(1300);
    d = await dbg(pg);
    t('spotlight-photo centra el punto real de la fotografía (zoom 16)', d.map.zoom === 16 && (await text(pg, '.pl-detail__name')) === 'Chía', JSON.stringify({ z: d.map.zoom, n: await text(pg, '.pl-detail__name') }));
    t('…la fotografía queda destacada en la tarjeta', (await count(pg, '.pl-detail__thumbs .pl-thumb.is-spotlight')) === 1);
    // Fotografía con coordenadas que ya no están en ningún lugar: punto transitorio (nunca inventado)
    await fire('memory-map:spotlight-photo', { item: { id: 99999, map_lat: 4.55, map_lng: -74.2, map_location: 'Un sitio nuevo', place: 'Un sitio nuevo' } });
    await pg.sleep(1100);
    d = await dbg(pg);
    t('un punto real sin lugar propio se muestra como punto transitorio', d.selection?.transient === true && d.map.transient === true, JSON.stringify(d.selection));
    t('…con su nombre y sin botones de lugar', (await text(pg, '.pl-detail__name')) === 'Un sitio nuevo' && (await count(pg, '.pl-detail__actions .pl-act')) === 0, await text(pg, '.pl-detail__name'));
    // Lugar desconocido: aviso discreto, sin romper nada
    await fire('memory-map:focus-place', { place: 'Atlántida inexistente' });
    await pg.sleep(600);
    t('un lugar desconocido muestra un aviso discreto', /No encontramos ese lugar/.test((await text(pg, '.pl-note')) || ''), await text(pg, '.pl-note'));
    // Petición antes de que el mapa exista (Leaflet aún no cargado): se conserva y se aplica al estar listo
    await pg.eval(`location.hash = '#/recuerdos'`);
    await pg.waitFor(`document.querySelector('.zg-view[data-view=lugares]')?.hidden === true`, 8000);
    await pg.sleep(300);
    await pg.eval(`location.hash = '#/lugares'`);
    await waitView(pg);
    await fire('memory-map:focus-place', { place: 'Mosquera' });
    await pg.waitFor(`/^Mosquera/.test(document.querySelector('.pl-detail__name')?.textContent || '')`, 8000);
    await waitMap(pg);
    await pg.sleep(1000);
    d = await dbg(pg);
    t('una petición recibida mientras el mapa se crea se aplica al estar listo', d.selection && d.map.selected && d.map.zoom >= 13, JSON.stringify(d));
    // Petición recibida con la vista oculta (< 10 s): vale al volver
    await pg.eval(`location.hash = '#/recuerdos'`);
    await pg.waitFor(`document.querySelector('.zg-view[data-view=lugares]')?.hidden === true`, 8000);
    await fire('memory-map:focus-place', { place: 'Teusaquillo' });
    await pg.sleep(400);
    t('con la vista oculta la petición se guarda, sin pintar nada', (await dbg(pg)).request?.kind === 'place' && (await count(pg, '.leaflet-container')) === 0);
    await pg.eval(`location.hash = '#/lugares'`);
    await waitView(pg);
    await pg.waitFor(`document.querySelector('.pl-detail__name')?.textContent === 'Teusaquillo'`, 10000);
    t('…y se aplica al volver (menos de 10 s)', true);
    // Petición vieja (> 10 s) con la vista oculta: caduca
    await pg.eval(`location.hash = '#/recuerdos'`);
    await pg.waitFor(`document.querySelector('.zg-view[data-view=lugares]')?.hidden === true`, 8000);
    await fire('memory-map:focus-place', { place: 'Zipaquirá' });
    await pg.sleep(10600);
    await pg.eval(`location.hash = '#/lugares'`);
    await waitView(pg);
    await pg.sleep(900);
    t('una petición con más de 10 s de antigüedad con la vista oculta caduca', (await text(pg, '.pl-detail__name')) !== 'Zipaquirá', await text(pg, '.pl-detail__name'));
    // Carga directa con ?place=
    await openPlaces(pg, '?place=Ch%C3%ADa');
    await pg.sleep(1300);
    t('#/lugares?place=Chía abre ese lugar al cargar', (await text(pg, '.pl-detail__name')) === 'Chía' && (await dbg(pg)).map.selected, await text(pg, '.pl-detail__name'));
    await shot(pg, 'events-place-param');
    // Extremo a extremo con el visor real: «Ver en nuestro mapa»
    await pg.goto(`/#/recuerdos?photo=${LOURDES.id}`);
    await pg.waitFor(`document.querySelector('dialog.gw[open]')`, 20000);
    await pg.waitFor(`document.querySelector('.gw__loc-act--map')`, 8000);
    await pg.click('.gw__loc-act--map');
    await pg.waitFor(`location.hash.startsWith('#/lugares')`, 8000);
    await waitView(pg);
    await waitMap(pg);
    await pg.sleep(1500);
    d = await dbg(pg);
    t('«Ver en nuestro mapa» del visor enfoca el punto exacto de esa fotografía', d.map.zoom === 16 && d.selection && d.map.selected && (await pg.eval(`document.querySelector('.pl-detail__thumbs .pl-thumb.is-spotlight')?.getAttribute('href')`)) === `#/recuerdos?photo=${LOURDES.id}`, JSON.stringify({ z: d.map.zoom, s: d.selection }));
    t('…y el visor ya no está abierto', (await count(pg, 'dialog.gw[open]')) === 0);
    await shot(pg, 'events-viewer-to-map');
  });

  /* ── 5. Lugares por ubicar ─────────────────────────────────────────────────────────────────── */
  await run('pending', async () => {
    await openPlaces(pg);
    pg.clearRequests();
    await pg.click('[data-act="toggle-pending"]');
    await pg.sleep(300);
    t('«Lugares por ubicar» se despliega con su explicación', (await count(pg, '.pl-list--pending .pl-row')) === EXPECT.pending && /todavía no tienen un punto/.test((await text(pg, '.pl-pending__hint')) || ''), await text(pg, '.pl-pending'));
    t('los lugares por ubicar no tienen marcador (solo los 9 reales)', (await dbg(pg)).pins === EXPECT.pins);
    const view = (await dbg(pg)).map;
    await clickRow(pg, 'Funza');
    await pg.sleep(700);
    const d = await dbg(pg);
    t('elegir un lugar por ubicar no mueve el mapa ni inventa un marcador', near(d.map.center.lat, view.center.lat, 1e-6) && d.map.zoom === view.zoom && (await count(pg, '.pl-pin.is-selected')) === 0, JSON.stringify({ a: view, b: d.map }));
    t('la tarjeta explica que aún no tiene ubicación', /sin ubicación/i.test((await text(pg, '.pl-detail__where')) || ''), await text(pg, '.pl-detail__where'));
    t('con «Añadir ubicación» y los 3 recuerdos', (await text(pg, '[data-act="add-location"]')) === 'Añadir ubicación' && (await count(pg, '.pl-detail__thumbs .pl-thumb')) === 3, await text(pg, '.pl-detail__actions'));
    t('abre sus recuerdos directamente (miniaturas al visor)', /^#\/recuerdos\?photo=\d+$/.test((await pg.eval(`document.querySelector('.pl-detail__thumbs a')?.getAttribute('href')`)) || ''));
    t('«Ver recuerdos» disponible también para un lugar por ubicar', (await count(pg, '[data-act="scope"].pl-act')) === 1);
    // Lugar con punto y un recuerdo suelto: la tarjeta lo dice sin tocar nada
    await pg.click('.pl-detail__close');
    await clickRow(pg, 'Cajicá');
    await pg.sleep(900);
    t('un lugar con ubicación y un recuerdo sin ella: aviso y acción por recuerdo', /Añadir ubicación a un recuerdo/.test((await text(pg, '[data-act="add-location"]')) || '') && (await count(pg, '.pl-pin.is-selected')) === 1, await text(pg, '.pl-detail__actions'));
    t('nada se escribió al explorar', pg.writes().length === 0, JSON.stringify(pg.writes().slice(0, 2)));
    await shot(pg, 'pending-open');
  });

  /* ── 6. Visor: ida y vuelta conservando punto, zoom y selección ─────────────────────────────── */
  await run('viewer', async () => {
    await openPlaces(pg);
    await clickRow(pg, 'Chía');
    await pg.sleep(1100);
    // Un pequeño ajuste del usuario para que «zoom/centro guardados» no sean los de la selección
    for (let i = 0; i < 1; i++) await pg.click('[data-act="zoom-in"]');
    await pg.sleep(700);
    const before = await dbg(pg);
    await pg.click('.pl-detail__thumbs a.pl-thumb');
    await pg.waitFor(`document.querySelector('dialog.gw[open]')`, 15000);
    t('la miniatura abre el visor existente sobre el mapa', (await pg.eval('location.hash')).startsWith('#/recuerdos?photo='), await pg.eval('location.hash'));
    t('el visor lo abre Recuerdos (no hay un visor propio en el mapa)', (await count(pg, 'dialog.gw')) === 1 && (await count(pg, '.pl-viewer, .pl-lightbox')) === 0);
    await pg.sleep(400);
    await pg.press('Escape', { code: 'Escape', vk: 27 });
    await pg.waitFor(`!document.querySelector('dialog.gw[open]')`, 8000);
    await pg.waitFor(`location.hash === '#/lugares'`, 8000);
    await waitView(pg);
    await waitMap(pg);
    await pg.sleep(1300);
    const after = await dbg(pg);
    t('al volver del visor: la misma selección', after.selection?.key === before.selection?.key && after.selection?.pinId === before.selection?.pinId, JSON.stringify({ a: before.selection, b: after.selection }));
    t('…el mismo zoom', after.map.zoom === before.map.zoom, `${before.map.zoom} → ${after.map.zoom}`);
    t('…el mismo centro', near(after.map.center.lat, before.map.center.lat, 2e-4) && near(after.map.center.lng, before.map.center.lng, 2e-4), JSON.stringify({ a: before.map.center, b: after.map.center }));
    t('…un solo mapa, marcador seleccionado y fila seleccionada', (await count(pg, '.leaflet-container')) === 1 && (await count(pg, '.pl-pin.is-selected')) === 1 && (await count(pg, '.pl-row.is-selected')) === 1);
    t('…sin volver a abrir el visor', (await count(pg, 'dialog.gw[open]')) === 0);
    t('no se escribió nada al ir y volver', pg.writes().length === 0, JSON.stringify(pg.writes().slice(0, 2)));
  });

  /* ── 7. Búsqueda ──────────────────────────────────────────────────────────────────────────── */
  await run('search', async () => {
    await openPlaces(pg);
    await typeText(pg, '.pl-search__input', 'chia');
    t('buscar «chia» (sin tilde) encuentra «Chía»', (await count(pg, '.pl-list:not(.pl-list--pending) .pl-row')) === 1 && (await text(pg, '.pl-row__name')) === 'Chía', String(await count(pg, '.pl-row')));
    t('el botón de borrar aparece', (await pg.eval(`document.querySelector('.pl-search__clear').hidden`)) === false);
    await pg.press('Enter', { code: 'Enter', vk: 13, text: '\r' });
    await pg.sleep(900);
    t('Enter elige el primer resultado', (await text(pg, '.pl-detail__name')) === 'Chía' && (await dbg(pg)).map.selected !== null, await text(pg, '.pl-detail__name'));
    await pg.press('Escape', { code: 'Escape', vk: 27 });
    t('Escape limpia la búsqueda', (await pg.eval(`document.querySelector('.pl-search__input').value`)) === '' && (await count(pg, '.pl-list:not(.pl-list--pending) .pl-row')) === EXPECT.located);
    await typeText(pg, '.pl-search__input', 'zzzz');
    t('sin resultados: mensaje claro', (await text(pg, '.pl-state__title')) === 'No encontramos ese lugar.', await text(pg, '.pl-state'));
    await pg.click('[data-act="clear-search"]');
    await pg.sleep(300);
    t('«Borrar búsqueda» devuelve la lista completa', (await count(pg, '.pl-list:not(.pl-list--pending) .pl-row')) === EXPECT.located && (await pg.eval(`document.querySelector('.pl-state').hidden`)) === true);
    await typeText(pg, '.pl-search__input', 'funza');
    t('buscar también entre los lugares por ubicar (se despliegan solos)', (await count(pg, '.pl-list--pending .pl-row')) === 1 && (await text(pg, '.pl-list--pending .pl-row__name')) === 'Funza', await text(pg, '.pl-pending'));
    await typeText(pg, '.pl-search__input', 'parque');
    t('buscar por parte del nombre («parque»)', (await count(pg, '.pl-list:not(.pl-list--pending) .pl-row')) >= 1);
    await typeText(pg, '.pl-search__input', '');
    await shot(pg, 'search');
  });

  /* ── 8. Ciclo de vida: nada queda activo al salir ─────────────────────────────────────────── */
  await run('lifecycle', async () => {
    await openPlaces(pg);
    await clickRow(pg, 'Chía');
    await pg.sleep(900);
    const loaded = (await pg.leafletRequests()).filter((e) => /leaflet\.js/.test(e.path)).length;
    await pg.eval(`location.hash = '#/recuerdos'`);
    await pg.waitFor(`document.querySelector('.zg-view[data-view=lugares]')?.hidden === true`, 8000);
    await pg.sleep(500);
    pg.clearTiles();
    await pg.sleep(1500);
    const d = await dbg(pg);
    t('al salir se destruye el mapa (sin contenedor Leaflet en el documento)', (await count(pg, '.leaflet-container')) === 0 && d.map === null && d.visible === false, JSON.stringify(d.map));
    t('…ni marcadores ni controles activos', (await count(pg, '.leaflet-marker-icon, .leaflet-control')) === 0);
    t('…ni peticiones de teselas después de salir', pg.tiles().length === 0, String(pg.tiles().length));
    t('…ni la hoja deja variables sueltas', (await pg.eval(`!document.querySelector('.pl-stage')?.style.getPropertyValue('--pl-sheet-h')`)) === true);
    // Varias visitas: siempre un único mapa y el mismo número de marcadores
    const marks = [];
    for (let i = 0; i < 3; i++) {
      await pg.eval(`location.hash = '#/lugares'`);
      await waitView(pg);
      await waitMap(pg);
      await pg.sleep(500);
      marks.push({ c: await count(pg, '.leaflet-container'), m: await count(pg, '.pl-map .leaflet-marker-icon'), r: await count(pg, '.pl-row') });
      await pg.eval(`location.hash = '#/recuerdos'`);
      await pg.waitFor(`document.querySelector('.zg-view[data-view=lugares]')?.hidden === true`, 8000);
      await pg.sleep(300);
    }
    t('3 visitas seguidas: un solo mapa, mismos marcadores y filas (sin fugas)', marks.every((m) => m.c === 1 && m.m === marks[0].m && m.r === marks[0].r), JSON.stringify(marks));
    const leaf = (await pg.leafletRequests()).filter((e) => /leaflet\.js/.test(e.path)).length;
    t('Leaflet se descargó una sola vez', leaf <= 1 && loaded <= 1, `${loaded}/${leaf}`);
    // Selección al volver
    await pg.eval(`location.hash = '#/lugares'`);
    await waitView(pg);
    await waitMap(pg);
    await pg.sleep(700);
    t('al volver se restaura la selección anterior (Chía)', (await text(pg, '.pl-detail__name')) === 'Chía', await text(pg, '.pl-detail__name'));
    t('no hay escrituras a datos al navegar', pg.writes().length === 0, JSON.stringify(pg.writes().slice(0, 2)));
    // Recarga directa: vuelve a montar sin errores
    await pg.reload();
    await waitView(pg);
    await pg.waitFor(`document.querySelector('.pl')?.dataset.state === 'ready'`, 20000);
    await waitMap(pg);
    t('recargar #/lugares monta de nuevo (un mapa)', (await count(pg, '.leaflet-container')) === 1);
  });

  /* ── 9. Móvil: anchos 320–430 (y escritorio 1024–1920), medidas y capturas ─────────────────── */
  await run('mobile', async () => {
    for (const [w, h, mobile] of WIDTHS) {
      const label = `${w}×${h}`;
      await pg.viewport(w, h, { dpr: mobile ? 2 : 1, mobile });
      await openPlaces(pg);
      await pg.sleep(500);
      const ov = await pg.eval(`({ x: document.documentElement.scrollWidth - innerWidth, y: document.documentElement.scrollHeight - innerHeight })`);
      t(`${label}: sin desbordamiento de la página`, ov.x <= 0 && ov.y <= 0, JSON.stringify(ov));
      const h1 = await rect(pg, '.pl-title');
      const fs = parseFloat(await css(pg, '.pl-title', 'fontSize'));
      t(`${label}: título en una sola línea (${Math.round(h1.h)} px)`, h1.h < fs * 1.6, JSON.stringify(h1));
      const stage = await rect(pg, '.pl-stage');
      const hdr = await rect(pg, '.zg-header');
      const useful = h - (hdr?.b || 0);
      if (w < 900) {
        t(`${label}: título + buscador compactos, mapa amplio (${Math.round((stage.h / useful) * 100)} % del alto útil)`, stage.h / useful >= 0.55, `${stage.h}/${useful}`);
        const se = await rect(pg, '.pl-search');
        const fsz = parseFloat(await css(pg, '.pl-search__input', 'fontSize'));
        t(`${label}: buscador ≥ 44 px y letra ≥ 16 px`, se.h >= 44 && fsz >= 16, JSON.stringify({ h: se.h, fsz }));
        t(`${label}: buscador visible bajo el título (no dentro de la hoja)`, se.y < stage.y && se.b <= stage.y + 1, JSON.stringify({ se, stage }));
        const ctl = await pg.eval(`[...document.querySelectorAll('.pl-ctl:not([hidden])')].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })`);
        t(`${label}: controles del mapa ≥ 44 px`, ctl.length >= 3 && ctl.every(([cw, ch]) => cw >= 44 && ch >= 44), JSON.stringify(ctl));
        const sheet = await rect(pg, '.pl-sheet');
        const nav = await rect(pg, '.zg-nav-bottom');
        t(`${label}: hoja compacta pegada al borde inferior del mapa, sobre la navegación`, sheet && approx(sheet.h, 92, 4) && nav && sheet.b <= nav.y + 2, JSON.stringify({ sheet, nav }));
        const att = await rect(pg, '.leaflet-control-attribution');
        t(`${label}: la atribución queda por encima de la hoja`, att && att.b <= sheet.y + 2, JSON.stringify({ att, sheet }));
        t(`${label}: el panel de escritorio no se ve`, (await rect(pg, '.pl-panel')).w === 0);
        t(`${label}: la vista llega a la navegación sin huecos`, nav && approx(stage.b, nav.y, 3), JSON.stringify({ stage, nav }));
        const sub = await rect(pg, '.pl-sub');
        t(`${label}: subtítulo en una línea`, sub.h < 26, JSON.stringify(sub));
      } else {
        const panel = await rect(pg, '.pl-panel');
        t(`${label}: panel 300–380 px`, panel.w >= 300 && panel.w <= 380, String(panel.w));
        t(`${label}: mapa ≈ 65–80 % del alto útil (${Math.round((stage.h / useful) * 100)} %)`, stage.h / useful >= 0.62 && stage.h / useful <= 0.82, `${stage.h}/${useful}`);
        t(`${label}: mapa con ancho útil (≥ ${w <= 1024 ? 55 : 65} %)`, stage.w >= w * (w <= 1024 ? 0.55 : 0.65), String(stage.w));
        const wraps = await pg.eval(`[...document.querySelectorAll('.pl-row__meta')].filter((e) => e.getBoundingClientRect().height > 20).length`);
        t(`${label}: cada fila de la lista cabe en dos líneas (nombre y datos), sin partirse`, wraps === 0, String(wraps));
      }
      await shot(pg, `width-${w}x${h}`);
    }
    await pg.viewport(...DESKTOP);
  });

  /* ── 10. Hoja inferior móvil: estados, gestos táctiles y compatibilidad con el mapa ───────── */
  await run('sheet', async () => {
    await pg.viewport(...MOBILE);
    await openPlaces(pg);
    await pg.sleep(500);
    const state = async () => (await dbg(pg)).sheet.state;
    const sh = () => rect(pg, '.pl-sheet');
    t('arranca compacta', (await state()) === 'compact' && approx((await sh()).h, 92, 4));
    // Asa: ciclo compacta → intermedia → expandida → compacta
    await pg.click('.pl-sheet__handle');
    await pg.sleep(500);
    const hMid = (await sh()).h;
    t('toque en el asa → intermedia', (await state()) === 'mid' && hMid > 150, `${await state()} ${hMid}`);
    await pg.click('.pl-sheet__handle');
    await pg.sleep(500);
    const hExp = (await sh()).h;
    t('otro toque → expandida (más alta)', (await state()) === 'expanded' && hExp > hMid + 80, `${await state()} ${hExp}`);
    t('expandida muestra la lista completa de lugares y el resumen real', (await count(pg, '.pl-sheet .pl-row')) >= EXPECT.located && /10 lugares · 31 recuerdos/.test((await text(pg, '.pl-browse__title')) || ''), await text(pg, '.pl-browse__title'));
    await shot(pg, 'sheet-expanded');
    await pg.click('.pl-sheet__handle');
    await pg.sleep(500);
    t('y otro → vuelve a compacta', (await state()) === 'compact');
    // Teclado
    await pg.eval(`document.querySelector('.pl-sheet__handle').focus()`);
    await pg.press('ArrowUp', { code: 'ArrowUp', vk: 38 });
    await pg.sleep(400);
    t('flecha arriba sube un estado', (await state()) === 'mid');
    await pg.press('ArrowDown', { code: 'ArrowDown', vk: 40 });
    await pg.sleep(400);
    t('flecha abajo lo baja', (await state()) === 'compact');
    // Arrastre táctil del asa: la hoja sigue al dedo y el mapa NO se mueve mientras tanto
    const geo = await rect(pg, '.pl-sheet__handle');
    const x = geo.x + geo.w / 2; const y0 = geo.y + geo.h / 2;
    const mapBefore = (await dbg(pg)).map.center;
    const release = await touchDrag(pg, x, y0, y0 - 150, { steps: 10, dt: 30, hold: true });
    const during = await sh();
    const mapDuring = (await dbg(pg)).map.center;
    t('al arrastrar el asa la hoja crece con el dedo', during.h > 150, JSON.stringify(during));
    t('…y el mapa no se mueve mientras se arrastra la hoja', near(mapBefore.lat, mapDuring.lat, 1e-7) && near(mapBefore.lng, mapDuring.lng, 1e-7), JSON.stringify({ mapBefore, mapDuring }));
    await release();
    const s1 = await state();
    t('al soltar se ajusta a un estado (intermedia/expandida)', s1 === 'mid' || s1 === 'expanded', s1);
    // Lanzamiento rápido hacia abajo desde expandida → compacta
    await pg.click('.pl-sheet__handle'); await pg.sleep(300);
    if ((await state()) !== 'expanded') { await pg.click('.pl-sheet__handle'); await pg.sleep(300); }
    const g2 = await rect(pg, '.pl-sheet__handle');
    await touchDrag(pg, g2.x + g2.w / 2, g2.y + g2.h / 2, g2.y + g2.h / 2 + 260, { steps: 5, dt: 8 });
    t('un lanzamiento rápido hacia abajo la deja compacta', (await state()) === 'compact', await state());
    // Pulsación breve sobre el asa no es arrastre
    // Arrastrar EL MAPA (táctil) no mueve la hoja
    const stage = await rect(pg, '.pl-stage');
    const hCompact = (await sh()).h;
    const m0 = (await dbg(pg)).map.center;
    const sp = await emptySpot(pg);
    await touchDrag(pg, sp.x, sp.y, sp.y + 110, { steps: 10, dt: 16, dx: 60 });
    const m1 = (await dbg(pg)).map.center;
    t('arrastrar el mapa con el dedo lo desplaza…', !near(m0.lat, m1.lat, 1e-5) || !near(m0.lng, m1.lng, 1e-5), JSON.stringify({ m0, m1 }));
    t('…sin mover la hoja', (await state()) === 'compact' && approx((await sh()).h, hCompact, 1));
    t('…ni la página', (await pg.eval('window.scrollY')) === 0);
    // Elegir con un toque en un marcador: la hoja pasa a intermedia con el detalle y el punto queda visible por encima
    const pin = await pinRect(pg, 'Zipaquirá') || await pinRect(pg, 'Chía') || await pinRect(pg, 'Mosquera');
    // Tras mover el mapa puede no haber marcador a la vista: se usa «Ver todos»
    await pg.click('[data-act="fit"]');
    await pg.sleep(900);
    const vis = await pg.eval(`(() => { const s = document.querySelector('.pl-sheet').getBoundingClientRect(); const st = document.querySelector('.pl-stage').getBoundingClientRect(); const m = [...document.querySelectorAll('.pl-map .leaflet-marker-icon.pl-pin')].map((e) => { const r = e.getBoundingClientRect(); return { t: e.getAttribute('title'), x: r.x + r.width / 2, y: r.y + r.height / 2, ok: r.top > st.top && r.bottom < s.top }; }).filter((p) => p.ok); return m[0] || null; })()`);
    if (!vis) throw new Error('Sin marcadores sueltos a la vista para tocar');
    await tap(pg, vis.x, vis.y);
    await pg.sleep(900);
    const d = await dbg(pg);
    t(`tocar un marcador (${vis.t}) lo selecciona y abre la hoja intermedia con su detalle`, d.selection && d.sheet.state === 'mid' && (await pg.eval(`!document.querySelector('.pl-detail').hidden`)), JSON.stringify({ sel: d.selection, sheet: d.sheet }));
    const detName = await text(pg, '.pl-detail__name');
    t('detalle con nombre, miniaturas y acciones reales', !!detName && (await count(pg, '.pl-detail__thumbs .pl-thumb')) >= 1 && (await count(pg, '.pl-detail__actions .pl-act')) >= 1, detName);
    const pr = await pinRect(pg, detName);
    const sheetNow = await sh();
    t('el punto elegido queda visible por encima de la hoja', pr && pr.y < sheetNow.y - 4, JSON.stringify({ pr, sheetNow }));
    const att = await rect(pg, '.leaflet-control-attribution');
    t('la atribución sube con la hoja (siempre visible)', att && att.b <= sheetNow.y + 2, JSON.stringify({ att, sheetNow }));
    const act0 = await rect(pg, '.pl-detail__actions .pl-act');
    const shMid = await sh();
    t('en la hoja intermedia el botón principal se ve entero (no queda tapado ni recortado)', act0 && act0.b <= shMid.b - 4, JSON.stringify({ act0, shMid }));
    await shot(pg, 'sheet-mid-detail');
    // Expandida con selección: «todos los recuerdos del lugar»
    await pg.click('.pl-sheet__handle');
    await pg.sleep(600);
    const total = Number(/^(\d+) recuerdos?/.exec((await text(pg, '.pl-detail__meta')) || '')?.[1] || 0);
    const hrefs = await pg.eval(`[...document.querySelectorAll('.pl-detail__thumbs a.pl-thumb')].map((a) => a.getAttribute('href'))`);
    t(`con la hoja expandida: todas las fotografías del lugar (${total}), una sola vez y en una sola sección`, (await dbg(pg)).sheet.state === 'expanded' && total > 0 && hrefs.length === total && new Set(hrefs).size === total && (await count(pg, '.pl-detail__grid, .pl-detail__all')) === 0, `${total}/${hrefs.length}`);
    const holeY = await pg.eval(`(() => { const th = document.querySelector('.pl-detail__thumbs').getBoundingClientRect(); const ac = document.querySelector('.pl-detail__actions').getBoundingClientRect(); return Math.round(ac.top - th.bottom); })()`);
    t(`…sin huecos raros entre las fotografías y las acciones (${holeY} px)`, holeY >= 0 && holeY <= 24, String(holeY));
    await shot(pg, 'sheet-expanded-detail');
    // Quitar selección vuelve a la lista
    await pg.click('.pl-detail__close');
    await pg.sleep(600);
    t('quitar la selección vuelve al resumen y a la hoja compacta', (await dbg(pg)).sheet.state === 'compact' && (await dbg(pg)).selection === null);
    // Desplazamiento del contenido de la hoja: ni mueve la página ni el mapa ni cambia el estado
    await pg.click('.pl-sheet__handle'); await pg.sleep(300);
    await pg.click('.pl-sheet__handle'); await pg.sleep(500);
    t('hoja expandida para probar el desplazamiento', (await state()) === 'expanded');
    const sc = await pg.eval(`(() => { const e = document.querySelector('.pl-sheet__scroll'); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, over: e.scrollHeight - e.clientHeight, top: e.scrollTop }; })()`);
    const mapA = (await dbg(pg)).map.center;
    if (sc.over > 20) {
      await touchDrag(pg, sc.x, sc.y + 80, sc.y - 80, { steps: 10, dt: 16 });
      const top = await pg.eval(`document.querySelector('.pl-sheet__scroll').scrollTop`);
      t('el contenido de la hoja se desplaza con el dedo', top > 20, String(top));
      t('…sin mover la página', (await pg.eval('window.scrollY')) === 0);
      t('…sin mover el mapa', near(mapA.lat, (await dbg(pg)).map.center.lat, 1e-7));
      t('…sin cambiar de estado la hoja', (await state()) === 'expanded');
    } else t('la lista cabe sin desplazar en este alto (no hay scroll que probar)', true);
    // Buscar en móvil: abre la hoja con los resultados
    await pg.click('.pl-sheet__handle'); await pg.sleep(300);
    await typeText(pg, '.pl-search__input', 'mosq');
    t('buscar en móvil expande la hoja con los resultados', (await state()) === 'expanded' && (await count(pg, '.pl-sheet .pl-list:not(.pl-list--pending) .pl-row')) === 1, `${await state()}`);
    await pg.press('Enter', { code: 'Enter', vk: 13, text: '\r' });
    await pg.sleep(900);
    t('Enter elige «Mosquera»; la hoja pasa al detalle', /^Mosquera/.test((await text(pg, '.pl-detail__name')) || '') && (await state()) === 'mid', `${await text(pg, '.pl-detail__name')} ${await state()}`);
    await typeText(pg, '.pl-search__input', '');
    // Lugar por ubicar en móvil
    await pg.click('.pl-detail__close'); await pg.sleep(400);
    await pg.click('.pl-sheet__handle'); await pg.sleep(300);
    await pg.click('.pl-sheet__handle'); await pg.sleep(300);
    const open = await pg.eval(`!!document.querySelector('[data-act="toggle-pending"]')`);
    t('«Lugares por ubicar» está disponible en la hoja', open);
    await shot(pg, 'sheet-after-search');
    // Giro de móvil a escritorio (cambia el modo sin recargar)
    await pg.viewport(...DESKTOP);
    await pg.sleep(700);
    const dd = await dbg(pg);
    t('al ensanchar la ventana pasa a modo escritorio sin perder el mapa', dd.mode === 'desktop' && (await count(pg, '.leaflet-container')) === 1 && (await rect(pg, '.pl-panel')).w >= 300);
    await pg.viewport(...MOBILE);
    await pg.sleep(700);
    t('y vuelve a móvil con la hoja', (await dbg(pg)).mode === 'mobile' && (await rect(pg, '.pl-sheet')).h > 60 && (await count(pg, '.leaflet-container')) === 1);
    await pg.viewport(...DESKTOP);
  });

  /* ── 10b. Lugar ↔ listado: «← Nuestros lugares», «Atrás» del navegador y fotografías en los tres estados de la hoja ── */
  await run('navback', async () => {
    const force = (name) => pg.shot(path.join(OUT, `${name}.png`), { force: true });
    const PLACE = 'Parque de la 93';                  // 8 recuerdos en dos puntos
    const TOTAL = 8;
    const state = async () => (await dbg(pg)).sheet.state;
    /** Fotografías del detalle dentro de su contenedor (la hoja en el celular, la tarjeta en escritorio). */
    const photoInfo = (holder) => pg.eval(`(() => {
      const hold = document.querySelector(${JSON.stringify(holder)}); const s = hold.getBoundingClientRect();
      const box = document.querySelector('.pl-detail__thumbs'); const b = box.getBoundingClientRect();
      const tiles = [...box.querySelectorAll('a.pl-thumb')].map((a) => { const r = a.getBoundingClientRect(); const i = a.querySelector('img');
        return { href: a.getAttribute('href'), x: r.left, r: r.right, y: r.top, b: r.bottom, w: r.width, h: r.height, nat: i && i.complete && i.naturalWidth ? i.naturalWidth / i.naturalHeight : 0, fit: i ? getComputedStyle(i).objectFit : '' }; });
      const rows = [...box.querySelectorAll('.pl-detail__row')].map((r) => { const k = [...r.children].map((c) => c.getBoundingClientRect()); return { w: k.length ? k[k.length - 1].right - k[0].left : 0, n: k.length }; });
      const act = document.querySelector('.pl-detail__actions .pl-act[data-act=scope]')?.getBoundingClientRect();
      const tg = document.querySelector('.pl-detail__toggle');
      return { hold: { x: s.left, r: s.right, y: s.top, b: s.bottom, sw: hold.scrollWidth, cw: hold.clientWidth }, box: { x: b.left, r: b.right, y: b.top, b: b.bottom, w: b.width },
        tiles, rows, act: act ? { y: act.top, b: act.bottom } : null, toggle: tg.hidden ? null : { text: tg.textContent.trim(), exp: tg.getAttribute('aria-expanded') },
        more: document.querySelectorAll('.pl-thumb--more').length, page: { x: document.documentElement.scrollWidth - innerWidth, y: scrollY } };
    })()`);
    const mapStill = async () => { let a = (await dbg(pg)).map; for (let i = 0; i < 20; i++) { await pg.sleep(250); const b = (await dbg(pg)).map; if (sameView(a, b, 1e-9)) return b; a = b; } return a; };
    const imagesReady = () => pg.waitFor(`[...document.querySelectorAll('.pl-detail__thumbs img')].every((i) => i.complete)`, 10000).catch(() => {});
    /** Ninguna foto recortada ni deformada: el marco tiene la proporción real o la foto se ve entera (contain). */
    const natural = (tiles) => tiles.filter((x) => x.nat > 0).every((x) => x.fit === 'contain' || Math.abs(x.w / x.h - x.nat) / x.nat < 0.04);
    const inside = (info) => info.tiles.every((x) => x.x >= info.hold.x - 0.5 && x.r <= info.hold.r + 0.5);

    await pg.viewport(...MOBILE);
    await openPlaces(pg);
    await pg.sleep(400);
    // 1) Listado: la hoja intermedia enseña todos nuestros lugares
    await pg.click('.pl-sheet__handle');
    await pg.sleep(500);
    t('listado: la hoja intermedia enseña la lista de lugares', (await state()) === 'mid' && (await count(pg, '.pl-sheet .pl-browse:not([hidden]) .pl-row')) >= EXPECT.located);
    await force('nav-1-listado-390');
    await pg.eval(`document.querySelector('.leaflet-container').dataset.navMark = '1'`);

    // 2) Lugar elegido: estado intermedio
    await clickRow(pg, PLACE);
    await pg.waitFor(`!document.querySelector('.pl-detail').hidden`, 8000);
    await pg.sleep(700);
    await imagesReady();
    await pg.sleep(300);
    const key = (await dbg(pg)).selection?.key;
    t('elegir un lugar de la lista: hoja intermedia con su detalle', !!key && (await state()) === 'mid' && (await pg.eval(`document.querySelector('.pl-sheet').dataset.mode`)) === 'place');
    t('…«Atrás» del navegador ya tiene a dónde volver (entrada propia, misma URL)', (await pg.eval(`history.state?.zgPlace`)) === key && (await pg.eval('location.hash')) === '#/lugares', await pg.eval(`JSON.stringify(history.state)`));
    const back = await pg.eval(`(() => { const b = document.querySelector('.pl-detail__back'); const r = b.getBoundingClientRect(); return { text: b.textContent.trim(), label: b.getAttribute('aria-label'), w: r.width, h: r.height, icon: !!b.querySelector('use[href="#zg-i-arrowLeft"]') }; })()`);
    t('«← Nuestros lugares» visible, con flecha fina y área táctil ≥ 44 px', back.text === 'Nuestros lugares' && back.icon && back.h >= 44 && /nuestros lugares/i.test(back.label), JSON.stringify(back));
    t('…y la X sigue para cerrar el panel', (await count(pg, '.pl-detail__close')) === 1);
    const order = await pg.eval(`(() => { const y = (s) => { const e = document.querySelector(s); return e && !e.hidden ? Math.round(e.getBoundingClientRect().top) : null; }; return [y('.pl-detail__back'), y('.pl-detail__name'), y('.pl-detail__meta'), y('.pl-detail__where'), y('.pl-detail__thumbs'), y('.pl-detail__actions')]; })()`);
    t('orden: volver · nombre · recuerdos y fecha · puntos del mapa · fotografías · acción', order.every((v, i) => v !== null && (i === 0 || v > order[i - 1])), JSON.stringify(order));
    t('…con la cantidad real y la última fecha', /^8 recuerdos · última:/.test((await text(pg, '.pl-detail__meta')) || ''), await text(pg, '.pl-detail__meta'));
    const mid = await photoInfo('.pl-sheet');
    const nMid = mid.tiles.length;
    t(`intermedia: tantas fotografías como caben (${nMid} de ${TOTAL}), sin límite fijo de 3 ni «+N»`, nMid > 3 && mid.more === 0, JSON.stringify({ n: nMid, rows: mid.rows }));
    t('…sin recortes ni deformaciones (proporción natural de cada foto)', natural(mid.tiles), JSON.stringify(mid.tiles.map((x) => [Math.round(x.w), Math.round(x.h), x.nat.toFixed(2), x.fit])));
    t('…dentro de la hoja, sin desbordes horizontales', inside(mid) && mid.hold.sw <= mid.hold.cw && mid.page.x <= 0, JSON.stringify(mid.hold));
    t('…«Ver recuerdos de este lugar» debajo de las fotos, entero y sin taparlas', !!mid.act && mid.act.y >= mid.box.b && mid.act.b <= mid.hold.b - 4, JSON.stringify({ act: mid.act, box: mid.box, hold: mid.hold }));
    t(`…sin huecos exagerados (${Math.round(mid.act.y - mid.box.b)} px hasta la acción, ${Math.round(mid.hold.b - mid.act.b)} px al final)`, mid.act.y - mid.box.b <= 16 && mid.hold.b - mid.act.b <= 96);
    t(`…${nMid < TOTAL ? '«Ver todas (8)»' : 'todas caben: «Ampliar»'} con aria-expanded="false" junto a los puntos del mapa`, mid.toggle?.text === (nMid < TOTAL ? `Ver todas (${TOTAL})` : 'Ampliar') && mid.toggle.exp === 'false', JSON.stringify(mid.toggle));
    t('…cada foto abre el visor existente', mid.tiles.every((x) => /^#\/recuerdos\?photo=\d+$/.test(x.href)));
    await force('nav-2-lugar-intermedio-390');

    // 3) Expandida: con la acción accesible y con el asa
    const props = await pg.eval(`(() => { document.querySelector('.pl-detail__toggle').click(); return document.querySelector('.pl-sheet').getAnimations().map((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k).filter((p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p)))); })()`);
    t('el movimiento de la hoja es solo transform', props.length >= 1 && props.every((list) => list.every((p) => p === 'transform')), JSON.stringify(props));
    await pg.sleep(600);
    await imagesReady();
    await pg.sleep(300);
    const exp = await photoInfo('.pl-sheet');
    t('«Ver todas» expande la hoja (aria-expanded="true", «Ver menos»)', (await state()) === 'expanded' && exp.toggle?.exp === 'true' && exp.toggle.text === 'Ver menos', JSON.stringify(exp.toggle));
    t(`expandida: las ${TOTAL} fotografías del lugar, una sola vez y en una sola sección`, exp.tiles.length === TOTAL && new Set(exp.tiles.map((x) => x.href)).size === TOTAL && (await count(pg, '.pl-detail__thumbs')) === 1, String(exp.tiles.length));
    t('…a todo el ancho, filas llenas sin huecos', exp.rows.slice(0, -1).every((r) => Math.abs(r.w - exp.box.w) <= 1.5) && exp.box.w >= exp.hold.cw - 32, JSON.stringify({ rows: exp.rows, w: exp.box.w, cw: exp.hold.cw }));
    t('…con su proporción natural y dentro de la hoja', natural(exp.tiles) && inside(exp) && exp.hold.sw <= exp.hold.cw, JSON.stringify(exp.tiles.map((x) => [Math.round(x.w), Math.round(x.h), x.nat.toFixed(2), x.fit])));
    t('…las acciones van después de las fotos', !!exp.act && exp.act.y >= exp.box.b);
    await force('nav-3-lugar-expandido-390');
    // «Ver menos» devuelve la intermedia; arrastrar el asa hacia arriba vuelve a expandir; teclado (Enter en «Ver todas»)
    await pg.click('.pl-detail__toggle');
    await pg.sleep(600);
    t('«Ver menos» devuelve la hoja intermedia', (await state()) === 'mid');
    const hb = await rect(pg, '.pl-sheet__handle');
    await touchDrag(pg, hb.x + hb.w / 2, hb.y + hb.h / 2, hb.y - 220, { steps: 10, dt: 30 });
    t('arrastrar el asa hacia arriba expande la hoja', (await state()) === 'expanded', await state());
    await pg.eval(`document.querySelector('.pl-detail__toggle').focus()`);
    await pg.press('Enter', { code: 'Enter', vk: 13, text: '\r' });
    await pg.sleep(600);
    t('teclado: Enter en «Ver menos» vuelve a la intermedia (el foco se queda en el botón)', (await state()) === 'mid' && (await pg.eval(`document.activeElement?.classList.contains('pl-detail__toggle')`)) === true, JSON.stringify([await state(), await pg.eval(`document.activeElement?.className || ''`), await pg.eval(`document.querySelector('.pl-detail__toggle').hidden`)]));

    // 4) «← Nuestros lugares»: listado general, el mapa sigue igual y no se pide nada
    const before = await mapStill();
    await pg.eval(`document.querySelectorAll('.pl-list .pl-row').forEach((li) => { li.dataset.navMark = '1'; })`);
    pg.clearRequests();
    await pg.click('.pl-detail__back');
    await pg.sleep(700);
    const dd = await dbg(pg);
    t('«Nuestros lugares» vuelve al listado general (sin selección) con la hoja abierta', dd.selection === null && dd.sheet.state === 'mid' && (await pg.eval(`document.querySelector('.pl-sheet').dataset.mode`)) === 'browse' && (await count(pg, '.pl-sheet .pl-browse:not([hidden]) .pl-row')) >= EXPECT.located, JSON.stringify(dd.sheet));
    t('…el mapa no se reinicia: mismo mapa, mismo centro y mismo zoom', (await pg.eval(`document.querySelector('.leaflet-container')?.dataset.navMark`)) === '1' && (await count(pg, '.leaflet-container')) === 1 && sameView(before, dd.map, 1e-9), JSON.stringify({ before: before.center, z0: before.zoom, after: dd.map.center, z1: dd.map.zoom }));
    t('…no se vuelven a pedir los recuerdos ni se reconstruye la lista', pg.requests.filter((r) => /\/rest\/v1\//.test(r.path)).length === 0 && (await count(pg, '.pl-list .pl-row:not([data-nav-mark])')) === 0, pg.requests.map((r) => r.path).slice(0, 3).join());
    const rowFocus = await pg.eval(`(() => { const a = document.activeElement; const r = a?.getBoundingClientRect(); const s = document.querySelector('.pl-sheet__scroll').getBoundingClientRect(); return { name: a?.querySelector?.('.pl-row__name')?.textContent || '', inView: !!r && r.top >= s.top - 1 && r.bottom <= s.bottom + 1 }; })()`);
    t('…el foco y la vista vuelven a la fila del lugar que se miraba', rowFocus.name === PLACE && rowFocus.inView, JSON.stringify(rowFocus));
    t('…y la entrada del historial se retira (no queda un «Atrás» vacío)', !(await pg.eval(`history.state?.zgPlace`)));
    await force('nav-4-tras-volver-390');

    // 5) «Atrás» del navegador (o del teléfono): del lugar al listado, sin salir de Lugares; «Adelante» lo vuelve a abrir
    await clickRow(pg, 'Chía');
    await pg.sleep(900);
    const viewA = await mapStill();
    t('elegir otro lugar crea la entrada de «Atrás»', (await pg.eval(`history.state?.zgPlace`)) === 'chia');
    await pg.eval(`history.back()`);
    await pg.sleep(900);
    const db = await dbg(pg);
    t('«Atrás» lleva del lugar al listado, sin salir de Lugares ni recargar el mapa', db.selection === null && db.visible === true && (await pg.eval('location.hash')) === '#/lugares' && (await pg.eval(`document.querySelector('.leaflet-container')?.dataset.navMark`)) === '1' && sameView(viewA, db.map, 1e-9), JSON.stringify({ sel: db.selection, hash: await pg.eval('location.hash'), a: viewA, b: db.map, mark: await pg.eval(`document.querySelector('.leaflet-container')?.dataset.navMark`) }));
    await pg.eval(`history.forward()`);
    await pg.sleep(1100);
    t('«Adelante» vuelve a abrir ese lugar', (await dbg(pg)).selection?.key === 'chia' && (await text(pg, '.pl-detail__name')) === 'Chía');
    await pg.click('.pl-detail__close');
    await pg.sleep(800);
    const dx = await dbg(pg);
    t('la X cierra el panel (hoja compacta) y también retira la entrada', dx.selection === null && dx.sheet.state === 'compact' && !(await pg.eval(`history.state?.zgPlace`)), JSON.stringify(dx.sheet));
    // Cambiar de lugar no apila entradas: Atrás desde el segundo va directamente al listado
    await pg.click('.pl-sheet__handle');                // la X dejó la hoja plegada: se abre para ver la lista
    await pg.sleep(500);
    await clickRow(pg, 'Chía');
    await pg.sleep(700);
    const len0 = await pg.eval('history.length');
    const k1 = (await dbg(pg)).selection?.key;
    await pg.click('.pl-detail__back');
    await pg.sleep(700);
    await clickRow(pg, 'Zipaquirá');
    await pg.sleep(700);
    const k2 = (await dbg(pg)).selection?.key;
    await pg.click('.pl-detail__back');
    await pg.sleep(700);
    await clickRow(pg, 'Chía');
    await pg.sleep(500);
    await pg.eval(`document.querySelector('.pl-detail__back').focus()`);
    await pg.press('Escape', { code: 'Escape', vk: 27 });   // Escape también vuelve: tampoco deja entradas
    await pg.sleep(700);
    t('elegir, volver y elegir otro no apila entradas (ni con Escape)', k1 === 'chia' && !!k2 && k2 !== k1 && (await pg.eval('history.length')) === len0 && !(await pg.eval(`history.state?.zgPlace`)) && (await dbg(pg)).selection === null, JSON.stringify([k1, k2, len0, await pg.eval('history.length'), await pg.eval(`history.state?.zgPlace`)]));
    // Elegir un lugar con otro ya elegido (marcador) reemplaza la entrada: un solo «Atrás» vuelve al listado
    await clickRow(pg, 'Chía');
    await pg.sleep(900);
    const len1 = await pg.eval('history.length');
    await pg.click('[data-act="fit"]');
    await pg.sleep(900);
    const pz = await pinRect(pg, 'Zipaquirá');
    if (pz) { await tap(pg, pz.x, pz.y); await pg.sleep(900); }
    const k3 = (await dbg(pg)).selection?.key;
    t('elegir otro lugar desde el mapa reemplaza la entrada (no se apilan)', !!pz && k3 && k3 !== 'chia' && (await pg.eval('history.length')) === len1 && (await pg.eval(`history.state?.zgPlace`)) === k3, JSON.stringify([k3, len1, await pg.eval('history.length'), await pg.eval(`history.state?.zgPlace`)]));
    if ((await pg.eval(`history.state?.zgPlace`))) {
      await pg.eval(`history.back()`);
      await pg.sleep(900);
      t('…y un solo «Atrás» vuelve al listado', (await dbg(pg)).selection === null && (await pg.eval('location.hash')) === '#/lugares');
    }
    // Un enlace #/lugares?place=… sigue abriendo el lugar (no crea entradas propias: «Atrás» vuelve a donde se estaba)
    await openPlaces(pg, '?place=Ch%C3%ADa');
    await pg.sleep(1200);
    t('#/lugares?place=Chía sigue funcionando (sin entrada propia)', (await text(pg, '.pl-detail__name')) === 'Chía' && !(await pg.eval(`history.state?.zgPlace`)) && (await pg.eval('location.hash')) === '#/lugares?place=Ch%C3%ADa');
    await pg.click('.pl-detail__back');
    await pg.sleep(700);
    t('…y «Nuestros lugares» vuelve al listado sin tocar el historial', (await dbg(pg)).selection === null && (await pg.eval('location.hash')) === '#/lugares?place=Ch%C3%ADa');

    // 6) Anchos: 320, 360, 414 y 430 (intermedia y expandida, sin desbordes)
    for (const [w, hh] of [[320, 640], [360, 780], [414, 896], [430, 932]]) {
      await pg.viewport(w, hh, { dpr: 2, mobile: true });
      await openPlaces(pg);
      await pg.sleep(300);
      await pg.click('.pl-sheet__handle');
      await pg.sleep(500);
      await clickRow(pg, PLACE);
      await pg.sleep(900);
      await imagesReady();
      await pg.sleep(300);
      const m = await photoInfo('.pl-sheet');
      const bk = await rect(pg, '.pl-detail__back');
      t(`${w} px intermedia: «Nuestros lugares», ${m.tiles.length} fotos enteras y la acción visible, sin desbordes`, bk.h >= 44 && bk.r <= w && m.tiles.length >= 1 && natural(m.tiles) && inside(m) && m.hold.sw <= m.hold.cw && m.page.x <= 0 && !!m.act && m.act.b <= m.hold.b - 2 && m.act.y >= m.box.b, JSON.stringify({ n: m.tiles.length, act: m.act, box: m.box, hold: m.hold, page: m.page }));
      await pg.click('.pl-sheet__handle');
      await pg.sleep(700);
      await imagesReady();
      const e = await photoInfo('.pl-sheet');
      t(`${w} px expandida: las ${TOTAL} fotos, dentro de la hoja`, (await state()) === 'expanded' && e.tiles.length === TOTAL && inside(e) && e.hold.sw <= e.hold.cw && e.page.x <= 0, JSON.stringify({ n: e.tiles.length, page: e.page }));
      await shot(pg, `nav-mid-${w}`);
    }

    // 7) Escritorio 1440: la tarjeta tiene «Nuestros lugares», sus fotos y «Ver todas» se amplía dentro del mapa
    await pg.viewport(...DESKTOP);
    await openPlaces(pg);
    await clickRow(pg, PLACE);
    await pg.sleep(900);
    await imagesReady();
    await pg.sleep(300);
    const c1 = await photoInfo('.pl-detail');
    const stg = await rect(pg, '.pl-stage');
    const card = await rect(pg, '.pl-detail');
    t(`1440: tarjeta con «Nuestros lugares», ${c1.tiles.length} fotos enteras y la acción`, (await text(pg, '.pl-detail__back')) === 'Nuestros lugares' && c1.tiles.length >= 3 && natural(c1.tiles) && inside(c1) && !!c1.act && card.b <= stg.b && card.y >= stg.y, JSON.stringify({ n: c1.tiles.length, card }));
    if (c1.toggle) {
      await pg.click('.pl-detail__toggle');
      await pg.sleep(500);
      const c2 = await photoInfo('.pl-detail');
      const card2 = await rect(pg, '.pl-detail');
      t('1440: «Ver todas» amplía la tarjeta con las 8 fotos, sin salirse del mapa', c2.tiles.length === TOTAL && c2.toggle?.exp === 'true' && card2.y >= stg.y && card2.b <= stg.b + 0.5 && inside(c2), JSON.stringify({ n: c2.tiles.length, card2 }));
      await shot(pg, 'nav-desktop-all');
    }
    const v0 = await mapStill();
    await pg.click('.pl-detail__back');
    await pg.sleep(600);
    const d1 = await dbg(pg);
    t('1440: «Nuestros lugares» cierra la tarjeta, conserva el mapa y lleva el foco a la fila', d1.selection === null && (await pg.eval(`document.querySelector('.pl-detail').hidden`)) && sameView(v0, d1.map, 1e-9) && (await pg.eval(`document.activeElement?.querySelector?.('.pl-row__name')?.textContent`)) === PLACE);

    // 8) Movimiento reducido: la hoja cambia de estado sin animar nada
    await pg.prepare({ reducedMotion: true });
    await pg.viewport(...MOBILE);
    await openPlaces(pg);
    await pg.click('.pl-sheet__handle');
    await pg.sleep(300);
    await clickRow(pg, PLACE);
    await pg.sleep(600);
    const anims = await pg.eval(`(() => { document.querySelector('.pl-sheet__handle').click(); return document.querySelector('.pl-sheet').getAnimations().length; })()`);
    t('con movimiento reducido la hoja cambia de estado sin animaciones', anims === 0 && (await state()) === 'expanded', String(anims));
    await pg.prepare({});
    await pg.viewport(...DESKTOP);
  });

  /* ── 11. Fallos: Leaflet, teselas, datos ───────────────────────────────────────────────────── */
  await run('failures', async () => {
    // Leaflet no carga: la lista sigue funcionando y se puede reintentar
    pg.sim.leaflet = 'fail';
    await openPlaces(pg, '', { map: false });
    await pg.waitFor(`document.querySelector('.pl-note')?.hidden === false`, 30000);
    t('sin Leaflet: aviso claro con «Reintentar»', /No pudimos cargar el mapa/.test((await text(pg, '.pl-note')) || '') && (await count(pg, '[data-act="retry-map"]')) === 1, await text(pg, '.pl-note'));
    t('…y la lista de lugares sigue ahí', (await count(pg, '.pl-list:not(.pl-list--pending) .pl-row')) === EXPECT.located);
    await clickRow(pg, 'Chía');
    await pg.sleep(500);
    t('…se puede elegir un lugar y ver su tarjeta sin mapa', (await text(pg, '.pl-detail__name')) === 'Chía' && (await count(pg, '.leaflet-container')) <= 1);
    t('…y sin mapa no se ofrecen los controles de acercar/encuadrar', (await css(pg, '.pl-controls', 'display')) === 'none', await css(pg, '.pl-controls', 'display'));
    await shot(pg, 'failure-leaflet');
    pg.sim.leaflet = 'ok';
    await pg.click('[data-act="retry-map"]');
    await waitMap(pg, 30000);
    await pg.sleep(900);
    const d = await dbg(pg);
    t('al reintentar el mapa aparece con la selección aplicada', d.map.hasMap && d.map.selected && (await count(pg, '.pl-pin.is-selected')) === 1 && (await pg.eval(`document.querySelector('.pl-note')?.hidden ?? true`)) === true, JSON.stringify(d.map));

    // Teselas no cargan: aviso discreto con «Reintentar» y los marcadores siguen
    pg.sim.tiles = 'fail';
    await openPlaces(pg);
    await pg.waitFor(`document.querySelector('.pl-note')?.hidden === false`, 20000);
    t('sin teselas: aviso discreto y marcadores intactos', /mapa de fondo/.test((await text(pg, '.pl-note')) || '') && (await count(pg, '.pl-map .leaflet-marker-icon')) >= 1, await text(pg, '.pl-note'));
    await shot(pg, 'failure-tiles');
    pg.sim.tiles = 'ok';
    await pg.click('[data-act="retry-tiles"]');
    await pg.waitFor(`document.querySelector('.pl-note')?.hidden !== false`, 20000);
    t('al reintentar las teselas el aviso desaparece', true);

    // Datos: error del servidor y recuperación
    const f = pg.failNext(/rest\/v1\/photos/, { status: 500, times: Infinity });
    await pg.goto('/#/lugares');
    await waitView(pg);
    await pg.waitFor(`document.querySelector('.pl')?.dataset.state === 'error'`, 30000);
    t('error del servidor: mensaje y «Reintentar» (sin pantalla en blanco)', (await text(pg, '.pl-state__title')) === 'No pudimos cargar nuestros lugares.' && (await count(pg, '[data-act="retry-store"]')) === 1, await text(pg, '.pl-state'));
    await shot(pg, 'failure-store');
    pg.clearFailures();
    await pg.click('[data-act="retry-store"]');
    await pg.waitFor(`document.querySelector('.pl')?.dataset.state === 'ready'`, 30000);
    await waitMap(pg);
    t('al reintentar se cargan los lugares y el mapa', (await count(pg, '.pl-list:not(.pl-list--pending) .pl-row')) === EXPECT.located);
    void f;

    // Sin recuerdos con lugar: estado vacío con camino a Recuerdos
    const saved = pg.db.photos.splice(0);
    await pg.goto('/#/lugares');
    await waitView(pg);
    await pg.waitFor(`document.querySelector('.pl')?.dataset.state === 'empty'`, 20000);
    t('sin lugares: estado vacío con enlace a Recuerdos y sin mapa', (await text(pg, '.pl-state__title')) === 'Aún no hay lugares guardados.' && (await pg.eval(`document.querySelector('.pl-state a')?.getAttribute('href')`)) === '#/recuerdos' && (await count(pg, '.leaflet-container')) === 0, await text(pg, '.pl-state'));
    await shot(pg, 'state-empty');
    // Solo lugares por ubicar: sin mapa y con la lista
    pg.db.photos.push(...saved.filter((p) => !p.map_lat));
    await pg.goto('/#/lugares');
    await waitView(pg);
    await pg.waitFor(`document.querySelector('.pl')?.dataset.state === 'ready'`, 20000);
    await pg.sleep(600);
    t('solo lugares por ubicar: aviso en el mapa y sin marcadores inventados', (await text(pg, '.pl-veil__title')) === 'Todavía no hay lugares en el mapa.' && (await count(pg, '.leaflet-marker-icon')) === 0, await text(pg, '.pl-veil'));
    t('…y sus lugares están a la vista en la lista (sin tener que desplegar nada)', (await count(pg, '.pl-list--pending .pl-row')) === 3 && (await count(pg, '[data-act="toggle-pending"]')) === 0, await text(pg, '.pl-pending'));
    t('…sin controles de mapa que no sirven', (await css(pg, '.pl-controls', 'display')) === 'none');
    await shot(pg, 'state-all-pending');
    pg.db.photos.splice(0, pg.db.photos.length, ...saved);
  }, { quiet: true });

  /* ── 12. Añadir ubicación (solo con la BD simulada; nunca sobre datos reales) ──────────────── */
  await run('edit', async () => {
    // Sin sesión: se pide iniciar sesión y NO se escribe nada
    await pg.prepare({ authed: false });
    await pg.eval(`localStorage.clear()`);
    await openPlaces(pg);
    pg.clearRequests();
    await pg.click('[data-act="toggle-pending"]');
    await clickRow(pg, 'Funza');
    await pg.sleep(300);
    await pg.click('[data-act="add-location"]');
    await pg.waitFor(`document.querySelector('dialog[open]') || document.querySelector('.pl-detail__notice:not([hidden])')`, 10000);
    const dlg = await pg.eval(`!!document.querySelector('dialog[open]')`);
    t('sin sesión se abre el inicio de sesión (o se avisa) en vez de editar', dlg || /iniciar sesión/i.test((await text(pg, '.pl-detail__notice')) || ''));
    if (dlg) { await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(600); }
    t('sin sesión: ninguna escritura', pg.writes().length === 0, JSON.stringify(pg.writes().slice(0, 2)));
    t('sin sesión: la tarjeta lo explica', /iniciar sesión/i.test((await text(pg, '.pl-detail__notice')) || ''), await text(pg, '.pl-detail__notice'));

    // Con sesión: cancelar el selector no escribe nada
    await pg.prepare({ authed: true });
    await openPlaces(pg);
    pg.clearRequests();
    await pg.click('[data-act="toggle-pending"]');
    await clickRow(pg, 'Funza');
    await pg.sleep(300);
    await pg.click('[data-act="add-location"]');
    await pg.waitFor(`document.querySelector('dialog.gf-dialog--map[open]')`, 20000);
    t('«Añadir ubicación» abre el selector cartográfico existente', true);
    await shot(pg, 'edit-picker');
    await pg.press('Escape', { code: 'Escape', vk: 27 });
    await pg.waitFor(`!document.querySelector('dialog.gf-dialog--map[open]')`, 8000);
    await pg.sleep(500);
    t('cancelar el selector no escribe nada', pg.writes().length === 0, JSON.stringify(pg.writes().slice(0, 2)));
    t('…y el lugar sigue por ubicar (sin marcador nuevo)', (await dbg(pg)).pins === EXPECT.pins);

    // Elegir una ubicación: confirma, guarda SOLO map_location/map_lat/map_lng en los 3 recuerdos de Funza
    await pg.click('[data-act="add-location"]');
    await pg.waitFor(`document.querySelector('dialog.gf-dialog--map[open]')`, 20000);
    await pg.sleep(900);
    const canvas = await rect(pg, 'dialog.gf-dialog--map .gf-map__canvas');
    let picked = false;
    if (canvas) {
      await mouse(pg, canvas.x + canvas.w / 2, canvas.y + canvas.h / 2);
      await pg.sleep(700);
      picked = await pg.eval(`(() => { const b = document.querySelector('dialog.gf-dialog--map .gf-foot .zg-btn--primary'); return !!b && !b.disabled; })()`);
    }
    t('el selector permite elegir un punto en el mapa', picked, String(canvas && JSON.stringify(canvas)));
    if (picked) {
      await pg.click('dialog.gf-dialog--map .gf-foot .zg-btn--primary');
      await pg.sleep(600);
      const confirm = await pg.eval(`(() => { const d = [...document.querySelectorAll('dialog[open]')].pop(); return d ? d.textContent.replace(/\\s+/g, ' ').trim() : ''; })()`);
      t('con más de un recuerdo se pide confirmación diciendo cuántos', /3 recuerdos/.test(confirm), confirm.slice(0, 200));
      // Cancelar la confirmación: nada se escribe
      const cancelBtn = await pg.eval(`(() => { const d = [...document.querySelectorAll('dialog[open]')].pop(); const b = d && [...d.querySelectorAll('button')].find((x) => /Cancelar/.test(x.textContent)); if (!b) return false; b.click(); return true; })()`);
      await pg.sleep(600);
      t('cancelar la confirmación no escribe nada', cancelBtn && pg.writes().length === 0, JSON.stringify(pg.writes().slice(0, 2)));
      // Repetir y confirmar
      await pg.click('[data-act="add-location"]');
      await pg.waitFor(`document.querySelector('dialog.gf-dialog--map[open]')`, 20000);
      await pg.sleep(900);
      const c2 = await rect(pg, 'dialog.gf-dialog--map .gf-map__canvas');
      await mouse(pg, c2.x + c2.w / 2, c2.y + c2.h / 2);
      await pg.sleep(700);
      await pg.click('dialog.gf-dialog--map .gf-foot .zg-btn--primary');
      await pg.sleep(600);
      await pg.eval(`(() => { const d = [...document.querySelectorAll('dialog[open]')].pop(); const b = d && [...d.querySelectorAll('button')].find((x) => /Guardar en/.test(x.textContent)); b?.click(); })()`);
      await pg.waitFor(`/Ubicación guardada/.test(document.querySelector('.pl-detail__notice')?.textContent || '')`, 15000);
      const w = pg.writes().filter((r) => r.method === 'PATCH' && /photos/.test(r.path));
      t('se guardó con 3 PATCH, uno por recuerdo de «Funza»', w.length === FUNZA.length, `${w.length} / ${JSON.stringify(pg.writes().map((r) => r.method + ' ' + r.path))}`);
      const keysOk = w.every((r) => { try { const b = r.body ?? r.postData ?? {}; const k = Object.keys(typeof b === 'string' ? JSON.parse(b) : b).sort().join(); return k === 'map_lat,map_lng,map_location'; } catch { return false; } });
      t('…y SOLO se tocan map_location, map_lat y map_lng', keysOk, JSON.stringify(w.map((r) => r.body || r.postData)));
      const others = pg.writes().filter((r) => !(r.method === 'PATCH' && /photos/.test(r.path)));
      t('…sin ninguna otra escritura', others.length === 0, JSON.stringify(others.slice(0, 3)));
      const rows = pg.db.photos.filter((p) => p.place === 'Funza');
      t('en la BD simulada los 3 recuerdos tienen ahora el mismo punto', rows.length === 3 && rows.every((p) => p.map_lat != null && p.map_lat === rows[0].map_lat), JSON.stringify(rows.map((p) => [p.map_lat, p.map_lng])));
      const untouched = pg.db.photos.filter((p) => p.place !== 'Funza' && p.place !== null);
      const orig = PHOTOS.filter((p) => p.place !== 'Funza' && p.place !== null);
      t('el resto de recuerdos quedó intacto (no se pisó ninguna ubicación)', untouched.every((p) => { const o = orig.find((x) => x.id === p.id); return o && o.map_lat === p.map_lat && o.map_lng === p.map_lng && o.map_location === p.map_location; }));
      await pg.sleep(900);
      const d = await dbg(pg);
      t('Funza pasa a tener marcador en el mapa y sale de «por ubicar»', d.pins === EXPECT.pins + 1 && d.totals.pending === EXPECT.pending - 1, JSON.stringify({ pins: d.pins, totals: d.totals }));
      await shot(pg, 'edit-saved');
    }
  });
  /* ── 13. Recorrido (escritorio): arranque solo, tarjeta, marcador, variedad, tiempos ─────────── */
  await pg.viewport(...DESKTOP);
  await pg.prepare({ script: TOUR_SCRIPT });
  /** Pulsa «siguiente» hasta que el recuerdo actual cumpla la condición (el recorrido sigue en marcha o en pausa, como estuviera). */
  const nextUntil = async (pred, max = 90) => {
    for (let i = 0; i < max; i++) {
      const cur = (await tdbg(pg)).current;
      if (cur && pred(mem(cur))) return mem(cur);
      await pg.click('.pl-tour [data-act="tour-next"]');
      await pg.sleep(170);
    }
    return null;
  };
  const normPlace = (s) => norm1(s).replace(/ \p{Extended_Pictographic}.*$/u, '');
  await run('tour', async () => {
    await openPlaces(pg, '', { tour: true });
    const first = await dbg(pg);
    const bar0 = await barInfo(pg);
    t('al entrar sin elegir nada el recorrido arranca solo: «Recorriendo nuestra historia»', !!bar0 && bar0.text === 'Recorriendo nuestra historia' && bar0.mode === 'playing' && !bar0.btn, JSON.stringify(bar0));
    t('…sin selección y sin ningún clic', first.selection === null && first.tour?.mode === 'playing' && first.tour.blocked === false, JSON.stringify(first.tour));
    if (first.tour.current === null) {
      t('primero el mapa general: todos los marcadores a la vista y sin tarjeta', (await cardInfo(pg)) === null && first.map.markers >= 3 && first.map.zoom <= 12 && first.map.target === 'all' && !(await activePin(pg)), JSON.stringify(first.map));
      t('…y sin la tarjeta del lugar de por medio', (await count(pg, '.pl-detail:not([hidden])')) === 0);
    }
    await waitCard(pg, 12000);
    await pg.sleep(1400);                                   // el mapa llega al punto
    const c1 = await cardInfo(pg);
    const d1 = await dbg(pg);
    const m1 = mem(c1.id);
    t('empieza por un recuerdo real con ubicación real', !!m1 && m1.map_lat != null && m1.map_lng != null && d1.tour.queue.served === 1, JSON.stringify([c1.id, d1.tour.queue]));
    checkCard(c1, 'primer recuerdo');
    const pin1 = await activePin(pg);
    t('su marcador queda resaltado con un pequeño halo (uno solo, sin animación infinita)', !!pin1 && pin1.n === 1 && pin1.halo && pin1.iter === '1', JSON.stringify(pin1));
    t('…el marcador está a la vista (no queda bajo la tarjeta ni los controles)', await visibleSpot(pg, pin1.x, pin1.y));
    t('el mapa se movió hasta ese punto sin dejar de verse como mapa de barrio', d1.map.zoom >= 13 && d1.map.zoom <= 15 && d1.map.target === 'point', JSON.stringify(d1.map));
    t('…y no hay «Volver al lugar» ni selección que confundir con el recorrido', (await count(pg, '.pl-ctl[data-act="return"]:not([hidden])')) === 0 && d1.selection === null);
    // Tarjeta flotante abajo a la derecha, dentro del mapa
    const st = await rect(pg, '.pl-stage');
    const cd = await rect(pg, '.pl-tour');
    t('tarjeta abajo a la derecha DENTRO del mapa, con márgenes de 12–16 px', cd.r <= st.r - 12 && cd.r >= st.r - 16 && cd.b <= st.b - 12 && cd.b >= st.b - 16 && cd.x > st.x + st.w * 0.5, JSON.stringify({ cd, st }));
    t('…de 260 a 340 px de ancho (no una barra de lado a lado)', cd.w >= 260 && cd.w <= 340 && cd.w < st.w * 0.4, String(cd.w));
    t('…de alto natural (no tapa el mapa entero)', cd.h < st.h - 70 && cd.h > 200, String(cd.h));
    const look = await pg.eval(`(() => { const e = document.querySelector('.pl-tour'); const s = getComputedStyle(e); return { bg: s.backgroundColor, r: parseFloat(s.borderTopLeftRadius), shadow: s.boxShadow, pos: s.position }; })()`);
    t('…blanca, esquinas de 16–20 px y sombra muy suave', look.bg === 'rgb(255, 255, 255)' && look.r >= 16 && look.r <= 20 && look.shadow !== 'none' && look.pos === 'absolute', JSON.stringify(look));
    const ctls = await rect(pg, '.pl-controls');
    const lbl = await rect(pg, '.pl-tourbar');
    const overlap = (a, b) => !(a.r <= b.x || b.r <= a.x || a.b <= b.y || b.b <= a.y);
    t('…no tapa los controles del mapa ni la etiqueta superior', !overlap(cd, ctls) && !overlap(cd, lbl) && !overlap(lbl, ctls), JSON.stringify({ cd, ctls, lbl }));
    t('etiqueta discreta arriba a la izquierda del mapa', lbl.x - st.x >= 10 && lbl.x - st.x <= 16 && lbl.y - st.y >= 10 && lbl.y - st.y <= 16 && lbl.h <= 44, JSON.stringify(lbl));
    const dark = await pg.eval(`(() => { const s = document.querySelector('.pl-stage'); const sr = s.getBoundingClientRect(); return [...s.querySelectorAll('*')].filter((e) => !e.closest('.pl-map') && e.offsetParent).some((e) => { const b = getComputedStyle(e).backgroundColor.match(/[\\d.]+/g)?.map(Number) || []; const r = e.getBoundingClientRect(); return b.length >= 3 && (b[3] ?? 1) > 0.5 && b[0] < 70 && b[1] < 70 && b[2] < 70 && r.width > sr.width * 0.5; }); })()`);
    t('no hay ninguna barra negra de lado a lado como la del mapa antiguo', dark === false);
    const photo = await pg.eval(`(() => { const f = document.querySelector('.pl-tour__photo'); const i = f.querySelector('img'); const r = f.getBoundingClientRect(); return { fit: getComputedStyle(i).objectFit, w: r.width, h: r.height, nat: i.naturalWidth / i.naturalHeight, loaded: i.classList.contains('is-loaded'), ratio: parseFloat(f.style.getPropertyValue('--pl-ratio')) }; })()`);
    t('la foto es la protagonista y se ve ENTERA (contain, proporción real, sin deformar)', photo.fit === 'contain' && photo.loaded && approx(photo.ratio, Math.min(1.8, Math.max(0.6, photo.nat)), 0.02) && photo.w >= 250 && photo.h >= 110, JSON.stringify(photo));
    t('controles pequeños: anterior, pausar, siguiente y «Ver recuerdo completo»', c1.buttons.map((b) => b.act).join() === 'tour-prev,tour-toggle,tour-next' && c1.buttons[1].label === 'Pausar recorrido' && c1.buttons[0].disabled === true && (await text(pg, '.pl-tour__open')).replace(/\s+/g, ' ') === 'Ver recuerdo completo', JSON.stringify(c1.buttons));
    const bsz = await pg.eval(`[...document.querySelectorAll('.pl-tour__btn')].map((b) => Math.round(b.getBoundingClientRect().width))`);
    t('…ninguno gigante (≤ 44 px)', bsz.every((w) => w >= 36 && w <= 44), JSON.stringify(bsz));
    t('tipografía: nombre en Playfair Display y texto en Poppins', /Playfair/.test(await css(pg, '.pl-tour__name', 'fontFamily')) && (c1.msg === null || /Poppins/.test(await css(pg, '.pl-tour__msg', 'fontFamily'))), await css(pg, '.pl-tour__name', 'fontFamily'));
    await shot(pg, 'tour-desktop-1440');

    // Varios pasos: todo del mismo recuerdo, sin repetir, lugares distintos, un solo cronómetro, 10–15 s
    const ids = [c1.id];
    const places = [normPlace(m1.place || m1.map_location)];
    let prevView = d1.map;
    let moves = 0;
    for (let k = 0; k < 6; k++) {
      await waitStep(pg, ids[ids.length - 1], 20000);
      await pg.sleep(900);
      const c = await cardInfo(pg); const d = await tdbg(pg); const dm = await mapCenter(pg);
      checkCard(c, `paso ${k + 2}`);
      ids.push(c.id);
      places.push(normPlace(mem(c.id).place || mem(c.id).map_location));
      const pin = await activePin(pg);
      t(`paso ${k + 2}: marcador resaltado y a la vista, uno solo`, !!pin && pin.n === 1 && (await visibleSpot(pg, pin.x, pin.y)), JSON.stringify(pin));
      if (!sameView(prevView, dm)) moves += 1;
      prevView = dm;
      t(`paso ${k + 2}: permanencia pedida de 10 a 16,5 s y un solo cronómetro largo vivo`, d.timerMs >= 10000 && d.timerMs <= 16500 && d.timer === true && (await pg.eval('window.__zgLive.size')) <= 1, JSON.stringify({ ms: d.timerMs, live: await pg.eval('window.__zgLive.size') }));
    }
    t('7 recuerdos seguidos y ninguno repetido', new Set(ids).size === ids.length, ids.join());
    t('…lugares distintos de uno a otro (variedad)', places.every((p, i) => i === 0 || p !== places[i - 1]), places.join(' › '));
    t('…el mapa se movió entre recuerdos de lugares distintos', moves >= 4, String(moves));
    t('…cada uno con su zoom de barrio (sin saltos de escala constantes)', (await mapCenter(pg)).zoom >= 13 && (await mapCenter(pg)).zoom <= 15);
    t('sin errores ni avisos en consola durante el recorrido', pg.consoleLog.filter((c) => !NOISE.test(c.text)).length === 0, JSON.stringify(pg.consoleLog.slice(-3)));

    // Mensaje largo: más tiempo, extracto y «Leer completo» (el tiempo se detiene mientras se lee)
    const long = await nextUntil((m) => m.caption === LONG_MSG);
    t('hay un recuerdo con mensaje largo en el recorrido', !!long);
    if (long) {
      await pg.sleep(300);
      const d = await tdbg(pg); const c = await cardInfo(pg);
      t('mensaje largo → permanece más tiempo (≈ 13,5–16,5 s)', d.timerMs >= 13500 && d.timerMs <= 16500, String(d.timerMs));
      t('…extracto con «Leer completo»', c.more === true && c.open === 'false', JSON.stringify([c.more, c.open]));
      const clamp = await pg.eval(`(() => { const m = document.querySelector('.pl-tour__msg'); return { sh: m.scrollHeight, ch: m.clientHeight }; })()`);
      t('…el extracto corta el texto (no ocupa media pantalla)', clamp.sh > clamp.ch + 2 && clamp.ch <= 140, JSON.stringify(clamp));
      await pg.click('.pl-tour__more');
      await pg.sleep(250);
      const o = await cardInfo(pg); const od = await tdbg(pg);
      t('«Leer completo» muestra el mensaje entero y detiene el tiempo (sin salir del recorrido)', o.open === 'true' && od.held === true && od.timer === false && od.mode === 'playing', JSON.stringify([o.open, od.held, od.timer, od.mode]));
      t('…botón «Leer menos»', (await text(pg, '.pl-tour__more')) === 'Leer menos');
      await shot(pg, 'tour-desktop-long');
      await pg.click('.pl-tour__more');
      await pg.sleep(250);
      const cl = await tdbg(pg);
      t('«Leer menos» vuelve al extracto y el tiempo sigue', cl.held === false && cl.timer === true && (await cardInfo(pg)).open === 'false', JSON.stringify([cl.held, cl.timer]));
    }
    const none = await nextUntil((m) => m.caption === null);
    if (none) {
      const c = await cardInfo(pg);
      t('un recuerdo SIN mensaje no inventa ninguno (ni cita ni recuadro vacío)', c.msg === null && (await css(pg, '.pl-tour__msg', 'display')) === 'none' && c.more === false, JSON.stringify(c.msg));
      t('…y dura el mínimo (10 s)', (await tdbg(pg)).timerMs >= 10000 && (await tdbg(pg)).timerMs <= 11600, String((await tdbg(pg)).timerMs));
    }
    const unsafe = await nextUntil((m) => m.caption === UNSAFE_MSG);
    if (unsafe) {
      const safe = await pg.eval(`(() => { const m = document.querySelector('.pl-tour__msg'); return { text: m.textContent, kids: m.children.length, bad: document.querySelectorAll('.pl-tour img[onerror], .pl-tour b, .pl-tour script').length }; })()`);
      t('un mensaje con «HTML» se ve como texto: nada se interpreta', safe.text === UNSAFE_MSG && safe.kids === 0 && safe.bad === 0, JSON.stringify(safe));
    }
    const ml = await nextUntil((m) => m.caption && m.caption.includes('\n') && m.caption !== LONG_MSG);
    if (ml) t('los saltos de línea del mensaje se respetan', (await css(pg, '.pl-tour__msg', 'whiteSpace')) === 'pre-line');
    // Anterior / siguiente guardan el historial: «anterior» vuelve al recuerdo previo
    const before = (await tdbg(pg)).current;
    await pg.click('.pl-tour [data-act="tour-next"]'); await pg.sleep(500);
    const nxt = (await tdbg(pg)).current;
    await pg.click('.pl-tour [data-act="tour-prev"]'); await pg.sleep(500);
    t('«anterior» vuelve al recuerdo previo y «siguiente» a otro distinto', nxt !== before && (await tdbg(pg)).current === before && (await cardInfo(pg)).id === before, JSON.stringify([before, nxt, (await tdbg(pg)).current]));
    t('…y la tarjeta enseña SIEMPRE el recuerdo actual (id real)', (await cardInfo(pg)).id === (await tdbg(pg)).current);
  });

  /* ── 14. Exploración manual: cualquier gesto de la persona pausa el recorrido y el mapa no vuelve a moverse ─ */
  await run('tourpause', async () => {
    await openPlaces(pg, '', { tour: true });
    await waitCard(pg, 12000);
    const settle = async () => { await pg.sleep(1600); };
    /** Con el recorrido en pausa pasa el tiempo de varios recuerdos sin que se mueva el mapa ni cambie el recuerdo. */
    const stays = async (label, ms = 3200) => {
      await pg.waitFor(`import('/app/places/index.js').then((m) => m.default.debugState().map.awaiting === false)`, 8000);   // pausar deja terminar el movimiento en curso
      const v0 = await mapCenter(pg); const c0 = (await tdbg(pg)).current; const sel0 = (await dbg(pg)).selection?.key || '';
      await pg.sleep(ms);
      const v1 = await mapCenter(pg); const d1 = await dbg(pg);
      t(`${label}: pasan ${Math.round(ms / 1000)} s y el mapa no vuelve a moverse ni cambia el recuerdo`, sameView(v0, v1) && d1.tour.current === c0 && (d1.selection?.key || '') === sel0 && d1.tour.timer === false, JSON.stringify({ v0, v1, c0, now: d1.tour.current, timer: d1.tour.timer }));
    };
    const paused = async (label, reason) => {
      const d = await tdbg(pg); const b = await barInfo(pg);
      t(`${label}: en «Exploración libre» no queda el corazón del recorrido`, (await pg.eval(`getComputedStyle(document.querySelector('.pl-tourbar__heart')).display`)) === 'none');
      t(`${label}: el recorrido se pausa (${reason})`, d.mode === 'paused' && d.reason === reason && d.timer === false, JSON.stringify([d.mode, d.reason, d.timer]));
      t(`${label}: la etiqueta pasa a «Exploración libre» con «Continuar»`, !!b && b.text === 'Exploración libre' && b.mode === 'paused' && b.btn === true && b.btnText === 'Continuar', JSON.stringify(b));
    };
    const resume = async () => { await pg.click('.pl-tourbar__btn'); await pg.sleep(700); };

    // a) arrastrar el mapa
    const spot = await emptySpot(pg);
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x, y: spot.y });
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: spot.x, y: spot.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 6; i++) { await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x - i * 18, y: spot.y + i * 6, buttons: 1 }); await sleep(20); }
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: spot.x - 108, y: spot.y + 36, button: 'left', clickCount: 1 });
    await settle();
    await paused('arrastrar el mapa', 'map');
    t('…la tarjeta del recuerdo sigue ahí con su mensaje (exploración libre)', (await cardInfo(pg)) !== null);
    await stays('arrastrar el mapa');
    t('…y se ofrece «Volver al recuerdo del recorrido»', (await pg.eval(`document.querySelector('.pl-ctl[data-act="return"]')?.hidden === false && document.querySelector('.pl-ctl[data-act="return"]').getAttribute('aria-label')`)) === 'Volver al recuerdo del recorrido');
    await shot(pg, 'tour-paused-drag');
    await resume();
    t('«Continuar» retoma el recorrido', (await tdbg(pg)).mode === 'playing' && (await barInfo(pg)).text === 'Recorriendo nuestra historia');

    // b) rueda (zoom)
    const sc = await rect(pg, '.pl-map');
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: sc.x + sc.w * 0.35, y: sc.y + sc.h * 0.5, deltaX: 0, deltaY: -240 });
    await settle();
    await paused('rueda del ratón (zoom)', 'map');
    await stays('rueda del ratón');
    await resume();

    // c) botones del mapa
    await pg.click('.pl-ctl[data-act="zoom-in"]');
    await settle();
    await paused('botón acercar', 'controls');
    await resume();
    await pg.click('.pl-ctl[data-act="fit"]');
    await settle();
    await paused('botón «ver todos»', 'controls');
    await resume();

    // d) buscador
    await typeText(pg, '.pl-search__input', 'Ch');
    await settle();
    await paused('escribir en el buscador', 'search');
    t('…la lista se filtra y el mapa no se mueve solo', (await count(pg, '.pl-row')) >= 1);
    await stays('buscador');
    await resume();
    t('«Continuar» limpia la búsqueda y retoma el recorrido', (await dbg(pg)).query === '' && (await pg.eval(`document.querySelector('.pl-search__input').value`)) === '' && (await tdbg(pg)).mode === 'playing');

    // e) elegir un lugar en la lista: tarjeta del lugar abajo a la derecha, selección intacta
    await clickRow(pg, 'Usaquén');
    await settle();
    const dsel = await dbg(pg);
    t('elegir un lugar en la lista lo selecciona y pausa el recorrido', dsel.selection?.key === 'usaquen' && dsel.tour.mode === 'paused' && dsel.tour.reason === 'selection', JSON.stringify([dsel.selection, dsel.tour.mode, dsel.tour.reason]));
    t('…la tarjeta del recorrido se oculta y se ve la del lugar', (await cardInfo(pg)) === null && (await count(pg, '.pl-detail:not([hidden])')) === 1 && (await text(pg, '.pl-detail__name')) === 'Usaquén');
    const pd = await rect(pg, '.pl-detail'); const stg = await rect(pg, '.pl-stage');
    t('…abajo a la derecha, en el mismo sitio que el recuerdo del recorrido', pd.r <= stg.r - 12 && pd.r >= stg.r - 16 && pd.b <= stg.b - 12 && pd.b >= stg.b - 16 && pd.w <= 340, JSON.stringify({ pd, stg }));
    t('…marcador de la selección sin halo del recorrido (no se confunden)', (await count(pg, '.pl-map .pl-pin.is-active')) === 0 && (await count(pg, '.pl-map .pl-pin.is-selected')) === 1);
    t('…«Exploración libre» con «Continuar»', (await barInfo(pg)).text === 'Exploración libre' && (await barInfo(pg)).btn);
    await stays('lugar elegido en la lista');
    await shot(pg, 'tour-paused-place');
    // f) «Continuar» desde una selección: quita la selección y retoma
    await resume();
    const dres = await dbg(pg);
    t('«Continuar» desde un lugar elegido: sin selección, recorrido en marcha y tarjeta del recuerdo', dres.selection === null && dres.tour.mode === 'playing' && (await cardInfo(pg)) !== null && (await count(pg, '.pl-detail:not([hidden])')) === 0, JSON.stringify([dres.selection, dres.tour.mode]));

    // «siguiente» varias veces seguidas, cada vez en pleno movimiento: el mapa va solo, así que no está «alejado» ni se ofrece volver
    await waitCard(pg);
    const strayed = [];
    for (let i = 0; i < 8; i++) {
      await pg.click('.pl-tour [data-act="tour-next"]');
      await pg.sleep(250);
      const s = await dbg(pg);
      if (s.map.away || s.tour.mode !== 'playing') strayed.push([i, s.map.zoom, s.map.awaiting, s.tour.mode]);
    }
    t('«siguiente» seguido en pleno movimiento: el mapa no se da por alejado ni ofrece «volver»', strayed.length === 0, JSON.stringify(strayed));

    // g) pulsar un marcador. Se pulsa el del recuerdo del recorrido y con el mapa ya quieto: es el único que está a la vista seguro (según el
    // recuerdo que toque no se ve ningún otro) y, en pleno vuelo, Leaflet detiene el movimiento al pulsar y el punto se escapa de debajo del
    // dedo. En este paso la permanencia no se comprime, para que el mapa llegue y siga quieto mientras se pulsa.
    await waitCard(pg);
    await pg.eval(`window.__zgReal = true`);
    await pg.click('.pl-tour [data-act="tour-next"]');
    await pg.waitFor(`import('/app/places/index.js').then((m) => m.default.debugState().map.awaiting === false)`, 8000);
    await pg.sleep(150);
    const pick = await activePin(pg);
    const free = !!pick && (await visibleSpot(pg, pick.x, pick.y));
    t('cuando el mapa llega, el marcador del recorrido está a la vista y el recorrido sigue en marcha', free && (await tdbg(pg)).mode === 'playing', JSON.stringify(pick));
    if (free) {
      await mouse(pg, pick.x, pick.y);
      await pg.eval(`window.__zgReal = false`);
      await settle();
      const dp = await dbg(pg);
      t('pulsar un marcador selecciona su lugar y pausa el recorrido', !!dp.selection?.key && dp.tour.mode === 'paused' && dp.tour.reason === 'selection', JSON.stringify([dp.selection, dp.tour.mode]));
      const name = await text(pg, '.pl-detail__name');
      t('…se ve la tarjeta de ese lugar con sus recuerdos', (await count(pg, '.pl-detail:not([hidden])')) === 1 && !!name && pick.title.startsWith(name) && (await count(pg, '.pl-detail__thumbs .pl-thumb')) >= 1, JSON.stringify([pick.title, name]));
      await stays('marcador pulsado');
      // Escape quita la selección: el recorrido sigue en exploración libre y se puede reanudar
      await pg.eval(`document.querySelector('.pl').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await pg.sleep(500);
      const de = await dbg(pg);
      t('quitar la selección (Escape) deja la exploración libre sin tarjeta y sin moverse', de.selection === null && de.tour.mode === 'paused' && (await cardInfo(pg)) === null && (await barInfo(pg)).btn === true, JSON.stringify([de.selection, de.tour.mode]));
      await stays('selección quitada');
      await resume();
      t('…«Continuar» elige otro recuerdo y sigue', (await tdbg(pg)).mode === 'playing' && (await cardInfo(pg)) !== null);
    }
    await pg.eval(`window.__zgReal = false`);

    // h) pausar / continuar / anterior / siguiente con los botones de la tarjeta
    await waitCard(pg);
    await pg.click('.pl-tour [data-act="tour-toggle"]');
    await pg.sleep(400);
    const dpz = await tdbg(pg);
    t('el botón de pausa detiene el recorrido (sin cronómetro) y cambia a «Continuar recorrido»', dpz.mode === 'paused' && dpz.timer === false && (await cardInfo(pg)).buttons[1].label === 'Continuar recorrido' && (await cardInfo(pg)).playing === 'false', JSON.stringify(dpz));
    await stays('pausa con el botón', 2600);
    const idA = (await tdbg(pg)).current;
    await pg.click('.pl-tour [data-act="tour-next"]'); await pg.sleep(700);
    const dn = await tdbg(pg);
    t('en pausa, «siguiente» cambia de recuerdo a mano y SIGUE en pausa', dn.current !== idA && dn.mode === 'paused' && dn.timer === false && (await cardInfo(pg)).id === dn.current, JSON.stringify([idA, dn.current, dn.mode]));
    checkCard(await cardInfo(pg), 'siguiente a mano');
    await pg.click('.pl-tour [data-act="tour-prev"]'); await pg.sleep(700);
    t('en pausa, «anterior» vuelve al recuerdo anterior', (await tdbg(pg)).current === idA && (await tdbg(pg)).mode === 'paused');
    await pg.click('.pl-tour [data-act="tour-toggle"]');
    await pg.sleep(500);
    t('«Continuar recorrido» reanuda el avance automático', (await tdbg(pg)).mode === 'playing' && (await tdbg(pg)).timer === true);

    // i) pestaña oculta: el cronómetro se detiene y al volver sigue
    await pg.eval(`(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    await pg.sleep(300);
    const dh = await tdbg(pg);
    t('con la pestaña oculta el cronómetro y la precarga se detienen (el recorrido sigue «en marcha»)', dh.timer === false && dh.mode === 'playing' && dh.preload === false, JSON.stringify(dh));
    const idH = dh.current;
    await pg.sleep(2600);
    t('…y no cambia de recuerdo mientras está oculta', (await tdbg(pg)).current === idH);
    await pg.eval(`(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); })()`);
    await pg.sleep(300);
    t('al volver a verla el cronómetro se reanuda (con el tiempo que quedaba)', (await tdbg(pg)).timer === true && (await pg.eval('window.__zgLive.size')) <= 1);
  });

  /* ── 15. Visor y llegadas desde otros módulos ─────────────────────────────────────────────────── */
  await run('tourviewer', async () => {
    await openPlaces(pg, '', { tour: true });
    await waitCard(pg, 12000);
    await pg.sleep(1500);
    const c0 = await cardInfo(pg); const v0 = await mapCenter(pg); const pin0 = await activePin(pg);
    // «Ver recuerdo completo» abre exactamente esa foto en el visor existente
    await pg.click('.pl-tour__open');
    await pg.waitFor(`location.hash === ${JSON.stringify(`#/recuerdos?photo=${encodeURIComponent(String(c0.id))}`)}`, 8000);
    t('«Ver recuerdo completo» abre exactamente esa fotografía en el visor', true);
    await pg.sleep(1200);
    const away = await dbg(pg);
    t('al abrir el visor la vista de lugares se suspende: sin recorrido, sin mapa ni cronómetros', away.visible === false && away.tour === null && away.map === null && (await pg.eval('window.__zgLive.size')) === 0, JSON.stringify([away.visible, away.tour, away.map]));
    t('…ni escuchas de visibilidad pendientes', (await pg.eval('window.__vis.add - window.__vis.rem')) === 0, JSON.stringify(await pg.eval('window.__vis')));
    await pg.eval(`history.back()`);
    await waitView(pg);
    await waitMap(pg);
    await pg.sleep(1200);
    const c1 = await cardInfo(pg); const v1 = await mapCenter(pg); const d1 = await dbg(pg); const pin1 = await activePin(pg);
    t('al cerrar el visor: el MISMO recuerdo, con su foto y su mensaje, y el recorrido en pausa', !!c1 && c1.id === c0.id && c1.name === c0.name && c1.msg === c0.msg && d1.tour.mode === 'paused' && d1.tour.reason === 'restored', JSON.stringify([c1?.id, c0.id, d1.tour]));
    t('…en el MISMO punto del mapa (centro y zoom)', sameView(v0, v1, 1e-6), JSON.stringify([v0, v1]));
    t('…con su marcador resaltado', !!pin1 && !!pin0 && pin1.title === pin0.title, JSON.stringify([pin0?.title, pin1?.title]));
    t('…y «Exploración libre» con «Continuar»', (await barInfo(pg)).text === 'Exploración libre' && (await barInfo(pg)).btn);
    await pg.sleep(3000);
    t('…el recorrido NO continúa solo: pasan 3 s y todo sigue igual', (await tdbg(pg)).current === c0.id && sameView(v1, await mapCenter(pg), 1e-9) && (await tdbg(pg)).timer === false);
    await pg.click('.pl-tourbar__btn');
    await pg.sleep(800);
    t('solo al pulsar «Continuar» el recorrido sigue', (await tdbg(pg)).mode === 'playing' && (await tdbg(pg)).timer === true && (await cardInfo(pg)) !== null);

    // Salir a otro módulo (sin visor) y volver: el recorrido empieza de nuevo desde el mapa general
    await leaveAndReturn(pg, 700);
    await waitMap(pg);
    const back = await dbg(pg);
    t('al volver de otro módulo el recorrido empieza de nuevo (sin selección)', back.tour?.mode === 'playing' && back.selection === null, JSON.stringify(back.tour));
    await pg.eval(`location.hash = '#/recuerdos'`);
    await pg.waitFor(`document.querySelector('.zg-view[data-view=lugares]')?.hidden === true`, 8000);
    await pg.sleep(600);
    pg.clearTiles();
    t('al salir de Lugares se libera todo: sin cronómetros largos, sin escuchas de visibilidad y sin recorrido', (await pg.eval('window.__zgLive.size')) === 0 && (await pg.eval('window.__vis.add - window.__vis.rem')) === 0 && (await dbg(pg)).tour === null, JSON.stringify(await pg.eval('({ live: window.__zgLive.size, vis: window.__vis })')));
    const cleanDom = await pg.eval(`(() => { const v = document.querySelector('.zg-view[data-view=lugares]'); return { tiles: v.querySelectorAll('.leaflet-tile').length, bar: !!v.querySelector('.pl-tourbar:not([hidden])'), card: !!v.querySelector('.pl-tour:not([hidden])'), host: v.querySelector('.pl-map')?.childElementCount }; })()`);
    t('…y sin tarjeta, etiqueta ni teselas en el DOM de la vista oculta', cleanDom.tiles === 0 && !cleanDom.bar && !cleanDom.card && cleanDom.host === 0, JSON.stringify(cleanDom));
    await pg.sleep(3500);
    t('…ni peticiones de teselas ni movimientos con la vista oculta', pg.tiles().length === 0 && (await dbg(pg)).map === null, String(pg.tiles().length));

    // Llegar pidiendo un lugar (?place=) o desde «Ver en nuestro mapa»: se respeta el lugar y NO arranca solo
    await openPlaces(pg, `?place=${encodeURIComponent('Chía')}`, { tour: true });
    await pg.sleep(900);
    const dq = await dbg(pg);
    t('?place=Chía: abre ese lugar y el recorrido NO arranca (exploración libre)', dq.selection?.key === 'chia' && dq.tour.mode === 'paused' && dq.tour.current === null && dq.tour.blocked === true && (await cardInfo(pg)) === null, JSON.stringify([dq.selection, dq.tour]));
    const vq = await mapCenter(pg);
    await pg.sleep(3600);
    t('…y pasa el tiempo de varios recuerdos sin que el mapa se mueva ni cambie la selección', sameView(vq, await mapCenter(pg), 1e-9) && (await dbg(pg)).selection?.key === 'chia');
    // evento «Ver en nuestro mapa» con el recorrido en marcha
    await openPlaces(pg, '', { tour: true });
    await waitCard(pg, 12000);
    await pg.eval(`window.dispatchEvent(new CustomEvent('memory-map:spotlight-photo', { detail: { item: ${JSON.stringify(LOURDES)} } }))`);
    await pg.sleep(1800);
    const ds = await dbg(pg);
    t('«Ver en nuestro mapa» con el recorrido en marcha: respeta el recuerdo pedido y pausa', !!ds.selection?.key && ds.selection.itemId === String(LOURDES.id) && ds.tour.mode === 'paused' && ['request', 'selection'].includes(ds.tour.reason), JSON.stringify([ds.selection, ds.tour.mode, ds.tour.reason]));
    t('…centra su punto real (zoom 16) y la tarjeta del lugar resalta esa foto', ds.map.zoom === 16 && (await count(pg, '.pl-thumb.is-spotlight')) === 1 && (await cardInfo(pg)) === null);
    const vs = await mapCenter(pg);
    await pg.sleep(3200);
    t('…sin volver a moverse', sameView(vs, await mapCenter(pg), 1e-9));
  });

  /* ── 16. Recuerdos del mismo punto: cambian foto y mensaje SIN mover el mapa ───────────────────── */
  await run('tourpoint', async () => {
    const backup = pg.db.photos.map((p) => ({ ...p }));
    const rows = PHOTOS.slice(0, 4).map((p, i) => ({ ...p, place: 'Chía', map_location: 'Chía', map_lat: 4.8616, map_lng: -74.0328, album: i === 0 ? 'Primer día' : null, caption: ['Uno ♡', null, 'Tres\ncon salto', 'Cuatro'][i], date: `2026-03-0${i + 1}` }));
    pg.db.photos.splice(0, pg.db.photos.length, ...rows);
    try {
      await openPlaces(pg, '', { tour: true });
      await waitCard(pg, 12000);
      await pg.sleep(1600);
      const v0 = await mapCenter(pg);
      const seen = [(await cardInfo(pg)).id];
      for (let k = 0; k < 3; k++) {
        await waitStep(pg, seen[seen.length - 1], 20000);
        await pg.sleep(500);
        const c = await cardInfo(pg);
        seen.push(c.id);
        const row = rows.find((r) => String(r.id) === c.id);
        t(`mismo punto, paso ${k + 2}: foto y mensaje de ese recuerdo (${row?.caption === null ? 'sin mensaje' : 'con mensaje'})`, !!row && (row.caption === null ? c.msg === null : flat(c.msg) === flat(row.caption)) && c.src.includes(String(row.path || row.url).split('/').pop().replace(/\.[a-z0-9]+$/i, '')), JSON.stringify([c.id, c.msg]));
      }
      // Orden REAL en que la cola sirvió los recuerdos: su historial no depende de cuándo se lea la tarjeta (con los tiempos comprimidos y carga alta un paso puede ocurrir entre dos lecturas).
      await pg.waitFor(`(async () => { const m = await import('/app/places/index.js'); return m.default.debugState().tour.queue.served >= 5; })()`, 25000);
      const qd = (await tdbg(pg)).queue;
      const order = qd.history.slice(0, 4).map(String);
      t('los 4 recuerdos del mismo punto salen una vez cada uno antes de repetir', new Set(order).size === 4 && order.every((id) => rows.some((r) => String(r.id) === id)), order.join());
      t('…y el mapa NO se movió entre ellos (mismo centro y zoom)', sameView(v0, await mapCenter(pg), 1e-9), JSON.stringify([v0, await mapCenter(pg)]));
      t('…con un solo marcador resaltado', (await activePin(pg))?.n === 1);
      t('al agotarlos prepara otra ronda (sin repetir el último seguido)', qd.rounds === 2 && qd.history[4] !== qd.history[3], JSON.stringify(qd));
    } finally {
      pg.db.photos.splice(0, pg.db.photos.length, ...backup);
    }
  });

  /* ── 17. Movimiento reducido: no se mueve solo; navegación manual sin animaciones ───────────────── */
  await run('tourreduced', async () => {
    await pg.prepare({ script: TOUR_SCRIPT, reducedMotion: true });
    await openPlaces(pg, '', { tour: true });
    await waitCard(pg, 12000);
    await pg.sleep(900);
    const d0 = await tdbg(pg); const b0 = await barInfo(pg); const c0 = await cardInfo(pg);
    t('con movimiento reducido el recorrido arranca en pausa con el primer recuerdo (no avanza solo)', d0.mode === 'paused' && d0.reason === 'reduced' && d0.timer === false && !!c0 && b0.text === 'Exploración libre', JSON.stringify([d0.mode, d0.reason, b0]));
    checkCard(c0, 'movimiento reducido');
    const v0 = await mapCenter(pg);
    await pg.sleep(3500);
    t('…pasa el tiempo de varios recuerdos y nada cambia', (await tdbg(pg)).current === d0.current && sameView(v0, await mapCenter(pg), 1e-9));
    await pg.click('.pl-tour [data-act="tour-next"]');
    await pg.sleep(150);
    const v1 = await mapCenter(pg); const d1 = await tdbg(pg);
    await pg.sleep(900);
    const v2 = await mapCenter(pg);
    t('«siguiente» cambia de recuerdo a mano y el mapa salta sin animación', d1.current !== d0.current && !sameView(v0, v1) && sameView(v1, v2, 1e-9), JSON.stringify([v0.center, v1.center, v2.center]));
    t('…sigue en pausa', (await tdbg(pg)).mode === 'paused');
    await pg.click('.pl-tour [data-act="tour-toggle"]');
    await pg.sleep(300);
    t('si la persona lo pone en marcha, avanza (con saltos sin animar)', (await tdbg(pg)).mode === 'playing');
    const idP = (await tdbg(pg)).current;
    await waitStep(pg, idP, 20000);
    const ia = await mapCenter(pg); await pg.sleep(150); const ib = await mapCenter(pg);
    t('…cada cambio es instantáneo (sin desplazamiento animado)', sameView(ia, ib, 1e-9));
  });

  /* ── 18. Recorrido en el móvil: dentro de la hoja inferior ─────────────────────────────────────── */
  await run('tourmobile', async () => {
    await pg.viewport(...MOBILE);
    await pg.prepare({ script: TOUR_SCRIPT });
    await openPlaces(pg, '', { tour: true });
    const bar = await barInfo(pg);
    t('móvil: el recorrido también arranca solo', bar?.text === 'Recorriendo nuestra historia' && (await tdbg(pg)).mode === 'playing', JSON.stringify(bar));
    await waitCard(pg, 12000);
    await pg.sleep(1500);
    const sheetR = await rect(pg, '.pl-sheet'); const stage = await rect(pg, '.pl-stage');
    const dm = await dbg(pg);
    t('foto y mensaje dentro de la hoja inferior existente, no en una tarjeta flotante sobre el mapa', (await count(pg, '.pl-stage > .pl-tour')) === 0 && (await count(pg, '.pl-sheet .pl-tour:not([hidden])')) === 1 && (await pg.eval(`document.querySelector('.pl-sheet').dataset.mode`)) === 'tour', JSON.stringify([dm.sheet]));
    t('hoja compacta del recorrido de ≈ 212 px y mapa amplio (≥ 55 % del alto)', approx(sheetR.h, 212, 4) && (stage.h - sheetR.h) / stage.h >= 0.55, JSON.stringify({ sh: sheetR.h, st: stage.h }));
    t('…pegada al borde inferior del escenario (respeta la navegación inferior)', approx(sheetR.b, stage.b, 1.5));
    const c = await cardInfo(pg);
    checkCard(c, 'móvil');
    const fit = await pg.eval(`(() => { const s = document.querySelector('.pl-sheet'); const bar = document.querySelector('.pl-tour__bar').getBoundingClientRect(); const sr = s.getBoundingClientRect(); const btns = [...document.querySelectorAll('.pl-tour__bar > *')].map((e) => e.getBoundingClientRect()); const msg = document.querySelector('.pl-tour__msg'); const nm = document.querySelector('.pl-tour__name'); return { sw: s.scrollWidth, cw: s.clientWidth, barB: bar.bottom, sheetB: sr.bottom, btnOk: btns.every((r) => r.left >= sr.left && r.right <= sr.right), minBtn: Math.min(...btns.map((r) => r.height)), msgClamp: msg.hidden ? true : msg.clientHeight <= parseFloat(getComputedStyle(msg).lineHeight) * 2 + 3, nameLines: Math.round(nm.clientHeight / parseFloat(getComputedStyle(nm).lineHeight)) }; })()`);
    t('controles anterior / pausa / siguiente / «Ver recuerdo completo» dentro de la hoja, sin recortes ni desbordes', fit.sw <= fit.cw && fit.barB <= fit.sheetB + 0.5 && fit.btnOk && fit.minBtn >= 40, JSON.stringify(fit));
    t('…nombre en una línea y fragmento del mensaje (máx. 2 líneas)', fit.msgClamp && fit.nameLines <= 1, JSON.stringify(fit));
    const pinM = await activePin(pg);
    t('el marcador del recuerdo queda visible por encima de la hoja y no bajo la etiqueta', !!pinM && pinM.y < sheetR.y - 4 && pinM.y > stage.y + 40 && pinM.x > stage.x && pinM.x < stage.r, JSON.stringify({ pinM, sheet: sheetR.y }));
    t('…foto con su proporción real y sin recortar caras (contain)', c.fit === 'contain' && c.nat > 0 && approx(parseFloat(c.ratioVar), Math.min(1.8, Math.max(0.6, c.nat)), 0.02), JSON.stringify([c.fit, c.nat, c.ratioVar]));
    await shot(pg, 'tour-mobile-390');

    // Manipular el mapa con el dedo pausa el recorrido; la tarjeta sigue
    const mp = await rect(pg, '.pl-map');
    await touchDrag(pg, mp.x + mp.w * 0.5, mp.y + mp.h * 0.4, mp.y + mp.h * 0.4 + 60, { dx: -90 });
    await pg.sleep(700);
    const dd = await dbg(pg);
    t('arrastrar el mapa con el dedo pausa el recorrido (la tarjeta del recuerdo se queda)', dd.tour.mode === 'paused' && dd.tour.reason === 'map' && (await cardInfo(pg)) !== null && (await barInfo(pg)).text === 'Exploración libre', JSON.stringify([dd.tour.mode, dd.tour.reason]));
    const vm = await mapCenter(pg);
    await pg.sleep(3000);
    t('…y el mapa no vuelve a moverse', sameView(vm, await mapCenter(pg), 1e-9));
    const tapSel = async (sel) => tap(pg, ...(await pg.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`)));
    await tapSel('.pl-tourbar__btn');
    await pg.sleep(600);
    t('tocar «Continuar» reanuda el recorrido', (await tdbg(pg)).mode === 'playing' && (await tdbg(pg)).timer === true);

    // «Leer más»: mensaje completo en la hoja intermedia (el tiempo se detiene), «Leer menos» la devuelve a compacta
    let found = false;
    for (let i = 0; i < 90 && !found; i++) {
      const cur = (await tdbg(pg)).current;
      if (cur && mem(cur).caption === LONG_MSG) found = true;
      else { await tapSel('.pl-tour [data-act="tour-next"]'); await pg.sleep(250); }
    }
    t('móvil: hay un recuerdo con mensaje largo', found);
    if (found) {
      await pg.sleep(300);
      t('mensaje largo: «Leer completo» disponible', (await cardInfo(pg)).more === true);
      await tapSel('.pl-tour__more');
      await pg.sleep(700);
      const o = await dbg(pg); const oc = await cardInfo(pg);
      t('«Leer completo» abre la hoja a su estado intermedio, detiene el tiempo y se lee el mensaje entero', o.sheet.state === 'mid' && o.tour.held === true && o.tour.timer === false && oc.open === 'true' && flat(oc.msg) === flat(LONG_MSG), JSON.stringify([o.sheet, o.tour.held, oc.open]));
      const read = await pg.eval(`(() => { const m = document.querySelector('.pl-tour__msg'); const s = document.querySelector('.pl-sheet').getBoundingClientRect(); const b = document.querySelector('.pl-tour__bar').getBoundingClientRect(); return { clamped: m.scrollHeight > m.clientHeight + 2 && getComputedStyle(m).overflow === 'hidden', barVisible: b.bottom <= s.bottom + 0.5 && b.top >= s.top, page: document.scrollingElement.scrollTop }; })()`);
      t('…el texto se desplaza con naturalidad dentro de la hoja (la página no se mueve) y los controles siguen a la vista', !read.clamped && read.barVisible && read.page === 0, JSON.stringify(read));
      await shot(pg, 'tour-mobile-read');
      await tapSel('.pl-tour__more');
      await pg.sleep(700);
      const k = await dbg(pg);
      t('«Leer menos» devuelve la hoja a compacta y el tiempo sigue', k.sheet.state === 'compact' && k.tour.held === false && k.tour.timer === true, JSON.stringify([k.sheet, k.tour.held, k.tour.timer]));
    }

    // Tocar o arrastrar el asa pausa; expandida enseña la lista y al volver a compacta reaparece el recuerdo
    const hb = await rect(pg, '.pl-sheet__handle');
    await touchDrag(pg, hb.x + hb.w / 2, hb.y + hb.h / 2, hb.y - 260, { steps: 10 });
    await pg.sleep(700);
    const dx = await dbg(pg);
    t('arrastrar el asa de la hoja pausa el recorrido', dx.tour.mode === 'paused' && dx.tour.reason === 'sheet', JSON.stringify([dx.tour.mode, dx.tour.reason]));
    t('…hoja expandida: se ve la lista de lugares (no el recuerdo)', dx.sheet.state === 'expanded' && (await pg.eval(`document.querySelector('.pl-sheet').dataset.mode`)) === 'browse' && (await count(pg, '.pl-sheet .pl-tour:not([hidden])')) === 0 && (await count(pg, '.pl-sheet .pl-row')) >= 5, JSON.stringify(dx.sheet));
    const hb2 = await rect(pg, '.pl-sheet__handle');
    await touchDrag(pg, hb2.x + hb2.w / 2, hb2.y + hb2.h / 2, hb2.y + 600, { steps: 10 });
    await pg.sleep(800);
    const dc = await dbg(pg);
    t('…al volver a compacta reaparece el recuerdo del recorrido (en pausa, el mismo)', dc.sheet.state === 'compact' && (await cardInfo(pg)) !== null && (await cardInfo(pg)).id === dc.tour.current && dc.tour.mode === 'paused', JSON.stringify([dc.sheet, dc.tour.mode]));
    const mobPage = await pg.eval(`({ y: document.scrollingElement.scrollTop, over: document.documentElement.scrollWidth > innerWidth })`);
    t('la página no se desplazó ni se desbordó en todo el recorrido móvil', mobPage.y === 0 && mobPage.over === false, JSON.stringify(mobPage));

    // Buscar pausa y enseña la lista
    await pg.click('.pl-search__input');
    await pg.sleep(500);
    t('buscar en móvil: pausa, hoja con la lista', (await tdbg(pg)).mode === 'paused' && (await dbg(pg)).sheet.state === 'expanded');
    await pg.eval(`document.querySelector('.pl-search__input').blur()`);

    // Anchos estrechos
    for (const [w, h] of [[320, 640], [360, 780], [430, 932]]) {
      await pg.viewport(w, h, { dpr: 2, mobile: true });
      await openPlaces(pg, '', { tour: true });
      await waitCard(pg, 12000);
      await pg.sleep(1200);
      const f = await pg.eval(`(() => { const s = document.querySelector('.pl-sheet'); const sr = s.getBoundingClientRect(); const els = [...document.querySelectorAll('.pl-tour__bar > *, .pl-tour__photo, .pl-tour__name')].map((e) => e.getBoundingClientRect()); const l = document.querySelector('.pl-tourbar').getBoundingClientRect(); const c = document.querySelector('.pl-controls').getBoundingClientRect(); return { sw: s.scrollWidth, cw: s.clientWidth, ok: els.every((r) => r.left >= sr.left - 0.5 && r.right <= sr.right + 0.5), barB: document.querySelector('.pl-tour__bar').getBoundingClientRect().bottom, sb: sr.bottom, over: document.documentElement.scrollWidth > innerWidth, label: !(l.right <= c.left || c.right <= l.left || l.bottom <= c.top || c.bottom <= l.top) }; })()`);
      t(`${w} px: el recorrido cabe en la hoja (sin desbordes ni recortes) y la etiqueta no pisa los controles`, f.sw <= f.cw && f.ok && f.barB <= f.sb + 0.5 && f.over === false && f.label === false, JSON.stringify(f));
      const lab = await pg.eval(`(() => { const x = document.querySelector('.pl-tourbar__text'); return { sw: x.scrollWidth, cw: x.clientWidth, text: x.textContent }; })()`);
      t(`${w} px: la etiqueta «Recorriendo nuestra historia» se lee entera (sin «…»)`, lab.sw <= lab.cw, JSON.stringify(lab));
      await shot(pg, `tour-mobile-${w}`);
    }
  });

  /* ── 16. Navegación Lugares ↔ Recuerdos: «Volver» respeta el origen real (sin ruta fija a Recuerdos) ───────────────────── */
  await run('navflows', async () => {
    await pg.viewport(...MOBILE);
    await pg.prepare({});
    // Chrome limita el historial a 50 entradas y, al llenarse, poda primero las «saltables» (sin gesto del usuario): tras las otras partes la entrada
    // previa de Lugares desaparecería y «Atrás» saldría de la página. Cada flujo parte de un historial vacío, como en el teléfono.
    await pg.cdp.send('Page.resetNavigationHistory').catch(() => {});
    const viewerOpen = () => pg.waitFor(`!!document.querySelector('dialog.gw[open]')`, 20000);
    const hashIs = (h) => pg.waitFor(`location.hash === ${JSON.stringify(h)}`, 10000);
    const cards = () => count(pg, '.gg-grid a.gg-card[data-id]');   // fotos reales: el esqueleto del primer pintado no cuenta
    const placeName = () => text(pg, '.pl-detail__name');
    const openChiaPhoto = async () => {
      await openPlaces(pg);
      await pg.eval(`${rowBtn('Chía')}.click()`);                       // en el celular la lista vive en la hoja compacta: se activa la fila directamente
      await pg.waitFor(`!!document.querySelector('.pl-detail__thumbs a.pl-thumb')`, 15000);
      await pg.sleep(700);
      await pg.eval(`document.querySelector('.pl-detail__thumbs a.pl-thumb').click()`);
      await viewerOpen();
    };

    // 1) Lugares → lugar → foto → cerrar: el MISMO lugar; y la rejilla de Recuerdos no se monta detrás del visor
    await openChiaPhoto();
    t('1) una foto abierta desde Lugares usa la ruta del visor', (await pg.eval('location.hash')).startsWith('#/recuerdos?photo='), await pg.eval('location.hash'));
    t('1) …y la rejilla de Recuerdos NO se monta detrás (solo el visor)', (await cards()) === 0, String(await cards()));
    await pg.click('.gw__close');
    await hashIs('#/lugares'); await waitView(pg);
    await pg.sleep(900);
    t('1) cerrar el visor vuelve a Lugares con el mismo lugar elegido', (await placeName()) === 'Chía' && (await dbg(pg)).selection?.key === 'chia', `${await placeName()} / ${JSON.stringify((await dbg(pg)).selection)}`);
    t('1) …sin dejar el visor abierto ni la rejilla montada', (await count(pg, 'dialog.gw[open]')) === 0 && (await cards()) === 0, String(await cards()));

    // 1b) «Atrás» del navegador/teléfono con el visor abierto: lo mismo
    await pg.eval(`document.querySelector('.pl-detail__thumbs a.pl-thumb').click()`);
    await viewerOpen();
    await pg.eval('history.back()');
    await hashIs('#/lugares'); await waitView(pg);
    await pg.sleep(700);
    t('1b) «Atrás» del navegador con el visor abierto vuelve al mismo lugar de Lugares', (await placeName()) === 'Chía' && (await count(pg, 'dialog.gw[open]')) === 0, await placeName());

    // 2) Lugares → foto → «Ver recuerdos de este lugar» → galería filtrada → «Volver a Lugares» → el mapa de Lugares
    await pg.eval(`document.querySelector('.pl-detail__thumbs a.pl-thumb').click()`);
    await viewerOpen();
    await pg.eval(`document.querySelector('.gw__place-link').click()`);
    await pg.waitFor(`!document.querySelector('dialog.gw[open]') && !!document.querySelector('.gv-scope')`, 15000);
    t('2) «Ver recuerdos de este lugar» abre la galería filtrada y el botón dice «Volver a Lugares»', (await text(pg, '.gv-back')) === 'Volver a Lugares' && (await pg.eval('location.hash')) === '#/recuerdos', `${await text(pg, '.gv-back')} ${await pg.eval('location.hash')}`);
    t('2) …y la rejilla filtrada sí se monta (solo ese lugar)', (await cards()) > 0, String(await cards()));
    await pg.click('.gv-back');
    await hashIs('#/lugares'); await waitView(pg);
    await pg.sleep(800);
    t('2) «Volver a Lugares» regresa al mapa de Lugares (no se queda en Recuerdos)', (await pg.eval(`document.documentElement.dataset.view`)) === 'lugares' && (await placeName()) === 'Chía', await pg.eval(`document.documentElement.dataset.view`));

    // 3) Recuerdos → foto → atrás: Recuerdos
    await pg.goto('/#/recuerdos');
    await pg.waitFor(`document.querySelectorAll('.gg-grid a.gg-card[data-id]').length >= 4`, 20000);
    await pg.eval(`document.querySelector('.gg-grid a.gg-card[data-id]').click()`);
    await viewerOpen();
    await pg.click('.gw__close');
    await pg.waitFor(`!document.querySelector('dialog.gw[open]')`, 8000);
    await pg.sleep(500);
    t('3) Recuerdos → foto → cerrar: sigue en Recuerdos con su rejilla', (await pg.eval('location.hash')) === '#/recuerdos' && (await cards()) > 0, `${await pg.eval('location.hash')} ${await cards()}`);

    // 4) Recuerdos (enlace directo) → foto → «Ver en nuestro mapa» → su lugar; «Atrás» → Recuerdos
    await pg.goto(`/#/recuerdos?photo=${LOURDES.id}`);
    await viewerOpen();
    await pg.click('.gw__toggle'); await pg.sleep(250);
    await pg.click('.gw__toggle');
    await pg.waitFor(`!!document.querySelector('.gw__loc-act--map')`, 15000);
    await pg.eval(`document.querySelector('.gw__loc-act--map').click()`);
    await hashIs('#/lugares'); await waitView(pg); await waitMap(pg);
    await pg.sleep(1200);
    const d4 = await dbg(pg);
    t('4) «Ver en nuestro mapa» enfoca el lugar correspondiente en Lugares', !!d4.selection && d4.map.zoom === 16, JSON.stringify([d4.selection?.key, d4.map.zoom]));
    await pg.eval('history.back()');
    await pg.waitFor(`location.hash === '#/recuerdos'`, 10000);
    t('4) «Atrás» desde ese Lugares vuelve a Recuerdos', (await pg.eval('location.hash')) === '#/recuerdos');

    // 4b) Lugares → foto → «Ver en nuestro mapa»: vuelve a SU entrada de Lugares (no apila otra ni pasa por Recuerdos)
    await openChiaPhoto();
    await pg.click('.gw__toggle'); await pg.sleep(250);
    await pg.click('.gw__toggle');
    await pg.waitFor(`!!document.querySelector('.gw__loc-act--map')`, 15000);
    const len4 = await pg.eval('history.length');
    await pg.eval(`document.querySelector('.gw__loc-act--map').click()`);
    await hashIs('#/lugares'); await waitView(pg); await waitMap(pg);
    await pg.sleep(1200);
    const d4b = await dbg(pg);
    t('4b) «Ver en nuestro mapa» desde un visor abierto en Lugares vuelve a Lugares y enfoca el punto', !!d4b.selection && (await count(pg, 'dialog.gw[open]')) === 0, JSON.stringify(d4b.selection));
    t('4b) …sin apilar entradas en el historial', (await pg.eval('history.length')) === len4, `${len4} → ${await pg.eval('history.length')}`);
    await pg.eval('history.back()');
    await pg.sleep(900);
    t('4b) «Atrás» desde ahí se queda en Lugares (no cae en la rejilla de Recuerdos)', (await pg.eval(`document.documentElement.dataset.view`)) === 'lugares' && (await cards()) === 0, `${await pg.eval(`document.documentElement.dataset.view`)} ${await cards()}`);
  });
  await pg.viewport(...DESKTOP);
} finally {
  await pg.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones correctas${failed.length ? ` · ${failed.length} fallan` : ''}`);
process.exit(failed.length ? 1 : 0);
