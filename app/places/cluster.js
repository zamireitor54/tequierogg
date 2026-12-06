// Agrupación de marcadores cercanos de «Nuestros lugares». Módulo PURO (sin Leaflet ni DOM): trabaja en píxeles de Web Mercator para un zoom
// dado, así se prueba con `node --test` y no hace falta ningún plugin ni CDN.
//
//  · Dos marcadores a menos de `radius` píxeles se funden en un grupo con su número de recuerdos; al acercar el zoom se separan solos.
//  · Nunca se agrupan los marcadores de los lugares en `keep` (el lugar seleccionado se ve siempre) ni a partir de `maxZoom`.
//  · Determinista: mismo conjunto y mismo zoom → mismos grupos (orden por recuerdos y por id), sin depender del orden de llegada.
//  · Coste ≈ O(n): una cuadrícula de celdas de `radius` px evita comparar cada marcador con todos los demás.

export const CLUSTER_RADIUS_PX = 44;
export const CLUSTER_MAX_ZOOM = 17;   // desde este zoom cada punto se ve por separado

const TILE = 256;
/** Píxeles de Web Mercator (origen arriba a la izquierda del mundo) para un zoom entero o fraccionario. */
export function projectPx(lat, lng, zoom) {
  const scale = TILE * 2 ** zoom;
  const sin = Math.min(0.9999, Math.max(-0.9999, Math.sin((lat * Math.PI) / 180)));
  return { x: ((lng + 180) / 360) * scale, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale };
}

/**
 * @param {{id:string, placeKey:string, lat:number, lng:number, count:number}[]} pins
 * @param {{ zoom:number, radius?:number, maxZoom?:number, keep?:Set<string>|string[] }} opts
 * @returns {{ id:string, lat:number, lng:number, count:number, pins:object[], single:object|null }[]}
 */
export function clusterPins(pins, { zoom, radius = CLUSTER_RADIUS_PX, maxZoom = CLUSTER_MAX_ZOOM, keep = [] } = {}) {
  const keepSet = keep instanceof Set ? keep : new Set(keep);
  const ordered = [...pins].sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const asIs = (p) => ({ id: p.id, lat: p.lat, lng: p.lng, count: p.count, pins: [p], single: p });
  if (!Number.isFinite(zoom) || zoom >= maxZoom || radius <= 0) return ordered.map(asIs);

  const clusters = [];
  const grid = new Map();
  const cellOf = (v) => Math.floor(v / radius);
  const r2 = radius * radius;
  for (const p of ordered) {
    if (keepSet.has(p.placeKey)) { clusters.push({ lead: null, pins: [p], px: null }); continue; }
    const px = projectPx(p.lat, p.lng, zoom);
    const cx = cellOf(px.x);
    const cy = cellOf(px.y);
    let target = null;
    for (let dx = -1; dx <= 1 && !target; dx++) {
      for (let dy = -1; dy <= 1 && !target; dy++) {
        for (const c of grid.get(`${cx + dx},${cy + dy}`) || []) {
          const ddx = c.px.x - px.x;
          const ddy = c.px.y - px.y;
          if (ddx * ddx + ddy * ddy <= r2) { target = c; break; }
        }
      }
    }
    if (target) { target.pins.push(p); continue; }
    const c = { lead: p, pins: [p], px };
    clusters.push(c);
    const k = `${cx},${cy}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(c);
  }

  return clusters.map((c) => {
    if (c.pins.length === 1) return asIs(c.pins[0]);
    const total = c.pins.reduce((n, p) => n + p.count, 0);
    // Centro ponderado por recuerdos (solo para colocar el número del grupo).
    const lat = c.pins.reduce((s, p) => s + p.lat * p.count, 0) / total;
    const lng = c.pins.reduce((s, p) => s + p.lng * p.count, 0) / total;
    return { id: `c:${c.pins.map((p) => p.id).sort().join('+')}`, lat, lng, count: total, pins: c.pins, single: null };
  });
}
