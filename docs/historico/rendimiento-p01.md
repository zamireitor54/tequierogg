# Rendimiento de ZAMGE — misión P01 (rama `zamge-2.0-performance`, nacida de `43b67df`)

Informe de ingeniería: qué se midió, qué causaba la lentitud, qué se corrigió y qué queda. Todo con datos simulados salvo dos sondas **de solo lectura** al
Storage real (ver `docs/photo-architecture.md`). Nada de push, merge, despliegue, migración ni escritura en Supabase.

## 0. Resumen en diez líneas

1. **Entorno de desarrollo**: durante toda la misión el equipo estuvo al **100 % de CPU y con 0,4–2,8 GB libres de 31 GB** (memoria comprometida 65–68 GB de 76–81 GB):
   VS Code (≈ 12–14 GB privados), una máquina virtual (≈ 5–9 GB), ≈ 25 procesos de Claude (≈ 9,5 GB), ≈ 35 procesos del Chrome del usuario (≈ 6,5 GB) y decenas de
   procesos de Chrome/Node de pruebas de varias sesiones. Con esa presión, Chrome tardó **minutos en arrancar** y las pruebas dieron falsos fallos. Es una causa
   independiente de la aplicación que el usuario percibe como «ZAMGE lento incluso en mi computador».
2. **Aplicación — Universo** (en reposo, régimen estable, base y nuevo seguidos): escritorio **57–60 → 12–19 fotogramas principales/s** y **278–296 → 82–104 ms/s**; móvil
   (CPU ×4) **57–58 → 0–8 fotogramas/s** y **588–617 → 12–75 ms/s** (−90 % o más).
3. **Aplicación — Cartas**: un degradado de texto animado sin fin repintaba el título en el hilo principal (≈ 200 recálculos de estilo/s, ≈ 400 ms/s con CPU ×4). Quitado.
4. **Aplicación — mosaico de Recuerdos a escala** (pares base/nuevo seguidos): **3000 recuerdos, escritorio: 36,8 → 59,9 fps, p99 217 → 17 ms, layout 22,7 → 3,2 s**;
   **1000 recuerdos, móvil CPU ×4: 33,8 → 56,8 fps, p99 117 → 34 ms, layout 12,3 → 3,8 s**. Sin el arreglo el layout crecía de forma cuadrática (3,5 s → 25 s al triplicar).
5. **Fotos**: las 54 fotos reales pesan **14,3 MB en total (mediana 0,15 MB)**: la descarga de originales no explica la lentitud actual (hipótesis inicial **descartada**),
   pero un fallo aislado de una miniatura apagaba las miniaturas de **toda la app durante 24 h** (arreglado) y el visor abría y precargaba vecinas con el **original**
   (hasta 4,5 MB) de las fotos históricas (arreglado). Lugares descargaba el original de **todas** las fotos a la vez (arreglado).
6. **Uso prolongado**: 108 navegaciones por todas las vistas **sin fuga apreciable** (nodos +17, escuchas estables, heap 2,8→3,1 MB). La pérdida de fluidez con el tiempo
   viene del coste continuo de ciertas vistas (Universo, Cartas) y del entorno, no de fugas de navegación.
7. **Service worker**: solo gestiona notificaciones push; no intercepta peticiones (coste 0, nada que invalidar).
8. **No verificado**: dispositivos reales (CPU/GPU/memoria de un teléfono), Safari/iOS, plan y facturación de Supabase, `localStorage` del navegador del usuario.
9. **Cambios en archivos compartidos con la otra sesión** (para integrar): ver §7. Todo en commits locales pequeños.
10. **Recomendaciones para Universo 2.0**: §8.

## 1. Método (laboratorio reproducible, `tests/perf/`)

- Servidor de imágenes HTTP local (con `Range`, CORS, `Cache-Control`) y **fotos de 12 MP reales** generadas con `tools/perf/make-fixtures.py` + derivados WebP/AVIF/JPEG.
  Colecciones simuladas de 54 a 3000 recuerdos repartidos en años. Perfiles: escritorio, móvil gama media (CPU ×4) y baja (CPU ×6); red real de Chrome (`emulateNetworkConditions`).
- Métricas **independientes de la carga del equipo** (tiempo de tareas/scripts/layout/estilos del hilo principal, conteo de layouts y recálculos, bytes, nodos, escuchas,
  memoria del proceso) y, aparte, fotogramas (sensibles a la carga: siempre con la carga de CPU del equipo registrada). Trazas de Chrome (`Tracing`) con desglose por evento y
  **motivos de no-composición de cada animación** (`compositeFailed`, decodificados).
- Un solo Chrome a la vez, con **candado compartido** con la sesión de diseño (`ZAMGE_SHARED_CHROME_LOCK`) y modo ligero (`LAB_CHROME_FLAGS`).
- Escenarios: `gallery-scroll.mjs` (mosaico), `views.mjs` (reposo por vista y uso prolongado), `viewer-nav.mjs` (visor), `universe-ab.mjs` y `diag-universe.mjs` (A/B y diagnóstico),
  `formats.mjs`, `shots-compare.mjs` (capturas comparables). Línea base: copia exacta de `43b67df` en `tests/e2e/.out/perf/base-43b67df`.

## 2. Entorno vs aplicación

| Qué | Evidencia | Quién lo causa |
|---|---|---|
| Memoria casi agotada | RAM libre 0,4–2,8 GB; comprometida 65–68 GB de 76–81 GB | Entorno (VS Code, VM, Claude, Chrome, otras sesiones) |
| CPU al 100 % | muestras de `os.cpus()` durante todas las mediciones | Entorno |
| Chrome tarda minutos en arrancar; pruebas inestables | arranques de ≈ 100 s; un proceso de prueba colgado 20 min | Entorno |
| Universo en reposo satura un núcleo | 620 ms/s (desktop), ≈ 1 400 ms/s (CPU ×4) | **Aplicación** (corregido) |
| Cartas repinta sin parar | 198 recálculos de estilo/s, 397 ms/s (CPU ×4) | **Aplicación** (corregido) |
| Mosaico a escala | 18 fps con 1000 recuerdos (CPU ×4) | **Aplicación** (corregido) |

Con 54 fotos reales, Inicio y Recuerdos en reposo cuestan 5–40 ms/s (desktop/móvil): **no son lentos por sí mismos**. La sensación de lentitud del usuario es la suma de
(a) un equipo saturado, (b) Universo y Cartas en pantalla y (c) lo que ocurrirá al crecer la colección.

## 3. Resultados antes → después (misma máquina, mismos escenarios)

### 3.1 Universo en reposo (hilo principal; 12 s de asentamiento, ventana de 10 s, base y nuevo CONSECUTIVOS, dos repeticiones)

| Perfil | Fotogramas principales por segundo (antes → después) | Hilo principal, ms/s (antes → después) |
|---|---|---|
| Escritorio | 57,2 / 60,1 → 18,9 / 11,9 | 278 / 296 → 104 / 82 |
| Móvil, CPU ×4 | 56,6 / 58,5 → 7,8 / 0 | 588 / 617 → 75 / 12 |

(En las primeras mediciones, con el equipo más saturado, la base llegaba a ≈ 122 fotogramas/s y ≈ 620 ms/s en escritorio y ≈ 1 400 ms/s en móvil: el recuento de fotogramas
depende de la carga del equipo; la comparación válida es la emparejada. Layouts por segundo: 225 → 1,6.)

Causas (todas comprobadas con `compositeFailed` y A/B deterministas; sin JavaScript por fotograma):
`nsPsProgress` animaba `width` (layout); los parpadeos de opacidad con `var()`/`calc()` en los keyframes **no se componen** (corrían en el hilo principal);
las estrellas «hoy»/«activa» combinaban entrada + pulso sobre la misma propiedad y con `!important`; el halo tenía entrada y respiración sobre el mismo elemento (la segunda
nacía «incompatible»); `drop-shadow` por estrella creaba una superficie de filtro por estrella. Arreglos en `css/nightsky.css` y `js/nightsky.js` (aspecto verificado con capturas
base/nuevo con la rotación pausada).

### 3.2 Mosaico de Recuerdos (`gallery-scroll.mjs`, derivados pequeños, recorrido completo; pares base/nuevo CONSECUTIVOS)

| Escenario | fps | p99 de fotograma | Fotograma máx. | Fotogramas > 50 ms | Layout | Tareas del hilo principal |
|---|---|---|---|---|---|---|
| 3000 recuerdos, escritorio — antes | 36,8 | 217 ms | 484 ms | 209 | 22,7 s | 57,5 s |
| 3000 recuerdos, escritorio — **después** | **59,9** | **17 ms** | **83 ms** | **1** | **3,2 s** | **22,2 s** |
| 1000 recuerdos, móvil CPU ×4 — antes | 33,8 | 117 ms | 600 ms | 248 | 12,3 s | 51,6 s |
| 1000 recuerdos, móvil CPU ×4 — **después** | **56,8** | **34 ms** | **184 ms** | **20** | **3,8 s** | **32,0 s** |
| 200 recuerdos con originales de 12 MP (plan B), móvil: antes → después | 52,2 → 55,1 (repetición previa: 48,8 → 44,3) | 66,7 → 50,2 ms (117 ← 83 en la repetición previa) | 183 → 134 ms | 11 → 9 | 1,0 → 0,7 s | 10,0 → 9,1 s |

En las primeras mediciones sueltas (equipo al 100 % de CPU) se vio 18 → 87 fps con 1000 recuerdos en móvil y 53 → 138 fps con 3000 en escritorio: **orientativas**, no emparejadas.
Megapíxeles decodificables con 1000 recuerdos: 681 → 51 MB; con 3000: 3 486 → ≈ 134 MB.

Causas: (1) alternar la clase `is-gentle` del contenedor invalidaba el estilo de **todas** las tarjetas (selector descendiente); (2) el DOM no tenía tope (≈ 32 nodos por tarjeta; 95 000
con 3000) y cada pasada de layout crecía con él. Arreglos en `app/gallery/grid.js` (§7). Con 200 recuerdos el mosaico ya cabe entero en el DOM: no hay mejora (lo que domina es decodificar
los originales, que no es el caso del proyecto real).

**Defecto propio detectado y corregido durante la misión**: mi primera versión de la transición suave reprogramaba un único temporizador de limpieza en cada pasada de layout; durante
una ráfaga continua nunca se ejecutaba y las tarjetas movidas conservaban la transición (350 000 recálculos de estilo en una medición). Ahora la limpieza es por pasada y con sello por
tarjeta; el par final lo confirma (22 000 recálculos).

### 3.3 Fotos

Ver `docs/photo-architecture.md`. Lo medido: Lugares ya no pide el original de todas las fotos a la vez; el visor abre fotos históricas con una transformación de visualización
(centenas de KB en vez de hasta 4,5 MB); el plan B de miniaturas ya no se activa por un fallo aislado.

### 3.4 Reposo por vista y visor

**Reposo por vista** (ms/s del hilo principal; ventana de 7 s tras 3 s de asentamiento; `views.mjs --mode=idle`):

| Vista | Escritorio antes → después | Móvil CPU ×4 antes → después |
|---|---|---|
| Inicio | 5,3 → 6,0 | 40,7 → 21,9 |
| Recuerdos | 3,6 → 1,4 | 20,4 → 14,9 |
| **Cartas** | **71,3 → 0,1** | **396,6 → 2,3** |
| Más / Tiempo / Experiencias / Ajustes | ≤ 7 → ≤ 2,4 | ≤ 17 → ≤ 20,7 |
| Lugares | 66,1 → 61,6 | 3,9 → 22,1 (variación de la carga del equipo; sin cambio de código en reposo) |
| Universo | ver §3.1 (esta tabla incluye la pasada única del brillo del título y fases transitorias) | ver §3.1 |
| Inicio tras visitar Universo (sin recargar) | 5 → 3,6 | 22,6 → 17,7 (sin coste residual) |

**Visor** (`viewer-nav.mjs`, móvil CPU ×4, 54 fotos con mezcla realista, 10 % con derivados v2; base y nuevo consecutivos):

| Medida | Antes | Después |
|---|---|---|
| Diálogo visible desde el toque | 419 ms | 278 ms |
| 25 flechas seguidas: bytes de imagen | 12,34 MB | **3,22 MB** (−74 %) |
| 25 flechas seguidas: peticiones | 51 | 69 (más transformaciones pequeñas en vez de pocos originales grandes) |
| 12 aperturas/cierres: deriva de nodos / escuchas | +24 / 0 | +42 / 0 (sin fuga) |

(Una sola ejecución por celda: los tiempos de apertura son orientativos; los bytes no dependen de la carga.)

### 3.5 Pruebas funcionales sobre el código final

| Suite | Resultado |
|---|---|
| `node --test "tests/unit/*.test.*"` | 193/193 |
| `tests/e2e/gallery.mjs` | 398/398 (versión intermedia) y 397/398 sobre el código final: falla solo «CLS < 0,05» con 0,058; ese CLS varía de 0 a 0,09 **también en el código base** (0,067 y 0,093 en mis ejecuciones base): la comprobación es marginal y ruidosa, no una regresión |
| `tests/e2e/gallery-viewer.mjs` | 191/191 |
| `tests/e2e/gallery-store.mjs` | 51/51 |
| `tests/e2e/behavior.mjs` | 101/101 |
| `tests/e2e/layout.mjs` (9 rutas × 9 anchos) | 648 comprobaciones, 0 problemas |
| `tests/e2e/gallery-window.mjs` (nueva) | 15/15 |
| `node tools/sync-icons.mjs --check` | **falla ya en el commit de partida** `43b67df` (sprite de `index.html` desactualizado): no es de esta misión |

### 3.6 Verificación pareada tras la integración con 03.1 (`34beb67` → `7fe8647`, 2 dic 2026)

Tras integrar P01 en `zamge-2.0` (cherry-pick de los 9 commits; `7fe8647` es el último, y `444c06e` no cambia `app/`), se repitieron las parejas con **base = `34beb67`**
(checkpoint de la sesión de diseño, **sin** P01) frente a **nuevo = `7fe8647`**: la diferencia es solo P01, no 03.1. Misma máquina y **mismo arnés** (el de la copia integrada, con su
simulador de álbumes), base y nuevo **consecutivos**, un solo Chrome (candado compartido con la sesión de diseño) y `LAB_CHROME_FLAGS="--renderer-process-limit=1 --disable-extensions"`.

**El equipo estaba cargado**: 1,8–2,3 GB libres de 31 GB y la CPU ocupada entre el 53 % y el 74 % antes de cada corrida (procesos ajenos: `vmmem`, VS Code, otros `npm test`). Los valores
absolutos salen inflados; **solo valen las diferencias entre pares**. **Veredicto: ninguna regresión atribuible a P01 en estas medidas.**

**Mosaico de Recuerdos** (`gallery-scroll.mjs`; una pareja por celda, n = 1 por lado; misma dirección que las parejas de §3.2 sobre `43b67df`):

| Escenario | fps | p99 | fotogramas > 50 ms | tareas | layout (nº) | estilos (nº) | scripts | CPU del renderizador |
|---|---|---|---|---|---|---|---|---|
| 3000, escritorio, derivados v2 | 42,1 → **59,9** | 100 → **17,1 ms** | 152 → **1** | 47,7 → **13,8 s** | 12,0 s (6292) → **2,1 s** (8754) | 4,3 s (16 710) → 3,3 s (22 980) | 1,29 → 1,38 s | 58,0 → 23,0 s |
| 1000, móvil CPU×4, derivados v2 | 41,0 → **58,5** | 99,9 → **17,1 ms** | 178 → **19** | 45,9 → **23,4 s** | 8,6 s (2765) → **2,8 s** (3735) | 6,2 s (12 266) → 6,6 s (14 979) | 2,13 → **2,94 s** | 78,8 → 73,4 s |
| 200, móvil CPU×4, transformaciones caídas (plan B) | 57,4 → 58,0 | 33,6 → 33,5 ms | 5 → 5 | 8,06 → 6,99 s | 0,84 s (643) → 0,60 s (761) | 1,23 s (2841) → 1,41 s (2929) | 0,63 → 0,69 s | 28,7 → 28,2 s |

Límites de esta tabla: (1) la mejora es de **fluidez**, no de consumo total: en 1000/móvil la CPU del renderizador casi no baja; (2) el tiempo de scripts **sube** ≈ 0,8 s en 1000/móvil: es el
coste de la ventana de montaje, que corre en cada scroll (coalescido por `requestAnimationFrame`); (3) el número de layouts y de recálculos de estilo **sube** aunque su tiempo baja, lo más probable
porque con 60 fps se producen más fotogramas y se descartan menos (inferencia, no medida aparte); (4) en 1000/móvil el recorrido llegó a 107 324 px frente a 102 248 px porque ambos paran a
los 60 s; (5) una sola pareja por celda: las cifras exactas son orientativas.

**Universo** (`universe-ab.mjs --frames`, 12 s de asentamiento + 10 s de ventana, dos muestras por lado):

| Perfil | Fotogramas principales/s (base → nuevo) | Tiempo en tareas, ms/s (base → nuevo) |
|---|---|---|
| Escritorio | 59,2 y 60,3 → **20,1 y 8,7** | 202 y 203 → **69 y 51** |
| Móvil (CPU×4) | 57,8 y 60 → **11 y 0** | 386 y 405 → **69 y 5** |

El residuo del «nuevo» son transiciones de entrada y la rotación de estrellas; en régimen estable tiende a 0 (sin animación en el hilo principal que mantenga un fotograma por vsync).

**Fechas y Lugares (las dos comprobaciones de `gallery.mjs` que «bailaron» en la batería integrada)**: son **ruido de carga más una carrera de la propia prueba**, no una regresión. La
prueba pulsa la pestaña nada más haber 4 tarjetas, así que el clic coincide con el revelado inicial del mosaico; con el mosaico asentado, Fechas aparece en ≈ 20 ms en ambas versiones.
Repeticiones **alternadas** base/nuevo (un Chrome por lanzamiento), mediana [mín–máx] y prueba de permutación de medianas (20 000 reordenaciones, semilla fija):

| Métrica | Protocolo | Reps | Base | Nuevo | Δ (p) |
|---|---|---|---|---|---|
| Fechas con 500 recuerdos: tiempo hasta aparecer | el de `gallery.mjs` (clic con 4 tarjetas) | 16 | 449 [313–580] ms | 502 [378–624] ms | +53 ms (p = 0,16) |
| Fechas con 1000 recuerdos | el de `gallery.mjs` | 16 | 440 [32–541] ms | 445 [318–575] ms | +5 ms (p = 0,89) |
| CPU del hilo principal, 500 (tareas / script / layout / estilos) | el de `gallery.mjs` | 16 | 221 / 61 / 14 / 29 ms | 248 / 65 / 15 / 31 ms | +27 (p = 0,32) / +4 (p = 0,07) / +1 (p = 0,04) / +2 (p = 0,08) |
| CPU del hilo principal, 1000 | el de `gallery.mjs` | 16 | 224 / 67 / 14 / 30 ms | 239 / 66 / 14 / 30 ms | todo p > 0,39 |
| Fechas 500 / 1000 con el mosaico asentado (1,5 s) | con asentamiento | 12 | 20 / 21 ms | 19 / 25 ms | sin diferencia (p = 0,35 / 0,20); CPU idéntica |
| Abrir Lugares con 1000 fotos (y Fechas justo después) | el de `gallery.mjs` | 5 | 478 [454–518] ms (129) | 452 [443–583] ms (130) | el nuevo no es más lento |

Lectura: (1) Lugares supera 400 ms **en ambas versiones** con esta carga; (2) la única señal en Fechas es de ≈ +7 ms de CPU (script +4, layout +1, estilos +2) de ≈ 220 ms con 500 recuerdos durante el choque con el
revelado, compatible con la contabilidad por pasada de `syncWindow`, no con el código de Fechas, y por debajo del ruido (con 10 comparaciones, un p = 0,04 aislado es esperable por azar);
(3) con el protocolo de `gallery.mjs`, **una** de 16 repeticiones del nuevo superó 600 ms con 500 recuerdos (máx. 624 frente a 580 en base): el umbral de 600 ms depende de la carga del equipo.
Recomendación para esa prueba (cambio de la sesión de diseño, no de P01): asentar el mosaico antes del clic y medir el clic inmediato solo como dato informativo.

**`harness-selftest` («ninguna petición externa bloqueada»)**: no es efecto de P01. La prueba inserta una fila con `url: 'https://x/y.jpg'` y recarga Inicio cuatro veces; Inicio elige 8 tarjetas al azar
(`Math.random`) entre las 200 filas más recientes, y esa fila es la más reciente, así que a veces se pide y el arnés la bloquea (≈ 15 % por ejecución, estimación). Sonda determinista
(una sola foto `https://x/y.jpg` en la BD): **1 petición bloqueada a `https://x/y.jpg` tanto en base como en nuevo**. Arreglo en la prueba: `simPublicUrl('recuerdos/y.jpg')` en lugar de `https://x/y.jpg`.

**Cómo se hizo** (los scripts de apoyo de Fechas/Lugares y de la sonda no están en el repositorio): copias congeladas con `git archive 34beb67` y `git archive 7fe8647` en una carpeta ignorada, la integrada con
`node_modules` y `tests/e2e/.out/perf-fixtures` enlazadas (junction); se ejecuta **desde la copia integrada** para que ambas versiones usen el mismo arnés, con `--root=<copia base>` para servir la base
(`node tests/perf/gallery-scroll.mjs --label=int-base --root=<base> …` seguido de la misma orden sin `--root`; igual con `tests/perf/universe-ab.mjs`).

## 4. Lo que se descartó con datos

- **Fugas por navegación**: 12 vueltas × 9 vistas sin deriva (nodos 4675 → 4692; heap 2,8 → 3,1 MB; memoria del renderizador estable ≈ 130 MB).
- **Descarga masiva de originales con 54 fotos reales**: 14,3 MB en total.
- **`content-visibility: auto`** en las tarjetas: duplica los fotogramas pero multiplica los layouts (6528 frente a 1061) y empeora al combinarlo con el arreglo de `is-gentle`: descartado.
- **Service worker / caché**: no hay `fetch` en `sw.js`; el HTTP de Storage ya es cacheable (`max-age=3600`, ETag, CDN `HIT`).

## 5. Riesgos y límites de las mediciones

- La máquina estaba saturada: se usan métricas de **tiempo de CPU/conteos** (poco sensibles a la carga) y se repiten los A/B; los fotogramas por segundo son orientativos.
- Headless Chrome renderiza por software (SwiftShader): los porcentajes de **GPU** no representan a una GPU real; sí lo hacen los conteos (capas, fotogramas principales, layouts).
- CPU ×4/×6 emula un teléfono lento solo en el hilo principal.
- Con la limitación de CPU de Chrome el «% de CPU del renderizador» sale ≈ 100 % siempre (artefacto): se usa el tiempo de tareas.

## 6. Hallazgos pendientes (no implementados; con evidencia en los informes de auditoría)

- **CSS antiguo** (~507 KB, 8 peticiones en 2 niveles por `@import`) se carga completo en Universo, Cartas, Lugares, Cuadernos y Notificaciones, y `nightsky.css` también en
  las vistas que no son el Universo. Propuesta: un paquete único versionado por hash (cada hoja en `@layer legacy`, rutas `url()` reescritas) y `nightsky.css` solo con el Universo.
- **Cuadernos**: `legacy.notes()` arrastra el almacén completo de fotos para obtener el cliente de Supabase, tres consultas en serie por apertura y una espera artificial de hasta 3 s
  (`notes.js:231-235`).
- **Recuerdos**: `store.init()` solo en `show()` y esperando `gallery.css` antes de pintar; sin caché de lectura entre visitas (stale-while-revalidate); 5 módulos (visor,
  formulario, selector, diálogo de sesión, confirmación; 143 KB) importados de forma estática.
- **Inicio**: pide 200 filas con `caption`; sin `preconnect` a Supabase.
- **Lugares**: `backdrop-filter` en la tarjeta del mapa y el pie; Leaflet vivo con la vista oculta.
- **Mosaico**: desmontar también los **nodos** detrás de un tope de reserva (hoy se retiran del DOM pero siguen referenciados) y unificar el recuento de capas.

## 7. Registro de archivos modificados y notas de integración

Commits en `zamge-2.0-performance` (cada uno revertible). Archivos que **también toca la sesión de diseño (03.1)**: `app/gallery/grid.js`, `app/gallery/image-service.js`,
`tests/e2e/lib/harness.mjs`. Los demás son legado o nuevos.

| Archivo | Cambio | Riesgo de integración |
|---|---|---|
| `app/gallery/grid.js` | (a) `layout()`: transición suave **en línea** en las tarjetas que se mueven (adiós a `is-gentle` del contenedor; la regla CSS queda sin uso); (b) ventana de montaje: `syncWindow`, `attachEntry`, `tailRef`, `onScroll`, campos `attached`/`pinUntil` en cada entrada, `metrics().attached`, `revealItem/getCard` montan la tarjeta; constantes `WINDOW_*`, `GENTLE_*` | **Alto**: la otra sesión añade una rama temprana en `createMasonry` (modo adaptable ≤ 8) y cambió orden de revelado/información. Reaplicar (a) y (b) sobre su versión final (hunks pequeños y comentados `P01`) |
| `app/gallery/image-service.js` | `viewSources`: transformación de visualización para históricas (+ `viewTransform`); `derivativeUrl` delega en `services/photos.js`; `transformFailed(url)`; `__resetForTests` | Medio (`cardSources` no se tocó) |
| `app/services/photos.js` | plan B por evidencia (3 fallos distintos, 30 min, restablece al éxito), `resetThumbSupport`, `isV2Url`, `v2DerivativeUrl` | Bajo |
| `app/home/home.js` | usa `v2DerivativeUrl`; pasa la URL al plan B | Bajo |
| `app/services/legacy.js` | puente `window.zgPhotoSrc`; `?v=zg4` | Bajo |
| `js/printGallery.js` | solo foto actual y siguiente piden imagen | Bajo (legado) |
| `js/nightsky.js`, `css/nightsky.css` | animaciones del Universo (§3.1) | Bajo (legado; no tocado por la otra sesión salvo `js/map.js`) |
| `app/design-system/legacy-bridge.css` | títulos con degradado sin animación infinita | Bajo |
| `tests/e2e/lib/{harness,mock-supabase}.mjs` | `cdpPort`, origen local `passthrough`, `LAB_CHROME_FLAGS`, gancho `imageStore` (aditivos) | Bajo |
| `tests/perf/**`, `tools/perf/**`, `docs/performance.md`, `docs/photo-architecture.md` | nuevos | Ninguno |

**Excepción deliberada en Inicio (2026-12-03, foto impresa del mensaje):** con sesión guardada, `app/home/polaroid.js` puede hacer UNA consulta de solo lectura por fecha elegida (`photos?select=id,url,date,caption&date=gte.D&date=lt.D+1&order=created_at.asc&limit=6`: un día, 6 filas, 4 columnas), después del primer pintado y en un momento libre; sin sesión no hay ninguna, y nunca se consulta un día futuro. Inicio sigue sin descargar la galería ni imágenes fuera de `/img/` (`tests/e2e/home.mjs` lo vigila). Sus 20 derivados `img/home/polaroid-*-{320,480}.webp` solo se piden cuando la foto se va a mostrar (la siguiente se descarga y decodifica antes del fundido).

Tras fusionar con la rama de diseño: regenerar estilos (`node tools/build-css.mjs`), ejecutar `node --test "tests/unit/*.test.*"`, `tests/e2e/gallery.mjs`,
`gallery-viewer.mjs` y repetir `tests/perf/run-after.sh` para la validación conjunta.

**Estado de integración (2 dic 2026):** la sesión de diseño integró los 9 commits en `zamge-2.0` por cherry-pick (`321b5c5` → `7fe8647`). Siete son idénticos a los originales; en los otros dos solo cambió el contexto:
el del arnés (`harness.mjs`) y el de `grid.js`, fundido con `isFew`, `srcW`, `mode` y `revealN` de 03.1 conservando `syncWindow`, `attachEntry`, `getCard` y `metrics().attached`. Verificación pareada en §3.6.

## 8. Recomendaciones técnicas para Universo 2.0

- **Regla de oro**: solo `opacity` y `transform`, con keyframes **literales** y **una animación por propiedad y elemento**; sin `!important` sobre propiedades animadas; sin `filter`
  ni `backdrop-filter` animados ni un `filter` por estrella (usar `box-shadow` en círculos o un solo degradado).
- **Elegir tecnología por medición**: con ≈ 130 estrellas y ≈ 400 nodos el coste está en el número de capas, no en el DOM. Un único **Canvas 2D** para las estrellas de fondo y
  decorativas (un solo bucle, `requestAnimationFrame` pausado al ocultarse, ≈ 4 ms/s) deja el DOM solo para las estrellas interactivas (fotos/mensajes). WebGL no compensa a esta escala.
- **Presupuesto**: ≤ 30 capas compuestas, ≤ 10 fotogramas principales por segundo en reposo, 0 layouts en reposo (medible con `tests/perf/universe-ab.mjs --frames` y `diag-universe.mjs`).
- **Ciclo de vida**: `show()/hide()` que pausen el bucle y los temporizadores (estrella fugaz, historia estelar) y dejen de escuchar `resize`/galería al salir.

## 9. Cómo repetir las mediciones

```
python tools/perf/make-fixtures.py                       # una vez (carpeta ignorada por git)
export ZAMGE_SHARED_CHROME_LOCK=<carpeta compartida>     # opcional: candado común con otras sesiones
export LAB_CHROME_FLAGS="--renderer-process-limit=1 --disable-extensions"   # opcional: poca memoria
bash tests/perf/run-baseline.sh <etiqueta> <raiz>        # mosaico
bash tests/perf/run-views.sh <etiqueta> <raiz>           # reposo por vista y uso prolongado
bash tests/perf/run-after.sh <etiqueta> [raiz-base]      # matriz completa antes/después
node tests/perf/universe-ab.mjs --frames --ms=10000      # A/B del Universo con conteo de fotogramas principales
```
