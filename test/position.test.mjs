import test from 'node:test'
import assert from 'node:assert/strict'
import { chooseHeading, compassHeading, createPosition, playRoute, smoothAngle } from '../app/position.js'
import { metres } from '../app/route.js'
import { go, lift, place } from './shared.mjs'

const RAD = Math.PI / 180
const near = (got, want, tol = .5, msg) => assert.ok(got != null && Math.abs(((got - want + 540) % 360) - 180) <= tol, `${msg ?? ''} got ${got}, want ${want}`)

// W3C device orientation: R = Rz(alpha) Rx(beta) Ry(gamma), earth axes east, north, up.
const mul = (a, b) => a.map(r => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]))
const rot = (a, b, g) => {
  const [ca, sa, cb, sb, cg, sg] = [a, b, g].flatMap(d => [Math.cos(d * RAD), Math.sin(d * RAD)])
  return mul(mul([[ca, -sa, 0], [sa, ca, 0], [0, 0, 1]], [[1, 0, 0], [0, cb, -sb], [0, sb, cb]]), [[cg, 0, sg], [0, 1, 0], [-sg, 0, cg]])
}
// Where the person faces: screen-up plus the back camera, flattened.
const facing = (a, b, g, screen) => {
  const R = rot(a, b, g), v = [Math.sin(screen * RAD), Math.cos(screen * RAD), -1]
  const [e, n] = R.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2])
  return (Math.atan2(e, n) / RAD + 360) % 360
}

test('android: flat, 45 degrees and nearly upright all face the same way', () => {
  for (const want of [0, 45, 90, 180, 270, 359]) for (const beta of [0, 45, 85, 90]) {
    near(compassHeading({ absolute: true, alpha: (360 - want) % 360, beta, gamma: 0 }, 0), want, .01, `beta ${beta}`)
  }
})

test('android: matches the rotation matrix when rolled and in landscape', () => {
  for (const screen of [0, 90, 180, 270]) for (const a of [0, 77, 200]) for (const b of [0, 40, 80]) for (const g of [-20, 0, 25]) {
    near(compassHeading({ type: 'deviceorientationabsolute', alpha: a, beta: b, gamma: g }, screen), facing(a, b, g, screen), .01, `${screen} ${a} ${b} ${g}`)
  }
})

test('android landscape held upright faces where the camera looks', () => {
  // Phone upright facing north, turned a quarter anticlockwise: screen angle 90.
  near(compassHeading({ absolute: true, alpha: 90, beta: 0, gamma: -89 }, 90), 0, 1)
})

test('iphone heading, screen angle, and unusable readings', () => {
  assert.equal(compassHeading({ webkitCompassHeading: 350, webkitCompassAccuracy: 10 }, 0), 350)
  assert.equal(compassHeading({ webkitCompassHeading: 350 }, 90), 80)
  assert.equal(compassHeading({ webkitCompassHeading: 10 }, -90), 280)
  assert.equal(compassHeading({ webkitCompassHeading: 10, webkitCompassAccuracy: -1 }, 0), null)
  assert.equal(compassHeading({ absolute: false, alpha: 10, beta: 0, gamma: 0 }, 0), null)
  assert.equal(compassHeading({ absolute: true, alpha: null, beta: null, gamma: null }, 0), null)
  assert.equal(compassHeading({}, 0), null)
})

test('GPS course only when really moving, with hysteresis', () => {
  const at = (speed, previous) => chooseHeading({ course: 90, speed, compass: 200, routeBearing: 5, previous })
  let h = at(2.5); assert.equal(h.source, 'compass'); assert.equal(h.heading, 200)
  h = at(3, h); assert.equal(h.source, 'course'); assert.equal(h.heading, 90)
  h = at(2, h); assert.equal(h.source, 'course')
  h = at(1.9, h); assert.equal(h.source, 'compass')
  h = at(2.5, h); assert.equal(h.source, 'compass')
})

test('fallbacks: last course, route bearing, nothing', () => {
  const h = chooseHeading({ course: 90, speed: 8, compass: null })
  assert.equal(chooseHeading({ course: null, speed: 0, compass: null, routeBearing: 5, previous: h }).heading, 90)
  assert.equal(chooseHeading({ course: null, speed: 0, compass: null, routeBearing: 0 }).heading, 0)
  assert.deepEqual(chooseHeading({ course: NaN, speed: null, compass: null }), { heading: null, source: null, course: null })
  assert.equal(chooseHeading({ course: null, speed: 9, compass: 0 }).source, 'compass')
})

test('smoothing takes the short way across north', () => {
  near(smoothAngle(350, 10, .5), 0, .01)
  near(smoothAngle(10, 350, .25), 5, .01)
  near(smoothAngle(5, 355, 1), 355, .01)
  assert.equal(smoothAngle(null, 370, .3), 10)
  const x = smoothAngle(1, 359, .9); assert.ok(x >= 0 && x < 360)
})

const mockNavigator = value => Object.defineProperty(globalThis, 'navigator', { value, configurable: true })

test('geolocation: course given or derived, errors', () => {
  let ok, bad, cleared = 0, watches = 0, options
  mockNavigator({ geolocation: { watchPosition: (a, b, o) => { ok = a; bad = b; options = o; return ++watches }, clearWatch: () => cleared++ } })
  const p = createPosition(), fixes = [], errors = []
  p.onFix(f => fixes.push(f)); p.onError(e => errors.push(e))
  p.start(); p.start()
  assert.equal(watches, 1)
  assert.equal(options.enableHighAccuracy, true)
  const send = (lat, t, more) => ok({ timestamp: t * 1000, coords: { latitude: lat, longitude: 11.87, accuracy: 8, heading: null, speed: null, ...more } })
  send(46.55, 0); send(46.55003, 1)
  assert.equal(fixes[1].course, null)
  send(46.5501, 2)
  near(fixes[2].course, 0, 1); assert.ok(fixes[2].speed > 4 && fixes[2].speed < 7)
  send(46.55013, 3)
  near(fixes[3].course, 0, 1)
  send(46.55013, 30)
  assert.equal(fixes[4].course, null); assert.equal(fixes[4].speed, 0)
  send(46.5502, 31, { heading: 123, speed: 9 })
  assert.equal(fixes[5].course, 123); assert.equal(fixes[5].speed, 9); assert.equal(p.last, fixes[5])
  send(46.5503, 32, { heading: NaN, speed: 0 })
  bad({ code: 3 }); bad({ code: 2 }); assert.equal(cleared, 0)
  bad({ code: 1 }); assert.equal(cleared, 1)
  assert.deepEqual(errors, ['unavailable', 'unavailable', 'denied'])
  p.start(); assert.equal(watches, 2); p.stop(); assert.equal(cleared, 2)
  mockNavigator({})
  createPosition().start()
  const q = createPosition(); q.onError(e => errors.push(e)); q.start()
  assert.equal(errors.at(-1), 'unsupported')
})

test('compass: permission inside the tap, throttled and filtered', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const heard = {}
  globalThis.window = { ondeviceorientationabsolute: null, addEventListener: (n, f) => heard[n] = f, removeEventListener: n => delete heard[n] }
  let asked = false
  globalThis.DeviceOrientationEvent = { requestPermission: () => { asked = true; return Promise.resolve('granted') } }
  const p = createPosition(), got = []
  p.onHeading(h => got.push(h))
  const promise = p.startCompass()
  assert.ok(asked, 'asked before any await')
  assert.equal(await promise, true)
  const turn = h => heard.deviceorientationabsolute({ webkitCompassHeading: h })
  turn(359); turn(100)
  assert.deepEqual(got, [359], 'no more than one per 50 ms')
  t.mock.timers.tick(60); turn(1)
  assert.equal(got.length, 2)
  for (let i = 0; i < 40; i++) { t.mock.timers.tick(60); turn(10) }
  near(got.at(-1), 10, 1)
  const n = got.length
  for (let i = 0; i < 10; i++) { t.mock.timers.tick(60); turn(10.2) }
  assert.ok(got.length <= n + 1, 'small jitter is not sent')
  p.stop(); assert.equal(heard.deviceorientationabsolute, undefined)

  DeviceOrientationEvent.requestPermission = () => Promise.resolve('denied')
  assert.equal(await p.startCompass(), false)
  DeviceOrientationEvent.requestPermission = () => { throw new Error('not in a tap') }
  assert.equal(await p.startCompass(), false)
  globalThis.window = { addEventListener: (n, f) => heard[n] = f }
  globalThis.DeviceOrientationEvent = {}
  assert.equal(await p.startCompass(), true)
  assert.ok(heard.deviceorientation)
  delete globalThis.DeviceOrientationEvent
  assert.equal(await p.startCompass(), false)
  delete globalThis.window
})

test('preview: realistic speeds, pause and resume, ends at the destination', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const r = go(place('Corvara in Badia'), lift('Piz Sorega')), fixes = []
  const play = playRoute(r, f => fixes.push(f))
  t.mock.timers.tick(5000)
  assert.equal(fixes.length, 5)
  play.pause(); assert.equal(play.paused, true)
  t.mock.timers.tick(3000)
  for (const f of fixes.slice(5)) { assert.deepEqual(f.pos, fixes[4].pos); assert.equal(f.speed, 0); assert.equal(f.course, null) }
  play.resume(); assert.equal(play.paused, false)
  t.mock.timers.tick(1000)
  assert.ok(metres(fixes.at(-1).pos, fixes[4].pos) > 3)
  for (let i = 0; i < 2000; i++) t.mock.timers.tick(1000)
  assert.ok(metres(fixes.at(-1).pos, r.line.at(-1)) < 1)
  const moving = fixes.filter(f => f.speed)
  assert.ok(moving.every(f => [10, 5, 1.4].includes(f.speed) && f.course >= 0 && f.course < 360))
  for (let i = 1; i < fixes.length; i++) assert.ok(metres(fixes[i - 1].pos, fixes[i].pos) <= 41)
  const n = fixes.length; t.mock.timers.tick(5000); assert.equal(fixes.length, n)
  play.stop()
})
