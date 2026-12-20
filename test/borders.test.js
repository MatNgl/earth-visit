import assert from 'node:assert/strict'
import test from 'node:test'
import { clipToTile, densify } from '../src/worker/borders.js'

test('une limite est coupée exactement au bord de la tuile', () => {
  assert.deepEqual(clipToTile([[-0.5, 0.5], [0.5, 0.5], [1.5, 0.5]]), [[[0, 0.5], [0.5, 0.5], [1, 0.5]]])
  assert.deepEqual(clipToTile([[2, 2], [3, 3]]), [])
  // Une ligne qui sort puis revient donne deux morceaux distincts.
  assert.equal(clipToTile([[0.5, 0.5], [1.5, 0.5], [1.5, 0.8], [0.5, 0.8]]).length, 2)
})

test('les points ajoutés restent sur la ligne et gardent ses extrémités', () => {
  const line = densify([[0, 0], [1, 0.5]], 0.1)
  assert.deepEqual([line[0], line.at(-1)], [[0, 0], [1, 0.5]])
  assert.ok(line.length > 10)
  assert.ok(line.every(([x, y]) => Math.abs(y - x / 2) < 1e-12))
})
