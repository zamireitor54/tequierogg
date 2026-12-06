# Originales

Imágenes maestras que **no se publican ni se sirven** (la lista de archivos públicos está en `server/public-files.js`). No se recortan, no se
recomprimen y no se borran: de ellas salen las copias ligeras.

| Archivo | Uso |
|---|---|
| `marca/Logo Zamge.png` | Fuente del logotipo, iconos y favicon (`img/brand/`) |
| `marca/zg-chrome-logo.png` | Logo ilustrado (1536×1024, 2,7 MB). `img/zg-chrome-logo.png` es su copia de 512 px (43 KB), porque la versión publicada anterior pide esa ruta |
| `documentos/certificado_adopcion_perro_ilustrado_verde.png` | Certificado ilustrado de la versión anterior. La aplicación actual no lo muestra; es un recuerdo |

Regenerar las copias: `node tools/build-assets.mjs` (o un grupo: `brand`, `home`, `polaroid`, `compat`). Requiere Chrome.

Las fotos de `img/` (`img N.jpg`, `mini_nina.jpg`) siguen allí: son la fuente de la portada y ya formaban parte de la versión publicada.
