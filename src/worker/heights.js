// Relief mondial : tuiles Mapterhorn (LiDAR quand il existe, Copernicus ailleurs), codées en « terrarium ».
// La lecture interpole entre tuiles voisines, pour qu'aucune couture n'apparaisse.
import { demUrl } from '../data/sources.js'
import { clamp, latToY, lonToX } from '../geo.js'

export const DEM_MAX = 12
const SIZE = 512
const BITS = 9
const LOW = SIZE - 1
const cache = new Map()
let canvas

async function decode(z, x, y) {
  const res = await fetch(demUrl(z, x, y))
  // Pas de tuile : pleine mer.
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`relief ${res.status}`)
  const bitmap = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  canvas ??= new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true })
  canvas.drawImage(bitmap, 0, 0)
  bitmap.close()
  const px = canvas.getImageData(0, 0, SIZE, SIZE).data
  const h = new Float32Array(SIZE * SIZE)
  for (let i = 0, j = 0; i < h.length; i++, j += 4) h[i] = px[j] * 256 + px[j + 1] + px[j + 2] / 256 - 32768
  return h
}

function tile(z, x, y) {
  const key = `${z}/${x}/${y}`
  let hit = cache.get(key)
  if (hit) cache.delete(key)
  else {
    hit = decode(z, x, y).catch(() => {
      cache.delete(key)
      return null
    })
  }
  cache.set(key, hit)
  if (cache.size > 110) cache.delete(cache.keys().next().value)
  return hit
}

/** Charge les tuiles couvrant l'emprise puis renvoie une fonction synchrone (lon, lat) → mètres. */
export async function heightSampler(west, south, east, north, z) {
  const n = 2 ** z
  const x0 = Math.floor(lonToX(west, z) - 0.5 / SIZE)
  const x1 = Math.floor(lonToX(east, z) + 0.5 / SIZE)
  const y0 = clamp(Math.floor(latToY(north, z) - 0.5 / SIZE), 0, n - 1)
  const y1 = clamp(Math.floor(latToY(south, z) + 0.5 / SIZE), 0, n - 1)
  const cols = x1 - x0 + 1
  const tiles = await Promise.all(
    Array.from({ length: cols * (y1 - y0 + 1) }, (_, i) =>
      tile(z, (((x0 + (i % cols)) % n) + n) % n, y0 + Math.floor(i / cols)),
    ),
  )
  const maxX = cols * SIZE - 1
  const maxY = (y1 - y0 + 1) * SIZE - 1
  const at = (px, py) => {
    const t = tiles[(py >> BITS) * cols + (px >> BITS)]
    return t ? t[(py & LOW) * SIZE + (px & LOW)] : 0
  }
  return (lon, lat) => {
    const fx = clamp((lonToX(lon, z) - x0) * SIZE - 0.5, 0, maxX)
    const fy = clamp((latToY(lat, z) - y0) * SIZE - 0.5, 0, maxY)
    const ix = Math.floor(fx)
    const iy = Math.floor(fy)
    const jx = Math.min(ix + 1, maxX)
    const jy = Math.min(iy + 1, maxY)
    const tx = fx - ix
    const ty = fy - iy
    return (at(ix, iy) * (1 - tx) + at(jx, iy) * tx) * (1 - ty) + (at(ix, jy) * (1 - tx) + at(jx, jy) * tx) * ty
  }
}

export async function terrainTile({ level, west, south, east, north }) {
  const z = clamp(level - 2, 0, DEM_MAX)
  const height = await heightSampler(west, south, east, north, z)
  const size = level <= 13 ? 65 : 33
  const heights = new Float32Array(size * size)
  for (let j = 0, k = 0; j < size; j++) {
    const lat = north - ((north - south) * j) / (size - 1)
    for (let i = 0; i < size; i++, k++) {
      heights[k] = Math.max(0, height(west + ((east - west) * i) / (size - 1), lat))
    }
  }
  // La mer est exactement à zéro dans ces données : le masque des vagues s'en déduit sans rien télécharger.
  let sea = 0
  for (let i = 0; i < heights.length; i++) if (heights[i] === 0) sea++
  let water = new Uint8Array([sea === heights.length ? 1 : 0])
  if (sea > 0 && sea < heights.length) {
    water = new Uint8Array(64 * 64)
    for (let j = 0, k = 0; j < 64; j++) {
      const lat = north - ((north - south) * (j + 0.5)) / 64
      for (let i = 0; i < 64; i++, k++) water[k] = height(west + ((east - west) * (i + 0.5)) / 64, lat) <= 0 ? 255 : 0
    }
  }
  return { heights, size, water }
}
