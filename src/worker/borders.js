// Limites entre communes, lues dans OpenStreetMap et posées sur le relief.
import { classifyRings } from '@mapbox/vector-tile'
import { bdtopoUrl } from '../data/sources.js'
import { latToY, lonToX, xToLon, yToLat } from '../geo.js'
import { planetTile, vectorTile } from './buildings.js'
import { heightSampler } from './heights.js'

/** Coupe une ligne aux bords du carré unité : les tuiles débordent, et un trait dessiné deux fois se verrait. */
export function clipToTile(line) {
  const parts = []
  let part = null
  for (let i = 0; i + 1 < line.length; i++) {
    const [[x0, y0], [x1, y1]] = [line[i], line[i + 1]]
    const [dx, dy] = [x1 - x0, y1 - y0]
    let t0 = 0
    let t1 = 1
    let out = false
    for (const [p, q] of [[-dx, x0], [dx, 1 - x0], [-dy, y0], [dy, 1 - y0]]) {
      if (p === 0) out ||= q < 0
      else if (p < 0) t0 = Math.max(t0, q / p)
      else t1 = Math.min(t1, q / p)
    }
    if (out || t0 >= t1) {
      part = null
      continue
    }
    if (!part || t0 > 0) parts.push((part = [[x0 + dx * t0, y0 + dy * t0]]))
    part.push([x0 + dx * t1, y0 + dy * t1])
    if (t1 < 1) part = null
  }
  return parts
}

/** Ajoute des points intermédiaires, pour que le trait épouse les pentes. */
export function densify(line, step) {
  const out = [line[0]]
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  return out
}

/** Lignes [lon, lat, hauteur, lon, lat, hauteur…] des communes autour d'un point. */
export async function bordersAround({ lon, lat, z, radius }) {
  const cx = Math.floor(lonToX(lon, z))
  const cy = Math.floor(latToY(lat, z))
  const n = 2 ** z
  const jobs = []
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) if (cy + dy >= 0 && cy + dy < n) jobs.push([cx + dx, cy + dy])
  }
  const found = await Promise.all(jobs.map(async ([x, y]) => {
    const layer = (await planetTile(z, ((x % n) + n) % n, y).catch(() => null))?.layers.boundary
    const lines = []
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const f = layer.feature(i)
      const { admin_level: level, maritime } = f.properties
      // 8 et moins : communes, arrondissements, départements. Au-delà, ce sont des quartiers.
      if (f.type !== 2 || maritime || level > 8) continue
      for (const ring of f.loadGeometry()) {
        for (const part of clipToTile(ring.map((p) => [p.x / layer.extent, p.y / layer.extent]))) {
          lines.push(densify(part, 0.012).map(([u, v]) => [xToLon(x + u, z), yToLat(y + v, z)]))
        }
      }
    }
    return lines
  }))
  const lines = found.flat()
  if (!lines.length) return []
  const at = await heightSampler(
    xToLon(cx - radius, z), yToLat(Math.min(n, cy + radius + 1), z), xToLon(cx + radius + 1, z), yToLat(Math.max(0, cy - radius), z),
    Math.min(12, z - 1))
  return lines.map((line) => line.flatMap(([a, b]) => [a, b, Math.max(0, at(a, b))]))
}

/** Nom officiel de la commune française qui contient ce point, ou null. */
export async function communeAt({ lon, lat }) {
  const [x, y] = [lonToX(lon, 15), latToY(lat, 15)]
  const layer = (await vectorTile(bdtopoUrl(15, Math.floor(x), Math.floor(y))))?.layers.commune
  const [px, py] = [(x % 1) * (layer?.extent ?? 1), (y % 1) * (layer?.extent ?? 1)]
  for (let i = 0; i < (layer?.length ?? 0); i++) {
    const f = layer.feature(i)
    for (const polygon of classifyRings(f.loadGeometry())) {
      let inside = false
      for (const ring of polygon) {
        for (let j = 0, k = ring.length - 1; j < ring.length; k = j++) {
          const [a, b] = [ring[j], ring[k]]
          if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside
        }
      }
      if (inside) return f.properties.nom_officiel ?? null
    }
  }
  return null
}
