# Recuperación y respaldos

## Qué se respalda y dónde

- **El código y su historia** los guarda git (`Desktop\Zamge\.git`). No se hacen copias completas del proyecto.
- **Los datos irreemplazables** (grabación, carta, fotos privadas, textos sin aprobar, documentos de seguridad, `.env`, suscripciones push y
  un `bundle` del historial, que aún no está en ningún remoto) tienen **un respaldo independiente y de solo lectura** fuera del proyecto:
  `%USERPROFILE%\Documents\Respaldo-ZAMGE-datos\`.
- Actualizarlo: `node tools/respaldo-datos.mjs`. Comprobarlo sin escribir: `node tools/respaldo-datos.mjs --comprobar`. Nunca borra ni
  sobrescribe: lo que cambió se guarda como un archivo nuevo con fecha.
- Está **en el mismo disco**: para protegerlo de una avería, copia esa carpeta a un disco externo o a una memoria que guardes vosotros.

## Volver atrás

- **Un archivo retirado** (motores antiguos, estilos, vistas): `git show 4255d15:ruta/al/archivo`.
- **Comparar con un momento anterior** sin otra carpeta: `git diff 4255d15 -- ruta` o `git log -p -- ruta`.
- **El historial completo** si se dañara el repositorio: `git clone "%USERPROFILE%\Documents\Respaldo-ZAMGE-datos\historial\<el más reciente>.bundle" zamge-recuperado`.
- **Las ramas de trabajo ya integradas** quedaron como etiquetas `historial/…` (`git tag --list "historial/*"`).
- **El sitio publicado**: la rama `main` no se ha modificado.
- **Prohibido**: `git reset --hard`, `git clean`, `git checkout --`, `push --force`.

## Verificar la grabación

```powershell
Get-FileHash "private\voz\original\VOZ CARTA VOZ.mp3" -Algorithm SHA256
Get-Content "private\voz\original\SHA256SUMS.txt"
```

## Los recuerdos (Supabase)

El código no contiene las fotos ni las notas. Antes de cualquier migración o despliegue: exportar tablas (panel o `pg_dump`) y descargar el
cajón `recuerdos`. Ninguna copia de seguridad de datos reales se ha hecho desde este repositorio.

## Copia limpia del código

`npm run package:source` → `dist/ZAMGE-codigo-<fecha>.zip` (sin historial, dependencias, claves, datos, `private/`, grabaciones ni salidas).
Lista explícita de lo que entra (`tools/package-source.mjs`). Incluye los textos históricos; nunca fotografías personales (`img/*.jpg`,
`img/home/`) ni documentos personales (`originales/documentos/`). Aborta ante un posible secreto. Al crear una copia nueva retira las
anteriores de `dist/`: solo queda la última. No es un respaldo de los recuerdos.
