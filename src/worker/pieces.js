// Découpe un morceau de la Terre (relief, monument, pays) pour le reposer ailleurs, à sa vraie taille.
// Chaque morceau est un solide rigide, en mètres autour de son centre : le déplacer ne peut pas le déformer.
import earcut from 'earcut'
import { esriUrl, ignUrl, inFrance } from '../data/sources.js'
import { RAD, clamp, enuProjector, latToY, lonToX } from '../geo.js'
import { DEM_MAX, heightSampler } from './heights.js'
import { LANDMARKS, addLandmark } from './landmarks.js'
import { MeshBuilder, toGlb } from './mesh.js'
import { SPREAD } from './relief.js'

const R = 6371007.2
const TOP = 0 // photo aérienne
const CUT = 4 // tranche de terrain, voir city3d.js

/** Photo couvrant l'emprise, au niveau le plus fin qui tienne dans `limit` pixels. Les longitudes peuvent dépasser 180°. */
async function aerial(west, south, east, north, limit, { french = false, light = 0.84 } = {}) {
  let z = 17
  const box = () => [Math.floor(lonToX(west, z)), Math.floor(latToY(north, z)), Math.floor(lonToX(east, z)) + 1, Math.floor(latToY(south, z)) + 1]
  let b = box()
  while (z > 1 && Math.max(b[2] - b[0], b[3] - b[1]) * 256 > limit) {
    z--
    b = box()
  }
  const [x0, y0, x1, y1] = b
  const [cols, rows] = [x1 - x0, y1 - y0]
  const ctx = new OffscreenCanvas(cols * 256, rows * 256).getContext('2d')
  ctx.fillStyle = '#4b5548'
  ctx.fillRect(0, 0, cols * 256, rows * 256)
  // Un peu plus sombre que les toits : les sommets enneigés gardent leur modelé.
  ctx.filter = `brightness(${light}) contrast(1.05) saturate(1.06)`
  const n = 2 ** z
  const draw = async (url, i, j) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`photo ${res.status}`)
    const bmp = await createImageBitmap(await res.blob())
    ctx.drawImage(bmp, i * 256, j * 256)
    bmp.close()
  }
  const jobs = []
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const at = [z, (((x0 + i) % n) + n) % n, y0 + j]
      const esri = () => draw(esriUrl(...at), i, j)
      jobs.push((french && z >= 13 ? draw(ignUrl(...at), i, j).catch(esri) : esri()).catch(() => {}))
    }
  }
  await Promise.all(jobs)
  return { canvas: ctx.canvas, uv: (lon, lat) => [(lonToX(lon, z) - x0) / cols, (latToY(lat, z) - y0) / rows] }
}

async function jpeg(canvas) {
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.87 })
  return new Uint8Array(await blob.arrayBuffer())
}

// --- Relief -----------------------------------------------------------------

/**
 * Disque de relief découpé à l'emporte-pièce, avec sa tranche jusqu'au niveau de la mer.
 * Le maillage est plus serré vers le centre, là où se trouve le sommet.
 */
export function reliefMesh({ lon, lat, radius, rings, sides }, heightAt, uvAt) {
  const m = new MeshBuilder()
  const enu = enuProjector(lon, lat, 0)
  const east = 111320 * Math.cos(lat * RAD)
  const heights = new Float32Array((rings + 1) * sides)
  let low = Infinity
  let high = -Infinity
  const place = (i, k) => {
    const r = radius * (i / rings) ** SPREAD
    const a = (k / sides) * 2 * Math.PI
    return [lon + (Math.sin(a) * r) / east, lat + (Math.cos(a) * r) / 110950]
  }
  for (let i = 0; i <= rings; i++) {
    for (let k = 0; k < sides; k++) {
      const h = Math.max(0, heightAt(...place(i, k)))
      heights[i * sides + k] = h
      low = Math.min(low, h)
      high = Math.max(high, h)
    }
  }
  const points = new Float64Array(heights.length * 3)
  for (let i = 0; i <= rings; i++) {
    for (let k = 0; k < sides; k++) points.set(enu(...place(i, k), heights[i * sides + k]), (i * sides + k) * 3)
  }
  const at = (i, k) => {
    const o = (i * sides + ((k + sides) % sides)) * 3
    return [points[o], points[o + 1], points[o + 2]]
  }
  for (let i = 0; i <= rings; i++) {
    for (let k = 0; k < sides; k++) {
      const p = at(i, k)
      let n = [0, 0, 1]
      if (i > 0) {
        const [a, b, c, d] = [at(Math.min(rings, i + 1), k), at(i - 1, k), at(i, k + 1), at(i, k - 1)]
        const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
        const v = [d[0] - c[0], d[1] - c[1], d[2] - c[2]]
        n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        const l = Math.hypot(...n) || 1
        n = n.map((c_) => c_ / l)
      }
      // La hauteur vraie, et non z : replié, le morceau épouse la courbure de la Terre et disparaît dessous.
      m.vertex(p, n, uvAt(...place(i, k)), [0, heights[i * sides + k], TOP, 0], [1, 1, 1])
      if (i === rings) continue
      const [a, b] = [i * sides + k, i * sides + ((k + 1) % sides)]
      m.index.push(a, a + sides, b + sides, a, b + sides, b)
    }
  }
  const around = (2 * Math.PI * radius) / sides
  for (let k = 0; k < sides; k++) {
    const a = ((k + 0.5) / sides) * 2 * Math.PI
    const n = [Math.sin(a), Math.cos(a), 0]
    const f = m.position.length / 3
    for (const s of [k, k + 1]) {
      const p = at(rings, s)
      const h = heights[rings * sides + (s % sides)]
      for (const y of [h, 0]) m.vertex([p[0], p[1], p[2] - h + y], n, [0, 0], [s * around, y, CUT, high / 16], [0.47, 0.38, 0.3])
    }
    m.index.push(f, f + 1, f + 3, f, f + 3, f + 2)
  }
  return { mesh: m, heights, low, high }
}

async function relief({ lon, lat, radius, light }) {
  const [rings, sides] = light ? [130, 288] : [230, 480]
  const dLon = (radius * 1.02) / (111320 * Math.cos(lat * RAD))
  const dLat = (radius * 1.02) / 110950
  const box = [lon - dLon, lat - dLat, lon + dLon, lat + dLat]
  const z = clamp(Math.round(Math.log2((40075016 * Math.cos(lat * RAD)) / (512 * ((radius / rings) * 0.6)))), 6, DEM_MAX)
  const [heightAt, photo] = await Promise.all([heightSampler(...box, z), aerial(...box, light ? 1536 : 3072, { french: inFrance(lon, lat) })])
  const { mesh, heights, low, high } = reliefMesh({ lon, lat, radius, rings, sides }, heightAt, photo.uv)
  return { glb: toGlb(mesh, await jpeg(photo.canvas)), heights, rings, sides, low, high }
}

// --- Monuments --------------------------------------------------------------

export function landmarkMesh(name) {
  const mark = LANDMARKS.find((k) => k.name === name)
  const m = new MeshBuilder()
  addLandmark(m, mark, 0, 0, 0, () => 0)
  let radius = 0
  let high = 0
  for (let i = 0; i < m.position.length; i += 3) {
    radius = Math.max(radius, Math.hypot(m.position[i], m.position[i + 1]))
    high = Math.max(high, m.position[i + 2])
  }
  return { mesh: m, radius, high }
}

async function landmark({ name }) {
  const { mesh, radius, high } = landmarkMesh(name)
  return { glb: toGlb(mesh, await jpeg(new OffscreenCanvas(4, 4).getContext('2d').canvas)), radius, low: 0, high }
}

// --- Pays -------------------------------------------------------------------

/** Projection azimutale équivalente : les surfaces y sont exactes. */
export function equalArea(lon0, lat0) {
  const beta = (lat) => lat * RAD - 0.0022389 * Math.sin(2 * lat * RAD)
  const b0 = beta(lat0)
  const [s0, c0] = [Math.sin(b0), Math.cos(b0)]
  return {
    to([lon, lat]) {
      const b = beta(lat)
      const d = (lon - lon0) * RAD
      const k = R * Math.sqrt(2 / Math.max(1e-9, 1 + s0 * Math.sin(b) + c0 * Math.cos(b) * Math.cos(d)))
      return [k * Math.cos(b) * Math.sin(d), k * (c0 * Math.sin(b) - s0 * Math.cos(b) * Math.cos(d))]
    },
    from([x, y]) {
      const p = Math.hypot(x, y)
      if (p < 1e-6) return [lon0, lat0]
      const c = 2 * Math.asin(Math.min(1, p / (2 * R)))
      const b = Math.asin(clamp(Math.cos(c) * s0 + (y * Math.sin(c) * c0) / p, -1, 1))
      const lon = lon0 + Math.atan2(x * Math.sin(c), p * c0 * Math.cos(c) - y * s0 * Math.sin(c)) / RAD
      let l = b
      for (let i = 0; i < 4; i++) l = b + 0.0022389 * Math.sin(2 * l)
      return [lon, l / RAD]
    },
  }
}

const signed = (ring) => {
  let a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  return a / 2
}

/** Ajoute des points le long des grands segments, pour que les parallèles restent courbes sur le globe. */
function densify(ring, step) {
  const out = []
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]
    let d = q[0] - p[0]
    if (Math.abs(d) > 180) d -= Math.sign(d) * 360
    const n = Math.ceil(Math.hypot(d * Math.cos(p[1] * RAD), q[1] - p[1]) / step) || 1
    for (let k = 0; k < n; k++) out.push([p[0] + (d * k) / n, p[1] + ((q[1] - p[1]) * k) / n])
  })
  return out
}

/** Découpe les triangles trop grands : une corde trop longue passerait sous la surface courbe. */
function refine(points, tris, limit) {
  const middle = new Map()
  const mid = (a, b) => {
    const key = a < b ? a * 1e7 + b : b * 1e7 + a
    if (!middle.has(key)) middle.set(key, points.push([(points[a][0] + points[b][0]) / 2, (points[a][1] + points[b][1]) / 2]) - 1)
    return middle.get(key)
  }
  const size = (a, b) => Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1])
  const out = []
  const todo = [...tris]
  while (todo.length) {
    const t = todo.splice(-3)
    const e = [size(t[0], t[1]), size(t[1], t[2]), size(t[2], t[0])]
    const k = e.indexOf(Math.max(...e))
    if (e[k] <= limit) {
      out.push(...t)
      continue
    }
    const [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]]
    const n = mid(a, b)
    todo.push(a, n, c, n, b, c)
  }
  return out
}

/** `polygons` : coordonnées GeoJSON d'un MultiPolygon. */
export function countryMesh(polygons, keep) {
  const open = polygons.map((rings) => rings.map((r) => r.slice(0, -1)))
  const start = open.reduce((best, p) => (p[0].length > best[0].length ? p : best))
  const pass = (lon, lat) => {
    const flat = equalArea(lon, lat)
    const parts = open.map((rings) => ({ rings, area: Math.abs(signed(rings[0].map(flat.to))), near: Math.min(...rings[0].map((q) => Math.hypot(...flat.to(q)))) }))
    return { flat, parts, main: parts.reduce((a, b) => (b.area > a.area ? b : a)) }
  }
  const centre = ({ flat, main }) => {
    const ring = main.rings[0].map(flat.to)
    const a = signed(ring)
    let [x, y] = [0, 0]
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]
      const c = p[0] * q[1] - q[0] * p[1]
      x += (p[0] + q[0]) * c
      y += (p[1] + q[1]) * c
    })
    return flat.from([x / (6 * a), y / (6 * a)])
  }
  const [lon, lat] = centre(pass(...centre(pass(...start[0][0]))))
  const { flat, parts } = pass(lon, lat)
  const kept = parts.filter((p) => p.near < keep)
  const radius = Math.max(...kept.flatMap((p) => p.rings[0].map((q) => Math.hypot(...flat.to(q)))))
  const step = Math.max(30000, radius / 26)
  // La plaque flotte assez haut pour passer au-dessus des montagnes et de la différence de courbure entre latitudes.
  const top = 14000 + radius * 0.012 + radius * radius * 1.2e-9
  const shapes = kept.map((p) => p.rings.map((r) => densify(r, step / 111000)))
  const enu = enuProjector(lon, lat, 0)
  // Profondeur dont chaque point s'enfonce une fois replié : plus grande au bord. Le pays émerge donc de son centre
  // et gagne ses frontières, au lieu d'apparaître d'un coup.
  const depth = (q) => top / (1 - 0.9 * Math.min(1, Math.hypot(...q) / radius))
  const all = shapes.flatMap((s) => s[0].map((q) => flat.from(flat.to(q))))
  const box = [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))]
  const build = (uvAt) => {
    const m = new MeshBuilder()
    for (const rings of shapes) {
      const points = rings.flatMap((r) => r.map(flat.to))
      const holes = []
      rings.slice(0, -1).reduce((n, r) => (holes.push(n + r.length), n + r.length), 0)
      const tris = refine(points, earcut(points.flat(), holes), step * 1.5)
      const first = m.position.length / 3
      for (const q of points) {
        const g = flat.from(q)
        const p = enu(...g, top)
        const up = enu(...g, top + 1)
        m.vertex(p, [up[0] - p[0], up[1] - p[1], up[2] - p[2]], uvAt(...g), [0, depth(q), TOP, 0], [1, 1, 1])
      }
      for (const t of tris) m.index.push(first + t)
      const turn = Math.sign(signed(rings[0].map(flat.to)))
      for (const ring of rings) {
        const line = ring.map((q) => flat.from(flat.to(q)))
        const sink = ring.map((q) => depth(flat.to(q)))
        line.forEach((g, i) => {
          const next = (i + 1) % line.length
          const h = line[next]
          const c = [enu(...g, top), enu(...g, 0), enu(...h, top), enu(...h, 0)]
          const [dx, dy] = [c[2][0] - c[0][0], c[2][1] - c[0][1]]
          const l = Math.hypot(dx, dy) || 1
          const f = m.position.length / 3
          c.forEach((p, j) => {
            const d = sink[j < 2 ? i : next]
            m.vertex(p, [(turn * dy) / l, (-turn * dx) / l, 0], [0, 0], [0, j % 2 ? 0 : d, CUT, d], [0.93, 0.74, 0.34])
          })
          m.index.push(f, f + 1, f + 3, f, f + 3, f + 2)
        })
      }
    }
    return m
  }
  return {
    lon, lat, radius, top, box, build,
    area: kept.reduce((s, p) => s + p.rings.reduce((a, r, i) => a + (i ? -1 : 1) * Math.abs(signed(r.map(flat.to))), 0), 0),
    outline: shapes.map((s) => Float64Array.from(s[0].flatMap((q) => enu(...flat.from(flat.to(q)), top * 1.02)))),
    flat: shapes.map((s) => Float32Array.from(s[0].flatMap(flat.to))),
  }
}

let atlas

async function country({ id, keep, light }) {
  atlas ??= Promise.all([import('topojson-client'), import('world-atlas/countries-50m.json')])
    .then(([{ feature }, world]) => (code) => {
      const shape = world.default.objects.countries.geometries.find((g) => g.id === code)
      return feature(world.default, shape).geometry
    })
  atlas.catch(() => (atlas = undefined))
  const { type, coordinates } = (await atlas)(id)
  const { build, box, ...rest } = countryMesh(type === 'Polygon' ? [coordinates] : coordinates, keep)
  // Vu de l'espace, le globe est éclairci par l'atmosphère : la plaque l'est aussi, pour rester comparable.
  const photo = await aerial(box[0], Math.max(-85, box[1]), box[2], Math.min(85, box[3]), light ? 1024 : 2560, { light: 1.5 })
  return { ...rest, glb: toGlb(build(photo.uv), await jpeg(photo.canvas)) }
}

export const buildPiece = (args) => ({ relief, landmark, country })[args.type](args)
