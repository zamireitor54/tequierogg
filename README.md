# ZAMGE

Nuestro pequeño universo privado: la historia de una pareja en forma de sitio web (recuerdos con fotos, mapa de lugares, cartas diarias,
cuadernos, tiempo juntos y sorpresas). No es un producto ni una red social.

HTML, CSS y JavaScript nativos (sin framework), Supabase para los datos y un backend pequeño de notificaciones en Vercel.

## Puesta en marcha

Requisitos: **Node 22.12 o superior**, git y Google Chrome (solo para pruebas de navegador y para regenerar imágenes).

```bash
npm ci
npm run check        # sintaxis, límites entre módulos, CSS, iconos, textos históricos, secretos y pruebas unitarias
npm run dev          # vista previa local y segura en http://localhost:4173/
```

> No uses `python -m http.server` ni similares sobre esta carpeta: expondrían la grabación, los borradores y los datos privados.
> `npm run dev` solo sirve la lista de archivos públicos y solo en este equipo. La aplicación lee el Supabase configurado en `app/config.js`.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` / `npm run dev:borradores` | Vista previa local (la segunda deja revisar los borradores del segundo año) |
| `npm run dev:carta` | Vista previa local con la carta con voz (privada, fuera del proyecto): `/?previa=carta` |
| `npm run check` | Comprobación general sin navegador |
| `npm run test:unit` | Pruebas unitarias |
| `npm run test:e2e` | Pruebas en Chrome con datos y red simulados (una a una; `-- home letters` para algunas; `-- --shots` capturas) |
| `npm run verify:content` | Los 603 textos históricos siguen idénticos |
| `npm run verify:chapter-two` | Revisión de los borradores del segundo año |
| `npm run build:todo` | CSS e iconos al día y sitio publicable en `dist/site/` (no publica nada). No se llama `build` a propósito: Vercel lo ejecutaría al desplegar el servidor |
| `npm run build:css` / `npm run build:site` | Solo una de las dos partes |
| `npm run package:source` | ZIP limpio del código en `dist/` para revisarlo, sin fotos ni documentos personales; conserva solo el último (`-- --dry-run`) |
| `npm run clean:artifacts` | Borra salidas generadas de `.artifacts/` (solo carpetas creadas por las pruebas; nunca `keep/`) |
| `npm start` | **Backend real** (usa `.env` y su cron envía notificaciones). Para probarlo sin envíos programados: `ZAMGE_LOCAL_CRON=0` |

## Estructura

```
app/        la aplicación            content/   textos históricos (única copia)
server/     backend                  img/       imágenes públicas
tests/      pruebas                  tools/     herramientas de mantenimiento
sql/        migraciones preparadas   docs/      documentación
originales/ imágenes maestras        archive/   fuera de servicio (Universo…)
```

## Documentación

| | |
|---|---|
| [Arquitectura](docs/architecture.md) | módulos, límites, rutas, backend |
| [Datos](docs/data.md) | dónde vive cada cosa y quién puede escribirla |
| [Diseño](docs/design-system.md) | identidad visual, layout, componentes |
| [Privacidad y seguridad](docs/security.md) | qué se publica y qué no |
| [Pruebas](docs/testing.md) · [Rendimiento](docs/performance.md) | cómo verificar |
| [Publicación](docs/publishing.md) · [Migraciones](sql/README.md) | preparadas, sin ejecutar |
| [Recuperación](docs/recovery.md) · [Pendientes](docs/pendiente.md) | respaldos y lo que falta autorizar |
| [Sorpresas](docs/experiencias-especiales.md) · [Voz privada](docs/audio-privado.md) · [Segundo año](docs/segundo-capitulo.md) | |
| [Recuerdos](docs/gallery-architecture.md) · [Fotos](docs/photo-architecture.md) · [Lugares](docs/lugares.md) | contratos por módulo |

Antes de cambiar nada, lee [CLAUDE.md](CLAUDE.md): reglas que protegen los recuerdos.
