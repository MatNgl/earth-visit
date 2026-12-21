import assert from 'node:assert/strict'
import test from 'node:test'
import { seaFrame } from '../src/sea.js'

const R = Math.PI / 180

test('les vagues de deux dalles voisines se raccordent, même de tailles différentes', () => {
  const near = (a, b) => {
    const gap = Math.abs((((a - b) % 4096) + 4096) % 4096)
    assert.ok(Math.min(gap, 4096 - gap) < 0.01, `écart ${gap}`)
  }
  const big = seaFrame({ west: 2 * R, east: 2.02 * R, south: 48 * R, north: 48.02 * R }, 48 * R)
  const small = seaFrame({ west: 2.02 * R, east: 2.03 * R, south: 48.01 * R, north: 48.02 * R }, 48 * R)
  near(big.x + big.z, small.x)
  near(big.y + big.w / 2, small.y)
  assert.ok(Math.abs(big.w - 0.02 * R * 6367000) < 1e-6)
})
