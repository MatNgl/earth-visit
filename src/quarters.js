// Choix des quartiers à charger, à montrer et à retirer. Fonctions pures, testées sans navigateur.

/** Vague qui fait sortir la ville de terre : vitesse et largeur du front, en mètres. */
export const WAVE = { speed: 950, width: 480 }

/** Position d'un centre dans le repère d'une tuile, et distances au point le plus proche et le plus lointain de celle-ci. */
export function tileSpan(x, y, fx, fy, size) {
  const [dx, dy] = [(fx - x - 0.5) * size, (y + 0.5 - fy) * size]
  const [ax, ay] = [Math.abs(dx), Math.abs(dy)]
  const half = size / 2
  return {
    x: dx,
    y: dy,
    near: Math.hypot(Math.max(0, ax - half), Math.max(0, ay - half)),
    far: Math.hypot(ax + half, ay + half),
  }
}

/** Ordre de construction : combler les trous proches, puis affiner, puis compléter au loin. `d` : distance en mètres. */
export function byUrgency(list, reach) {
  const rank = (w) => (w.has ? 1 : w.d < reach ? 0 : 2)
  return list.sort((a, b) => rank(a) - rank(b) || a.d - b.d)
}

/** Quartiers en trop, les plus lointains d'abord. `extra` : [distance, clé] des quartiers qu'on ne demande plus. */
export function toRetire(extra, total, limit, forget) {
  const far = extra.sort((a, b) => b[0] - a[0])
  return far.filter(([d], i) => d > forget || total - i > limit).map(([, key]) => key)
}
