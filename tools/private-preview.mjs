// Vista previa PRIVADA de la carta con voz: sirve, SOLO en este equipo, los archivos que nombra `guion.json` dentro de la carpeta privada
// del proyecto (por omisión private\carta-voz\paquete, fuera de git y de todo lo publicable). Nada más: sin listados, sin rutas que salgan de la carpeta y sin que otra web pueda
// pedirlos. Admite peticiones por rangos (la voz se reproduce y se salta sin descargarla entera). Ver docs/audio-privado.md.
// El guion se sirve con las correcciones del editor (tools/carta-editor/) y los realces de color ya puestos; las fotos que se cambien salen
// del catálogo local de la misma carpeta privada.
import fs from 'node:fs';
import path from 'node:path';
import { catalogImage, currentManifest } from './carta-editor/files.mjs';

export const PRIVATE_PREFIX = '/__privado/carta/';
export const MANIFEST_NAME = 'guion.json';
// Banda sonora (opcional): private/carta-voz/musica/banda-sonora.json y sus pistas, junto al paquete. Solo la vista previa la sirve; la copia
// para subir (tools/carta-editor/export.mjs) no la lleva.
export const SOUNDTRACK_NAME = 'musica/banda-sonora.json';
const musicDir = (dir) => path.join(dir, '..', 'musica');
function soundtrackFiles(dir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(musicDir(dir), 'banda-sonora.json'), 'utf8'));
    return (raw.tracks || []).map((t) => `musica/${t.file}`);
  } catch { return null; }
}

const SEGMENT = /^[a-z0-9][a-z0-9._-]{0,80}$/i;
const TYPES = { '.json': 'application/json; charset=utf-8', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.avif': 'image/avif' };
const validName = (name) => typeof name === 'string' && name.split('/').every((s) => SEGMENT.test(s) && !s.endsWith('.'));

/** El guion que toca servir: el calculado o, si el archivo de correcciones estuviera roto, el construido tal cual (avisando). */
function served(dir) {
  const withMusic = (out) => (soundtrackFiles(dir) ? { ...out, manifest: { ...out.manifest, soundtrack: SOUNDTRACK_NAME } } : out);
  try { return withMusic(currentManifest(dir)); } catch (error) {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_NAME), 'utf8'));
    console.warn(`No se pudieron aplicar tus correcciones (${error.code || error.message}); se muestra el guion sin ellas.`);
    return { manifest, raw: true };
  }
}

/** Nombres que el guion autoriza a servir (él mismo, la voz y sus fotos). Con un guion ausente o roto, ninguno. */
export function allowedNames(dir) {
  try {
    const { manifest } = served(dir);
    const music = manifest.soundtrack ? [SOUNDTRACK_NAME, ...(soundtrackFiles(dir) || [])] : [];
    const names = [MANIFEST_NAME, manifest.audio?.file, ...(manifest.photos || []).map((p) => p.file), ...music];
    return new Set(names.filter((n) => validName(n) && Object.hasOwn(TYPES, path.extname(n).toLowerCase())));
  } catch { return new Set(); }
}

/** Ruta del archivo privado para esta URL, o null. La comparación es EXACTA con la lista del guion y el destino real no sale de la carpeta. */
export function resolvePrivate(dir, urlPath) {
  const raw = String(urlPath || '').split(/[?#]/)[0];
  if (!raw.startsWith(PRIVATE_PREFIX)) return null;
  let name;
  try { name = decodeURIComponent(raw.slice(PRIVATE_PREFIX.length)); } catch { return null; }
  if (!validName(name) || !allowedNames(dir).has(name)) return null;
  const inMusic = name.startsWith('musica/');
  const base = inMusic ? musicDir(dir) : dir;
  let file = path.join(base, ...name.split('/').slice(inMusic ? 1 : 0));
  const added = /^fotos\/([^/]+)\.webp$/.exec(name);
  if (added && !fs.existsSync(file)) file = catalogImage(dir, added[1]);       // foto añadida al corregir
  else {
    try { if (!fs.realpathSync(file).startsWith(fs.realpathSync(base) + path.sep)) return null; } catch { return null; }
  }
  return file ? { name, file, type: TYPES[path.extname(name).toLowerCase()] } : null;
}

/** `Range: bytes=a-b` → [inicio, fin] (incluidos), 'invalid' si no se puede satisfacer, o null si no pide un rango sencillo. */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start > end || start >= size ? 'invalid' : [start, end];
}

/** Atiende la petición si es de la zona privada (devuelve true); si no, false. */
export function servePrivate(dir, req, res) {
  if (!String(req.url || '').startsWith('/__privado')) return false;
  const deny = (code, text, extra = {}) => { res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...extra }); res.end(text); return true; };
  // Otra página abierta en el navegador no puede ni incrustar estos archivos (el navegador marca de dónde viene la petición).
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return deny(403, 'Solo desde esta vista previa');
  const hit = dir ? resolvePrivate(dir, req.url) : null;
  if (!hit) return deny(404, 'No disponible');
  if (hit.name === MANIFEST_NAME) {
    const current = served(dir);
    if (!current.raw) {
      const body = Buffer.from(JSON.stringify(current.manifest));
      res.writeHead(200, { 'content-type': hit.type, 'content-length': body.length, 'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' });
      res.end(req.method === 'HEAD' ? undefined : body);
      return true;
    }
  }
  let size;
  try { const st = fs.statSync(hit.file); if (!st.isFile()) return deny(404, 'No disponible'); size = st.size; } catch { return deny(404, 'No disponible'); }
  const headers = { 'content-type': hit.type, 'accept-ranges': 'bytes', 'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' };
  const range = parseRange(req.headers.range, size);
  if (range === 'invalid') return deny(416, 'Rango no disponible', { 'content-range': `bytes */${size}` });
  const [start, end] = range || [0, size - 1];
  res.writeHead(range ? 206 : 200, { ...headers, 'content-length': end - start + 1, ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) });
  if (req.method === 'HEAD' || size === 0) { res.end(); return true; }
  const stream = fs.createReadStream(hit.file, { start, end });
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
  return true;
}
