// Diálogo de «Mensajitos diarios» (#/notificaciones) de principio a fin, con el backend, el service worker y la suscripción push
// SIMULADOS: no se registra nada real ni se envía ninguna notificación. Uso: node tests/e2e/notifications.mjs
import { launch, outDir } from './lib/harness.mjs';

const OUT = outDir('notifications');
const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 300)}`); };

// Service worker y PushManager de mentira (el de Chrome intentaría hablar con un servicio push real).
const FAKE_PUSH = `
  window.__push = { sub: null };
  const subscription = { endpoint: 'https://push.test/dispositivo', toJSON: () => ({ endpoint: 'https://push.test/dispositivo', keys: { p256dh: 'a', auth: 'b' } }) };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register: async () => ({ pushManager: {
    getSubscription: async () => window.__push.sub, subscribe: async () => (window.__push.sub = subscription) } }) } });
  if (window.Notification) { let perm = 'default'; Object.defineProperty(Notification, 'permission', { configurable: true, get: () => perm }); Notification.requestPermission = async () => (perm = 'granted'); }`;

const DIALOG = '#push-settings-modal';
const OPEN = `!!document.querySelector('${DIALOG}:not([hidden])')`;
const CLOSED = `!!document.querySelector('${DIALOG}[hidden]') && location.hash === '#/mas'`;
const SHEET = (re) => `[...document.querySelectorAll('dialog.zg-sheet[open]')].some((d) => ${re}.test(d.textContent))`;
const text = (pg, id) => pg.eval(`document.getElementById('${id}').textContent.replace(/\\s+/g, ' ').trim()`);
const exceptions = (pg) => pg.consoleLog.filter((c) => c.kind === 'exception');

const pg = await launch({ gzip: true, push: 'ok', authed: true });
try {
  for (const [w, h, mobile, tag] of [[390, 844, true, 'm'], [1440, 900, false, 'd']]) {
    await pg.viewport(w, h, { dpr: 1, mobile });
    await pg.prepare({ reducedMotion: true, script: FAKE_PUSH });
    pg.pushCalls.length = 0;
    await pg.goto('/#/mas');
    await pg.waitFor("!!document.querySelector('[data-view=mas]:not([hidden])')", 15000);
    await pg.eval("location.hash = '#/notificaciones'");
    await pg.waitFor(OPEN, 15000);
    await pg.sleep(300);
    await pg.shot(`${OUT}/abierto-${tag}.png`);
    t(`[${tag}] se abre sin cargar hojas ni scripts antiguos`, !pg.network().list.some((r) => /\/(styles\.css|css\/|js\/|notes\.js)/.test(r.url)));
    t(`[${tag}] fondo inerte y sin scroll`, await pg.eval("document.getElementById('zg-main').inert && document.documentElement.classList.contains('zg-modal-open')"));
    t(`[${tag}] sin suscripción: interruptor apagado y explicación`, (await pg.eval("!document.getElementById('push-enabled').checked")) && /Actívalos cuando quieras/.test(await text(pg, 'push-settings-status')), await text(pg, 'push-settings-status'));

    await pg.click(`${DIALOG} label`);
    t(`[${tag}] al encender se anuncia como activo (sin punto doble)`, /Mensajes activos\./.test(await text(pg, 'push-live-state')) && !/\.\./.test(await text(pg, 'push-live-state')), await text(pg, 'push-live-state'));
    await pg.click('#btn-save-push-settings');
    await pg.waitFor(SHEET('/Mensajitos diarios activados/'), 8000);
    await pg.sleep(500);
    const posts = pg.pushCalls.filter((c) => c.method === 'POST');
    const paths = posts.map((c) => c.path);
    t(`[${tag}] activar: suscribe, guarda ajustes y pide el de hoy`, ['/api/push/subscribe', '/api/push/settings', '/api/push/send-now'].every((p) => paths.includes(p)), paths.join());
    t(`[${tag}] cada petición lleva el token de la sesión`, posts.every((c) => pg.mock.sessions.has(c.authorization.replace(/^Bearer /, ''))), paths.join());
    t(`[${tag}] el diálogo se cierra, vuelve a Más y el aviso sigue abierto`, (await pg.eval(CLOSED)) && (await pg.eval(SHEET('/Llegarán cada mañana/'))));
    t(`[${tag}] fondo libre al cerrar`, await pg.eval("!document.getElementById('zg-main').inert && !document.documentElement.classList.contains('zg-modal-open')"));
    await pg.eval("document.querySelector('dialog.zg-sheet[open] [data-sheet-close]').click()");
    await pg.sleep(500);

    await pg.eval("location.hash = '#/notificaciones'");
    await pg.waitFor(OPEN, 15000);
    t(`[${tag}] ya suscrito: se lee el ajuste y aparece encendido`, await pg.eval("document.getElementById('push-enabled').checked"));
    pg.pushCalls.length = 0;
    await pg.click(`${DIALOG} label`);
    await pg.click('#btn-save-push-settings');
    await pg.waitFor(SHEET('/desactivados/'), 8000);
    t(`[${tag}] pausar guarda el ajuste y no pide ningún envío`, pg.pushCalls.some((c) => c.path === '/api/push/settings') && !pg.pushCalls.some((c) => c.path === '/api/push/send-now'), JSON.stringify(pg.pushCalls));
    await pg.eval("document.querySelector('dialog.zg-sheet[open] [data-sheet-close]').click()");
    await pg.sleep(500);

    for (const [how, action] of [['la X', () => pg.click('#btn-close-push-settings-x')], ['Cancelar', () => pg.click('#btn-cancel-push-settings')],
      ['el fondo', () => pg.eval(`document.querySelector('${DIALOG}').click()`)], ['Atrás del navegador', () => pg.eval('history.back()')]]) {
      await pg.eval("location.hash = '#/notificaciones'");
      await pg.waitFor(OPEN, 15000);
      await action();
      let ok = true;
      try { await pg.waitFor(CLOSED, 5000); } catch { ok = false; }
      t(`[${tag}] se cierra con ${how}`, ok, await pg.eval('location.hash'));
    }
    t(`[${tag}] un solo diálogo y sin excepciones`, (await pg.eval(`document.querySelectorAll('${DIALOG}').length`)) === 1 && !exceptions(pg).length, JSON.stringify(exceptions(pg)));
  }
} finally { await pg.close(); }

const off = await launch({ gzip: true });
try {
  await off.viewport(390, 844, { dpr: 1, mobile: true });
  await off.prepare({ reducedMotion: true, script: FAKE_PUSH });
  await off.goto('/#/notificaciones');
  await off.waitFor(OPEN, 15000);
  await off.shot(`${OUT}/sin-backend.png`);
  t('sin backend: explica que no está disponible', /Avisos no disponibles/.test(await text(off, 'push-live-state')) && /backend/.test(await text(off, 'push-settings-status')));
  t('sin backend: no se puede activar ni guardar', await off.eval("document.getElementById('push-enabled').disabled && document.getElementById('btn-save-push-settings').disabled"));
  await off.click('#btn-close-push-settings-x');
  await off.sleep(600);
  t('sin backend: se cierra y deja la página usable', await off.eval(`!!document.querySelector('${DIALOG}[hidden]') && !document.getElementById('zg-main').inert`));
  t('sin backend: sin excepciones', !exceptions(off).length, JSON.stringify(exceptions(off)));
} finally { await off.close(); }

const signedOut = await launch({ gzip: true, push: 'ok' });
try {
  await signedOut.viewport(390, 844, { dpr: 1, mobile: true });
  await signedOut.prepare({ reducedMotion: true, authed: false, script: FAKE_PUSH });
  await signedOut.goto('/#/notificaciones');
  await signedOut.waitFor(OPEN, 15000);
  await signedOut.click(`${DIALOG} label`);
  await signedOut.click('#btn-save-push-settings');
  await signedOut.waitFor(SHEET('/entra primero con tu cuenta/'), 8000);
  t('sin sesión: pide entrar y no sale ninguna petición que cambie algo', !signedOut.pushCalls.some((c) => c.method === 'POST'), JSON.stringify(signedOut.pushCalls.map((c) => c.path)));
  t('sin sesión: no se crea suscripción en el navegador', await signedOut.eval('window.__push.sub === null'));
  t('sin sesión: sin excepciones', !exceptions(signedOut).length, JSON.stringify(exceptions(signedOut)));
} finally { await signedOut.close(); }

const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} comprobaciones fallaron` : `\nTodo en orden (${results.length})`);
process.exit(failed ? 1 : 0);
