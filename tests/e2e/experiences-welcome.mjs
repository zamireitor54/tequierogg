// La carta con voz (bienvenida): sobre que flota → apertura → lectura que sigue a la voz → final → Inicio; «a medias», sin sonido, cortes de
// conexión, movimiento reducido, giro de pantalla, composición a todos los anchos y liberación de recursos.
// Todo con contenido FICTICIO. La ruta «con voz» usa un audio de SILENCIO generado aquí (jamás hay voz sintetizada en el producto).
// La carta real y privada no entra en el repositorio ni en estas pruebas (se comprueba en local con npm run dev:carta).
// Uso: bash tools/chrome-lock.sh node tests/e2e/experiences-welcome.mjs
import { launch, outDir } from './lib/harness.mjs';

const OUT = outDir('experiences-welcome');
const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 500)}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };
const shot = async (pg, name) => { try { await pg.shot(`${OUT}/${name}.png`); } catch (e) { console.log('(captura omitida)', name, e.message); } };
const J = (v) => JSON.stringify(v);

// WAV de silencio: 8 kHz, 8 bits, mono (solo para probar el camino «voz real»; no es voz).
const silentWav = (seconds) => {
  const n = 8000 * seconds; const buf = Buffer.alloc(44 + n, 128);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24); buf.writeUInt32LE(8000, 28); buf.writeUInt16LE(1, 32); buf.writeUInt16LE(8, 34); buf.write('data', 36); buf.writeUInt32LE(n, 40);
  return `data:audio/wav;base64,${buf.toString('base64')}`;
};
const WAV = silentWav(20);

const pg = await launch({ authed: true });
const ev = (s) => pg.eval(s);
const json = (s) => ev(`JSON.stringify(${s})`).then(JSON.parse);
const stage = () => ev(`document.querySelector('dialog.ex-stage')?.dataset.stage || null`);
const waitStage = (name, ms = 9000) => pg.waitFor(`document.querySelector('dialog.ex-stage')?.dataset.stage === '${name}'`, ms);
const slider = () => ev(`Number(document.querySelector('.nx-slider').value)`);
const seek = (ms) => ev(`(() => { const s = document.querySelector('.nx-slider'); s.value = ${ms}; s.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const reg = () => ev(`Object.keys(localStorage).filter((k) => k.startsWith('zamge.experiences.seen'))`);
const close = async () => { await pg.click('.ex-close'); await pg.sleep(350); };
const openDemo = async () => {
  await pg.goto('/#/experiencias?prueba=1&exp=prueba-bienvenida');
  await pg.waitFor(`document.querySelector('dialog.ex-stage[open]')`, 25000);
  await pg.sleep(400);
};
const toReader = async () => { await pg.click('.ex-envelope'); await waitStage('reader'); await pg.sleep(350); };
/** Lo secundario vive en «Opciones»: se abre y se elige. */
const option = async (selector) => { await pg.click('.nx-more'); await pg.waitFor(`!document.querySelector('.nx-menu').hidden`, 3000); await pg.sleep(220); await pg.click(selector); await pg.sleep(250); };
const scene = () => json(`(() => { const s = document.querySelector('.nx-set.is-on'); return s && { key: s.dataset.key, layout: s.dataset.layout, count: s.querySelectorAll('.nx-pic').length, sets: document.querySelectorAll('.nx-set').length, alt: s.querySelector('img')?.alt || '', orn: !!s.querySelector('.nx-orn') }; })()`);
const geometry = () => json(`(() => { const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
  const q = (s) => r(document.querySelector(s));
  const visible = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const btns = [...document.querySelectorAll('.nx-controls button, .nx-foot button, .ex-close')].filter(visible).map((b) => { const x = b.getBoundingClientRect(); return [b.className, Math.round(x.width), Math.round(x.height)]; });
  const pics = [...document.querySelectorAll('.nx-set.is-on .nx-pic')].map((p) => { const img = p.querySelector('img'); const b = img.getBoundingClientRect(); const shown = img.offsetWidth / img.offsetHeight; return { ...r(p), ratio: shown, natural: img.naturalWidth / img.naturalHeight, iw: Math.round(b.width) }; });
  const sheet = document.querySelector('.nx-sheet');
  return { stage: q('.nx-stage'), paper: q('.nx-paper'), controls: q('.nx-controls'), close: q('.ex-close'), slider: q('.nx-slider'), pics, btns, vw: innerWidth, vh: innerHeight, over: document.documentElement.scrollWidth - document.documentElement.clientWidth, sheet: sheet && [sheet.clientHeight, sheet.scrollHeight] }; })()`);

/** Abre la carta «con voz» (silencio) desde la página de Experiencias; deja el control en window.__nx. */
const openVoice = async ({ initial = {}, long = false, src = WAV } = {}) => {
  await pg.goto('/#/experiencias'); await pg.waitFor(`document.querySelector('.ex-list .zg-row')`, 25000);
  await ev(`(async () => {
    const [{ openNarratedExperience }, { WELCOME_DEMO }] = await Promise.all([import('/app/experiences/narrated-player.js'), import('/app/experiences/registry.js')]);
    window.__nx = { prog: [], completed: 0, opened: 0, closed: 0, entered: 0 };
    const photos = [{ ...WELCOME_DEMO.photos[0], id: 'f1' }, { ...WELCOME_DEMO.photos[1], id: 'f2' }];
    const base = [
      { id: 'a', startMs: 0, endMs: 2500, text: 'Hola mi niña querida.', paragraph: true, page: true },
      { id: 'b', startMs: 3000, endMs: 5500, text: 'Bienvenida a este lugar.' },
      { id: 'c', startMs: 6000, endMs: 11000, text: 'Gracias por quedarte.', paragraph: true, page: true },
      { id: 'd', startMs: 11500, endMs: 18500, text: 'Hasta aquí la prueba silenciosa.', paragraph: true, page: true }];
    const long = Array.from({ length: 40 }, (_, i) => ({ id: 's' + i, startMs: i * 450, endMs: i * 450 + 420, text: 'Frase ficticia número ' + i + ' de una carta muy larga de prueba, escrita para llenar la hoja.', paragraph: i % 4 === 0 }));
    const def = { id: 'prueba-voz', kind: 'welcome', title: 'Prueba con silencio', status: 'test', fictitious: true, record: false,
      envelope: { prompt: 'He preparado una prueba', dedication: 'Para quien prueba…', button: 'Abrir la carta de prueba' },
      photos, audio: { src: ${J(src)}, durationMs: 20000 },
      narration: { version: 1, segments: ${long ? 'long' : 'base'}, scenes: [ { id: 'e1', startMs: 0, layout: 'carta' }, { id: 'e2', startMs: 3000, layout: 'una', photos: ['f2'] }, { id: 'e3', startMs: 6000, layout: 'dos', photos: ['f1', 'f2'] } ] },
      finale: { atMs: 19000, photos: ['f1', 'f2'], title: 'Fin de la prueba', line: 'Ficticio.', button: 'Entrar a nuestro pequeño mundo ♡' } };
    window.__nx.def = def;
    window.__nx.api = await openNarratedExperience(def, { initial: ${J(initial)}, onOpened: () => { window.__nx.opened++; }, onClose: () => { window.__nx.closed++; }, onProgress: (p) => window.__nx.prog.push(p), onComplete: () => { window.__nx.completed++; }, onEnter: () => { window.__nx.entered++; location.hash = '#/'; } });
  })()`);
  await pg.waitFor(`document.querySelector('dialog.ex-stage[open]')`, 8000);
  await pg.sleep(300);
};
const audio = () => json(`(() => { const a = document.querySelector('dialog.ex-stage audio'); return a && { paused: a.paused, ct: a.currentTime, muted: a.muted, n: document.querySelectorAll('audio').length }; })()`);

try {
  await pg.viewport(1440, 900, { dpr: 1 });
  await pg.prepare({ session: { 'zamge-intro-seen': '1' } });

  /* ── 1. Activada solo para quien la recibe: aquí entra OTRA cuenta (la del arnés), sin su guion privado ─────────────── */
  await run('activada para otra cuenta', async () => {
    await pg.goto('/'); await pg.sleep(1500);
    const asked = await json(`performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /app\\/experiences|__privado/.test(n))`);
    const heavy = asked.filter((n) => /narrated-player|letter-view|montage|soundtrack|scene-view|transport|voice|__privado/.test(n));
    t('Inicio, para quien no la recibe: ni sobre ni aviso, y nada del reproductor se descarga', heavy.length === 0 && !(await ev(`!!document.querySelector('dialog.ex-stage, .nx-card')`)) && !(await ev(`document.getElementById('home-letter')?.childElementCount`)), J({ heavy, asked: asked.length }));
    t('Inicio no escribe nada (ni visto ni ofrecido en la cuenta)', pg.writes().filter((w) => /experience_views/.test(w.path)).length === 0 && (await reg()).length === 0, J(pg.writes().map((w) => w.path)));
    await pg.goto('/#/experiencias');
    await pg.waitFor(`document.querySelector('.ex-list .zg-row')`, 25000);
    t('sin ?prueba=1 la lista muestra la carta (activa) junto a las dos filas de siempre, sin la vista de prueba', (await ev(`document.querySelectorAll('.ex-list .zg-row').length`)) === 3 && (await ev(`!!document.querySelector('.ex-list [data-exp="carta-bienvenida"]')`)) && !(await ev(`!!document.querySelector('.ex-test')`)));
    await pg.goto('/#/experiencias?exp=carta-bienvenida&prueba=1');
    await pg.sleep(900);
    t('sin su guion privado, el enlace directo no abre nada ni inventa contenido', !(await ev(`!!document.querySelector('dialog.ex-stage')`)));
    await pg.goto('/?previa=otra#/experiencias'); await pg.sleep(900);
    t('un parámetro de vista previa distinto no abre nada', (await ev(`document.querySelectorAll('.ex-list .zg-row').length`)) === 3 && !(await ev(`!!document.querySelector('dialog.ex-stage')`)));
  });

  /* ── 2. Escritorio: sobre → apertura → lectura → final → Inicio (vista previa ficticia, sin voz) ── */
  await run('escritorio 1440', async () => {
    await openDemo();
    t('primera vez: sobre cerrado CON cinta, dedicatoria y botón; nada suena ni se registra', (await stage()) === 'envelope' && (await ev(`!!document.querySelector('.ex-envelope--ribbon .ex-ribbon__v') && document.querySelectorAll('.ex-ribbon__bow').length === 2 && /vista previa/i.test(document.querySelector('.nx-intro__title').textContent) && !!document.querySelector('.nx-intro__ded') && !!document.querySelector('.nx-cta')`)) && !(await ev(`!!document.querySelector('audio')`)) && (await reg()).length === 0);
    t('rótulos «ficticio» y «sin voz», foco en el sobre y «Ahora no» para salir', await ev(`/ficticio/i.test(document.querySelector('.ex-badge').textContent) && /sin voz/i.test(document.querySelector('.ex-badge').textContent) && document.activeElement?.classList.contains('ex-envelope') && /ahora no/i.test(document.querySelector('.ex-close').textContent)`));
    t('el sobre flota suavemente', (await ev(`getComputedStyle(document.querySelector('.nx-float__body')).animationName`)) === 'nx-float');
    await shot(pg, 'd1440-1-sobre');
    await pg.click('.nx-cta'); await pg.sleep(650);
    t('apertura: la cinta se desata y el resto se retira', (await stage()) === 'opening' && (await ev(`parseFloat(getComputedStyle(document.querySelector('.ex-ribbon__v')).opacity) < 0.9 && parseFloat(getComputedStyle(document.querySelector('.nx-cta')).opacity) < 0.5`)));
    await pg.sleep(900); await shot(pg, 'd1440-2-abriendo');
    await waitStage('reader'); await pg.sleep(300);
    const all = await json(`({ words: document.querySelectorAll('.nx-w').length, shown: document.querySelectorAll('.nx-w.is-in').length, segs: document.querySelectorAll('.nx-seg').length, text: document.querySelector('.nx-text').textContent.replace(/\\s+/g, ' ').trim().length })`);
    t('el texto completo está en el documento pero aún no se ha dicho nada', all.words > 60 && all.shown <= 1 && all.segs === 7 && all.text > 300, J(all));
    t('las frases de un mismo párrafo van separadas', await ev(`[...document.querySelectorAll('.nx-para')].every((p) => !/[.!?…:][A-ZÁÉÍÓÚÑ¿¡]/.test(p.textContent))`));
    t('sin voz, la lectura espera a «Ver» (con el foco puesto) y empieza en «solo palabras»', (await ev(`document.activeElement?.classList.contains('nx-play') && /ver/i.test(document.querySelector('.nx-play').textContent)`)) && (await scene())?.layout === 'carta', J(await scene()));
    await shot(pg, 'd1440-3-lectura-inicio');

    await pg.click('.nx-play'); await pg.sleep(2600);
    const mid = await json(`({ playing: document.querySelector('dialog.ex-stage').dataset.playing, cur: document.querySelector('.nx-seg.is-current')?.dataset.seg, shown: document.querySelectorAll('.nx-w.is-in').length, time: document.querySelector('.nx-time').textContent, pressed: document.querySelector('.nx-play').getAttribute('aria-pressed') })`);
    t('al reproducir, las palabras aparecen con el tiempo', mid.playing === 'true' && mid.cur === 'demo-01' && mid.shown >= 2 && mid.time !== '0:00' && mid.pressed === 'true', J(mid));
    await pg.click('.nx-play'); await pg.sleep(250);
    const p1 = await slider(); await pg.sleep(900);
    t('pausa: el tiempo y las palabras se detienen; el botón dice «Seguir»', (await slider()) === p1 && (await ev(`document.querySelector('dialog.ex-stage').dataset.playing`)) === 'false' && /seguir/i.test(await ev(`document.querySelector('.nx-play').textContent`)), p1);

    await seek(21000); await pg.sleep(1500);
    const at21 = await json(`({ cur: document.querySelector('.nx-seg.is-current')?.dataset.seg, past: document.querySelectorAll('.nx-seg.is-past').length, shownCur: document.querySelectorAll('.nx-seg.is-current .nx-w.is-in').length, curWords: document.querySelectorAll('.nx-seg.is-current .nx-w').length })`);
    const sc = await scene();
    t('al saltar a 0:21: tramo, lo ya leído y la composición de ese momento', at21.cur === 'demo-04' && at21.past === 3 && at21.shownCur >= 1 && at21.shownCur <= at21.curWords && sc.key === 'demo-e4' && sc.layout === 'protagonista' && /morado profundo/.test(sc.alt) && sc.sets === 1, J([at21, sc]));
    const g = await geometry();
    t('la foto está a un lado, sin tapar la carta y sin deformarse', g.pics.length === 1 && g.pics.every((p) => (p.r <= g.paper.l + 2 || p.l >= g.paper.r - 2) && Math.abs(p.ratio / p.natural - 1) < 0.03 && p.w > 180), J([g.paper, g.pics]));
    await shot(pg, 'd1440-4-protagonista');
    await seek(14000); await pg.sleep(1500);
    const dos = await geometry();
    t('«dos»: una foto a cada lado de la carta', dos.pics.length === 2 && dos.pics[0].r <= dos.paper.l + 2 && dos.pics[1].l >= dos.paper.r - 2, J([dos.paper, dos.pics]));
    await shot(pg, 'd1440-5-dos');
    await seek(27000); await pg.sleep(1500);
    const col = await geometry();
    t('«collage»: tres fotos alrededor, ninguna sobre la carta', col.pics.length === 3 && col.pics.every((p) => p.r <= col.paper.l + 2 || p.l >= col.paper.r - 2), J([col.paper, col.pics]));
    await shot(pg, 'd1440-6-collage');

    const before = await slider();
    await pg.click('.nx-skip--fwd'); await pg.sleep(200);
    const after = await slider();
    await pg.click('.nx-skip--back'); await pg.sleep(200);
    t('+10 s y −10 s', Math.abs(after - before - 10000) < 400 && Math.abs((await slider()) - before) < 400, `${before} → ${after}`);

    await pg.click('.nx-more'); await pg.sleep(250);
    const menu = await json(`(() => { const m = document.querySelector('.nx-menu').getBoundingClientRect(); const b = [...document.querySelectorAll('.nx-menu button')].map((x) => [x.textContent.trim(), Math.round(x.getBoundingClientRect().height)]); return { b, in: m.left >= 0 && m.right <= innerWidth && m.bottom <= innerHeight, exp: document.querySelector('.nx-more').getAttribute('aria-expanded') }; })()`);
    t('«Opciones» reúne volver a empezar y leer sin sonido, dentro de la pantalla', menu.in && menu.exp === 'true' && menu.b.some(([x]) => /volver a empezar/i.test(x)) && menu.b.some(([x]) => /mostrar todo el texto/i.test(x)) && menu.b.every(([, h]) => h >= 44), J(menu));
    await shot(pg, 'd1440-7-opciones');
    await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(200);
    t('Esc cierra primero «Opciones», no la carta', (await stage()) === 'reader' && await ev(`document.querySelector('.nx-menu').hidden`));
    await option('.nx-opt--all');
    t('«Mostrar todo el texto» deja la carta entera legible', await ev(`document.querySelector('dialog.ex-stage').dataset.all === 'true' && [...document.querySelectorAll('.nx-w')].every((w) => getComputedStyle(w).opacity === '1' && w.getClientRects().length > 0) && /seguir la voz/i.test(document.querySelector('.nx-opt--all').textContent) && document.querySelector('.nx-menu').hidden`));
    await shot(pg, 'd1440-7-todo');
    await option('.nx-opt--all');
    t('al volver, lo que falta se oculta otra vez', await ev(`document.querySelector('dialog.ex-stage').dataset.all === 'false' && getComputedStyle(document.querySelector('.nx-seg.is-future .nx-w')).opacity === '0'`));

    await seek(42000); await pg.click('.nx-play'); await waitStage('finale'); await pg.sleep(2900);
    t('final: fotos, frase de despedida y la puerta a Inicio', await ev(`document.querySelectorAll('.nx-finale .nx-pic img').length === 3 && /vista previa/i.test(document.querySelector('.nx-finale__title').textContent) && /entrar a nuestro pequeño mundo/i.test(document.querySelector('.nx-enter').textContent) && document.querySelector('.nx').hidden`));
    await shot(pg, 'd1440-8-final');
    await pg.click('.nx-finale__more .nx-quiet:first-child'); await pg.sleep(300);
    t('«Volver a la carta» regresa a la lectura completa', (await stage()) === 'reader' && (await ev(`!document.querySelector('.nx').hidden && !document.querySelector('.nx-finale') && document.querySelectorAll('.nx-seg.is-past').length === 7`)));
    await option('.nx-opt--restart'); await pg.sleep(100);
    t('«Volver a empezar» deja la lectura en 0:00', await ev(`document.querySelector('.nx-slider').value === '0' && document.querySelectorAll('.nx-seg.is-past').length === 0`));
    t('la vista previa ficticia NO escribe ningún registro', (await reg()).length === 0, J(await reg()));
    await close();
    t('cerrar elimina el escenario, devuelve el foco a la lista y restaura el desplazamiento', !(await ev(`!!document.querySelector('dialog.ex-stage, audio')`)) && (await ev(`!!document.activeElement?.closest('.ex-list') && getComputedStyle(document.documentElement).overflow !== 'hidden'`)));
  });

  await run('escape', async () => {
    await openDemo(); await toReader();
    await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(500);
    t('Esc cierra', !(await ev(`!!document.querySelector('dialog.ex-stage')`)));
  });

  /* ── 3. Con voz (silencio de prueba): el gesto de abrir la deja sonar y todo sigue a audio.currentTime ── */
  await run('voz real', async () => {
    await openVoice();
    t('antes de abrir no existe ningún <audio> ni se pide la grabación', !(await ev(`!!document.querySelector('audio')`)));
    await pg.click('.nx-cta'); await pg.sleep(700);
    const opening = await audio();
    t('durante la apertura la voz ya está preparada, en silencio y detenida en 0', opening && opening.n === 1 && opening.paused && opening.ct < 0.05, J(opening));
    await waitStage('reader'); await pg.sleep(1300);
    const a = await audio();
    t('al terminar de abrirse el sobre la voz empieza SOLA (nació de su toque)', a && !a.paused && !a.muted && a.ct > 0.6, J(a));
    const sync = await json(`({ slider: Number(document.querySelector('.nx-slider').value), ct: document.querySelector('audio').currentTime, cur: document.querySelector('.nx-seg.is-current')?.dataset.seg, wake: window.__nx.api.state.wake })`);
    t('la barra, el tramo y la voz van juntos', Math.abs(sync.slider / 1000 - sync.ct) < 0.4 && sync.cur === 'a', J(sync));
    await pg.click('.nx-more'); await pg.sleep(250);
    const fit = await json(`['.nx-controls', '.nx-menu'].flatMap((root) => { const box = document.querySelector(root).getBoundingClientRect(); return [...document.querySelectorAll(root + ' button, ' + root + ' input')].filter((e) => e.getClientRects().length).map((e) => { const b = e.getBoundingClientRect(); return [e.className, Math.round(b.left - box.left), Math.round(box.right - b.right)]; }); })`);
    t('con volumen, todos los controles caben en su panel (barra y «Opciones»)', fit.some(([c]) => c === 'nx-vol__r') && fit.every(([, l, r]) => l >= 4 && r >= 4), J(fit));
    await pg.click('.nx-more'); await pg.sleep(150);
    await ev(`document.querySelector('audio').currentTime = 3.6`); await pg.sleep(1500);
    const b = await json(`({ cur: document.querySelector('.nx-seg.is-current')?.dataset.seg, page: document.querySelector('.nx-pager__t').textContent })`);
    const sb = await scene();
    t('si la grabación salta (3,6 s), el tramo y la foto la siguen', b.cur === 'b' && sb.key === 'e2' && /morado profundo/.test(sb.alt), J([b, sb]));
    await seek(6500); await pg.sleep(500);
    t('la página de la carta avanza con la voz', (await ev(`document.querySelector('.nx-pager__t').textContent`)) === 'Página 2 de 3', await ev(`document.querySelector('.nx-pager__t').textContent`));
    await pg.click('.nx-pager__b--prev'); await pg.sleep(2200);
    t('si vuelve a una página anterior no se la arrastra: aparece «Volver a la voz»', await ev(`document.querySelector('.nx-pager__t').textContent === 'Página 1 de 3' && !document.querySelector('.nx-follow').hidden && !document.querySelector('audio').paused`));
    await shot(pg, 'd1440-9-volver-a-la-voz');
    await pg.click('.nx-follow'); await pg.sleep(300);
    t('«Volver a la voz» retoma la página que suena', await ev(`document.querySelector('.nx-pager__t').textContent === 'Página 2 de 3' && document.querySelector('.nx-follow').hidden`));
    await pg.click('.nx-play'); await pg.sleep(300);
    const paused = await audio();
    await pg.sleep(700);
    t('pausar detiene la voz y guarda el avance', paused.paused && Math.abs((await audio()).ct - paused.ct) < 0.01 && (await ev(`window.__nx.prog.at(-1).positionMs`)) > 6000 && !(await ev(`window.__nx.api.state.wake`)), J(await ev(`window.__nx.prog.slice(-2)`)));

    // Girar / cambiar de tamaño no reconstruye ni pierde la posición
    await ev(`window.__keep = document.querySelector('.nx'); window.__aud = document.querySelector('audio')`);
    const pos = await slider();
    await pg.viewport(390, 844, { dpr: 2, mobile: true }); await pg.sleep(500);
    await pg.viewport(844, 390, { dpr: 2, mobile: true }); await pg.sleep(500);
    await pg.viewport(1440, 900, { dpr: 1 }); await pg.sleep(500);
    t('girar la pantalla no reconstruye nada ni mueve la posición', (await ev(`window.__keep === document.querySelector('.nx') && window.__aud === document.querySelector('audio')`)) && Math.abs((await slider()) - pos) < 50, `${pos} → ${await slider()}`);

    // Corte de conexión a mitad (error de red simulado sobre el mismo elemento) y recuperación
    await pg.click('.nx-play'); await pg.sleep(600);
    const atCut = (await audio()).ct;
    await ev(`(() => { const a = document.querySelector('audio'); Object.defineProperty(a, 'error', { configurable: true, get: () => ({ code: 2 }) }); a.dispatchEvent(new Event('error')); })()`);
    await pg.sleep(400);
    t('si se corta la conexión: se pausa, lo dice y ofrece reintentar', (await audio()).paused && (await ev(`/se perdió la conexión/i.test(document.querySelector('.nx-notice').textContent) && !document.querySelector('.nx-notice__b').hidden`)) && (await ev(`window.__nx.prog.at(-1).positionMs`)) >= atCut * 1000 - 500, J([atCut, await ev(`window.__nx.prog.at(-1)`)]));
    await shot(pg, 'd1440-10-sin-conexion');
    await ev(`delete document.querySelector('audio').error; window.dispatchEvent(new Event('online'))`); await pg.sleep(1600);
    const back = await audio();
    t('al volver la conexión sigue donde iba', back && !back.paused && back.ct >= atCut - 0.3 && back.ct < atCut + 4 && (await ev(`document.querySelector('.nx-notice').hidden`)), J([atCut, back]));

    // Teclado
    await ev(`document.querySelector('.nx-sheet').focus()`);
    await pg.press(' ', { code: 'Space', vk: 32 }); await pg.sleep(250);
    t('la barra espaciadora pausa', (await audio()).paused);

    // Final con voz y entrada en Inicio
    await seek(18600); await pg.click('.nx-play'); await waitStage('finale'); await pg.sleep(1800);
    t('al llegar al final aparece el cierre y se marca completada UNA vez', (await ev(`window.__nx.completed`)) === 1 && (await ev(`window.__nx.opened`)) === 1, J(await ev(`[window.__nx.completed, window.__nx.opened]`)));
    await pg.sleep(1500);
    t('tras terminar la grabación no se vuelve a guardar como «a medias»', await ev(`window.__nx.prog.every((p) => p.positionMs < 18900) && window.__nx.completed === 1`), J(await ev(`window.__nx.prog.slice(-3)`)));
    await ev(`window.__aud = document.querySelector('audio'); window.__imgs = [...document.querySelectorAll('dialog.ex-stage img')]`);
    await pg.sleep(800);
    await pg.click('.nx-enter'); await pg.sleep(1200);
    t('«Entrar a nuestro pequeño mundo» lleva a Inicio sin recargar y libera voz y fotos', await ev(`location.hash === '#/' && window.__nx.entered === 1 && window.__nx.closed === 1 && !document.querySelector('dialog.ex-stage, audio') && window.__aud.paused && !window.__aud.getAttribute('src') && window.__imgs.every((i) => !i.getAttribute('src')) && !!window.__nx.def`), J(await ev(`[location.hash, window.__nx, window.__imgs.filter((i) => i.getAttribute('src')).length]`)));
  });

  /* ── 4. Sin sonido ────────────────────────────────────────────────────────────────────────── */
  await run('sin sonido', async () => {
    await openVoice();
    await pg.click('.nx-intro .nx-quiet'); await waitStage('reader'); await pg.sleep(700);
    t('«Prefiero leerla sin sonido»: toda la carta a la vista y la voz callada', await ev(`document.querySelector('dialog.ex-stage').dataset.all === 'true' && document.querySelector('audio').paused && [...document.querySelectorAll('.nx-w')].every((w) => getComputedStyle(w).opacity === '1')`));
    await pg.click('.nx-play'); await pg.sleep(900);
    t('al pedir la voz desde ahí, suena y la carta vuelve a seguirla', await ev(`document.querySelector('dialog.ex-stage').dataset.all === 'false' && !document.querySelector('audio').paused`));
    await close();
  });

  /* ── 5. A medias, terminada y voz que no carga ────────────────────────────────────────────── */
  await run('a medias', async () => {
    await openVoice({ initial: { positionMs: 9000, done: false } });
    t('a medias no repite la apertura: «Tu carta te espera» con el minuto', (await stage()) === 'continue' && (await ev(`/quedaste en el minuto 0:07/i.test(document.querySelector('.nx-intro__lead').textContent) && !document.querySelector('.ex-envelope, audio')`)));
    await shot(pg, 'd1440-11-continuar');
    await pg.click('.nx-continue'); await waitStage('reader'); await pg.sleep(1200);
    const a = await audio();
    t('«Seguir escuchando» suena desde donde iba (2 s antes)', a && !a.paused && a.ct > 7.4 && a.ct < 10, J(a));
    t('…y la página y las fotos son las de ese momento', (await ev(`document.querySelector('.nx-seg.is-current')?.dataset.seg === 'c'`)) && (await scene()).key === 'e3');
    await close();
    await openVoice({ initial: { positionMs: 9000, done: false } });
    await pg.click('.nx-again'); await waitStage('reader'); await pg.sleep(900);
    const r = await audio();
    t('«Empezar de nuevo» la lleva al principio', r && !r.paused && r.ct < 2, J(r));
    await close();
    await openVoice({ initial: { positionMs: 0, done: true } });
    t('terminada y vuelta a abrir: otra vez el sobre', (await stage()) === 'envelope');
    await close();
    t('abrir y cerrar sin tocar no guarda ni marca nada', await ev(`window.__nx.prog.length === 0 && window.__nx.completed === 0 && window.__nx.opened === 0`));

    await openVoice({ src: '/audio/no-existe.m4a' });
    await pg.click('.nx-cta'); await waitStage('reader'); await pg.waitFor(`!document.querySelector('.nx-notice').hidden`, 8000); await pg.sleep(500);
    t('si la voz no carga: lo dice, deja leer la carta entera y ofrece reintentar', await ev(`/no se pudo cargar la voz/i.test(document.querySelector('.nx-notice').textContent) && !document.querySelector('.nx-notice__b').hidden && document.querySelector('dialog.ex-stage').dataset.all === 'true'`), await ev(`document.querySelector('.nx-notice').textContent + ' ' + document.querySelector('dialog.ex-stage').dataset.all`));
    await close();
  });

  /* ── 6. Carta larga en teléfono: nada salta de golpe ──────────────────────────────────────── */
  await run('carta larga', async () => {
    await pg.viewport(360, 780, { dpr: 2, mobile: true });
    await openVoice({ long: true });
    await pg.click('.nx-cta'); await waitStage('reader'); await pg.sleep(300);
    await seek(9100); await pg.sleep(900);
    const v = await json(`(() => { const s = document.querySelector('.nx-sheet').getBoundingClientRect(); const c = document.querySelector('.nx-seg.is-current').getClientRects()[0]; return { top: Math.round(s.top), bottom: Math.round(s.bottom), c: Math.round(c.top), pager: document.querySelector('.nx-pager__t').textContent }; })()`);
    t('en una carta larga, lo que suena queda dentro de la hoja', v.c >= v.top - 2 && v.c <= v.bottom && /de \d+/.test(v.pager), J(v));
    t('la página siguiente a la que suena aún no se puede adelantar', await ev(`document.querySelector('.nx-pager__b--next').disabled`));
    await close();
    await pg.viewport(1440, 900, { dpr: 1 });
  });

  /* ── 7. Movimiento reducido ───────────────────────────────────────────────────────────────── */
  await run('movimiento reducido', async () => {
    await pg.prepare({ session: { 'zamge-intro-seen': '1' }, reducedMotion: true });
    await openDemo();
    t('el sobre no flota', (await ev(`getComputedStyle(document.querySelector('.nx-float__body')).animationName`)) === 'none');
    await pg.click('.nx-cta'); await pg.sleep(500);
    t('sin animación de apertura: pasa directo a la lectura', (await stage()) === 'reader', await stage());
    await seek(21000); await pg.sleep(400);
    t('el tramo activo se ve completo de una vez', await ev(`(() => { const c = document.querySelectorAll('.nx-seg.is-current .nx-w'); return c.length > 3 && [...c].every((w) => w.classList.contains('is-in')); })()`));
    const dur = await json(`['.nx-w', '.nx-set', '.nx-pic'].map((s) => Math.max(...getComputedStyle(document.querySelector(s)).transitionDuration.split(',').map(parseFloat)))`);
    t('sin transiciones perceptibles en palabras ni fotos', dur.every((d) => d <= 0.001), J(dur));
    await shot(pg, 'reducido-1');
    await close();
  });

  /* ── 8. Composición en cada ancho ─────────────────────────────────────────────────────────── */
  for (const [w, h, mobile, tag] of [[320, 640, true, 'm320'], [360, 780, true, 'm360'], [390, 844, true, 'm390'], [430, 932, true, 'm430'], [768, 1024, false, 't768'], [1024, 768, false, 'd1024'], [1440, 900, false, 'd1440b'], [1920, 1080, false, 'd1920'], [844, 390, true, 'm844x390']]) {
    await run(`ancho ${tag}`, async () => {
      await pg.viewport(w, h, { dpr: mobile ? 2 : 1, mobile });
      await pg.prepare({ session: { 'zamge-intro-seen': '1' } });
      await openDemo();
      const intro = await json(`(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; }; return { env: r('.ex-envelope'), cta: r('.nx-cta'), title: r('.nx-intro__title'), over: document.documentElement.scrollWidth - document.documentElement.clientWidth, vw: innerWidth, vh: innerHeight }; })()`);
      t(`${tag}: el sobre, el título y el botón caben sin desplazar`, intro.over <= 0 && [intro.env, intro.cta, intro.title].every((b) => b[0] >= 0 && b[2] <= intro.vw + 1 && b[1] >= 0 && b[3] <= intro.vh + 1), J(intro));
      await shot(pg, `${tag}-1-sobre`);
      await toReader();
      await seek(21000); await pg.sleep(1500);
      const g = await geometry();
      const inside = (b) => b && b.l >= 0 && b.r <= g.vw + 1 && b.t >= 0 && b.b <= g.vh + 1;
      t(`${tag}: sin desbordamiento y todo dentro de la pantalla`, g.over <= 0 && inside(g.paper) && inside(g.controls) && inside(g.close) && inside(g.stage), J(g));
      t(`${tag}: los controles no tapan la carta y las fotos nunca tapan palabras`, g.paper.b <= g.controls.t + 1 && g.pics.every((p) => p.b <= g.paper.t + 2 || p.r <= g.paper.l + 2 || p.l >= g.paper.r - 2), J([g.stage, g.paper, g.controls, g.pics]));
      t(`${tag}: la carta tiene sitio para leer`, g.paper.h >= (h < 500 ? 150 : 190) && g.paper.w >= Math.min(280, g.vw - 40), J(g.paper));
      t(`${tag}: botones de al menos 44 × 44`, g.btns.every(([, bw, bh]) => bw >= 44 && bh >= 44) && g.slider.h >= 44, J(g.btns));
      t(`${tag}: la foto se ve entera y sin deformar`, g.pics.length === 1 && g.pics.every((p) => Math.abs(p.ratio / p.natural - 1) < 0.03 && p.w >= 90 && p.h >= 70), J(g.pics));
      await shot(pg, `${tag}-2-lectura`);
      await seek(27000); await pg.sleep(1500);
      const c = await geometry();
      const limit = w < 600 && w < h ? 2 : 3;                          // en un teléfono, como mucho dos fotos a la vez
      t(`${tag}: el collage cabe`, c.pics.length === limit && c.pics.every((p) => p.l >= 0 && p.r <= c.vw + 1 && p.t >= 0 && p.b <= c.vh && (p.b <= c.paper.t + 2 || p.r <= c.paper.l + 2 || p.l >= c.paper.r - 2)), J([c.paper, c.pics]));
      await shot(pg, `${tag}-3-collage`);
      await seek(42000); await pg.click('.nx-play'); await waitStage('finale'); await pg.sleep(2900);
      const f = await json(`(() => { const b = document.querySelector('.nx-enter').getBoundingClientRect(); const sc = document.querySelector('.ex-scene'); return { enter: [b.left, b.right, b.top, b.bottom], over: document.documentElement.scrollWidth - document.documentElement.clientWidth, sx: sc.scrollWidth - sc.clientWidth, vw: innerWidth, vh: innerHeight }; })()`);
      t(`${tag}: el final cabe y la puerta a Inicio se ve`, f.over <= 0 && f.sx <= 1 && f.enter[0] >= 0 && f.enter[1] <= f.vw && (h < 500 || f.enter[3] <= f.vh), J(f));
      await shot(pg, `${tag}-4-final`);
      await close();
    });
  }

  const errors = pg.consoleLog.filter((x) => x.kind === 'exception' || x.kind === 'error');
  t('sin errores de consola', errors.length === 0, J(errors.slice(-3)));
  const writes = pg.writes();
  t('ninguna escritura en datos', writes.length === 0, J(writes.slice(0, 3)));
} finally { await pg.close(); }

const fails = results.filter((r) => !r).length;
console.log(`\n${results.length - fails}/${results.length}`);
process.exit(fails ? 1 : 0);
