import test from 'node:test'
import assert from 'node:assert/strict'
import { findRoute, locate, metres, pointsFor } from '../app/route.js'
import { data, go, graph, lift, names, piste, place } from './shared.mjs'

test('Colfosco side to San Cassiano side goes through the Borest gondola', () => {
  const r = go(lift('Col Pradat'), lift('Piz Sorega'))
  assert.ok(names(r).includes('Borest'), names(r).join(' > '))
  assert.ok(r.metres > 5000 && r.metres < 25000)
})

test('steps cover the whole route in order, without gaps', () => {
  const r = go(place('Corvara in Badia'), piste('Gran Risa'))
  assert.equal(r.steps[0].from, 0)
  r.steps.slice(1).forEach((s, i) => assert.equal(s.from, r.steps[i].to))
  assert.equal(r.steps.at(-1).to, r.metres)
})

test('a piste destination ends at the top of the piste', () => {
  const p = piste('Gran Risa'), r = go(place('Corvara in Badia'), p)
  assert.ok(metres(r.line.at(-1), p.line[0]) < 5)
})

test('piste steps never climb more than a short rise', () => {
  const ls = data.lifts.filter(l => l.name)
  for (const a of ls) for (const b of [lift('Boè'), lift('La Crusc 2'), lift('Piz Sorega'), lift('Frara')]) {
    const r = go(a, b)
    for (const s of r?.steps ?? []) if (s.type === 'piste') {
      const on = r.line.filter(p => p[3] >= s.from && p[3] <= s.to)
      assert.ok(on.at(-1)[2] - on[0][2] < 20, `${a.name} > ${b.name}: ${s.name} climbs ${on.at(-1)[2] - on[0][2]} m`)
    }
  }
})

test('every named lift reaches every other', () => {
  const ls = data.lifts.filter(l => l.name), hub = lift('Boè')
  const lost = ls.filter(l => l !== hub && (!go(l, hub) || !go(hub, l))).map(l => l.name)
  assert.deepEqual(lost, [])
})

test('same start and destination, and far away places', () => {
  assert.equal(go(lift('Boè'), lift('Boè')).metres, 0)
  assert.deepEqual(pointsFor(graph, { at: [52.23, 21.01] }), [])
  assert.equal(findRoute(graph, [], pointsFor(graph, lift('Boè'))), null)
})

test('tracking follows a noisy skier to the end without jumping', () => {
  let seed = 1; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 - .5
  for (const [a, b] of [['Col Pradat', 'Piz Sorega'], ['Boè', 'La Crusc 2'], ['Piz Sorega', 'Frara']]) {
    const r = go(lift(a), lift(b)); let at = 0
    for (const p of r.line) {
      const got = locate(r.line, [p[0] + rnd() * 3e-4, p[1] + rnd() * 4e-4], at)
      assert.ok(got.off < 40)
      assert.ok(Math.abs(got.at - p[3]) < 130, `${a} > ${b}: at ${p[3] | 0} m but placed at ${got.at | 0} m`)
      at = got.at
    }
    assert.ok(r.metres - at < 60)
  }
})

test('a route from a GPS position starts there, walk included', () => {
  const me = { at: [46.5535, 11.8745] }, r = go(me, lift('Boè'))
  assert.ok(metres(r.line[0], me.at) < 1)
  assert.ok(locate(r.line, me.at, 0).off < 1)
})

test('leaving the route is noticed', () => {
  const r = go(lift('Col Pradat'), lift('Piz Sorega')), p = r.line[40]
  assert.ok(locate(r.line, [p[0] + .01, p[1]], p[3]).off > 200)
})

test('every place near the slopes can be reached and left', () => {
  const hub = lift('Boè'), lost = []
  for (const p of data.places) if (pointsFor(graph, p).length && (!go(hub, p) || !go(p, hub))) lost.push(p.name)
  // These lie at the end of the run from Lagazuoi, which starts outside this map.
  assert.deepEqual(lost.sort(), ['Centro Fondo', 'La Raisc', 'Pre De Costa', 'Restaurant Pizzeria Sass Dlacia', 'Sciaré'])
})
