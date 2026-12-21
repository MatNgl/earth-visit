// Range des éléments côte à côte sur la Terre et calcule d'où les regarder. Fonctions pures, testées sans navigateur.
import { RAD, clamp, smoothstep } from './geo.js'

const R = 6371000

/** Point atteint depuis (lon, lat) en suivant un cap, en radians, sur une distance en mètres. */
export function travel(lon, lat, bearing, dist) {
  const d = dist / R
  const p = lat * RAD
  const q = Math.asin(clamp(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(bearing), -1, 1))
  const l = lon * RAD + Math.atan2(Math.sin(bearing) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(q))
  return [((l / RAD + 540) % 360) - 180, q / RAD]
}

const gap = (a, b) => Math.max(a, b) * 0.16
/** Au-delà, une rangée ferait le tour de l'horizon : les éléments se rapprochent, quitte à se superposer. */
const LONGEST = 9500000

/**
 * Une rangée perpendiculaire au regard, juste derrière le point observé : les bords avant sont alignés,
 * pour qu'aucun élément ne paraisse plus petit parce qu'il est plus loin.
 */
export function lineUp(sizes, { lon, lat, heading }, { centred = false, back = 0 } = {}) {
  let x = 0
  const spots = sizes.map(({ radius }, i) => {
    if (i) x += sizes[i - 1].radius + gap(sizes[i - 1].radius, radius) + radius
    return { x, y: centred ? 0 : back + radius * 1.08 }
  })
  if (!spots.length) return []
  const total = x + sizes[0].radius + sizes.at(-1).radius
  const mid = total / 2 - sizes[0].radius
  const pinch = Math.min(1, LONGEST / total)
  return spots.map((s) => {
    const [dx, dy] = [(s.x - mid) * pinch, s.y]
    return travel(lon, lat, heading + Math.atan2(dx, dy), Math.hypot(dx, dy))
  })
}

/** Distance d'où un ensemble de largeur et de hauteur données tient dans l'image. `fov` : angle du plus grand côté. */
export function viewRange({ width, height, depth }, aspect, fov) {
  const half = Math.tan(fov / 2)
  const [h, v] = aspect > 1 ? [half, half / aspect] : [half * aspect, half]
  return Math.max(width / 2 / h, height / 1.2 / v) + depth * 0.6
}

/** Centre et demi-ouverture (radians) de la plus petite calotte, à peu près, qui contient ces disques. */
export function capOf(discs) {
  const vec = ({ lon, lat }) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)]
  const all = discs.map((d) => ({ v: vec(d), r: d.radius / R }))
  const angle = (a, b) => Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1))
  const reach = (c) => all.reduce((m, d) => (angle(c, d.v) + d.r > m.a ? { a: angle(c, d.v) + d.r, v: d.v } : m), { a: 0, v: c })
  const unit = (v) => v.map((k) => k / (Math.hypot(...v) || 1))
  let c = unit(all.reduce((s, d) => s.map((k, i) => k + d.v[i] * d.r), [0, 0, 0]))
  // On glisse à petits pas vers le disque qui dépasse le plus.
  for (let i = 0, step = 0.3; i < 60; i++, step *= 0.9) {
    const far = reach(c)
    const next = unit(c.map((k, j) => k + (far.v[j] - k) * step))
    if (reach(next).a < far.a) c = next
  }
  return { lon: Math.atan2(c[1], c[0]) / RAD, lat: Math.asin(clamp(c[2], -1, 1)) / RAD, angle: reach(c).a }
}

/** Identité d'un élément. Deux sommets homonymes restent distincts, grâce à leur position. */
export const keyOf = ({ type, name, lat, lon }) => (type === 'relief' ? `${type}/${name}/${lat.toFixed(1)}/${lon.toFixed(1)}` : `${type}/${name}`)

/** Durées, en secondes, pour sortir de terre et pour y rentrer. */
const [UP, DOWN] = [1.3, 0.6]
/** Avancement de 0 (sous terre) à 1 (debout), une image plus tard. On peut changer d'avis à tout moment. */
export const growth = (grow, up, dt) => clamp(grow + (up ? dt / UP : -dt / DOWN), 0, 1)
/** La règle et l'étiquette n'existent que sur un élément presque debout. */
export const veil = (rise) => smoothstep(0.55, 1, rise)

/** Tous ces points de l'écran tiennent-ils dans le cadre ? `null` : un point caché par la Terre ou derrière nous. */
export const framed = (points, { left, right, top, bottom }) =>
  points.every((p) => p && p.x >= left && p.x <= right && p.y >= top && p.y <= bottom)

const number = (v, digits) => v.toLocaleString('fr-FR', { maximumFractionDigits: digits })

export const formatHeight = (m) => `${number(Math.round(m), 0)} m`
/** Trois chiffres significatifs : le contour des pays ne permet pas mieux. */
export const formatArea = (m2) => `${number(Number((m2 / 1e6).toPrecision(3)), 0)} km²`
export const formatRatio = (k) => number(k, k < 10 ? 1 : 0)
