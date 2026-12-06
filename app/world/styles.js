// Hoja de estilos de «Nuestro pequeño mundo» y «Nuestro tiempo juntos» (paquete generado por tools/build-css.mjs a partir de
// app/design-system/world/*.css). Se pide una sola vez y solo al entrar en Más o en Tiempo: Inicio no carga nada de este módulo.
// CSS_VERSION la escribe tools/build-css.mjs (hash del contenido): al cambiar los estilos cambia la URL y el navegador no sirve una copia vieja.
import { loadStyle, once } from '../services/loader.js';

const CSS_VERSION = '8c2f9508';

export const worldStyles = once(() => loadStyle(`app/design-system/world.css?v=${CSS_VERSION}`));
