// Búsqueda de secretos en texto, para lo que está a punto de salir del equipo (sitio publicable y copia del código).
// No sustituye a revisar el inventario: detecta los formatos que este proyecto podría filtrar.

const PATTERNS = [
  ['clave secreta de Supabase', /sb_secret_[A-Za-z0-9_-]{10,}/],
  ['clave privada', /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----\s*\n[A-Za-z0-9+/=]{20,}/],
  ['VAPID privada', /VAPID_PRIVATE_KEY\s*[=:]\s*['"]?(?!replace_me)[A-Za-z0-9_-]{30,}/],
  ['service role de Supabase', /SUPABASE_SERVICE_ROLE_KEY\s*[=:]\s*['"]?(?!replace_me)[A-Za-z0-9_.-]{30,}/],
  ['secreto del cron', /CRON_SECRET\s*=\s*['"]?(?!replace_me)[A-Za-z0-9_-]{16,}/],
  ['suscripción push real', /https:\/\/(?:fcm\.googleapis\.com\/fcm\/send|updates\.push\.services\.mozilla\.com\/wpush\/v\d|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com\/w)\/[A-Za-z0-9_:%=-]{30,}/],
  ['clave de Anthropic', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['token de GitHub', /\bgh[pousr]_[A-Za-z0-9]{36,}/],
];
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g;

export const TEXT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.json', '.md', '.html', '.css', '.sql', '.txt', '.yml', '.yaml', '.sh', '.tsv', '.csv', '.env', '.example', '.webmanifest', '.svg', '']);

/** Devuelve los nombres de los hallazgos (nunca el valor). La clave anónima de Supabase es pública por diseño y no cuenta. */
export function findSecrets(text) {
  const found = PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => name);
  for (const match of text.matchAll(JWT)) {
    try {
      const payload = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8'));
      if (payload.role === 'service_role') { found.push('JWT con rol service_role'); break; }
    } catch { /* no era un JWT */ }
  }
  return found;
}
