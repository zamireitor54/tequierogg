# Experiencias especiales

Infraestructura para sorpresas guiadas (bienvenida, cumpleaños, aniversarios…), **separada de Inicio** y de la lógica general. En el
repositorio no hay contenido real: las experiencias de prueba son ficticias y la carta real está definida pero **inactiva**.

## Piezas (`app/experiences/`)
| Archivo | Qué hace |
|---|---|
| `registry.js` | Describe experiencias (`id`, `kind`, `status`, carta o narración, fotos, voz, final), las valida y decide si una **se puede abrir**. Pruebas ficticias y la carta real `inactive`. |
| `index.js` | Vista `#/experiencias`: conserva «Felicitación de cumpleaños» y «Mensajes de cumpleaños anteriores» (`archive-legacy.js`) y lista lo activo o archivado con su **estado**. |
| `play.js` | Abre una experiencia con su registro (visto, avance, completada). Prepara aquí el contenido privado, justo antes de abrir. |
| `welcome.js` · `home-banner.js` | La bienvenida sobre Inicio: se abre sola una única vez; después deja la tarjeta «Una carta para ti ♡» debajo del saludo (abrir, continuar con `mm:ss de mm:ss` o volver a escuchar / leer). La tarjeta no carga voz, fotos ni guion hasta tocarla. |
| `player.js` | Escenario de las experiencias sencillas (sobre → carta → fotos → voz) y el sobre compartido. |
| `narrated-player.js` | La **carta con voz**: orquesta apertura, lectura, final, errores de conexión, pantalla encendida y limpieza. |
| `cine-screens.js` | Sobre que flota, «a medias» y final cinematográfico. |
| `letter-view.js` | La carta: páginas, palabras que aparecen al decirse, volver atrás sin ser arrastrado («Volver a la voz») y leer entera. |
| `scene-view.js` | Composiciones de fotos (solo palabras, una, dos, protagonista, collage), sin recortar ni deformar; precarga solo la siguiente. |
| `transport.js` | Escuchar/pausar, ±10 s, barra y tiempos, volver a empezar, leer sin sonido, volumen donde el navegador lo permite. |
| `voice.js` | Un solo `<audio>`: se prepara con el toque de abrir, se recupera si se corta la conexión, se libera al cerrar. |
| `narration.js` | Sin DOM: esquema, tramo activo, palabras visibles, composición, páginas, reanudación y el **reloj** (`audio.currentTime`; sin archivo, reloj silencioso). |
| `montage.js` · `highlights.js` | Montaje fotográfico con variedad (semilla estable, bolsa sin repetir, cortes solo entre frases; los recuerdos concretos conservan sus fotos) y realces de color por palabras (las expresiones propias de la carta, en `private/carta-voz/realces-frases.json`; nunca en el código). |
| `page-budget.js` · `options-menu.js` | Cuánto texto cabe en cada disposición y el panel «Opciones» de la cabecera. |
| `reveal.js` | Aparición progresiva del texto en las experiencias sencillas. |
| `state.js` · `view-record.js` | Estados de una experiencia para una persona y su registro **por usuario y experiencia** (hoy por dispositivo). |
| `private-content.js` · `private-preview.js` | Contenido privado: cajón de Supabase (**apagado**) o, en la vista previa local, una carpeta fuera del proyecto. |
| `experience-service.js` | Tabla `experience_views`. **Apagado.** |

CSS: `app/design-system/experiences/*.css` → `app/design-system/experiences.css` (`npm run build:css`). Inicio no pide nada de este módulo
mientras `WELCOME_ID` (`app/config.js`) sea `null`.

## Reglas
- Una experiencia `inactive` **no aparece ni se abre por enlace**. `active` exige autorización explícita; `availableFrom` solo adelanta una
  activación ya autorizada, **nunca activa sola**.
- La **voz es la real**: un archivo que aporta quien la graba. No hay síntesis. Sin archivo, la vista previa lo dice.
- La apertura la inicia siempre la persona; nada suena ni cuenta como visto al cargar.
- El registro distingue usuario y experiencia (`zamge.experiences.seen.v1:<usuario>:<experiencia>`). Sin sesión no se persiste. **Nunca**
  se afirma «ya se mostró en todos tus dispositivos».
- La vista de prueba (`status: 'test'`, ficticia) solo existe con `#/experiencias?prueba=1` y no escribe nada.
- Lo escuchado de verdad se guarda por tramos de 5 s (`coverage.js`, campo `cov` del registro local). Solo sirve para el avance que la
  persona decida compartir en su rincón (`docs/rincon.md`); el avance propio («Continuar escuchando», «Volver a escuchar») no cambia.
- **Excepción documentada (detalles del rincón, `#/detalle`)**: al abrir un detalle sale UNA ráfaga de nueve corazones (≈ 1 s, solo
  `transform`/`opacity`, una vez, sin bucles). No se dibuja con movimiento reducido. No hay ningún otro efecto permanente.

## La carta con voz

**Recorrido.** Sobre marfil con cinta que flota → toque → la cinta se desata, se levanta la solapa y sube la tarjeta (≈ 2,6 s) → la voz
empieza sola (nació de ese toque; si el navegador no deja, queda «Escuchar») → la carta se escribe al ritmo de la grabación mientras las
fotos acompañan cada momento → final con las últimas fotos, la despedida y la puerta a Inicio (sin recargar).

**A medias.** Se guarda cada 5 s, al pausar, ocultar, cerrar y en `pagehide` (con la semilla del montaje). No vuelve a abrirse sola: en Inicio
queda la tarjeta con *Continuar mi carta*; dentro, «Tu carta te espera» ofrece seguir (2 s antes), empezar de nuevo o leer sin sonido, sin
repetir la apertura. Al llegar a las últimas palabras queda **Completada** (la tarjeta ofrece *Volver a escuchar* y *Leer la carta*).

**Leer sin sonido.** La carta entera a la vista; las fotos siguen la lectura. *Seguir la voz* vuelve donde iba la grabación.

**Conexión.** Si la voz no carga: aviso, la carta se puede leer y *Reintentar*. Si se corta a mitad: pausa, aviso, no se pierde la
posición y al volver la red continúa.

**Estados** (`state.js`): Borrador · Preparada · Activada · En curso · Completada · Disponible en el archivo. Solo se abren los cuatro
últimos.

**Esquema** (`narration: { version: 1, segments, scenes?, photoEveryMs? }` y `finale?`): ver la cabecera de `narration.js` y
`registry.js`. Los tiempos (por tramo y, en `w`, por palabra) salen de la grabación; la aplicación no los inventa.

**Composición.** Teléfono: fotos arriba, una hoja a la medida de su página y controles compactos (las fotos nunca tapan palabras); lo demás,
en «Opciones». Tableta: una columna holgada. Pantalla ancha: la hoja en el centro y las fotos a los lados. Teléfono apaisado: fotos en una
columna estrecha.

**Movimiento** (excepciones documentadas a la regla de 160–260 ms): el sobre **flota** (solo `transform`/`opacity`, 6,4 s) únicamente
mientras está cerrado en pantalla; la apertura dura ≈ 2,6 s; las palabras aparecen en 0,36 s; las composiciones se funden en 0,9 s; el
final entra escalonado una vez. Con la lectura en pausa nada se mueve. «Reducir movimiento»: sin flotación ni apertura animada, sin
aparición palabra a palabra, sin fundidos ni desplazamiento suave.

## Vistas previas
- **Tu carta real, solo en este equipo:** `npm run dev:carta` y abre `http://localhost:4173/?previa=carta` (`&desde=cero` olvida el avance de
  la vista previa). La vista previa se recuerda en esa pestaña aunque se vuelva a Inicio sin el parámetro. Sirve la carpeta privada de fuera del
  proyecto (`tools/private-preview.mjs`), escucha solo en `127.0.0.1` y guarda el avance con un usuario de mentira: no cuenta como visto para
  nadie. Se repite desde Más → Experiencias especiales.
- **Correcciones:** con esa vista previa, `http://localhost:4173/__revision/` (palabras, fotos, escenas y «Colores»); guarda en la carpeta
  privada y conserva cada versión anterior.
- **Ficticia (sin voz):** `#/experiencias?prueba=1&exp=prueba-bienvenida`.

## Activarla (solo con autorización explícita, en este orden)
1. Cerrar los pendientes de seguridad (`docs/private/`) y ejecutar las migraciones de la voz (`docs/audio-privado.md`).
2. `node tools/carta-editor/export.mjs` prepara la carpeta de entrega (con las correcciones). Poner en su guion `recipient` con el
   identificador de la cuenta de quien la recibe y subir su contenido al cajón privado.
3. `PRIVATE_CONTENT_ENABLED = true`, la carta a `status: 'active'` en `registry.js` y `WELCOME_ID = 'carta-bienvenida'` en `app/config.js`.
4. Probar con las dos sesiones: solo se abre sola para quien la recibe; quien la grabó la ve en Experiencias especiales.

## Pruebas
- `npm run test:unit` (registro, estados, narración, reloj, escenas, páginas, vista previa privada).
- `bash tools/chrome-lock.sh node tests/e2e/experiences-welcome.mjs` (sobre, apertura, voz con un audio de **silencio**, sincronía, fotos,
  páginas, a medias, sin sonido, corte de conexión, final, Inicio, giro, reducir movimiento y 9 tamaños).
- `bash tools/chrome-lock.sh node tests/e2e/experiences.mjs` (lista y experiencias sencillas).
