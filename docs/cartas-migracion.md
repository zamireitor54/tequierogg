# Cartas nuevas: migración y vuelta atrás (Misión 04)

Estado: **preparado en local, sin ejecutar nada** contra la base de datos real. La aplicación funciona igual ANTES y DESPUÉS de migrar: detecta el esquema por sí sola (§5) y las 603 cartas históricas no dependen de la base de datos en ningún caso.

Archivos: `sql/cartas-nuevas.sql` (migración), `sql/cartas-nuevas-rollback.sql` (vuelta atrás), este documento, `app/letters/letter-service.js` (única escritura) y `docs/architecture.md` («Cartas: datos y fechas»).

## 1. Qué hay y qué NO se toca

- Las **603 cartas históricas** viven en `content/historico/` (365 diarias del primer capítulo, notitas, abrazos, razones, cumpleaños y 8 cartas mensuales); la aplicación y el servidor de notificaciones leen esos mismos archivos. **Nada de esta migración los copia, los mueve ni los reescribe**: `tools/verify-letters.mjs` compara cada mensaje, su orden y su fecha con `tests/fixtures/letters-baseline.json` (solo hashes SHA-256 y metadatos, jamás el texto) y falla si cambia un solo carácter.
- El **primer capítulo** (17-nov-2025 → 16-nov-2026, 365 días) **no es una fila** de `letter_chapters`. Esa tabla es solo para capítulos NUEVOS.
- No se tocan `photos`, `albums`, `notes`, `profiles`, Storage ni Auth. `letter_photos` solo *referencia* `photos`.

## 2. Modelo

| Tabla | Para qué | Notas |
|---|---|---|
| `letters` | Cartas nuevas | `title` (1–160), `body` (≤ 20 000, texto exacto), `kind` (`single`, `anniversary`, `monthly`, `dated`), `letter_date` (obligatoria si `dated`), `status` (`draft`, `published`), `publish_at` (`NULL` = visible ya; futuro = programada), `author_id` (la sesión; nunca cambia), `chapter_id`. |
| `letter_chapters` | Capítulos nuevos | `title`, `description`, `starts_on`, `ends_on`, `position`. Borrar un capítulo deja sus cartas sin capítulo (`on delete set null`). |
| `letter_photos` | Fotografías de una carta | Clave `(letter_id, photo_id)`; `photo_id` con el mismo tipo que `photos.id`. Borrar la carta quita el vínculo; borrar la foto solo quita el vínculo. |
| `letter_favorites` | Favoritas por persona | `(user_id, letter_id)`. |
| `letter_reads` | Leídas por persona | `(user_id, letter_id)` + `read_at`. |
| `letter_participants` | El par que puede leer y escribir | Lista cerrada de `user_id`. Sin ella, estar autenticada no distingue a «las dos personas» de cualquiera que se registre. |

### Decisión: `letter_id` en favoritas y leídas es **texto, sin clave foránea**

El borrador de la misión proponía `uuid`. Las cartas históricas **no son filas** (`c1-001`…`c1-365`, `monthly-2026-04`, `note-007`, `hug-012`, `reason-099`, `birthday-003`) y también se pueden marcar como favoritas o leídas. Con `uuid` y clave foránea solo funcionarían las cartas nuevas. Con texto, el id estable sirve para las 603 históricas y para las nuevas (su `uuid` como texto). Coste: sin integridad referencial automática; un disparador (`letters_cleanup`) limpia favoritos y lecturas al borrar una carta nueva, y un `check` limita el formato del id. Coste aceptado: un id inexistente se puede marcar, y no hace daño (no se muestra en ningún sitio).

## 3. Permisos (RLS): propuesta, REVÍSALA antes de ejecutar

No se pudo leer el RLS real desde el repositorio. Es una **propuesta más estricta** que la de fotos y álbumes, porque aquí hay intimidad (borradores, cartas programadas):

- `letters`: leer → solo el par, y de la otra persona solo lo `published` cuya `publish_at` ya llegó (o es `NULL`); sus borradores y cartas programadas solo las ve su autor. Crear, editar y borrar → solo el autor. Un disparador (`letters_guard`) impide cambiar `id`, `author_id` y `created_at` y fija `created_at`/`updated_at` en la base (no se puede antedatar).
- `letter_chapters`: leer y crear → el par; editar y borrar → quien lo creó.
- `letter_photos`: leer → quien puede leer la carta; escribir → solo el autor de la carta.
- `letter_favorites` / `letter_reads`: cada persona solo ve y escribe lo suyo.
- `letter_participants`: cada persona ve su propia fila; la aplicación no la modifica (solo el editor SQL).
- `anon` no tiene ningún privilegio sobre ninguna de las seis tablas.

La aplicación se defiende además en el cliente (`isVisibleTo` en `letter-service.js`): aunque el RLS real fuera más laxo que esta propuesta, un borrador o una carta futura ajena **no se muestra**. Es defensa en profundidad, no sustituye al RLS.

**Honestidad sobre las pruebas:** `tests/e2e/lib/mock-letters.mjs` simula en memoria *estas* políticas propuestas, las restricciones y los disparadores. Demuestra que el servicio las respeta; **no demuestra** que el RLS real de tu proyecto las tenga. Eso solo se prueba ejecutando la migración y probando con dos sesiones reales (§6, paso 7).

## 4. Qué cambia y qué no en la aplicación

| | Sin migrar (legacy) | Migrado (v2) |
|---|---|---|
| Las 603 cartas históricas | iguales | iguales |
| `letterService.capabilities()` | `{ available: false, schema: 'legacy' }` (una petición de sondeo, se recuerda) | `{ available: true, schema: 'v2' }` |
| Escribir, publicar, borrar, favoritas, leídas en cuenta | `letters_unavailable` (503), **sin ninguna petición de escritura** | una petición por operación |
| Leídas | solo en este dispositivo (`zamge.letters.read.v1`), y la interfaz debe decirlo | se unen con las de la cuenta (`readState.attachRemote(letterService.readRemote())`) |
| «Publicar» | nunca se simula en `localStorage`: sin esquema falla honestamente | persiste de verdad o falla |

## 5. Pasos para migrar (cuando se autorice)

1. **Respaldo externo** de la base (panel de Supabase o `pg_dump`). La migración solo *crea* tablas, pero el respaldo es la vuelta atrás completa.
2. **Revisar** las políticas del §3 y las del RLS actual de `photos` (el SQL averigua el tipo de `photos.id`).
3. Ejecutar la **vista previa** (comentada al inicio del SQL): ¿cuántos usuarios hay en `auth.users`? ¿Son exactamente las dos personas del par?
4. Ejecutar `sql/cartas-nuevas.sql` en el editor SQL de Supabase (rol que ignora RLS). Es idempotente y corre en una sola transacción.
5. **Rellenar `letter_participants`.** El paso 8 del SQL lo hace solo si `auth.users` tiene 1 o 2 usuarios. Si tiene más, queda **vacía y nadie podrá leer ni escribir cartas** hasta ejecutar a mano el paso 9 con los dos correos. Es el comportamiento seguro por diseño.
6. **Verificar** con las consultas del final del SQL: `participantes = 2`, RLS activo en las seis tablas, **0 filas** de `anon` en los privilegios.
7. **Probar con dos sesiones reales:** crear un borrador (la otra persona NO debe verlo), programarlo para dentro de unos minutos (tampoco), publicarlo (ahora sí) y marcarla favorita y leída. Cualquier fuga aquí es un fallo del RLS real, no de la aplicación.

## 6. Vuelta atrás

`sql/cartas-nuevas-rollback.sql`:

- **R1** copia las seis tablas a `*_respaldo_AAAAMMDD` dentro de la base, **con RLS activado y sin políticas** (no se ven por la API, solo desde el editor SQL). Es lo único que evita perder lo escrito.
- **R2** elimina las tablas y funciones nuevas. No toca `photos`, `albums`, `notes` ni Auth.
- **R3** (comentado) elimina los respaldos; solo cuando ya hayas exportado el contenido.

La aplicación vuelve sola al modo legacy; las 603 cartas históricas siguen leyéndose igual. Se pierde, si no conservas el respaldo: las cartas escritas, capítulos, favoritas y lecturas.

## 7. Riesgos y puntos que necesitan tu autorización

- **Ejecutar la migración** (nada de esto se hizo) y **el RLS real**, que no se pudo inspeccionar.
- **`letter_participants` vacía** deja las cartas nuevas inaccesibles hasta rellenarla (a propósito).
- **`photos.id`**: su tipo real no se pudo comprobar; el SQL lo averigua en una sentencia dinámica y falla con un mensaje claro si `photos` no existe.
- **`on delete restrict` en `author_id`**: no se puede borrar un usuario que haya escrito cartas, para que borrar a alguien no arrastre sus textos. Si se quiere otra política, se cambia antes de ejecutar.
- **Nombres de autor**: `letters` solo guarda `author_id`; la interfaz debe resolver el nombre con `photoService.fetchProfileById` y `formatProfileLabel`, igual que Recuerdos.
- **Fecha de cumpleaños**: no está en el repositorio; el calendario admite fechas especiales inyectables (`extraSpecialDates`) cuando se decida.
- **Leídas fuera del dispositivo**: hasta migrar son locales; la interfaz debe mostrar el alcance con `readState.scope()` y no prometer sincronización.
