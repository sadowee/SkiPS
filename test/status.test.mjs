import test from 'node:test'
import assert from 'node:assert/strict'
import { createStatus, outdated, readStatus } from '../app/status.js'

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

test('closed only when every matched record is closed; totals count official records', () => {
  const open = new Map([['lift:3_1', false], ['lift:3_2', false], ['lift:3_3', true], ['lift:3_4', false], ['lift:3_5', false], ['slope:3_1', true], ['lift:0_1', true]])
  const now = Date.now(), s = readStatus(data, open, now)
  assert.deepEqual([...s.closed], [1, 3])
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
