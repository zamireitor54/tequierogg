// Hoja de estilos de Recuerdos 2.0 (paquete generado por tools/build-css.mjs). Se pide una sola vez y solo cuando hace falta:
// al entrar en Recuerdos o al abrir desde otra vista el visor / el diálogo de sesión.
// CSS_VERSION la escribe tools/build-css.mjs (hash del contenido): al cambiar los estilos cambia la URL y el navegador no sirve una copia vieja.
import { loadStyle, once } from '../services/loader.js';

const CSS_VERSION = 'e15d706a';

export const galleryStyles = once(() => loadStyle(`app/design-system/gallery.css?v=${CSS_VERSION}`));
