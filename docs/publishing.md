# Publicación (nada se publica sin autorización explícita)

## Estado
La rama de trabajo es `zamge-2.0` (local). `main` es lo que está publicado y no se ha tocado.

**No se sube ni se fusiona `zamge-2.0` con su historial local**: se publica como un único commit nuevo sobre `origin/main` (pasos y
comprobación en `docs/private/`).

## Sitio (GitHub Pages)

Hoy Pages publica **toda la rama** `main` desde la raíz: eso incluiría documentación, pruebas, SQL, etc. Dos caminos al publicar 2.0:

| Opción | Cómo | Qué queda en la web |
|---|---|---|
| **Recomendada**: solo archivos públicos y compilados | Settings → Pages → *Source: GitHub Actions*; ejecutar a mano «Publicar sitio» (`.github/workflows/pages.yml`) | Solo `dist/site/` (lista pública), con el JavaScript unido y comprimido |
| Como hasta ahora | *Deploy from a branch* (`main` / root) | Todo lo versionado, navegable por URL |

En ambos casos lo no versionado (grabación, borradores, `.env`) nunca sale, porque no está en git.

`npm run build:site` construye la copia publicable y la compila (necesita `npm install`; `--sin-compilar` la deja como el código fuente). El
flujo de Actions instala las dependencias (`npm ci`) y, si la compilación falla, no publica. Con `PRIVATE_TEXTS` activado, la copia no incluye
`content/historico/` (`docs/privacidad.md`).

Cambios visibles respecto de la versión anterior: desaparecen `styles.css`, `app.js`, `js/`, `css/` y la ruta `zamge-section/mi niña/`
(archivada); `#/universo` redirige a Inicio. Los iconos nuevos están en `img/brand/`; `img/zg-chrome-logo.png` se conserva (versión ligera)
para instalaciones antiguas.

## Backend (Vercel)

`vercel.json`: cron diario y redirección de `/data/*`. Sin `buildCommand` y sin script `build` en `package.json` (el preset Express de Vercel
instala dependencias y crea la función a partir de `server.js`, que importa `express`; un `buildCommand: ""` le hacía publicar solo archivos,
sin servidor). `functions["server.js"].includeFiles` mete en la función los archivos públicos del sitio (si no, la raíz de Vercel da 404); qué se
sirve de ellos lo sigue decidiendo `server/public-files.js`.
`.vercelignore` excluye grabaciones, borradores, documentos, pruebas, herramientas, originales y archivo. `data/` se deja subir a propósito:
sin Supabase configurado el backend lee de ahí las suscripciones.

**Verificar en un despliegue de vista previa** (no en producción) antes de promover: la raíz carga, `/api/push/public-key` responde,
`/data/push-subscriptions.json`, `/server.js` y `/docs/security.md` no devuelven contenido, y el cron sigue configurado.

Variables necesarias: ver `.env.example`. `CRON_SECRET` es obligatorio para `/api/cron/send-daily` y `/api/push/send-test`: sin él
responden 403 y **no se envía ningún mensajito diario**. Configúralo en Vercel **antes** de desplegar esta versión (Vercel lo envía solo como
Bearer en sus crons). Ya no se usa ninguna clave de Anthropic (se retiró `/api/claude`). Los avisos exigen además sesión de una de las dos
cuentas (`ZAMGE_ALLOWED_USER_IDS`, `sql/avisos-propietario.sql`).

Si se cambian las claves VAPID, cada teléfono vuelve a activar los avisos guardándolos de nuevo (la aplicación detecta la clave nueva y
sustituye la suscripción).

**Orden sugerido:** 1) respaldo de datos; 2) configurar `CRON_SECRET` en Vercel; 3) publicar el sitio; 4) desplegar el backend (ya apunta a
`img/brand/`); 5) comprobar una notificación de prueba con el secreto, a un solo dispositivo.

## Comprobaciones previas
```bash
npm run check
npm run test:e2e
npm run build:site     # revisa el inventario de dist/site/
```
