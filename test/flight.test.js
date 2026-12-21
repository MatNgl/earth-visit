import assert from 'node:assert/strict'
import test from 'node:test'
import { ease, Flight, flightPitch, flightTime, nearness, Pace, spring, zoomPath } from '../src/flight.js'
import { RAD, toEcef } from '../src/geo.js'

const trips = {
  'orbite vers Grenoble': [2.9e6, 1.55e7, 1900, 4, 5],
  'Grenoble vers Dubaï': [4.9e6, 1900, 3600, 4, 5],
  'Paris vers Tokyo': [9.7e6, 2300, 2600, 4, 5],
  'simple zoom depuis l’orbite': [0, 1.55e7, 2000, 4, 5],
  'La Rochelle vers les Minimes': [1500, 2300, 1800, 1.6, 2.4],
  'deux rues voisines': [300, 900, 900, 1.6, 2],
  'rue Lepic vers Bastille': [4500, 900, 900, 2.2, 3.4],
  'sur place': [0, 900, 900, 1.6, 2],
}

for (const [name, [u, w0, w1, min, max]] of Object.entries(trips)) {
  test(`${name} : part du bon endroit, arrive au bon endroit, en ${min} à ${max} secondes`, () => {
    const near = nearness(u, w0, w1)
    const path = zoomPath(u, w0, w1, near ? 0.8 : 1.25)
    const time = flightTime(path.length, near)
    assert.ok(time >= min && time <= max, `${time} s`)
    assert.ok(Math.abs(path.at(0).w / w0 - 1) < 1e-6)
    assert.ok(Math.abs(path.at(path.length).w / w1 - 1) < 1e-3)
    if (u) assert.ok(path.at(0).u < 1e-6 && path.at(path.length).u > 0.9999)
    let before = -1
    for (let i = 0; i <= 50; i++) {
      const p = path.at(path.length * ease(i / 50))
      assert.ok(Number.isFinite(p.w) && p.w > 0)
      assert.ok(p.u >= before - 1e-9)
      before = p.u
    }
  })
}

test('l’inclinaison est exacte aux deux bouts et verticale en altitude', () => {
  const from = { range: 1900, pitch: -0.2 }
  const to = { range: 3600, pitch: -0.3 }
  assert.ok(Math.abs(flightPitch(1900, 0, from, to) + 0.2) < 1e-9)
  assert.ok(Math.abs(flightPitch(3600, 1, from, to) + 0.3) < 1e-9)
  assert.ok(Math.abs(flightPitch(3e6, 0.5, from, to) + Math.PI / 2) < 1e-9)
})

test('l’avancement part et arrive à l’arrêt, sauf élan acquis', () => {
  for (const slope of [0, 1.2, 2.5]) {
    assert.ok(Math.abs(ease(0, slope)) < 1e-12 && Math.abs(ease(1, slope) - 1) < 1e-9)
    assert.ok(Math.abs(ease(1e-5, slope) / 1e-5 - slope) < 1e-2)
    assert.ok((1 - ease(1 - 1e-4, slope)) / 1e-4 < 1e-2)
    for (let i = 1; i <= 100; i++) assert.ok(ease(i / 100, slope) >= ease((i - 1) / 100, slope) - 1e-12)
  }
})

// --- Continuité du mouvement réel de la caméra --------------------------------

const place = (lat, lon, heading, pitch, range, h = 0) => ({ lat: lat * RAD, lon: lon * RAD, heading: heading * RAD, pitch: pitch * RAD, range, h })
const GRENOBLE = place(45.1925, 5.7255, 10, -11, 1900, 215)
const PARIS = place(48.8584, 2.2945, 128, -21, 2300, 35)
const NEW_YORK = place(40.7095, -74.011, 22, -19, 2900, 3)
const LEPIC = place(48.8867, 2.3335, 128, -28, 900, 80)
const BASTILLE = place(48.8532, 2.3692, 128, -28, 900, 35)
const ORBIT = place(24, -12, 0, -90, 1.55e7)

/** Position et regard de la caméra, dans le repère terrestre. */
function eye({ lat, lon, heading, pitch, range, h }) {
  const t = toEcef(lon / RAD, lat / RAD, h, [])
  const [sl, cl, sp, cp] = [Math.sin(lon), Math.cos(lon), Math.sin(lat), Math.cos(lat)]
  const [e, n, u] = [Math.sin(heading) * Math.cos(pitch), Math.cos(heading) * Math.cos(pitch), Math.sin(pitch)]
  const d = [-sl * e - sp * cl * n + cp * cl * u, cl * e - sp * sl * n + cp * sl * u, cp * n + sp * u]
  return { p: t.map((v, i) => v - d[i] * range), d }
}
const gap = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]))

/** Mouvement de la caméra entre deux vues proches, comme le mesure rig.js. */
function speedOf(a, b, dt) {
  const closer = (b.range - a.range) / b.range / dt
  const c = Math.cos(b.pitch)
  return {
    east: ((b.lon - a.lon) * Math.cos(b.lat) * 6371000) / b.range / dt - Math.sin(b.heading) * c * closer,
    north: ((b.lat - a.lat) * 6371000) / b.range / dt - Math.cos(b.heading) * c * closer,
    up: (b.h - a.h) / b.range / dt - Math.sin(b.pitch) * closer,
    heading: (b.heading - a.heading) / dt, pitch: (b.pitch - a.pitch) / dt,
  }
}

const tours = { 'Grenoble > Paris': [GRENOBLE, PARIS], 'Paris > New York': [PARIS, NEW_YORK], 'Lepic > Bastille': [LEPIC, BASTILLE], 'orbite > Grenoble': [ORBIT, GRENOBLE] }

for (const [name, [from, to]] of Object.entries(tours)) {
  test(`${name} : la caméra quitte et atteint exactement les deux vues, sans secousse`, () => {
    const flight = new Flight(from, to)
    assert.ok(gap(eye(flight.at(0)).p, eye(from).p) < from.range * 1e-6)
    assert.ok(gap(eye(flight.at(flight.seconds)).p, eye(to).p) < to.range * 2e-4)
    assert.ok(gap(eye(flight.at(0)).d, eye(from).d) < 1e-6)
    assert.ok(gap(eye(flight.at(flight.seconds)).d, eye(to).d) < 1e-6)
    // Déplacement à l'écran d'une image à la suivante : jamais de saut, à 60 images par seconde.
    const dt = 1 / 60
    let last = 0
    for (let t = dt; t <= flight.seconds; t += dt) {
      const [a, b] = [flight.at(t - dt), flight.at(t)]
      const move = gap(eye(a).p, eye(b).p) / a.range + gap(eye(a).d, eye(b).d)
      assert.ok(Math.abs(move - last) < 0.02, `${name} à ${t.toFixed(2)} s : ${last} puis ${move}`)
      last = move
    }
  })
}

test('un trajet de quartier ne recule presque pas et ne passe pas à la verticale', () => {
  const flight = new Flight(LEPIC, BASTILLE)
  for (let t = 0; t <= flight.seconds; t += 0.05) {
    const v = flight.at(t)
    assert.ok(v.range < 2100 && v.pitch > -0.75, `${v.range} m, ${v.pitch}`)
  }
})

for (const [name, at] of [['au décollage', 0.5], ['en altitude', 2], ['à l’approche', 3.4]]) {
  test(`changer de destination ${name} ne casse pas l’élan`, () => {
    const first = new Flight(GRENOBLE, PARIS)
    const step = 1e-3
    const now = first.at(at)
    const speed = speedOf(first.at(at - step), now, step)
    for (const to of [NEW_YORK, GRENOBLE, BASTILLE]) {
      const next = new Flight(now, to, speed)
      assert.ok(gap(eye(next.at(0)).p, eye(now).p) < now.range * 1e-6)
      const before = eye(first.at(at - step))
      const [here, after] = [eye(now), eye(next.at(step))]
      const v0 = here.p.map((v, i) => (v - before.p[i]) / step / now.range)
      const v1 = after.p.map((v, i) => (v - here.p[i]) / step / now.range)
      assert.ok(gap(v0, v1) < 0.12, `vitesse ${Math.hypot(...v0)} puis ${Math.hypot(...v1)}, écart ${gap(v0, v1)}`)
      assert.ok(gap(here.d.map((v, i) => (v - before.d[i]) / step), after.d.map((v, i) => (v - here.d[i]) / step)) < 0.05)
      assert.ok(gap(eye(next.at(next.seconds)).p, eye(to).p) < to.range * 2e-4)
    }
  })
}

// --- Horloge et ressort -------------------------------------------------------

test('une image longue ne fait pas sauter la caméra, et le retard est rattrapé', () => {
  const pace = new Pace()
  for (let i = 0; i < 60; i++) assert.ok(Math.abs(pace.step(1 / 120) - 1 / 120) < 1e-9)
  let real = 0.6
  let seen = pace.step(0.6)
  assert.ok(seen <= 0.034, `${seen} s d’un coup`)
  while (real < 3) {
    const dt = pace.step(1 / 120)
    assert.ok(dt <= (1 / 120) * 1.41)
    real += 1 / 120
    seen += dt
  }
  assert.ok(real - seen < 0.05, `retard restant ${real - seen}`)
})

test('sur une machine lente, le voyage garde sa durée réelle', () => {
  const pace = new Pace()
  let [real, seen] = [0, 0]
  while (seen < 4.7) {
    seen += pace.step(0.066)
    real += 0.066
  }
  assert.ok(real < 5, `${real} s`)
})

test('le ressort rejoint sa cible sans la dépasser', () => {
  const s = { x: 0, v: 0 }
  let before = 0
  for (let i = 0; i < 200; i++) {
    spring(s, 10, 6, 1 / 60)
    assert.ok(s.x >= before && s.x <= 10)
    before = s.x
  }
  assert.ok(10 - s.x < 0.01)
})
