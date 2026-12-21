// Les photos aériennes montrent la mer par carrés de couleurs différentes. On redonne à l'eau une teinte
// continue en dessinant les vrais contours des mers, lacs et rivières par-dessus l'image.
import { latToY, lonToX, yToLat } from '../geo.js'
import { planetTile } from './buildings.js'

const SIZE = 256
const OCEAN = 'rgb(14 66 96)'
const TINT = { ocean: 'rgb(14 66 96 / 60%)', lake: 'rgb(18 66 86 / 56%)', river: 'rgb(20 68 88 / 58%)' }

const shapes = new WeakMap()

/** Formes d'une couche, lues une seule fois et munies de leur emprise : une tuile sert à des dizaines de dalles. */
function shapesOf(layer, pick) {
  let known = shapes.get(layer)
  if (known) return known
  known = []
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i)
    const kind = pick(f)
    if (!kind) continue
    const rings = f.loadGeometry()
    let [w, n, e, s] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const ring of rings) {
      for (const { x, y } of ring) {
        if (x < w) w = x
        if (x > e) e = x
        if (y < n) n = y
        if (y > s) s = y
      }
    }
    known.push({ kind, rings, w, n, e, s, area: f.type === 3 })
  }
  shapes.set(layer, known)
  return known
}

/** Vrai si la forme touche le carré de `side` unités placé en (x, y), avec une marge pour l'épaisseur des traits. */
const touches = (f, x, y, side) => f.e > x - 60 && f.w < x + side + 60 && f.s > y - 60 && f.n < y + side + 60

function waterKind(f) {
  const c = f.properties.class
  if (f.type !== 3 || c === 'swimming_pool' || f.properties.brunnel === 'tunnel') return null
  return c === 'ocean' || c === 'river' ? c : 'lake'
}

const bridgeKind = (f) => ((f.type === 3 ? f.properties.class === 'bridge' : f.properties.brunnel === 'bridge') ? (f.properties.class ?? 'autre') : null)

/**
 * Trace l'eau de la tuile z/x/y dans un carré de `size` pixels. `paint(type)` est appelé pour chaque tracé.
 * Renvoie false quand la tuile n'a pas d'eau.
 */
export async function traceWater(ctx, { z, x, y, size, flip = false }, paint) {
  const over = Math.max(0, z - 14)
  const layer = (await planetTile(z - over, x >> over, y >> over))?.layers.water
  if (!layer) return false
  const k = 2 ** over
  const scale = (size / layer.extent) * k
  const ox = (x % k) * size
  const oy = (y % k) * size
  const side = layer.extent / k
  const near = shapesOf(layer, waterKind).filter((f) => touches(f, (x % k) * side, (y % k) * side, side))
  let drawn = false
  for (const kind of ['ocean', 'lake', 'river']) {
    let any = false
    ctx.beginPath()
    for (const f of near) {
      if (f.kind !== kind) continue
      for (const ring of f.rings) {
        ring.forEach((p, n) => {
          const py = p.y * scale - oy
          ctx[n ? 'lineTo' : 'moveTo'](p.x * scale - ox, flip ? size - py : py)
        })
        ctx.closePath()
      }
      any = true
    }
    if (any) paint(kind)
    drawn ||= any
  }
  return drawn
}

const DECK = { motorway: 26, trunk: 24, primary: 22, secondary: 19, tertiary: 16, minor: 12, service: 9, path: 6, rail: 10, transit: 10 }

/** Efface l'eau sous les ponts : on doit voir la chaussée, pas une rivière peinte dessus. */
async function cutBridges(ctx, { z, x, y, size, flip = false }) {
  const over = Math.max(0, z - 14)
  const layer = (await planetTile(z - over, x >> over, y >> over))?.layers.transportation
  if (!layer) return
  const k = 2 ** over
  const scale = (size / layer.extent) * k
  const ox = (x % k) * size
  const oy = (y % k) * size
  const metres = (40075016 * Math.cos((yToLat(y + 0.5, z) * Math.PI) / 180)) / 2 ** z / size
  ctx.save()
  ctx.globalCompositeOperation = 'destination-out'
  ctx.globalAlpha = 1
  ctx.lineCap = 'butt'
  const side = layer.extent / k
  for (const f of shapesOf(layer, bridgeKind)) {
    if (!touches(f, (x % k) * side, (y % k) * side, side)) continue
    ctx.beginPath()
    for (const ring of f.rings) {
      ring.forEach((p, n) => {
        const py = p.y * scale - oy
        ctx[n ? 'lineTo' : 'moveTo'](p.x * scale - ox, flip ? size - py : py)
      })
    }
    if (f.area) ctx.fill()
    else {
      ctx.lineWidth = Math.max(1, (DECK[f.kind] ?? 8) / metres)
      ctx.stroke()
    }
  }
  ctx.restore()
}

/**
 * Masque des vagues d'une tuile de relief (découpage géographique) à partir des vrais contours de l'eau.
 * Renvoie undefined quand la donnée manque.
 */
export async function waveMask({ level, west, south, east, north }) {
  const z = level + 1
  // Aux niveaux larges, un fleuve ne fait que quelques pixels : on double la finesse.
  const size = level < 15 ? 256 : 128
  const x = Math.round(((west + 180) / 360) * 2 ** z)
  const yTop = latToY(north, z)
  const yLow = latToY(south, z)
  const ctx = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true })
  const scale = size / (yLow - yTop)
  for (let y = Math.floor(yTop); y < yLow; y++) {
    const one = new OffscreenCanvas(size, size).getContext('2d')
    const ok = await traceWater(one, { z, x, y, size }, () => one.fill()).catch(() => null)
    if (ok === null) return undefined
    if (ok) await cutBridges(one, { z, x, y, size })
    ctx.drawImage(one.canvas, 0, (y - yTop) * scale, size, scale)
  }
  const px = ctx.getImageData(0, 0, size, size).data
  const mask = new Uint8Array(size * size)
  let sum = 0
  for (let i = 0; i < mask.length; i++) sum += mask[i] = px[i * 4 + 3]
  return sum === 0 ? new Uint8Array(1) : sum === mask.length * 255 ? new Uint8Array([1]) : mask
}

/** Charge d'avance les contours de l'eau autour d'une destination, pour que ses vagues soient prêtes à l'arrivée. */
export async function primeWaves({ lon, lat }) {
  const [x, y] = [Math.floor(lonToX(lon, 14)), Math.floor(latToY(lat, 14))]
  await Promise.allSettled([0, 1, -1].flatMap((i) => [0, 1, -1].map((j) => planetTile(14, x + i, y + j))))
  return null
}

const FIELD = 128
const fields = new Map()

/** Éloignement de la côte autour d'une tuile z14 : transparent près des terres et dans les ports, opaque au large. */
function offshore(x, y) {
  const key = `${x}/${y}`
  let hit = fields.get(key)
  if (!hit) {
    hit = (async () => {
      const sea = new OffscreenCanvas(FIELD * 3, FIELD * 3).getContext('2d')
      await Promise.all(Array.from({ length: 9 }, async (_, i) => {
        const [dx, dy] = [i % 3, Math.floor(i / 3)]
        const one = new OffscreenCanvas(FIELD, FIELD).getContext('2d')
        await traceWater(one, { z: 14, x: x + dx - 1, y: y + dy - 1, size: FIELD }, (kind) => kind === 'ocean' && one.fill())
        sea.drawImage(one.canvas, dx * FIELD, dy * FIELD)
      }))
      const land = new OffscreenCanvas(FIELD * 3, FIELD * 3).getContext('2d')
      land.fillRect(0, 0, FIELD * 3, FIELD * 3)
      land.globalCompositeOperation = 'destination-out'
      land.drawImage(sea.canvas, 0, 0)
      const out = new OffscreenCanvas(FIELD * 3, FIELD * 3).getContext('2d')
      out.fillStyle = OCEAN
      out.fillRect(0, 0, FIELD * 3, FIELD * 3)
      out.globalCompositeOperation = 'destination-out'
      out.filter = 'blur(14px)'
      for (let i = 0; i < 3; i++) out.drawImage(land.canvas, 0, 0)
      return out.canvas
    })()
    hit.catch(() => fields.delete(key))
    fields.set(key, hit)
    if (fields.size > 40) fields.delete(fields.keys().next().value)
  }
  return hit
}

export async function waterTile({ z, x, y }) {
  const ctx = new OffscreenCanvas(SIZE, SIZE).getContext('2d')
  // Cesium attend des ImageBitmap déjà retournées verticalement.
  const deep = new OffscreenCanvas(SIZE, SIZE).getContext('2d')
  let ocean = false
  const drawn = await traceWater(ctx, { z, x, y, size: SIZE, flip: true }, (kind) => {
    ctx.fillStyle = TINT[kind]
    ctx.fill()
    if (kind !== 'ocean') return
    ocean = true
    deep.drawImage(ctx.canvas, 0, 0)
    // Le masque doit être franc : la teinte translucide est empilée jusqu'à devenir opaque.
    for (let i = 0; i < 3; i++) deep.drawImage(deep.canvas, 0, 0)
  })
  if (ocean) {
    deep.globalCompositeOperation = 'source-in'
    if (z < 14) {
      deep.fillStyle = OCEAN
      deep.fillRect(0, 0, SIZE, SIZE)
    } else {
      const k = 2 ** (z - 14)
      const field = await offshore(Math.floor(x / k), Math.floor(y / k))
      const part = FIELD / k
      deep.setTransform(1, 0, 0, -1, 0, SIZE)
      deep.drawImage(field, FIELD + (x % k) * part, FIELD + (y % k) * part, part, part, 0, 0, SIZE, SIZE)
    }
    ctx.globalAlpha = 0.82
    ctx.drawImage(deep.canvas, 0, 0)
  }
  if (drawn) await cutBridges(ctx, { z, x, y, size: SIZE, flip: true }).catch(() => {})
  return drawn ? { bitmap: ctx.canvas.transferToImageBitmap() } : null
}
