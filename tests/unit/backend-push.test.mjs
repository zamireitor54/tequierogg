// Envío del mensajito diario y almacén de suscripciones, con dependencias falsas y carpetas temporales: NUNCA se envía nada real.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createNotifier } = require('../../server/services/notifications.js');
const { createSubscriptionStore } = require('../../server/repositories/subscriptions.js');
const { loadConfig } = require('../../server/config.js');
const { notificationImageUrl, galleryImageUrl, storageObjectOf } = require('../../server/services/gallery-image.js');
const { scheduleDailyPush } = require('../../server/jobs/daily-push.js');

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const ENV = { PUBLIC_APP_URL: 'https://sitio.test/', VAPID_PUBLIC_KEY: 'p', VAPID_PRIVATE_KEY: 'q', ZAMGE_ALLOWED_USER_IDS: `${A},${B}` };
const config = loadConfig(ENV, os.tmpdir());
const quiet = { log() {}, warn() {}, error() {} };

function setup({ records = [], at = '2026-03-10T06:00:00-05:00', fail = null, cfg = config, chapterTwo = undefined } = {}) {
  const sent = []; const updates = [];
  const subscriptions = { listActive: async () => records, update: async (endpoint, patch) => updates.push([endpoint, patch]) };
  const webPush = { sendNotification: async (subscription, payload) => { if (fail) throw Object.assign(new Error('x'), { statusCode: fail }); sent.push([subscription, JSON.parse(payload)]); } };
  const notifier = createNotifier({ config: cfg, subscriptions, loadDailyMessages: async () => Array.from({ length: 365 }, (_, i) => `Día ${i + 1}: mensaje ${i}`), loadChapterTwoMessage: chapterTwo, webPush, now: () => new Date(at), log: quiet });
  return { notifier, sent, updates };
}
const rec = (extra = {}) => ({ user_id: A, endpoint: 'https://p.test/1', subscription: { endpoint: 'https://p.test/1' }, preferred_hour: 6, preferred_minute: 0, user_agent: 'Windows', ...extra });

test('configuración: valores por omisión, barras finales y orígenes', () => {
  assert.equal(config.siteUrl, 'https://sitio.test');
  assert.ok(config.allowedOrigins.includes('https://sitio.test'));
  assert.equal(config.localCron, true);
  assert.equal(loadConfig({ ZAMGE_LOCAL_CRON: '0' }, os.tmpdir()).localCron, false);
  assert.ok(Object.isFrozen(config));
});

test('configuración: solo valen una o dos cuentas bien escritas; si no, ninguna', () => {
  assert.deepEqual(config.allowedUserIds, [A, B]);
  assert.deepEqual(loadConfig({ ZAMGE_ALLOWED_USER_IDS: ` ${A.toUpperCase()} ` }, os.tmpdir()).allowedUserIds, [A]);
  for (const value of ['', 'cualquiera', `${A},nada`, `${A},${B},00000000-0000-4000-8000-00000000000c`]) {
    assert.deepEqual(loadConfig({ ZAMGE_ALLOWED_USER_IDS: value }, os.tmpdir()).allowedUserIds, [], value);
  }
  assert.equal(config.vapidPrevious, null);
  assert.equal(config.privateSite, false);
});

test('solo reciben las suscripciones de las dos cuentas: sin dueño o de otra cuenta, nada', async () => {
  const records = [rec(), rec({ endpoint: 'https://p.test/2', user_id: B }), rec({ endpoint: 'https://p.test/3', user_id: null }), rec({ endpoint: 'https://p.test/4', user_id: '00000000-0000-4000-8000-00000000000c' })];
  const { notifier, sent } = setup({ records });
  await notifier.sendDaily();
  assert.deepEqual(sent.map(([s]) => s.endpoint).length, 2);
  assert.equal((await notifier.sendImmediate('https://p.test/3')).skipped, true);
  const closed = setup({ records, cfg: loadConfig({ ...ENV, ZAMGE_ALLOWED_USER_IDS: '' }, os.tmpdir()) });
  assert.match((await closed.notifier.sendDaily()).reason, /ZAMGE_ALLOWED_USER_IDS/);
  assert.equal(closed.sent.length, 0);
});

test('cambio de claves: si la nueva no vale para un teléfono, se le entrega con la anterior', async () => {
  const tried = [];
  const cfg = loadConfig({ ...ENV, VAPID_PREVIOUS_PUBLIC_KEY: 'vieja-p', VAPID_PREVIOUS_PRIVATE_KEY: 'vieja-q' }, os.tmpdir());
  const subscriptions = { listActive: async () => [rec()], update: async () => true };
  const webPush = { sendNotification: async (_s, _b, options) => { tried.push(options?.vapidDetails?.publicKey || 'actual'); if (!options) throw Object.assign(new Error('x'), { statusCode: 403 }); } };
  const notifier = createNotifier({ config: cfg, subscriptions, loadDailyMessages: async () => Array(365).fill('m'), webPush, now: () => new Date('2026-03-10T06:00:00-05:00'), log: quiet });
  const result = await notifier.sendDaily();
  assert.deepEqual(tried, ['actual', 'vieja-p']);
  assert.deepEqual([result.sent[0].status, result.sent[0].previousKey], ['sent', true]);
});

test('sitio privado: la notificación no lleva ninguna foto', async () => {
  const { notifier, sent } = setup({ records: [rec()], cfg: loadConfig({ ...ENV, ZAMGE_PRIVATE_SITE: '1' }, os.tmpdir()) });
  await notifier.sendDaily();
  assert.equal('image' in sent[0][1], false);
});

test('envía a la hora preferida, con la carga que esperan el service worker y el enlace', async () => {
  const { notifier, sent, updates } = setup({ records: [rec()] });
  const result = await notifier.sendDaily();
  assert.equal(result.sent[0].status, 'sent');
  const payload = sent[0][1];
  assert.equal(payload.data.url, 'https://sitio.test/?calendarDay=113&openCalendar=1');
  assert.equal(payload.title, 'Mensajito del dia 114');
  assert.equal(payload.body, 'mensaje 113');
  assert.equal(payload.tag, 'zamge-day-113');
  assert.equal(payload.icon, 'https://sitio.test/img/brand/icon-192.png');
  assert.equal(payload.image, 'https://sitio.test/img/mini_nina.jpg');
  assert.equal(updates[0][1].last_sent_at, new Date('2026-03-10T06:00:00-05:00').toISOString());
});

test('en el móvil no lleva imagen y el título es corto', async () => {
  const { notifier, sent } = setup({ records: [rec({ user_agent: 'iPhone Mobile' })] });
  await notifier.sendDaily();
  assert.equal(sent[0][1].title, 'Mensajito de hoy');
  assert.equal('image' in sent[0][1], false);
  assert.equal(sent[0][1].data.preferTextOnly, true);
});

test('no repite en el mismo día, respeta la hora y el cron de Vercel la ignora', async () => {
  const already = setup({ records: [rec({ last_sent_at: '2026-03-10T11:00:00Z' })] });
  assert.equal((await already.notifier.sendDaily()).sent[0].status, 'already-sent-today');
  const early = setup({ records: [rec()], at: '2026-03-10T05:59:00-05:00' });
  assert.equal((await early.notifier.sendDaily()).sent[0].status, 'skipped-time');
  assert.equal((await early.notifier.sendDaily({ ignorePreferredTime: true })).sent[0].status, 'sent');
});

test('fuera del capítulo no envía nada; el envío forzado recorta al rango', async () => {
  const after = setup({ records: [rec()], at: '2026-11-17T06:00:00-05:00' });
  assert.equal((await after.notifier.sendDaily()).skipped, true);
  assert.equal(after.sent.length, 0);
  assert.equal((await after.notifier.sendDaily({ force: true, isTest: true })).dayNum, 364);
  assert.equal(after.sent[0][1].title, 'Mensajito de prueba');
});

test('una suscripción caducada (410) se desactiva', async () => {
  const gone = setup({ records: [rec()], fail: 410 });
  assert.equal((await gone.notifier.sendDaily()).sent[0].status, 'deactivated');
  assert.equal(gone.updates[0][1].is_active, false);
  const broken = setup({ records: [rec()], fail: 500 });
  assert.equal((await broken.notifier.sendDaily()).sent[0].status, 'failed');
  assert.equal(broken.updates.length, 0);
});

test('envío inmediato: solo a ese dispositivo, desde las 6:00 y una vez', async () => {
  const early = setup({ records: [rec()], at: '2026-03-10T05:00:00-05:00' });
  assert.equal((await early.notifier.sendImmediate('https://p.test/1')).skipped, true);
  const ok = setup({ records: [rec(), rec({ endpoint: 'https://p.test/2' })], at: '2026-03-10T09:00:00-05:00' });
  assert.equal((await ok.notifier.sendImmediate('https://p.test/1')).sent.length, 1);
  assert.equal(ok.sent.length, 1);
  assert.equal((await ok.notifier.sendImmediate('https://p.test/otro')).skipped, true);
});

test('sin claves VAPID no se intenta enviar', async () => {
  const { notifier } = setup({ records: [rec()], cfg: loadConfig({}, os.tmpdir()) });
  await assert.rejects(notifier.sendDaily(), /VAPID/);
});

test('imagen: las fotos de Supabase se piden redimensionadas', () => {
  const url = new URL(notificationImageUrl('https://x.supabase.co/storage/v1/object/public/photos/a.jpg', 'https://sitio.test'));
  assert.equal(url.searchParams.get('width'), '1200');
  assert.equal(notificationImageUrl('img/a.jpg', 'https://sitio.test/'), 'https://sitio.test/img/a.jpg');
});

test('almacén en archivo: guarda, actualiza y NUNCA devuelve las claves en los ajustes', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-subs-'));
  try {
    const store = createSubscriptionStore({ dataDir });
    await store.upsert({ endpoint: 'e1', subscription: { endpoint: 'e1' }, keys: { auth: 'secreta' }, is_active: true, preferred_hour: 6, preferred_minute: 0 });
    await store.upsert({ endpoint: 'e1', user_agent: 'ua' });
    assert.equal((await store.listActive()).length, 1);
    assert.equal(await store.ownerOf('e1'), '');                         // sin dueño todavía: nadie puede leerla desde la aplicación
    assert.equal(await store.settingsOf('e1', A), null);
    assert.equal(await store.update('e1', { is_active: false }, { userId: A }), false);
    await store.upsert({ endpoint: 'e1', user_id: A });
    assert.equal(await store.ownerOf('e1'), A);
    assert.equal(await store.ownerOf('no-existe'), null);
    assert.deepEqual(await store.settingsOf('e1', A), { endpoint: 'e1', is_active: true, preferred_hour: 6, preferred_minute: 0 });
    assert.equal(await store.settingsOf('e1', B), null);
    assert.equal(await store.settingsOf('e1'), null);
    assert.equal(await store.update('e1', { is_active: false }, { userId: B }), false);
    assert.equal((await store.listActive()).length, 1);
    assert.equal(await store.update('e1', { is_active: false }, { userId: A }), true);
    assert.equal(await store.update('no-existe', { is_active: false }), false);
    assert.equal((await store.listActive()).length, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'push-subscriptions.json'), 'utf8')).length, 1);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('la tarea interna se programa cada minuto en la hora de Bogotá', () => {
  const seen = [];
  scheduleDailyPush({ cron: { schedule: (...a) => seen.push(a) }, notifier: {}, timezone: 'America/Bogota', log: quiet });
  assert.equal(seen[0][0], '* * * * *');
  assert.deepEqual(seen[0][2], { timezone: 'America/Bogota' });
});

test('segundo capítulo: el texto aprobado de esa fecha (hora de Bogotá) y el enlace «2:N»; sin texto, nada', async () => {
  const asked = [];
  const chapterTwo = async (dateKey) => { asked.push(dateKey); return dateKey === '2026-12-06' ? 'Texto inventado del día veinte.' : null; };
  const two = setup({ records: [rec()], at: '2026-12-06T06:00:00-05:00', chapterTwo });
  const result = await two.notifier.sendDaily();
  assert.deepEqual([result.chapter, result.dayNum], [2, 19]);
  const [, payload] = two.sent[0];
  assert.equal(payload.body, 'Texto inventado del día veinte.');
  assert.equal(payload.data.url, 'https://sitio.test/?calendarDay=2:19&openCalendar=1');
  assert.equal(payload.tag, 'zamge-day-2-19');
  assert.deepEqual(asked, ['2026-12-06']);
  const missing = setup({ records: [rec()], at: '2026-12-07T06:00:00-05:00', chapterTwo });
  assert.equal((await missing.notifier.sendDaily()).skipped, true);
  assert.equal(missing.sent.length, 0);
  const after = setup({ records: [rec()], at: '2027-11-17T06:00:00-05:00', chapterTwo: async () => 'x' });
  assert.equal((await after.notifier.sendDaily()).skipped, true, 'después del segundo capítulo no se envía nada');
});

test('transición: los dispositivos antiguos SIN dueño reciben hasta la fecha configurada, nunca los de otra cuenta', async () => {
  const records = [rec({ user_id: null }), rec({ endpoint: 'https://p.test/2', user_id: '00000000-0000-4000-8000-00000000000c' }), rec({ endpoint: 'https://p.test/3', user_id: B })];
  const cfg = loadConfig({ ...ENV, ZAMGE_UNOWNED_PUSH_UNTIL: '2026-03-31' }, os.tmpdir());
  assert.equal(cfg.unownedPushUntil, '2026-03-31');
  assert.equal(loadConfig({ ...ENV, ZAMGE_UNOWNED_PUSH_UNTIL: 'siempre' }, os.tmpdir()).unownedPushUntil, '');
  const during = setup({ records, cfg });
  assert.deepEqual((await during.notifier.sendDaily()).sent.map((r) => r.endpoint).sort(), ['https://p.test/1', 'https://p.test/3']);
  const ended = setup({ records, cfg, at: '2026-04-01T06:00:00-05:00' });
  assert.deepEqual((await ended.notifier.sendDaily()).sent.map((r) => r.endpoint), ['https://p.test/3']);
});

test('imagen del aviso: el cajón es privado, así que se envía una dirección FIRMADA de la foto (nunca la pública)', async () => {
  const signedFor = [];
  const supabase = {
    from: () => ({ select: () => ({ not: () => ({ limit: async () => ({ data: [{ url: 'https://x.supabase.co/storage/v1/object/public/recuerdos/recuerdos/a%20b.jpg' }], error: null }) }) }) }),
    storage: { from: (bucket) => ({ createSignedUrl: async (path, ttl, opts) => { signedFor.push([bucket, path, ttl, opts.transform.width]); return { data: { signedUrl: 'https://x.supabase.co/storage/v1/render/image/sign/recuerdos/firmada?token=t' }, error: null }; } }) },
  };
  const url = await galleryImageUrl({ supabase, siteUrl: 'https://sitio.test', assetUrl: 'https://sitio.test', log: quiet });
  assert.equal(url, 'https://x.supabase.co/storage/v1/render/image/sign/recuerdos/firmada?token=t');
  assert.deepEqual(signedFor, [['recuerdos', 'recuerdos/a b.jpg', 172800, 1200]]);
  const failing = { ...supabase, storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: new Error('no') }) }) } };
  assert.equal(await galleryImageUrl({ supabase: failing, siteUrl: 'https://sitio.test', assetUrl: 'https://sitio.test', log: quiet }), 'https://sitio.test/img/mini_nina.jpg');
  assert.equal(storageObjectOf('https://sitio.test/img/a.jpg'), null);
});
