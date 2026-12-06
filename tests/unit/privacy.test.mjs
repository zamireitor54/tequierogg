// Privacidad de los datos, con datos de PRUEBA: modo privado de textos, segundo capítulo desde la tabla, exportación, publicación sin textos,
// backend «sitio privado» y Recuerdos cuando la base no deja leer sin sesión. Nada sale de este equipo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readPrivateText, SIGN_IN_TO_READ } from '../../app/services/private-texts.js';
import { buildChapterTwoLetters, filesFromRows, loadChapterTwoSource } from '../../app/letters/chapter-two.js';
import { createLettersContent } from '../../app/letters/content.js';
import { createPhotoService } from '../../app/gallery/photo-service.js';
import { createStore, SIGN_IN_TO_SEE } from '../../app/gallery/store.js';
import { buildSite } from '../../tools/build-site.mjs';
import { chapterTwoSql, exportHistoric } from '../../tools/export-private-content.mjs';
import { chapterTwoFixture } from '../fixtures/chapter-two-fixture.mjs';

const require = createRequire(import.meta.url);
const { createApp } = require('../../server/app.js');
const { loadConfig } = require('../../server/config.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-priv-'));

test('textos privados: se leen del cajón con la sesión; sin permiso, se pide iniciar sesión', async () => {
  const asked = [];
  const client = { storage: { from: (b) => ({ download: async (p) => { asked.push(`${b}/${p}`); return { data: { text: async () => '{"dailyMessages":["hola"]}' }, error: null }; } }) } };
  assert.deepEqual(await readPrivateText('diarios', { client }), { dailyMessages: ['hola'] });
  assert.deepEqual(asked, ['contenido/historico/diarios.json']);
  const closed = { storage: { from: () => ({ download: async () => ({ data: null, error: { message: 'not found' } }) }) } };
  await assert.rejects(() => readPrivateText('diarios', { client: closed }), { message: SIGN_IN_TO_READ });
});

const rowsFrom = (data) => Object.entries(data).flatMap(([key, file]) => file.items.map((it, i) => ({
  id: it.id, collection: { daily: 'chapter-two' }[key] || key, number: key === 'months' ? i + 1 : it.number, date_key: it.dateKey || null, title: it.title || null,
  body: it.text, mood: it.mood || null, form: it.form || null, variant: key === 'months' ? it.kind || 'monthly' : null, content_version: 1,
})));

test('segundo capítulo desde la tabla: solo con sesión, y un día sin aprobar no descuadra los demás', async () => {
  const rows = rowsFrom(chapterTwoFixture()).filter((r) => r.id !== 'c2-002');
  let queries = 0;
  const service = (authed) => ({
    getSession: async () => ({ authed }),
    getClient: async () => ({ from: () => ({ select: () => ({ order: () => ({ limit: async () => { queries += 1; return { data: rows, error: null }; } }) }) }) }),
  });
  const base = { hostname: 'zamge.example', release: { url: null, table: true }, fetchImpl: async () => { throw new Error('no debe pedir archivos'); } };
  const out = await loadChapterTwoSource({ ...base, service: service(false) });
  assert.deepEqual([out.source, out.retry, queries], ['none', true, 0]);
  const got = await loadChapterTwoSource({ ...base, service: service(true) });
  assert.equal(got.source, 'released');
  const built = buildChapterTwoLetters(got.data);
  assert.deepEqual(built.problems, []);
  assert.equal(built.letters.length, 606);
  const third = built.letters.find((l) => l.id === 'c2-003');
  assert.deepEqual([third.title, third.dateKey, third.draft], ['Día 3', '2026-11-19', false]);
  const off = await loadChapterTwoSource({ hostname: 'zamge.example', release: { url: null, table: false }, service: service(true) });
  assert.equal(off.source, 'none');
});

test('sin sesión al abrir Cartas, el segundo capítulo se vuelve a pedir en la siguiente carga', async () => {
  let n = 0;
  const content = createLettersContent({
    today: () => '2026-12-04', loadMessages: async () => ({ dailyMessages: [], loveNotes: [], comfortMessages: [], hundredReasons: [], birthdayMessages: [] }), loadMonthly: async () => ({}),
    loadChapterTwo: async () => { n += 1; return n === 1 ? { source: 'none', data: null, retry: true } : { source: 'released', data: filesFromRows(rowsFrom(chapterTwoFixture())) }; },
  });
  await content.load();
  await content.load();
  await content.load();
  assert.equal(n, 2);
  assert.ok(content.byId('c2-001'));
});

test('exportación: solo lo aprobado, con comillas intactas; en borrador no genera nada', () => {
  const data = chapterTwoFixture();
  assert.equal(chapterTwoSql(data).sql, null);
  data['love-notes'] = { ...data['love-notes'], status: 'approved', approvedBy: 'prueba' };
  data['love-notes'].items[0].text = "[PRUEBA] una frase con 'comillas' y más";
  const out = chapterTwoSql(data);
  assert.equal(out.count, data['love-notes'].items.length);
  assert.ok(out.sql.includes("'[PRUEBA] una frase con ''comillas'' y más'"));
  assert.ok(!out.sql.includes('c2-001'));
  assert.match(out.sql, /on conflict \(id\) do nothing/);
});

test('exportación de los textos de siempre: idénticos al releerlos', async () => {
  const out = tmp();
  try {
    const files = await exportHistoric(out);
    assert.deepEqual(Object.keys(files), ['historico/diarios.json', 'historico/colecciones.json', 'historico/mensuales.json']);
    const daily = JSON.parse(fs.readFileSync(path.join(out, 'historico', 'diarios.json'), 'utf8'));
    assert.equal(daily.dailyMessages.length, 365);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('en modo privado la copia publicable no incluye los textos de siempre', () => {
  const normal = buildSite({ dryRun: true, privateTexts: false }).files;
  const closed = buildSite({ dryRun: true, privateTexts: true }).files;
  assert.ok(normal.some((f) => f.startsWith('content/historico/')));
  assert.ok(!closed.some((f) => f.startsWith('content/historico/')));
  assert.equal(normal.length - closed.length, 3);
});

test('backend «sitio privado»: solo lo que usan los avisos', async () => {
  const config = loadConfig({ ZAMGE_PRIVATE_SITE: '1' }, ROOT);
  const server = http.createServer(createApp({ config, subscriptions: {}, notifier: {}, authenticator: {}, root: ROOT, log: console }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const status = async (p) => (await fetch(`http://127.0.0.1:${server.address().port}${p}`)).status;
  try {
    for (const p of ['/', '/index.html', '/app/main.js', '/content/historico/diarios.js', '/img/img%202.jpg', '/una-pagina-antigua']) assert.equal(await status(p), 404, p);
    for (const p of ['/img/brand/icon-192.png', '/sw.js', '/manifest.webmanifest']) assert.equal(await status(p), 200, p);
  } finally { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
});

test('Recuerdos sin permiso y sin sesión: pide entrar (no «revisa tu conexión») y carga al iniciar sesión', async () => {
  let session = null;
  const listeners = new Set();
  const table = (name) => {
    const result = () => (session ? { data: name === 'photos' ? [{ id: 1, url: 'https://x.test/a.jpg', created_at: '2026-01-02T00:00:00Z' }] : [], error: null } : { data: null, error: { message: `permission denied for table ${name}`, code: '42501' } });
    const b = { select: () => b, order: () => b, range: () => b, eq: () => b, limit: () => b, maybeSingle: () => b, then: (ok, ko) => Promise.resolve(result()).then(ok, ko) };
    return b;
  };
  const client = { from: table, auth: { getSession: async () => ({ data: { session }, error: null }), onAuthStateChange: (cb) => { listeners.add(cb); return { data: { subscription: { unsubscribe() {} } } }; } } };
  const win = { addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };
  const memory = new Map();
  const storage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) };
  const store = createStore({ service: createPhotoService({ client, win, storage }), win, storage });
  const warn = console.warn; console.warn = () => {};
  try {
    await store.init();
    assert.deepEqual([store.getState().status, store.getState().error, store.getState().items.length], ['error', SIGN_IN_TO_SEE, 0]);
    session = { user: { id: 'u1' } };
    for (const fn of listeners) fn('SIGNED_IN', session);
    for (let i = 0; i < 100 && store.getState().status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual([store.getState().status, store.getState().items.length], ['ready', 1]);
    session = null;
    for (const fn of listeners) fn('SIGNED_OUT', null);
    for (let i = 0; i < 100 && store.getState().status !== 'error'; i++) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual([store.getState().error, store.getState().items.length], [SIGN_IN_TO_SEE, 0], 'al salir se retira lo que se veía');
  } finally { console.warn = warn; }
});
