// Noms de villes, de quartiers et de sommets autour d'un point, lus dans les tuiles OpenStreetMap.
import { lonToX, latToY, xToLon, yToLat } from '../geo.js'
import { planetTile } from './buildings.js'
import { heightSampler } from './heights.js'

const RANK = { city: 0, town: 1, village: 2, suburb: 3, quarter: 4, neighbourhood: 5 }

export async function placesAround({ lon, lat, z }) {
  const cx = Math.floor(lonToX(lon, z))
  const cy = Math.floor(latToY(lat, z))
  const n = 2 ** z
  const jobs = []
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (cy + dy < 0 || cy + dy >= n) continue
      jobs.push([(cx + dx + n) % n, cy + dy])
    }
  }
  const found = new Map()
  await Promise.all(jobs.map(async ([x, y]) => {
    const tile = await planetTile(z, x, y).catch(() => null)
    for (const name of ['place', 'mountain_peak']) {
      const layer = tile?.layers[name]
      for (let i = 0; i < (layer?.length ?? 0); i++) {
        const f = layer.feature(i)
        const p = f.properties
        const peak = name === 'mountain_peak'
        if (peak ? p.class !== 'peak' && p.class !== 'volcano' : !(p.class in RANK)) continue
        const label = p['name:fr'] || p['name:latin'] || p.name
        if (!label) continue
        const [[pt]] = f.loadGeometry()
        const u = pt.x / layer.extent
        const v = pt.y / layer.extent
        if (u < 0 || v < 0 || u >= 1 || v >= 1) continue
        const rank = peak ? 2.5 + (p.rank || 9) / 10 : RANK[p.class] + (p.rank || 20) / 25
        found.set(`${label}|${peak}`, {
          name: label, lon: xToLon(x + u, z), lat: yToLat(y + v, z), rank,
          kind: peak ? 'peak' : p.class, ele: peak ? Math.round(p.ele || 0) : undefined,
        })
      }
    }
  }))
  const list = [...found.values()].sort((a, b) => a.rank - b.rank).slice(0, 70)
  if (!list.length) return list
  const lons = list.map((p) => p.lon)
  const lats = list.map((p) => p.lat)
  const at = await heightSampler(Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats), Math.min(11, z))
  for (const p of list) p.h = Math.max(0, at(p.lon, p.lat))
  return list
}
