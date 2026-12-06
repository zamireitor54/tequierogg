# Archivo del proyecto (fuera de servicio)

Nada de esta carpeta forma parte del sitio: no se sirve (ni en el backend ni en la vista previa), no se publica y ningún código de `app/` o
`server/` la importa. Se conserva porque tiene valor para el futuro.

| Carpeta | Qué es | Estado |
|---|---|---|
| `universo/` | La experiencia «Universo» (cielo nocturno) y su laboratorio de rendimiento | Fuera de servicio por decisión nuestra; se transformará en el futuro. Ver `universo/README.md` |
| `zamge-section/` | La página de cumpleaños independiente («mi niña») | Anterior a ZAMGE 2.0. Ver `zamge-section/README.md` |
| `imagenes/` | `tab-love.svg`, un icono de pestaña que ya no usa nadie | Histórico |

El resto del código antiguo retirado en la consolidación (motores `js/*.js`, `notes.js`, `styles.css`, `css/`, copias `deployed-*`) **no se
duplica aquí**: está íntegro en el historial de git, commit `4255d15`. Para leer un archivo sin tocar el árbol:

```bash
git show 4255d15:js/gallery.js
```

Para recuperar todo el árbol de aquel momento en una carpeta nueva y aparte: `git worktree add ../Zamge-4255d15 4255d15`.
