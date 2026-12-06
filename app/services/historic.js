// Textos históricos: los de content/historico/ (ÚNICA fuente, compartida con el servidor de notificaciones) o, en modo privado, los mismos
// archivos guardados en el cajón privado (services/private-texts.js). Se piden solo cuando hacen falta y cada uno se descarga una vez.
// No se editan: `npm run verify:content` comprueba sus huellas.
import { PRIVATE_TEXTS } from '../config.js';
import { once } from './loader.js';

const read = async (name, fromRepo) => (PRIVATE_TEXTS.enabled ? (await import('./private-texts.js')).readPrivateText(name) : fromRepo());
const daily = () => read('diarios', () => import('../../content/historico/diarios.js'));
const collections = () => read('colecciones', () => import('../../content/historico/colecciones.js'));
const monthly = () => read('mensuales', () => import('../../content/historico/mensuales.js'));

/** { dailyMessages, birthdayMessages, comfortMessages, loveNotes, hundredReasons } */
export const historicMessages = once(async () => {
  const [d, c] = await Promise.all([daily(), collections()]);
  return Object.freeze({ ...d, ...c });
});

/** { birthdayMessages, comfortMessages, loveNotes, hundredReasons } (sin los 365 diarios). */
export const historicCollections = once(collections);

/** monthlyElevenMessages: { 'AAAA-MM-DD': { title, body } } */
export const historicMonthly = once(async () => (await monthly()).monthlyElevenMessages);
