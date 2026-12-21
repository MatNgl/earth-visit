// Trajectoire d'un voyage : la Terre recule s'il le faut, tourne, puis grossit vers la destination.
// Interpolation « zoom et déplacement » de van Wijk et Nuij : vitesse perçue constante, sans à-coup.
// Tout est calculé ici sans Cesium, pour pouvoir vérifier la continuité du mouvement dans les tests.
import { clamp, lerp, smoothstep } from './geo.js'

const EARTH = 6371000
/** Recul d'un grand voyage, et d'un simple glissement d'une rue à l'autre. */
const RHO = 1.25
const RHO_NEAR = 0.8

/** `u1` : distance au sol en mètres ; `w0`, `w1` : distances de vue au départ et à l'arrivée. */
export function zoomPath(u1, w0, w1, rho = RHO) {
  const r2 = rho * rho
  if (u1 < 1) {
    const k = w1 < w0 ? -1 : 1
    const length = Math.abs(Math.log(w1 / w0)) / rho
    return { length, at: (s) => ({ u: length ? s / length : 1, w: w0 * Math.exp(k * rho * s) }) }
  }
  const b = (w, sign) => (w1 * w1 - w0 * w0 + sign * r2 * r2 * u1 * u1) / (2 * w * r2 * u1)
  const [r0, r1] = [-Math.asinh(b(w0, 1)), -Math.asinh(b(w1, -1))]
  const length = (r1 - r0) / rho
  const c = Math.cosh(r0)
  return {
    length,
    at: (s) => ({
      u: clamp((w0 / (r2 * u1)) * (c * Math.tanh(rho * s + r0) - Math.sinh(r0)), 0, 1),
      w: (w0 * c) / Math.cosh(rho * s + r0),
    }),
  }
}

/** 1 pour un trajet de quartier, 0 pour un grand voyage ou une descente depuis l'espace. */
export function nearness(u1, w0, w1) {
  const screens = Math.max(u1, 1) / Math.min(w0, w1)
  return (1 - smoothstep(Math.log(3), Math.log(30), Math.log(screens))) * (1 - smoothstep(1.5, 4, Math.abs(Math.log(w1 / w0))))
}

/** Entre 4 et 4,4 secondes pour un grand voyage, ce qui laisse de quoi rattraper une image longue ; de 1,6 à 3 pour un trajet de quartier. `turn` : rotation en radians. */
export const flightTime = (length, near = 0, turn = 0) =>
  lerp(clamp(3.8 + length * 0.05, 4, 4.4), clamp(1.5 + length * 0.55 + turn * 0.4, 1.6, 3), near)

/** Intégrale d'un smoothstep entre `a` et `b`. */
const ramp = (a, b, t) => {
  const x = clamp((t - a) / (b - a), 0, 1)
  return (b - a) * (x * x * x - (x * x * x * x) / 2) + Math.max(0, t - b)
}

const CARRY = 0.4

/**
 * Départ franc mais sans à-coup, arrivée très douce : on a le temps de voir la destination approcher.
 * `slope` : élan déjà acquis au départ, quand un voyage en prolonge un autre.
 */
export const ease = (t, slope = 0) =>
  slope * (t - ramp(0, CARRY, t)) + ((1 - (slope * CARRY) / 2) * (ramp(0, 0.18, t) - ramp(0.5, 1, t))) / 0.66

/** Inclinaison en route : à la verticale en altitude, rasante seulement près du sol. */
export function flightPitch(range, e, from, to, near = 0) {
  const low = Math.max(from.range < 90000 ? from.range : 0, to.range, 1000) * lerp(1, 4, near)
  const flat = 1 - smoothstep(Math.log(low), Math.log(low * 22), Math.log(range))
  return lerp(-Math.PI / 2, lerp(from.pitch, to.pitch, e), flat)
}

export const STILL = { east: 0, north: 0, up: 0, heading: 0, pitch: 0 }

const forward = (heading, pitch) => [Math.sin(heading) * Math.cos(pitch), Math.cos(heading) * Math.cos(pitch), Math.sin(pitch)]
const normal = ({ lon, lat }) => [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]
const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

/**
 * Un voyage entre deux vues { lon, lat, h, heading, pitch, range } (radians et mètres).
 * `speed` : mouvement de la caméra au moment du départ, en « distances de vue » par seconde. Le voyage le
 * prolonge puis l'amortit : on peut changer de destination en plein vol sans que l'image ne marque d'arrêt.
 */
export class Flight {
  #a
  #b
  #angle
  #path
  #near
  #turn
  #slope = 0
  #tilt = 0
  #rest = STILL
  #blend

  constructor(from, to, speed = STILL, seconds) {
    this.from = from
    this.to = { ...to }
    this.#a = normal(from)
    this.#b = normal(to)
    const [a, b] = [this.#a, this.#b]
    const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
    this.#angle = Math.atan2(cross, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
    const ground = this.#angle * EARTH
    this.#near = nearness(ground, from.range, to.range)
    this.#path = zoomPath(ground, from.range, to.range, lerp(RHO, RHO_NEAR, this.#near))
    this.#turn = wrap(to.heading - from.heading)
    const bend = Math.abs(this.#turn) + Math.abs(to.pitch - from.pitch)
    this.seconds = seconds ?? flightTime(this.#path.length, this.#near, bend)
    this.#blend = Math.min(1.1, this.seconds * 0.6)
    this.#join(speed)
  }

  /** Raccorde le départ : même inclinaison et même vitesse que la vue que l'on quitte. */
  #join(speed) {
    const { from } = this
    this.#tilt = from.pitch - this.#route(0).pitch
    const step = 1e-3
    // L'élan qui va déjà dans le sens du trajet sert le trajet ; seul le reste est amorti.
    if (this.#path.length > 0.05) {
      this.#slope = 1
      const p = this.#speedOf(step)
      const along = (p.east * speed.east + p.north * speed.north + p.up * speed.up) / (p.east ** 2 + p.north ** 2 + p.up ** 2 || 1)
      this.#slope = clamp(along, 0, 2.5)
    }
    const own = this.#speedOf(step)
    this.#rest = Object.fromEntries(Object.keys(STILL).map((k) => [k, speed[k] - own[k]]))
  }

  /** Vitesse du trajet seul au départ, ramenée à une distance de vue constante. */
  #speedOf(step) {
    const a = this.#route(0)
    const b = this.#route(step)
    const { range } = this.from
    const d = forward(a.heading, a.pitch)
    const closer = (b.range - a.range) / range / step
    return {
      east: (wrap(b.lon - a.lon) * Math.cos(a.lat) * EARTH) / range / step - d[0] * closer,
      north: ((b.lat - a.lat) * EARTH) / range / step - d[1] * closer,
      up: (b.h - a.h) / range / step - d[2] * closer,
      heading: (b.heading - a.heading) / step,
      pitch: (b.pitch - a.pitch) / step,
    }
  }

  /** Part du trajet accomplie, de 0 à 1. */
  progress(t) {
    return ease(clamp(t / this.seconds, 0, 1), this.#slope)
  }

  #route(t) {
    const { from, to } = this
    const e = this.progress(t)
    const { u, w } = this.#path.at(this.#path.length * e)
    // Le long du plus court chemin sur la sphère. Les normales évitent tout décalage aux deux bouts.
    const s = Math.sin(this.#angle)
    const [p, q] = s < 1e-7 ? [1 - u, u] : [Math.sin((1 - u) * this.#angle) / s, Math.sin(u * this.#angle) / s]
    const [x, y, z] = this.#a.map((v, i) => v * p + this.#b[i] * q)
    return {
      lon: Math.atan2(y, x),
      lat: Math.atan2(z, Math.hypot(x, y)),
      h: lerp(from.h, to.h, e),
      heading: from.heading + this.#turn * smoothstep(0.25 * (1 - this.#near), 1, e),
      pitch: flightPitch(w, e, from, to, this.#near),
      range: w,
    }
  }

  /** Vue après `t` secondes. */
  at(t) {
    const view = this.#route(t)
    const x = Math.min(1, t / this.#blend)
    if (x === 1) return view
    const left = (1 - x) ** 3
    const drift = t * left
    const k = drift * view.range
    const r = this.#rest
    view.lon += (r.east * k) / EARTH / Math.max(0.05, Math.cos(view.lat))
    view.lat = clamp(view.lat + (r.north * k) / EARTH, -1.55, 1.55)
    view.h += r.up * k
    view.heading += r.heading * drift
    view.pitch += r.pitch * drift + this.#tilt * left * (1 + 3 * x)
    return view
  }
}

/**
 * Horloge d'un voyage. Une image qui se fait attendre ne fait pas sauter la caméra : elle n'avance que d'un
 * pas ordinaire, et le retard se rattrape en accélérant à peine pendant la seconde qui suit.
 */
export class Pace {
  #usual = 0.016
  #late = 0
  #boost = 0

  step(raw) {
    const dt = Math.min(raw, clamp(this.#usual * 2.2, 0.03, 0.1))
    this.#usual += (Math.min(raw, 0.1) - this.#usual) * 0.1
    this.#late = Math.min(1.2, this.#late + raw - dt)
    this.#boost += (0.4 * clamp(this.#late / 0.3, 0, 1) - this.#boost) * (1 - Math.exp(-dt * 6))
    const extra = Math.min(this.#late, dt * this.#boost)
    this.#late -= extra
    return dt + extra
  }
}

/** Ressort sans rebond : amène `s.x` à `goal` en partant de sa vitesse actuelle `s.v`. */
export function spring(s, goal, stiffness, dt) {
  const d = s.x - goal
  const k = (s.v + stiffness * d) * dt
  const fade = Math.exp(-stiffness * dt)
  s.v = (s.v - stiffness * k) * fade
  s.x = goal + (d + k) * fade
  return s.x
}
