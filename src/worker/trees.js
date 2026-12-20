// Cinq silhouettes d'arbres, choisies selon le climat et l'altitude, jamais deux fois la même.
import { hash } from './mesh.js'

const BARK = [0.3, 0.24, 0.18]

function vertex(m, x, y, z, n, kind, tint, seed, height) {
  return m.vertex([x, y, z], n, [0, 0], [0, height, kind, seed], tint)
}

function trunk(m, x, y, ground, top, r, seed, lean = 0) {
  const first = m.position.length / 3
  for (const [z, k] of [[-0.5, 1], [top, 0.6]]) {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + seed * 6
      const s = z > 0 ? lean : 0
      vertex(m, x + Math.cos(a) * r * k + s, y + Math.sin(a) * r * k, ground + z, [Math.cos(a), Math.sin(a), 0], 3, BARK, seed, Math.max(0, z))
    }
  }
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3
    m.index.push(first + i, first + j, first + 3 + j, first + i, first + 3 + j, first + 3 + i)
  }
}

/** Une masse de feuillage bosselée : deux anneaux irréguliers et deux pôles. */
function blob(m, x, y, z, r, h, ground, tint, seed, sides = 6) {
  const first = m.position.length / 3
  vertex(m, x, y, z - h * 0.42, [0, 0, -1], 2, tint, seed, z - h * 0.42 - ground)
  for (const [dz, k, nz] of [[-0.16, 0.92, -0.15], [0.2, 0.84, 0.65]]) {
    for (let i = 0; i < sides; i++) {
      const a = ((i + (dz > 0 ? 0.5 : 0)) / sides) * Math.PI * 2 + seed * 9
      const rr = r * k * (0.74 + 0.5 * hash(seed * 91 + i * 3.1, dz * 7 + i))
      const zz = z + h * (dz + (hash(i * 5.3, seed * 47 + dz) - 0.5) * 0.2)
      vertex(m, x + Math.cos(a) * rr, y + Math.sin(a) * rr, zz, [Math.cos(a), Math.sin(a), nz], 2, tint, seed, zz - ground)
    }
  }
  const top = vertex(m, x + (hash(seed, 3) - 0.5) * r * 0.5, y + (hash(seed, 4) - 0.5) * r * 0.5, z + h * 0.5, [0, 0, 1], 2, tint, seed, z + h * 0.5 - ground)
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides
    const [a, b, c, d] = [first + 1 + i, first + 1 + j, first + 1 + sides + i, first + 1 + sides + j]
    m.index.push(first, b, a, a, b, c, b, d, c, c, d, top)
  }
}

function cone(m, x, y, z0, z1, r, ground, tint, seed, sides = 7) {
  const first = m.position.length / 3
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + seed * 5 + z0
    const rr = r * (0.8 + 0.4 * hash(seed * 31 + i, z0))
    vertex(m, x + Math.cos(a) * rr, y + Math.sin(a) * rr, z0 - 0.25 * rr * hash(i, seed), [Math.cos(a), Math.sin(a), 0.45], 2, tint, seed, z0 - ground)
  }
  const top = vertex(m, x, y, z1, [0, 0, 1], 2, tint, seed, z1 - ground)
  for (let i = 0; i < sides; i++) m.index.push(first + i, first + ((i + 1) % sides), top)
}

function palm(m, x, y, ground, size, tint, seed) {
  const h = 6 + size * 1.6
  const lean = (seed - 0.5) * 1.6
  trunk(m, x, y, ground, h, 0.28, seed, lean)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + seed * 7
    const [c, s] = [Math.cos(a), Math.sin(a)]
    const len = 2.4 + hash(i, seed) * 1.3
    const first = m.position.length / 3
    const n = [c * 0.4, s * 0.4, 0.85]
    for (const [d, dz, w] of [[0, 0, 0.25], [0.55, 0.55, 0.62], [1, -0.9, 0.1]]) {
      for (const side of [-1, 1]) {
        vertex(m, x + lean + c * len * d - s * w * side, y + s * len * d + c * w * side, ground + h + dz, n, 2, tint, seed, h)
      }
    }
    m.index.push(first, first + 1, first + 3, first, first + 3, first + 2, first + 2, first + 3, first + 5, first + 2, first + 5, first + 4)
  }
}

/** Choisit une espèce plausible. `altitude` en mètres, `roll` un hasard entre 0 et 1. */
export function species(lat, altitude, arid, roll) {
  const north = Math.abs(lat)
  if (arid) return roll < 0.5 ? 'palm' : roll < 0.75 ? 'bush' : 'broad'
  if (north < 24) return roll < 0.3 ? 'palm' : roll < 0.85 ? 'broad' : 'bush'
  const conifers = Math.min(0.85, 0.1 + Math.max(0, altitude - 600) / 1200 + Math.max(0, north - 50) / 30)
  if (roll < conifers) return 'conifer'
  const rest = (roll - conifers) / (1 - conifers)
  return rest < 0.62 ? 'broad' : rest < 0.74 ? 'poplar' : 'bush'
}

/** `rich` ajoute le tronc et plusieurs masses de feuillage ; réservé aux quartiers proches. */
export function addTree(m, { x, y, ground, size, kind, tint, seed, rich }) {
  const warm = hash(seed * 13, 2) - 0.5
  const tone = 0.82 + hash(seed * 29, 8) * 0.4
  const leaf = [tint[0] * tone * (1 + warm * 0.35), tint[1] * tone, tint[2] * tone * (1 - warm * 0.3)]
  if (kind === 'palm') return palm(m, x, y, ground, size, leaf, seed)
  if (kind === 'bush') return blob(m, x, y, ground + size * 0.45, size * 0.75, size * 1.15, ground, leaf, seed, 5)
  if (kind === 'conifer') {
    const dark = leaf.map((c, i) => c * [0.72, 0.82, 0.84][i])
    const h = size * 3.6
    if (rich) trunk(m, x, y, ground, h * 0.25, 0.3, seed)
    const tiers = rich ? 4 : 2
    for (let i = 0; i < tiers; i++) {
      const t = i / tiers
      cone(m, x, y, ground + h * (0.12 + t * 0.72), ground + h * Math.min(1, 0.5 + t * 0.62), size * 0.95 * (1 - t * 0.78), ground, dark, seed + i * 0.13, rich ? 7 : 5)
    }
    return
  }
  if (kind === 'poplar') {
    if (rich) trunk(m, x, y, ground, size, 0.3, seed)
    return blob(m, x, y, ground + size * 2.5, size * 0.55, size * 4.2, ground, leaf, seed, 6)
  }
  if (!rich) return blob(m, x, y, ground + size * 1.25, size, size * 2, ground, leaf, seed, 5)
  trunk(m, x, y, ground, size * 1.1, 0.16 * size, seed)
  const lobes = 2 + Math.floor(hash(seed, 12) * 3)
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * Math.PI * 2 + seed * 11
    const off = size * (0.28 + 0.3 * hash(i, seed * 17))
    const s = size * (0.62 + 0.28 * hash(seed * 7, i + 1))
    const shade = leaf.map((c) => c * (0.88 + 0.24 * hash(i * 2.7, seed)))
    blob(m, x + Math.cos(a) * off, y + Math.sin(a) * off, ground + size * (1.15 + 0.6 * hash(seed, i * 1.9)), s, s * 1.65, ground, shade, seed + i * 0.17, 5)
  }
}
