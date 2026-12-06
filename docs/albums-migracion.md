# Álbumes independientes: migración y vuelta atrás (Misión 03.1)

Estado: **preparado en local, sin ejecutar nada** contra la base de datos real. La aplicación funciona igual ANTES y DESPUÉS de migrar: detecta el esquema por sí sola (§4).

Archivos: `sql/albums-independientes.sql` (migración), `sql/albums-independientes-rollback.sql` (vuelta atrás), este documento y la API en `docs/gallery-architecture.md` §13.

## 1. Qué había (hallazgos)

- `photos.album` es **a la vez** el nombre del recuerdo y su agrupación. No hay tabla de álbumes: un «álbum» existe mientras alguien tenga ese texto. Por eso renombrar un recuerdo cambiaba de álbum, no se podía tener un álbum vacío, ni descripción, ni portada, ni contar recuerdos sin leerlos todos.
- El texto es libre y trae variantes históricas («Ojitos», «ojítos», espacios repetidos). La interfaz ya las agrupaba sin distinguir mayúsculas ni acentos (`filters-core.js`), así que el relleno inicial usa el mismo criterio.
- Quién lee o escribe `album` fuera de la capa de datos (a cargo de otros agentes; ver §7): tarjeta (`card.js`), visor (`viewer.js`), formulario (`form.js`, `form-fields.js`) y barra de filtros (`toolbar.js`). `app/services/photos.js` (Inicio) lo pide pero no lo usa. Los módulos antiguos que también lo leían (mapa, galería y Universo) ya no forman parte de la aplicación.
- Lo que NO se puede comprobar desde el repositorio: el tipo real de `photos.id` y las políticas RLS de `photos` (por eso el SQL averigua el tipo y las políticas de `albums` son una propuesta a revisar).

## 2. Modelo

| Concepto | Dónde | Notas |
|---|---|---|
| Nombre del recuerdo | `photos.title` (texto, opcional, ≤ 160) | Propio de cada foto. `''` = sin nombre a propósito; `NULL` = nunca asignado. |
| Álbum | tabla `albums` + `photos.album_id` | Una foto está en **un** álbum o en ninguno. |
| Álbum | `id uuid`, `name` (1–80, único sin mayúsculas ni espacios extremos), `description` (≤ 500), `cover_photo_id`, `created_by`, `created_at`, `updated_at` | Puede estar vacío. |
| Texto histórico | `photos.album` | **Congelado**: no se modifica, no se elimina y la aplicación ya no la escribe. |

Claves foráneas, ambas `on delete set null`: borrar un álbum **no borra recuerdos** (solo les quita el álbum) y borrar la foto elegida como portada deja el álbum sin portada elegida (la interfaz usa la más reciente, sin escribir nada).

## 3. Decisiones y alternativas

1. **Congelar `photos.album` en vez de espejarla.** Alternativa: seguir escribiendo `album = nombre del álbum` en cada cambio para que clientes antiguos sigan viendo grupos. Se descartó: obliga a reescribir N filas cada vez que se renombra un álbum (fallos parciales, carreras entre dispositivos) y mantiene dos verdades que se desincronizan. Coste aceptado: un cliente sin actualizar (pestaña abierta, caché del navegador) no ve los álbumes nuevos hasta recargar; la información no se pierde. Si más adelante hace falta espejarla, es un cambio local en `album-service.js`.
2. **Detectar el esquema, no una bandera.** La primera página de `photos` (`select *`) ya trae `title` y `album_id` si existen: cero peticiones extra al arrancar. La tabla `albums` se pide solo cuando una pantalla necesita álbumes (`store.ensureAlbums()`); si responde «tabla inexistente» (PGRST205) el almacén vuelve al modo antiguo.
3. **Álbumes derivados en modo antiguo.** Sin migrar, `store.albums()` devuelve álbumes con `id` `legacy:<nombre normalizado>` y `legacy: true`, de solo lectura: la interfaz puede pintar lo mismo que hoy y desactivar crear/renombrar/mover.
4. **Portada.** Elegida (`cover_photo_id`) solo vale si esa foto sigue en el álbum y tiene imagen; si no, se deriva (recuerdo más reciente con foto) sin escribir nada.
5. **Nombre único.** El índice de la base ignora mayúsculas y espacios en los extremos; la interfaz es más estricta (también acentos y espacios repetidos) y avisa antes. Si dos dispositivos crean el mismo nombre a la vez, la base responde 23505 y el almacén devuelve `duplicate_name`.
6. **Relleno inicial `min_members`** (por omisión 1: la lista de álbumes queda igual que hoy). Con 2, los nombres de una sola foto pasan a ser solo nombre del recuerdo. Es reversible en ambos sentidos (borrar un álbum no pierde nada); decídelo con la vista previa.
7. **Variante A (recomendada) o B del nombre.** A copia `album` a `title` para que nada se vea vacío; B deja `title` en `NULL` (los recuerdos dentro de un álbum aparecen sin nombre hasta ponérselo). En ambas, un recuerdo sin álbum y con `title` `NULL` sigue mostrando su texto histórico.

## 4. Antes y después de migrar (sin cambiar el cliente)

| | Sin migrar (legacy) | Migrado (v2) |
|---|---|---|
| Arranque | igual que hoy (`select *`, sin peticiones nuevas) | igual: no se pide `albums` |
| `store.capabilities().independentAlbums` | `false` | `true` (tras leer la primera página) |
| Nombre del recuerdo | `album` | `title` (con respaldo histórico, §2) |
| Escritura de nombre | `updatePhoto(id, { title })` guarda en `album` | guarda en `title` |
| Escritura de álbum | `createAlbum/updateAlbum/deleteAlbum/movePhotos/setAlbumCover` → `albums_unavailable`, sin peticiones | una petición a `albums` o a `photos` por operación |
| Subida | `fields.title` va a `album`; `album_id` se descarta | `title` + `album_id`, nunca `album` |
| Migración a medias (columnas sin tabla) | se trata como legacy al sondear `albums` (una petición) | |

Filas con la tabla `photos` vacía: no se puede saber el modo por las filas; el primer `ensureAlbums()` lo descubre.

## 5. Pasos para migrar (cuando se autorice)

1. **Respaldo**: exportar `photos` (y `auth`/`profiles` no hacen falta) desde el panel de Supabase o con `pg_dump`. Con el relleno solo se añaden columnas y se escribe `album_id`/`title`; `album` nunca se toca, pero el respaldo es la vuelta atrás completa.
2. **Revisar** las políticas RLS de `photos` y ajustar las de `albums` en el paso 5 del SQL si hace falta.
3. Ejecutar la **vista previa** (comentada al inicio del SQL) y decidir `min_members` y variante A/B.
4. Ejecutar `sql/albums-independientes.sql` en el editor SQL de Supabase (rol que ignora RLS). Es idempotente; el relleno corre una vez.
5. **Verificar** con las consultas del final del SQL: `album_intacto` igual que antes, suma de recuerdos por álbum, `sin_album`.
6. Abrir la aplicación: Recuerdos debe verse igual; crear un álbum vacío, renombrarlo y mover un recuerdo desde la interfaz de álbumes (otro agente) para probar las políticas reales con tu sesión.

## 6. Vuelta atrás

`sql/albums-independientes-rollback.sql`: **R1** copia a `album` lo que solo existía en el modelo nuevo (recuerdos creados o renombrados tras migrar; no pisa un `album` con texto), **R2** elimina `albums` (cascade; ningún recuerdo se borra) y **R3** (comentado) elimina `title` y `album_id`. La aplicación vuelve sola al modo antiguo (con o sin R3). Se pierde: descripciones, portadas y álbumes vacíos (R2) y los nombres individuales editados tras migrar (R3, solo si se ejecuta).

## 7. Riesgos y puntos que necesitan tu autorización

- **Ejecutar la migración** y el relleno sobre datos reales (nada de esto se hizo).
- **Políticas RLS de `albums`**: propuesta (leer todos, escribir con sesión); hay que contrastarla con las de `photos`.
- **Interfaz**: el formulario ya trabaja con `title` y `album_id` (el almacén lleva `title` a `album` en modo antiguo). Si algo enviara `album` en v2, se **ignora** (aparece en `ignored`). Tarjeta, visor y filtros: comprobarlos en la verificación posterior.
- **Clientes sin actualizar** siguen escribiendo `album` y no verán `albums`; sus altas nuevas quedan sin `title` (el respaldo histórico las muestra).
- **Quién crea álbumes a la vez**: el índice único cubre la carrera; la interfaz recibe `duplicate_name`.
- **Un módulo estático más** en el almacén (`album-service.js`, `memory-names.js`, `places.js`): sin peticiones extra, pero si la sesión de rendimiento fusiona módulos conviene incluirlos.
