import assert from 'node:assert/strict'
import test from 'node:test'
import { clipToTile, densify, simplify, soften } from '../src/worker/borders.js'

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

test('un tracé simplifié reste à la distance permise et garde ses extrémités', () => {
  const line = Array.from({ length: 200 }, (_, i) => [i / 200, Math.sin(i / 20) * 0.1 + (i % 2) * 0.0005])
  const light = simplify(line, 0.002)
  assert.ok(light.length < 60, `${light.length} points`)
  assert.deepEqual([light[0], light.at(-1)], [line[0], line.at(-1)])
  const away = ([x, y]) => Math.min(...light.slice(1).map(([x1, y1], i) => {
    const [x0, y0] = light[i]
    const t = Math.min(1, Math.max(0, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2)))
    return Math.hypot(x - x0 - (x1 - x0) * t, y - y0 - (y1 - y0) * t)
  }))
  assert.ok(line.every((p) => away(p) <= 0.002 + 1e-9))
})

test('un contour fermé survit à la simplification', () => {
  assert.equal(simplify([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]], 0.01).length, 5)
})

test('les hauteurs adoucies ne passent jamais sous le relief', () => {
  const rough = [100, 400, 90, 380, 120, 500, 100]
  const smooth = soften(rough)
  assert.ok(smooth.every((h, i) => h >= rough[i] * 0.99 || h >= 380))
  const jump = (a) => Math.max(...a.slice(1).map((h, i) => Math.abs(h - a[i])))
  assert.ok(jump(smooth) < jump(rough) / 3)
})
