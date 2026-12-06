// Pruebas de app/gallery/image-service.js: fuentes y derivados, memoria de fallos, proporciones, precarga, EXIF y preparación al subir.
// Sin navegador ni red: Node con dobles (localStorage falso, <img> falso, decodificador/codificador falsos).
// Uso: node --test "tests/unit/gallery-image.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}
globalThis.localStorage = new FakeStorage();

const img = await import('../../app/gallery/image-service.js');
const {
  cardSources, viewSources, thumbSource, derivativeUrl, isV2Item, markImageFailed, hasImageFailed, clearImageFailures,
  bindImage, measure, ratioFor, rememberRatio, storedRatio, flushImageCaches, pendingDerivatives, preload,
  parseExifDate, parseExifDateString, readExifDate, imageKind, isSupportedImage, checkImageSupport, ensureHeicConverter,
  planDerivatives, stepSizes, prepareForUpload, PROVISIONAL_RATIO, IMAGE_LIMITS, applySources,
} = img;

const SUPA = 'https://zimiyyxsomgovctbnhdy.supabase.co/storage/v1/object/public/recuerdos';
const OLD = { id: 7, url: `${SUPA}/recuerdos/1700000000000_a1b2.jpg`, path: 'recuerdos/1700000000000_a1b2.jpg' };
const V2 = { id: 8, url: `${SUPA}/recuerdos/v2-0abc123def.jpg`, path: 'recuerdos/v2-0abc123def.jpg' };

function reset() {
  globalThis.localStorage = new FakeStorage();
  img.__resetForTests();
  delete globalThis.heic2any;
}

/* ── Derivados y fuentes ───────────────────────────────────────────────────────────────────── */
test('derivados v2: nombres exactos -480.webp / -1440.webp y nada para fotos históricas', () => {
  reset();
  assert.equal(derivativeUrl(V2.url, 'thumb'), `${SUPA}/recuerdos/v2-0abc123def-480.webp`);
  assert.equal(derivativeUrl(V2.url, 'display'), `${SUPA}/recuerdos/v2-0abc123def-1440.webp`);
  assert.equal(derivativeUrl(`${V2.url}?t=1`, 'thumb'), `${SUPA}/recuerdos/v2-0abc123def-480.webp?t=1`);
  assert.equal(derivativeUrl(`${SUPA}/recuerdos/v2-0abc123def-480.webp`, 'display'), `${SUPA}/recuerdos/v2-0abc123def-1440.webp`);
  assert.equal(derivativeUrl(OLD.url, 'thumb'), null, 'una foto antigua no tiene derivados: nunca se inventa la URL');
  assert.equal(derivativeUrl('javascript:alert(1)', 'thumb'), null);
  assert.equal(derivativeUrl(V2.url, 'otro'), null);
  assert.ok(isV2Item(V2) && isV2Item({ _v2: true, url: 'x' }) && !isV2Item(OLD) && !isV2Item(null));
});

test('tarjeta v2: miniatura 480 → original; solo las tarjetas muy grandes ofrecen también 1440', () => {
  reset();
  const s = cardSources(V2, 200);
  assert.equal(s.src, `${SUPA}/recuerdos/v2-0abc123def-480.webp`);
  assert.equal(s.srcset, '');
  assert.deepEqual([...s.fallbacks], [V2.url]);
  assert.equal(s.kind, 'v2');
  assert.equal(s.sizes, '', 'sin srcset no hay sizes que valgan');
  const big = cardSources(V2, 400);
  assert.match(big.srcset, /-480\.webp 480w, .*-1440\.webp 1440w/);
  assert.equal(big.src, `${SUPA}/recuerdos/v2-0abc123def-480.webp`);
  assert.equal(big.sizes, '400px');
});

test('tarjeta histórica: transformación de Supabase válida (contain, escalones) y el original como alternativa', () => {
  reset();
  const s = cardSources(OLD, 185);
  assert.equal(s.kind, 'transform');
  assert.ok(s.src.includes('/storage/v1/render/image/public/recuerdos/recuerdos/1700000000000_a1b2.jpg?'));
  const u = new URL(s.src);
  assert.ok(Number.isInteger(Number(u.searchParams.get('width'))));
  assert.equal(u.searchParams.get('resize'), 'contain', 'contain: nunca recorta la foto (la tarjeta toma su forma de ella)');
  assert.equal(Number(u.searchParams.get('height')), 4 * Number(u.searchParams.get('width')), 'cuadro ancho × 4·ancho: solo limita las verticales extremas');
  assert.deepEqual([...s.fallbacks], [OLD.url], 'solo el original: no se prueban otros anchos si la transformación no existe');
  const widths = [...s.srcset.matchAll(/ (\d+)w/g)].map((m) => Number(m[1]));
  assert.deepEqual(widths, [240, 480, 640], '1x, 2x y 3x acotado, por escalones');
  assert.ok(s.srcset.split(', ').every((c) => c.startsWith('https://') && c.includes('/render/image/public/')));
});

test('tarjeta histórica: si el plan B descartó las transformaciones se usa el original y queda anotado', () => {
  reset();
  localStorage.setItem('zamge.thumbs', 'no');
  localStorage.setItem('zamge.thumbs.at', String(Date.now()));
  const s = cardSources(OLD, 185);
  assert.equal(s.src, OLD.url);
  assert.equal(s.srcset, '');
  assert.equal(s.kind, 'original');
  assert.deepEqual(pendingDerivatives(), [{ id: '7', reason: 'historico' }]);
  flushImageCaches();
  assert.ok(JSON.parse(localStorage.getItem('zamge.gallery.needs.v1'))['7']);
});

test('no se generan transformaciones para URLs que no son de Storage ni para formatos no transformables', () => {
  reset();
  const ext = { id: 1, url: 'https://example.com/foto.jpg' };
  assert.equal(cardSources(ext, 200).src, ext.url);
  assert.equal(cardSources(ext, 200).kind, 'original');
  const gif = { id: 2, url: `${SUPA}/recuerdos/x.gif` };
  assert.equal(cardSources(gif, 200).src, gif.url);
  assert.equal(cardSources({ id: 3, url: 'javascript:alert(1)' }, 200).broken, true);
  assert.equal(cardSources({ id: 4 }, 200).src, '');
  assert.equal(cardSources(null, 200).broken, true);
});

test('fuentes del visor y de las miniaturas del visor', () => {
  reset();
  const v = viewSources(V2);
  assert.equal(v.src, `${SUPA}/recuerdos/v2-0abc123def-1440.webp`);
  assert.deepEqual([...v.fallbacks], [V2.url]);
  assert.equal(v.placeholder, `${SUPA}/recuerdos/v2-0abc123def-480.webp`);
  const old = viewSources(OLD);
  const ou = new URL(old.src);
  assert.ok(ou.pathname.includes('/render/image/public/'), 'histórica: transformación de visualización (P01), no el original de varios MB');
  assert.equal(ou.searchParams.get('resize'), 'contain', 'la foto entera, sin recorte');
  assert.equal(ou.searchParams.get('width'), '1440');
  assert.equal(ou.searchParams.get('quality'), '82', 'calidad alta para el visor');
  assert.deepEqual([...old.fallbacks], [OLD.url], 'el original queda como último recurso');
  assert.equal(old.kind, 'transform');
  assert.ok(old.placeholder.includes('/render/image/'), 'la miniatura de la tarjeta sirve de marcador mientras carga');
  localStorage.setItem('zamge.thumbs', 'no'); localStorage.setItem('zamge.thumbs.at', String(Date.now()));
  assert.equal(viewSources(OLD).src, OLD.url, 'sin transformaciones (plan B) el visor usa el original, como siempre');
  assert.equal(viewSources(OLD).kind, 'original');
  reset();
  const t = thumbSource(V2, 64);
  assert.equal(t.src, `${SUPA}/recuerdos/v2-0abc123def-480.webp`);
  const to = thumbSource(OLD, 56);
  assert.ok(to.src.includes('/render/image/'));
  assert.ok(Number(new URL(to.src).searchParams.get('width')) <= 240, 'una miniatura de 56 px no pide 640 px');
});

test('URLs que fallaron no se vuelven a pedir (con caducidad) y se pueden reintentar a mano', () => {
  reset();
  const thumb = `${SUPA}/recuerdos/v2-0abc123def-480.webp`;
  markImageFailed(thumb, { derived: true });
  assert.ok(hasImageFailed(thumb));
  const s = cardSources(V2, 200);
  assert.equal(s.src, V2.url, 'el derivado ausente se salta: directo al original');
  assert.deepEqual([...s.fallbacks], []);
  markImageFailed(V2.url);
  const none = cardSources(V2, 200);
  assert.equal(none.broken, true);
  assert.equal(none.src, '');
  clearImageFailures();
  assert.equal(cardSources(V2, 200).src, thumb);
  // caducidad: el original caduca antes que un derivado
  const realNow = Date.now;
  try {
    markImageFailed(V2.url);
    markImageFailed(thumb, { derived: true });
    Date.now = () => realNow() + 2 * 60 * 1000;
    assert.equal(hasImageFailed(V2.url), false);
    assert.equal(hasImageFailed(thumb), true);
    Date.now = () => realNow() + 31 * 60 * 1000;
    assert.equal(hasImageFailed(thumb), false);
  } finally { Date.now = realNow; }
});

function fakeImg() {
  const l = {};
  return {
    src: '', currentSrc: '', srcset: '', sizes: '',
    addEventListener(t, f) { (l[t] ||= []).push(f); },
    removeEventListener(t, f) { l[t] = (l[t] || []).filter((x) => x !== f); },
    removeAttribute(a) { this[a] = ''; },
    fire(t) { [...(l[t] || [])].forEach((f) => f()); },
    count(t) { return (l[t] || []).length; },
  };
}

test('bindImage: error de transformación → original; si todo falla se rinde sin repetir peticiones', () => {
  reset();
  const s = cardSources(OLD, 185);
  const el = fakeImg();
  applySources(el, s);
  assert.equal(el.src, s.src);
  assert.ok(el.srcset.includes('480w'));
  let gaveUp = 0;
  const off = bindImage(el, s, { item: OLD, onGiveUp: () => { gaveUp++; } });
  el.currentSrc = s.src;
  el.fire('error');
  assert.equal(el.src, OLD.url, 'cae al original');
  assert.equal(el.srcset, '');
  assert.ok(hasImageFailed(s.src));
  assert.equal(localStorage.getItem('zamge.thumbs'), null, 'UN solo fallo no basta para descartar el servicio de miniaturas de toda la app (misión P01)');
  assert.deepEqual(pendingDerivatives().map((p) => p.id), ['7']);
  el.currentSrc = OLD.url;
  el.fire('error');
  assert.equal(gaveUp, 1);
  assert.equal(el.src, OLD.url, 'no se vuelve a asignar ni a pedir nada');
  // Con evidencia (3 URLs distintas fallidas y ningún éxito) sí se descarta el servicio (plan B) y las próximas tarjetas ya no piden transformaciones.
  for (const n of [11, 12]) {
    const o = { id: n, url: `${SUPA}/recuerdos/f${n}.jpg` };
    const so = cardSources(o, 185); const e2 = fakeImg(); applySources(e2, so); bindImage(e2, so, { item: o });
    e2.currentSrc = so.src; e2.fire('error');
  }
  assert.equal(localStorage.getItem('zamge.thumbs'), 'no', 'tres fallos distintos y ningún éxito: se descarta el servicio (plan B)');
  assert.equal(cardSources({ ...OLD, id: 9, url: `${SUPA}/recuerdos/otra.jpg` }, 185).kind, 'original');
  off();
  assert.equal(el.count('error'), 0);
  assert.equal(el.count('load'), 0);
});

test('plan B: un éxito restablece las miniaturas al instante aunque hubiera fallos previos', async () => {
  reset();
  const photos = await import('../../app/services/photos.js');
  photos.rememberThumbSupport(false, 'a'); photos.rememberThumbSupport(false, 'b'); photos.rememberThumbSupport(false, 'a');
  assert.equal(localStorage.getItem('zamge.thumbs'), null, 'la misma URL no cuenta dos veces');
  photos.rememberThumbSupport(false, 'c');
  assert.equal(localStorage.getItem('zamge.thumbs'), 'no');
  assert.equal(cardSources(OLD, 185).kind, 'original');
  photos.rememberThumbSupport(true);
  assert.equal(localStorage.getItem('zamge.thumbs'), 'ok');
  assert.equal(cardSources(OLD, 185).kind, 'transform', 'ya funcionó una transformación: se vuelve a usar el servicio');
});

test('plan B: la marca caduca a los 30 minutos (antes 24 h)', async () => {
  reset();
  localStorage.setItem('zamge.thumbs', 'no');
  localStorage.setItem('zamge.thumbs.at', String(Date.now() - 31 * 60 * 1000));
  assert.equal(cardSources(OLD, 185).kind, 'transform', 'caducada: se vuelve a intentar con las transformaciones');
});

test('bindImage: un fallo aislado no desactiva las transformaciones si otras ya funcionaron', () => {
  reset();
  const ok = fakeImg();
  const s1 = cardSources(OLD, 185);
  bindImage(ok, s1, { item: OLD });
  ok.currentSrc = s1.src;
  ok.fire('load');
  assert.equal(localStorage.getItem('zamge.thumbs'), 'ok');
  const other = { id: 10, url: `${SUPA}/recuerdos/enorme.png` };
  const s2 = cardSources(other, 185);
  const el = fakeImg();
  bindImage(el, s2, { item: other });
  el.currentSrc = s2.src;
  el.fire('error');
  assert.equal(el.src, other.url);
  assert.equal(localStorage.getItem('zamge.thumbs'), 'ok', 'el problema es de esa imagen, no del servicio');
});

test('bindImage v2: derivado ausente → original, anotado como derivado ausente', () => {
  reset();
  const s = cardSources(V2, 200);
  const el = fakeImg();
  bindImage(el, s, { item: V2 });
  el.currentSrc = s.src;
  el.fire('error');
  assert.equal(el.src, V2.url);
  assert.deepEqual(pendingDerivatives(), [{ id: '8', reason: 'derivado-ausente' }]);
  assert.equal(localStorage.getItem('zamge.thumbs'), null, 'un derivado v2 ausente no toca el plan B de las transformaciones');
});

/* ── Proporciones ──────────────────────────────────────────────────────────────────────────── */
test('proporciones: provisional estable → real medida, guardada y persistente', () => {
  reset();
  const item = { id: 21 };
  assert.equal(ratioFor(item), PROVISIONAL_RATIO);
  assert.equal(ratioFor(item), ratioFor({ id: 21 }), 'siempre el mismo valor para el mismo recuerdo');
  const r = measure(item, { naturalWidth: 1600, naturalHeight: 1200 });
  assert.deepEqual({ ratio: r.ratio, changed: r.changed }, { ratio: 1.333, changed: true });
  assert.equal(item._ratio, 1.333);
  assert.equal(ratioFor({ id: 21 }), 1.333);
  assert.equal(measure(item, { naturalWidth: 800, naturalHeight: 600 }).changed, false, 'misma proporción: no hace falta recolocar');
  assert.equal(measure(item, { naturalWidth: 0, naturalHeight: 0 }), null);
  assert.equal(measure(item, { naturalWidth: 100, naturalHeight: 0 }), null);
  assert.equal(measure({ id: 22 }, { naturalWidth: 900, naturalHeight: 1600 }).ratio, 0.563);
  // persistencia: se escribe de forma diferida y se recupera tras «recargar»
  flushImageCaches();
  const saved = JSON.parse(localStorage.getItem('zamge.gallery.ratio.v2'));
  assert.equal(saved['21'], 1.333);
  img.__resetForTests();
  assert.equal(storedRatio(21), 1.333);
  // un objeto congelado no rompe la medición
  assert.equal(measure(Object.freeze({ id: 23 }), { naturalWidth: 2, naturalHeight: 1 }).ratio, 2);
});

test('proporciones: rechaza valores absurdos y respeta el tope de entradas', () => {
  reset();
  assert.equal(rememberRatio(1, NaN), false);
  assert.equal(rememberRatio(1, 0), false);
  assert.equal(rememberRatio(1, 500), false);
  assert.equal(rememberRatio(null, 1.5), false);
  for (let i = 0; i < 1600; i++) rememberRatio(i, 1 + (i % 7) / 10);
  flushImageCaches();
  const saved = JSON.parse(localStorage.getItem('zamge.gallery.ratio.v2'));
  assert.equal(Object.keys(saved).length, 1500);
  assert.equal(saved['0'], undefined, 'se descartan las más antiguas');
  assert.ok(saved['1599']);
});

/* ── Precarga ──────────────────────────────────────────────────────────────────────────────── */
function imageFactory() {
  const made = [];
  const create = () => { const i = { src: '', onload: null, onerror: null }; made.push(i); return i; };
  return { made, create };
}

test('precarga: máximo 2 a la vez, sin repetir, cancelable y sin conexión lenta', () => {
  reset();
  const { made, create } = imageFactory();
  const urls = ['https://a/1.jpg', 'https://a/2.jpg', 'https://a/3.jpg', 'https://a/1.jpg', 'ftp://a/4.jpg', 'javascript:alert(1)'];
  const h = preload(urls, { createImage: create });
  assert.equal(made.length, 2, 'solo 2 simultáneas');
  assert.deepEqual(made.map((m) => m.src), ['https://a/1.jpg', 'https://a/2.jpg']);
  made[0].onload();
  assert.equal(made.length, 3, 'al terminar una arranca la siguiente');
  assert.equal(made[2].src, 'https://a/3.jpg');
  made[1].onload();
  made[2].onload();
  // ya precargadas: no se repiten
  preload(['https://a/1.jpg', 'https://a/3.jpg'], { createImage: create });
  assert.equal(made.length, 3);
  // cancelar descarta lo pendiente y detiene lo que corre
  const more = preload(['https://a/5.jpg', 'https://a/6.jpg', 'https://a/7.jpg'], { createImage: create });
  assert.equal(made.length, 5);
  more.cancel();
  assert.equal(made[3].src, '', 'se detiene la descarga en curso');
  assert.equal(made.length, 5, 'lo pendiente no arranca');
  h.cancel();
  // un fallo de precarga no marca la URL como fallida para el visor
  const { made: m2, create: c2 } = imageFactory();
  preload(['https://a/8.jpg'], { createImage: c2 });
  m2[0].onerror();
  assert.equal(hasImageFailed('https://a/8.jpg'), false);
  preload(['https://a/8.jpg'], { createImage: c2 });
  assert.equal(m2.length, 1, 'pero no se insiste con la precarga');
  // ahorro de datos / conexión lenta
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { connection: { saveData: true } }, configurable: true });
  try {
    const { made: m3, create: c3 } = imageFactory();
    preload(['https://a/9.jpg'], { createImage: c3 });
    assert.equal(m3.length, 0);
    preload(['https://a/9.jpg'], { createImage: c3, force: true });
    assert.equal(m3.length, 1);
  } finally {
    if (nav) Object.defineProperty(globalThis, 'navigator', nav); else delete globalThis.navigator;
  }
});

test('precarga: no repite URLs que ya fallaron en un <img> real', () => {
  reset();
  markImageFailed('https://a/mala.jpg');
  const { made, create } = imageFactory();
  preload(['https://a/mala.jpg'], { createImage: create });
  assert.equal(made.length, 0);
});

/* ── EXIF ──────────────────────────────────────────────────────────────────────────────────── */
const NOW = new Date(2026, 11, 2, 10, 0, 0);

function makeTiff({ le = true, ifd0Date, original, digitized, gps = false, withExifPtr = true } = {}) {
  const enc = (s) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)).concat([0]));
  const e0 = [];
  if (ifd0Date) e0.push({ tag: 0x0132, type: 2, data: enc(ifd0Date) });
  if (withExifPtr) e0.push({ tag: 0x8769, type: 4, ptr: 'exif' });
  if (gps) e0.push({ tag: 0x8825, type: 4, ptr: 'gps' });
  const e1 = [];
  if (original) e1.push({ tag: 0x9003, type: 2, data: enc(original) });
  if (digitized) e1.push({ tag: 0x9004, type: 2, data: enc(digitized) });
  const eg = gps ? [{ tag: 0x0001, type: 2, data: enc('N') }, { tag: 0x0002, type: 5, data: new Uint8Array(24).fill(1) }] : [];
  const size = (n) => 2 + n * 12 + 4;
  let off = 8;
  const o0 = off; off += size(e0.length);
  const o1 = off; off += size(e1.length);
  const og = gps ? off : 0; if (gps) off += size(eg.length);
  for (const e of [...e0, ...e1, ...eg]) if (e.data && e.data.length > 4) { e.off = off; off += e.data.length + (e.data.length % 2); }
  const buf = new Uint8Array(off);
  const dv = new DataView(buf.buffer);
  buf.set(le ? [0x49, 0x49] : [0x4d, 0x4d], 0);
  dv.setUint16(2, 42, le);
  dv.setUint32(4, o0, le);
  const write = (at, entries) => {
    dv.setUint16(at, entries.length, le);
    entries.forEach((e, i) => {
      const p = at + 2 + i * 12;
      dv.setUint16(p, e.tag, le);
      dv.setUint16(p + 2, e.type, le);
      if (e.data) {
        dv.setUint32(p + 4, e.type === 5 ? 3 : e.data.length, le);
        if (e.data.length <= 4) buf.set(e.data, p + 8); else { dv.setUint32(p + 8, e.off, le); buf.set(e.data, e.off); }
      } else { dv.setUint32(p + 4, 1, le); dv.setUint32(p + 8, e.ptr === 'exif' ? o1 : og, le); }
    });
    dv.setUint32(at + 2 + entries.length * 12, 0, le);
  };
  write(o0, e0);
  write(o1, e1);
  if (gps) write(og, eg);
  return buf;
}

function makeJpeg(tiffOpts, { extraApp = true, xmpFirst = false, exif = true } = {}) {
  const parts = [Uint8Array.from([0xff, 0xd8])];
  const seg = (marker, payload) => Uint8Array.from([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload]);
  if (extraApp) parts.push(seg(0xe0, [...'JFIF\0'].map((c) => c.charCodeAt(0)).concat([1, 1, 0, 0, 1, 0, 1, 0, 0])));
  if (xmpFirst) parts.push(seg(0xe1, [...'http://ns.adobe.com/xap/1.0/\0<x/>'].map((c) => c.charCodeAt(0))));
  if (exif) parts.push(seg(0xe1, [...[0x45, 0x78, 0x69, 0x66, 0, 0], ...makeTiff(tiffOpts)]));
  parts.push(Uint8Array.from([0xff, 0xda, 0, 4, 0, 0, 1, 2, 3, 4, 0xff, 0xd9]));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function makeHeic(tiffOpts, { prefix = true } = {}) {
  const head = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0, 0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63]);
  const pad = new Uint8Array(300).fill(7);
  const blockHead = prefix ? Uint8Array.from([0, 0, 0, 6, 0x45, 0x78, 0x69, 0x66, 0, 0]) : Uint8Array.from([0, 0, 0, 0]);
  const tiff = makeTiff(tiffOpts);
  const out = new Uint8Array(head.length + pad.length + blockHead.length + tiff.length + 50);
  out.set(head, 0); out.set(pad, head.length); out.set(blockHead, head.length + pad.length); out.set(tiff, head.length + pad.length + blockHead.length);
  return out;
}

test('EXIF: DateTimeOriginal en JPEG little y big endian', () => {
  for (const le of [true, false]) {
    const jpeg = makeJpeg({ le, original: '2024:07:13 18:45:02', digitized: '2024:07:14 09:00:00' });
    assert.equal(parseExifDate(jpeg, { now: NOW }), '2024-07-13', `le=${le}`);
  }
});

test('EXIF: sin DateTimeOriginal usa CreateDate (DateTimeDigitized); nunca DateTime de IFD0 (modificación)', () => {
  assert.equal(parseExifDate(makeJpeg({ digitized: '2023:02:03 04:05:06' }), { now: NOW }), '2023-02-03');
  const onlyModified = makeJpeg({ ifd0Date: '2025:12:01 10:00:00' });
  assert.equal(parseExifDate(onlyModified, { now: NOW }), null, 'la fecha de modificación (IFD0) no es la de captura');
  const both = makeJpeg({ ifd0Date: '2025:12:01 10:00:00', original: '2020:01:02 03:04:05' });
  assert.equal(parseExifDate(both, { now: NOW }), '2020-01-02');
});

test('EXIF: sin fecha, sin EXIF, malformado o recortado → null (nunca inventa)', () => {
  assert.equal(parseExifDate(makeJpeg({}), { now: NOW }), null, 'EXIF sin fechas');
  assert.equal(parseExifDate(makeJpeg({}, { exif: false }), { now: NOW }), null, 'sin APP1');
  assert.equal(parseExifDate(new Uint8Array([1, 2, 3]), { now: NOW }), null);
  assert.equal(parseExifDate(new Uint8Array(0), { now: NOW }), null);
  assert.equal(parseExifDate(new Uint8Array(64).fill(0xff), { now: NOW }), null);
  const jpeg = makeJpeg({ original: '2024:07:13 18:45:02' });
  assert.equal(parseExifDate(jpeg.slice(0, 40), { now: NOW }), null, 'recortado a mitad del bloque EXIF');
  // cabecera TIFF corrupta, desplazamientos fuera de rango y marcadores con longitud imposible
  const broken = makeJpeg({ original: '2024:07:13 18:45:02' });
  const at = broken.findIndex((b, i) => b === 0x45 && broken[i + 1] === 0x78 && broken[i + 2] === 0x69) + 6;
  broken[at + 2] = 0; broken[at + 3] = 0; // magia TIFF ≠ 42
  assert.equal(parseExifDate(broken, { now: NOW }), null);
  const bigOffset = makeJpeg({ original: '2024:07:13 18:45:02' });
  new DataView(bigOffset.buffer).setUint32(at + 4, 0x7fffffff, true);
  assert.equal(parseExifDate(bigOffset, { now: NOW }), null);
  const zeroLen = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, 0, 0xff, 0xd9, 0, 0, 0, 0]);
  assert.equal(parseExifDate(zeroLen, { now: NOW }), null);
});

test('EXIF: APP1 de XMP antes del de EXIF, y fechas imposibles o futuras se descartan', () => {
  assert.equal(parseExifDate(makeJpeg({ original: '2022:05:06 07:08:09' }, { xmpFirst: true }), { now: NOW }), '2022-05-06');
  for (const bad of ['0000:00:00 00:00:00', '    :  :     :  :  ', '2024:02:31 10:00:00', '2024:13:01 10:00:00', '1985:01:01 00:00:00', '2030:01:01 00:00:00', 'no es una fecha']) {
    assert.equal(parseExifDate(makeJpeg({ original: bad }), { now: NOW }), null, bad);
  }
  assert.equal(parseExifDate(makeJpeg({ original: '2026:12:03 01:00:00' }), { now: NOW }), '2026-12-03', 'mañana por desfase de zona horaria: se acepta');
  assert.equal(parseExifDate(makeJpeg({ original: '2026:12:04 01:00:00' }), { now: NOW }), null, 'dos días en el futuro: reloj mal puesto');
  assert.equal(parseExifDateString('2024-07-13T10:00:00', NOW), '2024-07-13');
  assert.equal(parseExifDateString('2024:07:13', NOW), '2024-07-13');
  assert.equal(parseExifDateString('', NOW), null);
  assert.equal(parseExifDateString(null, NOW), null);
});

test('EXIF: las coordenadas GPS NO se leen (la función solo devuelve una fecha)', () => {
  const jpeg = makeJpeg({ original: '2024:07:13 18:45:02', gps: true });
  const out = parseExifDate(jpeg, { now: NOW });
  assert.equal(typeof out, 'string');
  assert.equal(out, '2024-07-13');
  assert.equal(parseExifDate(makeJpeg({ gps: true }), { now: NOW }), null, 'solo GPS: sin fecha no se devuelve nada');
});

test('EXIF: HEIC/HEIF con y sin el prefijo «Exif»; no confunde un archivo cualquiera', () => {
  assert.equal(parseExifDate(makeHeic({ original: '2025:03:04 05:06:07' }), { now: NOW }), '2025-03-04');
  assert.equal(parseExifDate(makeHeic({ original: '2025:03:04 05:06:07', le: false }, { prefix: false }), { now: NOW }), '2025-03-04');
  assert.equal(parseExifDate(makeHeic({}), { now: NOW }), null);
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(parseExifDate(png, { now: NOW }), null);
});

test('readExifDate: acepta File/Blob/ArrayBuffer y NUNCA usa la fecha de modificación del archivo', async () => {
  const bytes = makeJpeg({ original: '2024:07:13 18:45:02' });
  const file = new File([bytes], 'a.jpg', { type: 'image/jpeg', lastModified: Date.UTC(2020, 0, 1) });
  assert.equal(await readExifDate(file, { now: NOW }), '2024-07-13');
  assert.equal(await readExifDate(new Blob([bytes]), { now: NOW }), '2024-07-13');
  assert.equal(await readExifDate(bytes.buffer, { now: NOW }), '2024-07-13');
  const noExif = new File([makeJpeg({}, { exif: false })], 'b.jpg', { type: 'image/jpeg', lastModified: Date.UTC(2023, 5, 6) });
  assert.equal(await readExifDate(noExif, { now: NOW }), null, 'sin EXIF no se usa lastModified');
  assert.equal(await readExifDate(null), null);
  assert.equal(await readExifDate({ slice() { throw new Error('boom'); }, arrayBuffer() {} }), null);
});

/* ── Formatos admitidos ────────────────────────────────────────────────────────────────────── */
test('formatos: JPEG/PNG/WebP siempre; HEIC solo si de verdad se puede convertir', async () => {
  reset();
  const f = (name, type = '') => ({ name, type });
  assert.equal(imageKind(f('a.JPG', 'image/jpeg')), 'jpeg');
  assert.equal(imageKind(f('a.jpeg')), 'jpeg');
  assert.equal(imageKind(f('a.png', 'image/png')), 'png');
  assert.equal(imageKind(f('a.webp')), 'webp');
  assert.equal(imageKind(f('IMG_1.HEIC')), 'heic');
  assert.equal(imageKind(f('IMG_1', 'image/heif')), 'heic');
  assert.equal(imageKind(f('x.heic', 'application/octet-stream')), 'heic', 'Android a veces no informa el tipo');
  assert.equal(imageKind(f('a.gif', 'image/gif')), null);
  assert.equal(imageKind(f('a.jpg', 'application/pdf')), null, 'el tipo declarado manda sobre la extensión');
  assert.equal(imageKind(f('doc.txt', 'text/plain')), null);
  assert.equal(imageKind(null), null);
  assert.equal(isSupportedImage(f('a.jpg', 'image/jpeg')), true);
  assert.equal(isSupportedImage(f('a.gif', 'image/gif')), false);
  assert.equal(isSupportedImage(f('a.heic')), false, 'sin conversor cargado no se promete HEIC');
  globalThis.heic2any = () => {};
  assert.equal(isSupportedImage(f('a.heic')), true);
  delete globalThis.heic2any;
  // bajo demanda: carga el conversor solo si hace falta
  let loads = 0;
  const load = async () => { loads++; globalThis.heic2any = () => {}; };
  assert.deepEqual(await checkImageSupport(f('a.jpg', 'image/jpeg'), { load }), { ok: true });
  assert.equal(loads, 0, 'una foto normal no carga el conversor HEIC');
  assert.deepEqual(await checkImageSupport(f('a.heic'), { load }), { ok: true });
  assert.equal(loads, 1);
  assert.deepEqual(await checkImageSupport(f('b.heic'), { load }), { ok: true });
  assert.equal(loads, 1, 'ya cargado: no se vuelve a pedir');
  delete globalThis.heic2any;
  assert.deepEqual(await checkImageSupport(f('c.heic'), { load: async () => { throw new Error('sin red'); } }), { ok: false, reason: 'heic-no-disponible' });
  assert.deepEqual(await checkImageSupport(f('c.gif', 'image/gif')), { ok: false, reason: 'no-imagen' });
  assert.equal(await ensureHeicConverter({ load: async () => {} }), false);
});

/* ── Preparación para subir ────────────────────────────────────────────────────────────────── */
test('planDerivatives: solo se generan derivados cuando la imagen es mayor (nunca se recodifica una pequeña)', () => {
  assert.deepEqual(planDerivatives(4000, 3000), { display: { w: 1440, h: 1080 }, thumb: { w: 480, h: 360 } });
  assert.deepEqual(planDerivatives(3000, 4000), { display: { w: 1080, h: 1440 }, thumb: { w: 480, h: 640 } });
  assert.deepEqual(planDerivatives(1600, 1200), { display: { w: 1440, h: 1080 }, thumb: { w: 480, h: 360 } });
  assert.deepEqual(planDerivatives(1440, 1000), { display: null, thumb: { w: 480, h: 333 } }, 'ya cabe en 1440: sin versión de visualización');
  assert.deepEqual(planDerivatives(400, 300), { display: null, thumb: null }, 'ya es una miniatura');
  assert.deepEqual(planDerivatives(480, 720), { display: null, thumb: null });
  assert.deepEqual(planDerivatives(300, 3000), { display: { w: 144, h: 1440 }, thumb: { w: 72, h: 720 } }, 'la vertical extrema limita el alto');
  assert.deepEqual(planDerivatives(0, 0), { display: null, thumb: null });
  assert.equal(IMAGE_LIMITS.display, 1440);
  assert.equal(IMAGE_LIMITS.thumbWidth, 480);
});

test('stepSizes: reducciones grandes por pasos (sin aliasing), acabando exactamente en el tamaño final', () => {
  assert.deepEqual(stepSizes(8000, 6000, 1440, 1080), [{ w: 4000, h: 3000 }, { w: 2000, h: 1500 }, { w: 1440, h: 1080 }]);
  assert.deepEqual(stepSizes(1600, 1200, 1440, 1080), [{ w: 1440, h: 1080 }]);
  const last = stepSizes(12000, 9000, 480, 360).at(-1);
  assert.deepEqual(last, { w: 480, h: 360 });
});

function fakeEnv({ w = 4000, h = 3000, webp = true, encodeFails = [], decodeFails = false, heic = null } = {}) {
  const log = { decode: 0, encode: [], closed: 0, previews: [] };
  return {
    log,
    async decode() {
      log.decode++;
      if (decodeFails) throw new Error('no se puede decodificar');
      return { width: w, height: h, source: {}, close() { log.closed++; } };
    },
    async encode(decoded, tw, th, type, quality) {
      log.encode.push({ tw, th, type, quality });
      if (encodeFails.includes(`${tw}x${th}`)) throw new Error('lienzo agotado');
      return new Blob([new Uint8Array(100)], { type: webp ? 'image/webp' : 'image/png' });
    },
    createObjectURL(blob) { const u = `blob:fake/${log.previews.length}`; log.previews.push({ u, blob }); return u; },
    ...(heic ? { convertHeic: heic } : {}),
  };
}
const jpegFile = (name = 'a.jpg', exif = '2024:07:13 18:45:02') => new File([makeJpeg(exif ? { original: exif } : {})], name, { type: 'image/jpeg', lastModified: Date.UTC(2021, 0, 1) });

test('prepareForUpload: original intacto + display 1440 + miniatura 480 en WebP, fecha de captura y vista previa', async () => {
  reset();
  const file = jpegFile();
  const env = fakeEnv();
  const phases = [];
  const p = await prepareForUpload(file, { env, now: NOW, onPhase: (x) => phases.push(x) });
  assert.equal(p.original, file, 'el original se conserva tal cual');
  assert.equal(p.originalType, 'image/jpeg');
  assert.equal(p.ext, 'jpg');
  assert.deepEqual([p.width, p.height], [4000, 3000]);
  assert.equal(p.display.type, 'image/webp');
  assert.equal(p.thumb.type, 'image/webp');
  assert.deepEqual(env.log.encode.map((e) => [e.tw, e.th, e.type]), [[1440, 1080, 'image/webp'], [480, 360, 'image/webp']]);
  assert.equal(p.takenAt, '2024-07-13', 'del EXIF, no de lastModified (2021)');
  assert.deepEqual(p.derivatives, { display: 'listo', thumb: 'listo' });
  assert.deepEqual(phases, ['optimizing']);
  assert.equal(p.previewUrl, 'blob:fake/0');
  assert.equal(env.log.previews[0].blob, p.thumb, 'la vista previa usa la miniatura, no el original de 12 MP');
  assert.equal(env.log.closed, 1, 'el mapa de bits se libera');
  assert.equal(p.converted, undefined);
});

test('prepareForUpload: sin fecha EXIF no hay takenAt (la fecha de modificación jamás se usa)', async () => {
  reset();
  const p = await prepareForUpload(jpegFile('b.jpg', null), { env: fakeEnv(), now: NOW });
  assert.equal('takenAt' in p, false);
});

test('prepareForUpload: imagen pequeña → sin derivados, sin recodificar', async () => {
  reset();
  const env = fakeEnv({ w: 400, h: 300 });
  const p = await prepareForUpload(jpegFile('c.jpg'), { env, now: NOW });
  assert.equal(p.display, undefined);
  assert.equal(p.thumb, undefined);
  assert.equal(env.log.encode.length, 0);
  assert.deepEqual(p.derivatives, { display: 'omitido', thumb: 'omitido' });
  const mid = await prepareForUpload(jpegFile('d.jpg'), { env: fakeEnv({ w: 1200, h: 900 }), now: NOW });
  assert.equal(mid.display, undefined, 'cabe en 1440: la original sirve de visualización');
  assert.ok(mid.thumb);
});

test('prepareForUpload: el navegador no codifica WebP → se informa y no se suben PNG disfrazados de .webp', async () => {
  reset();
  const env = fakeEnv({ webp: false });
  const p = await prepareForUpload(jpegFile('e.jpg'), { env, now: NOW });
  assert.equal(p.display, undefined);
  assert.equal(p.thumb, undefined);
  assert.deepEqual(p.derivatives, { display: 'no-disponible', thumb: 'no-disponible' });
  assert.equal(env.log.encode.length, 1, 'se deja de intentar tras el primer intento');
});

test('prepareForUpload: un fallo al codificar un derivado no impide preparar el resto', async () => {
  reset();
  const env = fakeEnv({ encodeFails: ['1440x1080'] });
  const p = await prepareForUpload(jpegFile('f.jpg'), { env, now: NOW });
  assert.equal(p.display, undefined);
  assert.ok(p.thumb);
  assert.deepEqual(p.derivatives, { display: 'fallo', thumb: 'listo' });
});

test('prepareForUpload: HEIC se convierte a JPEG (fase «converting»), la fecha sale del HEIC original', async () => {
  reset();
  const heicBytes = makeHeic({ original: '2025:03:04 05:06:07' });
  const file = new File([heicBytes], 'IMG_0001.HEIC', { type: '' });
  const converted = new Blob([new Uint8Array(500)], { type: 'image/jpeg' });
  const env = fakeEnv({ heic: async (f) => { assert.equal(f, file); return converted; } });
  const phases = [];
  const p = await prepareForUpload(file, { env, now: NOW, onPhase: (x) => phases.push(x) });
  assert.deepEqual(phases, ['converting', 'optimizing']);
  assert.equal(p.original, converted);
  assert.equal(p.converted, 'heic');
  assert.equal(p.ext, 'jpg');
  assert.equal(p.originalType, 'image/jpeg');
  assert.equal(p.takenAt, '2025-03-04');
});

test('prepareForUpload: errores claros con código (formato, HEIC sin conversor, imagen ilegible)', async () => {
  reset();
  await assert.rejects(prepareForUpload(new File(['x'], 'a.gif', { type: 'image/gif' }), { env: fakeEnv() }), { code: 'no-imagen' });
  await assert.rejects(prepareForUpload(new File(['x'], 'a.heic'), { env: fakeEnv({ heic: async () => { throw Object.assign(new Error('sin conversor'), { code: 'heic-no-disponible' }); } }) }), { code: 'heic-no-disponible' });
  await assert.rejects(prepareForUpload(jpegFile('g.jpg'), { env: fakeEnv({ decodeFails: true }), now: NOW }), { code: 'decodificar' });
  await assert.rejects(prepareForUpload(null, { env: fakeEnv() }), { code: 'no-imagen' });
});

test('prepareForUpload: el trabajo se comparte por archivo (formulario + subida no lo repiten) y la vista previa es de quien la pide', async () => {
  reset();
  const file = jpegFile('h.jpg');
  const env = fakeEnv();
  const a = await prepareForUpload(file, { env, now: NOW });
  const b = await prepareForUpload(file, { env, now: NOW, preview: false });
  assert.equal(env.log.decode, 1);
  assert.equal(b.original, a.original);
  assert.equal(b.previewUrl, undefined, 'preview:false no crea ningún Object URL');
  assert.equal(env.log.previews.length, 1);
  const c = await prepareForUpload(file, { env, now: NOW, cache: false });
  assert.equal(env.log.decode, 2);
  assert.ok(c.previewUrl);
  img.releasePrepared(file);
  await prepareForUpload(file, { env, now: NOW });
  assert.equal(env.log.decode, 3);
});

test('prepareForUpload: una sola preparación pesada a la vez', async () => {
  reset();
  let active = 0;
  let maxActive = 0;
  const env = {
    async decode() {
      active++; maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
      return { width: 400, height: 300, source: {}, close() {} };
    },
    async encode() { return null; },
    createObjectURL: () => 'blob:x',
  };
  await Promise.all([1, 2, 3, 4].map((i) => prepareForUpload(jpegFile(`p${i}.jpg`), { env, now: NOW })));
  assert.equal(maxActive, 1);
});

test('services/photos: derivados v2 compartidos (Inicio y módulos antiguos los usan sin cargar image-service)', async () => {
  const photos = await import('../../app/services/photos.js');
  assert.equal(photos.v2DerivativeUrl(V2.url, 'thumb'), `${SUPA}/recuerdos/v2-0abc123def-480.webp`);
  assert.equal(photos.v2DerivativeUrl(OLD.url, 'thumb'), null, 'una foto histórica no tiene derivado: nunca se inventa');
  assert.equal(photos.v2DerivativeUrl(V2.url, 'display'), derivativeUrl(V2.url, 'display'), 'la misma lógica que usa image-service');
  assert.ok(photos.isV2Url(V2.url) && !photos.isV2Url(OLD.url) && !photos.isV2Url('') && !photos.isV2Url(null));
  assert.equal(photos.isV2Url(`${SUPA}/recuerdos/%E0%A4%A`), false, 'un % mal formado no lanza');
});
