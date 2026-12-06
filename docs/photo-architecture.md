# Arquitectura fotográfica de ZAMGE (misión P01 de rendimiento)

Todo lo de aquí sale de código leído, de mediciones en el laboratorio (`tests/perf/`, datos simulados) y de **dos sondas de solo lectura al Storage real**
(`tools/perf/probe-storage-*.mjs`: lectura anónima con la clave pública del sitio, `HEAD`/`GET` parcial, sin descargar fotos, sin guardar URLs ni
identificadores). No se escribió, subió ni borró nada real. Lo que no se pudo verificar está marcado **«no verificado»**.

## 1. Cómo son hoy las fotos reales (sondas de solo lectura, 2 dic 2026)

| Dato | Valor |
|---|---|
| Fotos en la tabla | 54 (48 con URL pública legible en la muestra completa) |
| Peso total de los originales | 14,3 MB (media 0,30 MB; mediana 0,15 MB; p90 0,27 MB) |
| Por encima de 1 MB / 2 MB / 4 MB | 3 / 1 / 1 (la mayor: 4,49 MB) |
| Tipos | 47 JPEG, 1 PNG; ninguna foto con derivados `v2-` todavía |
| `GET` real del original | `Cache-Control: public, max-age=3600`, `ETag`, `Accept-Ranges`; revalidación → `304`; CDN `HIT` (el `HEAD` anuncia `private, no-cache`, pero el `GET` real no) |
| `/render/image/public/…` | **Disponible**: `200 image/webp`, `public, max-age=3600`, `Vary: Accept`, `MISS` la 1.ª vez y `HIT` después. 96 px ≈ 0,8 KB; 480 px ≈ 4–13 KB, incluso para la foto de 4,49 MB |

Conclusiones honestas:

1. **Mi hipótesis inicial era falsa.** Las fotos históricas no son, en general, originales de teléfono de 3–5 MB: la mayoría ronda los 150 KB (el equipo ya las
   comprimía o venían de otra vía). La descarga de originales **no** explica por sí sola la lentitud actual con 54 fotos. Sí importa para las 3 fotos pesadas, para
   el crecimiento futuro (una foto nueva de móvil pesa 3–5 MB) y cuando el plan B de miniaturas se activa por error (ver §4).
2. Las **transformaciones de Supabase funcionan** hoy (función de pago; se factura por imagen de origen distinta y mes: ver §6, hay que revisar el plan en el panel).
3. Las fotos nuevas de 2.0 suben el original y dos derivados WebP (`v2-<op>-1440.webp`, `-480.webp`); aún no hay ninguna en producción.

## 2. Recorrido de una foto y cadena de resolución

```
subida 1.0 (galería antigua)  → original sin redimensionar (solo HEIC→JPEG)          [histórico]
subida 2.0 (upload-service)  → original + v2-<op>-1440.webp + v2-<op>-480.webp       [fotos nuevas]

URL de pantalla = primera disponible de:
  1) derivado propio v2 (el escalón más cercano por encima)
  2) transformación de Supabase /render/image (contain: nunca recorta), por escalones, SOLO si el servicio está verificado (plan B, §4)
  3) el original (último recurso o «ver original»)
```

La lógica pura vive en `app/gallery/image-service.js` (`cardSources`, `viewSources`, `thumbSource`) y en `app/services/photos.js`
(`fitThumbUrl`, `thumbUrl`, `v2DerivativeUrl`, plan B).

## 3. Escalones y elección por contexto

Escalones: **96 / 240 / 480 / 960 / 1440** (+ 1920 solo para el visor en pantallas anchas). Se elige el menor escalón ≥ (ancho CSS × densidad ≤ 3 × 0,8).

| Contexto | Hoy (implementado) | Escalón |
|---|---|---|
| Tarjeta del mosaico | v2 `-480.webp`; histórica: transformación `contain` por escalones (srcset 1×/2×/3×) | 240–640 |
| Miniatura del visor / confirmaciones | v2 `-480.webp`; histórica: transformación | 96–240 |
| Visor (foto principal y vecinas) | v2 `-1440.webp`; **histórica: transformación `contain` 1440 (1920 en ≥ 1024 px), calidad 82**; original solo como último recurso | 1440/1920 |
| Inicio (portada) | fotos propias `img/home/hero-*.webp` (no consulta la galería); «Momentos que guardamos» se retiró | — |
| Lugares (marco de la foto) | `zgPhotoSrc(item, 240)`: solo foto actual y siguiente (antes, todas con el original a la vez) | 480 |
| Universo (estrellas / tarjeta) | transformación `cover` 96 / 520 | 96 / 520 |
| Original | solo último recurso (o futuro botón «Ver original») | — |

No implementado (propuesto): 96/240/960 como derivados propios de las fotos nuevas (hoy solo 480 y 1440); botón «Ver original» con zoom > 1,5.

## 4. Plan B de miniaturas (qué fallaba y cómo quedó)

Antes, **un solo error** de una transformación (corte de red, imagen demasiado grande, 5xx puntual) mientras ninguna había funcionado en la sesión escribía
`zamge.thumbs=no` y **toda la app** servía originales durante **24 h** (Inicio incluso lo hacía con cualquier error de miniatura). Ahora
(`app/services/photos.js`): el servicio solo se descarta con **3 fallos de URLs distintas y ningún éxito**; la marca caduca a los **30 min**; **un éxito la
restablece al instante**. Pruebas en `tests/unit/gallery-image.test.mjs`. (No se puede comprobar el `localStorage` del navegador del usuario: si hoy valiera `no`,
bastaría con borrarlo o esperar.)

## 5. Formatos (WebP / AVIF / JPEG)

Medidos con 19 fotos de 12 MP derivadas de las fotos públicas del repositorio (`tools/perf/make-fixtures.py`) y Chrome real (`tests/perf/formats.mjs`):

| Derivado | Peso medio / mediana / máx (KB) | Codificar (ms, Pillow) | Decodificar mediana (ms): CPU ×1 · CPU ×4 |
|---|---|---|---|
| WebP 480 (q72) | 20,5 / 17,4 / 41,2 | 45 | 2,2 · 2,8 |
| AVIF 480 (q50) | **12,6** / 9,7 / 26,8 | 40 | 2,0 · 2,6 |
| JPEG 480 (q75, progresivo) | 35,2 / 33,7 / 66 | 4 | 2,2 · 2,9 |
| WebP 1440 | 123,4 / 97,3 / 283,2 | 356 | 13,6 · 15,3 |
| AVIF 1440 | **56,4** / 45,4 / 143,3 | 116 | 10,0 · 11,0 |
| JPEG 1440 | 254,4 / 239,4 / 479,6 | 33 | 19,1 · 24,3 |

AVIF pesa un 39 % menos a 480 px y un 54 % menos a 1440 px que WebP, y decodifica algo más rápido en Chrome de escritorio; JPEG pesa el doble y es el más lento de decodificar a 1440. Límites:
las fotos de prueba tienen poco detalle (derivan de fotos públicas de ≤ 1600 px ampliadas), así que los pesos absolutos son optimistas; la limitación de CPU de Chrome afecta al hilo
principal y no a los hilos del decodificador (cota inferior); no se midió un teléfono real.

Decisión: **WebP** sigue siendo el formato de los derivados **generados en el navegador al subir** (soporte universal desde iOS 14/Chrome 32; ya implementado con `canvas`). **AVIF** gana en peso y no
pierde en decodificación, pero el navegador no puede codificarlo (`canvas.toBlob('image/avif')` no existe): solo es viable en derivados generados **fuera del navegador** (`tools/perf/derive-photos.py`,
Pillow ya lo soporta) con WebP como alternativa, o pidiendo a Supabase que negocie el formato por `Accept` (la respuesta ya trae `Vary: Accept`). Recomendación: mantener WebP para las subidas nuevas y, si
se hace la migración de históricas (§6), generar AVIF + WebP y que el cliente use `<picture>`/`srcset` por tipo; antes, comprobar la fidelidad visual con fotos reales (no verificado). **JPEG progresivo**
solo como último recurso (no se usa).

## 6. Alternativa local a las transformaciones y migración futura (NO ejecutada)

Las transformaciones funcionan, pero cada **imagen de origen** distinta transformada en un mes se factura por encima de la cuota incluida (a la fecha de
escribir esto, 100 en el plan Pro; **revisar el plan real en el panel**: no verificable desde aquí). Con 54 fotos es irrelevante; con miles, no. Alternativa sin
servicios de pago:

1. **Herramienta local** `tools/perf/derive-photos.py`: dada una carpeta de originales, genera los derivados WebP por escalones (nunca amplía, aplica la
   orientación EXIF, elimina metadatos GPS), escribe un `manifest.json` y la lista de objetos de Storage a **crear**. Por defecto solo **planifica** (`--dry-run`);
   con `--write` escribe en una carpeta local. Probada con los fixtures (los derivados pesan ≈ 10 % del original; los originales quedan idénticos por hash).
2. **Convención de nombres** (sin cambio de base de datos): `<carpeta>/<nombre>.<ext>` → `<carpeta>/<nombre>-w<ancho>.webp`; las fotos v2 conservan `-480`/`-1440`.
3. **Subida** (requiere autorización explícita; no implementada): solo **objetos nuevos** (`upsert:false`), nunca tocar originales ni filas, `cacheControl` de 1 año
   (son inmutables), concurrencia 2, idempotente (se puede repetir). Debe ejecutarla la persona propietaria en sesión (RLS), no un script con claves.
4. **Cliente**: una bandera (`PHOTO_VARIANTS.historicFrom`, `null` hasta verificar el relleno) haría que `cardSources`/`viewSources` prefirieran el hermano `-w<ancho>.webp`
   y cayeran a la transformación y al original (cadena de §2). Sin bandera, nada cambia.
5. **Reversión**: borrar los objetos nuevos (ninguno es referenciado por filas) y dejar la bandera en `null`.

## 7. Reglas de memoria y decodificación

- Una foto de 12 MP decodificada ocupa ≈ 48 MB: **nunca** en tarjetas, miniaturas ni vecinas del visor. Con el mosaico montando solo la ventana cercana, los megapíxeles
  decodificables bajaron de 681 MB a 51 MB (1000 recuerdos).
- El visor aparece al instante con la miniatura de la tarjeta (marcador) y mejora a la versión de visualización; solo se precargan las vecinas ±1.
- `decoding="async"`, dimensiones reservadas (`width`/`height`) y proporción conocida evitan saltos de diseño (CLS).

## 8. No verificado

Dispositivos reales (memoria y GPU de un teléfono modesto), `localStorage` del navegador del usuario, plan y facturación de Supabase, latencia real de la primera
transformación (`MISS`) desde Colombia, Safari/iOS, y la fidelidad visual de WebP q70 frente al original en las fotos reales (solo se vio en capturas simuladas).
