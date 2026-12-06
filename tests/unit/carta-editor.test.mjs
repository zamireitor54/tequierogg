// Corregir la carta sin volver a transcribir nada: las correcciones se aplican encima del guion construido, que no se toca. Todo con una
// carta FICTICIA en carpetas temporales.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createPreviewServer } from '../../tools/dev-static.mjs';
import { applyCorrections, emptyCorrections, parseDoubts, parseOmitted, retimeWords, suggestInsertion } from '../../tools/carta-editor/apply.mjs';
import { currentManifest, manifestErrors, saveCorrections } from '../../tools/carta-editor/files.mjs';
import { exportLetter } from '../../tools/carta-editor/export.mjs';
import { allowedNames } from '../../tools/private-preview.mjs';
import { unitsOf } from '../../app/experiences/reveal.js';
import { isLocalPreview, takeFreshStart } from '../../app/experiences/private-preview.js';
import { REPORT, SOURCE, fictitiousLetter, letterTree } from '../fixtures/carta-fixture.mjs';

const catalog = new Map(['F001', 'F002', 'F003'].map((c) => [c, { width: 400, height: 300 }]));
const base = (id) => fictitiousLetter().narration.segments.find((s) => s.id === id);

test('la carta ficticia es válida', () => assert.deepEqual(manifestErrors(fictitiousLetter()), []));

test('tiempos de palabra: lo que no cambia conserva su momento; lo nuevo cabe entre sus vecinas', () => {
  const old = 'uno dos tres cuatro';
  const w = [1000, 1400, 1800, 2200];
  assert.deepEqual(retimeWords(old, w, old, 1000, 3000), w);
  assert.deepEqual(retimeWords(old, w, 'uno DOS, tres cuatro', 1000, 3000), w);
  assert.deepEqual(retimeWords(old, w, 'uno otra tres cuatro', 1000, 3000), w);
  const inserted = retimeWords(old, w, 'uno dos muy tres cuatro', 1000, 3000);
  assert.deepEqual([inserted[0], inserted[1], inserted[3], inserted[4]], w);
  assert.ok(inserted[2] > 1400 && inserted[2] < 1800, String(inserted));
  for (const text of ['antes uno dos tres cuatro', 'uno dos tres cuatro y después', 'uno cuatro', 'todo distinto aquí']) {
    const out = retimeWords(old, w, text, 1000, 3000);
    assert.equal(out.length, unitsOf(text).length, text);
    assert.ok(out.every((t, i) => t >= 1000 && t <= 3000 && (i === 0 || t >= out[i - 1])), `${text}: ${out}`);
  }
  assert.equal(retimeWords(old, [1, 2], old, 0, 10), undefined);
});

test('dudas y omisiones: dónde están, a partir de la fuente y del informe', () => {
  assert.deepEqual(parseDoubts(SOURCE).map((d) => [d.segmentId, d.wordIndex, d.word]), [['s001', 4, 'ejemplo'], ['s003', 3, 'palabra'], ['s004', 3, 'cuadros']]);
  const omitted = parseOmitted(REPORT);
  assert.deepEqual(omitted.map((o) => [o.text, o.ms]), [['muy', 11400], ['entonces', 23000]]);
  const at = suggestInsertion(fictitiousLetter().narration.segments, omitted[0]);
  assert.deepEqual([at.segmentId, at.suggestion], ['s003', 'muy Aquí falta una palabra importante.'.replace('muy Aquí falta', 'Aquí muy falta')]);
  assert.deepEqual(parseOmitted('sin nada que contar\n'), []);
});

test('aplicar: texto, momento, escenas, fotos y final; el guion de partida no cambia', () => {
  const manifest = fictitiousLetter();
  const before = JSON.stringify(manifest);
  const fix = { ...emptyCorrections(),
    segments: { s003: { base: base('s003').text, text: 'Aquí falta una palabra muy importante.' }, s002: { base: base('s002').text, startMs: 5200 } },
    scenes: [{ id: 'e001', startMs: 0, layout: 'carta' }, { id: 'e009', startMs: 8000, layout: 'una', photos: ['F003'] }],
    photos: { F003: { alt: 'Cuadro de ejemplo tres' } },
    finale: { photos: ['F002', 'F003'] },
  };
  const { manifest: out, problems } = applyCorrections(manifest, fix, { catalog });
  assert.deepEqual(problems, []);
  assert.equal(JSON.stringify(manifest), before);
  const s = Object.fromEntries(out.narration.segments.map((x) => [x.id, x]));
  assert.equal(s.s003.text, 'Aquí falta una palabra muy importante.');
  assert.equal(s.s003.w.length, 6);
  assert.equal(s.s002.startMs, 5200);
  assert.ok(s.s001.endMs <= 5200 && s.s002.w[0] === 5200);
  assert.deepEqual(out.photos.map((p) => p.id).sort(), ['F002', 'F003']);
  assert.deepEqual(out.finale.photos, ['F002', 'F003']);
  assert.deepEqual(manifestErrors(out), []);
});

test('aplicar: lo que no encaja se explica y se deja como estaba', () => {
  const manifest = fictitiousLetter();
  const { manifest: out, problems } = applyCorrections(manifest, { ...emptyCorrections(),
    segments: { s001: { base: 'otro texto', text: 'nuevo' }, s099: { base: 'x', text: 'y' }, s002: { base: base('s002').text, text: '   ' } },
    scenes: [{ id: 'e001', startMs: 0, layout: 'una', photos: ['F003'] }, { id: 'e002', startMs: 9, layout: 'una', photos: ['Z999'] }],
  }, { catalog });
  assert.equal(problems.length, 5, problems.join(' | '));
  assert.equal(out.narration.segments[0].text, base('s001').text);
  assert.ok(manifestErrors(out).length > 0);
});

function request(port, target, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const length = body === undefined ? {} : { 'content-length': Buffer.byteLength(body) };
    const req = http.request({ host: '127.0.0.1', port, path: target, method, headers: { host: `localhost:${port}`, ...length, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
async function serving(options, fn) {
  const server = createPreviewServer(options);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try { await fn(server.address().port); } finally { server.closeAllConnections?.(); await new Promise((ok) => server.close(ok)); }
}

test('editor: solo desde la propia página; guarda las correcciones y la vista previa ya las sirve', async () => {
  const tree = letterTree();
  const original = fs.readFileSync(path.join(tree.dir, 'guion.json'));
  const corrections = path.join(tree.root, 'guion', 'correcciones.json');
  try {
    await serving({ privateDir: tree.dir }, async (port) => {
      const page = await request(port, '/__revision/');
      assert.equal(page.status, 200);
      assert.match(page.headers['content-security-policy'], /default-src 'self'/);
      const data = JSON.parse((await request(port, '/__revision/api/carta')).body);
      assert.deepEqual([data.segments.length, data.doubts.length, data.omitted.length, data.catalog.length], [6, 3, 2, 3]);
      assert.equal((await request(port, '/__revision/foto/F003')).status, 200);
      for (const bad of ['/__revision/foto/..%2f..%2fsecreto', '/__revision/foto/F999', '/__revision/files.mjs', '/__revision/../secreto.txt']) {
        assert.equal((await request(port, bad)).status, 404, bad);
      }
      const fix = { ...emptyCorrections(), segments: { s001: { base: base('s001').text, text: 'Esta carta es inventada.' } },
        scenes: [{ id: 'e001', startMs: 0, layout: 'una', photos: ['F003'] }], photos: { F003: { alt: 'Cuadro de ejemplo tres' } } };
      const send = (headers, body = JSON.stringify(fix)) => request(port, '/__revision/api/correcciones', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
      assert.equal((await send({})).status, 403);                                                         // sin la cabecera del editor
      assert.equal((await send({ 'x-zamge-editor': '1', origin: 'http://atacante.test' })).status, 403);
      assert.equal((await send({ 'x-zamge-editor': '1', 'sec-fetch-site': 'cross-site' })).status, 403);
      assert.equal((await send({ 'x-zamge-editor': '1' }, 'no es json')).status, 400);
      const invalid = await send({ 'x-zamge-editor': '1' }, JSON.stringify({ ...fix, photos: {} }));        // foto nueva sin descripción
      assert.equal(invalid.status, 400);
      assert.ok(!fs.existsSync(corrections));
      assert.equal((await send({ 'x-zamge-editor': '1', origin: `http://localhost:${port}` })).status, 200);
      assert.ok(fs.existsSync(corrections));
      const served = JSON.parse((await request(port, '/__privado/carta/guion.json')).body);
      assert.equal(served.narration.segments[0].text, 'Esta carta es inventada.');
      assert.equal(served.narration.scenes.length, 1);
      assert.equal((await request(port, '/__privado/carta/fotos/F003.webp')).status, 200);                   // la foto añadida sale del catálogo
      assert.equal((await request(port, '/__privado/carta/fotos/F002.webp')).status, 404);                   // la que ya no se usa, no
      assert.equal((await send({ 'x-zamge-editor': '1' })).status, 200);
      assert.equal(fs.readdirSync(path.join(tree.root, 'guion', 'historial')).length, 1);                    // la versión anterior queda guardada
    });
    assert.ok(fs.readFileSync(path.join(tree.dir, 'guion.json')).equals(original), 'el guion construido no se toca');
    const out = exportLetter(tree.dir);
    assert.equal(out.ok, true, out.errors.join());
    assert.deepEqual(out.counts, { tramos: 6, escenas: 1, fotos: 2 });
    assert.deepEqual(fs.readdirSync(path.join(out.target, 'fotos')).sort(), ['F001.webp', 'F003.webp']);
  } finally { tree.remove(); }
});

test('un archivo de correcciones roto no deja sin carta: se sirve el guion construido', () => {
  const tree = letterTree();
  const warn = console.warn;
  console.warn = () => {};
  try {
    fs.writeFileSync(path.join(tree.root, 'guion', 'correcciones.json'), '{roto');
    assert.throws(() => currentManifest(tree.dir));
    assert.ok(allowedNames(tree.dir).has('guion.json'));
    assert.equal(saveCorrections(tree.dir, emptyCorrections()).ok, true);       // guardar de nuevo lo repara, conservando el roto en el historial
    assert.equal(fs.readdirSync(path.join(tree.root, 'guion', 'historial')).length, 1);
  } finally { console.warn = warn; tree.remove(); }
});

test('sin --privado no existe editor', async () => {
  await serving({}, async (port) => {
    assert.equal((await request(port, '/__revision/')).status, 404);
    assert.equal((await request(port, '/__revision/api/correcciones', { method: 'POST', body: '{}' })).status, 405);
  });
});

test('«desde cero»: solo en la vista previa local, y la orden sale de la dirección para no repetirse', () => {
  const at = (href) => new URL(href);
  assert.equal(isLocalPreview(at('http://localhost:4173/?previa=carta&desde=cero')), true);
  const seen = [];
  const history = { state: null, replaceState: (_s, _t, url) => seen.push(url) };
  assert.equal(takeFreshStart(at('http://localhost:4173/?previa=carta&desde=cero#/'), history), true);
  assert.deepEqual(seen, ['/?previa=carta#/']);
  for (const href of ['http://localhost:4173/?previa=carta', 'https://sitio.test/?previa=carta&desde=cero', 'http://localhost:4173/?desde=cero']) {
    assert.equal(takeFreshStart(at(href), history), false, href);
  }
  assert.equal(seen.length, 1);
});
