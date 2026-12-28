import test from 'node:test'
import assert from 'node:assert/strict'
import { buildGraph, findRoute, isUnknown } from '../app/route.js'
import { createStatus, outdated, readStatus, unknownNote } from '../app/status.js'

const data = {
  lifts: [{ id: 1, dss: ['3_1'] }, { id: 2, dss: ['3_2', '3_3'] }, { id: 3, dss: ['3_4', '3_5'] }, { id: 4 }, { id: 5, dss: ['3_99'] }],
  pistes: [{ id: 6, dss: ['3_1'] }, { id: 7, dss: ['4_1'] }],
}
const item = (kind, id, IsOpen, Active = true) => ({ Id: `urn:odhactivitypoi:dss:${kind}:${id}`, IsOpen, Active })
const real = [
  item('lift', '3_1', false), item('lift', '3_2', false), item('lift', '3_3', true), item('lift', '3_4', false), item('lift', '3_5', false),
  item('slope', '3_1', true), item('slope', '4_1', false, false), item('lift', '0_1', false), item('snowpark', '3_7', false),
  { Id: 'dss_491', IsOpen: true, Active: false },
]
const answer = (items = real) => {
  const Items = [...items, ...Array.from({ length: 500 }, (_, i) => item('slope', `9_${i}`, true))]
  return { TotalResults: Items.length, Items }
}
const reply = body => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body))
const store = new Map()
const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }

test('closed when every matched record is closed; totals count official records', () => {
  const open = new Map([['lift:3_1', false], ['lift:3_2', false], ['lift:3_3', true], ['lift:3_4', false], ['lift:3_5', false], ['slope:3_1', true], ['lift:0_1', true]])
  const now = Date.now(), s = readStatus(data, open, now)
  assert.deepEqual([...s.closed], [1, 3])
  assert.equal(s.unknown.has(2), true)
  assert.deepEqual([...s.valleys], [['3', { lifts: [1, 5], pistes: [1, 1] }]])
  assert.equal(s.checked, now)
})

test('yesterday still closes, anything older closes nothing', () => {
  const at = (day, h = 12) => new Date(2026, 11, day, h).getTime()
  assert.equal(outdated(at(27, 0), at(28, 23)), false)
  assert.equal(outdated(at(26, 23), at(28, 0)), true)
  const open = new Map([['lift:3_1', false]]), old = readStatus(data, open, Date.now() - 3 * 864e5)
  assert.deepEqual([old.closed.size, old.old, old.valleys.get('3').lifts], [0, true, [0, 1]])
  assert.deepEqual([...readStatus(data, open, Date.now()).closed], [1])
})

test('a way without a usable record is unknown, until the status is too old to say anything', () => {
  const open = new Map([['lift:3_1', false], ['lift:3_3', true], ['slope:3_1', true]])
  // 2 has one of its two records, which is open; 3 has none, 4 no dss, 5 and 7 point at records the answer lacks.
  assert.deepEqual([...readStatus(data, open, Date.now()).unknown], [3, 4, 5, 7])
  assert.equal(readStatus(data, open, Date.now() - 3 * 864e5).unknown.size, 0)
})

const on = (...pairs) => new Map(pairs)
const piste = (...pairs) => ({ type: 'piste', on: on(...pairs) })

test('records that disagree never read as open: a line or lift is unknown, an outline closed', () => {
  const dss = ['3_1', '3_2']
  const both = { lifts: [{ id: 1, dss }], pistes: [{ id: 2, dss }, { id: 3, dss, area: true }, { id: 4, dss: ['3_2'], area: true }, { id: 5, dss: ['3_1', '3_9'], area: true }] }
  const s = readStatus(both, new Map([['lift:3_1', true], ['lift:3_2', false], ['slope:3_1', true], ['slope:3_2', false]]), Date.now())
  assert.deepEqual([[...s.closed], [...s.unknown]], [[3, 4], [1, 2]])
})

test('a lift step counts by its own lift, a piste step from 200 m skied on unknown ways', () => {
  const lift = { type: 'lift', id: 8, on: on([2, 60], [8, 900]) }
  assert.equal(isUnknown(lift, new Set([2])), false)
  assert.equal(isUnknown(lift, new Set([8])), true)
  assert.equal(isUnknown(piste([1, 150], [2, 900]), new Set([1])), false)
  assert.equal(isUnknown(piste([1, 150], [2, 60]), new Set([1, 2])), true)
  assert.equal(isUnknown({ type: 'walk', on: on() }, new Set([1])), false)
})

test('a route records the metres skied on each way, not the length of the way', () => {
  const at = m => [46.5 + m / 111320, 11.8, 2000 - m / 10]
  const way = (id, from, to) => ({ id, name: 'Long', level: 'easy', line: [at(from), at(to)] })
  const g = buildGraph({ lifts: [], pistes: [way(1, 0, 400), way(2, 400, 1400)] })
  const r = findRoute(g, [{ node: g.ways[0].nodes[0], sec: 0 }], [{ node: g.ways[1].nodes[5], sec: 0 }])
  const [[, first], [, second]] = r.steps[0].on
  assert.ok(Math.abs(first - 400) < 25 && second < 150, `${first} ${second}`)
  assert.equal(isUnknown(r.steps[0], new Set([2])), false)
  assert.equal(isUnknown(r.steps[0], new Set([1])), true)
})

const pieces = { 1: { name: 'Sponata', ref: '27' }, 2: { name: 'Sponata', ref: '24' }, 3: {}, 4: { ref: '5' }, 5: { name: 'Gran Risa' }, 6: { name: 'Furcia 12 A', ref: '12A' } }
const note = (steps, unknown, dest) => unknownNote(steps, new Set(unknown), { piece: id => pieces[id], liftLabel: s => `${s.name} chairlift`, dest })

test('the bold line names only lifts and signposted pistes; an unnamed destination is "this piste"', () => {
  assert.equal(note([piste([3, 500])], [3]), '')
  assert.equal(note([piste([3, 500]), { type: 'lift', id: 9, name: 'Bamby', on: on() }], [3, 9]), 'Status unknown: Bamby chairlift')
  assert.equal(note([piste([4, 300]), piste([5, 300])], [4, 5]), 'Status unknown: piste 5, Gran Risa')
  assert.equal(note([], [3], piste([3, 500])), 'Status unknown: this piste')
  assert.equal(note([piste([3, 500])], [3], piste([3, 500])), 'Status unknown: this piste')
  assert.equal(note([], [3], piste([3, 100])), '')
})

test('the bold line names the unknown piece by its own name and number', () => {
  assert.equal(note([piste([1, 900], [2, 300])], [2]), 'Status unknown: Sponata 24')
  assert.equal(note([piste([6, 300])], [6]), 'Status unknown: Furcia 12 A')
  assert.equal(note([piste([1, 300], [2, 300])], [1, 2]), 'Status unknown: Sponata 27, Sponata 24')
  assert.equal(note([piste([1, 300]), piste([2, 300]), piste([4, 300])], [1, 2, 4]), 'Status unknown: 3 pistes')
  // A short touch of a signposted piece is not worth naming.
  assert.equal(note([piste([3, 500], [2, 40])], [2, 3]), '')
  assert.equal(note([piste([2, 260], [1, 20])], [1, 2]), 'Status unknown: Sponata 24')
})

test('loading reads the answer, keeps it, and tells the listener', async () => {
  globalThis.localStorage = storage
  let asked
  globalThis.fetch = async url => { asked = url; return reply(answer())() }
  const s = createStatus(data), heard = []
  assert.equal(s.value, null)
  s.onChange(v => heard.push(v))
  assert.equal(await s.load(), true)
  assert.match(asked, /fields=Id,IsOpen,Active&pagesize=2000$/)
  assert.deepEqual([...s.value.closed], [1, 3])
  // The inactive slope and region 0 do not count.
  assert.deepEqual(s.value.valleys.get('3'), { lifts: [1, 5], pistes: [1, 1] })
  assert.equal(s.value.valleys.has('4') || s.value.valleys.has('0'), false)
  assert.deepEqual(heard, [s.value])
  assert.deepEqual(createStatus(data).value, s.value)
})

test('every kind of bad answer leaves the last good status in place', async () => {
  globalThis.localStorage = storage
  globalThis.fetch = reply(answer())
  const s = createStatus(data)
  await s.load()
  const good = s.value, saved = store.get('skips-status'), full = JSON.stringify(answer())
  s.onChange(() => assert.fail('nothing changed'))
  const bad = {
    offline: async () => { throw new TypeError('Failed to fetch') },
    timeout: async () => { throw new DOMException('timed out', 'TimeoutError') },
    'server error': async () => new Response(full, { status: 503 }),
    'html page': reply('<!doctype html><title>Sorry</title>'),
    'cut off': reply(full.slice(0, full.length / 2)),
    'too few': reply({ TotalResults: real.length, Items: real }),
    'missing records': reply({ ...answer(), TotalResults: 5000 }),
    'no open field': reply({ TotalResults: 600, Items: Array(600).fill({ Id: 'urn:odhactivitypoi:dss:lift:3_1' }) }),
    'not an answer': reply('null'),
  }
  for (const [name, f] of Object.entries(bad)) {
    globalThis.fetch = f
    assert.equal(await s.load(), false, name)
    assert.equal(s.value, good, name)
    assert.equal(store.get('skips-status'), saved, name)
  }
})

test('broken or missing storage never throws', async () => {
  const broken = () => { throw new Error('denied') }
  globalThis.fetch = reply(answer())
  for (const storage of [undefined, { getItem: broken, setItem: broken }, { getItem: () => '{half', setItem: broken }, { getItem: () => '{}', setItem: broken }]) {
    globalThis.localStorage = storage
    const s = createStatus(data)
    assert.equal(s.value, null)
    assert.equal(await s.load(), true)
    assert.equal(s.value.closed.size, 2)
  }
})
