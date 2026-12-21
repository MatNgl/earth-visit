import assert from 'node:assert/strict'
import test from 'node:test'
import { byUrgency, tileSpan, toRetire } from '../src/quarters.js'

test('la vague part du bon côté du quartier', () => {
  // Centre au milieu de la tuile : la vague part de zéro et doit atteindre les coins.
  const inside = tileSpan(10, 20, 10.5, 20.5, 800)
  assert.equal(inside.near, 0)
  assert.equal(Math.round(inside.far), 566)
  // Centre une tuile plus à l'ouest et une plus au nord : x négatif, y positif.
  const outside = tileSpan(10, 20, 9.5, 19.5, 800)
  assert.deepEqual([outside.x, outside.y], [-800, 800])
  assert.equal(Math.round(outside.near), 566)
})

test('on comble les trous proches avant d’affiner, et le lointain vient en dernier', () => {
  const list = [{ d: 100, has: true }, { d: 4000 }, { d: 2000 }, { d: 900 }]
  assert.deepEqual(byUrgency(list, 2700).map((w) => w.d), [900, 2000, 100, 4000])
})

test('seuls les quartiers en trop sont retirés, les plus lointains d’abord', () => {
  const extra = () => [[500, 'a'], [3000, 'b'], [9000, 'c']]
  assert.deepEqual(toRetire(extra(), 98, 98, 26000), [])
  assert.deepEqual(toRetire(extra(), 100, 98, 26000), ['c', 'b'])
  assert.deepEqual(toRetire(extra(), 10, 98, 5000), ['c'])
  assert.equal(toRetire([[Infinity, 'a'], [Infinity, 'b']], 2, 98, 26000).length, 2)
})
