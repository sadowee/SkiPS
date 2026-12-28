// Answers from the cache. A new version installs whole and takes over only once every tab of the old one is closed,
// so one page never mixes old and new files. Bump CACHE whenever any listed file changes.
const CACHE = 'skips-5'
// Map cells, shared with offline.js and kept across versions. Browsing adds to it too: it can never hold more than the
// one copy of each cell, so the size of the area is its limit.
const MAP = 'skips-map-1'
const CELL = /\/(map\/12\/\d+-\d+\.bin|terrain\/12\/\d+\/\d+\.png)$/
// Zoom 10 and 11 of the whole terrain rectangle (data.bounds).
const terrain = (z, x0, x1, y0, y1) => Array.from({ length: x1 - x0 + 1 }, (_, i) => Array.from({ length: y1 - y0 + 1 }, (_, j) => `terrain/${z}/${x0 + i}/${y0 + j}.png`)).flat()
const FILES = [
  './', 'index.html', 'style.css', 'app.js', 'map.js', 'offline.js', 'position.js', 'trip.js', 'route.js', 'status.js', 'search.js',
  'data.json', 'icons.svg', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png',
  'fonts/signika-latin.woff2', 'fonts/signika-latin-ext.woff2', 'fonts/signika-negative-latin.woff2', 'fonts/signika-negative-latin-ext.woff2',
  'maplibre/maplibre-gl.mjs', 'maplibre/maplibre-gl-worker.mjs', 'maplibre/maplibre-gl.css', 'map/overview.bin',
  ...terrain(10, 544, 547, 360, 363), ...terrain(11, 1088, 1094, 721, 726),
]
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))))
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(
  keys.filter(k => k !== CACHE && /^(skips-\d|alta-badia)/.test(k)).map(k => caches.delete(k))))))

async function cell(e) {
  const cache = await caches.open(MAP)
  const hit = await cache.match(e.request, { ignoreSearch: true })
  if (hit) return hit
  const res = await fetch(e.request)
  if (res.status === 200 && !res.headers.get('content-type')?.startsWith('text/html'))
    e.waitUntil(cache.put(e.request.url.split('?')[0], res.clone()).catch(() => {})) // a full phone still gets its map
  return res
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  e.respondWith(CELL.test(url.pathname) ? cell(e) : caches.open(CACHE).then(async c => await c.match(e.request, { ignoreSearch: true }) ?? fetch(e.request)))
})
