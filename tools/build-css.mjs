// Genera los paquetes de estilos de la aplicación (la concatenación, en orden, de sus archivos fuente):
//   core.css     lo que necesita Inicio (una sola petición en lugar de siete)
//   gallery.css  lo que necesita Recuerdos 2.0 (se carga solo al entrar en esa vista): view, grid, viewer, viewer-map (mapa del visor), form, albums
//   <módulo>.css un paquete por cada carpeta app/design-system/<módulo>/ (p. ej. letters/, mas/, universe/, notebooks/): concatena sus *.css en orden
//                alfabético (usa prefijos 01-, 02-… para ordenar). Si existe app/<módulo>/styles.js con `const CSS_VERSION = '…'`, la versión (?v=) se
//                escribe sola, igual que en Recuerdos. Cada módulo pide SOLO su paquete al montarse.
// Los archivos fuente siguen siendo la fuente de verdad: edítalos y vuelve a ejecutar
//   node tools/build-css.mjs          (escribe los paquetes)
//   node tools/build-css.mjs --check  (falla si algún paquete no está al día; úsalo en las pruebas)
// tokens.css debe ir primero en core.css: declara el orden de las capas @layer.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'design-system');
const BUNDLES = [
  { target: 'core.css', sources: ['tokens.css', 'fonts.css', 'base.css', 'layout.css', 'components.css', 'home.css', 'utilities.css'] },
  { target: 'gallery.css', sources: ['gallery/view.css', 'gallery/grid.css', 'gallery/dates.css', 'gallery/viewer.css', 'gallery/viewer-map.css', 'gallery/panel-edit.css', 'gallery/form.css', 'gallery/albums.css'] },
];

// Paquetes por módulo (descubiertos): todo subdirectorio de design-system con *.css, salvo gallery (explícito arriba) y fonts.
for (const ent of fs.readdirSync(DIR, { withFileTypes: true })) {
  if (!ent.isDirectory() || ent.name === 'gallery' || ent.name === 'fonts') continue;
  const files = fs.readdirSync(path.join(DIR, ent.name)).filter((n) => n.endsWith('.css')).sort();
  if (files.length) BUNDLES.push({ target: ent.name + '.css', sources: files.map((n) => ent.name + '/' + n), module: ent.name });
}

const build = ({ target, sources }) => {
  const banner = `/* GENERADO por tools/build-css.mjs — NO editar a mano.
 * Fuentes (en este orden): ${sources.join(', ')}.
 * Edita los archivos fuente y ejecuta: node tools/build-css.mjs */\n`;
  return banner + sources.map((f) => `\n/* ── ${f} ───────────────────────────────────────── */\n${fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\r\n/g, '\n').trimEnd()}\n`).join('');
};

const check = process.argv.includes('--check');
let failed = false;
for (const bundle of BUNDLES) {
  const target = path.join(DIR, bundle.target);
  const next = build(bundle);
  if (check) {
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n') : '';
    if (current !== next) { console.error(`${bundle.target} está desactualizado. Ejecuta: node tools/build-css.mjs`); failed = true; } else console.log(`${bundle.target} sincronizado.`);
  } else {
    // Se conservan los finales de línea que ya tenga el paquete: regenerar sin cambios no deja nada «modificado» en git.
    const previous = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    const output = previous.includes('\r\n') ? next.replace(/\n/g, '\r\n') : next;
    if (output !== previous) fs.writeFileSync(target, output);
    console.log(`${bundle.target} generado (${(Buffer.byteLength(next) / 1024).toFixed(1)} KB sin comprimir).`);
  }
}

// Las hojas por módulo se piden con ?v=<hash del contenido> (app/<módulo>/styles.js; Recuerdos: app/gallery/styles.js): sin esto, un navegador
// que guardó una copia antigua mezclaba CSS viejo con JS nuevo y la vista se veía distinta de lo que dice el código.
{
  const CR = String.fromCharCode(13);
  const LF = String.fromCharCode(10);
  for (const bundle of BUNDLES) {
    const mod = bundle.target === 'gallery.css' ? 'gallery' : bundle.module;
    if (!mod) continue;
    const stylesJs = path.resolve(DIR, '..', mod, 'styles.js');
    if (!fs.existsSync(stylesJs)) continue;
    const css = build(bundle);
    const version = crypto.createHash('sha1').update(css).digest('hex').slice(0, 8);
    const current = fs.readFileSync(stylesJs, 'utf8');
    const eol = current.includes(CR + LF) ? CR + LF : LF;
    const updated = current.split(CR + LF).join(LF).replace(/const CSS_VERSION = '[0-9a-f]{8}';/, `const CSS_VERSION = '${version}';`).split(LF).join(eol);
    if (check) {
      if (current !== updated) { console.error(`app/${mod}/styles.js lleva una versión de CSS vieja. Ejecuta: node tools/build-css.mjs`); failed = true; } else console.log(`app/${mod}/styles.js al día (v=${version}).`);
    } else if (current !== updated) {
      fs.writeFileSync(stylesJs, updated);
      console.log(`app/${mod}/styles.js: CSS_VERSION = ${version}`);
    }
  }
}
if (failed) process.exit(1);
