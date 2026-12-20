// Lit les tuiles vectorielles et renvoie des emprises de bâtiments en coordonnées de tuile [0..1].
import { VectorTile, classifyRings } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { OPENFREEMAP, bdtopoUrl } from '../data/sources.js'

let template
async function openFreeMapUrl(z, x, y) {
  template ??= fetch(OPENFREEMAP)
    .then((r) => r.json())
    .then((j) => j.tiles[0])
    .catch((e) => {
      template = undefined
      throw e
    })
  return (await template).replace('{z}', z).replace('{x}', x).replace('{y}', y)
}

const tiles = new Map()
export function vectorTile(url) {
  let hit = tiles.get(url)
  if (!hit) {
    hit = fetch(url).then(async (r) => {
      if (r.status === 404 || r.status === 204) return null
      if (!r.ok) throw new Error(`tuile ${r.status}`)
      const buf = await r.arrayBuffer()
      return buf.byteLength ? new VectorTile(new PbfReader(buf)) : null
    })
    hit.catch(() => tiles.delete(url))
    tiles.set(url, hit)
    if (tiles.size > 48) tiles.delete(tiles.keys().next().value)
  }
  return hit
}

export const planetTile = async (z, x, y) => vectorTile(await openFreeMapUrl(z, x, y))

const ringCentre = (ring) => {
  let x = 0
  let y = 0
  for (const p of ring) {
    x += p[0]
    y += p[1]
  }
  return [x / ring.length, y / ring.length]
}

function collect(layer, project, read) {
  const out = []
  if (!layer) return out
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i)
    if (feature.type !== 3) continue
    const info = read(feature.properties)
    if (!info) continue
    for (const polygon of classifyRings(feature.loadGeometry())) {
      const rings = polygon.map((ring) => {
        const pts = ring.map((p) => project(p.x, p.y))
        const [a, b] = [pts[0], pts[pts.length - 1]]
        if (a[0] === b[0] && a[1] === b[1]) pts.pop()
        return pts
      })
      if (rings[0].length < 3) continue
      const [cx, cy] = ringCentre(rings[0])
      if (cx < 0 || cy < 0 || cx >= 1 || cy >= 1) continue
      out.push({ rings: rings.filter((r) => r.length > 2), cx, cy, ...info })
    }
  }
  return out
}

/** Bâtiments de la tuile x/y au zoom 15. En France : hauteurs mesurées par l'IGN. Ailleurs : OpenStreetMap. */
export async function loadBuildings(x, y, french) {
  if (french) {
    const tile = await vectorTile(bdtopoUrl(15, x, y)).catch(() => null)
    const layer = tile?.layers.batiment
    if (layer?.length) {
      const e = layer.extent
      return collect(layer, (px, py) => [px / e, py / e], (p) => {
        if (p.etat_de_l_objet && p.etat_de_l_objet !== 'En service') return null
        return { height: Number(p.hauteur) || 0, base: 0, light: p.construction_legere === true }
      })
    }
  }
  const layer = (await planetTile(14, x >> 1, y >> 1))?.layers.building
  const e = layer?.extent
  const ox = x & 1
  const oy = y & 1
  return collect(layer, (px, py) => [(px / e) * 2 - ox, (py / e) * 2 - oy], (p) => {
    if (p.hide_3d) return null
    const height = Number(p.render_height) || 0
    // 5 m est la valeur par défaut des tuiles quand OpenStreetMap ne connaît pas la hauteur.
    return { height: height === 5 ? 0 : height, base: Number(p.render_min_height) || 0, colour: p.colour }
  })
}
