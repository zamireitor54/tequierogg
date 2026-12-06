#!/usr/bin/env node
/**
 * optimize-image.mjs — redimensiona, recorta y codifica imágenes SIN dependencias npm.
 *
 * Usa Chrome en modo headless controlado por CDP (WebSocket nativo de Node) y un <canvas>
 * para hacer el trabajo pesado. La imagen de entrada viaja a la página como data URL (base64)
 * y el resultado vuelve con canvas.toDataURL().
 *
 * USO
 *   node tools/optimize-image.mjs <entrada> --out <salida> [opciones]
 *
 * OPCIONES
 *   --out <ruta>            Archivo de salida (obligatorio). Se crean las carpetas que falten.
 *   --width N               Ancho de salida en px (o lado del lienzo cuadrado con --scale-content).
 *   --height N              Alto de salida en px. Con solo --width o solo --height, la otra
 *                           medida se deriva de la proporción (nunca se deforma la imagen).
 *                           Con ambas, se recorta (cover) a esa proporción.
 *   --aspect W:H            Proporción del recorte (p. ej. 16:9). Recorte tipo "cover".
 *   --focus x,y             Centro del recorte, 0..1 (defecto 0.5,0.5). Solo afecta si hay recorte.
 *   --format webp|jpeg|png  Formato. Por defecto se deduce de la extensión de --out (si no, webp).
 *   --quality 0..100        Calidad para webp/jpeg (defecto 80). 100 en webp = sin pérdida.
 *   --trim                  Recorta al bounding box del contenido "no casi blanco".
 *   --trim-threshold N      Umbral 0..255 del canal mínimo para considerar contenido (defecto 240).
 *   --pad N                 Margen en px de la imagen ORIGINAL añadido alrededor del recorte --trim
 *                           (limitado a los bordes de la imagen).
 *   --white-to-alpha        Convierte el fondo blanco/casi blanco en transparencia suave:
 *                           alpha = 1 - min(r,g,b)/255, con color des-premultiplicado, de modo
 *                           que los bordes antialiasados quedan limpios sobre blanco y sobre
 *                           cualquier otro fondo (sin halo blanco).
 *   --background "#RRGGBB"  Color de fondo del lienzo (iconos). Sin esto el lienzo es transparente
 *                           (o blanco si la salida es jpeg). Entre comillas (en bash "#" abre un
 *                           comentario) o sin el "#": --background F1EAF9.
 *   --scale-content 0..1    Modo icono: lienzo CUADRADO de lado --width (o --height) con la imagen
 *                           (ya recortada con --trim) centrada y ocupando esa fracción del lienzo.
 *   --png-colors N          Solo PNG: cuantiza a una paleta de N colores (2..256, PNG indexado con
 *                           transparencia). Pérdida visual mínima en logos/iconos planos y suele
 *                           reducir el peso a la mitad. Sin esto el PNG solo se recomprime SIN pérdida.
 *   --silhouette            Extra: silueta en blanco puro con alfa derivado del contenido
 *                           (insignia monocromática de notificaciones Android). Implica
 *                           --white-to-alpha y descarta los trazos más pálidos.
 *   --help                  Muestra esta ayuda.
 *
 * VARIABLES DE ENTORNO
 *   CHROME_PATH             Ruta al ejecutable de Chrome/Chromium (por defecto, la de Windows).
 *
 * EJEMPLOS
 *   # Foto 16:9 de 960 px con foco ligeramente arriba del centro
 *   node tools/optimize-image.mjs "img/foto.jpg" --out img/home/hero-960.webp --width 960 --aspect 16:9 --focus 0.5,0.42 --quality 78
 *   # Logo recortado, fondo transparente, 96 px de alto
 *   node tools/optimize-image.mjs "img/Logo.png" --out img/brand/mark-96.webp --height 96 --trim --pad 12 --white-to-alpha
 *   # Icono 512 con fondo blanco y contenido al 70 %
 *   node tools/optimize-image.mjs "img/Logo.png" --out img/brand/icon-512.png --width 512 --trim --pad 12 --white-to-alpha --background "#FFFFFF" --scale-content 0.7
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { deflateSync, inflateSync, constants as zc } from 'node:zlib';

/* ------------------------------------------------------------------ *
 *  Utilidades de línea de comandos
 * ------------------------------------------------------------------ */

/** Error "esperado" (de uso): se muestra el mensaje sin traza. */
class UsoError extends Error {}

/** Imprime la cabecera de este archivo como ayuda. */
async function imprimirAyuda() {
  const fuente = await readFile(new URL(import.meta.url), 'utf8');
  const cabecera = fuente.split('*/')[0].split('\n').slice(2).map((l) => l.replace(/^ \* ?/, ''));
  console.log(cabecera.join('\n').trimEnd());
}

function numero(valor, nombre, { min = -Infinity, max = Infinity, entero = false } = {}) {
  const n = Number(valor);
  if (valor === undefined || valor === '' || !Number.isFinite(n) || n < min || n > max || (entero && !Number.isInteger(n))) {
    throw new UsoError(`El valor de --${nombre} no es válido: "${valor}" (se espera ${entero ? 'un entero' : 'un número'} entre ${min} y ${max}).`);
  }
  return n;
}

function leerOpciones(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        out: { type: 'string' },
        width: { type: 'string' },
        height: { type: 'string' },
        aspect: { type: 'string' },
        focus: { type: 'string' },
        format: { type: 'string' },
        quality: { type: 'string' },
        trim: { type: 'boolean' },
        'trim-threshold': { type: 'string' },
        pad: { type: 'string' },
        'white-to-alpha': { type: 'boolean' },
        background: { type: 'string' },
        'scale-content': { type: 'string' },
        silhouette: { type: 'boolean' },
        'png-colors': { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (e) {
    throw new UsoError(`Argumentos no válidos: ${e.message}. Usa --help para ver las opciones.`);
  }
  const { values: v, positionals } = parsed;
  if (v.help) return { ayuda: true };
  if (positionals.length !== 1) throw new UsoError('Debes indicar exactamente un archivo de entrada. Usa --help para ver el uso.');
  if (!v.out) throw new UsoError('Falta --out <archivo de salida>.');

  const o = { input: positionals[0], out: v.out };
  if (v.width !== undefined) o.width = numero(v.width, 'width', { min: 1, max: 16384, entero: true });
  if (v.height !== undefined) o.height = numero(v.height, 'height', { min: 1, max: 16384, entero: true });

  if (v.aspect !== undefined) {
    const m = /^(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)$/.exec(v.aspect);
    if (!m || Number(m[1]) <= 0 || Number(m[2]) <= 0) throw new UsoError(`--aspect debe tener la forma W:H (p. ej. 16:9). Recibido: "${v.aspect}".`);
    o.aspect = Number(m[1]) / Number(m[2]);
  }

  o.focus = [0.5, 0.5];
  if (v.focus !== undefined) {
    const partes = v.focus.split(',');
    if (partes.length !== 2) throw new UsoError(`--focus debe tener la forma x,y con valores 0..1. Recibido: "${v.focus}".`);
    o.focus = partes.map((p) => numero(p.trim(), 'focus', { min: 0, max: 1 }));
  }

  const extension = path.extname(o.out).toLowerCase();
  const porExtension = { '.webp': 'webp', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png' }[extension];
  o.format = (v.format ?? porExtension ?? 'webp').toLowerCase().replace('jpg', 'jpeg');
  if (!['webp', 'jpeg', 'png'].includes(o.format)) throw new UsoError(`Formato no soportado: "${v.format}". Usa webp, jpeg o png.`);

  o.quality = v.quality !== undefined ? numero(v.quality, 'quality', { min: 0, max: 100 }) : 80;
  o.trim = Boolean(v.trim);
  o.trimThreshold = v['trim-threshold'] !== undefined ? numero(v['trim-threshold'], 'trim-threshold', { min: 1, max: 255 }) : 240;
  o.pad = v.pad !== undefined ? numero(v.pad, 'pad', { min: 0, max: 4096, entero: true }) : 0;
  o.silhouette = Boolean(v.silhouette);
  o.whiteToAlpha = Boolean(v['white-to-alpha']) || o.silhouette;

  if (v['png-colors'] !== undefined) o.pngColors = numero(v['png-colors'], 'png-colors', { min: 2, max: 256, entero: true });

  if (v.background !== undefined) {
    if (!/^#?[0-9a-f]{6}$/i.test(v.background)) throw new UsoError(`--background debe ser un color #RRGGBB. Recibido: "${v.background}".`);
    o.background = '#' + v.background.replace('#', '').toUpperCase();
  }
  if (v['scale-content'] !== undefined) {
    o.scaleContent = numero(v['scale-content'], 'scale-content', { min: 0.01, max: 1 });
    if (!o.width && !o.height) throw new UsoError('--scale-content necesita --width (o --height) para fijar el lado del lienzo cuadrado.');
    if (o.width && o.height && o.width !== o.height) throw new UsoError('Con --scale-content el lienzo es cuadrado: --width y --height deben coincidir (o indica solo uno).');
  }
  return { opts: o };
}

/* ------------------------------------------------------------------ *
 *  Chrome headless + CDP
 * ------------------------------------------------------------------ */

function rutaChrome() {
  if (process.env.CHROME_PATH) {
    if (!existsSync(process.env.CHROME_PATH)) throw new UsoError(`CHROME_PATH apunta a un archivo inexistente: ${process.env.CHROME_PATH}`);
    return process.env.CHROME_PATH;
  }
  const candidatas = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        path.join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      ]
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const encontrada = candidatas.find((c) => c && existsSync(c));
  if (!encontrada) throw new UsoError('No se encontró Chrome. Instálalo o define la variable de entorno CHROME_PATH con la ruta del ejecutable.');
  return encontrada;
}

/** Pide al sistema operativo un puerto TCP libre. */
function puertoLibre() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** Lanza Chrome y devuelve { puerto, cerrar() }. */
async function lanzarChrome() {
  const exe = rutaChrome();
  const puerto = await puertoLibre();
  const perfil = await mkdtemp(path.join(tmpdir(), 'zamge-chrome-'));
  const proc = spawn(exe, [
    '--headless=new',
    `--remote-debugging-port=${puerto}`,
    `--user-data-dir=${perfil}`,
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--hide-scrollbars',
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  let salio = false;
  let errorSpawn = null;
  proc.once('exit', () => { salio = true; });
  proc.once('error', (e) => { errorSpawn = e; salio = true; });

  const cerrar = async (cdp) => {
    try { if (cdp) await Promise.race([cdp.send('Browser.close'), dormir(1500)]); } catch { /* ya cerrado */ }
    for (let i = 0; i < 30 && !salio; i++) await dormir(100);
    if (!salio) {
      // Último recurso: matar el árbol de procesos (en Windows Chrome lanza hijos).
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
      else proc.kill('SIGKILL');
      for (let i = 0; i < 20 && !salio; i++) await dormir(100);
    }
    await rm(perfil, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  };

  // Espera a que el endpoint de depuración responda.
  const limite = Date.now() + 20000;
  let version = null;
  while (Date.now() < limite && !version) {
    if (errorSpawn) {
      await cerrar();
      throw new UsoError(`No se pudo ejecutar Chrome (${exe}): ${errorSpawn.message}`);
    }
    try {
      const r = await fetch(`http://127.0.0.1:${puerto}/json/version`);
      if (r.ok) version = await r.json();
    } catch { await dormir(150); }
  }
  if (!version) {
    await cerrar();
    throw new Error('Chrome no abrió el puerto de depuración a tiempo (20 s).');
  }
  return { puerto, wsUrl: version.webSocketDebuggerUrl, cerrar };
}

/** Cliente CDP mínimo sobre el WebSocket nativo de Node. */
class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pendientes = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
      if (msg.id && this.pendientes.has(msg.id)) {
        const { resolve, reject } = this.pendientes.get(msg.id);
        this.pendientes.delete(msg.id);
        if (msg.error) reject(new Error(`CDP ${msg.error.message}`));
        else resolve(msg.result);
      }
    });
    ws.addEventListener('close', () => {
      for (const { reject } of this.pendientes.values()) reject(new Error('Chrome cerró la conexión CDP.'));
      this.pendientes.clear();
    });
  }

  static async conectar(url) {
    if (typeof WebSocket === 'undefined') throw new Error('Este Node no incluye WebSocket nativo (se requiere Node 22+).');
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('No se pudo abrir el WebSocket de CDP.')), { once: true });
    });
    return new CDP(ws);
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pendientes.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
}

/* ------------------------------------------------------------------ *
 *  Código que se ejecuta DENTRO de la página (debe ser autocontenido)
 * ------------------------------------------------------------------ */

/* eslint-disable no-undef */
async function procesarEnPagina(p) {
  const UMBRAL_BLANCO = 252; // canal mínimo >= este valor se considera blanco puro (alfa 0)

  const nuevoCanvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  const ctxDe = (c, lectura = false) => {
    const x = c.getContext('2d', lectura ? { willReadFrequently: true } : undefined);
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    return x;
  };

  // 1) Cargar la imagen en un canvas del tamaño original.
  const img = new Image();
  img.src = p.dataUrl;
  try { await img.decode(); } catch { throw new Error('Chrome no pudo decodificar la imagen de entrada (¿formato no soportado o archivo dañado?).'); }
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const fuente = nuevoCanvas(iw, ih);
  const fctx = ctxDe(fuente, true);
  fctx.drawImage(img, 0, 0);

  const avisos = [];

  // 2) Región de trabajo: imagen completa o bounding box del contenido (+ pad).
  let rx = 0, ry = 0, rw = iw, rh = ih;
  if (p.trim) {
    const d = fctx.getImageData(0, 0, iw, ih).data;
    let minX = iw, minY = ih, maxX = -1, maxY = -1;
    for (let y = 0; y < ih; y++) {
      for (let x = 0; x < iw; x++) {
        const i = (y * iw + x) * 4;
        const a = d[i + 3] / 255;
        // Compuesto sobre blanco: canal efectivo = 255 - a * (255 - c)
        const m = Math.min(d[i], d[i + 1], d[i + 2]);
        const efectivo = 255 - a * (255 - m);
        if (efectivo < p.trimThreshold) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) throw new Error('--trim: no se encontró contenido (la imagen parece toda blanca o transparente).');
    rx = Math.max(0, minX - p.pad);
    ry = Math.max(0, minY - p.pad);
    rw = Math.min(iw, maxX + 1 + p.pad) - rx;
    rh = Math.min(ih, maxY + 1 + p.pad) - ry;
  }

  // 3) Escalado de calidad: reduce a la mitad mientras el factor sea >= 2 y termina con un paso final.
  function escalar(sx, sy, sw, sh, tw, th) {
    let cur = fuente, cx = sx, cy = sy, cw = sw, ch = sh;
    while (cw / 2 >= tw && ch / 2 >= th) {
      const nw = Math.max(tw, Math.round(cw / 2));
      const nh = Math.max(th, Math.round(ch / 2));
      const c = nuevoCanvas(nw, nh);
      ctxDe(c).drawImage(cur, cx, cy, cw, ch, 0, 0, nw, nh);
      cur = c; cx = 0; cy = 0; cw = nw; ch = nh;
    }
    const out = nuevoCanvas(tw, th);
    const octx = ctxDe(out);
    // Si hay conversión de blanco a alfa, se aplana primero sobre blanco (el alfa original no cuenta).
    if (p.whiteToAlpha) { octx.fillStyle = '#FFFFFF'; octx.fillRect(0, 0, tw, th); }
    octx.drawImage(cur, cx, cy, cw, ch, 0, 0, tw, th);
    return out;
  }

  // 4) Blanco -> alfa suave (des-premultiplicado) o silueta blanca.
  function blancoAAlfa(canvas) {
    const c = ctxDe(canvas, true);
    const id = c.getImageData(0, 0, canvas.width, canvas.height);
    const d = id.data;
    const LO = 0.22, HI = 0.32; // rampa de la silueta (descarta trazos muy pálidos)
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const m = Math.min(r, g, b);
      if (m >= UMBRAL_BLANCO) { d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0; continue; }
      const a = 1 - m / 255;
      if (p.silhouette) {
        const s = Math.min(1, Math.max(0, (a - LO) / (HI - LO)));
        d[i] = d[i + 1] = d[i + 2] = 255;
        d[i + 3] = Math.round(s * 255);
      } else {
        const k = 255 / (255 - m); // des-premultiplicar: C = (c - m) / alfa
        d[i] = Math.min(255, Math.round((r - m) * k));
        d[i + 1] = Math.min(255, Math.round((g - m) * k));
        d[i + 2] = Math.min(255, Math.round((b - m) * k));
        d[i + 3] = Math.round(a * 255);
      }
    }
    c.putImageData(id, 0, 0);
  }

  let resultado;

  if (p.scaleContent) {
    // --- Modo icono: contenido contenido (contain) dentro de un lienzo cuadrado ---
    const lado = p.width || p.height;
    const caja = lado * p.scaleContent;
    const k = Math.min(caja / rw, caja / rh);
    const cw = Math.max(1, Math.round(rw * k));
    const ch = Math.max(1, Math.round(rh * k));
    const contenido = escalar(rx, ry, rw, rh, cw, ch);
    if (p.whiteToAlpha) blancoAAlfa(contenido);
    resultado = nuevoCanvas(lado, lado);
    const rctx = ctxDe(resultado);
    if (p.background) { rctx.fillStyle = p.background; rctx.fillRect(0, 0, lado, lado); }
    else if (p.formato === 'jpeg') { rctx.fillStyle = '#FFFFFF'; rctx.fillRect(0, 0, lado, lado); }
    rctx.drawImage(contenido, Math.round((lado - cw) / 2), Math.round((lado - ch) / 2));
  } else {
    // --- Modo normal: recorte cover con foco + tamaño de salida ---
    const aspectoRegion = rw / rh;
    const aspectoObjetivo = (p.width && p.height) ? p.width / p.height : (p.aspect || aspectoRegion);
    let cx = rx, cy = ry, cw = rw, ch = rh;
    if (aspectoRegion > aspectoObjetivo + 1e-6) {
      cw = Math.min(rw, Math.round(rh * aspectoObjetivo));
      cx = Math.round(Math.min(Math.max(rx + p.focus[0] * rw - cw / 2, rx), rx + rw - cw));
    } else if (aspectoRegion < aspectoObjetivo - 1e-6) {
      ch = Math.min(rh, Math.round(rw / aspectoObjetivo));
      cy = Math.round(Math.min(Math.max(ry + p.focus[1] * rh - ch / 2, ry), ry + rh - ch));
    }
    let tw, th;
    if (p.width && p.height) { tw = p.width; th = p.height; }
    else if (p.width) { tw = p.width; th = Math.max(1, Math.round(tw / (cw / ch))); }
    else if (p.height) { th = p.height; tw = Math.max(1, Math.round(th * (cw / ch))); }
    else { tw = cw; th = ch; }
    if (tw > cw + 1 || th > ch + 1) avisos.push(`se está ampliando la imagen (recorte de ${cw}x${ch} -> ${tw}x${th}); la salida puede verse blanda.`);
    const escalada = escalar(cx, cy, cw, ch, tw, th);
    if (p.whiteToAlpha) blancoAAlfa(escalada);
    if (p.background || p.formato === 'jpeg') {
      resultado = nuevoCanvas(tw, th);
      const rctx = ctxDe(resultado);
      rctx.fillStyle = p.background || '#FFFFFF';
      rctx.fillRect(0, 0, tw, th);
      rctx.drawImage(escalada, 0, 0);
    } else {
      resultado = escalada;
    }
  }

  const mime = { webp: 'image/webp', jpeg: 'image/jpeg', png: 'image/png' }[p.formato];
  const dataUrl = resultado.toDataURL(mime, p.formato === 'png' ? undefined : p.calidad / 100);
  if (!dataUrl.startsWith('data:' + mime)) throw new Error(`Chrome no pudo codificar el formato ${p.formato} (devolvió ${dataUrl.slice(0, 20)}).`);
  return { dataUrl, width: resultado.width, height: resultado.height, origen: [iw, ih], avisos };
}
/* eslint-enable no-undef */

/* ------------------------------------------------------------------ *
 *  Optimización de PNG en Node puro (recompresión sin pérdida + paleta opcional)
 *  Chrome codifica PNG con compresión floja; aquí se re-filtra por fila y se
 *  re-comprime con zlib nivel 9. Con --png-colors N se cuantiza a PNG indexado.
 * ------------------------------------------------------------------ */

const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const TABLA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TABLA_CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunkPng(tipo, datos) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(datos.length);
  const t = Buffer.from(tipo, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, datos])));
  return Buffer.concat([len, t, datos, crc]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decodifica un PNG de 8 bits RGB/RGBA no entrelazado a RGBA plano. Devuelve null si no es compatible. */
function decodificarPng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(FIRMA_PNG)) return null;
  let pos = 8;
  let ihdr = null;
  const idat = [];
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const tipo = buf.toString('latin1', pos + 4, pos + 8);
    const datos = buf.subarray(pos + 8, pos + 8 + len);
    if (tipo === 'IHDR') ihdr = datos;
    else if (tipo === 'IDAT') idat.push(datos);
    else if (tipo === 'IEND') break;
    pos += 12 + len;
  }
  if (!ihdr) return null;
  const ancho = ihdr.readUInt32BE(0), alto = ihdr.readUInt32BE(4);
  const prof = ihdr[8], tipoColor = ihdr[9], entrelazado = ihdr[12];
  if (prof !== 8 || entrelazado !== 0 || (tipoColor !== 6 && tipoColor !== 2)) return null;
  const bpp = tipoColor === 6 ? 4 : 3;
  const stride = ancho * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const plano = Buffer.alloc(stride * alto);
  for (let y = 0; y < alto; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? plano[dst + x - bpp] : 0;
      const b = y > 0 ? plano[dst - stride + x] : 0;
      const c = x >= bpp && y > 0 ? plano[dst - stride + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) v += paeth(a, b, c);
      plano[dst + x] = v & 0xff;
    }
  }
  if (bpp === 4) return { ancho, alto, rgba: plano };
  const rgba = Buffer.alloc(ancho * alto * 4);
  for (let i = 0, j = 0; i < plano.length; i += 3, j += 4) {
    rgba[j] = plano[i]; rgba[j + 1] = plano[i + 1]; rgba[j + 2] = plano[i + 2]; rgba[j + 3] = 255;
  }
  return { ancho, alto, rgba };
}

/** Aplica el filtro PNG por fila (adaptativo por suma mínima de valores absolutos, o solo "ninguno"). */
function filtrarFilas(pix, ancho, alto, bpp, adaptativo) {
  const stride = ancho * bpp;
  const out = Buffer.alloc((stride + 1) * alto);
  const cand = [0, 1, 2, 3, 4].map(() => Buffer.alloc(stride));
  for (let y = 0; y < alto; y++) {
    const fila = y * stride;
    let mejor = 0;
    if (adaptativo) {
      let mejorPuntaje = Infinity;
      for (let f = 0; f < 5; f++) {
        let puntaje = 0;
        const c = cand[f];
        for (let x = 0; x < stride; x++) {
          const a = x >= bpp ? pix[fila + x - bpp] : 0;
          const b = y > 0 ? pix[fila - stride + x] : 0;
          const cc = x >= bpp && y > 0 ? pix[fila - stride + x - bpp] : 0;
          const p = pix[fila + x];
          let v;
          if (f === 0) v = p;
          else if (f === 1) v = p - a;
          else if (f === 2) v = p - b;
          else if (f === 3) v = p - ((a + b) >> 1);
          else v = p - paeth(a, b, cc);
          v &= 0xff;
          c[x] = v;
          puntaje += v < 128 ? v : 256 - v;
        }
        if (puntaje < mejorPuntaje) { mejorPuntaje = puntaje; mejor = f; }
      }
    } else {
      pix.copy(cand[0], 0, fila, fila + stride);
    }
    out[y * (stride + 1)] = mejor;
    cand[mejor].copy(out, y * (stride + 1) + 1);
  }
  return out;
}

/** Comprime con zlib nivel 9 probando dos estrategias y devuelve la más pequeña. */
function comprimirMejor(datos) {
  const a = deflateSync(datos, { level: 9, memLevel: 9 });
  const b = deflateSync(datos, { level: 9, memLevel: 9, strategy: zc.Z_FILTERED });
  return b.length < a.length ? b : a;
}

function ensamblarPng(ancho, alto, tipoColor, idatDatos, extras = []) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(ancho, 0);
  ihdr.writeUInt32BE(alto, 4);
  ihdr[8] = 8; ihdr[9] = tipoColor; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([FIRMA_PNG, chunkPng('IHDR', ihdr), ...extras, chunkPng('IDAT', idatDatos), chunkPng('IEND', Buffer.alloc(0))]);
}

/** Cuantización por corte mediano (RGBA) sobre el histograma de colores únicos. */
function cuantizar(rgba, n) {
  const claveDe = (i) => (rgba[i + 3] === 0 ? 0 : ((rgba[i] << 24) | (rgba[i + 1] << 16) | (rgba[i + 2] << 8) | rgba[i + 3]) >>> 0);
  const hist = new Map();
  for (let i = 0; i < rgba.length; i += 4) {
    const k = claveDe(i);
    hist.set(k, (hist.get(k) ?? 0) + 1);
  }
  const claves = [...hist.keys()];
  const m = claves.length;
  const col = new Uint8Array(m * 4);
  const cnt = new Float64Array(m);
  claves.forEach((k, i) => {
    col[i * 4] = (k >>> 24) & 255; col[i * 4 + 1] = (k >>> 16) & 255; col[i * 4 + 2] = (k >>> 8) & 255; col[i * 4 + 3] = k & 255;
    cnt[i] = hist.get(k);
  });

  const estadisticas = (idx) => {
    let total = 0;
    const suma = [0, 0, 0, 0];
    for (const i of idx) { total += cnt[i]; for (let c = 0; c < 4; c++) suma[c] += cnt[i] * col[i * 4 + c]; }
    const media = suma.map((s) => s / total);
    const varianza = [0, 0, 0, 0];
    for (const i of idx) for (let c = 0; c < 4; c++) { const d = col[i * 4 + c] - media[c]; varianza[c] += cnt[i] * d * d; }
    return { idx, total, media, varianza, sse: varianza.reduce((a, b) => a + b, 0) };
  };

  const cajas = [estadisticas(Array.from({ length: m }, (_, i) => i))];
  while (cajas.length < n) {
    let elegida = -1, mayor = 0;
    cajas.forEach((c, i) => { if (c.idx.length > 1 && c.sse > mayor) { mayor = c.sse; elegida = i; } });
    if (elegida < 0) break;
    const caja = cajas[elegida];
    const canal = caja.varianza.indexOf(Math.max(...caja.varianza));
    const orden = [...caja.idx].sort((a, b) => col[a * 4 + canal] - col[b * 4 + canal]);
    let acumulado = 0, corte = 1;
    for (let i = 0; i < orden.length - 1; i++) {
      acumulado += cnt[orden[i]];
      corte = i + 1;
      if (acumulado >= caja.total / 2) break;
    }
    cajas.splice(elegida, 1, estadisticas(orden.slice(0, corte)), estadisticas(orden.slice(corte)));
  }

  // Paleta: color medio ponderado de cada caja; los semitransparentes primero (tRNS más corto).
  const paleta = cajas.map((c) => c.media.map((v) => Math.round(v)));
  paleta.sort((p, q) => p[3] - q[3]);
  const mapa = new Map();
  for (let i = 0; i < m; i++) {
    const r = col[i * 4], g = col[i * 4 + 1], b = col[i * 4 + 2], a = col[i * 4 + 3];
    let mejor = 0, mejorD = Infinity;
    for (let j = 0; j < paleta.length; j++) {
      const p = paleta[j];
      const d = (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2 + (p[3] - a) ** 2;
      if (d < mejorD) { mejorD = d; mejor = j; }
    }
    mapa.set(claves[i], mejor);
  }
  const indices = Buffer.alloc(rgba.length / 4);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) indices[j] = mapa.get(claveDe(i));
  return { paleta, indices };
}

/** Recomprime un PNG (sin pérdida) o lo cuantiza a PNG indexado. Devuelve { bytes, nota }. */
function optimizarPng(buf, colores) {
  const dec = decodificarPng(buf);
  if (!dec) return { bytes: buf, nota: 'PNG no recomprimido (formato no soportado por el optimizador)' };
  const { ancho, alto, rgba } = dec;

  if (colores) {
    const { paleta, indices } = cuantizar(rgba, colores);
    const plte = Buffer.alloc(paleta.length * 3);
    paleta.forEach((p, i) => { plte[i * 3] = p[0]; plte[i * 3 + 1] = p[1]; plte[i * 3 + 2] = p[2]; });
    const extras = [chunkPng('PLTE', plte)];
    let ultimaNoOpaca = -1;
    paleta.forEach((p, i) => { if (p[3] < 255) ultimaNoOpaca = i; });
    if (ultimaNoOpaca >= 0) extras.push(chunkPng('tRNS', Buffer.from(paleta.slice(0, ultimaNoOpaca + 1).map((p) => p[3]))));
    const candidatos = [false, true].map((adaptativo) => comprimirMejor(filtrarFilas(indices, ancho, alto, 1, adaptativo)));
    const idat = candidatos[0].length <= candidatos[1].length ? candidatos[0] : candidatos[1];
    return { bytes: ensamblarPng(ancho, alto, 3, idat, extras), nota: `paleta de ${paleta.length} colores` };
  }

  // Sin pérdida: si no hay transparencia, se descarta el canal alfa (RGB).
  let opaco = true;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { opaco = false; break; }
  let pix = rgba, bpp = 4, tipoColor = 6;
  if (opaco) {
    bpp = 3; tipoColor = 2;
    pix = Buffer.alloc(ancho * alto * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) { pix[j] = rgba[i]; pix[j + 1] = rgba[i + 1]; pix[j + 2] = rgba[i + 2]; }
  }
  const idat = comprimirMejor(filtrarFilas(pix, ancho, alto, bpp, true));
  const nuevo = ensamblarPng(ancho, alto, tipoColor, idat);
  return nuevo.length < buf.length
    ? { bytes: nuevo, nota: 'recomprimido sin pérdida' }
    : { bytes: buf, nota: 'sin cambios (ya óptimo)' };
}

/* ------------------------------------------------------------------ *
 *  Programa principal
 * ------------------------------------------------------------------ */

/** Detecta el tipo MIME por firma binaria (con respaldo por extensión). */
function mimeEntrada(buf, ruta) {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.toString('latin1', 0, 3) === 'GIF') return 'image/gif';
  const ext = path.extname(ruta).toLowerCase();
  return { '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp' }[ext] ?? 'application/octet-stream';
}

async function main() {
  const { opts, ayuda } = leerOpciones(process.argv.slice(2));
  if (ayuda) return imprimirAyuda();

  if (!existsSync(opts.input)) throw new UsoError(`No existe el archivo de entrada: ${opts.input}`);
  const buf = await readFile(opts.input);
  const dataUrl = `data:${mimeEntrada(buf, opts.input)};base64,${buf.toString('base64')}`;

  const carga = {
    dataUrl,
    formato: opts.format,
    calidad: opts.quality,
    width: opts.width,
    height: opts.height,
    aspect: opts.aspect,
    focus: opts.focus,
    trim: opts.trim,
    trimThreshold: opts.trimThreshold,
    pad: opts.pad,
    whiteToAlpha: opts.whiteToAlpha,
    silhouette: opts.silhouette,
    background: opts.background,
    scaleContent: opts.scaleContent,
  };

  const chrome = await lanzarChrome();
  let cdp = null;
  try {
    cdp = await CDP.conectar(chrome.wsUrl);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const r = await cdp.send('Runtime.evaluate', {
      expression: `(${procesarEnPagina.toString()})(${JSON.stringify(carga)})`,
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);

    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new UsoError(d.exception?.description?.split('\n')[0]?.replace(/^Error: /, '') ?? d.text ?? 'Error desconocido en la página de Chrome.');
    }

    const { dataUrl: salida, width, height, origen, avisos } = r.result.value;
    let bytes = Buffer.from(salida.slice(salida.indexOf(',') + 1), 'base64');
    let nota = '';
    if (opts.format === 'png') {
      const o = optimizarPng(bytes, opts.pngColors);
      bytes = o.bytes;
      nota = '; ' + o.nota;
    }
    await mkdir(path.dirname(path.resolve(opts.out)), { recursive: true });
    await writeFile(opts.out, bytes);
    for (const a of avisos) console.warn(`Aviso: ${a}`);
    console.log(`${opts.out}  ${width}x${height}  ${(bytes.length / 1024).toFixed(1)} KB  (${opts.format}${nota}; origen ${origen[0]}x${origen[1]})`);
  } finally {
    await chrome.cerrar(cdp); // Siempre se cierra Chrome y se borra el perfil temporal.
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    if (e instanceof UsoError) console.error(`Error: ${e.message}`);
    else console.error('Error inesperado:', e?.stack ?? e);
    process.exit(1);
  },
);
