// Trajectoire d'un voyage : la Terre recule s'il le faut, tourne, puis grossit vers la destination.
// Interpolation « zoom et déplacement » de van Wijk et Nuij : vitesse perçue constante, sans à-coup.
import { clamp, lerp, smoothstep } from './geo.js'

const RHO = 1.25

/** `u1` : distance au sol en mètres ; `w0`, `w1` : distances de vue au départ et à l'arrivée. */
export function zoomPath(u1, w0, w1) {
  const r2 = RHO * RHO
  if (u1 < 1) {
    const k = w1 < w0 ? -1 : 1
    const length = Math.abs(Math.log(w1 / w0)) / RHO
    return { length, at: (s) => ({ u: 0, w: w0 * Math.exp(k * RHO * s) }) }
  }
  const b = (w, sign) => (w1 * w1 - w0 * w0 + sign * r2 * r2 * u1 * u1) / (2 * w * r2 * u1)
  const r = (v) => Math.log(Math.sqrt(v * v + 1) - v)
  const [r0, r1] = [r(b(w0, 1)), r(b(w1, -1))]
  const length = (r1 - r0) / RHO
  return {
    length,
    at: (s) => {
      const c = Math.cosh(r0)
      return {
        u: clamp((w0 / (r2 * u1)) * (c * Math.tanh(RHO * s + r0) - Math.sinh(r0)), 0, 1),
        w: (w0 * c) / Math.cosh(RHO * s + r0),
      }
    },
  }
}

/** Entre 4 et 4,7 secondes, selon l'ampleur du voyage. */
export const flightTime = (length) => clamp(3.9 + length * 0.11, 4, 4.7)

/** Départ franc, arrivée très douce : on a le temps de voir la destination approcher. */
export const ease = (t) => {
  const a = t * t * t * (t * (t * 6 - 15) + 10)
  return lerp(a, 1 - (1 - t) ** 3, 0.35)
}

/** Inclinaison en route : à la verticale en altitude, rasante seulement près du sol. */
export function flightPitch(range, e, from, to) {
  const low = Math.max(from.range < 90000 ? from.range : 0, to.range, 1000)
  const near = 1 - smoothstep(Math.log(low), Math.log(low * 22), Math.log(range))
  return lerp(-Math.PI / 2, lerp(from.pitch, to.pitch, e), near)
}
