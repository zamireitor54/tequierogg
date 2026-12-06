'use strict';
// Suscripciones push: tabla `push_subscriptions` de Supabase si hay clave de servicio; si no, data/push-subscriptions.json (privado:
// nunca se sirve por HTTP). Es el único sitio del backend que lee o escribe suscripciones. Cada fila tiene dueño (`user_id`,
// sql/avisos-propietario.sql) y las operaciones pedidas desde la aplicación se limitan a las suyas.
const fs = require('node:fs');
const path = require('node:path');

const SETTINGS_FIELDS = ['endpoint', 'is_active', 'preferred_hour', 'preferred_minute'];
const ACTIVE_COLUMNS = 'endpoint, user_id, subscription, user_agent, is_active, preferred_hour, preferred_minute, last_sent_at';

const sameOwner = (record, userId) => String(record.user_id || '').toLowerCase() === userId;

function createSubscriptionStore({ supabase = null, dataDir }) {
  const file = path.join(dataDir, 'push-subscriptions.json');
  const table = () => supabase.from('push_subscriptions');

  function ensureFile() {
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, '[]', 'utf8');
  }
  function readFile() {
    ensureFile();
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
  }
  function writeFile(records) {
    ensureFile();
    fs.writeFileSync(file, JSON.stringify(records, null, 2), 'utf8');
  }
  const check = ({ error }) => { if (error) throw error; };
  const maybe = ({ data, error }) => { if (error) throw error; return data; };

  return {
    async upsert(record) {
      if (supabase) return check(await table().upsert(record, { onConflict: 'endpoint' }));
      const records = readFile();
      const i = records.findIndex((r) => r.endpoint === record.endpoint);
      if (i >= 0) records[i] = { ...records[i], ...record };
      else records.push(record);
      return writeFile(records);
    },
    /** Dueño de una suscripción: su id, '' si la fila no tiene dueño todavía, o null si no existe. */
    async ownerOf(endpoint) {
      const row = supabase
        ? maybe(await table().select('endpoint, user_id').eq('endpoint', endpoint).maybeSingle())
        : readFile().find((r) => r.endpoint === endpoint);
      return row ? String(row.user_id || '').toLowerCase() : null;
    },
    /** Cambia una fila. Con `userId`, solo si es suya. Devuelve si cambió algo. */
    async update(endpoint, patch, { userId = null } = {}) {
      if (supabase) {
        let query = table().update(patch).eq('endpoint', endpoint);
        if (userId) query = query.eq('user_id', userId);
        const rows = maybe(await query.select('endpoint'));
        return Array.isArray(rows) && rows.length > 0;
      }
      const records = readFile();
      const i = records.findIndex((r) => r.endpoint === endpoint && (!userId || sameOwner(r, userId)));
      if (i < 0) return false;
      records[i] = { ...records[i], ...patch };
      writeFile(records);
      return true;
    },
    /** Asigna a `userId` una suscripción que NO tiene dueño (nunca cambia una que ya lo tiene). Devuelve si la asignó. */
    async claim(endpoint, userId) {
      if (!userId) return false;
      if (supabase) {
        const rows = maybe(await table().update({ user_id: userId, updated_at: new Date().toISOString() }).eq('endpoint', endpoint).is('user_id', null).select('endpoint'));
        return Array.isArray(rows) && rows.length > 0;
      }
      const records = readFile();
      const i = records.findIndex((r) => r.endpoint === endpoint && !r.user_id);
      if (i < 0) return false;
      records[i] = { ...records[i], user_id: userId };
      writeFile(records);
      return true;
    },
    /** Solo los ajustes (nunca las claves de la suscripción) y solo si la suscripción es de `userId`; si no, null. */
    async settingsOf(endpoint, userId) {
      if (!userId) return null;
      if (supabase) return maybe(await table().select(SETTINGS_FIELDS.join(', ')).eq('endpoint', endpoint).eq('user_id', userId).maybeSingle()) || null;
      const record = readFile().find((r) => r.endpoint === endpoint && sameOwner(r, userId));
      return record ? Object.fromEntries(SETTINGS_FIELDS.filter((k) => k in record).map((k) => [k, record[k]])) : null;
    },
    async listActive() {
      if (supabase) {
        const data = maybe(await table().select(ACTIVE_COLUMNS).eq('is_active', true));
        return Array.isArray(data) ? data : [];
      }
      return readFile().filter((r) => r.is_active !== false);
    },
  };
}

module.exports = { createSubscriptionStore };
