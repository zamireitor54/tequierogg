// Tabla de rutas. `nav` indica qué pestaña de navegación se marca como activa.
// Las vistas pesadas se importan bajo demanda (import()) y montan sus propios recursos al abrirse.

const native = () => import('../features/native-views.js');
const overlays = () => import('../features/overlays.js');

// Rutas retiradas que se redirigen (la URL se limpia y NO se monta nada). Universo está fuera de servicio: su código vive archivado en
// archive/universo/ (ver su README).
export const REDIRECTS = Object.freeze({ '/universo': '/' });

export const ROUTES = [
  { id: 'home', path: '/', title: 'Inicio', nav: 'home', root: '#view-home', load: () => import('../home/home.js').then((m) => m.default) },

  { id: 'recuerdos', path: '/recuerdos', title: 'Recuerdos', nav: 'recuerdos', load: () => import('../gallery/index.js').then((m) => m.default) },
  { id: 'lugares', path: '/lugares', title: 'Nuestros lugares', nav: 'lugares', load: () => import('../places/index.js').then((m) => m.default) },
  { id: 'cartas', path: '/cartas', title: 'Cartas', nav: 'cartas', load: () => import('../letters/index.js').then((m) => m.default) },
  { id: 'mas', path: '/mas', title: 'Más', nav: 'mas', load: () => import('../world/index.js').then((m) => m.default) },

  // Desde Más
  { id: 'tiempo', path: '/tiempo', title: 'Nuestro tiempo juntos', nav: 'mas', load: () => import('../world/time.js').then((m) => m.default) },
  { id: 'experiencias', path: '/experiencias', title: 'Experiencias especiales', nav: 'mas', load: () => import('../experiences/index.js').then((m) => m.default) },
  { id: 'ajustes', path: '/ajustes', title: 'Configuración', nav: 'mas', load: () => native().then((m) => m.ajustes) },
  { id: 'rincon', path: '/rincon', title: 'Mi pequeño rincón', nav: 'mas', load: () => import('../rincon/index.js').then((m) => m.default) },

  // Modales con ruta propia (el fondo no cambia)
  { id: 'cuadernos', path: '/cuadernos', title: 'Cuadernos', nav: 'mas', base: 'mas', overlay: { open: (ctx) => overlays().then((m) => m.openNotebooks(ctx)) } },
  { id: 'notificaciones', path: '/notificaciones', title: 'Notificaciones', nav: 'mas', base: 'mas', overlay: { open: (ctx) => overlays().then((m) => m.openNotifications(ctx)) } },
  { id: 'cuenta', path: '/cuenta', title: 'Cuenta', nav: 'mas', base: 'mas', overlay: { open: (ctx) => overlays().then((m) => m.openAccount(ctx)) } },
  // Un detalle (abracito, besito…): llega desde el aviso del teléfono (#/detalle?id=…) o desde el rincón.
  { id: 'detalle', path: '/detalle', title: 'Un detalle para ti', nav: 'mas', base: 'home', overlay: { open: (ctx) => overlays().then((m) => m.openDetail(ctx)) } },
];
