// Hoja de estilos del diálogo de notificaciones (paquete generado por tools/build-css.mjs a partir de app/design-system/notifications/*.css).
// Se pide una sola vez y solo al abrirlo. CSS_VERSION la escribe tools/build-css.mjs.
import { loadStyle, once } from '../services/loader.js';

const CSS_VERSION = '49ef1598';

export const notificationsStyles = once(() => loadStyle(`app/design-system/notifications.css?v=${CSS_VERSION}`));
