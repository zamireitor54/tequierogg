# Segundo capítulo de Cartas (17-nov-2026 → 16-nov-2027)

Estado (4-dic-2026): **implementado en local con los 607 textos escritos por el autor**, en borrador hasta que los apruebe. Nada se ha publicado ni desplegado; la aplicación los muestra marcados como «Borrador para revisión».

**Leerlos de corrido:** `npm run dev:borradores` (o `dev:carta`) → `http://localhost:4173/__revision/capitulo/` (todos, también los días que
aún no llegan; página sin JavaScript, solo lectura, solo en este equipo).

## Qué es y qué no es
- Un año más de mensajes, **independiente del primero**: `CHAPTER_TWO` (`app/config.js` → `LETTERS_CHAPTER_TWO`, resuelto en `app/letters/dates.js`) empieza el 17-nov-2026 y termina el 16-nov-2027 (365 días). El 3-dic-2026 es el **Día 17** del segundo capítulo; el primer capítulo conserva sus 365 días y su numeración.
- No reemplaza nada: el primer año (365 diarios, 8 cartas del día 11, 50 notitas, 50 abrazos, 100 razones, 30 cumpleaños) sigue **idéntico** a `tests/fixtures/letters-baseline.json` (cantidad, ids, orden y hash del texto). Los textos nuevos se SUMAN con ids propios y `year: 2`.
- La fecha de inicio de la pareja y el contador de «Nuestro tiempo juntos» no se tocan; el día 11 sigue significando lo mismo (carta mensual) y **el 11-ene-2027 es el primer aniversario** (`variant: 'anniversary'`).

## Contenido (607 textos nuevos)
| Colección | Archivo | Cantidad | ids | Fechas |
|---|---|---|---|---|
| Diarios (colección `chapter-two`) | `diarios.json` | 365 | `c2-001`…`c2-365` | 17-nov-2026 → 16-nov-2027 |
| Cartas del día 11 (`months`) | `mensuales.json` | 12 | `monthly-2026-12`…`monthly-2027-11` | 11-dic-2026 … 11-nov-2027 (el 11-ene-2027 = aniversario) |
| Notitas (`love-notes`) | `notitas.json` | 50 | `note-y2-001`… | — |
| Para cuando necesites un abrazo (`hugs`) | `abrazos.json` | 50 | `hug-y2-001`… | — |
| 100 razones (`reasons`) | `razones.json` | 100 | `reason-y2-001`… | — |
| Cumpleaños (`birthday`) | `cumpleanos.json` | 30 | `birthday-y2-001`… | — |

Cada archivo: `{ schema: 1, collection, chapter: 2, status: 'draft'|'review'|'approved', contentVersion, approvedBy?, items: [{ id, number, text, mood, form, dateKey?, title?, kind? }] }`. Reglas: `id` estable y único; `number` cuenta DENTRO del capítulo; `dateKey` real (diarios y mensuales); `contentVersion` sube si se corrige un texto; `approvedBy` solo con `status: 'approved'`. El texto no lleva el rótulo «Día N:» (lo pone la aplicación) ni HTML ni enlaces.

Dónde viven: `private/content-drafts/segundo-capitulo/` (la vista previa los sirve como `content-drafts/…`) — **fuera de git** (`.gitignore`) y fuera del despliegue: el repositorio es público y el contenido no está aprobado. Se respaldan con el resto de los datos irreemplazables (`docs/recovery.md`). Las dudas editoriales para revisar están en `private/content-drafts/segundo-capitulo/DUDAS-PARA-REVISAR.md` (local).

## De dónde salen (sin IA en la aplicación)
La aplicación **no llama a ninguna IA** ni genera mensajes cada día: son archivos estáticos revisables. La edición vigente es la escrita por el
autor en su documento privado, importada **letra por letra** con `tools/import-segundo-capitulo.mjs` (identificadores estables; el del
documento queda en `sourceId`; lo que hubiera antes se conserva en `version-anterior-N/`). `tools/verify-segundo-capitulo.mjs` (`--final`)
revisa esquema, ids, fechas, recuentos, repeticiones y solapamiento literal con los originales; solo imprime recuentos e identificadores.
Las guías de voz y de hechos (`GUIA-DE-VOZ-*.md`, `HECHOS-DOCUMENTADOS*.md`) pertenecen a la edición anterior.

## Cómo llega a la aplicación
`app/letters/chapter-two.js` (módulo sin DOM) valida cada archivo y descarta con aviso lo que no cumple (nunca corrige ni inventa). `content.js` los suma a los históricos y expone `year`, `chapterTwoInfo()`, `chapterTwoDateKeys()`, `summaryOf(2)` y `yearsOf(colección)`.
- **Vista previa local** (localhost y redes privadas): lee `content-drafts/segundo-capitulo/*.json` (en disco, `private/content-drafts/`). Si no existen, no pasa nada (sondea un solo archivo).
- **Producción**: no pide nada mientras `CHAPTER_TWO_RELEASE` tenga `url: null` y `table: false` (hoy). Dos caminos al aprobar:
  `table: true` (**recomendado**, privado: tabla con RLS, orden en `docs/privacidad.md`) o `url` (archivo público «liberado» por fechas,
  `tools/release-segundo-capitulo.mjs --through AAAA-MM-DD --write`; cualquiera que lo descargue lo lee).
- Las pruebas (`tests/e2e/lib/harness.mjs`) **nunca** leen los borradores reales (responden 204): usan `tests/fixtures/chapter-two-fixture.mjs`.

## Fechas, calendario y lectura
- Un solo motor de fechas y de calendario para los dos capítulos (no hay segundo calendario). Navegación libre (2025, 2026, 2027 y posteriores); «Hoy» es siempre el día de **America/Bogota**.
- Marcadores: el primer capítulo es estructural; el segundo solo marca los días que **tienen texto cargado**. Un día con diario y carta mensual (el 11) trae **los dos contenidos a la vez** (ninguno sustituye al otro) y el calendario muestra un indicador extra.
- Un día futuro con texto cargado se reconoce como «preparado» (candado) **sin mostrar su texto**: ni en el calendario, ni en la tarjeta de Inicio, ni en el lector, ni en la búsqueda.
- La tarjeta «Palabras para mi niña» de Inicio sigue la fecha elegida: con texto del segundo capítulo lee ese día; sin él (producción sin liberar) mantiene el recuerdo del archivo, rotulado y con su fecha original.
- Los mensajes anteriores siguen accesibles; el lector pasa de `c1-365` a `c2-001` sin saltos.

## Límite honesto del alojamiento estático y publicación segura
Un archivo estático publicado es público: ocultar un texto futuro con CSS **no** lo protege (cualquiera puede abrir el JSON). Por eso la
opción recomendada es la tabla `chapter_two_texts` (`sql/segundo-capitulo.sql`, sin ejecutar): solo vuestras dos cuentas, solo lo aprobado y
solo desde su día en Bogotá; `tools/export-private-content.mjs` genera la carga de lo aprobado fuera del proyecto y
`CHAPTER_TWO_RELEASE.table = true` activa el cargador (`app/letters/chapter-two.js`). Los textos no pasan por el repositorio.

## Qué falta (autoriza el autor)
- Revisar y aprobar los textos (`status: 'approved'` + `approvedBy`); corregir lo que haga falta (subir `contentVersion`).
- Ejecutar la migración y cargar lo aprobado; publicar. Todo con autorización en cada paso.
