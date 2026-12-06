// Capturas de pantalla de ZAMGE 2.0 con datos simulados. Uso:  node tests/e2e/screens.mjs [carpeta-de-salida]
// Por defecto guarda en .artifacts/runs/<ejecución>/screens (ignorada por Git). Nada sale a servicios reales.
import path from 'node:path';
import { launch, REPO, outDir } from './lib/harness.mjs';

const OUT = process.argv[2] ? path.resolve(process.argv[2]) : outDir('screens');
const pg = await launch({ gzip: true });
const failures = [];
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { failures.push(name); console.log('FAIL', name, '→', e.message.split('\n')[0]); } };
const shot = (name, opts) => pg.shot(path.join(OUT, `${name}.png`), { ...opts, force: true });

try {
  /* Inicio en todas las resoluciones de la misión (más 1920×720 para pantallas anchas y bajas) */
  for (const [w, h, mobile, dpr] of [[320, 640, true, 2], [360, 800, true, 2], [390, 844, true, 2], [430, 932, true, 2], [768, 1024, false, 1], [1280, 720, false, 1], [1440, 900, false, 1], [1920, 1080, false, 1], [1920, 720, false, 1]]) {
    await step(`home-${w}x${h}`, async () => {
      await pg.viewport(w, h, { mobile, dpr });
      await pg.prepare({});
      await pg.goto('/');
      await pg.waitFor("document.querySelector('#home-msg:not([data-state=loading])')", 10000).catch(() => {});
      await pg.sleep(900);
      await shot(`home-${w}x${h}`);
      if ([390, 1440].includes(w)) {
        // En la captura completa la navegación inferior (fixed) caería a mitad de página: se pega al final del contenido.
        await pg.eval("(() => { const n = document.querySelector('.zg-nav-bottom'); if (n) n.style.position = 'static'; })()");
        await shot(`home-${w}x${h}-completa`, { full: true });
      }
    });
  }
  if (process.env.ONLY_HOME) { await pg.close(); console.log(failures.length ? `${failures.length} paso(s) fallaron: ${failures.join(', ')}` : 'Capturas de Inicio generadas en ' + OUT); process.exit(failures.length ? 1 : 0); }

  /* Móvil 390: navegación y módulos */
  await pg.viewport(390, 844, { mobile: true, dpr: 2 });
  await pg.prepare({});
  await step('mas-390', async () => { await pg.goto('/#/mas'); await pg.sleep(500); await shot('mas-390'); });
  await step('recuerdos-390', async () => { await pg.goto('/#/recuerdos'); await pg.waitFor("document.querySelector('[data-view=recuerdos]:not([hidden]) .gg-card__img')", 12000); await pg.sleep(1200); await shot('recuerdos-390'); });
  await step('cartas-390', async () => { await pg.goto('/#/cartas'); await pg.waitFor("document.querySelector('[data-view=cartas]:not([hidden]) .lt-home')", 12000); await pg.sleep(600); await shot('cartas-390'); });
  await step('cartas-calendario-390', async () => { await pg.goto('/#/cartas?col=chapter-one'); await pg.waitFor("document.querySelector('[data-view=cartas]:not([hidden]) .lt-cal')", 12000); await pg.sleep(500); await shot('cartas-calendario-390'); });
  await step('lugares-390', async () => { await pg.goto('/#/lugares'); await pg.waitFor("document.querySelector('[data-view=lugares]:not([hidden]) .leaflet-container')", 15000); await pg.sleep(1500); await shot('lugares-390'); });
  await step('tiempo-390', async () => { await pg.goto('/#/tiempo'); await pg.sleep(900); await shot('tiempo-390'); });
  await step('experiencias-390', async () => { await pg.goto('/#/experiencias'); await pg.sleep(500); await shot('experiencias-390'); });
  await step('ajustes-390', async () => { await pg.goto('/#/ajustes'); await pg.sleep(500); await shot('ajustes-390'); });

  /* Modales */
  await step('recuerdo-contigo-390', async () => { await pg.goto('/'); await pg.click('.home-recuerdo'); await pg.sleep(600); await shot('modal-recuerdo-contigo-390'); });
  await step('cuenta-390', async () => { await pg.goto('/#/cuenta'); await pg.waitFor("document.querySelector('dialog.gf-dialog--auth[open]')", 15000); await pg.sleep(500); await shot('modal-cuenta-390'); });
  await step('notificaciones-390', async () => { await pg.goto('/#/notificaciones'); await pg.waitFor("document.querySelector('#push-settings-modal:not([hidden])')", 15000); await pg.sleep(500); await shot('modal-notificaciones-390'); });
  await step('cuadernos-390', async () => { await pg.goto('/#/cuadernos'); await pg.waitFor("document.querySelector('.nb-frame')", 15000); await pg.sleep(500); await shot('modal-cuadernos-390'); });

  /* Escritorio 1440: resto de vistas */
  await pg.viewport(1440, 900, { dpr: 1 });
  await pg.prepare({});
  await step('mas-1440', async () => { await pg.goto('/#/mas'); await pg.sleep(500); await shot('mas-1440'); });
  await step('recuerdos-1440', async () => { await pg.goto('/#/recuerdos'); await pg.waitFor("document.querySelector('[data-view=recuerdos]:not([hidden]) .gg-card__img')", 12000); await pg.sleep(1200); await shot('recuerdos-1440'); });
  await step('cartas-1440', async () => { await pg.goto('/#/cartas'); await pg.waitFor("document.querySelector('[data-view=cartas]:not([hidden]) .lt-home')", 12000); await pg.sleep(600); await shot('cartas-1440'); });
  await step('lugares-1440', async () => { await pg.goto('/#/lugares'); await pg.waitFor("document.querySelector('[data-view=lugares]:not([hidden]) .leaflet-container')", 15000); await pg.sleep(1500); await shot('lugares-1440'); });
} finally {
  await pg.close();
}
console.log(failures.length ? `\n${failures.length} paso(s) fallaron: ${failures.join(', ')}` : '\nTodas las capturas generadas en ' + OUT);
process.exit(failures.length ? 1 : 0);
