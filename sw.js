// Answers from the cache. A new version installs whole and takes over only once every tab of the old one is closed,
// so one page never mixes old and new files. Bump CACHE whenever any listed file changes.
const CACHE = 'skips-3'
const FILES = [
  './', 'index.html', 'style.css', 'app.js', 'map.js', 'position.js', 'trip.js', 'route.js',
  'data.json', 'basemap.geojson', 'icons.svg', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png',
  'fonts/signika-latin.woff2', 'fonts/signika-latin-ext.woff2', 'fonts/signika-negative-latin.woff2', 'fonts/signika-negative-latin-ext.woff2',
  'maplibre/maplibre-gl.mjs', 'maplibre/maplibre-gl-worker.mjs', 'maplibre/maplibre-gl.css',
  'terrain/10/545/361.png', 'terrain/10/545/362.png', 'terrain/10/546/361.png', 'terrain/10/546/362.png', 'terrain/11/1091/723.png',
  'terrain/11/1091/724.png', 'terrain/11/1092/723.png', 'terrain/11/1092/724.png', 'terrain/12/2182/1446.png', 'terrain/12/2182/1447.png',
  'terrain/12/2182/1448.png', 'terrain/12/2183/1446.png', 'terrain/12/2183/1447.png', 'terrain/12/2183/1448.png', 'terrain/12/2184/1446.png',
  'terrain/12/2184/1447.png', 'terrain/12/2184/1448.png', 'terrain/13/4364/2893.png', 'terrain/13/4364/2894.png', 'terrain/13/4364/2895.png',
  'terrain/13/4364/2896.png', 'terrain/13/4364/2897.png', 'terrain/13/4365/2893.png', 'terrain/13/4365/2894.png', 'terrain/13/4365/2895.png',
  'terrain/13/4365/2896.png', 'terrain/13/4365/2897.png', 'terrain/13/4366/2893.png', 'terrain/13/4366/2894.png', 'terrain/13/4366/2895.png',
  'terrain/13/4366/2896.png', 'terrain/13/4366/2897.png', 'terrain/13/4367/2893.png', 'terrain/13/4367/2894.png', 'terrain/13/4367/2895.png',
  'terrain/13/4367/2896.png', 'terrain/13/4367/2897.png', 'terrain/13/4368/2893.png', 'terrain/13/4368/2894.png', 'terrain/13/4368/2895.png',
  'terrain/13/4368/2896.png', 'terrain/13/4368/2897.png',
]
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))))
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(
  keys.filter(k => k !== CACHE && /^(skips|alta-badia)/.test(k)).map(k => caches.delete(k))))))
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  e.respondWith(caches.open(CACHE).then(async c => await c.match(e.request, { ignoreSearch: true }) ?? fetch(e.request)))
})
