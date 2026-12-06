// Vista previa privada de la carta con voz: solo lo que nombra el guion, solo en este equipo y con rangos para la voz. Archivos ficticios.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createPreviewServer } from '../../tools/dev-static.mjs';
import { allowedNames, parseRange } from '../../tools/private-preview.mjs';

const AUDIO = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));

function privateTree() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-priv-'));
  const dir = path.join(base, 'paquete');
  const put = (rel, body) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('guion.json', JSON.stringify({ version: 1, audio: { file: 'voz.m4a' }, photos: [{ file: 'fotos/a.webp' }, { file: '../secreto.txt' }, { file: 'notas.txt' }, { file: '.oculto.jpg' }] }));
  put('voz.m4a', AUDIO);
  put('fotos/a.webp', 'imagen');
  put('fotos/no-listada.webp', 'otra');
  put('notas.txt', 'texto privado');
  put('transcripcion.md', 'texto privado');
  put('.oculto.jpg', 'x');
  fs.writeFileSync(path.join(base, 'secreto.txt'), 'fuera');
  return { base, dir };
}

function request(port, target, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: target, method, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function serving(options, fn) {
  const server = createPreviewServer(options);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try { await fn(server.address().port); } finally { server.closeAllConnections?.(); await new Promise((ok) => server.close(ok)); }
}

test('solo se autorizan el guion, la voz y las fotos que nombra (y solo tipos de la carta)', () => {
  const { base, dir } = privateTree();
  try {
    assert.deepEqual([...allowedNames(dir)].sort(), ['fotos/a.webp', 'guion.json', 'voz.m4a']);
    assert.equal(allowedNames(path.join(base, 'no-existe')).size, 0);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('rangos: inicio, tramo, sufijo, más allá del final y formas no admitidas', () => {
  assert.deepEqual(parseRange('bytes=0-', 1000), [0, 999]);
  assert.deepEqual(parseRange('bytes=10-19', 1000), [10, 19]);
  assert.deepEqual(parseRange('bytes=990-5000', 1000), [990, 999]);
  assert.deepEqual(parseRange('bytes=-100', 1000), [900, 999]);
  assert.equal(parseRange('bytes=1000-', 1000), 'invalid');
  assert.equal(parseRange('bytes=20-10', 1000), 'invalid');
  for (const odd of [undefined, '', 'bytes=-', 'bytes=0-1,5-6', 'items=0-1', 'bytes=a-b']) assert.equal(parseRange(odd, 1000), null, String(odd));
});

test('sirve la voz entera o por tramos, sin caché compartida', async () => {
  const { base, dir } = privateTree();
  try {
    await serving({ privateDir: dir }, async (port) => {
      const whole = await request(port, '/__privado/carta/voz.m4a');
      assert.equal(whole.status, 200);
      assert.equal(whole.headers['content-type'], 'audio/mp4');
      assert.equal(whole.headers['accept-ranges'], 'bytes');
      assert.match(whole.headers['cache-control'], /no-store/);
      assert.ok(whole.body.equals(AUDIO));
      const part = await request(port, '/__privado/carta/voz.m4a', { headers: { range: 'bytes=100-199' } });
      assert.equal(part.status, 206);
      assert.equal(part.headers['content-range'], 'bytes 100-199/1000');
      assert.ok(part.body.equals(AUDIO.subarray(100, 200)));
      const past = await request(port, '/__privado/carta/voz.m4a', { headers: { range: 'bytes=5000-' } });
      assert.equal(past.status, 416);
      const head = await request(port, '/__privado/carta/voz.m4a', { method: 'HEAD' });
      assert.equal(head.headers['content-length'], '1000');
      assert.equal(head.body.length, 0);
      assert.equal((await request(port, '/__privado/carta/guion.json')).status, 200);
      assert.equal((await request(port, '/__privado/carta/fotos/a.webp', { headers: { 'sec-fetch-site': 'same-origin' } })).status, 200);
    });
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('nada más: ni sin guion autorizarlo, ni saliendo de la carpeta, ni desde otra web, ni desde otro nombre de equipo', async () => {
  const { base, dir } = privateTree();
  try {
    await serving({ privateDir: dir }, async (port) => {
      for (const target of [
        '/__privado/carta/', '/__privado/carta', '/__privado/', '/__privado/carta/fotos', '/__privado/carta/fotos/', '/__privado/carta/fotos/no-listada.webp',
        '/__privado/carta/notas.txt', '/__privado/carta/transcripcion.md', '/__privado/carta/.oculto.jpg', '/__privado/carta/../secreto.txt',
        '/__privado/carta/%2e%2e/secreto.txt', '/__privado/carta/..%2fsecreto.txt', '/__privado/carta/..%5Csecreto.txt', '/__privado/carta/voz.m4a::$DATA',
        '/__privado/carta/voz.m4a.', '/__privado/carta/VOZ.M4A', '/__privado/otra/voz.m4a', '/__privado/carta/%ZZ',
      ]) assert.equal((await request(port, target)).status, 404, target);
      for (const site of ['cross-site', 'same-site']) assert.equal((await request(port, '/__privado/carta/voz.m4a', { headers: { 'sec-fetch-site': site } })).status, 403, site);
      assert.equal((await request(port, '/__privado/carta/voz.m4a', { headers: { host: 'atacante.test' } })).status, 421);
      assert.equal((await request(port, '/__privado/carta/voz.m4a', { method: 'POST' })).status, 405);
    });
    // Sin el modo privado (npm run dev) la zona no existe.
    await serving({}, async (port) => {
      for (const target of ['/__privado/carta/guion.json', '/__privado/carta/voz.m4a']) assert.equal((await request(port, target)).status, 404, target);
    });
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
