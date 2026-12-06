# «Mi pequeño rincón»

Ruta `#/rincon` (desde **Más**). Módulo `app/rincon/`, estilos `app/design-system/rincon/`, servidor `server/services/rincon.js` +
`server/http/rincon-routes.js`, base `sql/rincon.sql` (migración 9). Pruebas: `tests/unit/rincon-client.test.mjs`,
`tests/unit/rincon-server.test.mjs`, `tests/unit/letters-revisions.test.mjs` y `tests/e2e/rincon.mjs`.

## Quién ve qué

- El papel de autor vive en la base (`zamge_roles`, se asigna a mano en el panel; nunca en el repositorio) y lo responde
  `zamge_is_author()`. El navegador solo oculta pestañas: quien decide es la base (RLS) y el servidor.
- **Autor**: Actividad compartida · Mis palabras para ella · Detalles y avisos · Nuestro espacio digital.
- **La otra cuenta**: Actividad compartida (lo que ella comparte y lo que le comparten) · Detalles y avisos.
- Sin sesión: nada (políticas `zg_sin_anon` y `zg_solo_par` también en las tablas nuevas).

## Actividad compartida (sin vigilancia)

- Cada cuenta decide qué comparte (`couple_sharing`, todo apagado por omisión): lecturas confirmadas, su hora, aperturas, favoritos,
  reacciones, días de visita y avance de la carta narrada. Lo que no se comparte **no se escribe**; apagar una opción oculta también lo
  anterior (`rincon_partner_activity()` aplica las opciones de hoy) y cada cuenta puede borrar lo que compartió.
- «Abierto» y «Lectura confirmada» son distintos: leer solo cuenta al tocar «Ya la leí». Sin datos: «Sin información compartida».
- Nunca: ubicación, movimientos del dispositivo, pulsaciones, contenido de notas, actividad fuera de ZAMGE ni avisos porque alguien no abrió algo.
- Carta narrada: «la escuchó completa» exige haber **escuchado** al menos el 85 % (tramos reales de 5 s, `app/experiences/coverage.js`).
  Adelantar hasta el final no cuenta. El avance propio (Inicio, «Continuar escuchando») no cambia por compartir.

## Mis palabras para ella (solo el autor)

- Todo cambio es una **revisión** en `content_revisions`: los originales (`content/historico/`, `chapter_two_texts`) nunca se tocan.
  Historial completo, borradores (solo el autor los ve), programados, restaurar cualquier versión, volver al original y comparar por palabras.
- Lo vigente para las dos cuentas lo da `content_effective()`. A quien no es el autor no le llega el texto de un día que aún no llega.
- Un mensaje principal por fecha: un diario cambia de día solo **intercambiándose** con otro (un lote, todo o nada: `content_publish_batch`).
- Dedicatorias: textos nuevos con fecha (`ded-AAAA-MM-DD-N`), se leen después del mensaje del día, nunca lo sustituyen ni generan otro aviso.
- Cómo llega un texto nuevo: en silencio · con aviso (uno, a su cuenta y si tiene avisos) · programado (con aviso opcional, que sale con el
  aviso diario de las 6:00 siguiente: el plan gratuito de Vercel solo permite un cron al día) · sorpresa (sin aviso ni pista).
- El aviso diario usa la versión publicada del mensaje del día (`server/services/revisions.js`).
- Las cartas nuevas **con fotos** siguen en Cartas → Cartas nuevas (tabla `letters`).

## Detalles

Abracito, besito, pensando en ti, te extraño, buenas noches, buenos días, te dejé una cartita, tengo una sorpresa. Los envía el servidor
(`POST /api/detalles`) a la otra cuenta; la base limita la frecuencia (6 cada 10 min y el mismo una vez por minuto). Quien recibe decide si
llegan con aviso. Nada se envía solo ni a nombre de nadie: lo único personal es la nota que escribe quien lo envía. Se abren en
`#/detalle?id=…` (una ráfaga breve de corazones; ver `docs/experiencias-especiales.md`). A quien envía no se le muestra si el otro lo vio.

## Nuestro espacio digital (solo el autor)

`GET /api/rincon/espacio` llama a `rincon_storage_usage()` (solo `service_role`, nunca desde el navegador; caché de 10 min, «Medir de nuevo»
la ignora). Archivos por cajón y tipo, tamaño de la base y recuentos. La transferencia mensual de Supabase y el uso de Vercel dicen
**«No disponible»**: leerlos exigiría guardar una llave de administración. Los límites (consultados el 6-dic-2026: Supabase Free 1 GB de
archivos, 500 MB de base, 5 GB + 5 GB en caché de transferencia al mes; Vercel Hobby 100 GB y 1 M de llamadas) son de servicios distintos
y no se suman.
