// Música de fondo de la carta con voz: UN controlador, sin reloj propio. Lo mueve la lectura (narrated-player.js) con la posición de la voz
// (`audio.currentTime`, vía narration.js): en cada paso decide qué fragmento suena, en qué punto de su pista y con qué volumen.
//
// · La voz manda: la música no cambia la voz ni su volumen. Cada fragmento tiene una ganancia baja (≈ 6–12 %), entra y sale con fundidos
//   (3–6 s), se agacha mientras hay voz y sube un poco en las pausas largas.
// · Fragmentos, no canciones: `cues` dice desde/hasta qué momento de la narración suena cada pista y desde qué punto de la pista.
// · Como mucho dos canales (<audio>) a la vez, para cruzar fundidos; una pista solo se pide unos segundos antes de sonar.
// · Si una pista falla, se calla esa pista y la lectura sigue: nada de esto puede parar la voz.
// · Volumen por Web Audio (GainNode) cuando existe —en iPhone es la única forma—; sin Web Audio y sin volumen ajustable, no suena.
// · El manifiesto (banda-sonora.json) es privado y editable: vive en private/carta-voz/musica/ y nunca se publica (docs/banda-sonora.md).

export const MUSIC_PREF = 'zamge.carta.musica';
const AHEAD_MS = 8000;        // se empieza a cargar una pista estos ms antes de su fragmento
const DRIFT_MS = 1500;        // si la pista se desvía más que esto del punto que le toca (un salto, una pausa larga), se recoloca
const SMOOTH_S = 0.15;        // suavizado de cada cambio de volumen (Web Audio)

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Normaliza y valida el manifiesto. Devuelve null si no hay nada que pueda sonar. `allowUnlicensed`: solo la vista previa local. */
export function normalizeSoundtrack(raw, { allowUnlicensed = false } = {}) {
  if (!raw || raw.version !== 1 || !Array.isArray(raw.tracks) || !Array.isArray(raw.cues)) return null;
  const tracks = new Map();
  raw.tracks.forEach((t) => {
    if (!t?.id || !t.src) return;
    if (!allowUnlicensed && t.rights !== 'autorizada') return;      // sin derechos acreditados no suena fuera de este equipo
    tracks.set(t.id, { id: t.id, src: t.src });
  });
  const mix = raw.mix || {};
  const cues = raw.cues
    .filter((c) => c && tracks.has(c.track) && num(c.endMs, 0) > num(c.startMs, 0))
    .map((c) => ({
      id: String(c.id || c.track), track: c.track,
      startMs: num(c.startMs, 0), endMs: num(c.endMs, 0), offsetMs: Math.max(0, num(c.offsetMs, 0)),
      gain: clamp01(num(c.gain, 0.08)), fadeInMs: Math.max(1, num(c.fadeInMs, 4000)), fadeOutMs: Math.max(1, num(c.fadeOutMs, 5000)),
      duck: c.duck !== false, opening: !!c.opening,
    }))
    .sort((a, b) => a.startMs - b.startMs);
  if (!cues.length) return null;
  return {
    tracks, cues,
    mix: { gain: clamp01(num(mix.gain, 1)), duck: clamp01(num(mix.duck, 0.55)), minPauseMs: num(mix.minPauseMs, 1800), riseMs: num(mix.riseMs, 1600), fallMs: num(mix.fallMs, 450) },
  };
}

/** Índice del último segmento que empieza en o antes de `ms` (−1 si ninguno). Búsqueda binaria: se llama en cada paso. */
function lastStartedAt(segments, ms) {
  let lo = 0; let hi = segments.length - 1; let at = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (segments[mid].startMs <= ms) { at = mid; lo = mid + 1; } else hi = mid - 1; }
  return at;
}

/** Factor de «agache» (0–1) en `ms`: con voz → mix.duck; en una pausa larga sube hacia 1 y vuelve a bajar antes de que la voz regrese. */
export function duckAt(segments, ms, mix) {
  if (!segments?.length) return 1;
  const i = lastStartedAt(segments, ms);
  if (i < 0) return mix.duck + (1 - mix.duck) * clamp01((segments[0].startMs - ms) / mix.fallMs);
  const seg = segments[i];
  if (ms <= seg.endMs) return mix.duck;                                  // hablando
  const next = segments[i + 1];
  if (!next) return mix.duck + (1 - mix.duck) * clamp01((ms - seg.endMs) / mix.riseMs);
  if (next.startMs - seg.endMs < mix.minPauseMs) return mix.duck;      // respiración corta: sigue agachada
  const up = Math.min((ms - seg.endMs) / mix.riseMs, (next.startMs - ms) / mix.fallMs);
  return mix.duck + (1 - mix.duck) * clamp01(up);
}

/** Envolvente de un fragmento (fundidos de entrada y salida) en `ms`: 0–1. */
export function envelopeAt(cue, ms) {
  if (ms < cue.startMs || ms >= cue.endMs) return 0;
  return clamp01(Math.min((ms - cue.startMs) / cue.fadeInMs, (cue.endMs - ms) / cue.fadeOutMs));
}

/** Fragmentos que suenan (o están a punto) en `ms`. */
export function cuesNear(cues, ms, aheadMs = AHEAD_MS) {
  return cues.filter((c) => ms < c.endMs && ms >= c.startMs - aheadMs);
}

/** Volumen final de un fragmento en `ms` (sin el volumen de la persona). */
export function cueLevel(cue, ms, segments, mix, leadMs = 0) {
  const env = ms < cue.startMs || ms >= cue.endMs ? 0 : clamp01(Math.min((ms - cue.startMs + leadMs) / cue.fadeInMs, (cue.endMs - ms) / cue.fadeOutMs));
  return env === 0 ? 0 : cue.gain * env * (cue.duck ? duckAt(segments, ms, mix) : 1) * mix.gain;
}

export function readMusicPref(store = globalThis.localStorage) {
  try { const v = JSON.parse(store?.getItem(MUSIC_PREF) || 'null'); return { on: v?.on !== false, volume: clamp01(num(v?.volume, 1)) }; } catch { return { on: true, volume: 1 }; }
}
export function writeMusicPref(pref, store = globalThis.localStorage) {
  try { store?.setItem(MUSIC_PREF, JSON.stringify({ on: !!pref.on, volume: clamp01(pref.volume) })); } catch { /* sin almacenamiento */ }
}

/**
 * @param {{ soundtrack: ReturnType<typeof normalizeSoundtrack>, segments: object[], host: HTMLElement, volumeWorks?: boolean,
 *           env?: { AudioContext?: any, now?: () => number, setTimeout?: Function, clearTimeout?: Function } }} o
 */
export function createSoundtrack({ soundtrack, segments, host, volumeWorks = true, env = {} }) {
  const AC = env.AudioContext !== undefined ? env.AudioContext : (globalThis.AudioContext || globalThis.webkitAudioContext || null);
  const later = env.setTimeout || ((f, ms) => setTimeout(f, ms));
  const cancel = env.clearTimeout || ((t) => clearTimeout(t));
  const { cues, tracks, mix } = soundtrack;
  let pref = readMusicPref();
  let ctx = null;
  let primed = false;
  let destroyed = false;
  let playing = false;
  let lastMs = 0;
  let stopTimer = 0;
  const failed = new Set();                   // pistas que no cargaron: no se vuelven a pedir
  const shift = new Map();                    // cuánto sonó un fragmento de apertura antes de que empezara la voz
  const channels = [0, 1].map(() => ({ audio: null, gain: null, cue: null }));
  const usable = () => !!AC || volumeWorks;

  function makeChannel(ch) {
    if (ch.audio) return ch;
    const audio = document.createElement('audio');
    audio.preload = 'none';
    audio.crossOrigin = 'anonymous';         // las direcciones firmadas de Storage permiten CORS; sin esto Web Audio daría silencio
    audio.hidden = true;
    audio.dataset.music = 'true';
    audio.addEventListener('error', () => { if (ch.cue && audio.getAttribute('src')) { failed.add(ch.cue.track); release(ch); } });
    host.append(audio);
    ch.audio = audio;
    if (ctx) {
      try { const src = ctx.createMediaElementSource(audio); ch.gain = ctx.createGain(); ch.gain.gain.value = 0; src.connect(ch.gain).connect(ctx.destination); } catch { ch.gain = null; }
    }
    if (!ch.gain) audio.volume = 0;
    return ch;
  }
  function setLevel(ch, level, { now = false } = {}) {
    if (!ch.audio) return;
    const v = clamp01(level);
    if (ch.gain && ctx) {
      const p = ch.gain.gain;
      try { if (now) p.setValueAtTime(v, ctx.currentTime); else p.setTargetAtTime(v, ctx.currentTime, SMOOTH_S); } catch { p.value = v; }
    } else {
      try { ch.audio.volume = v; } catch { /* algunos navegadores no dejan */ }
    }
  }
  function release(ch) {
    if (!ch.audio) { ch.cue = null; return; }
    setLevel(ch, 0, { now: true });
    try { ch.audio.pause(); } catch { /* ignorado */ }
    ch.audio.removeAttribute('src');
    try { ch.audio.load(); } catch { /* ignorado */ }
    ch.cue = null;
  }
  function assign(cue) {
    let ch = channels.find((c) => c.cue?.id === cue.id);
    if (ch) return ch;
    ch = channels.find((c) => !c.cue) || channels.find((c) => c.cue && c.cue.endMs <= lastMs);
    if (!ch) return null;
    if (ch.cue) release(ch);
    makeChannel(ch);
    ch.cue = cue;
    ch.audio.preload = 'auto';
    ch.audio.src = tracks.get(cue.track).src;
    return ch;
  }
  const trackPos = (cue, ms) => cue.offsetMs + (shift.get(cue.id) || 0) + Math.max(0, ms - cue.startMs);
  function place(ch, ms) {
    const want = trackPos(ch.cue, ms) / 1000;
    const a = ch.audio;
    if (a.readyState >= 1 && Math.abs(a.currentTime - want) * 1000 > DRIFT_MS) { try { a.currentTime = want; } catch { /* aún no se puede */ } }
    else if (a.readyState < 1) a.addEventListener('loadedmetadata', () => { if (ch.cue && Math.abs(a.currentTime * 1000 - trackPos(ch.cue, lastMs)) > DRIFT_MS) { try { a.currentTime = trackPos(ch.cue, lastMs) / 1000; } catch { /* ignorado */ } } }, { once: true });
  }
  const level = (cue, ms) => (pref.on ? cueLevel(cue, ms, segments, mix, shift.get(cue.id) || 0) * pref.volume : 0);

  /** Dentro del gesto que abre el sobre: crea el contexto de audio y desbloquea los canales para poder sonar después. */
  function prime() {
    if (primed || destroyed || !usable()) return;
    primed = true;
    if (AC) { try { ctx = new AC(); void ctx.resume?.(); } catch { ctx = null; } }
    if (!ctx && !volumeWorks) return;
    cuesNear(cues, 0, AHEAD_MS).slice(0, 2).forEach((c) => assign(c));
    channels.forEach((ch) => {
      if (!ch.audio?.getAttribute('src')) return;
      const p = ch.audio.play();                               // dentro del gesto: el navegador ya no la bloqueará luego
      p?.then?.(() => { if (!playing && !(ch.cue?.opening && openingAt)) ch.audio.pause(); }).catch(() => {});
    });
  }

  let openingAt = 0;
  /** La apertura del sobre (antes de la voz): el fragmento marcado `opening` empieza a sonar suave mientras se abre. */
  function opening() {
    if (!primed || destroyed || !pref.on) return;
    const cue = cues.find((c) => c.opening && c.startMs <= 0);
    if (!cue || failed.has(cue.track)) return;
    const ch = assign(cue);
    if (!ch) return;
    openingAt = env.now ? env.now() : Date.now();
    try { ch.audio.currentTime = cue.offsetMs / 1000; } catch { /* se coloca al cargar */ }
    setLevel(ch, 0, { now: true });
    ch.audio.play()?.catch?.(() => {});
    setLevel(ch, cue.gain * mix.gain * pref.volume);
  }

  /** Cada paso de la lectura: `ms` es la posición de la voz; `isPlaying`, si la voz suena. */
  function sync(ms, isPlaying) {
    if (destroyed || !primed || (!ctx && !volumeWorks)) return;
    if (openingAt && isPlaying) {                                // la voz arrancó: el fragmento de apertura sigue sin saltar
      const ch = channels.find((c) => c.cue?.opening);
      if (ch?.audio && ch.audio.readyState >= 1) shift.set(ch.cue.id, Math.max(0, ch.audio.currentTime * 1000 - ch.cue.offsetMs - ms));
      openingAt = 0;
    }
    cancel(stopTimer); stopTimer = 0;
    lastMs = ms;
    playing = isPlaying;
    const near = cuesNear(cues, ms).filter((c) => !failed.has(c.track));
    channels.forEach((ch) => { if (ch.cue && !near.some((c) => c.id === ch.cue.id) && !(openingAt && ch.cue.opening)) release(ch); });
    if (!pref.on) { channels.forEach((ch) => { if (ch.cue) { setLevel(ch, 0); ch.audio.pause(); } }); return; }
    near.forEach((cue) => {
      const ch = assign(cue);
      if (!ch) return;
      if (ms < cue.startMs) return;                             // cargando con antelación, en silencio
      if (openingAt && cue.opening) return;                    // se abre el sobre: la apertura suena libre hasta que empiece la voz
      place(ch, ms);
      setLevel(ch, level(cue, ms));
      if (isPlaying && ch.audio.paused) ch.audio.play()?.catch?.(() => {});
      if (!isPlaying && !ch.audio.paused && !openingAt) ch.audio.pause();
    });
  }

  /** La voz terminó: la música que quede se despide con un fundido y se para. */
  function finish(fadeMs = 5000) {
    if (destroyed) return;
    playing = false;
    channels.forEach((ch) => { if (ch.gain && ctx) { try { ch.gain.gain.setTargetAtTime(0, ctx.currentTime, fadeMs / 4000); } catch { /* ignorado */ } } else setLevel(ch, 0); });
    cancel(stopTimer);
    stopTimer = later(() => { stopTimer = 0; channels.forEach((ch) => ch.audio?.pause()); }, fadeMs + 200);
  }

  return {
    prime, opening, sync, finish,
    get enabled() { return pref.on; },
    get volume() { return pref.volume; },
    get available() { return usable(); },
    setEnabled(on) { pref = { ...pref, on: !!on }; writeMusicPref(pref); sync(lastMs, playing); },
    setVolume(v) { pref = { ...pref, volume: clamp01(v) }; writeMusicPref(pref); sync(lastMs, playing); },
    /** Para pruebas y diagnóstico: qué suena ahora (ids de fragmento) sin exponer direcciones. */
    get state() { return { primed, ctx: !!ctx, cues: channels.filter((c) => c.cue).map((c) => ({ id: c.cue.id, paused: !!c.audio?.paused })), failed: [...failed] }; },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancel(stopTimer);
      channels.forEach((ch) => { release(ch); ch.audio?.remove(); ch.audio = null; ch.gain = null; });
      try { void ctx?.close?.(); } catch { /* ignorado */ }
      ctx = null;
    },
  };
}
