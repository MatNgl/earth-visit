// Monuments modélisés à la main, aux dimensions réelles (en mètres).
// Chacun remplace la simple boîte fournie par les bases de données.
import { Kit, curve, lattice } from './kit.js'

const { PI, cos, sin, min, max, abs } = Math
const span = (a, b) => [min(a, b), max(a, b)]
const CORNERS = [[1, 1], [-1, 1], [-1, -1], [1, -1]]

function eiffel(k) {
  k.paint(0.37, 0.3, 0.24)
  const half = curve([[0, 62.4], [28, 47.5], [57, 35], [85, 26], [115, 18.8], [150, 13], [190, 9], [230, 6.6], [276, 4.6]])
  const leg = curve([[0, 25], [57, 15.5], [115, 11], [175, 10.5], [276, 10]])
  const levels = [4, 13, 22, 31, 40, 49, 57, 64, 73, 82, 91, 100, 108, 115]
  for (let z = 124; z < 276; z += 9) levels.push(z)
  lattice(k, half, leg, [...levels, 276], curve([[0, 2.4], [57, 1.9], [115, 1.5], [276, 0.8]]))
  k.paint(0.66, 0.62, 0.54)
  for (const [x, y] of CORNERS) k.box(...span(x * 36, x * 64), ...span(y * 36, y * 64), -3, 4)
  k.paint(0.43, 0.34, 0.25)
  for (let side = 0; side < 4; side++) {
    const at = (u, z, d) => [[u, d, z], [d, u, z], [u, -d, z], [-d, u, z]][side]
    // Le grand arc décoratif entre deux pieds.
    let prev
    for (let i = 0; i <= 20; i++) {
      const a = (i / 20) * PI
      const z = 9 + sin(a) * 40
      const d = half(z) - 1
      const p = [at(cos(a) * 37.5, z, d), at(cos(a) * 41, z + 3.4 * sin(a), d)]
      if (prev) k.beam(prev[0], p[0], 1.3).beam(prev[1], p[1], 1).beam(prev[0], p[1], 0.6)
      prev = p
    }
    for (let i = -8; i <= 8; i++) k.beam(at(i * 4.2, 52, 35.6), at(i * 4.2, 57, 36.4), 0.7)
  }
  const deck = (h, hole, z0, z1) => k
    .box(-h, h, hole, h, z0, z1).box(-h, h, -h, -hole, z0, z1)
    .box(hole, h, -hole, hole, z0, z1).box(-h, -hole, -hole, hole, z0, z1)
  deck(36.5, 14, 57, 59.5)
  deck(37.6, 35.6, 59.5, 61)
  k.paint(0.52, 0.42, 0.32)
  for (const s of [-1, 1]) k.box(...span(s * 17, s * 32), -11, 11, 59.5, 64.5).box(-11, 11, ...span(s * 17, s * 32), 59.5, 64.5)
  k.paint(0.43, 0.34, 0.25)
  deck(20.6, 6, 115, 117.5)
  deck(21.4, 19.8, 117.5, 119)
  k.box(-11, 11, -11, 11, 117.5, 121.5)
  k.box(-8.2, 8.2, -8.2, 8.2, 274, 277).box(-6.6, 6.6, -6.6, 6.6, 277, 283).box(-7.4, 7.4, -7.4, 7.4, 283, 284)
  k.lathe(0, 0, [[284, 4.6], [289, 4.2], [293, 2.6], [296, 1.4], [301, 1.1], [315, 0.8], [330, 0.25]], 8)
}

function tokyoTower(k) {
  const half = curve([[0, 44], [40, 27], [80, 17.5], [145, 9], [223, 5], [250, 3.6]])
  const leg = curve([[0, 12], [80, 9], [110, 13], [250, 8]])
  const stripe = (z) => (Math.floor(z / 36) % 2 ? k.paint(0.9, 0.88, 0.85) : k.paint(0.85, 0.27, 0.12))
  lattice(k, half, leg, Array.from({ length: 29 }, (_, i) => i * 8.9), curve([[0, 2], [250, 0.9]]), stripe)
  k.paint(0.92, 0.92, 0.92).box(-13, 13, -13, 13, 145, 156).box(-7, 7, -7, 7, 223, 229)
  k.paint(0.25, 0.3, 0.36).box(-13.3, 13.3, -13.3, 13.3, 148, 151.5)
  k.paint(0.8, 0.8, 0.78).box(-30, 30, -24, 24, -2, 16)
  k.paint(0.9, 0.88, 0.85).lathe(0, 0, [[250, 1.8], [290, 1.3], [310, 0.8], [333, 0.3]], 8)
}

function arcDeTriomphe(k) {
  k.paint(0.83, 0.78, 0.68)
  for (const s of [-1, 1]) {
    k.arcade('x', -22.4, 22.4, 0, 30.5, ...span(s * 4.3, s * 11.1), [[0, 14.6, 0, 29.2]])
    k.arcade('y', -11.1, 11.1, 0, 30.5, ...span(s * 7.3, s * 22.4), [[0, 8.4, 0, 18.7]])
    for (const t of [-1, 1]) k.box(...span(s * 10, s * 20), ...span(t * 11, t * 13), 3, 15)
  }
  k.box(-22.4, 22.4, -11.1, 11.1, 30.5, 36).box(-23.4, 23.4, -12.1, 12.1, 36, 37.6)
  k.box(-22, 22, -10.8, 10.8, 37.6, 46).box(-23, 23, -11.7, 11.7, 46, 47.3).box(-21.4, 21.4, -10.2, 10.2, 47.3, 49.5)
  k.paint(0.68, 0.63, 0.54)
  for (let i = -5; i <= 5; i++) k.box(i * 3.8 - 1.2, i * 3.8 + 1.2, -11.1, 11.1, 39.5, 44)
}

function notreDame(k) {
  const stone = () => k.paint(0.82, 0.77, 0.67)
  const pale = () => k.paint(0.87, 0.83, 0.74)
  const glass = () => k.paint(0.17, 0.19, 0.24)
  const pinnacle = (x, y, z, h, r = 0.9) => k.lathe(x, y, [[z, r], [z + h * 0.35, r], [z + h * 0.36, r * 1.3], [z + h, 0.05]], 4, { turn: PI / 4 })
  // Rose : vitrail sombre, remplages rayonnants et double cercle de pierre. `out` : +1 ou -1.
  const rose = (along, u, d, z, r, out) => {
    const at = (a, q, e) => (along === 'x' ? [u + cos(a) * q, d + out * e, z + sin(a) * q] : [d + out * e, u + cos(a) * q, z + sin(a) * q])
    const n = along === 'x' ? [0, out, 0] : [out, 0, 0]
    for (let i = 0; i < 24; i++) {
      const [p, q] = [(i / 24) * 2 * PI, ((i + 1) / 24) * 2 * PI]
      glass().quad(at(0, 0, 0.15), at(p, r, 0.15), at(q, r, 0.15), at(0, 0, 0.15), n)
      pale().beam(at(p, r, 0.3), at(q, r, 0.3), 0.9).beam(at(p, r * 0.52, 0.3), at(q, r * 0.52, 0.3), 0.45)
      if (i % 2 === 0) k.beam(at(p, r * 0.12, 0.3), at(p, r, 0.3), 0.32)
    }
  }
  for (const s of [-1, 1]) {
    const [a, b] = span(s * 7, s * 20.5)
    const mid = (a + b) / 2
    stone().box(a, b, -64, -50.5, 0, 44)
    const bays = (c, w) => [[c - w, 3.6, 46, 64], [c + w, 3.6, 46, 64]]
    for (const d of [-64, -51.7]) k.arcade('x', a, b, 44, 67, d, d + 1.2, bays(mid, 3.1), true)
    for (const d of [a, b - 1.2]) k.arcade('y', -64, -50.5, 44, 67, d, d + 1.2, bays(-57.2, 3.1), true)
    // Abat-son dans les baies, contreforts d'angle, balustrade.
    k.paint(0.3, 0.27, 0.25).box(a + 2, b - 2, -62, -52.5, 44, 63)
    pale()
    for (const x of [a, b]) for (const y of [-64, -50.5]) k.box(x - 0.9, x + 0.9, y - 0.9, y + 0.9, 0, 68)
    for (const z of [19.5, 30.5, 43.5, 66.5]) k.box(a - 0.7, b + 0.7, -64.7, -49.8, z, z + 1)
    for (let i = 0; i <= 8; i++) {
      const x = a + ((b - a) * i) / 8
      k.box(x - 0.2, x + 0.2, -64.6, -64.2, 67.5, 69).box(x - 0.2, x + 0.2, -50.3, -49.9, 67.5, 69)
    }
    k.box(a - 0.6, b + 0.6, -64.7, -64.2, 68.7, 69.1).box(a - 0.6, b + 0.6, -50.3, -49.8, 68.7, 69.1)
    // Bas-côtés, hautes fenêtres, arcs-boutants et pinacles.
    stone().box(...span(s * 6.6, s * 20.5), -50.5, 44, 0, 13).box(...span(s * 6.6, s * 14), -50.5, 44, 13, 20)
    for (let i = 0; i < 18; i++) {
      const y = -47.5 + i * 5.4
      if (y > -2 && y < 18) continue
      if (y > 43) break
      stone().box(...span(s * 20, s * 23.6), y - 0.8, y + 0.8, 0, 22)
      pale().beam([s * 21.8, y, 21], [s * 6.8, y, 30.5], 0.95).beam([s * 21.8, y, 16.5], [s * 13.8, y, 20.5], 0.7)
      pinnacle(s * 21.8, y, 22, 6.5)
      const w = y + 2.7
      glass().arcade('y', w - 1.5, w + 1.5, 21.5, 31.5, ...span(s * 6.6, s * 6.75), [])
      pale().beam([s * 6.8, w, 21.5], [s * 6.8, w, 31], 0.28)
      glass().arcade('y', w - 1.4, w + 1.4, 3, 11, ...span(s * 20.5, s * 20.65), [])
      pale().beam([s * 20.7, w, 3], [s * 20.7, w, 11], 0.28)
    }
    // Croisillon du transept : pignon, grande rose et portail.
    stone().box(...span(s * 6, s * 24), 1, 15, 0, 33)
    k.quad([s * 24, 1, 33], [s * 24, 15, 33], [s * 24, 8, 43.5], [s * 24, 8, 43.5], [s, 0, 0])
    rose('y', 8, s * 24, 23.5, 5.6, s)
    k.paint(0.3, 0.25, 0.22).arcade('y', 5, 11, 0, 10, ...span(s * 24, s * 24.3), [[8, 3.6, 0, 8]], true)
    for (const y of [1, 15]) pinnacle(s * 24, y, 33, 9, 1.2)
  }
  stone().box(-7, 7, -62, -52, 0, 45).box(-6.6, 6.6, -50.5, 44, 0, 33)
  k.lathe(0, 44, [[0, 20], [13, 20], [13.1, 13], [20, 13], [20.1, 6.6], [33, 6.6]], 14, { to: PI })
  for (let i = 1; i < 9; i++) {
    const a = (i / 9) * PI
    const at = (r, z) => [cos(a) * r, 44 + sin(a) * r, z]
    pale().beam(at(21.5, 0), at(21.5, 22), 1.3).beam(at(21.5, 21), at(6.8, 30.5), 0.95)
    pinnacle(cos(a) * 21.5, 44 + sin(a) * 21.5, 22, 6)
  }
  // Façade occidentale : trois portails, galerie des rois, rose, galerie à claire-voie.
  for (const x of [-13.7, 0, 13.7]) {
    pale().arcade('x', x - 5.4, x + 5.4, 0, 14, -65.4, -64, [[x, 7.2, 0, 11.5]], true)
    k.paint(0.4, 0.29, 0.2).arcade('x', x - 3.5, x + 3.5, 0, 8, -64.3, -64.05, [])
  }
  pale()
  for (let i = -13; i <= 13; i++) k.box(i * 1.5 - 0.32, i * 1.5 + 0.32, -65, -64, 15.5, 19)
  k.box(-21, 21, -65.2, -64, 14.5, 15.5).box(-21, 21, -65.2, -64, 19, 20.2)
  rose('x', 0, -64.1, 30, 6.4, -1)
  for (const s of [-1, 1]) {
    glass().arcade('x', ...span(s * 10, s * 17.5), 23, 34, -64.25, -64.1, [])
    pale().arcade('x', ...span(s * 9.3, s * 18.2), 22, 37, -64.7, -64.2, [[s * 11.9, 3.2, 23, 34], [s * 15.6, 3.2, 23, 34]], true)
  }
  for (let i = -14; i <= 14; i++) k.box(i * 1.45 - 0.16, i * 1.45 + 0.16, -64.8, -64.4, 37.5, 43)
  k.box(-21, 21, -65, -64, 37, 37.8)
  // Couverture de plomb, crête et flèche de Viollet-le-Duc.
  k.paint(0.42, 0.46, 0.5).gable(-7.2, 7.2, -50.5, 46, 33, 43.5).gableX(-24.2, 24.2, 1, 15, 33, 43.5)
  k.lathe(0, 44, [[33, 7.2], [43.5, 0.1]], 14, { to: PI })
  k.box(-0.15, 0.15, -50.5, 44, 43.4, 44.4)
  k.lathe(0, 8, [[41, 3.6], [52, 3], [53, 3.8], [54, 3], [60, 2.7], [61, 3.3], [62, 2.4], [70, 1.7], [93, 0.25], [96, 0.1]], 8)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 2 * PI
    pinnacle(cos(a) * 3.4, 8 + sin(a) * 3.4, 53, 8, 0.4)
    for (let j = 0; j < 7; j++) {
      const r = 1.75 * (1 - j / 8.2)
      k.beam([cos(a) * r, 8 + sin(a) * r, 69 + j * 3.2], [cos(a) * (r + 0.7), 8 + sin(a) * (r + 0.7), 69.8 + j * 3.2], 0.3)
    }
  }
  k.beam([-1, 8, 94], [1, 8, 94], 0.25)
}

function invalides(k) {
  k.paint(0.84, 0.8, 0.7).box(-28, 28, -28, 28, 0, 28).box(-12, 12, 28, 31, 0, 28).gable(-12, 12, 24, 31, 28, 35)
  k.lathe(0, 0, [[28, 17], [33, 17], [33.1, 13.5], [47, 13.5], [47.1, 15.5], [49, 15.5], [49.1, 13.2], [58, 13.2], [59, 14]], 24)
  k.columns(0, 0, 15.6, 20, 33, 47, 0.9)
  k.paint(0.4, 0.42, 0.44).lathe(0, 0, [[59, 13.9], [66, 13], [73, 10.6], [78, 7.3], [81, 3.6]], 24)
  k.paint(0.93, 0.72, 0.26)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 2 * PI
    k.path([[59, 14.2], [66, 13.3], [73, 10.9], [78, 7.6], [81, 3.8]].map(([z, r]) => [cos(a) * r, sin(a) * r, z]), 1.6)
  }
  k.lathe(0, 0, [[81, 4], [83, 4], [83.1, 2.7], [91, 2.7], [93, 2], [96, 1], [107, 0.1]], 10)
}

function sacreCoeur(k) {
  k.paint(0.93, 0.91, 0.86).box(-18, 18, -32, 30, 0, 24).box(-25, 25, -18, 18, 0, 21)
  k.arcade('x', -14, 14, 0, 17, 30, 37, [[-9, 5.6, 2, 13], [0, 5.6, 2, 13], [9, 5.6, 2, 13]]).gable(-9, 9, 26, 32, 24, 34)
  const shape = [[0, 1], [0.34, 1], [0.35, 1.07], [0.42, 1.05], [0.58, 0.93], [0.74, 0.68], [0.86, 0.34], [0.87, 0.24], [0.95, 0.2], [1, 0.01]]
  const dome = (x, y, z, r, h) => k
    .lathe(x, y, shape.map(([t, w]) => [z + t * h, w * r]), 18)
    .columns(x, y, r * 1.04, 12, z + h * 0.06, z + h * 0.33, r * 0.07)
  dome(0, 0, 24, 9.4, 59)
  for (const [x, y] of CORNERS) dome(x * 15, y * 14, 20, 4.2, 25)
  k.box(-4.5, 4.5, -47, -38, 0, 62)
  for (const d of [-47, -39]) k.arcade('x', -4.5, 4.5, 62, 73, d, d + 1, [[0, 4.5, 63, 72]])
  k.lathe(0, -42.5, [[73, 5], [79, 3.6], [84, 0.1]], 8)
}

function liberty(k) {
  k.paint(0.66, 0.61, 0.53)
  const at = (i, r) => [cos((i / 11) * 2 * PI) * r, sin((i / 11) * 2 * PI) * r]
  for (let i = 0; i < 11; i++) {
    const [p, q, r] = [at(i, 36), at(i + 0.5, 52), at(i + 1, 36)]
    k.quad([...p, -2], [...q, -2], [...q, 10], [...p, 10], [...p, 0])
    k.quad([...q, -2], [...r, -2], [...r, 10], [...q, 10], [...r, 0])
    k.quad([0, 0, 10], [...p, 10], [...q, 10], [...r, 10], [0, 0, 1])
  }
  k.lathe(0, 0, [[10, 19], [16, 16], [20, 12.5], [21, 13.5], [24, 10.5], [38, 8.4], [39, 10.5], [42, 10.5], [42.1, 8.6], [46, 8.2], [46.1, 9]], 4, { turn: PI / 4 })
  k.paint(0.43, 0.64, 0.55)
  k.lathe(0, 0, [[46, 5.6], [52, 5.1], [60, 4.7], [68, 4.3], [73, 4.4], [76, 3.2], [77.5, 1.5]], 12, { sy: 0.82 })
  // Plis de la robe.
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * 2 * PI
    k.beam([cos(a) * 5.4, sin(a) * 4.5, 46.5], [cos(a + 0.35) * 4.1, sin(a + 0.35) * 3.6, 72], 1)
  }
  k.lathe(0, 0.3, [[77, 1.4], [78.5, 1.9], [81, 2], [83, 1.3], [84, 0.3]], 10)
  for (let i = -3; i <= 3; i++) {
    const a = (i / 3) * 1.25
    k.beam([sin(a) * 1.8, 0.4, 82 + cos(a)], [sin(a) * 4.6, 0.4, 82 + cos(a) * 4], 0.4)
  }
  k.beam([3.4, 0.4, 73], [5.2, 1.2, 82], 2).beam([5.2, 1.2, 81.5], [5, 1.4, 88.5], 1.5)
  k.box(-5.2, -3.2, 2.6, 3.6, 62, 69).beam([-3.8, 0.5, 72], [-4.6, 2.6, 65.5], 1.8)
  k.lathe(5, 1.4, [[88, 0.6], [89, 1.7], [90, 1.7]], 8)
  k.paint(0.98, 0.78, 0.3).lathe(5, 1.4, [[90, 1], [91.5, 1.2], [93, 0.1]], 8)
}

const pyramid = (side, height, cap) => (k) => {
  const steps = 44
  for (let i = 0; i < steps; i++) {
    const h = (side / 2) * (1 - i / steps)
    const worn = 0.9 + 0.1 * sin(i * 12.9898)
    if (i / steps > 1 - cap) k.paint(0.9 * worn, 0.83 * worn, 0.7 * worn)
    else k.paint(0.8 * worn, 0.69 * worn, 0.5 * worn)
    k.box(-h, h, -h, h, i ? (height * i) / steps : -6, (height * (i + 1)) / steps)
  }
}

function colosseum(k) {
  const bays = 72
  const ring = (f, a, z) => [cos(a) * 94 * f, sin(a) * 78 * f, z]
  for (let i = 0; i < bays; i++) {
    const [a, b] = [(i / bays) * 2 * PI, ((i + 1) / bays) * 2 * PI]
    const mid = (a + b) / 2
    const out = [cos(mid), sin(mid), 0]
    // Le mur extérieur n'existe plus que sur la moitié nord.
    const tall = sin(mid) > -0.25
    const top = tall ? 48 : 30
    const f = tall ? 1 : 0.9
    const face = (r, z0, z1, n = out) => k.quad(ring(r, a, z0), ring(r, b, z0), ring(r, b, z1), ring(r, a, z1), n)
    k.paint(0.78, 0.69, 0.55)
    for (let s = 0; s * 11.5 < top - 4; s++) {
      const z = s * 11.5
      k.beam(ring(f, a, z - (s ? 0 : 3)), ring(f, a, z + 11.5), 2.7)
      face(f, z + (s === 3 ? 0 : 8.6), z + 11.5)
      k.beam(ring(f * 1.008, a, z + 11.5), ring(f * 1.008, b, z + 11.5), 1.1)
    }
    k.paint(0.33, 0.28, 0.23)
    face(f * 0.93, 0, top - 4)
    const tiers = [[f, top], [f * 0.93, top], [0.84, 27], [0.74, 20], [0.62, 12], [0.5, 5], [0.47, 1]]
    for (let t = 0; t + 1 < tiers.length; t++) {
      const g = 0.67 + 0.035 * ((i * 7 + t * 3) % 3)
      const [[r0, z0], [r1, z1]] = [tiers[t], tiers[t + 1]]
      k.paint(g, g * 0.9, g * 0.74)
      k.quad(ring(r0, a, z0), ring(r0, b, z0), ring(r1, b, z1), ring(r1, a, z1), [-out[0] * 0.3, -out[1] * 0.3, 1])
    }
  }
  k.paint(0.6, 0.5, 0.37)
  for (let i = -6; i <= 6; i++) k.box(-36 + abs(i) * 2, 36 - abs(i) * 2, i * 3.2 - 0.5, i * 3.2 + 0.5, -2, 4)
}

function saintPeter(k) {
  k.paint(0.84, 0.79, 0.69)
  k.box(-30, 30, -10, 118, 0, 44).box(-70, 70, -24, 24, 0, 44).box(-24, 24, -62, -10, 0, 44)
  k.box(-57, 57, 118, 134, 0, 45.5).box(-58, 58, 117.5, 135, 45.5, 51)
  for (let i = 0; i < 8; i++) k.lathe(-38.5 + i * 11, 135.5, [[0, 1.6], [27, 1.4]], 8)
  k.box(-41, 41, 134, 137.5, 27, 33).gable(-16, 16, 133, 137.6, 33, 41)
  k.paint(0.62, 0.55, 0.45).gable(-15, 15, 22, 118, 44, 50)
  k.paint(0.84, 0.79, 0.69)
  k.lathe(0, 0, [[44, 29], [53, 29], [53.1, 24], [72, 24], [72.1, 26.5], [75, 26.5], [75.1, 23.6], [82, 23.4]], 32)
  k.columns(0, 0, 26, 32, 53, 72, 1.1)
  const dome = [[82, 23.4], [91, 22.4], [100, 19.4], [108, 14.6], [114, 8.6], [117, 5]]
  k.paint(0.58, 0.62, 0.64).lathe(0, 0, dome, 32)
  k.paint(0.78, 0.76, 0.7)
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * 2 * PI
    k.path(dome.map(([z, r]) => [cos(a) * (r + 0.3), sin(a) * (r + 0.3), z]), 1.2)
  }
  k.lathe(0, 0, [[117, 5.5], [118, 4], [127, 3.6], [129, 2.4], [133, 0.7], [136, 0.1]], 12)
  for (const x of [-31, 31]) k.lathe(x, 30, [[44, 9], [54, 9], [58, 8.4], [63, 5.6], [66, 2], [70, 0.2]], 16)
}

function tajMahal(k) {
  k.paint(0.72, 0.42, 0.33).box(-150, 150, -60, 55, -4, 0.6)
  k.paint(0.94, 0.93, 0.9).box(-47.5, 47.5, -47.5, 47.5, 0, 6.7)
  const oct = [[-28.5, -19], [-19, -28.5], [19, -28.5], [28.5, -19], [28.5, 19], [19, 28.5], [-19, 28.5], [-28.5, 19]]
  oct.forEach((p, i) => {
    const q = oct[(i + 1) % 8]
    k.quad([...p, 6.7], [...q, 6.7], [...q, 36], [...p, 36], [p[0] + q[0], p[1] + q[1], 0])
    k.quad([0, 0, 36], [...p, 36], [...q, 36], [0, 0, 36], [0, 0, 1])
  })
  for (const d of [-1, 1]) {
    const iwan = span(d * 28.5, d * 30.5)
    const niche = span(d * 28.4, d * 28.9)
    k.paint(0.58, 0.57, 0.57).box(-6.7, 6.7, ...span(d * 28.4, d * 28.7), 6.7, 32).box(...span(d * 28.4, d * 28.7), -6.7, 6.7, 6.7, 32)
    for (const along of ['x', 'y']) {
      k.paint(0.96, 0.95, 0.92).arcade(along, -10.5, 10.5, 6.7, 40, ...iwan, [[0, 13.5, 6.8, 33]], true)
      k.paint(0.62, 0.61, 0.6)
      for (const u of [-15, 15]) for (const z of [8, 22]) k.arcade(along, u - 3.2, u + 3.2, z, z + 11, ...niche, [[u, 4.6, z + 0.3, z + 10]], true)
    }
  }
  k.paint(0.96, 0.95, 0.92)
  const shape = [[0, 0.94], [0.16, 0.94], [0.18, 1], [0.32, 1.08], [0.46, 1.03], [0.6, 0.82], [0.72, 0.48], [0.8, 0.2], [1, 0.01]]
  const onion = (x, y, z, r, h) => k.lathe(x, y, shape.map(([t, w]) => [z + t * h, w * r]), 24)
  onion(0, 0, 36, 10.6, 37)
  for (const [sx, sy] of CORNERS) {
    k.columns(sx * 15, sy * 15, 3.6, 8, 36, 42, 0.45)
    onion(sx * 15, sy * 15, 42, 4.2, 12)
    k.lathe(sx * 44, sy * 44, [[6.7, 2.9], [18, 2.6], [18.2, 3.7], [19.2, 3.7], [19.4, 2.5], [30, 2.3], [30.2, 3.3], [31.2, 3.3], [31.4, 2.2], [40, 2], [40.2, 3], [41, 3]], 12)
    k.columns(sx * 44, sy * 44, 1.7, 8, 41, 44, 0.25)
    onion(sx * 44, sy * 44, 44, 2, 5)
  }
}

function operaHouse(k) {
  k.paint(0.62, 0.5, 0.42).box(-58, 58, -92, 78, -3, 7).box(-50, 50, -92, 60, 7, 12)
  for (let i = 0; i < 8; i++) k.box(-44, 44, -106 + i * 2, -90, i * 1.5, i * 1.5 + 1.5)
  // Chaque voile : des nervures qui partent d'un pied et rejoignent une arête courbe.
  const sail = (x, y, w, h, l, dir, turn) => {
    const [c, s] = [cos(turn), sin(turn)]
    const P = (u, v, z) => [x + u * c + v * s, y - u * s + v * c, 12 + z]
    const spine = (t) => [dir * (l * (t - 0.28) + l * 0.12 * t * t), h * sin(t * PI * 0.5) ** 0.85]
    for (const side of [-1, 1]) {
      const at = (t, r) => {
        const [v, z] = spine(t)
        const bulge = sin(r * PI) * 0.17
        return P(side * w * (r + bulge), v * (1 - r), z * (1 - r) + h * bulge * 0.9)
      }
      for (let i = 0; i < 10; i++) {
        const g = 0.95 - 0.05 * (i % 2)
        k.paint(g, g * 0.985, g * 0.94)
        for (let j = 0; j < 6; j++) {
          k.quad(at(i / 10, j / 6), at((i + 1) / 10, j / 6), at((i + 1) / 10, (j + 1) / 6), at(i / 10, (j + 1) / 6), [side * c, -side * s, 0.5])
        }
      }
    }
    const [v, z] = spine(0.9)
    k.paint(0.3, 0.36, 0.4)
    k.quad(P(-w * 0.8, 0, 0), P(w * 0.8, 0, 0), P(w * 0.1, v * 0.72, z * 0.82), P(-w * 0.1, v * 0.72, z * 0.82), [0, dir, 0.2])
  }
  for (const [x, f, turn] of [[-23, 1, 0.06], [24, 0.82, -0.1]]) {
    sail(x, -38 * f, 17 * f, 27 * f, 34 * f, -1, turn)
    sail(x, -22 * f, 21 * f, 42 * f, 42 * f, 1, turn)
    sail(x, 8 * f, 22 * f, 55 * f, 50 * f, 1, turn)
    sail(x, 42 * f, 17 * f, 33 * f, 36 * f, 1, turn)
  }
  sail(-48, -70, 8, 14, 18, 1, 0.2)
  sail(-48, -78, 8, 12, 15, -1, 0.2)
}

function redeemer(k) {
  k.paint(0.5, 0.48, 0.45).box(-7, 7, -7, 7, -6, 1)
  k.paint(0.83, 0.82, 0.77).box(-3.4, 3.4, -3.4, 3.4, 1, 8)
  k.lathe(0, 0, [[8, 3.4], [14, 2.9], [22, 2.6], [28, 2.7], [32, 2.3], [33.5, 1]], 10, { sy: 0.75 })
  for (const s of [-1, 1]) {
    k.beam([s * 1.5, 0, 30.6], [s * 8, 0, 31], 2.5).beam([s * 7, 0, 31], [s * 12.4, 0.2, 31.2], 1.8).beam([s * 12, 0.2, 31.2], [s * 14, 0.3, 31.3], 1)
    k.quad([s * 2, 0, 24], [s * 9, 0, 30], [s * 9, 0, 31], [s * 2, 0, 31], [0, 1, 0])
  }
  k.lathe(0, 0.2, [[33, 0.9], [34, 1.3], [36, 1.4], [37.4, 0.9], [38, 0.1]], 10)
}

function bigBen(k) {
  k.paint(0.78, 0.68, 0.5).box(-6, 6, -6, 6, -2, 54)
  for (let i = -3; i <= 3; i++) {
    k.box(i * 1.9 - 0.3, i * 1.9 + 0.3, -6.5, 6.5, 0, 53).box(-6.5, 6.5, i * 1.9 - 0.3, i * 1.9 + 0.3, 0, 53)
  }
  k.box(-7.2, 7.2, -7.2, 7.2, 53, 54.5).box(-6.8, 6.8, -6.8, 6.8, 54.5, 65).box(-7.4, 7.4, -7.4, 7.4, 65, 66.5)
  for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const P = (a, r, d) => (x ? [x * d, cos(a) * r, 59.7 + sin(a) * r] : [cos(a) * r, y * d, 59.7 + sin(a) * r])
    for (let i = 0; i < 20; i++) {
      const [a, b] = [(i / 20) * 2 * PI, ((i + 1) / 20) * 2 * PI]
      k.paint(0.95, 0.94, 0.88).quad(P(0, 0, 6.95), P(a, 3.4, 6.95), P(b, 3.4, 6.95), P(0, 0, 6.95), [x, y, 0])
      k.paint(0.75, 0.6, 0.25).quad(P(a, 3.4, 7), P(b, 3.4, 7), P(b, 3.9, 7), P(a, 3.9, 7), [x, y, 0])
    }
    k.paint(0.1, 0.14, 0.2).beam(P(1.9, 0, 7.2), P(1.9, 3, 7.2), 0.35).beam(P(0.3, 0, 7.2), P(0.3, 2, 7.2), 0.45)
  }
  k.paint(0.35, 0.37, 0.38).lathe(0, 0, [[66.5, 9.6], [74, 6.2]], 4, { turn: PI / 4 })
  k.paint(0.78, 0.66, 0.4)
  for (const along of ['x', 'y']) for (const d of [-4.4, 3.6]) k.arcade(along, -4.4, 4.4, 74, 81, d, d + 0.8, [[-2, 2.6, 75, 80], [2, 2.6, 75, 80]], true)
  k.paint(0.35, 0.37, 0.38).lathe(0, 0, [[81, 6.6], [88, 2.2], [93, 0.7], [96, 0.1]], 4, { turn: PI / 4 })
}

function burjKhalifa(k) {
  // Trois ailes qui s'arrêtent chacune à leur tour, en spirale, autour d'un noyau.
  const steps = 26
  k.kind = 1
  for (let wing = 0; wing < 3; wing++) {
    const a = (wing / 3) * 2 * PI + PI / 2
    const at = ([u, v], z) => [u * sin(a) + v * cos(a), -u * cos(a) + v * sin(a), z]
    let low = 0
    for (let i = wing; i < steps; i += 3) {
      const t = i / steps
      const top = 90 + t * 500
      const len = 62 * (1 - t) ** 0.8 + 9
      const w = 11.5 - t * 4
      const g = 0.6 + 0.05 * (i % 2)
      k.paint(g * 0.88, g * 0.97, g * 1.08)
      const pts = [[-w, 0]]
      for (let j = 0; j <= 6; j++) pts.push([-cos((j / 6) * PI) * w, len - w + sin((j / 6) * PI) * w])
      pts.push([w, 0])
      for (let j = 0; j + 1 < pts.length; j++) {
        const [p, q] = [pts[j], pts[j + 1]]
        k.quad(at(p, low), at(q, low), at(q, top), at(p, top), at([p[1] - q[1], q[0] - p[0]], 0))
        k.quad(at([0, 0], top), at(p, top), at(q, top), at([0, 0], top), [0, 0, 1])
      }
      low = top - 60
    }
  }
  k.lathe(0, 0, [[0, 13], [420, 12], [585, 9]], 12)
  k.kind = 3
  k.paint(0.72, 0.77, 0.82).lathe(0, 0, [[585, 7], [640, 5.2], [642, 4], [700, 2.8], [702, 1.9], [770, 1.1], [828, 0.2]], 10)
}

const crenels = (k, r, z, n) => {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * PI
    k.lathe(cos(a) * r, sin(a) * r, [[z, 0.75], [z + 1.8, 0.75], [z + 1.81, 0.05]], 4, { turn: a })
  }
}

function saintNicolas(k) {
  k.paint(0.83, 0.79, 0.7).lathe(0, 0, [[-3, 12], [0, 10.6], [26, 9.6], [27, 10.6], [30, 10.6], [30.1, 8.4], [31, 8.4], [31.1, 0.1]], 7)
  crenels(k, 10.2, 30, 16)
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * 2 * PI + 0.4
    k.lathe(cos(a) * 9.6, sin(a) * 9.6, [[-3, 3.4], [33, 3], [33.1, 3.6], [35, 3.6], [35.1, 0.1]], 10)
  }
  k.lathe(3, 2, [[30, 4.6], [39, 4.4], [39.1, 5.1], [41, 5.1], [41.1, 0.1]], 10)
  crenels(k, 4.9, 41, 9)
}

function chaine(k) {
  k.paint(0.83, 0.79, 0.7).lathe(0, 0, [[-3, 9.5], [0, 8.6], [17, 8], [18, 9], [20, 9], [20.1, 0.1]], 18)
  crenels(k, 8.6, 20, 14)
  k.lathe(6.5, -5, [[-3, 3], [24, 2.8], [24.1, 3.2], [25, 3.2], [25.1, 0.1]], 10)
}

function lanterne(k) {
  k.paint(0.83, 0.79, 0.7).lathe(0, 0, [[-3, 9.4], [0, 8.4], [24, 7.8], [25, 8.8], [27, 8.8], [27.1, 6.2]], 18)
  crenels(k, 8.4, 27, 12)
  k.lathe(0, 0, [[27, 6.3], [31, 6.1], [55, 0.3]], 8)
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * 2 * PI
    k.lathe(cos(a) * 6.4, sin(a) * 6.4, [[27, 0.9], [33, 0.8], [38, 0.05]], 6)
  }
  k.lathe(5, 5, [[24, 2], [37, 1.8], [41, 0.1]], 8)
}

function goldenGate(k) {
  const red = () => k.paint(0.75, 0.25, 0.15)
  const half = 640
  for (const y of [-half, half]) {
    red()
    for (const x of [-13.7, 13.7]) {
      for (const [w, z0, z1] of [[4.2, -4, 78], [3.5, 78, 130], [2.9, 130, 180], [2.3, 180, 227]]) k.box(x - w, x + w, y - w * 1.2, y + w * 1.2, z0, z1)
    }
    for (const z of [112, 148, 184, 220]) k.box(-12, 12, y - 2.2, y + 2.2, z - 4, z + 4)
    for (const z of [20, 45]) k.beam([-12, y, z - 12], [12, y, z + 12], 3).beam([12, y, z - 12], [-12, y, z + 12], 3)
    k.paint(0.6, 0.58, 0.54).box(-27, 27, y - 24, y + 24, -6, 6)
  }
  const deck = (y) => 67 - 6 * (y / 983) ** 2
  const cable = (y) => (abs(y) <= half ? 72 + 153 * (y / half) ** 2 : 225 - (158 * (abs(y) - half)) / 343)
  for (let y = -983; y < 983; y += 32.8) {
    const z = deck(y + 16)
    red().box(-13.7, 13.7, y, y + 32.8, z - 1, z)
    for (const x of [-13.7, 13.7]) {
      k.beam([x, y, z - 8], [x, y + 32.8, z - 8], 1.3).beam([x, y, z - 8], [x, y + 16.4, z], 0.9).beam([x, y + 16.4, z], [x, y + 32.8, z - 8], 0.9)
      k.beam([x, y, cable(y)], [x, y + 32.8, cable(y + 32.8)], 1.5)
      for (const s of [y, y + 16.4]) k.beam([x, s, deck(s)], [x, s, cable(s)], 0.35)
    }
    k.paint(0.3, 0.3, 0.31).box(-9.4, 9.4, y, y + 32.8, z, z + 0.4)
  }
}

function perret(k) {
  k.paint(0.74, 0.71, 0.66).lathe(0, 0, [[-2, 6.6], [4, 6.2], [60, 4.6]], 8)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 2 * PI
    k.beam([cos(a) * 6.6, sin(a) * 6.6, 0], [cos(a) * 4.9, sin(a) * 4.9, 62], 1.2)
  }
  k.lathe(0, 0, [[60, 4.8], [62, 6.4], [64, 6.4], [64.1, 4.2], [74, 3.8], [75, 4.6], [76, 4.6], [76.1, 2.8], [85, 2.4], [86, 3], [87, 0.8], [95, 0.1]], 8)
}

function duomo(k) {
  const marble = () => k.paint(0.9, 0.87, 0.8)
  marble().box(-21, 21, -104, -18, 0, 24).box(-11, 11, -104, -18, 24, 40).box(-21.5, 21.5, -107, -104, 0, 30).box(-11.5, 11.5, -107, -104, 30, 46)
  k.paint(0.3, 0.42, 0.36)
  for (let i = 0; i < 9; i++) k.box(-21.3, 21.3, -100 + i * 9.4, -98.9 + i * 9.4, 0, 24)
  k.paint(0.66, 0.38, 0.26).gable(-11.6, 11.6, -104, -18, 40, 46)
  marble()
  for (const a of [0, PI / 2, PI]) k.lathe(cos(a) * 24, sin(a) * 24, [[0, 18], [28, 18], [34, 15], [39, 8], [41, 0.1]], 10)
  k.lathe(0, 0, [[0, 27], [54, 27], [55, 28.5], [57, 28.5]], 8, { turn: PI / 8 })
  const dome = [[57, 27], [66, 26], [75, 23], [83, 18.4], [89, 12.4], [92, 7]]
  k.paint(0.68, 0.33, 0.21).lathe(0, 0, dome, 8, { turn: PI / 8 })
  k.paint(0.93, 0.91, 0.86)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 2 * PI + PI / 8
    k.path(dome.map(([z, r]) => [cos(a) * (r + 0.3), sin(a) * (r + 0.3), z]), 1.8)
  }
  k.lathe(0, 0, [[91, 7.4], [93, 7.4], [93.1, 4], [104, 3.6], [105, 4.4], [111, 0.8]], 8)
  k.paint(0.8, 0.62, 0.25).lathe(0, 0, [[111, 0.4], [112, 1.3], [114, 0.1]], 8)
  // Le campanile de Giotto.
  marble().box(28, 42, -104, -90, 0, 80).paint(0.32, 0.44, 0.38)
  for (const z of [12, 24, 40, 56, 80]) k.box(27.5, 42.5, -104.5, -89.5, z, z + 1.4)
  k.paint(0.25, 0.24, 0.24)
  for (const z of [27, 43, 60]) k.box(33, 37, -104.2, -89.8, z, z + 10).box(27.8, 42.2, -99, -95, z, z + 10)
}

/** Les « bulles » de Grenoble, entre le quai et la Bastille. Le câble suit le relief réel. */
function bubbles(k, sample) {
  const steps = 24
  const top = sample(0, 600) + 8
  const steel = () => k.paint(0.3, 0.3, 0.32)
  for (const x of [-3, 3]) {
    const line = Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps
      const y = 600 * t
      return [x, y, max(8 + (top - 8) * t - 12 * 4 * t * (1 - t) * 0.5, sample(x, y) + 12)]
    })
    steel().path(line, 0.35)
    for (const t of x < 0 ? [7, 7.4, 7.8, 8.2] : [15, 15.4, 15.8, 16.2]) {
      const [p, q, f] = [line[Math.floor(t)], line[Math.floor(t) + 1], t % 1]
      const c = [x, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f]
      k.paint(0.2, 0.2, 0.22).beam(c, [c[0], c[1], c[2] - 2.2], 0.25)
      k.paint(0.72, 0.82, 0.88).lathe(c[0], c[1], [[-5.2, 0.4], [-4.8, 1.3], [-3.8, 1.8], [-2.8, 1.5], [-2.2, 0.3]].map(([z, r]) => [c[2] + z, r]), 12)
    }
  }
  k.paint(0.78, 0.78, 0.76).box(-9, 9, -16, 2, -4, 11).box(-9, 9, 598, 614, top - 14, top + 3)
}

// nom, latitude, longitude, orientation, rayon où les boîtes d'origine sont retirées, hauteur, modèle,
// rayon où le voisinage garde des façades anciennes
export const LANDMARKS = [
  ['Tour Eiffel', 48.85826, 2.2945, 45, 75, 330, eiffel],
  ['Arc de Triomphe', 48.87378, 2.29504, 116, 30, 50, arcDeTriomphe, 220],
  ['Notre-Dame', 48.85296, 2.34985, 116, 72, 96, notreDame, 260],
  ['Dôme des Invalides', 48.85504, 2.31252, 180, 32, 107, invalides, 300],
  ['Sacré-Cœur', 48.88671, 2.34307, 190, 45, 84, sacreCoeur, 260],
  ['Statue de la Liberté', 40.68925, -74.04455, 155, 60, 93, liberty],
  ['Khéops', 29.97923, 31.1342, 0, 170, 139, pyramid(230, 139, 0)],
  ['Khéphren', 29.97603, 31.13078, 0, 160, 136, pyramid(215, 136, 0.2)],
  ['Mykérinos', 29.97247, 31.12825, 0, 80, 61, pyramid(103, 61, 0)],
  ['Colisée', 41.89021, 12.49223, 22, 105, 48, colosseum, 220],
  ['Saint-Pierre de Rome', 41.90217, 12.45335, 90, 100, 136, saintPeter, 420],
  ['Taj Mahal', 27.17501, 78.04212, 180, 78, 73, tajMahal],
  ['Opéra de Sydney', -33.85718, 151.21512, 12, 100, 67, operaHouse],
  ['Christ rédempteur', -22.95192, -43.21049, 90, 20, 38, redeemer],
  ['Big Ben', 51.50073, -0.12463, 0, 12, 96, bigBen, 330],
  ['Tour de Tokyo', 35.65858, 139.74543, 0, 60, 333, tokyoTower],
  ['Burj Khalifa', 25.1972, 55.27438, 0, 85, 828, burjKhalifa],
  ['Tour Saint-Nicolas', 46.15568, -1.15329, 0, 20, 42, saintNicolas, 260],
  ['Tour de la Chaîne', 46.15593, -1.15447, 0, 14, 25, chaine],
  ['Tour de la Lanterne', 46.15577, -1.1573, 0, 14, 55, lanterne, 260],
  ['Golden Gate Bridge', 37.81986, -122.47846, 354, 0, 0, goldenGate],
  ['Tour Perret', 45.18494, 5.73505, 0, 14, 95, perret],
  ['Bulles de Grenoble', 45.19318, 5.72614, 349, 0, 0, bubbles],
  ['Duomo de Florence', 43.77315, 11.25695, 110, 70, 114, duomo, 420],
].map(([name, lat, lon, bearing, clear, height, build, old = 0]) => ({ name, lat, lon, bearing, clear, height, build, old }))

/** `heightAt(x, y)` donne l'altitude locale du sol, dans le même repère que `ground`. */
export function addLandmark(m, mark, cx, cy, ground, heightAt) {
  const s = sin((mark.bearing * PI) / 180)
  const c = cos((mark.bearing * PI) / 180)
  mark.build(new Kit(m, cx, cy, ground, mark.bearing), (x, y) => heightAt(cx + x * c + y * s, cy - x * s + y * c) - ground)
}
