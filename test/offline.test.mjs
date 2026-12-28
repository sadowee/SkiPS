import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

const files = new Map(), storage = new Map(), asked = []
let net, full, persisted = 0, running = 0, most = 0
const cache = {
  keys: async () => [...files.keys()].map(url => ({ url })),
  put: async (url, res) => { if (full) throw Object.assign(new Error('no room'), { name: 'QuotaExceededError' }); files.set(url, res) },
  delete: async url => files.delete(url),
}
const global = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
global('caches', { open: async () => cache })
global('localStorage', { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) })
global('navigator', { onLine: true, storage: { persist: async () => { persisted++ } } })
global('fetch', async url => {
  asked.push(url); most = Math.max(most, ++running)
  await new Promise(r => setImmediate(r)); running--
  return net(url)
})
// Retries wait seconds; the tests need not.
const later = setTimeout
global('setTimeout', (fn, ms) => later(fn, 0))

const { savedValleys, saveValley, removeValley, saveCells } = await import('../app/offline.js')
const valley = (id, n, from = 0) => ({ id, cells: Array.from({ length: n }, (_, i) => `${2176 + from + i}-1446`) })
const ok = () => new Response('tile')

beforeEach(() => { files.clear(); storage.clear(); asked.length = 0; net = ok; full = false; most = 0 })

test('saves every file of a valley, six at a time, and asks to keep them', async () => {
  const progress = []
  await saveValley(valley('3', 10), p => progress.push(p))
  assert.equal(files.size, 20)
  assert.equal(most, 6)
  assert.equal(progress[0], 0)
  assert.equal(progress.at(-1), 1)
  assert.equal(persisted, 1)
  assert.deepEqual(await savedValleys(), ['3'])
  files.delete([...files.keys()][0])
  assert.deepEqual(await savedValleys(), [], 'a valley with a file missing is not saved')
})

test('a flaky network is retried, and saving again only fetches what is missing', async () => {
  let n = 0
  net = () => { if (++n % 3 === 0) throw new TypeError('dropped'); return ok() }
  await saveValley(valley('3', 4))
  assert.equal(files.size, 8)
  storage.clear(); files.delete([...files.keys()][0]); asked.length = 0; net = ok
  await saveValley(valley('3', 4))
  assert.equal(asked.length, 1)
})

test('says when the network is gone or storage is full', async () => {
  net = () => { throw new TypeError('offline') }
  await assert.rejects(saveValley(valley('3', 2)), { code: 'offline' })
  assert.deepEqual(await savedValleys(), [])
  net = ok; full = true
  await assert.rejects(saveValley(valley('3', 2)), { code: 'full' })
  await assert.rejects(saveCells(['2176-1446']), { code: 'full' })
  net = () => new Response('', { status: 500 }); full = false
  await assert.rejects(saveCells(['2176-1446']), { code: 'failed' })
})

test('removing a valley keeps what another one needs', async () => {
  await saveValley(valley('3', 3))
  await saveValley(valley('6', 3, 2))
  await removeValley({ id: '3' })
  assert.deepEqual([...files.keys()].filter(f => f.endsWith('.bin')).map(f => f.slice(-13, -4)).sort(), ['2178-1446', '2179-1446', '2180-1446'])
  assert.deepEqual(await savedValleys(), ['6'])
})

test('removing a valley while it saves stops it and leaves nothing', async () => {
  const job = saveValley(valley('3', 10))
  await new Promise(r => setImmediate(r))
  await removeValley({ id: '3' })
  await assert.rejects(job, { code: 'removed' })
  assert.equal(files.size, 0)
})
