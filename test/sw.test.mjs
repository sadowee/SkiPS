import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'

const app = new URL('../app/', import.meta.url), on = {}, deleted = []
let files
const caches = {
  open: async () => ({ addAll: async requests => { files = requests.map(r => r.url) } }),
  keys: async () => ['alta-badia', 'skips-1', 'someone-else'],
  delete: async k => deleted.push(k),
}
new Function('self', 'caches', 'Request', readFileSync(new URL('sw.js', app), 'utf8'))(
  { addEventListener: (type, fn) => { on[type] = fn } }, caches, function (url) { this.url = url })
const run = async type => { let done; on[type]({ waitUntil: p => { done = p } }); await done }

test('offline cache lists everything the app loads, and only files that exist', async () => {
  await run('install')
  for (const f of files) assert.ok(f === './' || existsSync(new URL(f, app)), `${f} is listed but missing`)
  const needed = readdirSync(app, { recursive: true })
    .filter(f => /\.(html|css|m?js|json|geojson|svg|png|woff2|webmanifest)$/.test(f) && f !== 'sw.js')
  assert.deepEqual(needed.filter(f => !files.includes(f)), [])
})

test('activating removes only our older caches', async () => {
  await run('activate')
  assert.deepEqual(deleted, ['alta-badia', 'skips-1'])
})
