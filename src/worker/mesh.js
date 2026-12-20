// Géométrie d'un quartier : murs, toits en pente, arbres. Fonctions pures, testées sans navigateur.
import earcut from 'earcut'

export const hash = (x, y) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}

export class MeshBuilder {
  position = []
  normal = []
  uv = []
  facade = []
  tint = []
  index = []

  vertex(p, n, uv, facade, tint) {
    this.position.push(p[0], p[1], p[2])
    this.normal.push(n[0], n[1], n[2])
    this.uv.push(uv[0], uv[1])
    this.facade.push(facade[0], facade[1], facade[2], facade[3])
    this.tint.push(tint[0], tint[1], tint[2])
    return this.position.length / 3 - 1
  }
}

export function ringArea(ring) {
  let a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  }
  return a / 2
}

/** Retire les sommets alignés, qui empêcheraient de reconnaître un simple rectangle. */
export function simplify(ring, tolerance = 0.35) {
  let out = ring
  for (let again = true; again && out.length > 3; ) {
    again = false
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length]
      const b = out[i]
      const c = out[(i + 1) % out.length]
      const len = Math.hypot(c[0] - a[0], c[1] - a[1])
      const off = Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / (len || 1)
      if (off < tolerance) {
        out = out.filter((_, k) => k !== i)
        again = true
        break
      }
    }
  }
  return out
}

export function isConvex(ring) {
  let sign = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const c = ring[(i + 2) % ring.length]
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const vx = c[0] - b[0]
    const vy = c[1] - b[1]
    const cross = (ux * vy - uy * vx) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1)
    if (Math.abs(cross) < 0.08) continue
    if (sign && Math.sign(cross) !== sign) return false
    sign = Math.sign(cross)
  }
  return true
}

/** Axe principal d'une emprise : direction du plus long côté, largeur et longueur du rectangle englobant. */
export function mainAxis(ring) {
  let best = 0
  let dir = [1, 0]
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (l > best) {
      best = l
      dir = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
    }
  }
  const box = ([dx, dy]) => {
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
    for (const [x, y] of ring) {
      const u = x * dx + y * dy
      const v = -x * dy + y * dx
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v)
    }
    return { u0, u1, v0, v1 }
  }
  let b = box(dir)
  if (b.v1 - b.v0 > b.u1 - b.u0) {
    dir = [-dir[1], dir[0]]
    b = box(dir)
  }
  const mid = (b.v0 + b.v1) / 2
  const point = (u) => [u * dir[0] - mid * dir[1], u * dir[1] + mid * dir[0]]
  return { length: b.u1 - b.u0, width: b.v1 - b.v0, u0: b.u0, u1: b.u1, dir, point }
}

const unit = (v) => {
  const l = Math.hypot(...v) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

/** Rétrécit une emprise de `d` mètres ; renvoie null si la forme ne s'y prête pas. */
export function inset(ring, d) {
  const n = ring.length
  const out = ring.map((p, i) => {
    const a = ring[(i + n - 1) % n]
    const b = ring[(i + 1) % n]
    const u = unit([p[0] - a[0], p[1] - a[1], 0])
    const v = unit([b[0] - p[0], b[1] - p[1], 0])
    // Normales intérieures d'un contour parcouru dans le sens direct.
    const bx = -u[1] - v[1]
    const by = u[0] + v[0]
    const k = 1 + u[0] * v[0] + u[1] * v[1]
    return k < 0.25 ? null : [p[0] + (bx * d) / k, p[1] + (by * d) / k]
  })
  if (out.some((p) => !p)) return null
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const dot = (ring[j][0] - ring[i][0]) * (out[j][0] - out[i][0]) + (ring[j][1] - ring[i][1]) * (out[j][1] - out[i][1])
    if (dot <= 0) return null
  }
  return ringArea(out) > ringArea(ring) * 0.35 ? out : null
}

function inside(ring, x, y) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/** Petit volume posé sur un toit : cheminée, édicule d'ascenseur, climatisation. */
function block(m, x, y, z, w, d, h, dir, tint, seed) {
  const at = (sx, sy) => [x + sx * w * dir[0] - sy * d * dir[1], y + sx * w * dir[1] + sy * d * dir[0]]
  const c = [at(-0.5, -0.5), at(0.5, -0.5), at(0.5, 0.5), at(-0.5, 0.5)]
  const put = (p, zz, n) => m.vertex([p[0], p[1], zz], n, [0, 0], [0, 20, 3, seed], tint)
  for (let i = 0; i < 4; i++) {
    const [a, b] = [c[i], c[(i + 1) % 4]]
    const n = unit([b[1] - a[1], a[0] - b[0], 0])
    const f = put(a, z, n)
    put(b, z, n)
    put(b, z + h, n)
    put(a, z + h, n)
    m.index.push(f, f + 1, f + 2, f, f + 2, f + 3)
  }
  const f = c.map((p) => put(p, z + h, [0, 0, 1]))[0]
  m.index.push(f, f + 1, f + 2, f, f + 2, f + 3)
}

const SLATE = [[0.36, 0.39, 0.44], [0.42, 0.43, 0.45], [0.33, 0.36, 0.42]]
const BRICK = [0.55, 0.36, 0.28]

/**
 * Ajoute un bâtiment. `rings` est en mètres locaux, `uvAt(x, y)` donne la coordonnée dans la photo aérienne,
 * `ground` l'altitude locale du sol le plus bas, `top` la hauteur du faîte au-dessus du sol.
 * `old` donne une façade de centre ancien.
 * `roof` vaut 'pitched', 'mansard' ou 'flat' ; `hall` signale un hangar ; `rich` ajoute les détails de toiture.
 */
export function addBuilding(m, { rings, uvAt, ground, base, top, tint, roof = 'flat', seed, hall = false, old = false, rich = false }) {
  const outer = ringArea(rings[0]) < 0 ? [...rings[0]].reverse() : rings[0]
  const holes = rings.slice(1).map((r) => (ringArea(r) > 0 ? [...r].reverse() : r))
  const plain = simplify(outer)
  const axis = mainAxis(plain)
  const area = ringArea(outer)
  const slope = roof === 'pitched' && !holes.length && plain.length >= 4 && plain.length <= 8 && axis.width < 22 && isConvex(plain)
  const steep = 0.2 + seed * 0.14
  const rise = slope ? Math.min(axis.width * steep, (top - base) * 0.42, 5) : 0
  const foot = base > 0 ? ground + base : ground - 6
  const bay = 2.5 + hash(seed, 21) * 1.5

  const wall = (ring, low, high, crown = true) => {
    let run = 0
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (len < 0.05) continue
      const n = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len, 0]
      const cols = Math.max(1, Math.round(len / bay))
      const kind = hall ? 5 : old ? 7 : 1
      const up = ground + high - low
      const t = crown ? up : 99
      // Pour un mur, uv = (distance au sommet, distance à l'angle) : sert aux corniches et aux chaînages.
      const i0 = m.vertex([a[0], a[1], low], n, [t, 0], [run, low - ground, kind, seed], tint)
      m.vertex([b[0], b[1], low], n, [t, len], [run + cols, low - ground, kind, seed], tint)
      m.vertex([b[0], b[1], ground + high], n, [crown ? 0 : 99, len], [run + cols, high, kind, seed], tint)
      m.vertex([a[0], a[1], ground + high], n, [crown ? 0 : 99, 0], [run, high, kind, seed], tint)
      m.index.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3)
      run += cols
    }
  }

  const lid = (ring, inner, z) => {
    const flat = []
    const starts = []
    for (const r of [ring, ...inner]) {
      if (flat.length) starts.push(flat.length / 2)
      for (const p of r) flat.push(p[0], p[1])
    }
    const first = m.position.length / 3
    for (let i = 0; i < flat.length; i += 2) {
      m.vertex([flat[i], flat[i + 1], ground + z], [0, 0, 1], uvAt(flat[i], flat[i + 1]), [0, z, 0, seed], tint)
    }
    for (const t of earcut(flat, starts)) m.index.push(first + t)
  }

  if (slope) {
    const eave = top - rise
    wall(plain, foot, eave)
    const gable = hash(seed, 33) > 0.45 && plain.length === 4
    const inwards = gable ? 0.02 : Math.min(axis.width * (0.3 + seed * 0.25), axis.length * 0.45)
    const ridge = (p) => {
      const u = Math.min(axis.u1 - inwards, Math.max(axis.u0 + inwards, p[0] * axis.dir[0] + p[1] * axis.dir[1]))
      return axis.point(u)
    }
    for (let i = 0; i < plain.length; i++) {
      const a = plain[i]
      const b = plain[(i + 1) % plain.length]
      const ra = ridge(a)
      const rb = ridge(b)
      const run = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const out = [(b[1] - a[1]) / run, -(b[0] - a[0]) / run]
      const mx = (ra[0] + rb[0] - a[0] - b[0]) / 2
      const my = (ra[1] + rb[1] - a[1] - b[1]) / 2
      const depth = Math.abs(mx * out[0] + my * out[1])
      // Un pignon presque vertical prend la couleur du mur, pas celle du toit.
      const end = depth < rise * 0.35
      const n = unit([out[0] * rise, out[1] * rise, Math.max(0.02, depth)])
      const first = m.position.length / 3
      for (const c of [[...a, eave], [...b, eave], [...rb, top], [...ra, top]]) {
        m.vertex([c[0], c[1], ground + c[2]], n, end ? [9, 9] : uvAt(c[0], c[1]), [0.02, end ? 0.2 : c[2], end ? 3 : 0, seed], tint)
      }
      m.index.push(first, first + 1, first + 2)
      if (Math.hypot(ra[0] - rb[0], ra[1] - rb[1]) > 0.05) m.index.push(first, first + 2, first + 3)
    }
    if (rich && axis.length > 7) {
      const stacks = 1 + Math.floor(hash(seed, 5) * 2.4)
      for (let i = 0; i < stacks; i++) {
        const u = axis.u0 + inwards + (axis.u1 - axis.u0 - 2 * inwards) * (0.15 + 0.7 * hash(seed, i + 40))
        const p = axis.point(u)
        block(m, p[0], p[1], ground + top - 1, 0.7, 1.3, 2.1, axis.dir, seed > 0.5 ? BRICK : tint, seed)
      }
    }
    return
  }

  // Combles à la parisienne : un brisis d'ardoise ou de zinc entre la corniche et la terrasse.
  const brisis = roof === 'mansard' && !holes.length ? inset(plain, 1.5 + seed * 0.8) : null
  if (brisis) {
    const h = 2.6 + seed * 0.8
    const eave = top - h
    const slate = SLATE[Math.floor(seed * 91) % SLATE.length]
    wall(plain, foot, eave)
    for (let i = 0; i < plain.length; i++) {
      const j = (i + 1) % plain.length
      const [a, b, c, d] = [plain[i], plain[j], brisis[j], brisis[i]]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const n = unit([(b[1] - a[1]) / len, -(b[0] - a[0]) / len, 0.5])
      const cols = Math.max(1, Math.round(len / bay))
      const first = m.position.length / 3
      for (const [p, z, u] of [[a, eave, 0], [b, eave, cols], [c, top, cols], [d, top, 0]]) {
        m.vertex([p[0], p[1], ground + z], n, [0, 0], [u, z - eave, 6, seed], slate)
      }
      m.index.push(first, first + 1, first + 2, first, first + 2, first + 3)
    }
    lid(brisis, [], top)
    if (rich) {
      for (let i = 0; i < Math.min(4, plain.length); i++) {
        if (hash(seed, i + 70) > 0.6) continue
        const [p, q] = [brisis[i], brisis[(i + 1) % brisis.length]]
        block(m, p[0] * 0.5 + q[0] * 0.5, p[1] * 0.5 + q[1] * 0.5, ground + top - 0.5, 0.9, 2.4, 2, axis.dir, BRICK, seed)
      }
    }
    return
  }

  // Les tours perdent un peu de largeur en montant.
  const crown = top - base > 60 && area > 400 && !holes.length && hash(seed, 9) > 0.35 ? inset(plain, 2 + seed * 3) : null
  if (crown) {
    const step = base + (top - base) * (0.78 + seed * 0.16)
    wall(plain, foot, step)
    lid(plain, [], step)
    wall(crown, ground + step, top)
    lid(crown, [], top)
  } else {
    const rim = rich && !hall ? 0.7 : 0
    wall(outer, foot, top + rim)
    holes.forEach((h) => wall(h, foot, top + rim))
    lid(outer, holes, top)
  }
  if (!rich || area < 160) return
  if (old) {
    for (let i = 0; i < Math.min(4, plain.length); i++) {
      if (hash(seed, i + 70) > 0.55) continue
      const [p, q] = [plain[i], plain[(i + 1) % plain.length]]
      const t = 0.3 + 0.4 * hash(seed, i)
      block(m, p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, ground + top - 0.3, 0.8, 1.8, 2, axis.dir, seed > 0.4 ? BRICK : tint, seed)
    }
    return
  }
  const deck = crown ?? outer
  const [gx, gy] = deck.reduce((s, p) => [s[0] + p[0] / deck.length, s[1] + p[1] / deck.length], [0, 0])
  const units = Math.min(7, 1 + Math.floor(area / 260))
  for (let i = 0; i < units; i++) {
    const p = deck[Math.floor(hash(seed, i + 50) * deck.length)]
    const t = 0.15 + hash(i, seed * 9) * 0.5
    const [x, y] = [gx + (p[0] - gx) * t, gy + (p[1] - gy) * t]
    if (!inside(deck, x, y) || holes.some((h) => inside(h, x, y))) continue
    const s = 1.4 + hash(seed * 3, i) * (area > 900 ? 4 : 2)
    const g = 0.55 + hash(i, seed * 5) * 0.3
    block(m, x, y, ground + top, s * 1.5, s, 1 + hash(seed, i * 3) * 2.2, axis.dir, [g, g, g * 0.98], seed)
  }
}

/** Sérialise le maillage et sa photo dans un fichier glTF binaire prêt à afficher. */
export function toGlb(m, image) {
  const count = m.position.length / 3
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < m.position.length; i++) {
    const k = i % 3
    if (m.position[i] < min[k]) min[k] = m.position[i]
    if (m.position[i] > max[k]) max[k] = m.position[i]
  }
  const parts = [
    new Float32Array(m.position), new Float32Array(m.normal), new Float32Array(m.uv),
    new Float32Array(m.facade), new Float32Array(m.tint), new Uint32Array(m.index), image,
  ]
  let offset = 0
  const bufferViews = parts.map((p, i) => {
    const view = { buffer: 0, byteOffset: offset, byteLength: p.byteLength }
    if (i < 5) view.target = 34962
    if (i === 5) view.target = 34963
    offset = (offset + p.byteLength + 3) & ~3
    return view
  })
  const acc = (bufferView, type, extra) => ({ bufferView, componentType: 5126, count, type, ...extra })
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, _FACADE: 3, _TINT: 4 },
        indices: 5,
        material: 0,
      }],
    }],
    materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } }],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [{ bufferView: 6, mimeType: 'image/jpeg' }],
    accessors: [
      acc(0, 'VEC3', { min, max }), acc(1, 'VEC3'), acc(2, 'VEC2'), acc(3, 'VEC4'), acc(4, 'VEC3'),
      { bufferView: 5, componentType: 5125, count: m.index.length, type: 'SCALAR' },
    ],
    bufferViews,
    buffers: [{ byteLength: offset }],
  }
  let text = JSON.stringify(json)
  while (text.length % 4) text += ' '
  const head = new TextEncoder().encode(text)
  const out = new Uint8Array(12 + 8 + head.length + 8 + offset)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, 0x46546c67, true)
  dv.setUint32(4, 2, true)
  dv.setUint32(8, out.length, true)
  dv.setUint32(12, head.length, true)
  dv.setUint32(16, 0x4e4f534a, true)
  out.set(head, 20)
  dv.setUint32(20 + head.length, offset, true)
  dv.setUint32(24 + head.length, 0x004e4942, true)
  const body = 28 + head.length
  parts.forEach((p, i) => out.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), body + bufferViews[i].byteOffset))
  return out
}
