// Una carta FICTICIA con la misma forma que la privada (paquete, guion, catálogo), en una carpeta temporal. Ni una palabra ni una foto real.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/vuUAAA=', 'base64');

/** Silencio en WAV (8 kHz, 8 bits, mono): suficiente para que el navegador tenga una «voz» que reproducir. */
export function silentWav(seconds) {
  const samples = Math.round(8000 * seconds);
  const out = Buffer.alloc(44 + samples, 128);
  out.write('RIFF', 0); out.writeUInt32LE(36 + samples, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(8000, 24); out.writeUInt32LE(8000, 28); out.writeUInt16LE(1, 32); out.writeUInt16LE(8, 34); out.write('data', 36); out.writeUInt32LE(samples, 40);
  return out;
}

const SENTENCES = ['Esta carta es de ejemplo.', 'La escribió una persona inventada para probar.', 'Aquí falta una palabra importante.', 'Las fotos son cuadros de un píxel.', 'Nada de esto ocurrió de verdad.', 'Fin de la prueba.'];

export function fictitiousLetter() {
  const segments = SENTENCES.map((text, i) => {
    const startMs = 1000 + i * 5000;
    return { id: `s${String(i + 1).padStart(3, '0')}`, startMs, endMs: startMs + 4000, text, w: text.split(' ').map((_, k) => startMs + k * 400), ...(i === 3 ? { page: true, paragraph: true } : {}) };
  });
  return {
    version: 1,
    recipient: null,
    envelope: { prompt: 'Una carta de ejemplo', dedication: 'Para una persona de prueba', button: 'Abrir la carta de prueba', sealLabel: 'Abrir el sobre' },
    audio: { file: 'voz.m4a', durationMs: 32000, label: 'Voz', transcript: null },
    photos: [
      { id: 'F001', file: 'fotos/F001.webp', alt: 'Cuadro de ejemplo uno', width: 400, height: 300 },
      { id: 'F002', file: 'fotos/F002.webp', alt: 'Cuadro de ejemplo dos', width: 300, height: 400 },
    ],
    narration: {
      version: 1,
      segments,
      scenes: [
        { id: 'e001', startMs: 0, layout: 'carta', dedication: 'Comienzo de ejemplo' },
        { id: 'e002', startMs: 6000, layout: 'una', photos: ['F001'] },
        { id: 'e003', startMs: 16000, layout: 'dos', photos: ['F001', 'F002'] },
      ],
    },
    finale: { atMs: 30500, photos: ['F001'], title: 'Hasta aquí el ejemplo', line: 'Nada real.', button: 'Entrar' },
  };
}

export const SOURCE = `# carta inventada
@sobre titulo="x"
@escena carta
00:01.0 | Esta carta es de {ejemplo|no se entiende bien}.
| La escribió una persona inventada para probar.
@escena una F001
| Aquí falta una {palabra|dos pasadas distintas} importante.
@pagina
| Las fotos son ¿{cuadros|ruido de fondo} de un píxel?
| Nada de esto ocurrió de verdad.
| Fin de la prueba.
@final fotos=F001 titulo="x"
`;

export const REPORT = `Audio derivado: 1.0 MB, 32.000 s (original 32.000 s)
Palabras: 33 en el texto; 34 oídas.
Palabras oídas que no están en el texto: muy (00:11.4); entonces (00:23.0)
Silencios largos: 00:05.0→00:09.0
`;

/** Crea …/carta-voz/{paquete,guion,fotos} en una carpeta temporal. → { base, root, dir (el paquete), remove() } */
export function letterTree() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-carta-'));
  const root = path.join(base, 'carta-voz');
  const put = (rel, body) => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('paquete/guion.json', JSON.stringify(fictitiousLetter()));
  put('paquete/voz.m4a', silentWav(32));
  for (const code of ['F001', 'F002']) put(`paquete/fotos/${code}.webp`, WEBP);
  for (const code of ['F001', 'F002', 'F003']) put(`fotos/imagenes/${code}.webp`, WEBP);
  put('fotos/catalogo.json', JSON.stringify(['F001', 'F002', 'F003'].map((code) => ({ code, width: 400, height: 300 }))));
  put('guion/fuente.txt', SOURCE);
  put('guion/informe.txt', REPORT);
  put('secreto.txt', 'fuera de las fotos');
  return { base, root, dir: path.join(root, 'paquete'), remove: () => fs.rmSync(base, { recursive: true, force: true }) };
}
