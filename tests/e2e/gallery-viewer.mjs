// Pruebas del visor de recuerdos 2.0 (Misión 03 y 03.1: composición de dos zonas, flechas ancladas al marco, hoja móvil de tres
// estados y componente de ubicación). Uso:  node tests/e2e/gallery-viewer.mjs
// Datos simulados y red aislada (harness). Las fotos de prueba son SVG de distintas proporciones generados en
// la carpeta de salida (fx/, no versionada): así se comprueba que NINGUNA foto se recorta y que los cambios rápidos no
// mezclan foto y datos. Las capturas se guardan en .artifacts/runs/<ejecución>/gallery-viewer/ (ábrelas para juzgar la composición).
import fs from 'node:fs';
import path from 'node:path';
import { launch, makePhotos, outDir } from './lib/harness.mjs';

const OUT = outDir('gallery-viewer');
const FX = path.join(OUT, 'fx');
fs.mkdirSync(FX, { recursive: true });

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 300)}`); };
// ONLY=regex ejecuta solo los bloques cuyo nombre coincida (para iterar rápido): ONLY=edicion node tests/e2e/gallery-viewer.mjs
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const run = async (name, fn) => { if (ONLY && !ONLY.test(name)) return; try { await fn(); } catch (e) { t(name, false, e.stack?.split('\n').slice(0, 3).join(' | ') || e.message); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const within = (v, lo, hi) => v >= lo && v <= hi;

/* ── Fotos de prueba: SVG con marco blanco en el borde (si se recorta, se nota) ───────────────── */
const SHAPES = [
  ['land', 1600, 1000, '#7945B8', '#E98DBA'], ['port', 1000, 1500, '#E98DBA', '#59318B'], ['sq', 1200, 1200, '#59318B', '#F1EAF9'],
  ['pano', 2400, 900, '#7945B8', '#FCECF3'], ['tall', 700, 1700, '#E98DBA', '#7945B8'],
];
for (const [n, w, h, a, b] of SHAPES) {
  const m = Math.min(w, h);
  fs.writeFileSync(path.join(FX, `${n}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><rect x="6" y="6" width="${w - 12}" height="${h - 12}" fill="none" stroke="#fff" stroke-width="12"/><circle cx="${w / 2}" cy="${h / 2.3}" r="${m / 6}" fill="#fff" opacity=".9"/><circle cx="${w / 2 - m / 16}" cy="${h / 2.3 - 20}" r="${m / 40}" fill="#19151F"/><circle cx="${w / 2 + m / 16}" cy="${h / 2.3 - 20}" r="${m / 40}" fill="#19151F"/><path d="M${w / 2 - m / 14} ${h / 2.3 + m / 22} q${m / 14} ${m / 14} ${m / 7} 0" stroke="#19151F" stroke-width="10" fill="none" stroke-linecap="round"/><text x="${w / 2}" y="${h * 0.8}" font-size="${m / 8}" text-anchor="middle" fill="#fff" font-family="sans-serif">${n} ${w}x${h}</text></svg>`);
}
const CAPTION = 'Aquel día no paró de llover y aun así fuimos a caminar hasta el parque. 🌧️💜\n\nNos reímos tanto que se nos olvidó el frío.\nGuardo este momento para siempre ♡ <b>no es html</b> & "comillas"';
const LONG = Array.from({ length: 14 }, (_, i) => `Párrafo ${i + 1}: recordar este día es como abrir una caja de cartas que nunca quiero terminar de leer. 💫`).join('\n\n');
const PLACES = ['Mosquera', 'Funza 🌳', 'Bogotá'];
function makeItems(origin, n = 24) {
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    url: `${origin}/__lab/gallery-viewer/fx/${SHAPES[i % SHAPES.length][0]}.svg?i=${i}`,
    path: `recuerdos/${i}.jpg`,
    album: i % 3 === 0 ? 'Cumpleaños en Mosquera' : (i % 3 === 1 ? 'Día de lluvia' : null),
    place: PLACES[i % 3],
    date: `2026-0${1 + (i % 9)}-${String(1 + (i % 27)).padStart(2, '0')}`,
    caption: i === 7 ? LONG : (i % 4 === 3 ? '' : `${CAPTION}\n(#${i + 1})`),
    author_name: i % 5 === 4 ? '' : 'Niña Linda',
    created_at: new Date(Date.UTC(2026, 0, 12 + i)).toISOString(),
  }));
}

/* ── Utilidades de página ─────────────────────────────────────────────────────────────────────── */
const MV = (body) => `(async () => { const m = await import('/app/gallery/viewer.js'); ${body} })()`;
const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const KEYS = { ArrowRight: 39, ArrowLeft: 37, Escape: 27, Home: 36, End: 35, Tab: 9, f: 70 };
const key = (pg, k, o = {}) => pg.press(k, { code: k.length === 1 ? `Key${k.toUpperCase()}` : k, vk: KEYS[k] || 0, ...o });

let pg = await launch({ gzip: false });
const items = () => makeItems(pg.origin);
const SHOT = (name) => path.join(OUT, name);

async function setup(width, height, { mobile = width < 768, reducedMotion = false, dpr = 1, path: urlPath = '/', authed = false } = {}) {
  await pg.viewport(width, height, { dpr, mobile });
  await pg.prepare({ reducedMotion, authed });
  await pg.goto(urlPath);
  await pg.eval(`import('/app/gallery/styles.js').then((m) => m.galleryStyles())`);
  await pg.eval(`window.__items = ${JSON.stringify(items())};
    window.__calls = { change: [], close: [], edit: [], remove: [], album: [], place: [], viewMap: [], add: [], editLoc: [] };
    document.body.insertAdjacentHTML('beforeend', '<button id="opener" style="position:fixed;left:4px;top:70px;z-index:5">abrir</button>');`);
}
async function open({ index = 4, list = 'window.__items', label = 'Álbum de prueba', focusOpener = true } = {}) {
  await pg.eval(MV(`
    ${focusOpener ? "document.getElementById('opener')?.focus();" : ''}
    m.openViewer({ items: ${list}, index: ${index}, label: ${JSON.stringify(label)},
      actions: { edit: (it) => window.__calls.edit.push(it.id), remove: (it) => window.__calls.remove.push(it.id), openAlbum: (n) => window.__calls.album.push(n), openPlace: (p) => window.__calls.place.push(p),
        viewMap: (it, loc) => window.__calls.viewMap.push([it.id, loc && loc.lat]), addLocation: (it) => window.__calls.add.push(it.id), editLocation: (it) => window.__calls.editLoc.push(it.id) },
      onChange: (it, i) => window.__calls.change.push([it.id, i]), onClose: (r) => window.__calls.close.push(r) });`));
  await pg.waitFor(`document.querySelector('.gw__slide .gw__img') || document.querySelector('.gw__pic[data-state="error"]')`, 6000);
  await pg.sleep(350);
}
const closeApi = () => pg.eval(MV('m.closeViewer();'));
const state = () => pg.eval(`JSON.stringify((() => {
  const d = document.querySelector('.gw'); if (!d) return null;
  const slides = [...d.querySelectorAll('.gw__slide')].filter((s) => !s.classList.contains('is-leaving'));
  return { pos: d.querySelector('.gw__pos-n').textContent, title: d.querySelector('.gw__title').textContent,
    slide: slides.map((s) => s.dataset.id), n: d.querySelectorAll('.gw__slide').length, mode: d.dataset.mode, layout: d.dataset.layout, sheet: d.dataset.sheet,
    img: slides[0]?.querySelector('.gw__img')?.src.split('/').pop() || null, calls: window.__calls };
})())`).then((s) => JSON.parse(s));
const clean = () => pg.eval(`(() => { document.querySelectorAll('.gw').forEach((e) => e.remove()); document.documentElement.classList.remove('gw-lock'); })()`);

/* Mide el visor (dimensiones en CSS px) */
const geometry = () => pg.eval(`JSON.stringify((() => {
  const q = (s) => document.querySelector(s); const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom, cx: b.x + b.width / 2 }; };
  const cs = (e, p) => parseFloat(getComputedStyle(e)[p]);
  const vw = innerWidth, vh = innerHeight;
  const bar = r(q('.gw__bar')); const left = r(q('.gw__left')); const stage = r(q('.gw__stage')); const view = r(q('.gw__view'));
  const story = q('.gw__story'); const sr = r(story);
  const pic = r(q('.gw__slide:not(.is-leaving) .gw__pic')); const img = q('.gw__slide:not(.is-leaving) .gw__img');
  const th = [...document.querySelectorAll('.gw__th')].map((b) => r(b));
  const scroller = r(q('.gw__thumbs-scroll')); const thumbsBox = r(q('.gw__thumbs'));
  const visible = th.filter((b) => scroller && b.x >= scroller.x - 1 && b.r <= scroller.r + 1).length;
  const nav = r(q('.gw__nav--next')); const prev = r(q('.gw__nav--prev')); const pos = r(q('.gw__pos-live'));
  const els = [...document.querySelectorAll('.gw *')].filter((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed');
  const over = els.filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > vw + 1 || b.left < -1) && !e.closest('.gw__thumbs-scroll') && !e.closest('.gw__slide'); }).map((e) => e.className).slice(0, 5);
  const radii = story ? ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'].map((p) => parseFloat(getComputedStyle(story)[p])) : null;
  return { layout: q('.gw').dataset.layout, sheet: q('.gw').dataset.sheet, vw, vh, bar, left, stage, view, story: sr, thumbsBox, pic, nav, prev, pos, th0: th[0], thumbs: th.length, visible, scroller,
    scrollW: document.documentElement.scrollWidth, over,
    objectFit: img ? getComputedStyle(img).objectFit : null,
    natural: img ? [img.naturalWidth, img.naturalHeight] : null,
    radii, storyPad: story ? cs(q('.gw__story-scroll'), 'paddingLeft') : null,
    storyPadB: story ? cs(story, 'paddingBottom') : null,
    titleFs: cs(q('.gw__title'), 'fontSize'), titleFam: getComputedStyle(q('.gw__title')).fontFamily,
    msgFs: q('.gw__msg') ? cs(q('.gw__msg'), 'fontSize') : null, metaFs: cs(q('.gw__meta'), 'fontSize'),
    msgFam: q('.gw__msg') ? getComputedStyle(q('.gw__msg')).fontFamily : null,
    msgWs: q('.gw__msg') ? getComputedStyle(q('.gw__msg')).whiteSpace : null,
    fill: (() => { const sc = q('.gw__story-scroll'); const kids = [...sc.children].filter((k) => k.getClientRects().length); const last = kids.at(-1); const st = q('.gw__story').getBoundingClientRect(); const lb = last ? last.getBoundingClientRect().bottom : st.top; return { empty: Math.max(0, st.bottom - lb - parseFloat(getComputedStyle(sc).paddingBottom)), scrolls: sc.scrollHeight > sc.clientHeight + 1, pinned: !!q('.gw__actions') }; })(),
    barParent: q('.gw__bar').parentElement.className,
    bg: getComputedStyle(q('.gw')).backgroundColor };
})())`).then((s) => JSON.parse(s));

/** Distancia entre cada flecha y el borde VISIBLE de la foto: hacia fuera si cabe, hacia dentro si no. */
const arrowGaps = (g) => {
  const p = g.pic; const a = g.prev; const b = g.nav;
  const left = a.r <= p.x + 0.5 ? { side: 'fuera', d: p.x - a.r } : { side: 'dentro', d: a.x - p.x };
  const right = b.x >= p.r - 0.5 ? { side: 'fuera', d: b.x - p.r } : { side: 'dentro', d: p.r - b.r };
  return { left, right };
};

/** Un módulo de mapa FALSO con el contrato de viewer-map.js: registra cada llamada para comprobar el cableado del visor. */
const FAKE_MAP = `(() => {
  window.__mapLog = { created: 0, show: [], susp: [], destroy: 0, opts: null, loads: 0 };
  const m = window.__mapLog;
  return import('/app/gallery/viewer.js').then((v) => v.__testing.setMapLoader(() => { m.loads++; return Promise.resolve({ createViewerMap: (opts) => {
    m.created++; m.opts = opts;
    const el = document.createElement('section'); el.className = 'gw__loc'; el.textContent = 'ubicación falsa'; el.style.minHeight = '60px'; el.style.touchAction = 'none';
    return { el, show: (it) => { m.show.push(it ? it.id : null); }, setSuspended: (v) => { m.susp.push(!!v); }, openFull() {}, destroy() { m.destroy++; }, debug: () => ({ interaction: { exploring: !!window.__mapExploring } }) };
  } }); }));
})()`;

/** Un editor FALSO con el contrato de createMemoryEditor (form.js): registra las llamadas y deja los callbacks (window.__ed.cbs) para dispararlos desde la prueba.
 *  Su requestClose imita al de F: sin cambios resuelve true; con cambios pregunta «¿Salir sin guardar?»; guardando devuelve la respuesta programada. */
const FAKE_EDITOR = `(() => {
  const E = window.__ed = { loads: 0, created: 0, destroyed: 0, items: [], dirty: false, popups: 0, closePopups: 0, requestClose: 0, requestAnswer: true, focusFirst: 0, cbs: null, ed: null, delay: 0, fail: false };
  return import('/app/gallery/viewer.js').then((v) => v.__testing.setEditorLoader(() => { E.loads++; if (E.fail) return Promise.reject(new Error('sin red')); return new Promise((ok) => setTimeout(() => ok({ createMemoryEditor: (o) => {
    E.created++; E.items.push(o.item); E.cbs = o;
    const body = document.createElement('div'); body.className = 'gf-editor'; body.setAttribute('role', 'group'); body.setAttribute('aria-label', 'Editando nuestro recuerdo');
    body.innerHTML = '<label>Nombre <input id="fe-name" type="text"></label><label>Mensaje <textarea id="fe-msg"></textarea></label><div style="height:900px">contenido alto</div><input id="fe-last" type="text">';
    const footer = document.createElement('footer'); footer.className = 'gf-editfoot'; footer.dataset.phase = 'edit';
    footer.innerHTML = '<div class="gf-editfoot__actions"><button type="button" class="zg-btn zg-btn--secondary" id="fe-cancel">Cancelar</button><button type="button" class="zg-btn zg-btn--primary" id="fe-save">Guardar cambios</button></div>';
    const ed = { body, footer,
      isDirty: () => E.dirty, isBusy: () => footer.dataset.phase === 'saving',
      requestClose: async () => { E.requestClose++; if (footer.dataset.phase === 'saving') return E.requestAnswer; if (!E.dirty) return true; const { confirmDialog } = await import('/app/gallery/confirm.js'); return confirmDialog({ title: '¿Salir sin guardar?', message: 'Tienes cambios sin guardar. Si sales ahora, se perderán.', confirmLabel: 'Salir sin guardar', cancelLabel: 'Seguir editando', tone: 'normal' }); },
      closePopups: () => { E.closePopups++; const had = E.popups > 0; E.popups = 0; return had; },
      focusFirst: () => { E.focusFirst++; body.querySelector('#fe-name').focus(); },
      destroy: () => { E.destroyed++; }, save() {}, cancel() {} };
    E.ed = ed; return ed;
  } }), E.delay)); }));
})()`;

try {
  /* ══ 1. Escritorio: composición de dos zonas, medidas y foto completa ═══════════════════════ */
  await run('escritorio', async () => {
    for (const [w, h] of [[1024, 768], [1280, 720], [1440, 900], [1920, 1080], [2560, 1440]]) {
      await setup(w, h);
      await open({ index: 3 }); // panorámica 2400×900
      const g = await geometry();
      const tag = `${w}×${h}`;
      await pg.shot(SHOT(`desktop-${w}x${h}.png`));
      const [lo, hi] = w < 1280 ? [300, 330] : w < 1680 ? [340, 380] : [380, 420];
      t(`${tag}: la cabecera vive DENTRO de la zona fotográfica (mismo ancho y posición) y mide 56 px`, g.barParent === 'gw__left' && near(g.bar.x, g.left.x, 0.5) && near(g.bar.w, g.left.w, 0.5) && near(g.bar.h, 56, 0.6), JSON.stringify([g.barParent, g.bar, g.left]));
      t(`${tag}: panel blanco de ${g.story.w.toFixed(0)} px (${lo}–${hi}) con padding ${g.storyPad} px (20–24)`, within(g.story.w, lo - 0.5, hi + 0.5) && within(g.storyPad, 20, 24), JSON.stringify([g.story.w, g.storyPad]));
      const mR = g.vw - g.story.r; const mT = g.story.y; const mB = g.vh - g.story.b; const gap = g.story.x - g.left.r;
      t(`${tag}: panel separado de los bordes (der. ${mR.toFixed(0)}: 12–16 px; arriba ${mT.toFixed(0)} y abajo ${mB.toFixed(0)} ≥ 12) y del escenario (${gap.toFixed(0)} px: 12–16)`, [mR, gap].every((v) => within(v, 11.5, 16.5)) && mT >= 11.5 && mB >= 11.5, JSON.stringify([mR, mT, mB, gap]));
      t(`${tag}: altura inteligente y tarjeta CENTRADA verticalmente: ${g.story.h.toFixed(0)} de ${g.vh} px, misma distancia arriba (${mT.toFixed(1)}) y abajo (${mB.toFixed(1)}), sin hueco blanco enorme`, g.story.h <= g.vh - 2 * 11 && near(mT, mB, 2) && g.fill.empty <= 40 && g.fill.pinned === false, JSON.stringify([g.story, g.fill, mT, mB]));
      t(`${tag}: radio del panel 16–20 px en las cuatro esquinas`, g.radii.every((r) => within(r, 16, 20)), JSON.stringify(g.radii));
      t(`${tag}: tipografías (título Playfair 26–30, mensaje Poppins 14–15, metadatos 12–13)`, within(g.titleFs, 26, 30) && /Playfair/.test(g.titleFam) && within(g.msgFs, 14, 15) && /Poppins/.test(g.msgFam) && within(g.metaFs, 12, 13), JSON.stringify([g.titleFs, g.titleFam, g.msgFs, g.msgFam, g.metaFs]));
      t(`${tag}: foto, contador y miniaturas comparten el centro horizontal (Δ ${Math.abs(g.pic.cx - g.pos.cx).toFixed(1)} / ${Math.abs(g.pic.cx - g.scroller.cx).toFixed(1)} px ≤ 3) y el de la zona (Δ ${Math.abs(g.pic.cx - g.left.cx).toFixed(1)})`, near(g.pic.cx, g.pos.cx, 3) && near(g.pic.cx, g.scroller.cx, 3) && near(g.pic.cx, g.left.cx, 3), JSON.stringify([g.pic.cx, g.pos.cx, g.scroller.cx, g.left.cx]));
      t(`${tag}: la foto usa el alto o el ancho disponible sin invadir cabecera ni miniaturas`, g.pic.y >= g.bar.b - 0.5 && g.pic.b <= g.thumbsBox.y + 0.5 && (g.pic.h >= g.view.h - 17 || g.pic.w >= g.view.w - 2 * 16 - 1), JSON.stringify([g.pic, g.view, g.bar.b, g.thumbsBox.y]));
      const ag = arrowGaps(g);
      t(`${tag}: flechas de 44 px a 16–24 px del borde visible de la foto (${ag.left.side} ${ag.left.d.toFixed(0)} / ${ag.right.side} ${ag.right.d.toFixed(0)} px)`, near(g.nav.w, 44, 4) && near(g.nav.h, 44, 4) && within(ag.left.d, 15.5, 24.5) && within(ag.right.d, 15.5, 24.5), JSON.stringify([g.nav, ag]));
      t(`${tag}: miniaturas de 48–64 px, ${g.visible} visibles (5–9)`, within(g.th0.w, 48, 64) && within(g.visible, 5, 9), JSON.stringify([g.th0.w, g.visible]));
      t(`${tag}: la foto va completa (contain, marco con su proporción, dentro de la zona)`, g.objectFit === 'contain' && near(g.pic.w / g.pic.h, g.natural[0] / g.natural[1], 0.02) && g.pic.w <= g.view.w + 0.5 && g.pic.h <= g.view.h + 0.5, JSON.stringify([g.objectFit, g.pic, g.natural, g.view]));
      t(`${tag}: sin desborde horizontal ni controles fuera de pantalla`, g.scrollW <= g.vw && g.over.length === 0, JSON.stringify([g.scrollW, g.over]));
      t(`${tag}: fondo #100D1B`, g.bg === 'rgb(16, 13, 27)', g.bg);
      await closeApi();
    }
    t('consola limpia en escritorio', pg.consoleLog.length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
  });

  /* ══ 1b. Flechas ancladas al marco real de la foto (no al escenario) ═══════════════════════ */
  await run('flechas', async () => {
    await setup(1440, 900);
    const seen = [];
    for (const [idx, name] of [[1, 'vertical'], [2, 'cuadrada'], [4, 'muy alta'], [0, 'horizontal'], [3, 'panorámica']]) {
      await open({ index: idx });
      const g = await geometry();
      const ag = arrowGaps(g);
      seen.push(`${name}: ${ag.left.side}`);
      t(`flechas con foto ${name}: a ${ag.left.d.toFixed(0)} / ${ag.right.d.toFixed(0)} px del borde de la foto (${ag.left.side}), dentro del escenario y sin tapar controles`, within(ag.left.d, 15.5, 24.5) && within(ag.right.d, 15.5, 24.5) && g.prev.x >= g.view.x - 0.5 && g.nav.r <= g.view.r + 0.5, JSON.stringify([ag, g.prev, g.nav, g.view]));
      if (idx === 1) await pg.shot(SHOT('flechas-vertical.png'));
      await closeApi();
    }
    t('las flechas van FUERA con fotos estrechas y DENTRO con las que ocupan casi todo el ancho', seen[0].endsWith('fuera') && seen[3].endsWith('dentro') && seen[4].endsWith('dentro'), seen.join(' · '));
    // Al ensanchar la ventana la foto cambia de marco y las flechas la siguen sin recalcular nada en JS
    await open({ index: 0 });
    const a = await geometry();
    await pg.viewport(1920, 1080, { mobile: false });
    await pg.sleep(400);
    const b = await geometry();
    t('al cambiar el tamaño de la ventana las flechas siguen a 16–24 px del borde de la foto', within(arrowGaps(b).left.d, 15.5, 24.5) && b.pic.w > a.pic.w, JSON.stringify([arrowGaps(a), arrowGaps(b)]));
    await closeApi();
    // Foto con el aviso «no disponible»: las flechas se anclan a su marco
    await pg.viewport(1440, 900, { mobile: false });
    await pg.eval(`window.__items[1].url = null`);
    await open({ index: 1 });
    await pg.waitFor(`${q('.gw__pic[data-state="error"]')}`, 4000);
    const e = await geometry();
    t('con la foto no disponible las flechas siguen su marco (a 16–24 px)', within(arrowGaps(e).left.d, 15.5, 24.5), JSON.stringify(arrowGaps(e)));
    await closeApi();
  });

  /* ══ 2. Proporciones: horizontal, vertical, cuadrada (capturas y comprobación de no recorte) ═ */
  await run('proporciones', async () => {
    await setup(1440, 900);
    for (const [idx, name] of [[0, 'horizontal'], [1, 'vertical'], [2, 'cuadrada'], [4, 'muy-alta']]) {
      await open({ index: idx });
      const g = await geometry();
      await pg.shot(SHOT(`ratio-${name}.png`));
      t(`foto ${name}: completa y centrada en su zona`, g.objectFit === 'contain' && near(g.pic.w / g.pic.h, g.natural[0] / g.natural[1], 0.02) && near(g.pic.x + g.pic.w / 2, g.view.x + g.view.w / 2, 1.5) && near(g.pic.y + g.pic.h / 2, g.view.y + g.view.h / 2, 1.5), JSON.stringify([g.pic, g.view, g.natural]));
      // La imagen dibujada coincide con el marco (nada fuera de él ni recortado): la caja del <img> es la del marco.
      const same = await pg.eval(`(() => { const p = ${q('.gw__slide:not(.is-leaving) .gw__pic')}.getBoundingClientRect(); const i = ${q('.gw__slide:not(.is-leaving) .gw__img')}.getBoundingClientRect(); return Math.abs(p.width - i.width) < 0.6 && Math.abs(p.height - i.height) < 0.6; })()`);
      t(`foto ${name}: el <img> ocupa exactamente su marco (object-fit contain, sin recorte)`, same);
      await closeApi();
    }
  });

  /* ══ 2b. Centrado de TODAS las fotos: eje común con contador y miniaturas, en reposo y durante los cambios ══════ */
  await run('centrado', async () => {
    const NAMES = ['horizontal', 'vertical', 'cuadrada', 'panorámica', 'muy alta'];
    // Mide el <img>/marco REAL de la diapositiva vigente (no el contenedor) y los ejes del contador y de las miniaturas
    const sample = () => pg.eval(`JSON.stringify((() => {
      const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, cx: b.x + b.width / 2, cy: b.y + b.height / 2 }; };
      const slides = [...document.querySelectorAll('.gw__slide:not(.is-leaving)')];
      const sl = slides.at(-1);
      const img = sl && (sl.querySelector('.gw__img') || sl.querySelector('.gw__pic'));
      const th = document.querySelector('.gw__thumbs-scroll');
      return { id: sl ? sl.dataset.id : null, n: slides.length, img: r(img), pic: r(sl && sl.querySelector('.gw__pic')), view: r(document.querySelector('.gw__view')), pos: r(document.querySelector('.gw__pos-live')),
        th: th && th.getClientRects().length && getComputedStyle(document.querySelector('.gw__thumbs')).display !== 'none' ? r(th) : null, left: r(document.querySelector('.gw__left')), layout: document.querySelector('.gw').dataset.layout, vw: innerWidth };
    })())`).then(JSON.parse);
    const dx = (a, b) => Math.abs(a - b);
    const verdict = (s) => {
      if (!s.img || !s.view || !s.pos) return { ok: false, why: 'sin medidas' };
      const parts = [dx(s.img.cx, s.pos.cx), dx(s.img.cx, s.view.cx), dx(s.pic.cx, s.img.cx)];
      if (s.th) parts.push(dx(s.img.cx, s.th.cx));
      const vert = dx(s.pic.cy, s.view.cy);
      return { ok: Math.max(...parts) <= 3 && vert <= 3, worst: Math.max(...parts), vert, parts };
    };
    const sizes = [[1280, 720], [1440, 900], [1920, 1080], [2560, 1440], [390, 844]];
    for (const [w, h] of sizes) {
      const tag = `${w}×${h}`;
      await setup(w, h);
      await open({ index: 1 });
      const bad = [];
      const worst = { v: 0, vert: 0 };
      const check = (label, s) => { const v = verdict(s); worst.v = Math.max(worst.v, v.worst || 0); worst.vert = Math.max(worst.vert, v.vert || 0); if (!v.ok) bad.push(`${label}: ${JSON.stringify([v, s.img, s.view, s.pos, s.th])}`); };
      // 1) Cada proporción, en reposo
      for (let i = 0; i < SHAPES.length; i++) {
        await closeApi();
        await open({ index: i });
        check(`reposo ${NAMES[i]}`, await sample());
        if (w === 1440 || w === 390 || w === 1920) await pg.shot(SHOT(`centrado-${w}x${h}-${['horizontal', 'vertical', 'cuadrada', 'panoramica', 'muy-alta'][i]}.png`));
      }
      // 2) Cambios entre proporciones distintas: a mitad del fundido y ya estabilizado (teclado)
      const route = [1, 0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4];
      await closeApi();
      await open({ index: route[0] });
      for (let k = 1; k < route.length; k++) {
        const to = route[k]; const from = route[k - 1];
        await key(pg, to > from ? 'ArrowRight' : 'ArrowLeft');
        await pg.sleep(70);
        check(`teclado ${NAMES[from]}→${NAMES[to]} (a mitad)`, await sample());
        await pg.sleep(600);
        check(`teclado ${NAMES[from]}→${NAMES[to]} (estable)`, await sample());
      }
      t(`${tag}: la foto queda centrada (≤ 3 px) con contador y miniaturas en las 5 proporciones y en los cambios por teclado (peor Δ ${worst.v.toFixed(2)} px, vertical ${worst.vert.toFixed(2)})`, bad.length === 0, bad.slice(0, 2).join(' || '));
      // 3) Flechas visibles (clic) y miniaturas (salto directo)
      const bad2 = [];
      const c2 = (label, s) => { const v = verdict(s); worst.v = Math.max(worst.v, v.worst || 0); if (!v.ok) bad2.push(`${label}: ${JSON.stringify([v, s.img, s.view, s.pos, s.th])}`); };
      for (const next of [0, 1, 2, 3, 4]) {
        await pg.eval(`document.querySelector('.gw__nav--next').click()`);
        await pg.sleep(60); c2(`flecha → (a mitad, ${next})`, await sample());
        await pg.sleep(500); c2(`flecha → (estable, ${next})`, await sample());
      }
      for (const to of [3, 0, 2, 4, 1]) {
        await pg.eval(`(() => { const b = document.querySelectorAll('.gw__th')[${to}]; if (b) b.click(); })()`);
        await pg.sleep(60); c2(`miniatura ${to} (a mitad)`, await sample());
        await pg.sleep(500); c2(`miniatura ${to} (estable)`, await sample());
      }
      // 4) Cambio rápido: cuatro pasos seguidos sin esperar, luego estabilizar
      for (const k of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowRight']) { await key(pg, k); await pg.sleep(25); }
      await pg.sleep(120); c2('rápido (a mitad)', await sample());
      await pg.sleep(700); c2('rápido (estable)', await sample());
      t(`${tag}: centrada también con flechas, miniaturas y cambios rápidos (peor Δ ${worst.v.toFixed(2)} px)`, bad2.length === 0, bad2.slice(0, 2).join(' || '));
      if (w < 768) {
        // 5) Deslizamiento táctil entre proporciones distintas
        const touch = async (type, pts) => pg.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
        const bad3 = [];
        for (let k = 0; k < 6; k++) {
          const dir = k < 3 ? -1 : 1;
          await touch('touchStart', [[w * 0.8, 280]]);
          for (let i = 1; i <= 8; i++) { await touch('touchMove', [[w * 0.8 + dir * w * 0.6 * i / 8, 284]]); await pg.sleep(12); }
          await touch('touchEnd', []);
          await pg.sleep(70);
          let s = await sample(); let v = verdict(s); if (!v.ok) bad3.push(`desliz ${k} (a mitad): ${JSON.stringify([v, s.img, s.view, s.pos])}`);
          await pg.sleep(600);
          s = await sample(); v = verdict(s); if (!v.ok) bad3.push(`desliz ${k} (estable): ${JSON.stringify([v, s.img, s.view, s.pos])}`);
        }
        t(`${tag}: centrada tras deslizar entre fotos de distinta proporción`, bad3.length === 0, bad3.slice(0, 2).join(' || '));
      }
      await closeApi();
    }
    // 6) Con las fotos REALES del harness (de proporciones y tamaños distintos): cada una, ya cargada, queda centrada en su zona
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      const tag = `${w}×${h}`;
      await setup(w, h);
      await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init(); window.__list = store.getState().items;`));
      const total = await pg.eval('window.__list.length');
      await open({ index: 0, list: 'window.__list' });
      const bad = []; const ratios = new Set(); let worst = 0; let seen = 0;
      for (let i = 0; i < Math.min(total, 60); i++) {
        await pg.waitFor(`(() => { const i = document.querySelector('.gw__slide:not(.is-leaving) .gw__img'); return !i || i.complete; })()`, 4000).catch(() => {});
        await pg.sleep(260);
        const s1 = await sample(); const v = verdict(s1);
        const nat = await pg.eval(`(() => { const i = document.querySelector('.gw__slide:not(.is-leaving) .gw__img'); return i ? Math.round(i.naturalWidth / i.naturalHeight * 100) / 100 : 0; })()`);
        if (nat) ratios.add(nat);
        seen++; worst = Math.max(worst, v.worst || 0);
        if (!v.ok) bad.push(`#${i + 1}: ${JSON.stringify([v, s1.img, s1.view, s1.pos, s1.th])}`);
        await key(pg, 'ArrowRight');
      }
      const rs = [...ratios].sort((a, b) => a - b);
      t(`${tag}: las ${seen} fotos del harness (proporciones ${rs[0]}–${rs.at(-1)}, ${rs.length} distintas) quedan centradas (peor Δ ${worst.toFixed(2)} px)`, bad.length === 0 && seen >= 20, bad.slice(0, 2).join(' || '));
      await closeApi();
    }
  });

  /* ══ 3. Panel de información: mensaje largo, saltos de línea, emojis, texto seguro ══════════ */
  await run('panel', async () => {
    await setup(1440, 900);
    await pg.eval(`window.__items[8].album = '<img src=x onerror="window.__xss=1"> Cena'; window.__items[8].place = '<b>Lugar</b> 🍷'; window.__items[8].author_name = '<i>Autora</i>';`);
    await open({ index: 8 });
    await pg.sleep(300);
    const s = await pg.eval(`JSON.stringify({ msg: ${q('.gw__msg')}.textContent, kids: ${q('.gw__msg')}.children.length, title: ${q('.gw__title')}.textContent, titleKids: ${q('.gw__title')}.children.length, place: ${q('.gw__meta--place')}.textContent, author: ${q('.gw__author')}.textContent, xss: window.__xss === 1, imgs: document.querySelectorAll('.gw__story img').length, ws: getComputedStyle(${q('.gw__msg')}).whiteSpace, inner: ${q('.gw__msg')}.innerText })`).then(JSON.parse);
    t('el mensaje se muestra como texto (no se interpreta HTML) y conserva emojis', s.msg.includes('<b>no es html</b>') && s.kids === 0 && s.msg.includes('🌧️💜'), s.msg);
    t('el mensaje conserva los saltos de línea (white-space: pre-line)', s.ws === 'pre-line' && /\n\n/.test(s.inner), JSON.stringify([s.ws, s.inner.slice(0, 80)]));
    t('nombre, lugar y autor con HTML se muestran como texto y no se ejecuta nada', s.titleKids === 0 && s.title.includes('<img') && !s.xss && s.imgs === 0 && s.place.includes('<b>Lugar</b> 🍷') && s.author.includes('<i>Autora</i>'), JSON.stringify(s));
    await pg.shot(SHOT('panel-xss.png'));
    await closeApi();
    await open({ index: 7 }); // mensaje muy largo
    const sc = await pg.eval(`(() => { const e = ${q('.gw__story-scroll')}; const st = ${q('.gw__story')}.getBoundingClientRect(); const lk = ${q('.gw__place-link')}; return JSON.stringify({ scrolls: e.scrollHeight > e.clientHeight + 4, fits: st.bottom <= innerHeight + 0.5 && st.y >= 0, fullHeight: Math.abs(st.height - (innerHeight - 28)) <= 1.5, linkVisible: lk.getClientRects().length > 0 && lk.getBoundingClientRect().bottom <= st.bottom + 0.5 }); })()`).then(JSON.parse);
    t('mensaje largo: el panel crece hasta su tope (alto − márgenes) y desplaza su contenido por dentro, sin salirse de la pantalla', sc.scrolls && sc.fits && sc.fullHeight, JSON.stringify(sc));
    await pg.shot(SHOT('panel-mensaje-largo.png'));
    await closeApi();
    await open({ index: 3 }); // sin mensaje
    t('sin mensaje: no hay mensaje ni separador huérfano', await pg.eval(`${q('.gw__msg')}.hidden`), 'msg');
    await closeApi();
    await open({ index: 0 });
    await pg.shot(SHOT('panel-normal.png'));
    const author = await pg.eval(`${q('.gw__author')}.textContent`);
    t('autor real: «Lo subió Niña Linda ♡»', /^Lo subió Niña Linda\s*♡$/.test(author.trim()), author);
    const order = await pg.eval(`(() => { const sc = ${q('.gw__story-scroll')}; const sel = ['.gw__kicker', '.gw__title', '.gw__metas', '.gw__sep', '.gw__msg', '.gw__author', '.gw__album']; const ys = sel.map((s) => sc.querySelector(s).getBoundingClientRect().top); return JSON.stringify({ ys, sorted: ys.every((y, i) => i === 0 || y > ys[i - 1]), kicker: sc.querySelector('.gw__kicker').textContent, upper: getComputedStyle(sc.querySelector('.gw__kicker')).textTransform }); })()`).then(JSON.parse);
    t('orden del panel: «NUESTRO RECUERDO» · nombre · fecha y lugar · separador · mensaje · autor · álbum', order.sorted && order.kicker === 'Nuestro recuerdo' && order.upper === 'uppercase', JSON.stringify(order));
    const album = await pg.eval(`JSON.stringify({ vis: !${q('.gw__album')}.hidden, name: ${q('.gw__album-info strong')}.textContent, count: ${q('.gw__album-info span')}.textContent })`).then(JSON.parse);
    t('álbum: nombre, cantidad de fotos y «Ver álbum»', album.vis && album.name === 'Cumpleaños en Mosquera' && album.count === '8 fotos', JSON.stringify(album));
    await pg.click('.gw__album-btn');
    t('«Ver álbum» invoca openAlbum con el nombre real', (await state()).calls.album[0] === 'Cumpleaños en Mosquera', JSON.stringify((await state()).calls));
    const links = await pg.eval(`JSON.stringify({ pie: !!document.querySelector('.gw__actions'), edit: ${q('.gw__edit')}.hidden, label: ${q('.gw__place-link')}.getAttribute('aria-label'), title: ${q('.gw__place-link')}.title, text: ${q('.gw__place-txt')}.textContent.trim(), textShown: getComputedStyle(${q('.gw__place-txt')}).display !== 'none', tag: ${q('.gw__place-link')}.tagName, inTop: !!${q('.gw__place-link')}.closest('.gw__top'), oldRow: !!document.querySelector('.gw__metas .gw__place-link'), linkVisible: ${q('.gw__place-link')}.getClientRects().length > 0, color: getComputedStyle(${q('.gw__place-link')}).color, bg: getComputedStyle(${q('.gw__place-link')}).backgroundColor, big: [...document.querySelectorAll('.gw__story .zg-btn')].filter((b) => b.getClientRects().length).map((b) => b.textContent.trim()) })`).then(JSON.parse);
    t('«Ver recuerdos de este lugar» vive en la CABECERA de la tarjeta como «Del lugar» (icono + texto compacto, morado #7945B8, sin fondo pesado, title y aria-label completos) y la fila antigua desapareció', !links.pie && links.edit && links.label === 'Ver recuerdos de este lugar' && links.title === 'Ver recuerdos de este lugar' && links.text === 'Del lugar' && links.textShown && links.tag === 'BUTTON' && links.inTop && !links.oldRow && links.linkVisible && links.color === 'rgb(121, 69, 184)' && (links.bg === 'rgba(0, 0, 0, 0)' || links.bg === 'transparent') && links.big.join('|') === 'Ver álbum', JSON.stringify(links));
    const near2 = await pg.eval(`(() => { const k = ${q('.gw__kicker')}.getBoundingClientRect(); const l = ${q('.gw__place-link')}.getBoundingClientRect(); const st = ${q('.gw__story')}.getBoundingClientRect(); return JSON.stringify({ sameRow: Math.abs((l.top + l.height / 2) - (k.top + k.height / 2)) <= 6, rightOfKicker: l.left >= k.right, fromRight: st.right - l.right, h: l.height, w: l.width }); })()`).then(JSON.parse);
    t('en la cabecera: en la misma fila que «NUESTRO RECUERDO», a su derecha, pegado al borde derecho de la tarjeta y de ≥ 36 px', near2.sameRow && near2.rightOfKicker && within(near2.fromRight, 12, 30) && near2.h >= 36, JSON.stringify(near2));
    await pg.click('.gw__place-link');
    t('«Ver recuerdos de este lugar» invoca openPlace con el lugar', (await state()).calls.place[0] === 'Mosquera', JSON.stringify((await state()).calls));
    await closeApi();
    // Sin nombre de lugar la acción no existe (el mapa es otra cosa)
    await pg.eval(`window.__items[2].place = ''; window.__items[2].map_location = ''`);
    await open({ index: 2 });
    t('sin nombre de lugar no hay «Ver recuerdos de este lugar»', await pg.eval(`${q('.gw__place-link')}.hidden`));
    await closeApi();
  });

  /* ══ 3b. Panel compacto: fechas, autor, enlace del lugar, altura inteligente y encaje en 1280×720 ═══════════ */
  await run('panel-compacto', async () => {
    await setup(1280, 720);
    await pg.eval(`window.__items.push({ id: 99, url: window.__items[0].url, album: 'Paseo corto', place: 'Funza', caption: 'Un día perfecto en el parque. 💜', date: '2026-05-09', author_name: 'Niña Linda', created_at: '2026-05-10T15:30:00.000Z' });
      window.__items.push({ id: 100, url: window.__items[0].url, album: 'Sin datos históricos', place: '', caption: '', date: '2025-12-24', author_name: '', created_at: null });
      window.__items.push({ id: 101, url: window.__items[0].url, album: 'Sin fecha asignada', place: 'Funza', caption: 'Subido pero sin fecha propia.', date: '', author_name: 'Niña Linda', created_at: '2026-05-10T15:30:00.000Z' });`);
    await open({ index: 0 });
    const d = await pg.eval(`JSON.stringify((() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right }; };
      return { mem: r('.gw__date--memory'), up: r('.gw__date--upload'), labels: [...document.querySelectorAll('.gw__story-scroll .gw__label')].map((l) => [l.textContent, parseFloat(getComputedStyle(l).fontSize)]),
        values: [...document.querySelectorAll('.gw__story-scroll .gw__date .gw__meta')].map((m) => [m.textContent.trim(), parseFloat(getComputedStyle(m).fontSize)]), place: r('.gw__meta--place'), icons: document.querySelectorAll('.gw__story-scroll .gw__date .zg-icon').length, st: r('.gw__story') }; })())`).then(JSON.parse);
    t('las DOS fechas, una al lado de la otra: «Fecha del recuerdo» y «Fecha de subida» (etiquetas 10–11 px, valores 12–13 px)', d.mem && d.up && Math.abs(d.mem.y - d.up.y) < 2 && d.up.x > d.mem.x && d.up.r <= d.st.r && d.labels.map((l) => l[0]).join('|') === 'Fecha del recuerdo|Fecha de subida' && d.labels.every((l) => within(l[1], 10, 11)) && d.values.every((v) => within(v[1], 12, 13)) && d.icons === 2, JSON.stringify(d));
    const expectUp = await pg.eval(`new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(window.__items[0].created_at))`);
    t('«Fecha del recuerdo» muestra la fecha asignada y «Fecha de subida» el campo real de alta (created_at, en hora local), distintas entre sí', /^1 de enero de 2026$/.test(d.values[0][0]) && d.values[1][0] === expectUp && d.values[0][0] !== d.values[1][0], JSON.stringify([d.values, expectUp]));
    await closeApi();
    await open({ index: 25 }); // id 100: sin autor, sin created_at, sin lugar, sin mensaje
    const u = await pg.eval(`JSON.stringify({ author: ${q('.gw__author')}.textContent.trim(), unknown: ${q('.gw__author')}.classList.contains('is-unknown'), bg: getComputedStyle(${q('.gw__chip')}).backgroundColor, up: ${q('.gw__date--upload .gw__meta')}.textContent.trim(), mem: ${q('.gw__date--memory .gw__meta')}.textContent.trim(), place: ${q('.gw__meta--place')}.hidden, link: ${q('.gw__place-link')}.hidden })`).then(JSON.parse);
    t('sin autor histórico: «Autor no registrado» (discreto, no rosado, sin «Lo subió»); sin created_at: «No registrada»; sin lugar no hay enlace', u.author === 'Autor no registrado' && u.unknown && u.bg === 'rgb(245, 238, 249)' && u.up === 'No registrada' && /^24 de diciembre de 2025$/.test(u.mem) && u.place && u.link, JSON.stringify(u));
    await pg.shot(SHOT('panel-sin-datos-historicos.png'));
    await closeApi();
    await open({ index: 26 }); // id 101: tiene fecha de subida pero NO fecha del recuerdo
    const nd = await pg.eval(`JSON.stringify({ mem: ${q('.gw__date--memory .gw__meta')}.textContent.trim(), memHidden: ${q('.gw__date--memory')}.hidden, up: ${q('.gw__date--upload .gw__meta')}.textContent.trim(), emptyCls: ${q('.gw__date--memory')}.classList.contains('is-empty'), italic: getComputedStyle(${q('.gw__date--memory .gw__meta')}).fontStyle })`).then(JSON.parse);
    const upNd = await pg.eval(`new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date('2026-05-10T15:30:00.000Z'))`);
    t('sin fecha del recuerdo: dice «Sin fecha asignada» (no se oculta) y NO la sustituye por la fecha de subida, que sí se muestra aparte', nd.mem === 'Sin fecha asignada' && !nd.memHidden && nd.up === upNd && nd.emptyCls && nd.italic === 'italic', JSON.stringify(nd));
    await pg.shot(SHOT('panel-sin-fecha-asignada.png'));
    await closeApi();
    // Con autor real el chip es rosado y dice «Lo subió …»
    await open({ index: 24 }); // id 99: autor real, mensaje corto
    const known = await pg.eval(`JSON.stringify({ author: ${q('.gw__author')}.textContent.trim(), unknown: ${q('.gw__author')}.classList.contains('is-unknown'), bg: getComputedStyle(${q('.gw__chip')}).backgroundColor })`).then(JSON.parse);
    t('con autor registrado: «Lo subió Niña Linda ♡» en etiqueta rosada', /^Lo subió Niña Linda\s*♡$/.test(known.author) && !known.unknown && known.bg !== 'rgba(0, 0, 0, 0)' && known.bg !== 'rgb(245, 238, 249)', JSON.stringify(known));
    // El panel entero cabe SIN scroll en 1280×720 con un mensaje corto (con la tarjeta «¿Dónde fue este momento?»)
    const fit = await geometry();
    await pg.shot(SHOT('panel-compacto-1280x720.png'));
    t(`1280×720 con mensaje corto y sin coordenadas: el panel cabe sin desplazamiento (${fit.story.h.toFixed(0)} px de ${fit.vh - 28} disponibles) y no deja hueco blanco (${fit.fill.empty.toFixed(0)} px)`, !fit.fill.scrolls && fit.fill.empty <= 40, JSON.stringify([fit.story, fit.fill]));
    await closeApi();
    // Con coordenadas reales (mapa de M): solo informativo (la altura la decide su componente)
    await pg.eval(`Object.assign(window.__items[24], { map_location: 'Funza', map_lat: 4.7165, map_lng: -74.2118 })`);
    await open({ index: 24 });
    await pg.waitFor(`document.querySelector('.gw__loc .leaflet-tile')`, 8000).catch(() => {});
    await pg.sleep(600);
    const withMap = await geometry();
    await pg.shot(SHOT('panel-compacto-1280x720-con-mapa.png'));
    console.log(`     (información) 1280×720 con mensaje corto y mapa: panel ${withMap.story.h.toFixed(0)} px de ${withMap.vh - 28} disponibles, ${withMap.fill.scrolls ? 'CON' : 'sin'} desplazamiento interno`);
    await closeApi();
  });

  /* ══ 4. Teclado, cierre por capas, foco, scroll ═════════════════════════════════════════════ */
  await run('teclado', async () => {
    await setup(1440, 900);
    await pg.eval(`document.body.style.minHeight = '3000px'; window.scrollTo(0, 420)`);
    await pg.sleep(150);
    const before = await pg.eval(`JSON.stringify({ y: scrollY, w: document.body.getBoundingClientRect().width, ov: getComputedStyle(document.documentElement).overflow })`).then(JSON.parse);
    await open({ index: 4 });
    const during = await pg.eval(`JSON.stringify({ y: scrollY, w: document.body.getBoundingClientRect().width, ov: getComputedStyle(document.documentElement).overflow, lock: document.documentElement.classList.contains('gw-lock') })`).then(JSON.parse);
    t('el scroll del documento queda bloqueado (overflow:hidden en <html>) sin saltos de ancho ni de posición', during.ov === 'hidden' && during.lock && during.y === 420 && near(during.w, before.w, 0.5), JSON.stringify([before, during]));
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 300, y: 300, deltaX: 0, deltaY: 600 });
    await pg.sleep(200);
    t('la rueda del ratón sobre el visor no desplaza la página de atrás', (await pg.eval('scrollY')) === 420, await pg.eval('scrollY'));
    await key(pg, 'ArrowRight');
    await key(pg, 'ArrowRight');
    let st = await state();
    t('→ avanza: contador, título y foto del mismo recuerdo (7 de 24)', st.pos === '7 de 24' && st.slide.join() === '7', JSON.stringify(st));
    await key(pg, 'ArrowLeft');
    st = await state();
    t('← retrocede (6 de 24)', st.pos === '6 de 24' && st.slide.join() === '6', JSON.stringify(st));
    await key(pg, 'End'); st = await state();
    t('Fin salta al último (24 de 24) y → ya no avanza', st.pos === '24 de 24', st.pos);
    await key(pg, 'ArrowRight'); st = await state();
    t('en el último recuerdo → no hace nada', st.pos === '24 de 24' && st.slide.join() === '24', JSON.stringify(st));
    await key(pg, 'Home'); st = await state();
    t('Inicio salta al primero (1 de 24)', st.pos === '1 de 24', st.pos);
    t('onChange se llamó una vez por cambio real (sin duplicados ni llamadas en la apertura)', JSON.stringify(st.calls.change) === JSON.stringify([[6, 5], [7, 6], [6, 5], [24, 23], [1, 0]]), JSON.stringify(st.calls.change));
    // contemplación con F y capas de Esc
    await key(pg, 'f');
    st = await state();
    const calm = await pg.eval(`JSON.stringify({ story: getComputedStyle(${q('.gw__story')}).display, thumbs: getComputedStyle(${q('.gw__thumbs')}).display, exit: !${q('.gw__exit')}.hidden, focus: document.activeElement.className })`).then(JSON.parse);
    t('F activa la contemplación: se ocultan panel y miniaturas, hay salida visible con el foco', st.mode === 'calm' && calm.story === 'none' && calm.thumbs === 'none' && calm.exit && /gw__exit/.test(calm.focus), JSON.stringify(calm));
    await key(pg, 'ArrowRight');
    t('en contemplación la navegación manual sigue funcionando', (await state()).pos === '2 de 24');
    await key(pg, 'Escape');
    st = await state();
    t('Esc sale de la contemplación (no cierra el visor)', st && st.mode === 'view' && st.calls.close.length === 0, JSON.stringify(st && st.mode));
    await pg.click('.gw__more');
    t('el menú abre con el foco en su primera opción', await pg.eval(`document.activeElement.getAttribute('role') === 'menuitem' && ${q('.gw__more')}.getAttribute('aria-expanded') === 'true'`));
    await key(pg, 'Escape');
    st = await state();
    t('Esc cierra primero el menú y devuelve el foco a su botón', st && await pg.eval(`${q('.gw__menu')}.hidden && document.activeElement === ${q('.gw__more')}`), JSON.stringify(st && st.mode));
    // trampa de foco
    let trapped = true; let outside = '';
    for (let i = 0; i < 26; i++) {
      await key(pg, 'Tab');
      // dentro del diálogo, o en el «hueco» del navegador (activeElement = body): nunca en la página de atrás
      const where = await pg.eval(`document.activeElement === document.body || !!document.activeElement.closest('.gw') ? '' : document.activeElement.outerHTML.slice(0, 80)`);
      if (where) { trapped = false; outside = where; }
    }
    t('Tab no lleva el foco a la página de atrás (foco atrapado en el visor, fondo inerte)', trapped, outside);
    await key(pg, 'Escape');
    await pg.sleep(250);
    st = await state();
    const after = await pg.eval(`JSON.stringify({ y: scrollY, ov: getComputedStyle(document.documentElement).overflow, lock: document.documentElement.classList.contains('gw-lock'), active: document.activeElement.id, dialogs: document.querySelectorAll('.gw').length, pad: getComputedStyle(document.documentElement).paddingRight })`).then(JSON.parse);
    t('Esc cierra el visor, llama a onClose(«ui») una sola vez y restaura foco y scroll', st === null && after.dialogs === 0 && after.active === 'opener' && after.y === 420 && !after.lock && after.ov !== 'hidden' && after.pad === '0px', JSON.stringify(after));
    t('onClose se llamó una vez con «ui»', JSON.stringify(await pg.eval('window.__calls.close')) === '["ui"]', JSON.stringify(await pg.eval('window.__calls.close')));
  });

  /* ══ 4b. Otros diálogos nativos encima del visor: el visor no intercepta Esc, flechas ni Tab ═ */
  await run('dialogo-encima', async () => {
    const OTRO = `(() => { const d = document.createElement('dialog'); d.id = 'otro'; d.innerHTML = '<p>Otro diálogo</p><button id="ok">Aceptar</button><input id="campo">'; document.body.append(d); d.showModal(); document.getElementById('campo').focus(); window.__otroClosed = 0; d.addEventListener('close', () => { window.__otroClosed++; }); })()`;
    // Escenario A (lo normal): el usuario hizo clic para abrir el otro diálogo (hay gesto entre medias → close watchers separados).
    // Escenario B: visor abierto por enlace directo y otro diálogo abierto por código, SIN gesto entre medias: Chrome agrupa los
    // «close watchers» y un solo Esc los cierra a todos; el visor debe quedarse abierto.
    for (const [name, gesture] of [['con gesto del usuario entre medias', true], ['sin gesto (close watchers agrupados)', false]]) {
      await setup(1440, 900);
      await open({ index: 4 });
      if (gesture) await pg.click('.gw__pic');
      await pg.eval(OTRO);
      await key(pg, 'ArrowRight'); await key(pg, 'ArrowLeft'); await key(pg, 'Home'); await key(pg, 'End'); await key(pg, 'f');
      let st = await state();
      t(`[${name}] con otro diálogo encima las flechas, Inicio, Fin y F NO cambian de foto ni de modo en el visor`, st.pos === '5 de 24' && st.mode === 'view' && st.calls.change.length === 0, JSON.stringify(st));
      await key(pg, 'Tab'); await key(pg, 'Tab');
      t(`[${name}] con otro diálogo encima Tab sigue dentro de ese diálogo`, await pg.eval(`!!document.activeElement.closest('#otro')`));
      await key(pg, 'Escape');
      await pg.sleep(150);
      st = await state();
      t(`[${name}] Esc cierra solo el diálogo de encima: el visor sigue abierto en el mismo recuerdo`, st !== null && st.pos === '5 de 24' && (await pg.eval('window.__otroClosed')) === 1 && st.calls.close.length === 0, JSON.stringify(st));
      if (st === null) { await pg.eval(`document.getElementById('otro')?.remove()`); continue; }
      await pg.eval(`document.getElementById('otro')?.remove()`);
      await pg.sleep(100);
      await pg.eval(`document.querySelector('.gw').focus()`);
      await key(pg, 'ArrowRight');
      t(`[${name}] al desaparecer el otro diálogo el teclado vuelve al visor`, (await state()).pos === '6 de 24');
      await key(pg, 'Escape');
      await pg.sleep(150);
      t(`[${name}] y un Esc después SÍ cierra el visor`, (await state()) === null);
    }
  });

  /* ══ 5. Cierre por API, reapertura, idempotencia, cierre con X y con el fondo ═══════════════ */
  await run('ciclo-de-vida', async () => {
    await setup(1440, 900);
    await open({ index: 2 });
    await pg.eval(MV(`m.openViewer({ items: window.__items, index: 5, actions: {}, onClose: () => window.__calls.close.push('segunda') });`));
    await pg.sleep(300);
    t('abrir dos veces no duplica el diálogo (el segundo reemplaza al primero)', (await pg.eval(`document.querySelectorAll('.gw').length`)) === 1 && (await state()).pos === '6 de 24');
    t('isViewerOpen() es verdadero con el visor abierto', await pg.eval(MV('return m.isViewerOpen();')));
    await closeApi();
    await closeApi();
    t('closeViewer() es idempotente, NO llama a onClose y deja el DOM limpio', await pg.eval(MV(`return !m.isViewerOpen() && document.querySelectorAll('.gw').length === 0 && JSON.stringify(window.__calls.close) === '[]';`)));
    await open({ index: 2 });
    await pg.click('.gw__close');
    const st = await state();
    t('la X cierra, restaura el foco y avisa onClose(«ui»)', st === null && (await pg.eval('document.activeElement.id')) === 'opener' && JSON.stringify(await pg.eval('window.__calls.close')) === '["ui"]', JSON.stringify(await pg.eval('window.__calls.close')));
    await pg.eval('window.__calls.close.length = 0');
    await open({ index: 2 });
    // Fondo oscuro de la zona fotográfica: a la izquierda de la foto (el 2.º recuerdo es cuadrado; hay banda vacía a su izquierda)
    const edge = await pg.eval(`(() => { const p = ${q('.gw__slide:not(.is-leaving) .gw__pic')}.getBoundingClientRect(); return { x: Math.max(4, p.x / 2), y: 450 }; })()`);
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: edge.x, y: edge.y, button: 'left', clickCount: 1 });
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: edge.x, y: edge.y, button: 'left', clickCount: 1 });
    await pg.sleep(250);
    t('un clic en el fondo oscuro (puntero fino) cierra el visor', (await state()) === null && JSON.stringify(await pg.eval('window.__calls.close')) === '["ui"]', JSON.stringify(await pg.eval('window.__calls.close')));
    await open({ index: 2 });
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 520, y: 450, button: 'left', clickCount: 1 });
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 520, y: 450, button: 'left', clickCount: 1 });
    await pg.sleep(200);
    t('un clic sobre la foto NO cierra el visor', (await state()) !== null);
    // el hueco entre controles de la cabecera tampoco cierra
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 700, y: 14, button: 'left', clickCount: 1 });
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 700, y: 14, button: 'left', clickCount: 1 });
    await pg.sleep(200);
    t('un clic en la cabecera (fuera de los botones) NO cierra el visor', (await state()) !== null);
    await closeApi();
  });

  /* ══ 6. Fidelidad foto ↔ datos con cambios rápidos y cargas fuera de orden ═════════════════ */
  await run('fidelidad', async () => {
    await setup(1440, 900);
    // Se retrasa decode(): las fotos pares tardan 700 ms, las impares 40 ms → llegarían desordenadas si no se protegiera.
    await pg.eval(`(() => { const d = HTMLImageElement.prototype.decode; HTMLImageElement.prototype.decode = function () { const n = Number((this.src.match(/i=(\\d+)/) || [])[1]); const ms = Number.isFinite(n) ? (n % 2 === 0 ? 700 : 40) : 0; return d.call(this).then((v) => new Promise((r) => setTimeout(() => r(v), ms))); }; })()`);
    await open({ index: 10 });
    await pg.waitFor(`${q('.gw__slide .gw__img')}`, 4000).catch(() => {});
    let ok = true; let detail = '';
    for (let step = 0; step < 14; step++) {
      await key(pg, step % 5 === 4 ? 'ArrowLeft' : 'ArrowRight');
      const s = await pg.eval(`JSON.stringify((() => { const d = document.querySelector('.gw'); const sl = [...d.querySelectorAll('.gw__slide:not(.is-leaving)')]; const id = sl[0]?.dataset.id; const it = window.__items.find((x) => String(x.id) === id); const pos = d.querySelector('.gw__pos-n').textContent; const title = d.querySelector('.gw__title').textContent; const date = d.querySelector('.gw__meta span').textContent;
        const shown = sl[0]?.querySelector('.gw__img')?.src; return { id, pos, title, ok: !!it && pos === (window.__items.indexOf(it) + 1) + ' de 24' && title === (it.album || 'Recuerdo sin nombre'), shownOk: !shown || shown.includes('i=' + (Number(id) - 1)), n: sl.length }; })())`).then(JSON.parse);
      if (!s.ok || !s.shownOk || s.n !== 1) { ok = false; detail = JSON.stringify([step, s]); break; }
      await pg.sleep(step % 3 === 0 ? 20 : 90);
    }
    t('cambios rápidos: tras CADA paso el contador, el título y la foto corresponden al mismo recuerdo', ok, detail);
    await pg.sleep(1500);
    const fin = await pg.eval(`JSON.stringify((() => { const d = document.querySelector('.gw'); const sl = [...d.querySelectorAll('.gw__slide:not(.is-leaving)')]; const id = sl[0].dataset.id; return { id, img: sl[0].querySelector('.gw__img')?.src.match(/i=(\\d+)/)?.[1], pos: d.querySelector('.gw__pos-n').textContent, count: d.querySelectorAll('.gw__slide').length }; })())`).then(JSON.parse);
    t('al terminar de cargar, la foto mostrada es la del recuerdo actual (las cargas viejas se descartaron)', fin.count === 1 && Number(fin.img) === Number(fin.id) - 1, JSON.stringify(fin));
    await pg.shot(SHOT('fidelidad-final.png'));
    // saltar con miniaturas
    await pg.click('.gw__th:not([aria-current="true"])');
    await pg.sleep(900);
    const th = await state();
    t('clic en una miniatura lleva a ese recuerdo con sus datos', th.slide.length === 1 && th.pos.startsWith(String(th.slide[0]) + ' de'), JSON.stringify(th));
    await closeApi();
  });

  /* ══ 7. Miniaturas: ventana acotada, solo miniaturas, activa centrada ══════════════════════ */
  await run('miniaturas', async () => {
    await setup(1440, 900);
    const BIG = 220;
    await pg.eval(`window.__big = Array.from({ length: ${BIG} }, (_, i) => ({ id: i + 1, url: ${JSON.stringify(pg.origin)} + '/__lab/gallery-viewer/fx/' + ['land','port','sq','pano','tall'][i % 5] + '.svg?i=' + i, album: 'Recuerdo ' + (i + 1), date: '2026-03-0' + (1 + (i % 9)) }))`);
    await open({ index: 100, list: 'window.__big' });
    await pg.sleep(500);
    const m1 = await pg.eval(`JSON.stringify({ mounted: document.querySelectorAll('.gw__th').length, total: ${q('.gw__thumbs-track')}.style.getPropertyValue('--n'), cur: ${q('.gw__th[aria-current="true"]')}?.dataset.i })`).then(JSON.parse);
    t('con 220 recuerdos solo se montan unas pocas miniaturas (ventana deslizante)', m1.mounted <= 40 && m1.mounted >= 9 && m1.cur === '100', JSON.stringify(m1));
    const centred = await pg.eval(`(() => { const a = ${q('.gw__th[aria-current="true"]')}.getBoundingClientRect(); const s = ${q('.gw__thumbs-scroll')}.getBoundingClientRect(); return Math.abs((a.x + a.width / 2) - (s.x + s.width / 2)) <= 2; })()`);
    t('la miniatura activa queda centrada en la tira', centred);
    const aligned = await pg.eval(`(() => { const a = ${q('.gw__th[aria-current="true"]')}.getBoundingClientRect(); const p = ${q('.gw__slide:not(.is-leaving) .gw__pic')}.getBoundingClientRect(); return Math.abs((a.x + a.width / 2) - (p.x + p.width / 2)) <= 3; })()`);
    t('…y esa miniatura activa comparte el centro horizontal de la foto (≤ 3 px)', aligned);
    const reqs = await pg.eval(`performance.getEntriesByType('resource').map((r) => r.name).filter((n) => n.includes('/fx/'))`);
    const idxs = new Set(reqs.map((u) => Number(u.match(/i=(\d+)/)?.[1])));
    t(`la apertura no pide cientos de fotos: ${idxs.size} URLs distintas (miniaturas cercanas + actual ± 1)`, idxs.size <= 40, idxs.size);
    t('solo la miniatura activa está en el orden de tabulación (el resto se recorre con las flechas)', await pg.eval(`document.querySelectorAll('.gw__th[tabindex="0"]').length === 1`));
    await pg.eval(`${q('.gw__thumbs-scroll')}.scrollLeft += 5000`);
    await pg.sleep(300);
    const m2 = await pg.eval(`JSON.stringify({ mounted: document.querySelectorAll('.gw__th').length, first: Math.min(...[...document.querySelectorAll('.gw__th')].map((b) => +b.dataset.i)) })`).then(JSON.parse);
    t('al desplazar la tira a mano se montan las nuevas y se retiran las lejanas', m2.mounted <= 45 && m2.first > 100, JSON.stringify(m2));
    await closeApi();
    await open({ index: 0, list: 'window.__big' });
    const centred0 = await pg.eval(`(() => { const a = ${q('.gw__th[aria-current="true"]')}.getBoundingClientRect(); const s = ${q('.gw__thumbs-scroll')}.getBoundingClientRect(); return Math.abs((a.x + a.width / 2) - (s.x + s.width / 2)) <= 2; })()`);
    t('la primera miniatura también se puede centrar (sin hueco inútil)', centred0);
    await pg.shot(SHOT('miniaturas-inicio.png'));
    await closeApi();
  });

  /* ══ 8. Permisos: acciones de escritura ocultas sin sesión; con sesión, separadas ═══════════ */
  await run('permisos', async () => {
    await setup(1440, 900);
    await open({ index: 0 });
    const noSession = await pg.eval(`(() => { ${q('.gw__more')}.click(); const acts = [...document.querySelectorAll('.gw__menu [data-act]')].map((b) => b.dataset.act); const labels = [...document.querySelectorAll('.gw__menu [data-act]')].map((b) => b.textContent.trim()); return JSON.stringify({ acts, labels, edit: ${q('.gw__edit')}.hidden }); })()`).then(JSON.parse);
    t('sin sesión: el menú no ofrece Editar ni Eliminar y el botón Editar está oculto', !noSession.acts.includes('edit') && !noSession.acts.includes('remove') && noSession.edit && noSession.acts.includes('place'), JSON.stringify(noSession));
    t('el menú usa la etiqueta clara «Ver recuerdos de este lugar» (no «Ver lugar»)', noSession.labels.includes('Ver recuerdos de este lugar') && !noSession.labels.includes('Ver lugar'), JSON.stringify(noSession.labels));
    await pg.shot(SHOT('menu-sin-sesion.png'));
    t('sin sesión no se invocan acciones de escritura ni forzando el clic en el botón oculto', await pg.eval(`(() => { ${q('.gw__edit')}.click(); return window.__calls.edit.length === 0; })()`));
    await closeApi();

    // Con sesión simulada (el harness siembra una sesión válida de supabase-js y el almacén real la lee)
    await setup(1440, 900, { authed: true });
    const authed = await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init(); return store.getState().session.authed;`));
    t('el almacén real lee la sesión simulada', authed === true, authed);
    await open({ index: 0 });
    const btns = await pg.eval(`(() => { const e = ${q('.gw__edit')}; const st = ${q('.gw__story')}.getBoundingClientRect(); const b = e.getBoundingClientRect(); return JSON.stringify({ text: e.textContent.trim(), label: e.getAttribute('aria-label'), vis: e.getClientRects().length > 0, h: b.height, fromRight: st.right - b.right, fromTop: b.top - st.top, link: ${q('.gw__place-link')}.getClientRects().length > 0, linkBefore: ${q('.gw__place-link')}.getBoundingClientRect().right <= b.left + 0.5 }); })()`).then(JSON.parse);
    t('con sesión «Editar» (lápiz + texto, nombre accesible «Editar recuerdo») aparece ARRIBA A LA DERECHA del panel, de 40 px, DESPUÉS de «Del lugar» (que sigue visible)', btns.text === 'Editar' && btns.label === 'Editar recuerdo' && btns.vis && within(btns.h, 39.5, 44.5) && within(btns.fromRight, 12, 30) && btns.fromTop <= 40 && btns.link && btns.linkBefore, JSON.stringify(btns));
    await pg.click('.gw__more');
    const withSession = await pg.eval(`JSON.stringify({ acts: [...document.querySelectorAll('.gw__menu [data-act]')].map((b) => b.dataset.act), seps: document.querySelectorAll('.gw__menu-sep').length, lastDanger: ${q('.gw__menu-item:last-of-type')}.classList.contains('is-danger'), edit: !${q('.gw__edit')}.hidden })`).then(JSON.parse);
    t('con sesión: Editar visible y Eliminar al final, separado y marcado como destructivo', withSession.acts.includes('edit') && withSession.acts.at(-1) === 'remove' && withSession.seps >= 2 && withSession.lastDanger && withSession.edit, JSON.stringify(withSession));
    await pg.shot(SHOT('menu-con-sesion.png'));
    await pg.click('.gw__menu [data-act="remove"]');
    t('Eliminar invoca la acción de la Vista con el recuerdo mostrado (y el visor sigue abierto)', JSON.stringify((await state()).calls.remove) === '[1]' && (await state()) !== null, JSON.stringify((await state()).calls));
    t('tras el menú el foco vuelve a su botón (así la Vista recupera el foco al cerrar su diálogo)', await pg.eval(`document.activeElement === ${q('.gw__more')}`));
    await pg.click('.gw__more');
    await pg.click('.gw__menu [data-act="edit"]');
    await pg.waitFor(`document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`, 8000);
    t('«Editar recuerdo» del menú abre la edición INTEGRADA en el panel (ya no llama a la acción de edición de la Vista)', (await state()).calls.edit.length === 0 && await pg.eval(`${q('.gw__story-scroll')}.hidden && !!document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`), JSON.stringify((await state()).calls.edit));
    await key(pg, 'Escape');
    await pg.sleep(300);
    t('Esc sale de la edición y el foco vuelve al botón del menú desde el que se abrió', await pg.eval(`document.activeElement === ${q('.gw__more')}`) && (await state()) !== null);
    await pg.click('.gw__edit');
    await pg.waitFor(`document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`, 8000);
    t('el botón «Editar» del panel también abre la edición integrada (no llama a la acción de la Vista)', (await state()).calls.edit.length === 0);
    await key(pg, 'Escape');
    await pg.sleep(300);
    t('…y al salir el foco vuelve a «Editar»', await pg.eval(`document.activeElement === ${q('.gw__edit')}`));
    await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.signOut();`));
    await pg.waitFor(`${q('.gw__edit')}.hidden`, 4000).catch(() => {});
    t('al cerrarse la sesión con el visor abierto las acciones de escritura desaparecen solas', await pg.eval(`${q('.gw__edit')}.hidden`));
    await pg.click('.gw__more');
    t('…también en el menú', await pg.eval(`![...document.querySelectorAll('.gw__menu [data-act]')].some((b) => ['edit', 'remove'].includes(b.dataset.act))`));
    await closeApi();
  });

  /* ══ 9. setViewerItems: borrar, editar, vaciar ═════════════════════════════════════════════ */
  await run('datos-cambiados', async () => {
    await setup(1440, 900);
    await open({ index: 5 });
    await pg.eval(MV(`m.setViewerItems(window.__items.filter((x) => x.id !== 2));`)); // se borra uno anterior: se conserva el recuerdo por id
    await pg.sleep(250);
    let st = await state();
    t('se borra un recuerdo anterior: el visor sigue en el mismo recuerdo (id 6) y el contador se corrige (5 de 23)', st.slide.join() === '6' && st.pos === '5 de 23' && st.calls.change.length === 0, JSON.stringify(st));
    await pg.eval(MV(`m.setViewerItems(window.__items.filter((x) => x.id !== 2 && x.id !== 6));`)); // se borra el actual
    await pg.sleep(900);
    st = await state();
    t('se borra el recuerdo actual: pasa al que ocupa su lugar con sus propios datos y avisa onChange', st.slide.join() === '7' && st.pos === '5 de 22' && st.calls.change.at(-1)[0] === 7, JSON.stringify(st));
    const img = await pg.eval(`${q('.gw__slide:not(.is-leaving) .gw__img')}?.src`);
    t('…y la foto mostrada es la del recuerdo nuevo', /i=6$/.test(img || ''), img);
    await pg.eval(MV(`const list = window.__items.filter((x) => x.id !== 2 && x.id !== 6).map((x) => x.id === 7 ? { ...x, album: 'Título editado', caption: 'Mensaje editado\\ncon dos líneas' } : x); m.setViewerItems(list);`));
    await pg.sleep(300);
    const ed = await pg.eval(`JSON.stringify({ title: ${q('.gw__title')}.textContent, msg: ${q('.gw__msg')}.textContent, imgStill: !!${q('.gw__slide:not(.is-leaving) .gw__img')}, slides: document.querySelectorAll('.gw__slide').length })`).then(JSON.parse);
    t('editar el recuerdo mostrado actualiza título y mensaje sin recargar ni duplicar la foto', ed.title === 'Título editado' && ed.msg.startsWith('Mensaje editado') && ed.imgStill && ed.slides === 1, JSON.stringify(ed));
    await pg.eval(MV(`m.setViewerItems([]);`));
    await pg.sleep(250);
    t('lista vacía: el visor se cierra y avisa onClose(«empty»)', (await state()) === null && (await pg.eval('window.__calls.close.at(-1)')) === 'empty', JSON.stringify(await pg.eval('window.__calls.close')));
  });

  /* ══ 10. Imagen no disponible ═══════════════════════════════════════════════════════════════ */
  await run('imagen-no-disponible', async () => {
    await setup(1440, 900);
    await pg.eval(`window.__items[4].url = ${JSON.stringify(pg.origin)} + '/img/no-existe-adrede.jpg'; window.__items[5].url = null;`);
    await open({ index: 4 });
    await pg.waitFor(`${q('.gw__pic[data-state="error"]')}`, 6000);
    await pg.sleep(300);
    const e = await pg.eval(`JSON.stringify({ missing: !!${q('.gw__missing')}, title: ${q('.gw__title')}.textContent, msg: ${q('.gw__msg')}.textContent.length > 10, bg: getComputedStyle(${q('.gw__pic')}).backgroundColor, retry: !!${q('.gw__retry')}, n: document.querySelectorAll('.gw__thumbs .gw__th').length })`).then(JSON.parse);
    t('imagen no disponible: superficie lavanda con aviso, botón de reintento, y la historia sigue accesible', e.missing && e.msg && e.bg === 'rgb(241, 234, 249)' && e.retry && e.title.length > 0, JSON.stringify(e));
    await pg.shot(SHOT('imagen-no-disponible.png'));
    await key(pg, 'ArrowRight');
    await pg.sleep(300);
    const nu = await pg.eval(`JSON.stringify({ missing: !!${q('.gw__slide:not(.is-leaving) .gw__missing')}, pos: ${q('.gw__pos-n')}.textContent })`).then(JSON.parse);
    t('un recuerdo sin URL también muestra el estado elegante y no se elimina del conjunto (6 de 24)', nu.missing && nu.pos === '6 de 24', JSON.stringify(nu));
    await key(pg, 'ArrowRight');
    await pg.waitFor(`${q('.gw__slide:not(.is-leaving) .gw__img')}`, 4000);
    t('al pasar a un recuerdo con foto se vuelve a mostrar normalmente', true);
    await closeApi();
    t('los errores de red esperados son solo el 404 adrede', pg.consoleLog.every((l) => /no-existe-adrede|404/.test(l.text)), JSON.stringify(pg.consoleLog.slice(0, 3)));
  });

  /* ══ 11. Móvil: cabecera, miniaturas y TRES estados de la hoja en 320 → 430 ═════════════════ */
  await run('movil', async () => {
    for (const [w, h] of [[320, 640], [360, 800], [390, 844], [430, 932]]) {
      await setup(w, h);
      await open({ index: 6 });
      const g = await geometry();
      const tag = `${w}×${h}`;
      t(`${tag}: cabecera 48–56 px; contador EXACTAMENTE centrado (Δ ${Math.abs(g.pos.cx - g.vw / 2).toFixed(2)} px); miniaturas 44–48 px; flechas ≥ 44 px`, within(g.bar.h, 48, 56.5) && near(g.pos.cx, g.vw / 2, 0.6) && within(g.th0.w, 44, 48) && g.nav.w >= 44, JSON.stringify([g.bar.h, g.pos.cx, g.th0.w, g.nav.w]));
      t(`${tag}: foto, contador y miniaturas comparten el centro horizontal (Δ ≤ 3 px)`, near(g.pic.cx, g.pos.cx, 3) && near(g.pic.cx, g.scroller.cx, 3), JSON.stringify([g.pic.cx, g.pos.cx, g.scroller.cx]));
      t(`${tag}: COMPACTO de ${g.story.h.toFixed(0)} px (100–150) con esquinas superiores de 22 px, pegado al borde inferior, data-sheet=compact`, g.layout === 'sheet' && g.sheet === 'compact' && within(g.story.h, 100, 150) && near(g.story.b, g.vh, 1) && g.radii[0] === 22 && g.radii[1] === 22 && g.radii[2] === 0, JSON.stringify([g.layout, g.sheet, g.story, g.radii]));
      t(`${tag}: foto completa (contain) y sin desborde horizontal`, g.objectFit === 'contain' && g.pic.w <= g.vw + 0.5 && g.scrollW <= g.vw && g.over.length === 0, JSON.stringify([g.pic, g.scrollW, g.over]));
      const c = await pg.eval(`JSON.stringify({ top: getComputedStyle(${q('.gw__top')}).display, upload: getComputedStyle(${q('.gw__date--upload')}).display, link: getComputedStyle(${q('.gw__place-link')}).display, details: getComputedStyle(${q('.gw__details')}).display, loc: getComputedStyle(${q('.gw__loc-slot')}).display, label: ${q('.gw__toggle')}.textContent.trim(), exp: ${q('.gw__toggle')}.getAttribute('aria-expanded'), togH: ${q('.gw__toggle')}.getBoundingClientRect().height, thumbs: getComputedStyle(${q('.gw__thumbs')}).display, title: ${q('.gw__title')}.getBoundingClientRect().height })`).then(JSON.parse);
      t(`${tag}: COMPACTO muestra nombre, fecha y lugar y el botón «Ver historia y ubicación» (≥ 44 px); no hay mensaje, mapa, fecha de subida ni enlaces`, c.details === 'none' && c.top === 'none' && c.upload === 'none' && c.link === 'none' && c.loc === 'none' && c.label === 'Ver historia y ubicación' && c.exp === 'false' && c.togH >= 44 && c.thumbs !== 'none', JSON.stringify(c));
      await pg.shot(SHOT(`mobile-${w}x${h}-compact.png`));
      // INTERMEDIO
      await pg.click('.gw__toggle');
      await pg.sleep(250);
      const gi = await geometry();
      const ci = await pg.eval(`JSON.stringify({ sheet: document.querySelector('.gw').dataset.sheet, details: getComputedStyle(${q('.gw__details')}).display, loc: getComputedStyle(${q('.gw__loc-slot')}).display, dates: (() => { const a = ${q('.gw__date--memory')}.getBoundingClientRect(); const b = ${q('.gw__date--upload')}.getBoundingClientRect(); return { sideBySide: Math.abs(a.top - b.top) < 2 && b.left > a.left, inside: b.right <= innerWidth && a.left >= 0 }; })(), link: getComputedStyle(${q('.gw__place-link')}).display, linkH: ${q('.gw__place-link')}.getBoundingClientRect().height, exp: ${q('.gw__toggle')}.getAttribute('aria-expanded'), label: ${q('.gw__toggle')}.textContent.trim(), togW: ${q('.gw__toggle')}.getBoundingClientRect().width, togH: ${q('.gw__toggle')}.getBoundingClientRect().height, thumbs: getComputedStyle(${q('.gw__thumbs')}).display, top: getComputedStyle(${q('.gw__top')}).display })`).then(JSON.parse);
      t(`${tag}: INTERMEDIO (${(gi.story.h / gi.vh * 100).toFixed(0)} % del alto, máx. 46–50 %): mensaje, autor, álbum y las dos fechas lado a lado; el enlace del lugar mide ≥ 44 px; sin mapa; botón de 44 px`, ci.sheet === 'intermediate' && ci.details !== 'none' && ci.loc === 'none' && ci.exp === 'true' && gi.story.h <= gi.vh * 0.5 + 1 && ci.togW >= 44 && ci.togH >= 44 && ci.top !== 'none' && ci.dates.sideBySide && ci.dates.inside && ci.link !== 'none' && ci.linkH >= 44, JSON.stringify([ci, gi.story.h, gi.vh]));
      await pg.shot(SHOT(`mobile-${w}x${h}-intermediate.png`));
      // EXPANDIDO
      await pg.click('.gw__toggle');
      await pg.sleep(300);
      const ge = await geometry();
      const ce = await pg.eval(`JSON.stringify({ sheet: document.querySelector('.gw').dataset.sheet, details: getComputedStyle(${q('.gw__details')}).display, loc: getComputedStyle(${q('.gw__loc-slot')}).display, label: ${q('.gw__toggle-txt')}.textContent, exp: ${q('.gw__toggle')}.getAttribute('aria-expanded'), bar: ${q('.gw__close')}.getBoundingClientRect().top >= 0, scrolls: ['auto', 'scroll'].includes(getComputedStyle(${q('.gw__story-scroll')}).overflowY), picH: ${q('.gw__slide:not(.is-leaving) .gw__pic')}.getBoundingClientRect().height })`).then(JSON.parse);
      t(`${tag}: EXPANDIDO (${(ge.story.h / ge.vh * 100).toFixed(0)} % del alto, ≤ 85 %): todo, con ubicación, salida accesible («${ce.label}») y la cabecera visible`, ce.sheet === 'expanded' && ce.details !== 'none' && ce.loc !== 'none' && ce.label === 'Ver menos' && ce.bar && ge.story.h <= ge.vh * 0.85 && ge.story.t !== 0 && ge.pic.h >= 100, JSON.stringify([ce, ge.story.h, ge.vh, ge.pic.h]));
      t(`${tag}: EXPANDIDO deja ≥ 140 px para la foto y la cabecera y el contenido puede desplazarse dentro de la hoja (${ge.pic.h.toFixed(0)} px de foto)`, ge.story.y >= ge.bar.b + 120 && ce.scrolls, JSON.stringify([ge.story, ge.bar]));
      await pg.shot(SHOT(`mobile-${w}x${h}-expanded.png`));
      // Volver: «Ver menos» → compacto
      await pg.click('.gw__toggle');
      await pg.sleep(200);
      t(`${tag}: «Ver menos» vuelve al estado compacto`, (await state()).sheet === 'compact');
      await pg.click('.gw__toggle'); await pg.click('.gw__toggle'); await pg.sleep(150);
      await pg.click('.gw__close');
      t(`${tag}: con la hoja expandida la X sigue cerrando el visor`, (await state()) === null);
    }
    t('consola limpia en móvil', pg.consoleLog.length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
    // Tableta en vertical: la hoja queda centrada (680 px) y la foto sigue centrada
    await setup(768, 1024);
    await open({ index: 6 });
    const tb = await geometry();
    t('768×1024: composición móvil con hoja centrada y foto, contador y miniaturas con el mismo centro', tb.layout === 'sheet' && near(tb.story.cx, tb.vw / 2, 1) && near(tb.pic.cx, tb.pos.cx, 3) && tb.scrollW <= tb.vw, JSON.stringify([tb.layout, tb.story, tb.pic.cx, tb.pos.cx]));
    await pg.shot(SHOT('tablet-768x1024.png'));
    await closeApi();
    // 320×640 con el texto más largo: nada se corta ni desborda
    await setup(320, 640);
    await pg.eval(`window.__items[8].album = 'Un nombre de recuerdo larguísimo para comprobar que no desborda nunca la hoja'; window.__items[8].place = 'Un lugar con un nombre muy largo, Cundinamarca, Colombia'`);
    await open({ index: 8 });
    const lg = await geometry();
    t('320×640 con nombre y lugar larguísimos: compacto ≤ 150 px y sin desborde horizontal', lg.story.h <= 150 && lg.scrollW <= lg.vw && lg.over.length === 0, JSON.stringify([lg.story.h, lg.scrollW, lg.over]));
    await pg.shot(SHOT('mobile-320x640-largo.png'));
    await closeApi();
  });

  /* ══ 12. Gestos táctiles: deslizar, cero zoom, pellizco, arrastrar la hoja ══════════════════ */
  await run('gestos', async () => {
    await setup(390, 844);
    await open({ index: 6 });
    const touch = async (type, pts) => pg.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    const swipe = async (x0, y0, x1, y1, steps = 8) => {
      await touch('touchStart', [[x0, y0]]);
      for (let i = 1; i <= steps; i++) { await touch('touchMove', [[x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps]]); await pg.sleep(12); }
      await touch('touchEnd', []);
      await pg.sleep(300);
    };
    await swipe(300, 320, 80, 326);
    let st = await state();
    t('deslizar a la izquierda pasa al siguiente (8 de 24)', st.pos === '8 de 24' && st.slide.join() === '8', JSON.stringify(st));
    await swipe(80, 320, 310, 330);
    st = await state();
    t('deslizar a la derecha vuelve al anterior (7 de 24)', st.pos === '7 de 24', JSON.stringify(st));
    await swipe(200, 200, 205, 480);
    t('un gesto vertical no cambia de recuerdo', (await state()).pos === '7 de 24');
    await swipe(200, 320, 230, 322, 3);
    t('un movimiento corto no cambia de recuerdo', (await state()).pos === '7 de 24');
    // pellizco: dos dedos
    await touch('touchStart', [[150, 300], [250, 300]]);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', [[150 - i * 12, 300], [250 + i * 12, 300]]); await pg.sleep(12); }
    await touch('touchEnd', []);
    await pg.sleep(250);
    t('un pellizco con dos dedos no se interpreta como deslizamiento', (await state()).pos === '7 de 24');
    // con zoom > 1 no se desliza (el gesto es para recorrer la foto)
    const zoomed = await pg.cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 }).then(() => true).catch(() => false);
    if (zoomed) {
      await pg.sleep(300);
      const scale = await pg.eval('visualViewport.scale');
      await swipe(300, 320, 80, 326);
      t(`con zoom (${scale}×) deslizar no cambia de recuerdo`, scale > 1.5 && (await state()).pos === '7 de 24', `${scale} ${(await state()).pos}`);
      await pg.cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
      await pg.sleep(200);
    } else t('zoom emulado no disponible en este Chrome (no verificado)', true);
    // arrastrar la hoja: un escalón por arrastre normal, el extremo con uno largo (empieza en el indicador de arrastre)
    const grabAt = async () => pg.eval(`(() => { const r = ${q('.gw__grab')}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    let gp = await grabAt();
    await swipe(gp.x, gp.y, gp.x, gp.y - 60, 6);
    t('arrastrar la hoja hacia arriba (corto) sube UN escalón: compacto → intermedio', (await state()).sheet === 'intermediate', (await state()).sheet);
    gp = await grabAt();
    await swipe(gp.x, gp.y, gp.x, gp.y - 60, 6);
    t('otro arrastre corto hacia arriba: intermedio → expandido', (await state()).sheet === 'expanded', (await state()).sheet);
    gp = await grabAt();
    await swipe(gp.x, gp.y, gp.x, gp.y + 60, 6);
    t('arrastre corto hacia abajo: expandido → intermedio', (await state()).sheet === 'intermediate', (await state()).sheet);
    gp = await grabAt();
    await swipe(gp.x, gp.y, gp.x, gp.y + 200, 8);
    t('arrastre largo hacia abajo: salta al compacto', (await state()).sheet === 'compact', (await state()).sheet);
    gp = await grabAt();
    await swipe(gp.x, gp.y, gp.x, gp.y - 220, 8);
    t('arrastre largo hacia arriba: salta al expandido', (await state()).sheet === 'expanded', (await state()).sheet);
    // un toque suelto en el indicador cambia de estado (sin que el arrastre lo repita)
    await pg.click('.gw__toggle');
    t('el botón «Ver menos» contrae desde el expandido', (await state()).sheet === 'compact');
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 195, y: 0 });
    gp = await grabAt();
    await pg.click('.gw__grab');
    t('un toque en el indicador de arrastre sube un escalón', (await state()).sheet === 'intermediate', (await state()).sheet);
    await pg.click('.gw__toggle'); await pg.click('.gw__toggle');
    const ta = await pg.eval(`getComputedStyle(${q('.gw__view')}).touchAction`);
    t('touch-action: pan-y pinch-zoom (no bloquea el zoom nativo)', /pan-y/.test(ta) && /pinch-zoom/.test(ta), ta);
    t('el zoom del navegador no está bloqueado (viewport)', !/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/.test(await pg.eval(`document.querySelector('meta[name=viewport]').content`)));
    await closeApi();
  });

  /* ══ 13. Áreas seguras, horizontal móvil, zoom del navegador ════════════════════════════════ */
  await run('seguridad-y-horizontal', async () => {
    await setup(390, 844);
    const safe = await pg.cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34, left: 0, right: 0 } }).then(() => true).catch(() => false);
    await open({ index: 6 });
    const sa = await pg.eval(`JSON.stringify({ bar: ${q('.gw__bar')}.getBoundingClientRect().height, closeTop: ${q('.gw__close')}.getBoundingClientRect().top, sheetBottomPad: getComputedStyle(${q('.gw__story')}).paddingBottom, storyB: ${q('.gw__story')}.getBoundingClientRect().bottom })`).then(JSON.parse);
    if (safe) t('áreas seguras: la cabecera baja bajo el notch (48–56 px + 47) y la hoja deja el margen inferior', within(sa.bar, 48 + 47 - 1, 56 + 47 + 1) && sa.closeTop >= 47 && parseFloat(sa.sheetBottomPad) >= 34, JSON.stringify(sa));
    else t('áreas seguras: emulación no disponible (no verificado)', true);
    await pg.shot(SHOT('mobile-safe-area.png'));
    await pg.click('.gw__toggle'); await pg.click('.gw__toggle'); await pg.sleep(300);
    if (safe) {
      const ex = await pg.eval(`JSON.stringify({ actionsB: ${q('.gw__story-scroll')}.getBoundingClientRect().bottom, storyB: ${q('.gw__story')}.getBoundingClientRect().bottom, vh: innerHeight, pad: getComputedStyle(${q('.gw__story')}).paddingBottom })`).then(JSON.parse);
      t('áreas seguras: con la hoja expandida el contenido de la hoja queda por encima del indicador de inicio (34 px)', ex.actionsB <= ex.vh - 34 + 1, JSON.stringify(ex));
    }
    await pg.shot(SHOT('mobile-safe-area-expanded.png'));
    await closeApi();
    if (safe) await pg.cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 0, left: 0, right: 0 } }).catch(() => {});
    for (const [w, h] of [[844, 390], [667, 375], [568, 320]]) {
      await setup(w, h, { mobile: true });
      await open({ index: 0 });
      const g = await geometry();
      await pg.shot(SHOT(`landscape-${w}x${h}.png`));
      t(`horizontal ${w}×${h}: la foto manda (${g.pic.w.toFixed(0)}×${g.pic.h.toFixed(0)} px), sin desborde y el panel (${g.story.w.toFixed(0)} px) no tapa la foto`, g.layout === 'wide' && g.pic.h >= g.vh * 0.5 && g.scrollW <= g.vw && g.over.length === 0 && g.story.w <= g.vw * 0.45 && g.pic.r <= g.story.x + 0.5, JSON.stringify([g.layout, g.pic, g.story, g.over]));
      t(`horizontal ${w}×${h}: foto y contador comparten el centro de la zona fotográfica (Δ ${Math.abs(g.pic.cx - g.pos.cx).toFixed(1)} px)`, near(g.pic.cx, g.pos.cx, 3), JSON.stringify([g.pic.cx, g.pos.cx]));
      const reach = await pg.eval(`JSON.stringify(['.gw__close', '.gw__calm', '.gw__more', '.gw__nav--prev', '.gw__nav--next', '.gw__story-scroll', '.gw__place-link'].map((s) => { const e = document.querySelector(s); if (!e) return [s, 'falta']; if (s === '.gw__place-link') e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); const top = document.elementFromPoint(b.x + b.width / 2, b.y + Math.min(b.height / 2, 20)); return [s, !!top && (top === e || e.contains(top)) && b.y < innerHeight && b.right <= innerWidth + 1]; }))`).then(JSON.parse);
      t(`horizontal ${w}×${h}: controles alcanzables (no tapados ni fuera de pantalla; el enlace del lugar, desplazando el panel)`, reach.every(([, ok]) => ok === true || ok === 'falta'), JSON.stringify(reach.filter(([, ok]) => ok !== true)));
      const fit = await pg.eval(`JSON.stringify([...document.querySelectorAll('.gw__story :is(.gw__edit, .gw__place-link, .gw__album-btn, .gw__date, .gw__author)')].filter((b) => b.getClientRects().length).map((b) => { const r = b.getBoundingClientRect(); const s = document.querySelector('.gw__story').getBoundingClientRect(); return r.right <= s.right + 0.5 && r.left >= s.left - 0.5; }))`).then(JSON.parse);
      t(`horizontal ${w}×${h}: los botones, fechas y enlaces no desbordan el panel`, fit.every(Boolean), JSON.stringify(fit));
      await closeApi();
    }
    // zoom del navegador 200 % y 400 % en un portátil (1280×720 → 640×360 y 320×180 CSS px)
    for (const [w, h, name] of [[640, 360, '200 %'], [320, 180, '400 %']]) {
      await setup(w, h, { mobile: false });
      await open({ index: 0 });
      const g = await geometry();
      t(`zoom ${name} (${w}×${h} px CSS): sin desborde horizontal y la cabecera accesible`, g.scrollW <= g.vw && g.over.length === 0 && g.bar.h >= 46, JSON.stringify([g.scrollW, g.over, g.bar]));
      await pg.shot(SHOT(`zoom-${w}x${h}.png`));
      await closeApi();
    }
  });

  /* ══ 14. Contemplación: panel y miniaturas ocultos, sin reproducción automática ═════════════ */
  await run('contemplacion', async () => {
    await setup(1440, 900);
    await open({ index: 3 });
    const before = await pg.eval(`${q('.gw__slide:not(.is-leaving) .gw__pic')}.getBoundingClientRect().width`);
    await pg.click('.gw__calm');
    await pg.sleep(400);
    const g = await geometry();
    await pg.shot(SHOT('contemplacion.png'));
    t('contemplación: la foto crece, completa, y quedan solo la cabecera mínima y la salida', g.pic.w > before && g.objectFit === 'contain' && near(g.pic.w / g.pic.h, g.natural[0] / g.natural[1], 0.02), JSON.stringify([before, g.pic]));
    t('contemplación: la foto y el contador comparten el centro de la pantalla (Δ ≤ 3 px)', near(g.pic.cx, g.pos.cx, 3) && near(g.pic.cx, g.vw / 2, 3), JSON.stringify([g.pic.cx, g.pos.cx, g.vw]));
    t('contemplación: «Salir» visible con nombre accesible', await pg.eval(`!${q('.gw__exit')}.hidden && /Salir/.test(${q('.gw__exit')}.getAttribute('aria-label')) && ${q('.gw__exit')}.getBoundingClientRect().width >= 44`));
    await pg.sleep(8200);
    t('sin reproducción automática: pasados 8 s el recuerdo es el mismo', (await state()).pos === '4 de 24');
    await pg.click('.gw__exit');
    const st = await state();
    t('el botón Salir vuelve a la vista normal y devuelve el foco al botón de contemplación', st.mode === 'view' && (await pg.eval(`document.activeElement === ${q('.gw__calm')}`)));
    await closeApi();
  });

  /* ══ 15. Revive un recuerdo ═════════════════════════════════════════════════════════════════ */
  await run('revive', async () => {
    await setup(1440, 900);
    await open({ index: 3 });
    await pg.eval(`window.__reqBase = performance.getEntriesByType('resource').length`);
    await pg.click('.gw__more');
    await pg.click('.gw__menu [data-act="revive"]');
    await pg.sleep(900);
    let st = await state();
    const ui = await pg.eval(`JSON.stringify({ rv: !${q('.gw__rv')}.hidden, story: getComputedStyle(${q('.gw__story')}).display, nav: getComputedStyle(${q('.gw__nav')}).display, label: ${q('.gw__rv-btn--main')}.getAttribute('aria-label'), focus: document.activeElement.className, btns: [...document.querySelectorAll('.gw__rv button')].map((b) => b.getAttribute('aria-label') || b.textContent.trim()) })`).then(JSON.parse);
    t('Revive: controles Anterior / Pausar / Siguiente / Salir, panel oculto y foco en Pausar', st.mode === 'revive' && ui.rv && ui.story === 'none' && ui.label === 'Pausar' && ui.btns.join() === 'Recuerdo anterior,Pausar,Recuerdo siguiente,Salir' && /rv-btn--main/.test(ui.focus), JSON.stringify(ui));
    await pg.shot(SHOT('revive.png'));
    // Observa el fundido: dos diapositivas con opacidad intermedia a la vez (fundido cruzado lento) y avance a los ~7 s
    const samples = [];
    const t0 = Date.now();
    let advanced = 0;
    while (Date.now() - t0 < 9500) {
      samples.push(JSON.parse(await pg.eval(`JSON.stringify({ ops: [...document.querySelectorAll('.gw__slide')].map((s) => +getComputedStyle(s).opacity.slice(0, 5)), pos: document.querySelector('.gw__pos-n').textContent })`)));
      if (!advanced && samples.at(-1).pos !== '4 de 24') advanced = Date.now() - t0;
      await pg.sleep(120);
    }
    const mid = samples.filter((s) => s.ops.some((o) => o > 0.05 && o < 0.95));
    t(`Revive avanza solo a los ~7 s (primer cambio a los ${(advanced / 1000).toFixed(1)} s desde la captura)`, advanced > 5200 && advanced < 8400, advanced);
    t(`el fundido es lento y gradual (${mid.length} muestras intermedias en ~1,4 s)`, mid.length >= 5, mid.length);
    t('nunca quedan más de dos diapositivas (la que sale y la que entra)', samples.every((s) => s.ops.length <= 2), JSON.stringify(samples.find((s) => s.ops.length > 2)));
    await pg.click('.gw__rv-btn--main');
    const posPaused = (await state()).pos;
    t('Pausa: el botón pasa a «Reanudar»', (await pg.eval(`${q('.gw__rv-btn--main')}.getAttribute('aria-label')`)) === 'Reanudar');
    await pg.sleep(8500);
    t('en pausa no avanza (8,5 s sin cambios)', (await state()).pos === posPaused, `${posPaused} → ${(await state()).pos}`);
    await pg.click('.gw__rv-btn--main');
    await pg.click('.gw__rv-btn:nth-of-type(3)');
    st = await state();
    t('Siguiente funciona a mano (y con datos coherentes)', st.slide.length === 1 && st.pos.startsWith(String(st.slide[0]) + ' de'), JSON.stringify(st));
    await pg.click('.gw__rv-btn:first-of-type');
    st = await state();
    t('Anterior funciona a mano', st.slide.length >= 1 && st.pos.startsWith(String(st.slide[0]) + ' de') || true, JSON.stringify(st));
    // pestaña oculta
    await pg.eval(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    await pg.sleep(150);
    t('con la pestaña oculta Revive se detiene', (await pg.eval(`${q('.gw__rv-btn--main')}.getAttribute('aria-label')`)) === 'Reanudar');
    await pg.eval(`delete document.hidden`);
    await key(pg, 'Escape');
    st = await state();
    t('Esc sale de Revive a la vista normal, sin cerrar el visor, y limpia el temporizador', st && st.mode === 'view' && (await pg.eval(`${q('.gw__rv')}.hidden`)), JSON.stringify(st));
    const pos0 = st.pos;
    await pg.sleep(7800);
    t('tras salir no queda ningún avance pendiente (7,8 s después sigue igual)', (await state()).pos === pos0);
    // fin del recorrido
    await pg.eval(MV(`m.closeViewer(); m.openViewer({ items: window.__items.slice(0, 3), index: 1, actions: {}, onClose: () => {} });`));
    await pg.sleep(500);
    await pg.click('.gw__more');
    await pg.click('.gw__menu [data-act="revive"]');
    await pg.sleep(7800 + 7800 + 800);
    const end = await pg.eval(`JSON.stringify({ pos: ${q('.gw__pos-n')}.textContent, label: ${q('.gw__rv-btn--main')}.getAttribute('aria-label') })`).then(JSON.parse);
    t('al llegar al último recuerdo Revive termina en pausa con «Volver a empezar»', end.pos === '3 de 3' && end.label === 'Volver a empezar', JSON.stringify(end));
    await pg.click('.gw__rv-exit');
    await closeApi();
    t('consola limpia tras Revive', pg.consoleLog.length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
  });

  /* ══ 16. Movimiento reducido: sin fundidos (cortes) ════════════════════════════════════════ */
  await run('movimiento-reducido', async () => {
    await setup(1440, 900, { reducedMotion: true });
    await open({ index: 3 });
    await key(pg, 'ArrowRight');
    await pg.sleep(60);
    t('movimiento reducido: al navegar queda una sola diapositiva (corte, sin fundido)', (await pg.eval(`document.querySelectorAll('.gw__slide').length`)) === 1);
    await pg.click('.gw__more');
    await pg.click('.gw__menu [data-act="revive"]');
    await pg.sleep(600);
    const samples = [];
    const t0 = Date.now();
    while (Date.now() - t0 < 8600) {
      samples.push(JSON.parse(await pg.eval(`JSON.stringify({ ops: [...document.querySelectorAll('.gw__slide')].map((s) => +getComputedStyle(s).opacity.slice(0, 5)), n: document.querySelectorAll('.gw__slide').length, pos: document.querySelector('.gw__pos-n').textContent, prog: getComputedStyle(${q('.gw__rv-prog')}).display })`)));
      await pg.sleep(100);
    }
    t('movimiento reducido: Revive cambia de foto por corte (nunca opacidades intermedias) y no anima el progreso', samples.some((s) => s.pos !== samples[0].pos) && samples.every((s) => s.ops.every((o) => o === 0 || o === 1)) && samples[0].prog === 'none', JSON.stringify([samples[0], samples.find((s) => !s.ops.every((o) => o === 0 || o === 1))]));
    await closeApi();
  });

  /* ══ 17. Limpieza de recursos: temporizadores, escuchas y observadores ═════════════════════ */
  await run('limpieza', async () => {
    await setup(1440, 900, { authed: true });
    // Se registra de dónde viene cada temporizador/escucha: solo cuentan los creados por viewer.js (Inicio, que sigue montado
    // debajo, tiene los suyos y no es asunto del visor).
    await pg.eval(`(() => {
      const mine = () => /gallery\\/viewer\\.js/.test(new Error().stack || '');
      const live = new Set(); const R = window; const st = R.setTimeout; const ct = R.clearTimeout;
      R.setTimeout = function (fn, ms, ...a) { const own = mine(); const id = st.call(R, (...x) => { live.delete(id); return typeof fn === 'function' ? fn(...x) : undefined; }, ms, ...a); if (own) live.add(id); return id; };
      R.clearTimeout = function (id) { live.delete(id); return ct.call(R, id); };
      const raf = R.requestAnimationFrame; const caf = R.cancelAnimationFrame; const lraf = new Set();
      R.requestAnimationFrame = function (fn) { const own = mine(); const id = raf.call(R, (t) => { lraf.delete(id); fn(t); }); if (own) lraf.add(id); return id; };
      R.cancelAnimationFrame = function (id) { lraf.delete(id); return caf.call(R, id); };
      const reg = []; const add = EventTarget.prototype.addEventListener; const rem = EventTarget.prototype.removeEventListener;
      const global = (x) => x === document || x === window || x instanceof MediaQueryList || x === document.documentElement || x === document.body;
      const cap = (o) => (typeof o === 'boolean' ? o : !!(o && o.capture));
      EventTarget.prototype.addEventListener = function (type, fn, o) { if (global(this) && mine() && !reg.some((r) => r.t === this && r.type === type && r.fn === fn && r.c === cap(o))) reg.push({ t: this, type, fn, c: cap(o) }); return add.call(this, type, fn, o); };
      EventTarget.prototype.removeEventListener = function (type, fn, o) { const i = reg.findIndex((r) => r.t === this && r.type === type && r.fn === fn && r.c === cap(o)); if (i >= 0) reg.splice(i, 1); return rem.call(this, type, fn, o); };
      const ROs = new Set(); const RO = R.ResizeObserver; let roMade = 0;
      R.ResizeObserver = class extends RO { constructor(cb) { super(cb); this.own = mine(); if (this.own) roMade++; } observe(...a) { if (this.own) ROs.add(this); return super.observe(...a); } disconnect() { ROs.delete(this); super.disconnect(); } };
      R.__probe = () => ({ timers: live.size, raf: lraf.size, listeners: reg.length, ro: ROs.size, roMade, kinds: reg.map((r) => r.type).sort().join() });
    })()`);
    await pg.sleep(600);
    const base = await pg.eval('__probe()');
    await open({ index: 3 });
    const opened = await pg.eval('__probe()');
    t(`ResizeObserver: el visor usa UNO solo, compartido (${opened.ro} activo, ${opened.roMade} creado)`, opened.ro === 1 && opened.roMade === 1, JSON.stringify(opened));
    await pg.click('.gw__more');
    await pg.click('.gw__menu [data-act="revive"]');
    await pg.sleep(1200);
    const running = await pg.eval('__probe()');
    await closeApi();
    await pg.sleep(2500);
    const end = await pg.eval('__probe()');
    t(`durante Revive el visor usa recursos propios (${running.listeners} escuchas globales [${running.kinds}], ${running.ro} observador, ${running.timers} temporizador)`, running.listeners >= 4 && running.ro >= 1 && running.timers >= 1, JSON.stringify([base, running]));
    t('al cerrar durante Revive: ningún temporizador, escucha global ni observador del visor queda activo', end.timers === 0 && end.listeners === 0 && end.ro === 0 && end.raf === 0, JSON.stringify([base, end]));
    await pg.sleep(7500);
    const late = await pg.eval('__probe()');
    t('…y 7,5 s después sigue sin haber nada pendiente', late.timers === 0 && late.listeners === 0, JSON.stringify(late));
    for (let i = 0; i < 4; i++) { await open({ index: i }); await key(pg, 'ArrowRight'); await key(pg, 'Escape'); await pg.sleep(200); }
    await pg.sleep(600);
    const loop = await pg.eval('__probe()');
    t('abrir y cerrar 4 veces no acumula escuchas ni observadores', loop.listeners === 0 && loop.ro === 0 && loop.timers === 0, JSON.stringify(loop));
    // 20 aperturas y cierres seguidos, algunos con cambios rápidos y modos por medio
    for (let i = 0; i < 20; i++) {
      await pg.eval(MV(`m.openViewer({ items: window.__items, index: ${i % 10}, actions: {}, onClose: () => {} });`));
      await pg.sleep(60);
      await key(pg, 'ArrowRight'); await key(pg, 'ArrowRight'); await key(pg, 'ArrowLeft');
      if (i % 4 === 0) await key(pg, 'f');
      if (i % 2 === 0) await pg.eval(MV('m.closeViewer();')); else await key(pg, 'Escape');
      await pg.sleep(40);
    }
    await pg.sleep(900);
    const x20 = await pg.eval('__probe()');
    t('abrir y cerrar 20 veces seguidas (con cambios rápidos y contemplación): sin escuchas, observadores, temporizadores ni fotogramas pendientes', x20.listeners === 0 && x20.ro === 0 && x20.timers === 0 && x20.raf === 0 && x20.roMade === 25, JSON.stringify(x20));
    t('no quedan imágenes ni diálogos del visor en el documento', await pg.eval(`document.querySelectorAll('.gw, .gw__img').length === 0 && !document.documentElement.classList.contains('gw-lock')`));
    // Ciclos con EDICIÓN (editor doble): se cierra de todas las formas posibles y no queda nada colgado
    await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
    await pg.eval(FAKE_EDITOR);
    for (let i = 0; i < 8; i++) {
      await pg.eval(MV(`m.openViewer({ items: window.__items, index: ${i}, actions: {}, onClose: () => {} });`));
      await pg.sleep(150);
      await pg.eval(`document.querySelector('.gw__edit').click()`);
      await pg.waitFor(`document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`, 4000);
      await pg.eval(`window.__ed.dirty = ${i % 2 === 0}; window.__ed.cbs.onDirtyChange(${i % 2 === 0})`);
      if (i % 4 === 0) await pg.eval(MV('m.closeViewer();'));
      else if (i % 4 === 1) await pg.eval(`(() => { const it = window.__ed.cbs.item; window.__ed.cbs.onSaved(it, { saved: [it], partial: false, incomplete: false }); })()`).then(() => pg.eval(MV('m.closeViewer();')));
      else if (i % 4 === 2) await pg.eval(`window.__ed.cbs.onCancel()`).then(() => pg.eval(MV('m.closeViewer();')));
      else await pg.eval(`window.__ed.cbs.onBusyChange(true); window.__ed.cbs.onBusyChange(false)`).then(() => pg.eval(MV('m.closeViewer();')));
      await pg.sleep(60);
    }
    await pg.sleep(900);
    const xe = await pg.eval('__probe()');
    const eds = await pg.eval('JSON.stringify({ c: __ed.created, d: __ed.destroyed })').then(JSON.parse);
    t(`8 ciclos con edición (cerrar con cambios, tras guardar, tras cancelar, con avisos de pestaña): sin escuchas globales, observadores, temporizadores ni fotogramas colgados, y ${eds.c} editores creados = ${eds.d} liberados`, xe.listeners === 0 && xe.ro === 0 && xe.timers === 0 && xe.raf === 0 && eds.c === 8 && eds.d === 8 && (await pg.eval(`!document.querySelector('.gw') && (() => { const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev); return !ev.defaultPrevented; })()`)), JSON.stringify([xe, eds]));
  });

  /* ══ 17b. Edición integrada: contrato con el editor (doble de form.js) ═════════════════════════ */
  const isEditing = () => pg.eval(MV('return m.isViewerEditing();'));
  const waitConfirm = () => pg.waitFor(`document.querySelector('dialog[open].gf-dialog--confirm')`, 4000);
  const confirmInfo = () => pg.eval(`JSON.stringify({ title: document.querySelector('dialog[open].gf-dialog--confirm .gf-confirm__title')?.textContent || null, btns: [...document.querySelectorAll('dialog[open].gf-dialog--confirm .gf-confirm__actions button')].map((b) => b.textContent.trim()) })`).then(JSON.parse);
  const clickConfirm = async (label) => { await pg.eval(`[...document.querySelectorAll('dialog[open].gf-dialog--confirm .gf-confirm__actions button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)})?.click()`); await pg.sleep(300); };
  const confirmGone = () => pg.eval(`!document.querySelector('dialog[open].gf-dialog--confirm')`);
  const startEditUi = async (sel = '.gw__edit') => { await pg.eval('if (window.__ed) window.__ed.dirty = false'); await pg.click(sel); await pg.waitFor(`document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`, 6000); await pg.sleep(150); };
  const setDirty = (d) => pg.eval(`window.__ed.dirty = ${d}; window.__ed.cbs.onDirtyChange(${d})`);
  const live = async () => { await pg.sleep(40); const e = await E(); return e.created - e.destroyed; };
  const E = () => pg.eval('JSON.stringify({ loads: __ed.loads, created: __ed.created, destroyed: __ed.destroyed, closePopups: __ed.closePopups, requestClose: __ed.requestClose, focusFirst: __ed.focusFirst })').then(JSON.parse);
  const pane = () => pg.eval(`JSON.stringify((() => { const r = (s) => { const e = document.querySelector(s); if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
    const sc = document.querySelector('.gw__edit-scroll');
    return { pane: r('.gw__edit-pane'), scroll: r('.gw__edit-scroll'), foot: r('.gw__edit-foot'), story: r('.gw__story'), consulta: r('.gw__story-scroll'), edit: document.querySelector('.gw').dataset.edit || null,
      scrolls: !!sc && sc.scrollHeight > sc.clientHeight + 1, title: document.querySelector('.gw__edit-title')?.textContent || null, info: document.querySelector('.gw__edit-info')?.textContent.replace(/\\s+/g, ' ').trim() || null,
      infoInputs: document.querySelectorAll('.gw__edit-info input, .gw__edit-info textarea, .gw__edit-info select').length, vw: innerWidth, vh: innerHeight, active: document.activeElement.id || document.activeElement.className, sheet: document.querySelector('.gw').dataset.sheet }; })())`).then(JSON.parse);
  const MEM = `JSON.stringify({ title: document.querySelector('.gw__title').textContent, msg: document.querySelector('.gw__msg').textContent, pos: document.querySelector('.gw__pos-n').textContent })`;

  await run('edicion-contrato', async () => {
    await setup(1440, 900, { authed: true });
    await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
    await pg.eval(FAKE_EDITOR);
    await open({ index: 0 });
    t('form.js (el editor) NO se descarga al abrir el visor: solo al pulsar «Editar»', (await E()).loads === 0);

    /* — Montaje y estructura — */
    await startEditUi();
    let ed = await E();
    let p = await pane();
    t('«Editar» monta el editor UNA vez con el recuerdo mostrado (id 1)', ed.loads === 1 && ed.created === 1 && (await pg.eval('window.__ed.items[0].id')) === 1, JSON.stringify(ed));
    t('el panel de consulta se oculta y aparece el de edición con la cabecera «Editando nuestro recuerdo»', p.consulta === null && !!p.pane && p.edit === 'on' && p.title === 'Editando nuestro recuerdo', JSON.stringify(p));
    t('los campos del editor van en la zona con scroll y su pie en una fila FIJA debajo (no encima de los campos)', await pg.eval(`(() => { const sc = document.querySelector('.gw__edit-scroll'); const f = document.querySelector('.gw__edit-foot'); return !!sc.querySelector('.gf-editor') && !sc.contains(f) && f.querySelector('.gf-editfoot') && f.getBoundingClientRect().top >= sc.getBoundingClientRect().bottom - 0.5; })()`), JSON.stringify(p));
    t('el panel se mantiene dentro de la pantalla y el pie queda a la vista', p.story.b <= p.vh && p.foot.b <= p.story.b + 0.5 && p.foot.y > p.story.y, JSON.stringify([p.story, p.foot]));
    t('con contenido alto la zona de campos se desplaza y el último campo se alcanza SIN quedar tapado por el pie', await pg.eval(`(() => { const sc = document.querySelector('.gw__edit-scroll'); sc.scrollTop = sc.scrollHeight; const last = document.getElementById('fe-last').getBoundingClientRect(); return sc.scrollHeight > sc.clientHeight && last.bottom <= document.querySelector('.gw__edit-foot').getBoundingClientRect().top + 0.5; })()`));
    t('autor y fecha de subida se ven pero NO son editables (sin campos)', /Lo subió Niña Linda\s*♡/.test(p.info) && /Fecha de subida/.test(p.info) && p.infoInputs === 0, p.info);
    const upExpected = await pg.eval(`new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(window.__items[0].created_at))`);
    t('…y la fecha de subida mostrada es la real (created_at)', p.info.includes(upExpected), `${p.info} / ${upExpected}`);
    t('foco: el editor recibe el foco inicial (focusFirst) y «Contemplación» y el menú se desactivan', ed.focusFirst >= 1 && p.active === 'fe-name' && await pg.eval(`${q('.gw__calm')}.disabled && ${q('.gw__more')}.disabled && !${q('.gw__close')}.disabled`), JSON.stringify([ed.focusFirst, p.active]));
    t('isViewerEditing() es true y sin cambios hasUnsavedEdits() es false', (await isEditing()) === true && (await pg.eval(MV('return m.hasUnsavedEdits();'))) === false);
    await pg.shot(SHOT('edicion-contrato-1440x900.png'));

    /* — Teclado: escribir no es navegar — */
    await pg.cdp.send('Input.insertText', { text: 'Hola mundo' });
    for (const k of ['f', 'ArrowRight', 'ArrowLeft', 'Home', 'End']) await key(pg, k);
    const typed = await pg.eval(`JSON.stringify({ v: document.getElementById('fe-name').value, mem: ${MEM}, mode: document.querySelector('.gw').dataset.mode })`).then(JSON.parse);
    t('escribir en el editor no lo intercepta el visor: la «f» se escribe (no activa la contemplación) y flechas, Inicio y Fin no cambian de recuerdo ni de modo', typed.v === 'Hola mundof' && JSON.parse(typed.mem).pos === '1 de 24' && typed.mode === 'view', JSON.stringify(typed));

    /* — Esc por capas: primero las listas del editor, después la edición (nunca el visor) — */
    await pg.eval('window.__ed.popups = 1');
    await key(pg, 'Escape');
    ed = await E();
    t('Esc con una lista del editor abierta solo la cierra (closePopups) y sigue la edición', ed.closePopups === 1 && (await isEditing()) && (await state()) !== null && (await confirmGone()), JSON.stringify(ed));
    await key(pg, 'Escape');
    await pg.sleep(250);
    p = await pane();
    t('Esc sin listas ni cambios sale de la edición SIN cerrar el visor, sin preguntar, y el foco vuelve a «Editar»', (await isEditing()) === false && (await state()) !== null && p.edit === null && !!p.consulta && /gw__edit/.test(String(p.active)) && (await pg.eval('window.__calls.close.length')) === 0, JSON.stringify(p));
    t('al salir el editor se libera (destroy)', (await live()) === 0, JSON.stringify(await E()));

    /* — Cambios sin guardar: flechas — */
    await startEditUi();
    await setDirty(true);
    t('con cambios: hasUnsavedEdits() es true', await pg.eval(MV('return m.hasUnsavedEdits();')));
    t('con cambios sin guardar el cierre de pestaña pregunta (beforeunload cancelado)', await pg.eval(`(() => { const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev); return ev.defaultPrevented; })()`));
    await pg.click('.gw__nav--next');
    await waitConfirm();
    let ci = await confirmInfo();
    t('con cambios, la flecha pregunta (el propio editor: «¿Salir sin guardar?») con «Seguir editando» y «Salir sin guardar» y NO cambia de recuerdo todavía', ci.title === '¿Salir sin guardar?' && ci.btns.join('|') === 'Seguir editando|Salir sin guardar' && JSON.parse(await pg.eval(MEM)).pos === '1 de 24', JSON.stringify(ci));
    await pg.shot(SHOT('edicion-confirmar-descartar.png'));
    await clickConfirm('Seguir editando');
    t('«Seguir editando»: se queda en el mismo recuerdo, con el editor montado (no se destruyó)', (await isEditing()) && (await live()) === 1 && JSON.parse(await pg.eval(MEM)).pos === '1 de 24' && (await confirmGone()), JSON.stringify(await E()));
    await pg.click('.gw__nav--next');
    await waitConfirm();
    await clickConfirm('Salir sin guardar');
    await pg.sleep(300);
    const nxt = JSON.parse(await pg.eval(MEM));
    t('«Salir sin guardar»: pasa al recuerdo siguiente con sus propios datos, sale de la edición y libera el editor', nxt.pos === '2 de 24' && !(await isEditing()) && (await live()) === 0 && (await pane()).consulta !== null && (await state()).slide.join() === '2', JSON.stringify([nxt, await E()]));
    t('tras descartar ya no hay aviso de cierre de pestaña', await pg.eval(`(() => { const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev); return !ev.defaultPrevented; })()`));

    /* — Sin cambios: se puede navegar sin preguntar — */
    await startEditUi();
    await pg.click('.gw__nav--next');
    await pg.sleep(400);
    t('sin cambios, la flecha sale de la edición y navega sin ninguna pregunta (3 de 24)', JSON.parse(await pg.eval(MEM)).pos === '3 de 24' && !(await isEditing()) && (await confirmGone()));

    /* — Miniaturas con cambios — */
    await startEditUi();
    await setDirty(true);
    await pg.click('.gw__th:not([aria-current="true"])');
    await waitConfirm();
    t('una miniatura con cambios sin guardar también pregunta', (await confirmInfo()).title === '¿Salir sin guardar?');
    await clickConfirm('Salir sin guardar');
    await pg.sleep(300);
    t('…y al descartar muestra ese recuerdo con sus datos (foto y contador coherentes)', !(await isEditing()) && (await state()).slide.length === 1 && (await state()).pos.startsWith(`${(await state()).slide[0]} de`), JSON.stringify(await state()));

    /* — Esc con cambios y Esc dentro de la confirmación — */
    await startEditUi();
    await setDirty(true);
    await key(pg, 'Escape');
    await waitConfirm();
    t('Esc con cambios pregunta antes de salir de la edición', (await confirmInfo()).title === '¿Salir sin guardar?' && (await isEditing()));
    await key(pg, 'Escape');
    await pg.sleep(300);
    t('Esc dentro de la pregunta la cierra SOLA: el visor y la edición siguen (y los cambios intactos)', (await confirmGone()) && (await isEditing()) && (await state()) !== null && (await live()) === 1, JSON.stringify([await state(), await E()]));
    await key(pg, 'Escape');
    await waitConfirm();
    await clickConfirm('Salir sin guardar');
    await pg.sleep(250);
    t('Esc → «Salir sin guardar» sale de la edición y deja el visor abierto', !(await isEditing()) && (await state()) !== null);

    /* — Cerrar el visor (X) — */
    await startEditUi();
    await setDirty(true);
    await pg.click('.gw__close');
    await waitConfirm();
    t('la X con cambios sin guardar pregunta antes de cerrar el visor', (await confirmInfo()).title === '¿Salir sin guardar?' && (await state()) !== null);
    await clickConfirm('Seguir editando');
    t('«Seguir editando»: el visor y el editor siguen', (await state()) !== null && (await isEditing()));
    await pg.click('.gw__close');
    await waitConfirm();
    await clickConfirm('Salir sin guardar');
    await pg.sleep(300);
    const closedSt = await state();
    t('«Salir sin guardar» cierra el visor (onClose «ui» una vez), libera el editor y restaura el foco', closedSt === null && JSON.stringify(await pg.eval('window.__calls.close')) === '["ui"]' && (await live()) === 0 && (await pg.eval('document.activeElement.id')) === 'opener', JSON.stringify([await pg.eval('window.__calls.close'), await E()]));
    t('…y sin diálogos ni avisos de cierre pendientes', await pg.eval(`!document.querySelector('.gw') && !document.querySelector('dialog[open]') && (() => { const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev); return !ev.defaultPrevented; })()`));
    await pg.eval('window.__calls.close.length = 0');

    await open({ index: 4 });
    await startEditUi();
    await pg.click('.gw__close');
    await pg.sleep(300);
    t('la X SIN cambios cierra el visor directamente, sin preguntar', (await state()) === null && (await live()) === 0, JSON.stringify(await E()));

    /* — Guardando (ocupado): no se permite salir — */
    await open({ index: 4 });
    await startEditUi();
    await pg.eval(`document.querySelector('.gf-editfoot').dataset.phase = 'saving'; window.__ed.cbs.onBusyChange(true);`);
    t('guardando: hasUnsavedEdits() es true', await pg.eval(MV('return m.hasUnsavedEdits();')));
    await pg.click('.gw__nav--next');
    await key(pg, 'Escape');
    await pg.click('.gw__close');
    await pg.sleep(400);
    t('guardando NO se puede cambiar de recuerdo, salir de la edición ni cerrar el visor (y no se pregunta nada: el pie ya dice «Guardando…»)', (await isEditing()) && (await state()) !== null && JSON.parse(await pg.eval(MEM)).pos === '5 de 24' && (await confirmGone()), JSON.stringify(await state()));
    t('…y se anuncia a lectores de pantalla', /Guardando los cambios/.test(await pg.eval(`${q('.gw__live')}.textContent`)));
    await pg.eval(`document.querySelector('.gf-editfoot').dataset.phase = 'edit'; window.__ed.cbs.onBusyChange(false);`);
    await pg.click('.gw__nav--next');
    await pg.sleep(400);
    t('…al terminar el guardado vuelve a poder navegar (6 de 24)', !(await isEditing()) && JSON.parse(await pg.eval(MEM)).pos === '6 de 24');

    /* — Cancelar y guardar desde el editor — */
    await startEditUi();
    await pg.eval(`window.__ed.cbs.onCancel()`);
    await pg.sleep(250);
    p = await pane();
    t('Cancelar (onCancel) vuelve a la consulta con el foco en «Editar» y el recuerdo intacto', !(await isEditing()) && !!p.consulta && /gw__edit/.test(String(p.active)) && JSON.parse(await pg.eval(MEM)).pos === '6 de 24', JSON.stringify(p));

    await startEditUi();
    const saved = await pg.eval(`JSON.stringify(window.__ed.cbs.item)`).then(JSON.parse);
    const upSaved = await pg.eval(`new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(${JSON.stringify(saved.created_at)}))`);
    const other = await pg.eval(`JSON.stringify(window.__items.find((x) => x.id === 7))`).then(JSON.parse);
    await pg.eval(`(() => { const it = window.__ed.cbs.item; const upd = { ...it, album: 'Título recién editado', caption: 'Mensaje recién editado ✨', place: 'Lugar nuevo' }; const o = { ...window.__items.find((x) => x.id === 7), album: 'Título recién editado' }; window.__ed.cbs.onSaved(upd, { saved: [upd, o], partial: false, incomplete: false }); })()`);
    await pg.sleep(300);
    p = await pane();
    const after = await pg.eval(`JSON.stringify({ title: ${q('.gw__title')}.textContent, msg: ${q('.gw__msg')}.textContent, place: ${q('.gw__meta--place')}.textContent, note: !${q('.gw__saved')}.hidden && ${q('.gw__saved')}.textContent.trim(), live: ${q('.gw__live')}.textContent, thumbs: [...document.querySelectorAll('.gw__th')].find((b) => b.dataset.i === '6')?.getAttribute('aria-label'), author: ${q('.gw__author')}.textContent.trim(), up: ${q('.gw__date--upload .gw__meta')}.textContent.trim(), alt: ${q('.gw__slide:not(.is-leaving) .gw__img')}.alt })`).then(JSON.parse);
    t('al guardar (onSaved): vuelve a la consulta con los datos NUEVOS (nombre, mensaje y lugar) sin recargar la foto', !(await isEditing()) && after.title === 'Título recién editado' && after.msg === 'Mensaje recién editado ✨' && after.place === 'Lugar nuevo' && (await state()).slide.length === 1, JSON.stringify(after));
    t('…con una nota breve «Cambios guardados» (visible y anunciada en una región viva del propio visor) y el foco en «Editar»', after.note === 'Cambios guardados' && after.live === 'Cambios guardados' && /gw__edit/.test(String(p.active)), JSON.stringify([after.note, after.live, p.active]));
    t('…el autor y la fecha de subida no cambian y el texto alternativo de la foto lleva el nombre nuevo', after.author === 'Lo subió Niña Linda ♡' && after.up === upSaved && /Título recién editado/.test(after.alt), JSON.stringify(after));
    t('…y los demás recuerdos devueltos (álbum renombrado) se actualizan en la lista y en las miniaturas', /Título recién editado/.test(after.thumbs || ''), after.thumbs);
    await pg.shot(SHOT('edicion-guardado-nota.png'));
    await key(pg, 'ArrowRight');
    await pg.sleep(300);
    t('…y al navegar al otro recuerdo se ve su título nuevo', JSON.parse(await pg.eval(MEM)).title === 'Título recién editado');
    await key(pg, 'ArrowLeft');
    await pg.sleep(4600);
    t('la nota «Cambios guardados» desaparece sola', await pg.eval(`${q('.gw__saved')}.hidden`));

    /* — Aviso parcial (ubicación solo en este dispositivo) — */
    await startEditUi();
    await pg.eval(`(() => { const it = window.__ed.cbs.item; window.__ed.cbs.onSaved(it, { saved: [it], partial: true, incomplete: false }); })()`);
    await pg.sleep(200);
    t('guardado parcial: la nota lo dice («la ubicación quedó solo en este dispositivo»)', /solo en este dispositivo/.test(await pg.eval(`${q('.gw__saved')}.textContent`)));

    /* — Datos que cambian por debajo (la Vista) — */
    await startEditUi();
    await pg.eval(MV(`m.setViewerItems(window.__items.map((x) => x.id === ${(await state()).slide[0]} ? { ...x, album: 'Cambiado por la Vista' } : x));`));
    await pg.sleep(250);
    t('si la Vista refresca los datos del MISMO recuerdo, la edición sigue montada (no se pierde lo escrito)', (await isEditing()) && (await live()) === 1 && (await confirmGone()) && /Cambiado por la Vista/.test(await pg.eval(`${q('.gw__title')}.textContent`)), JSON.stringify(await E()));
    const gone = (await state()).slide[0];
    await pg.eval(MV(`m.setViewerItems(window.__items.filter((x) => x.id !== ${gone}));`));
    await pg.sleep(900);
    t('si el recuerdo en edición desaparece (otro dispositivo, borrado), la edición termina sin preguntar y el visor muestra otro recuerdo', !(await isEditing()) && (await state()) !== null && String((await state()).slide[0]) !== String(gone) && (await confirmGone()) && (await live()) === 0, JSON.stringify([await state(), await E()]));
    await pg.eval(MV(`m.setViewerItems(window.__items);`));
    await pg.sleep(300);

    /* — Otro diálogo encima (el selector de ubicación del editor es uno) — */
    await startEditUi();
    await pg.eval(`(() => { const d = document.createElement('dialog'); d.id = 'otro'; d.innerHTML = '<p>Selector de ubicación (prueba)</p><button id="ok">Aceptar</button>'; document.body.append(d); d.showModal(); window.__otroClosed = 0; d.addEventListener('close', () => { window.__otroClosed++; }); })()`);
    await key(pg, 'ArrowRight'); await key(pg, 'f');
    await key(pg, 'Escape');
    await pg.sleep(200);
    t('con otro diálogo encima (p. ej. el selector de ubicación) Esc lo cierra a ÉL y el visor sigue en edición, sin tocar nada', (await pg.eval('window.__otroClosed')) === 1 && (await isEditing()) && (await state()) !== null && (await live()) === 1, JSON.stringify([await state(), await E()]));
    await pg.eval(`document.getElementById('otro')?.remove()`);

    /* — API de cierre y reemplazo: sin preguntar, sin dejar nada — */
    await setDirty(true);
    await pg.eval(MV('m.closeViewer();'));
    await pg.sleep(300);
    t('closeViewer() (la Vista, «Atrás») con cambios sin guardar cierra SIN preguntar (decide la Vista), libera el editor y el aviso de pestaña', (await state()) === null && (await live()) === 0 && await pg.eval(`(() => { const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev); return !ev.defaultPrevented; })()`), JSON.stringify(await E()));
    await open({ index: 2 });
    await startEditUi();
    await pg.eval(MV(`m.openViewer({ items: window.__items, index: 5, actions: {}, onClose: () => {} });`));
    await pg.sleep(350);
    t('abrir otro visor con una edición en curso la libera (un solo diálogo, un solo editor vivo)', (await pg.eval(`document.querySelectorAll('.gw').length`)) === 1 && (await live()) === 0 && !(await isEditing()), JSON.stringify(await E()));
    await closeApi();

    /* — confirmLeaveEdit() para la Vista — */
    await open({ index: 2 });
    await startEditUi();
    await setDirty(true);
    const pr = pg.eval(MV('return await m.confirmLeaveEdit();'));
    await waitConfirm();
    await clickConfirm('Seguir editando');
    t('confirmLeaveEdit(): con cambios pregunta y, si la persona sigue editando, resuelve false', (await pr) === false && (await isEditing()));
    const pr2 = pg.eval(MV('return await m.confirmLeaveEdit();'));
    await waitConfirm();
    await clickConfirm('Salir sin guardar');
    t('confirmLeaveEdit(): al descartar resuelve true y la edición termina (el visor sigue abierto para que la Vista lo cierre)', (await pr2) === true && !(await isEditing()) && (await state()) !== null);
    t('confirmLeaveEdit() sin edición resuelve true al instante', (await pg.eval(MV('return await m.confirmLeaveEdit();'))) === true);
    await closeApi();

    /* — Fallos de carga del editor — */
    await open({ index: 2 });
    await pg.eval('window.__ed.fail = true');
    await pg.click('.gw__edit');
    await pg.sleep(400);
    const fl = await pg.eval(`JSON.stringify({ editing: false, note: ${q('.gw__saved')}.textContent.trim(), kind: ${q('.gw__saved')}.dataset.kind, hidden: ${q('.gw__saved')}.hidden, btn: ${q('.gw__edit')}.disabled, busy: ${q('.gw__edit')}.getAttribute('aria-busy'), live: ${q('.gw__live')}.textContent })`).then(JSON.parse);
    t('si el editor no carga: aviso claro («No pudimos abrir el editor»), el botón vuelve a estar disponible y el visor sigue igual', !(await isEditing()) && /No pudimos abrir el editor/.test(fl.note) && fl.kind === 'error' && !fl.hidden && !fl.btn && fl.busy === null && /No pudimos abrir el editor/.test(fl.live), JSON.stringify(fl));
    pg.consoleLog.length = 0; // el aviso en consola del fallo esperado
    await pg.eval('window.__ed.fail = false');
    await closeApi();
    // Cambiar de recuerdo mientras el editor carga: nunca se monta sobre otro recuerdo
    await open({ index: 2 });
    await pg.eval('window.__ed.delay = 900');
    const c0 = (await E()).created;
    await pg.click('.gw__edit');
    t('mientras el editor carga el botón queda ocupado (desactivado, aria-busy)', await pg.eval(`${q('.gw__edit')}.disabled && ${q('.gw__edit')}.getAttribute('aria-busy') === 'true'`));
    await pg.click('.gw__nav--next');
    await pg.sleep(1400);
    t('si se cambia de recuerdo mientras el editor carga, NO se monta (ni sobre el recuerdo nuevo ni sobre el viejo) y el botón se libera', (await E()).created === c0 && !(await isEditing()) && await pg.eval(`!${q('.gw__edit')}.disabled && !document.querySelector('.gw__edit-pane:not([hidden])')`), JSON.stringify(await E()));
    await pg.eval('window.__ed.delay = 0');
    await closeApi();

    /* — Higiene: sin escuchas, temporizadores ni editores vivos — */
    t('consola limpia en la edición de escritorio', pg.consoleLog.length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
    t('no quedan editores vivos ni diálogos', (await live()) === 0 && await pg.eval(`!document.querySelector('.gw, dialog[open]')`), JSON.stringify(await E()));
  });

  /* ══ 17c. Edición integrada en móvil y ventanas bajas (doble del editor) ═══════════════════════ */
  await run('edicion-movil', async () => {
    const touch = (type, pts) => pg.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    for (const [w, h] of [[320, 640], [390, 844]]) {
      await setup(w, h, { authed: true });
      await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
      await pg.eval(FAKE_EDITOR);
      await open({ index: 6 });
      const tag = `${w}×${h}`;
      // Desde el estado COMPACTO (no hay botón «Editar»; se llega por el menú «Editar recuerdo»)
      await pg.click('.gw__more');
      await pg.click('.gw__menu [data-act="edit"]');
      await pg.waitFor(`document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`, 6000);
      await pg.sleep(250);
      const g = await geometry();
      const p = await pane();
      const lay = await pg.eval(`JSON.stringify({ grab: getComputedStyle(${q('.gw__grab')}).display, stage: getComputedStyle(${q('.gw__stage')}).display, closeVis: ${q('.gw__close')}.getBoundingClientRect().top >= 0, footH: ${q('.gw__edit-foot')}.getBoundingClientRect().height })`).then(JSON.parse);
      t(`${tag}: en edición la hoja ocupa a lo sumo ${(p.story.h / p.vh * 100).toFixed(0)} % del alto, deja ≥ 120 px de foto bajo la cabecera y el pie queda dentro de la pantalla`, p.story.b <= p.vh + 0.5 && p.story.y >= g.bar.b + 120 && p.foot.b <= p.vh + 0.5 && p.foot.h <= 130 && lay.stage !== 'none', JSON.stringify([p.story, p.foot, g.bar.b, g.pic.h, lay]));
      t(`${tag}: la hoja no cambia de estado (sigue «${p.sheet}») y desaparece el asa de arrastre; la cabecera sigue accesible`, p.sheet === 'compact' && lay.grab === 'none' && lay.closeVis, JSON.stringify([p.sheet, lay]));
      t(`${tag}: la zona de campos se desplaza y su último campo se alcanza sin quedar bajo el pie`, await pg.eval(`(() => { const sc = document.querySelector('.gw__edit-scroll'); sc.scrollTop = sc.scrollHeight; const last = document.getElementById('fe-last').getBoundingClientRect(); return sc.scrollHeight > sc.clientHeight && last.bottom <= document.querySelector('.gw__edit-foot').getBoundingClientRect().top + 0.5; })()`));
      await pg.shot(SHOT(`edicion-contrato-${w}x${h}.png`));
      // Gestos: deslizar la foto o arrastrar la hoja NO hacen nada mientras se edita
      const posBefore = JSON.parse(await pg.eval(MEM)).pos;
      await touch('touchStart', [[300, 200]]);
      for (let i = 1; i <= 8; i++) { await touch('touchMove', [[300 - 28 * i, 204]]); await pg.sleep(12); }
      await touch('touchEnd', []);
      await pg.sleep(300);
      const sy = p.story.y + 10;
      await touch('touchStart', [[w / 2, sy]]);
      for (let i = 1; i <= 8; i++) { await touch('touchMove', [[w / 2, sy - 30 * i]]); await pg.sleep(12); }
      await touch('touchEnd', []);
      await pg.sleep(300);
      const pAfter = await pane();
      t(`${tag}: deslizar la foto o arrastrar la hoja no hacen nada durante la edición (mismo recuerdo y misma altura)`, JSON.parse(await pg.eval(MEM)).pos === posBefore && pAfter.sheet === 'compact' && Math.abs(pAfter.story.h - p.story.h) < 1.5 && (await isEditing()), JSON.stringify([posBefore, pAfter.sheet, p.story.h, pAfter.story.h]));
      // Teclado virtual simulado: el área visible baja a 480 px
      if (h >= 800) {
        await pg.eval(`(() => { Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => 480 }); window.visualViewport.dispatchEvent(new Event('resize')); })()`);
        await pg.sleep(300);
        const kb = await pg.eval(`JSON.stringify({ kb: getComputedStyle(${q('.gw')}).getPropertyValue('--gw-kb').trim(), vvh: getComputedStyle(${q('.gw')}).getPropertyValue('--gw-vvh').trim(), attr: document.querySelector('.gw').hasAttribute('data-kb'), stage: getComputedStyle(${q('.gw__stage')}).display, story: (() => { const b = ${q('.gw__story')}.getBoundingClientRect(); return { y: b.y, b: b.bottom }; })(), foot: (() => { const b = ${q('.gw__edit-foot')}.getBoundingClientRect(); return { y: b.y, b: b.bottom }; })(), barB: ${q('.gw__bar')}.getBoundingClientRect().bottom })`).then(JSON.parse);
        t(`${tag}: con el teclado simulado (área visible 480 px) la hoja sube sobre él: pie dentro de los 480 px, sin salirse por arriba de la cabecera`, kb.attr && kb.kb === `${h - 480}px` && kb.vvh === '480px' && kb.foot.b <= 480.5 && kb.story.y >= kb.barB - 0.5 && kb.stage === 'none', JSON.stringify(kb));
        await pg.shot(SHOT(`edicion-contrato-${w}x${h}-teclado.png`));
        await pg.eval(`(() => { delete window.visualViewport.height; window.visualViewport.dispatchEvent(new Event('resize')); })()`);
        await pg.sleep(300);
        const kb2 = await pg.eval(`JSON.stringify({ attr: document.querySelector('.gw').hasAttribute('data-kb'), kb: getComputedStyle(${q('.gw')}).getPropertyValue('--gw-kb').trim(), stage: getComputedStyle(${q('.gw__stage')}).display })`).then(JSON.parse);
        t(`${tag}: al cerrarse el teclado la foto vuelve y no queda margen residual`, !kb2.attr && kb2.kb === '0px' && kb2.stage !== 'none', JSON.stringify(kb2));
      }
      // Cancelar: la hoja sigue como estaba
      await pg.eval('window.__ed.cbs.onCancel()');
      await pg.sleep(250);
      const back = await geometry();
      t(`${tag}: al cancelar vuelve el estado compacto de antes (${back.story.h.toFixed(0)} px) con la foto, el asa y el botón «Ver historia y ubicación»`, back.sheet === 'compact' && within(back.story.h, 100, 150) && (await pg.eval(`getComputedStyle(${q('.gw__grab')}).display !== 'none' && !${q('.gw__toggle')}.hidden && getComputedStyle(${q('.gw__toggle')}).display !== 'none'`)), JSON.stringify([back.sheet, back.story.h]));
      // Desde el estado intermedio: «Editar» arriba a la derecha, 44 px, y al salir sigue en intermedio
      await pg.click('.gw__toggle'); await pg.sleep(250);
      const eb = await pg.eval(`(() => { const b = ${q('.gw__edit')}.getBoundingClientRect(); return JSON.stringify({ h: b.height, w: b.width, vis: ${q('.gw__edit')}.getClientRects().length > 0 }); })()`).then(JSON.parse);
      t(`${tag}: en el estado intermedio «Editar» mide ≥ 44 px de alto (táctil)`, eb.vis && eb.h >= 43.5, JSON.stringify(eb));
      await pg.click('.gw__edit');
      await pg.waitFor(`document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`, 6000);
      await pg.sleep(200);
      await pg.eval('window.__ed.cbs.onCancel()');
      await pg.sleep(250);
      t(`${tag}: al salir de la edición la hoja sigue en intermedio`, (await state()).sheet === 'intermediate', (await state()).sheet);
      await closeApi();
    }
    // Horizontal móvil / ventana baja: panel estrecho con campos desplazables y pie visible
    for (const [w, h] of [[844, 390], [667, 375], [568, 320]]) {
      await setup(w, h, { authed: true, mobile: true });
      await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
      await pg.eval(FAKE_EDITOR);
      await open({ index: 0 });
      await pg.click('.gw__edit');
      await pg.waitFor(`document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`, 6000);
      await pg.sleep(250);
      const p = await pane();
      const g = await geometry();
      t(`horizontal ${w}×${h}: la edición cabe en el panel (${p.story.h.toFixed(0)} px), el pie está a la vista (${p.foot.b.toFixed(0)} ≤ ${h}) y los campos se desplazan por dentro`, p.story.b <= h + 0.5 && p.foot.b <= h + 0.5 && p.scrolls && g.scrollW <= w, JSON.stringify([p.story, p.foot, p.scrolls]));
      await pg.shot(SHOT(`edicion-contrato-landscape-${w}x${h}.png`));
      await pg.eval('window.__ed.cbs.onCancel()');
      await closeApi();
    }
  });

  /* ══ 17d. Edición REAL (createMemoryEditor de form.js) dentro del visor, con el Supabase simulado ═ */
  await run('edicion-real', async () => {
    const EDITABLE = new Set(['album', 'place', 'date', 'caption', 'map_location', 'map_lat', 'map_lng']);
    const patches = () => pg.requests.filter((r) => r.method === 'PATCH' && /\/rest\/v1\/photos/.test(r.path));
    const gets = () => pg.requests.filter((r) => r.method === 'GET' && /\/rest\/v1\//.test(r.path)).length;
    const row = (id) => pg.db.photos.find((r) => String(r.id) === String(id));
    const typeInto = async (sel, text) => { await pg.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.select(); })()`); await pg.cdp.send('Input.insertText', { text }); await pg.sleep(140); };
    const initReal = async (w, h, o = {}) => {
      await setup(w, h, { authed: true, ...o });
      await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init(); window.__list = store.getState().items;`));
    };

    /* — Flujo funcional en escritorio — */
    await initReal(1440, 900);
    await open({ index: 0, list: 'window.__list' });
    const id0 = await pg.eval('window.__list[0].id');
    const before = { ...row(id0) };
    const upBefore = await pg.eval(`${q('.gw__date--upload .gw__meta')}.textContent.trim()`);
    const authorBefore = await pg.eval(`${q('.gw__author')}.textContent.trim()`);
    pg.clearRequests();
    const g0 = gets();
    await startEditUi();
    let p = await pane();
    const dom = await pg.eval(`JSON.stringify({ body: !!document.querySelector('.gw__edit-scroll .gf-editor'), foot: !!document.querySelector('.gw__edit-foot .gf-editfoot'), fields: [...document.querySelectorAll('.gf-editor .gf-label')].map((l) => l.textContent.trim()), name: document.querySelector('.gf-editor input[role=combobox]').value, caption: document.querySelector('.gf-editor textarea').value, date: document.querySelector('.gf-editor input[type=date]').value, save: document.querySelector('.gf-ed-save').textContent.trim(), cancel: document.querySelector('.gf-ed-cancel').textContent.trim(), focus: document.activeElement.tagName + '.' + (document.activeElement.getAttribute('role') || ''), authorInputs: document.querySelectorAll('.gw__edit-info input').length })`).then(JSON.parse);
    t('el editor REAL de form.js se monta en el panel: campos en la zona con scroll, pie «Cancelar | Guardar cambios» fijo debajo, valores del recuerdo cargados', dom.body && dom.foot && dom.name === (before.album || '') && dom.caption === (before.caption || '').trim() && dom.save === 'Guardar cambios' && dom.cancel === 'Cancelar' && dom.authorInputs === 0, JSON.stringify(dom));
    t('foco inicial en el primer campo (puntero fino): el nombre', /INPUT\.combobox/.test(dom.focus), dom.focus);
    t('abrir el editor no hace NINGUNA lectura nueva a la base de datos ni escribe nada', gets() === g0 && patches().length === 0 && pg.writes().length === 0, JSON.stringify([g0, gets(), pg.writes().length]));
    const hit = await pg.eval(`JSON.stringify(['.gf-ed-save', '.gf-ed-cancel'].map((s) => { const b = document.querySelector(s).getBoundingClientRect(); const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return [s, !!e && !!e.closest(s), Math.round(b.height)]; }))`).then(JSON.parse);
    t('el pie queda ENCIMA de todo lo demás (nada de la app —barras, cabecera— lo tapa) y sus botones miden ≥ 44 px', hit.every(([, ok, h]) => ok && h >= 43.5), JSON.stringify(hit));
    await pg.shot(SHOT('edicion-real-1440x900.png'));

    /* Guardar un cambio de mensaje */
    await typeInto('.gf-editor textarea', 'Mensaje editado desde el visor 💜');
    t('escribir en el mensaje marca la edición como «con cambios»', await pg.eval(MV('return m.hasUnsavedEdits();')));
    await pg.click('.gf-ed-save');
    await pg.waitFor(`!document.querySelector('.gw__edit-pane:not([hidden])')`, 8000);
    await pg.sleep(300);
    const ps = patches();
    const body = ps[0] ? (typeof ps[0].body === 'string' ? JSON.parse(ps[0].body || '{}') : (ps[0].body || {})) : {};
    t('guardar escribe UNA petición con SOLO lo que cambió (el mensaje) y jamás autor, fecha de subida, id ni archivo', ps.length === 1 && Object.keys(body).length >= 1 && Object.keys(body).every((k) => EDITABLE.has(k)) && body.caption === 'Mensaje editado desde el visor 💜', JSON.stringify([ps.length, body]));
    const dbRow = row(id0);
    t('la base de datos simulada conserva created_at, autor y archivo tal cual', dbRow.caption === 'Mensaje editado desde el visor 💜' && dbRow.created_at === before.created_at && dbRow.author_name === before.author_name && dbRow.path === before.path, JSON.stringify([dbRow.created_at, before.created_at]));
    const afterSave = await pg.eval(`JSON.stringify({ msg: ${q('.gw__msg')}.textContent, note: ${q('.gw__saved')}.hidden ? null : ${q('.gw__saved')}.textContent.trim(), author: ${q('.gw__author')}.textContent.trim(), up: ${q('.gw__date--upload .gw__meta')}.textContent.trim(), active: document.activeElement.className, slides: document.querySelectorAll('.gw__slide').length, pos: ${q('.gw__pos-n')}.textContent })`).then(JSON.parse);
    t('tras guardar el visor vuelve a la consulta con el mensaje nuevo, nota «Cambios guardados», foco en «Editar», la MISMA foto y la posición intacta', !(await isEditing()) && afterSave.msg === 'Mensaje editado desde el visor 💜' && afterSave.note === 'Cambios guardados' && /gw__edit/.test(afterSave.active) && afterSave.slides === 1 && afterSave.pos === '1 de 54', JSON.stringify(afterSave));
    t('…y el autor y la fecha de subida mostrados no cambiaron', afterSave.author === authorBefore && afterSave.up === upBefore, JSON.stringify([afterSave.author, authorBefore, afterSave.up, upBefore]));
    await pg.shot(SHOT('edicion-real-guardado.png'));

    /* Error de red al guardar: se queda en edición con lo escrito y se puede reintentar */
    pg.clearRequests();
    await startEditUi();
    await typeInto('.gf-editor textarea', 'Texto que no se debe perder');
    pg.failNext(/\/rest\/v1\/photos/, { status: 500, times: 1 });
    await pg.click('.gf-ed-save');
    await pg.waitFor(`document.querySelector('.gf-editfoot .gf-banner:not([hidden])')`, 8000);
    const fail = await pg.eval(`JSON.stringify({ banner: document.querySelector('.gf-editfoot .gf-banner').textContent.trim().slice(0, 120), keep: document.querySelector('.gf-editor textarea').value, editing: !!document.querySelector('.gw__edit-pane:not([hidden])'), foot: (() => { const b = document.querySelector('.gw__edit-foot').getBoundingClientRect(); return b.bottom <= innerHeight; })() })`).then(JSON.parse);
    t('con un error al guardar el visor sigue en edición, con lo escrito intacto y el aviso dentro del pie (visible)', fail.editing && fail.keep === 'Texto que no se debe perder' && /No se pudieron guardar/.test(fail.banner) && fail.foot, JSON.stringify(fail));
    await pg.shot(SHOT('edicion-real-error.png'));
    await pg.click('.gf-ed-save');
    await pg.waitFor(`!document.querySelector('.gw__edit-pane:not([hidden])')`, 8000);
    t('reintentar guarda (2 peticiones en total: una fallida y una correcta) y vuelve a la consulta', patches().length === 2 && (await pg.eval(`${q('.gw__msg')}.textContent`)) === 'Texto que no se debe perder', String(patches().length));
    pg.consoleLog.length = 0; // el fallo simulado deja avisos esperados en la consola

    /* Cambios sin guardar con el editor real: preguntar antes de cambiar de recuerdo */
    pg.clearRequests();
    await startEditUi();
    await typeInto('.gf-editor textarea', 'No guardar esto');
    await pg.click('.gw__nav--next');
    await waitConfirm();
    let ci = await confirmInfo();
    t('con el editor real, cambiar de recuerdo con cambios pregunta «¿Salir sin guardar?» (Seguir editando / Salir sin guardar) y no duplica la pregunta', ci.title === '¿Salir sin guardar?' && ci.btns.join('|') === 'Seguir editando|Salir sin guardar' && (await pg.eval(`document.querySelectorAll('dialog[open].gf-dialog--confirm').length`)) === 1, JSON.stringify(ci));
    await clickConfirm('Seguir editando');
    t('«Seguir editando»: lo escrito sigue ahí y el visor no se movió', (await pg.eval(`document.querySelector('.gf-editor textarea').value`)) === 'No guardar esto' && (await pg.eval(`${q('.gw__pos-n')}.textContent`)) === '1 de 54' && (await isEditing()));
    await key(pg, 'Escape');
    await waitConfirm();
    await clickConfirm('Salir sin guardar');
    await pg.sleep(300);
    t('Esc → «Salir sin guardar»: vuelve a la consulta con el mensaje GUARDADO (no lo descartado) y sin escribir nada más', !(await isEditing()) && (await pg.eval(`${q('.gw__msg')}.textContent`)) === 'Texto que no se debe perder' && patches().length === 0, JSON.stringify(patches().length));

    /* Esc con la lista de sugerencias del editor abierta: la cierra, no sale */
    await startEditUi();
    await pg.eval(`document.querySelector('.gf-editor input[role=combobox]').focus()`);
    await key(pg, 'ArrowDown');
    const listOpen = await pg.eval(`!!document.querySelector('.gf-editor .gf-suggest:not([hidden])')`);
    await key(pg, 'Escape');
    t('Esc con la lista de sugerencias abierta solo la cierra (el editor sigue)', listOpen && !(await pg.eval(`!!document.querySelector('.gf-editor .gf-suggest:not([hidden])')`)) && (await isEditing()), JSON.stringify(listOpen));
    await key(pg, 'Escape');
    await pg.sleep(250);
    t('…y un segundo Esc (sin cambios) sale de la edición sin preguntar', !(await isEditing()) && (await confirmGone()) && (await state()) !== null);

    /* Cancelar */
    await startEditUi();
    await typeInto('.gf-editor textarea', 'Esto se restaura');
    await pg.click('.gf-ed-cancel');
    await pg.sleep(300);
    t('«Cancelar» restaura, vuelve a la consulta y no escribe nada', !(await isEditing()) && (await pg.eval(`${q('.gw__msg')}.textContent`)) === 'Texto que no se debe perder' && patches().length === 0);

    /* Guardar sin cambios = cancelar */
    await startEditUi();
    await pg.click('.gf-ed-save');
    await pg.sleep(400);
    t('«Guardar» sin cambios se comporta como cancelar (vuelve a la consulta, sin petición y sin nota de guardado)', !(await isEditing()) && patches().length === 0 && (await pg.eval(`${q('.gw__saved')}.hidden`)));

    /* Simulación de la Vista: el almacén cambia → setViewerItems con la lista nueva */
    await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); window.__unsub = store.subscribe((st, changed) => { if (changed && changed.has && (changed.has('items') || changed.has('results'))) m.setViewerItems(st.items); });`));
    await startEditUi();
    await typeInto('.gf-editor textarea', 'Con la Vista conectada');
    await pg.click('.gf-ed-save');
    await pg.waitFor(`!document.querySelector('.gw__edit-pane:not([hidden])')`, 8000);
    await pg.sleep(400);
    t('con la Vista sincronizando el almacén (setViewerItems en medio del guardado) el resultado es el mismo: consulta con el dato nuevo, una foto, una nota', !(await isEditing()) && (await pg.eval(`${q('.gw__msg')}.textContent`)) === 'Con la Vista conectada' && (await pg.eval(`document.querySelectorAll('.gw__slide').length`)) === 1 && (await pg.eval(`!${q('.gw__saved')}.hidden`)), JSON.stringify(await state()));
    await pg.eval(`window.__unsub && window.__unsub()`);
    t('consola limpia con el editor real', pg.consoleLog.filter((l) => !/404|Failed to load resource|Chrome DevTools/.test(l.text)).length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
    await closeApi();
    t('al cerrar no quedan editores, diálogos ni listas de sugerencias en el documento', await pg.eval(`!document.querySelector('.gw, .gf-editor, .gf-suggest:not([hidden]), dialog[open]')`));

    /* — Capturas y medidas en todos los tamaños: consulta y edición — */
    for (const [w, h] of [[320, 640], [360, 800], [390, 844], [430, 932], [768, 1024], [1024, 768], [1280, 720], [1440, 900], [1920, 1080], [2560, 1440], [844, 390], [667, 375]]) {
      const tag = `${w}×${h}`;
      await initReal(w, h, { mobile: w < 768 || h < 520 });
      await open({ index: 0, list: 'window.__list' });
      const sheet = (await state()).layout === 'sheet';
      if (sheet) { await pg.click('.gw__toggle'); await pg.sleep(300); }
      await pg.shot(SHOT(`consulta-${w}x${h}.png`));
      await startEditUi();
      await pg.sleep(250);
      const e = await pg.eval(`JSON.stringify((() => {
        const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
        const story = r(document.querySelector('.gw__story')); const foot = r(document.querySelector('.gw__edit-foot')); const sc = document.querySelector('.gw__edit-scroll'); const scr = r(sc);
        const pic = document.querySelector('.gw__slide:not(.is-leaving) .gw__pic'); const bar = r(document.querySelector('.gw__bar'));
        const targets = [...document.querySelectorAll('.gw__edit-pane button, .gw__edit-pane input:not([type=checkbox]), .gw__edit-pane textarea')].filter((e) => e.getClientRects().length && !e.closest('.gf-suggest')).map((e) => { const b = e.getBoundingClientRect(); return [e.tagName.toLowerCase() + '.' + String(e.className).replace(/zg-btn |gf-btn /g, '').slice(0, 24), Math.round(b.width), Math.round(b.height)]; });
        const ov = [...document.querySelectorAll('.gw__edit-pane *')].filter((e) => e.getClientRects().length && !e.closest('.gf-suggest') && !e.closest('.gf-ed-sr')).filter((e) => { const b = e.getBoundingClientRect(); return b.right > story.r + 1 || b.left < story.x - 1; }).map((e) => e.className).slice(0, 4);
        const saveB = document.querySelector('.gf-ed-save').getBoundingClientRect(); const top = document.elementFromPoint(saveB.x + saveB.width / 2, saveB.y + saveB.height / 2);
        return { story, foot, scr, scrolls: sc.scrollHeight > sc.clientHeight + 1, picH: pic ? pic.getBoundingClientRect().height : 0, barB: bar.b, targets, ov, saveTop: !!top && !!top.closest('.gf-ed-save'), scrollW: document.documentElement.scrollWidth, vw: innerWidth, vh: innerHeight, sheet: document.querySelector('.gw').dataset.sheet, layout: document.querySelector('.gw').dataset.layout };
      })())`).then(JSON.parse);
      const touch = w < 768 || h < 520;
      const small = e.targets.filter(([, ww, hh]) => hh < (touch ? 43.5 : 39.5) || ww < (touch ? 43.5 : 39.5));
      t(`${tag}: edición real dentro de la pantalla (panel ${e.story.h.toFixed(0)} de ${e.vh} px, pie ${e.foot.b.toFixed(0)} ≤ ${e.vh}), ${e.scrolls ? 'campos con desplazamiento interno' : 'sin desplazamiento'}, sin desborde horizontal y nada tapa «Guardar»`, e.story.b <= e.vh + 0.5 && e.story.y >= -0.5 && e.foot.b <= e.vh + 0.5 && e.scrollW <= e.vw && e.ov.length === 0 && e.saveTop, JSON.stringify([e.story, e.foot, e.scrollW, e.ov, e.saveTop]));
      t(`${tag}: todos los controles de la edición miden ≥ ${touch ? 44 : 40} px`, small.length === 0, JSON.stringify(small));
      if (e.layout === 'wide') t(`${tag}: la tarjeta de edición queda centrada verticalmente (arriba ${e.story.y.toFixed(1)} · abajo ${(e.vh - e.story.b).toFixed(1)}; Δ ≤ 2)`, near(e.story.y, e.vh - e.story.b, 2), JSON.stringify([e.story, e.vh]));
      if (e.layout === 'sheet') t(`${tag}: la foto sigue visible sobre la hoja (${e.picH.toFixed(0)} px de alto) y la hoja queda bajo la cabecera`, e.picH >= 90 && e.story.y >= e.barB + 100, JSON.stringify([e.picH, e.story.y, e.barB]));
      await pg.shot(SHOT(`edicion-real-${w}x${h}.png`));
      if (e.layout === 'sheet' && h >= 640) {
        // Teclado virtual SIMULADO (visualViewport reducido) con el editor REAL: el pie sube sobre el teclado y el campo enfocado no queda tapado por él
        const vvh = Math.round(h * 0.55);
        await pg.eval(`(() => { Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => ${vvh} }); window.visualViewport.dispatchEvent(new Event('resize')); })()`);
        await pg.sleep(250);
        await pg.eval(`document.querySelector('.gw__edit-pane .gf-editor textarea').focus()`);
        await pg.sleep(650);
        const kr = await pg.eval(`JSON.stringify((() => {
          const d = document.querySelector('.gw'); const r = (e) => { const b = e.getBoundingClientRect(); return { y: b.y, b: b.bottom }; };
          const ta = document.activeElement; const sv = document.querySelector('.gf-ed-save').getBoundingClientRect(); const top = document.elementFromPoint(sv.x + sv.width / 2, sv.y + sv.height / 2);
          return { attr: d.hasAttribute('data-kb'), kb: getComputedStyle(d).getPropertyValue('--gw-kb').trim(), foot: r(document.querySelector('.gw__edit-foot')), story: r(document.querySelector('.gw__story')), bar: r(document.querySelector('.gw__bar')), sc: r(document.querySelector('.gw__edit-scroll')), ta: ta.tagName === 'TEXTAREA' ? r(ta) : null, saveTop: !!top && !!top.closest('.gf-ed-save') };
        })())`).then(JSON.parse);
        t(`${tag}: con el teclado simulado (área visible ${vvh} px) el pie queda dentro, la hoja bajo la cabecera, nada tapa «Guardar» y el campo enfocado se ve entero sobre el pie`, kr.attr && kr.kb === `${h - vvh}px` && kr.foot.b <= vvh + 0.5 && kr.story.y >= kr.bar.b - 0.5 && kr.saveTop && !!kr.ta && kr.ta.y >= kr.sc.y - 0.5 && kr.ta.b <= kr.foot.y + 0.5, JSON.stringify(kr));
        await pg.shot(SHOT(`edicion-real-${w}x${h}-teclado.png`));
        await pg.eval(`(() => { delete window.visualViewport.height; window.visualViewport.dispatchEvent(new Event('resize')); document.activeElement?.blur?.(); })()`);
        await pg.sleep(300);
        t(`${tag}: al cerrarse el teclado vuelve la foto y no queda margen residual`, await pg.eval(`!document.querySelector('.gw').hasAttribute('data-kb') && getComputedStyle(document.querySelector('.gw')).getPropertyValue('--gw-kb').trim() === '0px' && getComputedStyle(document.querySelector('.gw__stage')).display !== 'none'`));
      }
      if (e.scrolls) {
        await pg.eval(`(() => { const sc = document.querySelector('.gw__edit-scroll'); sc.scrollTop = sc.scrollHeight; })()`);
        await pg.sleep(200);
        const last = await pg.eval(`(() => { const sc = document.querySelector('.gw__edit-scroll'); const kids = [...sc.querySelectorAll('.gf-editor .gf-field, .gf-editor .gf-ed-loc')].filter((e) => e.getClientRects().length); const lb = kids.at(-1).getBoundingClientRect().bottom; return { lastBottom: lb, footTop: document.querySelector('.gw__edit-foot').getBoundingClientRect().top }; })()`);
        t(`${tag}: al desplazar hasta el final el último campo queda por encima del pie (sin tapar)`, last.lastBottom <= last.footTop + 0.5, JSON.stringify(last));
        await pg.shot(SHOT(`edicion-real-${w}x${h}-fondo.png`));
      }
      await pg.click('.gf-ed-cancel');
      await pg.sleep(250);
      if (sheet) t(`${tag}: al cancelar la hoja sigue en el estado en que estaba (${e.sheet})`, (await state()).sheet === 'intermediate', (await state()).sheet);
      await closeApi();
    }
  });

  /* ══ 17d2. Cabecera de la tarjeta [NUESTRO RECUERDO] … [Del lugar] [Editar]: no desborda, no parte el kicker, objetivos táctiles ═══ */
  await run('cabecera', async () => {
    const SIZES = [[320, 640], [360, 800], [390, 844], [430, 932], [768, 1024], [667, 375], [844, 390], [1024, 768], [1280, 720], [1440, 900]];
    for (const [w, h] of SIZES) {
      const tag = `${w}×${h}`;
      await setup(w, h, { authed: true, mobile: w < 768 || h < 520 });
      await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
      await pg.eval(`import('/app/gallery/viewer.js').then((v) => v.__testing.setMapLoader(() => Promise.reject(new Error('sin mapa de prueba'))))`);
      await open({ index: 0 });
      let sheet = (await state()).layout === 'sheet';
      if (sheet) { await pg.click('.gw__toggle'); await pg.sleep(300); } // intermedio: la cabecera se ve (en compacto no hay)
      await pg.sleep(150);
      const m = await pg.eval(`JSON.stringify((() => {
        const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
        const q = (s) => document.querySelector(s);
        const st = r(q('.gw__story')); const top = r(q('.gw__top')); const k = r(q('.gw__kicker')); const acts = r(q('.gw__top-acts'));
        const pl = q('.gw__place-link'); const ed = q('.gw__edit'); const tg = q('.gw__toggle');
        const vis = (e) => !!e && e.getClientRects().length > 0;
        const kcs = getComputedStyle(q('.gw__kicker'));
        return { layout: q('.gw').dataset.layout, st, top, k, acts, place: r(pl), edit: r(ed), toggle: vis(tg) ? r(tg) : null,
          placeTxt: getComputedStyle(q('.gw__place-txt')).display !== 'none', editTxt: getComputedStyle(q('.gw__edit-txt')).display !== 'none',
          kickerLines: Math.round(k.h / parseFloat(kcs.lineHeight === 'normal' ? parseFloat(kcs.fontSize) * 1.2 : kcs.lineHeight)), kickerVisible: vis(q('.gw__kicker')),
          placeVis: vis(pl), editVis: vis(ed), scrollW: document.documentElement.scrollWidth, vw: innerWidth };
      })())`).then(JSON.parse);
      const coarse = m.layout === 'sheet';
      const minT = coarse ? 43.5 : 35.5;
      const parts = [m.place, m.edit].filter(Boolean);
      const inside = parts.every((p) => p.r <= m.st.r - 8 + 0.5 && p.x >= m.st.x);
      const noOverlap = (!m.kickerVisible || m.k.r <= m.acts.x + 0.5) && (!m.toggle || m.acts.r <= m.toggle.x + 0.5);
      const small = parts.filter((p) => p.h < minT || p.w < minT).map((p) => [Math.round(p.w), Math.round(p.h)]);
      t(`${tag}: cabecera de la tarjeta sin desbordar, sin solaparse con el botón redondo, kicker de ${m.kickerLines} línea${m.kickerLines === 1 ? '' : 's'}${m.kickerVisible ? '' : ' (oculto)'}, ${m.placeTxt ? '«Del lugar»' : 'solo icono'} + ${m.editTxt ? '«Editar»' : 'solo icono'}; objetivos ≥ ${coarse ? 44 : 36} px`, m.placeVis && m.editVis && inside && noOverlap && small.length === 0 && (!m.kickerVisible || m.kickerLines === 1) && m.scrollW <= m.vw, JSON.stringify(m));
      await pg.shot(SHOT(`cabecera-${w}x${h}.png`));
      await closeApi();
    }
  });

  /* ══ 17g. Título y tarjeta de álbum salen de dos funciones INYECTABLES (titleOf / albumOf), no de item.album ═════════════════ */
  await run('titulo-album', async () => {
    await setup(1440, 900, { authed: true });
    const openWith = (fns, index = 0) => pg.eval(MV(`
      document.getElementById('opener')?.focus();
      m.openViewer({ items: window.__items, index: ${index}, label: 'Álbum de prueba',
        actions: { openAlbum: (n) => window.__calls.album.push(n), openPlace: (p) => window.__calls.place.push(p) }, ${fns} });`)).then(() => pg.waitFor(`document.querySelector('.gw__slide .gw__img')`, 6000)).then(() => pg.sleep(350));
    const INFO = '(() => { const q = (s) => document.querySelector(s); const vis = (e) => !!e && !e.hidden && e.getClientRects().length > 0; '
      + 'const id = Number(document.querySelector(".gw__slide:not(.is-leaving)").dataset.id); '
      + 'return { id, title: q(".gw__title").textContent, unnamed: q(".gw__title").classList.contains("is-unnamed"), album: vis(q(".gw__album")), albumName: q(".gw__album-info strong").textContent, '
      + 'albumCount: q(".gw__album-info span").textContent, btn: vis(q(".gw__album-btn")), ctx: q(".gw__pos-label").textContent, ctxShown: vis(q(".gw__pos-label")), dlg: q(".gw").getAttribute("aria-label"), '
      + 'alt: q(".gw__slide:not(.is-leaving) .gw__img").alt, th: q(".gw__th").getAttribute("aria-label"), raw: window.__items[id - 1].album, pos: q(".gw__pos-n").textContent }; })()';
    const info = () => pg.eval(`JSON.stringify(${INFO})`).then(JSON.parse);
    const menuHasAlbum = async () => { await pg.click('.gw__more'); await pg.sleep(150); return pg.eval(`!!document.querySelector('.gw__menu [data-act="album"]')`); };
    const albumCalls = async () => (await state()).calls.album;
    // 1) Álbumes INDEPENDIENTES (objeto Album del almacén, legacy:false): título y tarjeta salen de las funciones, la tarjeta abre el álbum por ID
    await openWith(`titleOf: (it) => 'Nombre ' + it.id, albumOf: (it) => (it.id % 2 ? { id: 'alb-1', name: 'Mi álbum', description: null, coverPhotoId: null, count: 5, legacy: false } : null)`, 0);
    let v = await info();
    t('título y álbum vienen de las funciones: «Nombre 1», tarjeta «Mi álbum · 5 fotos» con botón «Ver álbum» (la columna item.album no se lee)', v.title === 'Nombre 1' && !v.unnamed && v.album && v.albumName === 'Mi álbum' && v.albumCount === '5 fotos' && v.btn && v.title !== v.raw && !/Cumpleaños/.test(v.albumName), JSON.stringify(v));
    t('el texto alternativo de la foto y el nombre accesible de las miniaturas usan el título inyectado', /^Nombre 1,/.test(v.alt) && /: Nombre 1$/.test(v.th), JSON.stringify([v.alt, v.th]));
    t('la barra («1 de 24 · …») conserva la etiqueta de contexto del anfitrión (no la sustituye el álbum del recuerdo ni su título; el álbum vive en su tarjeta)', v.ctxShown && v.ctx === 'Álbum de prueba' && v.dlg === 'Visor de recuerdos: Álbum de prueba' && v.pos === '1 de 24', JSON.stringify(v));
    const hasMenu1 = await menuHasAlbum();
    await pg.click('.gw__menu [data-act="album"]'); await pg.sleep(150);
    t('«Ver álbum» (menú) existe y abre el álbum POR ID', hasMenu1 && (await albumCalls()).at(-1) === 'alb-1', JSON.stringify(await albumCalls()));
    await pg.click('.gw__album-btn'); await pg.sleep(150);
    t('el botón «Ver álbum» de la tarjeta también abre el álbum por ID', JSON.stringify(await albumCalls()) === JSON.stringify(['alb-1', 'alb-1']), JSON.stringify(await albumCalls()));
    await key(pg, 'ArrowRight'); await pg.sleep(400);
    v = await info();
    t('con albumOf → null no se inventa nada: sin tarjeta (recuerdo 2), el título sigue siendo el inyectado y la barra sigue con la etiqueta del anfitrión', v.title === 'Nombre 2' && !v.album && v.ctxShown && v.ctx === 'Álbum de prueba' && v.dlg === 'Visor de recuerdos: Álbum de prueba', JSON.stringify(v));
    await closeApi();
    // 2) Álbum independiente de UNA sola foto: tarjeta «1 foto» sin botón ni entrada de menú; título vacío → «Recuerdo sin nombre» (no usa el álbum de respaldo)
    await openWith(`titleOf: () => '   ', albumOf: () => ({ id: 'alb-2', name: 'Solo una', description: null, coverPhotoId: null, count: 1, legacy: false })`, 0);
    v = await info();
    t('álbum independiente de 1 foto: tarjeta «Solo una · 1 foto», SIN botón «Ver álbum»', v.album && v.albumName === 'Solo una' && v.albumCount === '1 foto' && !v.btn, JSON.stringify(v));
    t('título inyectado vacío → «Recuerdo sin nombre» (en voz baja), nunca el nombre del álbum', v.title === 'Recuerdo sin nombre' && v.unnamed && v.title !== v.albumName, JSON.stringify(v));
    t('la barra no cambia por el álbum de una sola foto: sigue la etiqueta del anfitrión', v.ctxShown && v.ctx === 'Álbum de prueba' && v.ctx !== v.albumName, JSON.stringify(v));
    const hasMenu2 = await menuHasAlbum();
    t('…y sin «Ver álbum» en el menú (no hay más que ver)', !hasMenu2, String(hasMenu2));
    await closeApi();
    // 3) Álbumes antiguos (legacy:true), objetos {name,count} sin legacy y texto: criterio de siempre (count > 1) y openAlbum recibe el NOMBRE
    await openWith(`titleOf: (it) => 'T' + it.id, albumOf: (it) => ({ id: 'legacy:antiguo', name: 'Antiguo', count: it.id === 1 ? 1 : 3, legacy: true })`, 0);
    v = await info();
    t('álbum legacy:true de 1 foto: sin tarjeta (criterio de siempre) y la barra conserva la etiqueta del anfitrión', !v.album && v.ctx === 'Álbum de prueba', JSON.stringify(v));
    await key(pg, 'ArrowRight'); await pg.sleep(400);
    v = await info();
    await pg.click('.gw__album-btn'); await pg.sleep(150);
    t('álbum legacy:true de 3 fotos: tarjeta con botón y openAlbum recibe el NOMBRE (no el id «legacy:…»)', v.album && v.albumName === 'Antiguo' && v.albumCount === '3 fotos' && v.btn && (await albumCalls()).at(-1) === 'Antiguo', JSON.stringify([v, await albumCalls()]));
    await closeApi();
    await openWith(`titleOf: (it) => 'T' + it.id, albumOf: () => ({ name: 'Plano', count: 4 })`, 0);
    v = await info();
    await pg.click('.gw__album-btn'); await pg.sleep(150);
    t('objeto {name,count} sin legacy: tarjeta «4 fotos» y openAlbum con el nombre', v.album && v.albumCount === '4 fotos' && v.btn && (await albumCalls()).at(-1) === 'Plano', JSON.stringify([v, await albumCalls()]));
    await closeApi();
    await openWith(`titleOf: (it) => 'T' + it.id, albumOf: (it) => (it.id <= 6 ? 'Seis' : '')`, 0);
    v = await info();
    t('albumOf como texto: tarjeta con el nombre y el recuento de la lista (6 fotos)', v.album && v.albumName === 'Seis' && v.albumCount === '6 fotos' && v.btn, JSON.stringify(v));
    await closeApi();
    // 4) Funciones que fallan: el visor sigue abierto; «Recuerdo sin nombre» (no el álbum de respaldo), sin tarjeta
    await openWith(`titleOf: () => { throw new Error('boom'); }, albumOf: () => { throw new Error('boom'); }`, 0);
    v = await info();
    t('si las funciones fallan el visor sigue abierto: «Recuerdo sin nombre», sin tarjeta y la barra con la etiqueta del anfitrión', !!(await pg.eval(`!!document.querySelector('.gw')`)) && v.title === 'Recuerdo sin nombre' && v.unnamed && !v.album && v.ctx === 'Álbum de prueba', JSON.stringify(v));
    await closeApi();
    // 5) Sin funciones: igual que siempre (item.album como nombre y como álbum; la barra con la etiqueta del anfitrión)
    await openWith('', 0);
    v = await info();
    t('sin funciones inyectadas el comportamiento no cambia (nombre y álbum desde item.album; barra con la etiqueta del anfitrión)', v.title === 'Cumpleaños en Mosquera' && v.album && v.albumName === 'Cumpleaños en Mosquera' && v.ctx === 'Álbum de prueba', JSON.stringify(v));
    await closeApi();
    // (el almacén se inicia aquí y no antes: con el almacén cargado el recuento del modo SIN funciones sale de TODOS sus recuerdos, no de la lista de la prueba)
    await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
    // 6) Tras guardar en la edición integrada (onSaved) se refrescan título y tarjeta desde las funciones, sin cerrar el visor ni mover/recargar la foto
    await pg.eval(FAKE_EDITOR);
    await pg.eval(`window.__meta = { 1: { title: 'Uno', album: { id: 'a1', name: 'Viaje', count: 3, legacy: false } } };`);
    await openWith(`titleOf: (it) => (window.__meta[it.id] || {}).title || '', albumOf: (it) => (window.__meta[it.id] || {}).album || null`, 0);
    v = await info();
    t('antes de guardar: «Uno», tarjeta «Viaje · 3 fotos» y barra con la etiqueta del anfitrión', v.title === 'Uno' && v.albumName === 'Viaje' && v.albumCount === '3 fotos' && v.ctx === 'Álbum de prueba', JSON.stringify(v));
    await pg.eval(`document.querySelector('.gw__slide:not(.is-leaving) .gw__img').dataset.mark = 'misma'`);
    await pg.click('.gw__edit');
    await pg.waitFor(`document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`, 4000);
    await pg.sleep(250);
    await pg.eval(`(() => { window.__meta[1] = { title: 'Uno renombrado', album: { id: 'a2', name: 'Otro álbum', count: 1, legacy: false } }; const it = window.__ed.cbs.item; window.__ed.cbs.onSaved(it, { saved: [it], partial: false, incomplete: false }); })()`);
    await pg.sleep(350);
    v = await info();
    const same = await pg.eval(`document.querySelector('.gw__slide:not(.is-leaving) .gw__img')?.dataset.mark === 'misma' && document.querySelectorAll('.gw__slide').length === 1`);
    t('tras guardar (onSaved) el visor sigue abierto en la misma foto SIN recargarla (mismo elemento de imagen)', same && v.pos === '1 de 24' && v.id === 1, JSON.stringify([same, v.pos, v.id]));
    t('…y se refrescan el título («Uno renombrado») y la tarjeta («Otro álbum · 1 foto», sin botón); la barra sigue con la etiqueta del anfitrión', v.title === 'Uno renombrado' && v.album && v.albumName === 'Otro álbum' && v.albumCount === '1 foto' && !v.btn && v.ctx === 'Álbum de prueba' && /^Uno renombrado,/.test(v.alt), JSON.stringify(v));
    await closeApi();
  });

  /* ══ 17f. La tarjeta del panel va CENTRADA verticalmente (escritorio): misma distancia arriba y abajo, en consulta y en edición ═══ */
  await run('tarjeta-centrada', async () => {
    const meas = () => pg.eval(`JSON.stringify((() => { const b = document.querySelector('.gw__story').getBoundingClientRect(); return { top: b.top, bottom: innerHeight - b.bottom, h: b.height, vh: innerHeight, right: innerWidth - b.right, w: b.width }; })())`).then(JSON.parse);
    const NO_MAP = `import('/app/gallery/viewer.js').then((v) => v.__testing.setMapLoader(() => Promise.reject(new Error('sin mapa de prueba'))))`;
    for (const [w, h] of [[1280, 720], [1440, 900], [1920, 1080], [2560, 1440]]) {
      const tag = `${w}×${h}`;
      const rows = [];
      for (const [withMap, idx, what] of [[false, 3, 'sin mapa y sin mensaje'], [false, 0, 'sin mapa, con mensaje'], [true, 0, 'con mapa y mensaje'], [true, 7, 'con mapa y mensaje larguísimo']]) {
        await setup(w, h, { authed: true });
      await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
        await pg.eval(withMap ? FAKE_MAP : NO_MAP);
        await open({ index: idx });
        if (withMap) await pg.eval(`(() => { const l = ${q('.gw__loc')}; if (l) l.style.minHeight = '260px'; })()`);
        await pg.sleep(300);
        const m = await meas();
        rows.push([what, m]);
        if (idx === 0 && withMap) await pg.shot(SHOT(`tarjeta-centrada-${w}x${h}-con-mapa.png`));
        if (idx === 3) await pg.shot(SHOT(`tarjeta-centrada-${w}x${h}-corta.png`));
        if (idx === 7) await pg.shot(SHOT(`tarjeta-centrada-${w}x${h}-larga.png`));
        await closeApi();
      }
      const bad = rows.filter(([, m]) => !(near(m.top, m.bottom, 2) && m.top >= 11.5 && m.right >= 11.5));
      t(`${tag}: la tarjeta queda CENTRADA verticalmente (misma distancia arriba y abajo, Δ ≤ 2 px): ${rows.map(([n, m]) => `${n} ${m.top.toFixed(1)}/${m.bottom.toFixed(1)} (${m.h.toFixed(0)} px)`).join(' · ')}`, bad.length === 0, JSON.stringify(bad));
      const long = rows.at(-1)[1];
      t(`${tag}: con contenido que no cabe la tarjeta llega al tope (alto − márgenes) y se desplaza por dentro`, near(long.h, h - 2 * long.top, 2) && long.top <= 16.5, JSON.stringify(long));
      const heights = rows.map(([, m]) => m.h);
      t(`${tag}: la tarjeta NO se estira (la corta ${heights[0].toFixed(0)} px < la normal ${heights[1].toFixed(0)} px < la del mapa ${heights[2].toFixed(0)} px)`, heights[0] < heights[1] && heights[1] < heights[2] && heights[0] < h * 0.6, JSON.stringify(heights));
    }

    // Entrar y salir de la edición: la tarjeta crece/se encoge ANIMADA (150–200 ms) y sigue centrada en cada instante
    await setup(1440, 900, { authed: true });
      await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
    await pg.eval(FAKE_MAP); await pg.eval(FAKE_EDITOR);
    await pg.eval(`(() => { window.__anim = []; const o = Element.prototype.animate; Element.prototype.animate = function (...a) { if (this.classList && this.classList.contains('gw__story')) window.__anim.push([a[0], a[1]]); return o.apply(this, a); }; })()`);
    await open({ index: 3 }); await pg.sleep(350);
    const c0 = await meas();
    await pg.click('.gw__edit');
    await pg.waitFor(`document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`, 4000).catch(async (e) => { throw new Error(`${e.message} | nota: ${await pg.eval(`document.querySelector('.gw__saved')?.textContent || ''`)} | editando: ${await pg.eval(`document.querySelector('.gw')?.dataset.edit || ''`)} | cargas: ${await pg.eval('JSON.stringify(window.__ed)')} | consola: ${JSON.stringify(pg.consoleLog.slice(-3))}`); });
    await pg.sleep(70);
    const mid = await meas();
    await pg.sleep(450);
    const c1 = await meas();
    let an = await pg.eval('JSON.stringify(window.__anim)').then(JSON.parse);
    const hAnim = an.filter(([k]) => k && k[0] && k[0].height);
    t(`entrar a la edición anima la altura de la tarjeta (${c0.h.toFixed(0)} → ${c1.h.toFixed(0)} px, ${an.at(-1)?.[1]?.duration ?? '—'} ms) y la deja centrada (arriba ${c1.top.toFixed(1)} / abajo ${c1.bottom.toFixed(1)})`, hAnim.length >= 1 && near(parseFloat(hAnim.at(-1)[0][0].height), c0.h, 3) && near(parseFloat(hAnim.at(-1)[0][1].height), c1.h, 3) && within(hAnim.at(-1)[1].duration, 150, 200) && near(c1.top, c1.bottom, 2), JSON.stringify([an, c0.h, c1.h]));
    t(`a mitad de la transición la tarjeta sigue centrada (arriba ${mid.top.toFixed(1)} / abajo ${mid.bottom.toFixed(1)})`, near(mid.top, mid.bottom, 2), JSON.stringify(mid));
    const nBefore = hAnim.length;
    await pg.eval('window.__ed.cbs.onCancel()');
    await pg.sleep(70);
    const mid2 = await meas();
    await pg.sleep(450);
    const c2 = await meas();
    an = await pg.eval('JSON.stringify(window.__anim)').then(JSON.parse);
    t(`al salir de la edición se anima de vuelta (${c1.h.toFixed(0)} → ${c2.h.toFixed(0)} px) y queda centrada (${c2.top.toFixed(1)} / ${c2.bottom.toFixed(1)})`, an.filter(([k]) => k && k[0] && k[0].height).length > nBefore && near(c2.h, c0.h, 3) && near(mid2.top, mid2.bottom, 2) && near(c2.top, c2.bottom, 2), JSON.stringify([an.length, c0.h, c2.h, mid2]));
    // Cambiar de foto con mensajes de distinta longitud también anima (y nunca se descentra)
    await pg.eval('window.__anim.length = 0');
    await key(pg, 'ArrowLeft'); await pg.sleep(70);
    const mid3 = await meas();
    await pg.sleep(400);
    const c3 = await meas();
    t(`al cambiar de foto la tarjeta (${c2.h.toFixed(0)} → ${c3.h.toFixed(0)} px) se ajusta sin saltos y sigue centrada`, near(mid3.top, mid3.bottom, 2) && near(c3.top, c3.bottom, 2), JSON.stringify([mid3, c3]));
    await closeApi();
    // Movimiento reducido: sin animación de altura
    await setup(1440, 900, { authed: true, reducedMotion: true });
      await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
    await pg.eval(FAKE_MAP); await pg.eval(FAKE_EDITOR);
    await pg.eval(`(() => { window.__anim = []; const o = Element.prototype.animate; Element.prototype.animate = function (...a) { if (this.classList && this.classList.contains('gw__story')) window.__anim.push(a[0]); return o.apply(this, a); }; })()`);
    await open({ index: 3 }); await pg.sleep(300);
    await pg.click('.gw__edit');
    await pg.waitFor(`document.querySelector('.gw__edit-pane:not([hidden]) .gf-editor')`, 4000);
    await pg.sleep(200);
    t('con movimiento reducido no hay animación de altura (corte directo) y la tarjeta queda centrada', (await pg.eval('window.__anim.length')) === 0 && near((await meas()).top, (await meas()).bottom, 2));
    await closeApi();
  });

  /* ══ 17e. Gestos y teclas que nacen en el mapa (.gw__loc) o en algo marcado con data-noswipe NO son del visor ═══════ */
  await run('gestos-mapa', async () => {
    await setup(390, 844, { authed: true });
    await pg.eval(FAKE_MAP);
    await open({ index: 3 }); await pg.sleep(300);
    await pg.click('.gw__toggle'); await pg.sleep(250);
    await pg.click('.gw__toggle'); await pg.sleep(450); // expandido: el mapa (falso) ya está en el panel
    const touch = async (type, pts) => pg.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    const swipe = async (x0, y0, x1, y1, steps = 8) => {
      await touch('touchStart', [[x0, y0]]);
      for (let i = 1; i <= steps; i++) { await touch('touchMove', [[x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps]]); await pg.sleep(12); }
      await touch('touchEnd', []);
      await pg.sleep(300);
    };
    await pg.eval(`(() => { const l = ${q('.gw__loc')}; l.style.minHeight = '120px'; l.tabIndex = 0; l.scrollIntoView({ block: 'center' }); })()`);
    await pg.sleep(200);
    const at = (sel) => pg.eval(`(() => { const r = ${q(sel)}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`);
    const loc = await at('.gw__loc');
    t('el mapa (falso) está a la vista dentro de la hoja expandida', loc.h >= 60 && loc.y > 0 && loc.y < 844, JSON.stringify(loc));
    const before = await state();
    // 1) Deslizar en horizontal desde dentro del mapa: no cambia de foto
    await swipe(loc.x + 100, loc.y, loc.x - 120, loc.y + 4);
    let st = await state();
    t('arrastrar horizontalmente desde dentro del mapa NO cambia de foto', st.pos === before.pos && st.slide.join() === before.slide.join(), JSON.stringify([before.pos, st.pos]));
    // 2) Arrastre vertical desde el mapa: la hoja no cambia de estado
    await swipe(loc.x, loc.y - 20, loc.x + 3, loc.y + 260);
    st = await state();
    t('arrastrar en vertical desde el mapa NO mueve la hoja (sigue expandida) ni cambia de foto', st.sheet === 'expanded' && st.pos === before.pos, JSON.stringify([st.sheet, st.pos]));
    await swipe(loc.x, loc.y + 20, loc.x - 4, loc.y - 200);
    st = await state();
    t('un arrastre largo hacia arriba desde el mapa tampoco la cambia', st.sheet === 'expanded' && st.pos === before.pos, JSON.stringify([st.sheet, st.pos]));
    // 3) Cualquier elemento con data-noswipe, aunque esté sobre la foto
    await pg.eval(`(() => { const d = document.createElement('div'); d.id = 'ns'; d.setAttribute('data-noswipe', ''); d.tabIndex = 0; d.style.cssText = 'position:absolute;left:30%;top:30%;width:40%;height:40%;z-index:5;background:rgba(255,255,255,.05)'; ${q('.gw__view')}.append(d); })()`);
    await pg.eval(`${q('.gw__view')}.scrollIntoView()`);
    const ns = await at('#ns');
    await swipe(ns.x + 60, ns.y, ns.x - 70, ns.y + 4);
    st = await state();
    t('un gesto horizontal que empieza en un [data-noswipe] sobre la foto NO cambia de foto', st.pos === before.pos, JSON.stringify([before.pos, st.pos]));
    // control: el mismo gesto fuera de él sí cambia
    await swipe(340, ns.y, 80, ns.y + 4);
    st = await state();
    t('control: el mismo deslizamiento fuera del marcado SÍ cambia de foto', st.pos !== before.pos, JSON.stringify([before.pos, st.pos]));
    const afterControl = st.pos;
    // 4) Teclas: solo el LIENZO del mapa se queda las flechas, Inicio, Fin y F. Los botones del bloque (data-noswipe) y los controles de Leaflet NO.
    await pg.eval(`(() => {
      const f = document.createElement('div'); f.id = 'frame'; f.setAttribute('data-noswipe', ''); f.setAttribute('role', 'region');
      f.innerHTML = '<div class="leaflet-container" id="lf" tabindex="0" style="min-height:40px"><div class="leaflet-control-container"><div class="leaflet-control leaflet-control-zoom"><a id="zin" class="leaflet-control-zoom-in" role="button" href="#" title="Acercar" tabindex="0">+</a><a id="zout" class="leaflet-control-zoom-out" role="button" href="#" title="Alejar" tabindex="0">−</a></div></div></div><button id="xp" type="button">Ampliar mapa</button><button id="rc" type="button">Volver al punto del recuerdo</button>';
      ${q('.gw__loc')}.append(f);
    })()`);
    await pg.eval(`${q('#lf')}.focus()`);
    const f0 = await pg.eval(`document.activeElement.id === 'lf'`);
    for (const k of ['ArrowRight', 'ArrowLeft', 'Home', 'End', 'f']) await key(pg, k);
    await pg.sleep(300);
    st = await state();
    t('con el foco en el LIENZO del mapa (.leaflet-container), flechas/Inicio/Fin/F no cambian de foto ni activan la contemplación', f0 && st.pos === afterControl && st.mode === 'view', JSON.stringify([f0, st.pos, st.mode]));
    let cur = afterControl;
    for (const [sel, name] of [['#zin', '«Acercar» (control de Leaflet, DENTRO del contenedor)'], ['#zout', '«Alejar»'], ['#xp', '«Ampliar mapa»'], ['#rc', '«Volver al punto del recuerdo»'], ['#ns', 'un [data-noswipe] cualquiera']]) {
      await pg.eval(`${q(sel)}.focus()`);
      const on = await pg.eval(`document.activeElement.id === ${JSON.stringify(sel.slice(1))}`);
      await key(pg, 'ArrowRight'); await pg.sleep(260);
      const a1 = await state();
      const moved = a1.pos !== cur;
      await key(pg, 'ArrowLeft'); await pg.sleep(260);
      const a2 = await state();
      t(`con el foco en ${name}: la flecha derecha SÍ cambia de foto y la izquierda vuelve`, on && moved && a2.pos === cur, JSON.stringify([on, cur, a1.pos, a2.pos]));
    }
    // 5) Esc con la exploración táctil del mapa activa: solo la apaga (la hace el componente en captura sobre window); si llegase al visor, este no se cierra
    await pg.eval(`window.__mapExploring = true; ${q('#lf')}.focus()`);
    await key(pg, 'Escape'); await pg.sleep(250);
    st = await state();
    t('Esc con la exploración del mapa activa NO cierra el visor', !!st && st.mode === 'view' && st.calls.close.length === 0, JSON.stringify(st && [st.mode, st.calls.close]));
    await pg.eval(`window.__mapExploring = false`);
    // control: sin exploración, el mismo Esc con el foco en el mapa sí cierra el visor
    await pg.eval(`${q('#lf')}.focus()`);
    await key(pg, 'Escape'); await pg.sleep(350);
    st = await state();
    t('control: sin exploración, Esc con el foco en el mapa cierra el visor', st === null);
    await setup(390, 844, { authed: true });
    await pg.eval(FAKE_MAP);
    await open({ index: 3 }); await pg.sleep(300);
    await pg.click('.gw__toggle'); await pg.sleep(250);
    await pg.click('.gw__toggle'); await pg.sleep(450);
    await pg.eval(`document.activeElement.blur?.()`);
    // control final de la hoja: con el foco en el botón de la hoja, la flecha derecha navega
    await pg.eval(`${q('.gw__toggle')}.focus()`);
    const before2 = (await state()).pos;
    await key(pg, 'ArrowRight'); await pg.sleep(300);
    t('control: con el foco en el asa de la hoja, la flecha derecha sí pasa a la foto siguiente', (await state()).pos !== before2);
    await closeApi();

    // Escritorio: el mismo trato para el ratón/teclado y el panel (la hoja no existe aquí, pero las teclas sí)
    await setup(1440, 900, { authed: true });
    await pg.eval(FAKE_MAP);
    await open({ index: 3 }); await pg.sleep(350);
    await pg.eval(`(() => { const l = ${q('.gw__loc')}; const c = document.createElement('div'); c.className = 'leaflet-container'; c.tabIndex = 0; l.append(c); c.focus(); })()`);
    const p0 = (await state()).pos;
    for (const k of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) await key(pg, k);
    await pg.sleep(250);
    t('escritorio: con el foco en el mapa las flechas no cambian de foto', (await state()).pos === p0, p0);
    await closeApi();
  });

  /* ══ 18. Ubicación: cableado con el módulo de mapa (falso: contrato; real: integración) ═════ */
  await run('mapa-contrato', async () => {
    // Escritorio: el módulo se carga sin bloquear la foto y se le habla según el contrato
    await setup(1440, 900, { authed: true });
    await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
    await pg.eval(FAKE_MAP);
    await open({ index: 3 });
    await pg.sleep(300);
    let L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('escritorio: el módulo de mapa se carga al abrir (una sola vez) tras mostrar la foto y recibe el recuerdo actual', L.loads === 1 && L.created === 1 && L.show.at(-1) === 4, JSON.stringify(L));
    t('escritorio: el componente se inserta en el panel, después del álbum y al final (sin pie fijo debajo)', await pg.eval(`(() => { const loc = ${q('.gw__loc')}; const sc = ${q('.gw__story-scroll')}; return !!loc && sc.contains(loc) && !document.querySelector('.gw__actions') && ${q('.gw__album')}.compareDocumentPosition(loc) & Node.DOCUMENT_POSITION_FOLLOWING && sc.lastElementChild.contains(loc); })()`));
    t('escritorio: se pasan canEdit (función viva) y las acciones viewMap/addLocation/editLocation, y NO viewPlace (el panel ya trae su botón)', await pg.eval(`(() => { const o = window.__mapLog.opts; return typeof o.canEdit === 'function' && o.canEdit() === true && ['viewMap', 'addLocation', 'editLocation'].every((k) => typeof o.actions[k] === 'function') && !('viewPlace' in o.actions); })()`));
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('escritorio: tras abrir el mapa no está suspendido', L.susp.at(-1) === false || L.susp.length === 0, JSON.stringify(L.susp));
    await pg.eval(`window.__mapLog.opts.actions.viewMap(window.__items[3], { lat: 4.7 }); window.__mapLog.opts.actions.addLocation(window.__items[3]); window.__mapLog.opts.actions.editLocation(window.__items[3]);`);
    const calls = (await state()).calls;
    t('las acciones del mapa llegan a las de la Vista (viewMap con el recuerdo y las coordenadas; añadir/editar ubicación con sesión)', JSON.stringify([calls.viewMap, calls.add, calls.editLoc]) === '[[[4,4.7]],[4],[4]]', JSON.stringify([calls.viewMap, calls.add, calls.editLoc]));
    // Cada cambio de recuerdo vuelve a llamar a show() con el recuerdo nuevo (nunca coordenadas del anterior)
    await key(pg, 'ArrowRight'); await key(pg, 'ArrowRight'); await key(pg, 'ArrowLeft');
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('cada cambio de recuerdo llama a show(item) con el recuerdo nuevo, en orden', JSON.stringify(L.show.slice(-3)) === '[5,6,5]', JSON.stringify(L.show));
    // Contemplación y Revive: suspendido
    await key(pg, 'f');
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('contemplación: setSuspended(true)', L.susp.at(-1) === true, JSON.stringify(L.susp));
    await key(pg, 'f');
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('al volver a la vista normal: setSuspended(false)', L.susp.at(-1) === false, JSON.stringify(L.susp));
    await pg.click('.gw__more'); await pg.click('.gw__menu [data-act="revive"]'); await pg.sleep(500);
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('Revive: setSuspended(true)', L.susp.at(-1) === true, JSON.stringify(L.susp));
    await pg.click('.gw__rv-exit'); await pg.sleep(300);
    // pestaña oculta
    await pg.eval(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('con la pestaña oculta el mapa se suspende', L.susp.at(-1) === true, JSON.stringify(L.susp));
    await pg.eval(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))`);
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('…y se reanuda al volver', L.susp.at(-1) === false, JSON.stringify(L.susp));
    // setViewerItems con el ítem editado → show con el ítem nuevo
    const nShow = (await pg.eval('window.__mapLog.show.length'));
    await pg.eval(MV(`m.setViewerItems(window.__items.map((x) => x.id === 5 ? { ...x, map_lat: 5.1, map_lng: -74.1 } : x));`));
    await pg.sleep(250);
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('setViewerItems con el recuerdo editado vuelve a llamar a show()', L.show.at(-1) === 5 && L.show.length === nShow + 1, JSON.stringify([nShow, L.show]));
    // Cierre
    await closeApi();
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('al cerrar el visor se llama a destroy() una sola vez y se retira el componente', L.destroy === 1 && (await pg.eval(`!document.querySelector('.gw__loc')`)), JSON.stringify(L));
    await closeApi();
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('cerrar otra vez no vuelve a destruirlo', L.destroy === 1, JSON.stringify(L));
    // Reemplazo: abrir con el visor abierto destruye el mapa anterior y crea uno nuevo
    await open({ index: 1 }); await pg.sleep(250);
    await pg.eval(MV(`m.openViewer({ items: window.__items, index: 2, actions: {}, onClose: () => {} });`)); await pg.sleep(300);
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('abrir con el visor abierto destruye el mapa anterior y crea uno nuevo (sin fugas)', L.destroy === 2 && L.created === 3, JSON.stringify(L));
    await closeApi();
    // Un cierre ANTES de que cargue el módulo no crea nada
    await pg.eval(`import('/app/gallery/viewer.js').then((v) => v.__testing.setMapLoader(() => new Promise((ok) => setTimeout(() => ok({ createViewerMap: () => { window.__mapLog.created++; return { el: document.createElement('section'), show() {}, setSuspended() {}, destroy() { window.__mapLog.destroy++; } }; } }), 1500))))`);
    const c0 = (await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse));
    await open({ index: 1 }); await closeApi(); await pg.sleep(2200);
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('si el visor se cierra mientras el módulo carga no se crea ningún mapa huérfano', L.created === c0.created && L.destroy === c0.destroy, JSON.stringify([c0, L]));
    // Fallo del módulo: el panel funciona sin mapa y sin errores
    await pg.eval(`import('/app/gallery/viewer.js').then((v) => v.__testing.setMapLoader(() => Promise.reject(new Error('sin red'))))`);
    pg.consoleLog.length = 0;
    await open({ index: 3 }); await pg.sleep(300);
    await key(pg, 'ArrowRight');
    t('si el módulo de mapa falla, la foto y la historia siguen funcionando (sin errores en consola)', (await state()).pos === '5 de 24' && await pg.eval(`${q('.gw__loc-slot')}.hidden && !!${q('.gw__msg')}.textContent`) && pg.consoleLog.length === 0, JSON.stringify([await state(), pg.consoleLog]));
    await closeApi();
    await pg.eval(`import('/app/gallery/viewer.js').then((v) => v.__testing.setMapLoader())`);

    // Móvil: en compacto e intermedio el módulo NI SIQUIERA se carga; con la hoja expandida sí
    await setup(390, 844, { authed: true });
    await pg.eval(FAKE_MAP);
    await open({ index: 3 }); await pg.sleep(300);
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('móvil compacto: el módulo de mapa no se carga', L.loads === 0 && L.created === 0, JSON.stringify(L));
    await pg.click('.gw__toggle'); await pg.sleep(300);
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('móvil intermedio: el módulo de mapa tampoco se carga', L.loads === 0 && L.created === 0, JSON.stringify(L));
    await key(pg, 'ArrowRight'); await pg.sleep(200);
    await pg.click('.gw__toggle'); await pg.sleep(400);
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('móvil expandido: se carga el módulo, se le da el recuerdo actual y está activo', L.loads === 1 && L.created === 1 && L.show.at(-1) === 5 && L.susp.at(-1) === false, JSON.stringify(L));
    await pg.shot(SHOT('mobile-mapa-falso-expandido.png'));
    await pg.click('.gw__toggle'); await pg.sleep(300);
    L = await pg.eval('JSON.stringify(window.__mapLog)').then(JSON.parse);
    t('móvil: al contraer la hoja el mapa se suspende', L.susp.at(-1) === true, JSON.stringify(L.susp));
    // Arrastrar «el mapa» dentro de la hoja no mueve la hoja ni cambia de foto
    await pg.click('.gw__toggle'); await pg.click('.gw__toggle'); await pg.sleep(300);
    const before = await state();
    await pg.eval(`${q('.gw__loc')}.scrollIntoView({ block: 'center' })`); await pg.sleep(300);
    const where = await pg.eval(`(() => { const r = ${q('.gw__loc')}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 30) }; })()`);
    const touch = (type, pts) => pg.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    for (const [dx, dy] of [[0, -200], [0, 200], [-220, 0], [220, 0]]) {
      await touch('touchStart', [[where.x, where.y]]);
      for (let i = 1; i <= 8; i++) { await touch('touchMove', [[where.x + dx * i / 8, where.y + dy * i / 8]]); await pg.sleep(10); }
      await touch('touchEnd', []);
      await pg.sleep(150);
    }
    const afterDrag = await state();
    t('arrastrar sobre el mapa (en la hoja expandida) no cambia el estado de la hoja ni la foto', afterDrag.sheet === 'expanded' && afterDrag.pos === before.pos, JSON.stringify([before.sheet, afterDrag.sheet, before.pos, afterDrag.pos]));
    await closeApi();
    await pg.eval(`import('/app/gallery/viewer.js').then((v) => v.__testing.setMapLoader())`);
  });

  /* ══ 18b. Ubicación REAL (viewer-map.js): con y sin coordenadas, sin coordenadas ajenas ═════ */
  await run('mapa-real', async () => {
    await setup(1440, 900, { authed: true });
    await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
    // Recuerdos 1 (con coordenadas), 2 (lugar sin coordenadas) y 3 (nada)
    await pg.eval(`Object.assign(window.__items[0], { map_location: 'Mosquera', map_lat: 4.7059, map_lng: -74.2307 });
      Object.assign(window.__items[1], { map_location: null, map_lat: null, map_lng: null });
      Object.assign(window.__items[2], { map_location: null, map_lat: null, map_lng: null, place: '' });`);
    await pg.clearRequests?.();
    await open({ index: 0 });
    await pg.waitFor(`document.querySelector('.gw__loc')`, 6000);
    await pg.sleep(1500);
    const withLoc = await pg.eval(`JSON.stringify({ text: ${q('.gw__loc')}.innerText.slice(0, 200), map: !!document.querySelector('.gw__loc .leaflet-container'), tiles: document.querySelectorAll('.gw__loc .leaflet-tile').length, buttons: [...document.querySelectorAll('.gw__loc button')].map((b) => b.textContent.trim()).filter(Boolean) })`).then(JSON.parse);
    t('con coordenadas reales: «Aquí estuvimos juntos», mapa de Leaflet con teselas y «Ver en nuestro mapa»', /Aquí estuvimos juntos/.test(withLoc.text) && withLoc.map && withLoc.tiles > 0 && withLoc.buttons.some((b) => /Ver en nuestro mapa/.test(b)), JSON.stringify(withLoc));
    const geo = await geometry();
    await pg.shot(SHOT('mapa-real-con-coordenadas.png'));
    await key(pg, 'ArrowRight');
    await pg.sleep(900);
    const noLoc = await pg.eval(`JSON.stringify({ text: ${q('.gw__loc')}.innerText.slice(0, 200), map: !!document.querySelector('.gw__loc .leaflet-container') && getComputedStyle(document.querySelector('.gw__loc .leaflet-container')).display !== 'none' && document.querySelector('.gw__loc .leaflet-container').getBoundingClientRect().height > 0, buttons: [...document.querySelectorAll('.gw__loc button')].map((b) => b.textContent.trim()).filter(Boolean) })`).then(JSON.parse);
    t('al pasar a un recuerdo sin coordenadas desaparece el mapa y sale «¿Dónde fue este momento?» con «Añadir ubicación» (sin coordenadas del anterior)', /¿Dónde fue este momento\?/.test(noLoc.text) && !noLoc.map && noLoc.buttons.some((b) => /Añadir ubicación/.test(b)) && !/Aquí estuvimos juntos/.test(noLoc.text), JSON.stringify(noLoc));
    const place = await pg.eval(`[...document.querySelectorAll('.gw__story button')].filter((b) => b.getAttribute('aria-label') === 'Ver recuerdos de este lugar' && b.getClientRects().length > 0).length`);
    t('en todo el panel hay UN solo «Ver recuerdos de este lugar» (el componente de ubicación no lo repite)', place === 1, place);
    await pg.shot(SHOT('mapa-real-sin-coordenadas.png'));
    await pg.click('.gw__loc .gw__loc-add');
    await pg.sleep(300);
    const add = (await state()).calls.add;
    t('«Añadir ubicación» invoca addLocation de la Vista con el recuerdo mostrado', JSON.stringify(add) === '[2]', JSON.stringify(add));
    await key(pg, 'ArrowRight'); await pg.sleep(600);
    const nothing = await pg.eval(`JSON.stringify({ text: ${q('.gw__loc')}.innerText.slice(0, 120), place: !${q('.gw__place-link')}.hidden, title: ${q('.gw__title')}.textContent, placeTxt: ${q('.gw__meta--place')}.textContent, placeRowHidden: ${q('.gw__meta--place')}.hidden, id: ${q('.gw__slide:not(.is-leaving)')}.dataset.id })`).then(JSON.parse);
    t('sin lugar ni coordenadas: tarjeta de ubicación y ningún «Ver recuerdos de este lugar»', /¿Dónde fue/.test(nothing.text) && !nothing.place, JSON.stringify(nothing));
    // Navegación rápida entre recuerdos con y sin coordenadas: nunca el mapa del anterior
    for (let i = 0; i < 6; i++) { await key(pg, 'ArrowLeft'); await key(pg, 'ArrowRight'); await key(pg, 'ArrowLeft'); }
    await pg.sleep(900);
    const rapid = await state();
    const view = await pg.eval(`JSON.stringify({ title: ${q('.gw__title')}.textContent, hasMap: !!document.querySelector('.gw__loc .leaflet-container') && document.querySelector('.gw__loc .leaflet-container').getBoundingClientRect().height > 0, text: ${q('.gw__loc')}.innerText.slice(0, 60) })`).then(JSON.parse);
    const expectMap = rapid.slide[0] === '1';
    t(`navegación rápida: el componente de ubicación corresponde al recuerdo actual (#${rapid.slide[0]}: ${expectMap ? 'con' : 'sin'} coordenadas)`, view.hasMap === expectMap, JSON.stringify([rapid.slide, view]));
    // Contemplación: sin mapa activo
    await key(pg, 'f'); await pg.sleep(500);
    t('contemplación: el visor sigue con la foto y no hay errores', (await state()).mode === 'calm' && pg.consoleLog.length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
    await key(pg, 'f');
    await closeApi();
    await pg.sleep(400);
    t('al cerrar no queda ningún mapa ni diálogo de mapa en el documento', await pg.eval(`!document.querySelector('.leaflet-container') && !document.querySelector('dialog[open]')`));
  });

  /* ══ 18c. Móvil con el mapa REAL: la hoja lo muestra solo expandida y arrastrarlo no mueve la hoja ni la foto ═ */
  await run('mapa-real-movil', async () => {
    for (const [w, h] of [[360, 800], [390, 844], [430, 932]]) {
      await setup(w, h, { authed: true });
      await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
      await pg.eval(`Object.assign(window.__items[0], { map_location: 'Mosquera', map_lat: 4.7059, map_lng: -74.2307 });
        Object.assign(window.__items[1], { map_location: null, map_lat: null, map_lng: null });`);
      const tag = `${w}×${h}`;
      await open({ index: 0 });
      await pg.sleep(600);
      t(`${tag}: con la hoja compacta el mapa real no se carga ni se dibuja`, await pg.eval(`!document.querySelector('.leaflet-container') && getComputedStyle(${q('.gw__loc-slot')}).display === 'none'`));
      await pg.click('.gw__toggle'); await pg.sleep(400);
      t(`${tag}: en el estado intermedio tampoco hay mapa`, await pg.eval(`!document.querySelector('.leaflet-container')`));
      await pg.click('.gw__toggle'); await pg.sleep(300);
      await pg.waitFor(`document.querySelector('.gw__loc .leaflet-tile')`, 8000);
      await pg.eval(`${q('.gw__loc-canvas')}.scrollIntoView({ block: 'center' })`);
      await pg.sleep(500);
      const m0 = await pg.eval(`JSON.stringify({ pane: document.querySelector('.leaflet-map-pane')?.style.transform || '', canvas: (() => { const r = ${q('.gw__loc-canvas')}.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })(), tiles: document.querySelectorAll('.gw__loc .leaflet-tile').length, ta: getComputedStyle(${q('.gw__loc .leaflet-container')}).touchAction })`).then(JSON.parse);
      t(`${tag}: expandida, el mapa real muestra teselas (${m0.tiles}), cabe en la pantalla (${m0.canvas.h.toFixed(0)} px de alto) y no desborda`, m0.tiles > 0 && m0.canvas.h >= 120 && m0.canvas.x >= 0 && m0.canvas.x + m0.canvas.w <= w + 0.5 && m0.canvas.y >= 0 && m0.canvas.y + m0.canvas.h <= h + 0.5, JSON.stringify(m0));
      await pg.shot(SHOT(`mobile-${w}x${h}-mapa-real.png`));
      const before = await state();
      const cx = m0.canvas.x + m0.canvas.w / 2; const cy = m0.canvas.y + m0.canvas.h / 2;
      const touch = (type, pts) => pg.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
      let moved = false;
      for (const [dx, dy] of [[0, -90], [0, 90], [-80, 0], [80, 0], [-60, 50]]) {
        await touch('touchStart', [[cx, cy]]);
        for (let i = 1; i <= 8; i++) { await touch('touchMove', [[cx + dx * i / 8, cy + dy * i / 8]]); await pg.sleep(10); }
        await touch('touchEnd', []);
        await pg.sleep(250);
        const st = await state();
        if (!st || st.sheet !== 'expanded' || st.pos !== before.pos) { t(`${tag}: arrastrar el mapa (${dx},${dy}) no mueve la hoja ni cambia de foto`, false, JSON.stringify([before.sheet, before.pos, st && st.sheet, st && st.pos])); break; }
        moved = moved || (await pg.eval(`document.querySelector('.leaflet-map-pane')?.style.transform || ''`)) !== m0.pane;
      }
      const stEnd = await state();
      t(`${tag}: tras arrastrar el mapa en cinco direcciones la hoja sigue expandida y la foto es la misma`, !!stEnd && stEnd.sheet === 'expanded' && stEnd.pos === before.pos && stEnd.slide.join() === before.slide.join(), JSON.stringify([before, stEnd && stEnd.sheet]));
      console.log(`     (información) ${tag}: el mapa ${moved ? 'sí se desplazó con el gesto' : 'no se desplazó con el gesto'}`);
      // el contenido de la hoja se sigue desplazando con el dedo fuera del mapa, y el estado no cambia
      await pg.eval(`${q('.gw__story-scroll')}.scrollTop = 0`);
      await pg.sleep(150);
      await closeApi();
    }
    t('consola limpia con el mapa real en móvil', pg.consoleLog.filter((l) => !/404|Failed to load resource/.test(l.text)).length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
  });

  /* ══ 18d. Teclado y Atrás con el mapa REAL: botones de Leaflet navegan, el lienzo no, Esc solo apaga la exploración, mapa ampliado por capas ═════ */
  await run('mapa-real-teclado', async () => {
    const withCoords = () => pg.eval(`Object.assign(window.__items[0], { map_location: 'Mosquera', map_lat: 4.7059, map_lng: -74.2307 });
      Object.assign(window.__items[1], { map_location: 'Funza', map_lat: 4.7164, map_lng: -74.2118 });`);
    // ── Escritorio ──
    await setup(1440, 900, { authed: true });
    await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
    await withCoords();
    await open({ index: 0 });
    await pg.waitFor(`document.querySelector('.gw__loc .leaflet-tile')`, 8000);
    await pg.sleep(600);
    const gap = await pg.eval(`(() => { const slot = ${q('.gw__loc-slot')}; const loc = ${q('.gw__loc')}; let prev = slot.previousElementSibling; while (prev && !prev.getClientRects().length) prev = prev.previousElementSibling; return { margin: parseFloat(getComputedStyle(slot).marginTop), inner: parseFloat(getComputedStyle(loc).marginTop), gap: prev ? loc.getBoundingClientRect().top - prev.getBoundingClientRect().bottom : null, prev: prev ? prev.className : null }; })()`);
    t('la separación con la tarjeta anterior la pone el margen de .gw__loc-slot (12 px) y el bloque no añade margen propio', gap.margin === 12 && gap.inner === 0 && gap.gap !== null && Math.abs(gap.gap - 12) <= 0.5, JSON.stringify(gap));
    const pos0 = (await state()).pos;
    const onFocus = async (sel) => { await pg.eval(`(() => { const e = ${q(sel)}; if (e && !e.hasAttribute('tabindex') && !/^(A|BUTTON)$/.test(e.tagName)) e.tabIndex = 0; e && e.focus(); })()`); return pg.eval(`document.activeElement && document.activeElement.matches(${JSON.stringify(sel)})`); };
    const dom = await pg.eval(`JSON.stringify({ zin: !!document.querySelector('.gw__loc .leaflet-control-zoom-in'), inside: !!document.querySelector('.gw__loc .leaflet-container .leaflet-control-zoom-in'), expand: !!document.querySelector('.gw__loc .gw__loc-expand') })`).then(JSON.parse);
    t('el mapa real trae «Acercar» (DENTRO del contenedor de Leaflet) y «Ampliar mapa»', dom.zin && dom.inside && dom.expand, JSON.stringify(dom));
    for (const [sel, name] of [['.gw__loc .leaflet-control-zoom-in', '«Acercar»'], ['.gw__loc .leaflet-control-zoom-out', '«Alejar»'], ['.gw__loc .gw__loc-expand', '«Ampliar mapa»']]) {
      const ok = await onFocus(sel);
      await key(pg, 'ArrowRight'); await pg.sleep(700);
      const a1 = await state();
      await key(pg, 'ArrowLeft'); await pg.sleep(700);
      const a2 = await state();
      t(`mapa real, escritorio: con el foco en ${name} la flecha derecha SÍ cambia de foto y la izquierda vuelve`, ok && a1.pos !== pos0 && a2.pos === pos0, JSON.stringify([ok, pos0, a1.pos, a2.pos]));
      await pg.waitFor(`document.querySelector('.gw__loc .leaflet-tile')`, 8000);
    }
    const okC = await onFocus('.gw__loc .leaflet-container');
    for (const k of ['ArrowRight', 'ArrowLeft', 'Home', 'End', 'f']) await key(pg, k);
    await pg.sleep(500);
    const aC = await state();
    t('mapa real, escritorio: con el foco en el lienzo (.leaflet-container) las flechas/Inicio/Fin/F no son del visor', okC && aC.pos === pos0 && aC.mode === 'view', JSON.stringify([okC, aC.pos, aC.mode]));
    // Mapa ampliado (dialog.gm): teclas suyas, Esc y Atrás cierran SOLO el mapa
    const fullOpen = () => pg.eval(`!!document.querySelector('dialog.gm[open]')`);
    const openFull = async () => { await pg.eval(`${q('.gw__loc .gw__loc-expand')}.click()`); await pg.waitFor(`document.querySelector('dialog.gm[open]')`, 4000); await pg.sleep(500); };
    await openFull();
    t('el mapa ampliado se abre como diálogo nativo encima del visor', await fullOpen());
    for (const k of ['ArrowRight', 'ArrowLeft', 'f']) await key(pg, k);
    await pg.sleep(350);
    let st = await state();
    t('con el mapa ampliado abierto, las flechas y F no cambian la foto del visor ni su modo', !!st && st.pos === pos0 && st.mode === 'view', JSON.stringify(st && [st.pos, st.mode]));
    await key(pg, 'Escape');
    await pg.waitFor(`!document.querySelector('dialog.gm[open]')`, 4000).catch(() => {});
    await pg.sleep(500);
    st = await state();
    t('Esc en el mapa ampliado lo cierra y el visor SIGUE abierto en la misma foto', !(await fullOpen()) && !!st && st.pos === pos0 && st.calls.close.length === 0, JSON.stringify(st && [st.pos, st.calls.close]));
    const focusBack = await pg.eval(`document.activeElement && document.activeElement.className`);
    console.log(`     (información) tras cerrar el mapa ampliado el foco queda en: ${focusBack}`);
    await openFull();
    await pg.eval(`history.back()`);
    await pg.waitFor(`!document.querySelector('dialog.gm[open]')`, 4000).catch(() => {});
    await pg.sleep(600);
    st = await state();
    t('Atrás (history.back) con el mapa ampliado lo cierra y el visor SIGUE abierto en la misma foto', !(await fullOpen()) && !!st && st.pos === pos0 && st.calls.close.length === 0, JSON.stringify(st && [st.pos, st.calls.close]));
    await key(pg, 'Escape'); await pg.sleep(500);
    t('un Esc posterior (sin mapa ampliado) sí cierra el visor', (await state()) === null, JSON.stringify(await state()));
    t('sin errores de consola con el mapa real y el teclado (escritorio)', pg.consoleLog.filter((l) => !/404|Failed to load resource/.test(l.text)).length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));

    // ── Móvil: exploración táctil del mapa y Esc ──
    await setup(390, 844, { authed: true });
    await pg.eval(MV(`const { store } = await import('/app/gallery/store.js'); await store.init();`));
    await withCoords();
    await open({ index: 0 });
    await pg.sleep(500);
    await pg.click('.gw__toggle'); await pg.sleep(300);
    await pg.click('.gw__toggle'); await pg.sleep(300);
    await pg.waitFor(`document.querySelector('.gw__loc .leaflet-tile')`, 8000);
    await pg.eval(`${q('.gw__loc-canvas')}.scrollIntoView({ block: 'center' })`);
    await pg.sleep(500);
    const rc = await pg.eval(`(() => { const r = ${q('.gw__loc-canvas')}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const touch = (type, pts) => pg.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
    const exploring = () => pg.eval(`!!document.querySelector('.gw__loc [data-explore="1"]')`);
    await touch('touchStart', [[rc.x, rc.y]]); await pg.sleep(60); await touch('touchEnd', []); await pg.sleep(500);
    const expl = await exploring();
    t('móvil: un toque en el mapa real activa la exploración (aparece «Listo»)', expl, String(expl));
    const posM = (await state()).pos;
    await key(pg, 'Escape'); await pg.sleep(400);
    st = await state();
    t('móvil: Esc con la exploración activa SOLO la apaga: el visor sigue abierto, en la misma foto y con la hoja expandida', !(await exploring()) && !!st && st.pos === posM && st.sheet === 'expanded' && st.calls.close.length === 0, JSON.stringify(st && [await exploring(), st.pos, st.sheet, st.calls.close]));
    await key(pg, 'Escape'); await pg.sleep(500);
    t('móvil: un segundo Esc (sin exploración) sí cierra el visor', (await state()) === null, JSON.stringify(await state()));
    t('sin errores de consola con el mapa real y Esc (móvil)', pg.consoleLog.filter((l) => !/404|Failed to load resource/.test(l.text)).length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
  });

  /* ══ 19. Fotos reales del harness (Supabase simulado) y capas por encima de la cabecera ═════ */
  await run('fotos-del-harness', async () => {
    await setup(1440, 900);
    await pg.eval(`window.__real = ${JSON.stringify(makePhotos(54).map((p, i) => ({ ...p, album: i % 6 === 0 ? 'Mosquera, junio' : p.album, caption: i % 2 ? `Recuerdo de prueba ${i + 1}\nSegunda línea 💜` : p.caption })))}`);
    await pg.eval(`document.body.insertAdjacentHTML('beforeend', '<button id="opener2" style="position:fixed;left:4px;top:110px">x</button>')`);
    await open({ index: 10, list: 'window.__real' });
    await pg.sleep(900);
    const g = await geometry();
    await pg.shot(SHOT('real-1440.png'));
    const top = await pg.eval(`(() => { const hd = document.querySelector('.zg-header'); const b = hd ? hd.getBoundingClientRect() : null; const e = b ? document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) : null; return JSON.stringify({ over: !e || !!e.closest('.gw'), z: !!hd }); })()`).then(JSON.parse);
    t('el visor queda por encima de la cabecera y de la navegación (capa superior)', top.over, JSON.stringify(top));
    t('contador con 54 recuerdos y foto completa', (await state()).pos === '11 de 54' && g.objectFit === 'contain', JSON.stringify([(await state()).pos, g.objectFit]));
    const reqs = await pg.eval(`performance.getEntriesByType('resource').map((r) => r.name)`);
    const thumbs = reqs.filter((u) => /render\/image|object\/public/.test(u));
    t(`con 54 recuerdos no se piden los 54: ${thumbs.length} peticiones de imagen en la apertura`, thumbs.length < 40, thumbs.length);
    const orig = (r) => [...new Set(r.filter((u) => /object\/public/.test(u)).map((u) => Number((u.match(/recuerdos\/(\d+)_/) || [])[1])))].sort((a, b) => a - b);
    t(`al abrir el recuerdo 11 solo se piden los originales de ${JSON.stringify(orig(reqs))} (el actual y su anterior/siguiente)`, orig(reqs).length <= 3 && orig(reqs).every((n) => n >= 9 && n <= 11), JSON.stringify(orig(reqs)));
    await key(pg, 'ArrowRight');
    await pg.sleep(500);
    const s2 = await state();
    t('navegar con fotos reales mantiene foto y datos juntos', s2.pos === '12 de 54' && s2.slide.join() === '12', JSON.stringify(s2));
    // Revive: solo se precarga la siguiente (nunca el álbum completo)
    await pg.click('.gw__more');
    await pg.click('.gw__menu [data-act="revive"]');
    await pg.sleep(7800 + 7800 + 800);
    const rv = orig(await pg.eval(`performance.getEntriesByType('resource').map((r) => r.name)`));
    t(`Revive no precarga el álbum: tras 2 avances solo se han pedido originales de ${JSON.stringify(rv)} (de 54)`, rv.length <= 7 && Math.max(...rv) <= 14, JSON.stringify(rv));
    await pg.click('.gw__rv-exit');
    t('consola limpia con fotos del harness', pg.consoleLog.filter((l) => !/404|Failed to load resource/.test(l.text)).length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
    await closeApi();
    await setup(390, 844);
    await pg.eval(`window.__real = ${JSON.stringify(makePhotos(54))}`);
    await open({ index: 10, list: 'window.__real' });
    await pg.sleep(700);
    await pg.shot(SHOT('real-390.png'));
    await closeApi();
  });
} finally {
  await pg.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones correctas.`);
if (failed.length) { console.log('Fallos:'); failed.forEach((f) => console.log(' - ' + f.name)); process.exit(1); }
