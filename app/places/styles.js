// Hoja de estilos de «Nuestros lugares» (paquete generado por tools/build-css.mjs a partir de app/design-system/places/*.css).
// Se pide una sola vez y solo al entrar en la vista: Inicio y el resto no cargan nada de este módulo.
// CSS_VERSION la escribe tools/build-css.mjs (hash del contenido): al cambiar los estilos cambia la URL y el navegador no sirve una copia vieja.
import { loadStyle, once } from '../services/loader.js';

const CSS_VERSION = 'b0b456ea';

export const placesStyles = once(() => loadStyle(`app/design-system/places.css?v=${CSS_VERSION}`));
