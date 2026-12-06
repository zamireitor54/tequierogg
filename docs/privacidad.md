# Privacidad: la interfaz y los datos

Son dos cosas distintas:

- **Privacidad de la interfaz**: no mostrar, esconder, un candado dibujado. Es cortesía. Cualquier archivo publicado con el sitio se puede
  descargar y leer, se vea o no en pantalla.
- **Privacidad de los datos**: la base o el almacén deciden quién puede leer (políticas RLS para vuestras dos cuentas), o el dato sencillamente
  no se publica. Es la única que protege.

Todo lo de abajo está **preparado y sin ejecutar**. Nada se activa sin autorización. «El par» son las dos cuentas de `letter_participants`
(`sql/cartas-nuevas.sql`).

## Qué protege cada cosa

| Contenido | Preparado | Qué queda fuera |
|---|---|---|
| Cartas nuevas, favoritas, lecturas | `cartas-nuevas.sql`: solo el par; los borradores, solo su autor | — |
| Recuerdos y sus datos (nombre, mensaje, fecha, lugar, coordenadas), notas de Cuadernos, perfiles, álbumes, experiencias vistas | `privacidad-par.sql`: además de lo que ya hubiera, hay que ser del par; sin sesión, nada. La aplicación pide iniciar sesión | — |
| Fotografías (los archivos) | Cajón `recuerdos` **privado** (5-dic-2026): el service worker (`sw.js`) firma cada foto y miniatura con la sesión de quien mira (`app/services/photo-access.js`); el aviso diario lleva una dirección firmada que caduca en 2 días | Sin service worker (navegadores muy antiguos o una recarga forzada en escritorio) las fotos no cargan hasta recargar normalmente. Lo ya visto queda guardado en el dispositivo hasta cerrar sesión |
| Segundo capítulo (607 textos) | `segundo-capitulo.sql` + `CHAPTER_TWO_RELEASE.table`: solo el par, solo lo aprobado y solo desde su fecha | Aprobar y cargar los textos |
| Textos de siempre (603) | `privacidad-archivos.sql` + `PRIVATE_TEXTS`: se leen de un cajón privado y la copia publicable ya no los incluye | Mientras el repositorio sea público siguen en él y en su historia |
| Fotos fijas de Inicio (`img/`) | — | Publicadas con el sitio y en el repositorio |
| Voz, guion y fotos de la carta | `voz-privada.sql` + `PRIVATE_CONTENT_ENABLED`: cajón privado con direcciones que caducan | Quien escucha puede guardar el audio |
| Experiencias especiales | La definición pública no lleva contenido personal; lo personal va en el cajón privado | — |
| Notificaciones | `avisos-propietario.sql` y backend que exige sesión de una de las dos cuentas | — |
| Backend | `ZAMGE_PRIVATE_SITE=1`: solo la API y los iconos de los avisos; ni la aplicación, ni textos, ni fotos | — |

La decisión que no resuelve ninguna migración: **el repositorio público**. Lo versionado se puede ver en él aunque el sitio ya no lo publique.
Las opciones son dejarlo así, hacerlo privado (publicar con GitHub Pages desde un repositorio privado depende del plan) o empezar un
repositorio sin esa historia. Es vuestra.

## Textos de siempre en privado (orden)

1. `cartas-nuevas.sql` (comprobar las 2 cuentas) y `privacidad-archivos.sql`.
2. `node tools/export-private-content.mjs` → deja `historico/*.json` en `private/contenido-privado/` (ignorada por git).
3. Subir a mano esos tres archivos al cajón `contenido`, carpeta `historico/`.
4. `PRIVATE_TEXTS.enabled = true` (`app/config.js`) y publicar: `npm run build:site` ya no incluye `content/historico/`.
5. Comprobar con sesión (se leen) y sin sesión (se pide entrar).

Vuelta atrás: `enabled: false` y publicar. El servidor de avisos sigue leyendo `content/historico/` de su despliegue; si algún día esa carpeta
saliera del repositorio, habría que darle otra fuente (no preparada).

## Segundo capítulo en privado (orden)

1. En cada archivo de `private/content-drafts/segundo-capitulo/` revisado, `"status": "approved"` y `"approvedBy"`. Se lee de corrido en
   `npm run dev:borradores` → `/__revision/capitulo/`.
2. `cartas-nuevas.sql` y `segundo-capitulo.sql`.
3. `node tools/export-private-content.mjs` → `segundo-capitulo-carga.sql` (solo lo aprobado), pegarlo en el editor SQL.
4. `CHAPTER_TWO_RELEASE.table = true` y publicar. Los textos nuevos nunca pasan por el repositorio.

Para añadir más aprobados después, repetir 1 y 3 (la carga no pisa lo ya cargado).

## Cómo se comprobó y qué falta comprobar

Pruebas unitarias (`tests/unit/privacy.test.mjs`), las pantallas sin sesión en Chrome con datos simulados y un ensayo de las migraciones, con
su vuelta atrás, en un Postgres en memoria que imita las piezas de Supabase. **No** se ha ejecutado nada en el proyecto real: al aplicarlo
hay que seguir la vista previa y la verificación de cada archivo y probar con las dos sesiones y sin sesión.
