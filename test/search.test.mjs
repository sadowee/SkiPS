import test from 'node:test'
import assert from 'node:assert/strict'
import { findRoute, buildGraph, metres, pointsFor } from '../app/route.js'
import { buildIndex, search } from '../app/search.js'
import { data, graph } from './shared.mjs'

const index = buildIndex(data, data.places.filter(p => pointsFor(graph, p).length))
const origin = data.valleys.find(v => v.id === '3').at
const find = (q, kind, list = index) => search(list, q, { valley: '3', far: i => metres(origin, i.item.at ?? i.item.line[0]), kind })
const top = (q, n = 5) => find(q).slice(0, n).map(i => i.name)

test('a village is followed by its lifts, its main gondola near the top', () => {
  assert.equal(top('corvara')[0], 'Corvara in Badia')
  for (const name of ['Boè', 'Col Alto']) assert.ok(top('corvara').includes(name), top('corvara').join(' | '))
  const main = { 'san cassiano': /Piz Sorega/, selva: /Ciampinoi/, arabba: /Portavescovo/, canazei: /Pecol/ }
  for (const [q, lift] of Object.entries(main)) {
    assert.equal(find(q)[0].item.kind, 'village', q)
    assert.ok(top(q).some(n => lift.test(n)), `${q}: ${top(q).join(' | ')}`)
  }
  assert.ok(top('selva').some(n => /Dantercëpies/.test(n)))
  assert.equal(find('corvara').find(i => i.name === 'Boè').about, 'Gondola from Corvara in Badia, Alta Badia')
  assert.equal(find('corvara', 'lift')[0].cat, 'lift')
  assert.ok(find('corvara', 'lift').slice(0, 4).some(i => i.name === 'Boè'))
})

test('accents and word order do not matter', () => {
  for (const [q, name] of [['boe', 'Boè'], ['col alt', 'Col Alto'], ['alto col', 'Col Alto'], ['gran risa', 'Gran Risa'], ['piz la ila', 'Piz la Ila']])
    assert.ok(top(q).includes(name), `${q}: ${top(q).join(' | ')}`)
})

// A tiny hill in metres north: a funicular up, a plain piste and a shorter fun slope down.
const p = (n, e, ele) => [46.5 + n / 111320, 11.8 + e / 76500, ele]
const hill = {
  valleys: [{ id: '3', name: 'Alta Badia' }],
  lifts: [{ id: 1, v: '3', name: 'Rail', alt: 'Zahnradbahn', kind: 'funicular', min: 3, line: [p(0, 0, 1000), p(500, 0, 1200)] }],
  pistes: [
    { id: 2, v: '3', name: 'Home', level: 'easy', alt: 'Talabfahrt', line: [p(510, 0, 1200), p(300, 400, 1100), p(0, 20, 1000)] },
    { id: 3, v: '3', name: 'Jumps', level: 'easy', park: true, line: [p(510, 0, 1200), p(0, 20, 1000)] },
  ],
}

test('a fun slope is found and can be started or ended on, but is never a way through', () => {
  const list = buildIndex(hill, []), [park] = find('jumps', '', list)
  assert.equal(park.about, 'Fun slope, Alta Badia')
  assert.equal(find('zahnrad', '', list)[0].about, 'Funicular, Alta Badia')
  assert.equal(find('talabfahrt', '', list)[0].name, 'Home')
  const g = buildGraph(hill), used = (from, to) => findRoute(g, pointsFor(g, from), pointsFor(g, to)).steps.flatMap(s => [...s.on.keys()])
  const bottom = { at: p(0, 0, 1000) }
  assert.deepEqual(used({ at: p(510, 0, 1200), kind: 'hut' }, hill.lifts[0]).includes(3), false)
  assert.ok(!used(hill.pistes[0], bottom).includes(3))
  assert.ok(used(park.item, bottom).includes(3))
  assert.ok(used(bottom, park.item).length)
})
