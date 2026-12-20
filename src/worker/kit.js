// Boîte à outils de modélisation : y pointe vers `bearing` (degrés depuis le nord), x vers sa droite, z vers le haut.
import earcut from 'earcut'

const { PI, cos, sin, hypot, max } = Math

export class Kit {
  tint = [0.8, 0.78, 0.72]
  kind = 3

  constructor(m, cx, cy, ground, bearing) {
    this.m = m
    this.o = [cx, cy, ground]
    this.s = sin((bearing * PI) / 180)
    this.c = cos((bearing * PI) / 180)
  }

  paint(r, g, b) {
    this.tint = [r, g, b]
    return this
  }

  v(p, n) {
    const { o, s, c } = this
    const l = hypot(...n) || 1
    return this.m.vertex(
      [o[0] + p[0] * c + p[1] * s, o[1] - p[0] * s + p[1] * c, o[2] + p[2]],
      [(n[0] * c + n[1] * s) / l, (-n[0] * s + n[1] * c) / l, n[2] / l],
      [9, 9], [p[0] / 3 + p[1] / 3, max(0.1, p[2]), this.kind, 0.5], this.tint)
  }

  /** Facette à quatre côtés ; la normale est orientée vers `out`. */
  quad(a, b, c, d, out) {
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const w = [d[0] - b[0], d[1] - b[1], d[2] - b[2]]
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) n = n.map((k) => -k)
    const f = this.v(a, n)
    this.v(b, n)
    this.v(c, n)
    this.v(d, n)
    this.m.index.push(f, f + 1, f + 2, f, f + 2, f + 3)
    return this
  }

  box(x0, x1, y0, y1, z0, z1) {
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0])
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0])
    this.quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [-1, 0, 0])
    this.quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0])
    return this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1])
  }

  /** Poutre carrée entre deux points. */
  beam(a, b, w) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const l = hypot(...d) || 1
    const ref = Math.abs(d[2]) / l > 0.9 ? [1, 0, 0] : [0, 0, 1]
    let u = [d[1] * ref[2] - d[2] * ref[1], d[2] * ref[0] - d[0] * ref[2], d[0] * ref[1] - d[1] * ref[0]]
    const lu = hypot(...u)
    u = u.map((k) => (k / lu) * w * 0.5)
    const t = [(d[1] * u[2] - d[2] * u[1]) / l, (d[2] * u[0] - d[0] * u[2]) / l, (d[0] * u[1] - d[1] * u[0]) / l]
    const off = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => [0, 1, 2].map((k) => u[k] * i + t[k] * j))
    const at = (e, o) => [e[0] + o[0], e[1] + o[1], e[2] + o[2]]
    for (let i = 0; i < 4; i++) {
      const [p, q] = [off[i], off[(i + 1) % 4]]
      this.quad(at(a, p), at(a, q), at(b, q), at(b, p), [p[0] + q[0], p[1] + q[1], p[2] + q[2]])
    }
    return this
  }

  path(points, w) {
    for (let i = 0; i + 1 < points.length; i++) this.beam(points[i], points[i + 1], w)
    return this
  }

  /** Solide de révolution. `profile` : [hauteur, rayon] de bas en haut. `sx` et `sy` étirent en ellipse. */
  lathe(x, y, profile, sides = 16, { turn = 0, sx = 1, sy = 1, from = 0, to = 2 * PI } = {}) {
    const angle = (i) => from + ((to - from) * i) / sides + turn
    const ring = ([z, r], i) => [x + cos(angle(i)) * r * sx, y + sin(angle(i)) * r * sy, z]
    for (let k = 0; k + 1 < profile.length; k++) {
      const [p, q] = [profile[k], profile[k + 1]]
      const dz = q[0] - p[0]
      const dr = p[1] - q[1]
      const normal = (j) => [cos(angle(j)) * dz, sin(angle(j)) * dz, dr]
      for (let i = 0; i < sides; i++) {
        const ns = sides > 8 ? [normal(i), normal(i + 1), normal(i + 1), normal(i)] : Array(4).fill(normal(i + 0.5))
        const f = this.v(ring(p, i), ns[0])
        this.v(ring(p, i + 1), ns[1])
        this.v(ring(q, i + 1), ns[2])
        this.v(ring(q, i), ns[3])
        this.m.index.push(f, f + 1, f + 2, f, f + 2, f + 3)
      }
    }
    return this
  }

  /** Toit à deux pans, faîtage le long de y. */
  gable(x0, x1, y0, y1, z, top) {
    const x = (x0 + x1) / 2
    this.quad([x0, y0, z], [x0, y1, z], [x, y1, top], [x, y0, top], [-1, 0, 1])
    this.quad([x1, y0, z], [x1, y1, z], [x, y1, top], [x, y0, top], [1, 0, 1])
    this.quad([x0, y0, z], [x1, y0, z], [x, y0, top], [x, y0, top], [0, -1, 0])
    return this.quad([x0, y1, z], [x1, y1, z], [x, y1, top], [x, y1, top], [0, 1, 0])
  }

  gableX(x0, x1, y0, y1, z, top) {
    const y = (y0 + y1) / 2
    this.quad([x0, y0, z], [x1, y0, z], [x1, y, top], [x0, y, top], [0, -1, 1])
    this.quad([x0, y1, z], [x1, y1, z], [x1, y, top], [x0, y, top], [0, 1, 1])
    this.quad([x0, y0, z], [x0, y1, z], [x0, y, top], [x0, y, top], [-1, 0, 0])
    return this.quad([x1, y0, z], [x1, y1, z], [x1, y, top], [x1, y, top], [1, 0, 0])
  }

  /** Mur percé de baies en plein cintre ou en ogive. `bays` : [centre, largeur, bas, haut]. `along` : 'x' ou 'y'. */
  arcade(along, u0, u1, z0, z1, d0, d1, bays, pointed = false) {
    const P = along === 'x' ? (u, d, z) => [u, d, z] : (u, d, z) => [d, u, z]
    const outline = [[u0, z0], [u1, z0], [u1, z1], [u0, z1]]
    const holes = bays.map(([c, w, low, high]) => {
      const r = w / 2
      const rise = pointed ? r * 1.6 : r
      const pts = [[c - r, max(low, z0 + 0.01)], [c + r, max(low, z0 + 0.01)]]
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * PI
        pts.push([c + cos(a) * r, high - rise + (pointed ? 1 - Math.abs(cos(a)) ** 1.6 : sin(a)) * rise])
      }
      return pts
    })
    const flat = []
    const starts = []
    for (const r of [outline, ...holes]) {
      if (flat.length) starts.push(flat.length / 2)
      r.forEach((p) => flat.push(...p))
    }
    const tris = earcut(flat, starts)
    for (const [d, s] of [[d0, -1], [d1, 1]]) {
      const n = along === 'x' ? [0, s, 0] : [s, 0, 0]
      const f = this.m.position.length / 3
      for (let i = 0; i < flat.length; i += 2) this.v(P(flat[i], d, flat[i + 1]), n)
      for (const t of tris) this.m.index.push(f + t)
    }
    const rim = (ring, sign) => {
      const c = ring.reduce((s, k) => [s[0] + k[0] / ring.length, s[1] + k[1] / ring.length], [0, 0])
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length]
        const out = P(((p[0] + q[0]) / 2 - c[0]) * sign, 0, ((p[1] + q[1]) / 2 - c[1]) * sign)
        this.quad(P(p[0], d0, p[1]), P(q[0], d0, q[1]), P(q[0], d1, q[1]), P(p[0], d1, p[1]), out)
      })
    }
    rim(outline, 1)
    holes.forEach((h) => rim(h, -1))
    return this
  }

  /** Colonnes régulières autour d'un cercle. */
  columns(x, y, r, n, z0, z1, w) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * PI
      this.lathe(x + cos(a) * r, y + sin(a) * r, [[z0, w], [z1, w * 0.85]], 6)
    }
    return this
  }
}

/** Interpolation linéaire dans une table [z, valeur]. */
export const curve = (table) => (z) => {
  let i = 0
  while (i + 2 < table.length && z > table[i + 1][0]) i++
  const [[z0, v0], [z1, v1]] = [table[i], table[i + 1]]
  return v0 + ((v1 - v0) * (z - z0)) / (z1 - z0)
}

/** Pylône en treillis à quatre pieds : membrures, croisillons et traverses sur chaque face. */
export function lattice(k, half, leg, levels, w, colour) {
  for (let i = 0; i + 1 < levels.length; i++) {
    const [z0, z1] = [levels[i], levels[i + 1]]
    colour?.(z0)
    const joined = leg(z0) >= half(z0) * 0.98
    for (const [sx, sy] of joined ? [[1, 1]] : [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      const ring = (z) => {
        const H = half(z)
        const I = joined ? -H : H - leg(z)
        return [[H, H], [I, H], [I, I], [H, I]].map(([x, y]) => [x * sx, y * sy, z])
      }
      const [a, b] = [ring(z0), ring(z1)]
      const t = w(z0)
      for (let c = 0; c < 4; c++) {
        const d = (c + 1) % 4
        k.beam(a[c], b[c], t).beam(a[c], b[d], t * 0.45).beam(a[d], b[c], t * 0.45).beam(b[c], b[d], t * 0.6)
      }
    }
  }
}
