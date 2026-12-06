// En qué entorno corre la aplicación. Este archivo es el que se PUBLICA. Las vistas previas locales (tools/dev-static.mjs) y el arnés de
// pruebas sirven en su lugar el suyo.
//
//   produccion    el sitio publicado: datos reales, con tu sesión.
//   vista-previa  npm run dev / dev:carta: Supabase solo a través de la barrera local de solo lectura; avisos desactivados.
//   pruebas       Supabase y avisos simulados por el arnés.
//   local         el proyecto abierto con cualquier otro servidor de este equipo: por precaución, solo lectura y sin avisos.

const LOCAL_HOST = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|.+\.local)$/i;

export function defaultEnv(hostname = '') {
  if (LOCAL_HOST.test(String(hostname))) return Object.freeze({ name: 'local', readOnly: true, push: false, supabaseUrl: null, pushApiBase: '' });
  return Object.freeze({ name: 'produccion', readOnly: false, push: true, supabaseUrl: null, pushApiBase: null });
}

export const ENV = defaultEnv(globalThis.location?.hostname || '');
