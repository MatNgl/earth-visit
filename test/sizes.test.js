import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { feature } from 'topojson-client'
import { SIZES } from '../src/data/sizes.js'
import { distance, enuProjector } from '../src/geo.js'
import { capOf, formatArea, formatHeight, formatRatio, framed, growth, keyOf, lineUp, travel, veil, viewRange } from '../src/lineup.js'
import { countryMesh, equalArea, landmarkMesh, reliefMesh } from '../src/worker/pieces.js'
import { reliefHeight } from '../src/worker/relief.js'

const world = JSON.parse(readFileSync(new URL('../node_modules/world-atlas/countries-50m.json', import.meta.url)))
const country = (name) => {
  const { id, keep } = SIZES.country.find((c) => c.name === name)
  const { type, coordinates } = feature(world, world.objects.countries.geometries.find((g) => g.id === id)).geometry
  return countryMesh(type === 'Polygon' ? [coordinates] : coordinates, keep)
}
const near = (a, b, tolerance, what) => assert.ok(Math.abs(a / b - 1) < tolerance, `${what} : ${a} au lieu de ${b}`)

test('chaque monument du catalogue a la hauteur annoncée, à 3 % près', () => {
  for (const { name, height, radius } of SIZES.landmark) {
    const built = landmarkMesh(name)
    near(built.high, height, 0.03, name)
    assert.ok(Math.abs(built.radius - radius) <= 1, `emprise de ${name}`)
  }
})

test('la surface des pays correspond aux chiffres publiés, à 3 % près', () => {
  // Surfaces totales publiées, en km² (France : métropole ; Inde : territoire administré, sans les zones revendiquées).
  const known = { France: 551500, Suisse: 41285, Allemagne: 357600, Brésil: 8515800, Australie: 7688000, Inde: 3166000, Islande: 103000, Madagascar: 587000, Algérie: 2381700, Japon: 377900 }
  for (const name in known) near(country(name).area / 1e6, known[name], 0.03, name)
})

test('le solide d’un pays garde ses vraies distances', () => {
  const shape = country('France')
  const m = shape.build(() => [0, 0])
  let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity]
  for (let i = 0; i < m.position.length; i += 3) {
    west = Math.min(west, m.position[i]); east = Math.max(east, m.position[i])
    south = Math.min(south, m.position[i + 1]); north = Math.max(north, m.position[i + 1])
  }
  // De Dunkerque à l'extrême sud de la Corse, et de Ouessant à la côte est de la Corse.
  near(north - south, distance(2.5, 51.09, 2.5, 41.37), 0.03, 'nord-sud')
  assert.ok(east - west > 1000000 && east - west < 1140000)
  // Aire des triangles du dessus : la triangulation ne perd ni n'ajoute de terrain.
  let area = 0
  for (let t = 0; t < m.index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => m.index[t + k])
    if (m.facade[a * 4 + 2] !== 0) continue
    const p = (i) => m.position.slice(i * 3, i * 3 + 3)
    const [A, B, C] = [p(a), p(b), p(c)]
    const [u, v] = [B.map((k, i) => k - A[i]), C.map((k, i) => k - A[i])]
    area += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
  }
  near(area, shape.area, 0.01, 'triangles')
})

test('les pays du catalogue existent tous et restent entiers de part et d’autre du 180e méridien', () => {
  for (const { name, area, radius } of SIZES.country) {
    const shape = country(name)
    near(shape.area, area, 0.005, name)
    near(shape.radius, radius, 0.005, name)
  }
  const russia = country('Russie')
  assert.ok(russia.box[2] - russia.box[0] < 180)
  near(russia.area / 1e6, 17098000, 0.03, 'Russie')
})

test('la projection équivalente fait l’aller-retour', () => {
  const p = equalArea(96, 62)
  for (const q of [[30, 60], [179, 70], [100, 50], [96, 62]]) {
    const r = p.from(p.to(q))
    assert.ok(distance(...q, ...r) < 1, `${q} → ${r}`)
  }
})

test('un morceau de relief garde son altitude, sa largeur et son sommet', () => {
  const spot = { lon: 86.925, lat: 27.9881, radius: 10000, rings: 60, sides: 120 }
  const cone = (lon, lat) => 8849 - distance(lon, lat, spot.lon, spot.lat) * 0.4
  const { mesh, heights, low, high } = reliefMesh(spot, cone, () => [0, 0])
  assert.equal(Math.round(high), 8849)
  near(low, 4849, 0.01, 'base')
  const top = Math.max(...mesh.position.filter((_, i) => i % 3 === 2))
  near(top, 8849, 0.001, 'sommet')
  near(Math.max(...mesh.position.filter((_, i) => i % 3 === 0)), 10000, 0.005, 'rayon')
  for (let i = 0; i < 61 * 120; i++) assert.ok(mesh.normal[i * 3 + 2] > 0.5)
  const grid = { heights, ...spot }
  near(reliefHeight(grid, 3000, -4000), 8849 - 5000 * 0.4, 0.002, 'lecture')
  assert.equal(reliefHeight(grid, 9000, 9000), null)
})

test('la rangée aligne les bords avant sans chevauchement', () => {
  const sizes = [{ radius: 10000 }, { radius: 115 }, { radius: 14000 }]
  const at = { lon: 2.2945, lat: 48.8584, heading: 2.2 }
  const enu = enuProjector(at.lon, at.lat)
  const spots = lineUp(sizes, at, {}).map(([lon, lat]) => {
    const [x, y] = enu(lon, lat, 0)
    return [x * Math.cos(at.heading) - y * Math.sin(at.heading), x * Math.sin(at.heading) + y * Math.cos(at.heading)]
  })
  for (let i = 0; i < 3; i++) {
    // Terre ellipsoïdale contre sphère : quelques mètres d'écart sur des dizaines de kilomètres.
    assert.ok(Math.abs(spots[i][1] - sizes[i].radius * 1.08) < 60, `profondeur ${spots[i][1]}`)
    if (i) assert.ok(spots[i][0] - spots[i - 1][0] > sizes[i].radius + sizes[i - 1].radius)
  }
  near(distance(2, 48, ...travel(2, 48, 1, 50000)), 50000, 0.001, 'trajet')
  assert.ok(viewRange({ width: 20000, height: 8849, depth: 10000 }, 0.46, 1.05) > viewRange({ width: 20000, height: 8849, depth: 10000 }, 1.6, 1.05))
})

test('une longue rangée de pays reste du côté visible de la Terre', () => {
  const sizes = [{ radius: 789000 }, { radius: 2537000 }, { radius: 4269000 }, { radius: 3261000 }]
  const spots = lineUp(sizes, { lon: -12, lat: 24, heading: 0 }, { centred: true }).map(([lon, lat], i) => ({ lon, lat, ...sizes[i] }))
  const cap = capOf(spots)
  assert.ok(cap.angle < 1.4, `ouverture ${cap.angle}`)
  const alone = capOf([{ lon: 2, lat: 47, radius: 789000 }])
  near(alone.angle, 789 / 6371, 0.01, 'calotte')
  near(alone.lat, 47, 0.001, 'latitude')
})

test('les mesures s’écrivent à la française', () => {
  assert.equal(formatHeight(8849).replace(/\s/g, ' '), '8 849 m')
  assert.equal(formatArea(5.4831e11).replace(/\s/g, ' '), '548 000 km²')
  assert.equal(formatRatio(26.8), '27')
  assert.equal(formatRatio(1.84), '1,8')
})

test('chaque élément du catalogue a son identité, et un homonyme lointain la sienne', () => {
  const keys = Object.values(SIZES).flat().map(keyOf)
  assert.equal(new Set(keys).size, keys.length)
  const peak = { type: 'relief', name: 'Aiguille Noire', lat: 45.8, lon: 6.9 }
  assert.equal(keyOf(peak), keyOf({ ...peak, height: 12 }))
  assert.notEqual(keyOf(peak), keyOf({ ...peak, lat: 44.1 }))
})

test('un élément sort de terre, y rentre plus vite, et peut changer d’avis en route', () => {
  const run = (grow, up, seconds) => {
    for (let i = 0; i < seconds * 60; i++) grow = growth(grow, up, 1 / 60)
    return grow
  }
  assert.ok(run(0, true, 1) < 1)
  assert.equal(run(0, true, 1.4), 1)
  assert.equal(run(1, false, 0.65), 0)
  const half = run(1, false, 0.3)
  assert.ok(half > 0.4 && half < 0.6)
  assert.ok(Math.abs(growth(half, true, 1 / 60) - half) < 0.02)
  assert.equal(growth(0.2, true, 100), 1)
  assert.equal(veil(0.5), 0)
  assert.equal(veil(1), 1)
})

test('un groupe n’est bien cadré que si tous ses points sont dans le cadre', () => {
  const box = { left: 370, right: 1430, top: 50, bottom: 840 }
  assert.ok(framed([{ x: 400, y: 60 }, { x: 1400, y: 800 }], box))
  assert.ok(!framed([{ x: 400, y: 60 }, { x: 200, y: 800 }], box))
  assert.ok(!framed([{ x: 400, y: 60 }, null], box))
})

test('replié, un relief ou un pays ne dépasse plus de la Terre', () => {
  // Le programme graphique abaisse chaque point de facade.y : le dessus doit finir sur le globe ou dessous.
  const R = 6371000
  const left = (m) => {
    let most = -Infinity
    for (let i = 0; i < m.position.length / 3; i++) {
      const [x, y, z] = m.position.slice(i * 3, i * 3 + 3)
      most = Math.max(most, z - Math.max(0, m.facade[i * 4 + 1]) + (x * x + y * y) / (2 * R))
    }
    return most
  }
  const { mesh } = reliefMesh({ lon: -155, lat: 19.8, radius: 30000, rings: 20, sides: 40 }, () => 3000, () => [0, 0])
  assert.ok(left(mesh) < 8 + 30000 * 0.001, `relief : ${left(mesh)} m`)
  assert.ok(left(country('Suisse').build(() => [0, 0])) < 60)
})
