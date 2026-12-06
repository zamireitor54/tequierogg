// El editor de la carta, dentro de la vista previa privada (npm run dev:carta → http://localhost:4173/__revision/). Solo existe en este
// equipo (la vista previa solo escucha en 127.0.0.1 y a nombres locales). Escribe un único archivo en la carpeta privada.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyCorrections, parseDoubts, parseOmitted, suggestInsertion } from './apply.mjs';
import { catalogImage, currentManifest, pathsOf, readCatalog, readText, saveCorrections } from './files.mjs';

export const EDITOR_PREFIX = '/__revision';
const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui');
const FILES = Object.freeze({ '/': ['index.html', 'text/html; charset=utf-8'], '/editor.js': ['editor.js', 'text/javascript; charset=utf-8'], '/editor.css': ['editor.css', 'text/css; charset=utf-8'] });
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const MAX_BODY = 2 * 1024 * 1024;

/** El guion con tus correcciones; si ese archivo está dañado se empieza sin ellas, avisando (al guardar, el dañado queda en el historial). */
function readable(packageDir) {
  try { return currentManifest(packageDir); } catch (error) {
    const base = JSON.parse(readText(pathsOf(packageDir).manifest));
    return { base, manifest: base, corrections: emptyCorrections(), problems: [`No se pudo leer tu archivo de correcciones (${error.code || error.name}). Al guardar, ese archivo se conserva en «historial».`] };
  }
}

/** Todo lo que la página de revisión necesita. */
export function editorData(packageDir) {
  const p = pathsOf(packageDir);
  const { base, manifest, corrections, problems } = readable(packageDir);
  const segments = manifest.narration.segments;
  const byId = new Map(segments.map((s) => [s.id, s]));
  const doubts = parseDoubts(readText(p.source)).filter((d) => byId.has(d.segmentId)).map((d) => ({
    ...d, key: `${d.segmentId}:${d.wordIndex}`, ms: byId.get(d.segmentId).w?.[d.wordIndex] ?? byId.get(d.segmentId).startMs,
  }));
  const omitted = parseOmitted(readText(p.report)).map((o) => ({ ...o, ...suggestInsertion(segments, o) }));
  const catalog = [...readCatalog(p)].map(([code, size]) => ({ code, ...size }));
  return {
    durationMs: manifest.audio.durationMs,
    base: Object.fromEntries(base.narration.segments.map((s) => [s.id, { text: s.text, startMs: s.startMs }])),
    segments: segments.map(({ id, startMs, endMs, text, paragraph, page, hl }) => ({ id, startMs, endMs, text, paragraph: !!paragraph, page: !!page, hl: hl || [] })),
    scenes: manifest.narration.scenes || [],
    finale: manifest.finale?.photos || [],
    photos: (manifest.photos || []).map(({ id, alt }) => ({ id, alt })),
    catalog, doubts, omitted, corrections, problems,
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('demasiado grande')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Atiende la petición si es del editor (devuelve true). `packageDir` es la carpeta `paquete` de la carta. */
export function serveEditor(packageDir, req, res) {
  const url = String(req.url || '').split(/[?#]/)[0];
  if (!packageDir || (url !== EDITOR_PREFIX && !url.startsWith(`${EDITOR_PREFIX}/`))) return false;
  const headers = (type) => ({ 'content-type': type, 'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'content-security-policy': CSP });
  const send = (code, body, type = 'text/plain; charset=utf-8') => { res.writeHead(code, headers(type)); res.end(req.method === 'HEAD' ? undefined : body); return true; };
  const json = (code, value) => send(code, JSON.stringify(value), 'application/json; charset=utf-8');
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return send(403, 'Solo desde esta vista previa');
  if (url === EDITOR_PREFIX) { res.writeHead(302, { location: `${EDITOR_PREFIX}/` }); res.end(); return true; }
  const inside = url.slice(EDITOR_PREFIX.length);
  const failed = (error) => { console.error('Editor de la carta:', error.code || error.message); if (!res.headersSent) json(500, { errors: ['No se pudo leer o guardar la carta. Mira la consola.'] }); };
  try {
    if (inside === '/api/correcciones' && req.method === 'POST') {
      // Cabecera propia y mismo origen: otra página abierta en el navegador no puede escribir aquí.
      const origin = req.headers.origin;
      if (req.headers['x-zamge-editor'] !== '1' || !/^application\/json/.test(req.headers['content-type'] || '') || (origin && origin !== `http://${req.headers.host}`)) return send(403, 'Petición no admitida');
      readBody(req).then((body) => {
        let given;
        try { given = JSON.parse(body); } catch { return json(400, { errors: ['No se entiende lo enviado.'] }); }
        if (given?.version !== 1) return json(400, { errors: ['Versión de correcciones no reconocida.'] });
        const result = saveCorrections(packageDir, given);
        return json(result.ok ? 200 : 400, result);
      }).catch(failed);
      return true;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'No admitido');
    if (inside === '/api/carta') return json(200, editorData(packageDir));
    if (inside.startsWith('/foto/')) {
      const file = catalogImage(packageDir, inside.slice('/foto/'.length));
      return file ? send(200, fs.readFileSync(file), 'image/webp') : send(404, 'No disponible');
    }
    if (Object.hasOwn(FILES, inside)) return send(200, fs.readFileSync(path.join(UI, FILES[inside][0])), FILES[inside][1]);
    return send(404, 'No disponible');
  } catch (error) {
    failed(error);
    return true;
  }
}
