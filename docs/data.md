# Datos: dónde vive cada cosa (una sola fuente)

## En Supabase (los recuerdos; irreemplazables)

| Cosa | Fuente | Quién escribe (única capa) |
|---|---|---|
| Fotos y sus datos (nombre, mensaje, fecha, lugar, coordenadas, autoría) | tabla `photos` + cajón `recuerdos` | `app/gallery/photo-service.js`, `upload-service.js` (ruta determinista, sin `upsert`; borrar es siempre una acción confirmada) |
| Estado de Recuerdos en memoria (lo comparten Recuerdos, Lugares y el visor) | `app/gallery/store.js` | — |
| Álbumes | hoy `photos.album` (modo antiguo); tras migrar, `albums` + `photos.album_id` (`docs/albums-migracion.md`). `album` histórico nunca se sobrescribe | `app/gallery/album-service.js` |
| Lugares | no hay tabla: son el texto `place` y las coordenadas de cada recuerdo (`gallery/places.js`, vista derivada en `places/model.js`) | al guardar el recuerdo |
| Autores | `profiles` + columnas de autoría fijadas al crear (`gallery/authorship.js`) | perfil: `photo-service` |
| Notas de Cuadernos | tabla `notes` | `app/notebooks/notes-service.js` |
| Cartas nuevas, capítulos, favoritas, lecturas | tablas de `sql/cartas-nuevas.sql` | `app/letters/letter-service.js` |
| Revisiones de los textos (los originales no se tocan) | tabla `content_revisions`; lo vigente, `content_effective()` (`docs/rincon.md`) | `app/rincon/service.js` |
| Lo que cada cuenta comparte, detalles entre los dos | `couple_sharing`, `shared_activity`, `love_details` (`sql/rincon.sql`) | `app/rincon/service.js`, `app/services/shared-activity.js`; los detalles los envía el servidor |
| Sesión | Supabase Auth (cliente único creado por `photo-service`); los cambios se anuncian con `zg:session` | `gallery/auth-ui.js` |
| Suscripciones push | tabla `push_subscriptions` o `data/push-subscriptions.json` (privado) | `server/repositories/subscriptions.js` |

## En el repositorio

| Cosa | Fuente | Notas |
|---|---|---|
| 603 textos históricos (365 diarios, 8 cartas mensuales, 100 razones y demás colecciones) | `content/historico/*.js` | No se editan ni reordenan; `npm run verify:content` compara el SHA-256 de cada uno (la línea base guarda solo huellas). La app entra por `services/historic.js`; el backend por `server/repositories/messages.js` |
| Textos del segundo año (607 borradores) | `private/content-drafts/segundo-capitulo/*.json` (solo local) | Sin publicar; `docs/segundo-capitulo.md`. En privado: tabla `chapter_two_texts` (preparada) |
| Fechas del primer y segundo capítulo | `app/letters/dates.js` + `config.js`; backend `server/services/calendar-day.js` (misma aritmética, probada) | |
| Fecha de inicio de la relación | `COUPLE_START` en `app/config.js` | no se cambia ni se deduce |
| Experiencias | `app/experiences/registry.js` (definiciones); estado por usuario en `view-record.js` | |
| Navegación | `app/router/routes.js` | |
| Iconos | `app/components/icons.js` (el sprite de `index.html` se genera) | |
| Archivos públicos | `server/public-files.js` | |

## En el navegador (preferencias y cachés; se pueden perder sin perder recuerdos)

`zamge.gallery.prefs.v1`, `zamge.gallery.mosaic.v1`, `zamge.gallery.ratio.v2`, `zamge.gallery.needs.v1` (proporciones), `zamge.geo.cache.v1`,
`zamge.upload.pending.v1` (reintento de subidas), `zg-notebooks-drafts-v1` (**borradores de notas sin guardar**: lo único local que
conviene no borrar a la ligera), `zamge.letters.read.v1` (leídas), `zamge.experiences.seen.v1:…`, `zamge-motion`, `zamge.thumbs*`,
`zg-letters-schema` (sesión), `zamge_push_api_base` (solo desarrollo), `zgViewerMapHint`, y la sesión `sb-<proyecto>-auth-token`.

## Una copia del código no es una copia de los recuerdos

Las fotos, notas, perfiles y cartas nuevas viven en Supabase: para respaldarlos hay que exportar desde allí (base y cajón). Ver
`docs/recovery.md`.
