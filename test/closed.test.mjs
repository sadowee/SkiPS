import test from 'node:test'
import assert from 'node:assert/strict'
import { buildGraph, findRoute, firstClosed, pointsFor } from '../app/route.js'
import { go, graph, lift } from './shared.mjs'

// A tiny hill, in metres north and east: a lift up, a piste back down.
const p = (n, e, ele) => [46.5 + n / 111320, 11.8 + e / 76500, ele]
const up = { id: 1, name: 'Up', kind: 'chair_lift', min: 3, line: [p(0, 0, 1000), p(500, 0, 1200)] }
const down = { id: 2, name: 'Down', level: 'easy', line: [p(510, 0, 1200), p(0, 20, 1000)] }
const hill = buildGraph({ lifts: [up], pistes: [down] })
const bottom = { at: p(0, 0, 1000) }, top = { at: p(505, 0, 1200), kind: 'hut' }
const way = (from, to, ...closed) => findRoute(hill, pointsFor(hill, from), pointsFor(hill, to), { closed: new Set(closed) })
const used = r => r.steps.map(s => s.id).filter(Boolean)

test('a closed lift or piste is never used', () => {
  assert.deepEqual(used(way(bottom, top)), [1])
  assert.equal(way(bottom, top, 1), null)
  assert.deepEqual(used(way(top, bottom)), [2])
  assert.equal(way(top, bottom, 2)?.steps.some(s => s.id === 2) ?? false, false)
})

test('a closed destination is reached only over open ways, at its joining point', () => {
  assert.deepEqual(used(way(bottom, down, 2)), [1])
  assert.equal(way(bottom, down, 1, 2), null)
  assert.deepEqual(used(way(top, up, 1)), [2])
  assert.equal(way(top, up, 1, 2), null)
})

test('a closed way is no start piece, nor a bridge between open ones', () => {
  assert.equal(way(up, down, 1), null)
  const bit = (id, from, to) => ({ id, name: `P${id}`, level: 'easy', line: [p(0, from, 1000), p(0, to, 1000)] })
  // 1 ends 50 m short of 2: too far to glide, but 3 starts and ends right between them.
  const g = buildGraph({ lifts: [], pistes: [bit(1, 0, 200), bit(2, 250, 450), { ...bit(3, 225, 226), both: true }] })
  const run = closed => findRoute(g, [{ node: 0, sec: 0 }], [{ node: g.ways[1].nodes.at(-1), sec: 0 }], { closed })
  assert.ok(run(new Set()))
  assert.equal(run(new Set([3])), null)
})

test('closing the Borest gondola sends nobody over it', () => {
  const a = lift('Col Pradat'), b = lift('Piz Sorega'), borest = lift('Borest').id
  const r = go(a, b, { closed: new Set([borest]) })
  assert.ok(!r?.steps.some(s => s.id === borest))
  assert.deepEqual(go(a, b, { closed: new Set() }), go(a, b))
  assert.ok(pointsFor(graph, a).length)
})

test('the closed one is found by id, not by the point it shares', () => {
  // The piste starts where the lift ends, on the very same point.
  const g = buildGraph({ lifts: [up], pistes: [{ ...down, line: [up.line[1], p(0, 300, 1000)] }] })
  const r = findRoute(g, pointsFor(g, bottom), pointsFor(g, { at: p(0, 300, 1000), kind: 'hut' }))
  assert.equal(firstClosed(r.steps, new Set([1])), 1)
  assert.equal(firstClosed(r.steps, new Set([2])), 2)
  assert.equal(firstClosed(r.steps, new Set([1, 2])), 1)
})

test('a step lists every way it covers, in the order travelled', () => {
  const bit = (id, from, to) => ({ id, name: 'Long', level: 'easy', line: [p(from, 0, 2000 - from), p(to, 0, 2000 - to)] })
  const g = buildGraph({ lifts: [], pistes: [bit(7, 200, 400), bit(8, 400, 440), bit(9, 0, 200)] })
  const r = findRoute(g, [{ node: g.ways[2].nodes[0], sec: 0 }], [{ node: g.ways[1].nodes.at(-1), sec: 0 }])
  assert.deepEqual(r.steps.map(s => s.ids), [[9, 7, 8]])
})
