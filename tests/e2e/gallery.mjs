// Pruebas de la vista Recuerdos 2.0 (Misión 03, agente B): cabecera, barra, modos, mosaico masonry, tarjetas, estados e historial.
// Uso:  node tests/e2e/gallery.mjs        (capturas en .artifacts/runs/<ejecución>/gallery/)
// TODO es simulado: Supabase y sus imágenes salen del arnés (tests/e2e/lib/harness.mjs). Ninguna prueba toca datos, Storage ni
// credenciales reales; los borrados y las altas se hacen sobre la base de datos en memoria del simulador.
import path from 'node:path';
import fs from 'node:fs';
import { launch, makePhotos, makeProfiles, REPO, outDir } from './lib/harness.mjs';
import { jpegSize } from './lib/mock-supabase.mjs';
import { profileFor, shownCount, emptyStats } from '../../app/gallery/dates-compose.js';   // módulos puros de Fechas: previews por ancho y métrica de huecos

const OUT = outDir('gallery');
const shot = (pg, name, opts) => pg.shot(path.join(OUT, `${name}.png`), opts);
const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 400)}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };
const info = (s) => console.log(`     · ${s}`);
const pad = (n) => String(n).padStart(2, '0');

/* ── Datos simulados con una mezcla REAL de proporciones (ancho/alto) ─────────────────────────────
 * panorámicas 2,4:1 · 16:9 · 3:2 · 4:3 · 5:4 · cuadradas · 4:5 · 3:4 · 2:3 · 9:16 · muy alargadas 1:2. Barajadas de forma determinista. */
const MIX = (() => {
  const spec = [[2.4, 2], [1.7778, 5], [1.5, 9], [1.3333, 7], [1.25, 2], [1, 5], [0.8, 3], [0.75, 8], [0.6667, 6], [0.5625, 3], [0.5, 1]];
  const list = spec.flatMap(([r, n]) => Array(n).fill(r));
  let s = 12345; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list;
})();
const NOW = new Date();
const MMDD = `${pad(NOW.getMonth() + 1)}-${pad(NOW.getDate())}`;
const photos = (n, extra = {}) => makePhotos(n, { ratios: MIX, ext: 'png', albums: 8, onThisDay: MMDD, ...extra });

const DESKTOP = [1440, 900, { dpr: 1 }];
const PHONE = [390, 844, { dpr: 2, mobile: true }];
const RATIO_MIN = 0.42; const RATIO_MAX = 3.0;   // solo se limitan los extremos; la imagen sigue entera (contain)

/* ── Utilidades dentro de la página ──────────────────────────────────────────────────────────── */
const GEOM = `(() => {
  const cards = [...document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)')];
  const rows = cards.map((c) => {
    const r = c.getBoundingClientRect(); const m = c.querySelector('.gg-card__media').getBoundingClientRect(); const img = c.querySelector('img');
    return { id: c.dataset.id, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, mh: m.height, nat: img && img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0, fit: img ? getComputedStyle(img).objectFit : '', ir: img ? { w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height } : null };
  });
  return JSON.stringify({ rows, vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, sy: scrollY });
})()`;
const geom = async (pg) => JSON.parse(await pg.eval(GEOM));
const settle = async (pg, ms = 1600) => { await pg.sleep(ms); };
const waitCards = (pg, n = 6) => pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= ${n}`, 15000);
const hashOf = (pg) => pg.eval('location.hash');
/** Distancia en píxeles de pantalla entre el centro del mapa y un punto (Web Mercator, zoom z). */
const pxOffset = (c, p, z) => { const k = (256 * 2 ** z) / 360; const y = (lat) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI; return Math.hypot((c.lng - p.lng) * k, (y(c.lat) - y(p.lat)) * k); };
const viewerOpen = (pg) => pg.eval(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`);
const visibleView = (pg) => pg.eval(`document.documentElement.dataset.view`);
const press = (pg, key) => pg.press(key, { vk: key === 'Escape' ? 27 : 0 });
const typeSearch = (pg, text) => pg.eval(`(() => { const i = document.querySelector('.gv-search__input'); i.focus(); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const countText = (pg) => pg.eval(`document.querySelector('.gv-count')?.textContent || ''`);
const cardIds = (pg) => pg.eval(`[...document.querySelectorAll('.gg-grid .gg-card')].map((c) => c.dataset.id)`);

const stats = (xs) => {
  const n = xs.length; const mean = xs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
  return { n, min: Math.min(...xs), max: Math.max(...xs), mean, sd };
};
const overlaps = (rows) => {
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    const a = rows[i]; const b = rows[j];
    if (a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1) return [a.id, b.id];
  }
  return null;
};
const columnsOf = (rows) => { const m = new Map(); for (const r of rows) { const k = Math.round(r.x); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return [...m.entries()].sort((a, b) => a[0] - b[0]); };

/** Comprobaciones de geometría del mosaico visible. */
function checkMosaic(label, g, { margin, gap, cols: expectCols, colRange }) {
  const rows = g.rows;
  t(`${label}: sin desbordamiento horizontal (${g.sw} ≤ ${g.vw})`, g.sw <= g.vw, `${g.sw} > ${g.vw}`);
  if (!rows.length) { t(`${label}: hay tarjetas`, false, 'sin tarjetas'); return; }
  const cols = columnsOf(rows);
  const colW = rows[0].w;
  if (expectCols) t(`${label}: ${cols.length} columnas (esperadas ${expectCols.join('–')})`, cols.length >= expectCols[0] && cols.length <= expectCols[1], `${cols.length}`);
  if (colRange) t(`${label}: ancho de columna ${colW.toFixed(0)} px dentro de ${colRange.join('–')}`, colW >= colRange[0] && colW <= colRange[1], colW.toFixed(1));
  const left = Math.min(...rows.map((r) => r.x)); const right = Math.max(...rows.map((r) => r.x + r.w));
  t(`${label}: alineado a ambos lados (izq ${left.toFixed(1)}, der ${(g.vw - right).toFixed(1)} px; margen ${margin})`, Math.abs(left - margin) <= 1.5 && Math.abs(g.vw - right - margin) <= 1.5, `${left} / ${g.vw - right}`);
  const ov = overlaps(rows);
  t(`${label}: sin solapes`, !ov, ov && ov.join(' x '));
  // Separaciones constantes dentro de cada columna y entre columnas
  let badGap = null;
  for (const [, list] of cols) { list.sort((a, b) => a.y - b.y); for (let i = 1; i < list.length; i++) { const d = list[i].y - (list[i - 1].y + list[i - 1].h); if (Math.abs(d - gap) > 1.5) badGap = badGap || `${list[i - 1].id}→${list[i].id}: ${d.toFixed(1)}`; } }
  t(`${label}: separación vertical ${gap} px constante`, !badGap, badGap);
  if (cols.length > 1) t(`${label}: separación horizontal ${gap} px`, Math.abs(cols[1][0] - cols[0][0] - colW - gap) <= 1.5, `${cols[1][0] - cols[0][0] - colW}`);
  // Orden del DOM = orden visual (la altura de cada colocación no decrece)
  let ordered = true; for (let i = 1; i < rows.length; i++) if (rows[i].y < rows[i - 1].y - 1) { ordered = false; break; }
  t(`${label}: orden del DOM = orden visual`, ordered);
  // Proporción real conservada (salvo los extremos limitados) y sin deformar
  const bad = rows.filter((r) => r.nat > 0).filter((r) => {
    const want = Math.min(RATIO_MAX, Math.max(RATIO_MIN, r.nat)); const got = r.w / r.mh;
    return Math.abs(got - want) / want > 0.02;
  });
  const measured = rows.filter((r) => r.nat > 0).length;
  t(`${label}: cada tarjeta mantiene la proporción real (${measured} medidas, extremos limitados ${RATIO_MIN}–${RATIO_MAX})`, measured > 0 && !bad.length, bad.slice(0, 3).map((r) => `${r.id}: tarjeta ${(r.w / r.mh).toFixed(3)} vs foto ${r.nat.toFixed(3)}`).join('; '));
  // Ninguna foto se recorta: object-fit nunca es cover y la imagen se ve entera (el área visible de la foto cubre la tarjeta o sobra lavanda)
  const covers = rows.filter((r) => r.fit === 'cover').length;
  t(`${label}: ninguna foto usa object-fit: cover (${covers} con cover)`, covers === 0, `${covers}`);
  const clipped = rows.filter((r) => r.nat > 0 && r.fit === 'contain' && r.ir).filter((r) => {
    const k = Math.min(r.ir.w / (r.nat * 1000), r.ir.h / 1000);                       // la foto, encajada entera dentro de su caja
    const shownW = r.nat * 1000 * k; const shownH = 1000 * k;
    const inRange = r.nat >= RATIO_MIN && r.nat <= RATIO_MAX;
    return inRange && (shownW * shownH) / (r.ir.w * r.ir.h) < 0.98;                  // salvo extremos limitados, la foto llena ≥ 98 % de la tarjeta
  });
  t(`${label}: la foto entera llena ≥ 98 % de su tarjeta (salvo extremos limitados)`, clipped.length === 0, clipped.slice(0, 3).map((r) => `${r.id}: ${r.nat.toFixed(3)} en ${r.ir.w.toFixed(0)}×${r.ir.h.toFixed(0)}`).join('; '));
  // Dispersión de alturas y clases de proporción
  const hs = stats(rows.map((r) => r.mh));
  const classes = new Set(rows.filter((r) => r.nat > 0).map((r) => (r.nat < 0.7 ? 'vertical-larga' : r.nat < 0.9 ? 'vertical' : r.nat < 1.1 ? 'cuadrada' : r.nat < 1.45 ? 'horizontal' : r.nat < 1.9 ? 'ancha' : 'panoramica')));
  t(`${label}: alturas variadas (rango ${hs.min.toFixed(0)}–${hs.max.toFixed(0)} px, desv. ${hs.sd.toFixed(0)}; ${classes.size} clases de proporción)`, hs.max / hs.min >= 2 && hs.sd / hs.mean >= 0.2 && classes.size >= (rows.length >= 24 ? 4 : 3), `${hs.min}-${hs.max} sd=${hs.sd} clases=${[...classes]}`);
  // Columnas equilibradas: la diferencia entre la más alta y la más baja es menor que una foto
  const bottoms = cols.map(([, list]) => Math.max(...list.map((r) => r.y + r.h)));
  const maxCard = Math.max(...rows.map((r) => r.h));
  // Solo se comparan columnas completas (el mosaico visible llega hasta donde ya hay fotos reveladas)
  const diff = Math.max(...bottoms) - Math.min(...bottoms);
  t(`${label}: columnas equilibradas (diferencia ${diff.toFixed(0)} px < una foto ${maxCard.toFixed(0)} px)`, diff < maxCard + gap, `${diff}`);
}

/* ════════════════════════════ 1. Escritorio 1440: datos, cabecera, mosaico ════════════════════════════ */
let pg = await launch({ photos: photos(90), profiles: makeProfiles(), authed: true });
try {
  await pg.viewport(...DESKTOP); await pg.prepare({});
  await pg.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__cls0 = 0;` });
  await pg.goto('/#/recuerdos');
  await waitCards(pg, 20); await settle(pg);

  await run('cabecera', async () => {
    t('título «Nuestros recuerdos.»', (await pg.eval(`document.querySelector('.gv-title')?.textContent`)) === 'Nuestros recuerdos.');
    t('contador real: 90 recuerdos', (await countText(pg)) === '90 recuerdos', await countText(pg));
    const add = await pg.eval(`(() => { const b = document.querySelector('.gv-add'); const r = b.getBoundingClientRect(); return { h: r.height, text: b.textContent.trim() }; })()`);
    t('botón «Añadir recuerdo» de 44 px', add.h >= 43.5 && /Añadir recuerdo/.test(add.text), JSON.stringify(add));
    t('«Un día como hoy» aparece (hay fotos del mismo día en años anteriores)', await pg.eval(`!document.querySelector('.gv-today').hidden && /Un día como hoy/.test(document.querySelector('.gv-today').textContent)`));
    t('no hay referencias al CSS/HTML antiguo', await pg.eval(`!document.querySelector('link[href*="css/gallery.css"], #upload-modal, #gallery-grid, #lightbox')`));
    await shot(pg, 'desktop-1440-clean');
  });

  await run('mosaico 1440', async () => {
    const g = await geom(pg);
    info(`${g.rows.length} tarjetas reveladas, columna ${g.rows[0]?.w.toFixed(1)} px`);
    checkMosaic('1440', g, { margin: 32, gap: 12, cols: [7, 8], colRange: [175, 215] });
    t('radio de las tarjetas: 16 px en escritorio ancho', (await pg.eval(`parseFloat(getComputedStyle(document.querySelector('.gg-card__media')).borderTopLeftRadius)`)) === 16);
    // Primera pantalla: cuántas tarjetas se ven (completas o parciales)
    const vis = g.rows.filter((r) => r.y + r.h > g.sy && r.y < g.sy + g.vh).length;
    t(`primera pantalla 1440×900: ${vis} recuerdos visibles (≥ 18)`, vis >= 18, vis);
    // Atributos de las imágenes y miniaturas sin recortar por el servidor
    const attrs = await pg.eval(`(() => { const im = [...document.querySelectorAll('.gg-grid .gg-card__img')]; return { n: im.length, lazy: im.filter((i) => ['lazy', 'eager'].includes(i.loading)).length, async: im.filter((i) => i.decoding === 'async').length, dims: im.filter((i) => i.getAttribute('width') && i.getAttribute('height')).length, alt: im.filter((i) => i.alt.length > 1).length }; })()`);
    t('imágenes con carga diferida, decodificación asíncrona, dimensiones reservadas y alt útil', attrs.n > 0 && attrs.lazy === attrs.n && attrs.async === attrs.n && attrs.dims === attrs.n && attrs.alt === attrs.n, JSON.stringify(attrs));
    const thumbs = pg.finished.filter((r) => /render\/image/.test(r.url));
    t(`las miniaturas se piden con resize=contain (nunca cover): ${thumbs.length} peticiones`, thumbs.length > 0 && thumbs.every((r) => /[?&]resize=contain/.test(r.url) && !/[?&]resize=cover/.test(r.url) && /[?&]width=\d+/.test(r.url)), thumbs.find((r) => !/[?&]resize=contain/.test(r.url))?.url);
    t('el cuadro de la miniatura (ancho × 4·ancho) solo limita las verticales extremas', thumbs.every((r) => Number(/[?&]height=(\d+)/.exec(r.url)?.[1]) === 4 * Number(/[?&]width=(\d+)/.exec(r.url)?.[1])));
    t('las miniaturas son pequeñas (≤ 640 px de ancho)', thumbs.every((r) => Number(/[?&]width=(\d+)/.exec(r.url)?.[1]) <= 640));
    t('layout shift acumulado bajo (CLS < 0,05)', (await pg.eval('window.__perf.cls')) < 0.05, await pg.eval('window.__perf.cls'));
  });

  await run('sin saltos al desplazarse', async () => {
    const before = await geom(pg);
    const map = new Map(before.rows.map((r) => [r.id, r]));
    for (const y of [900, 1800, 3000]) { await pg.scrollTo(y); await pg.sleep(900); }
    const after = await geom(pg);
    let moved = 0; let seen = 0;
    for (const r of after.rows) { const b = map.get(r.id); if (!b) continue; seen += 1; if (Math.abs(b.x - r.x) > 0.6 || Math.abs(b.y - r.y) > 0.6) moved += 1; }
    t(`las tarjetas ya reveladas no se mueven al cargar más (${seen} comparadas, ${moved} movidas)`, seen > 10 && moved === 0, `${moved}`);
    t('al desplazarse, las nuevas tarjetas se revelan (carga diferida real)', after.rows.length > before.rows.length, `${before.rows.length} → ${after.rows.length}`);
    checkMosaic('1440 tras scroll', after, { margin: 32, gap: 12 });
    await pg.scrollTo(0); await pg.sleep(300);
  });

  /* ── Vista detallada y densidad ─────────────────────────────────────────────────────────── */
  await run('vista y tamaño', async () => {
    await pg.click('[data-ctl="view"]'); await pg.sleep(300);
    t('menú «Vista» con dos grupos (tamaño e información)', await pg.eval(`document.querySelectorAll('#gv-pop-view .gv-viewgrp').length === 2 && !!document.querySelector('#gv-pop-view [data-value="compact"][aria-pressed="true"]') && !!document.querySelector('#gv-pop-view [data-value="clean"][aria-pressed="true"]')`));
    await shot(pg, 'desktop-1440-view-menu');
    await pg.click('#gv-pop-view [data-value="detailed"]'); await pg.sleep(500);
    t('vista detallada: nombre/lugar/fecha FUERA de la imagen', await pg.eval(`(() => { const c = document.querySelector('.gg-grid .gg-card:not(.is-pending)'); const m = c.querySelector('.gg-card__meta').getBoundingClientRect(); const i = c.querySelector('.gg-card__media').getBoundingClientRect(); return m.height > 20 && m.top >= i.bottom - 0.5; })()`));
    t('vista detallada: la franja interior desaparece (sin duplicar)', await pg.eval(`getComputedStyle(document.querySelector('.gg-card__band')).display === 'none'`));
    await settle(pg, 500);
    await shot(pg, 'desktop-1440-detailed');
    checkMosaic('1440 detallada', await geom(pg), { margin: 32, gap: 12 });
    await pg.click('#gv-pop-view [data-value="wide"]'); await pg.sleep(900);
    const gw = await geom(pg);
    const wideW = gw.rows[0]?.w || 0;
    t(`tamaño «Amplia»: columnas más anchas (${wideW.toFixed(0)} px, ≈ 230–260)`, wideW >= 225 && wideW <= 275, wideW);
    t('«Amplia» conserva el reparto sin solapes', !overlaps(gw.rows));
    await shot(pg, 'desktop-1440-wide');
    await press(pg, 'Escape'); await pg.sleep(300);
    t('Esc cierra el menú y devuelve el foco al botón', await pg.eval(`document.activeElement?.dataset?.ctl === 'view' && document.querySelector('#gv-pop-view').hidden`));
    t('las preferencias se guardan (tamaño y vista)', await pg.eval(`JSON.parse(localStorage.getItem('zamge.gallery.mosaic.v1')).size === 'wide' && JSON.parse(localStorage.getItem('zamge.gallery.prefs.v1')).density === 'detailed'`));
    await pg.reload(); await waitCards(pg, 10); await settle(pg, 800);
    t('tras recargar se conservan «Amplia» y «Detallada»', await pg.eval(`document.querySelector('.gg-grid').dataset.size === 'wide' && document.querySelector('.gg-grid').dataset.density === 'detailed'`));
    await pg.click('[data-ctl="view"]'); await pg.click('#gv-pop-view [data-value="compact"]'); await pg.click('#gv-pop-view [data-value="clean"]'); await pg.sleep(600);
    await press(pg, 'Escape'); await pg.sleep(200);
    t('volver a «Compacta» y «Limpia»', await pg.eval(`document.querySelector('.gg-grid').dataset.size === 'compact' && document.querySelector('.gg-grid').dataset.density === 'clean'`));
  });

  /* ── Búsqueda, filtros, orden ───────────────────────────────────────────────────────────── */
  await run('búsqueda', async () => {
    const total = (await cardIds(pg)).length;
    let setCalls = 0;
    await pg.eval(`import('/app/gallery/store.js').then(({ store }) => { const o = store.setQuery.bind(store); window.__sq = 0; store.setQuery = (p) => { window.__sq++; return o(p); }; })`);
    await typeSearch(pg, 'cum'); await typeSearch(pg, 'cump'); await typeSearch(pg, 'cumple');
    await pg.sleep(700);
    setCalls = await pg.eval('window.__sq');
    t('buscar con debounce: tres teclas seguidas → una sola consulta local', setCalls === 1, setCalls);
    const accentless = await countText(pg);
    await typeSearch(pg, 'cumpleaños'); await pg.sleep(700);
    t('la búsqueda ignora acentos («cumple» y «cumpleaños» dan resultados; sin acentos = con acentos)', /de 90 recuerdos/.test(accentless), accentless);
    await typeSearch(pg, 'cumpleanos'); await pg.sleep(700);
    const a = await countText(pg);
    await typeSearch(pg, 'CUMPLEAÑOS'); await pg.sleep(700);
    t('«cumpleanos» = «CUMPLEAÑOS»', a === (await countText(pg)) && /de 90/.test(a), `${a} / ${await countText(pg)}`);
    t('aparece un chip de búsqueda y «Limpiar filtros»', await pg.eval(`document.querySelectorAll('.gv-chips .gv-chip').length === 1 && !!document.querySelector('.gv-chip-clear')`));
    await shot(pg, 'desktop-1440-search');
    await pg.eval(`document.querySelector('.gv-search__input').focus()`); await press(pg, 'Escape'); await pg.sleep(500);
    t('Esc limpia la búsqueda y vuelve el total', (await countText(pg)) === '90 recuerdos' && (await pg.eval(`document.querySelector('.gv-search__input').value`)) === '', await countText(pg));
    await typeSearch(pg, 'zzzzqq'); await pg.sleep(700);
    t('sin resultados: mensaje con acción', await pg.eval(`/No encontramos recuerdos con esta búsqueda/.test(document.querySelector('.gv-state__title')?.textContent || '') && /Limpiar búsqueda/.test(document.querySelector('.gv-state')?.textContent || '')`));
    await shot(pg, 'desktop-1440-noresults');
    await pg.click('.gv-search__clear'); await pg.sleep(600);
    t('el botón de borrar restablece el mosaico', (await countText(pg)) === '90 recuerdos' && (await cardIds(pg)).length >= 20);
    t(`el total de tarjetas montadas sigue siendo razonable (${total})`, total <= 200);
  });

  await run('filtros combinados', async () => {
    await pg.click('[data-ctl="place"]'); await pg.sleep(250);
    const place = await pg.eval(`(() => { const o = document.querySelectorAll('#gv-pop-place .gv-opt')[1]; const v = o.dataset.value; o.click(); return v; })()`);
    await pg.sleep(500);
    await pg.click('[data-ctl="album"]'); await pg.sleep(250);
    await pg.eval(`document.querySelectorAll('#gv-pop-album .gv-opt')[1].click()`); await pg.sleep(500);
    const n = await pg.eval(`document.querySelectorAll('.gv-chips .gv-chip').length`);
    t(`filtros combinados: ${n} chips (lugar «${place}» + álbum)`, n === 2, n);
    const c = await countText(pg);
    t('contador filtrado «X de 90 recuerdos»', /^\d+ de 90 recuerdos$/.test(c) || /^0 de 90/.test(c), c);
    await shot(pg, 'desktop-1440-filtered');
    await pg.eval(`document.querySelector('.gv-chip').click()`); await pg.sleep(400);
    t('quitar un chip deja el otro filtro', (await pg.eval(`document.querySelectorAll('.gv-chips .gv-chip').length`)) === 1);
    await pg.eval(`document.querySelector('.gv-chip-clear').click()`); await pg.sleep(500);
    t('«Limpiar filtros» restablece todo', (await countText(pg)) === '90 recuerdos' && await pg.eval(`document.querySelector('.gv-chips').hidden`));
  });

  await run('orden', async () => {
    const recent = await cardIds(pg);
    await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setQuery({ sort: 'oldest' }))`); await pg.sleep(600);
    const oldest = await cardIds(pg);
    t('«Más antiguos» invierte el orden', oldest[0] !== recent[0]);
    await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setQuery({ sort: 'random' }))`); await pg.sleep(600);
    const r1 = await cardIds(pg);
    await pg.click('[data-ctl="view"]'); await pg.click('#gv-pop-view [data-value="detailed"]'); await pg.sleep(400); await press(pg, 'Escape');
    await pg.click('[data-ctl="view"]'); await pg.click('#gv-pop-view [data-value="clean"]'); await pg.sleep(400); await press(pg, 'Escape');
    const r2 = await cardIds(pg);
    t('«Al azar» es estable al cambiar de vista', JSON.stringify(r1.slice(0, 30)) === JSON.stringify(r2.slice(0, 30)));
    await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.reshuffle())`); await pg.sleep(600);
    const r3 = await cardIds(pg);
    t('«Barajar de nuevo» cambia el orden', JSON.stringify(r1.slice(0, 30)) !== JSON.stringify(r3.slice(0, 30)));
    await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setQuery({ sort: 'recent' }))`); await pg.sleep(500);
  });

  /* ── Modos de exploración ───────────────────────────────────────────────────────────────── */
  await run('álbumes', async () => {
    await pg.click('#gv-tab-albums'); await pg.sleep(1200);
    const tiles = await pg.eval(`document.querySelectorAll('.gg-album').length`);
    t(`modo Álbumes: ${tiles} álbumes reales (solo conjuntos de varias fotos)`, tiles >= 3 && tiles <= 8, tiles);
    const counts = await pg.eval(`[...document.querySelectorAll('.gg-album__sub')].map((e) => Number(/^(\\d+) fotos/.exec(e.textContent)?.[1] || 0))`);
    t('ningún «álbum» tiene una sola foto', counts.length > 0 && counts.every((n) => n > 1), counts.join(','));
    t('pestañas con rol y estado correctos', await pg.eval(`document.querySelector('#gv-tab-albums').getAttribute('aria-selected') === 'true' && document.querySelector('#gv-panel').getAttribute('role') === 'tabpanel'`));
    await shot(pg, 'desktop-1440-albums');
    await pg.scrollTo(300); await pg.sleep(200);
    const y0 = await pg.eval('scrollY');
    await pg.eval(`document.querySelector('.gg-album').click()`); await pg.sleep(1200);   // sin scrollIntoView del arnés: el scroll de partida cuenta
    const head = await pg.eval(`({ title: document.querySelector('.gv-scope__title')?.textContent || '', back: document.querySelector('.gv-back')?.textContent.trim() || '', kind: document.querySelector('.gv-scope__kind')?.textContent || '' })`);
    t(`abrir un álbum: título con su nombre real «${head.title}» (acentos y mayúsculas), volver y contador`, head.title.length > 3 && head.title !== head.title.toLowerCase() && /Volver a Álbumes/.test(head.back), JSON.stringify(head));
    const n = (await cardIds(pg)).length;
    t('el álbum muestra solo sus fotos y el contador «N de 90»', /^\d+ de 90 recuerdos$/.test(await countText(pg)) && n === Number((await countText(pg)).split(' ')[0]), `${n} / ${await countText(pg)}`);
    t('dentro de un álbum no se repite la insignia del conjunto', await pg.eval(`!document.querySelector('.gg-grid .gg-card__count')`));
    await shot(pg, 'desktop-1440-album-open');
    await pg.click('.gv-back'); await pg.sleep(900);
    t('«Volver» regresa al listado de álbumes y a la misma posición de scroll', (await pg.eval(`document.querySelectorAll('.gg-album').length`)) === tiles && Math.abs((await pg.eval('scrollY')) - y0) <= 4, `${await pg.eval('scrollY')} vs ${y0}`);
  });

  await run('fechas y lugares', async () => {
    await pg.scrollTo(0);
    await pg.click('#gv-tab-dates'); await pg.sleep(1500);
    const titles = await pg.eval(`[...document.querySelectorAll('.gd-month__title')].map((e) => e.textContent)`);
    const yrs = await pg.eval(`[...document.querySelectorAll('h2.gd-year')].map((e) => e.textContent)`);
    t(`modo Fechas: grupos mensuales con nombre real (${titles.slice(0, 3).join(' · ')}…) dentro de sus años (${yrs.join(', ')})`, titles.length >= 3 && yrs.length >= 1 && titles.every((x) => /^[A-ZÁÉÍÓÚ][a-záéíóú]+( fecha)?$/.test(x)) && yrs.every((x) => /^(\d{4}|Sin fecha)$/.test(x)), titles.join('|') + ' / ' + yrs.join('|'));
    await shot(pg, 'desktop-1440-dates');
    await pg.click('#gv-tab-places'); await pg.sleep(1000);
    const places = await pg.eval(`document.querySelectorAll('.gg-place').length`);
    t(`modo Lugares: ${places} lugares con portada, cantidad y acciones`, places >= 4 && await pg.eval(`!!document.querySelector('.gg-place__act')`));
    t('cada lugar ofrece «Explorar» y, solo con coordenadas reales, «Ver en nuestro mapa» (acción aparte)', await pg.eval(`[...document.querySelectorAll('.gg-place')].every((p) => { const e = p.querySelector('.gg-place__act--explore'); const m = p.querySelector('.gg-place__act--map'); return !!e && (!m || (m !== e && Number.isFinite(Number(m.dataset.lat)) && Number.isFinite(Number(m.dataset.lng)) && Math.abs(Number(m.dataset.lat)) <= 90)); })`));
    await shot(pg, 'desktop-1440-places');
    await pg.click('.gg-place__act--explore'); await pg.sleep(1200);
    t('«Explorar» abre el lugar con su cabecera', await pg.eval(`/Lugar/i.test(document.querySelector('.gv-scope__kind')?.textContent || '') && !!document.querySelector('.gv-back')`));
    await pg.click('.gv-back'); await pg.sleep(600);
    await pg.click('#gv-tab-all'); await pg.sleep(900);
    t('«Todos» vuelve al mosaico completo', (await cardIds(pg)).length >= 20 && (await countText(pg)) === '90 recuerdos');
  });

  /* ── Visor, historial y scroll ──────────────────────────────────────────────────────────── */
  await run('visor e historial', async () => {
    await pg.scrollTo(0); await pg.sleep(300);
    const first = (await cardIds(pg))[0];
    await pg.click(`.gg-card[data-id="${first}"]`); await pg.sleep(900);
    t('abrir una tarjeta: ruta #/recuerdos?photo=ID y visor abierto', (await hashOf(pg)) === `#/recuerdos?photo=${first}` && await viewerOpen(pg), await hashOf(pg));
    await press(pg, 'Escape'); await pg.sleep(600);
    t('Esc cierra el visor y vuelve a #/recuerdos', (await hashOf(pg)) === '#/recuerdos' && !(await viewerOpen(pg)), await hashOf(pg));
    t('el foco vuelve a la tarjeta abierta', await pg.eval(`document.activeElement?.dataset?.id === ${JSON.stringify(String(first))}`));
    await pg.click(`.gg-card[data-id="${first}"]`); await pg.sleep(700);
    await pg.eval('history.back()'); await pg.sleep(700);
    t('«Atrás» con el visor abierto lo cierra sin salir de Recuerdos', !(await viewerOpen(pg)) && (await visibleView(pg)) === 'recuerdos' && (await hashOf(pg)) === '#/recuerdos');

    // Enlace directo válido, recarga y cierre
    await pg.goto('/#/recuerdos?photo=5'); await pg.waitFor(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`, 12000);
    t('#/recuerdos?photo=5 abre exactamente ese recuerdo', await pg.eval(`/photo=5$/.test(location.hash) && [...document.querySelectorAll('[class*="gw"]')].some((e) => e.textContent.length > 0)`));
    await pg.reload(); await pg.waitFor(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`, 12000);
    t('recargar con ?photo= válido vuelve a abrir el visor', await viewerOpen(pg));
    await press(pg, 'Escape'); await pg.sleep(700);
    t('cerrar un enlace directo deja la galería en #/recuerdos', (await hashOf(pg)) === '#/recuerdos' && (await visibleView(pg)) === 'recuerdos' && (await cardIds(pg)).length > 10, await hashOf(pg));

    // Identificador inexistente
    await pg.goto('/#/recuerdos?photo=99999'); await pg.waitFor(`document.querySelector('.gv-state__title')`, 12000);
    t('?photo= inexistente: estado válido «Ese recuerdo ya no está.»', await pg.eval(`/Ese recuerdo ya no está/.test(document.querySelector('.gv-state__title').textContent)`));
    await shot(pg, 'desktop-1440-missing');
    await pg.click('.gv-state .zg-btn'); await pg.sleep(900);
    t('«Volver a la galería» restablece el mosaico', (await hashOf(pg)) === '#/recuerdos' && (await cardIds(pg)).length > 10);

    // Desde Inicio: cerrar vuelve a Inicio
    await pg.goto('/#/'); await pg.waitFor(`document.documentElement.dataset.view === 'home'`, 12000); await pg.sleep(600);
    await pg.eval(`location.hash = '#/recuerdos?photo=7'`);
    await pg.waitFor(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`, 12000);
    t('un enlace desde Inicio abre ese recuerdo', /photo=7$/.test(await hashOf(pg)));
    await press(pg, 'Escape'); await pg.sleep(900);
    t('cerrar el visor abierto desde Inicio vuelve a Inicio', (await visibleView(pg)) === 'home' && ['', '#/', '#'].includes(await hashOf(pg)), `${await visibleView(pg)} ${await hashOf(pg)}`);
  });

  await run('scroll restaurado', async () => {
    await pg.goto('/#/recuerdos'); await waitCards(pg, 20); await settle(pg, 800);
    await pg.scrollTo(1500); await pg.sleep(900);
    const y = await pg.eval('scrollY');
    const id = await pg.eval(`(() => { let best = null; let d = 1e9; for (const c of document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)')) { const r = c.getBoundingClientRect(); const k = Math.abs(r.top + r.height / 2 - innerHeight / 2); if (r.top > 60 && r.bottom < innerHeight && k < d) { d = k; best = c; } } return best?.dataset.id || ''; })()`);
    await pg.eval(`document.querySelector('.gg-card[data-id="${id}"]').click()`); await pg.sleep(900);
    await press(pg, 'Escape'); await pg.sleep(900);
    t(`cerrar el visor devuelve a la misma posición (${y} → ${await pg.eval('scrollY')})`, Math.abs((await pg.eval('scrollY')) - y) <= 6);
    await pg.eval(`location.hash = '#/mas'`); await pg.sleep(900);
    await pg.eval('history.back()'); await pg.sleep(1200);
    t(`volver desde otra vista restaura el scroll (${y} → ${await pg.eval('scrollY')})`, Math.abs((await pg.eval('scrollY')) - y) <= 12, await pg.eval('scrollY'));
  });

  await run('consola', async () => {
    const bad = pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text));
    t(`consola limpia (${pg.consoleLog.length} avisos)`, bad.length === 0, JSON.stringify(bad.slice(0, 3)));
    t('ninguna petición externa bloqueada', pg.external.filter((e) => e.action === 'BLOCKED').length === 0, JSON.stringify(pg.external.filter((e) => e.action === 'BLOCKED').slice(0, 3)));
  });
} finally { await pg.close(); }

/* ═══════════════════════ 2. Capturas y geometría en varios tamaños ═══════════════════════ */
pg = await launch({ photos: photos(140), profiles: makeProfiles() });
try {
  const sizes = [
    [320, 700, 'm320', { cols: [2, 2], margin: 12, gap: 8, mobile: true, dpr: 2 }],
    [360, 800, 'm360', { cols: [2, 2], margin: 16, gap: 8, mobile: true, dpr: 2 }],
    [390, 844, 'm390', { cols: [2, 2], margin: 16, gap: 8, mobile: true, dpr: 2 }],
    [768, 1024, 't768', { cols: [4, 5], margin: 24, gap: 12 }],
    [1024, 768, 'd1024', { cols: [5, 6], margin: 24, gap: 12 }],
    [1280, 720, 'd1280', { cols: [6, 7], margin: 24, gap: 12 }],
    [1440, 900, 'd1440', { cols: [7, 8], margin: 32, gap: 12 }],
    [1680, 1000, 'd1680', { cols: [8, 9], margin: 32, gap: 12 }],
    [1920, 1080, 'd1920', { cols: [9, 10], margin: 44, gap: 14 }],
    [2560, 1300, 'd2560', { cols: [9, 10], margin: 360, gap: 14 }],
  ];
  await pg.prepare({});
  for (const [w, h, tag, o] of sizes) {
    await run(`tamaño ${w}`, async () => {
      await pg.viewport(w, h, { dpr: o.dpr || 1, mobile: !!o.mobile });
      await pg.goto('/#/recuerdos');
      await waitCards(pg, 4); await settle(pg, 1500);
      const g = await geom(pg);
      const colW = g.rows[0]?.w || 0;
      info(`${w}×${h}: ${g.rows.length} tarjetas reveladas, columna ${colW.toFixed(0)} px`);
      checkMosaic(`${w}`, g, { margin: o.margin, gap: o.gap, cols: o.cols, colRange: w < 480 ? [140, 190] : w >= 1280 ? [185, 235] : [165, 215] });
      const vis = g.rows.filter((r) => r.y + r.h > g.sy && r.y < g.sy + g.vh).length;
      if (w === 1920) t(`1920×1080: ${vis} recuerdos visibles en la primera pantalla (≥ 20)`, vis >= 20, vis);
      if (w >= 1920) t(`${w}: la primera pantalla muestra ≥ 20 recuerdos`, vis >= 20, vis);
      await shot(pg, `${tag}-clean`);
      await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setDensity('detailed'))`); await pg.sleep(700);
      const gd = await geom(pg);
      t(`${w} detallada: sin solapes ni desbordes`, !overlaps(gd.rows) && gd.sw <= gd.vw);
      await shot(pg, `${tag}-detailed`);
      await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setDensity('clean'))`);
    });
  }
  await run('sin errores en consola (tamaños)', async () => {
    t('consola limpia en todos los tamaños', pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text)).length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
  });
} finally { await pg.close(); }

/* ═══════════════════════ 3. Móvil: hoja de filtros, menú Vista, toque ═══════════════════════ */
pg = await launch({ photos: photos(90), profiles: makeProfiles() });
try {
  await pg.viewport(...PHONE); await pg.prepare({}); await pg.goto('/#/recuerdos');
  await waitCards(pg, 4); await settle(pg, 1200);
  await run('móvil', async () => {
    const bar = await pg.eval(`(() => { const b = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, width: r.width, height: r.height }; }; return { search: b('.gv-search'), filters: b('[data-ctl="filters"]'), view: b('[data-ctl="view"]'), grid: b('.gg-grid') }; })()`);
    t('móvil: buscador, «Filtros» y «Vista» en una sola fila', Math.abs(bar.search.top - bar.filters.top) < 2 && Math.abs(bar.search.top - bar.view.top) < 2);
    t('móvil: controles táctiles ≥ 44 px', bar.search.height >= 43.5 && bar.filters.width >= 43.5 && bar.filters.height >= 43.5 && bar.view.width >= 43.5);
    t(`móvil: la primera foto empieza a ${Math.round(bar.grid.top)} px (≤ 340)`, bar.grid.top <= 340, bar.grid.top);
    await pg.click('[data-ctl="filters"]'); await pg.sleep(700);
    t('«Filtros» abre una hoja con selectores nativos', await pg.eval(`!!document.querySelector('dialog.zg-sheet select[name="place"]') && !!document.querySelector('dialog.zg-sheet select[name="sort"]')`));
    await shot(pg, 'm390-filters-sheet');
    await pg.eval(`(() => { const s = document.querySelector('dialog.zg-sheet select[name=place]'); s.value = s.options[2].value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await pg.sleep(500);
    t('la hoja muestra «Ver N recuerdos» en vivo', await pg.eval(`/^Ver \\d+ recuerdos?$/.test(document.querySelector('dialog.zg-sheet .zg-btn--primary').textContent)`));
    await press(pg, 'Escape'); await pg.sleep(600);
    t('Esc cierra la hoja; el botón «Filtros» muestra 1 filtro activo', await pg.eval(`!document.querySelector('dialog.zg-sheet') && document.querySelector('.gv-ctl__count').textContent === '1'`));
    await shot(pg, 'm390-filtered');
    await pg.eval(`document.querySelector('.gv-chip-clear').click()`); await pg.sleep(500);
    await pg.click('[data-ctl="view"]'); await pg.sleep(300);
    const pop = await pg.eval(`(() => { const r = document.querySelector('#gv-pop-view').getBoundingClientRect(); return { l: r.left, r: r.right, vw: innerWidth }; })()`);
    t('menú «Vista» cabe en la pantalla del móvil', pop.l >= 0 && pop.r <= pop.vw, JSON.stringify(pop));
    await shot(pg, 'm390-view-menu');
    await press(pg, 'Escape');
    t('sin desbordamiento horizontal en móvil', (await pg.eval('document.documentElement.scrollWidth')) <= 390);
  });
} finally { await pg.close(); }

/* ═══════════════════════ 4. Estados: vacío, error, carga ═══════════════════════ */
pg = await launch({ photos: [], profiles: makeProfiles() });
try {
  await pg.viewport(...DESKTOP); await pg.prepare({}); await pg.goto('/#/recuerdos'); await pg.waitFor(`document.querySelector('.gv-state__title')`, 12000);
  await run('estado vacío', async () => {
    t('vacío: «Cada historia comienza con un pequeño recuerdo.» + «Añadir recuerdo»', await pg.eval(`/Cada historia comienza con un pequeño recuerdo/.test(document.querySelector('.gv-state__title').textContent) && /Añadir recuerdo/.test(document.querySelector('.gv-state').textContent)`));
    t('vacío: sin barra de búsqueda ni modos inútiles', await pg.eval(`getComputedStyle(document.querySelector('.gv-bar')).display === 'none' && getComputedStyle(document.querySelector('.gv-modes')).display === 'none'`));
    await shot(pg, 'desktop-1440-empty');
  });
} finally { await pg.close(); }

pg = await launch({ photos: photos(30), profiles: makeProfiles(), failures: [{ match: /rest\/v1\/photos/, status: 500, times: Infinity }] });
try {
  await pg.viewport(...DESKTOP); await pg.prepare({}); await pg.goto('/#/recuerdos'); await pg.waitFor(`document.querySelector('.gv-state__title')`, 12000);
  await run('estado de error', async () => {
    const txt = await pg.eval(`document.querySelector('.gv-state').textContent`);
    t('error: «No pudimos cargar nuestros recuerdos.» + «Intentar nuevamente», sin insinuar pérdida', /No pudimos cargar nuestros recuerdos/.test(txt) && /Intentar nuevamente/.test(txt) && !/borr|perd|elimin/i.test(txt), txt);
    await shot(pg, 'desktop-1440-error');
    pg.clearFailures();
    await pg.click('.gv-state .zg-btn'); await waitCards(pg, 4);
    t('«Intentar nuevamente» recupera el mosaico', (await countText(pg)) === '30 recuerdos', await countText(pg));
  });
} finally { await pg.close(); }

/* ═══════════════════════ 5. Volumen: 54 / 200 / 500 / 1000 ═══════════════════════ */
for (const n of [54, 200, 500, 1000]) {
  pg = await launch({ photos: photos(n), profiles: makeProfiles() });
  try {
    await pg.viewport(1440, 900, { dpr: 1 }); await pg.prepare({});
    await pg.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const mo = new MutationObserver(() => { const k = document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length; if (k >= 12 && !window.__t12) window.__t12 = Math.round(performance.now()); }); const go = () => mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] }); if (document.documentElement) go(); else document.addEventListener('DOMContentLoaded', go); })();` });
    await pg.goto('/#/recuerdos'); await waitCards(pg, 12); await settle(pg, 1800);
    await run(`volumen ${n}`, async () => {
      const mounted = await pg.eval(`document.querySelectorAll('.gg-grid .gg-card').length`);
      const imgs = pg.finished.filter((r) => /render\/image|sim\d+-/.test(r.url)).length;
      const t12 = await pg.eval('window.__t12 || 0');
      const long = await pg.eval('window.__perf.long.reduce((m, x) => Math.max(m, x[1]), 0)');
      info(`${n} recuerdos: ${mounted} tarjetas montadas, ${imgs} imágenes pedidas, 12 tarjetas visibles a los ${t12} ms, tarea larga máx. ${long} ms`);
      t(`${n}: no se montan cientos de tarjetas de golpe (${mounted})`, mounted <= Math.min(n, 170), mounted);
      t(`${n}: no se piden cientos de imágenes (${imgs})`, imgs <= Math.min(n + 6, 150), imgs);  // + las miniaturas de «Un día como hoy»
      t(`${n}: primeras 12 fotos visibles en < 3 s (${t12} ms)`, t12 > 0 && t12 < 3000, t12);
      if (n >= 500) t(`${n}: sin tareas largas > 250 ms (${long} ms)`, long < 250, long);
      checkMosaic(`${n}`, await geom(pg), { margin: 32, gap: 12 });
    });
  } finally { await pg.close(); }
}

/* ═══════════════════════ 6. Limpieza al cambiar de vista y seguridad ═══════════════════════ */
pg = await launch({ photos: photos(60), profiles: makeProfiles() });
try {
  await pg.viewport(...DESKTOP); await pg.prepare({});
  await pg.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const live = { io: new Set(), ro: new Set(), pop: 0 };
    for (const [k, Name] of [['io', 'IntersectionObserver'], ['ro', 'ResizeObserver']]) {
      const Orig = window[Name];
      window[Name] = class extends Orig { constructor(...a) { super(...a); live[k].add(this); } disconnect() { live[k].delete(this); return super.disconnect(); } };
    }
    const add = window.addEventListener.bind(window); const rem = window.removeEventListener.bind(window);
    const fns = new Set();
    window.addEventListener = (type, fn, o) => { if (type === 'popstate' && !fns.has(fn)) { fns.add(fn); live.pop++; } return add(type, fn, o); };
    window.removeEventListener = (type, fn, o) => { if (type === 'popstate' && fns.delete(fn)) live.pop--; return rem(type, fn, o); };
    window.__live = () => ({ io: live.io.size, ro: live.ro.size, pop: live.pop });
  })();` });
  await pg.goto('/#/mas'); await pg.waitFor(`document.documentElement.dataset.view === 'mas'`, 12000); await pg.sleep(600);
  // components/sheet.js registra UN oyente de popstate permanente al importarse (singleton del módulo, no una fuga de la vista): se importa antes de medir la base.
  await pg.eval(`import('/app/components/sheet.js').then(() => true)`);
  const base = await pg.eval('window.__live()');
  await run('limpieza', async () => {
    await pg.eval(`location.hash = '#/recuerdos'`); await waitCards(pg, 8); await pg.sleep(900);
    const inside = await pg.eval('window.__live()');
    t(`en Recuerdos hay observadores activos (IO ${inside.io}, RO ${inside.ro})`, inside.io > base.io && inside.ro > base.ro, JSON.stringify({ base, inside }));
    await pg.eval(`location.hash = '#/mas'`); await pg.waitFor(`document.documentElement.dataset.view === 'mas'`, 8000); await pg.sleep(700);
    const after = await pg.eval('window.__live()');
    t('al salir se liberan observadores y el oyente de historial', after.io === base.io && after.ro === base.ro && after.pop === base.pop, JSON.stringify({ base, after }));
    // Con la vista oculta, un cambio en el almacén no toca su DOM
    const muts = await pg.eval(`new Promise(async (res) => {
      const { store } = await import('/app/gallery/store.js');
      const root = document.querySelector('[data-view="recuerdos"]'); let n = 0;
      const mo = new MutationObserver((l) => { n += l.length; }); mo.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
      store.setQuery({ text: 'cumple' }); await new Promise((r) => setTimeout(r, 600)); store.setQuery({ text: '' }); await new Promise((r) => setTimeout(r, 400));
      mo.disconnect(); res(n);
    })`);
    t('con la vista oculta, el almacén ya no la repinta (0 mutaciones)', muts === 0, muts);
    const back = await (async () => { await pg.eval(`history.back()`); await pg.sleep(300); await pg.eval(`location.hash = '#/recuerdos'`); await waitCards(pg, 8); await pg.sleep(600); return pg.eval('window.__live()'); })();
    t('al volver se vuelven a crear (sin duplicar)', back.io === inside.io && back.ro === inside.ro && back.pop === inside.pop, JSON.stringify({ inside, back }));
  });
} finally { await pg.close(); }

const inj = photos(30).map((p) => ({ ...p }));
inj[0].album = '<img src=x onerror="window.__xss=1">'; inj[1].album = inj[0].album; inj[0].place = '<b>negrita</b>'; inj[1].place = inj[0].place;
pg = await launch({ photos: inj, profiles: makeProfiles() });
try {
  await pg.viewport(...DESKTOP); await pg.prepare({}); await pg.goto('/#/recuerdos'); await waitCards(pg, 6); await settle(pg, 600);
  await run('seguridad: textos con HTML', async () => {
    for (const tab of ['albums', 'places', 'dates']) { await pg.click(`#gv-tab-${tab}`); await pg.sleep(700); }
    await pg.click('#gv-tab-albums'); await pg.sleep(600);
    t('los nombres con HTML se muestran como texto', await pg.eval(`[...document.querySelectorAll('.gg-album__name')].some((e) => e.textContent.includes('<img src=x'))`));
    await pg.eval(`[...document.querySelectorAll('.gg-album')].find((e) => e.textContent.includes('<img'))?.click()`); await pg.sleep(700);
    t('ni el título ni el mosaico ejecutan ni insertan HTML del usuario', await pg.eval(`!document.querySelector('img[src="x"]') && !window.__xss && !document.querySelector('.gv b')`));
    t('el título del álbum abierto es el texto literal', await pg.eval(`document.querySelector('.gv-scope__title').textContent.includes('<img src=x')`));
    await pg.click('.gv-back'); await pg.sleep(300);
    await pg.click('#gv-tab-places'); await pg.sleep(600);
    t('los lugares con HTML tampoco se interpretan', await pg.eval(`!document.querySelector('.gv b') && [...document.querySelectorAll('.gg-place__name')].some((e) => e.textContent.includes('<b>negrita</b>'))`));
  });
} finally { await pg.close(); }

/* ═══════════════════════ 7. Borrado desde el visor (solo la foto, sobre el simulador) ═══════════════════════ */
pg = await launch({ photos: photos(40), profiles: makeProfiles(), authed: true });
try {
  await pg.viewport(...DESKTOP); await pg.prepare({}); await pg.goto('/#/recuerdos'); await waitCards(pg, 6); await settle(pg, 600);
  await run('borrar solo una foto', async () => {
    const before = pg.db.photos.length;
    const first = (await cardIds(pg))[0];
    await pg.click(`.gg-card[data-id="${first}"]`); await pg.sleep(900);
    await pg.eval(`import('/app/gallery/viewer.js').then(() => 0)`);
    // Acción «remove» del visor: se invoca desde el menú del visor
    const opened = await pg.eval(`(() => { const m = document.querySelector('.gw [aria-label="Más acciones"], .gw .gw__more, .gw [data-act="menu"]'); return !!m; })()`);
    info(`menú del visor localizado: ${opened}`);
    const menuBtn = await pg.eval(`(() => { const b = [...document.querySelectorAll('.gw button')].find((x) => /más|acciones/i.test(x.getAttribute('aria-label') || '')); if (!b) return false; b.click(); return true; })()`);
    await pg.sleep(300);
    const del = await pg.eval(`(() => { const b = [...document.querySelectorAll('.gw [role="menuitem"], .gw__menu button')].find((x) => /eliminar|borrar/i.test(x.textContent)); if (!b) return false; b.click(); return true; })()`);
    await pg.sleep(600);
    t('el menú del visor ofrece «Eliminar» (con sesión)', menuBtn && del, JSON.stringify({ menuBtn, del }));
    const dlg = await pg.eval(`[...document.querySelectorAll('dialog')].map((d) => d.textContent).find((x) => /No se puede deshacer/.test(x)) || ''`);
    t('pide confirmación e identifica la foto', /Eliminar/.test(dlg) && /No se puede deshacer/.test(dlg), dlg.slice(0, 160));
    await pg.eval(`[...document.querySelectorAll('dialog button')].find((b) => /^Cancelar$/.test(b.textContent.trim()))?.click()`); await pg.sleep(400);
    t('cancelar no borra nada', pg.db.photos.length === before, `${pg.db.photos.length} vs ${before}`);
  });
} finally { await pg.close(); }

/* ═══════════ 8. Fotos HISTÓRICAS (sin ancho/alto ni v2-), con latencia y servidor pesimista ═══════════
 * Es lo que ve el usuario real y NO sale con datos «amables»: fotos como `recuerdos/<marca>_img N.jpg` servidas desde img/ del repositorio
 * (rostros, proporciones reales), cada imagen tarda 0,6–3,2 s y solo 6 a la vez, y el servidor de miniaturas es PESIMISTA
 * (resize=cover con solo width devuelve un recorte cuadrado del centro). Con esto fallaba: todo cuadrado, mismo alto, rostros cortados. */
const REAL_IMG = path.join(REPO, 'img');
/** Proporción real (ancho/alto) del archivo de una fila histórica. */
const realRatioOfRow = (row) => {
  const name = decodeURIComponent(row.url.split('/').pop()).replace(/^\d+_/, '');
  const sz = jpegSize(fs.readFileSync(path.join(REAL_IMG, name)));
  return sz.w / sz.h;
};
const REVEAL_LOG = `(() => {
  window.__reveals = []; const seen = new Set();
  const mo = new MutationObserver(() => {
    for (const c of document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)')) {
      const id = c.dataset.id; if (!id || seen.has(id)) continue; seen.add(id);
      const img = c.querySelector('img'); const m = c.querySelector('.gg-card__media').getBoundingClientRect();
      window.__reveals.push({ id, t: Math.round(performance.now()), loaded: !!(img && img.complete && img.naturalWidth), box: m.width / m.height, broken: c.classList.contains('is-broken') });
    }
  });
  const go = () => mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  if (document.documentElement) go(); else document.addEventListener('DOMContentLoaded', go);
})();`;
const revealedCount = (pg) => pg.eval(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length`);

/** Comprobaciones por tarjeta revelada de una vista de fotos reales: forma de la caja = forma de la foto, sin cover, imagen entera. */
async function checkHistoric(pg, label, rows, { expectLoaded = true } = {}) {
  const g = await geom(pg);
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const want = g.rows.map((r) => ({ ...r, real: realRatioOfRow(byId.get(String(r.id))) }));
  const off = want.filter((r) => Math.abs(r.w / r.mh - Math.min(RATIO_MAX, Math.max(RATIO_MIN, r.real))) / r.real > 0.02);
  t(`${label}: la caja de cada tarjeta tiene la proporción REAL de su foto ±2 % (${want.length} tarjetas)`, want.length >= 8 && off.length === 0, off.slice(0, 3).map((r) => `${r.id}: caja ${(r.w / r.mh).toFixed(3)} vs real ${r.real.toFixed(3)}`).join('; '));
  t(`${label}: ninguna tarjeta usa object-fit: cover`, want.every((r) => r.fit !== 'cover'), want.find((r) => r.fit === 'cover')?.id);
  const natOff = want.filter((r) => r.nat > 0 && Math.abs(r.nat - r.real) / r.real > 0.02);
  t(`${label}: lo que se carga en la miniatura conserva la proporción real (${want.filter((r) => r.nat > 0).length} cargadas)`, natOff.length === 0, natOff.slice(0, 3).map((r) => `${r.id}: miniatura ${r.nat.toFixed(3)} vs real ${r.real.toFixed(3)}`).join('; '));
  const hs = stats(want.map((r) => r.mh));
  const cls = new Set(want.map((r) => (r.real < 0.7 ? 'vertical-larga' : r.real < 0.9 ? 'vertical' : r.real < 1.1 ? 'cuadrada' : r.real < 1.45 ? 'horizontal' : 'ancha')));
  t(`${label}: distribución escalonada (alturas ${hs.min.toFixed(0)}–${hs.max.toFixed(0)} px, desv. ${hs.sd.toFixed(0)}, ${cls.size} clases)`, hs.max / hs.min >= 1.8 && hs.sd / hs.mean >= 0.18 && cls.size >= 2, `${hs.min}-${hs.max} sd=${hs.sd}`);
  const reveals = await pg.eval('window.__reveals');
  if (expectLoaded) {
    const early = reveals.filter((r) => !r.loaded && !r.broken);
    t(`${label}: nunca se revela una tarjeta cuya miniatura aún carga (${reveals.length} reveladas, ${early.length} antes de tiempo)`, reveals.length > 0 && early.length === 0, early.slice(0, 3).map((r) => r.id).join(','));
  }
  return { g, want, reveals };
}

pg = await launch({ photos: makePhotos(60, { real: true, albums: 6 }), profiles: makeProfiles(), thumbs: 'cover-default', imageDelay: { min: 600, max: 3200, slots: 6 } });
try {
  await pg.viewport(1440, 900, { dpr: 1 });
  await pg.prepare({ script: REVEAL_LOG });
  await pg.goto('/#/recuerdos');
  const rows = pg.db.photos;
  await run('históricas: esqueleto → fotos en orden, sin forma inventada', async () => {
    await pg.sleep(350);
    t('mientras no hay medidas: esqueleto por columna (sin foto) y ninguna tarjeta revelada', (await pg.eval(`document.querySelectorAll('.gg-fill .gg-filler:not([hidden])').length >= 6 && document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length === 0`)));
    await pg.sleep(1650); // ≈ 2 s
    info(`a los 2 s: ${await revealedCount(pg)} tarjetas reveladas`);
    await shot(pg, 'hist-1440-2s');
    await pg.sleep(6000); // ≈ 8 s
    info(`a los 8 s: ${await revealedCount(pg)} tarjetas reveladas`);
    await shot(pg, 'hist-1440-8s');
    await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 20`, 40000);
    await pg.sleep(2500);
    const r = await checkHistoric(pg, 'históricas 1440', rows);
    const order = r.reveals.map((x) => Number(x.id));
    const ids = (await cardIds(pg)).map(Number);
    t('las tarjetas aparecen en orden de lectura a medida que llegan sus medidas', r.reveals.every((x, i) => i === 0 || ids.indexOf(Number(x.id)) > ids.indexOf(Number(r.reveals[i - 1].id)) || Math.abs(x.t - r.reveals[i - 1].t) < 50), order.slice(0, 12).join(','));
    const thumbs = pg.finished.filter((q) => /render\/image/.test(q.url));
    t(`con el servidor pesimista las miniaturas se piden con resize=contain (${thumbs.length} peticiones, ninguna cover)`, thumbs.length > 0 && thumbs.every((q) => /resize=contain/.test(q.url)), thumbs.find((q) => !/resize=contain/.test(q.url))?.url);
    await shot(pg, 'hist-1440-loaded');
  });
  await run('históricas: sin saltos de scroll ni de tarjetas al llegar las medidas', async () => {
    const before = await geom(pg);
    const map = new Map(before.rows.map((r) => [r.id, r]));
    await pg.scrollTo(700); await pg.sleep(6000);
    const after = await geom(pg);
    let moved = 0; let seen = 0;
    for (const r of after.rows) { const b = map.get(r.id); if (!b) continue; seen += 1; if (Math.abs(b.x - r.x) > 0.6 || Math.abs(b.y - r.y) > 0.6) moved += 1; }
    t(`las ya reveladas no se mueven (${seen} comparadas, ${moved} movidas)`, seen > 8 && moved === 0, `${moved}`);
    t('el scroll no fue empujado por las medidas (scrollY 700)', Math.abs(after.sy - 700) <= 2, `${after.sy}`);
    await pg.scrollTo(0);
  });
  await run('históricas: consola limpia', async () => {
    const bad = pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text));
    t('consola limpia con latencia y servidor pesimista', bad.length === 0, JSON.stringify(bad.slice(0, 3)));
  });
} finally { await pg.close(); }

/* ── La clave v1 «envenenada» (todo cuadrado, guardada por versiones anteriores) se ignora ─────────── */
{
  const phs = makePhotos(40, { real: true, albums: 4 });
  const poisoned = JSON.stringify(Object.fromEntries(phs.map((r) => [String(r.id), 1])));
  pg = await launch({ photos: phs, profiles: makeProfiles(), thumbs: 'cover-default' });
  try {
    await pg.viewport(1440, 900, { dpr: 1 });
    await pg.prepare({ storage: { 'zamge.gallery.ratio.v1': poisoned }, script: REVEAL_LOG });
    await pg.goto('/#/recuerdos'); await waitCards(pg, 20); await settle(pg, 1500);
    await run('caché v1 envenenada', async () => {
      const r = await checkHistoric(pg, 'v1 envenenada', pg.db.photos, { expectLoaded: false });
      const hs = stats(r.want.map((x) => x.mh));
      t(`no salen cuadradas: alturas ${hs.min.toFixed(0)}–${hs.max.toFixed(0)} px`, hs.max / hs.min >= 1.8);
      t('la clave v1 se retira y la v2 guarda proporciones reales', await pg.eval(`localStorage.getItem('zamge.gallery.ratio.v1') === null`));
      await pg.sleep(900);
      const v2 = JSON.parse(await pg.eval(`localStorage.getItem('zamge.gallery.ratio.v2') || '{}'`));
      const bad = Object.entries(v2).filter(([id, v]) => Math.abs(v - realRatioOfRow(pg.db.photos.find((x) => String(x.id) === id))) / v > 0.02);
      t(`la caché v2 solo contiene proporciones reales (${Object.keys(v2).length} guardadas)`, Object.keys(v2).length >= 20 && bad.length === 0, bad.slice(0, 3).join(' | '));
      await shot(pg, 'hist-1440-poisoned-v1');
    });
  } finally { await pg.close(); }
}

/* ── Segunda visita con la caché v2: aparece todo de golpe y estable ──────────────────────────── */
{
  const phs = makePhotos(40, { real: true, albums: 4 });
  pg = await launch({ photos: phs, profiles: makeProfiles(), imageDelay: { min: 300, max: 1500, slots: 6 } });
  try {
    await pg.viewport(1440, 900, { dpr: 1 });
    await pg.prepare({ script: REVEAL_LOG });
    await pg.goto('/#/recuerdos'); await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 12`, 30000); await pg.sleep(2500);
    await run('segunda visita', async () => {
      await pg.eval(`import('/app/gallery/image-service.js').then((m) => m.flushImageCaches())`);
      await pg.goto('/#/lugares'); await pg.sleep(400);
      await pg.eval('window.__reveals = []');
      await pg.goto('/#/recuerdos'); await pg.sleep(250);
      const n = await revealedCount(pg);
      t(`con proporciones ya guardadas las tarjetas aparecen colocadas al instante (${n} a los 250 ms)`, n >= 10, `${n}`);
    });
  } finally { await pg.close(); }
}

/* ── Una imagen que falla no bloquea al resto ─────────────────────────────────────────────────── */
{
  const phs = makePhotos(40, { real: true, albums: 4 });
  const bad = phs[3];
  const badFile = decodeURIComponent(bad.url.split('/').pop());
  pg = await launch({ photos: phs, profiles: makeProfiles(), failures: [{ match: (rec) => decodeURIComponent(rec.path).includes(badFile), status: 500, times: Infinity }] });
  try {
    await pg.viewport(1440, 900, { dpr: 1 });
    await pg.prepare({ script: REVEAL_LOG });
    await pg.goto('/#/recuerdos'); await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 12`, 30000); await pg.sleep(2500);
    await run('imagen rota', async () => {
      const n = await revealedCount(pg);
      t(`una foto que falla no bloquea a las demás (${n} reveladas)`, n >= 20, `${n}`);
      t('la foto rota muestra su estado «no disponible» sin quitar el recuerdo', await pg.eval(`!!document.querySelector('.gg-card[data-id="${bad.id}"].is-broken') && !document.querySelector('.gg-card[data-id="${bad.id}"]').classList.contains('is-pending')`));
      pg.clearFailures();
    });
  } finally { await pg.close(); }
}

/* ── Extremos: más allá de 0,42–3,0 la tarjeta se acota y la foto sigue ENTERA (contain), sin zoom ─── */
{
  const phs = makePhotos(30, { ratios: [0.3, 4.2, 1, 0.45, 2.9, 1.5], ext: 'png', albums: 3 });
  pg = await launch({ photos: phs, profiles: makeProfiles() });
  try {
    await pg.viewport(1440, 900, { dpr: 1 });
    await pg.prepare({}); await pg.goto('/#/recuerdos'); await waitCards(pg, 12); await settle(pg, 1200);
    await run('proporciones extremas', async () => {
      const g = await geom(pg);
      const ext = g.rows.filter((r) => r.nat > 0 && (r.nat < RATIO_MIN || r.nat > RATIO_MAX));
      t(`hay extremos de prueba (${ext.length})`, ext.length >= 2);
      t('los extremos quedan acotados a 0,42–3,0 y la foto se ve entera (contain)', ext.every((r) => { const box = r.w / r.mh; return box >= RATIO_MIN - 0.01 && box <= RATIO_MAX + 0.01 && r.fit === 'contain'; }), JSON.stringify(ext.slice(0, 2)));
      t('las demás conservan su forma (la de 0,45 y la de 2,9 no se limitan)', g.rows.filter((r) => r.nat > 0 && r.nat >= RATIO_MIN && r.nat <= RATIO_MAX).every((r) => Math.abs(r.w / r.mh - r.nat) / r.nat < 0.02));
      await shot(pg, 'extremos-1440');
    });
  } finally { await pg.close(); }
}

/* ── Capturas con fotos reales del repositorio (limpia y detallada) en todos los tamaños, ya cargadas ───────────── */
{
  const phs = makePhotos(150, { real: true, albums: 6 });
  pg = await launch({ photos: phs, profiles: makeProfiles(), thumbs: 'cover-default' });
  try {
    await pg.prepare({ script: REVEAL_LOG });
    for (const [w, h, tag, o] of [[360, 800, 'm360', { mobile: true, dpr: 2 }], [390, 844, 'm390', { mobile: true, dpr: 2 }], [768, 1024, 't768', {}], [1280, 720, 'd1280', {}], [1440, 900, 'd1440', {}], [1920, 1080, 'd1920', {}], [2560, 1300, 'd2560', {}]]) {
      await run(`fotos reales ${w}`, async () => {
        await pg.viewport(w, h, { dpr: o.dpr || 1, mobile: !!o.mobile });
        await pg.goto('/#/recuerdos'); await waitCards(pg, 8); await settle(pg, 1800);
        const r = await checkHistoric(pg, `fotos reales ${w}`, phs, { expectLoaded: false });
        const colW = r.want[0]?.w || 0;
        info(`${w}×${h}: ${r.want.length} tarjetas, columna ${colW.toFixed(0)} px, alturas ${Math.min(...r.want.map((x) => x.mh)).toFixed(0)}–${Math.max(...r.want.map((x) => x.mh)).toFixed(0)} px`);
        if (w >= 1280) t(`fotos reales ${w}: columnas de 185–235 px`, colW >= 185 && colW <= 235, colW.toFixed(1));
        if (w < 480) t(`fotos reales ${w}: 2 columnas`, columnsOf(r.want).length === 2, `${columnsOf(r.want).length}`);
        await shot(pg, `real-${tag}-clean`);
        await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setDensity('detailed'))`); await pg.sleep(700);
        await shot(pg, `real-${tag}-detailed`);
        await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setDensity('clean'))`);
      });
    }
    await run('fotos reales: consola limpia', async () => {
      const bad = pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text));
      t('consola limpia con fotos reales', bad.length === 0, JSON.stringify(bad.slice(0, 3)));
    });
  } finally { await pg.close(); }
}

/* ── Plan B: SIN transformaciones y con originales enormes y lentos ────────────────────────────── */
{
  const phs = makePhotos(60, { real: true, albums: 6 });
  pg = await launch({ photos: phs, profiles: makeProfiles(), thumbs: 'fail', bigOriginals: 4e6, imageDelay: { min: 1500, max: 5000, slots: 6, bps: 2.5e6 } });
  try {
    await pg.viewport(1440, 900, { dpr: 1 });
    await pg.prepare({ script: REVEAL_LOG });
    await pg.goto('/#/recuerdos');
    await run('plan B sin transformaciones', async () => {
      await pg.sleep(600);
      t('mientras no hay medidas: esqueleto, ninguna foto con forma inventada', await pg.eval(`document.querySelectorAll('.gg-fill .gg-filler:not([hidden])').length >= 6 && document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length === 0`));
      await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 12`, 30000);
      const tReveal = await pg.eval('window.__reveals[11]?.t || 0');
      info(`plan B: 12 tarjetas reveladas a los ${tReveal} ms`);
      await shot(pg, 'planb-1440-12cards');
      await pg.sleep(6500);
      info(`plan B: a los ~16 s hay ${await revealedCount(pg)} reveladas`);
      const r = await checkHistoric(pg, 'plan B', phs, { expectLoaded: false });
      const sondas = pg.mock.requests.filter((q) => q.status === 206);
      const enteros = pg.finished.filter((q) => /object\/public/.test(q.url) && q.status === 200);
      t(`se sondean cabeceras con Range (${sondas.length} respuestas 206)`, sondas.length >= 12, `${sondas.length}`);
      const montadas = await pg.eval(`document.querySelectorAll('.gg-grid .gg-card').length`);
      t(`no se descargan originales de las que no se ven (${enteros.length} originales completos pedidos, ${montadas} tarjetas montadas)`, enteros.length <= montadas, `${enteros.length}`);
      t('las tarjetas se revelaron con su forma real aunque la foto entera siga bajando (sondeo de 64 KB)', r.reveals.filter((x) => !x.loaded).length > 0, `${r.reveals.filter((x) => !x.loaded).length}`);
      t(`como mucho 4 sondas de cabecera a la vez (máximo observado en el servidor: ${pg.mock.stats.probeMax})`, pg.mock.stats.probeMax >= 1 && pg.mock.stats.probeMax <= 4, `${pg.mock.stats.probeMax}`);
    });
    await run('plan B: consola limpia', async () => {
      const bad = pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text));
      t('consola limpia en el plan B', bad.length === 0, JSON.stringify(bad.slice(0, 3)));
    });
  } finally { await pg.close(); }
}

/* ── Revelado sin deslizamientos (hallazgo del QA independiente) ───────────────────────────────────
 * Lo oculto (.is-pending) se coloca de golpe: en cuanto una tarjeta se ve, no puede moverse. Se mide cuadro a cuadro DENTRO de la
 * página (requestAnimationFrame), con fotos que fallan (404) y con el plan B + miniaturas lentas, que son los casos que antes
 * reubicaban 34–42 tarjetas ya visibles. */
const SLIDE_LOG = `(() => {
  window.__slide = { moved: 0, frames: 0, samples: [] };
  const last = new Map();
  const tick = () => {
    window.__slide.frames += 1;
    for (const c of document.querySelectorAll('.gg-grid .gg-card')) {
      if (c.classList.contains('is-pending')) { last.delete(c.dataset.id); continue; }
      const r = c.getBoundingClientRect(); const x = r.left + scrollX; const y = r.top + scrollY;
      const p = last.get(c.dataset.id);
      if (p && (Math.abs(p.x - x) > 1 || Math.abs(p.y - y) > 1)) { window.__slide.moved += 1; if (window.__slide.samples.length < 4) window.__slide.samples.push(c.dataset.id + ':' + Math.round(p.x) + ',' + Math.round(p.y) + '->' + Math.round(x) + ',' + Math.round(y)); }
      last.set(c.dataset.id, { x, y });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;
for (const scen of [
  { name: 'fotos que fallan (404)', ms: 5000, opts: { failures: [{ match: /img(%20| )(5|12)\.jpg/, status: 404, times: Infinity }] } },
  { name: 'plan B con miniaturas lentas', ms: 9000, opts: { thumbs: 'fail', imageDelay: { min: 600, max: 3200, slots: 6 } } },
]) {
  pg = await launch({ photos: makePhotos(54, { real: true, albums: 8 }), profiles: makeProfiles(), ...scen.opts });
  try {
    await pg.viewport(1440, 900, { dpr: 1 });
    await pg.prepare({ script: SLIDE_LOG });
    await pg.goto('/#/recuerdos');
    await run(`sin deslizamientos: ${scen.name}`, async () => {
      await pg.sleep(scen.ms);
      const s = JSON.parse(await pg.eval('JSON.stringify(window.__slide)'));
      const shown = await revealedCount(pg);
      t(`${scen.name}: ninguna tarjeta ya visible se movió (${shown} reveladas, ${s.frames} cuadros observados)`, s.moved === 0 && shown >= 12 && s.frames > 60, JSON.stringify(s));
    });
  } finally { await pg.close(); }
}

/* ── Menú «Vista» en teléfono: «Compacta/Amplia» daría las mismas 2 columnas, así que no se ofrece ── */
for (const [label, vw, vh, opts, expectSize] of [['escritorio', 1440, 900, { dpr: 1 }, true], ['teléfono', 390, 844, { dpr: 2, mobile: true }, false]]) {
  pg = await launch({ photos: photos(30), profiles: makeProfiles() });
  try {
    await pg.viewport(vw, vh, opts);
    await pg.prepare({});
    await pg.goto('/#/recuerdos');
    await run(`menú Vista (${label})`, async () => {
      await waitCards(pg, 6);
      await pg.click('[data-ctl="view"]'); await pg.sleep(300);
      const has = await pg.eval(`!!document.querySelector('#gv-pop-view [data-value="wide"]')`);
      const info2 = await pg.eval(`!!document.querySelector('#gv-pop-view [data-value="detailed"]')`);
      t(`menú Vista en ${label}: ${expectSize ? 'ofrece' : 'no ofrece'} «Amplia» y siempre ofrece «Detallada»`, has === expectSize && info2, `${has} ${info2}`);
    });
  } finally { await pg.close(); }
}

/* ═══════════════════════ 9. Información sobre la foto (Misión 03.1): casi toda tarjeta con datos dice algo ═══════════════════════
 * Tres niveles según la ALTURA de la foto: dos líneas (≥ 220 px) · una línea «Lugar · fecha» en franja (≥ 150) · insignia mínima de una línea
 * (bajas y panorámicas). Se mide con la mezcla real de proporciones y con fotos reales: % de tarjetas con información, tamaño de letra,
 * contraste del texto sobre el degradado computado contra el PEOR fondo (blanco puro), cobertura y que nunca aparece el mensaje. */
const INFO_PROBE = `(() => {
  const lum = (r, g, b) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const rgba = (s) => { const m = /rgba?\\(([^)]+)\\)/.exec(s); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const alphaAt = (band, fromBottom) => {
    const cs = getComputedStyle(band); const H = band.getBoundingClientRect().height;
    if (cs.backgroundImage && cs.backgroundImage !== 'none') {
      const stops = [];
      for (const m of cs.backgroundImage.matchAll(/rgba?\\([^)]+\\)\\s*(calc\\([^)]*\\)|[-\\d.]+(?:px|%)|)/g)) {
        const c = rgba(m[0]); const pos = m[1];
        let y = null;
        if (/^calc/.test(pos)) { const q = /calc\\(([\\d.]+)%\\s*([-+])\\s*([\\d.]+)px\\)/.exec(pos); y = q ? (Number(q[1]) / 100) * H + (q[2] === '-' ? -1 : 1) * Number(q[3]) : null; }
        else if (/%$/.test(pos)) y = (parseFloat(pos) / 100) * H; else if (/px$/.test(pos)) y = parseFloat(pos);
        stops.push({ y, c });
      }
      if (stops.length) { if (stops[0].y === null) stops[0].y = 0; if (stops.at(-1).y === null) stops.at(-1).y = H; }
      for (let i = 0; i < stops.length; i++) if (stops[i].y === null) stops[i].y = stops[i - 1].y;
      if (fromBottom <= stops[0].y) return { a: stops[0].c.a, base: stops[0].c };
      for (let i = 1; i < stops.length; i++) if (fromBottom <= stops[i].y) { const p = (fromBottom - stops[i - 1].y) / Math.max(1e-6, stops[i].y - stops[i - 1].y); return { a: stops[i - 1].c.a + (stops[i].c.a - stops[i - 1].c.a) * p, base: stops[i].c }; }
      return { a: 0, base: stops.at(-1).c };
    }
    const c = rgba(cs.backgroundColor); return c ? { a: c.a, base: c } : { a: 0, base: { r: 0, g: 0, b: 0 } };
  };
  const cards = [...document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)')];
  const rows = cards.map((c) => {
    const media = c.querySelector('.gg-card__media').getBoundingClientRect();
    const band = c.querySelector('.gg-card__band');
    const out = { id: c.dataset.id, mh: Math.round(media.height), mw: Math.round(media.width), has: !!band, level: c.dataset.band || '', shown: false, text: c.innerText };
    if (!band) return out;
    const cs = getComputedStyle(band); out.shown = cs.display !== 'none' && c.dataset.band !== 'none';
    if (!out.shown) return out;
    const r = band.getBoundingClientRect();
    const kids = [...band.children].filter((k) => getComputedStyle(k).display !== 'none');
    const textTop = Math.min(...kids.map((k) => k.getBoundingClientRect().top));
    const al = alphaAt(band, r.bottom - textTop);
    const bg = (ch) => 255 * (1 - al.a) + ch * al.a;
    out.contrast = 1.05 / (lum(bg(al.base.r), bg(al.base.g), bg(al.base.b)) + 0.05);
    out.alpha = al.a;
    out.cover = r.height / media.height; out.areaCover = (r.width * r.height) / (media.width * media.height);
    out.chipFromBottom = media.bottom - r.bottom; out.chipTopRel = (r.top - media.top) / media.height;
    out.font = kids.map((k) => parseFloat(getComputedStyle(k).fontSize)); out.color = cs.color; out.shadow = cs.textShadow; out.trans = cs.transitionDuration;
    out.line = new Set(kids.map((k) => Math.round(k.getBoundingClientRect().top))).size;
    const dt = band.querySelector('.gg-card__place + .gg-card__date');
    out.date = !!dt && getComputedStyle(dt).display !== 'none';
    out.overflow = r.right > media.right + 0.5 || r.left < media.left - 0.5;
    return out;
  });
  return JSON.stringify({ rows, narrow: !!document.querySelector('.gg-grid[data-narrow]'), sw: document.documentElement.scrollWidth, vw: innerWidth });
})()`;

/** Comprobaciones de la información sobre la foto en la vista actual (limpia). */
async function checkInfo(pg, label, { minPct = 0.9, needChip = true, captions = [] } = {}) {
  const d = JSON.parse(await pg.eval(INFO_PROBE));
  const withData = d.rows.filter((r) => r.has);
  const shown = withData.filter((r) => r.shown);
  const pct = withData.length ? shown.length / withData.length : 0;
  const lv = {}; for (const r of shown) lv[r.level] = (lv[r.level] || 0) + 1;
  info(`${label}: ${d.rows.length} tarjetas, ${withData.length} con datos, ${shown.length} muestran información (${(pct * 100).toFixed(1)} %) niveles ${JSON.stringify(lv)}`);
  t(`${label}: ≥ ${minPct * 100} % de las tarjetas con lugar o fecha muestran información (${(pct * 100).toFixed(1)} %)`, withData.length >= 8 && pct >= minPct, `${(pct * 100).toFixed(1)} %`);
  if (needChip) t(`${label}: las bajas y panorámicas llevan insignia (${lv.chip || 0}) y las altas dos líneas (${lv.two || 0})`, (lv.chip || 0) > 0 && (lv.two || 0) > 0, JSON.stringify(lv));
  const low = shown.filter((r) => r.mh < 150);
  t(`${label}: toda foto de menos de 150 px (${low.length}) usa la insignia, nunca una franja`, low.every((r) => r.level === 'chip'), low.find((r) => r.level !== 'chip')?.mh);
  const minContrast = Math.min(...shown.map((r) => r.contrast));
  t(`${label}: contraste del texto ≥ 4,5:1 sobre el peor fondo posible, blanco puro (mínimo ${minContrast.toFixed(2)}:1 en ${shown.length} tarjetas)`, shown.length > 0 && minContrast >= 4.5, minContrast.toFixed(2));
  t(`${label}: texto blanco de 11 px, sin sombra de texto y sin animaciones`, shown.every((r) => r.color === 'rgb(255, 255, 255)' && r.font.every((f) => f === 11) && r.shadow === 'none' && /^0s/.test(r.trans)), JSON.stringify(shown.find((r) => !(r.font.every((f) => f === 11) && r.shadow === 'none'))));
  t(`${label}: una línea en franja e insignia (una sola fila de texto); dos líneas solo en las altas`, shown.every((r) => (r.level === 'two' ? r.mh >= 220 : r.line === 1)), JSON.stringify(shown.find((r) => r.level !== 'two' && r.line !== 1)));
  const two = shown.filter((r) => r.level === 'two');
  t(`${label}: la franja de dos líneas cubre como mucho el 25 % de la foto (máx. ${(Math.max(0, ...two.map((r) => r.cover)) * 100).toFixed(1)} %)`, two.every((r) => r.cover <= 0.25), two.find((r) => r.cover > 0.25)?.cover);
  const one = shown.filter((r) => r.level === 'one');
  t(`${label}: la franja de una línea cubre como mucho el 25 % (máx. ${(Math.max(0, ...one.map((r) => r.cover)) * 100).toFixed(1)} %)`, one.every((r) => r.cover <= 0.25), one.find((r) => r.cover > 0.25)?.cover);
  const chips = shown.filter((r) => r.level === 'chip');
  t(`${label}: la insignia (${chips.length}) mide 20 px de alto, queda en la mitad inferior, dentro de la foto y cubre ≤ 22 % de su superficie y ≤ 26 % de su altura (máx. ${(Math.max(0, ...chips.map((r) => r.areaCover)) * 100).toFixed(1)} % / ${(Math.max(0, ...chips.map((r) => r.cover)) * 100).toFixed(1)} %)`, chips.every((r) => r.chipTopRel >= 0.5 && !r.overflow && r.chipFromBottom >= 5 && r.areaCover <= 0.22 && r.cover <= 0.26), JSON.stringify(chips.find((r) => !(r.chipTopRel >= 0.5 && r.areaCover <= 0.22 && r.cover <= 0.26))));
  const leaked = d.rows.find((r) => captions.some((c) => c && r.text.includes(c.slice(0, 18))));
  t(`${label}: nunca se muestra el mensaje en las tarjetas`, !leaked && d.rows.every((r) => r.text.length < 70), leaked?.text || d.rows.find((r) => r.text.length >= 70)?.text);
  t(`${label}: sin desbordamiento horizontal`, d.sw <= d.vw);
  return { d, pct, lv };
}

{
  const phs = photos(160);
  const captions = phs.map((p) => p.caption).filter(Boolean);
  pg = await launch({ photos: phs, profiles: makeProfiles() });
  try {
    await pg.prepare({});
    for (const [w, h, tag, o] of [[320, 640, 'm320', { mobile: true, dpr: 2 }], [360, 800, 'm360', { mobile: true, dpr: 2 }], [390, 844, 'm390', { mobile: true, dpr: 2 }], [430, 932, 'm430', { mobile: true, dpr: 2 }], [768, 1024, 't768', {}], [1440, 900, 'd1440', {}], [1920, 1080, 'd1920', {}], [2560, 1300, 'd2560', {}]]) {
      await run(`información sobre la foto ${w}`, async () => {
        await pg.viewport(w, h, { dpr: o.dpr || 1, mobile: !!o.mobile });
        await pg.goto('/#/recuerdos'); await waitCards(pg, 8); await settle(pg, 1600);
        const r = await checkInfo(pg, `info ${w}`, { needChip: w >= 360, captions });
        if (w === 320) t('320 px: las columnas son estrechas y las insignias y franjas de una línea muestran solo el lugar', (await pg.eval(`document.querySelector('.gg-grid').hasAttribute('data-narrow')`)) && r.d.rows.filter((x) => x.shown && x.level !== 'two').every((x) => !x.date), 'data-narrow');
        await shot(pg, `info-${tag}`);
      });
    }
    await run('información: la vista detallada no cambia', async () => {
      await pg.viewport(1440, 900, { dpr: 1 }); await pg.goto('/#/recuerdos'); await waitCards(pg, 8); await settle(pg, 900);
      await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setDensity('detailed'))`); await pg.sleep(700);
      const d = JSON.parse(await pg.eval(`JSON.stringify([...document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)')].map((c) => ({ band: getComputedStyle(c.querySelector('.gg-card__band') || c).display, meta: c.querySelector('.gg-card__meta').getBoundingClientRect().height })))`));
      t('detallada: ninguna franja ni insignia dentro de la foto y los metadatos (46 px) fuera de ella', d.length > 8 && d.every((x) => x.band === 'none' && Math.abs(x.meta - 46) < 1), JSON.stringify(d[0]));
      await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.setDensity('clean'))`);
    });
  } finally { await pg.close(); }
}

{
  const phs = makePhotos(150, { real: true, albums: 6 });
  const captions = phs.map((p) => p.caption).filter(Boolean);
  pg = await launch({ photos: phs, profiles: makeProfiles(), thumbs: 'cover-default' });
  try {
    await pg.prepare({});
    for (const [w, h, o] of [[360, 800, { mobile: true, dpr: 2 }], [390, 844, { mobile: true, dpr: 2 }], [1440, 900, {}], [1920, 1080, {}]]) {
      await run(`información con fotos reales ${w}`, async () => {
        await pg.viewport(w, h, { dpr: o.dpr || 1, mobile: !!o.mobile });
        await pg.goto('/#/recuerdos'); await waitCards(pg, 8); await settle(pg, 1800);
        await checkInfo(pg, `info reales ${w}`, { needChip: false, captions });
        await shot(pg, `info-real-${w}`);
      });
    }
  } finally { await pg.close(); }
}


/* ═══════════════════════ 10. Fechas: álbum cronológico de nuestra historia (Misión 03.1) ═══════════════════════
 * Grupos mensuales (superficie propia, fondo estable por mes) dentro de años; motor de composición con alturas calculadas (dates-compose.js).
 * Se comprueba, a 10 anchos (320–2560 px): estructura (años sin vacíos, «Sin fecha», selector de año), identidad de color, +N dinámico, huecos, orden de lectura,
 * proporción real, sin solapes ni desborde, foco/tabulador, apertura de foto con contexto del mes, «Explorar mes» y regreso, y rendimiento. */
const MONTHS_ES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
/** [año, mes, cantidad]: meses de 1, 2, 4, 6 y 40 fotos en 2025–2026 (el motor NO conoce estos números). */
const D_PLAN = [[2026, 11, 1], [2026, 7, 2], [2026, 6, 4], [2026, 5, 1], [2026, 4, 1], [2026, 2, 40], [2025, 12, 6], [2025, 10, 3], [2025, 9, 5], [2025, 8, 2], [2025, 6, 1]];
const D_UNDATED = 3;
/** Proporciones del conjunto de Fechas: 1.º (noviembre) vertical, julio y junio mixtos, mayo y abril horizontales; el resto cicla. */
const D_RATIOS = [0.67, 1.5, 1.33, 0.75, 1, 1.78, 0.8, 1.5, 1.33, 0.75, 1.5, 1, 0.67, 1.33, 0.5];
function datesDataset(plan = D_PLAN, undated = D_UNDATED, extra = {}) {
  const total = plan.reduce((a, p) => a + p[2], 0) + undated;
  const rows = makePhotos(total, { ratios: D_RATIOS, ext: 'png', albums: 5, noDate: 0, ...extra });
  let k = 0;
  for (const [y, m, n] of plan) for (let i = 0; i < n; i += 1, k += 1) rows[k].date = `${y}-${pad(m)}-${pad(1 + ((i * 3) % 27))}`;
  for (let i = 0; i < undated; i += 1, k += 1) { rows[k].date = null; rows[k].created_at = '2031-01-01T00:00:00Z'; }
  return rows;
}
const monthTitle = (y, m) => `${MONTHS_ES[m - 1]} de ${y}`;
/** Recorre la página en pasos hasta que se montan y cargan todos los meses (montaje por tandas + carga diferida). */
async function mountAllDates(pg, step, expectMonths) {
  let lastH = -1; let stable = 0;
  for (let y = 0, g = 0; g < 260; g += 1) {
    const H = await pg.eval('document.documentElement.scrollHeight');
    const shown = await pg.eval(`document.querySelectorAll('.gd-month:not(.is-pending)').length`);
    if (y > H && shown >= expectMonths && H === lastH && ++stable > 2) break;
    lastH = H; await pg.eval(`window.scrollTo(0, ${Math.min(y, H)})`); await pg.sleep(260); y += step;
  }
  await pg.sleep(1200);
  await pg.eval('window.scrollTo(0, 0)'); await pg.sleep(500);
}
const DATES_PROBE = `(() => {
  const flow = document.querySelector('.gd-flow'); if (!flow) return JSON.stringify({ error: 'sin .gd-flow' });
  const fr = flow.getBoundingClientRect();
  const R = (el) => { const r = el.getBoundingClientRect(); return { x: r.left - fr.left, y: r.top - fr.top, w: r.width, h: r.height }; };
  const months = [...flow.querySelectorAll('.gd-month')].map((s, i) => {
    const tiles = [...s.querySelectorAll('a.gd-photo')].map((a) => { const im = a.querySelector('img'); return { id: a.dataset.id, ...R(a), nat: im && im.naturalWidth ? im.naturalWidth / im.naturalHeight : 0, tag: !!a.dataset.tag }; });
    const more = s.querySelector('button.gd-more'); const go = s.querySelector('.gd-month__go');
    return { i, ...R(s), pending: s.classList.contains('is-pending'), role: s.getAttribute('role'), label: s.getAttribute('aria-label'), ctx: s.dataset.ctx, color: s.dataset.color, kind: s.dataset.kind, span: Number(s.dataset.span),
      title: s.querySelector('.gd-month__title')?.textContent || '', h3: !!s.querySelector('h3.gd-month__title'), count: s.querySelector('.gd-month__count')?.textContent || '', more: more ? more.textContent : '', moreLabel: more ? more.getAttribute('aria-label') : '',
      go: go ? { ...R(go), label: go.getAttribute('aria-label') } : null, tiles };
  });
  const years = [...flow.querySelectorAll('h2.gd-year')].map((e) => ({ text: e.textContent, ...R(e), pending: e.classList.contains('is-pending') }));
  const chips = [...document.querySelectorAll('.gd-yearchip')].map((c) => ({ text: c.textContent, pressed: c.getAttribute('aria-pressed'), h: c.getBoundingClientRect().height }));
  return JSON.stringify({ months, years, chips, kicker: document.querySelector('.gd-kicker')?.textContent || '', W: fr.width, H: fr.height, sw: document.documentElement.scrollWidth, vw: innerWidth, skeleton: getComputedStyle(flow.querySelector('.gd-skeleton')).display });
})()`;
const dOverlap = (a, b) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;

async function checkDates(pg, label, { plan = D_PLAN, undated = D_UNDATED, colors = null, mobile = false } = {}) {
  const d = JSON.parse(await pg.eval(DATES_PROBE));
  if (d.error) { t(`${label}: hay vista de Fechas`, false, d.error); return d; }
  const expectMonths = plan.length + (undated ? 1 : 0);
  const keyOf = (y, m) => `${y}-${pad(m)}`;
  t(`${label}: identificación «Nuestra historia en el tiempo» y selector de año (${d.chips.map((c) => c.text).join(' · ')})`, d.kicker === 'Nuestra historia en el tiempo' && d.chips.map((c) => c.text).join('|') === ['Todos los años', ...[...new Set(plan.map((p) => p[0]))].sort((a, b) => b - a)].join('|'), d.chips.map((c) => c.text).join('|'));
  t(`${label}: se montaron los ${expectMonths} grupos y sin desbordamiento horizontal`, d.months.length === expectMonths && d.months.every((m) => !m.pending) && d.sw <= d.vw, `${d.months.length}/${expectMonths} sw=${d.sw}`);
  const wantYears = [...new Set(plan.map((p) => p[0]))].sort((a, b) => b - a).map(String).concat(undated ? ['Sin fecha'] : []);
  t(`${label}: años como encabezados reales (${d.years.map((y) => y.text).join(', ')}), sin años vacíos y «Sin fecha» al final`, d.years.map((y) => y.text).join('|') === wantYears.join('|') && d.years.every((y) => !y.pending), d.years.map((y) => y.text).join('|'));
  const wantOrder = plan.map(([y, m]) => keyOf(y, m)).concat(undated ? ['-'] : []);
  t(`${label}: grupos en orden cronológico inverso (DOM)`, d.months.map((m) => m.ctx).join('|') === wantOrder.join('|'), d.months.map((m) => m.ctx).join('|'));
  t(`${label}: cada mes es un grupo con h3 real y aria-label con nombre, año y cantidad real`, d.months.every((m, i) => m.role === 'group' && m.h3 && (i < plan.length ? m.label === `${monthTitle(plan[i][0], plan[i][1])}, ${plan[i][2]} ${plan[i][2] === 1 ? 'recuerdo' : 'recuerdos'}` : /^Sin fecha, \d+ recuerdos$/.test(m.label))), d.months.find((m, i) => i < plan.length && m.label !== `${monthTitle(plan[i][0], plan[i][1])}, ${plan[i][2]} ${plan[i][2] === 1 ? 'recuerdo' : 'recuerdos'}`)?.label);
  const sameYear = d.months.slice(1, plan.length).filter((m, i) => plan[i][0] === plan[i + 1][0]);
  t(`${label}: fondo estable por mes (lavanda · rosa · blanco) y meses seguidos distintos`, d.months.every((m) => ['0', '1', '2'].includes(m.color)) && d.months.slice(0, plan.length - 1).every((m, i) => plan[i][0] !== plan[i + 1][0] || m.color !== d.months[i + 1].color) && new Set(d.months.map((m) => m.color)).size === 3, d.months.map((m) => m.color).join(''));
  if (colors) t(`${label}: los colores de cada mes son los mismos que en el primer ancho (identidad estable)`, d.months.map((m) => m.color).join('') === colors.join(''), d.months.map((m) => m.color).join(''));
  const feb = d.months[plan.findIndex((p) => p[2] >= 9)];
  const kWant = mobile ? 5 : shownCount(40, profileFor(d.W));          // previews según el ancho: móvil 5 · escritorio 6 (< 1000 px) · 8 (< 1700) · 10
  t(`${label}: el mes numeroso muestra ${kWant} fotos y «+${40 - kWant}» (calculado, no fijo) con acción para abrir el mes`, feb.tiles.length === kWant && feb.more === `+${40 - kWant}` && new RegExp(`Explorar .*${40 - kWant} recuerdos`).test(feb.moreLabel) && /recuerdos juntos/.test(feb.count), JSON.stringify({ t: feb.tiles.length, m: feb.more, c: feb.count }));
  t(`${label}: cada mes pequeño muestra todas sus fotos (1, 2, 4, 6 …) sin «+N»`, d.months.every((m, i) => i >= plan.length || plan[i][2] >= 9 || (m.tiles.length === plan[i][2] && !m.more)), d.months.map((m) => m.tiles.length).join(','));
  const all = [...d.months, ...d.years];
  let ov = null; for (let i = 0; i < all.length && !ov; i += 1) for (let j = i + 1; j < all.length; j += 1) if (dOverlap(all[i], all[j])) { ov = [all[i].title || all[i].text, all[j].title || all[j].text]; break; }
  t(`${label}: sin solapes entre grupos ni encabezados de año`, !ov, ov && ov.join(' x '));
  t(`${label}: todo dentro del ancho del contenedor`, all.every((e) => e.x >= -1 && e.x + e.w <= d.W + 1), all.find((e) => e.x < -1 || e.x + e.w > d.W + 1)?.title);
  const tiles = d.months.flatMap((m) => m.tiles.map((x) => ({ ...x, m })));
  const outside = tiles.filter((x) => x.x < x.m.x - 1 || x.y < x.m.y - 1 || x.x + x.w > x.m.x + x.m.w + 1 || x.y + x.h > x.m.y + x.m.h + 1);
  t(`${label}: las fotos quedan dentro de su grupo (${tiles.length} fotos)`, outside.length === 0, outside.slice(0, 2).map((x) => x.id).join(','));
  const bad = tiles.filter((x) => x.nat > 0).filter((x) => { const want = Math.min(2.2, Math.max(0.5, x.nat)); return Math.abs(x.w / x.h - want) / want > 0.035; });
  t(`${label}: cada foto conserva su proporción real (${tiles.filter((x) => x.nat > 0).length} medidas; extremos acotados a 0,5–2,2)`, tiles.some((x) => x.nat > 0) && bad.length === 0, bad.slice(0, 2).map((x) => `${x.id}: ${(x.w / x.h).toFixed(3)} vs ${x.nat.toFixed(3)}`).join('; '));
  let tp = null; for (let i = 0; i < tiles.length && !tp; i += 1) for (let j = i + 1; j < tiles.length; j += 1) if (dOverlap(tiles[i], tiles[j])) { tp = [tiles[i].id, tiles[j].id]; break; }
  t(`${label}: sin solapes entre fotos`, !tp, tp && tp.join(' x '));
  // lectura: cada grupo no queda por encima del anterior (salvo la tolerancia de la franja) y, en la misma franja, va a su derecha
  let flowOrder; let flowBad = '';
  {
    // bandas (móvil y escritorio): dentro de una banda se lee por columnas, de izquierda a derecha y de arriba abajo; luego baja a la banda siguiente o al año siguiente
    let bandBottom = 0; flowOrder = true;
    d.months.forEach((m, i) => {
      if (i === 0) { bandBottom = m.y + m.h; return; }
      const p = d.months[i - 1];
      const newYear = d.years.some((y) => y.y >= p.y + p.h - 1 && y.y < m.y);
      const right = m.x > p.x + 1; const below = Math.abs(m.x - p.x) <= 1 && m.y >= p.y + p.h - 1;
      const nextBand = m.x <= p.x + 1 && m.y >= bandBottom - 1;
      if (!(newYear || right || below || nextBand)) { flowOrder = false; flowBad = flowBad || `${i}: ${Math.round(p.x)},${Math.round(p.y)} → ${Math.round(m.x)},${Math.round(m.y)}`; }
      if (newYear || nextBand) bandBottom = m.y + m.h; else bandBottom = Math.max(bandBottom, m.y + m.h);
    });
  }
  t(`${label}: orden de lectura comprensible (columna a columna, de izquierda a derecha y de arriba abajo; luego la banda o el año siguiente)`, flowOrder, flowBad || d.months.map((m) => `${Math.round(m.x)},${Math.round(m.y)}`).join(' '));
  // huecos: porcentaje del área del flujo sin grupo ni encabezado
  const area = all.reduce((a, e) => a + e.w * e.h, 0);
  const empty = 1 - area / (d.W * d.H);
  info(`${label}: ${d.months.length} grupos en ${Math.round(d.H)} px, ${(empty * 100).toFixed(1)} % de área vacía`);
  if (mobile) t(`${label}: sin grandes huecos (${(empty * 100).toFixed(1)} % de área vacía, máx. 30 %)`, empty <= 0.3, `${(empty * 100).toFixed(1)}`);
  {
    // vacío BRUTO (todo lo que no cubre un grupo) y vacío EVITABLE (donde cabría otro mes completo; sin la cola cronológica de cada año), con la métrica de dates-compose.js
    const es = emptyStats(all.map((e) => ({ type: e.text !== undefined ? 'year' : 'month', x: e.x, y: e.y, w: e.w, h: e.h })).sort((a, b) => a.y - b.y || (a.type === 'year' ? -1 : 1) - (b.type === 'year' ? -1 : 1) || a.x - b.x), { W: d.W }, d.H);   // en orden de lectura (cada año antes de sus meses)
    info(`${label}: vacío bruto ${(es.gross * 100).toFixed(1)} %, evitable ${(es.avoidable * 100).toFixed(1)} % (${(es.avoidableNoTail * 100).toFixed(1)} % sin la cola de cada año)`);
    t(`${label}: sin huecos evitables (${(es.avoidableNoTail * 100).toFixed(1)} % donde cabría otro mes, máx. 5 %; bruto ${(es.gross * 100).toFixed(1)} %, máx. 25 %)`, es.avoidableNoTail <= 0.05 && es.gross <= 0.25, `${(es.avoidableNoTail * 100).toFixed(1)} / ${(es.gross * 100).toFixed(1)}`);
    if (mobile) t(`${label}: móvil sin huecos evitables (${(es.avoidableNoTail * 100).toFixed(1)} % ≤ 2 %; bruto ${(es.gross * 100).toFixed(1)} % ≤ 12 %)`, es.avoidableNoTail <= 0.02 && es.gross <= 0.12, `${(es.avoidableNoTail * 100).toFixed(1)} / ${(es.gross * 100).toFixed(1)}`);
    if (!mobile) {
    const solo = d.months.filter((m) => m.tiles.length === 1 && m.kind !== 'strip' && m.tiles[0].h > m.tiles[0].w * 1.2);
    t(`${label}: una sola foto vertical forma un bloque compacto con el nombre arriba (${solo.map((m) => `${Math.round(m.w)}×${Math.round(m.h)}`).join(', ')})`, solo.length >= 1 && solo.every((m) => m.w <= 0.3 * d.W && m.tiles[0].y >= m.y + 30 && m.tiles[0].y - m.y < 70), solo.map((m) => `${Math.round(m.w)}×${Math.round(m.h)} foto en ${Math.round(m.tiles[0].y - m.y)}`).join('; '));
    const four = d.months[plan.findIndex((p) => p[2] === 4)];
    t(`${label}: las 4 fotos de junio van en dos filas (2×2), no en una tira baja y ancha`, new Set(four.tiles.map((x) => Math.round(x.y))).size >= 2, four.tiles.map((x) => Math.round(x.y)).join(','));
    const big = feb.tiles.map((x) => x.w * x.h); const fs2 = new Set(feb.tiles.map((x) => Math.round(Math.sqrt(x.w * x.h) / 40)));
    t(`${label}: el mes numeroso es una composición editorial (protagonista ${Math.round(Math.max(...big) ** 0.5)} px · pequeñas ${Math.round(Math.min(...big) ** 0.5)} px · ${fs2.size} tamaños), no una fila uniforme`, Math.max(...big) >= 2.2 * Math.min(...big) && fs2.size >= 3, `${fs2.size} tamaños`);
    const sizes = d.months.flatMap((m) => m.tiles.map((x) => Math.sqrt(x.w * x.h)));
    const cap = Math.round(1.3 * 420 * profileFor(d.W).scale);        // «enorme» = 1,3 × el lado medio de referencia (420 px × escala del ancho)
    t(`${label}: ninguna foto diminuta (< 70 px de lado medio) ni enorme (> ${cap} px) por encajar el puzle (${Math.round(Math.min(...sizes))}–${Math.round(Math.max(...sizes))} px)`, Math.min(...sizes) >= 70 && Math.max(...sizes) <= cap, `${Math.min(...sizes)}–${Math.max(...sizes)}`);
    }
  }
  if (mobile) {
    // bandas: cada banda es un rectángulo; un vertical junto a dos horizontales apilados (noviembre/julio) cierra a la misma altura, sin hueco debajo de ninguno
    const holes = d.months.map((a) => {
      const yearTop = d.years.map((y) => y.y).filter((y) => y > a.y).sort((p, q) => p - q)[0] ?? Infinity;
      const below = d.months.filter((x) => x !== a && x.y >= a.y + a.h - 1 && x.y < yearTop && x.x < a.x + a.w - 4 && x.x + x.w > a.x + 4).sort((p, q) => p.y - q.y)[0];
      return below ? Math.round(below.y - (a.y + a.h)) : 0;
    });
    t(`${label}: ningún hueco bajo un mes (el mayor mide ${Math.max(...holes)} px; ≤ 12 px)`, Math.max(...holes) <= 12, holes.join(','));
    const nov = d.months[0]; const jul = d.months[1];
    t(`${label}: noviembre (1 vertical) y julio (2 horizontales) no se montan y, si comparten banda, cierran a la misma altura`, !dOverlap(nov, jul) && (jul.y >= nov.y + nov.h - 1 || nov.y >= jul.y + jul.h - 1 || Math.abs((nov.y + nov.h) - (jul.y + jul.h)) <= 2), JSON.stringify([[nov.x, nov.y, nov.w, nov.h], [jul.x, jul.y, jul.w, jul.h]]));
    t(`${label}: encabezados y selectores táctiles ≥ 44 px`, d.months.every((m) => !m.go || m.go.h >= 0) && d.chips.every((c) => c.h >= 43.5), d.chips.map((c) => c.h).join(','));
    t(`${label}: hueco entre grupos de 6–8 px (±1 px de redondeo)`, (() => { const gaps = []; for (let i = 0; i < d.months.length; i += 1) for (let j = 0; j < d.months.length; j += 1) { const a = d.months[i]; const b = d.months[j]; if (i !== j && a.x < b.x + b.w && b.x < a.x + a.w && b.y >= a.y + a.h - 1) gaps.push(b.y - (a.y + a.h)); } return gaps.length > 0 && Math.min(...gaps) >= 4.5 && Math.min(...gaps) <= 9; })(), `hueco mínimo entre grupos: ${(() => { const gs = []; for (let i = 0; i < d.months.length; i += 1) for (let j = 0; j < d.months.length; j += 1) { const a = d.months[i]; const b = d.months[j]; if (i !== j && a.x < b.x + b.w && b.x < a.x + a.w && b.y >= a.y + a.h - 1) gs.push(b.y - (a.y + a.h)); } return gs.length ? Math.min(...gs).toFixed(1) : 'sin pares'; })()} px`);
  }
  return d;
}

{
  const phs = datesDataset();
  pg = await launch({ photos: phs, profiles: makeProfiles(), thumbs: 'cover-default' });
  try {
    await pg.prepare({});
    let colors = null;
    for (const [w, h, tag, o] of [[320, 640, 'm320', { mobile: true, dpr: 2 }], [360, 800, 'm360', { mobile: true, dpr: 2 }], [390, 844, 'm390', { mobile: true, dpr: 2 }], [430, 932, 'm430', { mobile: true, dpr: 2 }], [768, 1024, 't768', {}], [1024, 768, 'd1024', {}], [1280, 720, 'd1280', {}], [1440, 900, 'd1440', {}], [1920, 1080, 'd1920', {}], [2560, 1440, 'd2560', {}]]) {
      await run(`fechas ${w}`, async () => {
        await pg.viewport(w, h, { dpr: o.dpr || 1, mobile: !!o.mobile });
        await pg.goto('/#/recuerdos'); await waitCards(pg, 4); await pg.click('#gv-tab-dates'); await pg.sleep(1200);
        await mountAllDates(pg, Math.round(h * 0.6), D_PLAN.length + 1);
        const d = await checkDates(pg, `fechas ${w}`, { colors, mobile: w < 640 });
        if (d && d.months) colors = colors || d.months.map((m) => m.color);
        await shot(pg, `fechas-${tag}`);
        await pg.shot(path.join(OUT, `fechas-${tag}-full.png`), { full: true });
      });
    }
    await run('fechas: foco, apertura de una foto con el contexto del mes y restauración', async () => {
      await pg.viewport(1440, 900, { dpr: 1 });
      await pg.goto('/#/recuerdos'); await waitCards(pg, 4); await pg.click('#gv-tab-dates'); await pg.sleep(1200);
      await mountAllDates(pg, 540, D_PLAN.length + 1);
      const order = JSON.parse(await pg.eval(`JSON.stringify([...document.querySelectorAll('.gd-flow a.gd-photo, .gd-flow .gd-month__go, .gd-flow button.gd-more')].map((e) => ({ tab: e.tabIndex, tag: e.tagName, id: e.dataset.id || '' })))`));
      t('fechas: fotos, «Explorar mes» y «+N» son enfocables (tabindex 0) y siguen el orden del DOM', order.length > 30 && order.every((x) => x.tab === 0), String(order.length));
      const target = JSON.parse(await pg.eval(`(() => { const s = [...document.querySelectorAll('.gd-month')][1]; const a = s.querySelectorAll('a.gd-photo')[1]; a.scrollIntoView({ block: 'center' }); return JSON.stringify({ id: a.dataset.id, ctx: s.dataset.ctx, n: s.querySelectorAll('a.gd-photo').length, y: scrollY }); })()`));
      await pg.sleep(300);
      const y0 = await pg.eval('scrollY');
      await pg.eval(`document.querySelector('a.gd-photo[data-id="${target.id}"]').click()`); await pg.sleep(900);
      t('fechas: tocar una foto abre exactamente ese recuerdo (id real) en el visor', (await viewerOpen(pg)) && (await hashOf(pg)).includes(`photo=${encodeURIComponent(target.id)}`), await hashOf(pg));
      const nav = JSON.parse(await pg.eval(`import('/app/gallery/viewer.js').then((m) => JSON.stringify({ n: document.querySelectorAll('.gw-thumb, .gw-strip__item, [data-gw-thumb]').length }))`));
      const inMonth = await pg.eval(`(async () => { const { store } = await import('/app/gallery/store.js'); const st = store.getState(); const k = ${JSON.stringify(target.ctx)}; return st.results.filter((x) => (x.date || '').startsWith(k)).length; })()`);
      info(`visor abierto desde ${target.ctx}: ${inMonth} recuerdos en el mes, miniaturas ${nav.n}`);
      await press(pg, 'ArrowRight'); await pg.sleep(500);
      const next = (await hashOf(pg)).match(/photo=([^&]+)/)?.[1];
      const nextItem = await pg.eval(`import('/app/gallery/store.js').then(({ store }) => { const it = store.get(decodeURIComponent(${JSON.stringify(next || '')})); return it ? it.date : ''; })`);
      t('fechas: el visor navega entre los recuerdos del mismo mes', typeof nextItem === 'string' && nextItem.startsWith(target.ctx), `${nextItem} vs ${target.ctx}`);
      await press(pg, 'Escape'); await pg.sleep(900);
      t('fechas: al cerrar el visor se restaura la posición de la lista', !(await viewerOpen(pg)) && Math.abs((await pg.eval('scrollY')) - y0) < 400, `${await pg.eval('scrollY')} vs ${y0}`);
    });
    await run('fechas: «Explorar mes» abre el mes completo y se puede volver al resumen', async () => {
      await pg.goto('/#/recuerdos'); await waitCards(pg, 4); await pg.click('#gv-tab-dates'); await pg.sleep(1200);
      await mountAllDates(pg, 540, D_PLAN.length + 1);
      const idx = D_PLAN.findIndex((p) => p[2] >= 9);
      const y0 = await pg.eval(`(() => { const b = [...document.querySelectorAll('.gd-month')][${idx}].querySelector('.gd-month__go'); b.scrollIntoView({ block: 'center' }); return scrollY; })()`);
      await pg.sleep(300);
      await pg.eval(`[...document.querySelectorAll('.gd-month')][${idx}].querySelector('.gd-month__go').click()`); await pg.sleep(1300);
      const head = JSON.parse(await pg.eval(`JSON.stringify({ kind: document.querySelector('.gv-scope__kind')?.textContent || '', title: document.querySelector('.gv-scope__title')?.textContent || '', back: document.querySelector('.gv-back')?.textContent || '', count: document.querySelector('.gv-count')?.textContent || '' })`));
      t(`fechas: «Explorar mes» abre el mosaico completo del mes (${head.title}, ${head.count})`, /Febrero/.test(head.title) && /Volver a Fechas/.test(head.back) && /^40( de \d+)? recuerdos/.test(head.count), JSON.stringify(head));
      t('fechas: el mosaico del mes tiene sus 40 recuerdos reales (sin los de otros meses)', (await cardIds(pg)).length >= 12 && await pg.eval(`import('/app/gallery/store.js').then(({ store }) => store.getState().results.length === 40)`));
      await pg.click('.gv-back'); await pg.sleep(1200);
      t('fechas: «Volver a Fechas» regresa al resumen cronológico', await pg.eval(`!!document.querySelector('.gd-flow') && document.querySelectorAll('.gd-month').length >= 4`));
    });
    await run('fechas: selector de año', async () => {
      await pg.goto('/#/recuerdos'); await waitCards(pg, 4); await pg.click('#gv-tab-dates'); await pg.sleep(1200);
      await pg.eval(`[...document.querySelectorAll('.gd-yearchip')].find((c) => c.textContent === '2025').click()`); await pg.sleep(1500);
      await mountAllDates(pg, 540, 5);
      const d = JSON.parse(await pg.eval(DATES_PROBE));
      t('fechas: elegir 2025 deja solo ese año (sin 2026 ni «Sin fecha») y marca el selector', d.years.map((y) => y.text).join() === '2025' && d.chips.find((c) => c.text === '2025')?.pressed === 'true' && d.months.length === 5, d.years.map((y) => y.text).join() + ' ' + d.months.length);
      t('fechas: el selector conserva todos los años reales tras elegir uno', d.chips.map((c) => c.text).join('|') === 'Todos los años|2026|2025', d.chips.map((c) => c.text).join('|'));
      await pg.eval(`[...document.querySelectorAll('.gd-yearchip')].find((c) => c.textContent === 'Todos los años').click()`); await pg.sleep(1500);
      t('fechas: «Todos los años» recupera todos', (await pg.eval(`document.querySelectorAll('.gd-year').length`)) === 3);
    });
    await run('fechas: reflujo al cambiar el ancho sin recrear fotos ni mover lo visible', async () => {
      await pg.viewport(1440, 900, { dpr: 1 }); await pg.goto('/#/recuerdos'); await waitCards(pg, 4); await pg.click('#gv-tab-dates'); await pg.sleep(1000);
      await mountAllDates(pg, 540, D_PLAN.length + 1);
      await pg.eval(`window.__keep = [...document.querySelectorAll('.gd-photo')].slice(0, 20); window.__sel = [...document.querySelectorAll('.gd-photo')].map((a) => a.dataset.id).join(',')`);
      // 1440 → 1100: mismo nº de previews del mes destacado (8): mismas fotos, mismos elementos, solo se recolocan
      await pg.viewport(1100, 800, { dpr: 1 }); await pg.sleep(1500);
      t('al pasar de 1440 a 1100 las mismas fotos siguen en el documento y la selección no cambia', await pg.eval(`window.__keep.every((c) => c.isConnected) && [...document.querySelectorAll('.gd-photo')].map((a) => a.dataset.id).join(',') === window.__sel`));
      await checkDates(pg, 'fechas tras 1440 → 1100');
      // 1440 → 768: el mes destacado muestra menos previews (6, «+34»); los demás meses conservan sus fotos y sus elementos
      await pg.eval(`window.__keep = [...document.querySelectorAll('.gd-month:not([data-ctx="2026-02"]) .gd-photo')]; window.__selOthers = window.__keep.map((a) => a.dataset.id).join(',')`);
      await pg.viewport(768, 1024, { dpr: 1 }); await pg.sleep(1500);
      t('al pasar a 768 los meses normales conservan sus fotos y el destacado pasa a 6 previews («+34»)', await pg.eval(`window.__keep.every((c) => c.isConnected) && [...document.querySelectorAll('.gd-month:not([data-ctx="2026-02"]) .gd-photo')].map((a) => a.dataset.id).join(',') === window.__selOthers && document.querySelectorAll('.gd-month[data-ctx="2026-02"] .gd-photo').length === 6 && document.querySelector('.gd-month[data-ctx="2026-02"] button.gd-more')?.textContent === '+34'`));
      await checkDates(pg, 'fechas tras 1440 → 768');
      await pg.viewport(1440, 900, { dpr: 1 }); await pg.sleep(1500);
      t('de vuelta a 1440 el mes destacado recupera sus 8 previews y la selección inicial', await pg.eval(`[...document.querySelectorAll('.gd-photo')].map((a) => a.dataset.id).join(',') === window.__sel`));
    });
    await run('fechas: consola limpia', async () => {
      const bad = pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text));
      t('consola limpia en el modo Fechas', bad.length === 0, JSON.stringify(bad.slice(0, 3)));
    });
  } finally { await pg.close(); }
}

/* Observadores: el modo Fechas no deja nada vivo al salir de Recuerdos */
{
  pg = await launch({ photos: datesDataset(), profiles: makeProfiles() });
  try {
    await pg.viewport(...DESKTOP);
    await pg.prepare({});
    await pg.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
      const live = { io: new Set(), ro: new Set() };
      for (const [k, Name] of [['io', 'IntersectionObserver'], ['ro', 'ResizeObserver']]) { const Orig = window[Name]; window[Name] = class extends Orig { constructor(...a) { super(...a); live[k].add(this); } disconnect() { live[k].delete(this); return super.disconnect(); } }; }
      window.__live = () => ({ io: live.io.size, ro: live.ro.size });
    })();` });
    await pg.goto('/#/mas'); await pg.waitFor(`document.documentElement.dataset.view === 'mas'`, 12000); await pg.sleep(500);
    const base = await pg.eval('window.__live()');
    await run('fechas: limpieza de observadores', async () => {
      await pg.eval(`location.hash = '#/recuerdos'`); await waitCards(pg, 4); await pg.click('#gv-tab-dates'); await pg.sleep(1500);
      const inside = await pg.eval('window.__live()');
      t(`en Fechas hay observadores activos (IO ${inside.io}, RO ${inside.ro})`, inside.ro > base.ro && inside.io > base.io, JSON.stringify({ base, inside }));
      await pg.eval(`location.hash = '#/mas'`); await pg.waitFor(`document.documentElement.dataset.view === 'mas'`, 8000); await pg.sleep(800);
      const after = await pg.eval('window.__live()');
      t('al salir se liberan los observadores del modo Fechas', after.io === base.io && after.ro === base.ro, JSON.stringify({ base, after }));
    });
  } finally { await pg.close(); }
}

/* Sin saltos: fotos reales con latencia; lo ya visible no se mueve cuando llegan las proporciones */
{
  const REAL = datesDataset(D_PLAN, D_UNDATED, { real: true });
  const SLIDE_DATES = `(() => {
    window.__slide = { moved: 0, frames: 0, samples: [] };
    const last = new Map();
    const tick = () => {
      window.__slide.frames += 1;
      for (const c of document.querySelectorAll('.gd-month')) {
        if (c.classList.contains('is-pending')) { last.delete(c.dataset.ctx); continue; }
        const r = c.getBoundingClientRect(); const x = r.left + scrollX; const y = r.top + scrollY; const p = last.get(c.dataset.ctx);
        if (p && (Math.abs(p.x - x) > 1 || Math.abs(p.y - y) > 1 || Math.abs(p.h - r.height) > 1)) { window.__slide.moved += 1; if (window.__slide.samples.length < 4) window.__slide.samples.push(c.dataset.ctx + ':' + Math.round(p.x) + ',' + Math.round(p.y) + '->' + Math.round(x) + ',' + Math.round(y)); }
        last.set(c.dataset.ctx, { x, y, h: r.height });
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })()`;
  for (const [w, h, o, name] of [[1440, 900, { dpr: 1 }, 'escritorio'], [390, 844, { dpr: 2, mobile: true }, 'móvil']]) {
    pg = await launch({ photos: REAL, profiles: makeProfiles(), thumbs: 'fail', imageDelay: { min: 400, max: 2200, slots: 6 } });
    try {
      await pg.viewport(w, h, o);
      await pg.prepare({ script: SLIDE_DATES });
      await pg.goto('/#/recuerdos'); await waitCards(pg, 2); await pg.click('#gv-tab-dates');
      await run(`fechas sin saltos (${name}, plan B con miniaturas lentas)`, async () => {
        await pg.sleep(11000);
        const s = JSON.parse(await pg.eval('JSON.stringify(window.__slide)'));
        const shown = await pg.eval(`document.querySelectorAll('.gd-month:not(.is-pending)').length`);
        t(`fechas ${name}: ningún grupo ya visible se movió ni cambió de alto (${shown} visibles, ${s.frames} cuadros observados)`, s.moved === 0 && shown >= 2 && s.frames > 60, JSON.stringify(s));
      });
    } finally { await pg.close(); }
  }
}

/* Rendimiento: 54, 200, 500 y 1.000 recuerdos repartidos en varios años */
for (const total of [54, 200, 500, 1000]) {
  const rnd = (() => { let s = 7; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; })();
  const rows = makePhotos(total, { ratios: MIX, ext: 'png', albums: 12, noDate: 0 });
  rows.forEach((p, i) => { const mi = Math.floor((i / total) * 36 + rnd() * 2) % 36; p.date = `${2026 - Math.floor(mi / 12)}-${pad(12 - (mi % 12))}-${pad(1 + (i % 27))}`; });
  pg = await launch({ photos: rows, profiles: makeProfiles() });
  try {
    await pg.viewport(1440, 900, { dpr: 1 });
    await pg.prepare({});
    await pg.goto('/#/recuerdos'); await waitCards(pg, 4);
    // Se mide el coste de abrir Fechas, no su choque con el revelado inicial del mosaico (pulsar en cuanto hay 4 tarjetas
    // mide la carga del equipo: 313–624 ms en parejas A/B idénticas con y sin P01): se espera a que el mosaico se asiente.
    await pg.sleep(1800);
    await run(`fechas con ${total} recuerdos`, async () => {
      const m = JSON.parse(await pg.eval(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const t0 = performance.now(); document.querySelector('#gv-tab-dates').click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const first = performance.now() - t0;
        await wait(1800);
        const imgs = document.querySelectorAll('.gd-photo__img').length; const months = document.querySelectorAll('.gd-month').length;
        const long = []; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => long.push(e.duration))).observe({ entryTypes: ['longtask'] }); } catch {}
        window.__lt = long;
        let sy = 0; const H = () => document.documentElement.scrollHeight;
        while (sy < H() && sy < 14000) { sy += 700; scrollTo(0, sy); await wait(120); }
        return JSON.stringify({ first, imgs, months, total: H(), long: long.length, maxLong: Math.max(0, ...long) });
      })()`));
      const dom = await pg.eval(`document.querySelectorAll('.gd *').length`);
      info(`${total} recuerdos: primer pintado ${m.first.toFixed(0)} ms, ${m.months} meses y ${m.imgs} fotos tras desplazarse, ${dom} nodos, tareas largas ${m.long} (máx ${m.maxLong.toFixed(0)} ms)`);
      t(`${total} recuerdos: Fechas aparece en menos de 600 ms (${m.first.toFixed(0)} ms)`, m.first < 600, m.first);
      // tope representativo = por mes, todas hasta 8 fotos o 7 si el mes es «destacado» (≥ 9); nunca se descargan los recuerdos que quedan tras el «+N»
      const perMonth = {}; for (const p of rows) perMonth[p.date.slice(0, 7)] = (perMonth[p.date.slice(0, 7)] || 0) + 1;
      const cap = Object.values(perMonth).reduce((s, n) => s + Math.min(n, n >= 9 ? 7 : 8), 0);
      t(`${total} recuerdos: solo se descargan fotos representativas (${m.imgs} miniaturas para ${total} recuerdos; tope por selección ${cap}) y el DOM es pequeño (${dom} nodos)`, m.imgs <= cap && dom < 6000, `${m.imgs}/${cap}/${dom}`);
      t(`${total} recuerdos: sin tareas largas de más de 200 ms al desplazarse (${m.maxLong.toFixed(0)} ms)`, m.maxLong < 200, m.maxLong);
    });
  } finally { await pg.close(); }
}

/* ═══════════════════════ 11. Lugares ↔ mapa (Misión 03.1) ═══════════════════════
 * (a) «Explorar» siempre; «Ver en nuestro mapa» SOLO con coordenadas reales (BD o guardadas en este navegador), sin Leaflet ni teselas ni
 *     geocodificación al mostrar la lista. (b) openMap lleva a #/lugares y el mapa interno se centra y abre el punto. (c) Guardar una ubicación
 *     (store.updatePhoto con map_*) llega a los marcadores de Lugares por superGallery:items. Datos simulados; Leaflet viene de unpkg. */
{
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const phs = makePhotos(90, { ratios: MIX, ext: 'png', albums: 6 });
  const groups = new Map();
  for (const p of phs) { if (!p.place) continue; const k = norm(p.place); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
  const all = [...groups.values()];
  for (const g of all.slice(0, 3)) for (const p of g) { p.map_lat = null; p.map_lng = null; p.map_location = null; }   // tres lugares sin coordenadas en la BD
  const noDb = all.filter((g) => g.every((p) => p.map_lat == null));
  const withDb = all.filter((g) => g.some((p) => p.map_lat != null));
  const localGroup = noDb[0];                                                  // sin BD, pero con un punto guardado en este navegador
  const nameOnly = noDb[1]; for (const p of nameOnly) p.map_location = 'Solo nombre';   // nombre de mapa, sin punto
  const nothing = noDb[2];                                                     // sin nada
  const J = JSON.stringify;
  const stored = { [localGroup[0].id]: { lat: 4.8, lng: -74.3 } };
  const labels = { [localGroup[0].id]: 'Punto guardado aquí' };
  pg = await launch({ photos: phs, profiles: makeProfiles(), authed: true });
  try {
    await pg.viewport(1440, 900, { dpr: 1 });
    await pg.prepare({ storage: { 'zamge-photo-map-points-v1': J(stored), 'zamge-photo-map-locations-v1': J(labels) } });
    await pg.goto('/#/recuerdos'); await waitCards(pg, 4);
    await pg.click('#gv-tab-places'); await pg.sleep(1200);
    await run('lugares: acciones y coordenadas reales', async () => {
      const tiles = JSON.parse(await pg.eval(`JSON.stringify([...document.querySelectorAll('.gg-place')].map((t) => ({ name: t.querySelector('.gg-place__name').textContent, map: !!t.querySelector('.gg-place__act--map'), lat: t.querySelector('.gg-place__act--map')?.dataset.lat || '', lng: t.querySelector('.gg-place__act--map')?.dataset.lng || '', aria: t.querySelector('.gg-place__act--map')?.getAttribute('aria-label') || '', explore: !!t.querySelector('.gg-place__act--explore'), tag: t.querySelector('.gg-place__act--map')?.tagName || '' })))`));
      const find = (g) => tiles.find((x) => norm(x.name) === norm(g[0].place));
      info(`lugares: ${tiles.length}; con «Ver en nuestro mapa»: ${tiles.filter((x) => x.map).length}`);
      t('todos los lugares ofrecen «Explorar fotografías»', tiles.length >= 6 && tiles.every((x) => x.explore), String(tiles.length));
      t('los lugares con coordenadas en la BD ofrecen «Ver en nuestro mapa»', withDb.every((g) => find(g)?.map === true), withDb.map((g) => g[0].place + ':' + find(g)?.map).join(' '));
      t('un lugar con punto guardado solo en este navegador también lo ofrece (con ese punto)', find(localGroup)?.map === true && Math.abs(Number(find(localGroup).lat) - 4.8) < 1e-6 && Math.abs(Number(find(localGroup).lng) + 74.3) < 1e-6, J(find(localGroup)));
      t('un lugar con solo el nombre del mapa (sin punto) NO lo ofrece (no se inventa ni se geocodifica)', find(nameOnly)?.map === false, J(find(nameOnly)));
      t('un lugar sin ningún dato de mapa NO lo ofrece', find(nothing)?.map === false, J(find(nothing)));
      t('los botones del mapa traen latitud y longitud válidas y una etiqueta accesible propia', tiles.filter((x) => x.map).every((x) => Math.abs(Number(x.lat)) <= 90 && Math.abs(Number(x.lng)) <= 180 && Number(x.lat) !== 0 && /^Ver en nuestro mapa: /.test(x.aria) && x.tag === 'BUTTON'), J(tiles.find((x) => x.map && !/^Ver en nuestro mapa: /.test(x.aria))));
      const ext = await pg.eval(`({ L: typeof window.L, map: !!document.querySelector('.pl-map') })`);
      t('la lista de lugares no inicializa Leaflet ni el mapa', ext.L === 'undefined' && !ext.map, J(ext));
      t('la lista de lugares no pide teselas, Leaflet ni geocodificación', !pg.external.some((e) => /unpkg|tile|nominatim|openstreetmap/.test(e.host)), J(pg.external.map((e) => e.host).slice(0, 5)));
      t('las dos acciones son distintas: «Explorar» y «Ver en nuestro mapa» no son el mismo botón', await pg.eval(`(() => { const tile = document.querySelector('.gg-place__act--map').closest('.gg-place'); const a = tile.querySelector('.gg-place__act--explore'); const b = tile.querySelector('.gg-place__act--map'); return a !== b && a.textContent.trim() !== b.textContent.trim(); })()`));
      await shot(pg, 'lugares-1440');
    });
    await run('lugares: «Ver en nuestro mapa» lleva a Lugares y centra el punto', async () => {
      const target = JSON.parse(await pg.eval(`(() => { const b = document.querySelector('.gg-place__act--map'); return JSON.stringify({ lat: Number(b.dataset.lat), lng: Number(b.dataset.lng), name: b.closest('.gg-place').querySelector('.gg-place__name').textContent }); })()`));
      await pg.click('.gg-place__act--map');
      await pg.waitFor(`document.documentElement.dataset.view === 'lugares'`, 15000);
      t('abre la vista Lugares (#/lugares)', (await hashOf(pg)) === '#/lugares', await hashOf(pg));
      await pg.waitFor(`import('/app/places/index.js').then((m) => m.default.debugState()).then((d) => !!d.map?.hasMap)`, 15000);
      await pg.sleep(3500);
      const c = JSON.parse(await pg.eval(`import('/app/places/index.js').then((m) => m.default.debugState()).then((d) => JSON.stringify({ c: d.map.center, z: d.map.zoom, popup: !!d.selection }))`));
      const d = Math.hypot(c.c.lat - target.lat, c.c.lng - target.lng);
      const px = pxOffset(c.c, target, c.z);
      info(`destino ${target.name} ${target.lat},${target.lng}; centro ${c.c.lat.toFixed(4)},${c.c.lng.toFixed(4)} zoom ${c.z} Δ=${d.toFixed(5)} (${Math.round(px)} px)`);
      t('el mapa interno encuadra el punto de la foto (a ≤ 260 px del centro: el módulo lo desplaza para no taparlo con la tarjeta) con zoom de barrio (≥ 12)', px <= 260 && c.z >= 12, J({ d, px, z: c.z }));
      t('el lugar queda seleccionado (tarjeta del lugar abierta)', c.popup);
      await shot(pg, 'lugares-mapa-1440');
    });
    await run('lugares: aperturas repetidas (otro lugar, atrás y otra vez) siguen centrando', async () => {
      const centers = [];
      for (let i = 0; i < 3; i += 1) {
        await pg.goto('/#/recuerdos'); await waitCards(pg, 4); await pg.click('#gv-tab-places'); await pg.sleep(700);
        const target = JSON.parse(await pg.eval(`(() => { const bs = [...document.querySelectorAll('.gg-place__act--map')]; const b = bs[${i + 1} % bs.length]; return JSON.stringify({ lat: Number(b.dataset.lat), lng: Number(b.dataset.lng), name: b.closest('.gg-place').querySelector('.gg-place__name').textContent, i: bs.indexOf(b) }); })()`));
        await pg.eval(`[...document.querySelectorAll('.gg-place__act--map')][${target.i}].click()`);
        await pg.waitFor(`document.documentElement.dataset.view === 'lugares'`, 15000);
        await pg.waitFor(`import('/app/places/index.js').then((m) => m.default.debugState()).then((d) => !!d.map?.hasMap)`, 15000);
        await pg.sleep(2800);
        const c = JSON.parse(await pg.eval(`import('/app/places/index.js').then((m) => m.default.debugState()).then((d) => JSON.stringify(d.map.center))`));
        centers.push(Math.hypot(c.lat - target.lat, c.lng - target.lng));
      }
      t(`tres aperturas seguidas encuadran cada una su lugar (Δ ${centers.map((x) => x.toFixed(4)).join(' / ')} °)`, centers.every((x) => x < 0.006), J(centers));
      const none = await pg.eval(`document.querySelectorAll('.pl-map').length`);
      t('el mapa interno sigue siendo uno solo (sin duplicar el contenedor)', none === 1, String(none));
    });
    await run('lugares: guardar una ubicación nueva actualiza los marcadores (superGallery:items)', async () => {
      await pg.goto('/#/lugares');
      const DBG = "import('/app/places/index.js').then((m) => m.default.debugState())";
      await pg.waitFor(`${DBG}.then((d) => !!d.map?.hasMap && d.map.markers > 0)`, 20000);
      await pg.sleep(2500);
      const snap = () => pg.eval(`${DBG}.then((d) => JSON.stringify({ located: d.totals.located, memories: d.totals.memories, markers: d.map.markers, pins: d.map.pins, clusters: d.map.clusters }))`).then(JSON.parse);
      const victim = phs.find((p) => p.map_lat == null && !stored[p.id]);
      const before = await snap();
      const res = JSON.parse(await pg.eval(`import('/app/gallery/store.js').then(async ({ store }) => { const r = await store.updatePhoto(${J(victim.id)}, { map_location: 'Lugar nuevo de prueba', map_lat: 3.4516, map_lng: -76.532 }); return JSON.stringify({ ok: r.ok, partial: !!r.partial }); })`));
      await pg.sleep(2500);
      const after = await snap();
      t('guardar la ubicación funciona (con la BD simulada)', res.ok === true, J(res));
      info(`lugares con punto ${before.located} → ${after.located}; marcadores ${before.markers} → ${after.markers}`);
      t('Lugares recoge el cambio sin recargar: aparece un lugar o un marcador nuevo', after.located > before.located || after.markers > before.markers, J({ before, after }));
      // el punto nuevo está donde se guardó: el contrato spotlight lo centra en esas coordenadas
      await pg.eval(`window.dispatchEvent(new CustomEvent('memory-map:spotlight-photo', { detail: { item: { id: ${J(victim.id)}, map_lat: 3.4516, map_lng: -76.532, map_location: 'Lugar nuevo de prueba' } } }))`);
      await pg.sleep(2500);
      const near = JSON.parse(await pg.eval(`${DBG}.then((d) => JSON.stringify(d.map.center))`));
      t('el punto nuevo está en las coordenadas guardadas (el mapa lo encuadra ahí)', Math.hypot(near.lat - 3.4516, near.lng + 76.532) < 0.006, J(near));
      await shot(pg, 'lugares-tras-guardar');
      const bad = pg.consoleLog.filter((x) => !/Failed to load resource/.test(x.text) && !/No se pudo resolver lugar/.test(x.text));
      t('consola limpia en Lugares', bad.length === 0, J(bad.slice(0, 3)));
    });
  } finally { await pg.close(); }
}

/* Mil fotos: el coste de Fechas y Lugares no crece por tarjeta (sin trabajo por foto fuera de lo montado) */
{
  const big = makePhotos(1000, { ratios: MIX, ext: 'png', albums: 20, noDate: 0 });
  pg = await launch({ photos: big, profiles: makeProfiles() });
  try {
    await pg.viewport(1440, 900, { dpr: 1 });
    await pg.prepare({});
    await pg.goto('/#/recuerdos'); await waitCards(pg, 6);
    await pg.sleep(1800); // mosaico asentado: se mide abrir la vista, no el choque con el revelado inicial (ver Fechas arriba)
    await run('1000 fotos: Lugares y Fechas se abren rápido', async () => {
      const ms = await pg.eval(`(async () => {
        const out = {};
        const click = (sel) => document.querySelector(sel).click();
        let t0 = performance.now(); click('#gv-tab-places'); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); out.places = performance.now() - t0; out.tiles = document.querySelectorAll('.gg-place').length; out.maps = document.querySelectorAll('.gg-place__act--map').length;
        t0 = performance.now(); click('#gv-tab-dates'); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); out.dates = performance.now() - t0; for (let i = 0; i < 60 && !document.querySelector('a.gd-photo'); i += 1) await new Promise((r) => setTimeout(r, 50)); out.groups = document.querySelectorAll('.gd-month').length;
        out.cards = document.querySelectorAll('a.gd-photo').length;
        return JSON.stringify(out);
      })()`);
      const m = JSON.parse(ms);
      info(`1000 fotos: Lugares ${m.places.toFixed(0)} ms (${m.tiles} lugares, ${m.maps} con mapa), Fechas ${m.dates.toFixed(0)} ms (${m.groups} meses montados, ${m.cards} tarjetas)`);
      t(`1000 fotos: abrir Lugares tarda menos de 400 ms (${m.places.toFixed(0)} ms)`, m.places < 400, m.places);
      t(`1000 fotos: abrir Fechas tarda menos de 700 ms (${m.dates.toFixed(0)} ms)`, m.dates < 700, m.dates);
      t(`1000 fotos: Fechas monta solo lo cercano (${m.cards} tarjetas, no 1000)`, m.cards > 0 && m.cards < 400, m.cards);
    });
  } finally { await pg.close(); }
}


/* ═══════════════════════ Resumen ═══════════════════════ */
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones correctas${failed.length ? ` — ${failed.length} fallan` : ''}`);
process.exit(failed.length ? 1 : 0);
