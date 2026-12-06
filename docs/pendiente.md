# Pendientes y autorizaciones necesarias

Estado al 6-dic-2026. Nada de lo pendiente se hace sin autorización explícita.

## Hecho (6-dic-2026, autorizado)
- ZAMGE 2.0 publicado en GitHub Pages y Vercel como commits limpios (nunca con el historial local de `zamge-2.0`; `docs/publishing.md`).
- Supabase: registro cerrado, las 9 migraciones de `sql/README.md` ejecutadas (la 9 es «Mi pequeño rincón»), los cajones `recuerdos`, `voz`
  y `contenido` privados (fotos por direcciones firmadas), los 607 textos del segundo capítulo en su tabla.
- La carta con voz está activa para quien la recibe; quien la grabó la ve como «Nuestra carta especial».
- «Mi pequeño rincón» (`docs/rincon.md`): actividad compartida con consentimiento, «Mis palabras para ella» (revisiones), detalles y
  «Nuestro espacio digital».

## Por decidir
- Si el enlace antiguo `zamge-section/mi niña/` debe seguir existiendo.
- Qué hacer con el repositorio público (las fotos de `img/` y los textos históricos siguen en él) (`docs/privacidad.md`).
- Banda sonora de la carta: ninguna canción tiene derechos acreditados; no se sube hasta que los tenga (`docs/banda-sonora.md`).
- GitHub Pages publica desde la rama (sin permisos de administración no se puede pasar a *GitHub Actions*).

## Límites conocidos
- Un texto programado «con aviso» sale con el aviso diario de las 6:00 (el plan gratuito de Vercel permite un cron al día).
- Las revisiones de «Mis palabras para ella» no adjuntan fotos: las cartas nuevas con fotos se crean en Cartas → Cartas nuevas.
- La transferencia mensual de Supabase y el uso de Vercel salen «No disponible» en el rincón (leerlos exigiría una llave de administración).

## Pruebas que faltan
Dispositivos reales (iPhone y Android), Safari/iOS, lector de pantalla, la sesión real de cada cuenta en producción y notificaciones reales.

## Conocido y por revisar
- El objetivo de < 35 peticiones se cumple con la **copia publicable compilada**; sin compilar, Inicio pide unas 45 (`docs/performance.md`).

## Deuda técnica menor
- `superGallery:*` son los nombres de los avisos del almacén (heredados); renombrarlos implica tocar muchas pruebas.
- `app/gallery/viewer.js` y `form.js` son grandes; dividirlos cuando se vuelvan a tocar.
- Recuerdos importa visor, formulario y selector de forma estática (candidatos a carga perezosa).
