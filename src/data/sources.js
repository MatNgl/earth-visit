// Toutes les sources de données publiques, utilisées par la page et par les workers.

const IGN_WMTS =
  'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS' +
  '&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM'

export const esriUrl = (z, x, y) =>
  `https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`

export const ignUrl = (z, x, y) => `${IGN_WMTS}&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}`

export const demUrl = (z, x, y) =>
  `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`

export const bdtopoUrl = (z, x, y) => `https://data.geopf.fr/tms/1.0.0/BDTOPO/${z}/${x}/${y}.pbf`

export const OPENFREEMAP = 'https://tiles.openfreemap.org/planet'

export const NIGHT_URL =
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png'

// Contour volontairement un peu rentré : au-delà, les orthophotos de l'IGN s'arrêtent net.
const METROPOLE = [
  [-5.4, 48.7], [-4.9, 47.8], [-3.5, 47.0], [-2.6, 46.3], [-1.9, 45.5], [-1.9, 43.45], [-1.55, 43.3],
  [-0.75, 42.99], [0.65, 42.74], [1.4, 42.64], [2.0, 42.46], [2.7, 42.44], [3.2, 42.45], [3.6, 43.0],
  [4.8, 43.1], [6.2, 42.85], [7.0, 43.3], [7.49, 43.72], [7.4, 43.87], [6.98, 44.2], [6.82, 44.5],
  [6.95, 44.8], [6.7, 45.1], [7.05, 45.3], [6.9, 45.6], [6.82, 45.83], [6.8, 46.1], [6.75, 46.39],
  [6.35, 46.36], [6.25, 46.2], [6.1, 46.1], [5.97, 46.12], [6.05, 46.38], [6.1, 46.55], [6.42, 46.9],
  [6.83, 47.15], [6.9, 47.35], [7.0, 47.5], [7.5, 47.52], [7.53, 47.62], [7.56, 48.1], [7.73, 48.5],
  [8.05, 48.95], [7.4, 49.1], [6.6, 49.15], [6.3, 49.43], [5.8, 49.48], [5.4, 49.52], [4.9, 49.73],
  [4.2, 49.92], [4.05, 50.22], [3.6, 50.35], [3.15, 50.7], [2.6, 50.75], [2.5, 51.04], [1.7, 51.0],
  [1.5, 50.3], [0.0, 49.8], [-1.2, 49.8], [-2.0, 49.75], [-2.0, 48.85], [-3.2, 49.0],
]

export function inFrance(lon, lat) {
  if (lon > 8.5 && lon < 9.6 && lat > 41.3 && lat < 43.1) return true
  let inside = false
  for (let i = 0, j = METROPOLE.length - 1; i < METROPOLE.length; j = i++) {
    const [xi, yi] = METROPOLE[i]
    const [xj, yj] = METROPOLE[j]
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
