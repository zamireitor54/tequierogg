// Contenido privado de experiencias (voz, guion, fotos): resolución con un Storage simulado. Nada real, todo ficticio.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BUCKET, PRIVATE_CONTENT_ENABLED, SIGNED_URL_SECONDS, resolvePrivateExperience } from '../../app/experiences/private-content.js';
import { experienceState, STATES } from '../../app/experiences/state.js';

const DEF = { id: 'bienvenida-prueba', kind: 'welcome', title: 'Ficticia', summary: 'Prueba', status: 'inactive', privateContent: { manifest: 'bienvenida/guion.json' } };
const MANIFEST = {
  version: 1,
  envelope: { prompt: 'Toca', sealLabel: 'Abrir' },
  audio: { file: 'voz.m4a', durationMs: 9000, label: 'Voz', transcript: 'texto ficticio' },
  photos: [{ id: 'foto-1', file: 'fotos/uno.webp', alt: 'Ilustración ficticia' }],
  narration: { version: 1, segments: [{ id: 's-1', startMs: 0, endMs: 4000, text: 'Hola ficticia.', photo: 'foto-1' }, { id: 's-2', startMs: 4500, endMs: 8800, text: 'Adiós ficticio.' }] },
};

function fakeClient(manifest, { denied = false } = {}) {
  const calls = [];
  return {
    calls,
    storage: { from: (bucket) => ({
      download: async (path) => { calls.push(['download', bucket, path]); return denied ? { data: null, error: { message: 'denied' } } : { data: new Blob([JSON.stringify(manifest)]), error: null }; },
      createSignedUrls: async (paths, ttl) => { calls.push(['sign', bucket, paths, ttl]); return { data: paths.map((p) => ({ signedUrl: `https://firmada.test/${p}?token=x`, error: null })), error: null }; },
    }) },
  };
}

test('apagado: la aplicación no pide nada privado, y solo play.js sabe pedirlo (al abrir)', () => {
  assert.equal(PRIVATE_CONTENT_ENABLED, false);
  const dir = new URL('../../app/experiences/', import.meta.url);
  const users = fs.readdirSync(dir).filter((f) => f !== 'private-content.js' && /import[^;]*['"]\.\/private-content\.js['"]/.test(fs.readFileSync(new URL(f, dir), 'utf8')));
  assert.deepEqual(users, ['play.js']);
  assert.match(fs.readFileSync(new URL('play.js', dir), 'utf8'), /await import\('\.\/private-content\.js'\)/, 'bajo demanda, no en la carga');
});

test('con sesión permitida: direcciones firmadas, contenido completo y estado «Preparada» sin activarse sola', async () => {
  const client = fakeClient(MANIFEST);
  const full = await resolvePrivateExperience(DEF, { client });
  assert.deepEqual(client.calls[0], ['download', BUCKET, 'bienvenida/guion.json']);
  assert.deepEqual(client.calls[1], ['sign', BUCKET, ['bienvenida/voz.m4a', 'bienvenida/fotos/uno.webp'], SIGNED_URL_SECONDS]);
  assert.match(full.audio.src, /token=/);
  assert.equal(full.photos[0].id, 'foto-1');
  assert.equal(full.privateContent, undefined);
  assert.equal(experienceState(full), STATES.prepared);
  assert.ok(SIGNED_URL_SECONDS * 1000 > 2 * 1365420, 'la firma dura holgadamente más que la grabación');
});

test('sin permiso, con rutas fuera de la carpeta o incompleto: falla sin inventar nada', async () => {
  await assert.rejects(resolvePrivateExperience(DEF, { client: fakeClient(MANIFEST, { denied: true }) }), /guion privado/);
  for (const file of ['../original/voz.mp3', '/voz.m4a', 'https://otro.test/voz.mp3', 'fotos/../../x', '.oculto']) {
    const client = fakeClient({ ...MANIFEST, audio: { ...MANIFEST.audio, file } });
    await assert.rejects(resolvePrivateExperience(DEF, { client }), /Ruta no permitida/, file);
    assert.equal(client.calls.some((c) => c[0] === 'sign'), false);
  }
  await assert.rejects(resolvePrivateExperience(DEF, { client: fakeClient({ ...MANIFEST, photos: [] , narration: { version: 1, segments: [MANIFEST.narration.segments[1]] } }) }), /incompleto/);
  await assert.rejects(resolvePrivateExperience({ ...DEF, privateContent: { manifest: '../x.json' } }, { client: fakeClient(MANIFEST) }), /Ruta no permitida/);
});
