import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'

const app = new URL('../app/', import.meta.url), on = {}, deleted = [], stored = new Map(), fetched = []
let files, answer
const map = {
  match: async r => stored.get(r.url.split('?')[0])?.clone(),
  put: async (url, res) => stored.set(url, res),
}
const caches = {
  open: async name => name === 'skips-map-1' ? map : { addAll: async requests => { files = requests.map(r => r.url) }, match: async () => undefined },
  keys: async () => ['alta-badia', 'skips-1', 'skips-3', 'skips-4', 'skips-5', 'skips-6', 'skips-7', 'skips-8', 'skips-9', 'skips-10', 'skips-map-1', 'someone-else'],
  delete: async k => deleted.push(k),
}
new Function('self', 'caches', 'Request', 'location', 'fetch', readFileSync(new URL('sw.js', app), 'utf8'))(
  { addEventListener: (type, fn) => { on[type] = fn } }, caches, function (url) { this.url = url },
  { origin: 'https://ski.test' }, async r => { fetched.push(r.url); return answer() })
const run = async type => { let done; on[type]({ waitUntil: p => { done = p } }); await done }
const get = async path => {
  let res, kept
  on.fetch({ request: { method: 'GET', url: `https://ski.test/${path}` }, respondWith: p => { res = p }, waitUntil: p => { kept = p } })
  res = await res; await kept
  return res
}

test('offline cache lists everything the app loads, and only files that exist', async () => {
  await run('install')
  for (const f of files) assert.ok(f === './' || existsSync(new URL(f, app)), `${f} is listed but missing`)
  const needed = readdirSync(app, { recursive: true })
    .filter(f => /\.(html|css|m?js|json|geojson|svg|png|bin|webmanifest)$/.test(f) && f !== 'sw.js' && !/^(map|terrain)\/12\//.test(f))
  assert.deepEqual(needed.filter(f => !files.includes(f)), [])
})

test('activating removes only our older caches, never the saved map', async () => {
  await run('activate')
  assert.deepEqual(deleted, ['alta-badia', 'skips-1', 'skips-3', 'skips-4', 'skips-5', 'skips-6', 'skips-7', 'skips-8', 'skips-9'])
})

test('map cells are kept when fetched and then answered from the cache', async () => {
  for (const path of ['map/12/2184-1446.bin', 'terrain/12/2184/1446.png']) {
    fetched.length = 0
    answer = () => new Response('tile')
    assert.equal(await (await get(path)).text(), 'tile')
    assert.equal(await (await get(`${path}?v=2`)).text(), 'tile')
    assert.equal(fetched.length, 1)
  }
})

test('only good answers are kept', async () => {
  for (const bad of [() => new Response('', { status: 404 }), () => new Response('<p>Sign in', { headers: { 'content-type': 'text/html' } })]) {
    stored.clear(); answer = bad
    await get('map/12/1-1.bin')
    assert.equal(stored.size, 0)
  }
})
