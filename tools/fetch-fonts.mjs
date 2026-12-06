#!/usr/bin/env node
/**
 * fetch-fonts.mjs — descarga (solo subconjunto LATINO) las fuentes de Google Fonts que usa el
 * sitio y las autoaloja, generando app/design-system/fonts.css.
 *
 * USO
 *   node tools/fetch-fonts.mjs
 *
 * Fuentes:  Poppins 400/500/600/700, Playfair Display (variable 400..700, normal e itálica),
 *           Sacramento 400.
 * Salida:   app/design-system/fonts/*.woff2  y  app/design-system/fonts.css
 * Red:      únicamente GET a fonts.googleapis.com (CSS) y fonts.gstatic.com (woff2).
 *
 * Se pide el CSS con un User-Agent de Chrome moderno para que Google sirva woff2, y de cada
 * @font-face solo se toma el bloque marcado como "latin" (U+0000-00FF ...), suficiente para español.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR_FUENTES = path.join(RAIZ, 'app', 'design-system', 'fonts');
const ARCHIVO_CSS = path.join(RAIZ, 'app', 'design-system', 'fonts.css');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Cada familia: URL de la API CSS2 + cómo nombrar cada archivo a partir de (estilo, peso).
const FAMILIAS = [
  {
    familia: 'Poppins',
    url: 'https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap',
    archivo: ({ peso }) => `poppins-${peso}.woff2`,
  },
  {
    familia: 'Playfair Display',
    url: 'https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400..700;1,400..700&display=swap',
    archivo: ({ estilo }) => `playfair-display-${estilo}.woff2`,
  },
  {
    familia: 'Sacramento',
    url: 'https://fonts.googleapis.com/css2?family=Sacramento&display=swap',
    archivo: ({ peso }) => `sacramento-${peso}.woff2`,
  },
];

async function pedir(url, comoBinario = false) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' } });
  if (!r.ok) throw new Error(`GET ${url} -> HTTP ${r.status}`);
  return comoBinario ? Buffer.from(await r.arrayBuffer()) : r.text();
}

/** Separa el CSS de Google en bloques { subconjunto, estilo, peso, url, unicodeRange }. */
function bloquesDe(css) {
  const bloques = [];
  const re = /\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const cuerpo = m[2];
    const prop = (nombre) => new RegExp(`${nombre}\\s*:\\s*([^;]+);`).exec(cuerpo)?.[1].trim();
    bloques.push({
      subconjunto: m[1],
      estilo: prop('font-style'),
      peso: prop('font-weight'),
      url: /url\(([^)]+)\)/.exec(cuerpo)?.[1].replace(/['"]/g, ''),
      unicodeRange: prop('unicode-range'),
    });
  }
  return bloques;
}

async function main() {
  await mkdir(DIR_FUENTES, { recursive: true });
  const reglas = [];
  let total = 0;

  for (const fam of FAMILIAS) {
    const css = await pedir(fam.url);
    const latinos = bloquesDe(css).filter((b) => b.subconjunto === 'latin');
    if (!latinos.length) throw new Error(`No se encontró el subconjunto "latin" para ${fam.familia}.`);

    for (const b of latinos) {
      if (!b.url || !b.unicodeRange) throw new Error(`Bloque incompleto para ${fam.familia} (${b.estilo} ${b.peso}).`);
      const nombre = fam.archivo(b);
      const datos = await pedir(b.url, true);
      if (datos.toString('latin1', 0, 4) !== 'wOF2') throw new Error(`${nombre} no es un woff2 válido (firma incorrecta).`);
      await writeFile(path.join(DIR_FUENTES, nombre), datos);
      total += datos.length;
      console.log(`${nombre.padEnd(32)} ${String(datos.length).padStart(7)} B  (${(datos.length / 1024).toFixed(1)} KB)  peso ${b.peso}  ${b.estilo}`);
      reglas.push(
        `@font-face {\n` +
        `  font-family: '${fam.familia}';\n` +
        `  font-style: ${b.estilo};\n` +
        `  font-weight: ${b.peso};\n` +
        `  font-display: swap;\n` +
        `  src: url('fonts/${nombre}') format('woff2');\n` +
        `  unicode-range: ${b.unicodeRange};\n` +
        `}`,
      );
    }
  }

  const cabecera =
    `/* ZAMGE — fuentes autoalojadas (subconjunto latino: cubre español).\n` +
    ` * Generado por tools/fetch-fonts.mjs a partir de Google Fonts. No editar a mano.\n` +
    ` * Poppins 400/500/600/700 · Playfair Display variable 400..700 (normal e itálica) · Sacramento 400.\n` +
    ` * Las rutas son relativas a este archivo (app/design-system/). */\n\n`;
  await writeFile(ARCHIVO_CSS, cabecera + reglas.join('\n\n') + '\n', 'utf8');
  console.log(`\nTotal: ${total} B (${(total / 1024).toFixed(1)} KB) en ${reglas.length} archivos -> app/design-system/fonts.css`);
}

main().catch((e) => {
  console.error('Error:', e.message);
  process.exit(1);
});
