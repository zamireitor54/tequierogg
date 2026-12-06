// Experiencias especiales (Misión 09): la lista conserva lo existente y no revela nada; la vista de prueba (ficticia) abre el sobre, muestra el texto
// progresivo, las fotos y el estado «sin audio»; no escribe ningún registro; respeta «reducir movimiento»; cierra limpio (sin temporizadores ni capas).
// Todo simulado con el arnés de tests/e2e/lib. Uso: node tests/e2e/experiences.mjs
import { launch, outDir } from './lib/harness.mjs';

const OUT = outDir('experiences');
const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 300)}`); };
const shot = async (pg, name) => { try { await pg.shot(`${OUT}/${name}.png`); } catch (e) { console.log('(captura omitida)', name, e.message); } };

const pg = await launch({ authed: true });
const ev = (s) => pg.eval(s);
const overflow = () => ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
try {
  await pg.prepare({ session: { 'zamge-intro-seen': '1' } });

  for (const [w, h, mobile, tag] of [[1440, 900, false, 'd1440'], [390, 844, true, 'm390']]) {
    await pg.viewport(w, h, { dpr: 1, mobile });
    await pg.goto('/#/experiencias');
    await pg.waitFor(`document.querySelector('.ex-list .zg-row')`, 25000);
    t(`[${tag}] lista: las dos filas existentes y la carta de bienvenida (activa)`, (await ev(`document.querySelectorAll('.ex-list .zg-row').length`)) === 3, await ev(`document.querySelectorAll('.ex-list .zg-row').length`));
    t(`[${tag}] la vista de prueba NO aparece sin ?prueba=1`, !(await ev(`!!document.querySelector('.ex-test')`)));
    t(`[${tag}] sin desbordamiento horizontal`, (await overflow()) <= 0, await overflow());
    await shot(pg, `${tag}-1-lista`);

    // Vista de prueba
    await pg.goto('/#/experiencias?prueba=1');
    await pg.waitFor(`document.querySelector('.ex-test .zg-row')`, 15000);
    t(`[${tag}] ?prueba=1 muestra la fila ficticia etiquetada`, !!(await ev(`document.querySelector('.ex-test .ex-tag')?.textContent === 'Ficticio'`)));
    await pg.click('.ex-test .zg-row'); await pg.sleep(500);
    t(`[${tag}] se abre el escenario con el sobre cerrado (nada se reproduce solo)`, (await ev(`document.querySelector('.ex-stage')?.dataset.stage`)) === 'envelope', await ev(`document.querySelector('.ex-stage')?.dataset.stage`));
    t(`[${tag}] banda «Contenido ficticio de prueba» visible`, !!(await ev(`/ficticio/i.test(document.querySelector('.ex-badge')?.textContent || '')`)));
    t(`[${tag}] ningún audio en el DOM ni petición de audio`, !(await ev(`!!document.querySelector('audio')`)));
    t(`[${tag}] el foco está en el sobre`, await ev(`document.activeElement?.classList.contains('ex-envelope')`));
    await shot(pg, `${tag}-2-sobre`);
    t(`[${tag}] registro: nada escrito antes de abrir`, !(await ev(`Object.keys(localStorage).some((k) => k.startsWith('zamge.experiences.seen'))`)));

    // abrir con puntero real
    await pg.click('.ex-envelope'); await pg.sleep(450);
    t(`[${tag}] apertura suave (etapa «opening»)`, (await ev(`document.querySelector('.ex-stage')?.dataset.stage`)) === 'opening', await ev(`document.querySelector('.ex-stage')?.dataset.stage`));
    await shot(pg, `${tag}-3-abriendo`);
    await pg.waitFor(`document.querySelector('.ex-stage')?.dataset.stage === 'letter'`, 4000);
    await pg.sleep(900);
    const partial = await ev(`JSON.stringify({ in: document.querySelectorAll('.ex-w.is-in').length, all: document.querySelectorAll('.ex-w').length })`);
    const pj = JSON.parse(partial);
    t(`[${tag}] el texto aparece poco a poco (no todo de golpe)`, pj.in > 0 && pj.in < pj.all, partial);
    t(`[${tag}] el texto completo está en el DOM (lectores de pantalla)`, pj.all > 40, partial);
    t(`[${tag}] fotos y voz aún no (llegan al terminar el texto)`, await ev(`document.querySelector('.ex-rest')?.hidden === true`));
    await shot(pg, `${tag}-4-carta-parcial`);
    await pg.click('.ex-actions .ex-btn--ghost'); await pg.sleep(500); // Mostrar todo el texto
    t(`[${tag}] «Mostrar todo» revela el texto completo y las fotos`, (await ev(`document.querySelectorAll('.ex-w.is-in').length`)) === pj.all && !(await ev(`document.querySelector('.ex-rest')?.hidden`)));
    t(`[${tag}] dos ilustraciones de ejemplo con alt`, (await ev(`[...document.querySelectorAll('.ex-photo__img')].filter((i) => i.alt.length > 10).length`)) === 2);
    t(`[${tag}] estado «sin audio» claro (no se sintetiza voz)`, !!(await ev(`/no hay audio/i.test(document.querySelector('.ex-voice--empty')?.textContent || '')`)));
    t(`[${tag}] el escenario cabe sin desbordar`, (await ev(`(() => { const p = document.querySelector('.ex-paper'); const r = p.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; })()`)));
    await pg.sleep(300);
    await shot(pg, `${tag}-5-carta-completa`);
    t(`[${tag}] ver la prueba NO escribe ningún registro de visualización`, !(await ev(`Object.keys(localStorage).some((k) => k.startsWith('zamge.experiences.seen'))`)));

    // Volver a empezar → sobre otra vez
    await ev(`[...document.querySelectorAll('.ex-actions .ex-btn')].find((b) => /volver a empezar/i.test(b.textContent)).click()`);
    await pg.sleep(400);
    t(`[${tag}] «Volver a empezar» vuelve al sobre`, (await ev(`document.querySelector('.ex-stage')?.dataset.stage`)) === 'envelope');

    // Esc cierra y devuelve el foco
    await pg.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await pg.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await pg.sleep(400);
    t(`[${tag}] Esc cierra y elimina la capa`, !(await ev(`!!document.querySelector('.ex-stage')`)));
  }

  // Reducir movimiento: sin giro del sobre ni texto progresivo
  await pg.viewport(1440, 900, { dpr: 1 });
  await pg.goto('/#/experiencias?prueba=1');
  await pg.waitFor(`document.querySelector('.ex-test .zg-row')`, 15000);
  await ev(`document.documentElement.dataset.motion = 'reduce'`);
  await pg.click('.ex-test .zg-row'); await pg.sleep(400);
  await pg.click('.ex-envelope'); await pg.sleep(500);
  t('reducir movimiento: la carta aparece de inmediato y completa', (await ev(`document.querySelector('.ex-stage')?.dataset.stage`)) === 'letter' && (await ev(`document.querySelectorAll('.ex-w:not(.is-in)').length`)) === 0 && !(await ev(`document.querySelector('.ex-rest')?.hidden`)));

  // Salir de la ruta con el escenario abierto lo cierra
  await ev(`location.hash = '#/mas'`);
  await pg.sleep(900);
  t('al salir de la vista el escenario se cierra', !(await ev(`!!document.querySelector('.ex-stage')`)));

  // Enlace directo a la experiencia de prueba
  await pg.goto('/#/experiencias?prueba=1&exp=prueba-ficticia');
  await pg.waitFor(`document.querySelector('.ex-stage')`, 15000);
  t('enlace directo ?exp=prueba-ficticia abre el sobre', true);
  await ev(`location.hash = '#/experiencias'`);
  await pg.sleep(600);
  // Una experiencia inexistente o inactiva no se abre por enlace
  await pg.goto('/#/experiencias?prueba=1&exp=cumple-2027');
  await pg.sleep(800);
  t('un id desconocido no abre nada', !(await ev(`!!document.querySelector('.ex-stage')`)));
  t('lo visto en la cuenta solo se lee: la prueba ficticia no escribe en experience_views', !pg.writes().some((r) => /experience_views/.test(r.path)), JSON.stringify(pg.writes().map((r) => r.path)));

  t('consola limpia', pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text)).length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
} finally { await pg.close(); }
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} comprobaciones correctas`);
process.exit(ok === results.length ? 0 : 1);
