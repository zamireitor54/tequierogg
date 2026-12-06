// La vista previa local de verdad (tools/dev-static.mjs) en un Chrome de verdad: aunque la página lo intente, no escribe en Supabase ni
// habla con los avisos. «Supabase» es el simulado del arnés, puesto detrás de la barrera. Uso: node tests/e2e/aislamiento.mjs
import { launch, outDir, SUPA_URL, makePhotos } from './lib/harness.mjs';
import { createPreviewServer } from '../../tools/dev-static.mjs';
import { BLOCKED_MESSAGE } from '../../app/services/read-only.js';
import { SUPABASE } from '../../app/config.js';

const OUT = outDir('aislamiento');
const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 300)}`); };

let mock = null;
const reached = [];
const preview = createPreviewServer({
  upstream: SUPABASE.projectUrl,
  log: () => {},
  fetchImpl: async (target, init) => {
    const url = new URL(target);
    reached.push(`${init.method} ${url.pathname}`);
    const r = await mock.handle({ method: init.method, url, headers: init.headers, raw: init.body || null });
    return new Response(r.status === 204 || init.method === 'HEAD' ? null : r.body ?? '', { status: r.status ?? 200, headers: { 'content-type': r.type || 'application/json', ...(r.headers || {}) } });
  },
});
await new Promise((ok) => preview.listen(0, '127.0.0.1', ok));
const DEV = `http://127.0.0.1:${preview.address().port}`;

const pg = await launch({ authed: true, push: 'ok', photos: makePhotos(12), passthrough: [DEV] });
mock = pg.mock;
const open = async (path) => {
  await pg.cdp.send('Page.navigate', { url: 'about:blank' });
  await pg.sleep(150);
  pg.consoleLog.length = 0; pg.external.length = 0;
  await pg.cdp.send('Page.navigate', { url: DEV + path });
  await pg.waitFor("document.readyState === 'complete' && !!document.querySelector('#zg-main [data-view]:not([hidden])')", 20000);
  await pg.sleep(700);
};
const cspErrors = () => pg.consoleLog.filter((c) => /Content Security Policy/i.test(c.text));
const exceptions = () => pg.consoleLog.filter((c) => c.kind === 'exception');
const outside = () => pg.external.filter((e) => e.host.endsWith('supabase.co') || e.host.endsWith('vercel.app'));

try {
  await pg.viewport(390, 844, { dpr: 1, mobile: true });
  await pg.prepare({ authed: true, reducedMotion: true });

  await open('/#/recuerdos');
  await pg.waitFor("document.querySelectorAll('#zg-main img').length > 3 && [...document.querySelectorAll('#zg-main img')].some((i) => i.complete && i.naturalWidth > 0)", 20000);
  t('los recuerdos se leen y las fotos se ven', true);
  t('la lectura pasa por la barrera', reached.some((r) => r.startsWith('GET /rest/v1/photos')), reached.slice(0, 5).join(' · '));
  t('del navegador a Supabase solo salen imágenes', outside().every((e) => e.method === 'GET' && /^\/storage\/v1\/(object|render)\//.test(e.path)), JSON.stringify(outside().slice(0, 4)));
  t('Recuerdos: la política no estorba a la aplicación', !cspErrors().length, JSON.stringify(cspErrors().slice(0, 3)));
  await pg.shot(`${OUT}/recuerdos.png`);

  // Con el propio cliente de la aplicación y la sesión abierta: cambiar, borrar y subir se rechazan.
  const tries = await pg.eval(`(async () => {
    const { photoService } = await import('/app/gallery/photo-service.js');
    const client = await photoService.getClient();
    const session = (await client.auth.getSession()).data.session;
    const said = (reply) => reply.error ? String(reply.error.message || reply.error) : 'SIN ERROR';
    const read = await client.from('photos').select('id').limit(1);
    return {
      signedIn: !!session,
      read: read.error ? said(read) : read.data.length,
      insert: said(await client.from('photos').insert({ path: 'x' })),
      update: said(await client.from('photos').update({ description: 'x' }).eq('id', 1)),
      remove: said(await client.from('photos').delete().eq('id', 1)),
      upload: said(await client.storage.from('recuerdos').upload('prueba.txt', new Blob(['x']))),
      erase: said(await client.storage.from('recuerdos').remove(['prueba.txt'])),
    };
  })()`);
  t('hay sesión y se puede leer', tries.signedIn && tries.read === 1, JSON.stringify(tries));
  for (const action of ['insert', 'update', 'remove', 'upload', 'erase']) t(`con el cliente de la app, ${action} se rechaza con explicación`, tries[action].includes(BLOCKED_MESSAGE), tries[action]);

  // Y saltándose el cliente: la política del documento corta las peticiones directas y la barrera responde 403 a las que pasan por ella.
  const direct = await pg.eval(`(async () => {
    const out = {};
    const attempt = async (name, fn) => { try { out[name] = await fn(); } catch (error) { out[name] = 'cortada'; } };
    await attempt('supabase', async () => (await fetch('${SUPA_URL}/rest/v1/photos', { method: 'POST', body: '{}' })).status);
    await attempt('lectura', async () => (await fetch('${SUPA_URL}/rest/v1/photos?select=id')).status);
    await attempt('avisos', async () => (await fetch('https://zamge.vercel.app/api/push/send-test', { method: 'POST' })).status);
    await attempt('baliza', async () => navigator.sendBeacon('${SUPA_URL}/rest/v1/photos', '{}'));
    await attempt('xhr', () => new Promise((resolve, reject) => { const x = new XMLHttpRequest(); x.open('DELETE', '${SUPA_URL}/rest/v1/photos'); x.onload = () => resolve(x.status); x.onerror = () => reject(); x.send(); }));
    await attempt('barrera', async () => (await fetch('/__supabase/rest/v1/photos?id=eq.1', { method: 'DELETE' })).status);
    await attempt('salida', async () => (await fetch('/__supabase/auth/v1/logout', { method: 'POST' })).status);
    return out;
  })()`);
  await pg.sleep(500);
  t('peticiones directas a Supabase y a los avisos: cortadas por la política', ['supabase', 'lectura', 'avisos', 'xhr'].every((k) => direct[k] === 'cortada'), JSON.stringify(direct));
  t('a través de la barrera: 403', direct.barrera === 403 && direct.salida === 403, JSON.stringify(direct));
  t('nada que escriba llegó a Supabase', !mock.writes().length && reached.every((r) => /^(GET|HEAD) /.test(r) || /^POST \/(auth\/v1\/token|storage\/v1\/object\/(sign|list)\/)/.test(r)), JSON.stringify([mock.writes().map((w) => `${w.method} ${w.path}`), reached.filter((r) => !r.startsWith('GET'))]));
  t('nada que escriba salió hacia fuera', !pg.external.some((e) => !['GET', 'HEAD', 'OPTIONS'].includes(e.method) && e.action !== 'preflight'), JSON.stringify(pg.external.filter((e) => e.method !== 'GET').slice(0, 4)));

  await open('/#/notificaciones');
  await pg.waitFor("!!document.querySelector('#push-settings-modal:not([hidden])')", 15000);
  await pg.sleep(300);
  const dialog = await pg.eval("document.getElementById('push-settings-modal').textContent.replace(/\\s+/g, ' ')");
  t('avisos: dice que aquí están desactivados y no deja activarlos', /avisos están desactivados/i.test(dialog) && await pg.eval("document.getElementById('push-enabled').disabled && document.getElementById('btn-save-push-settings').disabled"), dialog.slice(0, 200));
  t('avisos: ninguna petición al servidor publicado', !pg.pushCalls.length && !pg.external.some((e) => e.host.endsWith('vercel.app')), JSON.stringify(pg.pushCalls));

  for (const path of ['/', '/#/cartas', '/#/lugares', '/#/cuadernos', '/#/experiencias', '/#/mas', '/#/tiempo']) {
    await open(path);
    t(`${path}: sin choques con la política ni excepciones`, !cspErrors().length && !exceptions().length, JSON.stringify([...cspErrors(), ...exceptions()].slice(0, 3)));
  }
  t('al final del recorrido, Supabase sigue sin ninguna escritura', !mock.writes().length, JSON.stringify(mock.writes().map((w) => `${w.method} ${w.path}`)));
} finally {
  await pg.close();
  preview.closeAllConnections?.();
  preview.close();
}

const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} comprobaciones fallaron` : `\nTodo en orden (${results.length})`);
process.exit(failed ? 1 : 0);
