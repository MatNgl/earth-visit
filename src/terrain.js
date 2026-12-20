import { Credit, Ellipsoid, Event, GeographicTilingScheme, HeightmapTerrainData, TerrainProvider } from 'cesium'
import { groundPool, wavePool } from './workers.js'

const DEG = 180 / Math.PI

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
    if (this.#pending > 64) return undefined
    this.#pending++
    const r = this.tilingScheme.tileXYToRectangle(x, y, level)
    const area = { level, west: r.west * DEG, south: r.south * DEG, east: r.east * DEG, north: r.north * DEG }
    // Près du sol, les vagues suivent les vrais contours de l'eau. Toutes les dalles doivent les recevoir, sinon
    // les raccords se voient : on attend donc, la dalle moins fine restant affichée pendant ce temps.
    const exact = level > 12 && level < 19 && Math.abs(area.north) < 84
      ? Promise.race([wavePool.run('waves', area).catch(() => undefined), new Promise((ok) => setTimeout(ok, 1500))])
      : undefined
    return Promise.all([groundPool.run('terrain', area), exact])
      .then(([{ heights, size, water }, precise]) => new HeightmapTerrainData({
        buffer: heights, width: size, height: size, waterMask: precise ?? water, childTileMask: 15,
      }))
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
