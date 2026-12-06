// Proporción real de las fotos de Recuerdos: lector de cabecera (JPEG con orientación EXIF, PNG, WebP), sonda con Range, caché v2 que
// ignora la v1 y fuentes NO recortadas. Todo con bytes sintéticos o fotos ya versionadas del repositorio (`img/`); sin red real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() };

const img = await import('../../app/gallery/image-service.js');
const { parseImageSize, probeImageSize, measure, knownRatio, storedRatio, rememberRatio, flushImageCaches, isCroppedUrl, cardSources } = img;
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const u16 = (n) => Buffer.from([n >> 8, n & 255]);

/** JPEG mínimo: SOI + (APP1 EXIF con orientación) + SOF0 + EOI. */
function jpeg({ w, h, orientation = 0, little = true, app0 = false }) {
  const parts = [Buffer.from([0xff, 0xd8])];
  if (app0) parts.push(Buffer.from([0xff, 0xe0]), u16(16), Buffer.from('JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00'));
  if (orientation) {
    const w16 = (n) => (little ? Buffer.from([n & 255, n >> 8]) : u16(n));
    const w32 = (n) => (little ? Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24]) : Buffer.from([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]));
    const tiff = Buffer.concat([Buffer.from(little ? 'II' : 'MM'), w16(42), w32(8), w16(1), w16(0x0112), w16(3), w32(1), w16(orientation), w16(0), w32(0)]);
    const body = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
    parts.push(Buffer.from([0xff, 0xe1]), u16(body.length + 2), body);
  }
  parts.push(Buffer.from([0xff, 0xc0]), u16(17), Buffer.from([8]), u16(h), u16(w), Buffer.from([3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]), Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}
function png(w, h) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from([0, 0, 0, 13]), Buffer.from('IHDR'), ihdr, Buffer.alloc(4)]);
}
function webpX(w, h) {
  const b = Buffer.alloc(30); b.write('RIFF', 0); b.writeUInt32LE(22, 4); b.write('WEBPVP8X', 8); b.writeUInt32LE(10, 16);
  b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3);
  return b;
}
function webpL(w, h) {
  const b = Buffer.alloc(30); b.write('RIFF', 0); b.writeUInt32LE(22, 4); b.write('WEBPVP8L', 8); b[20] = 0x2f;
  const bits = (w - 1) | ((h - 1) << 14);
  b.writeUInt32LE(bits >>> 0, 21);
  return b;
}
function webpLossy(w, h) {
  const b = Buffer.alloc(40); b.write('RIFF', 0); b.writeUInt32LE(32, 4); b.write('WEBPVP8 ', 8); b[23] = 0x9d; b[24] = 0x01; b[25] = 0x2a;
  b.writeUInt16LE(w, 26); b.writeUInt16LE(h, 28);
  return b;
}

test('parseImageSize: JPEG (SOF tras segmentos APP), PNG y WebP (VP8X, VP8L, VP8)', () => {
  assert.deepEqual(parseImageSize(jpeg({ w: 4000, h: 3000, app0: true })), { w: 4000, h: 3000, ratio: 1.333 });
  assert.deepEqual(parseImageSize(png(900, 1600)), { w: 900, h: 1600, ratio: 0.563 });
  assert.deepEqual(parseImageSize(webpX(1280, 720)), { w: 1280, h: 720, ratio: 1.778 });
  assert.deepEqual(parseImageSize(webpL(480, 640)), { w: 480, h: 640, ratio: 0.75 });
  assert.deepEqual(parseImageSize(webpLossy(300, 300)), { w: 300, h: 300, ratio: 1 });
});

test('parseImageSize: la orientación EXIF 5–8 intercambia ancho y alto (como lo muestra el navegador)', () => {
  for (const little of [true, false]) {
    assert.equal(parseImageSize(jpeg({ w: 4000, h: 3000, orientation: 1, little })).ratio, 1.333);
    assert.equal(parseImageSize(jpeg({ w: 4000, h: 3000, orientation: 3, little })).ratio, 1.333);
    for (const o of [5, 6, 7, 8]) assert.deepEqual(parseImageSize(jpeg({ w: 4000, h: 3000, orientation: o, little })), { w: 3000, h: 4000, ratio: 0.75 }, `orientación ${o} (${little ? 'II' : 'MM'})`);
  }
});

test('parseImageSize: datos incompletos, vacíos o de otro formato → null (nunca inventa)', () => {
  assert.equal(parseImageSize(new Uint8Array(0)), null);
  assert.equal(parseImageSize(undefined), null);
  assert.equal(parseImageSize(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  assert.equal(parseImageSize(jpeg({ w: 800, h: 600 }).subarray(0, 10)), null, 'JPEG cortado antes del SOF');
  assert.equal(parseImageSize(png(10, 10).subarray(0, 20)), null);
  assert.equal(parseImageSize(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0])), null, 'empieza la imagen sin SOF');
  assert.equal(parseImageSize(jpeg({ w: 0, h: 10 })), null);
});

test('parseImageSize: coincide con las fotos reales del repositorio (img/*.jpg), con y sin EXIF', () => {
  const dir = path.join(REPO, 'img');
  const files = fs.readdirSync(dir).filter((f) => /^img \d+\.jpg$/i.test(f));
  assert.ok(files.length >= 10);
  for (const f of files) {
    const buf = fs.readFileSync(path.join(dir, f));
    const head = parseImageSize(buf.subarray(0, 64 * 1024));
    assert.ok(head, `${f}: la cabecera cabe en 64 KB`);
    assert.ok(head.w > 0 && head.h > 0 && head.ratio > 0.3 && head.ratio < 3.2, `${f}: ${head.w}×${head.h}`);
    assert.deepEqual(head, parseImageSize(buf), `${f}: mismo resultado con el archivo entero`);
  }
});

/** fetch falso que entrega `bytes` en trozos y registra cómo se usó. */
function fakeFetch(bytes, { status = 206, chunk = 8192, ok = true } = {}) {
  const calls = [];
  const fn = async (url, init) => {
    const state = { url, init, read: 0, cancelled: false };
    calls.push(state);
    if (!ok) return { ok: false, status: 404 };
    let pos = 0;
    return {
      ok: true, status,
      body: { getReader: () => ({ read: async () => { if (init.signal?.aborted) throw new Error('abort'); if (pos >= bytes.length) return { done: true }; const value = bytes.subarray(pos, pos + chunk); pos += value.length; state.read += value.length; return { value, done: false }; }, cancel: async () => { state.cancelled = true; } }) },
    };
  };
  fn.calls = calls;
  return fn;
}

test('probeImageSize: pide solo los primeros 64 KB con Range y corta en cuanto conoce el tamaño', async () => {
  const big = Buffer.concat([jpeg({ w: 4000, h: 3000, orientation: 6 }), Buffer.alloc(5 * 1024 * 1024)]);
  const f = fakeFetch(big, { status: 200 });          // servidor que IGNORA Range y manda el archivo entero
  const r = await probeImageSize('https://x.test/a.jpg', { fetchImpl: f });
  assert.deepEqual(r, { w: 3000, h: 4000, ratio: 0.75 });
  assert.equal(f.calls[0].init.headers.Range, 'bytes=0-65535');
  assert.equal(f.calls[0].init.credentials, 'omit');
  assert.ok(f.calls[0].read <= 16384, `solo se leyó lo necesario (${f.calls[0].read} bytes)`);
  assert.equal(f.calls[0].cancelled, true, 'la lectura se cancela');
  assert.equal(f.calls[0].init.signal.aborted, true, 'y la descarga se aborta');
});

test('probeImageSize: tope de 64 KB si no aparece el tamaño, fallos y cancelación → null', async () => {
  const noSof = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), u16(60000), Buffer.alloc(200000)]);
  const f = fakeFetch(noSof);
  assert.equal(await probeImageSize('https://x.test/b.jpg', { fetchImpl: f }), null);
  assert.ok(f.calls[0].read <= 65536 + 8192, `no lee más de lo debido (${f.calls[0].read})`);
  assert.equal(await probeImageSize('https://x.test/c.jpg', { fetchImpl: fakeFetch(Buffer.alloc(10), { ok: false }) }), null);
  assert.equal(await probeImageSize('https://x.test/d.jpg', { fetchImpl: async () => { throw new TypeError('CORS'); } }), null, 'sin CORS: se usa la carga normal');
  assert.equal(await probeImageSize('', { fetchImpl: fakeFetch(Buffer.alloc(1)) }), null);
  assert.equal(await probeImageSize('javascript:alert(1)', { fetchImpl: fakeFetch(Buffer.alloc(1)) }), null);
  const ac = new AbortController(); ac.abort();
  assert.equal(await probeImageSize('https://x.test/e.jpg', { fetchImpl: fakeFetch(jpeg({ w: 10, h: 10 })), signal: ac.signal }), null);
});

test('caché de proporciones v2: ignora y retira la v1 (pudo guardar miniaturas recortadas)', () => {
  store.clear();
  store.set('zamge.gallery.ratio.v1', JSON.stringify({ 7: 1, 8: 1 }));   // «envenenada»: todo cuadrado
  img.__resetForTests?.();
  assert.equal(storedRatio(7), undefined);
  assert.equal(store.has('zamge.gallery.ratio.v1'), false, 'la clave vieja se elimina');
  rememberRatio(7, 0.75);
  flushImageCaches();
  assert.equal(JSON.parse(store.get('zamge.gallery.ratio.v2'))['7'], 0.75);
});

test('measure: solo se fía de fuentes NO recortadas (contain, derivado u original)', () => {
  store.clear(); img.__resetForTests?.();
  const contain = 'https://s.supabase.co/storage/v1/render/image/public/recuerdos/a.jpg?width=480&height=1920&quality=70&resize=contain';
  const cover = 'https://s.supabase.co/storage/v1/render/image/public/recuerdos/a.jpg?width=480&quality=70&resize=cover';
  const original = 'https://s.supabase.co/storage/v1/object/public/recuerdos/a.jpg';
  assert.equal(isCroppedUrl(contain), false);
  assert.equal(isCroppedUrl(cover), true);
  assert.equal(isCroppedUrl(original), false);
  assert.equal(measure({ id: 1 }, { naturalWidth: 480, naturalHeight: 480, currentSrc: cover }), null, 'una miniatura cuadrada por cover no dice la proporción');
  assert.equal(knownRatio({ id: 1 }), undefined);
  assert.equal(measure({ id: 2 }, { naturalWidth: 480, naturalHeight: 640, currentSrc: contain }).ratio, 0.75);
  assert.equal(measure({ id: 3 }, { naturalWidth: 1600, naturalHeight: 1200, currentSrc: original }).ratio, 1.333);
  assert.equal(knownRatio({ id: 2 }), 0.75);
});

test('measure: una diferencia de redondeo (≤ 1 %) conserva la proporción conocida; una real (> 1 %) la reemplaza', () => {
  store.clear(); img.__resetForTests?.();
  const contain = 'https://s.supabase.co/storage/v1/render/image/public/recuerdos/b.jpg?width=480&height=1920&quality=70&resize=contain';
  const original = 'https://s.supabase.co/storage/v1/object/public/recuerdos/b.jpg';
  const item = { id: 77 };
  assert.equal(measure(item, { naturalWidth: 480, naturalHeight: 640, currentSrc: contain }).ratio, 0.75);
  // El original mide 3000 × 4003 (0,7494): 0,08 % de diferencia → no cambia nada (si no, la altura variaría 1 px y la tarjeta podría saltar de columna)
  const same = measure(item, { naturalWidth: 3000, naturalHeight: 4003, currentSrc: original });
  assert.deepEqual({ ratio: same.ratio, changed: same.changed }, { ratio: 0.75, changed: false });
  assert.equal(knownRatio(item), 0.75);
  assert.equal(storedRatio(77), 0.75, 'la caché persistente tampoco se sobrescribe');
  // Una diferencia real (EXIF, recorte del servidor…) sí corrige
  const real = measure(item, { naturalWidth: 4000, naturalHeight: 3000, currentSrc: original });
  assert.deepEqual({ ratio: real.ratio, changed: real.changed }, { ratio: 1.333, changed: true });
  assert.equal(knownRatio(item), 1.333);
});

test('cardSources: las miniaturas históricas se piden con contain (nunca cover) y la cuadrícula conoce el tipo de fuente', () => {
  store.clear(); img.__resetForTests?.();
  const item = { id: 50, url: 'https://s.supabase.co/storage/v1/object/public/recuerdos/1736000000000_img%205.jpg' };
  const s = cardSources(item, 190);
  assert.equal(s.kind, 'transform');
  for (const c of s.srcset.split(', ')) assert.equal(new URL(c.split(' ')[0]).searchParams.get('resize'), 'contain');
  store.set('zamge.thumbs', 'no'); store.set('zamge.thumbs.at', String(Date.now()));
  assert.equal(cardSources(item, 190).kind, 'original', 'sin transformaciones (plan B) se sirve el original');
});
