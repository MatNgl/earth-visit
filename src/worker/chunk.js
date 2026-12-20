// Fabrique un quartier complet (zoom 15, environ 900 m de côté) : bâtiments et arbres drapés de la photo aérienne.
import { esriUrl, ignUrl } from '../data/sources.js'
import { enuProjector, latToY, lonToX, xToLon, yToLat } from '../geo.js'
import { loadBuildings } from './buildings.js'
import { DEM_MAX, heightSampler } from './heights.js'
import { LANDMARKS, addLandmark } from './landmarks.js'
import { MeshBuilder, addBuilding, hash, ringArea, toGlb } from './mesh.js'
import { clearOpenGround } from './open.js'
import { roofMap } from './roofs.js'
import { addTree, species } from './trees.js'
import { traceWater } from './water.js'

const Z = 15
const MASK = 256

async function photo(x, y, detail, french) {
  const z = Z + detail
  const n = 2 ** detail
  const ctx = new OffscreenCanvas(n * 256, n * 256).getContext('2d')
  ctx.fillStyle = '#8d8a80'
  ctx.fillRect(0, 0, n * 256, n * 256)
  // Mêmes réglages que les couches du globe, pour que toits et sol se raccordent.
  ctx.filter = french ? 'contrast(1.05) saturate(1.18)' : 'contrast(1.04) saturate(1.12)'
  const draw = async (url, i, j) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`photo ${res.status}`)
    const bmp = await createImageBitmap(await res.blob())
    ctx.drawImage(bmp, i * 256, j * 256)
    bmp.close()
  }
  const jobs = []
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const at = [z, x * n + i, y * n + j]
      const esri = () => draw(esriUrl(...at), i, j)
      jobs.push((french ? draw(ignUrl(...at), i, j).catch(esri) : esri()).catch(() => {}))
    }
  }
  await Promise.all(jobs)
  return ctx.canvas
}

// Teintes de façade par famille ; le voisinage choisit la famille, le hasard choisit la teinte.
const STONE = [[0.89, 0.85, 0.78], [0.86, 0.81, 0.74], [0.92, 0.9, 0.86], [0.82, 0.78, 0.73], [0.91, 0.88, 0.81], [0.78, 0.75, 0.7], [0.88, 0.82, 0.76]]
const SOUTH = [[0.9, 0.8, 0.67], [0.87, 0.74, 0.62], [0.93, 0.86, 0.71], [0.89, 0.77, 0.69], [0.94, 0.91, 0.84], [0.83, 0.72, 0.61], [0.87, 0.83, 0.75]]
const BRICKS = [[0.6, 0.38, 0.3], [0.53, 0.34, 0.28], [0.66, 0.46, 0.36], [0.72, 0.6, 0.5], [0.8, 0.75, 0.68], [0.46, 0.32, 0.28]]
const URBAN = [[0.74, 0.74, 0.73], [0.82, 0.81, 0.79], [0.66, 0.66, 0.67], [0.8, 0.76, 0.71], [0.88, 0.88, 0.87], [0.7, 0.74, 0.77], [0.77, 0.7, 0.62]]
const DESERT = [[0.88, 0.81, 0.7], [0.92, 0.88, 0.8], [0.82, 0.73, 0.6], [0.78, 0.7, 0.6], [0.94, 0.92, 0.87]]
const GLASS = [[0.52, 0.57, 0.62], [0.62, 0.65, 0.68], [0.45, 0.49, 0.54], [0.72, 0.72, 0.71], [0.64, 0.6, 0.55], [0.5, 0.6, 0.6], [0.42, 0.44, 0.47]]
const HALL = [[0.78, 0.79, 0.8], [0.66, 0.7, 0.74], [0.85, 0.84, 0.81], [0.6, 0.64, 0.6], [0.72, 0.68, 0.62], [0.5, 0.56, 0.64]]
const inBox = (lon, lat, w, s, e, n) => lon > w && lon < e && lat > s && lat < n

function parseColour(text) {
  const hex = /^#([0-9a-f]{6})$/i.exec(text || '')
  if (!hex) return null
  const v = parseInt(hex[1], 16)
  const rgb = [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
  // Les couleurs saisies dans OpenStreetMap sont souvent trop vives : on les rapproche du gris.
  const grey = (rgb[0] + rgb[1] + rgb[2]) / 3
  return rgb.map((c) => grey + (c - grey) * 0.45)
}

/** Hauteur plausible quand la source n'en donne pas : plus le tissu est dense, plus on construit haut. */
export function guessHeight(area, density, seed) {
  if (area < 35) return 3 + seed
  const floors = density > 0.42 ? 4 + seed * 2 : density > 0.26 ? 2.6 + seed * 1.8 : 1.7 + seed * 0.9
  return Math.min(area > 2500 ? 10 + seed * 4 : 30, floors * 3.1 + 1)
}

export async function buildChunk({ x, y, detail, french, trees }) {
  const west = xToLon(x, Z)
  const east = xToLon(x + 1, Z)
  const north = yToLat(y, Z)
  const south = yToLat(y + 1, Z)
  const lon0 = (west + east) / 2
  const lat0 = (north + south) / 2
  const pad = (east - west) * 0.1
  const [buildings, canvas, heightAt] = await Promise.all([
    loadBuildings(x, y, french),
    photo(x, y, detail, french),
    heightSampler(west - pad, south - pad, east + pad, north + pad, DEM_MAX),
  ])

  const h0 = Math.max(0, heightAt(lon0, lat0))
  const enu = enuProjector(lon0, lat0, h0)
  const toLocal = (u, v) => enu(xToLon(x + u, Z), yToLat(y + v, Z), h0)
  const groundAt = (u, v) => Math.max(0, heightAt(xToLon(x + u, Z), yToLat(y + v, Z))) - h0

  // Petite copie de la photo : couleurs des toits, détection des arbres.
  const small = new OffscreenCanvas(MASK, MASK).getContext('2d', { willReadFrequently: true })
  small.imageSmoothingQuality = 'high'
  small.drawImage(canvas, 0, 0, MASK, MASK)
  const px = small.getImageData(0, 0, MASK, MASK).data
  const pixel = (u, v) => {
    const i = (Math.min(MASK - 1, Math.max(0, v * MASK | 0)) * MASK + Math.min(MASK - 1, Math.max(0, u * MASK | 0))) * 4
    return [px[i], px[i + 1], px[i + 2]]
  }
  const mask = new OffscreenCanvas(MASK, MASK).getContext('2d', { willReadFrequently: true })
  mask.lineWidth = 1.5
  const CELLS = 10
  const built = new Float32Array(CELLS * CELLS)

  const corner = toLocal(1, 0)
  const side = Math.abs(corner[0]) * 2
  const marks = LANDMARKS.map((k) => ({ k, u: lonToX(k.lon, Z) - x, v: latToY(k.lat, Z) - y })).filter(({ u, v }) => u > -0.5 && u < 1.5 && v > -0.5 && v < 1.5)
  const ready = []
  for (const b of buildings) {
    if (marks.some(({ k, u, v }) => Math.hypot(b.cx - u, b.cy - v) * side < k.clear)) continue
    const local = b.rings.map((r) => r.map(([u, v]) => toLocal(u, v)))
    const area = Math.abs(ringArea(local[0]))
    // Au loin, les cabanons ne se voient pas : on les laisse dans la photo.
    if (area < (detail < 2 ? 70 : 9)) continue
    built[Math.floor(b.cy * CELLS) * CELLS + Math.floor(b.cx * CELLS)] += area
    mask.beginPath()
    b.rings[0].forEach(([u, v], i) => (i ? mask.lineTo(u * MASK, v * MASK) : mask.moveTo(u * MASK, v * MASK)))
    mask.closePath()
    mask.fill()
    mask.stroke()
    ready.push({ ...b, local, area })
  }
  let plantable = false
  if (trees > 0) {
    const [, open] = await Promise.allSettled([
      traceWater(mask, { z: Z, x, y, size: MASK }, () => {
        mask.fill()
        mask.stroke()
      }),
      clearOpenGround(mask, x, y, MASK, side, french),
    ])
    plantable = open.status === 'fulfilled' && open.value
  }
  const cell = (side / CELLS) ** 2

  const m = new MeshBuilder()
  // Interpolation bilinéaire inverse : sur 900 m, la tuile est un rectangle à quelques centimètres près.
  const [x0, y0] = toLocal(0, 0)
  const [x1, y1] = toLocal(1, 1)
  const uvAt = (px_, py_) => [(px_ - x0) / (x1 - x0), (py_ - y0) / (y1 - y0)]
  const arid = lat0 > 10 && lat0 < 36 && lon0 > -18 && lon0 < 65
  const brickLand = inBox(lon0, lat0, -11, 49.8, 13, 60) || inBox(lon0, lat0, -90, 37, -66, 47)
  const southern = !arid && lat0 > 30 && lat0 < 44.6
  const paris = inBox(lon0, lat0, 2.2, 48.79, 2.45, 48.92)
  const europe = inBox(lon0, lat0, -10, 36, 30, 60)
  const rich = detail === 3
  const solids = []

  for (const b of ready) {
    const seed = hash(Math.round((x + b.cx) * 4096) % 977, Math.round((y + b.cy) * 4096) % 991)
    const density = built[Math.floor(b.cy * CELLS) * CELLS + Math.floor(b.cx * CELLS)] / cell
    const height = Math.max(b.base + 1.5, b.height > 1 ? b.height : guessHeight(b.area, density, seed))
    const [r, g, bl] = pixel(b.cx, b.cy)
    const tiled = r > g * 1.1 && r > bl * 1.22
    const hall = b.area > 1300 && height < 15 && density < 0.6 && !paris
    const pick = hash(seed * 31, 6)
    // Centre ancien d'Europe, ou abords d'un monument : pas de façade moderne.
    const heritage = marks.some(({ k, u, v }) => k.old && Math.hypot(b.cx - u, b.cy - v) * side < k.old)
    const old = !hall && height < 34 && (heritage || (paris && pick < 0.88) || (europe && density > 0.4 && b.area < 1200 && height < 24 && pick < 0.9))
    const palette = hall ? HALL
      : heritage ? STONE
      : height > 42 ? GLASS
      : arid ? DESERT
      : brickLand && pick < 0.55 ? BRICKS
      : paris || (old && !southern) ? STONE
      : southern && pick < 0.7 ? SOUTH
      : height > 22 || b.area > 1500 ? (pick < 0.3 ? STONE : URBAN)
      : tiled || pick > 0.4 ? STONE : URBAN
    const pitched = !arid && !b.light && height < 26 && b.area < 900 && b.area > 18 && (tiled || lat0 > 38)
    const mansard = !hall && !arid && height > 11 && height < 34 && b.area > 90 && b.base === 0 && (paris ? pick < 0.85 : lat0 > 43 && lon0 > -10 && lon0 < 20 && !tiled && pick < 0.3)
    let ground = Infinity
    for (const [u, v] of b.rings[0]) ground = Math.min(ground, groundAt(u, v))
    const shade = 0.93 + 0.14 * hash(seed * 7, 11)
    addBuilding(m, {
      rings: b.local.map((ring) => ring.map((p) => [p[0], p[1]])),
      uvAt, ground, base: b.base, top: height, seed, hall, old, rich,
      tint: (parseColour(b.colour) ?? palette[Math.floor(seed * 997) % palette.length]).map((c) => c * shade),
      roof: mansard ? 'mansard' : pitched ? 'pitched' : 'flat',
    })
    solids.push({ ring: b.rings[0], height: height + 1 })
  }

  for (const { k, u, v } of marks) {
    if (k.height) solids.push({ disc: [u, v, k.clear * 0.8], height: k.height * 0.75 })
    if (u < 0 || v < 0 || u >= 1 || v >= 1) continue
    const [px_, py_] = toLocal(u, v)
    // Le relief radar contient parfois le monument lui-même : on prend le sol le plus bas alentour.
    let ground = groundAt(u, v)
    const reach = Math.max(8, k.clear) / side
    if (k.name !== 'Christ rédempteur' && k.name !== 'Bulles de Grenoble') {
      for (let i = 0; i < 8; i++) ground = Math.min(ground, groundAt(u + Math.cos(i * 0.785) * reach, v + Math.sin(i * 0.785) * reach))
    }
    if (k.name === 'Golden Gate Bridge') ground = -h0
    const toUv = (lx, ly) => [(lx - x0) / (x1 - x0), (ly - y0) / (y1 - y0)]
    addLandmark(m, k, px_, py_, ground, (lx, ly) => groundAt(...toUv(lx, ly)))
  }

  if (plantable) {
    const closed = mask.getImageData(0, 0, MASK, MASK).data
    const step = 5.2 / side
    const spots = []
    for (let v = step / 2, row = 0; v < 1; v += step, row++) {
      for (let u = step / 2, col = 0; u < 1; u += step, col++) {
        const s = hash(x * 0.37 + col, y * 0.73 + row)
        const uu = u + (s - 0.5) * step
        const vv = v + (hash(row, col) - 0.5) * step
        const [r, g, b] = pixel(uu, vv)
        const sum = r + g + b
        // Feuillage : vert franc et plutôt sombre. L'eau verdâtre a plus de bleu que de rouge, le bitume est gris.
        if (2 * g - r - b < sum * 0.065 || g < r || r < b * 0.96 || sum > 330 || sum < 60) continue
        if (closed[(Math.min(MASK - 1, Math.max(0, vv * MASK | 0)) * MASK + Math.min(MASK - 1, Math.max(0, uu * MASK | 0))) * 4 + 3] > 90) continue
        spots.push([uu, vv, s, r, g, b])
      }
    }
    const keep = Math.min(1, trees / spots.length)
    const grow = Math.min(1.6, Math.sqrt(1 / keep))
    for (const [u, v, s, r, g, b] of spots) {
      if (hash(u * 9173, v * 7919) > keep) continue
      const [px_, py_] = toLocal(u, v)
      const ground = groundAt(u, v)
      // Les arbres voisins se ressemblent : l'espèce dépend d'abord du bosquet, puis du hasard.
      const grove = hash(Math.floor(u * 14) + x, Math.floor(v * 14) + y)
      addTree(m, {
        x: px_, y: py_, ground, rich, seed: s,
        size: (2 + hash(s * 57, v * 31) ** 1.4 * 2.6) * grow,
        kind: species(lat0, ground + h0, arid, (grove * 0.65 + hash(u * 77, s) * 0.35 + 0.02) % 1),
        tint: [r / 255, g / 255, b / 255],
      })
    }
  }

  if (!m.index.length) return null
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 })
  return { glb: toGlb(m, new Uint8Array(await blob.arrayBuffer())), lon: lon0, lat: lat0, height: h0, buildings: ready.length, roofs: roofMap(solids, side) }
}

export const tileAt = (lon, lat) => [Math.floor(lonToX(lon, Z)), Math.floor(latToY(lat, Z))]
