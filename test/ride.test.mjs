// Boarding a lift the route does not use: the way goes on from its top, not back to where it was boarded.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRider, findRoute, locate, metres, pointsFor } from '../app/route.js'
import { createTrip } from '../app/trip.js'
import { data, graph, inValley, lift, place } from './shared.mjs'

let seed = 1
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 - .5
// About 14 m of noise either way.
const fix = p => ({ pos: [p[0] + rnd() * 2.5e-4, p[1] + rnd() * 3.5e-4], accuracy: 10 })
const length = line => line.reduce((m, p, i) => i ? m + metres(line[i - 1], p) : 0, 0)
/** Positions every `step` metres along a line. */
function along(line, step = 5) {
  const out = []
  let next = 0, run = 0
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], d = metres(a, b)
    for (; d && next <= run + d; next += step) out.push([0, 1].map(j => a[j] + (b[j] - a[j]) * (next - run) / d))
    run += d
  }
  return out
}
const feed = (rider, points) => points.reduce((_, p) => (rider.add(fix(p)), rider.on(graph)), null)
const board = l => findRoute(graph, pointsFor(graph, { at: l.line[0] }), pointsFor(graph, to))
const to = place('San Cassiano') ?? data.places.find(p => p.name.startsWith('San Cassiano'))

// Alta Badia and Val Gardena.
for (const [v, name] of [['3', 'Alta Badia'], ['4', 'Val Gardena']]) test(`${name}: every wrong lift is ridden to its top, then on to the destination`, t => {
  let tried = 0, extra = 0
  for (const l of inValley('lifts', v)) {
    const len = length(l.line), r = len >= 500 && board(l)
    if (!r || !r.steps.length || r.steps.some(s => s.id === l.id)) continue
    tried++
    const trip = createTrip({ graph, route: r, to })
    const ride = along(l.line)
    let out, reroutes = 0, early = 0
    for (let i = 0; i < ride.length; i++) {
      const f = fix(ride[i])
      out = trip.update(f)
      // Before the ride is certain (50 m followed, and climbing: some lifts start flat) the skier can already count as off the route: allow that once.
      if (out.rerouted && !trip.route.ride && i * 5 <= 200) early++
      else if (out.rerouted) {
        reroutes++
        assert.ok(metres(trip.route.line[0], f.pos) < 1, `${l.name}: line starts at the skier`)
        assert.equal(say(trip), true, `${l.name}: first step is the ride`)
      }
      if (i === ride.length >> 1) {
        assert.equal(out.step.type, 'lift', `${l.name}: says ${out.step.type} halfway`)
        // A lift right beside it, too close to tell apart, will do.
        assert.ok(out.step.id === l.id || locate(trip.route.line, f.pos, out.at).off < 40, `${l.name}: says ${out.step.name}`)
      }
    }
    assert.equal(reroutes, 1, `${l.name}: ${reroutes} reroutes`)
    assert.ok(early <= 1, `${l.name}: ${early} early reroutes`)
    extra += early
    // Follow the new route to its end.
    const end = trip.route, top = end.steps[0].to
    for (const p of along([...end.line.filter(p => p[3] >= top), end.line.at(-1)], 10).concat([end.line.at(-1)])) {
      out = trip.update(fix(p))
      assert.ok(!out.rerouted, `${l.name}: rerouted again after the ride, at ${out.at | 0}`)
      if (out.state === 'arrived') break
    }
    assert.equal(out.state, 'arrived', `${l.name}: never arrived`)
  }
  assert.ok(tried > 10, `${tried} lifts`)
  t.diagnostic(`${tried} wrong lifts, ${extra} also rerouted before the ride was certain`)
})
const say = trip => Boolean(trip.route.ride) && trip.route.steps[0].id === trip.route.ride.id && trip.route.steps[0].from === 0

test('skiing down under a lift is not riding it', () => {
  for (const v of ['3', '4']) for (const l of inValley('lifts', v)) {
    // Where a lift dips, going down under it and riding it look alike.
    if (l.line.some((p, i) => i && p[2] < l.line[i - 1][2] - 2)) continue
    const rider = createRider()
    for (const p of along([...l.line].reverse(), 10)) { rider.add(fix(p)); assert.notEqual(rider.on(graph)?.ride.way.id, l.id, l.name) }
  }
})

test('following a route that runs right beside a lift is not riding it', () => {
  for (const [v, a, b] of [['3', 'Eden', 'Weinstadel'], ['4', 'Cason', 'TyBistro'], ['4', 'Malga Lech Sant', 'da Peppi']]) {
    const [start, end] = [a, b].map(n => inValley('places', v).find(p => p.name.includes(n)))
    const r = findRoute(graph, pointsFor(graph, { at: start.at, kind: start.kind }), pointsFor(graph, { at: end.at, kind: end.kind }))
    const trip = createTrip({ graph, route: r, to: { at: end.at, kind: end.kind } })
    for (const p of along(r.line, 8)) assert.ok(!trip.update(fix(p)).rerouted, `${a} > ${b}`)
  }
})

test('the ride is a normal first step, also when the lift is closed or is the destination', () => {
  const l = lift('Col Pradat'), rider = createRider(), ride = feed(rider, along(l.line).slice(0, 100))
  assert.equal(ride.ride.way.id, l.id)
  const closed = new Set([l.id])
  for (const [goal, opts] of [[to, { closed }], [l, {}], [{ at: l.line.at(-1) }, { closed }]]) {
    const r = findRoute(graph, [ride], pointsFor(graph, goal), opts), s = r.steps[0]
    assert.deepEqual([s.type, s.id, s.name, s.kind, s.from], ['lift', l.id, l.name, l.kind, 0])
    assert.ok(Math.abs(s.to - (length(ride.ride.line))) < 1 && s.on.get(l.id) === s.to)
    assert.ok(s.sec > 0 && s.sec < l.min * 60)
  }
})

test('no way from the top: lost, and not looked for again on the same lift', () => {
  const l = lift('Col Pradat'), r = board(l), trip = createTrip({ graph, route: r, to: inValley('lifts', '2')[0] })
  const states = along(l.line).map(p => trip.update(fix(p)))
  assert.ok(states.some(s => s.state === 'lost'))
  assert.ok(states.every(s => !s.rerouted))
})

test('of two lifts side by side, the one the route uses wins', () => {
  const [a] = graph.ways.filter(w => w.type === 'lift' && w.name === 'Col Pradat')
  // A copy 20 m to the north.
  const b = { ...a, id: 'twin', line: a.line.map(p => [p[0] + 20 / 111320, p[1], p[2]]) }
  const both = { ...graph, ways: [a, b] }, rider = createRider()
  for (const p of along(b.line.slice(0, -1))) rider.add({ pos: p, accuracy: 10 })
  assert.equal(rider.on(both).ride.way.id, 'twin')
  assert.equal(rider.on(both, [a.id]).ride.way.id, a.id)
})

test('a fix costs well under 5 ms', () => {
  const l = lift('Col Pradat'), trip = createTrip({ graph, route: board(l), to }), points = along(l.line)
  let worst = 0, total = 0
  for (const p of points) {
    const t = performance.now(), { rerouted } = trip.update(fix(p)), ms = performance.now() - t
    if (!rerouted) { total += ms; worst = Math.max(worst, ms) }
  }
  assert.ok(total / points.length < 5, `${total / points.length} ms on average, worst ${worst}`)
})
