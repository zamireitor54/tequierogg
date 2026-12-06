---
name: zamge-safe-development
description: Protocolo de seguridad para trabajar en ZAMGE (datos irreemplazables, repositorio público, git sin comandos destructivos, sin despliegues ni ejecución de server.js). Úsalo antes de commits, cambios de backend/datos o pruebas con red.
---

# Desarrollo seguro en ZAMGE

**Antes de empezar:** `git status`; trabaja en `zamge-2.0` (nunca en `main`), siempre en la carpeta del proyecto: sin worktrees, clones ni
copias completas. Lo privado está en `private/`; recuperación y respaldo de datos en `docs/recovery.md`.

**Nunca:** `git reset --hard`, `git clean`, `git checkout --`, `push --force`, push, merge a `main`, despliegues; ejecutar `server.js` con el
entorno real (su cron envía push); modificar fotos, notas, perfiles, tablas, RLS, Storage o suscripciones reales; ejecutar migraciones;
subir `.env`, claves, `data/push-subscriptions.json`, nada de `private/` ni de `docs/private/`, audio, transcripciones, borradores o fotos
privadas. No transcribas ni conviertas la grabación sin autorización; el original no se modifica jamás.

**Commits locales:** añade archivos por nombre (`git add <ruta>`), nunca `git add -A`. Revisa `git diff --cached --stat` y busca secretos
(`sb_secret`, `service_role`, `VAPID`, `BEGIN PRIVATE`, endpoints push) antes de confirmar. `data/push-subscriptions.json` (cambio previo del
usuario) **no se commitea**.

**Servir en local:** solo `npm run dev` (lista pública, solo localhost). Nunca `python -m http.server` ni similares sobre la carpeta.

**Pruebas:** `npm run check`, `npm run test:unit`, `npm run test:e2e` (Supabase/Vercel/OSM simulados, lo externo bloqueado). El backend se
prueba como módulos (`server/app.js` con dobles), nunca arrancando `server.js`.

**Texto histórico:** `content/historico/*.js` no se edita ni se reordena (`npm run verify:content`).

**Publicar algo nuevo** (añadir a `server/public-files.js`) es una decisión de privacidad: pruébalo en `tests/unit/public-site.test.mjs`.
