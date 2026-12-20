// Là où aucun arbre ne pousse : terrains de sport, aires de jeux, pistes, routes, voies ferrées, champs.
import { bdtopoUrl } from '../data/sources.js'
import { planetTile, vectorTile } from './buildings.js'

const CLEAR = new Set(['pitch', 'track', 'playground', 'stadium', 'farmland', 'sand', 'ice', 'golf_course', 'helipad'])
const ROAD = { motorway: 20, trunk: 17, primary: 13, secondary: 11, tertiary: 9, minor: 6, rail: 8, transit: 8, runway: 60, taxiway: 25 }

export async function clearOpenGround(ctx, x, y, size, metresPerTile, french) {
  const px = size / metresPerTile
  const lay = (layer, scale, ox, oy, use) => {
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const f = layer.feature(i)
      const width = use(f)
      if (!width) continue
      ctx.beginPath()
      for (const ring of f.loadGeometry()) ring.forEach((p, n) => ctx[n ? 'lineTo' : 'moveTo'](p.x * scale - ox, p.y * scale - oy))
      if (f.type === 3) ctx.fill('evenodd')
      ctx.lineWidth = Math.max(1, width * px)
      ctx.stroke()
    }
  }
  const jobs = [planetTile(14, x >> 1, y >> 1).then((tile) => {
    if (!tile) return
    const at = (name, use) => tile.layers[name] && lay(tile.layers[name], (size / tile.layers[name].extent) * 2, (x & 1) * size, (y & 1) * size, use)
    const area = (f) => f.type === 3 && (CLEAR.has(f.properties.class) || CLEAR.has(f.properties.subclass)) && 7
    at('landuse', area)
    at('landcover', area)
    at('aeroway', (f) => f.type === 2 && ROAD[f.properties.class])
    at('transportation', (f) => f.type === 2 && f.properties.brunnel !== 'tunnel' && ROAD[f.properties.class])
  })]
  if (french) {
    jobs.push(vectorTile(bdtopoUrl(15, x, y)).then((tile) => {
      const layer = tile?.layers.terrain_de_sport
      if (layer) lay(layer, size / layer.extent, 0, 0, (f) => f.type === 3 && 7)
    }))
  }
  // Sans cette carte, mieux vaut un quartier sans arbres que des arbres sur un terrain de foot.
  const [main] = await Promise.allSettled(jobs)
  return main.status === 'fulfilled'
}
