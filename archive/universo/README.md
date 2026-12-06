# Universo (cielo nocturno) — archivado

Fuera de servicio por decisión nuestra. `#/universo` redirige a Inicio (`app/router/routes.js` → `REDIRECTS`) y ningún módulo activo carga
estos archivos. **No se ha borrado ningún dato**: el cielo solo leía fotos, notas y mensajes, que siguen donde estaban.

## Qué hay

- `codigo/nightsky.js`, `codigo/nightsky.css`: el motor «V3» (luna del día, estrellas-evento, foto rotatoria).
- `codigo/universo.html`: el marcado de la vista.
- `rendimiento/`: el laboratorio que midió el Universo antes de retirarlo (`universe-ab.mjs`, `diag-universe.mjs`, `run-universe-pair.sh`).
  Conserva sus rutas de importación originales: no se ejecuta desde aquí.

## Cómo estaba conectado

Lo montaba la antigua `app/features/legacy-views.js` (retirada; `git show 4255d15:app/features/legacy-views.js`): cargaba la hoja antigua y las
fotos, pintaba `universo.html` y añadía el script. El motor esperaba estos globales, que **ya no existen**:

| Lo que pedía | Dónde vive ahora |
|---|---|
| `window.messagesModule.dailyMessages` | `content/historico/diarios.js` (vía `app/services/historic.js`) |
| `window.galleryModule.allItems()` y el evento `superGallery:items` | `app/gallery/store.js` |
| `window.supabaseClient` (tabla `notes`) y el evento `notes:updated` | `app/notebooks/notes-service.js` |
| Estilos base compartidos (parte de `styles.css`) | `git show 4255d15:styles.css` |
| `img/moon/N.png` (opcional, nunca existió: dibujaba la luna en SVG) | — |

## Cómo recuperarlo

No volver a conectar los globales. La transformación futura debe ser una vista nativa nueva (`app/universo/`, con `mount`/`show`/`hide`/
`destroy`, estilos propios en `app/design-system/universo/` y datos desde los servicios de la tabla anterior), usando este código solo como
referencia de la astronomía y de la composición. La versión funcional completa de entonces puede verse en una carpeta aparte con
`git worktree add ../Zamge-4255d15 4255d15` (sírvela solo con la vista previa de ese commit y datos simulados).
