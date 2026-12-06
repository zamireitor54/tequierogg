// Laboratorio de rendimiento de ZAMGE (misión P01). LOCAL, AISLADO y con datos simulados: reutiliza el arnés de tests/e2e
// (servidor estático, Chrome por CDP, Supabase simulado con estado) y le añade lo que hace falta para medir de verdad:
//  · fotos con bytes REALES de varios MB (originales de móvil de 12 MP) y sus derivados WebP, servidos como lo haría Supabase
//    (objeto original con soporte de `Range`, derivados v2 y /render/image con o sin transformaciones);
//  · colecciones de 54 a 3 000 recuerdos repartidos en varios años;
//  · perfiles de dispositivo (escritorio, móvil gama media y baja con CPU ×4/×6) y de red;
//  · métricas que NO dependen de lo cargada que esté la máquina: tiempo de CPU (tareas, scripts, layout, estilos), bytes, nodos DOM,
//    escuchas, memoria del proceso y megapíxeles decodificados potenciales; y, aparte, fotogramas/jank (sensibles a la carga: se
//    registran junto con la carga de CPU del equipo para poder separar «la aplicación» de «el entorno de desarrollo»).
//  · un candado entre procesos de prueba (un solo Chrome a la vez) y prioridad BAJA para no quitar CPU a otras sesiones.
// Nada de esto toca Supabase, Storage ni datos reales.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { launch, makePhotos, SUPA_URL, REPO } from '../../e2e/lib/harness.mjs';
import { cacheDir } from '../../../tools/lib/artifacts.mjs';

// LAB_PRIORITY=low baja la prioridad de los procesos de prueba (útil en pruebas largas con el equipo compartido); por defecto, normal.
if (process.env.LAB_PRIORITY === 'low') { try { os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* sin permiso */ } }

export { launch, SUPA_URL, REPO };
// Resultados y fotos de prueba del laboratorio: .artifacts/cache/ (regenerable; se borra con npm run clean:artifacts -- --all).
export const OUT = cacheDir('perf');
export const FIX_DIR = cacheDir('perf-fixtures');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
const hash01 = (i) => { let h = (i + 1) * 2654435761 >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13; return (h >>> 0) / 4294967296; };

/* ── Candado: un solo Chrome de laboratorio a la vez (varios a la vez compiten por CPU y falsean todo) ───────────────────── */
const LOCK = path.join(os.tmpdir(), 'zamge-perf-chrome.lockdir');
/** Candado COMPARTIDO con otras sesiones/agentes que abren Chrome (p. ej. el de la sesión de diseño): ZAMGE_SHARED_CHROME_LOCK=<carpeta>.
 *  Mismo mecanismo que su chrome-lock.sh: mkdir atómico, espera de hasta 25 min y retirada de candados huérfanos de más de 20 min.
 *  Se toma ANTES que el propio (orden fijo: sin interbloqueos). */
async function acquireSharedLock(dir, { timeoutMs = 25 * 60 * 1000 } = {}) {
  const t0 = Date.now();
  for (;;) {
    try { fs.mkdirSync(dir); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(dir).mtimeMs > 20 * 60 * 1000) fs.rmdirSync(dir); } catch { /* ya liberado */ }
      if (Date.now() - t0 > timeoutMs) throw new Error('Candado compartido de Chrome ocupado más de 25 min');
      await sleep(3000);
    }
  }
  return () => { try { fs.rmdirSync(dir); } catch { /* ya liberado */ } };
}
export async function acquireChromeLock({ timeoutMs = 20 * 60 * 1000 } = {}) {
  const shared = process.env.ZAMGE_SHARED_CHROME_LOCK ? await acquireSharedLock(process.env.ZAMGE_SHARED_CHROME_LOCK) : null;
  const t0 = Date.now();
  for (;;) {
    try { fs.mkdirSync(LOCK); fs.writeFileSync(path.join(LOCK, 'owner'), `${process.pid} ${new Date().toISOString()}`); break; } catch (e) {
      if (e.code !== 'EEXIST') { shared?.(); throw e; }
      // Dueño muerto → se recupera el candado.
      try { const pid = Number(fs.readFileSync(path.join(LOCK, 'owner'), 'utf8').split(' ')[0]); if (pid) { try { process.kill(pid, 0); } catch { fs.rmSync(LOCK, { recursive: true, force: true }); continue; } } } catch { /* sin dueño legible */ }
      if (Date.now() - t0 > timeoutMs) { shared?.(); throw new Error('Candado de Chrome del laboratorio ocupado demasiado tiempo'); }
      await sleep(1500);
    }
  }
  const release = () => { try { fs.rmSync(LOCK, { recursive: true, force: true }); } catch { /* ya liberado */ } shared?.(); };
  process.once('exit', release);
  return release;
}

/* ── Fixtures (python tools/perf/make-fixtures.py) ────────────────────────────────────────────────────────────────────── */
let fxCache = null;
export function fixtures() {
  if (fxCache) return fxCache;
  const mp = path.join(FIX_DIR, 'manifest.json');
  if (!fs.existsSync(mp)) throw new Error('Faltan las fotos de prueba: ejecuta  python tools/perf/make-fixtures.py');
  const manifest = JSON.parse(fs.readFileSync(mp, 'utf8'));
  const cache = new Map();
  const bytes = (file) => { if (!cache.has(file)) cache.set(file, fs.readFileSync(path.join(FIX_DIR, file))); return cache.get(file); };
  fxCache = { manifest, items: manifest.items, count: manifest.items.length, bytes };
  return fxCache;
}

/* ── Almacén de imágenes simulado: lo que respondería Supabase Storage ────────────────────────────────────────────────── */
const WIDTHS = [96, 240, 480, 960, 1440];
const NAME = /pf(\d\d)x(\d+)(?:-(480|1440))?\.(jpg|webp)$/i;
/**
 * @param {{ transforms?: 'ok'|'fail', cacheControl?: string }} o
 *   transforms 'fail' → /render/image responde 404 (el proyecto sin la función de pago: es el caso que hay que cubrir).
 */
export function makeImageStore({ transforms = 'ok', cacheControl = 'public, max-age=3600', mix = 'phone' } = {}) {
  const fx = fixtures();
  const stats = { orig: { n: 0, bytes: 0 }, deriv: { n: 0, bytes: 0 }, transform: { n: 0, bytes: 0 }, range: { n: 0, bytes: 0 }, transformFail: 0 };
  const store = ({ kind, name, params, headers }) => {
    const m = NAME.exec(name);
    if (!m) return null;
    const item = fx.items[Number(m[1])];
    if (!item) return null;
    const H = { 'Cache-Control': cacheControl, 'Accept-Ranges': 'bytes' };
    if (kind === 'render/image') {
      if (transforms !== 'ok') { stats.transformFail += 1; return { status: 404, type: 'application/json', body: JSON.stringify({ statusCode: '404', error: 'not_found' }) }; }
      const want = Number(params.get('width')) || 1440;
      const w = WIDTHS.find((s) => s >= want) ?? 1440;
      const f = item.files[`webp${w}`];
      const body = fx.bytes(f.file);
      stats.transform.n += 1; stats.transform.bytes += body.length;
      return { status: 200, type: 'image/webp', body, headers: H };
    }
    if (m[3]) { // derivado v2: -480.webp / -1440.webp
      const f = item.files[`webp${m[3]}`];
      const body = fx.bytes(f.file);
      stats.deriv.n += 1; stats.deriv.bytes += body.length;
      return { status: 200, type: 'image/webp', body, headers: H };
    }
    // mix 'real': como el proyecto real (sonda de solo lectura, misión P01: mediana ≈ 0,15 MB, el 6 % supera 1 MB, máximo 4,5 MB).
    const heavy = mix !== 'real' || hash01(Number(m[2]) * 31 + 5) < 0.06 || /(^|\/)v2-/.test(name);
    const full = fx.bytes(heavy ? item.files.orig.file : item.files.jpeg1440.file);
    const range = Object.entries(headers || {}).find(([k]) => k.toLowerCase() === 'range')?.[1];
    const rm = range && /^bytes=(\d+)-(\d*)$/.exec(range);
    if (rm) {
      const a = Number(rm[1]); const b = Math.min(full.length - 1, rm[2] === '' ? full.length - 1 : Number(rm[2]));
      const body = full.subarray(a, b + 1);
      stats.range.n += 1; stats.range.bytes += body.length;
      return { status: 206, type: 'image/jpeg', body, headers: { ...H, 'Content-Range': `bytes ${a}-${b}/${full.length}` } };
    }
    stats.orig.n += 1; stats.orig.bytes += full.length;
    return { status: 200, type: 'image/jpeg', body: full, headers: H };
  };
  store.stats = stats;
  return store;
}


/* ── Servidor de imágenes local (127.0.0.1): como un CDN de Storage, con CORS, Range y caché ───────────────────────────── */
export async function startImageServer(store) {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS' };
  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const u = new URL(req.url, 'http://127.0.0.1');
    const m = /^\/storage\/v1\/(object|render\/image)\/public\/recuerdos\/(.*)$/.exec(u.pathname);
    const hit = m && store({ kind: m[1], method: req.method, name: decodeURIComponent(m[2]), params: u.searchParams, headers: req.headers });
    if (!hit) { res.writeHead(404, { ...cors, 'Content-Type': 'application/json' }); return res.end('{"error":"not_found"}'); }
    res.writeHead(hit.status, { ...cors, 'Content-Type': hit.type, 'Content-Length': hit.body.length, ...(hit.headers || {}) });
    res.end(req.method === 'HEAD' ? undefined : hit.body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

/* ── Recuerdos simulados con bytes reales ─────────────────────────────────────────────────────────────────────────────── */
/**
 * n recuerdos repartidos en `years` años (más recientes primero en `created_at`). `v2` = fracción con derivados propios (fotos subidas
 * con 2.0); el resto son HISTÓRICAS (original de móvil sin derivados, como las subidas con la galería 1.0).
 */
export function makeLabPhotos(n, { v2 = 0, years = 3, seed = 7, endDate = Date.UTC(2026, 10, 30), imgOrigin = SUPA_URL } = {}) {
  const fx = fixtures();
  const rows = makePhotos(n, { ext: 'jpg', albums: Math.max(6, Math.round(n / 30)), seed });
  const span = years * 365 * 86400000;
  rows.forEach((r, i) => {
    const k = (i * 7 + 3) % fx.count;
    const isV2 = hash01(i) < v2;
    const name = isV2 ? `recuerdos/v2-pf${pad2(k)}x${r.id}.jpg` : `recuerdos/${1736000000000 + i * 3600000}_pf${pad2(k)}x${r.id}.jpg`;
    r.url = `${imgOrigin}/storage/v1/object/public/recuerdos/${name}`;
    r.path = name;
    r.date = hash01(i + 99991) < 0.06 ? null : ymd(new Date(endDate - (i / Math.max(1, n)) * span));
    r.created_at = new Date(endDate - i * 3600e3).toISOString();
  });
  return rows;
}

/* ── Perfiles ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */
export const PROFILES = {
  desktop: { w: 1440, h: 900, dpr: 1, mobile: false, cpu: 1 },
  desktop4k: { w: 1920, h: 1080, dpr: 2, mobile: false, cpu: 1 },
  phone_mid: { w: 390, h: 844, dpr: 3, mobile: true, cpu: 4 },     // móvil de gama media (CPU ×4)
  phone_low: { w: 360, h: 740, dpr: 2, mobile: true, cpu: 6 },     // móvil modesto (CPU ×6)
};
/** Red (emulación de red REAL de Chrome: latencia y ancho de banda de descarga; las imágenes salen de un servidor HTTP local). */
export const NETS = {
  none: null,
  wifi: { lat: 30, down: (20 * 1024 * 1024) / 8, up: (5 * 1024 * 1024) / 8 },
  fast4g: { lat: 80, down: (9 * 1024 * 1024) / 8, up: (3 * 1024 * 1024) / 8 },
  slow4g: { lat: 150, down: (1.6 * 1024 * 1024) / 8, up: (750 * 1024) / 8 },
};

/* ── Sistema ──────────────────────────────────────────────────────────────────────────────────────────────────────────── */
/** Carga de CPU del equipo (%) durante `ms` y memoria libre: sirve para separar «aplicación» de «entorno». */
export async function sampleSystem(ms = 800) {
  const read = () => os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.total += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, total: 0 });
  const a = read(); await sleep(ms); const b = read();
  const dTotal = b.total - a.total || 1;
  return { cpuBusyPct: Math.round(100 * (1 - (b.idle - a.idle) / dTotal)), freeMemMB: Math.round(os.freemem() / 1048576), totalMemMB: Math.round(os.totalmem() / 1048576), cores: os.cpus().length };
}
function ps(command) {
  return new Promise((res) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 15000 }, (err, out) => res(err ? '' : out)));
}
/** Memoria privada (MB) de los procesos de Chrome del laboratorio, por tipo (renderer = la pestaña). */
async function processMemory(ids) {
  if (!ids.length) return {};
  const out = await ps(`Get-Process -Id ${ids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { '{0} {1} {2}' -f $_.Id, [math]::Round($_.PrivateMemorySize64/1MB), [math]::Round($_.WorkingSet64/1MB) }`);
  const m = {};
  for (const line of out.split(/\r?\n/)) { const [id, priv, ws] = line.trim().split(' ').map(Number); if (id) m[id] = { privateMB: priv, workingSetMB: ws }; }
  return m;
}

/* ── Código que corre DENTRO de la página ─────────────────────────────────────────────────────────────────────────────── */
/** Se instala en cada documento nuevo: observadores baratos (jank de interacción y tareas largas) y utilidades de medición. */
export const LAB_SCRIPT = `
  const L = window.__lab = { evt: [], long: [] };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) L.evt.push([e.name, Math.round(e.startTime), Math.round(e.duration), Math.round(e.processingStart - e.startTime)]); }).observe({ type: 'event', durationThreshold: 16, buffered: true }); } catch (e) {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) L.long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true }); } catch (e) {}
`;

const FRAMES_START = `(() => { const L = window.__lab; L.fr = { on: true, dts: [], last: 0, id: 0, t0: performance.now() };
  const loop = (t) => { const f = L.fr; if (!f.on) return; if (f.last) f.dts.push(t - f.last); f.last = t; f.id = requestAnimationFrame(loop); };
  L.fr.id = requestAnimationFrame(loop); return true; })()`;
const FRAMES_STOP = `(() => { const f = window.__lab.fr; f.on = false; cancelAnimationFrame(f.id); const d = f.dts.slice().sort((a, b) => a - b);
  const q = (p) => d.length ? d[Math.min(d.length - 1, Math.floor(p * d.length))] : 0;
  const base = q(0.5) || 16.667; let dropped = 0; for (const x of f.dts) if (x > base * 1.5) dropped += Math.max(0, Math.round(x / base) - 1);
  const span = performance.now() - f.t0;
  return { frames: d.length, spanMs: Math.round(span), fps: d.length ? +(d.length / (span / 1000)).toFixed(1) : 0, p50: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), p99: +q(0.99).toFixed(1), max: +(d[d.length - 1] || 0).toFixed(1), over50: f.dts.filter((x) => x > 50).length, over100: f.dts.filter((x) => x > 100).length, dropped }; })()`;

/** Desplaza la página `pxPerSec` px/s hasta `toY` (o hasta el final) y devuelve cuánto avanzó. Dentro de la página: sin sondeos por CDP. */
const autoScrollSrc = (pxPerSec, toY, maxMs) => `new Promise((resolve) => {
  const t0 = performance.now(); let last = t0; let y0 = scrollY; let stuck = 0; let lastY = scrollY;
  const dir = ${toY} < scrollY ? -1 : 1;
  const step = (t) => {
    const dt = Math.min(64, t - last); last = t;
    scrollBy(0, dir * ${pxPerSec} * dt / 1000);
    const end = document.documentElement.scrollHeight - innerHeight;
    const reached = dir > 0 ? scrollY >= Math.min(${toY}, end) - 2 : scrollY <= ${toY} + 2;
    if (Math.abs(scrollY - lastY) < 0.5) stuck += dt; else stuck = 0; lastY = scrollY;
    if (reached || stuck > 400 || t - t0 > ${maxMs}) resolve({ from: Math.round(y0), to: Math.round(scrollY), ms: Math.round(t - t0), end: Math.round(end), reached });
    else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
})`;

/** Resumen del DOM de imágenes: cuántas hay, cuántas decodificadas y cuántos megapíxeles «potenciales» ocupan (naturalWidth × naturalHeight). */
const IMAGES_SRC = `(() => { const imgs = [...document.images]; let mp = 0; let loaded = 0; let big = 0; let maxMP = 0; const kinds = {};
  for (const i of imgs) { if (!i.complete || !i.naturalWidth) continue; loaded += 1; const m = i.naturalWidth * i.naturalHeight / 1e6; mp += m; if (m > 4) big += 1; maxMP = Math.max(maxMP, m);
    const k = i.dataset.kind || 'otra'; kinds[k] = (kinds[k] || 0) + 1; }
  return { imgs: imgs.length, loaded, over4MP: big, maxMP: +maxMP.toFixed(1), decodedPotentialMB: Math.round(mp * 4 * 1e6 / 1048576), kinds, nodes: document.getElementsByTagName('*').length, docH: document.documentElement.scrollHeight }; })()`;

/* ── Laboratorio ──────────────────────────────────────────────────────────────────────────────────────────────────────── */
function quant(xs, p) { const d = [...xs].sort((a, b) => a - b); return d.length ? d[Math.min(d.length - 1, Math.floor(p * d.length))] : 0; }
const classify = (url) => {
  if (url.includes('/storage/v1/render/image/')) return 'transform';
  if (/\/v2-[A-Za-z0-9]+-(?:480|1440)\.webp/.test(url)) return 'derivado';
  if (url.includes('/storage/v1/object/public/')) return 'original';
  return 'otro';
};

/**
 * Arranca un laboratorio: Chrome aislado, perfil de dispositivo, fotos y red simuladas. Devuelve `lab` con `pg` (arnés) y utilidades de medición.
 * @param {object} o
 * @param {number} [o.n] recuerdos · @param {number} [o.v2] fracción con derivados propios · @param {'ok'|'fail'} [o.transforms]
 * @param {keyof PROFILES} [o.profile] · @param {keyof NETS} [o.net] · @param {string} [o.root] árbol a servir (para comparar con una copia del commit base)
 * @param {boolean} [o.httpCache] true → caché HTTP del navegador activa (por defecto desactivada, como en el resto de pruebas)
 */
export async function startLab({ mix = 'phone', n = 54, v2 = 0, years = 3, transforms = 'ok', profile = 'desktop', net = 'none', root, httpCache = false, photos, authed = false, extraCss = '', extraJs = '' } = {}) {
  const release = await acquireChromeLock();
  const store = makeImageStore({ transforms, mix });
  const imgServer = await startImageServer(store);
  const rows = photos || makeLabPhotos(n, { v2, years, imgOrigin: imgServer.origin });
  const pg = await launch({ photos: rows, passthrough: [imgServer.origin], authed, ...(root ? { root } : {}) });
  const p = PROFILES[profile];
  await pg.viewport(p.w, p.h, { dpr: p.dpr, mobile: p.mobile });
  await pg.throttle({ cpu: p.cpu, net: NETS[net] || null });
  if (httpCache) await pg.cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
  const cssHook = extraCss ? `document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.id = 'lab-css'; s.textContent = ${JSON.stringify(extraCss)}; document.head.append(s); });` : '';
  await pg.prepare({ session: { 'zamge-intro-seen': '1' }, script: LAB_SCRIPT + cssHook + extraJs });
  await pg.cdp.send('HeapProfiler.enable');

  const lab = {
    pg, store, rows, profile, net, release, imgServer,
    stats: store.stats,
    async goto(urlPath) { await pg.goto(urlPath); },
    /** Instante (ms desde el inicio de la navegación) en que se cumple `expr`, medido dentro de la página por rAF; null si no ocurre. */
    async timeUntil(expr, timeout = 30000) {
      return pg.eval(`new Promise((resolve) => { const t0 = performance.now(); const chk = () => { let ok = false; try { ok = !!(${expr}); } catch (e) {} if (ok) resolve(Math.round(performance.now())); else if (performance.now() - t0 > ${timeout}) resolve(null); else requestAnimationFrame(chk); }; chk(); })`);
    },
    framesStart: () => pg.eval(FRAMES_START),
    framesStop: () => pg.eval(FRAMES_STOP),
    autoScroll: (pxPerSec, toY = 1e9, maxMs = 60000) => pg.eval(autoScrollSrc(pxPerSec, toY, maxMs)),
    images: () => pg.eval(IMAGES_SRC),
    async gc() { for (let i = 0; i < 3; i += 1) { await pg.cdp.send('HeapProfiler.collectGarbage'); await sleep(120); } },
    /** Procesos de Chrome (navegador/pestaña/GPU…) con su tiempo de CPU acumulado y su memoria privada. */
    async processes() {
      try {
        const port = pg.cdpPort;
        if (!port) return null;
        const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
        const ws = new WebSocket(ver.webSocketDebuggerUrl);
        await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
        const info = await new Promise((resolve, reject) => { ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) resolve(d.result); }; ws.onerror = reject; ws.send(JSON.stringify({ id: 1, method: 'SystemInfo.getProcessInfo' })); setTimeout(() => reject(new Error('timeout')), 5000); });
        ws.close();
        const list = info.processInfo || [];
        const mem = await processMemory(list.map((x) => x.id));
        return list.map((x) => ({ type: x.type, id: x.id, cpuSec: +x.cpuTime.toFixed(2), ...(mem[x.id] || {}) }));
      } catch { return null; }
    },
    /** Instantánea: métricas del motor, contadores del DOM, red por tipo, imágenes, procesos y carga del equipo. */
    async snap(label = '') {
      const m = await pg.metrics();
      const dom = await pg.cdp.send('Memory.getDOMCounters');
      const net = {};
      for (const r of pg.finished.filter((x) => x.status && x.status < 400 && /image\//.test(x.mime || ''))) {
        const k = classify(r.url); net[k] = net[k] || { n: 0, bytes: 0 }; net[k].n += 1; net[k].bytes += r.bytes || 0;
      }
      const otherBytes = pg.finished.filter((x) => x.status && x.status < 400 && !/image\//.test(x.mime || '')).reduce((s, x) => s + (x.bytes || 0), 0);
      const processes = await lab.processes();
      const renderer = processes?.filter((x) => x.type === 'renderer') || [];
      return {
        label, t: Date.now(),
        engine: {
          taskMs: Math.round(m.TaskDuration * 1000), scriptMs: Math.round(m.ScriptDuration * 1000), layoutMs: Math.round(m.LayoutDuration * 1000),
          styleMs: Math.round(m.RecalcStyleDuration * 1000), layouts: m.LayoutCount, styleRecalcs: m.RecalcStyleCount,
          heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(1), heapTotalMB: +(m.JSHeapTotalSize / 1048576).toFixed(1),
          nodes: dom.nodes, listeners: dom.jsEventListeners, documents: dom.documents,
        },
        net: { images: net, imageRequests: Object.values(net).reduce((s, x) => s + x.n, 0), imageMB: +(Object.values(net).reduce((s, x) => s + x.bytes, 0) / 1048576).toFixed(2), otherKB: Math.round(otherBytes / 1024) },
        dom: await lab.images(),
        proc: processes ? { rendererCpuSec: +renderer.reduce((s, x) => s + x.cpuSec, 0).toFixed(2), rendererPrivateMB: renderer.reduce((s, x) => s + (x.privateMB || 0), 0), gpuCpuSec: +(processes.find((x) => /gpu/i.test(x.type))?.cpuSec || 0), browserCpuSec: +(processes.find((x) => x.type === 'browser')?.cpuSec || 0) } : null,
        page: await pg.eval(`({ long: (window.__lab?.long || []).length, longMs: (window.__lab?.long || []).reduce((s, x) => s + x[1], 0), inp: Math.max(0, ...(window.__lab?.evt || []).map((e) => e[2])) , cls: +(window.__perf?.cls || 0).toFixed(4) })`),
      };
    },

    /** Perfilador por trazas de Chrome: desglose de tiempo por tipo de evento e hilo durante una ventana (sobrecarga apreciable: úsalo para diagnosticar, no para medir fps). */
    async traceStart() {
      lab._events = [];
      lab._traceDone = new Promise((res) => { lab._traceResolve = res; });
      if (!lab._traceHooked) {   // los escuchas del arnés no se pueden quitar: se instalan UNA sola vez
        lab._traceHooked = true;
        pg.cdp.on('Tracing.dataCollected', (p) => { if (lab._events) lab._events.push(...p.value); });
        pg.cdp.on('Tracing.tracingComplete', () => lab._traceResolve?.());
      }
      await pg.cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,v8.execute,blink', transferMode: 'ReportEvents' });
    },
    async traceStop({ top = 18 } = {}) {
      await pg.cdp.send('Tracing.end');
      await Promise.race([lab._traceDone, sleep(60000)]);
      const ev = lab._events || []; lab._events = null;
      const threads = new Map();
      for (const e of ev) if (e.ph === 'M' && e.name === 'thread_name') threads.set(`${e.pid}:${e.tid}`, e.args.name);
      const rows = new Map();
      const bump = (thread, name, dur, data) => {
        const k = `${thread}|${name}`; const r = rows.get(k) || { thread, name, ms: 0, n: 0, max: 0, objs: 0 };
        r.ms += dur / 1000; r.n += 1; r.max = Math.max(r.max, dur / 1000);
        if (data?.dirtyObjects !== undefined) r.objs += data.dirtyObjects;
        rows.set(k, r);
      };
      for (const e of ev) {
        if (e.ph !== 'X' || !e.dur) continue;
        const t = threads.get(`${e.pid}:${e.tid}`) || 'otro';
        const keep = /^(Layout|UpdateLayoutTree|UpdateLayer|UpdateLayerTree|PrePaint|Paint|Layerize|Commit|CompositeLayers|FireAnimationFrame|FunctionCall|EvaluateScript|TimerFire|IntersectionObserverController::computeIntersections|HitTest|ImageDecodeTask|Decode Image|Decode LazyPixelRef|Draw LazyPixelRef|RasterTask|GPUTask|ParseHTML|MajorGC|MinorGC|V8\.GC.*|RunTask|ResourceFinish|XHRLoad)$/;
        if (keep.test(e.name)) bump(t, e.name, e.dur, e.args?.beginData || e.args?.data);
      }
      const list = [...rows.values()].map((r) => ({ ...r, ms: +r.ms.toFixed(1), max: +r.max.toFixed(1) }));
      const main = list.filter((r) => /CrRendererMain/.test(r.thread)).sort((a, b) => b.ms - a.ms).slice(0, top);
      const workers = list.filter((r) => /Compositor|Raster|ThreadPool|Tile/i.test(r.thread) && /Decode|Raster|Image/.test(r.name)).sort((a, b) => b.ms - a.ms).slice(0, 8);
      const gpu = list.filter((r) => /Gpu|GPU/.test(r.thread)).sort((a, b) => b.ms - a.ms).slice(0, 5);
      // Atribución de JavaScript: funciones llamadas (nombre@archivo:línea) en el hilo principal.
      const fns = new Map();
      for (const e of ev) {
        if (e.ph !== 'X' || !e.dur || e.name !== 'FunctionCall') continue;
        if (!/CrRendererMain/.test(threads.get(`${e.pid}:${e.tid}`) || '')) continue;
        const d = e.args?.data || {};
        const k = `${d.functionName || '(anónima)'}@${String(d.url || '').split('/').slice(-2).join('/')}:${d.lineNumber ?? '?'}`;
        const r = fns.get(k) || { fn: k, ms: 0, n: 0 }; r.ms += e.dur / 1000; r.n += 1; fns.set(k, r);
      }
      const functions = [...fns.values()].map((r) => ({ ...r, ms: +r.ms.toFixed(1) })).sort((a, b) => b.ms - a.ms).slice(0, 10);
      // Animaciones que Chrome NO pudo mover al compositor (corren en el hilo principal): motivo decodificado.
      const REASONS = ['aceleradas desactivadas', 'suprimida por devtools', 'animación/efecto inválido', 'temporización no soportada', 'composite distinto de replace', 'objetivo con compositado inválido',
        'objetivo con animaciones incompatibles', 'objetivo con CSS offset', 'afecta a propiedades no CSS', 'transform no acelerable en el objetivo', 'transform depende del tamaño de la caja', 'filter puede mover píxeles',
        'propiedad CSS no soportada', 'varias animaciones de transform en el mismo objetivo', 'tipos de valor mezclados en keyframes', 'línea de tiempo inválida', 'sin cambio visible', 'afecta a una propiedad con !important'];
      const anim = new Map();
      for (const e of ev) {
        if (e.name !== 'Animation') continue;
        const d = e.args?.data; if (!d || !d.compositeFailed) continue;
        const why = REASONS.filter((_, i) => d.compositeFailed & (1 << i)).join(' + ') || `bits ${d.compositeFailed}`;
        const k = `${d.name || '(sin nombre)'} → ${why}${d.unsupportedProperties ? ' [' + d.unsupportedProperties.join(',') + ']' : ''}`;
        anim.set(k, (anim.get(k) || new Set()).add(`${d.nodeId}`));
        lab._failNodes = lab._failNodes || new Map(); lab._failNodes.set(k, [...(lab._failNodes.get(k) || []), d.nodeId]);
      }
      const compositeFailed = [];
      for (const [k, set] of [...anim.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, 14)) {
        let who = '';
        try { await pg.cdp.send('DOM.enable'); const id = (lab._failNodes?.get(k) || [])[0]; if (id) { const n = (await pg.cdp.send('DOM.describeNode', { backendNodeId: id })).node; const at = n.attributes || []; const cls = at[at.indexOf('class') + 1] || ''; who = `<${String(n.nodeName).toLowerCase()} class="${String(cls).slice(0, 70)}">`; } } catch { /* nodo ya desaparecido */ }
        compositeFailed.push({ what: k, elements: set.size, who });
      }
      lab._failNodes = null;
      return { events: ev.length, main, workers, gpu, functions, compositeFailed };
    },
    async system() { return sampleSystem(); },
    async close() { try { await pg.close(); await imgServer.close(); } finally { release(); } },
  };
  return lab;
}

/** Diferencia de dos instantáneas (cuánto trabajo costó lo que ocurrió entre ambas). */
export function delta(a, b) {
  const e = (k) => +(b.engine[k] - a.engine[k]).toFixed(1);
  return {
    taskMs: e('taskMs'), scriptMs: e('scriptMs'), layoutMs: e('layoutMs'), styleMs: e('styleMs'), layouts: e('layouts'), styleRecalcs: e('styleRecalcs'),
    heapMB: e('heapMB'), nodes: e('nodes'), listeners: e('listeners'),
    imageMB: +(b.net.imageMB - a.net.imageMB).toFixed(2), imageRequests: b.net.imageRequests - a.net.imageRequests,
    rendererCpuSec: a.proc && b.proc ? +(b.proc.rendererCpuSec - a.proc.rendererCpuSec).toFixed(2) : null,
    gpuCpuSec: a.proc && b.proc ? +(b.proc.gpuCpuSec - a.proc.gpuCpuSec).toFixed(2) : null,
  };
}

export function saveResult(name, data) {
  const dir = path.join(OUT, 'results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}
export { quant };
