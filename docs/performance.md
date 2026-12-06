# Rendimiento

## Presupuesto de Inicio (criterio de aceptación)
< 700 KB comprimidos propios · < 35 peticiones hasta la carga · LCP < 2,5 s · CLS < 0,1 · sin animaciones decorativas infinitas · sin mapa,
galería, Leaflet ni heic2any en la carga inicial · sin errores de consola · sin desbordes a 320–1920 px.

## Estado de Inicio (4-dic-2026)
Perfil de móvil lento (CPU ×4, 4G lento, mediana de 3, textos comprimidos):

| | Peticiones propias | KB | LCP | CLS |
|---|---|---|---|---|
| Código fuente (desarrollo) | 45 | 373 | 2,36 s | 0,035 |
| **Copia publicable compilada** (`npm run build:site`) | **22** (23 en total) | **315** | **1,62 s** | 0,035 |

La compilación (`tools/bundle-site.mjs`: Rollup parte el código por lo que se carga junto y esbuild lo comprime, versiones fijas) solo toca
`dist/site/`: el código fuente, `env.js` y los textos de siempre quedan intactos. Solo sirve publicando con *GitHub Actions* (o la copia
`dist/site/`). `tests/e2e/build.mjs` comprueba el presupuesto (menos de 35 peticiones también con sesión) y que cada sección funciona. Aplazar
descargas hasta después de la medición no cuenta como mejora.

## Reglas
- Imágenes: dimensiones explícitas, `loading="lazy"` fuera de la primera pantalla, derivados pequeños; nunca originales en tarjetas.
- Animar solo `transform`/`opacity` (160–260 ms; excepciones documentadas: portada, Polaroid y sorpresa narrada). Nada en bucle.
- Pausar relojes, observadores y oyentes al ocultar una vista.
- Cargar bajo demanda: vistas, estilos por módulo, librerías externas (`services/vendor.js`).
- Recuerdos monta solo las tarjetas cercanas a la vista (ventana de montaje del mosaico); `tests/e2e/gallery-window.mjs` lo vigila.

## Cómo medir
```bash
npm run test:e2e -- layout letters-measure gallery-window     # presupuestos y fugas básicas
node tests/e2e/perf.mjs [carpeta-del-sitio] [etiqueta] [perfil]   # Inicio, 3 repeticiones; compara contra otra carpeta
```
Laboratorio de más detalle (`tests/perf/`, mide sin aprobar ni suspender): `gallery-scroll.mjs`, `views.mjs`, `viewer-nav.mjs`,
`formats.mjs`, `shots-compare.mjs`, `run-paired.sh`. Fotos de 12 MP para el laboratorio: `python tools/perf/make-fixtures.py` (una vez; salen
a `.artifacts/cache/`). Compara siempre base y nuevo seguidos: con el equipo cargado los números absolutos varían mucho.

## Historia
Informe de la misión P01: `docs/historico/rendimiento-p01.md`. Arquitectura de las fotos: `docs/photo-architecture.md`.

## Peso: proyecto frente a descarga
El tamaño de la carpeta no es lo que descarga quien visita: la descarga de Inicio se mide con el presupuesto anterior. La limpieza de la
carpeta no cambia la descarga salvo donde retiró estilos antiguos (diálogo de notificaciones: ~490 KB de hojas antiguas → ~14 KB).
