import { Credit, Ellipsoid, Event, GeographicTilingScheme, HeightmapTerrainData, TerrainProvider } from 'cesium'
import { groundPool, wavePool } from './workers.js'

const DEG = 180 / Math.PI

/** Contour exact de l'eau d'une dalle. Une carte qui n'a pas répondu est redemandée une fois. */
async function shoreline(area) {
  const ask = () => wavePool.run('waves', area).catch(() => undefined)
  const first = await ask()
  if (first) return first
  await new Promise((r) => setTimeout(r, 3000))
  return ask()
}

/** Relief mondial pour Cesium, calculé dans un worker à partir de tuiles d'altitude ouvertes. */
export class OpenTerrain {
  tilingScheme = new GeographicTilingScheme()
  errorEvent = new Event()
  credit = new Credit('Relief : © Mapterhorn', true)
  hasWaterMask = true
  hasVertexNormals = false
  availability = undefined
  #pending = 0
  #rootError = TerrainProvider.getEstimatedLevelZeroGeometricErrorForAHeightmap(Ellipsoid.WGS84, 65, 2)

  requestTileGeometry(x, y, level) {
    // Peu de dalles à la fois : au-delà, elles se terminent en rafale et l'image saute.
    if (this.#pending > 14) return undefined
    this.#pending++
    const r = this.tilingScheme.tileXYToRectangle(x, y, level)
    const area = { level, west: r.west * DEG, south: r.south * DEG, east: r.east * DEG, north: r.north * DEG }
    // Près du sol, les vagues suivent les vrais contours de l'eau. Ils n'ont pas à retarder le relief : la dalle les
    // reçoit dès qu'ils sont prêts, même plusieurs secondes après (voir sea.js).
    const exact = level > 12 && level < 19 && Math.abs(area.north) < 84 ? shoreline(area) : undefined
    return groundPool.run('terrain', area)
      .then(({ heights, size, water }) => {
        const data = new HeightmapTerrainData({ buffer: heights, width: size, height: size, waterMask: water, childTileMask: 15 })
        exact?.then((bytes) => {
          if (bytes) data.shore = { bytes, known: bytes.length === 1 && water.length === 1 && bytes[0] === water[0] }
        })
        return data
      })
      .finally(() => this.#pending--)
  }

  getLevelMaximumGeometricError(level) {
    return this.#rootError / (1 << level)
  }

  getTileDataAvailable(_x, _y, level) {
    return level < 18
  }

  loadTileDataAvailability() {
    return undefined
  }
}
