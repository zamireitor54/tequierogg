// «Mis palabras para ella»: lógica sin DOM (probada en tests/unit/rincon-words.test.mjs). Los originales nunca se tocan: cada cambio es una
// revisión nueva (content_revisions) y lo vigente lo decide la base (content_effective()). Aquí: qué hay pendiente de cada texto, qué tiene
// cada día, cómo se arma un intercambio de fechas (una sola transacción) y la comparación por palabras con el original.
import { isDateKey } from '../letters/dates.js';

export const DAILY = Object.freeze(['chapter-one', 'chapter-two']);
export const isDaily = (collection) => DAILY.includes(collection);
const ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** Prefijo de los identificadores de lo nuevo, por colección (sin chocar con los históricos: note-001, reason-001…). */
const NEW_PREFIX = Object.freeze({ 'love-notes': 'notita', hugs: 'apoyo', reasons: 'razon', birthday: 'cumple', months: 'mes', 'new-letters': 'carta', 'chapter-one': 'c1n', 'chapter-two': 'c2n' });

const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : 0; };

/**
 * Todo lo escrito por id: historial (más reciente primero), borradores y lo programado que aún no llega.
 * @param {object[]} rows  filas de content_revisions (las lee solo el autor)
 * @param {number} [now]
 * @returns {Map<string, { history: object[], drafts: object[], scheduled: object[] }>}
 */
export function indexRevisions(rows, now = Date.now()) {
  const map = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !ID_RE.test(String(r.content_id || ''))) continue;
    const e = map.get(r.content_id) || { history: [], drafts: [], scheduled: [] };
    e.history.push(r);
    if (r.status === 'draft') e.drafts.push(r);
    else if (r.status === 'published' && r.publish_at && ms(r.publish_at) > now) e.scheduled.push(r);
    map.set(r.content_id, e);
  }
  for (const e of map.values()) {
    e.history.sort((a, b) => ms(b.created_at) - ms(a.created_at));
    e.drafts.sort((a, b) => ms(b.created_at) - ms(a.created_at));
    e.scheduled.sort((a, b) => ms(a.publish_at) - ms(b.publish_at));
  }
  return map;
}

/** Lo pendiente de todos los textos (para la lista «Pendiente»): borradores y programados, lo más próximo primero. */
export function pendingList(index) {
  const out = [];
  for (const [id, e] of index) {
    for (const r of e.drafts) out.push({ id, kind: 'draft', row: r });
    for (const r of e.scheduled) out.push({ id, kind: 'scheduled', row: r });
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'scheduled' ? -1 : 1) || ms(a.row.publish_at || a.row.created_at) - ms(b.row.publish_at || b.row.created_at));
}

/**
 * Qué tiene un día: el mensaje principal (el diario de su capítulo), lo demás (carta del 11, cartas nuevas, dedicatorias) y lo pendiente que
 * caerá en ese día (borradores o programados con esa fecha, también de textos nuevos que aún no existen).
 * @param {object[]} letters  TODAS las cartas vigentes (con las de fechas futuras: lettersContent.letters())
 */
export function dayContents(letters, index, dateKey) {
  const here = (letters || []).filter((l) => l.dateKey === dateKey);
  const main = here.find((l) => isDaily(l.collection) && !l.dedication) || null;
  const others = here.filter((l) => l !== main).sort((a, b) => Number(!!a.dedication) - Number(!!b.dedication) || (a.order ?? 0) - (b.order ?? 0));
  const pending = [];
  for (const [id, e] of index || []) {
    for (const r of [...e.drafts, ...e.scheduled]) if (String(r.date_key || '').slice(0, 10) === dateKey) pending.push({ id, row: r, kind: r.status === 'draft' ? 'draft' : 'scheduled' });
  }
  return { main, others, pending };
}

/** Marcas de un mes para el calendario: por día, si hay principal, cuántas cartas más, si algo está editado y si hay algo pendiente. */
export function monthMarks(letters, index, monthKey) {
  const marks = new Map();
  const get = (k) => { let m = marks.get(k); if (!m) { m = { main: false, extra: 0, edited: false, pending: false }; marks.set(k, m); } return m; };
  for (const l of letters || []) {
    if (!l.dateKey || l.dateKey.slice(0, 7) !== monthKey) continue;
    const m = get(l.dateKey);
    if (isDaily(l.collection) && !l.dedication) m.main = true; else m.extra += 1;
    if (l.revised || l.isNew) m.edited = true;
  }
  for (const e of index?.values?.() || []) {
    for (const r of [...e.drafts, ...e.scheduled]) {
      const k = String(r.date_key || '').slice(0, 10);
      if (k.slice(0, 7) === monthKey) get(k).pending = true;
    }
  }
  return marks;
}

/**
 * Las dos revisiones de un intercambio de fechas (se guardan juntas con content_publish_batch: todo o nada). Los mensajes diarios no llevan
 * título propio: su «Día N» sigue a la fecha. Se publica en silencio (un intercambio no avisa).
 */
export function swapBatch(a, b, { titles = {} } = {}) {
  if (!a?.id || !b?.id || a.id === b.id) throw new Error('Elige dos mensajes distintos.');
  if (!isDateKey(a.dateKey || '') || !isDateKey(b.dateKey || '')) throw new Error('Los dos mensajes necesitan fecha.');
  if (a.dateKey === b.dateKey) throw new Error('Los dos mensajes son del mismo día.');
  const item = (l, dateKey) => ({
    content_id: l.id, collection: l.collection, date_key: dateKey, title: isDaily(l.collection) ? (titles[l.id] || null) : (l.title || null),
    body: l.body, status: 'published', notify: 'silent', is_new: !!l.isNew,
  });
  return [item(a, b.dateKey), item(b, a.dateKey)];
}

/** Identificador libre para una dedicatoria de ese día («ded-2026-12-06-2», «-3»…). */
export function dedicationId(dateKey, takenIds) {
  const taken = new Set(takenIds || []);
  for (let n = 2; n < 100; n += 1) { const id = `ded-${dateKey}-${n}`; if (!taken.has(id)) return id; }
  throw new Error('Ese día ya tiene demasiadas dedicatorias.');
}

/** Identificador para un texto nuevo sin fecha (o una carta nueva). */
export function newTextId(collection, now = Date.now(), salt = Math.floor(Math.random() * 1296)) {
  const prefix = NEW_PREFIX[collection];
  if (!prefix) throw new Error('Colección no válida.');
  return `${prefix}-${now.toString(36)}${salt.toString(36).padStart(2, '0')}`;
}

/* ── Comparar por palabras ──────────────────────────────────────────────────────────────────────────────────────────────── */

const tokenize = (s) => String(s || '').match(/\s+|[^\s]+/g) || [];

/**
 * Diferencias por palabras entre `before` y `after`: [{ op: 'same'|'del'|'add', text }]. Recorta lo común al principio y al final (una corrección
 * de ortografía cuesta casi nada) y hace LCS en el medio; si el medio es enorme, lo marca entero como cambiado en vez de bloquear el teléfono.
 */
export function wordDiff(before, after, { maxCells = 2_000_000 } = {}) {
  const a = tokenize(before);
  const b = tokenize(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length; let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const out = [];
  const push = (op, text) => { if (!text) return; const last = out[out.length - 1]; if (last && last.op === op) last.text += text; else out.push({ op, text }); };
  push('same', a.slice(0, start).join(''));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length; const m = midB.length;
  if (n && m && (n + 1) * (m + 1) <= maxCells) {
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) dp[i * w + j] = midA[i] === midB[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    let i = 0; let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) { push('same', midA[i]); i += 1; j += 1; } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) { push('del', midA[i]); i += 1; } else { push('add', midB[j]); j += 1; }
    }
    while (i < n) push('del', midA[i++]);
    while (j < m) push('add', midB[j++]);
  } else {
    push('del', midA.join(''));
    push('add', midB.join(''));
  }
  push('same', a.slice(endA).join(''));
  return out;
}

/** ¿Cambió algo de verdad? (espacios al principio/final no cuentan). */
export const sameText = (x, y) => String(x ?? '').trim() === String(y ?? '').trim();

/** Fecha y hora de Bogotá de un `datetime-local` («2026-12-24T06:00») → ISO. Bogotá no tiene horario de verano: siempre UTC−5. */
export function bogotaLocalToIso(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(value || ''));
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + 5, +m[5]);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** ISO → valor de un `datetime-local` en hora de Bogotá. */
export function isoToBogotaLocal(iso) {
  const t = ms(iso);
  if (!t) return '';
  const d = new Date(t - 5 * 3600 * 1000);
  return d.toISOString().slice(0, 16);
}
