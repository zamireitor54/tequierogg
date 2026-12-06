// Pruebas de la lógica pura del frontend de ZAMGE 2.0 (sin navegador): saludo, contador, estado de las cartas,
// rutas por hash y selección de fotos. Uso:  node --test tests/unit/
import test from 'node:test';
import assert from 'node:assert/strict';
import { greetingFor, greetingLine, togetherDiff, togetherSummary, togetherHeadline } from '../../app/utils/time.js';
import { lettersStatus, dailyCardCopy, calendarDaysBetween } from '../../app/services/letters.js';
import { parseHash } from '../../app/router/router.js';
import { pickDaily, thumbUrl } from '../../app/services/photos.js';
import { readFileSync, existsSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importsOf } from '../../tools/lib/imports.mjs';
import { COUPLE_START, HERO_PHOTO, HERO_PHOTOS, HERO_ROTATION } from '../../app/config.js';

/* ── Saludo ───────────────────────────────────────────────────────────────────────────────── */
test('saludo: misma regla de siempre (madrugada < 6, mañana < 12, tarde < 19, noche)', () => {
  const at = (h) => new Date(2026, 5, 1, h, 0);
  assert.equal(greetingFor(at(3)), 'Buenas madrugadas');
  assert.equal(greetingFor(at(6)), 'Buenos días');
  assert.equal(greetingFor(at(11)), 'Buenos días');
  assert.equal(greetingFor(at(12)), 'Buenas tardes');
  assert.equal(greetingFor(at(18)), 'Buenas tardes');
  assert.equal(greetingFor(at(19)), 'Buenas noches');
  assert.equal(greetingLine(at(20)), 'Buenas noches, mi niña ♡');
});

/* ── Contador ─────────────────────────────────────────────────────────────────────────────── */
test('contador: la fecha efectiva no cambia (11-ene-2026 23:11, hora de Colombia)', () => {
  assert.equal(COUPLE_START, '2026-01-11T23:11:00-05:00');
  assert.equal(new Date(COUPLE_START).toISOString(), '2026-01-12T04:11:00.000Z');
});

test('contador: antes del inicio no hay diferencia', () => {
  assert.equal(togetherDiff(COUPLE_START, new Date('2026-01-01T00:00:00Z')), null);
  assert.equal(togetherSummary(null), 'Muy pronto');
});

test('contador: un mes exacto y segundos', () => {
  const start = new Date(2026, 0, 11, 23, 11, 0);
  const d = togetherDiff(start, new Date(2026, 1, 11, 23, 11, 30));
  assert.deepEqual([d.years, d.months, d.days, d.hours, d.minutes, d.seconds], [0, 1, 0, 0, 0, 30]);
  assert.equal(togetherSummary(d), '1 mes');
});

test('contador: fin de mes con día inexistente se ajusta (31-ene → 28-feb)', () => {
  const start = new Date(2026, 0, 31, 12, 0, 0);
  const d = togetherDiff(start, new Date(2026, 1, 28, 12, 0, 0));
  assert.equal(d.totalMonths, 1);
  assert.equal(d.days, 0);
});

test('contador: años, plural y titular', () => {
  const start = new Date(2026, 0, 11, 23, 11, 0);
  const d = togetherDiff(start, new Date(2027, 2, 14, 12, 0, 0));
  assert.equal(d.years, 1);
  assert.equal(d.months, 2);
  assert.equal(togetherSummary(d), '1 año, 2 meses y 2 días');
  assert.equal(togetherHeadline(d), 'Somos noviecitos hace 1 año');
  assert.equal(togetherHeadline(togetherDiff(start, new Date(2026, 6, 20))), 'Somos noviecitos hace 6 meses');
  assert.equal(togetherSummary({ years: 0, months: 0, days: 0 }), '0 días');
  assert.equal(togetherSummary({ years: 0, months: 0, days: 1 }), '1 día');
});

/* ── Estado de las cartas ─────────────────────────────────────────────────────────────────── */
test('cartas: antes de empezar, durante el capítulo y archivo', () => {
  assert.equal(lettersStatus(new Date(2025, 10, 16)).state, 'upcoming');
  const first = lettersStatus(new Date(2025, 10, 17, 9, 0));
  assert.deepEqual([first.state, first.dayIndex], ['daily', 0]);
  const last = lettersStatus(new Date(2026, 10, 16, 23, 59));
  assert.deepEqual([last.state, last.dayIndex], ['daily', 364]);
});

test('cartas: desde el 17-nov-2026 el estado es "archive" y NUNCA presenta el día 365 como actual', () => {
  for (const d of [new Date(2026, 10, 17), new Date(2026, 11, 1), new Date(2027, 5, 1)]) {
    const s = lettersStatus(d);
    assert.equal(s.state, 'archive');
    assert.equal(s.dayIndex, null);
  }
  const copy = dailyCardCopy(lettersStatus(new Date(2026, 11, 1)));
  assert.equal(copy.title, 'Nuestras cartas');
  assert.notEqual(copy.title, 'Tu mensajito de hoy');
});

test('cartas: el cambio de horario no altera el conteo de días de calendario', () => {
  assert.equal(calendarDaysBetween(new Date(2026, 2, 7), new Date(2026, 2, 9)), 2);
  assert.equal(calendarDaysBetween(new Date(2026, 9, 31), new Date(2026, 10, 2)), 2);
});

/* ── Rutas por hash ───────────────────────────────────────────────────────────────────────── */
test('rutas: parseHash normaliza vacío, barras finales y parámetros', () => {
  assert.deepEqual(parseHash(''), { path: '/', params: {} });
  assert.deepEqual(parseHash('#/'), { path: '/', params: {} });
  assert.deepEqual(parseHash('#/cartas'), { path: '/cartas', params: {} });
  assert.deepEqual(parseHash('#/cartas/'), { path: '/cartas', params: {} });
  assert.deepEqual(parseHash('#cartas'), { path: '/cartas', params: {} });
  assert.deepEqual(parseHash('#/cartas?calendarDay=12&openCalendar=1'), { path: '/cartas', params: { calendarDay: '12', openCalendar: '1' } });
});

/* ── Fotos ────────────────────────────────────────────────────────────────────────────────── */
const rows = Array.from({ length: 30 }, (_, i) => ({ id: i, url: `https://x.test/${i}.jpg` }));

test('fotos: el recuerdo del día es estable durante el día y cambia al siguiente', () => {
  const a = pickDaily(rows, 6, new Date(2026, 5, 10, 8)).map((r) => r.id);
  const b = pickDaily(rows, 6, new Date(2026, 5, 10, 22)).map((r) => r.id);
  const c = pickDaily(rows, 6, new Date(2026, 5, 11, 8)).map((r) => r.id);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.equal(new Set(a).size, 6);
});

test('fotos: con pocas fotos se devuelven todas y no se inventan', () => {
  assert.equal(pickDaily(rows.slice(0, 3), 6).length, 3);
  assert.equal(pickDaily([], 6).length, 0);
});

test('fotos: miniatura de Supabase solo para URLs públicas de Storage y sin tocar el original', () => {
  const original = 'https://abc.supabase.co/storage/v1/object/public/recuerdos/recuerdos/1_img.jpg';
  const t = thumbUrl(original, 480, 600);
  assert.match(t, /\/storage\/v1\/render\/image\/public\/recuerdos\/recuerdos\/1_img\.jpg\?/);
  assert.match(t, /width=480/);
  assert.equal(thumbUrl('https://otro.test/foto.jpg', 480), 'https://otro.test/foto.jpg');
});

/* ── Configuración ────────────────────────────────────────────────────────────────────────── */
test('portada: la colección está configurada en un solo lugar (id estable, srcset, punto focal, texto alternativo, sin dedicatoria fija)', () => {
  assert.ok(HERO_PHOTOS.length >= 8, 'colección amplia (solo se precarga la siguiente, nunca todas)');
  assert.equal(new Set(HERO_PHOTOS.map((p) => p.id)).size, HERO_PHOTOS.length, 'ids únicos');
  for (const p of HERO_PHOTOS) {
    assert.match(p.id, /^[a-z0-9-]+$/);
    assert.match(p.src, /^img\/home\/hero-[a-z0-9-]+-\d+\.webp$/);
    assert.ok(p.srcset.includes(p.src), 'src está en su srcset');
    assert.match(p.position, /^\d+% \d+%$/);
    assert.ok(p.alt.length > 5);
    assert.ok(p.width > 0 && p.height > 0);
    assert.equal(p.caption, undefined, 'las dedicatorias no dependen de la foto (viven en hero-rotator.js)');
  }
  assert.equal(HERO_PHOTO, HERO_PHOTOS[0]);
  const [lo, hi] = HERO_ROTATION.visibleMs;
  assert.ok(lo >= 10000 && hi <= 12000 && lo < hi, '10–12 s por foto');
  assert.ok(HERO_ROTATION.fadeMs >= 1500 && HERO_ROTATION.fadeMs <= 2000, '1500–2000 ms de crossfade');
});

test('Inicio: todo lo que el mensaje del día necesita está anunciado en index.html (sin descargas en cascada)', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const announced = new Set([...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]));
  // Lo que se evalúa al abrir (main y la vista de Inicio) más los textos del día, que se importan justo después del primer pintado.
  const needed = new Set();
  const visit = (rel) => {
    if (needed.has(rel)) return;
    needed.add(rel);
    for (const spec of importsOf(root, rel).statics) visit(posix.normalize(posix.join(posix.dirname(rel), spec)));
  };
  ['app/main.js', 'app/home/home.js', 'app/letters/content.js', 'app/services/historic.js',
    'content/historico/diarios.js', 'content/historico/colecciones.js', 'content/historico/mensuales.js'].forEach(visit);
  assert.deepEqual([...needed].filter((rel) => !announced.has(rel)), [], 'falta anunciarlo con modulepreload');
  assert.deepEqual([...announced].filter((rel) => !needed.has(rel)), [], 'anunciado y no hace falta al abrir Inicio');
});

test('portada: la lista del <script> de index.html (primera foto al azar antes de pintar) coincide con HERO_PHOTOS', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const m = /var H = (\[[\s\S]*?\]);\s*\n\s*var k/.exec(html);
  assert.ok(m, 'no se encontró la lista de portada en index.html');
  const list = JSON.parse(m[1]);
  assert.equal(list.length, HERO_PHOTOS.length, 'mismo número de fotos');
  list.forEach(([id, widths, def, position], i) => {
    const p = HERO_PHOTOS[i];
    assert.equal(id, p.id);
    assert.equal(position, p.position, 'foco de ' + id);
    assert.equal('img/home/hero-' + id + '-' + def + '.webp', p.src, 'src de ' + id);
    assert.equal(widths.map((w) => 'img/home/hero-' + id + '-' + w + '.webp ' + w + 'w').join(', '), p.srcset, 'srcset de ' + id);
    for (const w of widths) assert.ok(existsSync(new URL('../../img/home/hero-' + id + '-' + w + '.webp', import.meta.url)), 'existe hero-' + id + '-' + w + '.webp');
  });
});
