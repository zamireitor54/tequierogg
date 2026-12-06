# La carta con voz: dónde vive cada cosa

Estado: la grabación original está intacta y verificada; en este equipo existen la **versión de escucha**, la **transcripción local** y el
**guion con tiempos y fotos**, y la carta se puede abrir en la vista previa privada. **Nada se ha subido, publicado ni activado.**

## Piezas

| Pieza | Dónde | Reglas |
|---|---|---|
| Original (22:45) | `private\voz\original\` (solo lectura, con `SHA256SUMS.txt`; ignorado por git) y su respaldo de datos (`docs/recovery.md`) | Nunca se modifica, recomprime ni publica |
| Herramientas y transcripción | `private\carta-voz\herramientas\` y `transcripcion\` | Todo local: el audio no sale del equipo |
| Fuente editable del guion | `private\carta-voz\guion\fuente.txt` | Aquí se corrige una palabra, se cambia una foto o se ajusta una escena |
| Paquete listo (`guion.json`, `voz.m4a`, `fotos\`) | `private\carta-voz\paquete\` | Lo genera `herramientas\construir.py`; es lo que se subiría |
| Definición pública | `app/experiences/registry.js` | Solo id, título, resumen, `status` y `privateContent.manifest` |
| Quién la vio, avance, completada | Por usuario (`view-record.js`) | En la nube solo tras `sql/experiencias-vistas.sql` |

La versión de escucha es AAC mono ~80 kbps (`.m4a`) de la **grabación completa**: sin recortes, filtros ni cambios de volumen. El mono es la
**media** de los dos canales (`pan=mono|c0=0.5*c0+0.5*c1`; la conversión automática los suma con +3 dB y recorta los picos).
`herramientas\comparar_audio.py` lo comprueba contra el original tramo a tramo (duración, desplazamiento, nivel, picos y parecido).

## Corregir el guion
Lo más cómodo: `npm run dev:carta` → `http://localhost:4173/__revision/` (guarda `guion\correcciones.json` sin tocar el paquete ni la
grabación; `node tools/carta-editor/export.mjs` los aplica a la carpeta de entrega). Para rehacer el paquete desde la fuente:
1. Editar `fuente.txt` (cada línea: `mm:ss.s | texto`; `@escena …` cambia las fotos desde ahí; `{palabra|nota}` marca una duda).
2. Desde la raíz del proyecto: `python -I private\carta-voz\herramientas\construir.py "<ruta del proyecto>"`. Reconstruye el
   paquete y lo valida con las reglas de la aplicación; los tiempos se toman de la grabación.
3. `npm run dev:carta` → `http://localhost:4173/?previa=carta`.

No hace falta tocar el reproductor.

## Almacenamiento para publicarla: Supabase Storage privado + sesión + direcciones firmadas

Cualquier archivo del sitio o del repositorio es público, así que la voz no puede ir ahí.

1. Cajón `voz` **no público** con lectura solo para las dos personas del par (`sql/voz-privada.sql`, requiere antes
   `sql/cartas-nuevas.sql`). Sin escritura desde la aplicación: la carga se hace a mano en el panel.
2. `app/experiences/private-content.js` lee `bienvenida/guion.json` con la sesión abierta y pide **direcciones firmadas** (3 h). No hay
   enlaces permanentes. Hoy está **apagado** (`PRIVATE_CONTENT_ENABLED = false`).
3. Antes de ejecutar nada: comprobar en Supabase Auth que **no se pueden registrar usuarios nuevos** y que ninguna política general de
   `storage.objects` abre todos los cajones.
4. No hay service worker que guarde la grabación: `sw.js` solo atiende avisos.

Límite honesto: una dirección firmada sirve a quien la tenga mientras no caduque, y quien escucha puede guardar el audio. La protección es
contra desconocidos, no contra quien tiene acceso.

Coste: ~14 MB de audio y unas fotos caben en el plan gratuito actual; cada escucha completa consume ese tamaño de la cuota de descarga.

## Formato de `guion.json`

```json
{ "version": 1, "recipient": null,
  "envelope": { "prompt": "…", "dedication": "…", "button": "…", "sealLabel": "…" },
  "audio": { "file": "voz.m4a", "durationMs": 0, "label": "…", "transcript": null },
  "photos": [ { "id": "f001", "file": "fotos/f001.webp", "alt": "…", "width": 0, "height": 0 } ],
  "narration": { "version": 1,
    "segments": [ { "id": "s001", "startMs": 0, "endMs": 4000, "text": "…", "w": [0, 400], "paragraph": true, "page": true } ],
    "scenes": [ { "id": "e001", "startMs": 0, "layout": "una", "photos": ["f001"], "dedication": "…", "side": "izq" } ] },
  "finale": { "atMs": 0, "photos": ["f001"], "title": "…", "line": "…", "button": "…" } }
```

Activarla: `docs/experiencias-especiales.md` («Activarla»).
