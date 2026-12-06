// Composición adaptable de pocos resultados (Misión 03.1, agente G): álbum con 1 foto, lugar con 2, mes con 4, búsqueda con 3 y con 6, combinación de
// filtros, 8, 9–12 (frontera) y «Todos» grande, en 320–2560 px. Un solo motor (grid.js + adaptive-layout.js) para todos los filtros y ámbitos.
// Uso:  node tests/e2e/gallery-adaptive.mjs        (capturas en .artifacts/runs/<ejecución>/g/)
// TODO es simulado: Supabase y sus imágenes salen del arnés (tests/e2e/lib/harness.mjs). Ninguna prueba toca datos ni credenciales reales.
// Chrome SIEMPRE con el candado compartido (un solo Chrome a la vez entre agentes).
import path from 'node:path';
import { launch, makePhotos, makeProfiles, REPO, outDir } from './lib/harness.mjs';
import { fewApplies, maxWidthFor, FEW } from '../../app/gallery/adaptive-layout.js';

const OUT = outDir('gallery-adaptive');
const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 500)}`); };
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;   // ONLY='^baja' node tests/e2e/gallery-adaptive.mjs → solo esos escenarios
const run = async (name, fn) => { if (ONLY && !ONLY.test(name)) return; try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };
const info = (s) => console.log(`     · ${s}`);

/* ── Datos: colecciones de tamaño y proporciones CONOCIDOS ───────────────────────────────────────
 * Cada álbum tiene su lugar, su mes y su texto; las proporciones se reparten por colección (vertical / horizontal / mezcla). */
const V = [0.75, 0.6667, 0.8, 0.5625, 0.7]; const H = [1.5, 1.7778, 1.3333, 1.6, 1.25]; const M = [1.5, 0.75, 1, 0.6667, 1.7778, 0.8, 1.25, 0.5625, 2.4, 0.7, 1.3333, 0.6];
const COLLECTIONS = [
  ['Uno vertical', [0.75], '2025-01'], ['Uno horizontal', [1.5], '2025-02'], ['Uno panorámica', [2.4], '2025-03'],
  ['Dos verticales', V.slice(0, 2), '2025-04'], ['Dos horizontales', H.slice(0, 2), '2025-05'], ['Dos mixtas', [0.75, 1.5], '2025-06'],
  ['Tres verticales', V.slice(0, 3), '2025-08'], ['Tres horizontales', H.slice(0, 3), '2025-09'], ['Tres mixtas', [1.5, 0.75, 1], '2025-10'],
  ['Cuatro verticales', V.slice(0, 4), '2025-11'], ['Cuatro horizontales', H.slice(0, 4), '2025-12'], ['Cuatro mixtas', [1.5, 0.75, 1, 0.6667], '2025-07'],
  ['Cinco mixtas', M.slice(0, 5), '2026-01'], ['Seis mixtas', M.slice(0, 6), '2026-02'], ['Siete mixtas', M.slice(0, 7), '2026-03'], ['Ocho mixtas', M.slice(0, 8), '2026-04'],
  ['Nueve mixtas', M.slice(0, 9), '2026-05'], ['Diez mixtas', M.slice(0, 10), '2026-06'], ['Doce mixtas', M.slice(0, 12), '2026-07'],
  ['Baja resolución', [0.75], '2026-08'],        // su original mide solo 300×400 px (ver `dataset`)
];
const RESTO = 40;                                                                   // «Todos» grande: ≥ 64 recuerdos
const total = COLLECTIONS.reduce((n, c) => n + c[1].length, 0) + RESTO;
const ratiosById = [];
const metaById = [];
for (const [name, ratios, month] of COLLECTIONS) ratios.forEach((r, i) => { ratiosById.push(r); metaById.push({ album: name, place: `Lugar ${name}`, date: `${month}-${String(10 + i).padStart(2, '0')}`, caption: name.startsWith('Ocho') ? (i < 5 ? 'brisa de la tarde' : 'sol de la mañana') : 'un día cualquiera' }); });
for (let i = 0; i < RESTO; i += 1) { ratiosById.push(M[i % M.length]); metaById.push({ album: null, place: `Resto ${i % 5}`, date: `2024-${String(1 + (i % 12)).padStart(2, '0')}-1${i % 9}`, caption: 'recuerdo suelto' }); }

function dataset(extra = {}) {
  const photos = makePhotos(total, { ratios: ratiosById, ext: 'png', albums: false, noDate: 0, noPlace: 0, unsafeEvery: 0, v2: 0.4, ...extra });
  return photos.map((p, i) => ({ ...p, ...metaById[i], ...(metaById[i].album === 'Baja resolución' ? { url: p.url.replace(/(?:v2-)?sim(\d+)-\d+x\d+\.png/, 'sim$1-300x400.png') } : {}), created_at: new Date(Date.UTC(2026, 0, 12) + i * 3600e3).toISOString(), map_location: null, map_lat: null, map_lng: null }));
}
const ratioStoreOf = (photos) => JSON.stringify(Object.fromEntries(photos.map((p) => { const m = /(\d+)x(\d+)/.exec(p.url); return [String(p.id), Math.round((Number(m[1]) / Number(m[2])) * 1000) / 1000]; })));

/* ── Utilidades dentro de la página ──────────────────────────────────────────────────────────── */
const GEOM = `(() => {
  const g = document.querySelector('.gg-grid'); if (!g) return JSON.stringify({ none: true, vw: innerWidth, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth });
  const box = g.getBoundingClientRect();
  const rows = [...g.querySelectorAll('.gg-card:not(.is-pending)')].map((c) => {
    const r = c.getBoundingClientRect(); const m = c.querySelector('.gg-card__media').getBoundingClientRect(); const img = c.querySelector('img');
    const band = c.querySelector('.gg-card__band');
    return { id: c.dataset.id, x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height, mw: m.width, mh: m.height, nat: img && img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0, natW: img ? img.naturalWidth : 0, fit: img ? getComputedStyle(img).objectFit : '', loaded: !!img && img.classList.contains('is-loaded'), band: c.dataset.band || '', bandShown: band ? getComputedStyle(band).display !== 'none' : false, hasInfo: !!band, alt: img ? img.alt : '', src: img ? (img.currentSrc || img.src) : '', opacity: Number(getComputedStyle(c).opacity), vis: getComputedStyle(c).visibility, tag: c.tagName, href: c.getAttribute('href') || '' };
  });
  const all = [...g.querySelectorAll('.gg-card')].map((c) => c.dataset.id);
  return JSON.stringify({ rows, all, box: { w: box.width, h: box.height, left: box.left, top: box.top }, vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, few: g.hasAttribute('data-few'), size: g.dataset.size, density: g.dataset.density, narrow: g.hasAttribute('data-narrow'), sy: scrollY, gh: parseFloat(g.style.height) || 0 });
})()`;
// naturalWidth de un <img> con srcset por descriptores `w` viene dividido por la densidad (≈ el ancho pedido): el tamaño REAL de lo descargado se mide
// cargando la misma URL (currentSrc, ya en caché) en un Image() sin srcset.
const INTRINSIC = `(async () => { const g = document.querySelector('.gg-grid'); const out = {}; await Promise.all([...g.querySelectorAll('.gg-card:not(.is-pending)')].map((c) => new Promise((res) => { const img = c.querySelector('img'); const u = img && (img.currentSrc || img.src); if (!u) return res(); const i = new Image(); i.onload = () => { out[c.dataset.id] = i.naturalWidth; res(); }; i.onerror = () => res(); i.src = u; }))); return JSON.stringify(out); })()`;
const geom = async (pg) => {
  const g = JSON.parse(await pg.eval(GEOM));
  if (g.rows) { const m = JSON.parse(await pg.eval(INTRINSIC)); for (const r of g.rows) if (m[r.id]) r.natW = m[r.id]; }
  return g;
};
const storeDo = (pg, code) => pg.eval(`import('/app/gallery/store.js').then(({ store }) => { ${code}; return true; })`);
const resultIds = (pg) => pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.getState().results.map((x) => String(x.id)))`);
const colsOf = (pg) => pg.eval(`import('/app/gallery/grid.js').then((m) => { const g = document.querySelector('.gg-grid'); return m.columnsFor(g.clientWidth, parseFloat(getComputedStyle(g).getPropertyValue('--gg-gap')) || 8, g.dataset.size, innerWidth); })`);
const COUNTER = `window.__layouts = 0; if (!window.__gcsPatched) { window.__gcsPatched = true; const o = window.getComputedStyle.bind(window); window.getComputedStyle = (el, p) => { try { if (el && el.classList && el.classList.contains('gg-masonry')) window.__layouts++; } catch (e) {} return o(el, p); }; }`;
const layouts = (pg) => pg.eval('window.__layouts');
const overlaps = (rows) => { for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) { const a = rows[i]; const b = rows[j]; if (a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1) return [a.id, b.id]; } return null; };
const waitCards = (pg, n, timeout = 12000) => pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length === ${n} && document.querySelectorAll('.gg-grid .gg-card.is-pending').length === 0`, timeout);
const isImageReq = (r) => r.method === 'GET' && /\/storage\/v1\/(object\/public|render\/image\/public)\//.test(r.path);
const isOriginalReq = (r) => /\/storage\/v1\/object\/public\//.test(r.path) && !/-(480|1440)\.webp$/i.test(r.path);

/* Escenarios: cómo se llega a cada colección (filtros, búsqueda, combinación y ámbitos abiertos: el mismo motor para todos). */
const FILTERS = [
  { key: 'album-1V', label: 'álbum con 1 foto (vertical)', n: 1, apply: `store.setQuery({ album: 'Uno vertical' })` },
  { key: 'album-1H', label: 'álbum con 1 foto (horizontal)', n: 1, apply: `store.setQuery({ album: 'Uno horizontal' })` },
  { key: 'lugar-2', label: 'lugar con 2 fotos', n: 2, apply: `store.setQuery({ place: 'Lugar Dos mixtas' })` },
  { key: 'lugar-2H', label: 'lugar con 2 fotos (horizontales)', n: 2, apply: `store.setQuery({ place: 'Lugar Dos horizontales' })` },
  { key: 'mes-4', label: 'mes con 4 fotos', n: 4, apply: `store.setQuery({ year: '2025', month: '7' })` },
  { key: 'busqueda-3', label: 'búsqueda con 3 fotos', n: 3, apply: `store.setQuery({ text: 'tres mixtas' })` },
  { key: 'busqueda-3V', label: 'búsqueda con 3 fotos (verticales)', n: 3, apply: `store.setQuery({ text: 'tres verticales' })` },
  { key: 'busqueda-6', label: 'búsqueda con 6 fotos', n: 6, apply: `store.setQuery({ text: 'seis mixtas' })` },
  { key: 'combo-5', label: 'combinación álbum + búsqueda (5)', n: 5, apply: `store.setQuery({ album: 'Ocho mixtas', text: 'brisa' })` },
  { key: 'ocho', label: 'álbum con 8', n: 8, apply: `store.setQuery({ album: 'Ocho mixtas' })` },
  { key: 'nueve', label: 'álbum con 9 (frontera)', n: 9, apply: `store.setQuery({ album: 'Nueve mixtas' })` },
  { key: 'diez', label: 'álbum con 10 (frontera)', n: 10, apply: `store.setQuery({ album: 'Diez mixtas' })` },
  { key: 'doce', label: 'álbum con 12 (frontera)', n: 12, apply: `store.setQuery({ album: 'Doce mixtas' })` },
  { key: 'ambito-album-1', label: 'ámbito álbum abierto (1 foto)', n: 1, apply: `store.openScope({ type: 'album', value: 'Uno panorámica' })`, undo: 'store.closeScope()' },
  { key: 'ambito-lugar-4', label: 'ámbito lugar abierto (4 fotos)', n: 4, apply: `store.openScope({ type: 'place', value: 'Lugar Cuatro horizontales' })`, undo: 'store.closeScope()' },
  { key: 'ambito-mes-3', label: 'ámbito mes abierto (3 fotos)', n: 3, apply: `store.openScope({ type: 'date', value: '2025-08' })`, undo: 'store.closeScope()' },
];

const WIDTHS = [[320, 640, true], [360, 800, true], [390, 844, true], [430, 932, true], [768, 1024, false], [1024, 768, false], [1280, 720, false], [1440, 900, false], [1920, 1080, false], [2560, 1440, false]];
const SHOT_WIDTHS = new Set([320, 390, 768, 1440, 1920, 2560]);
const SHOT_KEYS = new Set(['album-1V', 'album-1H', 'lugar-2', 'mes-4', 'busqueda-3', 'busqueda-3V', 'busqueda-6', 'combo-5', 'ocho', 'nueve', 'doce', 'ambito-lugar-4']);

/* ── Comprobaciones de una colección pequeña ─────────────────────────────────────────────────── */
async function checkFew(pg, label, g, n, { vw, phone, ids }) {
  const rows = g.rows;
  const cols = await colsOf(pg);
  const expectFew = fewApplies(n, { cols, phone });
  t(`${label}: ${n} tarjetas visibles`, rows.length === n, `${rows.length}`);
  t(`${label}: sin desbordamiento horizontal (${g.sw} ≤ ${g.cw})`, g.sw <= g.cw, `${g.sw} > ${g.cw}`);
  t(`${label}: orden del DOM = orden de la lista`, JSON.stringify(g.all) === JSON.stringify(ids), `${g.all.slice(0, 6)} vs ${ids.slice(0, 6)}`);
  t(`${label}: modo ${expectFew ? 'adaptable' : 'Masonry'} (${n} fotos, ${cols} columnas del Masonry)`, g.few === expectFew, `few=${g.few}`);
  if (!rows.length) return;
  const ov = overlaps(rows);
  t(`${label}: sin solapes`, !ov, ov && ov.join(' x '));
  const left = Math.min(...rows.map((r) => r.x)); const right = Math.max(...rows.map((r) => r.x + r.w));
  t(`${label}: nada cortado (dentro del mosaico y de la pantalla)`, left >= -0.5 && right <= g.box.w + 0.5 && g.box.left + left >= -0.5 && g.box.left + right <= g.vw + 0.5, `${left}..${right} de ${g.box.w}`);
  const bad = rows.filter((r) => r.nat > 0).filter((r) => Math.abs(r.mw / r.mh - r.nat) / r.nat > 0.03);
  t(`${label}: proporciones exactas (±3 % de la foto real)`, !bad.length && rows.some((r) => r.nat > 0), bad.slice(0, 2).map((r) => `${r.id}: ${(r.mw / r.mh).toFixed(3)} vs ${r.nat.toFixed(3)}`).join('; '));
  t(`${label}: ninguna foto con object-fit: cover`, rows.every((r) => r.fit !== 'cover'));
  t(`${label}: tarjetas visibles y con fotos cargadas`, rows.every((r) => r.vis === 'visible' && r.opacity > 0.99 && r.loaded), rows.filter((r) => !(r.vis === 'visible' && r.opacity > 0.99 && r.loaded)).map((r) => r.id).join());
  t(`${label}: cada tarjeta es un enlace con nombre accesible y ≥ 44 px de alto/ancho`, rows.every((r) => r.tag === 'A' && /recuerdos\?photo=/.test(r.href) && r.alt.length > 0 && r.mw >= 44 && r.mh >= 44), '');
  if (expectFew) {
    const centered = Math.abs(left - (g.box.w - right));
    t(`${label}: conjunto centrado (Δ ${centered.toFixed(2)} px ≤ 2)`, centered <= 2, `${left} / ${g.box.w - right}`);
    const minW = phone ? 120 : Math.min(n <= 2 ? FEW.minW.few : FEW.minW.many, g.box.w * 0.42) - 1;
    const tooSmall = rows.filter((r) => r.mw < minW);
    t(`${label}: ninguna tarjeta por debajo del mínimo (${minW.toFixed(0)} px)`, !tooSmall.length, tooSmall.map((r) => `${r.id}:${r.mw.toFixed(0)}`).join());
    if (n === 1) {
      const r = rows[0]; const ratio = r.mw / r.mh;
      const cap = phone ? g.box.w : maxWidthFor(ratio) * (g.size === 'wide' ? 1.15 : 1);
      t(`${label}: una foto ≤ ${cap.toFixed(0)} px de ancho (${r.mw.toFixed(0)}), proporción original y limitada por la altura (${r.mh.toFixed(0)} ≤ ${(0.94 * Math.max(FEW.minHeight, g.vh - 150)).toFixed(0)})`,
        r.mw <= cap + 1 && r.mh <= g.vh, `${r.mw}x${r.mh}`);
      if (!phone && vw >= 1024) t(`${label}: una foto más grande que en el Masonry (${r.mw.toFixed(0)} > 230 px)`, r.mw > 230, `${r.mw}`);
      if (!phone && g.vh >= 900 && g.sy === 0) t(`${label}: la foto entera se ve sin desplazar (borde inferior ${(g.box.top + r.y + r.h).toFixed(0)} ≤ ${g.vh} px)`, g.box.top + r.y + r.h <= g.vh + 1, `${g.box.top + r.y + r.h}`);
    }
    if (n >= 2 && n <= 4) {
      t(`${label}: composición dentro de la pantalla en alto (${g.gh} px)`, phone || g.gh <= g.vh, `${g.gh} > ${g.vh}`);
    }
    const infoRows = rows.filter((r) => r.hasInfo);
    if (n <= 4 && infoRows.length) t(`${label}: la información del recuerdo se conserva (franja visible en ${infoRows.filter((r) => r.bandShown).length}/${infoRows.length})`, infoRows.every((r) => r.bandShown), infoRows.filter((r) => !r.bandShown).map((r) => `${r.id}:${r.band}`).join());
  } else {
    t(`${label}: Masonry habitual (sin modo adaptable)`, !g.few && Math.abs(left) <= 1, `x0=${left}`);
  }
}

/* ═══════════════════════ 1. Barrido de anchos y escenarios ═══════════════════════ */
const photos = dataset();
const ratioStore = ratioStoreOf(photos);
const allIds = photos.map((p) => String(p.id));
let pg = await launch({ photos, profiles: makeProfiles(), authed: true });
const todos = {};                                                                     // posiciones de «Todos» por ancho, para comparar al volver
try {
  await pg.prepare({ storage: { 'zamge.gallery.ratio.v2': ratioStore }, script: COUNTER });
  for (const [w, h, mobile] of WIDTHS) {
    const phone = w < 480;
    await run(`ancho ${w}`, async () => {
      await pg.viewport(w, h, { dpr: mobile ? 2 : 1, mobile });
      await pg.goto('/#/recuerdos');
      await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 8`, 20000);
      await pg.sleep(900);
      // Las imágenes lejanas se cargan al acercarse (carga diferida) y su primera medición puede mover 1 px una tarjeta de baja altura: se carga todo lo
      // que se compara ANTES de tomar la referencia (si no, esa medición diferida contaminaría la comparación «igual que antes»).
      for (const y of [600, 1400, 2200, 3000, 1500, 0]) { await pg.eval(`window.scrollTo(0, ${y})`); await pg.sleep(250); }
      await pg.sleep(500);
      const base = await geom(pg);
      todos[w] = base.rows.slice(0, 30).map((r) => [r.id, Math.round(r.x * 10) / 10, Math.round(r.y * 10) / 10, Math.round(r.w * 10) / 10, Math.round(r.h * 10) / 10]);
      t(`${w}: «Todos» (${allIds.length} recuerdos) es el Masonry habitual (sin modo adaptable) y no desborda`, !base.few && base.sw <= base.cw && base.rows.length >= 20, `few=${base.few} sw=${base.sw}`);
      if (SHOT_WIDTHS.has(w)) await pg.shot(path.join(OUT, `${w}-todos.png`));

      for (const f of FILTERS) {
        const label = `${w} · ${f.label}`;
        await pg.eval(`window.scrollTo(0, 0)`);
        pg.clearRequests();
        await pg.eval(`window.__layouts = 0`);
        const before = (await pg.eval('window.__perf.long.length'));
        await storeDo(pg, f.apply);
        let ok = true;
        try { await waitCards(pg, f.n, 12000); } catch { ok = false; }
        await pg.sleep(700);
        const g = await geom(pg);
        const n1 = await layouts(pg);
        const ids = await resultIds(pg);
        if (!ok) { t(`${label}: aparecen ${f.n} tarjetas`, false, `${g.rows?.length ?? 0} visibles`); await storeDo(pg, f.undo || 'store.clearFilters()'); continue; }
        await checkFew(pg, label, g, f.n, { vw: w, phone, ids });
        t(`${label}: recálculos acotados al cambiar de filtro (${n1} ≤ ${f.n + 8})`, n1 <= f.n + 8, `${n1}`);

        // Imágenes: solo miniaturas; el tamaño pedido cubre lo que se muestra (sin pedir originales ni ampliar)
        const imgs = pg.requests.filter(isImageReq);
        const originals = imgs.filter(isOriginalReq);
        t(`${label}: ${imgs.length} peticiones de imagen, ninguna del original`, originals.length === 0, originals.slice(0, 2).map((r) => r.path).join());
        const dpr = mobile ? 2 : 1;
        const sharp = g.rows.filter((r) => r.natW > 0).filter((r) => r.natW < Math.min(r.mw * dpr, 1200) * 0.9);
        t(`${label}: la miniatura cargada cubre el tamaño mostrado (${g.rows.filter((r) => r.natW > 0).length} fotos, ninguna borrosa)`, !sharp.length, sharp.map((r) => `${r.id}: ${r.natW}px para ${r.mw.toFixed(0)}x${dpr}`).join());
        const heavy = g.rows.filter((r) => r.natW > Math.max(480, r.mw * dpr * 2.6) && r.natW > 640);
        t(`${label}: sin descargar más píxeles de los necesarios`, !heavy.length, heavy.map((r) => `${r.id}: ${r.natW}px para ${r.mw.toFixed(0)}`).join());

        // Scroll: ningún recálculo (la composición no se toca mientras se desplaza)
        const lay0 = await layouts(pg);
        for (const y of [150, 400, 150, 0]) { await pg.eval(`window.scrollTo(0, ${y})`); await pg.sleep(120); }
        const lay1 = await layouts(pg);
        t(`${label}: 0 recálculos durante el scroll`, lay1 === lay0, `${lay1 - lay0}`);
        const long = (await pg.eval('window.__perf.long')).slice(before).filter(([, d]) => d >= 200);
        t(`${label}: sin tareas largas ≥ 200 ms`, long.length === 0, JSON.stringify(long));
        if (SHOT_WIDTHS.has(w) && SHOT_KEYS.has(f.key)) await pg.shot(path.join(OUT, `${w}-${f.key}.png`));
        await storeDo(pg, f.undo || 'store.clearFilters()');
        await pg.sleep(350);
      }

      // Cero resultados: el estado vacío existente
      await storeDo(pg, `store.setQuery({ text: 'zzzzqq' })`);
      await pg.sleep(700);
      t(`${w}: 0 resultados conserva el estado vacío («No encontramos…») sin tarjetas`, await pg.eval(`/No encontramos recuerdos/.test(document.querySelector('.gv-state__title')?.textContent || '') && !document.querySelector('.gg-grid .gg-card')`));
      t(`${w}: 0 resultados sin desbordamiento horizontal`, await pg.eval(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
      await storeDo(pg, 'store.clearFilters()');
      await waitCards(pg, 8).catch(() => {});                                         // al menos la primera tanda
      await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 20`, 15000);
      await pg.sleep(1000);

      // Volver a «Todos»: el Masonry reaparece igual que antes
      const back = await geom(pg);
      const was = new Map(todos[w].map((r) => [r[0], r]));
      const diffs = back.rows.filter((r) => was.has(r.id)).filter((r) => { const o = was.get(r.id); return Math.abs(r.x - o[1]) > 0.6 || Math.abs(r.y - o[2]) > 0.6 || Math.abs(r.w - o[3]) > 0.6 || Math.abs(r.h - o[4]) > 0.6; });
      const common = back.rows.filter((r) => was.has(r.id)).length;
      t(`${w}: al volver a «Todos» el Masonry es idéntico al de antes (${common} tarjetas comparadas)`, !back.few && common >= 20 && diffs.length === 0, diffs.slice(0, 3).map((r) => `${r.id}: ${r.x.toFixed(1)},${r.y.toFixed(1)} ${r.w.toFixed(1)}x${r.h.toFixed(1)} vs ${was.get(r.id)}`).join('; '));
      t(`${w}: «Todos» al volver sin desbordamiento horizontal`, back.sw <= back.cw);
    });
  }
  await run('consola limpia', async () => {
    const bad = pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text));
    t('consola limpia en todos los tamaños', bad.length === 0, JSON.stringify(bad.slice(0, 3)));
  });
} finally { await pg.close(); }

/* ═══════════════════════ 2. Densidad («Compacta»/«Amplia») y vista detallada ═══════════════════════ */
pg = await launch({ photos, profiles: makeProfiles(), authed: true });
try {
  await pg.prepare({ storage: { 'zamge.gallery.ratio.v2': ratioStore }, script: COUNTER });
  await pg.viewport(1440, 900, { dpr: 1 });
  await pg.goto('/#/recuerdos');
  await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 8`, 20000);
  await run('densidad', async () => {
    await storeDo(pg, `store.setQuery({ album: 'Uno horizontal' })`); await waitCards(pg, 1); await pg.sleep(500);
    const compact = (await geom(pg)).rows[0];
    await pg.click('[data-ctl="view"]'); await pg.sleep(300); await pg.click('#gv-pop-view [data-value="wide"]'); await pg.sleep(900);   // el menú sigue abierto tras elegir
    const wide = await geom(pg);
    t(`«Amplia» da una foto algo mayor que «Compacta» (${wide.rows[0].mw.toFixed(0)} > ${compact.mw.toFixed(0)} px)`, wide.rows[0].mw > compact.mw + 20 && wide.few, `${wide.rows[0].mw} / ${compact.mw}`);
    await pg.click('#gv-pop-view [data-value="detailed"]'); await pg.sleep(900);
    const det = await geom(pg);
    t(`vista detallada: la tarjeta suma la información bajo la foto (alto ${det.rows[0].h.toFixed(0)} = foto ${det.rows[0].mh.toFixed(0)} + 46)`, Math.abs(det.rows[0].h - det.rows[0].mh - 46) <= 1 && det.few, `${det.rows[0].h} ${det.rows[0].mh}`);
    await storeDo(pg, `store.setQuery({ album: 'Cuatro mixtas' })`); await waitCards(pg, 4); await pg.sleep(600);
    const d4 = await geom(pg);
    t('vista detallada con 4 fotos: sin solapes y centrado', !overlaps(d4.rows) && Math.abs(Math.min(...d4.rows.map((r) => r.x)) - (d4.box.w - Math.max(...d4.rows.map((r) => r.x + r.w)))) <= 2);
    await pg.click('#gv-pop-view [data-value="clean"]'); await pg.click('#gv-pop-view [data-value="compact"]'); await pg.sleep(600);
    await pg.press('Escape', { vk: 27 }); await pg.sleep(200);
    await storeDo(pg, 'store.clearFilters()');
  });
} finally { await pg.close(); }

/* ═══════════════════════ 2b. Foto de baja resolución: no se amplía sobre sus píxeles ═══════════════════════ */
pg = await launch({ photos, profiles: makeProfiles(), authed: true });
try {
  await pg.prepare({ storage: { 'zamge.gallery.ratio.v2': ratioStore } });
  for (const [w, h, mobile] of [[1440, 900, false], [390, 844, true]]) {
    await run(`baja resolución ${w}`, async () => {
      await pg.viewport(w, h, { dpr: mobile ? 2 : 1, mobile });
      await pg.goto('/#/recuerdos');
      await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 8`, 20000);
      await storeDo(pg, `store.setQuery({ album: 'Baja resolución' })`);
      await waitCards(pg, 1); await pg.sleep(1800);
      const g = await geom(pg); const r = g.rows[0];
      info(`${w}: original 300×400 → foto mostrada ${r.mw.toFixed(0)}×${r.mh.toFixed(0)} (imagen de ${r.natW} px)`);
      t(`${w}: la foto de 300 px de ancho se muestra a ≤ 300 px CSS (${r.mw.toFixed(0)}), sin ampliarla y quedar borrosa`, r.mw <= 301 && r.mw >= 200 && g.few, `${r.mw}`);
      t(`${w}: se descargó la imagen real de ${r.natW} px, no un original`, r.natW >= 290 && r.natW <= 301, `${r.natW}`);
      await pg.sleep(900);
      const g2 = await geom(pg);
      t(`${w}: tras cargar no vuelve a cambiar de tamaño`, Math.abs(g2.rows[0].mw - r.mw) <= 0.5 && Math.abs(g2.rows[0].x - r.x) <= 0.5, `${g2.rows[0].mw} vs ${r.mw}`);
      await storeDo(pg, 'store.clearFilters()');
    });
  }
} finally { await pg.close(); }

/* ═══════════════════════ 3. Proporciones desconocidas (primera visita): una sola composición, sin que las tarjetas «bailen» ═══════════════════════ */
for (const [w, h, mobile, name] of [[1440, 900, false, '1440'], [390, 844, true, '390']]) {
  pg = await launch({ photos, profiles: makeProfiles(), authed: true });
  try {
    await pg.prepare({ script: COUNTER });                                           // SIN caché de proporciones
    await pg.viewport(w, h, { dpr: mobile ? 2 : 1, mobile });
    await pg.goto('/#/recuerdos');
    await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 4`, 20000);
    await run(`desconocidas ${name}`, async () => {
      await pg.eval(`window.__samples = []; window.__sampler = setInterval(() => { const g = document.querySelector('.gg-grid'); if (!g) return; window.__samples.push({ total: g.querySelectorAll('.gg-card').length, vis: [...g.querySelectorAll('.gg-card:not(.is-pending)')].map((c) => { const r = c.getBoundingClientRect(); return [c.dataset.id, Math.round(r.left), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)]; }) }); }, 40); true`);
      await storeDo(pg, `store.setQuery({ album: 'Cuatro mixtas' })`);
      await pg.sleep(3000);
      await pg.eval(`clearInterval(window.__sampler)`);
      const all = JSON.parse(await pg.eval('JSON.stringify(window.__samples)'));
      const samples = all.filter((s) => s.total === 4);                                  // solo cuando el mosaico ya monta justo las 4 del álbum
      const counts = samples.map((s) => s.vis.length);
      // entre «ninguna visible» y «las 4 visibles» no debe haber una versión intermedia de 1–3 tarjetas
      t(`${name}: las 4 fotos se revelan juntas (${samples.length} muestras: ${[...new Set(counts)].join('/')} visibles)`, samples.length > 0 && counts.every((c) => c === 0 || c === 4) && counts.includes(4), JSON.stringify(counts));
      const settled = samples.filter((s) => s.vis.length === 4);
      let moved = 0;
      for (const s of settled) for (const c of s.vis) { const o = settled[0].vis.find((x) => x[0] === c[0]); if (!o || Math.abs(o[1] - c[1]) > 1 || Math.abs(o[2] - c[2]) > 1 || Math.abs(o[3] - c[3]) > 1) moved += 1; }
      t(`${name}: una vez reveladas, ninguna tarjeta se mueve ni cambia de tamaño (${moved} cambios en ${settled.length} muestras)`, moved === 0, `${moved}`);
      const g = await geom(pg);
      t(`${name}: composición final adaptable y centrada`, g.few && Math.abs(Math.min(...g.rows.map((r) => r.x)) - (g.box.w - Math.max(...g.rows.map((r) => r.x + r.w)))) <= 2 && g.sw <= g.cw);
    });
  } finally { await pg.close(); }
}

/* ═══════════════════════ 4. Movimiento reducido ═══════════════════════ */
pg = await launch({ photos, profiles: makeProfiles(), authed: true });
try {
  await pg.prepare({ storage: { 'zamge.gallery.ratio.v2': ratioStore }, reducedMotion: true, script: COUNTER });
  await pg.viewport(1440, 900, { dpr: 1 });
  await pg.goto('/#/recuerdos');
  await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 8`, 20000);
  await run('movimiento reducido', async () => {
    await storeDo(pg, `store.setQuery({ album: 'Dos mixtas' })`);
    await pg.sleep(120);
    const anims = await pg.eval(`document.getAnimations().filter((a) => a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('.gg-grid') && a.playState === 'running').length`);
    t(`movimiento reducido: ninguna animación de tarjetas en curso (${anims})`, anims === 0, `${anims}`);
    await waitCards(pg, 2); await pg.sleep(300);
    const g = await geom(pg);
    t('movimiento reducido: composición correcta y visible al instante', g.few && g.rows.every((r) => r.opacity > 0.99));
  });
} finally { await pg.close(); }

/* ═══════════════════════ 5. Fotos REALES (rostros): capturas para inspección visual ═══════════════════════ */
{
  const real = makePhotos(40, { real: true, albums: false, noDate: 0, noPlace: 0, unsafeEvery: 0 }).map((p, i) => {
    const grp = i < 1 ? 'Real uno' : i < 3 ? 'Real dos' : i < 6 ? 'Real tres' : i < 10 ? 'Real cuatro' : i < 16 ? 'Real seis' : null;
    return { ...p, album: grp, place: grp ? 'Mosquera' : 'Funza', date: `2025-0${1 + (i % 9)}-1${i % 9}`, caption: null, map_location: null, map_lat: null, map_lng: null };
  });
  pg = await launch({ photos: real, profiles: makeProfiles(), authed: true });
  try {
    await pg.prepare({});
    for (const [w, h, mobile] of [[1440, 900, false], [390, 844, true]]) {
      await pg.viewport(w, h, { dpr: mobile ? 2 : 1, mobile });
      await pg.goto('/#/recuerdos');
      await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 8`, 25000);
      for (const [name, n] of [['Real uno', 1], ['Real dos', 2], ['Real tres', 3], ['Real cuatro', 4], ['Real seis', 6]]) {
        await run(`reales ${w} ${name}`, async () => {
          await storeDo(pg, `store.setQuery({ album: ${JSON.stringify(name)} })`);
          await waitCards(pg, n, 20000); await pg.sleep(900);
          const g = await geom(pg);
          t(`${w} fotos reales «${name}»: ${n} tarjetas, sin desbordamiento y sin recortes (contain)`, g.rows.length === n && g.sw <= g.cw && g.rows.every((r) => r.fit !== 'cover'), `${g.rows.length}`);
          await pg.shot(path.join(OUT, `real-${w}-${n}.png`));
          await storeDo(pg, 'store.clearFilters()'); await pg.sleep(300);
        });
      }
    }
  } finally { await pg.close(); }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones correctas`);
if (failed.length) { console.log('FALLAN:'); for (const f of failed.slice(0, 40)) console.log(` - ${f.name}`); process.exit(1); }
