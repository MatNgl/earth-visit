import assert from 'node:assert/strict'
import test from 'node:test'
import { ease, flightPitch, flightTime, zoomPath } from '../src/flight.js'

const trips = {
  'orbite vers Grenoble': [2.9e6, 1.55e7, 1900],
  'Grenoble vers Dubaï': [4.9e6, 1900, 3600],
  'Paris vers Tokyo': [9.7e6, 2300, 2600],
  'La Rochelle vers le Minimes': [1500, 2300, 1800],
  'simple zoom': [0, 1.55e7, 2000],
}

for (const [name, [u, w0, w1]] of Object.entries(trips)) {
  test(`${name} : part du bon endroit, arrive au bon endroit, en 4 à 5 secondes`, () => {
    const path = zoomPath(u, w0, w1)
    const time = flightTime(path.length)
    assert.ok(time >= 4 && time <= 5, `${time} s`)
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
