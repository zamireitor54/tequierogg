// Configuración central de ZAMGE 2.0. Un solo lugar para lo que se cambia a mano.
import { ENV } from './env.js';

/**
 * Fotos de la portada de Inicio. AQUÍ se configura la colección: la portada elige una al azar al entrar y cambia a otra cada
 * 10–12 s con un fundido suave, recorriendo TODA la colección (bolsa aleatoria) antes de repetir ninguna.
 *
 * Cada elemento:
 *   id        identificador estable (también da nombre a los archivos img/home/hero-<id>-<ancho>.webp)
 *   src       versión por defecto (la que se precarga/pinta primero)
 *   srcset    versiones optimizadas 2:1 (el marco impreso de Inicio mide entre 1,9:1 y 2,5:1)
 *   width/height  proporción de la foto (evitan saltos de diseño)
 *   position  punto focal (object-position: horizontal vertical) para no cortar rostros
 *   alt       texto alternativo honesto
 * Las dedicatorias NO van aquí: viven en app/home/hero-rotator.js y se escogen aparte (no dependen de la foto).
 *
 * Para añadir, quitar o cambiar fotos (solo fotos que ya sean públicas o que quieras publicar; el repositorio es público):
 *   1) Edita la lista HERO_FOTOS de tools/build-assets.mjs (id, original, foco x,y, anchos) y ejecuta: node tools/build-assets.mjs home
 *      (sin instalar nada: usa Chrome; los originales nunca se modifican).
 *   2) Añade/actualiza aquí el elemento con el mismo id.
 *   3) Copia id, anchos, anchura por defecto y foco a la lista del <script> de <head> en index.html (elige la primera foto antes
 *      de pintar). Una prueba unitaria (tests/unit/app-logic.test.mjs) falla si no coinciden.
 * Solo se precarga la siguiente foto, nunca la colección completa.
 */
export const HERO_PHOTOS = Object.freeze([
  Object.freeze({
    id: 'roja',
    src: 'img/home/hero-roja-960.webp',
    srcset: 'img/home/hero-roja-640.webp 640w, img/home/hero-roja-960.webp 960w, img/home/hero-roja-1280.webp 1280w',
    width: 960,
    height: 480,
    position: '50% 33%',
    alt: 'Nosotros dos, muy juntos, mirando a la cámara',
  }),
  Object.freeze({
    id: 'ladrillo',
    src: 'img/home/hero-ladrillo-960.webp',
    srcset: 'img/home/hero-ladrillo-640.webp 640w, img/home/hero-ladrillo-960.webp 960w, img/home/hero-ladrillo-1280.webp 1280w',
    width: 960,
    height: 480,
    position: '50% 50%',
    alt: 'Nosotros dos en un selfi: ella con la capucha puesta y él con gorra',
  }),
  Object.freeze({
    id: 'cumple',
    src: 'img/home/hero-cumple-960.webp',
    srcset: 'img/home/hero-cumple-640.webp 640w, img/home/hero-cumple-960.webp 960w',
    width: 960,
    height: 480,
    position: '50% 50%',
    alt: 'Nosotros dos, abrazados, sentados a la mesa',
  }),
  Object.freeze({
    id: 'abrazo',
    src: 'img/home/hero-abrazo-896.webp',
    srcset: 'img/home/hero-abrazo-640.webp 640w, img/home/hero-abrazo-896.webp 896w',
    width: 960,
    height: 480,
    position: '50% 50%',
    alt: 'Nosotros dos, abrazados bajo las capuchas, él sacando la lengua',
  }),
  Object.freeze({
    id: 'perrito',
    src: 'img/home/hero-perrito-960.webp',
    srcset: 'img/home/hero-perrito-640.webp 640w, img/home/hero-perrito-960.webp 960w, img/home/hero-perrito-1280.webp 1280w',
    width: 960,
    height: 480,
    position: '50% 50%',
    alt: 'Ella sonriendo, abrazada a un perrito peludo',
  }),
  Object.freeze({
    id: 'lengua',
    src: 'img/home/hero-lengua-960.webp',
    srcset: 'img/home/hero-lengua-640.webp 640w, img/home/hero-lengua-960.webp 960w, img/home/hero-lengua-1280.webp 1280w',
    width: 960,
    height: 480,
    position: '50% 50%',
    alt: 'Ella haciendo un gesto divertido con la lengua',
  }),
  Object.freeze({
    id: 'beso',
    src: 'img/home/hero-beso-960.webp',
    srcset: 'img/home/hero-beso-640.webp 640w, img/home/hero-beso-960.webp 960w',
    width: 960,
    height: 480,
    position: '50% 50%',
    alt: 'Ella dándole un beso a un perrito dentro de un carro',
  }),
  Object.freeze({
    id: 'nariz',
    src: 'img/home/hero-nariz-960.webp',
    srcset: 'img/home/hero-nariz-640.webp 640w, img/home/hero-nariz-960.webp 960w',
    width: 960,
    height: 480,
    position: '50% 50%',
    alt: 'Un perrito blanco muy cerca de ella, mejilla con mejilla',
  }),
]);

/** Ritmo de la rotación: cada foto se ve entre 10 y 12 s (se sortea) y el fundido dura 1,8 s. */
export const HERO_ROTATION = Object.freeze({ visibleMs: Object.freeze([10000, 12000]), fadeMs: 1800 });

/**
 * Foto impresa (Polaroid) de «Palabras para mi niña» en Inicio. Recuerdos nuestros SIN fecha: se muestran cuando el día elegido no tiene una foto
 * real propia (esa sale de la galería, ver app/home/polaroid.js) y nunca se presentan como «de ese día». Cada elemento: id, src (480), srcset,
 * width/height (proporción casi cuadrada 10:11), position (punto focal) y alt honesto. Los archivos salen de `node tools/build-assets.mjs polaroid`
 * (lista POLAROID_FOTOS) con fotos YA públicas del repositorio. Los ids que coinciden con HERO_PHOTOS son la MISMA foto: Inicio nunca muestra la misma
 * en las dos a la vez. No entra ninguna foto privada ni íntima.
 */
const polaroid = (id, alt, position = '50% 40%', widths = [320, 480]) => Object.freeze({
  id,
  src: `img/home/polaroid-${id}-480.webp`,
  srcset: widths.map((w) => `img/home/polaroid-${id}-${w}.webp ${w}w`).join(', '),
  width: 480,
  height: 528,
  position,
  alt,
});
export const POLAROID_PHOTOS = Object.freeze([
  polaroid('roja', 'Nosotros dos, muy juntos, mirando a la cámara'),
  polaroid('ladrillo', 'Nosotros dos en un selfi: ella con la capucha puesta y él con gorra'),
  polaroid('cumple', 'Nosotros dos, abrazados, sentados a la mesa'),
  polaroid('abrazo', 'Nosotros dos, abrazados bajo las capuchas, él sacando la lengua'),
  polaroid('perrito', 'Ella sonriendo, abrazada a un perrito peludo'),
  polaroid('lengua', 'Ella haciendo un gesto divertido con la lengua'),
  polaroid('beso', 'Ella dándole un beso a un perrito dentro de un carro'),
  polaroid('nariz', 'Un perrito blanco muy cerca de ella, mejilla con mejilla'),
  polaroid('carcel', 'Nosotros dos asomados entre unos barrotes de madera'),
  polaroid('capucha', 'Ella con la capucha puesta, mirando a la cámara bajo un cielo azul'),
]);

/**
 * ¿Puede el Polaroid buscar una foto REAL del día elegido en la galería? Es UNA consulta pequeña de solo lectura por fecha (con sesión guardada, tras el
 * primer pintado y en caché). Si se prefiere que Inicio no consulte nunca la tabla de fotos, ponlo en false: el Polaroid solo alternará los recuerdos.
 */
export const POLAROID_DAY_PHOTOS = Object.freeze({ enabled: true });

/** Ritmo de los recuerdos del Polaroid: cambian despacio (26–34 s, la primera vez a los 14–20 s para quedar desfasados de la portada) con un fundido de 0,9 s. */
export const POLAROID_ROTATION = Object.freeze({ visibleMs: Object.freeze([26000, 34000]), firstMs: Object.freeze([14000, 20000]), fadeMs: 900 });

/** Primera foto de la lista (valor de reserva para quien solo necesite una). */
export const HERO_PHOTO = HERO_PHOTOS[0];

/**
 * Fecha efectiva del contador "nuestro tiempo juntos": 11 de enero de 2026, 23:11, hora de Colombia (UTC-5).
 * NO cambiar sin autorización: es el dato que cuenta nuestra historia.
 */
export const COUPLE_START = '2026-01-11T23:11:00-05:00';

/** Primer capítulo de las cartas (el calendario original de 365 días). Fecha local [año, mesIndex, día]. */
export const LETTERS_CHAPTER_ONE = Object.freeze({ start: [2025, 10, 17], days: 365 });

/** Segundo capítulo: del 17-nov-2026 al 16-nov-2027 (365 días). Independiente del primero: no lo reemplaza ni lo recorta. */
export const LETTERS_CHAPTER_TWO = Object.freeze({ start: [2026, 10, 17], days: 365 });

/**
 * Publicación de los textos del segundo capítulo (ver app/letters/chapter-two.js). Activo desde el 5-dic-2026 el camino PRIVADO (`table: true`):
 * los 607 textos aprobados viven en Supabase y cada uno se lee solo desde su fecha. Con `url: null` y `table: false` no se pediría nada.
 *   table: true  → PRIVADO (recomendado): tabla chapter_two_texts, solo vuestras cuentas y solo lo que ya llegó (sql/segundo-capitulo.sql).
 *   url          → archivo público liberado (tools/release-segundo-capitulo.mjs): cualquiera que lo descargue puede leerlo.
 */
export const CHAPTER_TWO_RELEASE = Object.freeze({ url: null, table: true });

/**
 * Textos de siempre en modo privado: con `enabled: true` se leen del cajón privado `contenido` con vuestra sesión (sql/privacidad-archivos.sql
 * y tools/export-private-content.mjs) y la copia publicable ya no incluye content/historico/. Apagado: se leen de content/historico/ como hoy.
 */
export const PRIVATE_TEXTS = Object.freeze({ enabled: false, bucket: 'contenido', folder: 'historico' });

/**
 * Carta de bienvenida que se abre sola sobre Inicio a quien la recibe (app/experiences/welcome.js). null = no hay ninguna: no se pide ni un archivo.
 * Activada el 5-dic-2026 con autorización del autor (docs/audio-privado.md). Para retirarla: null.
 */
export const WELCOME_ID = 'carta-bienvenida';

/** Supabase. La clave "publishable" es pública por diseño; la seguridad real es RLS. En las vistas previas locales `url` es la barrera. */
const SUPABASE_PROJECT = 'https://zimiyyxsomgovctbnhdy.supabase.co';
export const SUPABASE = Object.freeze({
  projectUrl: SUPABASE_PROJECT,
  url: ENV.supabaseUrl || SUPABASE_PROJECT,
  publishableKey: 'sb_publishable_nzy_iz8qh-aGq_9u5-QQgQ_lLoh0QwI',
  projectRef: 'zimiyyxsomgovctbnhdy',
  storageKey: 'sb-zimiyyxsomgovctbnhdy-auth-token',
});

/** Librerías externas cargadas bajo demanda (la integridad SRI se define en services/vendor.js). */
export const CDN = Object.freeze({
  leafletJs: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  leafletCss: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  heic2any: 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js',
});
