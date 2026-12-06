# Arquitectura de ZAMGE

Sitio estático (HTML + CSS + JavaScript nativos, módulos ES, sin framework ni compilación obligatoria) servido por **GitHub Pages**, con
**Supabase** (Auth; tablas `photos`, `profiles`, `notes`; cajón `recuerdos`) y un backend pequeño de notificaciones en **Vercel**
(`server.js` + `server/`). Los textos históricos viven una sola vez en `content/historico/` y los usan la aplicación y el backend.

## Mapa del repositorio

```
index.html · manifest.webmanifest · sw.js     Estructura estática (Inicio se pinta sin esperar a JS), PWA y service worker (solo push)
app/                                          LA APLICACIÓN (lo único que se publica junto con content/ e img/)
content/historico/                            Textos históricos: diarios.js (365), colecciones.js (100 razones, notitas, abrazos, cumpleaños), mensuales.js
content/segundo-capitulo/liberado.json        Solo existirá cuando se aprueben y liberen textos del segundo año (hoy no existe)
img/                                          Imágenes públicas: brand/ (iconos), home/ (derivados de la portada), fotos fuente
server.js · server/                           Backend de notificaciones (ver «Backend»)
sql/                                          Migraciones PREPARADAS, no ejecutadas (sql/README.md)
tests/                                        unit/ (node:test) · e2e/ (Chrome + datos simulados) · perf/ (laboratorio) · fixtures/
tools/                                        Construcción, verificación, limpieza y empaquetado (ver README.md)
originales/                                   Imágenes maestras (no se publican)
archive/                                      Fuera de servicio, conservado (Universo, página «mi niña»)
docs/                                         Documentación; docs/historico/ informes antiguos; docs/private/ solo local (ignorada)
data/                                         Suscripciones push locales (privado; nunca se publica ni se sirve)
private/                                      Todo lo privado: voz, carta, fotos y textos sin aprobar (ignorada por git; nunca se publica)
.artifacts/ · dist/                           Salidas generadas (ignoradas)
```

## `app/`: módulos y responsabilidades

| Carpeta | Responsabilidad |
|---|---|
| `main.js`, `config.js` | Arranque (router, enlace profundo de notificaciones) y lo que se cambia a mano (portada, contador, capítulos, Supabase, CDN) |
| `shell/` | Cabecera, navegación (inferior en móvil, superior en escritorio), estado de sesión visible |
| `router/` | `routes.js` (tabla y redirecciones) y `router.js` (hash, ciclo de vida, rutas superpuestas, foco y scroll) |
| `home/` | Inicio: mensaje del día con calendario, lector sobre Inicio, portada «viva», Polaroid |
| `gallery/` | Recuerdos: almacén (`store.js`), servicios, mosaico, exploración, visor, formularios, álbumes, sesión (`docs/gallery-architecture.md`) |
| `places/` | Lugares: mapa, lista, tarjeta/hoja, recorrido automático (`docs/lugares.md`) |
| `letters/` | Cartas: datos y fechas puros + interfaz; segundo capítulo; cartas nuevas |
| `notebooks/` | Cuadernos (General · Geral · Zamir) |
| `world/` | Más «Nuestro pequeño mundo» y Nuestro tiempo juntos |
| `experiences/` | Experiencias especiales y sorpresa narrada (`docs/experiencias-especiales.md`, `docs/audio-privado.md`) |
| `rincon/` | «Mi pequeño rincón» (`#/rincon`, `#/detalle`): actividad compartida con consentimiento, «Mis palabras para ella», detalles y espacio digital (`docs/rincon.md`) |
| `notifications/` | Diálogo «Mensajitos diarios» y cliente push (`push-client.js`, sin DOM) |
| `features/` | Piezas pequeñas: configuración (`native-views.js`), rutas superpuestas (`overlays.js`), pequeños detalles, huevos de pascua, preferencias |
| `components/` | `icons.js` (única fuente de iconos) y `sheet.js` (hoja/diálogo `<dialog>`) |
| `services/` | `loader.js` (carga bajo demanda), `vendor.js` (librerías externas con SRI), `historic.js` (única puerta a los textos), `photos.js` (lectura ligera para Inicio y miniaturas), `letters.js` (estado de las cartas) |
| `utils/` | `dom.js` (nodos y texto seguro), `time.js`, `rotation.js` (rotaciones coordinadas), `map-tiles.js` (única definición de teselas) |
| `design-system/` | Fuentes de estilos y paquetes generados (`docs/design-system.md`) |

### Límites (los comprueba `npm run check`)
- `app/` importa solo de `app/` y, a través de `services/historic.js`, de `content/`. `server/` solo de `server/` y `content/`.
- Nadie importa de `archive/`, `originales/` ni `private/`. No hay ciclos de importación estática.
- No hay variables globales propias: la comunicación es por importación, por `store.subscribe` o por pocos eventos de `window`:
  `zg:session` (cambió la sesión), `zg:view-shown`, `zg:overlay-closed`, `memory-map:focus-place` / `memory-map:spotlight-photo`
  (centrar Lugares), `profile:name-updated`, y los avisos públicos del almacén `superGallery:items` / `superGallery:albums`.

### Ciclo de vida
Una vista exporta `{ mount, show, hide }` (`mount` una vez; `show`/`hide` en cada visita; al ocultar se detienen temporizadores y
observadores). Las rutas **superpuestas** (`#/cuadernos`, `#/notificaciones`, `#/cuenta`) exportan una apertura que devuelve `{ close() }` y
avisan con `ctx.requestClose()`. Los modales son `<dialog>` nativos (capa superior, foco atrapado, Esc, foco devuelto).

### Rutas y enlaces que no se deben romper
`#/` `#/recuerdos[?photo=ID]` `#/lugares[?place=…]` `#/cartas[?col=…&d=…&letter=…]` `#/mas` `#/tiempo` `#/experiencias` `#/ajustes`
`#/cuadernos` `#/notificaciones` `#/cuenta` · `#/universo` redirige a Inicio · `/?calendarDay=N&openCalendar=1` (notificaciones; N es base 0).

## CSS
Capas en `tokens.css`: `@layer reset, tokens, base, layout, components, views, utilities;`. Sin `!important`.
`node tools/build-css.mjs` genera `core.css` (lo que carga `index.html`), `gallery.css` y un paquete por carpeta de módulo, y escribe la
versión en `app/<módulo>/styles.js`. Cada módulo pide su paquete al montarse. Los paquetes **no se editan a mano**.

## Datos
Fuente única de cada cosa (fotos, álbumes, lugares, autores, cartas, notas, fechas, sesión…) en `docs/data.md`.

## Backend
```
server.js                    Delgado: .env, VAPID, cliente de Supabase, createApp, cron interno (si ZAMGE_LOCAL_CRON ≠ 0), listen; exporta app
server/config.js             Variables de entorno → configuración congelada
server/app.js                createApp({ config, subscriptions, notifier, root }) — se prueba sin red ni cron
server/http/push-routes.js   /api/push/{public-key,subscribe,settings/read,settings,unsubscribe,send-test,send-now}, /api/cron/send-daily
server/http/site.js          Sirve SOLO la lista de archivos públicos
server/public-files.js       La lista pública (la comparten backend, vista previa, pruebas y construcción)
server/services/             calendar-day (día de Bogotá), notifications (contenido y envío), gallery-image
server/repositories/         subscriptions (Supabase o data/), messages (content/historico)
server/jobs/daily-push.js    Programación diaria local
```
`vercel.json` llama a `/api/cron/send-daily` cada día; el backend publicado es el que ya existía hasta que se despliegue esta versión.

## Cómo se añade una vista
1. Entrada en `app/router/routes.js`. 2. Módulo con `{ mount, show, hide }` en su carpeta. 3. Estilos en
`app/design-system/<módulo>/NN-*.css` + `app/<módulo>/styles.js`; `npm run build:css`. Icono nuevo → `components/icons.js` y
`node tools/sync-icons.mjs`. 4. Pruebas unitarias de la lógica pura y una suite en `tests/e2e/` (rutas, foco, desbordes) con capturas a
360–1920.

## Notas por módulo

### Cartas (`app/letters/`)
- **Fechas** (`dates.js`, único lugar): claves `AAAA-MM-DD` con aritmética UTC; «hoy» es Bogotá. Capítulo uno 17-nov-2025 → 16-nov-2026
  (fuera de rango `chapterDay` devuelve `null`). `resolveCalendarDayParam` interpreta `calendarDay` (base 0). Paridad con el backend:
  `tests/unit/letters-dates-parity.test.mjs`.
- **Contenido** (`content.js`, `catalog.js`): normaliza los 603 textos a `{ id, collection, title, text, body, dateKey?, order, number }`
  (`text` exacto). Lo no disponible aún se oculta salvo `includeLocked`. Cuentas siempre calculadas.
- **Segundo capítulo** (`chapter-two.js`): 17-nov-2026 → 16-nov-2027, mismo motor; 607 borradores en `private/content-drafts/` (privados); en
  producción no se pide nada mientras no haya publicación aprobada (`docs/segundo-capitulo.md`).
- **Interfaz**: portada con dos capítulos y una biblioteca sin duplicados, calendario único, lector `<dialog>` (también sobre Inicio:
  `reader-overlay.js`), estado en el hash, cartas nuevas solo si existe la tabla (`letter-service.js`; `docs/cartas-migracion.md`).
- **Lectura**: `read-state.js`, por dispositivo y etiquetada así.

### Inicio (`app/home/`)
HTML estático hidratado; reutiliza el motor de Cartas (`daily-letter.js` puro: carta, recuerdo de hoy, bloqueada o vacío para UNA fecha
elegida). El lector y sus estilos se importan al tocar. Portada y Polaroid comparten un coordinador (`utils/rotation.js`): una sola
transición a la vez, un temporizador por rotación, detenidas al salir, con la pestaña oculta, en pausa o con movimiento reducido. La única
consulta de la Polaroid: fotos del día elegido (solo lectura, con sesión guardada).
«Un recuerdo contigo ♡» (`memory.js` + `memory-model.js`, antes «Sorpréndeme»): hoja con un recuerdo REAL de la galería en forma de Polaroid (foto, fecha del
recuerdo, lugar y mensaje asociado solo si existen; sin dato no hay línea) y «Ver recuerdo completo» (abre `#/recuerdos?photo=ID`; al cerrar el visor se vuelve a
Inicio) / «Mostrar otro recuerdo» (baraja sin repetir). Su código y su consulta (una sola, 10 min en memoria) se descargan al tocar, no al abrir Inicio. Sin sesión
usa los recuerdos curados de la Polaroid, sin fecha ni lugar y sin enlace al visor.

### Lugares (`app/places/`)
Vista derivada del almacén de Recuerdos (`model.js`: nunca inventa coordenadas). Un mapa Leaflet creado en `show()` y destruido en
`hide()`; recorrido automático pausable (`tour.js`). Detalle: `docs/lugares.md`.

### Más y Nuestro tiempo juntos (`app/world/`)
Bento sin mapa real; el tiempo juntos usa `utils/time.js` con `COUPLE_START` (no se cambia ni se deduce; hay prueba); aniversarios civiles
en Bogotá; un `setTimeout` solo mientras se ve.

### Experiencias especiales (`app/experiences/`)
Registro, reproductor y lectura narrada; ninguna sorpresa real activa. Voz siempre real y privada (`docs/audio-privado.md`).
