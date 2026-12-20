import { bordersAround, communeAt } from './borders.js'
import { buildChunk } from './chunk.js'
import { DEM_MAX, heightSampler, terrainTile } from './heights.js'
import { buildPiece } from './pieces.js'
import { placesAround } from './places.js'
import { primeWaves, waterTile, waveMask } from './water.js'

const jobs = {
  terrain: terrainTile,
  chunk: buildChunk,
  places: placesAround,
  water: waterTile,
  waves: waveMask,
  prime: primeWaves,
  borders: bordersAround,
  commune: communeAt,
  piece: buildPiece,
  async heights({ points, z = DEM_MAX }) {
    return Promise.all(points.map(async ([lon, lat]) => Math.max(0, (await heightSampler(lon, lat, lon, lat, z))(lon, lat))))
  },
}

self.onmessage = async ({ data: { id, job, args } }) => {
  try {
    const result = await jobs[job](args)
    const transfer = [result?.buffer, result?.heights?.buffer, result?.water?.buffer, result?.glb?.buffer, result?.roofs?.buffer, result?.bitmap].filter(Boolean)
    self.postMessage({ id, result }, transfer)
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) })
  }
}
