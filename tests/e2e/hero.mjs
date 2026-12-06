// Pruebas de la portada de Inicio (Misión 03): foto aleatoria, rotación con bolsa, fundido, controles compactos y dedicatorias.
// Uso:  node tests/e2e/hero.mjs
// Datos simulados y red aislada. Para no esperar 10–12 s por foto, las pruebas cambian el ritmo con los controladores que
// home.js exporta (getHeroRotator().configure, getMotionCoordinator().configure): no hay ganchos globales en producción.
import { launch } from './lib/harness.mjs';

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + detail}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };

const home = (pg, expr) => pg.eval(`(async () => { const m = await import('/app/home/home.js'); const r = m.getHeroRotator(); const c = m.getMotionCoordinator(); return ${expr}; })()`);
const homeReady = async (pg) => { await pg.goto('/'); await pg.waitFor("document.querySelector('.home-photo__pause') && document.querySelector('#home-time-sub').textContent.trim() && document.querySelector('#home-photo-caption').textContent.trim()", 15000); await pg.sleep(500); };
const front = "[...document.querySelectorAll('.home-photo__stage img')].find((i) => i.classList.contains('is-front'))";
const idle = (pg) => pg.waitFor(`(async () => { const m = await import('/app/home/home.js'); return !m.getHeroRotator().state.busy; })()`, 8000);
const fast = (pg, visibleMs = 600, fadeMs = 250) => home(pg, `(c.configure({ minGapMs: 0 }), r.configure({ visibleMs: ${visibleMs}, fadeMs: ${fadeMs} }), true)`);

let pg = await launch({ gzip: true });
try {
  /* ── 1. Estado inicial: foto al azar, controles compactos, dedicatoria ─────────────────────── */
  await run('inicio', async () => {
    await pg.viewport(1440, 900, { dpr: 1 }); await pg.prepare({});
    await homeReady(pg);
    const info = JSON.parse(await pg.eval(`(async () => {
      const { HERO_PHOTOS } = await import('/app/config.js');
      const img = document.querySelector('#home-hero-img');
      const heroUrls = performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /\\/hero-[a-z]+-\\d+\\.webp/.test(n));
      const frame = document.querySelector('.home-photo__frame').getBoundingClientRect();
      const ctl = document.querySelector('.home-photo__controls').getBoundingClientRect();
      const cap = document.querySelector('#home-photo-caption');
      return JSON.stringify({
        n: HERO_PHOTOS.length, id: img.dataset.heroId, known: HERO_PHOTOS.some((p) => p.id === img.dataset.heroId),
        current: img.currentSrc.includes('hero-' + img.dataset.heroId), distinct: [...new Set(heroUrls)].length,
        alt: img.alt, pos: img.style.objectPosition,
        dots: document.querySelectorAll('.home-photo__dot').length,
        buttons: [...document.querySelectorAll('.home-photo__controls button')].map((b) => b.className.replace('home-photo__btn ', '')),
        centerOffset: Math.abs((ctl.left + ctl.width / 2) - (frame.left + frame.width / 2)),
        inside: ctl.left >= frame.left && ctl.right <= frame.right && ctl.bottom <= frame.bottom + 1,
        caption: cap.textContent, capClass: cap.className,
      });
    })()`));
    t('hay una colección amplia de fotos (8 o más)', info.n >= 8, String(info.n));
    t('la primera foto es de la colección y coincide con la que se ve (id, archivo, texto alternativo y foco)', info.known && info.current && info.alt.length > 10 && info.pos !== '', JSON.stringify(info));
    t('la carga inicial solo descarga UNA foto de la portada (la siguiente no se pide aún)', info.distinct === 1, String(info.distinct));
    t('ya no hay puntos: controles compactos «anterior · pausa · siguiente»', info.dots === 0 && JSON.stringify(info.buttons) === '["home-photo__prev","home-photo__pause","home-photo__next"]', JSON.stringify(info.buttons));
    t('los controles están centrados y dentro del marco', info.centerOffset < 3 && info.inside, JSON.stringify(info));
    const gaps = JSON.parse(await pg.eval("JSON.stringify((() => { const c = document.querySelector('#home-photo-caption'); const k = document.querySelector('.home-photo__controls'); return { gap: k.offsetTop - (c.offsetTop + c.offsetHeight), btn: [...k.querySelectorAll('button')].map((b) => [b.offsetWidth, b.offsetHeight]), hit: getComputedStyle(k.querySelector('button'), '::after').inset }; })())"));
    t('entre la dedicatoria y los controles hay entre 6 y 8 px', gaps.gap >= 6 && gaps.gap <= 8, JSON.stringify(gaps));
    t('la dedicatoria aparece con su corazón y ya no está oculta', /♡$/.test(info.caption) && !info.capClass.includes('is-swapping'), JSON.stringify(info));
    t('botón de pausa accesible (nombre y estado)', await pg.eval("(() => { const b = document.querySelector('.home-photo__pause'); return /Pausar/.test(b.getAttribute('aria-label')) && b.getAttribute('aria-pressed') === 'false'; })()"));
    t('«anterior» está desactivado al inicio (aún no hay foto previa)', await pg.eval("document.querySelector('.home-photo__prev').disabled === true && document.querySelector('.home-photo__next').disabled === false"));
    t('hay una sola capa visible y la otra oculta (dos capas como máximo)', await pg.eval("document.querySelectorAll('.home-photo__stage img').length === 2 && document.querySelectorAll('.home-photo__stage img.is-front').length === 1"));
    await pg.sleep(2500);
    t('con el ritmo real (10–12 s) no cambia de foto en los primeros segundos', (await home(pg, 'r.state.history.length')) === 1);
  });

  /* ── 1b. La primera foto cambia de una visita a otra (y nunca repite la anterior) ───────────── */
  await run('arranque aleatorio', async () => {
    const ids = [];
    for (let i = 0; i < 9; i++) {
      await pg.goto('/'); await pg.waitFor("document.querySelector('#home-hero-img') && document.querySelector('#home-hero-img').dataset.heroId", 15000);
      ids.push(await pg.eval("document.querySelector('#home-hero-img').dataset.heroId"));
    }
    t('al entrar sale una foto distinta cada vez (≥ 4 distintas en 9 visitas)', new Set(ids).size >= 4, ids.join(','));
    t('nunca empieza dos veces seguidas con la misma foto', ids.every((id, i) => i === 0 || id !== ids[i - 1]), ids.join(','));
  });

  /* ── 2. Crossfade: sin hueco, sin saltos de tamaño, texto coherente ─────────────────────────── */
  await run('crossfade', async () => {
    await homeReady(pg);
    const rect0 = JSON.parse(await pg.eval("JSON.stringify((() => { const r = document.querySelector('.home-photo__frame').getBoundingClientRect(); return [r.width, r.height]; })())"));
    await fast(pg, 700, 700);
    const samples = [];
    for (let i = 0; i < 60; i++) {
      samples.push(JSON.parse(await pg.eval(`JSON.stringify((() => {
        const imgs = [...document.querySelectorAll('.home-photo__stage img')];
        const fr = document.querySelector('.home-photo__frame').getBoundingClientRect();
        return { ops: imgs.map((i) => +getComputedStyle(i).opacity), w: fr.width, h: fr.height, sx: document.documentElement.scrollWidth };
      })())`)));
      await pg.sleep(45);
    }
    t('el cambio de foto es una transición gradual de opacidad (se observan valores intermedios)', samples.some((s) => s.ops.some((o) => o > 0.05 && o < 0.95)), JSON.stringify(samples.slice(0, 2)));
    t('siempre hay una capa completamente opaca (nunca se ve el fondo ni un instante en blanco)', samples.every((s) => s.ops.some((o) => o >= 0.999)));
    t('el marco no cambia de tamaño durante la rotación', samples.every((s) => Math.abs(s.w - rect0[0]) < 0.6 && Math.abs(s.h - rect0[1]) < 0.6), JSON.stringify([rect0, samples.find((s) => Math.abs(s.h - rect0[1]) >= 0.6)]));
    t('no aparece desplazamiento horizontal', samples.every((s) => s.sx <= 1440));
    t('la rotación avanza sola entre fotos', (await home(pg, 'r.state.history.length')) >= 2);
    await pg.click('.home-photo__pause');
    await idle(pg); await pg.sleep(500);
    const s = JSON.parse(await pg.eval(`(async () => { const { HERO_PHOTOS } = await import('/app/config.js'); const f = ${front}; const m = await import('/app/home/home.js'); const id = m.getHeroRotator().state.id; const p = HERO_PHOTOS.find((x) => x.id === id); return JSON.stringify({ ok: f.currentSrc.includes('hero-' + id + '-') && f.alt === p.alt, hidden: [...document.querySelectorAll('.home-photo__stage img')].filter((i) => i !== f).map((i) => i.getAttribute('aria-hidden')) }); })()`));
    t('la foto visible, su texto alternativo y el estado interno corresponden a la misma foto', s.ok && s.hidden.every((h) => h === 'true'), JSON.stringify(s));
  });

  /* ── 3. Bolsa aleatoria: recorre toda la colección antes de repetir, sin repeticiones seguidas ── */
  await run('bolsa', async () => {
    await homeReady(pg);
    await home(pg, '(c.setPaused(true), true)');           // pausa: solo se avanza con «siguiente» (rápido y determinista)
    const out = JSON.parse(await pg.eval(`(async () => {
      const m = await import('/app/home/home.js'); const r = m.getHeroRotator(); const { HERO_PHOTOS } = await import('/app/config.js');
      r.configure({ fadeMs: 0 });
      const seq = [r.state.id];
      for (let i = 0; i < HERO_PHOTOS.length * 2 + 1; i++) {
        r.next();
        for (let k = 0; k < 100 && (r.state.busy || r.state.id === seq[seq.length - 1]); k++) await new Promise((ok) => setTimeout(ok, 30));
        seq.push(r.state.id);
      }
      return JSON.stringify({ seq, n: HERO_PHOTOS.length });
    })()`));
    const n = out.n;
    const cycle1 = out.seq.slice(0, n); const cycle2 = out.seq.slice(n, 2 * n);
    t('recorre las ' + n + ' fotos antes de repetir ninguna (primer ciclo completo)', new Set(cycle1).size === n, out.seq.join(','));
    t('el segundo ciclo vuelve a recorrer toda la colección (nuevo orden)', new Set(cycle2).size === n, out.seq.join(','));
    t('nunca hay dos fotos iguales seguidas, tampoco al cambiar de ciclo', out.seq.every((id, i) => i === 0 || id !== out.seq[i - 1]), out.seq.join(','));
    t('el orden del segundo ciclo es nuevo (se baraja otra vez)', cycle1.join() !== cycle2.join() || n < 3, out.seq.join(','));
  });

  /* ── 4. Controles manuales: anterior, siguiente, pausa ──────────────────────────────────────── */
  await run('manual', async () => {
    await homeReady(pg);
    await fast(pg, 600, 200);
    await pg.click('.home-photo__pause');
    await idle(pg); await pg.sleep(300);
    const paused = JSON.parse(await home(pg, 'JSON.stringify({ s: r.state, label: document.querySelector(".home-photo__pause").getAttribute("aria-label"), pressed: document.querySelector(".home-photo__pause").getAttribute("aria-pressed") })'));
    t('pausar detiene el temporizador y actualiza el botón (aria-pressed y nombre)', paused.s.paused === true && paused.s.playing === false && paused.pressed === 'true' && /Reanudar/.test(paused.label), JSON.stringify(paused));
    const before = await home(pg, 'r.state.id');
    await pg.sleep(1800);
    t('en pausa la foto no cambia sola', (await home(pg, 'r.state.id')) === before);
    const upcoming = await home(pg, 'r.state.upcoming');
    await pg.click('.home-photo__next');
    await idle(pg); await pg.sleep(350);
    const afterNext = JSON.parse(await home(pg, 'JSON.stringify({ id: r.state.id, cursor: r.state.cursor, prevDisabled: document.querySelector(".home-photo__prev").disabled })'));
    t('«siguiente» muestra la foto que ya estaba preparada y mantiene la pausa', afterNext.id !== before && (await home(pg, 'r.state.paused')) === true && afterNext.cursor === 1 && afterNext.prevDisabled === false, JSON.stringify({ afterNext, upcoming }));
    await pg.click('.home-photo__prev');
    await idle(pg); await pg.sleep(350);
    t('«anterior» vuelve a la foto anterior y la desactiva en la primera', (await home(pg, 'r.state.id')) === before && await pg.eval("document.querySelector('.home-photo__prev').disabled === true"));
    await pg.click('.home-photo__next'); await idle(pg); await pg.sleep(300);
    const again = await home(pg, 'r.state.id');
    await pg.click('.home-photo__prev'); await idle(pg); await pg.sleep(300);
    await pg.click('.home-photo__next'); await idle(pg); await pg.sleep(300);
    t('al avanzar de nuevo tras retroceder se vuelve a la misma foto (historial coherente)', (await home(pg, 'r.state.id')) === again);
    await pg.click('.home-photo__pause');
    await pg.sleep(2600);
    t('reanudar vuelve a rotar', (await home(pg, 'r.state.history.length')) > 2 || (await home(pg, 'r.state.id')) !== again);
  });

  /* ── 5. Dedicatorias: independientes de la foto, cambian a la vez, siempre en una línea ─────── */
  await run('dedicatorias', async () => {
    for (const [w, h] of [[320, 640], [390, 844], [768, 1024], [1440, 900]]) {
      await pg.viewport(w, h, { dpr: 1, mobile: w < 700 }); await pg.prepare({}); await homeReady(pg);
      await home(pg, '(c.setPaused(true), true)');
      const out = JSON.parse(await pg.eval(`(async () => {
        const m = await import('/app/home/home.js'); const r = m.getHeroRotator(); const { DEDICATIONS } = await import('/app/home/hero-rotator.js');
        r.configure({ fadeMs: 0 });
        const cap = document.querySelector('#home-photo-caption'); const frame = document.querySelector('.home-photo__frame');
        const texts = []; const heights = []; const frames = [];
        for (let i = 0; i < 24; i++) {
          r.next();
          for (let k = 0; k < 100 && r.state.busy; k++) await new Promise((ok) => setTimeout(ok, 30));
          await new Promise((ok) => setTimeout(ok, 60));
          texts.push(cap.textContent); heights.push(cap.offsetHeight); frames.push(frame.offsetHeight);
        }
        return JSON.stringify({ texts, heights, frames, known: texts.every((x) => DEDICATIONS.includes(x.replace(/ ♡$/, ''))), hearts: texts.every((x) => x.endsWith('♡')) });
      })()`));
      t(`${w}px: todas las dedicatorias salen de la biblioteca y llevan el corazón`, out.known && out.hearts, JSON.stringify(out.texts.slice(0, 3)));
      t(`${w}px: la dedicatoria cabe siempre en una línea (el marco no cambia de altura)`, new Set(out.heights).size === 1 && new Set(out.frames).size === 1, JSON.stringify([...new Set(out.heights)]) + JSON.stringify([...new Set(out.frames)]));
      if (w === 1440) {
        t('las dedicatorias varían (≥ 12 distintas en 24 cambios) y no se repiten seguidas', new Set(out.texts).size >= 12 && out.texts.every((x, i) => i === 0 || x !== out.texts[i - 1]), String(new Set(out.texts).size));
      }
    }
  });

  /* ── 6. Se detiene al salir de Inicio, con la pestaña oculta y al no verse la foto ─────────── */
  await run('detener', async () => {
    await pg.viewport(1440, 900, { dpr: 1 }); await pg.prepare({}); await homeReady(pg);
    await fast(pg, 600, 250);
    await pg.sleep(300);
    t('en Inicio visible la rotación está activa', (await home(pg, 'r.state.playing')) === true);
    await pg.eval("location.hash = '#/tiempo'");
    await pg.waitFor("document.querySelector('[data-view=tiempo]') && !document.querySelector('[data-view=tiempo]').hidden", 15000);
    await pg.sleep(500);
    const away = await home(pg, 'r.state.id');
    t('al abandonar Inicio no queda ningún temporizador de rotación', (await home(pg, 'r.state.playing')) === false);
    await pg.sleep(1800);
    t('fuera de Inicio la foto no avanza', (await home(pg, 'r.state.id')) === away);
    await pg.eval("location.hash = '#/'");
    await pg.waitFor("!document.querySelector('[data-view=home]').hidden", 15000);
    await pg.sleep(400);
    t('al volver a Inicio la rotación se reanuda', (await home(pg, 'r.state.playing')) === true || (await home(pg, 'r.state.busy')) === true);

    // Pestaña oculta
    await pg.eval("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'));");
    await pg.sleep(300);
    t('con la pestaña oculta no hay rotación pendiente', (await home(pg, 'r.state.playing')) === false);
    await pg.eval("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));");
    await pg.sleep(300);
    t('al volver a la pestaña la rotación se reanuda', (await home(pg, 'r.state.playing')) === true || (await home(pg, 'r.state.busy')) === true);

    // Foto fuera de la pantalla (móvil, tras desplazarse)
    await pg.viewport(390, 844, { dpr: 1, mobile: true }); await pg.prepare({}); await homeReady(pg);
    await fast(pg, 600, 250);
    await pg.eval('window.scrollTo(0, document.documentElement.scrollHeight)');
    await pg.sleep(900);
    t('con la foto fuera de pantalla no hay rotación pendiente', (await home(pg, 'r.state.playing')) === false);
    // En móvil la foto va debajo del mensaje y del calendario: «volver a verla» es llevarla a la pantalla (no basta con scrollY = 0).
    await pg.eval("document.querySelector('.home-photo__stage').scrollIntoView({ block: 'center' })");
    await pg.sleep(900);
    t('al volver a ver la foto la rotación se reanuda', (await home(pg, 'r.state.playing')) === true || (await home(pg, 'r.state.busy')) === true);
  });

  /* ── 7. Foto que falla: se conserva la actual, se omite y no hay reintentos ────────────────── */
  await run('fallo', async () => {
    await pg.viewport(1440, 900, { dpr: 1 }); await pg.prepare({}); await homeReady(pg);
    const out = JSON.parse(await pg.eval(`(async () => {
      const { createHeroRotator } = await import('/app/home/hero-rotator.js');
      const clone = document.querySelector('.home-photo').cloneNode(true);
      clone.id = 'test-hero'; clone.style.cssText = 'position:fixed;top:80px;left:20px;width:420px;z-index:5';
      document.body.append(clone);
      const photos = [
        { id: 'a', src: '/img/home/hero-roja-960.webp', srcset: '/img/home/hero-roja-960.webp 960w', alt: 'a', position: '50% 50%' },
        { id: 'mala', src: '/img/home/no-existe-960.webp', srcset: '/img/home/no-existe-960.webp 960w', alt: 'mala', position: '50% 50%' },
        { id: 'c', src: '/img/home/hero-cumple-960.webp', srcset: '/img/home/hero-cumple-960.webp 960w', alt: 'c', position: '50% 50%' },
      ];
      const baseImg = clone.querySelector('#home-hero-img');
      baseImg.dataset.heroId = 'a'; baseImg.srcset = photos[0].srcset; baseImg.src = photos[0].src;
      await baseImg.decode().catch(() => {});
      const r = createHeroRotator({ root: clone, photos, timing: { visibleMs: 500, fadeMs: 200 }, dedications: { next: () => 'hola' } });
      r.start();
      const seen = [];
      const stage = clone.querySelector('.home-photo__stage');
      for (let i = 0; i < 70; i++) {
        const f = [...stage.querySelectorAll('img')].find((x) => x.classList.contains('is-front'));
        seen.push([+getComputedStyle(f).opacity, f.currentSrc.split('/').pop(), f.naturalWidth > 0]);
        await new Promise((ok) => setTimeout(ok, 80));
      }
      const state = r.state;
      const reqs = performance.getEntriesByType('resource').filter((e) => e.name.includes('no-existe')).length;
      r.destroy(); clone.remove();
      return JSON.stringify({ state, reqs, onlyGood: seen.every(([o, src, ok]) => o >= 0.999 && !src.includes('no-existe') && ok), shown: [...new Set(seen.map((s) => s[1]))] });
    })()`));
    t('una foto defectuosa se omite y queda registrada como fallida', JSON.stringify(out.state.failed) === '[1]', JSON.stringify(out));
    t('nunca se muestra una superficie vacía ni la imagen rota', out.onlyGood, JSON.stringify(out));
    t('el recurso defectuoso se pide una sola vez (sin ciclos de reintentos)', out.reqs <= 1, String(out.reqs));
    t('las fotos válidas siguen rotando entre sí', out.shown.length >= 2, JSON.stringify(out.shown));
    t('destroy() deja a la vista sin capas añadidas ni temporizadores', await pg.eval("document.querySelectorAll('.home-photo__stage img').length === 2 && !document.querySelector('#test-hero')"));
  });

  /* ── 8. Sin desbordamiento horizontal, también en pantallas muy anchas ─────────────────────── */
  await run('desbordes', async () => {
    const rows = [];
    for (const [w, h] of [[320, 640], [390, 844], [768, 1024], [1280, 720], [1440, 900], [1920, 1080], [2560, 1440]]) {
      await pg.viewport(w, h, { dpr: 1, mobile: w < 700 }); await pg.prepare({}); await homeReady(pg);
      rows.push([w, await pg.eval("JSON.stringify({ ox: document.documentElement.scrollWidth - document.documentElement.clientWidth, ctl: (() => { const f = document.querySelector('.home-photo__frame').getBoundingClientRect(); const k = document.querySelector('.home-photo__controls').getBoundingClientRect(); return k.left >= f.left && k.right <= f.right && k.bottom <= f.bottom + 1; })() })")]);
    }
    t('Inicio no tiene desbordamiento horizontal (320 a 2560 px)', rows.every(([, v]) => JSON.parse(v).ox <= 0), JSON.stringify(rows));
    t('los controles nunca sobresalen del marco (320 a 2560 px)', rows.every(([, v]) => JSON.parse(v).ctl), JSON.stringify(rows));
  });

  /* ── 9. Movimiento reducido ────────────────────────────────────────────────────────────────── */
  await pg.close();
  pg = await launch({ gzip: true });
  await run('reducido', async () => {
    await pg.viewport(1440, 900, { dpr: 1 }); await pg.prepare({ reducedMotion: true }); await homeReady(pg);
    await fast(pg, 500, 400);
    await pg.sleep(1800);
    const st = JSON.parse(await home(pg, 'JSON.stringify(r.state)'));
    t('con movimiento reducido no hay rotación automática', st.history.length === 1 && st.reduced === true && st.playing === false, JSON.stringify(st));
    t('con movimiento reducido el botón de pausa se oculta (no hay nada que pausar)', await pg.eval("document.querySelector('.home-photo__pause').hidden === true"));
    const before = await home(pg, 'r.state.id');
    await pg.click('.home-photo__next');
    await pg.sleep(250);
    t('«siguiente» sigue funcionando, sin transición animada', (await home(pg, 'r.state.id')) !== before && await pg.eval("!document.querySelector('.home-photo__stage img.is-incoming')"));
    t('sin errores de consola', !pg.consoleLog.some((c) => c.kind === 'exception' || c.kind === 'error'), JSON.stringify(pg.consoleLog.slice(-2)));
  });

  /* ── 10. Gesto táctil horizontal ───────────────────────────────────────────────────────────── */
  await pg.close();
  pg = await launch({ gzip: true });
  await run('gesto', async () => {
    await pg.viewport(390, 844, { dpr: 1, mobile: true }); await pg.prepare({}); await homeReady(pg);
    const first = await home(pg, 'r.state.id');
    await pg.eval("document.querySelector('.home-photo__stage').scrollIntoView({ block: 'center' })"); await pg.sleep(500);
    const box = JSON.parse(await pg.eval("JSON.stringify((() => { const r = document.querySelector('.home-photo__stage').getBoundingClientRect(); return [r.left + r.width * 0.7, r.top + r.height / 2]; })())"));
    const touch = async (type, x, y) => pg.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await touch('touchStart', box[0], box[1]); await touch('touchMove', box[0] - 60, box[1] + 4); await touch('touchMove', box[0] - 130, box[1] + 6); await touch('touchEnd');
    await pg.sleep(2300);
    t('deslizar horizontalmente sobre la foto cambia a la siguiente', (await home(pg, 'r.state.id')) !== first, first);
    t('el contenedor declara touch-action: pan-y (el desplazamiento vertical sigue siendo nativo)', await pg.eval("getComputedStyle(document.querySelector('.home-photo__stage')).touchAction.includes('pan-y')"));
  });

  /* ── 11. Continuidad: el cambio de foto es independiente del resto de Inicio (20 transiciones seguidas, también con scroll) ─────── */
  // Instrumentación dentro de la página: mutaciones FUERA de la portada (la foto impresa del mensaje es otra pieza que también rota: sus cambios son suyos), desplazamientos de diseño, scroll, navegaciones y estado del calendario.
  const probe = `(() => { window.__p = { outside: [], ls: 0, scroll: [Math.round(scrollY)], nav: 0, ids: [], marker: Math.random() };
    addEventListener('pagehide', () => window.__p.nav++); addEventListener('hashchange', () => window.__p.nav++); addEventListener('popstate', () => window.__p.nav++);
    addEventListener('scroll', () => window.__p.scroll.push(Math.round(scrollY)), { passive: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__p.ls += e.value; }).observe({ type: 'layout-shift', buffered: false });
    new MutationObserver((rs) => { for (const r of rs) { const el = r.target.nodeType === 1 ? r.target : r.target.parentElement; if (el && !el.closest('.home-photo, #home-polaroid')) window.__p.outside.push(r.type + ':' + (el.id || el.className || el.nodeName)); } })
      .observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    return true; })()`;
  const sweep = async (pg, n) => {
    const ids = [];
    for (let i = 0; i < n; i++) {
      const before = await home(pg, 'r.state.id');
      await pg.waitFor(`(async () => { const m = await import('/app/home/home.js'); const s = m.getHeroRotator().state; return s.id !== ${JSON.stringify(before)} && !s.busy; })()`, 12000);
      ids.push(await home(pg, 'r.state.id'));
    }
    return ids;
  };
  for (const [label, w, h, mobile, dpr] of [['escritorio 1440', 1440, 900, false, 1], ['móvil 390 con scroll', 390, 844, true, 3]]) {
    await run(`continuidad ${label}`, async () => {
      await pg.viewport(w, h, { dpr, mobile }); await pg.prepare({ session: { 'zamge-intro-seen': '1' }, now: '2026-12-03T10:00:00-05:00' }); await homeReady(pg);
      await pg.waitFor("document.querySelector('#home-msg:not([data-state=loading])') && document.querySelector('.home-cal__day')", 20000); await pg.sleep(600);
      // Una fecha elegida distinta de hoy y la portada centrada en pantalla (scroll ≠ 0): nada de eso debe cambiar con la rotación.
      await pg.eval("document.querySelector('[data-cal=prev]').click()"); await pg.sleep(600);
      await pg.eval("document.querySelector('.home-photo').scrollIntoView({ block: 'center' })"); await pg.sleep(400);
      const sel0 = await pg.eval("document.querySelector('.home-cal__day.is-selected')?.dataset.date");
      const card0 = await pg.eval("document.querySelector('#home-msg-title').textContent + '|' + document.querySelector('#home-msg-text').textContent");
      const frame0 = JSON.parse(await pg.eval("JSON.stringify((() => { const r = document.querySelector('.home-photo__frame').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), Math.round(r.top + scrollY)]; })())"));
      await fast(pg, 500, 400);
      await pg.eval(probe);
      const t0 = Date.now();
      const ids = await sweep(pg, 20);
      const p = JSON.parse(await pg.eval("JSON.stringify({ ...window.__p })"));
      const sy = await pg.eval('scrollY');
      const frame1 = JSON.parse(await pg.eval("JSON.stringify((() => { const r = document.querySelector('.home-photo__frame').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), Math.round(r.top + scrollY)]; })())"));
      t(`${label}: 20 transiciones consecutivas, cada una a una foto distinta de la anterior`, ids.length === 20 && ids.every((id, i) => id !== (i ? ids[i - 1] : null)), ids.join());
      t(`${label}: el DOM FUERA de la portada no recibió ni una mutación (Inicio no se reconstruye)`, p.outside.length === 0, JSON.stringify(p.outside.slice(0, 6)));
      t(`${label}: cero desplazamientos de diseño (CLS ≈ 0) y el marco de la foto conserva su tamaño y posición`, p.ls < 0.001 && JSON.stringify(frame0) === JSON.stringify(frame1), JSON.stringify({ ls: p.ls, frame0, frame1 }));
      t(`${label}: el scroll no se movió (${sy}) y no hubo navegación ni recarga`, new Set(p.scroll).size === 1 && p.nav === 0 && (await pg.eval('window.__p.marker')) === p.marker, JSON.stringify({ scroll: [...new Set(p.scroll)], nav: p.nav }));
      t(`${label}: el calendario elegido y la tarjeta del mensaje siguen exactamente igual`, (await pg.eval("document.querySelector('.home-cal__day.is-selected')?.dataset.date")) === sel0 && (await pg.eval("document.querySelector('#home-msg-title').textContent + '|' + document.querySelector('#home-msg-text').textContent")) === card0, sel0);
      t(`${label}: solo dos capas de imagen en toda la rotación y como mucho una petición de red por transición (sin descargas dobles)`, (await pg.eval("document.querySelectorAll('.home-photo__stage img').length")) === 2 && pg.network().list.filter((x) => /hero-[a-z0-9-]+\.webp/.test(x.url)).length <= ids.length + 3, String(pg.network().list.filter((x) => /hero-[a-z0-9-]+\.webp/.test(x.url)).length));
    });
  }

  /* ── 12. La rotación no interrumpe: lectura, ventanas abiertas, escritura, desplazamiento y dedo pulsado aplazan el cambio ─────── */
  await run('no interrumpir', async () => {
    await pg.viewport(1440, 900, { dpr: 1 }); await pg.prepare({ session: { 'zamge-intro-seen': '1' }, now: '2026-12-03T10:00:00-05:00' }); await homeReady(pg);
    await pg.waitFor("document.querySelector('#home-msg:not([data-state=loading])')", 20000);
    await fast(pg, 500, 300);
    const stays = async (label, ms = 3200) => { const id = await home(pg, 'r.state.id'); await pg.sleep(ms); return (await home(pg, 'r.state.id')) === id; };
    // 1) ventana abierta: el lector de Cartas sobre Inicio
    await pg.eval("document.querySelector('#home-msg-cta').click()"); await pg.waitFor("document.querySelector('dialog.lt-reader[open]')", 15000); await pg.sleep(500);
    t('con el lector de cartas abierto la foto de Inicio no cambia', await stays('lector'));
    await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(900);
    await pg.waitFor(`(async () => { const m = await import('/app/home/home.js'); const id = m.getHeroRotator().state.id; await new Promise((r) => setTimeout(r, 2600)); return m.getHeroRotator().state.id !== id; })()`, 15000);
    t('al cerrarlo la rotación continúa sola', true);
    // 2) escribiendo en un campo editable
    await pg.eval("(() => { const i = document.createElement('textarea'); i.id = 'zz-edit'; i.style.cssText = 'position:fixed;left:0;bottom:0;width:10px;height:10px;opacity:.01'; document.body.append(i); i.focus(); })()");
    t('con un campo de texto enfocado (escribiendo) la foto no cambia', await stays('escritura'));
    await pg.eval("document.querySelector('#zz-edit').remove()");
    // 3) desplazándose: mientras hay scroll reciente el cambio espera
    const id0 = await home(pg, 'r.state.id');
    let moved = false;
    for (let i = 0; i < 30 && !moved; i++) { await pg.eval(`window.scrollBy(0, ${i % 2 ? 40 : -40})`); await pg.sleep(150); moved = (await home(pg, 'r.state.id')) !== id0; }
    t('mientras la persona se desplaza (4,5 s de scroll continuo) la foto no cambia', !moved);
    await pg.eval('window.scrollTo(0, 0)');
    // 4) pulsando (dedo o botón del ratón abajo)
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 300, y: 300, button: 'left', clickCount: 1 });
    const stayedPressed = await stays('puntero');
    await pg.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 300, y: 300, button: 'left', clickCount: 1 });
    t('con el puntero pulsado la foto no cambia', stayedPressed);
    // 5) hoja de «Un recuerdo contigo ♡»
    await pg.eval("document.querySelector('.home-recuerdo').click()"); await pg.waitFor("document.querySelector('dialog.zg-sheet[open]')", 15000); await pg.sleep(400);
    t('con una hoja (emergente) abierta la foto no cambia', await stays('hoja'));
    await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(600);
    // 6) la cola y las demás rotaciones siguen sanas: tras aplazar no se consumió nada fuera de turno
    t('el aplazamiento no deja la cola en mal estado (siguiente foto válida y distinta)', await home(pg, 'r.state.upcoming !== r.state.index && Number.isInteger(r.state.upcoming)'));
  });
} finally { await pg.close(); }

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} comprobaciones, ${failed.length} fallo(s).`);
process.exit(failed.length ? 1 : 0);
