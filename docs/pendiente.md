# Pendientes y autorizaciones necesarias

Nada de esto se hace sin autorización explícita.

## Publicación
- Subir (push), fusionar a `main` y desplegar la versión 2.0, como un único commit nuevo y nunca con el historial local de `zamge-2.0`
  (`docs/publishing.md`; el procedimiento ordenado, en `docs/private/`).
- Elegir cómo publica GitHub Pages (recomendado: *GitHub Actions*, solo archivos públicos).
- Probar el backend en una vista previa de Vercel (`buildCommand: ""`, `.vercelignore`, redirección de `/data/*`).
- Decidir si el enlace antiguo `zamge-section/mi niña/` debe seguir existiendo.
- Decidir si las fotos de `img/` deben seguir siendo públicas.

## Datos y seguridad
- Hay tareas de seguridad pendientes sobre los avisos, las claves y los permisos de Supabase. Detalle, pasos y vuelta atrás **solo** en
  `docs/private/` (este equipo): revísalas antes de volver a publicar.

## Migraciones preparadas (`sql/README.md`)
Álbumes, cartas nuevas, experiencias vistas, segundo capítulo, voz privada, avisos con dueño y privacidad (tablas y archivos). Ninguna
ejecutada.

## Privacidad por decidir (`docs/privacidad.md`)
- Aplicar la privacidad de datos (recomendada) y decidir qué hacer con el repositorio público.
- Fotografías de Recuerdos por direcciones firmadas (cajón privado): misión aparte, no hecha.

## Contenido
- Los 607 textos del segundo año están **aprobados** por su autor (5-dic-2026) y su carga está preparada en `private/contenido-privado/`.
  Falta ejecutar `sql/segundo-capitulo.sql` + la carga en Supabase y poner `CHAPTER_TWO_RELEASE.table = true` (`docs/segundo-capitulo.md`).
- Banda sonora de la carta: lista y probada **solo en este equipo**. Ninguna canción tiene derechos acreditados; no se sube hasta que los
  tenga (`docs/banda-sonora.md`).
- La carta con voz está lista **en este equipo** (`npm run dev:carta`). Falta: que su autor revise las palabras marcadas como dudosas y las
  fotos; después, con autorización en cada paso, carga privada y activación (`docs/experiencias-especiales.md`, «Activarla»).

## Pruebas que faltan
Dispositivos reales (iPhone y Android), Safari/iOS, lector de pantalla, Supabase y notificaciones reales.

## Conocido y por revisar
- El objetivo de < 35 peticiones se cumple con la **copia publicable compilada** (publicando con *GitHub Actions*); sin compilar, Inicio pide
  unas 45 (`docs/performance.md`).

## Deuda técnica menor
- `superGallery:*` son los nombres de los avisos del almacén (heredados); renombrarlos implica tocar muchas pruebas.
- `app/gallery/viewer.js` y `form.js` son grandes; dividirlos cuando se vuelvan a tocar.
- Recuerdos importa visor, formulario y selector de forma estática (candidatos a carga perezosa).
