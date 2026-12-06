'use strict';
// ¿Quién pide? El token de la sesión se valida de verdad contra Supabase Auth y la cuenta tiene que ser una de las DOS autorizadas
// (ZAMGE_ALLOWED_USER_IDS). El identificador sale siempre de esa validación, nunca de lo que diga el navegador. Ante cualquier duda, no.

const BEARER = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const MAX_HEADER = 8192;

/**
 * @param {{ auth: { getUser: (token: string) => Promise<{ data?: any, error?: any }> } | null, allowedUserIds: readonly string[], log?: object }} o
 */
function createAuthenticator({ auth, allowedUserIds = [], log = console }) {
  const allowed = new Set(allowedUserIds);
  const ready = !!auth && allowed.size > 0;
  const refuse = (status, error, code) => ({ ok: false, status, error, code });

  return {
    ready,
    async identify(req) {
      if (!ready) return refuse(503, 'Los avisos están protegidos y aún no se han configurado las cuentas autorizadas.', 'sin_configurar');
      const header = String(req.headers?.authorization || '');
      const match = header.length <= MAX_HEADER ? BEARER.exec(header.trim()) : null;
      if (!match) return refuse(401, 'Necesitas iniciar sesión.', 'sin_sesion');
      let reply;
      try { reply = await auth.getUser(match[1]); } catch (error) {
        log.error('No se pudo validar la sesión:', error?.message || error);
        return refuse(503, 'No se pudo comprobar tu sesión. Inténtalo en un momento.', 'sin_verificar');
      }
      const user = reply?.data?.user;
      if (reply?.error || !user?.id) {
        const status = Number(reply?.error?.status) || 0;
        if (status >= 500) return refuse(503, 'No se pudo comprobar tu sesión. Inténtalo en un momento.', 'sin_verificar');
        return refuse(401, 'Tu sesión caducó. Vuelve a entrar.', 'sesion_invalida');
      }
      const id = String(user.id).toLowerCase();
      if (user.is_anonymous || !allowed.has(id)) return refuse(403, 'Esta cuenta no puede usar los avisos.', 'cuenta_no_autorizada');
      return { ok: true, userId: id };
    },
  };
}

module.exports = { createAuthenticator };
