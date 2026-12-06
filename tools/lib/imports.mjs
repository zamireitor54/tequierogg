// Comprobación de importaciones: que cada ruta relativa exista, que se respeten los límites entre capas y que no haya ciclos estáticos.
import fs from 'node:fs';
import path from 'node:path';

const STATIC = /^[ \t]*(?:(?:import|export)\s+[\w*{}\s,$]+?\s*\bfrom\s*|import\s+)['"]([^'"\n]+)['"]/gm;
const DYNAMIC = /\b(?:import|require)\(\s*['"]([^'"\n]+)['"]\s*\)/g;

// Qué capas puede importar cada una (ver docs/architecture.md). Pruebas y herramientas pueden mirar todo menos lo archivado.
export const ALLOWED = Object.freeze({
  app: ['app', 'content'],
  content: ['content'],
  server: ['server', 'content'],
  'server.js': ['server'],
  'sw.js': [],
});
const NEVER = ['archive', 'originales', 'content-drafts', 'private'];
const CONTENT_GATE = new Set(['app/services/historic.js']); // la única puerta de app/ hacia los textos

const layerOf = (rel) => (rel.includes('/') ? rel.split('/')[0] : rel);

function strip(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/^[ \t]*\/\/.*$/gm, '');
}

function resolve(root, from, spec) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec.split(/[?#]/)[0]));
  const options = [base, `${base}.js`, `${base}.cjs`, `${base}/index.js`];
  return options.find((o) => { try { return fs.statSync(path.join(root, o)).isFile(); } catch { return false; } }) || null;
}

export function importsOf(root, rel) {
  const code = strip(fs.readFileSync(path.join(root, rel), 'utf8'));
  const statics = [...code.matchAll(STATIC)].map((m) => m[1]);
  // Las pruebas llevan rutas y código de página dentro de cadenas: ahí solo se miran las importaciones estáticas.
  const dynamics = rel.startsWith('tests/') ? [] : [...code.matchAll(DYNAMIC)].map((m) => m[1]);
  const relative = (spec) => spec.startsWith('./') || spec.startsWith('../');
  return { statics: statics.filter(relative), dynamics: dynamics.filter(relative) };
}

export function findImportProblems(root, files) {
  const problems = [];
  const graph = new Map();
  for (const rel of files) {
    const { statics, dynamics } = importsOf(root, rel);
    const edges = [];
    for (const spec of [...statics, ...dynamics]) {
      const target = resolve(root, rel, spec);
      if (!target) { problems.push(`${rel}: no existe «${spec}»`); continue; }
      const from = layerOf(rel);
      const to = layerOf(target);
      if (NEVER.includes(to)) problems.push(`${rel}: importa de ${to}/ (fuera de servicio o privado)`);
      else if (ALLOWED[from] && !ALLOWED[from].includes(to)) problems.push(`${rel}: ${from} no puede importar ${target}`);
      if (from === 'app' && to === 'content' && !CONTENT_GATE.has(rel)) problems.push(`${rel}: los textos se piden a app/services/historic.js`);
      if (statics.includes(spec)) edges.push(target);
    }
    graph.set(rel, edges);
  }
  // Ciclos entre importaciones estáticas de la aplicación y del servidor.
  const state = new Map();
  const stack = [];
  const visit = (node) => {
    if (state.get(node) === 'done') return;
    if (state.get(node) === 'open') { problems.push(`ciclo: ${[...stack.slice(stack.indexOf(node)), node].join(' → ')}`); return; }
    state.set(node, 'open'); stack.push(node);
    for (const next of graph.get(node) || []) visit(next);
    stack.pop(); state.set(node, 'done');
  };
  for (const node of graph.keys()) if (/^(app|server|content)\//.test(node)) visit(node);
  return problems;
}
