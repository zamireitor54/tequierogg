#!/usr/bin/env node
/**
 * build-assets.mjs — regenera los recursos derivados (marca/iconos y foto del Inicio)
 * a partir de las imágenes originales, usando tools/optimize-image.mjs.
 *
 * USO
 *   node tools/build-assets.mjs            # todo (marca + inicio)
 *   node tools/build-assets.mjs brand      # solo logo e iconos  -> img/brand/
 *   node tools/build-assets.mjs home       # solo foto principal -> img/home/
 *   node tools/build-assets.mjs polaroid   # solo la foto impresa de «Palabras para mi niña» -> img/home/polaroid-*
 *   node tools/build-assets.mjs compat     # copia ligera del logo ilustrado que piden las instalaciones antiguas
 *
 * Requiere Chrome (o CHROME_PATH). Las imágenes originales (originales/ e img/) nunca se modifican.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OPTIMIZADOR = path.join(RAIZ, 'tools', 'optimize-image.mjs');

const LOGO = 'originales/marca/Logo Zamge.png';
// Fotos de la portada de Inicio (rotan al azar con crossfade). Todas salen de fotos que YA están versionadas en img/ (públicas);
// nunca se añade aquí una foto privada ni íntima (la de la piscina, img 11, se dejó fuera a propósito). Recorte 2:1 (el marco
// impreso de Inicio mide entre 1,9:1 y 2,5:1); el foco (x,y = centro del recorte) deja completos los rostros.
// Para elegir otras: cambia esta lista, HERO_PHOTOS de app/config.js (mismo id) y la lista del <script> de <head> en index.html.
//   [id, original, foco x,y, anchos (sin superar el ancho del original), calidad]
const HERO_FOTOS = [
  ['roja', 'img/img 9.jpg', '0.5,0.33', [640, 960, 1280], 78],      // 1600×1200: arranca en el borde superior; caben ambos rostros y la gorra
  ['ladrillo', 'img/img 8.jpg', '0.5,0.46', [640, 960, 1280], 78],  // 1280×960: del borde de la gorra al pecho
  ['cumple', 'img/img 10.jpg', '0.5,0.47', [640, 960], 80],         // 960×1280 (vertical): solo la franja de los dos rostros
  ['abrazo', 'img/img 6.jpg', '0.5,0.46', [640, 896], 80],          // 899×1599 (vertical): franja de las dos caras abrazadas
  ['perrito', 'img/img 4.jpg', '0.5,0.42', [640, 960, 1280], 78],   // 1599×1200: su cara y el perrito
  ['lengua', 'img/img 13.jpg', '0.5,0.45', [640, 960, 1280], 78],   // 1599×1200: su cara con la calcomanía
  ['beso', 'img/img 19.jpg', '0.5,0.31', [640, 960], 80],           // 960×1280 (vertical): el beso al perrito
  ['nariz', 'img/img 12.jpg', '0.5,0.47', [640, 960], 80],          // 1109×1599 (vertical): mejilla con mejilla
];
// Foto impresa (Polaroid) de «Palabras para mi niña» en Inicio: recuerdos nuestros, SIN fecha (no se presentan como «de ese día»). Salen de
// las mismas fotos ya versionadas y públicas de la portada (mismo id: así Inicio nunca muestra la misma en las dos a la vez) más dos propias
// (carcel = img 5, capucha = img 3). La foto de la piscina (img 11) y las íntimas siguen fuera. Recorte casi cuadrado 10:11 (el marco de
// una Polaroid); el foco (x,y = centro del recorte) deja completos los rostros. Para cambiar la lista: aquí, POLAROID_PHOTOS de app/config.js.
//   [id, original, foco x,y, anchos (sin superar el ancho del original), calidad]
const POLAROID_FOTOS = [
  ['roja', 'img/img 9.jpg', '0.5,0.40', [320, 480], 78],
  ['ladrillo', 'img/img 8.jpg', '0.5,0.46', [320, 480], 78],
  ['cumple', 'img/img 10.jpg', '0.5,0.45', [320, 480], 80],
  ['abrazo', 'img/img 6.jpg', '0.5,0.46', [320, 480], 80],
  ['perrito', 'img/img 4.jpg', '0.5,0.42', [320, 480], 78],
  ['lengua', 'img/img 13.jpg', '0.5,0.45', [320, 480], 78],
  ['beso', 'img/img 19.jpg', '0.5,0.36', [320, 480], 80],
  ['nariz', 'img/img 12.jpg', '0.5,0.47', [320, 480], 80],
  ['carcel', 'img/img 5.jpg', '0.5,0.35', [320, 480], 80],
  ['capucha', 'img/img 3.jpg', '0.5,0.5', [320, 480], 80],
];
const trabajosPolaroid = POLAROID_FOTOS.flatMap(([id, entrada, foco, anchos, calidad]) =>
  anchos.map((ancho) => [entrada, `img/home/polaroid-${id}-${ancho}.webp`, '--width', String(ancho), '--aspect', '10:11', '--focus', foco, '--quality', String(calidad)]));

const trabajosHome = HERO_FOTOS.flatMap(([id, entrada, foco, anchos, calidad]) =>
  anchos.map((ancho) => [entrada, `img/home/hero-${id}-${ancho}.webp`, '--width', String(ancho), '--aspect', '2:1', '--focus', foco, '--quality', String(calidad)]));

// Ajustes comunes del logo: recorte al contenido con 12 px de margen (de la imagen original) y
// fondo blanco -> transparencia suave (sin halo sobre blanco ni sobre lavanda).
const LOGO_BASE = ['--trim', '--pad', '12', '--white-to-alpha'];

// La versión publicada anterior instaló su icono y envió avisos con `img/zg-chrome-logo.png`: se conserva ESA ruta con una copia
// ligera del logo ilustrado (el original, de 1536×1024 y 2,7 MB, vive en originales/marca/ y no se publica).
const LOGO_ILUSTRADO = 'originales/marca/zg-chrome-logo.png';

const TRABAJOS = {
  brand: [
    [LOGO, 'img/brand/zg-mark-96.webp', '--height', '96', ...LOGO_BASE, '--quality', '90'],
    [LOGO, 'img/brand/zg-mark-192.webp', '--height', '192', ...LOGO_BASE, '--quality', '90'],
    [LOGO, 'img/brand/icon-192.png', '--width', '192', ...LOGO_BASE, '--background', '#FFFFFF', '--scale-content', '0.70'],
    [LOGO, 'img/brand/icon-512.png', '--width', '512', ...LOGO_BASE, '--background', '#FFFFFF', '--scale-content', '0.70'],
    [LOGO, 'img/brand/icon-maskable-512.png', '--width', '512', ...LOGO_BASE, '--background', '#F1EAF9', '--scale-content', '0.56'],
    [LOGO, 'img/brand/apple-touch-icon-180.png', '--width', '180', ...LOGO_BASE, '--background', '#FFFFFF', '--scale-content', '0.72'],
    [LOGO, 'img/brand/favicon-32.png', '--width', '32', ...LOGO_BASE, '--scale-content', '0.94'],
    [LOGO, 'img/brand/favicon-48.png', '--width', '48', ...LOGO_BASE, '--scale-content', '0.94'],
    [LOGO, 'img/brand/badge-96.png', '--width', '96', '--trim', '--pad', '12', '--silhouette', '--scale-content', '0.90'],
  ],
  home: trabajosHome,
  polaroid: trabajosPolaroid,
  compat: [[LOGO_ILUSTRADO, 'img/zg-chrome-logo.png', '--width', '512', '--png-colors', '256']],
};

const grupo = process.argv[2];
if (grupo && !TRABAJOS[grupo]) {
  console.error(`Grupo desconocido: "${grupo}". Usa "brand", "home", "polaroid" o ninguno (todo).`);
  process.exit(1);
}

let fallos = 0;
for (const nombre of grupo ? [grupo] : Object.keys(TRABAJOS)) {
  for (const [entrada, salida, ...opciones] of TRABAJOS[nombre]) {
    const r = spawnSync(process.execPath, [OPTIMIZADOR, entrada, '--out', salida, ...opciones], { cwd: RAIZ, stdio: 'inherit' });
    if (r.status !== 0) fallos++;
  }
}
process.exit(fallos ? 1 : 0);
