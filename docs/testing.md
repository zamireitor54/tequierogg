# Pruebas

Todo corre en local, con datos **simulados** y la red aislada: nada llega a Supabase, Storage, Vercel ni a suscripciones push reales, y
`server.js` nunca se ejecuta con el entorno real (su cron enviaría notificaciones). Requisitos: Node 22.12+ y Chrome (`CHROME_PATH` si no está
en la ruta habitual).

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run check` | Sintaxis, importaciones y límites entre capas, archivos de `index.html`, CSS e iconos al día, textos históricos, borradores del segundo año (si están), secretos en lo publicable, pruebas unitarias |
| `npm run test:unit` | `node --test "tests/unit/*.test.*"` |
| `npm run test:e2e` | Todas las suites de Chrome, **una a una** con un candado compartido; las que fallan se repiten una vez con capturas; resumen al final |
| `npm run test:e2e -- places world` | Solo esas · `--shots` guarda capturas · `--sin-repetir` |
| `bash tools/chrome-lock.sh node tests/e2e/<suite>.mjs` | Una suite a mano (no envuelvas `npm run test:e2e`: ya toma el candado) |

**Un solo Chrome a la vez.** El equipo suele tener poca memoria libre: varias instancias dan falsos fallos de tiempo.

## Salidas y evidencia
Todo lo generado va a `.artifacts/runs/<fecha>-<proceso>/` (ignorada por git, nunca publicada ni copiada). Capturas solo si se piden
(`ZAMGE_SHOTS=1` / `--shots`) o al diagnosticar un fallo. Se conservan las 5 ejecuciones más recientes (máx. 300 MB); lo que quieras guardar,
cópialo a `.artifacts/keep/` (la limpieza nunca lo toca). `npm run clean:artifacts` (`-- --all`, `-- --dry-run`) solo borra carpetas con su
marcador de ejecución dentro de `.artifacts/`.

## Suites de navegador (`tests/e2e/`)

| Suite | Cubre |
|---|---|
| `layout`, `layout-width` | Rutas × anchos 320–2560: sin desbordes, navegación, un solo scroll, alineación común |
| `behavior`, `navigation` | Navegación, atrás/recarga, enlace de notificación, modales, reposo, movimiento reducido; cinco pestañas; `#/universo` → Inicio sin pedir código archivado |
| `home`, `hero`, `polaroid` | Inicio: mensaje y calendario, portada «viva», foto impresa, CLS |
| `gallery`, `gallery-store`, `gallery-viewer`, `gallery-form`, `gallery-panel-edit`, `gallery-viewer-map`, `gallery-albums`, `gallery-albums-data`, `gallery-adaptive`, `gallery-dates-pointer`, `gallery-window` | Recuerdos completo, con el SDK real contra un Supabase simulado con estado |
| `places` | Lugares, recorrido automático, hoja táctil (`PLACES_PART=…`) |
| `letters`, `chapter-two`, `letters-measure` | Cartas, segundo año (con datos de ejemplo, nunca los borradores), mediciones |
| `notebooks`, `world` | Cuadernos; Más y Nuestro tiempo (`WORLD_PART=…`) |
| `experiences`, `experiences-welcome` | Experiencias y la carta con voz (ficticia; la ruta con voz usa un audio de silencio) |
| `notifications` | Diálogo de avisos con backend, service worker y push simulados |
| `carta-editor`, `aislamiento` | Editor privado de correcciones y aislamiento entre entornos (con una carta inventada) |
| `build` | La copia publicable compilada: presupuesto de Inicio y cada sección funcionando |
| `harness-selftest` | El propio arnés |
| `screens` | Recorrido de capturas (solo con `--shots` o pidiéndola) |
| `perf` | Medición, no aprueba ni suspende (`docs/performance.md`) |

## Unitarias destacadas
`public-site` y `packaging` (nada privado se sirve, publica ni copia), `backend-push` y `calendar-day` (backend sin red), `letters-baseline`
(textos intactos), `letters-dates-parity` (fechas app = backend), `artifacts` (la limpieza solo borra lo suyo), `private-content`,
`privacy` (datos privados: textos, segundo capítulo, exportación, backend y pantallas sin sesión), `push-security`.

## El arnés
`tests/e2e/lib/harness.mjs`: servidor estático con la lista pública, Chrome por CDP, Supabase simulado **con estado** (`mock-*.mjs`:
`pg.db`, `pg.rls`, `pg.failNext`), backend de Vercel 503 o simulado (`launch({ push: 'ok' })`), teselas simuladas, hora falsa
(`prepare({ now })`), `launch({ root })` para comparar con otra copia del sitio. Solo se dejan pasar GET públicos fijados (Leaflet,
heic2any); `supabase-js` se sirve desde `node_modules` comprobando la integridad.

## Lo que NO cubren
Dispositivos y navegadores reales (Safari/iOS, teclado virtual), Supabase real (RLS, Storage, miniaturas), el backend en producción, la
entrega de push y lectores de pantalla reales. Antes de desplegar: probar en un iPhone y un Android.
