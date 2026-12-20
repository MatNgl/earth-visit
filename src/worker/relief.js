// Grille polaire d'un morceau de relief, lue par la page pour y poser la caméra et le regard.

/** Resserre les anneaux vers le centre, là où se trouve le sommet. */
export const SPREAD = 1.15

/** Altitude du disque à une position locale (mètres est/nord), ou null hors du disque. */
export function reliefHeight({ heights, rings, sides, radius }, x, y) {
  const r = Math.hypot(x, y)
  if (r >= radius) return null
  const fi = (r / radius) ** (1 / SPREAD) * rings
  const fk = ((Math.atan2(x, y) / (2 * Math.PI) + 1) % 1) * sides
  const i = Math.min(rings - 1, Math.floor(fi))
  const k = Math.floor(fk) % sides
  const q = (k + 1) % sides
  const [s, t] = [fi - i, fk - Math.floor(fk)]
  const row = (j) => heights[j * sides + k] * (1 - t) + heights[j * sides + q] * t
  return row(i) * (1 - s) + row(i + 1) * s
}
