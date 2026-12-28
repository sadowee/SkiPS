import test from 'node:test'
import assert from 'node:assert/strict'
import { locate, metres, pointsFor } from '../app/route.js'
import { createTrip } from '../app/trip.js'
import { go, graph, inValley, lift } from './shared.mjs'

const start = (a = lift('Col Pradat'), b = lift('Piz Sorega')) => createTrip({ graph, route: go(a, b), to: b, avoidBlack: false })
const fix = (pos, accuracy = 10) => ({ pos: [pos[0], pos[1]], accuracy, speed: 8, course: null })
const point = (line, m) => {
  const i = Math.max(1, line.findIndex(p => p[3] >= m)), a = line[i - 1], b = line[i], t = (m - a[3]) / (b[3] - a[3] || 1)
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}
const north = (p, m) => [p[0] + m / 111320, p[1]]
/** A spot well away from the whole route but still among the pistes. */
const astray = (route, m) => {
  const p = point(route.line, m)
  for (let d = 150; d < 900; d += 50) for (const q of [north(p, d), north(p, -d)])
    if (locate(route.line, q, m).off > 120 && pointsFor(graph, { at: q }).length) return q
  assert.fail('no spot off the route')
}

test('noisy GPS along whole routes: stays on, never jumps back, arrives', () => {
  let seed = 1; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 - .5
  for (const [a, b] of [['Col Pradat', 'Piz Sorega'], ['Boè', 'La Crusc 2'], ['Piz Sorega', 'Frara']]) {
    const trip = start(lift(a), lift(b)), r = trip.route
    let at = 0, out, left = Infinity
    for (let m = 0; ; m = Math.min(r.metres, m + 10)) {
      const p = point(r.line, m)
      out = trip.update(fix([p[0] + rnd() * 2.5e-4, p[1] + rnd() * 3.5e-4]))
      assert.ok(!out.rerouted, `${a} > ${b} rerouted at ${m}`)
      assert.ok(out.at >= at - 60)
      assert.ok(Number.isFinite(out.left.sec) && out.left.sec >= 0 && out.left.sec <= r.sec + 1)
      assert.ok(out.stepLeft >= 0)
      at = out.at; left = out.left.metres
      if (out.state === 'arrived') break
      assert.equal(out.state, 'on')
      assert.ok(m < r.metres, `${a} > ${b}: never arrived, at ${at | 0} of ${r.metres | 0}`)
    }
    assert.equal(left, 0)
    assert.equal(trip.update(fix(r.line[0])).state, 'arrived')
    assert.equal(trip.update(fix(r.line[0], 500)).state, 'weak')
    assert.equal(trip.update(fix(r.line[0])).state, 'arrived')
  }
})

test('the arrow glides on the piste when near, and points along it', () => {
  const trip = start(), r = trip.route, p = point(r.line, 100)
  const out = trip.update(fix(north(p, 12)))
  assert.ok(locate(r.line, out.pos, out.at).off < 1)
  const a = point(r.line, out.at), b = point(r.line, out.at + 15)
  const want = (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * 180 / Math.PI + 360) % 360
  assert.ok(Math.abs(out.bearing - want) < 1)
  assert.equal(out.step, r.steps.find(s => out.at < s.to))
  assert.equal(out.next, r.steps[r.steps.indexOf(out.step) + 1] ?? null)
  assert.equal(out.left.metres, r.metres - out.at)
  const raw = north(p, 45)
  if (locate(r.line, raw, 100).off > 25) assert.deepEqual(trip.update(fix(raw)).pos, raw)
})

test('weak signal moves nothing', () => {
  const trip = start(), before = trip.update(fix(point(trip.route.line, 200)))
  const out = trip.update(fix([52.23, 21.01], 151))
  assert.equal(out.state, 'weak')
  assert.deepEqual([out.at, out.pos, out.bearing], [before.at, before.pos, before.bearing])
  assert.equal(start().update(fix([52.23, 21.01], 300)).at, 0)
})

test('a single bad reading changes nothing, even one that lands further along the route', () => {
  const trip = start(), r = trip.route, before = trip.update(fix(point(r.line, 300)))
  for (const bad of [astray(r, 300), point(r.line, r.metres - 200), point(r.line, r.metres)]) {
    const out = trip.update(fix(bad))
    assert.deepEqual([out.at, out.pos, out.state, out.rerouted], [before.at, before.pos, 'on', false])
    trip.update(fix(point(r.line, 300)))
  }
  assert.equal(trip.route, r)
})

test('really leaving the route computes a new one on the third reading', () => {
  const trip = start(), r = trip.route
  trip.update(fix(point(r.line, 300)))
  const q = astray(r, 300)
  assert.equal(trip.update(fix(q)).rerouted, false)
  assert.equal(trip.update(fix(q)).rerouted, false)
  const out = trip.update(fix(q))
  assert.deepEqual([out.state, out.rerouted], ['on', true])
  assert.notEqual(trip.route, r)
  assert.ok(metres(trip.route.line[0], q) < 1)
  assert.equal(trip.update(fix(q)).rerouted, false)
})

test('far away and no way from here both recover by themselves', () => {
  for (const state of ['far', 'lost']) {
    // Kronplatz is not linked to Alta Badia, so a new route there cannot be found.
    const r = go(lift('Col Pradat'), lift('Piz Sorega'))
    const trip = createTrip({ graph, route: r, to: state === 'lost' ? inValley('lifts', '2')[0] : lift('Piz Sorega') })
    const where = state === 'far' ? [52.23, 21.01] : astray(r, 300), p = point(r.line, 300)
    trip.update(fix(p))
    trip.update(fix(where)); trip.update(fix(where))
    const out = trip.update(fix(where))
    assert.equal(out.state, state)
    assert.deepEqual(out.pos, [where[0], where[1]])
    assert.equal(trip.route, r)
    const back = trip.update(fix(p))
    assert.deepEqual([back.state, back.rerouted], ['on', false])
  }
})

test('already there, with no steps at all', () => {
  const b = lift('Boè'), trip = createTrip({ graph, route: go(b, b), to: b })
  const out = trip.update(fix(trip.route.line[0]))
  assert.deepEqual([out.state, out.left, out.stepLeft, out.step, out.next, out.bearing], ['arrived', { metres: 0, sec: 0 }, 0, null, null, null])
})

test('a new route also keeps off what is closed or black', () => {
  const a = lift('Col Pradat'), b = lift('Piz Sorega'), r = go(a, b), p = point(r.line, 300), q = astray(r, 300)
  const reroute = opts => {
    const trip = createTrip({ graph, route: r, to: b, ...opts })
    trip.update(fix(p))
    trip.update(fix(q)); trip.update(fix(q))
    return { out: trip.update(fix(q)), route: trip.route }
  }
  const free = reroute({}), used = free.route.steps.find(s => s.type === 'lift').id
  const shut = reroute({ closed: new Set([used]) })
  assert.ok(!shut.route.steps.some(s => s.id === used) || shut.out.state === 'lost')
  assert.equal(reroute({ closed: new Set(graph.ways.map(w => w.id)) }).out.state, 'lost')
  const black = reroute({ avoidBlack: true })
  if (black.out.rerouted) assert.ok(!black.route.levels.has('advanced') && !black.route.levels.has('expert'))
})
