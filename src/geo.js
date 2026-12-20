// Petites fonctions de géodésie sans dépendance, partagées par la page, les workers et les tests.

export const RAD = Math.PI / 180
const A = 6378137
const E2 = 0.00669437999014

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
export const lerp = (a, b, t) => a + (b - a) * t
export const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

export const lonToX = (lon, z) => ((lon + 180) / 360) * 2 ** z
export const latToY = (lat, z) => {
  const s = Math.sin(clamp(lat, -85.0511, 85.0511) * RAD)
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z
}
export const xToLon = (x, z) => (x / 2 ** z) * 360 - 180
export const yToLat = (y, z) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / RAD

export function toEcef(lon, lat, h, out = []) {
  const sLat = Math.sin(lat * RAD)
  const cLat = Math.cos(lat * RAD)
  const n = A / Math.sqrt(1 - E2 * sLat * sLat)
  out[0] = (n + h) * cLat * Math.cos(lon * RAD)
  out[1] = (n + h) * cLat * Math.sin(lon * RAD)
  out[2] = (n * (1 - E2) + h) * sLat
  return out
}

/** Convertit longitude/latitude/hauteur en mètres est/nord/haut autour d'une origine. */
export function enuProjector(lon0, lat0, h0 = 0) {
  const o = toEcef(lon0, lat0, h0)
  const sl = Math.sin(lon0 * RAD)
  const cl = Math.cos(lon0 * RAD)
  const sp = Math.sin(lat0 * RAD)
  const cp = Math.cos(lat0 * RAD)
  const p = []
  return (lon, lat, h) => {
    toEcef(lon, lat, h, p)
    const x = p[0] - o[0]
    const y = p[1] - o[1]
    const z = p[2] - o[2]
    return [-sl * x + cl * y, -sp * cl * x - sp * sl * y + cp * z, cp * cl * x + cp * sl * y + sp * z]
  }
}

export function distance(lon1, lat1, lon2, lat2) {
  const dLat = (lat2 - lat1) * RAD
  const dLon = (lon2 - lon1) * RAD
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(a)))
}

export function formatAltitude(m) {
  if (m < 950) return `${Math.max(0, Math.round(m / 5) * 5)} m`
  const km = m / 1000
  if (km < 10) return `${km.toFixed(1).replace('.', ',')} km`
  return `${Math.round(km >= 1000 ? Math.round(km / 10) * 10 : km).toLocaleString('fr-FR')} km`
}

export function formatCoords(lon, lat) {
  const part = (v, pos, neg) => `${Math.abs(v).toFixed(3).replace('.', ',')}° ${v >= 0 ? pos : neg}`
  return `${part(lat, 'N', 'S')}  ${part(lon, 'E', 'O')}`
}
