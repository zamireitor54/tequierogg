# ZAMGE — instrucciones permanentes del proyecto

ZAMGE es nuestro pequeño universo privado: la historia de una pareja en forma de sitio web (recuerdos con fotos, cartas diarias,
mapa de lugares, cuadernos, tiempo juntos, sorpresas). No es un producto comercial ni una red social.
Cada decisión debe proteger **los recuerdos, la intimidad y la emoción**, en ese orden.

## Una sola aplicación (regla permanente)
- **Una sola carpeta de trabajo** (esta, `Desktop\Zamge`), **un solo repositorio local** y **una sola versión integrada** de desarrollo
  (rama `zamge-2.0`). Cartas, Lugares, rendimiento, seguridad o cualquier misión son partes de la misma aplicación: se integran en sus
  módulos (`app/…`, `server/…`).
- **Ningún `git worktree`, clon ni copia completa** del proyecto sin autorización explícita. Nada de carpetas por tarea, prueba, fase o
  versión; nada de archivos duplicados sin justificación.
- Los puntos de control son **commits locales**; el historial lo guarda git. Lo único que se respalda aparte son los datos irreemplazables
  (`node tools/respaldo-datos.mjs`, ver `docs/recovery.md`).
- Temporales solo en `.artifacts/`, `dist/` o la carpeta temporal de la sesión, y se eliminan cuando dejan de hacer falta.

## Reglas de oro (no negociables)
1. **Datos irreemplazables primero.** Nunca borrar, sobrescribir ni transformar fotos, notas, perfiles, tablas, políticas RLS,
   archivos de Storage, grabaciones ni suscripciones push reales. Las pruebas usan datos simulados.
2. **Nada de despliegues, pushes ni merges a `main`** sin autorización explícita. Trabajo local en la rama `zamge-2.0`.
   Tampoco migraciones, publicación de la voz o de textos sin aprobar, activación de sorpresas, transcripción externa ni gastos nuevos.
3. **Sin secretos en el repo** (el repo original es público). No commitear `.env`, claves, suscripciones push, fotos privadas, audio,
   transcripciones, borradores ni documentos que expongan vulnerabilidades. Lo privado vive en `private/` y los documentos de seguridad en
   `docs/private/`; las dos carpetas están ignoradas por git.
4. **No ejecutar `server.js` con el entorno real** (su cron enviaría notificaciones push reales).
5. Sin comandos destructivos de git (`reset --hard`, `clean`, `checkout --`, `push --force`). Borrar solo lo generado, y solo en
   `.artifacts/` o `dist/`.
6. El texto de los mensajes históricos (365 diarios, 8 cartas mensuales, 100 razones, etc., en `content/historico/`) se **preserva intacto**.
7. Nunca servir esta carpeta entera (`python -m http.server`, `npx serve`…): solo `npm run dev` (y sus variantes `dev:borradores`,
   `dev:carta`).

## Identidad visual (resumen; detalle en `docs/design-system.md`)
- Blanco domina (~70 %). Morado `#7945B8` = marca. Rosado `#E98DBA` solo en detalles. Negro suave `#19151F` para contraste.
  Universo oscuro `#100D1B` solo en la experiencia celestial (hoy archivada). Sin azul cielo ni rojo como color principal; sin neón.
- Tipografía: Playfair Display (titulares emocionales), Poppins (UI y texto), Sacramento (dedicatorias pequeñas, nunca texto largo).
- Iconos lineales SVG de una sola familia (estilo Lucide). Los emojis solo dentro de mensajes personales.
- Degradados suaves y estáticos, sombras escasas, bordes de 1 px. Nada de brillos permanentes, cursor personalizado,
  parallax, partículas globales ni lluvia infinita de corazones.
- El diseño actual está aprobado: los cambios internos no deben alterarlo.

## Arquitectura (resumen; detalle en `docs/architecture.md`, datos en `docs/data.md`)
- HTML + CSS + JavaScript nativos (módulos ES). GitHub Pages + backend en Vercel + Supabase. Sin framework ni compilación obligatoria.
- `app/` (la aplicación): `shell`, `router` (hash + ciclo de vida), `home`, `gallery`, `places`, `letters`, `notebooks`, `world`,
  `experiences`, `notifications`, `features`, `components`, `services`, `utils`, `design-system`.
- `content/historico/` única copia de los textos (app: `services/historic.js`; backend: `server/repositories/messages.js`).
- `server.js` delgado + `server/` (config, app, http, services, repositories, jobs). `server/public-files.js` define lo ÚNICO publicable.
- `originales/` imágenes maestras; `archive/` fuera de servicio (Universo: `#/universo` redirige a Inicio; no reconectarlo).
- Límites (los vigila `npm run check`): `app` → `app` y `content` (solo vía `services/historic.js`); `server` → `server`, `content`;
  nadie importa `archive/` u `originales/`; sin ciclos. Sin variables globales propias.
- Enlaces profundos que no se deben romper: `/?calendarDay=N&openCalendar=1` (notificaciones) y las rutas `#/…`.

## Prioridad móvil y rendimiento (detalle en `docs/performance.md`)
- Diseñar primero para 390 px. Áreas táctiles ≥ 44×44 px. Sin overflow horizontal. Respetar `prefers-reduced-motion`. No bloquear el zoom.
- Inicio: < 700 KB comprimidos, < 35 peticiones, LCP < 2,5 s, CLS < 0,1, ninguna animación decorativa infinita, sin cargar mapa/galería/Leaflet/heic2any.
- Imágenes: dimensiones explícitas, `loading="lazy"` fuera de la primera pantalla, miniaturas cuando existan, nunca originales en tarjetas pequeñas.
- Animar solo `transform`/`opacity`, 160–260 ms. Pausar timers y animaciones al ocultar una vista; nada de `setInterval` huérfano.
- Excepción documentada: la portada de Inicio y la Polaroid usan fundidos lentos de opacidad (0,9–1,8 s) movidos por UN temporizador por
  rotación, coordinados (a lo sumo una transición fotográfica) y detenidos al salir, con la pestaña oculta, en pausa o con movimiento reducido
  (`app/utils/rotation.js`). La sorpresa narrada tiene su propia excepción (`docs/experiencias-especiales.md`).

## Convenciones de código
- CSS: edita las fuentes de `app/design-system/` y ejecuta `npm run build:css` (genera `core.css`, `gallery.css` y un paquete por módulo;
  **no editar a mano**). Tokens `--zg-*`; prefijo `zg-` en componentes; `@layer reset, tokens, base, layout, components, views, utilities`;
  **sin `!important`**.
- JS: módulos ES pequeños, una responsabilidad, sin globales (`window.x =`). Texto de usuario/BD con `textContent` o escapado
  (`app/utils/dom.js`); evitar `innerHTML` con datos personales. Librerías externas solo vía `services/vendor.js` (versión fija + SRI).
- Español en textos de interfaz y comentarios. Comentarios solo cuando el porqué no es obvio.
- Cada vista con ciclo de vida claro (`mount` / `show` / `hide`, y `destroy` cuando haga falta).
- Escrituras en Supabase solo desde: `gallery/photo-service.js`, `gallery/album-service.js`, `gallery/upload-service.js` (ruta
  determinista, sin `upsert`, sin borrar archivos preexistentes; borrar un recuerdo es siempre una acción explícita confirmada),
  `notebooks/notes-service.js`, `letters/letter-service.js` (también vía `letters/letter-actions.js`), `rincon/service.js` (opciones de lo
  compartido, revisiones de textos, detalles vistos) y `services/shared-activity.js` (solo lo que cada cuenta decide compartir). Autor, fecha de
  subida, id y archivo no se editan (`authorship.js`). Los textos editados desde «Mi pequeño rincón» son revisiones (`content_revisions`):
  los originales de `content/historico/` y de `chapter_two_texts` no se tocan (`docs/rincon.md`).
- Nombre y álbum son distintos: `photos.title` frente a `albums` + `photos.album_id`; la columna histórica `album` no se sobrescribe jamás.
  Migración sin ejecutar: el almacén trabaja en modo *legacy*. Un lugar es solo el texto `place` del recuerdo (sin tabla).
- Cambios de esquema/RLS/Storage requieren autorización explícita y nunca se ejecutan desde las pruebas (`sql/README.md`).

## Voz y contenido privado: todo en `private/`
`private/voz/original/` guarda la grabación (solo lectura): no modificarla ni publicarla, ni enviarla a servicios externos, ni sintetizar voz.
`private/carta-voz/` tiene la transcripción, el guion, las correcciones, la versión de escucha y las fotos; `private/segundo-capitulo/` el
documento de los 607 textos y `private/content-drafts/` sus borradores sin aprobar. Nada de eso, ni frases de la carta, entra en el
repositorio, en la copia publicable ni en la exportación del código (lo vigila `tests/unit/private-folder.test.mjs`). Las rutas salen de
`tools/lib/private-paths.mjs`. Vista previa: `npm run dev:carta` → `/?previa=carta`. La sorpresa sigue **inactiva**
(`docs/audio-privado.md`, `docs/experiencias-especiales.md`, `docs/segundo-capitulo.md`).

## Pruebas y criterios de aceptación
- `npm run check` y `npm run test:e2e` (Chrome local, todo simulado). Ver `docs/testing.md`.
- Una funcionalidad solo se da por terminada si tiene comportamiento real **y** fue probada; lo no verificado se declara como tal.
- Capturas reales a 360/390/430/768/1440/1920 px antes de cerrar una fase. Un solo Chrome a la vez (el equipo suele tener poca RAM).
- Salidas generadas solo en `.artifacts/` (retención automática; `npm run clean:artifacts`).

Skills (`.claude/skills/`): `zamge-ui-qa`, `zamge-safe-development`. Subagentes (`.claude/agents/`): `zamge-explorer`, `zamge-implementer`,
`zamge-qa`, `zamge-architect`. Un solo agente edita un archivo a la vez. Pendientes y autorizaciones: `docs/pendiente.md`.
