// Carte grossière des hauteurs bâties d'un quartier : la caméra s'en sert pour ne jamais entrer dans un immeuble.
export const CELLS = 128
const STEP = 4 // mètres par niveau de gris

export function roofMap(shapes, metresPerTile) {
  const ctx = new OffscreenCanvas(CELLS, CELLS).getContext('2d', { willReadFrequently: true })
  ctx.globalCompositeOperation = 'lighten'
  ctx.lineWidth = 1.6
  for (const { ring, disc, height } of shapes) {
    const v = Math.min(255, Math.ceil(height / STEP))
    ctx.fillStyle = ctx.strokeStyle = `rgb(${v} 0 0)`
    ctx.beginPath()
    if (disc) ctx.arc(disc[0] * CELLS, disc[1] * CELLS, (disc[2] / metresPerTile) * CELLS, 0, Math.PI * 2)
    else ring.forEach(([u, w], i) => ctx[i ? 'lineTo' : 'moveTo'](u * CELLS, w * CELLS))
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
  const px = ctx.getImageData(0, 0, CELLS, CELLS).data
  const out = new Uint16Array(CELLS * CELLS)
  for (let i = 0; i < out.length; i++) out[i] = px[i * 4] * STEP
  return out
}
