import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { buildGraph, findRoute, metres, pointsFor } from '../app/route.js'
import { readStatus } from '../app/status.js'

const at = p => new URL(p, import.meta.url)
const data = JSON.parse(readFileSync(at('../app/data.json')))
const official = JSON.parse(readFileSync(at('official.json'))) // written by tools/build.py
const [[south, west], [north, east]] = data.bounds
const all = [...data.lifts, ...data.pistes, ...data.places], ids = new Set(data.valleys.map(v => v.id))
const inside = p => p[0] >= south && p[0] <= north && p[1] >= west && p[1] <= east

test('12 valleys, and everything belongs to one of them', () => {
  assert.deepEqual(data.valleys.map(v => v.id), Array.from({ length: 12 }, (_, i) => String(i + 1)))
  assert.deepEqual(all.filter(x => !ids.has(x.v)).map(x => x.id ?? x.name), [])
})

test('coordinates lie inside the bounds', () => {
  for (const x of [...data.lifts, ...data.pistes]) assert.ok(x.line.every(inside), `${x.id}`)
  for (const p of data.places) assert.ok(inside(p.at), p.name)
})

// Distance from a point to a line, segment by segment.
function off(p, line) {
  let best = Infinity
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], n = Math.max(1, Math.ceil(metres(a, b) / 20))
    for (let k = 0; k <= n; k++) best = Math.min(best, metres(p, [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]))
  }
  return best
}

test('no official record is attached far from where it is', () => {
  const nearest = new Map()
  for (const [kind, list] of [['lift', data.lifts], ['slope', data.pistes]]) for (const x of list) for (const id of x.dss ?? []) {
    const key = `${kind}:${id}`, c = official[key]
    assert.ok(c, `${key} is not in official.json`)
    let d = Infinity
    for (let i = 0; i < c.length; i += 2) d = Math.min(d, off([c[i], c[i + 1]], x.line))
    nearest.set(key, Math.min(d, nearest.get(key) ?? Infinity))
  }
  assert.deepEqual([...nearest].filter(([k, d]) => d > (k.startsWith('lift') ? 500 : 610)), [])
})

// Official records that found their line, per valley 1 to 12, when this was written.
const FLOOR = {
  lifts: [30, 33, 46, 73, 48, 19, 27, 31, 18, 15, 21, 21],
  pistes: [71, 42, 93, 162, 65, 38, 46, 74, 31, 42, 41, 46],
}

test('matching does not get worse', () => {
  for (const [kind, floor] of Object.entries(FLOOR)) {
    const got = new Set(data[kind].flatMap(x => x.dss ?? []))
    floor.forEach((n, i) => {
      const have = [...got].filter(id => id.startsWith(`${i + 1}_`)).length
      assert.ok(have >= n, `valley ${i + 1} ${kind}: ${have} < ${n}`)
    })
  }
})

test('the data stays small', () => assert.ok(statSync(at('../app/data.json')).size < 3e6))

test('every map cell of every valley exists', () => {
  for (const v of data.valleys) {
    assert.ok(v.cells.length, v.name)
    for (const c of v.cells) {
      const [x, y] = c.split('-')
      for (const f of [`map/12/${c}.bin`, `terrain/12/${x}/${y}.png`]) assert.ok(existsSync(at(`../app/${f}`)), `${v.name}: ${f}`)
    }
  }
})

const granRisa = data.pistes.filter(p => p.name === 'Gran Risa' && p.v === '3')

test('every piece of Gran Risa, outline included, has its official id', () => {
  assert.ok(granRisa.length > 1)
  assert.deepEqual(granRisa.filter(p => String(p.dss) !== '3_215726').map(p => p.id), [])
})

test('with Gran Risa closed, no route in Alta Badia uses any piece of it', () => {
  const open = new Map(Object.keys(official).map(k => [k, k !== 'slope:3_215726']))
  const { closed } = readStatus(data, open, Date.now()), graph = buildGraph(data), gone = new Set(granRisa.map(p => p.id))
  for (const id of gone) assert.ok(closed.has(id), `${id} is not closed`)
  // From the top of every Alta Badia lift to its bottom and to every other: each search floods the whole valley.
  const lifts = data.lifts.filter(l => l.v === '3')
  const ends = [...lifts, ...granRisa].map(w => pointsFor(graph, w))
  for (const from of lifts.map(l => pointsFor(graph, l))) for (const to of ends) {
    for (const s of findRoute(graph, from, to, { closed })?.steps ?? []) assert.ok(!gone.has(s.id), `route over ${s.id}`)
  }
})

test('touching pieces of one name and number are not left mixed', () => {
  const named = data.pistes.filter(p => p.name), left = []
  const touch = (a, b) => a.line.some(p => off(p, b.line) <= 45) || b.line.some(p => off(p, a.line) <= 45)
  for (const a of named) if (a.dss) for (const b of named) {
    if (!b.dss && a.name === b.name && a.ref === b.ref && a.level === b.level && a.v === b.v && touch(a, b)) left.push(`${a.name} ${a.id} ${b.id}`)
  }
  assert.deepEqual(left, [])
})
