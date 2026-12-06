// Hoja de estilos de Experiencias especiales (paquete generado por tools/build-css.mjs a partir de app/design-system/experiences/*.css). Se pide una sola
// vez y solo al entrar en Experiencias: Inicio no carga nada de este módulo.
// CSS_VERSION la escribe tools/build-css.mjs (hash del contenido): al cambiar los estilos cambia la URL y el navegador no sirve una copia vieja.
import { loadStyle, once } from '../services/loader.js';

const CSS_VERSION = 'ad532a15';

export const experiencesStyles = once(() => loadStyle(`app/design-system/experiences.css?v=${CSS_VERSION}`));
