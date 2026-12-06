---
name: zamge-ui-qa
description: Verifica visual y funcionalmente ZAMGE 2.0 en local (capturas a 360–1920 px, desbordes, navegación, modales, rendimiento) con datos simulados. Úsalo al cerrar cualquier cambio de interfaz.
---

# QA de interfaz de ZAMGE

1. `npm run check` (sintaxis, límites entre capas, CSS, iconos, textos, secretos, unitarias).
2. `npm run test:e2e -- layout behavior navigation` más las suites del módulo tocado (lista en `docs/testing.md`). Todo en verde antes de seguir.
3. Capturas: `npm run test:e2e -- --shots <suite>` o `... -- screens`; quedan en `.artifacts/runs/<ejecución>/`. **Míralas** (Read abre imágenes):
   solapes, recortes, contraste, objetivos táctiles < 44 px, texto ilegible, rostros cortados. Una captura bonita no basta: confirma que la
   función existe y se probó. Los controles se prueban con puntero REAL (CDP mouse/touch + `elementFromPoint`), no solo con `.click()`.
4. Rendimiento si cambió: `docs/performance.md`; compara con otra copia del sitio (`perf.mjs` o `launch({ root })`). Informa números reales.
   **Recuerdos (mosaico)**: capturas con fotos reales a 390, 1440 y 1920 px y comprobar a ojo que cada tarjeta tiene la forma de su foto; para
   saltos, un grabador `requestAnimationFrame` DENTRO de la página; probar fotos que fallan (404) y miniaturas lentas.
   **Álbumes**: `schema: 'v2'` y `'legacy'` del arnés. Fechas sin huecos y colecciones de 1–8 resultados a 320–2560 px.
5. Declara explícitamente lo **no verificado** (dispositivos reales, Supabase real, notificaciones push).

**Un solo Chrome a la vez**: `npm run test:e2e` ya toma el candado; una suite suelta: `bash tools/chrome-lock.sh node tests/e2e/<archivo>.mjs`
(`ZAMGE_SHARED_CHROME_LOCK=<carpeta>` para compartirlo entre sesiones). Con varias instancias hay falsos fallos de tiempo y de conexión.

Reglas: solo datos simulados; no ejecutar `server.js`; no tocar `data/`, `.env`, fotos ni Supabase; las salidas van a `.artifacts/` (ignorada).
