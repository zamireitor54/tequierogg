// Leer de corrido los borradores del segundo capítulo en este equipo (npm run dev:borradores o dev:carta → /__revision/capitulo/). Solo lectura:
// una página sin JavaScript con todo, también los días que aún no llegan. No publica, no aprueba y no cambia nada.
import fs from 'node:fs';
import path from 'node:path';
import { CHAPTER_TWO_PARTS, buildChapterTwoLetters } from '../app/letters/chapter-two.js';
import { bogotaDateKey } from '../app/letters/dates.js';
import { privatePaths } from './lib/private-paths.mjs';

export const REVIEW_PATH = '/__revision/capitulo/';
const CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SECTIONS = [['daily', 'diarios', 'Mensajes diarios'], ['months', 'mensuales', 'Cartas del día 11'], ['love-notes', 'notitas', 'Notitas'], ['hugs', 'abrazos', 'Para cuando necesites un abrazo'], ['reasons', 'razones', '100 razones'], ['birthday', 'cumpleanos', 'Cumpleaños']];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const WEEK = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const dateLabel = (key) => { const [y, m, d] = key.split('-').map(Number); return `${WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} de ${MONTHS[m - 1]} de ${y}`; };
const monthLabel = (key) => { const [y, m] = key.split('-').map(Number); return `${MONTHS[m - 1][0].toUpperCase()}${MONTHS[m - 1].slice(1)} ${y}`; };

/** Los archivos que haya en `root`; uno que no se pueda leer queda como problema (no se corrige ni se inventa). */
export function readDrafts(root) {
  const data = {};
  const problems = [];
  for (const [key, spec] of Object.entries(CHAPTER_TWO_PARTS)) {
    const file = path.join(privatePaths(root).chapterTwo, spec.file);
    try {
      if (fs.lstatSync(file).isSymbolicLink()) throw new Error('es un enlace');
      data[key] = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) { if (e.code !== 'ENOENT') problems.push(`${spec.file}: no se pudo leer`); }
  }
  return { data, problems };
}

export function reviewPage({ data, problems = [] }, today = bogotaDateKey()) {
  const built = buildChapterTwoLetters(data);
  const issues = [...problems, ...built.problems];
  const of = (key) => built.letters.filter((l) => l.collection === CHAPTER_TWO_PARTS[key].collection);
  const item = (l, head) => `<li${l.dateKey === today ? ' class="hoy"' : ''}><p class="que">${esc(head)}${l.dateKey === today ? ' · <strong>hoy</strong>' : ''}</p><p class="texto">${esc(l.body)}</p></li>`;
  const group = (title, items, open = false) => `<details${open ? ' open' : ''}><summary>${esc(title)} <span>${items.length}</span></summary><ol>${items.join('')}</ol></details>`;
  const body = SECTIONS.map(([key, anchor, title]) => {
    const letters = of(key);
    const part = built.parts[key];
    let inner;
    if (!letters.length) inner = '<p>No hay archivo en este equipo.</p>';
    else if (key === 'daily') {
      const months = [...new Set(letters.map((l) => l.dateKey.slice(0, 7)))];
      inner = months.map((m) => group(monthLabel(m), letters.filter((l) => l.dateKey.startsWith(m)).map((l) => item(l, `${l.title} · ${dateLabel(l.dateKey)}`)), today.startsWith(m))).join('');
    } else if (key === 'months') inner = `<ol>${letters.map((l) => item(l, `${l.title} · ${dateLabel(l.dateKey)}`)).join('')}</ol>`;
    else inner = group(`Ver las ${letters.length}`, letters.map((l) => item(l, `${l.number}`)));
    const state = part ? ({ draft: 'borrador', review: 'en revisión', approved: 'aprobado' }[part.status]) : 'sin archivo';
    return `<section id="${anchor}"><h2>${esc(title)} <small>${letters.length} · ${state}</small></h2>${inner}</section>`;
  }).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Segundo capítulo · revisión privada</title><style>
:root{color-scheme:light}body{margin:0;background:#fcfbfd;color:#19151f;font:16px/1.6 system-ui,sans-serif}
main{max-width:720px;margin:0 auto;padding:24px 16px 64px}h1{font:600 1.6rem/1.2 Georgia,serif;color:#59318b;margin:0 0 6px}
.nota{margin:0 0 16px;color:#5f586b;font-size:.9rem}nav{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 8px}
nav a{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid #e7e0f0;border-radius:999px;color:#59318b;background:#fff;text-decoration:none}
h2{margin:32px 0 10px;font:600 1.25rem/1.3 Georgia,serif;color:#59318b}h2 small{font:500 .8rem system-ui,sans-serif;color:#5f586b}
details{margin:0 0 8px;border:1px solid #e7e0f0;border-radius:14px;background:#fff}summary{cursor:pointer;min-height:44px;padding:10px 16px;font-weight:600}summary span{color:#5f586b;font-weight:400}
ol{list-style:none;margin:0;padding:0 16px 8px}section>ol{border:1px solid #e7e0f0;border-radius:14px;background:#fff}li{padding:12px 0;border-top:1px solid #f0ebf6}li:first-child{border-top:0}
li.hoy{background:#fcedf4;margin:0 -16px;padding-inline:16px}.que{margin:0 0 2px;font-size:.78rem;color:#7945b8;font-weight:600}.texto{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.mal{padding:10px 14px;border-radius:12px;background:#fcedf4}
</style></head><body><main>
<h1>Nuestro segundo capítulo</h1>
<p class="nota">Revisión privada, solo en este equipo: ${built.letters.length} textos. Nada de esto está publicado ni se envía.</p>
${issues.length ? `<div class="mal"><strong>${issues.length} avisos</strong><ul>${issues.slice(0, 40).map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
<nav aria-label="Secciones">${SECTIONS.map(([, anchor, title]) => `<a href="#${anchor}">${esc(title)}</a>`).join('')}</nav>
${body}
</main></body></html>`;
}

/** Atiende la página (devuelve true). Solo la usa la vista previa local con borradores. */
export function serveChapterReview(root, req, res) {
  const url = String(req.url || '').split(/[?#]/)[0];
  if (url !== REVIEW_PATH && url !== REVIEW_PATH.slice(0, -1)) return false;
  const send = (code, body, type = 'text/plain; charset=utf-8') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'content-security-policy': CSP }); res.end(req.method === 'HEAD' ? undefined : body); return true; };
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return send(403, 'Solo desde esta vista previa');
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Solo lectura');
  try { return send(200, reviewPage(readDrafts(root)), 'text/html; charset=utf-8'); } catch (e) { console.error('Revisión del segundo capítulo:', e.code || e.message); return send(500, 'No se pudo preparar la página. Mira la consola.'); }
}
