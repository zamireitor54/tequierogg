// Compila SOLO la copia publicable (dist/site): une los módulos de app/ en pocos archivos que se piden cuando hacen falta. El código fuente no
// cambia y en desarrollo se sigue sirviendo sin compilar.
//   · Rollup parte el código por lo que se carga junto y esbuild lo comprime (los dos, con versión fija).
//   · app/env.js queda aparte: la vista previa y las pruebas lo sustituyen por el suyo (aislamiento de entornos).
//   · content/historico/ queda aparte: los textos de siempre se publican byte a byte, sin pasar por el compilador.
import fs from 'node:fs';
import path from 'node:path';
import { findSecrets } from './lib/secrets.mjs';

const BUNDLE_DIR = 'app/bundle';   // dos niveles, como app/<módulo>/: las rutas hacia content/ siguen valiendo tal cual
const ENTRY = 'app/main.js';
const PRELOAD = /^[ \t]*<link rel="modulepreload" href="(app\/[^"]+\.js)">\r?\n/gm;
const SCRIPT = `<script type="module" src="${ENTRY}"></script>`;

const posix = (p) => p.split(path.sep).join('/');

function appScripts(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) appScripts(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

/** @param {string} out  carpeta ya construida por buildSite (copia de lo publicable). Resuelve { chunks, preloads, removed, bytes, entry, warnings }. */
export async function bundleSite(out) {
  const [{ rollup }, { transform }] = await Promise.all([import('rollup'), import('esbuild')]);
  const root = fs.realpathSync(out);
  const rel = (id) => posix(path.relative(root, id));
  const htmlFile = path.join(root, 'index.html');
  let html = fs.readFileSync(htmlFile, 'utf8');
  if (!html.includes(SCRIPT)) throw new Error(`index.html ya no tiene ${SCRIPT}: revisar la compilación.`);
  // Lo que index.html ya adelantaba para Inicio se une en un solo trozo: se iba a pedir igualmente al abrir.
  const wanted = [...html.matchAll(PRELOAD)].map((m) => m[1]).filter((m) => m !== 'app/env.js' && fs.existsSync(path.join(root, ...m.split('/'))));
  const together = new Set(wanted.filter((m) => m !== ENTRY));

  const apart = {};
  const plugins = [{
    name: 'zamge-aparte',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return null;
      const target = rel(path.resolve(path.dirname(importer), source));
      if (target === 'app/env.js') { apart['zg:env'] = '../env.js'; return { id: 'zg:env', external: true }; }
      if (target.startsWith('content/')) { apart[`zg:${target}`] = `../../${target}`; return { id: `zg:${target}`, external: true }; }
      return null;
    },
    async renderChunk(code) { const r = await transform(code, { minify: true, format: 'esm', target: 'es2022', charset: 'utf8', legalComments: 'none' }); return { code: r.code, map: null }; },
  }];
  const warnings = [];
  const bundle = await rollup({ input: path.join(root, ...ENTRY.split('/')), plugins, preserveEntrySignatures: false, logLevel: 'warn', onwarn: (w) => warnings.push(w.message) });
  const { output } = await bundle.write({
    dir: path.join(root, ...BUNDLE_DIR.split('/')), format: 'es', entryFileNames: 'arranque-[hash].js', chunkFileNames: '[name]-[hash].js',
    paths: (id) => apart[id] || id, experimentalMinChunkSize: 6000,
    manualChunks: (id) => (together.has(rel(id)) ? 'inicio' : undefined),
  });
  await bundle.close();
  if (warnings.some((w) => /circular/i.test(w))) throw new Error(`La compilación dejaría dependencias circulares: ${warnings.join(' · ')}`);

  const chunks = new Map(output.filter((o) => o.type === 'chunk').map((c) => [c.fileName, c]));
  const entry = [...chunks.values()].find((c) => c.isEntry);
  if (!entry) throw new Error('El compilador no produjo la entrada de la aplicación.');
  const preloads = new Set();
  const need = (name) => {
    const c = chunks.get(name);
    if (!c || preloads.has(name)) return;
    preloads.add(name);
    c.imports.forEach(need);
  };
  need(entry.fileName);
  for (const source of wanted) {
    const holder = [...chunks.values()].find((c) => Object.keys(c.modules).some((id) => rel(id) === source));
    if (!holder) throw new Error(`Nadie importa ${source}, que index.html adelanta.`);
    need(holder.fileName);
  }
  const url = (name) => `${BUNDLE_DIR}/${name}`;
  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  const lines = ['app/env.js', ...[...preloads].sort().map(url)].map((href) => `  <link rel="modulepreload" href="${href}">${eol}`).join('');
  let placed = false;
  html = html.replace(PRELOAD, () => { if (placed) return ''; placed = true; return lines; });
  if (!placed) html = html.replace('</head>', `${lines}</head>`);
  html = html.replace(SCRIPT, `<script type="module" src="${url(entry.fileName)}"></script>`);
  fs.writeFileSync(htmlFile, html);

  // Los módulos sueltos ya no los pide nadie: la copia publicable queda solo con el paquete (y env.js).
  const keep = new Set([...[...chunks.keys()].map(url), 'app/env.js'].map((k) => path.join(root, ...k.split('/'))));
  let removed = 0;
  for (const file of appScripts(path.join(root, 'app'))) if (!keep.has(file)) { fs.rmSync(file); removed += 1; }
  let bytes = 0;
  for (const name of chunks.keys()) {
    const text = fs.readFileSync(path.join(root, ...url(name).split('/')), 'utf8');
    bytes += Buffer.byteLength(text);
    const found = findSecrets(text);
    if (found.length) throw new Error(`Posible secreto en ${name}: ${found.join(', ')}`);
  }
  return { chunks: chunks.size, preloads: preloads.size + 1, removed, bytes, entry: url(entry.fileName), warnings };
}
