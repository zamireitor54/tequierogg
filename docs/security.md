# Privacidad y seguridad

Los detalles de riesgos y vulnerabilidades concretas **no** van aquí: viven en `docs/private/` (solo en este equipo, ignorada por git).
Qué protege la interfaz y qué protegen los datos: `docs/privacidad.md`.

## Lo que se publica es una lista, no una carpeta

`server/public-files.js` es la única definición de qué archivos puede ver alguien: `index.html`, `manifest.webmanifest`, `sw.js`, `app/` y
`content/` (por extensión) e `img/` (imágenes), más el futuro `content/segundo-capitulo/liberado.json`. Todo lo demás es **privado por
defecto**: `.env`, `data/`, `docs/`, `sql/`, `tests/`, `tools/`, `server/`, `originales/`, `archive/`, `private/`, `.artifacts/`,
respaldos, grabaciones y transcripciones. La comparten:

- el backend (`server/http/site.js`),
- la vista previa local (`npm run dev`, solo `127.0.0.1`, rechaza otros nombres de host),
- el arnés de pruebas,
- la construcción publicable (`npm run build:site` → `dist/site/`, con revisión de secretos).

`tests/unit/public-site.test.mjs` y `packaging.test.mjs` piden rutas privadas y esperan 404 o ausencia.

**Nunca** sirvas esta carpeta con `python -m http.server`, `npx serve` o similares: expondrían la grabación, los borradores y los datos.

> Una carpeta llamada `private/` no es privada por llamarse así: lo es porque está fuera de la lista pública, de git y del despliegue.

## Qué es privado y dónde está

| Cosa | Protección |
|---|---|
| Grabación de voz (original y derivados), transcripciones, audio/video | Ignorados por git (`.gitignore`) y por Vercel (`.vercelignore`); fuera de la lista pública; copia de solo lectura fuera del proyecto |
| `.env`, claves VAPID, `service_role`, `CRON_SECRET` | Solo en `.env` local y en las variables del proveedor |
| Suscripciones push (`data/`) | Fuera de la lista pública; redirigidas en Vercel (`vercel.json`). Ver pendientes en `docs/pendiente.md` |
| Voz, carta, fotos y borradores del segundo año | Todo en `private/`, ignorada por git y fuera de la lista pública (`tests/unit/private-folder.test.mjs`); no se publica nada sin aprobación |

**Lo que ya es público:** el repositorio original es público, así que lo que está versionado (incluidos los textos históricos y las fotos de
`img/`) puede verse en GitHub aunque el sitio no lo enlace. Cambiar eso es una decisión sobre el repositorio, no sobre la aplicación.

## Backend
- CORS limitado a `PUSH_ALLOWED_ORIGINS`; sin `X-Powered-By`; `nosniff`.
- `/api/push/send-test` exige `Authorization: Bearer CRON_SECRET` (403 si no hay secreto). El cron de Vercel usa el mismo secreto si existe.
- La clave «publishable» de Supabase en `app/config.js` es pública por diseño: la protección real son las políticas RLS.
- No se ejecuta el backend con el entorno real en pruebas (su cron envía notificaciones). `ZAMGE_LOCAL_CRON=0` apaga el cron local.

## Texto del usuario
Siempre `textContent` o escapado (`utils/dom.js`); nunca `innerHTML` con datos personales. Librerías externas con versión fija e integridad
(`services/vendor.js`).

## Antes de sacar algo del equipo
`npm run check` · `npm run build:site` / `npm run package:source` (abortan si detectan secretos) · revisar el inventario que imprimen.
