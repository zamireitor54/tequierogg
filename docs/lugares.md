# Nuestros lugares 2.0 (`app/places`)

Módulo nativo de la ruta `#/lugares`: el mapa general de nuestros recuerdos. Título «Nuestros *lugares*.», subtítulo «Cada lugar guarda un pedacito de nosotros.».
Sustituye a la antigua vista de mapa (retirada; está en el historial de git, commit `4255d15`).

## Contrato de montaje

`app/places/index.js` exporta por defecto:

```js
{ native: true, title: 'Lugares', layout: 'wide', mount(root, ctx), show(ctx), hide(), unmount(), debugState() }
```

Conexión en `routes.js` (la hace la sesión principal): `{ id: 'lugares', path: '/lugares', title: 'Nuestros lugares', nav: 'lugares', load: () => import('../places/index.js').then((m) => m.default) }`.
La vista no pinta barra de navegación propia. `?place=<nombre>` (`ctx.params.place`) abre ese lugar al cargar.

| Fase | Qué hace |
|---|---|
| `mount` (una vez) | Carga `places.css`, construye el DOM, registra `memory-map:focus-place` y `memory-map:spotlight-photo`, arranca el store de Recuerdos |
| `show` (cada visita) | Suscribe el store, decide modo (escritorio/móvil), crea el mapa **solo si hay lugares con ubicación real** y restaura lo que se miraba |
| `hide` (al salir) | Guarda centro/zoom/lugar/búsqueda/hoja y **destruye** el mapa, los observadores, los temporizadores y la suscripción: no queda nada activo |
| `unmount` | No lo llama el router; libera todo igualmente (listeners de `window`, hoja, DOM) |

## Datos: una sola fuente

- **No hay otra caché ni otro servicio.** Todo sale de `store.getState().items` (`app/gallery/store.js`). `model.js` es una vista **derivada** (se recalcula solo cuando cambia `items`).
- Agrupación por lugar con la **misma regla que el catálogo** (`placeKey`/`cleanPlaceName` de `gallery/places.js`: acentos, mayúsculas y signos finales no separan). El nombre mostrado es la grafía más frecuente (se prefiere la del campo `place`).
- Un **lugar** tiene uno o varios **puntos** (coordenadas redondeadas a ≈11 m). Un mismo nombre con coordenadas distintas **conserva todos sus puntos** (un marcador por punto).
- Coordenadas válidas: `map_lat`/`map_lng` reales o `locationOf(item)`; `(0,0)`, texto o fuera de rango no cuentan. **Nunca se inventan coordenadas ni se geocodifica.**
- **Lugares por ubicar**: nombre con recuerdos pero sin ningún punto. Sin marcador, sin mover el mapa. Un lugar con punto y algún recuerdo sin ubicación sigue en la lista principal; su tarjeta ofrece «Añadir ubicación a N recuerdos».
- Resumen real: «10 lugares · 31 recuerdos» (recuerdos sin lugar ni ubicación solo se cuentan aparte, no aparecen).
- Búsqueda: sin acentos ni mayúsculas, por cualquier parte del nombre, incluye los «por ubicar» (se despliegan solos al buscar).
- Resolución de peticiones externas (`resolveFocus`): id del recuerdo → punto exacto; si no, coordenadas reales (lugar conocido o **punto transitorio**); si no, nombre del lugar **o etiqueta de un punto** («Mosquera» para el lugar «Mosquera 🌳»).

## Eventos (contratos existentes, sin renombrar)

| Evento | Detalle | Efecto |
|---|---|---|
| `memory-map:focus-place` | `{ place, photoId? }` | Selecciona y centra el lugar; con `photoId` el punto exacto de esa fotografía a zoom 16 |
| `memory-map:spotlight-photo` | `{ item }` | Centra el punto real del recuerdo (zoom 16) y destaca su fotografía en la tarjeta; si ningún lugar lo contiene, punto transitorio |
| `superGallery:items` | — | No se escucha aparte: el store ya avisa por su suscripción |

Los oyentes viven en `mount`. Se conserva **siempre la última petición** y se aplica en cuanto hay datos y mapa (nunca se descarta una petición viva); las recibidas con la vista oculta caducan a los 10 s.
«Ver en nuestro mapa» del visor navega a `/lugares`, espera `zg:view-shown` y dispara el evento: funciona sin tocar el visor. El sondeo `window.memoryMapModule?.map` de `gallery/index.js` queda inofensivo (nunca se cumple; termina solo al salir de la vista o a los 15 s) y puede retirarse.

## Interacción

- **Lista ↔ marcador ↔ tarjeta**: elegir en cualquiera centra el mapa, resalta (fila lavanda, marcador rosa con borde morado profundo; si hay dos puntos del mismo nombre, el no elegido queda morado profundo) y abre el detalle: arriba «← Nuestros lugares» (vuelve al listado sin recargar el mapa ni perder zoom, filtros, búsqueda ni posición de la lista; también con Atrás del navegador: una sola entrada de historial, `app/places/place-history.js`) y la X (solo cierra el panel); después nombre, «N recuerdos · última: fecha», puntos del mapa, las fotos que quepan en filas con su proporción natural (`app/places/photo-fit.js`, sin límite de 3 ni «+N») y «Ver recuerdos de este lugar» debajo de las fotos.
- Las miniaturas son enlaces a `#/recuerdos?photo=ID`: **abre el visor existente** y al cerrarlo (`history.back()`) la vista vuelve con el **mismo centro, zoom y selección**. Elegir un lugar nunca abre el visor.
- «Ver recuerdos de este lugar»: `store.clearFilters(); store.openScope({ type: 'place', value })` y navega a `/recuerdos`. Solo con lugares que tienen nombre escrito (`place`).
- Controles: acercar, alejar, ver todos, «Volver al lugar seleccionado» (aparece al alejarse > 64 px o cambiar de zoom). Sin mapa utilizable (cargando/error/sin lugares con ubicación) los controles se ocultan.
- Escape o fondo del mapa quitan la selección.
- **Añadir ubicación**: `ensureAuthed()` → `pickLocation()` existente → confirmación con cuántos recuerdos → `store.updatePhoto(id, { map_location, map_lat, map_lng })` **solo** en los recuerdos de ese lugar que aún no tienen ubicación (se vuelve a comprobar antes de cada escritura: nunca se pisa una ubicación).

## Recorriendo nuestra historia (recorrido automático)

«Una pequeña película de nuestra historia sobre el mapa»: al entrar en Lugares **sin nada elegido** el mapa no se queda quieto. Primero se ve el mapa general (≈ 1,4 s) y después, uno a uno, recuerdos reales: el mapa se mueve suave hasta su punto, su marcador se resalta con un pequeño halo, aparece su foto con su **nombre, lugar, fecha y mensaje original** (`caption`) y, pasados 10–15 s, sigue con otro. Código: `tour-core.js` (puro), `tour.js` (controlador), piezas de `map-controller.js`, `view.js`, `index.js` y `05-tour.css`.

| Qué | Cómo |
|---|---|
| Candidatos | Solo recuerdos **reales con coordenadas reales** (las del modelo derivado de Recuerdos) y con foto. Nunca se inventa ni se geocodifica una ubicación. Los lugares «por ubicar» siguen en el panel para asignarles ubicación |
| Cola | Aleatoria **sin repetir hasta agotar el conjunto**; después se prepara otra ronda que no empieza por el último mostrado. Dos recuerdos seguidos no son del mismo lugar mientras haya alternativa (varios lugares, momentos y fotos); historial acotado (60) para «anterior» |
| Permanencia | 10 s con mensaje corto o sin mensaje, hasta 15 s con mensaje largo (≥ 300 caracteres), más lo que dure el movimiento. Un solo `setTimeout` encadenado (`arm()` limpia el anterior) |
| Mapa | La **misma** instancia de Leaflet: `panTo` si el punto está cerca y `flyTo` si está lejos, 0,8–1,5 s; zoom de barrio (13–15) sin cambios de escala constantes; recuerdos del **mismo punto** cambian foto y mensaje sin mover el mapa; el punto se centra en la zona libre (sin la tarjeta ni los controles encima) |
| Tarjeta (escritorio) | Flotante **abajo a la derecha dentro del mapa** (320 px, márgenes de 14 px, blanca, radio 18, sombra suave). Foto entera con su proporción real (`object-fit: contain`), nombre (Playfair), lugar · fecha y mensaje original con saltos de línea (extracto y «Leer completo» si es largo; sin mensaje no se inventa ninguno). Es el mismo sitio que la tarjeta del lugar elegido (340 px) |
| Móvil | Sin tarjeta flotante: el recuerdo vive **dentro de la hoja inferior** (compacta de 212 px: foto, nombre, fragmento del mensaje y controles; intermedia: mensaje completo con desplazamiento natural). El asa, o arrastrar el mapa, pausa. Expandida enseña la lista como siempre |
| Controles | Anterior · pausar/continuar · siguiente · «Ver recuerdo completo»; etiqueta «Recorriendo nuestra historia ♡» arriba a la izquierda y, en pausa, «Exploración libre» con «Continuar». En escritorio los controles del mapa pasan a una fila arriba a la derecha (la tarjeta no los tapa) y la atribución a abajo a la izquierda |
| Precarga | Solo la miniatura optimizada de la **siguiente** (`preload` de image-service: máx. 2 a la vez, sin conexión lenta ni ahorro de datos). Nunca originales |

**Exploración manual (manda siempre la persona).** Arrastrar, acercar (rueda, botones, teclado), pulsar un marcador, elegir un lugar en la lista, buscar, abrir una foto o «Añadir ubicación», tocar el asa de la hoja → el recorrido se **pausa** y el mapa no vuelve a moverse solo. Elegir un lugar muestra sus recuerdos en la tarjeta de abajo a la derecha y mantiene ese lugar seleccionado (sin halo del recorrido: no se confunden); el recorrido solo sigue al pulsar «Continuar» (que quita la selección y la búsqueda). «Leer completo» no pausa: detiene el tiempo mientras se lee. Con la pestaña oculta el cronómetro se detiene y al volver sigue con lo que quedaba.

**Integración con Recuerdos.** «Ver recuerdo completo» abre exactamente esa foto en el visor existente (`#/recuerdos?photo=ID`). Al cerrar el visor la vista vuelve con el mismo punto del mapa, el mismo recuerdo, el mismo mensaje y el recorrido **en pausa** hasta pulsar «Continuar». Si se llega con una petición (`?place=`, «Ver en nuestro mapa»: `memory-map:*`) o con una selección restaurada, **no arranca solo**: se respeta el lugar pedido («Exploración libre» + «Continuar»). Al salir a otro módulo y volver, el recorrido empieza de nuevo desde el mapa general.

**Recursos.** Un controlador ligero por visita (`createTour` en `show`, `dispose` en `hide`): sin intervalos, un único cronómetro, una única escucha de `visibilitychange`, ninguna animación infinita (el halo y el desvanecimiento se ejecutan una vez). Al salir de la vista, abrir el visor o destruir la vista se cancelan el cronómetro, la precarga, la animación y la escucha. Con movimiento reducido el recorrido **no avanza solo**: arranca en pausa con el primer recuerdo, se navega con anterior/siguiente y, si la persona lo pone en marcha, los cambios son saltos sin animar.

## Mapa

Una sola instancia de Leaflet 1.9.4 (carga diferida, una vez), teselas de OpenStreetMap con atribución siempre visible (abajo a la izquierda; sube con la hoja inferior en móvil). Marcadores reutilizados por id/firma,
agrupación propia por rejilla de píxeles (`cluster.js`; el lugar elegido nunca se agrupa), petición de encuadres pendientes hasta que el mapa existe, `ResizeObserver` que solo reacciona a cambios reales de tamaño.
Fallos: sin Leaflet → aviso con «Reintentar» y la lista sigue; sin teselas → aviso discreto y los marcadores siguen; error del store → mensaje y «Reintentar»; sin recuerdos con lugar → estado vacío con enlace a Recuerdos.

## Móvil (< 900 px)

Título compacto, buscador de 44 px (letra 16 px) bajo el título, mapa a sangre y **hoja inferior** hermana del mapa (no dentro de Leaflet) con tres estados:
compacta (≈ 123 px con un lugar: volver, X, nombre y «N recuerdos · última»), intermedia (≈ 62 % del mapa: puntos, tantas fotos como quepan y acciones) y expandida (≈ 86 %: lista completa; con un lugar elegido, todas sus fotos a todo el ancho). Se mueve solo con `transform`; asa arrastrable y botón accesible («Ampliar» / «Ver menos», `aria-expanded`), sin tapar la barra inferior. Gestos con Pointer Events solo en el asa y la cabecera (`touch-action: none`); el contenido se desplaza por su cuenta (`overscroll-behavior: contain`) y **nunca mueve la página ni el mapa**. Lanzamiento rápido (> 0,45 px/ms) salta al estado siguiente; flechas arriba/abajo y Escape en el asa. La variable `--pl-sheet-h` del escenario sube la atribución y centra los puntos en el área visible.

## Archivos

| Archivo | Responsabilidad |
|---|---|
| `app/places/index.js` | Orquestador: ciclo de vida, selección, eventos, acciones, restauración |
| `app/places/model.js` | Modelo derivado, búsqueda, resolución de peticiones (puro, con pruebas unitarias) |
| `app/places/cluster.js`, `sheet-core.js` | Agrupación y decisiones de la hoja (puros, con pruebas unitarias) |
| `app/places/map-controller.js` | Mapa Leaflet: marcadores, encuadres, «volver», errores, destrucción; marcador activo y movimiento del recorrido (`setActive`, `tourTo`) |
| `app/places/tour-core.js`, `tour.js` | Recorrido: candidatos, cola sin repetición y permanencia (puro, con pruebas unitarias) y controlador (cronómetro único, visibilidad, precarga de la siguiente) |
| `app/places/view.js`, `sheet.js` | DOM de la vista y gestos de la hoja |
| `app/places/styles.js`, `app/design-system/places/NN-*.css` → `places.css` | Estilos en `@layer views` solo con tokens (`node tools/build-css.mjs`) |
| `tests/unit/places-model.test.mjs`, `places-cluster.test.mjs`, `places-tour.test.mjs` | 42 pruebas puras (28 + 14 del recorrido) |
| `tests/e2e/places.mjs` | Suite en Chrome real con Supabase, teselas y Leaflet simulados |

## Pruebas

```
node --test tests/unit/places-*.test.mjs
node tools/build-css.mjs --check
bash tools/chrome-lock.sh node tests/e2e/places.mjs          # PLACES_PART=desktop,map,select,events,pending,viewer,search,lifecycle,mobile,sheet,failures,edit,tour,tourpause,tourviewer,tourpoint,tourreduced,tourmobile · PLACES_SHOTS=0
```

La suite usa una copia temporal del repositorio con la ruta `lugares` apuntando al módulo nuevo (no toca `routes.js`). Comprueba: título/subtítulo/tipografía/colores, medidas de escritorio (panel 300–380 px, mapa 65–80 % del alto útil, sin desbordes),
ningún original pedido (solo derivados), marcadores, grupos, selección lista↔marcador↔tarjeta, «Parque de la 93» con dos puntos, eventos del visor (incluida una petición antes de tener mapa y la caducidad), ida y vuelta por el visor,
«por ubicar», búsqueda, ciclo de vida (sin contenedor ni teselas tras salir, 3 visitas sin fugas, Leaflet una vez), anchos 320/360/390/430/768/1024/1440/1920, gestos táctiles reales de la hoja (`Input.dispatchTouchEvent`),
fallos (Leaflet, teselas, servidor, vacío, solo «por ubicar»), añadir ubicación (sin sesión, cancelar, confirmar; solo se tocan los tres campos) y consola limpia.
El recorrido tiene seis partes propias (`tour*`) con los tiempos de permanencia comprimidos (×0,15) y contadores de cronómetros largos vivos y de escuchas de `visibilitychange` del módulo: arranque automático con el mapa general, cada paso (mapa que se mueve, marcador activo, foto, mensaje original y fecha del MISMO recuerdo, sin repetir seguidos), tarjeta abajo a la derecha dentro del mapa (medidas, sin barra negra, visible tras el desvanecimiento), pausa por cada gesto manual (arrastre, rueda, botones, búsqueda, lista, marcador, Escape) comprobando que el mapa no vuelve a moverse, continuar, ida y vuelta por el visor (mismo punto, foto y mensaje, en pausa), llegada con `?place=`, salir/volver sin fugas, punto compartido por varios recuerdos (el mapa no se mueve), movimiento reducido y móvil (hoja compacta, leer completo, gestos táctiles). Capturas en `tests/e2e/.out/places/`.

## Límites conocidos

- `openScope('place')` compara por el nombre normalizado del campo `place`; grafías muy distintas del mismo lugar pueden no aparecer todas en el ámbito.
- Dos lugares **distintos** con coordenadas idénticas se superponen en el zoom máximo (no hay despliegue en abanico).
- Un lugar nombrado solo por la etiqueta del mapa (sin campo `place`) no tiene «Ver recuerdos de este lugar».
- Las teselas de OpenStreetMap tienen política de uso: el módulo respeta la atribución y no precarga teselas fuera de vista. Un `flyTo` entre puntos muy lejanos puede pedir teselas intermedias del arco (solo las que entran en vista).
- El recorrido se ha verificado en Chrome real con datos, teselas y Leaflet simulados; **no** en un dispositivo táctil físico, en Safari/iOS ni con las teselas reales de OpenStreetMap.
- En la tarjeta de 320 px el botón «Ver recuerdo completo» puede partirse en dos líneas con textos muy anchos (no desborda).
