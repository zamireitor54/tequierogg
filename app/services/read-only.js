// Qué peticiones a Supabase solo LEEN. La usan la barrera de la vista previa local (tools/local-guard.mjs) y la propia aplicación cuando
// corre en un equipo de desarrollo (app/env.js). Ante la duda, cuenta como escritura.

export const BLOCKED_MESSAGE = 'Vista previa de solo lectura: desde aquí no se guarda, se cambia ni se borra nada.';

/** @param {string} pathname ruta ya normalizada dentro del proyecto de Supabase (p. ej. /rest/v1/photos) */
export function isReadRequest(method, pathname, params = new URLSearchParams()) {
  const verb = String(method || 'GET').toUpperCase();
  const path = String(pathname || '');
  if (!path.startsWith('/') || path.includes('//') || path.includes('\\') || /(^|\/)\.{1,2}(\/|$)/.test(path)) return false;
  const read = verb === 'GET' || verb === 'HEAD';
  // Un separador o un punto codificados podrían convertirse en otra ruta al otro lado: en una petición que no es de lectura, no se admiten.
  if (!read && /%(2e|2f|5c)/i.test(path)) return false;
  if (path.startsWith('/rest/v1/')) return read;
  if (path.startsWith('/storage/v1/')) {
    if (read) return !path.startsWith('/storage/v1/object/upload/');
    return verb === 'POST' && /^\/storage\/v1\/object\/(sign|list)\/[^/]/.test(path);   // firmar y listar no cambian nada
  }
  if (path.startsWith('/auth/v1/')) {
    // Entrar y renovar la sesión no tocan ningún recuerdo. Registrarse, cambiar la cuenta o cerrar sesión (cerraría también la de los
    // teléfonos) sí se bloquean.
    if (verb === 'GET') return path === '/auth/v1/user';
    return verb === 'POST' && path === '/auth/v1/token' && ['password', 'refresh_token'].includes(params.get('grant_type'));
  }
  return false;
}

/** `fetch` que no deja salir nada que no sea lectura: responde él mismo con un 403 que la aplicación enseña como cualquier error. */
export function guardedFetch(fetchImpl, baseUrl) {
  const base = new URL(baseUrl);
  const prefix = base.pathname.replace(/\/+$/, '');
  return async (input, init = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, base);
    const method = init.method || input?.method || 'GET';
    const path = prefix && url.pathname.startsWith(`${prefix}/`) ? url.pathname.slice(prefix.length) : url.pathname;
    if (url.origin === base.origin && isReadRequest(method, path, url.searchParams)) return fetchImpl(input, init);
    return new Response(JSON.stringify({ message: BLOCKED_MESSAGE, error: BLOCKED_MESSAGE, code: 'solo_lectura', statusCode: '403' }), { status: 403, headers: { 'content-type': 'application/json' } });
  };
}

/** Con la barrera local, también las lecturas hechas con direcciones completas de Supabase pasan por ella. */
export function throughGuard(url, env, projectUrl) {
  const text = String(url || '');
  return env?.supabaseUrl && text.startsWith(`${projectUrl}/`) ? env.supabaseUrl + text.slice(projectUrl.length) : text;
}
