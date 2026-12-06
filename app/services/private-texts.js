// Textos de siempre en el cajón privado de Supabase (modo privado, apagado: PRIVATE_TEXTS en app/config.js). Se leen con VUESTRA sesión; la
// base decide quién puede (sql/privacidad-archivos.sql). Sin DOM.
import { PRIVATE_TEXTS } from '../config.js';

export const SIGN_IN_TO_READ = 'Inicia sesión para leer nuestros textos.';

/**
 * @param {'diarios'|'colecciones'|'mensuales'} name
 * @param {{ client?: object }} [deps]  cliente de Supabase con sesión (por omisión, el único de la aplicación)
 * @returns el contenido del archivo. Lanza si no hay permiso o no está: nunca se completa ni se inventa un texto.
 */
export async function readPrivateText(name, { client } = {}) {
  const c = client || await (await import('../gallery/photo-service.js')).photoService.getClient();
  const { data, error } = await c.storage.from(PRIVATE_TEXTS.bucket).download(`${PRIVATE_TEXTS.folder}/${name}.json`);
  if (error || !data) throw new Error(SIGN_IN_TO_READ);
  return JSON.parse(await data.text());
}
