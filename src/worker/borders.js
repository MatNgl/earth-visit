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

/** Retire les détails plus fins que `tolerance` (Douglas-Peucker) : vus de haut, ils ne font que hacher le trait. */
export function simplify(line, tolerance) {
  if (line.length < 3) return line
  const keep = new Set([0, line.length - 1])
  const todo = [[0, line.length - 1]]
  while (todo.length) {
    const [i, j] = todo.pop()
    const [a, b] = [line[i], line[j]]
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
    const long = dx * dx + dy * dy
    let [far, at] = [tolerance, 0]
    for (let k = i + 1; k < j; k++) {
      const t = long ? Math.min(1, Math.max(0, ((line[k][0] - a[0]) * dx + (line[k][1] - a[1]) * dy) / long)) : 0
      const d = Math.hypot(line[k][0] - a[0] - dx * t, line[k][1] - a[1] - dy * t)
      if (d > far) [far, at] = [d, k]
    }
    if (!at) continue
    keep.add(at)
    todo.push([i, at], [at, j])
  }
  return line.filter((_, k) => keep.has(k))
}

/** Lisse les hauteurs le long d'un trait, sans jamais l'enterrer : sur une falaise, il ne monte plus en dents de scie. */
export function soften(heights) {
  const high = heights.map((h, i) => Math.max(h, heights[i - 1] ?? h, heights[i + 1] ?? h))
  return high.map((h, i) => ((high[i - 1] ?? h) + h * 2 + (high[i + 1] ?? h)) / 4)
}

/**
 * Limites administratives autour d'un point : `major` pour les départements et plus, `minor` pour les communes.
 * Chaque ligne : [lon, lat, hauteur, lon, lat, hauteur…].
 */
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
    const lines = { major: [], minor: [] }
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const f = layer.feature(i)
      const { admin_level: level, maritime } = f.properties
      // 8 et moins : communes, arrondissements, départements. Au-delà, ce sont des quartiers.
      if (f.type !== 2 || maritime || level > 8) continue
      for (const ring of f.loadGeometry()) {
        for (const part of clipToTile(ring.map((p) => [p.x / layer.extent, p.y / layer.extent]))) {
          lines[level > 6 ? 'minor' : 'major'].push(densify(simplify(part, 0.0022), 0.014).map(([u, v]) => [xToLon(x + u, z), yToLat(y + v, z)]))
        }
      }
    }
    return lines
  }))
  const lines = { major: found.flatMap((f) => f.major), minor: found.flatMap((f) => f.minor) }
  if (!lines.major.length && !lines.minor.length) return lines
  const at = await heightSampler(
    xToLon(cx - radius, z), yToLat(Math.min(n, cy + radius + 1), z), xToLon(cx + radius + 1, z), yToLat(Math.max(0, cy - radius), z),
    Math.min(12, z - 1))
  const lay = (line) => {
    const heights = soften(line.map(([a, b]) => Math.max(0, at(a, b))))
    return line.flatMap(([a, b], i) => [a, b, heights[i]])
  }
  return { major: lines.major.map(lay), minor: lines.minor.map(lay) }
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
