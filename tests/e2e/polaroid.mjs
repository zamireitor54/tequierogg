// Foto impresa (Polaroid) de «Palabras para mi niña» en Inicio: reemplaza al sobre ilustrado.
// Uso:  bash tools/chrome-lock.sh node tests/e2e/polaroid.mjs
// Datos simulados y red aislada. Para no esperar 26–34 s por foto, las pruebas cambian el ritmo con los controladores que home.js exporta
// (getPolaroid().configure, getHeroRotator().configure, getMotionCoordinator().configure): no hay ganchos globales en producción.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launch, makePhotos, makeProfiles, outDir } from './lib/harness.mjs';
import { POLAROID_NOTES } from '../../app/home/polaroid.js';

const OUT = outDir('polaroid');
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + detail}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };
const NOW = '2026-12-03T10:00:00-05:00';

const home = (pg, expr) => pg.eval(`(async () => { const m = await import('/app/home/home.js'); const p = m.getPolaroid(); const r = m.getHeroRotator(); const c = m.getMotionCoordinator(); return ${expr}; })()`);
const ready = async (pg, state = 'ready') => {
  await pg.goto('/');
  await pg.waitFor(`document.querySelector('#home-msg:not([data-state=loading])') && document.querySelector('#home-polaroid[data-state="${state}"]') && document.querySelector('.home-cal__day')`, 25000);
  await pg.sleep(500);
};
const settled = (pg, kind, timeout = 9000) => pg.waitFor(`(async () => { const m = await import('/app/home/home.js'); const s = m.getPolaroid()?.state; return !!s && s.kind === '${kind}' && !s.busy; })()`, timeout);
const rowsWithDay = () => {
  const rows = makePhotos(12, {});
  rows.forEach((r, i) => { r.date = i === 0 ? '2026-11-12' : `2025-06-1${i % 9}`; });   // SOLO la primera foto es del 12-nov-2026
  return rows;
};
const pickDay = async (pg, date) => {
  const month = date.slice(0, 7);
  for (let i = 0; i < 4 && !(await pg.eval(`!!document.querySelector('.home-cal__day[data-date="${date}"]')`)); i++) {
    await pg.eval(`document.querySelector('#home-cal [data-cal="${month < '2026-12' ? 'prev' : 'next'}"]').click()`); await pg.sleep(250);
  }
  await pg.eval(`document.querySelector('.home-cal__day[data-date="${date}"]').click()`);
};

let pg = await launch({ gzip: true, photos: rowsWithDay(), profiles: makeProfiles() });
try {
  /* ── 1. Escritorio: es una Polaroid de verdad y ya no hay sobre ───────────────────────────── */
  await run('escritorio', async () => {
    await pg.viewport(1440, 900, { dpr: 1 }); await pg.prepare({ now: NOW, authed: true, session: { 'zamge-intro-seen': '1' } });
    await ready(pg);
    const info = JSON.parse(await pg.eval(`(() => {
      const f = document.querySelector('#home-polaroid'); const card = f.querySelector('.home-polaroid__card'); const ph = f.querySelector('.home-polaroid__photo');
      const note = f.querySelector('.home-polaroid__note'); const front = [...ph.querySelectorAll('img')].find((i) => i.classList.contains('is-front'));
      const cs = getComputedStyle(f); const m = new DOMMatrix(cs.transform); const cc = getComputedStyle(card);
      const r = ph.getBoundingClientRect(); const rc = card.getBoundingClientRect(); const msg = document.querySelector('#home-msg').getBoundingClientRect();
      return JSON.stringify({
        env: !!document.querySelector('.home-env, #home-msg svg.home-env'), inMsg: !!document.querySelector('#home-msg #home-polaroid'),
        tilt: Math.atan2(m.b, m.a) * 180 / Math.PI, bg: cc.backgroundColor, pad: [cc.paddingTop, cc.paddingLeft], shadow: cc.boxShadow, noteFont: getComputedStyle(note).fontFamily,
        noteSize: parseFloat(getComputedStyle(note).fontSize), aspect: r.width / r.height, cardW: rc.width, cardH: rc.height,
        loaded: !!front && front.complete && front.naturalWidth > 0, src: front?.currentSrc || '', alt: front?.alt || '', note: note.textContent, kind: f.dataset.kind, layers: ph.querySelectorAll('img').length,
        inside: rc.left >= msg.left && rc.right <= msg.right + 1 && rc.top >= msg.top - 4,
        scriptFont: getComputedStyle(document.documentElement).getPropertyValue('--zg-font-script').trim(),
      });
    })()`));
    t('ya no hay sobre ilustrado: en su lugar hay una foto impresa dentro de la tarjeta del mensaje', !info.env && info.inMsg);
    t('borde blanco de Polaroid (relleno de unos 6 px) y sombra suave', info.bg === 'rgb(255, 255, 255)' && parseFloat(info.pad[0]) >= 5 && parseFloat(info.pad[1]) >= 5 && info.shadow !== 'none', JSON.stringify([info.bg, info.pad, info.shadow]));
    t('ligera inclinación (entre 1° y 6°)', Math.abs(info.tilt) >= 1 && Math.abs(info.tilt) <= 6, String(info.tilt));
    t('dedicatoria a mano (tipografía manuscrita del sistema) legible (≥ 18 px)', info.scriptFont && info.noteFont.includes(info.scriptFont.split(',')[0].replace(/["']/g, '')) && info.noteSize >= 18, JSON.stringify([info.noteFont, info.noteSize, info.scriptFont]));
    t('la foto es casi cuadrada (proporción 10:11) y se ve cargada', info.aspect > 0.88 && info.aspect < 0.95 && info.loaded, JSON.stringify([info.aspect, info.loaded]));
    t('sin foto propia del día elegido (hoy), sale un recuerdo SIN fecha: pie corto, sin números', info.kind === 'memory' && /\S/.test(info.note) && !/\d/.test(info.note) && /polaroid-[a-z]+-\d+\.webp/.test(info.src), JSON.stringify([info.kind, info.note, info.src]));
    t('texto alternativo honesto (no afirma una fecha)', info.alt.length > 10 && !/\d{4}|ese día/.test(info.alt), info.alt);
    t('dos capas como máximo', info.layers === 2, String(info.layers));
    t('la Polaroid cabe dentro de la tarjeta', info.inside, JSON.stringify([info.cardW, info.cardH]));
    const same = await home(pg, 'JSON.stringify({ pol: p.state.id, hero: r.state.id, next: r.state.upcomingId })');
    const s = JSON.parse(same);
    t('nunca es la misma foto que la portada (ni la que la portada mostrará enseguida)', s.pol !== s.hero && s.pol !== s.next, same);
    await pg.shot(`${OUT}/escritorio-1440.png`, {});
  });

  /* ── 2. Coordinación con la portada: nunca igual, nunca a la vez, ritmos distintos ────────── */
  await run('coordinación', async () => {
    await ready(pg);
    await home(pg, `(c.configure({ minGapMs: 0 }), r.configure({ visibleMs: 700, fadeMs: 250 }), p.configure({ visibleMs: 900, fadeMs: 250, firstMs: 900 }), true)`);
    await pg.eval(`(() => { window.__tr = []; clearInterval(window.__trT); window.__trT = setInterval(async () => { const m = await import('/app/home/home.js'); const h = m.getHeroRotator().state; const q = m.getPolaroid().state; window.__tr.push([h.id, q.id, h.busy, q.busy, q.kind]); }, 40); })()`);
    await pg.sleep(9000);
    const tr = JSON.parse(await pg.eval('JSON.stringify(window.__tr)'));
    await pg.eval('clearInterval(window.__trT)');
    const heroIds = new Set(tr.map((x) => x[0])); const polIds = new Set(tr.map((x) => x[1]));
    t(`en ${tr.length} muestras, el Polaroid y la portada NUNCA muestran la misma foto`, tr.length > 60 && tr.every((x) => x[0] !== x[1]), JSON.stringify(tr.find((x) => x[0] === x[1])));
    t('ambos cambiaron de foto durante la prueba (la portada y el Polaroid)', heroIds.size >= 3 && polIds.size >= 3, `${heroIds.size} / ${polIds.size}`);
    t('nunca hay dos transiciones fotográficas a la vez (mismo coordinador)', tr.every((x) => !(x[2] && x[3])), JSON.stringify(tr.find((x) => x[2] && x[3])));
    t('los recuerdos siguen siendo recuerdos (sin fecha) mientras el día elegido no tiene foto', tr.every((x) => x[4] === 'memory'));
    const pol = JSON.parse(await pg.eval(`(() => { const note = document.querySelector('.home-polaroid__note').textContent; return JSON.stringify({ note, layers: document.querySelectorAll('.home-polaroid__photo img').length, front: document.querySelectorAll('.home-polaroid__photo img.is-front').length }); })()`));
    t('tras muchas rotaciones siguen existiendo solo dos capas y una visible', pol.layers === 2 && pol.front === 1, JSON.stringify(pol));
    // Pausa compartida: la pausa de la portada detiene también el Polaroid
    await home(pg, '(c.setPaused(true), true)');
    await pg.sleep(300);
    const a = await home(pg, 'p.state.id'); await pg.sleep(2500); const b = await home(pg, 'p.state.id');
    t('la pausa de la persona detiene también el Polaroid (misma pausa compartida)', a === b && !(await home(pg, 'p.state.playing')), `${a} → ${b}`);
    await home(pg, '(c.setPaused(false), true)');
  });

  /* ── 3. La fecha elegida: foto real de ese día o un recuerdo sin fecha ────────────────────── */
  await run('fecha elegida', async () => {
    await pg.prepare({ now: NOW, authed: true, session: { 'zamge-intro-seen': '1' } });
    await ready(pg);
    await home(pg, `(p.configure({ visibleMs: 600000, firstMs: 600000 }), true)`);
    pg.clearRequests();
    await pickDay(pg, '2026-11-12');
    await settled(pg, 'day');
    const day = JSON.parse(await pg.eval(`(() => { const f = document.querySelector('#home-polaroid'); const front = f.querySelector('img.is-front'); return JSON.stringify({ note: f.querySelector('.home-polaroid__note').textContent, alt: front.alt, src: front.currentSrc, ok: front.naturalWidth > 0, sel: document.querySelector('.home-cal__day.is-selected')?.dataset.date }); })()`));
    t('el 12-nov-2026 tiene una foto real: la Polaroid la muestra y el pie dice la fecha', day.sel === '2026-11-12' && day.note === '12 nov 2026' && day.ok && /\/storage\/v1\//.test(day.src), JSON.stringify(day));
    t('el texto alternativo de la foto de un día dice que es de ese día', /de ese día/.test(day.alt), day.alt);
    t('una sola consulta de solo lectura para esa fecha (rango [día, día siguiente))', pg.find({ method: 'GET', path: /rest\/v1\/photos\?.*date=gte\.2026-11-12&date=lt\.2026-11-13/ }).length === 1 && pg.writes().length === 0, JSON.stringify(pg.find({ path: /rest\/v1\/photos/ }).map((r) => r.search)));
    await pg.shot(`${OUT}/dia-con-foto-1440.png`, {});

    await pickDay(pg, '2026-11-13');
    await settled(pg, 'memory');
    const mem = JSON.parse(await pg.eval(`(() => { const f = document.querySelector('#home-polaroid'); return JSON.stringify({ note: f.querySelector('.home-polaroid__note').textContent, src: f.querySelector('img.is-front').currentSrc, sel: document.querySelector('.home-cal__day.is-selected')?.dataset.date }); })()`));
    t('el 13-nov-2026 no tiene foto: vuelve un recuerdo y ya no afirma ninguna fecha', mem.sel === '2026-11-13' && !/\d/.test(mem.note) && /polaroid-[a-z]+-\d+\.webp/.test(mem.src), JSON.stringify(mem));

    const before = pg.find({ path: /rest\/v1\/photos\?.*date=gte\.2026-11-12/ }).length;
    await pickDay(pg, '2026-11-12');
    await settled(pg, 'day');
    t('volver a una fecha ya consultada no repite la consulta (caché por fecha)', pg.find({ path: /rest\/v1\/photos\?.*date=gte\.2026-11-12/ }).length === before, `${before} → ${pg.find({ path: /rest\/v1\/photos\?.*date=gte\.2026-11-12/ }).length}`);
    // La foto de un día no rota por su cuenta
    await home(pg, `(c.configure({ minGapMs: 0 }), p.configure({ visibleMs: 500, firstMs: 500 }), true)`);
    await pg.sleep(3000);
    t('la foto real de un día no rota sola (solo lo hacen los recuerdos)', (await home(pg, 'p.state.kind')) === 'day' && !(await home(pg, 'p.state.playing')));
    // Hoy otra vez (sin foto): vuelve un recuerdo
    await pg.eval(`document.querySelector('#home-msg-back')?.click()`);
    await settled(pg, 'memory');
    t('«Volver a hoy» devuelve un recuerdo sin fecha', true);
  });

  /* ── 4. Si la consulta del día falla, nada se rompe ───────────────────────────────────────── */
  await run('consulta fallida', async () => {
    await pg.prepare({ now: NOW, authed: true, session: { 'zamge-intro-seen': '1' } });
    pg.failNext(/rest\/v1\/photos\?.*date=gte/, { status: 500, times: 3 });
    await ready(pg);
    await pickDay(pg, '2026-11-12');
    await pg.sleep(1500);
    const fs0 = await home(pg, 'JSON.stringify([p.state, document.querySelector("#home-polaroid").dataset.state, document.querySelector("#home-polaroid").dataset.kind, document.querySelector(".home-cal__day.is-selected")?.dataset.date])');
    t('con la consulta del día caída la Polaroid conserva un recuerdo (nunca queda vacía)', /"ready","memory"/.test(fs0), fs0 + ' ' + JSON.stringify(pg.find({ path: /rest\/v1\/photos\?.*date=gte/ }).map((r) => [r.search, r.status])));
    pg.clearFailures();
  });

  /* ── 5. Movimiento reducido: sin rotación automática ni fundidos ──────────────────────────── */
  await run('movimiento reducido', async () => {
    await pg.prepare({ now: NOW, authed: true, session: { 'zamge-intro-seen': '1' }, reducedMotion: true });
    await ready(pg);
    await home(pg, `(c.configure({ minGapMs: 0 }), p.configure({ visibleMs: 400, firstMs: 400 }), true)`);
    const a = await home(pg, 'p.state.id'); await pg.sleep(3000); const b = await home(pg, 'p.state.id');
    t('con movimiento reducido el Polaroid no rota solo', a === b && !(await home(pg, 'p.state.playing')), `${a} → ${b}`);
    t('y la foto se ve (instantánea, sin fundido)', await pg.eval(`document.querySelector('#home-polaroid img.is-front').naturalWidth > 0`));
  });

  /* ── 6. Salir de Inicio detiene todo ──────────────────────────────────────────────────────── */
  await run('ciclo de vida', async () => {
    await pg.prepare({ now: NOW, authed: true, session: { 'zamge-intro-seen': '1' } });
    await ready(pg);
    await home(pg, `(c.configure({ minGapMs: 0 }), p.configure({ visibleMs: 900, firstMs: 900 }), true)`);
    await pg.sleep(1200);
    await pg.eval(`location.hash = '#/recuerdos'`); await pg.sleep(1500);
    const a = await home(pg, 'p.state.id'); const playing = await home(pg, 'p.state.playing'); await pg.sleep(2500); const b = await home(pg, 'p.state.id');
    t('al salir de Inicio el Polaroid se detiene (sin temporizador ni cambios)', a === b && playing === false, `${a} → ${b} · playing=${playing}`);
    await pg.eval(`location.hash = '#/'`); await pg.sleep(2500);
    t('al volver a Inicio se reanuda sin duplicar capas ni temporizadores', (await pg.eval(`document.querySelectorAll('#home-polaroid .home-polaroid__photo img').length`)) === 2);
  });

  /* ── 7. Móvil y tablet: composición, sin desbordes y pie en una línea ─────────────────────── */
  for (const [w, h] of [[320, 640], [360, 780], [390, 844], [430, 932], [768, 1024], [1024, 768], [1920, 1080]]) {
    await run(`ancho ${w}`, async () => {
      await pg.viewport(w, h, { dpr: w < 700 ? 3 : 1, mobile: w < 700 }); await pg.prepare({ now: NOW, authed: true, session: { 'zamge-intro-seen': '1' } });
      await ready(pg);
      const g = JSON.parse(await pg.eval(`(() => {
        const q = (s) => document.querySelector(s)?.getBoundingClientRect(); const f = q('#home-polaroid'); const card = q('.home-polaroid__card'); const msg = q('#home-msg'); const title = q('#home-msg-title'); const label = q('.home-msg__label');
        const note = document.querySelector('.home-polaroid__note'); const cta = q('#home-msg-cta'); const text = q('#home-msg-text');
        const over = (a, b) => a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        return JSON.stringify({ w: card.width, h: card.height, msgH: msg.height, noteOneLine: ${JSON.stringify(POLAROID_NOTES)}.every((n) => { note.textContent = n; return note.scrollWidth <= note.clientWidth + 1; }), noteH: note.getBoundingClientRect().height,
          noX: document.documentElement.scrollWidth <= innerWidth, inMsg: card.left >= msg.left && card.right <= msg.right && card.top >= msg.top - 6,
          hitsTitle: over(card, title), hitsLabel: over(card, label), hitsText: over(card, text), hitsCta: over(card, cta), state: document.querySelector('#home-polaroid').dataset.state });
      })()`));
      t(`${w}: la Polaroid está dentro de la tarjeta, sin desborde horizontal`, g.noX && g.inMsg, JSON.stringify(g));
      t(`${w}: no tapa el rótulo, el título, el texto ni el botón`, !g.hitsTitle && !g.hitsLabel && !g.hitsText && !g.hitsCta, JSON.stringify(g));
      t(`${w}: todos los pies manuscritos caben en una línea`, g.noteOneLine && g.noteH > 12, JSON.stringify([g.noteOneLine, g.noteH]));
      t(`${w}: tamaño razonable (${Math.round(g.w)} × ${Math.round(g.h)} px)`, g.w >= 90 && g.w <= 260 && g.h / g.w > 1.15 && g.h / g.w < 1.45, JSON.stringify([g.w, g.h]));
      await pg.shot(`${OUT}/inicio-${w}.png`, {});
    });
  }

  /* ── 8. Sin sesión guardada Inicio no consulta la tabla de fotos (regla de rendimiento): solo alterna los recuerdos ── */
  await run('sin sesión', async () => {
    await pg.viewport(1440, 900, { dpr: 1 }); await pg.prepare({ now: NOW, authed: false, session: { 'zamge-intro-seen': '1' } });
    pg.clearRequests();
    await ready(pg);
    await pickDay(pg, '2026-11-12');
    await pg.sleep(1200);
    t('sin sesión no hay NINGUNA consulta a la tabla de fotos y la Polaroid muestra un recuerdo', pg.find({ path: /rest\/v1\/photos/ }).length === 0 && (await pg.eval(`document.querySelector('#home-polaroid').dataset.kind`)) === 'memory', JSON.stringify(pg.find({ path: /rest\/v1\/photos/ }).map((r) => r.search)));
  });

  t('consola sin errores', !pg.consoleLog.some((c) => ['exception', 'error'].includes(c.kind) && !/Failed to load resource|net::ERR/.test(c.text || '')), JSON.stringify(pg.consoleLog.filter((c) => ['exception', 'error'].includes(c.kind)).slice(0, 3)));
} finally { await pg.close(); }

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} comprobaciones correctas${failed ? ` · ${failed} fallan` : ''}`);
process.exit(failed ? 1 : 0);
