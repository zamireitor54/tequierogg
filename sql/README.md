# Migraciones — TODAS EJECUTADAS en producción el 5-dic-2026

Orden real: avisos-propietario → cartas-nuevas → experiencias-vistas → albums-independientes → segundo-capitulo (+ carga privada de los 607
textos aprobados) → voz-privada → privacidad-par → privacidad-archivos. Antes: respaldo de tablas, esquema, políticas y de los 54 archivos de
`recuerdos` (fuera del proyecto) y registro de cuentas nuevas cerrado. Después, el cajón `recuerdos` pasó a **privado** (las fotos se firman con
la sesión: `sw.js` y `app/services/photo-access.js`); para volver atrás: `update storage.buckets set public = true where id = 'recuerdos';`.
Las suscripciones antiguas quedaron sin dueño y cada dispositivo se asigna solo al abrir la aplicación con sesión (`/api/push/claim`).

Ejecutar cualquiera requiere autorización explícita. Nunca se ejecutan desde las pruebas ni desde la aplicación: se pegan a mano en el editor
SQL de Supabase, de una en una. Cada archivo trae su **vista previa** al principio y su **verificación** al final.

## Antes de cualquiera

1. Respaldo externo de la base (panel de Supabase o `pg_dump`) y, si toca Storage, copia de los archivos.
2. Supabase → Authentication: registro de usuarios nuevos **desactivado** (alguna política confía en «usuario con sesión»).
3. Leer el SQL entero y ejecutar solo su vista previa. Anotar los recuentos.
4. Ejecutar la migración (todas van en una transacción y son idempotentes) y comparar con la verificación.
5. Si algo no cuadra: el `-rollback.sql` correspondiente.

## Orden y dependencias

| # | Archivo | Qué añade | Requiere | Si no se ejecuta, la app… | Vuelta atrás | Guía |
|---|---|---|---|---|---|---|
| 0 | `push_subscriptions.sql` | Tabla de suscripciones push (esquema base del backend) | — | el backend guarda en `data/` | manual | — |
| 1 | `albums-independientes.sql` | `albums`, `photos.title`, `photos.album_id` (la columna `album` no se toca) | `photos` | trabaja en modo antiguo; sin administrar álbumes | `…-rollback.sql` | `docs/albums-migracion.md` |
| 2 | `cartas-nuevas.sql` | Cartas nuevas, capítulos, favoritas, lecturas y **quiénes sois** (`letter_participants`) | `photos` | cartas nuevas «no disponibles»; las 603 históricas igual | `…-rollback.sql` (respalda dentro de la base) | `docs/cartas-migracion.md` |
| 3 | `experiencias-vistas.sql` | Qué sorpresas se han visto, por usuario | `auth` | el registro es por dispositivo | `…-rollback.sql` + `REMOTE_VIEWS_ENABLED = false` | `docs/experiencias-especiales.md` |
| 4 | `segundo-capitulo.sql` | Textos del segundo año: solo el par, solo lo aprobado y desde su fecha | **2** y textos aprobados | segundo capítulo no publicado | `…-rollback.sql` | `docs/privacidad.md` |
| 5 | `voz-privada.sql` | Cajón privado `voz` legible solo por vosotros | **2** | la voz no está en la nube | `…-rollback.sql` (retira la política; no borra archivos) | `docs/audio-privado.md` |
| 6 | `avisos-propietario.sql` | Cada suscripción de avisos con su dueño; la tabla solo la usa el servidor | tabla de suscripciones | el servidor nuevo no envía a nadie | `…-rollback.sql` | cabecera del archivo |
| 7 | `privacidad-par.sql` | Recuerdos, notas, perfiles, álbumes y vistas: solo el par; sin sesión, nada | **2**; mejor después de 1 y 3 | rige lo que haya hoy en el proyecto | `…-rollback.sql` (restaura lo anotado) | `docs/privacidad.md` |
| 8 | `privacidad-archivos.sql` | Cajón privado `contenido` (textos) y cajón `recuerdos` cerrado a desconocidos | **2** | los textos privados no se pueden activar | `…-rollback.sql` | `docs/privacidad.md` |
| 9 | `rincon.sql` | «Mi pequeño rincón»: papel de autor, lo que cada uno comparte, actividad compartida, revisiones de textos, detalles y medición del espacio (solo el servidor) | **2**, **4**; después de 7 | el rincón no abre | `rincon-rollback.sql` (borra solo lo del rincón) | `docs/rincon.md` |

1, 2, 3 y 6 son independientes entre sí; 4, 5, 7 y 8 van después de 2; 9 después de 4 y 7 (trae sus propias políticas restrictivas). Si se crea una tabla después de 7, repetir 7.

## Revisar antes de ejecutar

- `privacidad-par.sql` cambia lo que ve la web sin sesión: la aplicación pide iniciar sesión. Comprobad que ambos tenéis cuenta y contraseña.
- Clientes antiguos abiertos (service worker o pestañas viejas) pueden seguir escribiendo con el modelo anterior tras la migración 1.

## Después

- Verificar desde la aplicación con **las dos** sesiones y sin sesión.
- Anotar aquí fecha y resultado de lo ejecutado.
