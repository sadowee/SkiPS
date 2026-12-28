import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toGround, toScreen } from '../app/map.js'

const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} is not ${b}`))

test('the glide maths: screen and ground are each other’s inverse, and the screen turns with the bearing', () => {
  for (const [bearing, pitch] of [[0, 0], [90, 0], [200, 63], [-45, 30]]) {
    near(toGround(toScreen([120, -340], bearing, pitch, 1278), bearing, pitch, 1278), [120, -340])
    near(toScreen(toGround([0, 0], bearing, pitch, 1278), bearing, pitch, 1278), [0, 0])
  }
  near(toScreen([100, 0], 90, 0, 1278), [0, -100]) // heading east, what lies east is ahead
  assert.ok(-toScreen([0, -500], 0, 63, 1278)[1] < 500 * Math.cos(63 * Math.PI / 180)) // further off looks closer
})
