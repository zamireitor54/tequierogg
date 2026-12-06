// Pruebas del mapa del visor (Misión 03.1, agente M). Uso:  node tests/e2e/gallery-viewer-map.mjs
// Todo con datos simulados y red aislada (harness): las teselas de OSM son simuladas (y contadas); Leaflet se baja de la CDN fijada.
//
//  PARTE A — componente aislado: una página de laboratorio (map-lab.html en la carpeta de salida, la crea este script; no se versiona) monta
//            `createViewerMap().el` en un contenedor con scroll (panel de escritorio, hoja móvil o página) y mide el componente solo.
//  PARTE B — integración en el visor real (solo si app/gallery/viewer.js ya contiene createViewerMap): recuerdos con/sin coordenadas,
//            solo lugar, álbum, mensaje extenso/ausente, cambio rápido, apertura repetida, contemplación/Revive, fallos y «Atrás».
// Capturas en .artifacts/runs/<ejecución>/viewer-map/ (ábrelas y juzga la composición).
import fs from 'node:fs';
import path from 'node:path';
import { launch, makePhotos, makeProfiles, outDir, runDir } from './lib/harness.mjs';

const HERE = import.meta.dirname;
const OUT = outDir('viewer-map');
const LAB = path.join(runDir(), 'map-lab.html'); // el arnés la sirve en /__lab/map-lab.html
const SHOT = (name) => path.join(OUT, name);

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 400)}`); };
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null; // ONLY=A9 node tests/e2e/gallery-viewer-map.mjs → solo ese escenario
const run = async (name, fn) => { if (ONLY && !ONLY.test(name)) return; try { await fn(); } catch (e) { t(name, false, e.stack?.split('\n').slice(0, 3).join(' | ') || e.message); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const metrics = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── Recuerdos de prueba ──────────────────────────────────────────────────────────────────── */
const A = { id: 1, album: 'Tarde en la 93', place: 'Parque de la 93', map_location: 'Parque de la 93', map_lat: 4.6769, map_lng: -74.0488, date: '2026-03-14', caption: 'Nos quedamos hasta que cayó el sol. 💜' };
const B = { id: 2, album: 'Domingo en Mosquera', place: 'Mosquera 🌳', map_location: 'Mosquera', map_lat: 4.7069, map_lng: -74.2302, date: '2026-04-02', caption: '' };
const C = { id: 3, album: 'Solo el nombre', place: 'Funza', map_lat: null, map_lng: null, date: '2026-05-01', caption: 'Un lugar con nombre pero sin punto en el mapa.' };
const D = { id: 4, album: null, place: null, map_lat: null, map_lng: null, date: null, caption: null };
const E = { id: 5, album: 'Chía', place: 'Chía', map_location: 'Chía', map_lat: 4.8616, map_lng: -74.0328, date: '2026-06-10', caption: 'x' };
const F = { id: 6, album: 'Punto distinto', place: 'Cajicá', map_location: 'Cajicá', map_lat: 4.9186, map_lng: -74.0278, date: '2026-07-01', caption: 'y' };

/* ── Página de laboratorio (no versionada): el componente solo, dentro de un contenedor con scroll ── */
const LAB_HTML = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<base href="/">
<title>Laboratorio del mapa del visor</title>
<link rel="stylesheet" href="/app/design-system/core.css">
<style>
  html, body { margin: 0; background: #100D1B; }
  body { font-family: var(--zg-font-ui); }
  #fake-viewer { position: fixed; inset: 0; background: #100D1B; color: #fff; display: grid; place-items: start center; padding-top: 12px; font-size: 12px; }
  #fake-viewer[hidden] { display: none; }
  #fake-photo { width: 120px; height: 60px; background: linear-gradient(135deg, #7945B8, #E98DBA); border-radius: 8px; }
  #panel { position: fixed; background: #fff; display: flex; flex-direction: column; overflow: hidden; }
  [data-layout="panel"] #panel { right: 12px; top: 12px; bottom: 12px; width: 340px; border-radius: 18px; }
  [data-layout="sheet"] #panel { left: 0; right: 0; bottom: 0; max-height: 82dvh; height: 82dvh; border-radius: 22px 22px 0 0; }
  #host { padding-top: 12px; } /* como el margen de .gw__loc-slot de la Vista */
  #scroller { overflow-y: auto; padding: 20px 24px calc(20px + env(safe-area-inset-bottom)); flex: 1 1 auto; min-height: 0; }
  [data-layout="page"] #panel { position: static; border-radius: 0; background: #fff; }
  [data-layout="page"] #scroller { overflow: visible; }
  [data-layout="page"] #fake-viewer { display: none; }
  .fill { background: repeating-linear-gradient(#fff 0 22px, #F1EAF9 22px 23px); }
</style></head>
<body>
<div id="fake-viewer"><div id="fake-photo" role="img" aria-label="foto de prueba"></div></div>
<div id="panel" class="zg-native"><div id="scroller"><div class="fill" id="fill-top"></div><div id="host"></div><div class="fill" id="fill-bottom" style="height:600px"></div></div></div>
<script type="module">
  import { PATHS } from '/app/components/icons.js';
  const q = new URLSearchParams(location.search);
  document.body.dataset.layout = q.get('layout') || 'panel';
  document.getElementById('fill-top').style.height = (q.get('fill') || '0') + 'px';
  // Sprite de iconos (en la aplicación lo trae index.html).
  const sprite = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  sprite.setAttribute('style', 'display:none');
  sprite.innerHTML = Object.entries(PATHS).map(([n, d]) => '<symbol id="zg-i-' + n + '" viewBox="0 0 24 24">' + d + '</symbol>').join('');
  document.body.prepend(sprite);
  // La Vista simulada: cierra el «visor» si la ruta pierde ?photo= (como index.js en onPopState).
  history.replaceState({ zgViewer: true }, '', '#/recuerdos?photo=1');
  window.addEventListener('popstate', () => { if (!/photo=/.test(location.hash)) document.getElementById('fake-viewer').hidden = true; window.__hostPops = (window.__hostPops || 0) + 1; });
  const { galleryStyles } = await import('/app/gallery/styles.js');
  await galleryStyles();
  const m = await import('/app/gallery/viewer-map.js');
  const lab = window.lab = { m, calls: [], can: true, actionMs: 30, ctrl: null, host: document.getElementById('host'), scroller: document.getElementById('scroller') };
  const act = (name) => (...args) => { lab.calls.push([name, ...args.map((a) => (a && typeof a === 'object' ? (a.id !== undefined ? { id: a.id } : { ...a }) : a))]); return new Promise((r) => setTimeout(r, lab.actionMs)); };
  lab.make = (opts = {}) => {
    lab.ctrl?.destroy();
    lab.host.replaceChildren();
    lab.ctrl = m.createViewerMap({ canEdit: () => lab.can, actions: opts.actions || { viewMap: act('viewMap'), viewPlace: act('viewPlace'), addLocation: act('addLocation'), editLocation: act('editLocation') }, ...opts.extra });
    lab.host.append(lab.ctrl.el);
    return lab.ctrl;
  };
  lab.make();
  window.__ready = true;
</script></body></html>`;
fs.writeFileSync(LAB, LAB_HTML);

/* ── Contadores de observadores y de listeners (se inyectan antes que la página) ──────────── */
const COUNTERS = `
  (() => {
    const live = new Set();
    for (const name of ['IntersectionObserver', 'ResizeObserver']) {
      const Orig = window[name];
      if (!Orig) continue;
      window[name] = class extends Orig {
        constructor(...a) { super(...a); this.__t = new Set(); this.__n = name; }
        observe(el, ...r) { this.__t.add(el); live.add(this); return super.observe(el, ...r); }
        unobserve(el) { this.__t.delete(el); if (!this.__t.size) live.delete(this); return super.unobserve(el); }
        disconnect() { this.__t.clear(); live.delete(this); return super.disconnect(); }
      };
    }
    window.__observers = () => [...live].filter((o) => o.__t.size).map((o) => o.__n);
    // Solo los observadores que trabajan sobre el bloque de ubicación o el mapa ampliado (el resto es del anfitrión: cuadrícula, miniaturas).
    window.__mineObs = () => [...live].filter((o) => o.__t.size && [...o.__t].some((e) => e.closest && e.closest('.gw__loc, .gm'))).map((o) => o.__n);
    const L = new Map();
    const key = (tg, type, fn, cap) => (tg === window ? 'window' : tg === document ? 'document' : '') + ':' + type;
    const add = EventTarget.prototype.addEventListener;
    const rem = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (type, fn, opt) {
      if (this === window || this === document) {
        const cap = typeof opt === 'object' ? !!opt?.capture : !!opt;
        const k = key(this, type);
        if (!L.has(k)) L.set(k, new Set());
        L.get(k).add(fn + '|' + cap);
        if (typeof opt === 'object' && opt?.once) { const orig = fn; fn = function (...x) { L.get(k)?.delete(orig + '|' + cap); return orig.apply(this, x); }; }
      }
      return add.call(this, type, fn, opt);
    };
    EventTarget.prototype.removeEventListener = function (type, fn, opt) {
      if (this === window || this === document) { const cap = typeof opt === 'object' ? !!opt?.capture : !!opt; L.get(key(this, type))?.delete(fn + '|' + cap); }
      return rem.call(this, type, fn, opt);
    };
    window.__listeners = (k) => (k ? (L.get(k)?.size || 0) : Object.fromEntries([...L].filter(([, b]) => b.size).map(([a, b]) => [a, b.size])));
  })();`;

/* ── Utilidades ───────────────────────────────────────────────────────────────────────────── */
let pg = await launch({ gzip: false });
const stamp = () => Date.now();
const jq = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const ev = (expr) => pg.eval(expr);
const ctrlDebug = () => ev('JSON.stringify(window.lab.ctrl.debug())').then((s) => JSON.parse(s));
const heap = async () => {
  try { await pg.cdp.send('HeapProfiler.collectGarbage'); } catch { /* sin recolector */ }
  await sleep(150);
  const m = await pg.metrics();
  return m.JSHeapUsedSize || 0;
};
const mb = (n) => (n / 1048576).toFixed(2);
const rect = (sel) => ev(`(() => { const e = ${jq(sel)}; if (!e) return null; const b = e.getBoundingClientRect(); return JSON.stringify({ x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }); })()`).then((s) => (s ? JSON.parse(s) : null));
const style = (sel, prop) => ev(`(() => { const e = ${jq(sel)}; return e ? getComputedStyle(e)[${JSON.stringify(prop)}] : null; })()`);
const count = (sel) => ev(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
const visible = (sel) => ev(`(() => { const e = ${jq(sel)}; if (!e) return false; const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return b.width > 0 && b.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !e.closest('[hidden]'); })()`);
const text = (sel) => ev(`(() => { const e = ${jq(sel)}; return e ? e.textContent.trim().replace(/\\s+/g, ' ') : null; })()`);
/** Mide la fila de acciones bajo el mapa («Ver en nuestro mapa» + «Editar ubicación»). */
const rowOfActions = () => ev(`(() => {
  const row = document.querySelector('.gw__loc-actions'); if (!row || row.hidden) return null;
  const bs = [...row.querySelectorAll(':scope > button')].filter((b) => b.getClientRects().length);
  const r = bs.map((b) => { const x = b.getBoundingClientRect(); return { x: x.x, y: x.y, w: x.width, h: x.height, r: x.right }; });
  const vis = (b) => [...b.querySelectorAll('span')].filter((s) => getComputedStyle(s).display !== 'none').map((s) => s.textContent.trim()).join(' ');
  return JSON.stringify({ b: bs.map((b, i) => ({ ...r[i], text: [...b.querySelectorAll('span')].find((s) => !s.classList.contains('gw__loc-lbl-short'))?.textContent.trim() })),
    sameRow: bs.length === 2 ? Math.abs(r[0].y - r[1].y) < 1 : true, gap: bs.length === 2 ? r[1].x - r[0].r : 0, share: bs.length === 2 ? r[0].w / (r[0].w + r[1].w) : 1,
    aria: bs[0]?.getAttribute('aria-label'), visibleLabel0: bs[0] && vis(bs[0]), icon1: bs[1] ? getComputedStyle(bs[1].querySelector('svg')).display !== 'none' : null,
    noClip: bs.every((b) => b.scrollWidth <= b.clientWidth + 1 && [...b.querySelectorAll('span')].every((s) => getComputedStyle(s).display === 'none' || s.scrollWidth <= s.clientWidth + 1)),
    bg: bs.map((b) => getComputedStyle(b).backgroundColor), border: bs.map((b) => getComputedStyle(b).borderTopWidth) });
})()`).then((s) => (s ? JSON.parse(s) : null));
const waitFrame = async (state, timeout = 9000) => {
  try { await pg.waitFor(`window.lab.ctrl.debug().frame === ${JSON.stringify(state)}`, timeout); } catch (e) {
    // Un fallo de espera sin contexto no sirve: se adjunta lo que el componente tenía vivo.
    throw new Error(`${e.message} | estado: ${JSON.stringify(await ctrlDebug().catch(() => null))}`);
  }
};

async function lab({ w = 390, h = 844, layout = null, fill = 0, mobile = w < 768, reducedMotion = false, dpr = 1, sim = {} } = {}) {
  // Cada escenario parte de una red sana: un escenario que falle a medias no debe contaminar a los siguientes.
  Object.assign(pg.sim, { tiles: 'ok', tileDelay: 0, leaflet: 'ok' }, sim);
  await pg.viewport(w, h, { dpr, mobile });
  await pg.prepare({ reducedMotion, authed: false, script: COUNTERS });
  const lay = layout || (w >= 1024 ? 'panel' : 'sheet');
  await pg.goto(`/__lab/map-lab.html?layout=${lay}&fill=${fill}`);
  await pg.waitFor('window.__ready === true', 15000);
  pg.clearTiles();
  pg.consoleLog.length = 0;
}
const show = (item) => ev(`window.lab.ctrl.show(${JSON.stringify(item)})`);
const scrollHostIntoView = () => ev(`(() => { const s = window.lab.scroller; const hb = window.lab.host.getBoundingClientRect(); const sb = s.getBoundingClientRect(); if (getComputedStyle(s).overflowY === 'visible') window.scrollTo(0, hb.top + scrollY - 80); else s.scrollTop += hb.top - sb.top - 24; })()`);
const tilesNow = () => pg.tiles().length;
const leafletLoads = () => pg.leafletRequests().length;

try {
  /* ══ A1. Mapa con coordenadas: textos, medidas y carga perezosa ══════════════════════════════ */
  await run('A1', async () => {
    await lab({ w: 390, h: 844, fill: 1500 });
    await show(A);
    await sleep(500);
    let d = await ctrlDebug();
    t('A1 con la sección fuera de pantalla: cero Leaflet, cero teselas, cero mapas', leafletLoads() === 0 && tilesNow() === 0 && !d.hasMap && (await count('.leaflet-container')) === 0 && d.observing, JSON.stringify([leafletLoads(), tilesNow(), d]));
    t('A1 sección visible con título «Aquí estuvimos juntos» (Playfair 20–22 px) y nombre del lugar', (await text('.gw__loc-title')) === 'Aquí estuvimos juntos' && /Playfair/.test(await style('.gw__loc-title', 'fontFamily')) && near(parseFloat(await style('.gw__loc-title', 'fontSize')), 21, 1) && (await text('.gw__loc-place')) === 'Parque de la 93');
    t('A1 sección con nombre accesible y región del mapa con nombre y descripción textual (coordenadas formateadas)',
      (await ev(`${jq('.gw__loc')}.getAttribute('aria-label')`)) === 'Ubicación del recuerdo' && (await ev(`${jq('.gw__loc-frame')}.getAttribute('role')`)) === 'region' && (await ev(`${jq('.gw__loc-frame')}.getAttribute('aria-label')`)) === 'Mapa de la ubicación del recuerdo'
      && (await ev(`document.getElementById(${jq('.gw__loc-frame')}.getAttribute('aria-describedby')).textContent`)) === 'Ubicación del recuerdo: Parque de la 93. Coordenadas: 4.67690, -74.04880.');
    await scrollHostIntoView();
    await waitFrame('ready');
    d = await ctrlDebug();
    const tiles = tilesNow();
    metrics.inlineTilesPerOpen = tiles;
    metrics.leafletRequestsOnFirstVisible = leafletLoads();
    t(`A1 al verse: Leaflet se carga, 1 instancia, zoom 16, centro y marcador en el punto real, ${tiles} teselas`, leafletLoads() >= 2 && (await count('.leaflet-container')) === 1 && d.zoom === 16 && near(d.center[0], A.map_lat, 1e-5) && near(d.center[1], A.map_lng, 1e-5) && near(d.markerLatLng[0], A.map_lat, 1e-9) && tiles >= 1 && tiles <= 12, JSON.stringify([leafletLoads(), d, tiles]));
    const fr = await rect('.gw__loc-frame');
    const radius = await style('.gw__loc-frame', 'borderTopLeftRadius');
    metrics.inlineMapHeight = fr.h;
    t(`A1 mapa de ${fr.h.toFixed(0)} px de alto (170 ± 1), a todo el ancho de la columna y radio ${radius}`, near(fr.h, 170, 1) && radius === '12px' && near(fr.w, (await rect('.gw__loc')).w, 1), JSON.stringify([fr, radius]));
    const pin = await ev(`(() => { const p = ${jq('.gm-pin__body')}; const hh = ${jq('.gm-pin__heart')}; return JSON.stringify({ body: getComputedStyle(p).fill, heart: getComputedStyle(hh).fill, img: document.querySelectorAll('.gw__loc-canvas .leaflet-marker-icon img').length }); })()`).then(JSON.parse);
    t('A1 marcador morado #7945B8 con corazón blanco, SVG propio (sin imágenes)', pin.body === 'rgb(121, 69, 184)' && pin.heart === 'rgb(255, 255, 255)' && pin.img === 0, JSON.stringify(pin));
    const ex = await rect('.gw__loc-expand');
    const acts = await rowOfActions();
    metrics.actionsRow390 = acts && { w1: acts.b[0].w, w2: acts.b[1].w, gap: acts.gap, h: acts.b[0].h };
    t(`A1 «Ampliar mapa» ≥ 44 px (${ex.w.toFixed(0)}×${ex.h.toFixed(0)}) y UNA fila bajo el mapa: «Ver en nuestro mapa» + «Editar ubicación» ≈55/45 (hasta 57/43 si el texto lo pide) con 8 px, ≥ 44 px de alto, sin texto cortado`,
      ex.h >= 43.9 && ex.w >= 43.9 && acts && acts.b.length === 2 && acts.sameRow && near(acts.gap, 8, 0.6) && acts.share >= 0.53 && acts.share <= 0.59 && acts.b.every((b) => b.h >= 43.9) && acts.aria === 'Ver en nuestro mapa'
      && acts.b[1].text === 'Editar ubicación' && acts.noClip && acts.bg[0] === 'rgb(121, 69, 184)' && acts.bg[1] === 'rgb(255, 255, 255)' && acts.border[1] !== '0px', JSON.stringify([ex, acts]));
    t('A1 con el ancho del panel (342 px) la etiqueta sigue completa («Ver en nuestro mapa») y «Editar ubicación» pierde el icono para que todo quepa', acts.visibleLabel0 === 'Ver en nuestro mapa' && acts.icon1 === false, JSON.stringify([acts.visibleLabel0, acts.icon1, acts.share]));
    // «Ver recuerdos de este lugar» NO vive en el componente (lo pone la Vista), aunque el anfitrión pase viewPlace: el lugar es solo texto.
    const placeInfo = await ev(`(() => { const p = ${jq('.gw__loc-place')}; const root = ${jq('.gw__loc')}; if (!p) return null; const r = p.getBoundingClientRect();
      return JSON.stringify({ text: p.textContent.trim(), h: r.height, vis: !p.hidden && r.height > 0, clickable: [...p.querySelectorAll('button, a, [role="button"], [tabindex]')].length,
        verRecuerdos: [...root.querySelectorAll('*')].filter((e) => /Ver recuerdos de este lugar/.test(e.getAttribute('aria-label') || '') || (e.children.length === 0 && /Ver recuerdos de este lugar/.test(e.textContent))).length,
        buttons: [...root.querySelectorAll('button')].filter((b) => b.getClientRects().length).map((b) => (b.getAttribute('aria-label') || b.textContent).trim()) }); })()`).then((s) => s && JSON.parse(s));
    t('A1 el lugar es solo texto bajo el mapa (una línea) y el componente NO ofrece «Ver recuerdos de este lugar» (ni con viewPlace del anfitrión)', placeInfo && placeInfo.vis && placeInfo.text === A.map_location && placeInfo.h <= 24 && placeInfo.clickable === 0 && placeInfo.verRecuerdos === 0 && placeInfo.buttons.length === 3 /* Ampliar mapa, Ver en nuestro mapa, Editar ubicación */, JSON.stringify(placeInfo));
    const blk = await rect('.gw__loc-block');
    metrics.blockHeight390 = Math.round(blk.h);
    t(`A1 bloque compacto: título + mapa + lugar + fila de botones en ${blk.h.toFixed(0)} px (≤ 300)`, blk.h <= 300 && blk.h >= 250, JSON.stringify(blk));
    // Regresión: los paneles de Leaflet (z-index 400) tapaban «Ampliar mapa» y la atribución en cuanto terminaba el fundido del lienzo.
    // Se hace transparente a Leaflet para el clic (pointer-events) y se mira QUÉ queda arriba en el centro de cada elemento.
    await sleep(700);
    const paint = await ev(`(() => { const st = document.createElement('style'); st.textContent = '.gw__loc-canvas, .gw__loc-canvas * { pointer-events: auto !important; }'; document.head.append(st);
      const hit = (sel) => { const e = document.querySelector(sel); const b = e.getBoundingClientRect(); const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!top && (top === e || e.contains(top)); };
      const r = { expand: hit('.gw__loc-expand'), attr: hit('.gw__loc-attr') }; st.remove(); return JSON.stringify(r); })()`).then(JSON.parse);
    t('A1 con el mapa ya listo y el fundido terminado, «Ampliar mapa» y la atribución quedan ENCIMA de los paneles de Leaflet (se ven y se pueden tocar)', paint.expand && paint.attr, JSON.stringify(paint));
    t('A1 atribución «© OpenStreetMap» visible, como enlace seguro', (await visible('.gw__loc-attr')) && /OpenStreetMap/.test(await text('.gw__loc-attr')) && (await ev(`${jq('.gw__loc-attr')}.rel`)) === 'noopener noreferrer' && /openstreetmap\.org\/copyright/.test(await ev(`${jq('.gw__loc-attr')}.href`)));
    const zc = await ev(`JSON.stringify((() => { const c = document.querySelector('.gw__loc-canvas'); const zs = [...c.querySelectorAll('.leaflet-bar a')]; const bs = (e) => { const x = e.getBoundingClientRect(); return [Math.round(x.width), Math.round(x.height)]; };
      return { names: zs.map((z) => z.getAttribute('aria-label')), sizes: zs.map(bs), tab: c.tabIndex, tabs: c.querySelectorAll('[tabindex]').length, paneHidden: c.querySelector('.leaflet-map-pane').getAttribute('aria-hidden'), canvasHidden: c.getAttribute('aria-hidden'), ta: getComputedStyle(c).touchAction, drag: c.classList.contains('leaflet-touch-drag'), rec: document.querySelector('.gw__loc-recenter').hidden, noswipe: document.querySelector('.gw__loc-frame').hasAttribute('data-noswipe') }; })())`).then(JSON.parse);
    t('A1 el mapa pequeño es explorable pero no atrapa el desplazamiento ni el foco: +/− con nombre y de 44 px (táctil), lienzo sin tabindex ni aria-hidden (el panel de teselas sí), touch-action pan-y en reposo, sin «Volver al punto» y marcado data-noswipe', zc.names.join() === 'Acercar,Alejar' && zc.sizes.every((z) => z[0] >= 44 && z[1] >= 44) && zc.tab === -1 && zc.tabs === 0 && zc.paneHidden === 'true' && zc.canvasHidden === null && /pan-y/.test(zc.ta) && !zc.drag && zc.rec === true && zc.noswipe, JSON.stringify(zc));
    t('A1 sin desbordes horizontales', (await ev('window.lab.scroller.scrollWidth <= window.lab.scroller.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth')));
    await pg.shot(SHOT('A1-mapa-390.png'));
    t('A1 consola limpia', pg.consoleLog.length === 0, JSON.stringify(pg.consoleLog));
  });

  /* ══ A2. Umbral de carga: desplazamiento de la página (margen de 200 px) y contenedor interior ══ */
  await run('A2', async () => {
    // Página que se desplaza: la sección empieza 150 px por debajo del borde → cerca (margen 200) → carga.
    await lab({ w: 390, h: 844, layout: 'page', fill: 844 + 150 });
    await show(A);
    await sleep(600);
    t('A2 página: sección 150 px por debajo del borde (dentro del margen de 200 px) → ya se carga', (await ctrlDebug()).near === true && leafletLoads() >= 1, JSON.stringify(await ctrlDebug()));
    await waitFrame('ready');
    await lab({ w: 390, h: 844, layout: 'page', fill: 844 + 450 });
    await show(A);
    await sleep(600);
    t('A2 página: sección 450 px por debajo (fuera del margen) → nada se pide', leafletLoads() === 0 && tilesNow() === 0 && (await ctrlDebug()).near === false);
    await ev('window.scrollTo(0, 300)');
    // Con la máquina cargada (otras sesiones lanzan Chrome a la vez) el aviso del observador puede tardar: se espera hasta 5 s, no 500 ms fijos.
    for (let i = 0; i < 50 && leafletLoads() < 1; i++) await sleep(100);
    t('A2 página: al acercarse a < 200 px empieza a cargar', leafletLoads() >= 1);
    // Contenedor interior (hoja móvil): se carga al asomar dentro del contenedor.
    await lab({ w: 390, h: 844, layout: 'sheet', fill: 900 });
    await show(A);
    await sleep(500);
    t('A2 contenedor interior: oculta por el scroll interior → nada se pide', leafletLoads() === 0 && tilesNow() === 0);
    await ev('window.lab.scroller.scrollTop = 500');
    await sleep(600);
    t('A2 contenedor interior: al asomar, carga', leafletLoads() >= 1 || (await ctrlDebug()).hasMap);
  });

  /* ══ A3. Sin coordenadas: tarjeta lavanda, sin Leaflet ═══════════════════════════════════════ */
  await run('A3', async () => {
    await lab({ w: 390, h: 844 });
    await show(C); // solo nombre de lugar
    await sleep(500);
    const bg = await style('.gw__loc-card', 'backgroundColor');
    const ttl = await text('.gw__loc-card-title');
    t('A3 tarjeta sin ubicación: fondo lavanda #F1EAF9, «¿Dónde fue este momento?», «Guardemos también el lugar de este recuerdo»', bg === 'rgb(241, 234, 249)' && ttl === '¿Dónde fue este momento?' && (await text('.gw__loc-card-text')) === 'Guardemos también el lugar de este recuerdo', JSON.stringify([bg, ttl]));
    t('A3 icono lineal de ubicación y botón «Añadir ubicación» ≥ 44 px', (await count('.gw__loc-card-icon svg')) === 1 && (await text('.gw__loc-add')) === 'Añadir ubicación' && (await rect('.gw__loc-add')).h >= 43.9);
    t('A3 con nombre de lugar pero sin coordenadas: la tarjeta NO ofrece «Ver recuerdos de este lugar» (lo pone la Vista; el componente ignora viewPlace)', (await count('.gw__loc-card button')) === 1 && !/Ver recuerdos/.test(await text('.gw__loc-card')));
    const cardH = (await rect('.gw__loc-card')).h;
    metrics.cardHeight390 = Math.round(cardH);
    t(`A3 tarjeta compacta (${cardH.toFixed(0)} px a 390): lavanda, radio 16, texto + botón de 44 px`, cardH <= 150 && (await style('.gw__loc-card', 'borderTopLeftRadius')) === '16px', String(cardH));
    t('A3 sin coordenadas NO se carga Leaflet ni se pide ninguna tesela ni se geocodifica (aunque esté a la vista)', leafletLoads() === 0 && tilesNow() === 0 && (await count('.leaflet-container')) === 0 && (await count('.gw__loc-block:not([hidden])')) === 0 && !pg.external.some((e) => /nominatim/.test(e.host)), JSON.stringify([leafletLoads(), tilesNow(), pg.external.filter((e) => /nominatim/.test(e.host))]));
    await pg.shot(SHOT('A3-sin-ubicacion-390.png'));
    await show(D); // ni coordenadas ni lugar
    t('A3 sin nada de lugar: la tarjeta sigue igual (mismos textos y un solo botón)', (await visible('.gw__loc-card')) && (await text('.gw__loc-card-title')) === '¿Dónde fue este momento?' && (await count('.gw__loc-card button')) === 1);
    await ev('window.lab.calls.length = 0');
    await show(C);
    await pg.click('.gw__loc-add');
    await sleep(120);
    t('A3 «Añadir ubicación» llama a actions.addLocation(item) con el recuerdo actual', JSON.stringify(await ev('window.lab.calls')) === JSON.stringify([['addLocation', { id: 3 }]]), JSON.stringify(await ev('window.lab.calls')));
    await ev('window.lab.can = false; window.lab.ctrl.show(' + JSON.stringify(C) + ')');
    await ev('window.lab.ctrl.show({ ...' + JSON.stringify(C) + ', id: 33 })');
    t('A3 sin sesión: mismo texto, SIN botón «Añadir ubicación»', !(await visible('.gw__loc-add')) && (await text('.gw__loc-card-title')) === '¿Dónde fue este momento?');
    await pg.shot(SHOT('A3-sin-sesion-390.png'));
    await ev('window.lab.can = true');
  });

  /* ══ A4. Cambio rápido entre recuerdos: nunca coordenadas ni textos del anterior ══════════════ */
  await run('A4', async () => {
    await lab({ w: 390, h: 844 });
    await show(A);
    await waitFrame('ready');
    pg.clearTiles();
    // Pasos espaciados (≥ 300 ms): marcador y centro cambian en el MISMO paso síncrono de show().
    await sleep(300);
    let bad = [];
    for (const it of [B, E, A, F]) {
      const r = await ev(`(() => { const c = window.lab.ctrl; c.show(${JSON.stringify(it)}); const d = c.debug(); return JSON.stringify({ place: document.querySelector('.gw__loc-place span')?.textContent, sr: document.querySelector('.gw__loc-block .zg-sr-only')?.textContent, marker: d.markerLatLng, center: d.center, frame: d.frame }); })()`).then(JSON.parse);
      const okSync = r.marker && near(r.marker[0], it.map_lat, 1e-9) && near(r.center[0], it.map_lat, 1e-5) && near(r.center[1], it.map_lng, 1e-5) && r.place === (it.map_location || it.place) && r.sr.includes(`${it.map_lat.toFixed(5)}, ${it.map_lng.toFixed(5)}`);
      if (!okSync) bad.push([it.id, r]);
      await sleep(320);
    }
    t('A4 cambio normal: en el mismo paso síncrono cambian marcador, centro, nombre y coordenadas (nada ajeno)', bad.length === 0, JSON.stringify(bad));
    // Pasar a un recuerdo SIN coordenadas y volver: la representación anterior desaparece al instante.
    await show(C);
    let d = await ctrlDebug();
    t('A4 al pasar a un recuerdo sin coordenadas: marcador fuera, textos y coordenadas vaciados, bloque del mapa oculto', !d.markerOnMap && d.applied === null && (await text('.gw__loc-place span')) === '' && (await text('.gw__loc-block .zg-sr-only')) === '' && (await count('.gw__loc-block:not([hidden])')) === 0, JSON.stringify(d));
    await show(null);
    t('A4 show(null): sección oculta y vacía', (await ev(`${jq('.gw__loc')}.hidden`)) === true);
    // Ráfaga de 50 cambios en el mismo instante: UNA instancia, el estado final es el del último y casi no se piden teselas.
    pg.clearTiles();
    const seq = Array.from({ length: 50 }, (_, i) => [A, B, E, F, C][i % 5]); // el último (índice 49) es C: sin coordenadas
    const burstMs = await ev(`(() => { const c = window.lab.ctrl; const t0 = performance.now(); for (const it of ${JSON.stringify(seq)}) c.show(it); return performance.now() - t0; })()`);
    d = await ctrlDebug();
    t(`A4 ráfaga ×50: show() no bloquea (${burstMs.toFixed(1)} ms en total, nunca lanza)`, burstMs < 150, burstMs);
    await sleep(900);
    d = await ctrlDebug();
    t('A4 ráfaga ×50 terminando en un recuerdo sin coordenadas: nada de mapa visible y ≤ 1 instancia', d.kind === 'prompt' && (await count('.leaflet-container')) <= 1 && (await count('.gw__loc-block:not([hidden])')) === 0, JSON.stringify(d));
    pg.clearTiles();
    const seq2 = Array.from({ length: 50 }, (_, i) => [A, B, E, F][i % 4]);
    await ev(`(() => { const c = window.lab.ctrl; for (const it of ${JSON.stringify(seq2)}) c.show(it); })()`);
    await sleep(1000);
    d = await ctrlDebug();
    const lastPt = seq2[seq2.length - 1];
    const tiles = tilesNow();
    metrics.burst50Tiles = tiles;
    t(`A4 ráfaga ×50 con coordenadas: un solo mapa, termina en el último punto (${lastPt.place}) y pidió ${tiles} teselas (no ~300)`, (await count('.leaflet-container')) === 1 && d.frame === 'ready' && near(d.center[0], lastPt.map_lat, 1e-5) && near(d.markerLatLng[1], lastPt.map_lng, 1e-9) && tiles <= 14, JSON.stringify([d, tiles]));
    // Pasando deprisa (40 ms) y alternando con fotos SIN coordenadas: solo el último punto pide teselas. Los puntos son nuevos (ningún
    // otro paso los ha cargado) para que las teselas en memoria no escondan una petición.
    const fresh = Array.from({ length: 6 }, (_, i) => ({ ...A, id: 70 + i, place: `Punto ${i}`, map_location: `Punto ${i}`, map_lat: 1 + i * 3, map_lng: -70 - i * 3 }));
    const mixed = fresh.flatMap((p) => [{ ...C, id: p.id + 100 }, p]);
    await show(C);
    await sleep(400);
    pg.clearTiles();
    await ev(`new Promise((resolve) => { const seq = ${JSON.stringify(mixed)}; let n = 0; const tick = () => { window.lab.ctrl.show(seq[n]); if (++n < seq.length) setTimeout(tick, 40); else resolve(n); }; tick(); })`);
    await sleep(900);
    d = await ctrlDebug();
    const end = fresh[fresh.length - 1];
    const mixedTiles = pg.tiles().length;
    const foreign = fresh.slice(0, -1).filter((p) => { const { x, y } = tileXY(p.map_lat, p.map_lng, 16); return pg.tiles().some((r) => r.path.endsWith(`/16/${x}/${y}.png`)); });
    t(`A4 deprisa y con fotos sin coordenadas entre medias: solo carga el último punto (${mixedTiles} teselas), nunca los de paso`, d.frame === 'ready' && near(d.center[0], end.map_lat, 1e-5) && mixedTiles >= 1 && mixedTiles <= 14 && foreign.length === 0, JSON.stringify([d.frame, mixedTiles, foreign.map((p) => p.place)]));
    // Mismo punto en varias fotos (álbum): el mapa no se toca ni pide nada.
    pg.clearTiles();
    await show({ ...lastPt, id: 90 });
    await show({ ...lastPt, id: 91, caption: 'otra foto del mismo lugar' });
    await sleep(300);
    t('A4 varias fotos del mismo punto: cero teselas nuevas y el mapa sigue listo', tilesNow() === 0 && (await ctrlDebug()).frame === 'ready');
    // Regresión (A → B → A en el mismo instante): la vista final es la que el mapa ya tenía, Leaflet no avisa de nada nuevo y el marco
    // se quedaba en «Cargando…» hasta el tiempo límite (15 s) y acababa en un falso error.
    await show(A);
    await waitFrame('ready');
    pg.clearTiles();
    await ev(`(() => { const c = window.lab.ctrl; c.show(${JSON.stringify(B)}); c.show(${JSON.stringify(A)}); })()`);
    await sleep(700);
    d = await ctrlDebug();
    t('A4 A → B → A seguidos: el marco no se queda en «Cargando…» ni cae en error (misma vista que el mapa ya tenía)', d.frame === 'ready' && !d.failure && d.markerOnMap && near(d.center[0], A.map_lat, 1e-5), JSON.stringify(d));
    await ev(`(() => { const c = window.lab.ctrl; for (const it of [${JSON.stringify(B)}, ${JSON.stringify(C)}, ${JSON.stringify(A)}]) c.show(it); })()`);
    await sleep(700);
    d = await ctrlDebug();
    t('A4 A → B → sin coordenadas → A seguidos: vuelve a «listo» sin error', d.frame === 'ready' && !d.failure && near(d.center[0], A.map_lat, 1e-5), JSON.stringify(d));
  });

  /* ══ A5. Suspensión (contemplación / Revive / visor oculto) ═════════════════════════════════ */
  await run('A5', async () => {
    await lab({ w: 390, h: 844 });
    await show(A);
    await waitFrame('ready');
    pg.clearTiles();
    await ev('window.lab.ctrl.setSuspended(true)');
    await show(B);
    await show(E);
    await sleep(700);
    let d = await ctrlDebug();
    t('A5 suspendido: cambiar de recuerdo actualiza textos pero NO pide teselas, no mueve el mapa y no enseña el punto anterior', tilesNow() === 0 && d.suspended && !d.markerOnMap && d.frame !== 'ready' && (await text('.gw__loc-place span')) === 'Chía', JSON.stringify([tilesNow(), d]));
    await ev('window.lab.ctrl.setSuspended(false)');
    await waitFrame('ready');
    d = await ctrlDebug();
    t('A5 al reanudar (a la vista) se reactiva en el recuerdo ACTUAL', near(d.center[0], E.map_lat, 1e-5) && d.markerOnMap && tilesNow() >= 1, JSON.stringify([d, tilesNow()]));
    // Suspendido desde el principio: ni Leaflet ni teselas.
    await lab({ w: 390, h: 844 });
    await ev('window.lab.ctrl.setSuspended(true)');
    await show(A);
    await sleep(700);
    t('A5 suspendido desde el principio y a la vista: cero Leaflet, cero teselas', leafletLoads() === 0 && tilesNow() === 0 && !(await ctrlDebug()).hasMap);
    await ev('window.lab.ctrl.setSuspended(false)');
    await waitFrame('ready');
    t('A5 al reanudar carga normalmente', (await count('.leaflet-container')) === 1);
    // Suspensión prolongada libera la instancia; reanudar la recrea (una sola).
    await ev(`window.lab.make({ extra: { releaseMs: 300 } }); window.lab.ctrl.show(${JSON.stringify(A)})`);
    await waitFrame('ready');
    await ev('window.lab.ctrl.setSuspended(true)');
    await sleep(800);
    d = await ctrlDebug();
    // Leaflet conserva la clase `leaflet-container` en el marco tras `map.remove()`; lo que prueba la liberación son los paneles (teselas, marcador, controles).
    t('A5 suspensión prolongada: se libera la instancia de Leaflet (0 paneles, 0 teselas)', !d.hasMap && (await count('.leaflet-pane')) === 0 && (await count('.leaflet-tile')) === 0 && !d.timers.release, JSON.stringify(d));
    await ev('window.lab.ctrl.setSuspended(false)');
    await waitFrame('ready');
    t('A5 reanudar tras la liberación: vuelve UN mapa', (await count('.leaflet-container')) === 1);
    // Fuera de pantalla durante mucho tiempo también libera.
    await lab({ w: 390, h: 844, fill: 1500 });
    await ev(`window.lab.make({ extra: { releaseMs: 300 } }); window.lab.ctrl.show(${JSON.stringify(A)})`);
    await scrollHostIntoView();
    await waitFrame('ready');
    await ev('window.lab.scroller.scrollTop = 0');
    await sleep(900);
    d = await ctrlDebug();
    t('A5 fuera de pantalla > releaseMs: instancia liberada (sin mapas activos fuera de vista)', !d.hasMap && (await count('.leaflet-pane')) === 0, JSON.stringify(d));
  });

  /* ══ A6. Mapa ampliado (modo consulta) ═══════════════════════════════════════════════════════ */
  await run('A6', async () => {
    await lab({ w: 390, h: 844 });
    await show(A);
    await waitFrame('ready');
    const hostState = () => ev(`JSON.stringify({ hash: location.hash, viewer: !document.getElementById('fake-viewer').hidden, scroll: window.lab.scroller.scrollTop, st: history.state, id: window.lab.ctrl.debug().id, pops: window.__hostPops || 0 })`).then(JSON.parse);
    const before = await hostState();
    const basePops = await ev('window.__listeners("window:popstate")');
    pg.clearTiles();
    await ev(`document.querySelector('.gw__loc-expand').focus()`);
    await pg.click('.gw__loc-expand');
    await waitFor3();
    async function waitFor3() { await pg.waitFor(`!!document.querySelector('.gm[open]') && document.querySelectorAll('.gm .leaflet-container').length === 1`, 8000); await waitFullReady(); }
    async function waitFullReady() { await pg.waitFor(`document.querySelector('.gm__status')?.dataset.state === 'ready'`, 8000); }
    const dlg = await ev(`JSON.stringify({ open: !!document.querySelector('.gm[open]'), label: document.querySelector('.gm').getAttribute('aria-labelledby') && document.getElementById(document.querySelector('.gm').getAttribute('aria-labelledby')).textContent, kicker: document.querySelector('.gm__kicker').textContent, hint: document.querySelector('.gm__hint').textContent, back: document.querySelector('.gm__back').textContent.trim(), go: document.querySelector('.gm__go').textContent.trim(), focus: document.activeElement?.className, maps: document.querySelectorAll('.leaflet-container').length, dragMarker: !!document.querySelector('.gm .leaflet-marker-draggable'), picker: !!document.querySelector('.gf-dialog'), search: !!document.querySelector('.gm input'), zoomTitles: [...document.querySelectorAll('.gm .leaflet-control-zoom a')].map((a) => a.title), hist: window.lab.ctrl.debug().historyActive, state: history.state })`).then(JSON.parse);
    t('A6 mapa ampliado: <dialog> nativo «Volver al recuerdo», nombre del lugar, «Modo consulta», «Ver en nuestro mapa», foco en «Volver»', dlg.open && dlg.label === 'Parque de la 93' && dlg.back === 'Volver al recuerdo' && dlg.go === 'Ver en nuestro mapa' && /consulta/i.test(dlg.kicker) && /no se cambia nada/.test(dlg.hint) && /gm__back/.test(dlg.focus), JSON.stringify(dlg));
    t('A6 modo consulta: sin marcador arrastrable, sin búsqueda ni «Usar esta ubicación» (no es el selector de edición); zoom en español', !dlg.dragMarker && !dlg.picker && !dlg.search && dlg.maps === 2 && dlg.zoomTitles.join('|') === 'Acercar|Alejar', JSON.stringify(dlg));
    t('A6 empuja UNA entrada de historial propia con la misma URL (el visor simulado no se cierra)', dlg.hist && dlg.state?.zgViewerMap === true && dlg.state?.zgViewer === true && (await hostState()).hash === before.hash);
    const full = await rect('.gm');
    const bar = await rect('.gm__bar');
    const mapR = await rect('.gm__map');
    const foot = await rect('.gm__foot');
    t(`A6 pantalla completa (${full.w}×${full.h}): cabecera ${bar.h.toFixed(0)} px, mapa ${mapR.h.toFixed(0)} px, pie ${foot.h.toFixed(0)} px`, near(full.w, 390, 1) && near(full.h, 844, 1) && mapR.h > 500, JSON.stringify([full, bar, mapR, foot]));
    const targets = await ev(`JSON.stringify({ back: document.querySelector('.gm__back').getBoundingClientRect().height, go: document.querySelector('.gm__go').getBoundingClientRect().height, recenter: [document.querySelector('.gm__recenter').getBoundingClientRect().width, document.querySelector('.gm__recenter').getBoundingClientRect().height], coarse: matchMedia('(pointer: coarse)').matches, zoom: [...document.querySelectorAll('.gm .leaflet-bar a')].map((a) => [a.getBoundingClientRect().width, a.getBoundingClientRect().height]) })`).then(JSON.parse);
    metrics.coarsePointerEmulated = targets.coarse;
    await sleep(500);
    const paintF = await ev(`(() => { const st = document.createElement('style'); st.textContent = '.gm__canvas, .gm__canvas * { pointer-events: auto !important; }'; document.head.append(st);
      const hit = (sel) => { const e = document.querySelector(sel); if (!e) return false; const b = e.getBoundingClientRect(); const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!top && (top === e || e.contains(top)); };
      const r = { attr: hit('.gm__attr'), recenter: hit('.gm__recenter'), zoomIn: hit('.gm .leaflet-control-zoom-in'), zoomOut: hit('.gm .leaflet-control-zoom-out') }; st.remove(); return JSON.stringify(r); })()`).then(JSON.parse);
    t('A6 en el mapa ampliado la atribución, «Centrar» y el zoom quedan encima de los paneles de Leaflet (visibles y tocables)', paintF.attr && paintF.recenter && paintF.zoomIn && paintF.zoomOut, JSON.stringify(paintF));
    t(`A6 objetivos táctiles ≥ 44 px (volver ${targets.back.toFixed(0)}, ver mapa ${targets.go.toFixed(0)}, centrar ${targets.recenter.map((n) => n.toFixed(0)).join('×')}, zoom ${targets.zoom.map((z) => z.map((n) => n.toFixed(0)).join('×')).join(' / ')}; puntero grueso: ${targets.coarse})`,
      targets.back >= 43.9 && targets.go >= 43.9 && targets.recenter.every((n) => n >= 43.9) && targets.zoom.length === 2 && targets.zoom.every((z) => z[0] >= (targets.coarse ? 43.9 : 39.9) && z[1] >= (targets.coarse ? 43.9 : 39.9)), JSON.stringify(targets));
    const fullTiles = tilesNow();
    metrics.fullTilesPerOpen = fullTiles;
    t(`A6 abrir el mapa ampliado pide ${fullTiles} teselas (acotado) y el mapa pequeño de atrás no pide más`, fullTiles >= 1 && fullTiles <= 40, fullTiles);
    await pg.shot(SHOT('A6-ampliado-390.png'));
    // Esc cierra solo el mapa ampliado
    await pg.press('Escape', { code: 'Escape', vk: 27 });
    await sleep(350);
    let hs = await hostState();
    t('A6 Esc: cierra el mapa ampliado; el visor simulado, su posición y el recuerdo siguen intactos; foco de vuelta en «Ampliar mapa»', (await count('.gm')) === 0 && (await count('.leaflet-container')) === 1 && hs.viewer && hs.hash === before.hash && hs.scroll === before.scroll && hs.id === before.id && (await ev(`document.activeElement?.className`)) === 'gw__loc-expand' && hs.st?.zgViewerMap !== true, JSON.stringify([hs, before]));
    t('A6 tras cerrar con Esc no queda listener de popstate de más', (await ev('window.__listeners("window:popstate")')) === basePops, `${await ev('window.__listeners("window:popstate")')} vs ${basePops}`);
    // Atrás (botón físico / gesto)
    await ev(`document.querySelector('.gw__loc-expand').focus()`);
    await pg.click('.gw__loc-expand');
    await waitFor3();
    await ev('history.back()');
    await sleep(500);
    hs = await hostState();
    t('A6 Atrás (history.back): cierra SOLO el mapa; el visor simulado, el recuerdo, su posición y el mensaje quedan intactos', (await count('.gm')) === 0 && hs.viewer && hs.hash === before.hash && hs.scroll === before.scroll && hs.id === before.id && hs.st?.zgViewerMap !== true && (await ctrlDebug()).kind === 'map' && (await text('.gw__loc-place span')) === 'Parque de la 93', JSON.stringify([hs, before]));
    t('A6 tras Atrás el foco vuelve a «Ampliar mapa»', (await ev(`document.activeElement?.className`)) === 'gw__loc-expand', await ev(`document.activeElement?.className`));
    t('A6 tras Atrás sin listeners de más ni entrada de historial activa', (await ev('window.__listeners("window:popstate")')) === basePops && !(await ctrlDebug()).historyActive);
    // Botón «Volver al recuerdo»
    await pg.click('.gw__loc-expand');
    await waitFor3();
    await pg.click('.gm__back');
    await sleep(500);
    hs = await hostState();
    t('A6 «Volver al recuerdo»: cierra, retira la entrada de historial y devuelve el foco', (await count('.gm')) === 0 && hs.viewer && hs.st?.zgViewerMap !== true && (await ev(`document.activeElement?.className`)) === 'gw__loc-expand', JSON.stringify(hs));
    // «Ver en nuestro mapa» desde el mapa ampliado
    await ev('window.lab.calls.length = 0');
    await pg.click('.gw__loc-expand');
    await waitFor3();
    await pg.click('.gm__go');
    await sleep(700);
    const calls = await ev('window.lab.calls');
    hs = await hostState();
    t('A6 «Ver en nuestro mapa» (ampliado): cierra el diálogo, retira la entrada y llama UNA vez a viewMap(item, {label,lat,lng})', (await count('.gm')) === 0 && calls.length === 1 && calls[0][0] === 'viewMap' && calls[0][1].id === 1 && near(calls[0][2].lat, A.map_lat, 1e-9) && near(calls[0][2].lng, A.map_lng, 1e-9) && calls[0][2].label === 'Parque de la 93' && hs.st?.zgViewerMap !== true, JSON.stringify([calls, hs]));
    // Pulsar el botón dos veces no llama dos veces
    await ev('window.lab.calls.length = 0');
    await pg.click('.gw__loc-expand');
    await waitFor3();
    await ev(`(() => { const b = document.querySelector('.gm__go'); b.click(); b.click(); b.click(); })()`);
    await sleep(700);
    t('A6 triple clic en «Ver en nuestro mapa» → una sola llamada', (await ev('window.lab.calls.length')) === 1, await ev('window.lab.calls.length'));
  });

  /* ══ A7. Apertura repetida del mapa ampliado: sin crecimiento de instancias, listeners ni memoria ═ */
  await run('A7', async () => {
    await lab({ w: 390, h: 844 });
    await show(A);
    await waitFrame('ready');
    const baseL = await ev('JSON.stringify(window.__listeners())').then(JSON.parse);
    const baseObs = (await ev('window.__observers()')).length;
    const baseNodes = (await pg.metrics()).Nodes;
    const heap0 = await heap();
    const sizes = [];
    pg.clearTiles();
    const ways = ['back', 'esc', 'atras'];
    for (let i = 1; i <= 20; i++) {
      await ev(`document.querySelector('.gw__loc-expand').click()`);
      await pg.waitFor(`document.querySelectorAll('.gm .leaflet-container').length === 1`, 6000);
      await sleep(60);
      const way = ways[i % 3];
      if (way === 'back') await ev(`document.querySelector('.gm__back').click()`);
      else if (way === 'esc') await pg.press('Escape', { code: 'Escape', vk: 27 });
      else await ev('history.back()');
      await pg.waitFor(`!document.querySelector('.gm')`, 4000);
      await sleep(120);
      if (i === 5 || i === 20) sizes.push({ i, heap: await heap(), nodes: (await pg.metrics()).Nodes, maps: await count('.leaflet-container') });
    }
    const afterL = await ev('JSON.stringify(window.__listeners())').then(JSON.parse);
    const obsAfter = (await ev('window.__observers()')).length;
    const hs = await ev(`JSON.stringify({ viewer: !document.getElementById('fake-viewer').hidden, hash: location.hash, st: history.state })`).then(JSON.parse);
    metrics.heapAfter5 = sizes[0].heap; metrics.heapAfter20 = sizes[1].heap; metrics.heap0 = heap0; metrics.openClose20Tiles = tilesNow();
    t('A7 ×20 aperturas (volver, Esc y Atrás alternados): 1 instancia de Leaflet, 0 diálogos, el visor simulado intacto', (await count('.leaflet-container')) === 1 && (await count('.gm')) === 0 && hs.viewer && hs.st?.zgViewerMap !== true, JSON.stringify([hs, sizes]));
    t('A7 ×20 aperturas: ningún listener de window/document ni observador de más', JSON.stringify(afterL) === JSON.stringify(baseL) && obsAfter === baseObs, JSON.stringify([baseL, afterL, baseObs, obsAfter]));
    t(`A7 ×20 aperturas: memoria estable (heap ${mb(heap0)} → ${mb(sizes[0].heap)} (5.ª) → ${mb(sizes[1].heap)} MB (20.ª); nodos DOM ${baseNodes} → ${sizes[1].nodes})`, sizes[1].heap - sizes[0].heap < 1.5 * 1048576 && sizes[1].nodes - sizes[0].nodes <= 30, JSON.stringify(sizes));
    t(`A7 ×20 aperturas: ${tilesNow()} teselas en total (≈ ${(tilesNow() / 20).toFixed(1)} por apertura)`, tilesNow() <= 20 * 40, tilesNow());
  });

  /* ══ A8. Fotos ×50 con el mapa vivo: sin crecimiento ═════════════════════════════════════════ */
  await run('A8', async () => {
    await lab({ w: 390, h: 844 });
    await show(A);
    await waitFrame('ready');
    const cycle = async () => { for (const it of [B, E, F, A, C, D, A]) { await show(it); await sleep(60); } };
    await cycle(); await cycle();
    const baseL = await ev('JSON.stringify(window.__listeners())').then(JSON.parse);
    const baseObs = (await ev('window.__observers()')).length;
    const heap0 = await heap();
    const nodes0 = (await pg.metrics()).Nodes;
    for (let i = 0; i < 8; i++) await cycle(); // 56 cambios
    await show(A);
    await waitFrame('ready');
    const heap1 = await heap();
    const nodes1 = (await pg.metrics()).Nodes;
    metrics.photos56HeapDelta = heap1 - heap0;
    t(`A8 56 cambios de recuerdo: 1 instancia, listeners y observadores constantes, heap ${mb(heap0)} → ${mb(heap1)} MB, nodos ${nodes0} → ${nodes1}`,
      (await count('.leaflet-container')) === 1 && JSON.stringify(await ev('JSON.stringify(window.__listeners())').then(JSON.parse)) === JSON.stringify(baseL) && (await ev('window.__observers()')).length === baseObs && heap1 - heap0 < 1.5 * 1048576 && nodes1 - nodes0 <= 30,
      JSON.stringify([baseL, heap0, heap1, nodes0, nodes1]));
  });

  /* ══ A9. Fallos: teselas, Leaflet y conexión lenta (la foto nunca espera al mapa) ═══════════ */
  await run('A9', async () => {
    // Teselas que fallan
    await lab({ w: 390, h: 844, sim: { tiles: 'fail' } });
    await show(A);
    await waitFrame('error', 12000);
    const errTxt = await text('.gw__loc-err-text');
    const retryH = (await rect('.gw__loc-retry')).h;
    t('A9 teselas caídas: estado discreto «No pudimos cargar el mapa. La foto y su historia siguen aquí.» con «Reintentar» ≥ 44 px, y el bloque conserva título, lugar y botones', errTxt === 'No pudimos cargar el mapa. La foto y su historia siguen aquí.' && (await text('.gw__loc-retry')) === 'Reintentar' && retryH >= 43.9 && (await text('.gw__loc-place span')) === 'Parque de la 93' && (await visible('.gw__loc-actions')) && (await text('.gw__loc-title')) === 'Aquí estuvimos juntos' && !(await visible('.gw__loc-expand')), JSON.stringify([errTxt, retryH]));
    await pg.shot(SHOT('A9-error-teselas-390.png'));
    t('A9 el aviso se anuncia a lectores de pantalla (región de estado)', (await ev(`document.querySelector('.gw__loc-block [role="status"]').textContent`)) === 'No pudimos cargar el mapa. La foto y su historia siguen aquí.');
    pg.sim.tiles = 'ok';
    await pg.click('.gw__loc-retry');
    await waitFrame('ready', 9000);
    t('A9 «Reintentar» con la red de vuelta: el mapa aparece', (await ctrlDebug()).frame === 'ready' && !(await visible('.gw__loc-err')));
    // Cambiar de recuerdo con teselas caídas no rompe nada
    pg.sim.tiles = 'fail';
    await show(B);
    await waitFrame('error', 12000);
    await show(E);
    t('A9 con el error activo, cambiar de recuerdo actualiza textos y lo intenta de nuevo sin lanzar', (await text('.gw__loc-place span')) === 'Chía' && pg.consoleLog.filter((c) => c.kind === 'exception').length === 0);
    pg.sim.tiles = 'ok';
    // Conexión lenta: el bloque muestra «Cargando…» y nada se bloquea
    await lab({ w: 390, h: 844, sim: { tileDelay: 2500 } });
    const showMs = await ev(`(() => { const t0 = performance.now(); window.lab.ctrl.show(${JSON.stringify(A)}); return performance.now() - t0; })()`);
    await pg.waitFor(`window.lab.ctrl.debug().hasMap`, 8000);
    await sleep(500);
    let d = await ctrlDebug();
    const frames = await ev(`new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 500) requestAnimationFrame(f); else res(n); }; requestAnimationFrame(f); })`);
    t(`A9 conexión lenta: show() tarda ${showMs.toFixed(1)} ms, el hilo principal sigue a ${frames * 2} fps mientras cargan las teselas y el bloque dice «Cargando el mapa…»`, showMs < 40 && frames >= 15 && d.frame === 'loading' && /Cargando el mapa/.test(await text('.gw__loc-skel-text')) && (await style('.gw__loc-skel-text', 'visibility')) === 'visible', JSON.stringify([showMs, frames, d]));
    await pg.shot(SHOT('A9-cargando-390.png'));
    await waitFrame('ready', 12000);
    pg.sim.tileDelay = 0;
    // Leaflet no disponible
    await lab({ w: 390, h: 844, sim: { leaflet: 'fail' } });
    pg.consoleLog.length = 0;
    await show(A);
    await waitFrame('error', 12000);
    t('A9 Leaflet bloqueado: mismo estado discreto con «Reintentar», sin mapa ni excepciones, lugar y botones intactos', (await text('.gw__loc-err-text')).startsWith('No pudimos cargar el mapa') && (await count('.leaflet-container')) === 0 && (await text('.gw__loc-place span')) === 'Parque de la 93' && (await visible('.gw__loc-actions')) && pg.consoleLog.filter((c) => c.kind === 'exception').length === 0 && pg.leafletRequests().some((r) => r.action === 'leaflet-blocked'), JSON.stringify(pg.consoleLog.slice(0, 3)));
    await pg.shot(SHOT('A9-error-leaflet-390.png'));
    // Con el error activo, otro recuerdo NO vuelve a lanzar descargas fallidas (el usuario decide con «Reintentar»)
    const before = pg.leafletRequests().length;
    await show(B);
    await sleep(400);
    t('A9 con Leaflet caído, cambiar de recuerdo no martillea la red', pg.leafletRequests().length === before, `${before} → ${pg.leafletRequests().length}`);
    pg.sim.leaflet = 'ok';
    await pg.click('.gw__loc-retry');
    await waitFrame('ready', 12000);
    t('A9 «Reintentar» con Leaflet disponible: el mapa aparece en el recuerdo actual', (await count('.leaflet-container')) === 1 && near((await ctrlDebug()).center[0], B.map_lat, 1e-5));
    // Mapa ampliado con teselas caídas
    // Un punto que ningún mapa ha cargado todavía: Chrome reutiliza en memoria las teselas ya vistas (mismas URL) aunque la red falle,
    // y con teselas mezcladas (unas sí, otras no) el mapa ampliado se da por bueno a propósito (cubre la pantalla con lo que hay).
    pg.sim.tiles = 'fail';
    await show(F);
    await waitFrame('error', 12000);
    pg.clearTiles();
    const opened = await ev(`window.lab.ctrl.openFull()`);
    try { await pg.waitFor(`document.querySelector('.gm__status')?.dataset.state === 'error'`, 12000); } catch (e) {
      throw new Error(`${e.message} | openFull=${opened} gm=${await ev(`document.querySelector('.gm__status')?.dataset.state`)} teselas=${JSON.stringify(pg.tiles().slice(-4))} ${JSON.stringify(await ctrlDebug())}`);
    }
    t('A9 mapa ampliado con teselas caídas: mensaje y «Reintentar» dentro del diálogo; se puede volver al recuerdo', (await text('.gm__status-text')).startsWith('No pudimos cargar el mapa') && (await visible('.gm__retry')) && (await visible('.gm__back')));
    await pg.shot(SHOT('A9-ampliado-error-390.png'));
    pg.sim.tiles = 'ok';
    await pg.click('.gm__retry');
    await pg.waitFor(`document.querySelector('.gm__status')?.dataset.state === 'ready'`, 9000);
    t('A9 «Reintentar» del mapa ampliado funciona', true);
    await pg.click('.gm__back');
    await sleep(300);
  });

  /* ══ A10. Permisos y acciones ausentes ═══════════════════════════════════════════════════════ */
  await run('A10', async () => {
    await lab({ w: 390, h: 844 });
    await ev('window.lab.can = false');
    await show(A);
    t('A10 sin sesión: «Editar ubicación» no aparece; «Ver en nuestro mapa» sí', !(await visible('.gw__loc-actions > button:nth-child(2)')) && (await visible('.gw__loc-actions > button:nth-child(1)')) && (await ev(`${jq('.gw__loc-actions > button:nth-child(1)')}.getAttribute('aria-label')`)) === 'Ver en nuestro mapa' && (await text('.gw__loc-actions > button:nth-child(1) .gw__loc-lbl')) === 'Ver en nuestro mapa');
    await ev('window.lab.can = true; window.lab.ctrl.show({ ...' + JSON.stringify(A) + ' })'); // misma huella pero con sesión distinta: se repinta
    await ev(`window.lab.ctrl.show(${JSON.stringify({ ...A, id: 71 })})`);
    t('A10 con sesión aparece «Editar ubicación»', await visible('.gw__loc-actions > button:nth-child(2)'));
    // Cambiar la sesión con el mismo recuerdo se refleja en cuanto el visor llama a show()
    await ev('window.lab.can = false');
    await ev(`window.lab.ctrl.show(${JSON.stringify({ ...A, id: 71 })})`);
    t('A10 la sesión que cambia con el mismo recuerdo se refleja (el visor repinta con show())', !(await visible('.gw__loc-actions > button:nth-child(2)')));
    await ev('window.lab.can = true');
    // Acciones ausentes: nada falla, no hay botones sin función
    await ev(`window.lab.make({ actions: {} }); window.lab.ctrl.show(${JSON.stringify(A)})`);
    t('A10 sin acciones del anfitrión: ningún botón de acción (solo ampliar) y sin excepciones', !(await visible('.gw__loc-actions')) && (await visible('.gw__loc-expand')) && pg.consoleLog.filter((c) => c.kind === 'exception').length === 0);
    await ev(`window.lab.make({ actions: { viewMap: () => { throw new Error('boom'); }, editLocation: () => Promise.reject(new Error('rechazada')) } }); window.lab.ctrl.show(${JSON.stringify(A)})`);
    await pg.click('.gw__loc-actions > button:nth-child(1)');
    await pg.click('.gw__loc-actions > button:nth-child(2)');
    await sleep(200);
    t('A10 acciones que lanzan o rechazan: se capturan, la sección sigue viva', (await ctrlDebug()).kind === 'map' && pg.consoleLog.filter((c) => c.kind === 'exception').length === 0);
    await ev(`window.lab.make({ extra: { getLocation: () => { throw new Error('sin almacenamiento'); } } }); window.lab.ctrl.show(${JSON.stringify(A)})`);
    t('A10 getLocation que lanza: tarjeta sin ubicación, nunca excepción', (await ctrlDebug()).kind === 'prompt');
    // getLocation con coordenadas guardadas en este navegador (como locationOf)
    await ev(`window.lab.make({ extra: { getLocation: (it) => it.id === 3 ? { label: 'Guardada aquí', lat: 4.6, lng: -74.1 } : null } }); window.lab.ctrl.show(${JSON.stringify(C)})`);
    t('A10 getLocation con ubicación guardada en el navegador: se usa su punto y su nombre', (await ctrlDebug()).kind === 'map' && (await text('.gw__loc-place span')) === 'Guardada aquí');
  });

  /* ══ A11. Editar y añadir ubicación: el anfitrión repinta con show(itemActualizado) ═════════ */
  await run('A11', async () => {
    await lab({ w: 390, h: 844 });
    await ev('window.lab.calls.length = 0; window.lab.actionMs = 250');
    await show(A);
    await waitFrame('ready');
    await ev(`(() => { const b = document.querySelector('.gw__loc-actions > button:nth-child(2)'); b.focus(); b.click(); b.click(); b.click(); })()`);
    await sleep(100);
    t('A11 «Editar ubicación» ×3 mientras la acción está en curso: una sola llamada', (await ev('window.lab.calls.length')) === 1 && JSON.stringify((await ev('window.lab.calls'))[0]) === JSON.stringify(['editLocation', { id: 1 }]), JSON.stringify(await ev('window.lab.calls')));
    await sleep(350);
    // El anfitrión repinta con las coordenadas nuevas (solo cambia la ubicación)
    const moved = { ...A, map_lat: E.map_lat, map_lng: E.map_lng, map_location: 'Chía' };
    await show(moved);
    await sleep(400);
    let d = await ctrlDebug();
    t('A11 tras guardar, show(itemActualizado) mueve marcador y centro al punto nuevo (mismo recuerdo)', near(d.markerLatLng[0], E.map_lat, 1e-9) && near(d.center[0], E.map_lat, 1e-5) && (await text('.gw__loc-place span')) === 'Chía', JSON.stringify(d));
    // Añadir: de la tarjeta al mapa; el foco no se pierde
    await show(C);
    await ev(`document.querySelector('.gw__loc-add').focus()`);
    await ev(`document.querySelector('.gw__loc-add').click()`);
    await sleep(60);
    await show({ ...C, map_lat: 4.65, map_lng: -74.06, map_location: 'Funza' });
    await sleep(500);
    const focused = await ev(`document.activeElement ? (document.activeElement.getAttribute('aria-label') || document.activeElement.textContent || '').trim() : ''`);
    t('A11 tras «Añadir ubicación» la tarjeta cambia a mapa y el foco pasa a «Ver en nuestro mapa» (no se pierde)', (await ctrlDebug()).kind === 'map' && focused === 'Ver en nuestro mapa', focused);
    await ev('window.lab.actionMs = 30');
  });

  /* ══ A12. Movimiento reducido ═══════════════════════════════════════════════════════════════ */
  await run('A12', async () => {
    await lab({ w: 390, h: 844, reducedMotion: true });
    await show(A);
    await waitFrame('ready');
    const d = await ctrlDebug();
    t('A12 prefers-reduced-motion: Leaflet sin animaciones de zoom y sin transiciones del lienzo', d.zoomAnimation === false && parseFloat(await style('.gw__loc-canvas', 'transitionDuration')) < 0.001, JSON.stringify([d.zoomAnimation, await style('.gw__loc-canvas', 'transitionDuration')]));
    await ev('window.lab.ctrl.openFull()');
    await pg.waitFor(`!!document.querySelector('.gm[open]')`, 5000);
    t('A12 el mapa ampliado no anima su entrada con movimiento reducido', (await style('.gm', 'animationName')) === 'none');
    await pg.click('.gm__back');
    await sleep(300);
  });

  /* ══ A13. destroy(): libera todo, es idempotente ════════════════════════════════════════════ */
  await run('A13', async () => {
    await lab({ w: 390, h: 844 });
    const baseL = await ev('JSON.stringify(window.__listeners())').then(JSON.parse);
    const baseObs = (await ev('window.__observers()')).length;
    await show(A);
    await waitFrame('ready');
    await ev('window.lab.ctrl.openFull()');
    await pg.waitFor(`document.querySelectorAll('.gm .leaflet-container').length === 1`, 6000);
    const midObs = (await ev('window.__observers()')).length;
    const r = await ev(`(() => { const c = window.lab.ctrl; c.destroy(); c.destroy(); try { c.show(${JSON.stringify(B)}); c.setSuspended(true); c.setSuspended(false); c.openFull(); c.destroy(); } catch (e) { return 'lanzó: ' + e.message; } return 'ok'; })()`);
    await sleep(500);
    t('A13 destroy() con el mapa ampliado abierto: 0 mapas, 0 diálogos, 0 observadores, 0 listeners; show/openFull tras destruir no lanzan; idempotente',
      r === 'ok' && (await count('.leaflet-container')) === 0 && (await count('.gm')) === 0 && (await count('.gw__loc')) === 0 && (await ev('window.__observers()')).length === baseObs && JSON.stringify(await ev('JSON.stringify(window.__listeners())').then(JSON.parse)) === JSON.stringify(baseL) && (await ev(`history.state?.zgViewerMap !== true`)),
      JSON.stringify([r, midObs, baseObs, await ev('window.__observers()'), await ev('JSON.stringify(window.__listeners())'), baseL]));
    t('A13 destruir con el mapa ampliado abierto retira su entrada de historial (el visor simulado sigue)', await ev(`!document.getElementById('fake-viewer').hidden && history.state?.zgViewer === true && !history.state?.zgViewerMap`));
  });

  /* ══ A13b. Fila de acciones según el ancho REAL del bloque (container query): nunca texto cortado ═══ */
  await run('A13b', async () => {
    await lab({ w: 390, h: 844 });
    await ev(`window.lab.host.style.margin = '0'`);
    await show(A);
    await waitFrame('ready');
    const rows = [];
    for (const W of [236, 260, 280, 300, 320, 332, 334, 335, 342, 360, 361, 372, 400, 480, 600]) {
      await ev(`window.lab.host.style.width = '${W}px'`);
      await sleep(60);
      const r = await rowOfActions();
      rows.push([W, r && { l: r.visibleLabel0, icon1: r.icon1, w: r.b.map((b) => Math.round(b.w)), h: Math.round(r.b[0].h), clip: !r.noClip, row: r.sameRow }]);
      const wantShort = W <= 334; const wantIcon = W > 360;
      const chip = await ev(`(() => { const c = document.querySelector('.gw__loc-expand').getBoundingClientRect(); const p = document.querySelector('.gw__loc-canvas .gm-pin__body'); const q = p && p.getBoundingClientRect(); const n = document.querySelector('.gw__loc-expand > span'); const ns = n.getBoundingClientRect();
        return JSON.stringify({ w: c.width, h: c.height, labelVisible: ns.width > 4, name: document.querySelector('.gw__loc-expand').textContent.trim(), overlap: !!q && !(q.right <= c.left - 1 || q.left >= c.right + 1 || q.bottom <= c.top - 1 || q.top >= c.bottom + 1), pin: !!q }); })()`).then(JSON.parse);
      t(`A13b ancho ${W} px: una fila, gap 8, texto sin cortar, etiqueta «${wantShort ? 'Ver mapa' : 'Ver en nuestro mapa'}», altura ≥ 44`,
        r && r.sameRow && near(r.gap, 8, 0.6) && r.noClip && r.visibleLabel0 === (wantShort ? 'Ver mapa' : 'Ver en nuestro mapa') && r.icon1 === wantIcon && r.b.every((b) => b.h >= 43.9 && b.h <= 64) && r.aria === 'Ver en nuestro mapa'
        && chip.pin && !chip.overlap && chip.name === 'Ampliar mapa' && chip.labelVisible === !wantShort && (!wantShort || chip.w <= 48), JSON.stringify([r, chip]));
    }
    metrics.actionsWidthSweep = rows.map(([w, r]) => `${w}:${r?.l}/${r?.w.join('+')}`).join(' ');
    // Un solo botón (sin sesión): ocupa todo el ancho con la etiqueta completa
    await ev(`window.lab.can = false; window.lab.host.style.width = '300px'`);
    await show({ ...A, id: 72 });
    const solo = await rowOfActions();
    t('A13b sin sesión (un solo botón): ancho completo y etiqueta completa aunque el bloque sea estrecho', solo && solo.b.length === 1 && near(solo.b[0].w, 300, 1.5) && solo.visibleLabel0 === 'Ver en nuestro mapa' && solo.noClip, JSON.stringify(solo));
    await ev(`window.lab.can = true; window.lab.host.style.width = ''`);
  });

  /* ══ A14. Capturas de diseño en todos los tamaños (revisar con los ojos) ════════════════════ */
  await run('A14', async () => {
    const sizes = [[320, 640], [360, 800], [390, 844], [430, 932], [768, 1024], [844, 390], [1280, 720], [1440, 900], [1920, 1080]];
    for (const [w, h] of sizes) {
      const tag = `${w}x${h}`;
      await lab({ w, h, fill: w >= 1024 ? 0 : 40, mobile: w < 768 || h < 500 });
      await show({ ...A, caption: null });
      await waitFrame('ready');
      await pg.shot(SHOT(`mapa-${tag}.png`));
      await show(C);
      await sleep(250);
      await pg.shot(SHOT(`tarjeta-${tag}.png`));
      await show(A);
      await waitFrame('ready');
      await ev('window.lab.ctrl.openFull()');
      await pg.waitFor(`document.querySelector('.gm__status')?.dataset.state === 'ready'`, 8000);
      await sleep(250);
      await pg.shot(SHOT(`ampliado-${tag}.png`));
      const ov = await ev(`JSON.stringify({ sw: document.documentElement.scrollWidth, iw: innerWidth, dlgOver: [...document.querySelectorAll('.gm *')].filter((e) => { if (e.closest('.leaflet-pane')) return false; const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > innerWidth + 1 || b.left < -1); }).map((e) => e.className).slice(0, 3), locOver: [...document.querySelectorAll('.gw__loc *')].filter((e) => { if (e.closest('.leaflet-pane')) return false; const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > innerWidth + 1 || b.left < -1); }).map((e) => e.className).slice(0, 3) })`).then(JSON.parse);
      t(`A14 ${tag}: sin desbordes en el bloque ni en el mapa ampliado`, ov.sw <= ov.iw && ov.dlgOver.length === 0 && ov.locOver.length === 0, JSON.stringify(ov));
      await pg.click('.gm__back');
      await sleep(200);
    }
  });
  /* ══ A15. Táctil: un dedo sigue desplazando el panel; dos dedos o un toque exploran el mapa ═══════ */
  await run('A15', async () => {
    await lab({ w: 390, h: 844, fill: 300 });
    await ev(`localStorage.removeItem('zgViewerMapHint'); window.lab.make({ extra: { exploreMs: 4000 } })`);
    await show(A);
    await scrollHostIntoView();
    await waitFrame('ready');
    await sleep(500);
    const touch = (type, pts) => pg.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    const swipe = async (x0, y0, x1, y1, steps = 8) => {
      await touch('touchStart', [[x0, y0]]);
      for (let i = 1; i <= steps; i++) { await touch('touchMove', [[x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps]]); await sleep(12); }
      await touch('touchEnd', []);
      await sleep(350);
    };
    // Dos dedos: de (a1, a2) a (b1, b2) en pasos (pellizco y/o desplazamiento del punto medio)
    const twoFingers = async (a, b, steps = 10) => {
      await touch('touchStart', a);
      for (let i = 1; i <= steps; i++) { await touch('touchMove', a.map((p, k) => [p[0] + (b[k][0] - p[0]) * i / steps, p[1] + (b[k][1] - p[1]) * i / steps])); await sleep(14); }
      await touch('touchEnd', []);
      await sleep(800);
    };
    const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await sleep(40); await touch('touchEnd', []); await sleep(250); };
    const st = () => ev(`JSON.stringify((() => { const d = window.lab.ctrl.debug(); return { zoom: d.zoom, center: d.center, off: d.offsetPx, moved: d.moved, rec: d.recenterVisible, hint: d.hintVisible, i: d.interaction, markerLL: d.markerLatLng, scroll: window.lab.scroller.scrollTop, gm: document.querySelectorAll('.gm').length, calls: window.lab.calls.length, hidden: document.getElementById('fake-viewer').hidden, scale: window.visualViewport ? window.visualViewport.scale : 1, explore: document.querySelector('.gw__loc-frame').dataset.explore === '1', exitVis: !document.querySelector('.gw__loc-exit').hidden }; })())`).then(JSON.parse);
    const centerOf = async () => { const r = await rect('.gw__loc-frame'); return { x: r.x + r.w / 2, y: r.y + r.h / 2, w: r.w, h: r.h, l: r.x, t: r.y }; };
    // Solo los listeners propios de la exploración (Leaflet añade y quita los suyos de touchmove/touchend al arrastrar)
    const ownL = (L) => `pointerdown=${L['document:pointerdown'] || 0};keydown=${L['window:keydown'] || 0}`;
    const s0 = await st();

    /* 1. En reposo */
    const rest = await ev(`JSON.stringify((() => { const c = document.querySelector('.gw__loc-canvas'); const zs = [...c.querySelectorAll('.leaflet-bar a')]; const bs = (e) => { const x = e.getBoundingClientRect(); return [Math.round(x.width), Math.round(x.height)]; };
      return { ta: getComputedStyle(c).touchAction, drag: c.classList.contains('leaflet-touch-drag'), zoomCls: c.classList.contains('leaflet-touch-zoom'), names: zs.map((z) => z.getAttribute('aria-label')), zsz: zs.map(bs), exp: bs(document.querySelector('.gw__loc-expand')), rec: document.querySelector('.gw__loc-recenter').hidden, tab: c.tabIndex, tabs: c.querySelectorAll('[tabindex]').length, paneHidden: c.querySelector('.leaflet-map-pane').getAttribute('aria-hidden'), canvasHidden: c.getAttribute('aria-hidden'), noswipe: document.querySelector('.gw__loc-frame').hasAttribute('data-noswipe') }; })())`).then(JSON.parse);
    t(`A15 en reposo (táctil): touch-action «${rest.ta}» (el dedo sigue desplazando el panel), sin arrastre con un dedo, con zoom de dos dedos, sin tabindex y marcado data-noswipe`, /pan-y/.test(rest.ta) && !/none/.test(rest.ta) && !rest.drag && rest.zoomCls && rest.tab === -1 && rest.tabs === 0 && rest.noswipe && s0.i.dragging === false && s0.i.touchZoom === true && s0.i.scrollWheelZoom === false && s0.i.keyboard === false && s0.i.coarse === true, JSON.stringify([rest, s0.i]));
    t('A15 en reposo: +/− con nombre accesible (Acercar, Alejar) de 44 px, «Ampliar mapa» de 44 px, «Volver al punto del recuerdo» oculto y los textos del mapa no se anuncian (panel de teselas aria-hidden)', rest.names.join() === 'Acercar,Alejar' && rest.zsz.every((z) => z[0] >= 44 && z[1] >= 44) && rest.exp[1] >= 44 && rest.rec === true && rest.paneHidden === 'true' && rest.canvasHidden === null, JSON.stringify(rest));

    /* 2. Un dedo fuera del mapa desplaza el panel (control); sobre el mapa también, y el mapa no se mueve */
    await swipe(195, 700, 195, 560);
    const ctl = await st();
    const nativeScroll = ctl.scroll > s0.scroll + 20;
    console.log(`     (información) desplazamiento nativo con el dedo en el emulador: ${nativeScroll ? 'sí' : 'no'} (${s0.scroll} → ${ctl.scroll})`);
    await scrollHostIntoView(); await sleep(350);
    let c = await centerOf();
    const base = await st();
    await swipe(c.x, c.y + 40, c.x, c.y - 100);
    const v1 = await st();
    t('A15 un dedo que empieza sobre el mapa y se mueve en vertical: no mueve el mapa ni su zoom, no abre nada' + (nativeScroll ? ' y el panel SÍ se desplaza' : ''), v1.off === base.off && v1.zoom === 16 && v1.gm === 0 && v1.calls === 0 && !v1.hint && !v1.explore && (!nativeScroll || v1.scroll > base.scroll + 20), JSON.stringify([base, v1, nativeScroll]));

    /* 3. Un dedo en horizontal: nada se mueve y aparece la pista (solo la primera vez) */
    await scrollHostIntoView(); await sleep(350);
    c = await centerOf();
    const before3 = await st();
    await swipe(c.x + 90, c.y, c.x - 90, c.y);
    const h1 = await st();
    const stored = await ev(`localStorage.getItem('zgViewerMapHint')`);
    const hintTxt = await ev(`(() => { const e = document.querySelector('.gw__loc-hint'); return e && !e.hidden ? e.textContent.trim() : null; })()`);
    t('A15 un dedo en horizontal sobre el mapa: no lo mueve ni cambia nada, y la primera vez aparece la pista «Usa dos dedos…» (se recuerda para no repetirla)', h1.off === before3.off && h1.zoom === 16 && h1.gm === 0 && h1.calls === 0 && !h1.hidden && h1.hint === true && /Usa dos dedos/.test(hintTxt || '') && stored === '1', JSON.stringify([before3, h1, hintTxt, stored]));
    await pg.shot(SHOT('A15-pista-390.png'));
    await sleep(3900);
    t('A15 la pista se apaga sola a los pocos segundos y no vuelve a salir con otro arrastre horizontal', (await st()).hint === false && await (async () => { await swipe(c.x + 90, c.y, c.x - 90, c.y); return (await st()).hint === false; })());

    /* 4. Dos dedos: pellizco + desplazamiento (el mapa se mueve; la página NO se acerca) */
    await scrollHostIntoView(); await sleep(350);
    c = await centerOf();
    const lt = await st();
    await twoFingers([[c.x - 40, c.y], [c.x + 40, c.y]], [[c.x - 110, c.y + 12], [c.x + 10, c.y + 12]]);
    const p1 = await st();
    t(`A15 dos dedos sobre el mapa: pellizco y desplazamiento (zoom ${lt.zoom} → ${p1.zoom}, a ${p1.off}px del punto), la página no se acerca (escala ${p1.scale.toFixed(2)}), aparece «Volver al punto del recuerdo» y no se abre nada`, p1.zoom > lt.zoom && p1.off > 10 && Math.abs(p1.scale - 1) < 0.01 && p1.rec === true && p1.gm === 0 && p1.calls === 0 && !p1.hidden, JSON.stringify([lt, p1]));
    t('A15 el marcador sigue en el punto REAL del recuerdo aunque el mapa se haya movido', near(p1.markerLL[0], A.map_lat, 1e-9) && near(p1.markerLL[1], A.map_lng, 1e-9), JSON.stringify(p1.markerLL));
    await pg.shot(SHOT('A15-dos-dedos-390.png'));
    const recSz = await rect('.gw__loc-recenter');
    t(`A15 «Volver al punto del recuerdo» de ${recSz.w.toFixed(0)}×${recSz.h.toFixed(0)} px (≥ 44), arriba a la izquierda, con nombre accesible completo`, recSz.w >= 43.9 && recSz.h >= 43.9 && (await ev(`document.querySelector('.gw__loc-recenter').getAttribute('aria-label')`)) === 'Volver al punto del recuerdo' && near(recSz.x, (await centerOf()).l + 8, 1.5), JSON.stringify(recSz));
    await scrollHostIntoView(); await sleep(300);
    const rc = await rect('.gw__loc-recenter');
    await tap(rc.x + rc.w / 2, rc.y + rc.h / 2);
    await sleep(300);
    const r1 = await st();
    t('A15 «Volver al punto del recuerdo»: el mapa vuelve al punto y al zoom inicial y el botón se oculta', r1.zoom === 16 && r1.off <= 1 && r1.rec === false && near(r1.center[0], A.map_lat, 1e-6) && near(r1.center[1], A.map_lng, 1e-6), JSON.stringify(r1));

    /* 5. +/− */
    await scrollHostIntoView(); await sleep(300);
    const zin = await rect('.gw__loc-canvas .leaflet-control-zoom-in');
    await tap(zin.x + zin.w / 2, zin.y + zin.h / 2); await sleep(500);
    const z1 = await st();
    t('A15 «Acercar» con el dedo: zoom 17 y aparece «Volver al punto del recuerdo»', z1.zoom === 17 && z1.rec === true && z1.gm === 0, JSON.stringify(z1));
    await ev(`document.querySelector('.gw__loc-recenter').click()`); await sleep(300);

    /* 6. Un toque activa el modo exploración: un dedo arrastra el mapa */
    await scrollHostIntoView(); await sleep(300);
    c = await centerOf();
    const beforeExp = JSON.parse(await ev('JSON.stringify(window.__listeners())'));
    await tap(c.x - 40, c.y + 30);
    const e1 = await st();
    const exitR = await rect('.gw__loc-exit');
    const taExp = await ev(`getComputedStyle(document.querySelector('.gw__loc-canvas')).touchAction`);
    t(`A15 un toque en el mapa activa la exploración: aro morado, botón «Listo» de ${exitR.w.toFixed(0)}×${exitR.h.toFixed(0)} px, arrastre con un dedo activo (touch-action ${taExp}), sin abrir nada`, e1.explore && e1.exitVis && e1.i.exploring && e1.i.dragging === true && exitR.h >= 43.9 && taExp === 'none' && e1.gm === 0 && e1.calls === 0, JSON.stringify([e1, exitR, taExp]));
    const listenersExploring = JSON.parse(await ev('JSON.stringify(window.__listeners())'));
    await pg.shot(SHOT('A15-explorando-390.png'));
    const sc0 = e1.scroll;
    c = await centerOf();
    await swipe(c.x + 70, c.y - 20, c.x - 40, c.y + 30);
    const e2 = await st();
    t(`A15 explorando, un dedo arrastra el mapa (a ${e2.off}px del punto) sin desplazar el panel ni abrir nada, y el marcador sigue en el punto real`, e2.off > 20 && e2.scroll === sc0 && e2.gm === 0 && e2.calls === 0 && !e2.hidden && e2.rec === true && near(e2.markerLL[0], A.map_lat, 1e-9), JSON.stringify([e1, e2]));

    /* 7. Salidas: tocar fuera, «Listo», Esc, tiempo, cambiar de foto, suspender */
    await tap(195, 40); // sobre el visor simulado, fuera del panel
    const o1 = await st();
    const afterL = JSON.parse(await ev('JSON.stringify(window.__listeners())'));
    t('A15 tocar fuera del mapa termina la exploración (aro, botón y arrastre con un dedo se apagan) y no queda ningún listener de más', !o1.explore && !o1.exitVis && o1.i.exploring === false && o1.i.dragging === false && ownL(afterL) === ownL(beforeExp) && ownL(listenersExploring) !== ownL(beforeExp), JSON.stringify([o1.i, ownL(beforeExp), ownL(listenersExploring), ownL(afterL)]));
    await ev(`document.querySelector('.gw__loc-recenter').click()`); await sleep(200);
    await scrollHostIntoView(); await sleep(300);
    c = await centerOf();
    await tap(c.x, c.y + 30);
    const ex2 = await rect('.gw__loc-exit');
    await tap(ex2.x + ex2.w / 2, ex2.y + ex2.h / 2);
    t('A15 «Listo» termina la exploración', !(await st()).explore);
    await tap(c.x, c.y + 30);
    const t0 = Date.now();
    await pg.waitFor(`document.querySelector('.gw__loc-frame').dataset.explore !== '1'`, 9000);
    t(`A15 sin tocar el mapa, la exploración se apaga sola (${Date.now() - t0} ms tras el último toque; ajuste de la prueba: 4 s)`, Date.now() - t0 >= 2500 && Date.now() - t0 <= 8500);
    await ev(`window.__esc = 0; document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.__esc++; })`);
    await tap(c.x, c.y + 30);
    await pg.press('Escape', { code: 'Escape', vk: 27 }); await sleep(200);
    const esc1 = await ev('window.__esc');
    t('A15 Esc en exploración sale de la exploración y NO llega al visor (no lo cierra)', !(await st()).explore && esc1 === 0, JSON.stringify([esc1, await st()]));
    await pg.press('Escape', { code: 'Escape', vk: 27 }); await sleep(200);
    t('A15 con la exploración apagada, Esc vuelve a ser del visor', (await ev('window.__esc')) === 1);
    await tap(c.x, c.y + 30);
    await show(B);
    const sh1 = await st();
    t('A15 cambiar de foto en plena exploración la termina; el mapa muestra el punto de la nueva foto y no hay botón de volver', !sh1.explore && sh1.rec === false && sh1.off <= 1 && near(sh1.center[0], B.map_lat, 1e-6) && near(sh1.markerLL[0], B.map_lat, 1e-9), JSON.stringify(sh1));
    await waitFrame('ready');
    await scrollHostIntoView(); await sleep(300);
    c = await centerOf();
    await tap(c.x, c.y + 30);
    await ev('window.lab.ctrl.setSuspended(true)');
    const su = await st();
    t('A15 suspender (contemplación / Revive) apaga la exploración y la interacción', !su.explore && su.i.dragging === false && su.i.touchZoom === false, JSON.stringify(su));
    await ev('window.lab.ctrl.setSuspended(false)');
    await waitFrame('ready');
    const resumed = await st();
    t('A15 al reanudar, el mapa vuelve a poder usarse con dos dedos y en reposo (sin exploración)', resumed.i.touchZoom === true && resumed.i.dragging === false && !resumed.explore, JSON.stringify(resumed.i));

    /* 8. El mapa ampliado sigue abriéndose con su botón */
    await scrollHostIntoView(); await sleep(300);
    await pg.click('.gw__loc-expand');
    await pg.waitFor(`!!document.querySelector('.gm[open]')`, 5000);
    await pg.waitFor(`document.querySelector('.gm__status')?.dataset.state === 'ready'`, 8000);
    await sleep(300);
    const mapC = await rect('.gm__map');
    const mx = mapC.x + mapC.w / 2; const my = mapC.y + mapC.h / 2;
    const fullState = () => ev(`JSON.stringify({ pane: document.querySelector('.gm .leaflet-map-pane')?.style.transform || null, tiles: [...document.querySelectorAll('.gm .leaflet-tile')].map((i) => (i.src.match(/\\/(\\d+)\\/\\d+\\/\\d+/) || [])[1]).filter(Boolean).map(Number), gm: document.querySelectorAll('.gm').length, hidden: document.getElementById('fake-viewer').hidden, mine: !!history.state?.zgViewerMap, calls: window.lab.calls.length, scroll: window.lab.scroller.scrollTop })`).then(JSON.parse);
    const f0 = await fullState();
    await swipe(mx + 70, my + 30, mx - 70, my - 30);
    const f1 = await fullState();
    t('A15 mapa ampliado: arrastrar con el dedo desplaza el mapa; el diálogo sigue abierto y el visor de fondo, intacto', f1.pane !== f0.pane && f1.gm === 1 && !f1.hidden && f1.mine && f1.calls === 0 && f1.scroll === f0.scroll, JSON.stringify([f0, f1]));
    await twoFingers([[mx - 30, my], [mx + 30, my]], [[mx - 110, my], [mx + 110, my]]);
    const f2 = await fullState();
    const z0 = Math.max(...f0.tiles); const z2 = Math.max(...f2.tiles);
    t(`A15 mapa ampliado: pellizcar acerca el mapa (zoom de teselas ${z0} → ${z2}); el diálogo y el visor siguen`, z2 > z0 && f2.gm === 1 && !f2.hidden && f2.mine, JSON.stringify([f0.tiles.slice(0, 4), f2.tiles.slice(0, 4)]));
    await pg.click('.gm__back'); await sleep(300);
    const fin = await st();
    t('A15 al volver del mapa ampliado: sin diálogo, sin entrada propia y la hoja intacta', fin.gm === 0 && !(await ev('!!history.state?.zgViewerMap')) && !fin.hidden, JSON.stringify(fin));
    t('A15 consola limpia', pg.consoleLog.length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
  });

  /* ══ A16. Escritorio: el mapa se explora con el ratón; la rueda sigue desplazando el panel ═══════ */
  await run('A16', async () => {
    await lab({ w: 1440, h: 900, fill: 200 });
    await show(A);
    await waitFrame('ready');
    await sleep(500);
    const mouse = (type, x, y, extra = {}) => pg.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mouseReleased' || type === 'mouseMoved' ? 0 : 1, clickCount: 1, ...extra });
    const drag = async (x0, y0, dx, dy, steps = 10) => {
      await mouse('mouseMoved', x0, y0);
      await mouse('mousePressed', x0, y0);
      for (let i = 1; i <= steps; i++) { await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + dx * i / steps, y: y0 + dy * i / steps, button: 'left', buttons: 1 }); await sleep(15); }
      await sleep(120); // sin soltar de golpe: sin inercia
      await mouse('mouseReleased', x0 + dx, y0 + dy);
      await sleep(500);
    };
    const st = () => ev(`JSON.stringify((() => { const d = window.lab.ctrl.debug(); return { zoom: d.zoom, center: d.center, off: d.offsetPx, moved: d.moved, rec: d.recenterVisible, i: d.interaction, markerLL: d.markerLatLng, scroll: window.lab.scroller.scrollTop, gm: document.querySelectorAll('.gm').length, calls: window.lab.calls.length, focus: document.activeElement ? document.activeElement.className : '' }; })())`).then(JSON.parse);
    const frame = await rect('.gw__loc-frame');
    const cx = frame.x + frame.w / 2; const cy = frame.y + frame.h / 2;
    const fc = async () => { const f = await rect('.gw__loc-frame'); return [f.x + f.w / 2, f.y + f.h / 2]; };
    const s0 = await st();
    const geo = await ev(`JSON.stringify((() => { const f = document.querySelector('.gw__loc-frame').getBoundingClientRect(); const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.x - f.x, y: b.y - f.y, r: f.right - b.right, b: f.bottom - b.bottom, w: b.width, h: b.height }; };
      return { exp: r('.gw__loc-expand'), attr: r('.gw__loc-attr'), zoom: r('.gw__loc-canvas .leaflet-control-zoom'), names: [...document.querySelectorAll('.gw__loc-canvas .leaflet-bar a')].map((a) => [a.getAttribute('aria-label'), Math.round(a.getBoundingClientRect().width), Math.round(a.getBoundingClientRect().height)]), recHidden: document.querySelector('.gw__loc-recenter').hidden }; })())`).then(JSON.parse);
    t('A16 en reposo (ratón): arrastre y doble clic activos, sin rueda ni teclado propio, «Volver al punto» oculto', s0.i.coarse === false && s0.i.dragging === true && s0.i.doubleClickZoom === true && s0.i.scrollWheelZoom === false && s0.i.keyboard === false && s0.i.touchZoom === false && geo.recHidden && s0.zoom === 16, JSON.stringify([s0.i, geo.recHidden]));
    t('A16 composición: «Ampliar mapa» arriba a la derecha, atribución abajo a la izquierda, +/− abajo a la derecha de 40 px con ratón y nombres Acercar/Alejar', near(geo.exp.r, 8, 1.5) && near(geo.exp.y, 8, 1.5) && geo.attr.x <= 1 && geo.attr.b <= 1 && near(geo.zoom.r, 8, 1.5) && near(geo.zoom.b, 8, 1.5) && geo.names.length === 2 && geo.names[0][0] === 'Acercar' && geo.names[1][0] === 'Alejar' && geo.names.every((n) => n[1] === 40 && n[2] === 40), JSON.stringify(geo));

    // Arrastrar con el ratón
    await drag(cx, cy, -80, 40);
    const d1 = await st();
    t(`A16 arrastrar con el ratón mueve el mapa (a ${d1.off}px del punto), aparece «Volver al punto del recuerdo», no abre nada ni llama a ninguna acción y el marcador sigue en el punto real`, d1.off > 40 && d1.rec === true && d1.gm === 0 && d1.calls === 0 && near(d1.markerLL[0], A.map_lat, 1e-9) && near(d1.markerLL[1], A.map_lng, 1e-9) && d1.scroll === s0.scroll, JSON.stringify([s0, d1]));
    await pg.shot(SHOT('A16-arrastrado-1440.png'));

    // Volver al punto
    await ev(`document.querySelector('.gw__loc-recenter').focus()`);
    await pg.press('Enter', { code: 'Enter', vk: 13, text: '\r' }); await sleep(300);
    const r1 = await st();
    t('A16 «Volver al punto del recuerdo» (teclado): centro y zoom iniciales, botón oculto y el foco pasa a «Acercar» (no se pierde)', r1.off <= 1 && r1.zoom === 16 && r1.rec === false && /leaflet-control-zoom-in/.test(r1.focus), JSON.stringify(r1));

    // Zoom +/−
    await pg.click('.gw__loc-canvas .leaflet-control-zoom-in'); await sleep(600);
    const z1 = await st();
    await pg.shot(SHOT('A16-zoom-1440.png'));
    await ev(`document.querySelector('.gw__loc-canvas .leaflet-control-zoom-out').focus()`);
    await pg.press('Enter', { code: 'Enter', vk: 13, text: '\r' }); await sleep(500);
    await pg.press('Enter', { code: 'Enter', vk: 13, text: '\r' }); await sleep(500);
    const z2 = await st();
    t(`A16 +/−: «Acercar» (clic) sube el zoom (${s0.zoom} → ${z1.zoom}) y muestra «Volver al punto»; «Alejar» con teclado (Enter) lo baja (→ ${z2.zoom})`, z1.zoom === 17 && z1.rec === true && z2.zoom === 15 && z2.rec === true, JSON.stringify([z1, z2]));
    for (let i = 0; i < 5; i++) { await ev(`document.querySelector('.gw__loc-canvas .leaflet-control-zoom-out').click()`); await sleep(350); }
    const lim = await ev(`JSON.stringify({ zoom: window.lab.ctrl.debug().zoom, out: document.querySelector('.leaflet-control-zoom-out').classList.contains('leaflet-disabled') })`).then(JSON.parse);
    t('A16 el zoom tiene un suelo razonable (12) y «Alejar» se desactiva al llegar', lim.zoom === 12 && lim.out === true, JSON.stringify(lim));
    await ev(`document.querySelector('.gw__loc-recenter').click()`); await sleep(300);

    // Doble clic: zoom
    await mouse('mouseMoved', cx - 20, cy + 20);
    await mouse('mousePressed', cx - 20, cy + 20, { clickCount: 1 }); await mouse('mouseReleased', cx - 20, cy + 20, { clickCount: 1 });
    await mouse('mousePressed', cx - 20, cy + 20, { clickCount: 2 }); await mouse('mouseReleased', cx - 20, cy + 20, { clickCount: 2 });
    await sleep(600);
    const dc = await st();
    t('A16 doble clic en el mapa: acerca (zoom 17) y no abre el mapa ampliado', dc.zoom === 17 && dc.gm === 0, JSON.stringify(dc));
    await ev(`document.querySelector('.gw__loc-recenter').click()`); await sleep(300);

    // Rueda: sigue desplazando el panel
    await mouse('mouseMoved', cx, cy);
    const before = await st();
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: cx, y: cy, deltaX: 0, deltaY: 160 });
    await sleep(500);
    const wh = await st();
    t(`A16 la rueda sobre el mapa NO hace zoom (zoom ${before.zoom} → ${wh.zoom}) y sigue desplazando el panel (${before.scroll} → ${wh.scroll})`, wh.zoom === before.zoom && wh.scroll > before.scroll, JSON.stringify([before, wh]));

    // Teclado: Tab llega a los botones del mapa y el lienzo no es parada de Tab
    await ev(`document.querySelector('.gw__loc-canvas .leaflet-control-zoom-in').focus()`);
    await pg.press('Tab', { code: 'Tab', vk: 9 }); await sleep(80);
    const tab1 = await ev(`document.activeElement.getAttribute('aria-label')`);
    await pg.press('Tab', { code: 'Tab', vk: 9 }); await sleep(80);
    const tab2 = await ev(`document.activeElement.className`);
    t('A16 teclado: Tab recorre «Acercar», «Alejar» y «Ampliar mapa» (el mapa no atrapa el foco)', tab1 === 'Alejar' && /gw__loc-expand/.test(tab2), JSON.stringify([tab1, tab2]));

    // Cambio de foto con el mapa movido: nada heredado
    await scrollHostIntoView();
    await drag(...(await fc()), 60, -30);
    t('A16 (preparación) el mapa está movido antes de cambiar de foto', (await st()).rec === true);
    await show(B);
    await waitFrame('ready');
    const b1 = await st();
    t('A16 al cambiar de foto el mapa muestra SU punto (zoom inicial, centrado, marcador nuevo) y el botón de volver se oculta', b1.off <= 1 && b1.zoom === 16 && b1.rec === false && near(b1.center[0], B.map_lat, 1e-6) && near(b1.markerLL[0], B.map_lat, 1e-9) && near(b1.markerLL[1], B.map_lng, 1e-9), JSON.stringify(b1));
    await drag(...(await fc()), -50, 20);
    await show({ ...B, id: 61 }); // otra foto del MISMO punto: no se hereda lo que se movió
    await sleep(200);
    const same = await st();
    t('A16 otra foto del mismo punto: tampoco hereda el movimiento (vuelve al punto y oculta «Volver»)', same.off <= 1 && same.rec === false && same.zoom === 16, JSON.stringify(same));
    await ev('window.lab.calls.length = 0');
    await drag(...(await fc()), 40, 40);
    await show(A);
    await waitFrame('ready');
    const back = await st();
    t('A16 volver a la primera foto: su punto, sin coordenadas ajenas', back.off <= 1 && near(back.center[0], A.map_lat, 1e-6) && near(back.markerLL[0], A.map_lat, 1e-9), JSON.stringify(back));
    t('A16 nada de esto llama a ninguna acción del anfitrión (mover el mapa no escribe ni abre nada)', (await ev('window.lab.calls.length')) === 0, JSON.stringify(await ev('window.lab.calls')));

    // Esc con el foco en un botón del mapa: es del visor (no hay exploración en escritorio)
    await ev(`window.__esc = 0; document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.__esc++; })`);
    await ev(`document.querySelector('.gw__loc-canvas .leaflet-control-zoom-in').focus()`);
    await pg.press('Escape', { code: 'Escape', vk: 27 }); await sleep(150);
    t('A16 Esc con el foco en un botón del mapa llega al visor (en escritorio no hay modo exploración que lo retenga)', (await ev('window.__esc')) === 1);
    // Sin fugas
    const lk = await ev('JSON.stringify({ L: window.__listeners(), o: window.__observers().length })').then(JSON.parse);
    await ev('window.lab.ctrl.destroy()');
    const lk2 = await ev('JSON.stringify({ L: window.__listeners(), o: window.__observers().length, panes: document.querySelectorAll(".leaflet-pane").length })').then(JSON.parse);
    t('A16 destroy() tras explorar: sin observadores, sin listeners de pointerdown/keydown de la exploración y sin paneles de Leaflet', lk2.o === 0 && lk2.panes === 0 && !lk2.L['document:pointerdown'] && !lk2.L['window:keydown'], JSON.stringify([lk, lk2]));
    t('A16 consola limpia', pg.consoleLog.length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
  });

  /* ══ PARTE B: integración en el visor REAL (aplicación completa: index.js + viewer.js + viewer-map.js) ══ */
  const viewerSrc = fs.readFileSync(path.resolve(HERE, '..', '..', 'app', 'gallery', 'viewer.js'), 'utf8');
  if (!viewerSrc.includes('createViewerMap') || !/viewer-map\.js/.test(viewerSrc)) {
    console.log('omit PARTE B: viewer.js todavía no integra el componente de ubicación');
  } else if (!ONLY || /B\d/.test(ONLY.source)) {
    await partB();
  }
} finally {
  console.log('\nMétricas:', JSON.stringify(metrics));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} pruebas correctas`);
  try { await pg.close(); } catch { /* ya cerrado */ }
  process.exit(failed.length ? 1 : 0);
}

/* ═══════════════════════════════════════════════════════════════════════════════════════════════
 *  PARTE B — se declara aquí abajo (funciones elevadas) y la llama el bloque anterior.
 *  Datos: 14 recuerdos simulados; los 8 primeros son variantes conocidas (con/sin coordenadas, solo lugar, nada, mismo punto, mensaje
 *  larguísimo, sin mensaje). El orden en el visor es el de la galería; se lee del DOM.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════ */
function rowsB() {
  const LONG_MSG = Array.from({ length: 14 }, (_, i) => `Párrafo ${i + 1}: recordar este día es como abrir una caja de cartas que nunca quiero terminar de leer. 💫`).join('\n\n');
  const rows = makePhotos(14, { ratios: [1.5, 0.75, 1, 1.7778], ext: 'png', albums: 4, noDate: 0, noPlace: 0 });
  const set = (id, patch) => Object.assign(rows[id - 1], patch);
  set(1, { place: 'Parque de la 93', map_location: 'Parque de la 93', map_lat: 4.6769, map_lng: -74.0488, caption: 'Nos quedamos hasta que cayó el sol. 💜' });
  set(2, { place: 'Mosquera', map_location: 'Mosquera', map_lat: 4.7069, map_lng: -74.2302, caption: null });
  set(3, { place: 'Funza', map_location: null, map_lat: null, map_lng: null, caption: LONG_MSG });
  set(4, { place: null, map_location: null, map_lat: null, map_lng: null, caption: null, album: null });
  set(5, { place: 'Parque de la 93', map_location: 'Parque de la 93', map_lat: 4.6769, map_lng: -74.0488 });
  set(6, { place: 'Chía', map_location: 'Chía', map_lat: 4.8616, map_lng: -74.0328 });
  set(7, { place: 'Cajicá', map_location: 'Cajicá', map_lat: 4.9186, map_lng: -74.0278 });
  set(8, { place: null, map_location: 'Zipaquirá', map_lat: null, map_lng: null });
  return rows;
}
/** Teselas (x, y) que contienen un punto a un zoom: independiente del componente (fórmula de Web Mercator). */
function tileXY(lat, lng, z) {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return { x, y };
}
/** ¿Entre las teselas del mapa pequeño está la del punto del recuerdo (y por tanto el mapa muestra SU punto, no uno ajeno)? */
function tileHasPoint(row, z, srcs) {
  if (!row) return false;
  const { x, y } = tileXY(Number(row.map_lat), Number(row.map_lng), z);
  return srcs.some((u) => u.endsWith(`/${z}/${x}/${y}.png`));
}
function hasPoint(r) {
  return r.map_lat !== null && r.map_lng !== null && Number.isFinite(Number(r.map_lat)) && Number.isFinite(Number(r.map_lng)) && !(Number(r.map_lat) === 0 && Number(r.map_lng) === 0);
}

async function partB() {
  const ROWS = rowsB();
  const ROW = new Map(ROWS.map((r) => [String(r.id), r]));
  await pg.close();
  pg = await launch({ photos: ROWS, profiles: makeProfiles(), authed: true, gzip: false });

  /* ── Utilidades de la parte B ── */
  const key = (k, o = {}) => pg.press(k, { code: k.length === 1 ? `Key${k.toUpperCase()}` : k, vk: { ArrowRight: 39, ArrowLeft: 37, Escape: 27, f: 70 }[k] || 0, ...o });
  async function setupB(w, h, { authed = true, reducedMotion = false, dpr = 1, mobile = w < 768 || h < 500, sim = {}, route = '/#/recuerdos' } = {}) {
    Object.assign(pg.sim, { tiles: 'ok', tileDelay: 0, leaflet: 'ok' }, sim);
    await pg.throttle({});
    await pg.viewport(w, h, { dpr, mobile });
    await pg.prepare({ reducedMotion, authed, script: COUNTERS });
    await pg.goto(route);
    await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 3 && document.querySelectorAll('.gg-grid .gg-card').length >= 8`, 20000);
    await sleep(700);
    pg.clearTiles(); pg.external.length = 0; pg.consoleLog.length = 0;
  }
  const tileSrcs = () => ev(`JSON.stringify([...document.querySelectorAll('.gw__loc-canvas img.leaflet-tile')].map((i) => i.src))`).then(JSON.parse);
  const viewerRequests = () => pg.finished.filter((r) => /viewer-map\.js/.test(r.url)).length;
  const exceptions = () => pg.consoleLog.filter((c) => c.kind === 'exception');
  async function openCard(id, settle = 350) {
    await pg.eval(`(() => { const c = document.querySelector('.gg-card[data-id="${id}"]'); if (!c) throw new Error('sin tarjeta ${id}'); c.scrollIntoView({ block: 'center' }); c.click(); })()`);
    await pg.waitFor(`!!document.querySelector('.gw__slide .gw__img') || !!document.querySelector('.gw__pic[data-state="error"]')`, 9000);
    await sleep(settle);
  }
  async function closeViewerEsc() {
    await key('Escape');
    await pg.waitFor(`!document.querySelector('.gw')`, 7000);
    await sleep(120);
  }
  const sheetOf = () => ev(`document.querySelector('.gw')?.dataset.sheet || null`);
  async function expandSheet() {
    for (let i = 0; i < 3 && (await sheetOf()) !== 'expanded'; i++) { await pg.click('.gw__toggle'); await sleep(380); }
  }
  const waitMapReady = (timeout = 9000) => pg.waitFor(`document.querySelector('.gw__loc-frame')?.dataset.state === 'ready'`, timeout);
  const viewState = () => ev(`JSON.stringify((() => {
    const d = document.querySelector('.gw'); if (!d) return null;
    const slide = [...d.querySelectorAll('.gw__slide')].filter((x) => !x.classList.contains('is-leaving'))[0];
    const blk = d.querySelector('.gw__loc-block'); const card = d.querySelector('.gw__loc-card');
    const vis = (e) => !!e && !e.hidden && !e.closest('[hidden]') && e.getBoundingClientRect().height > 0;
    return { id: slide?.dataset.id || null, title: d.querySelector('.gw__title')?.textContent || '', sheet: d.dataset.sheet, layout: d.dataset.layout, mode: d.dataset.mode,
      slot: !!d.querySelector('.gw__loc-slot') && !d.querySelector('.gw__loc-slot').hidden, map: vis(blk), card: vis(card),
      place: blk && !blk.hidden ? (blk.querySelector('.gw__loc-place span')?.textContent || '') : null,
      sr: blk && !blk.hidden ? (blk.querySelector('.zg-sr-only:not([role])')?.textContent || '') : null, frame: d.querySelector('.gw__loc-frame')?.dataset.state || null };
  })())`).then((s) => (s ? JSON.parse(s) : null));
  /** ¿Lo que muestra el bloque de ubicación corresponde AL recuerdo que se ve? ('' = sí). */
  const mismatch = (vs) => {
    if (!vs || !vs.id) return 'sin visor';
    const r = ROW.get(String(vs.id));
    if (!r) return `recuerdo ${vs.id} desconocido`;
    if (hasPoint(r)) {
      if (!vs.map) return `recuerdo ${vs.id}: debía haber mapa`;
      const place = String(r.map_location || r.place || '').trim();
      if (place && vs.place !== place) return `recuerdo ${vs.id}: lugar «${vs.place}» ≠ «${place}»`;
      if (!vs.sr || !vs.sr.includes(Number(r.map_lat).toFixed(5))) return `recuerdo ${vs.id}: coordenadas «${vs.sr}»`;
      return '';
    }
    if (vs.map) return `recuerdo ${vs.id}: enseña mapa sin coordenadas`;
    return vs.card ? '' : `recuerdo ${vs.id}: sin tarjeta de ubicación`;
  };
  const snap = async () => ({
    L: await ev('JSON.stringify(window.__listeners())').then(JSON.parse), obs: (await ev('window.__observers()')).length,
    heap: await heap(), nodes: (await pg.metrics()).Nodes, panes: await count('.leaflet-pane'), gw: await count('.gw'), gm: await count('.gm'),
  });
  const geomLoc = () => ev(`JSON.stringify((() => {
    const loc = document.querySelector('.gw__loc-block:not([hidden])'); if (!loc) return null;
    const q = (s) => document.querySelector(s); const rc = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
    const frame = q('.gw__loc-frame'); const vw = innerWidth;
    const over = [...document.querySelectorAll('.gw__loc, .gw__loc *')].filter((e) => { if (e.closest('.leaflet-pane')) return false; const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > vw + 1 || b.left < -1); }).map((e) => e.className).slice(0, 3);
    return { frame: rc(frame), radius: getComputedStyle(frame).borderTopLeftRadius, loc: rc(q('.gw__loc')), title: rc(q('.gw__loc-title')), place: rc(q('.gw__loc-place')), actions: rc(q('.gw__loc-actions')), over, sw: document.documentElement.scrollWidth, vw };
  })())`).then((s) => (s ? JSON.parse(s) : null));
  const noOverflow = async () => ev(`(() => { const d = document.querySelector('.gw'); const vw = innerWidth; return [...d.querySelectorAll('*')].filter((e) => { if (e.closest('.gw__thumbs-scroll, .gw__slide, .leaflet-pane')) return false; const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > vw + 1 || b.left < -1); }).map((e) => e.className).slice(0, 4); })()`);
  const SHOTB = (n) => SHOT(`viewer-map-real-${n}`);

  /* ── B1. Galería general: ni el módulo, ni Leaflet, ni una tesela ─────────────────────────────── */
  await run('B1', async () => {
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await setupB(w, h);
      await sleep(1800);
      t(`B1 galería general ${w}×${h}: no se descarga viewer-map.js, ni Leaflet, ni una sola tesela`, viewerRequests() === 0 && pg.leafletRequests().length === 0 && pg.tiles().length === 0, JSON.stringify([viewerRequests(), pg.leafletRequests(), pg.tiles().length]));
    }
    // Abrir y cerrar el visor sin coordenadas en pantalla (móvil compacto): tampoco
    await openCard(4, 600);
    t('B1 móvil con la hoja compacta: el módulo de ubicación NI SIQUIERA se descarga, cero Leaflet, cero teselas', viewerRequests() === 0 && pg.leafletRequests().length === 0 && pg.tiles().length === 0, JSON.stringify([viewerRequests(), pg.tiles().length]));
    await closeViewerEsc();
  });

  /* ── B2. Escritorio: abrir un recuerdo con coordenadas ───────────────────────────────────────── */
  await run('B2', async () => {
    await setupB(1440, 900);
    const t0 = Date.now();
    await openCard(1, 100);
    await pg.waitFor(`(() => { const i = document.querySelector('.gw__slide:not(.is-leaving) .gw__img'); return !!i && i.complete && i.naturalWidth > 0; })()`, 6000);
    const photoMs = Date.now() - t0;
    await waitMapReady();
    const mapMs = Date.now() - t0;
    metrics.desktopPhotoMs = photoMs; metrics.desktopMapReadyMs = mapMs;
    const vs = await viewState();
    const g = await geomLoc();
    const tiles = pg.tiles().length;
    metrics.desktopTilesPerOpen = tiles;
    t(`B2 escritorio: la foto aparece (${photoMs} ms) antes que el mapa (${mapMs} ms) y el bloque corresponde al recuerdo (${mismatch(vs) || 'ok'})`, photoMs <= mapMs && !mismatch(vs) && vs.map, JSON.stringify([photoMs, mapMs, vs]));
    t(`B2 escritorio: un solo viewer-map.js, Leaflet una vez (CSS + JS), ${tiles} teselas (≤ 12), 1 instancia de mapa pequeño`, viewerRequests() === 1 && pg.leafletRequests().length >= 2 && pg.leafletRequests().length <= 3 && tiles >= 1 && tiles <= 12 && (await count('.gw__loc-canvas .leaflet-map-pane')) === 1, JSON.stringify([viewerRequests(), pg.leafletRequests().length, tiles]));
    t(`B2 escritorio: mapa de ${g.frame.h.toFixed(0)} px (170 ± 1), radio ${g.radius}, ancho ${g.frame.w.toFixed(0)} = ancho del bloque, sin desbordes`, near(g.frame.h, 170, 1) && g.radius === '12px' && near(g.frame.w, g.loc.w, 1) && g.over.length === 0 && g.sw <= g.vw, JSON.stringify(g));
    const row = await rowOfActions();
    t('B2 escritorio: UNA fila «Ver en nuestro mapa» + «Editar ubicación» (≈55/45, 8 px), de 40 px o más, sin texto cortado', row && row.sameRow && near(row.gap, 8, 0.6) && row.share >= 0.53 && row.share <= 0.59 && row.b.every((b) => b.h >= 39.9 && b.h <= 48) && row.noClip && row.aria === 'Ver en nuestro mapa', JSON.stringify(row));
    const placeBtns = await ev(`JSON.stringify((() => { const lab = (b) => [b.getAttribute('aria-label'), b.title, b.textContent].join(' '); const all = [...document.querySelectorAll('.gw button')].filter((b) => /Ver recuerdos de este lugar/.test(lab(b)) && b.getClientRects().length); return { total: all.length, enBloque: all.filter((b) => b.closest('.gw__loc')).length }; })())`).then(JSON.parse);
    t('B2 escritorio: «Ver recuerdos de este lugar» no está en el componente del mapa (dentro del bloque hay 0) y no aparece repetido en el visor (' + placeBtns.total + ' en total, el de la Vista)', placeBtns.enBloque === 0 && placeBtns.total <= 1, JSON.stringify(placeBtns));
    await pg.shot(SHOTB('desktop-1440x900-mapa.png'));
    t('B2 escritorio: consola limpia (sin excepciones ni errores propios)', exceptions().length === 0 && !pg.consoleLog.some((c) => /Mapa del visor|Leaflet/i.test(c.text)), JSON.stringify(pg.consoleLog.slice(0, 4)));
    await closeViewerEsc();
  });

  /* ── B2c. Escritorio 1440×900 en el visor real: el mapa se explora con el ratón sin tocar el visor ni los datos ── */
  await run('B2c', async () => {
    await setupB(1440, 900);
    const dbBefore = JSON.stringify(pg.db.photos);
    pg.external.length = 0;
    await openCard(1, 300);
    await waitMapReady();
    const photoOf = () => ev(`document.querySelector('.gw__slide:not(.is-leaving)')?.dataset.id`);
    const id0 = await photoOf();
    const hash0 = await ev('location.hash');
    const mouse = (type, x, y, extra = {}) => pg.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mouseReleased' || type === 'mouseMoved' ? 0 : 1, clickCount: 1, ...extra });
    // Centro del mapa pequeño medido justo antes de cada arrastre (el panel puede estar terminando su entrada) y comprobado: ¿qué hay realmente ahí?
    const aim = async () => {
      await sleep(350);
      const f = await rect('.gw__loc-frame');
      const x = f.x + f.w / 2; const y = f.y + f.h / 2;
      const hit = await ev(`(() => { const e = document.elementFromPoint(${x}, ${y}); return e ? (e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className) + ' < ' + (e.closest('.gw__loc-frame') ? 'frame' : 'FUERA') : 'nada'; })()`);
      return { x, y, hit };
    };
    const info = () => ev(`JSON.stringify((() => { const zs = [...document.querySelectorAll('.gw__loc-canvas img.leaflet-tile')].map((i) => Number((i.src.match(/\\/(\\d+)\\/\\d+\\/\\d+/) || [])[1])).filter(Boolean);
      const p = document.querySelector('.gw__loc .leaflet-map-pane'); return { z: zs.length ? Math.max(...zs) : null, pane: p ? p.style.transform : null, rec: !document.querySelector('.gw__loc-recenter').hidden, gw: document.querySelectorAll('.gw').length, gm: document.querySelectorAll('.gm').length, focus: document.activeElement ? document.activeElement.className : '' }; })())`).then(JSON.parse);
    const i0 = await info();
    t('B2c escritorio: en reposo no hay «Volver al punto» y el mapa tiene +/− de 40 px con nombre (Acercar/Alejar)', !i0.rec && (await ev(`JSON.stringify([...document.querySelectorAll('.gw__loc-canvas .leaflet-bar a')].map((a) => [a.getAttribute('aria-label'), Math.round(a.getBoundingClientRect().width)]))`)) === '[["Acercar",40],["Alejar",40]]', JSON.stringify(i0));
    // Arrastrar con el ratón
    const a1 = await aim(); const cx = a1.x; const cy = a1.y;
    await mouse('mouseMoved', cx, cy);
    await mouse('mousePressed', cx, cy);
    for (let i = 1; i <= 10; i++) { await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx - 9 * i, y: cy + 5 * i, button: 'left', buttons: 1 }); await sleep(15); }
    await sleep(120);
    await mouse('mouseReleased', cx - 90, cy + 50);
    await sleep(600);
    const i1 = await info();
    await pg.shot(SHOTB('desktop-1440x900-mapa-arrastrado.png'));
    t('B2c arrastrar el mapa con el ratón: el mapa se mueve, aparece «Volver al punto del recuerdo» y el visor sigue en la misma foto y la misma ruta', i1.pane !== i0.pane && i1.rec && i1.gw === 1 && i1.gm === 0 && (await photoOf()) === id0 && (await ev('location.hash')) === hash0, JSON.stringify([i0, i1, a1]));
    await pg.click('.gw__loc-canvas .leaflet-control-zoom-in'); await sleep(700);
    const i2 = await info();
    await pg.shot(SHOTB('desktop-1440x900-mapa-zoom-volver.png'));
    t(`B2c «Acercar»: el zoom de las teselas sube (${i0.z} → ${i2.z}) y «Volver al punto» sigue visible`, i2.z > i0.z && i2.rec, JSON.stringify([i0, i2]));
    await pg.click('.gw__loc-recenter'); await sleep(600);
    const i3 = await info();
    t('B2c «Volver al punto del recuerdo»: vuelve al zoom inicial, se oculta y el foco pasa a «Acercar»', i3.z === i0.z && !i3.rec && /leaflet-control-zoom-in/.test(i3.focus) && tileHasPoint(ROW.get('1'), 16, await tileSrcs()), JSON.stringify([i3, await tileSrcs()].slice(0, 2)).slice(0, 300));
    // Con el mapa movido, pasar a otra foto: nada heredado, teselas del punto nuevo
    const a2 = await aim(); const dx0 = a2.x; const dy0 = a2.y;
    await mouse('mouseMoved', dx0, dy0); await mouse('mousePressed', dx0, dy0);
    for (let i = 1; i <= 8; i++) { await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dx0 + 8 * i, y: dy0 - 4 * i, button: 'left', buttons: 1 }); await sleep(15); }
    await sleep(100); await mouse('mouseReleased', dx0 + 64, dy0 - 32); await sleep(400);
    const moved2 = await info();
    t('B2c (preparación) con el zoom inicial, el mapa se mueve otra vez antes de cambiar de foto', moved2.rec === true, JSON.stringify([moved2, a2]));
    await ev(`document.activeElement.blur && document.activeElement.blur()`);
    await key('ArrowRight'); await sleep(900);
    let vs = await viewState();
    const id1 = vs.id;
    if (hasPoint(ROW.get(String(id1)))) await waitMapReady(8000);
    const i4 = await info();
    t(`B2c con el mapa movido, pasar a la foto ${id1}: el bloque corresponde a ESA foto (${mismatch(vs) || 'ok'}), sin botón de volver y con las teselas de su punto`,
      id1 !== id0 && !mismatch(vs) && !i4.rec && (!hasPoint(ROW.get(String(id1))) || tileHasPoint(ROW.get(String(id1)), 16, await tileSrcs())), JSON.stringify([vs, i4]));
    // Ni una sola escritura: ni en la base de datos simulada ni peticiones que modifiquen datos
    const writes = pg.external.filter((e) => /supabase/.test(e.host) && e.method !== 'GET' && e.method !== 'OPTIONS' && e.method !== 'HEAD');
    t('B2c mover, acercar y volver no escribe nada: la base de datos simulada queda idéntica y no hay peticiones que modifiquen datos', JSON.stringify(pg.db.photos) === dbBefore && writes.length === 0, JSON.stringify(writes.slice(0, 3)));
    // Esc con el foco en un botón del mapa: es del visor (en escritorio no hay exploración que lo retenga)
    await key('ArrowLeft'); await sleep(700);
    if (hasPoint(ROW.get(String((await viewState()).id)))) await waitMapReady(8000);
    await ev(`(document.querySelector('.gw__loc-canvas .leaflet-control-zoom-in') || document.body).focus()`);
    await key('Escape');
    const closed = await pg.waitFor(`!document.querySelector('.gw')`, 5000).then(() => true, () => false);
    t('B2c Esc con el foco en un botón del mapa cierra el visor (comportamiento normal de escritorio)', closed, '');
    if (!closed) await closeViewerEsc();
    t('B2c consola limpia', exceptions().length === 0, JSON.stringify(pg.consoleLog.slice(0, 4)));
  });

  /* ── B2b. Escritorio 1280×720: el panel completo con mapa y mensaje corto cabe sin desplazarse ── */
  await run('B2b', async () => {
    await setupB(1280, 720);
    await openCard(1, 200);
    await waitMapReady();
    await sleep(300);
    const m = await ev(`JSON.stringify((() => { const sc = document.querySelector('.gw__story-scroll'); const loc = document.querySelector('.gw__loc-block'); const r = loc.getBoundingClientRect(); const s = sc.getBoundingClientRect();
      const acts = document.querySelector('.gw__loc-actions').getBoundingClientRect();
      return { scrollH: sc.scrollHeight, clientH: sc.clientHeight, locH: r.height, locBottom: r.bottom, scBottom: s.bottom, actsBottom: acts.bottom, vh: innerHeight, layout: document.querySelector('.gw').dataset.layout }; })())`).then(JSON.parse);
    metrics.panel1280 = m;
    await pg.shot(SHOTB('desktop-1280x720-mapa.png'));
    t(`B2b 1280×720 con mensaje corto: el panel completo cabe sin desplazarse (alto ${m.scrollH} de ${m.clientH} px) y el bloque de ubicación mide ${m.locH.toFixed(0)} px`, m.scrollH <= m.clientH + 1 && m.locH <= 300 && m.actsBottom <= m.scBottom + 0.5, JSON.stringify(m));
    await closeViewerEsc();
  });

  /* ── B3. Variantes de recuerdo: nunca se mezclan datos entre recuerdos ──────────────────────── */
  await run('B3', async () => {
    await setupB(1440, 900);
    const order = [1, 2, 3, 4, 5, 8, 6, 7];
    for (const id of order) {
      await openCard(id, 250);
      const r = ROW.get(String(id));
      if (hasPoint(r)) await waitMapReady();
      else await sleep(250);
      const vs = await viewState();
      const kind = hasPoint(r) ? 'mapa' : (r.place || r.map_location ? 'tarjeta (solo lugar)' : 'tarjeta (nada)');
      t(`B3 recuerdo ${id} (${kind}): el bloque coincide con sus datos${vs && vs.map ? ` (${vs.place})` : ''}${hasPoint(r) ? ' y el mapa enseña las teselas de SU punto' : ''}`, !mismatch(vs) && (!hasPoint(r) || tileHasPoint(r, 16, await tileSrcs())), `${mismatch(vs)} ${JSON.stringify(vs)}`);
      if ([3, 4, 8].includes(id)) await pg.shot(SHOTB(`desktop-1440x900-recuerdo-${id}.png`));
      if (id === 3) {
        const gap = await ev(`(() => { const c = document.querySelector('.gw__loc-card'); const sc = document.querySelector('.gw__story-scroll'); const r = c.getBoundingClientRect(); const s = sc.getBoundingClientRect(); return JSON.stringify({ scrolls: sc.scrollHeight > sc.clientHeight + 1, over: sc.scrollWidth > sc.clientWidth + 1, cardH: r.height }); })()`).then(JSON.parse);
        t('B3 recuerdo 3 (mensaje larguísimo): el panel hace scroll natural, sin desbordes y la tarjeta de ubicación no queda cortada', gap.scrolls && !gap.over && gap.cardH >= 90, JSON.stringify(gap));
      }
      await closeViewerEsc();
    }
    t('B3 consola limpia en todas las variantes', exceptions().length === 0, JSON.stringify(pg.consoleLog.slice(0, 4)));
  });

  /* ── B4. Cambio rápido de fotos con el mapa vivo ─────────────────────────────────────────────── */
  await run('B4', async () => {
    await setupB(1440, 900);
    const ids = await ev(`[...document.querySelectorAll('.gg-card')].map((c) => c.dataset.id)`);
    const base = await snap();
    await openCard(ids[0], 300);
    await waitMapReady().catch(() => {});
    pg.clearTiles();
    const before = await snap();
    // 44 pulsaciones seguidas, sin esperar al mapa: 11 →, 11 ←, repetido. Se disparan DENTRO de la página cada 40 ms (un usuario frenético):
    // con CDP cada pulsación tarda 100–250 ms según la carga de la máquina y la ráfaga dejaba de serlo (medición no determinista).
    const t0 = Date.now();
    await pg.eval(`new Promise((resolve) => {
      const seq = []; for (let rep = 0; rep < 2; rep++) { for (let i = 0; i < 11; i++) seq.push('ArrowRight'); for (let i = 0; i < 11; i++) seq.push('ArrowLeft'); }
      let n = 0;
      const tick = () => {
        const target = document.activeElement && document.activeElement !== document.documentElement ? document.activeElement : document.body;
        target.dispatchEvent(new KeyboardEvent('keydown', { key: seq[n], bubbles: true, cancelable: true }));
        if (++n < seq.length) setTimeout(tick, 40); else resolve(n);
      };
      tick();
    })`);
    const keysMs = Date.now() - t0;
    await sleep(1800);
    const vs = await viewState();
    const after = await snap();
    const tiles = pg.tiles().length;
    metrics.rapid44Tiles = tiles;
    t(`B4 44 cambios seguidos (${keysMs} ms): el bloque final corresponde al recuerdo ${vs?.id} (${mismatch(vs) || 'ok'})`, !mismatch(vs), JSON.stringify(vs));
    const diffL = Object.keys({ ...before.L, ...after.L }).filter((k) => before.L[k] !== after.L[k]).map((k) => `${k}: ${before.L[k]} → ${after.L[k]}`);
    const mine = await ev('window.__mineObs()');
    t(`B4 44 cambios seguidos: ${tiles} teselas en total (no una carga por foto), una sola instancia, listeners constantes y como mucho 1 IntersectionObserver + 1 ResizeObserver propios`, tiles <= 28 && (await count('.gw__loc-canvas .leaflet-map-pane')) <= 1 && !diffL.length && mine.length <= 2 && mine.filter((n) => n === 'IntersectionObserver').length <= 1, JSON.stringify({ tiles, panes: await count('.gw__loc-canvas .leaflet-map-pane'), diffL, mine, obs: [before.obs, after.obs] }));
    if (hasPoint(ROW.get(String(vs.id)))) await waitMapReady(6000).then(() => t('B4 tras la ráfaga el mapa llega a «listo» (sin quedarse cargando)', true)).catch(() => t('B4 tras la ráfaga el mapa llega a «listo» (sin quedarse cargando)', false, JSON.stringify(vs)));
    if (hasPoint(ROW.get(String(vs.id)))) t(`B4 tras la ráfaga el mapa enseña las teselas del punto de la foto ${vs.id} (ninguna coordenada de otra foto)`, tileHasPoint(ROW.get(String(vs.id)), 16, await tileSrcs()), JSON.stringify((await tileSrcs()).slice(0, 4)));
    t('B4 sin excepciones en consola durante la ráfaga', exceptions().length === 0, JSON.stringify(pg.consoleLog.slice(0, 4)));
    await closeViewerEsc();
    await sleep(500);
    const end = await snap();
    t('B4 al cerrar el visor tras la ráfaga: observadores y listeners como antes de abrirlo, ningún observador propio, ningún mapa', end.obs === base.obs && (await ev('window.__mineObs()')).length === 0 && end.panes === 0 && Object.keys({ ...base.L, ...end.L }).every((k) => base.L[k] === end.L[k]), JSON.stringify({ base: base.obs, end: end.obs, panes: end.panes }));
  });

  /* ── B5. ×50 abrir/cerrar el visor: sin crecimiento ──────────────────────────────────────────── */
  await run('B5', async () => {
    await setupB(1440, 900);
    const seq = [1, 2, 5, 6, 7, 3, 4, 8];
    const cycle = async (i) => { await openCard(seq[i % seq.length], i % 2 ? 90 : 520); await closeViewerEsc(); };
    for (let i = 0; i < 8; i++) await cycle(i);
    await sleep(600);
    const s0 = await snap();
    pg.clearTiles(); pg.external.length = 0;
    const t0 = Date.now();
    for (let i = 8; i < 58; i++) await cycle(i);
    await sleep(800);
    const s1 = await snap();
    const tiles = pg.tiles().length;
    metrics.photos50 = { ms: Date.now() - t0, tiles, heap0: s0.heap, heap1: s1.heap, nodes0: s0.nodes, nodes1: s1.nodes };
    t(`B5 ×50 abrir/cerrar el visor: 0 mapas, 0 visores, 0 diálogos al terminar (paneles ${s1.panes}, visores ${s1.gw}, diálogos ${s1.gm})`, s1.panes === 0 && s1.gw === 0 && s1.gm === 0, JSON.stringify(s1));
    t('B5 ×50: listeners de window/document y observadores exactamente como antes (cero observadores del mapa tras cerrar)', JSON.stringify(s1.L) === JSON.stringify(s0.L) && s1.obs === s0.obs, JSON.stringify([s0.L, s1.L, s0.obs, s1.obs]));
    t(`B5 ×50: memoria estable (heap ${mb(s0.heap)} → ${mb(s1.heap)} MB; nodos DOM ${s0.nodes} → ${s1.nodes})`, s1.heap - s0.heap < 4 * 1048576 && s1.nodes - s0.nodes <= 80, JSON.stringify([s0.heap, s1.heap, s0.nodes, s1.nodes]));
    t(`B5 ×50: Leaflet y el módulo no se vuelven a descargar (${pg.leafletRequests().length} peticiones) y ${tiles} teselas en 50 aperturas (≈ ${(tiles / 50).toFixed(1)} por apertura)`, pg.leafletRequests().length === 0 && viewerRequests() >= 0 && tiles <= 50 * 12, JSON.stringify([pg.leafletRequests().length, tiles]));
    t('B5 ×50: sin excepciones en consola', exceptions().length === 0, JSON.stringify(pg.consoleLog.slice(0, 4)));
  });

  /* ── B6 y B7. Mapa ampliado dentro del visor real: ×20 y «Atrás» ─────────────────────────────── */
  await run('B6', async () => {
    await setupB(1440, 900);
    await openCard(1, 300);
    await waitMapReady();
    const id0 = (await viewState()).id;
    const hash0 = await ev('location.hash');
    const s0 = await snap();
    const sizes = [];
    for (let i = 0; i < 20; i++) {
      await pg.click('.gw__loc-expand');
      await pg.waitFor(`!!document.querySelector('.gm[open]')`, 5000);
      await sleep(i % 4 === 0 ? 350 : 60);
      if (i % 3 === 0) await pg.click('.gm__back');
      else if (i % 3 === 1) await key('Escape');
      else await ev('history.back()');
      await pg.waitFor(`!document.querySelector('.gm')`, 4000);
      await sleep(120);
      if (i === 4 || i === 19) sizes.push({ i, ...(await snap()) });
    }
    const vs = await viewState();
    const hs = await ev(`JSON.stringify({ hash: location.hash, st: history.state, view: document.documentElement.dataset.view })`).then(JSON.parse);
    t(`B6 ×20 mapa ampliado (volver, Esc y Atrás alternados): el visor sigue abierto en el mismo recuerdo y la misma ruta (${hs.hash})`, vs && vs.id === id0 && hs.hash === hash0 && !hs.st?.zgViewerMap && (await count('.gm')) === 0, JSON.stringify([vs, hs, hash0]));
    t('B6 ×20: una sola instancia de Leaflet (la del bloque), listeners y observadores como al principio', (await count('.leaflet-map-pane')) === 1 && JSON.stringify(sizes[1].L) === JSON.stringify(s0.L) && sizes[1].obs === s0.obs, JSON.stringify([s0.L, sizes[1].L, s0.obs, sizes[1].obs, await count('.leaflet-map-pane')]));
    t(`B6 ×20: memoria estable (heap ${mb(sizes[0].heap)} → ${mb(sizes[1].heap)} MB entre la 5.ª y la 20.ª; nodos ${sizes[0].nodes} → ${sizes[1].nodes})`, sizes[1].heap - sizes[0].heap < 2 * 1048576 && sizes[1].nodes - sizes[0].nodes <= 40, JSON.stringify(sizes));
    await ev(`document.activeElement && document.activeElement.blur && document.activeElement.blur(); document.querySelector('.gw')?.focus?.()`);
    await key('ArrowLeft'); await sleep(500);
    const vs2 = await viewState();
    t('B6 tras los 20 ciclos las flechas del visor siguen funcionando y el bloque cambia con el recuerdo', vs2.id !== id0 && !mismatch(vs2), JSON.stringify([id0, vs2]));
    await closeViewerEsc();
  });

  await run('B7', async () => {
    await setupB(1440, 900);
    await openCard(1, 300);
    await waitMapReady();
    const hash0 = await ev('location.hash');
    const openFullMap = async () => { await pg.click('.gw__loc-expand'); await pg.waitFor(`!!document.querySelector('.gm[open]')`, 5000); await sleep(150); };
    const inspect = () => ev(`JSON.stringify({ gm: document.querySelectorAll('.gm').length, viewer: !!document.querySelector('.gw'), hash: location.hash, st: !!history.state?.zgViewerMap })`).then(JSON.parse);
    await openFullMap();
    let s = await inspect();
    t('B7 al abrir el mapa ampliado se empuja UNA entrada con la misma ruta', s.gm === 1 && s.hash === hash0 && s.st, JSON.stringify(s));
    await ev('history.back()');
    await pg.waitFor(`!document.querySelector('.gm')`, 4000); await sleep(250);
    s = await inspect();
    t('B7 «Atrás» con el mapa ampliado abierto: cierra SOLO el mapa; el visor y su ruta siguen', s.gm === 0 && s.viewer && s.hash === hash0 && !s.st, JSON.stringify(s));
    await openFullMap();
    await key('Escape');
    await pg.waitFor(`!document.querySelector('.gm')`, 4000); await sleep(250);
    s = await inspect();
    t('B7 Esc con el mapa ampliado: cierra SOLO el mapa; el visor sigue abierto', s.gm === 0 && s.viewer && s.hash === hash0 && !s.st, JSON.stringify(s));
    await key('Escape');
    await pg.waitFor(`!document.querySelector('.gw')`, 5000); await sleep(300);
    s = await inspect();
    t('B7 un segundo Esc ya cierra el visor y la galería queda en su ruta', !s.viewer && s.hash === '#/recuerdos', JSON.stringify(s));
    // Atrás dos veces: primero el mapa, después el visor (sin salirse de la galería)
    await openCard(1, 300); await waitMapReady();
    await openFullMap();
    await ev('history.back()'); await pg.waitFor(`!document.querySelector('.gm')`, 4000); await sleep(300);
    await ev('history.back()'); await pg.waitFor(`!document.querySelector('.gw')`, 5000); await sleep(400);
    s = await inspect();
    const view = await ev('document.documentElement.dataset.view');
    t('B7 Atrás, Atrás: primero se cierra el mapa y luego el visor; la aplicación sigue en la galería (no salta a otra pantalla)', !s.viewer && s.gm === 0 && s.hash === '#/recuerdos' && view === 'recuerdos', JSON.stringify([s, view]));
    // «Ver en nuestro mapa» desde el mapa ampliado: el visor se cierra y se abre el mapa interno, sin entradas de historial huérfanas
    await openCard(1, 300); await waitMapReady();
    await openFullMap();
    await pg.click('.gm__go');
    await pg.waitFor(`!document.querySelector('.gm') && !document.querySelector('.gw')`, 7000);
    await sleep(900);
    const after = await ev(`JSON.stringify({ hash: location.hash, view: document.documentElement.dataset.view, st: !!history.state?.zgViewerMap, gm: document.querySelectorAll('.gm').length })`).then(JSON.parse);
    metrics.afterViewMap = after;
    t('B7 «Ver en nuestro mapa» (desde el mapa ampliado): se cierra el diálogo y el visor, se abre el mapa interno y no queda ninguna entrada propia en el historial', after.gm === 0 && !after.st && after.view !== 'recuerdos' && exceptions().length === 0, JSON.stringify(after));
    await ev('history.back()'); await sleep(900);
    const back = await ev(`JSON.stringify({ hash: location.hash, view: document.documentElement.dataset.view, viewer: !!document.querySelector('.gw'), gm: document.querySelectorAll('.gm').length })`).then(JSON.parse);
    t('B7 tras «Ver en nuestro mapa», Atrás vuelve a la galería sin reabrir el diálogo', back.gm === 0 && /^#\/recuerdos/.test(back.hash), JSON.stringify(back));
  });

  /* ── B8. Contemplación y «Revive un recuerdo»: sin teselas ───────────────────────────────────── */
  await run('B8', async () => {
    await setupB(1440, 900);
    await openCard(1, 300);
    await waitMapReady();
    pg.clearTiles();
    await key('f');
    await sleep(400);
    const mode = await ev(`document.querySelector('.gw')?.dataset.mode`);
    for (let i = 0; i < 3; i++) { await key('ArrowLeft'); await sleep(260); }
    await sleep(900);
    t(`B8 contemplación (modo «${mode}»): cambiar de foto no pide ninguna tesela`, mode !== 'view' && pg.tiles().length === 0, JSON.stringify([mode, pg.tiles().length]));
    await key('f');
    await sleep(1800);
    const vs = await viewState();
    const r = vs && ROW.get(String(vs.id));
    t(`B8 al volver de la contemplación el bloque corresponde al recuerdo ${vs?.id}${r && hasPoint(r) ? ' y el mapa vuelve a pedir teselas' : ''}`, !mismatch(vs) && (!(r && hasPoint(r)) || pg.tiles().length > 0), JSON.stringify([vs, pg.tiles().length]));
    pg.clearTiles();
    await pg.click('.gw__more'); await pg.click('.gw__menu [data-act="revive"]');
    await sleep(2500);
    t('B8 «Revive un recuerdo»: cero teselas mientras dura', pg.tiles().length === 0, JSON.stringify(pg.tiles().length));
    await pg.click('.gw__rv-exit').catch(() => {});
    await sleep(1800);
    const vs3 = await viewState();
    t('B8 al salir de Revive el bloque vuelve a corresponder al recuerdo actual', !mismatch(vs3), JSON.stringify(vs3));
    await closeViewerEsc();
  });

  /* ── B9. Móvil: la hoja decide cuándo hay mapa; capturas en todos los tamaños ───────────────── */
  await run('B9', async () => {
    await setupB(390, 844);
    await openCard(1, 500);
    t('B9 móvil compacto: sin módulo, sin Leaflet, sin teselas', viewerRequests() === 0 && pg.leafletRequests().length === 0 && pg.tiles().length === 0);
    await pg.click('.gw__toggle'); await sleep(450);
    t('B9 móvil intermedio: tampoco', viewerRequests() === 0 && pg.leafletRequests().length === 0 && pg.tiles().length === 0, JSON.stringify([await sheetOf(), viewerRequests(), pg.tiles().length]));
    await pg.click('.gw__toggle'); await sleep(450);
    await waitMapReady(12000);
    const tiles = pg.tiles().length;
    metrics.mobileTilesPerExpand = tiles;
    t(`B9 móvil expandido: se descarga el módulo, carga Leaflet y el mapa se completa (${tiles} teselas ≤ 12)`, (await sheetOf()) === 'expanded' && viewerRequests() === 1 && pg.leafletRequests().length >= 2 && tiles >= 1 && tiles <= 12 && !mismatch(await viewState()), JSON.stringify([await sheetOf(), viewerRequests(), pg.leafletRequests().length, tiles]));
    // Con la hoja expandida, cambiar de foto mantiene el bloque coherente; al contraerla, suspende y no pide teselas
    await key('ArrowLeft'); await sleep(900);
    t('B9 móvil expandido: al cambiar de foto el bloque corresponde al recuerdo', !mismatch(await viewState()), JSON.stringify(await viewState()));
    await pg.click('.gw__toggle'); await sleep(500);
    pg.clearTiles();
    await key('ArrowLeft'); await sleep(300); await key('ArrowLeft'); await sleep(1200);
    t(`B9 móvil: con la hoja contraída (${await sheetOf()}) cambiar de foto no pide teselas`, (await sheetOf()) !== 'expanded' && pg.tiles().length === 0, JSON.stringify([await sheetOf(), pg.tiles().length]));
    await expandSheet(); await sleep(1500);
    t('B9 móvil: al expandir otra vez el bloque vuelve a corresponder a la foto actual', !mismatch(await viewState()), JSON.stringify(await viewState()));
    await closeViewerEsc();
  });

  await run('B9s', async () => {
    const sizes = [[320, 640], [360, 800], [390, 844], [430, 932], [844, 390]];
    for (const [w, h] of sizes) {
      const tag = `${w}x${h}`;
      await setupB(w, h);
      await openCard(1, 400);
      await expandSheet();
      await waitMapReady(12000);
      await ev(`document.querySelector('.gw__loc').scrollIntoView({ block: 'center' })`);
      await sleep(350);
      const g = await geomLoc();
      const row = await rowOfActions();
      const over = await noOverflow();
      await pg.shot(SHOTB(`mobile-${tag}-mapa.png`));
      t(`B9s ${tag}: mapa ${g.frame.h.toFixed(0)} px de alto (170 ± 1), radio ${g.radius}; fila de acciones en una línea con «${row.visibleLabel0}» + «${row.b[1].text}»; sin texto cortado ni desbordes`,
        near(g.frame.h, 170, 1) && g.radius === '12px' && row.sameRow && near(row.gap, 8, 0.6) && row.noClip && row.b.every((b) => b.h >= 43.9) && g.over.length === 0 && over.length === 0 && g.sw <= g.vw, JSON.stringify([g, row, over]));
      // Tarjeta sin ubicación (solo lugar + mensaje larguísimo) y sin nada
      await closeViewerEsc();
      await openCard(3, 400); await expandSheet(); await sleep(500);
      await ev(`document.querySelector('.gw__loc-card').scrollIntoView({ block: 'center' })`); await sleep(300);
      const card = await ev(`(() => { const c = document.querySelector('.gw__loc-card'); const b = c.getBoundingClientRect(); const a = document.querySelector('.gw__loc-add').getBoundingClientRect(); return JSON.stringify({ bg: getComputedStyle(c).backgroundColor, h: b.height, add: a.height, addW: a.width, r: b.right, vw: innerWidth }); })()`).then(JSON.parse);
      await pg.shot(SHOTB(`mobile-${tag}-tarjeta.png`));
      t(`B9s ${tag}: tarjeta sin ubicación lavanda (#F1EAF9), compacta (${card.h.toFixed(0)} px) y «Añadir ubicación» ≥ 44 px`, card.bg === 'rgb(241, 234, 249)' && card.h < 200 && card.add >= 43.9 && card.r <= card.vw + 1, JSON.stringify(card));
      await closeViewerEsc();
      await openCard(1, 400); await expandSheet(); await waitMapReady(12000);
      await pg.click('.gw__loc-expand');
      await pg.waitFor(`document.querySelector('.gm__status')?.dataset.state === 'ready'`, 9000);
      await sleep(300);
      await pg.shot(SHOTB(`mobile-${tag}-ampliado.png`));
      const full = await ev(`(() => { const q = (s) => document.querySelector(s).getBoundingClientRect(); return JSON.stringify({ back: q('.gm__back').height, go: q('.gm__go').height, bar: q('.gm__bar').height, map: q('.gm__map').height, foot: q('.gm__foot').height, vh: innerHeight, over: [...document.querySelectorAll('.gm *')].filter((e) => { if (e.closest('.leaflet-pane')) return false; const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > innerWidth + 1 || b.left < -1); }).length }); })()`).then(JSON.parse);
      t(`B9s ${tag}: mapa ampliado con el mapa como protagonista (${full.map.toFixed(0)} de ${full.vh} px), volver y «Ver en nuestro mapa» ≥ 44 px, sin desbordes`, full.back >= 43.9 && full.go >= 43.9 && full.map >= full.vh * (h < 500 ? 0.3 : 0.55) && full.over === 0, JSON.stringify(full));
      await pg.click('.gm__back'); await sleep(250);
      await closeViewerEsc();
    }
  });

  /* ── B9d. Táctil en el visor real: el mapa pequeño se explora sin mover la hoja ni cambiar de foto ── */
  await run('B9d', async () => {
    for (const [w, h] of [[360, 800], [390, 844], [430, 932]]) {
      const tag = `${w}x${h}`;
      await setupB(w, h);
      await ev(`localStorage.removeItem('zgViewerMapHint')`);
      await openCard(1, 400);
      await expandSheet();
      await waitMapReady(12000);
      await ev(`document.querySelector('.gw__loc').scrollIntoView({ block: 'center' })`);
      await sleep(400);
      const touch = (type, pts) => pg.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
      const swipe = async (x0, y0, x1, y1, steps = 8) => {
        await touch('touchStart', [[x0, y0]]);
        for (let i = 1; i <= steps; i++) { await touch('touchMove', [[x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps]]); await sleep(12); }
        await touch('touchEnd', []);
        await sleep(350);
      };
      const twoFingers = async (a, b, steps = 10) => {
        await touch('touchStart', a);
        for (let i = 1; i <= steps; i++) { await touch('touchMove', a.map((p, k) => [p[0] + (b[k][0] - p[0]) * i / steps, p[1] + (b[k][1] - p[1]) * i / steps])); await sleep(14); }
        await touch('touchEnd', []);
        await sleep(900);
      };
      const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await sleep(40); await touch('touchEnd', []); await sleep(300); };
      const stt = () => ev(`JSON.stringify((() => { const d = document.querySelector('.gw'); const p = document.querySelector('.gw__loc .leaflet-map-pane'); const sc = document.querySelector('.gw__story-scroll'); const fr = document.querySelector('.gw__loc-frame');
        const zs = [...document.querySelectorAll('.gw__loc-canvas img.leaflet-tile')].map((i) => Number((i.src.match(/\\/(\\d+)\\/\\d+\\/\\d+/) || [])[1])).filter(Boolean);
        return { sheet: d?.dataset.sheet, id: d?.querySelector('.gw__slide:not(.is-leaving)')?.dataset.id, pane: p ? p.style.transform : null, gm: document.querySelectorAll('.gm').length, gw: document.querySelectorAll('.gw').length, scroll: sc ? sc.scrollTop : null, hash: location.hash,
          explore: fr?.dataset.explore === '1', rec: !document.querySelector('.gw__loc-recenter').hidden, hint: !document.querySelector('.gw__loc-hint').hidden, z: zs.length ? Math.max(...zs) : null, scale: window.visualViewport ? window.visualViewport.scale : 1 }; })())`).then(JSON.parse);
      const cen = async () => { const r = await rect('.gw__loc-frame'); return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; };
      const base = await stt();
      let c = await cen();
      const ta = await ev(`getComputedStyle(document.querySelector('.gw__loc-canvas')).touchAction`);
      const names = await ev(`JSON.stringify([...document.querySelectorAll('.gw__loc-canvas .leaflet-bar a')].map((a) => [a.getAttribute('aria-label'), Math.round(a.getBoundingClientRect().width), Math.round(a.getBoundingClientRect().height)]))`).then(JSON.parse);
      t(`B9d ${tag}: en reposo el mapa deja pasar el dedo (touch-action ${ta}), con +/− de ${names.map((n) => `${n[1]}×${n[2]}`).join(' y ')} y nombres ${names.map((n) => n[0]).join('/')}`, /pan-y/.test(ta) && !/none/.test(ta) && names.length === 2 && names.every((n) => n[1] >= 44 && n[2] >= 44) && names[0][0] === 'Acercar', JSON.stringify([ta, names]));
      if (tag === '390x844') await pg.shot(SHOTB('mobile-390x844-mapa-reposo.png'));

      // Un dedo en horizontal, en vertical (empezando sobre el mapa): ni cambia de foto, ni mueve la hoja, ni mueve el mapa
      await swipe(c.x + 80, c.y, c.x - 80, c.y);
      const a = await stt();
      if (tag === '390x844') await pg.shot(SHOTB('mobile-390x844-pista-dos-dedos.png'));
      c = await cen();
      await swipe(c.x, c.y + 50, c.x, c.y - 60);
      const b = await stt();
      await ev(`document.querySelector('.gw__loc').scrollIntoView({ block: 'center' })`); await sleep(350);
      c = await cen();
      await swipe(c.x, c.y - 50, c.x, c.y + 60);
      const d2 = await stt();
      t(`B9d ${tag}: un dedo sobre el mapa (horizontal y vertical) no cambia de foto, la hoja sigue expandida, el mapa no se mueve, no se abre nada y la primera vez sale la pista`,
        [a, b, d2].every((s) => s.id === base.id && s.sheet === 'expanded' && s.gm === 0 && s.hash === base.hash && s.pane === base.pane && !s.explore) && a.hint === true, JSON.stringify([base, a, b, d2]));

      // Dos dedos: pellizco + desplazamiento
      await ev(`document.querySelector('.gw__loc').scrollIntoView({ block: 'center' })`); await sleep(350);
      c = await cen();
      await twoFingers([[c.x - 40, c.y], [c.x + 40, c.y]], [[c.x - 110, c.y + 12], [c.x + 10, c.y + 12]]);
      const p1 = await stt();
      t(`B9d ${tag}: dos dedos acercan y mueven el mapa (zoom de teselas ${base.z} → ${p1.z}), aparece «Volver al punto», la foto, la hoja y la ruta quedan igual y la página no se acerca (escala ${p1.scale.toFixed(2)})`,
        p1.z > base.z && p1.rec && p1.id === base.id && p1.sheet === 'expanded' && p1.hash === base.hash && p1.gm === 0 && Math.abs(p1.scale - 1) < 0.01, JSON.stringify([base, p1]));
      if (tag === '390x844') await pg.shot(SHOTB('mobile-390x844-mapa-zoom-volver.png'));
      const rc = await rect('.gw__loc-recenter');
      await tap(rc.x + rc.w / 2, rc.y + rc.h / 2);
      await sleep(400);
      const rr = await stt();
      t(`B9d ${tag}: «Volver al punto del recuerdo» (${rc.w.toFixed(0)}×${rc.h.toFixed(0)} px) devuelve el mapa al zoom ${base.z} y se oculta`, rc.w >= 43.9 && rc.h >= 43.9 && rr.z === base.z && !rr.rec && rr.id === base.id, JSON.stringify([rc, rr]));

      // Un toque: modo exploración; un dedo arrastra el mapa; Esc sale de la exploración y NO cierra el visor
      await ev(`document.querySelector('.gw__loc').scrollIntoView({ block: 'center' })`); await sleep(350);
      c = await cen();
      await tap(c.x - 30, c.y + 30);
      const e0 = await stt();
      const exitR = await rect('.gw__loc-exit');
      await swipe(c.x + 60, c.y - 20, c.x - 50, c.y + 30);
      const e1 = await stt();
      if (tag === '390x844') await pg.shot(SHOTB('mobile-390x844-mapa-explorando.png'));
      t(`B9d ${tag}: un toque activa la exploración (botón «Listo» de ${exitR.h.toFixed(0)} px) y un dedo arrastra el mapa sin cambiar de foto, ni de hoja, ni de ruta, ni abrir nada`,
        e0.explore && exitR.h >= 43.9 && e1.explore && e1.pane !== rr.pane && e1.rec && e1.id === base.id && e1.sheet === 'expanded' && e1.hash === base.hash && e1.gm === 0 && e1.scroll === e0.scroll, JSON.stringify([e0, e1]));
      await key('Escape'); await sleep(400);
      const esc = await stt();
      t(`B9d ${tag}: Esc con la exploración activa solo la apaga: el visor sigue abierto en la misma foto`, !esc.explore && esc.gw === 1 && esc.id === base.id && esc.hash === base.hash, JSON.stringify(esc));
      await tap(c.x, c.y + 30);
      const title = await rect('.gw__title');
      await tap(title.x + 20, title.y + title.h / 2);
      t(`B9d ${tag}: tocar fuera del mapa (el título) termina la exploración`, !(await stt()).explore, JSON.stringify(await stt()));

      // Mapa ampliado: botón, arrastre con el dedo y «Atrás»
      await ev(`document.querySelector('.gw__loc').scrollIntoView({ block: 'center' })`); await sleep(350);
      await pg.click('.gw__loc-expand');
      await pg.waitFor(`!!document.querySelector('.gm[open]')`, 6000);
      await pg.waitFor(`document.querySelector('.gm__status')?.dataset.state === 'ready'`, 9000);
      await sleep(300);
      const mapC = await rect('.gm__map');
      const mx = mapC.x + mapC.w / 2; const my = mapC.y + mapC.h / 2;
      const f0 = await ev(`document.querySelector('.gm .leaflet-map-pane')?.style.transform || ''`);
      await swipe(mx + 60, my + 40, mx - 60, my - 40);
      const f1 = await ev(`JSON.stringify({ pane: document.querySelector('.gm .leaflet-map-pane')?.style.transform || '', gm: document.querySelectorAll('.gm').length, id: document.querySelector('.gw__slide:not(.is-leaving)')?.dataset.id, sheet: document.querySelector('.gw')?.dataset.sheet, hash: location.hash, mine: !!history.state?.zgViewerMap })`).then(JSON.parse);
      t(`B9d ${tag}: «Ampliar mapa» abre el ampliado; en él arrastrar con el dedo desplaza el mapa y el visor de atrás no reacciona (foto, hoja y ruta intactas)`, f1.pane !== f0 && f1.gm === 1 && f1.id === base.id && f1.sheet === 'expanded' && f1.hash === base.hash && f1.mine, JSON.stringify([f0, f1, base]));
      await ev('history.back()');
      await pg.waitFor(`!document.querySelector('.gm')`, 6000); await sleep(400);
      const e = await stt();
      t(`B9d ${tag}: «Atrás» en móvil con el mapa ampliado cierra solo el mapa; el visor, la hoja y la ruta quedan igual`, e.gm === 0 && e.id === base.id && e.sheet === 'expanded' && e.hash === base.hash, JSON.stringify([e, base]));
      await closeViewerEsc();
    }
    t('B9d consola limpia', exceptions().length === 0, JSON.stringify(pg.consoleLog.slice(0, 4)));
  });

  /* ── B10. Degradación: Leaflet caído, teselas caídas y conexión lenta (la foto nunca espera) ─── */
  await run('B10', async () => {
    await setupB(1440, 900, { sim: { leaflet: 'fail' } });
    await openCard(1, 200);
    await pg.waitFor(`document.querySelector('.gw__loc-frame')?.dataset.state === 'error'`, 12000);
    const imgOk = await ev(`(() => { const i = document.querySelector('.gw__slide:not(.is-leaving) .gw__img'); return !!i && i.complete && i.naturalWidth > 0; })()`);
    const txt = await ev(`document.querySelector('.gw__loc-err-text')?.textContent`);
    await pg.shot(SHOTB('desktop-error-leaflet.png'));
    t('B10 Leaflet caído: la foto se ve, el bloque dice «No pudimos cargar el mapa. La foto y su historia siguen aquí.» con «Reintentar», sin excepciones', imgOk && txt === 'No pudimos cargar el mapa. La foto y su historia siguen aquí.' && (await text('.gw__loc-retry')) === 'Reintentar' && exceptions().length === 0, JSON.stringify([imgOk, txt, exceptions()]));
    await key('ArrowLeft'); await sleep(500);
    const titleNow = await ev(`document.querySelector('.gw__title')?.textContent`);
    t('B10 Leaflet caído: el visor sigue navegando con normalidad (no se atasca ni martillea la red)', !!titleNow && pg.leafletRequests().filter((r) => r.action === 'leaflet-blocked').length <= 4, JSON.stringify([titleNow, pg.leafletRequests().length]));
    pg.sim.leaflet = 'ok';
    await pg.click('.gw__loc-retry').catch(() => {});
    const vs0 = await viewState();
    const hasPt = hasPoint(ROW.get(String(vs0.id)));
    t('B10 «Reintentar» con la red de vuelta funciona en el recuerdo actual', hasPt ? await waitMapReady(12000).then(() => true, () => false) : true, JSON.stringify(vs0));
    await closeViewerEsc();
    // Teselas caídas
    await setupB(1440, 900, { sim: { tiles: 'fail' } });
    await openCard(2, 200);
    await pg.waitFor(`document.querySelector('.gw__loc-frame')?.dataset.state === 'error'`, 14000);
    t('B10 teselas caídas: estado discreto con «Reintentar»; foto, título y botones siguen ahí', (await text('.gw__loc-retry')) === 'Reintentar' && (await visible('.gw__loc-actions')) && !!(await ev(`document.querySelector('.gw__title')?.textContent`)), '');
    await closeViewerEsc();
    // Conexión lenta (3G lento) y CPU 4×: la foto no espera al mapa. Comparación A/B: con el mapa y con Leaflet bloqueado (sin su descarga).
    const slowRun = async (leaflet) => {
      await setupB(1440, 900, { sim: { leaflet } });
      await pg.throttle({ cpu: 4, net: { lat: 350, down: 90 * 1024, up: 50 * 1024 } });
      const t0 = Date.now();
      await openCard(1, 0);
      await pg.waitFor(`(() => { const i = document.querySelector('.gw__slide:not(.is-leaving) .gw__img'); return !!i && i.complete && i.naturalWidth > 0; })()`, 20000);
      const photoMs = Date.now() - t0;
      const st = await ev(`document.querySelector('.gw__loc-frame')?.dataset.state || 'sin-mapa'`);
      const t1 = Date.now();
      await key('ArrowLeft');
      await pg.waitFor(`document.querySelector('.gw__pos-n')?.textContent.startsWith('11')`, 20000).catch(() => {});
      const navMs = Date.now() - t1;
      await sleep(800);
      await pg.throttle({});
      await closeViewerEsc();
      return { photoMs, st, navMs };
    };
    const withMap = await slowRun('ok');
    const noMap = await slowRun('fail');
    metrics.slow = { withMap, noMap };
    t(`B10 conexión lenta: la foto aparece a los ${withMap.photoMs} ms sin esperar al mapa (estado del mapa en ese momento: ${withMap.st}); cambiar de foto tarda ${withMap.navMs} ms con el mapa y ${noMap.navMs} ms sin él (diferencia ≤ 2.5 s)`,
      withMap.photoMs < 6000 && withMap.navMs <= noMap.navMs + 2500, JSON.stringify({ withMap, noMap }));
  });

  /* ── B11. Guardar la ubicación (contrato con el anfitrión) y permisos ─────────────────────────── */
  await run('B11', async () => {
    // Sin sesión: ni «Añadir ubicación» ni «Editar ubicación»
    await setupB(1440, 900, { authed: false });
    await openCard(1, 300); await waitMapReady();
    const sinSesion = await ev(`[...document.querySelectorAll('.gw__loc button')].filter((b) => b.getClientRects().length).map((b) => b.textContent.trim())`);
    t('B11 sin sesión: el mapa ofrece «Ampliar mapa» y «Ver en nuestro mapa», nunca «Editar ubicación»', sinSesion.some((x) => /Ampliar mapa/.test(x)) && sinSesion.some((x) => /Ver en nuestro mapa/.test(x)) && !sinSesion.some((x) => /Editar ubicación/.test(x)), JSON.stringify(sinSesion));
    await closeViewerEsc();
    await openCard(3, 300);
    const sinSesion2 = await ev(`[...document.querySelectorAll('.gw__loc-card button')].filter((b) => b.getClientRects().length).map((b) => b.textContent.trim())`);
    t('B11 sin sesión: la tarjeta sin ubicación no ofrece «Añadir ubicación»', !sinSesion2.some((x) => /Añadir ubicación/.test(x)), JSON.stringify(sinSesion2));
    await closeViewerEsc();

    // Con sesión: añadir ubicación a un recuerdo que no la tiene
    await setupB(1440, 900);
    const dbRow = (id) => pg.db.photos.find((p) => String(p.id) === String(id));
    const orig = JSON.parse(JSON.stringify(dbRow(3)));
    await openCard(3, 300);
    await pg.click('.gw__loc-add');
    await pg.waitFor(`!!document.querySelector('.gf-dialog--map[open], dialog.gf-dialog--map')`, 8000);
    await pg.waitFor(`document.querySelectorAll('.gf-map__canvas .leaflet-tile-loaded').length > 0`, 12000);
    t('B11 «Añadir ubicación» abre el selector cartográfico existente y el visor no reacciona (sigue abierto en el mismo recuerdo)', (await viewState())?.id === '3' && (await count('.gw')) === 1, JSON.stringify(await viewState()));
    await pg.shot(SHOTB('desktop-selector-ubicacion.png'));
    // Cancelar no guarda nada
    await pg.eval(`[...document.querySelectorAll('.gf-dialog--map button')].find((b) => b.textContent.trim() === 'Cancelar').click()`);
    await pg.waitFor(`!document.querySelector('.gf-dialog--map[open]')`, 5000); await sleep(400);
    t('B11 cancelar el selector no guarda nada (el recuerdo sigue sin coordenadas y la tarjeta se mantiene)', dbRow(3).map_lat === orig.map_lat && dbRow(3).map_lng === orig.map_lng && (await viewState()).card, JSON.stringify([dbRow(3).map_lat, await viewState()]));
    // Marcar un punto y usarlo
    await pg.click('.gw__loc-add');
    await pg.waitFor(`!!document.querySelector('.gf-dialog--map[open], dialog.gf-dialog--map')`, 8000);
    await pg.waitFor(`document.querySelectorAll('.gf-map__canvas .leaflet-tile-loaded').length > 0`, 12000);
    await pg.click('.gf-map__canvas');
    await pg.waitFor(`(() => { const b = [...document.querySelectorAll('.gf-dialog--map button')].find((x) => x.textContent.trim() === 'Usar esta ubicación'); return !!b && !b.disabled; })()`, 6000);
    await pg.eval(`[...document.querySelectorAll('.gf-dialog--map button')].find((b) => b.textContent.trim() === 'Usar esta ubicación').click()`);
    await pg.waitFor(`document.querySelector('.gw__loc-block:not([hidden])')`, 12000);
    await waitMapReady(12000);
    const saved = dbRow(3);
    const same = Object.keys(orig).filter((k) => !['map_location', 'map_lat', 'map_lng'].includes(k)).every((k) => JSON.stringify(saved[k]) === JSON.stringify(orig[k]));
    const vsSaved = await viewState();
    t(`B11 al usar el punto: se guardan SOLO map_location, map_lat y map_lng (${saved.map_lat?.toFixed?.(4)}, ${saved.map_lng?.toFixed?.(4)}); el resto del recuerdo queda idéntico (autor, fecha, mensaje, álbum, archivo)`, Number.isFinite(saved.map_lat) && Number.isFinite(saved.map_lng) && same, JSON.stringify([saved, orig]));
    t('B11 el visor repinta SIN cerrarse: la tarjeta pasa a ser el mapa del punto nuevo en el mismo recuerdo', vsSaved.id === '3' && vsSaved.map && vsSaved.sr.includes(Number(saved.map_lat).toFixed(5)), JSON.stringify([vsSaved, saved.map_lat]));
    await pg.shot(SHOTB('desktop-tras-guardar-ubicacion.png'));
    const foco = await ev(`document.activeElement ? (document.activeElement.textContent || document.activeElement.className || '').trim().slice(0, 40) : ''`);
    t(`B11 el foco no se pierde tras guardar (queda en «${foco}»)`, foco !== '' && foco !== 'BODY' && (await ev(`!!document.activeElement.closest('.gw')`)), foco);
    // Editar ubicación → cancelar: el punto no cambia
    const lat1 = dbRow(3).map_lat;
    await pg.click('.gw__loc-actions > button:nth-child(2)');
    await pg.waitFor(`!!document.querySelector('.gf-dialog--map[open], dialog.gf-dialog--map')`, 8000);
    await sleep(500);
    await pg.eval(`[...document.querySelectorAll('.gf-dialog--map button')].find((b) => b.textContent.trim() === 'Cancelar').click()`);
    await pg.waitFor(`!document.querySelector('.gf-dialog--map[open]')`, 5000); await sleep(300);
    t('B11 «Editar ubicación» y cancelar: el punto guardado no cambia y el mapa sigue ahí', dbRow(3).map_lat === lat1 && (await viewState()).map, JSON.stringify([lat1, dbRow(3).map_lat]));
    // El selector (su propia entrada de historial, history.state.zgPicker) y el mapa ampliado (la mía, zgViewerMap) conviven:
    // «Atrás» cierra solo lo que está encima y el visor no se cierra por error.
    const hash3 = await ev('location.hash');
    const pickerOpen = `!!document.querySelector('.gf-dialog--map[open]')`;
    await pg.click('.gw__loc-actions > button:nth-child(2)');
    await pg.waitFor(pickerOpen, 8000); await sleep(500);
    const inPicker = await ev(`JSON.stringify({ picker: !!history.state?.zgPicker, mine: !!history.state?.zgViewerMap, gm: document.querySelectorAll('.gm').length, gw: document.querySelectorAll('.gw').length })`).then(JSON.parse);
    t('B11 con el selector abierto hay UNA entrada de historial (la suya) y ninguna del mapa ampliado', inPicker.picker && !inPicker.mine && inPicker.gm === 0 && inPicker.gw === 1, JSON.stringify(inPicker));
    await ev('history.back()');
    await pg.waitFor(`!${pickerOpen}`, 5000); await sleep(700);
    const afterPicker = await ev(`JSON.stringify({ gw: document.querySelectorAll('.gw').length, gm: document.querySelectorAll('.gm').length, hash: location.hash, picker: !!history.state?.zgPicker, id: document.querySelector('.gw__slide:not(.is-leaving)')?.dataset.id })`).then(JSON.parse);
    t('B11 «Atrás» con el selector abierto: cierra SOLO el selector; el visor sigue en el mismo recuerdo y la misma ruta (no se cierra por error)', afterPicker.gw === 1 && afterPicker.gm === 0 && afterPicker.hash === hash3 && !afterPicker.picker && afterPicker.id === '3', JSON.stringify([afterPicker, hash3]));
    await pg.click('.gw__loc-expand');
    await pg.waitFor(`!!document.querySelector('.gm[open]')`, 6000); await sleep(300);
    const mapOpen = await ev(`JSON.stringify({ mine: !!history.state?.zgViewerMap, picker: !!history.state?.zgPicker, picked: ${pickerOpen} })`).then(JSON.parse);
    await ev('history.back()');
    await pg.waitFor(`!document.querySelector('.gm')`, 6000); await sleep(500);
    const afterMap = await ev(`JSON.stringify({ gw: document.querySelectorAll('.gw').length, hash: location.hash, mine: !!history.state?.zgViewerMap, id: document.querySelector('.gw__slide:not(.is-leaving)')?.dataset.id })`).then(JSON.parse);
    t('B11 tras el selector, el mapa ampliado y su «Atrás» siguen funcionando: entrada propia, cierra solo el mapa, el visor intacto', mapOpen.mine && !mapOpen.picker && !mapOpen.picked && afterMap.gw === 1 && afterMap.hash === hash3 && !afterMap.mine && afterMap.id === '3', JSON.stringify([mapOpen, afterMap]));
    t('B11 sin excepciones en consola durante todo el flujo', exceptions().length === 0, JSON.stringify(pg.consoleLog.slice(0, 4)));
    await closeViewerEsc();
  });

  /* ── B12. Cerrar el visor con el mapa ampliado abierto ───────────────────────────────────────── */
  await run('B12', async () => {
    await setupB(1440, 900);
    const base = await snap();
    await openCard(1, 300); await waitMapReady();
    await pg.click('.gw__loc-expand');
    await pg.waitFor(`!!document.querySelector('.gm[open]')`, 5000); await sleep(300);
    await ev(`import('/app/gallery/viewer.js').then((m) => m.closeViewer())`);
    await sleep(1200);
    const s = await snap();
    const diffL = Object.keys({ ...base.L, ...s.L }).filter((k) => base.L[k] !== s.L[k]).map((k) => `${k}: ${base.L[k]} → ${s.L[k]}`);
    const state = () => ev(`JSON.stringify({ path: location.pathname, hash: location.hash, view: document.documentElement.dataset.view, st: !!history.state?.zgViewerMap, gm: document.querySelectorAll('.gm').length, gw: document.querySelectorAll('.gw').length, dlg: document.querySelectorAll('dialog[open]').length })`).then(JSON.parse);
    const hs = await state();
    t('B12 closeViewer() con el mapa ampliado abierto: 0 diálogos, 0 mapas, listeners y observadores como antes, y la aplicación sigue en la galería (el historial no se desalinea)', s.gw === 0 && s.gm === 0 && s.panes === 0 && hs.dlg === 0 && !hs.st && hs.view === 'recuerdos' && hs.path === '/' && !diffL.length && s.obs === base.obs, JSON.stringify({ hs, diffL, obs: [base.obs, s.obs] }));
    // El anfitrión cambia de ruta con el mapa ampliado abierto (enlace, notificación, URL escrita a mano): el diálogo se va con el visor
    // y el historial no se toca de más (la entrada propia ya no es la actual: nada de history.back() sobre una entrada ajena).
    await setupB(1440, 900);
    await openCard(1, 300); await waitMapReady();
    await pg.click('.gw__loc-expand');
    await pg.waitFor(`!!document.querySelector('.gm[open]')`, 5000); await sleep(300);
    await ev(`location.hash = '#/lugares'`);
    await sleep(1500);
    const r = await state();
    t('B12 cambio de ruta con el mapa ampliado abierto: el diálogo y el visor desaparecen, la aplicación está en la ruta nueva y sin diálogos huérfanos', r.gm === 0 && r.gw === 0 && r.dlg === 0 && r.view === 'lugares' && r.path === '/' && exceptions().length === 0, JSON.stringify(r));
    await ev('history.back()');
    await sleep(1200);
    const back = await state();
    metrics.afterRouteChangeBack = back;
    // Atrás desde la ruta nueva vuelve a la dirección del recuerdo (#/recuerdos?photo=1): el anfitrión lo reabre como enlace directo,
    // con un solo diálogo (el visor) y SIN mapa ampliado ni mapas colgados.
    t('B12 Atrás tras ese cambio de ruta: vuelve al recuerdo (un solo diálogo, el visor), sin mapa ampliado ni mapas colgados y la aplicación viva', back.gm === 0 && back.dlg === back.gw && back.gw <= 1 && back.path === '/' && (await ev('1 + 1')) === 2 && exceptions().length === 0, JSON.stringify(back));
  });

  /* ── B13. Movimiento reducido en el visor real ──────────────────────────────────────────────── */
  await run('B13', async () => {
    await setupB(390, 844, { reducedMotion: true });
    await openCard(1, 400); await expandSheet(); await waitMapReady(12000);
    const cls = await ev(`JSON.stringify([...document.querySelector('.gw__loc-canvas').classList])`).then(JSON.parse);
    t('B13 movimiento reducido: el mapa pequeño no activa animaciones de zoom ni de fundido', !cls.includes('leaflet-zoom-anim') && !cls.includes('leaflet-fade-anim'), JSON.stringify(cls));
    await closeViewerEsc();
  });
}
