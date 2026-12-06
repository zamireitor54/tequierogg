// ÚNICO sitio que dice dónde vive lo privado: la carpeta `private/` del proyecto. Está fuera de git, del servidor, de la copia publicable y
// de la exportación del código (docs/privacidad.md). Las herramientas locales toman las rutas de aquí.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const PRIVATE_FOLDER = 'private';

/** Rutas privadas de un proyecto (por omisión, este; las pruebas usan carpetas temporales). */
export function privatePaths(root = ROOT) {
  const base = path.join(root, PRIVATE_FOLDER);
  return {
    base,
    /** La grabación original (no se toca). */
    voice: path.join(base, 'voz', 'original'),
    /** Guion, fotos, correcciones y herramientas de la carta; `paquete/` es lo que se escucha. */
    letter: path.join(base, 'carta-voz'),
    letterPackage: path.join(base, 'carta-voz', 'paquete'),
    /** Textos pendientes de aprobación. La vista previa los sirve como `content-drafts/…`. */
    drafts: path.join(base, 'content-drafts'),
    chapterTwo: path.join(base, 'content-drafts', 'segundo-capitulo'),
    /** Lo preparado para subir a mano cuando se autorice. */
    contentExport: path.join(base, 'contenido-privado'),
  };
}
