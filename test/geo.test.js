import assert from 'node:assert/strict'
import test from 'node:test'
import { inFrance } from '../src/data/sources.js'
import { distance, enuProjector, formatAltitude, latToY, lonToX, xToLon, yToLat } from '../src/geo.js'
import { LANDMARKS, addLandmark } from '../src/worker/landmarks.js'
import { MeshBuilder, addBuilding, inset, isConvex, mainAxis, ringArea, simplify, toGlb } from '../src/worker/mesh.js'
import { addTree, leafColour, species } from '../src/worker/trees.js'

const uvAt = (x, y) => [x / 100, y / 100]
const build = (rings, extra = {}) => {
  const m = new MeshBuilder()
  addBuilding(m, { rings, uvAt, ground: 0, base: 0, top: 12, tint: [1, 1, 1], roof: 'pitched', seed: 0.5, ...extra })
  return m
}
/** Aire au sol des toits (type 0) : elle doit toujours égaler celle de l'emprise. */
const roofArea = (m) => {
  let area = 0
  for (let t = 0; t < m.index.length; t += 3) {
    const [a, b, c] = [m.index[t], m.index[t + 1], m.index[t + 2]]
    if (m.facade[a * 4 + 2] !== 0) continue
    const p = (i) => [m.position[i * 3], m.position[i * 3 + 1]]
    const [A, B, C] = [p(a), p(b), p(c)]
    area += Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1])) / 2
  }
  return area
}

test('les coordonnées de tuile font l’aller-retour', () => {
  assert.ok(Math.abs(xToLon(lonToX(5.7245, 15), 15) - 5.7245) < 1e-9)
  assert.ok(Math.abs(yToLat(latToY(45.1885, 15), 15) - 45.1885) < 1e-9)
})

test('la projection locale mesure des mètres', () => {
  const enu = enuProjector(5.72, 45.18, 210)
  const [e, n, u] = enu(5.73, 45.19, 260)
  assert.ok(Math.abs(Math.hypot(e, n) - distance(5.72, 45.18, 5.73, 45.19)) < 6)
  assert.ok(Math.abs(u - 50) < 0.3)
})

test('la France est reconnue, ses voisins non', () => {
  for (const [lon, lat] of [[5.72, 45.19], [-1.15, 46.16], [2.35, 48.86], [8.74, 41.92], [7.27, 43.7]]) assert.ok(inFrance(lon, lat), `${lon},${lat}`)
  for (const [lon, lat] of [[6.14, 46.2], [55.3, 25.2], [4.35, 50.85], [7.42, 43.73 + 0.2], [1.52, 42.5]]) assert.ok(!inFrance(lon, lat), `${lon},${lat}`)
})

test('l’altitude est lisible', () => {
  assert.equal(formatAltitude(347), '345 m')
  assert.equal(formatAltitude(1234), '1,2 km')
  assert.equal(formatAltitude(408000), '408 km')
})

test('un rectangle reçoit un toit en pente qui couvre toute l’emprise', () => {
  const ring = [[0, 0], [10, 0], [20, 0], [20, 10], [0, 10]]
  assert.equal(simplify(ring).length, 4)
  assert.ok(isConvex(simplify(ring)))
  assert.ok(Math.abs(mainAxis(ring).width - 10) < 1e-9)
  const m = build([ring])
  assert.ok(Math.abs(roofArea(m) - 200) < 0.5)
  const tops = m.position.filter((_, i) => i % 3 === 2)
  assert.ok(Math.abs(Math.max(...tops) - 12) < 1e-9)
})

test('une emprise avec cour garde un toit plat troué', () => {
  const m = build([[[0, 0], [30, 0], [30, 30], [0, 30]], [[10, 10], [10, 20], [20, 20], [20, 10]]])
  assert.ok(Math.abs(roofArea(m) - 800) < 1e-6)
})

test('le fichier glTF produit est cohérent', () => {
  const m = build([[[0, 0], [20, 0], [20, 10], [0, 10]]])
  for (const kind of ['broad', 'conifer', 'poplar', 'palm', 'bush']) addTree(m, { x: 30, y: 5, ground: 0, size: 3, kind, tint: [0.2, 0.4, 0.2], seed: 0.3, rich: true })
  const glb = toGlb(m, new Uint8Array([1, 2, 3]))
  const dv = new DataView(glb.buffer)
  assert.equal(dv.getUint32(0, true), 0x46546c67)
  assert.equal(dv.getUint32(8, true), glb.length)
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + dv.getUint32(12, true))))
  assert.equal(json.accessors[0].count, m.position.length / 3)
  assert.ok(Math.max(...m.index) < json.accessors[0].count)
  for (const v of json.bufferViews) assert.equal(v.byteOffset % 4, 0)
})

test('chaque monument a sa hauteur réelle et une géométrie saine', () => {
  for (const mark of LANDMARKS) {
    const m = new MeshBuilder()
    addLandmark(m, mark, 0, 0, 0, () => 0)
    const top = m.position.reduce((h, v, i) => (i % 3 === 2 ? Math.max(h, v) : h), 0)
    if (mark.height) assert.ok(Math.abs(top - mark.height) < 2, `${mark.name} : ${top} m`)
    assert.ok(![...m.position, ...m.normal].some(Number.isNaN), mark.name)
    assert.ok(m.index.every((i) => i < m.position.length / 3), mark.name)
  }
})

test('les combles couvrent l’emprise sans la dépasser', () => {
  const ring = [[0, 0], [30, 0], [30, 12], [16, 12], [16, 26], [0, 26]]
  const small = inset(ring, 1.5)
  assert.ok(small && ringArea(small) > 0 && ringArea(small) < ringArea(ring))
  assert.equal(inset([[0, 0], [30, 0], [30, 2], [0, 2]], 1.5), null)
})

test('les espèces suivent le climat', () => {
  const share = (lat, alt, arid, kind) => Array.from({ length: 200 }, (_, i) => species(lat, alt, arid, i / 200)).filter((k) => k === kind).length / 200
  assert.ok(share(46, 1800, false, 'conifer') > 0.8)
  assert.ok(share(46, 100, false, 'conifer') < 0.2)
  assert.ok(share(25, 5, true, 'palm') >= 0.5)
  assert.equal(share(46, 100, false, 'palm'), 0)
})

test('le feuillage reste vert, même dans une ombre bleutée de la photo', () => {
  for (const kind of ['broad', 'conifer', 'poplar', 'palm', 'bush']) {
    for (const pixel of [[0.1, 0.25, 0.3], [0.3, 0.33, 0.2], [0.12, 0.16, 0.15]]) {
      for (let i = 0; i < 20; i++) {
        const [r, g, b] = leafColour(pixel, kind, i / 20)
        assert.ok(g >= r * 0.95 && g > b * 1.3, `${kind} ${[r, g, b]}`)
      }
    }
  }
})
