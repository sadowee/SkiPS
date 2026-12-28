import test from 'node:test'
import assert from 'node:assert/strict'
import { nearest, project, rubber, spring, velocity } from '../app/sheet.js'

const run = (x, v, to, zeta, sec) => { let lo = x, hi = x; for (let t = 0; t < sec; t += 1 / 120) { [x, v] = spring(x, v, to, zeta, 1 / 120); lo = Math.min(lo, x); hi = Math.max(hi, x) } return { x, v, lo, hi } }

test('a critically damped spring arrives without passing its target', () => {
  const r = run(400, 0, 100, 1, 1)
  assert.ok(Math.abs(r.x - 100) < .5 && Math.abs(r.v) < 10 && r.lo >= 99.999)
})

test('a flicked spring overshoots a little and settles; the step size does not matter', () => {
  const r = run(400, -2000, 100, .85, 1)
  assert.ok(Math.abs(r.x - 100) < .5 && r.lo < 100 && r.lo > 60)
  const [a] = spring(400, -2000, 100, .85, .1), b = run(400, -2000, 100, .85, .1 - 1e-9).x
  assert.ok(Math.abs(a - b) < 1e-6)
})

test('a flick carries about half a second of its speed', () => assert.ok(Math.abs(project(1000) - 499) < 1e-9))

test('past an end it moves ever less, both ways', () => {
  assert.ok(rubber(100, 600) < 60 && rubber(200, 600) - rubber(100, 600) < rubber(100, 600))
  assert.equal(rubber(-100, 600), -rubber(100, 600))
})

test('nearest stop', () => assert.equal(nearest({ full: 0, middle: 300, low: 520 }, 420), 'low'))

test('speed comes from the last 80 ms; a finger held still has none', () => {
  const s = [[0, 0], [100, 10], [120, 30], [140, 50]]
  assert.equal(velocity(s, 140), 1000)
  assert.equal(velocity(s, 400), 0)
  assert.equal(velocity([[0, 0], [200, 100]], 210), 500)
  assert.equal(velocity([], 5), 0)
})
