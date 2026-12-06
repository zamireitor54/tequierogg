# Banda sonora de la carta con voz

Música de fondo **opcional** para la carta narrada. El código es público (`app/experiences/soundtrack.js`). La música y su manifiesto son
**privados** y viven fuera de git, de la copia publicable, de Vercel y de la exportación del código.

## Dónde vive

```
private/carta-voz/musica/
  originales/          las canciones tal como llegaron (solo lectura: nada las sobrescribe)
  optimizadas/         copias derivadas (volumen normalizado a −18 LUFS, AAC 128 kbps, sin metadatos)
  banda-sonora.json    qué fragmento suena en cada momento de la narración (editable)
```

Para regenerar una copia optimizada se usa ffmpeg y no se toca el original:
`ffmpeg -i originales/X.mp3 -map 0:a:0 -map_metadata -1 -af loudnorm=I=-18:TP=-2:LRA=11 -c:a aac -b:a 128k optimizadas/x.m4a`

## El manifiesto

- `mix` es la mezcla general:
  - `gain`: multiplicador global.
  - `duck`: el factor de agache mientras hay voz (0,55 ≈ la música baja casi a la mitad).
  - `minPauseMs`: las pausas más largas que esto dejan subir la música.
  - `riseMs` / `fallMs`: cuánto tarda en subir en una pausa y en volver a bajar antes de que regrese la voz.
- `tracks`: `{ id, file, title, rights }`.
  - `file` es relativo a `musica/`.
  - `rights` vale `"autorizada"` solo cuando se tengan los derechos o permisos para alojarla y reproducirla así.
  - Con `"pendiente"`, la pista suena **únicamente** en la vista previa local (`npm run dev:carta`).
- `cues` son los fragmentos: `{ id, track, startMs, endMs, offsetMs, gain, fadeInMs, fadeOutMs, duck?, opening? }`.
  - `startMs` / `endMs`: los milisegundos de la narración (el reloj de la voz) en los que suena.
  - `offsetMs`: el punto de la pista en que empieza.
  - `gain`: el volumen del fragmento (de 0,06 a 0,12).
  - `opening: true`: el fragmento empieza con el gesto que abre el sobre y continúa, sin saltos, cuando arranca la voz.

## Cómo suena

- **La voz manda.** La voz no se toca: ni su volumen, ni su duración, ni sus silencios. La única fuente de tiempo es `audio.currentTime` de la voz.
  - La lectura llama a `sync(posición, sonando)` en cada paso, y en cada llamada se recalcula qué fragmento toca, en qué punto y con qué volumen.
  - No hay temporizadores propios, salvo el fundido final de unos 5 s.
- **Pausa y saltos.**
  - Pausar la voz pausa la música.
  - Con ±10 s, la barra o «Volver a empezar», la pista se recoloca si se desvió más de 1,5 s.
- **Canales.**
  - Hay como mucho dos canales `<audio>`, para cruzar fundidos.
  - Una pista se pide unos 8 s antes de su fragmento; no hay precarga masiva.
- **Volumen.**
  - Se controla con Web Audio (GainNode), lo único que funciona en iPhone.
  - Sin Web Audio y sin volumen ajustable, la música no suena: nunca puede quedar más fuerte que la voz.
- **Fallos.** Si una pista falla, se calla y no se vuelve a pedir; la voz sigue.
- **«Opciones» → «Música de fondo».**
  - Enciende o apaga la música y tiene su propio volumen.
  - La preferencia se guarda en el navegador (`zamge.carta.musica`).

## Producción

- En producción solo suenan las pistas marcadas como `"autorizada"`. El cargador (`private-content.js`) descarta las demás.
- La carta en producción no lleva banda sonora mientras ninguna pista tenga derechos acreditados.
  - Tener el archivo MP3, o que solo dos personas puedan escucharla, no acredita esos derechos.
  - Para añadirla:
    1. Subir `banda-sonora.json` y las pistas autorizadas al cajón privado `voz`, junto al guion.
    2. Añadir `"soundtrack": "musica/banda-sonora.json"` al guion exportado.
- La vista previa local (`tools/private-preview.mjs`) añade ese campo sola cuando existe `private/carta-voz/musica/banda-sonora.json`.
  Sirve únicamente el manifiesto y las pistas que este nombra.
