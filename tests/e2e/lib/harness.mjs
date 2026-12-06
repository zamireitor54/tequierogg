// Arnés de pruebas de navegador para ZAMGE 2.0 — LOCAL, AISLADO y sin dependencias (Node ≥ 20 + Chrome instalado).
//
//  · Sirve SOLO lo publicable del repositorio (server/public-files.js), igual que producción (NO ejecuta server.js: su cron enviaría
//    notificaciones push reales). Las páginas de laboratorio de una prueba se escriben en su carpeta de salida y se piden en /__lab/….
//  · Capturas: page.shot() solo escribe si ZAMGE_SHOTS=1 (o { force: true }); todas las salidas van a .artifacts/ (tools/lib/artifacts.mjs).
//  · Controla Chrome por CDP (WebSocket nativo de Node). Playwright no es necesario.
//  · Intercepta TODA petición que no sea del servidor local: Supabase y el backend de Vercel se SIMULAN con datos de prueba,
//    las librerías CDN fijadas se sirven desde una copia local o se dejan pasar solo como GET público; el resto se bloquea y se
//    registra. Ninguna prueba toca datos reales, Storage, suscripciones push ni credenciales.
//  · Supabase se simula CON ESTADO (ver mock-supabase.mjs): base de datos en memoria (`photos`, `profiles`), Storage, sesión,
//    fallos inyectables y registro de peticiones. Se expone en el objeto devuelto por launch(): page.db, page.requests,
//    page.failures, page.rls, page.mock…
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createMockSupabase, makePhotos, makeNotes, makeProfiles, makeImage, simPath, simPublicUrl, simDims, SESSION_KEY, DEFAULT_PASSWORD, SUPA_URL } from './mock-supabase.mjs';
import { outDir, runDir } from '../../../tools/lib/artifacts.mjs';

const { MIME, resolvePublic, toRelative } = createRequire(import.meta.url)('../../../server/public-files.js');

// Leaflet (unpkg, versión fijada): se baja UNA vez por proceso con Node y después se sirve de memoria. Así una pausa de la CDN no tumba una
// prueba por tiempo de espera (con la caché del navegador desactivada cada página lo pedía de nuevo); el SRI de la página comprueba que son
// los mismos bytes. Si Node no consigue bajarlo, la petición pasa tal cual al navegador (comportamiento anterior).
const CDN_COPIES = new Map();
async function cdnCopy(href) {
  if (!CDN_COPIES.has(href)) {
    CDN_COPIES.set(href, (async () => {
      try {
        const r = await fetch(href, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) return null;
        return { status: r.status, type: r.headers.get('content-type') || 'application/octet-stream', body: Buffer.from(await r.arrayBuffer()) };
      } catch { return null; }
    })());
  }
  const copy = await CDN_COPIES.get(href);
  if (!copy) CDN_COPIES.delete(href); // un fallo no se recuerda: la siguiente petición lo intenta otra vez
  return copy;
}

// Para quien escriba pruebas: generadores de datos e imágenes simuladas y carpetas de salida.
export { makePhotos, makeNotes, makeProfiles, makeImage, simPath, simPublicUrl, simDims, SESSION_KEY, DEFAULT_PASSWORD, SUPA_URL, outDir, runDir };

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '..', '..', '..');
export const SHOTS = process.env.ZAMGE_SHOTS === '1';

export const TEST_ENV = "export const ENV = Object.freeze({ name: 'pruebas', readOnly: false, push: true, supabaseUrl: null, pushApiBase: null });\n";

const TEXTUAL = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg']);

/** Ruta de URL → archivo a servir, o null. `snapshot`: copia completa de otra revisión (laboratorio), sin las zonas privadas. */
function resolveRequest(urlPath, snapshot) {
  if (urlPath.startsWith('/__lab/')) {
    const rel = toRelative(urlPath.slice('/__lab/'.length));
    return rel ? path.join(runDir(), ...rel.split('/')) : null;
  }
  if (!snapshot) return resolvePublic(REPO, urlPath)?.file || null;
  const rel = toRelative(urlPath);
  if (!rel || /^(data|content-drafts|private|node_modules|docs)(\/|$)/.test(rel)) return null;
  return path.join(snapshot, ...rel.split('/'));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* Teselas de OpenStreetMap simuladas: 256×256 con aspecto de mapa (fondo beige, parque, agua, calles blancas) para poder juzgar el marcador y
 * los controles sobre algo parecido a lo real (un PNG de 1 px escalado da un bloque plano de color que engaña al ojo). Determinista por tesela. */
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const tileCache = new Map();
function tilePng(pathname) {
  const m = /\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(pathname || '');
  const v = m ? (Number(m[1]) + Number(m[2]) * 7 + Number(m[3]) * 13) % 6 : 0;
  if (tileCache.has(v)) return tileCache.get(v);
  const W = 256;
  const raw = Buffer.alloc((W * 3 + 1) * W);
  const roadY = 110 + v * 9; const roadX = (40 + v * 37) % 200;
  for (let y = 0; y < W; y++) {
    const row = y * (W * 3 + 1);
    for (let x = 0; x < W; x++) {
      let c = [242, 239, 233]; // fondo de OSM
      if (x > 20 + v * 8 && x < 120 + v * 8 && y > 14 && y < 84) c = [205, 235, 176]; // parque
      if (v % 3 === 0 && ((x - 190) ** 2) / 3600 + ((y - 190) ** 2) / 1600 < 1) c = [170, 211, 223]; // agua
      const nearH = Math.abs(y - (roadY + 6)); const nearV = Math.abs(x - (roadX + 4));
      if (nearH <= 8 || nearV <= 6) c = [221, 214, 200]; // borde de calle
      if (nearH <= 6 || nearV <= 4) c = [255, 255, 255]; // calle
      const o = row + 1 + x * 3; raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2];
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(W, 4); ihdr[8] = 8; ihdr[9] = 2; // 8 bits, RGB
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
  tileCache.set(v, png);
  return png;
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('No se encontró Chrome. Define CHROME_PATH.');
  return found;
}

/* ── CDP mínimo ────────────────────────────────────────────────────────────────────────────── */
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = new Map();
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id && this.pending.has(d.id)) {
        const { res, rej } = this.pending.get(d.id);
        this.pending.delete(d.id);
        if (d.error) rej(new Error(`${d.error.message} ${d.error.data || ''}`)); else res(d.result);
      } else if (d.method) (this.listeners.get(d.method) || []).forEach((f) => f(d.params));
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  on(method, fn) { if (!this.listeners.has(method)) this.listeners.set(method, []); this.listeners.get(method).push(fn); }
}

/* ── Lanzador ──────────────────────────────────────────────────────────────────────────────── */
/**
 * @param {object} [opts]
 * @param {string} [opts.root]   Copia de otra revisión a servir (laboratorio de rendimiento). Sin él: lo publicable del repositorio.
 * @param {boolean} [opts.gzip]  Comprime los textos como lo haría el alojamiento real (para medir transferencia).
 * @param {'ok'|'fail'|'cover-default'} [opts.thumbs] Si las miniaturas de Supabase "existen" (para probar el plan B). 'cover-default' = servidor
 *        pesimista: sin `resize=contain` devuelve un recorte cuadrado (solo `contain` conserva la proporción real).
 * @param {{min?:number,max?:number,slots?:number,bps?:number}} [opts.imageDelay] Latencia por imagen (ms, con jitter determinista por URL), nº de
 *        descargas simultáneas y ancho de banda; las sondas con `Range` no esperan turno.
 * @param {number} [opts.bigOriginals] Rellena los originales (bytes tras el EOI) para simular fotos de varios MB.
 * @param {boolean} [opts.noRange] El almacén ignora `Range` (responde 200 con el archivo completo).
 * Con `makePhotos(n, { real: true })` las fotos históricas se sirven con los JPEG reales del repositorio (`img/img N.jpg`).
 * @param {object[]} [opts.photos] Filas iniciales de `photos` (se copian; ver makePhotos). Por defecto, el conjunto clásico de 54.
 * @param {object[]} [opts.profiles] Filas iniciales de `profiles`.
 * @param {boolean} [opts.signedOutReads] Si la lectura anónima de fotos responde (false → 401, estado vacío).
 * @param {boolean|{email?:string,id?:string,displayName?:string}} [opts.authed] Sesión válida precargada en localStorage (supabase-js 2.100.1).
 * @param {object[]} [opts.accounts] Cuentas que pueden iniciar sesión con contraseña (por defecto prueba@example.com / zamge-prueba).
 * @param {string[]} [opts.photosColumns] Columnas que admite `photos` (esquema antiguo → «column … schema cache»).
 * @param {boolean} [opts.uniquePath] `photos.path` único (409 / 23505 al duplicar).
 * @param {object[]} [opts.failures] Fallos inyectables: [{ match: RegExp|string|fn, method?, status?: 500, times?: Infinity, abort?, body?, delay? }].
 * @param {number|object} [opts.latency] Latencia simulada de Supabase en ms (o { rest, storage, auth, images }).
 * @param {'ok'|'fail'|'slow'|{mode?:string, delay?:number}} [opts.tiles] Teselas de OpenStreetMap simuladas: 'ok' (PNG de 256×256 con aspecto de mapa, al instante; por omisión), 'fail' (404) o con
 *        `delay` en ms. Se cambia en caliente con page.sim.tiles / page.sim.tileDelay. Cada petición queda en page.tiles() (ver page.clearTiles()).
 * @param {'ok'|'fail'} [opts.leaflet] 'fail' bloquea la descarga de Leaflet (unpkg) para probar la degradación del mapa; page.sim.leaflet lo cambia en caliente.
 */
export async function launch(opts = {}) {
  const snapshot = opts.root && path.resolve(opts.root) !== REPO ? path.resolve(opts.root) : null;
  const mock = createMockSupabase(opts);
  const supaUmdPath = path.join(REPO, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js');
  const supaUmd = fs.existsSync(supaUmdPath) ? fs.readFileSync(supaUmdPath) : null;
  const external = [];
  // Simulación de mapa (compatible hacia atrás: por omisión las teselas responden al instante y Leaflet pasa por la CDN).
  const tileOpt = typeof opts.tiles === 'object' && opts.tiles ? opts.tiles : { mode: opts.tiles };
  const sim = { tiles: tileOpt.mode || 'ok', tileDelay: Number(tileOpt.delay) || 0, leaflet: opts.leaflet || 'ok' };
  const tileLog = [];
  // Orígenes LOCALES adicionales que pueden pasar sin simular (laboratorio de rendimiento: servidor de imágenes en 127.0.0.1).
  const passthrough = new Set((opts.passthrough || []).filter((o) => /^http:\/\/127\.0\.0\.1:\d+$/.test(o)));
  // Borradores del segundo capítulo (content-drafts/, NO versionados): las pruebas NUNCA leen los reales (responden 204 «no hay») para ser
  // reproducibles en cualquier equipo. Una prueba que necesite el segundo capítulo pasa `fixtures` (ruta → objeto o texto) o llama a setFixtures().
  const fixtures = new Map(Object.entries(opts.fixtures || {}));
  const pushCalls = [];

  const server = http.createServer((req, res) => {
    // Entorno de pruebas: la aplicación se comporta como publicada (escribe y usa avisos), y TODO lo externo está simulado más abajo.
    if (req.url.split('?')[0] === '/app/env.js') { res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' }); return res.end(TEST_ENV); }
    const file = resolveRequest(req.url.split('?')[0], snapshot);
    if (!file) { res.writeHead(404); return res.end('no disponible'); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('no encontrado'); }
      const ext = path.extname(file).toLowerCase();
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' };
      if (opts.gzip && TEXTUAL.has(ext)) { buf = zlib.gzipSync(buf, { level: 6 }); headers['Content-Encoding'] = 'gzip'; }
      res.writeHead(200, headers); res.end(buf);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const cdpPort = 9400 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-e2e-'));
  const chrome = spawn(findChrome(), [
    `--remote-debugging-port=${cdpPort}`, '--headless=new', '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${profile}`, '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb',
    // Opcional (equipo con poca memoria): LAB_CHROME_FLAGS="--renderer-process-limit=1 --disable-extensions" …
    ...String(process.env.LAB_CHROME_FLAGS || '').split(/\s+/).filter(Boolean),
    'about:blank',
  ], { stdio: 'ignore' });

  async function connectTab() {
    for (let i = 0; i < 80; i++) {
      try {
        const tabs = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
        const tab = tabs.find((t) => t.type === 'page');
        if (tab) {
          const ws = new WebSocket(tab.webSocketDebuggerUrl);
          await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
          return new CDP(ws);
        }
      } catch { /* reintentar */ }
      await sleep(250);
    }
    throw new Error('No se pudo conectar con Chrome (CDP).');
  }

  const cdp = await connectTab();
  await Promise.all(['Page', 'Network', 'Runtime', 'Log', 'Performance'].map((d) => cdp.send(`${d}.enable`)));
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

  const cors = [
    { name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: '*' },
    { name: 'Access-Control-Allow-Methods', value: '*' }, { name: 'Access-Control-Expose-Headers', value: '*' },
  ];
  const fulfill = (id, body, type, code = 200, extra = {}) => cdp.send('Fetch.fulfillRequest', {
    requestId: id, responseCode: code,
    responseHeaders: [{ name: 'Content-Type', value: type }, ...Object.entries(extra || {}).map(([name, value]) => ({ name, value: String(value) })), ...cors],
    body: Buffer.from(body).toString('base64'),
  });
  /** Cuerpo de la petición como bytes (JSON, multipart con archivos…). */
  async function postBytes(request, networkId) {
    if (request.postDataEntries?.length) return Buffer.concat(request.postDataEntries.map((e) => Buffer.from(e.bytes || '', 'base64')));
    if (request.postData) return Buffer.from(request.postData, 'utf8');
    if (request.hasPostData && networkId) {
      try { const r = await cdp.send('Network.getRequestPostData', { requestId: networkId }); return r.base64Encoded ? Buffer.from(r.postData, 'base64') : Buffer.from(r.postData, 'utf8'); } catch { /* sin datos */ }
    }
    return null;
  }

  // Intercepta todo. Lo local pasa; lo externo se simula o se bloquea (y se registra).
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  cdp.on('Fetch.requestPaused', async (p) => {
    const id = p.requestId;
    const u = new URL(p.request.url);
    const method = p.request.method;
    try {
      if (u.origin === origin && u.pathname.startsWith('/content-drafts/')) {
        const fx = fixtures.get(decodeURIComponent(u.pathname.slice(1)));
        return fx === undefined ? await fulfill(id, '', 'application/json', 204) : await fulfill(id, typeof fx === 'string' ? fx : JSON.stringify(fx), 'application/json');
      }
      if (u.origin === origin || u.protocol === 'data:' || u.protocol === 'blob:' || passthrough.has(u.origin)) return await cdp.send('Fetch.continueRequest', { requestId: id });
      const note = (action) => external.push({ method, host: u.host, path: u.pathname.slice(0, 80), action });
      if (method === 'OPTIONS') {
        note('preflight');
        // «Authorization» no la cubre el comodín `*` de CORS: se devuelve de forma explícita lo que pide el navegador.
        const wanted = p.request.headers['Access-Control-Request-Headers'] || p.request.headers['access-control-request-headers'] || '';
        const hdrs = cors.filter((c) => c.name !== 'Access-Control-Allow-Headers').concat([{ name: 'Access-Control-Allow-Headers', value: wanted ? `${wanted}, *` : '*' }, { name: 'Access-Control-Max-Age', value: '600' }]);
        return await cdp.send('Fetch.fulfillRequest', { requestId: id, responseCode: 204, responseHeaders: hdrs });
      }

      // Supabase del proyecto: TODO simulado con estado (mock-supabase.mjs). No sale ninguna petición real.
      if (u.hostname.endsWith('supabase.co')) {
        const raw = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? await postBytes(p.request, p.networkId) : null;
        const hd = p.request.headers;
        const r = await mock.handle({ method, url: u, headers: hd, raw, contentLength: Number(hd['Content-Length'] || hd['content-length']) || undefined });
        for (const k of r.kinds) note(k);
        if (r.abort) return await cdp.send('Fetch.failRequest', { requestId: id, errorReason: 'InternetDisconnected' });
        return await fulfill(id, r.body ?? '', r.type || 'application/json', r.status ?? 200, r.headers);
      }
      // Backend de notificaciones (Vercel): simulado. Por omisión «no disponible»; con launch({ push: 'ok' }) responde como el real
      // (clave pública ficticia y ajustes vacíos) sin guardar ni enviar nada. Los cuerpos quedan en page.pushCalls.
      if (u.hostname.endsWith('vercel.app')) {
        note('mock-vercel');
        // Rutas del servidor que una prueba simula por su cuenta (p. ej. /api/detalles del rincón): opts.api({ method, path, search, authorization, body }).
        if (typeof opts.api === 'function') {
          const raw = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? await postBytes(p.request, p.networkId) : null;
          let body = null;
          try { body = raw && raw.length ? JSON.parse(raw.toString('utf8')) : null; } catch { body = null; }
          const authorization = String(p.request.headers.Authorization || p.request.headers.authorization || '');
          const r = await opts.api({ method, path: u.pathname, search: u.search, authorization, body });
          if (r) { pushCalls.push({ method, path: u.pathname, authorization, body }); return await fulfill(id, JSON.stringify(r.body ?? {}), 'application/json', r.status ?? 200); }
        }
        if (opts.push !== 'ok') return await fulfill(id, '{}', 'application/json', 503);
        const bearer = String(p.request.headers.Authorization || p.request.headers.authorization || '');
        pushCalls.push({ method, path: u.pathname, authorization: bearer });
        if (u.pathname === '/api/push/public-key') return await fulfill(id, JSON.stringify({ publicKey: 'BNullPublicKeyForTestsOnly0000000000000000000000000000000000000000000000000000000000000' }), 'application/json');
        if (!bearer.startsWith('Bearer ')) return await fulfill(id, JSON.stringify({ error: 'Necesitas iniciar sesión.', code: 'sin_sesion' }), 'application/json', 401);
        return await fulfill(id, JSON.stringify({ ok: true, settings: { is_active: true, preferred_hour: 6, preferred_minute: 0 } }), 'application/json');
      }
      // Teselas del mapa y geocodificación: simuladas.
      if (u.hostname.endsWith('tile.openstreetmap.org')) {
        note('mock-tile');
        tileLog.push({ t: Date.now(), path: u.pathname, mode: sim.tiles });
        if (sim.tileDelay) await sleep(sim.tileDelay);
        if (sim.tiles === 'fail') return await fulfill(id, 'no encontrado', 'text/plain', 404);
        return await fulfill(id, tilePng(u.pathname), 'image/png');
      }
      if (u.hostname.includes('nominatim')) { note('mock-geocode'); return await fulfill(id, '[]', 'application/json'); }
      // supabase-js fijado: copia local (el SRI de la página verifica que es el mismo archivo).
      if (u.hostname === 'cdn.jsdelivr.net' && u.pathname.includes('supabase-js') && supaUmd) { note('local-copy'); return await fulfill(id, supaUmd, 'text/javascript'); }
      // Únicas librerías públicas que se dejan pasar (GET estático, sin datos del proyecto).
      if (sim.leaflet === 'fail' && u.hostname === 'unpkg.com' && u.pathname.startsWith('/leaflet@')) { note('leaflet-blocked'); return await cdp.send('Fetch.failRequest', { requestId: id, errorReason: 'InternetDisconnected' }); }
      const allowed = (u.hostname === 'unpkg.com' && u.pathname.startsWith('/leaflet@1.9.4/')) ||
        (u.hostname === 'cdn.jsdelivr.net' && u.pathname.includes('heic2any'));
      if (method === 'GET' && allowed) {
        note('passthrough-cdn');
        if (u.hostname === 'unpkg.com') { // Leaflet: copia en memoria (ver cdnCopy); si no hay copia, pasa al navegador
          const copy = await cdnCopy(u.href);
          if (copy) return await fulfill(id, copy.body, copy.type, copy.status);
        }
        return await cdp.send('Fetch.continueRequest', { requestId: id });
      }
      note('BLOCKED');
      return await cdp.send('Fetch.failRequest', { requestId: id, errorReason: 'BlockedByClient' });
    } catch { try { await cdp.send('Fetch.failRequest', { requestId: id, errorReason: 'Failed' }); } catch { /* cerrado */ } }
  });

  // Registro de red real (solo lo que no se bloqueó) y de consola.
  const reqs = new Map();
  const finished = [];
  cdp.on('Network.requestWillBeSent', (p) => reqs.set(p.requestId, { url: p.request.url, type: p.type, t: p.timestamp }));
  cdp.on('Network.responseReceived', (p) => { const r = reqs.get(p.requestId); if (r) { r.status = p.response.status; r.mime = p.response.mimeType; } });
  cdp.on('Network.loadingFinished', (p) => { const r = reqs.get(p.requestId); if (r) finished.push({ ...r, bytes: p.encodedDataLength }); });
  const consoleLog = [];
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (['error', 'warning', 'assert'].includes(p.type)) {
      consoleLog.push({ kind: p.type, text: p.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300) });
    }
  });
  cdp.on('Runtime.exceptionThrown', (p) => consoleLog.push({ kind: 'exception', text: (p.exceptionDetails.exception?.description || p.exceptionDetails.text || '').slice(0, 400) }));
  // La carta con voz está activa: con sesión, Inicio pide su guion privado, que este entorno simulado no tiene (nunca va al repositorio).
  // Ese 404 concreto es esperado: se anota aparte (`expectedErrors`) y no cuenta como error de la página. Cualquier otro sí.
  const PRIVATE_GUION = /\/storage\/v1\/object\/voz\/bienvenida\/guion\.json$/;
  const expectedErrors = [];
  cdp.on('Log.entryAdded', (p) => {
    if (p.entry.level !== 'error') return;
    const entry = { kind: 'log-error', text: `${p.entry.text} ${p.entry.url || ''}`.slice(0, 300) };
    (PRIVATE_GUION.test(p.entry.url || '') ? expectedErrors : consoleLog).push(entry);
  });

  let scriptId = null;
  let prepareCount = 0;
  /** Siembra la sesión de supabase-js en localStorage una vez por prepare() y con el reloj del navegador (que prepare({ now }) puede adelantar). */
  const sessionSeedSource = (template, key, id) => `
          try {
            if (sessionStorage.getItem('zg-mock-seed') !== ${JSON.stringify(id)}) {
              const s = ${JSON.stringify(template)};
              s.expires_at = Math.floor(Date.now() / 1000) + s.expires_in;
              localStorage.setItem(${JSON.stringify(key)}, JSON.stringify(s));
              sessionStorage.setItem('zg-mock-seed', ${JSON.stringify(id)});
            }
          } catch (e) {}`;
  const page = {
    cdp, cdpPort, origin, external, consoleLog, expectedErrors, finished, pushCalls,
    /** Supabase simulado: BD en memoria (db.photos, db.profiles, db.storage), registro de peticiones, fallos, políticas. */
    mock,
    db: mock.db,
    requests: mock.requests,
    failures: mock.failures,
    rls: mock.rls,
    /** Simulación del mapa en caliente: sim.tiles = 'ok'|'fail', sim.tileDelay = ms, sim.leaflet = 'ok'|'fail'. */
    sim,
    /** Peticiones de teselas OSM vistas por el arnés desde el último clearTiles() (NO se vacían al navegar). */
    tiles: () => tileLog.slice(),
    clearTiles: () => { tileLog.length = 0; },
    /** Descargas de Leaflet (unpkg) vistas desde la última navegación. */
    leafletRequests: () => external.filter((e) => e.host === 'unpkg.com'),
    /** Peticiones registradas filtradas: find({ method, path: RegExp|string, status }). NO se vacía al navegar: usa clearRequests(). */
    find: (f) => mock.find(f),
    /** Escrituras a datos (POST/PATCH/PUT/DELETE, sin auth) registradas. */
    writes: () => mock.writes(),
    clearRequests: () => mock.clearRequests(),
    /** Inyecta un fallo: failNext(/regex/, { status: 500, times: 1 }) o failNext('texto', { abort: true }). */
    failNext: (match, o) => mock.failNext(match, o),
    clearFailures: () => mock.clearFailures(),
    /** Sirve (o quita, con null) archivos de content-drafts/ para la siguiente carga: setFixtures({ 'content-drafts/segundo-capitulo/diarios.json': {...} }). */
    setFixtures(map = {}) { fixtures.clear(); for (const [k, v] of Object.entries(map || {})) fixtures.set(k, v); },
    /** Simula (o quita) la falta total de red hacia Supabase. */
    setOffline(v = true) { mock.offline = !!v; },
    /** Añade recuerdos a la BD simulada y registra sus imágenes. */
    addPhotos: (list) => mock.addPhotos(list),
    /** Escribe una sesión válida en localStorage de la página actual (con la página ya cargada en `origin`). */
    async seedSession() {
      const t = mock.sessionTemplate() || mock.mintSession(mock.seedUser || { id: 'u1', email: 'prueba@example.com', displayName: 'Prueba' });
      await this.eval(`(() => { const s = ${JSON.stringify(t)}; s.expires_at = Math.floor(Date.now() / 1000) + s.expires_in; localStorage.setItem(${JSON.stringify(SESSION_KEY)}, JSON.stringify(s)); })()`);
    },
    async clearSession() { await this.eval(`localStorage.removeItem(${JSON.stringify(SESSION_KEY)})`); },

    /** Ajusta el tamaño de pantalla. mobile=true emula táctil y viewport móvil. */
    async viewport(width, height, { dpr = 1, mobile = false } = {}) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
      this.size = { width, height };
    },
    /** Limita CPU y red (como un móvil de gama media). net: { lat (ms), down (bytes/s), up (bytes/s) } o null. */
    async throttle({ cpu = 1, net = null } = {}) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
      await cdp.send('Network.emulateNetworkConditions', net
        ? { offline: false, latency: net.lat, downloadThroughput: net.down, uploadThroughput: net.up }
        : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    },
    /** Opciones previas a la navegación: hora simulada, preferencia de movimiento, almacenamiento inicial, sesión y `script` (JS que corre en cada documento nuevo antes que la página: p. ej. contadores de eventos). */
    async prepare({ now = null, reducedMotion = false, storage = {}, session = {}, authed, script = '' } = {}) {
      if (scriptId) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptId });
      const offset = now ? new Date(now).getTime() - Date.now() : 0;
      // authed: undefined → lo que dijo launch({ authed }); false → sin sesión; true/objeto → sesión precargada (una vez por prepare()).
      const wantSession = authed === undefined ? !!mock.seedUser : !!authed;
      const n = ++prepareCount;
      let seedSrc = '';
      if (wantSession) {
        const base = { id: 'u1', email: 'prueba@example.com', displayName: 'Prueba' };
        const user = authed && typeof authed === 'object' ? { ...base, ...authed } : (mock.seedUser || base);
        const tpl = authed && typeof authed === 'object' ? mock.mintSession(user) : (mock.sessionTemplate() || mock.mintSession(user));
        if (!mock.accounts.some((a) => a.id === user.id)) mock.accounts.push({ ...user, password: DEFAULT_PASSWORD });
        seedSrc = sessionSeedSource(tpl, SESSION_KEY, `prep-${n}`);
      } else if (authed === false) {
        // Pedido explícito de «sin sesión»: se limpia lo que hubiera, una sola vez por prepare().
        seedSrc = `try { if (sessionStorage.getItem('zg-mock-seed') !== 'none-${n}') { localStorage.removeItem(${JSON.stringify(SESSION_KEY)}); sessionStorage.setItem('zg-mock-seed', 'none-${n}'); } } catch (e) {}`;
      } else seedSrc = '';
      const src = `
        (() => {
          const R = Date, off = ${offset};
          if (off) { class D extends R { constructor(...a) { if (a.length === 0) super(R.now() + off); else super(...a); } static now() { return R.now() + off; } } window.Date = D; }
          try { ${Object.entries(storage).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('')} } catch (e) {}
          try { ${Object.entries(session).map(([k, v]) => `sessionStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('')} } catch (e) {}
          ${seedSrc}
          try { ${script} } catch (e) {}
          window.__perf = { lcp: 0, cls: 0, long: [], fcp: 0 };
          try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.lcp = Math.round(e.startTime); }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch (e) {}
          try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch (e) {}
          try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true }); } catch (e) {}
          try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') window.__perf.fcp = Math.round(e.startTime); }).observe({ type: 'paint', buffered: true }); } catch (e) {}
        })();`;
      scriptId = (await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: src })).identifier;
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' }] });
    },
    /** Carga LIMPIA de la página (como un enlace directo o una recarga): pasa antes por about:blank para evitar navegaciones solo de hash. */
    async goto(urlPath = '/') {
      await cdp.send('Page.navigate', { url: 'about:blank' });
      await sleep(150);
      reqs.clear(); finished.length = 0; consoleLog.length = 0; expectedErrors.length = 0; external.length = 0;
      const loaded = new Promise((r) => { const f = () => r(); cdp.on('Page.loadEventFired', f); setTimeout(r, 15000); });
      await cdp.send('Page.navigate', { url: origin + urlPath });
      await loaded;
      await sleep(400);
    },
    async reload() { const loaded = new Promise((r) => { cdp.on('Page.loadEventFired', () => r()); setTimeout(r, 15000); }); await cdp.send('Page.reload'); await loaded; await sleep(400); },
    async eval(expression) {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async waitFor(expression, timeout = 8000) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) { try { if (await this.eval(expression)) return true; } catch { /* aún no */ } await sleep(100); }
      throw new Error(`Tiempo agotado esperando: ${expression}`);
    },
    sleep,
    async click(selector) {
      const box = await this.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      if (!box) throw new Error(`No existe: ${selector}`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
      await sleep(250);
    },
    async press(key, { code = key, vk = 0, text } = {}) {
      // `text` (p. ej. '\r' para Enter) hace que el navegador genere también el «keypress»: sin él Enter no activa un botón enfocado.
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text: text ?? (key.length === 1 ? key : undefined) });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
      await sleep(80);
    },
    async scrollTo(y) { await this.eval(`window.scrollTo(0, ${y})`); await sleep(150); },
    /** Captura PNG (solo con ZAMGE_SHOTS=1 o force). full=true captura toda la altura de la página. */
    async shot(file, { full = false, force = false } = {}) {
      if (!SHOTS && !force) return false;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const params = { format: 'png' };
      if (full) {
        const { cssContentSize } = await cdp.send('Page.getLayoutMetrics');
        params.captureBeyondViewport = true;
        params.clip = { x: 0, y: 0, width: cssContentSize.width, height: Math.min(Math.ceil(cssContentSize.height), 12000), scale: 1 };
      }
      const { data } = await cdp.send('Page.captureScreenshot', params);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    },
    async metrics() { return Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value])); },
    /** Resumen de red de la última navegación (solo contenido servido o simulado; los bloqueados no cuentan). */
    network() {
      const ok = finished.filter((r) => r.status && r.status < 400);
      return { requests: ok.length, bytes: ok.reduce((s, r) => s + (r.bytes || 0), 0), list: ok };
    },
    async close() { try { cdp.ws.close(); } catch { /* ya cerrado */ } chrome.kill(); server.close(); await sleep(300); try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Windows aún lo usa */ } },
  };
  if (mock.seedUser) await page.prepare({}); // con launch({ authed }) la sesión ya está lista aunque la prueba no llame a prepare()
  return page;
}
