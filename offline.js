// Saving valleys for use without internet. Files go to their own cache, which sw.js answers from and never deletes.
// Beyond docs/all-valleys.md: every function is async; savedValleys() resolves to a list of valley ids; saveValley's
// onProgress gets 0 to 1; saveValley and saveCells reject with an Error whose `code` is 'full' (no storage left),
// 'offline' (network gone), 'removed' (removeValley cancelled it) or 'failed'. Saving again carries on where it stopped.
const CACHE = 'skips-map-1'
const KEY = 'skips-valleys' // localStorage: { valley id: { cells, done } }
const TRIES = 5, PARALLEL = 6

const url = path => new URL(path, import.meta.url).href
const filesOf = cells => [...new Set(cells)].flatMap(c => {
  const [x, y] = c.split('-')
  return [url(`map/12/${c}.bin`), url(`terrain/12/${x}/${y}.png`)]
})
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {} } catch { return {} } }
const write = all => { try { localStorage.setItem(KEY, JSON.stringify(all)) } catch { throw fail('full') } }
const fail = code => Object.assign(new Error(`saving failed: ${code}`), { code })
const cached = async cache => new Set((await cache.keys()).map(r => r.url))

// One queue for all callers, so two valleys at once still mean six requests.
let running = 0
const queue = []
async function slot(job) {
  while (running >= PARALLEL) await new Promise(r => queue.push(r))
  running++
  try { return await job() } finally { running--; queue.shift()?.() }
}

async function get(cache, file, stopped) {
  for (let i = 1; ; i++) {
    if (stopped()) return
    let code = 'offline'
    try {
      const res = await fetch(file, { signal: AbortSignal.timeout(30000) })
      // A hotel's sign-in page answers 200 with HTML: never keep that as a map.
      if (res.ok && !res.headers.get('content-type')?.startsWith('text/html')) {
        const body = await res.blob()
        if (stopped()) return
        try {
          return await cache.put(file, new Response(body, { headers: res.headers }))
        } catch (e) { throw e.name === 'QuotaExceededError' ? fail('full') : e }
      }
      code = 'failed'
    } catch (e) { if (e.code === 'full') throw e }
    if (i === TRIES || navigator.onLine === false) throw fail(navigator.onLine === false ? 'offline' : code)
    await new Promise(r => setTimeout(r, 500 * 2 ** i))
  }
}

async function download(cells, onProgress, cancelled = () => false) {
  let cache, have
  try { cache = await caches.open(CACHE); have = await cached(cache) } catch { throw fail('failed') }
  const files = filesOf(cells), todo = files.filter(f => !have.has(f))
  let done = files.length - todo.length, error
  const report = () => onProgress?.(files.length ? done / files.length : 1)
  report()
  const stopped = () => Boolean(error) || cancelled()
  await Promise.all(todo.map(file => slot(async () => {
    if (stopped()) return
    try {
      await get(cache, file, stopped)
      if (!stopped()) { done++; report() }
    } catch (e) { error ??= e }
  })))
  if (cancelled()) throw fail('removed')
  if (error) throw error
}

export async function savedValleys() {
  const all = read()
  if (!Object.keys(all).length) return []
  const have = await cached(await caches.open(CACHE))
  // The browser may have thrown files away since: look, do not trust the note.
  return Object.keys(all).filter(id => all[id].done && filesOf(all[id].cells).every(f => have.has(f)))
}

const saving = new Map() // valley id -> { promise, listeners, removed }

export function saveValley({ id, cells }, onProgress) {
  let job = saving.get(id)
  if (job) { if (onProgress) job.listeners.add(onProgress); return job.promise }
  job = { listeners: new Set(onProgress ? [onProgress] : []), removed: false }
  saving.set(id, job)
  job.promise = (async () => {
    const all = read()
    if (!Object.keys(all).length) navigator.storage?.persist?.().catch(() => {})
    // Noted before the first file, so that removeValley can clear away a half-saved valley.
    write({ ...all, [id]: { cells, done: false } })
    await download(cells, p => job.listeners.forEach(fn => fn(p)), () => job.removed)
    write({ ...read(), [id]: { cells, done: true } })
  })().finally(() => { if (saving.get(id) === job) saving.delete(id) })
  return job.promise
}

export async function removeValley({ id }) {
  const job = saving.get(id)
  if (job) { job.removed = true; saving.delete(id) }
  const all = read(), gone = all[id]
  if (!gone) return
  delete all[id]
  write(all)
  const keep = new Set(Object.values(all).flatMap(v => filesOf(v.cells)))
  const cache = await caches.open(CACHE)
  await Promise.all(filesOf(gone.cells).filter(f => !keep.has(f)).map(f => cache.delete(f)))
}

export function saveCells(cells) { return download(cells) }
