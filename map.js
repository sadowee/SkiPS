// The only module that knows MapLibre's [lon, lat]. Colours, widths and markers follow design/maps.py.
// Beyond docs/all-valleys.md: createMap's `valley` and home() take a valley id or a data.valleys entry. home() without
// one goes back to the last given, else the whole area. onPick's valley is the data.valleys entry itself (it has `cells`).
import * as gl from './maplibre/maplibre-gl.mjs'

const LIGHT = { land: '#F7F9FC', wood: '#D3E4DA', rock: '#E9EDF3', town: '#ECEAEA', water: '#A8D0F0', building: '#D3D3DA', road: '#fff', roadedge: '#CDD5E0', main: '#FBE3A2', mainedge: '#E3C677',
  runs: ['#0072BC', '#CE2B26', '#15181E'], pale: ['#B5D0E6', '#EBC2BF', '#B4BBC7'], case: '#fff', rim: '#fff', palerim: '#fff', lift: '#1C2F4D', palelift: '#7B879B', ink: '#0F1C30', tile: '#1C2F4D', label: '#1C2F4D', slate: '#53617A',
  tree: '#B4CFC0', sign: ['#0072BC', '#CE2B26', '#15181E'], signrim: '#fff', hut: '#8A5427', shadow: 'rgba(58,92,148,.52)', glow: 'rgba(255,255,255,.95)', accent: 'rgba(58,92,148,.12)', shut: '#6B7B95', shutink: '#4C5B75', shutbg: '#fff',
  route: ['#fff', '#101C33', '#2340E6'], dash: '#fff', past: '#A9B5C6', sky: ['#BFDCF5', '#E3EFFA', '#EDF4FB'] }
const DARK = { land: '#1D2A40', wood: '#1A3540', rock: '#26334A', town: '#29344A', water: '#2A5C8C', building: '#3A4A66', road: '#40526F', roadedge: '#18233A', main: '#8A7440', mainedge: '#18233A',
  runs: ['#3FA9F5', '#FF6A60', '#080B10'], pale: ['#31506F', '#65414A', '#111827'], case: '#111B2D', rim: '#DCE6F3', palerim: '#64748E', lift: '#C4D2E8', palelift: '#6B7F9F', ink: '#F2F6FC', tile: '#40587F', label: '#D3DFF0', slate: '#A6B6CD',
  tree: '#132C37', sign: ['#146EAF', '#CC342D', '#0A0D13'], signrim: '#DCE6F3', hut: '#A2683A', shadow: 'rgba(3,7,16,.7)', glow: 'rgba(150,185,240,.30)', accent: 'rgba(3,7,16,.2)', shut: '#8FA0BA', shutink: '#A9B8CF', shutbg: '#16223A',
  route: ['#0B1424', '#F2F6FC', '#6B86FF'], dash: '#40587F', past: '#5F7392', sky: ['#0A1222', '#14203A', '#1D2A40'] }

const FONT = 'Signika Map'
const NAV_ZOOM = 17, NAV_PITCH = 63
const HOME_ZOOM = 11.25, VALLEY_ZOOM = 10.8 // a valley opens no further out than the first; below the second, only valleys are named
const RETRY = 30000
const grade = level => level === 'intermediate' ? 1 : level === 'advanced' || level === 'expert' ? 2 : 0
const ll = p => [p[1], p[0]]
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const lerp = (a, b, k) => a + (b - a) * k
const turn = (from, to) => ((to - from) % 360 + 540) % 360 - 180
const lerpAngle = (a, b, k) => (a + turn(a, b) * k + 360) % 360
const KY = 111320, KX = KY * Math.cos(46.56 * Math.PI / 180)
const dist = (a, b) => Math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * KX)
const bearingTo = (a, b) => (Math.atan2((b[1] - a[1]) * KX, (b[0] - a[0]) * KY) * 180 / Math.PI + 360) % 360
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const feature = (type, coordinates, properties = {}) => ({ type: 'Feature', properties, geometry: { type, coordinates } })
const collection = features => ({ type: 'FeatureCollection', features })
const NONE = collection([])

function pointAt(line, at) {
  let i = 1
  while (i < line.length - 1 && line[i][3] < at) i++
  const a = line[i - 1], b = line[i], t = b[3] > a[3] ? clamp((at - a[3]) / (b[3] - a[3]), 0, 1) : 0
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]
}

// Our own family name, so the map does not depend on the stylesheet. A missing file leaves the fallback font.
async function loadFont() {
  const faces = [['latin', 'U+0-FF,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'],
    ['latin-ext', 'U+100-2BA,U+2BD-2C5,U+2C7-2CC,U+2CE-2D7,U+2DD-2FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF']]
  await Promise.all(faces.map(([name, unicodeRange]) => {
    const face = new FontFace(FONT, `url("${new URL(`fonts/signika-${name}.woff2`, import.meta.url)}")`, { weight: '400 700', unicodeRange })
    document.fonts.add(face)
    return face.load().catch(() => {})
  }))
}

async function loadIcons() {
  const doc = new DOMParser().parseFromString(await (await fetch(new URL('icons.svg', import.meta.url))).text(), 'image/svg+xml')
  return Object.fromEntries([...doc.querySelectorAll('symbol')].map(s => [s.id, [...s.querySelectorAll('path')].map(p => ({ path: new Path2D(p.getAttribute('d')), line: +p.getAttribute('stroke-width') }))]))
}

// The base map comes in packs: gzip of a little-endian header length, a JSON {"z/x/y": [offset, length]} and the tiles.
const packs = new Map() // url -> unpacked pack, least recently used first
function pack(url) {
  let p = packs.get(url)
  if (p) packs.delete(url)
  else {
    p = (async () => {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) })
      if (res.status === 404) return null
      if (!res.ok) throw new Error(`${res.status} ${url}`)
      const all = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      const size = new DataView(all).getUint32(0, true)
      return { header: JSON.parse(new TextDecoder().decode(new Uint8Array(all, 4, size))), body: new Uint8Array(all, 4 + size) }
    })()
    p.catch(() => packs.delete(url))
  }
  packs.set(url, p)
  if (packs.size > 24) packs.delete(packs.keys().next().value)
  return p
}
const coords = url => url.slice(url.indexOf('//') + 2).split('/').map(Number)
// What could not be fetched is drawn without; createMap asks for it again. (Not with the protocol's `expires`: a tile
// that once had it reloads in an endless loop when the next answer comes without.)
let missed = false
const later = data => { missed = true; return { data } }

function mapProtocol() {
  gl.addProtocol('skimap', async ({ url }) => {
    const [z, x, y] = coords(url)
    const file = z < 12 ? 'map/overview.bin' : `map/12/${x >> z - 12}-${y >> z - 12}.bin`
    try {
      const p = await pack(new URL(file, import.meta.url).href)
      const at = p?.header[`${z}/${x}/${y}`]
      return { data: at ? p.body.slice(at[0], at[0] + at[1]).buffer : new ArrayBuffer(0) }
    } catch { return later(new ArrayBuffer(0)) }
  })
}

// Elevation is only real over data.bounds (whole zoom 12 tiles). Beyond it, it is mirrored outwards: hills to the
// horizon. Zoom 10 and 11 are in the core cache and read as one picture each; zoom 12 is read tile by tile, and
// whatever else is asked for (8, 9, or a zoom 12 tile that is not here) is resampled from those two.
function demProtocol([[south, west], [north, east]]) {
  const col = lon => Math.round((lon + 180) / 360 * 4096) / 4096
  const row = lat => Math.round((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 4096) / 4096
  const real = [col(west), row(north), col(east), row(south)]
  const png = async (z, x, y) => {
    const res = await fetch(new URL(`terrain/${z}/${x}/${y}.png`, import.meta.url), { signal: AbortSignal.timeout(20000) })
    if (!res.ok) throw Object.assign(new Error(res.status), { gone: res.status === 404 })
    return createImageBitmap(await res.blob(), { colorSpaceConversion: 'none' })
  }
  const mosaics = []
  const load = async z => {
    const [x0, y0, x1, y1] = real.map(v => Math.round(v * 2 ** z * 256))
    const c = new OffscreenCanvas(x1 - x0, y1 - y0).getContext('2d', { willReadFrequently: true })
    const jobs = []
    for (let x = Math.floor(x0 / 256); x * 256 < x1; x++) for (let y = Math.floor(y0 / 256); y * 256 < y1; y++)
      jobs.push(png(z, x, y).then(img => c.drawImage(img, x * 256 - x0, y * 256 - y0)))
    await Promise.all(jobs)
    return { x0, y0, w: x1 - x0, h: y1 - y0, px: new Uint32Array(c.getImageData(0, 0, x1 - x0, y1 - y0).data.buffer) }
  }
  const mosaic = z => mosaics[z] ??= load(z).catch(e => { delete mosaics[z]; throw e })
  const mirror = (v, n) => { v = ((v % (2 * n)) + 2 * n) % (2 * n); return v < n ? v : 2 * n - 1 - v }

  const resample = async (z, x, y, mz) => {
    const m = await mosaic(mz), step = 2 ** (mz - z)
    const out = new ImageData(256, 256), px = new Uint32Array(out.data.buffer)
    const col = i => mirror(i - m.x0, m.w), line = j => mirror(j - m.y0, m.h) * m.w
    // Heights are averaged and interpolated as numbers: the colour channels one by one would tear at every carry.
    const height = p => ((p & 255) << 16) + (p & 0xff00) + (p >> 16 & 255)
    const colour = v => 0xff000000 | (v & 255) << 16 | v & 0xff00 | v >> 16
    for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
      let v = 0
      if (step === 1) { px[j * 256 + i] = m.px[line(y * 256 + j) + col(x * 256 + i)]; continue }
      if (step > 1) {
        for (let b = 0; b < step; b++) for (let a = 0; a < step; a++) v += height(m.px[line((y * 256 + j) * step + b) + col((x * 256 + i) * step + a)])
        v /= step * step
      } else {
        const fx = (x * 256 + i + .5) * step - .5, fy = (y * 256 + j + .5) * step - .5, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0
        const at = (a, b) => height(m.px[line(b) + col(a)])
        v = lerp(lerp(at(x0, y0), at(x0 + 1, y0), tx), lerp(at(x0, y0 + 1), at(x0 + 1, y0 + 1), tx), ty)
      }
      px[j * 256 + i] = colour(Math.round(v))
    }
    return createImageBitmap(out, { colorSpaceConversion: 'none' })
  }

  const fine = async (x, y) => {
    const [x0, y0, x1, y1] = real.map(v => Math.round(v * 4096))
    const fold = (v, from, n) => [from + mirror(v - from, n), Math.floor((v - from) / n) & 1]
    const [tx, flipX] = fold(x, x0, x1 - x0), [ty, flipY] = fold(y, y0, y1 - y0)
    const img = await png(12, tx, ty)
    if (!flipX && !flipY) return img
    const c = new OffscreenCanvas(256, 256), g = c.getContext('2d')
    g.translate(flipX ? 256 : 0, flipY ? 256 : 0); g.scale(flipX ? -1 : 1, flipY ? -1 : 1); g.drawImage(img, 0, 0)
    return c.transferToImageBitmap()
  }

  gl.addProtocol('skidem', async ({ url }) => {
    const [z, x, y] = coords(url)
    try {
      if (z !== 12) return { data: await resample(z, x, y, clamp(z, 10, 11)) }
      try { return { data: await fine(x, y) } } catch (e) {
        const data = await resample(z, x, y, 11)
        return e.gone ? { data } : later(data)
      }
    } catch {
      const flat = new ImageData(new Uint8ClampedArray(256 * 256 * 4).map((_, i) => [128, 0, 0, 255][i % 4]), 256, 256)
      return later(await createImageBitmap(flat))
    }
  })
}

const R = 2 // image pixel ratio
function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w * R; c.height = h * R
  const x = c.getContext('2d', { willReadFrequently: true }); x.scale(R, R); draw(x)
  return x.getImageData(0, 0, c.width, c.height)
}
function glyph(x, paths, left, top, size, color = '#fff') {
  x.save(); x.translate(left, top); x.scale(size / 256, size / 256); x.fillStyle = x.strokeStyle = color; x.lineCap = x.lineJoin = 'round'
  for (const { path, line } of paths) line ? (x.lineWidth = line, x.stroke(path)) : x.fill(path) // the chair and drag lift icons are lines
  x.restore()
}
// Navy or timber rounded square: shape says "lift" or "hut".
const tile = (C, fill, icon, s) => canvas(s + 8, s + 8, x => {
  x.shadowColor = 'rgba(15,28,48,.35)'; x.shadowBlur = 6; x.shadowOffsetY = 3
  x.beginPath(); x.roundRect(4, 4, s, s, s / 6); x.fillStyle = '#fff'; x.fill()
  x.shadowColor = 'transparent'
  x.beginPath(); x.roundRect(6, 6, s - 4, s - 4, s / 6 - 1.5); x.fillStyle = fill; x.fill()
  glyph(x, icon, 4 + s * .17, 4 + s * .17, s * .66)
})
// Tree crowns scattered over the woods close up: uneven sizes and gaps, or they read as polka dots. Round, because the pattern turns with the map.
const trees = C => canvas(128, 128, x => {
  let seed = 7
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const crowns = []
  for (let i = 0; i < 2200 && crowns.length < 190; i++) {
    const c = [random() * 128, random() * 128, 1.6 + random() ** 2 * 3.2]
    const gap = v => Math.min(Math.abs(v), 128 - Math.abs(v)) // across the seam too
    if (crowns.every(o => Math.hypot(gap(o[0] - c[0]), gap(o[1] - c[1])) > (o[2] + c[2]) * .95)) crowns.push(c)
  }
  x.fillStyle = C.tree
  for (const [cx, cy, r] of crowns) for (const dx of [-128, 0, 128]) for (const dy of [-128, 0, 128]) {
    x.globalAlpha = .35 + r / 12
    x.beginPath(); x.arc(cx + dx, cy + dy, r, 0, 7); x.fill()
  }
})

// The data stops at a straight edge. Rings of the land colour, each more opaque than the last, dissolve it into plain snow.
function edgeFade([[south, west], [north, east]]) {
  const STEPS = 24, DEPTH = 1500, EDGE = 150
  const hole = d => {
    const dx = d / KX, dy = d / KY, r = 1800
    const corners = [[east - dx, north - dy, 0], [west + dx, north - dy, 90], [west + dx, south + dy, 180], [east - dx, south + dy, 270]]
    const ring = corners.flatMap(([x, y, a0]) => Array.from({ length: 9 }, (_, i) => {
      const a = (a0 + i * 90 / 8) * Math.PI / 180
      return [x + (Math.cos(a) - Math.sign(Math.cos(a0 * Math.PI / 180 + .1))) * r / KX, y + (Math.sin(a) - Math.sign(Math.sin(a0 * Math.PI / 180 + .1))) * r / KY]
    }))
    return [...ring, ring[0]]
  }
  const inset = i => EDGE + DEPTH * (1 - i / STEPS)
  const world = [[west - 4, south - 4], [east + 4, south - 4], [east + 4, north + 4], [west - 4, north + 4], [west - 4, south - 4]]
  return collection(Array.from({ length: STEPS }, (_, i) => {
    const t = (i + 1) / STEPS
    return feature('Polygon', [i === STEPS - 1 ? world : hole(inset(i + 1)), hole(inset(i)).reverse()], { o: t * t * (3 - 2 * t) })
  }))
}

const sign = (C, g, ref) => canvas(30, 30, x => {
  x.shadowColor = 'rgba(15,28,48,.3)'; x.shadowBlur = 5; x.shadowOffsetY = 2
  x.beginPath(); x.arc(15, 15, 12.5, 0, 7); x.fillStyle = g === 2 ? C.signrim : '#fff'; x.fill()
  x.shadowColor = 'transparent'
  x.beginPath(); x.arc(15, 15, 10.5, 0, 7); x.fillStyle = C.sign[g]; x.fill()
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'
  x.font = `700 ${ref.length < 3 ? 13 : 11}px "${FONT}", sans-serif`; x.fillText(ref, 15, 15.6)
})
// Closed: the sign keeps its shape, loses its colour and is struck through.
function struck(x, mid, color) {
  x.beginPath(); x.moveTo(mid - 8, mid + 8); x.lineTo(mid + 8, mid - 8); x.strokeStyle = color; x.lineWidth = 2; x.stroke()
}
const shutSign = (C, ref) => canvas(30, 30, x => {
  x.beginPath(); x.arc(15, 15, 11.5, 0, 7); x.fillStyle = C.shutbg; x.fill(); x.strokeStyle = C.shutink; x.lineWidth = 2; x.stroke()
  x.fillStyle = C.shutink; x.textAlign = 'center'; x.textBaseline = 'middle'
  x.font = `700 ${ref.length < 3 ? 13 : 11}px "${FONT}", sans-serif`; x.fillText(ref, 15, 15.6)
  struck(x, 15, C.shutink)
})
const shutTile = (C, icon) => canvas(32, 32, x => {
  x.beginPath(); x.roundRect(5, 5, 22, 22, 4); x.fillStyle = C.shutbg; x.fill(); x.strokeStyle = C.shutink; x.lineWidth = 2; x.stroke()
  glyph(x, icon, 8, 8, 16, C.shutink)
  struck(x, 16, C.shutink)
})
const summit = C => canvas(12, 10, x => {
  x.beginPath(); x.moveTo(6, 1); x.lineTo(11, 9); x.lineTo(1, 9); x.closePath()
  x.lineWidth = 2; x.lineJoin = 'round'; x.strokeStyle = C.case; x.stroke(); x.fillStyle = C.slate; x.fill()
})

// The route wears the colour of each leg, and turns grey behind the skier. Flat, lifts and walks are dashes on the edge.
function gradient(C, { route, progress, nav }) {
  const p = Math.max(progress, 1e-6), stops = []
  for (const step of route?.steps ?? []) {
    if (step.to / route.metres <= p) continue
    const color = step.type === 'piste' ? C.runs[grade(step.level)] : !nav ? C.route[1] : step.type === 'lift' ? C.tile : '#6F7F9A'
    const at = Math.max(p, step.from / route.metres)
    if (stops.length && at <= stops.at(-2)) stops[stops.length - 1] = color
    else stops.push(at, color)
  }
  if (!stops.length) stops.push(p, C.route[2])
  stops[0] = p
  return ['step', ['line-progress'], C.past, ...stops]
}

/** Every layer, from the theme. Repainting is just building this list again and re-applying the paint. */
function layers(C, state) {
  const { pale, progress } = state
  const z = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops]
  const fill = (id, source, color, extra = {}) => ({ id, type: 'fill', source, paint: { 'fill-color': color }, ...extra })
  const line = (id, source, color, width, extra = {}) => ({ id, type: 'line', source, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width }, ...extra })
  const k = v => ({ filter: ['==', ['get', 'k'], v] })
  const area = v => fill(v, 'base', C[v], k(v))
  const road = (c, minzoom, color, edge, w) => [
    line(`road${c}-edge`, 'base', edge, z(11, w[0] * .9 + .6, 14, w[1] + 1.6, 18, w[2] + 3), { filter: ['all', ['==', ['get', 'k'], 'road'], ['==', ['get', 'c'], c]], minzoom }),
    line(`road${c}`, 'base', color, z(11, w[0] * .9, 14, w[1], 18, w[2]), { filter: ['all', ['==', ['get', 'k'], 'road'], ['==', ['get', 'c'], c]], minzoom })]
  const runs = pale ? C.pale : C.runs
  const byGrade = colors => ['match', ['get', 'g'], 1, colors[1], 2, colors[2], colors[0]]
  const lift = pale ? C.palelift : C.lift
  const shut = { filter: ['has', 'shut'] }, open = { filter: ['!', ['has', 'shut']] }
  const route = (id, ramp, width) => {
    const l = line(id, 'route', null, width)
    l.paint = { 'line-width': width, 'line-gradient': ramp }
    return l
  }
  const dash = (kind, pattern) => ({ id: `route-dash-${kind}`, type: 'line', source: 'legs', filter: ['==', ['get', 'type'], kind], layout: { 'line-cap': kind === 'walk' ? 'round' : 'butt' },
    paint: { 'line-color': C.dash, 'line-width': z(11, 2.2, 14, 3.4, 17, 6), 'line-dasharray': pattern } })
  const text = (font, size, color, extra = {}) => ({ type: 'symbol', layout: { 'text-field': ['get', 'name'], 'text-font': [font, FONT], 'text-size': size, 'text-padding': 4, ...extra },
    paint: { 'text-color': color, 'text-halo-color': C.case, 'text-halo-width': 1.8, 'text-halo-blur': .3 } })
  const place = (id, kinds, minzoom, spec) => ({ id, source: 'places', minzoom, filter: ['in', ['get', 'kind'], ['literal', kinds]], ...spec })

  const badge = (id, extra) => ({ id, type: 'symbol', source: 'bases', minzoom: 12.4, ...extra, layout: { 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 12.4, .7, 14.5, 1], 'icon-padding': 1 }, paint: {} })

  return [
    { id: 'land', type: 'background', paint: { 'background-color': C.land } },
    area('rock'), area('wood'),
    { id: 'trees', type: 'fill', source: 'base', minzoom: 14.5, ...k('wood'), paint: { 'fill-pattern': 'trees', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.5, 1] } },
    area('town'), area('water'),
    { id: 'shade', type: 'hillshade', source: 'shade', paint: { 'hillshade-shadow-color': C.shadow, 'hillshade-highlight-color': C.glow, 'hillshade-accent-color': C.accent, 'hillshade-illumination-direction': 315, 'hillshade-illumination-anchor': 'map',
      'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 8, .35, 11, .55, 14, .62, 17, .85] } },
    line('stream', 'base', C.water, ['interpolate', ['exponential', 1.5], ['zoom'], 11, ['case', ['has', 'big'], 1.2, .4], 17, ['case', ['has', 'big'], 7, 3]], k('stream')),
    fill('building', 'base', C.building, { ...k('building'), minzoom: 13 }),
    ...road(3, 13, C.road, C.roadedge, [.3, 1.2, 8]), ...road(2, 11, C.road, C.roadedge, [1, 2.6, 13]), ...road(1, 0, C.main, C.mainedge, [2, 4.4, 17]),
    { id: 'building3d', type: 'fill-extrusion', source: 'base', minzoom: 15, filter: k('building').filter, layout: { visibility: 'none' },
      paint: { 'fill-extrusion-color': C.building, 'fill-extrusion-height': z(15, 0, 15.6, 7), 'fill-extrusion-opacity': .9 } },
    { id: 'fade', type: 'fill', source: 'fade', paint: { 'fill-color': C.land, 'fill-opacity': ['get', 'o'], 'fill-antialias': false } },
    fill('area', 'areas', null, { paint: { 'fill-color': ['case', ['has', 'shut'], C.shut, byGrade(runs)], 'fill-opacity': .16 } }),
    line('piste-case', 'pistes', ['match', ['get', 'g'], 2, pale ? C.palerim : C.rim, C.case], z(8, 0, 10, 1.2, 11, 2.6, 13, 5, 14, 7, 16, 11, 18, 20), open),
    line('piste', 'pistes', byGrade(runs), z(8, .5, 11, 1.4, 13, 2.8, 14, 4, 16, 7, 18, 14), open),
    line('shut-case', 'pistes', C.case, z(8, 0, 10, .6, 11, 1.8, 13, 3.4, 14, 4.2, 16, 6.5, 18, 11), shut),
    { id: 'shut', type: 'line', source: 'pistes', ...shut, paint: { 'line-color': C.shut, 'line-width': z(8, .4, 11, 1, 13, 1.8, 14, 2.2, 16, 3.4, 18, 6), 'line-dasharray': [2.2, 1.6] } },
    line('lift-case', 'lifts', C.case, z(8, 0, 10, .8, 11, 2, 14, 3.8, 18, 7), { paint: { 'line-color': C.case, 'line-width': z(8, 0, 10, .8, 11, 2, 14, 3.8, 18, 7), 'line-opacity': .85 } }),
    line('lift', 'lifts', lift, z(8, .3, 11, .9, 14, 1.7, 18, 3.2)),
    line('sel-case', 'sel', ['match', ['get', 'g'], 2, C.rim, C.case], z(11, 8, 14, 12, 18, 24)),
    line('sel', 'sel', ['match', ['get', 'g'], 0, C.runs[0], 1, C.runs[1], 2, C.runs[2], 4, C.shut, C.lift], z(11, 4.5, 14, 7, 18, 16)),
    line('route-out', 'route', C.route[0], z(11, 10, 14, 15, 17, 34, 19, 44)),
    route('route-edge', ['step', ['line-progress'], C.past, Math.max(progress, 1e-6), C.route[1]], z(11, 7.5, 14, 11.5, 17, 28, 19, 36)),
    route('route-core', gradient(C, state), z(11, 4.5, 14, 7.4, 17, 21, 19, 28)),
    dash('lift', [2, 2]), dash('walk', [.05, 2.2]),
    { id: 'route-arrow', type: 'fill', source: 'arrows', minzoom: 15, layout: { visibility: 'none' },
      paint: { 'fill-color': '#fff', 'fill-opacity': ['case', ['boolean', ['feature-state', 'gone'], false], 0, 1] } },
    { id: 'station', type: 'circle', source: 'stations', minzoom: 11.8, paint: { 'circle-radius': z(12, 1.6, 14, 3, 18, 6), 'circle-color': C.case, 'circle-stroke-color': lift, 'circle-stroke-width': z(12, 1, 14, 1.6, 18, 2.6), 'circle-pitch-alignment': 'map' } },
    { id: 'halo', type: 'fill', source: 'halo', paint: { 'fill-color': C.route[2], 'fill-opacity': .13, 'fill-outline-color': C.route[2] } },

    // Labels: the higher the layer, the earlier it is placed, so the less likely to be dropped.
    { id: 'peak', source: 'base', minzoom: 12.6, ...k('peak'), ...text('Bold', 13, C.slate, { 'icon-image': 'summit', 'text-field': ['format', ['get', 'name'], {}, '\n', {}, ['to-string', ['get', 'ele']], {}], 'text-anchor': 'top', 'text-offset': [0, .5], 'symbol-sort-key': ['-', 0, ['to-number', ['get', 'ele'], 0]] }) },
    { id: 'piste-name', source: 'pistes', minzoom: 14.6, filter: ['has', 'name'], ...text('Bold', 14, ['match', ['get', 'g'], 1, C.runs[1], 2, C.ink, C.runs[0]], { 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-offset': [0, -1.15], 'text-max-angle': 30, 'text-pitch-alignment': 'viewport' }) },
    { id: 'piste-sign', type: 'symbol', source: 'pistes', minzoom: 13.2, filter: ['has', 'sign'], layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'icon-image': ['get', 'sign'], 'icon-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport', 'icon-padding': 14 }, paint: {} },
    { id: 'shut-sign', type: 'symbol', source: 'pistes', minzoom: 13.2, filter: ['has', 'shutSign'], layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'icon-image': ['get', 'shutSign'], 'icon-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport', 'icon-padding': 14 }, paint: {} },
    { id: 'lift-name', source: 'lifts', minzoom: 13.8, ...text('Bold', 13, C.label, { 'symbol-placement': 'line-center', 'text-offset': [0, 1], 'text-max-angle': 30, 'text-pitch-alignment': 'viewport' }) },
    place('hut', ['hut', 'food'], 13.8, text('Bold', 13, C.ink, { 'icon-image': 'hut', 'text-optional': true, 'text-anchor': 'top', 'text-offset': [0, 1], 'text-max-width': 8 })),
    badge('shut-badge', shut), badge('lift-badge', open),
    place('hamlet', ['hamlet', 'pass'], 13, text('Bold', 14, C.label)),
    place('village', ['village'], VALLEY_ZOOM, text('Bold', ['interpolate', ['linear'], ['zoom'], 11, 18, 15, 20], C.ink, { 'text-max-width': 8, 'text-variable-anchor': ['center', 'left', 'right', 'top'], 'text-radial-offset': 1.4 })),
    { id: 'valley', source: 'valleys', maxzoom: VALLEY_ZOOM, ...text('Bold', ['interpolate', ['linear'], ['zoom'], 8, 15, 10.5, 19], C.ink, { 'text-max-width': 7, 'text-line-height': 1.1, 'text-variable-anchor': ['center', 'top', 'bottom', 'left', 'right'], 'text-radial-offset': .8, 'text-padding': 2 }) },
    // Signs and badges of the route's own legs.
    { id: 'route-mark', type: 'symbol', source: 'marks', layout: { 'icon-image': ['get', 'icon'], 'icon-padding': 2 }, paint: {} },
    // Nothing to see: it keeps labels out from under the start ring and the destination pin.
    { id: 'pin-space', type: 'symbol', source: 'dest', layout: { 'icon-image': ['get', 'icon'], 'icon-anchor': ['get', 'anchor'], 'icon-allow-overlap': true }, paint: {} },
  ].map(l => l.source === 'base' ? { ...l, 'source-layer': 'base' } : l)
}

const skyFor = C => ({ 'sky-color': C.sky[0], 'horizon-color': C.sky[1], 'fog-color': C.sky[2], 'sky-horizon-blend': .6, 'horizon-fog-blend': .6, 'fog-ground-blend': .3, 'atmosphere-blend': 0 })

function element(html, size) {
  const e = document.createElement('div')
  e.style.cssText = `width:${size}px;height:${size}px;pointer-events:none;line-height:0`
  e.innerHTML = html
  return e
}
const ARROW = 'M0-40 34 26Q36 33 28 31L0 18-28 31Q-36 33-34 26Z'
const arrowSvg = `<svg width="84" height="84" viewBox="-52 -52 104 104" aria-hidden="true"><defs><radialGradient id="sk-under"><stop offset=".4" stop-color="#0F1C30" stop-opacity=".4"/><stop offset="1" stop-color="#0F1C30" stop-opacity="0"/></radialGradient><linearGradient id="sk-arrow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6B86FF"/><stop offset="1" stop-color="#2340E6"/></linearGradient></defs><circle r="52" fill="url(#sk-under)"/><path d="${ARROW}" fill="#fff" stroke="#fff" stroke-width="13" stroke-linejoin="round"/><path d="${ARROW}" fill="url(#sk-arrow)"/><path d="M0-40 34 26Q36 33 28 31L0 18Z" fill="#1427A3"/></svg>`
const coneSvg = '<svg width="120" height="120" viewBox="-60 -60 120 120" aria-hidden="true"><defs><radialGradient id="sk-cone" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="58"><stop offset=".1" style="stop-color:var(--sk-cone)" stop-opacity=".55"/><stop offset="1" style="stop-color:var(--sk-cone)" stop-opacity="0"/></radialGradient></defs><path d="M0 0-31-49Q0-66 31-49Z" fill="url(#sk-cone)"/></svg>'
const dotSvg = '<svg width="30" height="30" viewBox="-15 -15 30 30" role="img" aria-label="You are here"><circle r="13" cy="1" fill="#0F1C30" opacity=".22"/><circle r="12" fill="#fff"/><circle r="8.5" fill="#2340E6"/></svg>'
// Start and destination take the theme's "you" colour through currentColor.
const startSvg = '<svg width="24" height="24" viewBox="-12 -12 24 24" aria-hidden="true"><circle r="8.5" fill="#fff" stroke="currentColor" stroke-width="5"/></svg>'
const pinSvg = '<svg width="36" height="52" viewBox="-18 -48 36 52" role="img" aria-label="Destination"><ellipse rx="7" ry="3" fill="#0F1C30" opacity=".25"/><path d="M0 0c-3-10-16-16-16-30a16 16 0 0 1 32 0C16-16 3-10 0 0z" fill="currentColor" stroke="#fff" stroke-width="2.5"/><circle cy="-30" r="6" fill="#fff"/></svg>'

export async function createMap(element_, data, { dark = false, valley } = {}) {
  let C = dark ? DARK : LIGHT
  const [, icons] = await Promise.all([loadFont(), loadIcons()])

  const [[south, west], [north, east]] = data.bounds
  mapProtocol()
  demProtocol(data.bounds)
  const dem = () => ({ type: 'raster-dem', tiles: ['skidem://{z}/{x}/{y}'], encoding: 'terrarium', tileSize: 256, minzoom: 8, maxzoom: 12 })
  const valleyOf = v => typeof v === 'object' ? v : data.valleys.find(o => o.id === v)
  let current = valleyOf(valley), closed = new Set()
  const geo = (d, extra) => ({ type: 'geojson', data: d, ...extra })

  const lines = data.pistes.map((p, i) => ({ p, i })).filter(x => !x.p.area)
  const signName = p => p.ref && `sign-${grade(p.level)}-${p.ref}`
  const liftIcon = kind => ['gondola', 'cable_car', 'funicular', 'mixed_lift'].includes(kind) ? 'gondola' : kind === 'chair_lift' ? 'chair' : 'drag'
  const isShut = o => closed.has(o.id) && { shut: true }
  const pisteData = () => collection(lines.map(({ p, i }) => feature('LineString', p.line.map(ll), { i, g: grade(p.level), ...isShut(p), ...(p.name && { name: p.name }), ...(p.ref && (closed.has(p.id) ? { shutSign: `shut-sign-${p.ref}` } : { sign: signName(p) })) })))
  const areaData = () => collection(data.pistes.map((p, i) => p.area && feature('Polygon', [p.line.map(ll)], { i, g: grade(p.level), ...isShut(p) })).filter(Boolean))
  const badgeData = () => collection(data.lifts.map((l, i) => feature('Point', ll(l.line[0]), { i, ...isShut(l), icon: (closed.has(l.id) ? 'shut-' : '') + liftIcon(l.kind) })))
  const sources = {
    base: { type: 'vector', tiles: ['skimap://{z}/{x}/{y}'], minzoom: 8, maxzoom: 14, bounds: [west, south, east, north], attribution: '© OpenStreetMap contributors<span class="maplibregl-ctrl-attrib-more"> | Terrain: Mapzen, AWS</span>' },
    shade: dem(),
    dem: dem(),
    areas: geo(areaData()),
    pistes: geo(pisteData()),
    lifts: geo(collection(data.lifts.map((l, i) => feature('LineString', l.line.map(ll), { i, name: l.name ?? '' })))),
    valleys: geo(collection(data.valleys.map((v, i) => feature('Point', ll(v.at), { i, name: v.name })))),
    stations: geo(collection(data.lifts.flatMap(l => [l.line[0], l.line.at(-1)].map(p => feature('Point', ll(p)))))),
    bases: geo(badgeData()),
    places: geo(collection(data.places.map((p, i) => feature('Point', ll(p.at), { i, name: p.name, kind: p.kind })))),
    sel: geo(NONE), halo: geo(NONE), dest: geo(NONE), marks: geo(NONE), legs: geo(NONE), arrows: geo(NONE, { tolerance: 0 }),
    fade: geo(edgeFade(data.bounds), { tolerance: 0 }),
    route: geo(NONE, { lineMetrics: true, tolerance: .2 }),
  }

  const state = { pale: false, progress: 0, route: null, nav: false }
  // Never so far out that the area is a postage stamp.
  const MIN_ZOOM = 8 + Math.log2(Math.max(1, element_.clientWidth / 600)), MAX_ZOOM = 18.5
  const map = new gl.Map({
    container: element_,
    style: { version: 8, sources, layers: layers(C, state), sky: skyFor(C) },
    bounds: data.bounds.map(ll),
    minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM, maxPitch: 70,
    attributionControl: false,
    fadeDuration: 150,
    // Only the centre is held to the ski area, so a phone-shaped view can still zoom out.
    transformConstrain: (c, zoom) => ({ center: new gl.LngLat(clamp(c.lng, west - .01, east + .01), clamp(c.lat, south - .01, north + .01)), zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM) }),
  })
  // A valley too wide to fit at a readable zoom opens on its main village instead.
  const homeView = () => {
    const camera = map.cameraForBounds((current?.box ?? data.bounds).map(ll), { padding: 4 })
    return current && camera.zoom < HOME_ZOOM ? { center: ll(current.at), zoom: HOME_ZOOM } : camera
  }
  map.jumpTo(homeView())
  const attribution = new gl.AttributionControl({ compact: true })
  map.addControl(attribution, 'bottom-left')
  const retry = () => {
    if (!missed || !navigator.onLine || !map.loaded()) return
    missed = false
    for (const id of ['base', 'shade', 'dem']) { const s = map.getSource(id); s.setTiles(s.tiles) } // old tiles stay up until the new arrive
  }
  setInterval(retry, RETRY)
  addEventListener('online', retry)
  // MapLibre opens the compact credit by itself; the OSM name stays visible, the rest sits behind the i.
  const css = document.createElement('style')
  css.textContent = `.maplibregl-ctrl-attrib.maplibregl-compact{min-height:0;margin:0 0 2px 12px;padding:0 24px 0 6px;border-radius:0;font:400 12px/18px "${FONT}",Signika,system-ui,sans-serif;background:var(--sk-credit)}
.maplibregl-ctrl-attrib.maplibregl-compact .maplibregl-ctrl-attrib-inner{display:block;color:inherit}
.maplibregl-ctrl-attrib.maplibregl-compact:not(.maplibregl-compact-show) .maplibregl-ctrl-attrib-more{display:none}
.maplibregl-ctrl-attrib.maplibregl-compact .maplibregl-ctrl-attrib-button{filter:var(--sk-credit-icon);right:0;left:auto;top:0;height:18px;width:20px;border-radius:0;background-size:14px;background-position:center;background-color:transparent;opacity:.55}
.maplibregl-ctrl-bottom-left .maplibregl-ctrl-attrib{color:var(--sk-credit-ink)}`
  document.head.append(css)
  const creditTheme = () => {
    for (const m of [startMark, endMark]) m.getElement().style.color = C.route[2]
    element_.style.setProperty('--sk-cone', C === DARK ? '#8FA3FF' : '#2340E6')
    element_.style.setProperty('--sk-credit-icon', C === DARK ? 'invert(1)' : 'none')
    element_.style.setProperty('--sk-credit', C === DARK ? 'rgba(17,27,45,.75)' : 'rgba(255,255,255,.75)')
    element_.style.setProperty('--sk-credit-ink', C === DARK ? '#A6B6CD' : '#53617A')
  }
  // Drawn when first needed: there are hundreds of different piste numbers over twelve valleys.
  const draw = id => {
    const [, shutRef] = id.match(/^shut-sign-(.*)$/) ?? [], [, g, ref] = id.match(/^sign-(\d)-(.*)$/) ?? [], lift = id.replace('shut-', '')
    if (shutRef) return shutSign(C, shutRef)
    if (ref) return sign(C, +g, ref)
    if (['gondola', 'chair', 'drag'].includes(lift)) return lift === id ? tile(C, C.tile, icons[lift], 24) : shutTile(C, icons[lift])
    if (id === 'hut') return tile(C, C.hut, icons.hut, 20)
    if (id === 'summit') return summit(C)
    if (id === 'trees') return trees(C)
    if (id === 'pin-space') return canvas(34, 46, () => {})
    if (id === 'ring-space') return canvas(28, 28, () => {})
  }
  const drawn = new Set()
  const addImage = id => {
    const img = !map.hasImage(id) && draw(id)
    if (img) { map.addImage(id, img, { pixelRatio: R }); drawn.add(id) }
  }
  map.setMissingStyleImageResolver(addImage)

  await new Promise((resolve, reject) => {
    map.once('load', resolve)
    map.once('error', e => { if (!map.loaded()) reject(e.error) })
  })
  element_.querySelector('.maplibregl-compact')?.classList.remove('maplibregl-compact-show')

  const paint = () => {
    for (const l of layers(C, state)) for (const [key, v] of Object.entries(l.paint)) map.setPaintProperty(l.id, key, v)
  }
  const source = (id, d) => map.getSource(id).setData(d)

  const marker = (html, size, options) => new gl.Marker({ element: element(html, size), subpixelPositioning: true, opacityWhenCovered: '1', ...options })
  const cone = marker(coneSvg, 120, { rotationAlignment: 'map', pitchAlignment: 'map' })
  const dot = marker(dotSvg, 30)
  const arrow = marker(arrowSvg, 84, { rotationAlignment: 'map', pitchAlignment: 'viewport' })
  const startMark = marker(startSvg, 20)
  const endMark = new gl.Marker({ element: element(pinSvg, 36), anchor: 'bottom', offset: [0, 4], subpixelPositioning: true, opacityWhenCovered: '1' })
  endMark.getElement().style.height = '52px'
  const put = (m, pos) => m.setLngLat(ll(pos)).addTo(map)
  creditTheme()
  const setPin = (pos, start) => {
    if (pos) put(endMark, pos)
    else endMark.remove()
    source('dest', collection([pos && feature('Point', ll(pos), { icon: 'pin-space', anchor: 'bottom' }), start && feature('Point', ll(start), { icon: 'ring-space', anchor: 'center' })].filter(Boolean)))
  }

  // One sign or badge along each leg of the route. While navigating, those already reached go.
  let marks = [], marksShown = ''
  const routeMarks = next => (next?.steps ?? []).flatMap(step => {
    const lift = step.type === 'lift' && data.lifts.find(l => l.id === step.id)
    const shutNow = closed.has(step.id)
    const icon = lift ? (shutNow ? 'shut-' : '') + liftIcon(lift.kind) : step.type === 'piste' && step.ref && (shutNow ? `shut-sign-${step.ref}` : `sign-${grade(step.level)}-${step.ref}`)
    const at = (step.from + step.to) / 2
    return icon ? [{ at, icon, pos: pointAt(next.line, at) }] : []
  })
  const showMarks = () => {
    const list = navigating ? marks.filter(m => m.at > s.at + 70) : marks
    const key = list.map(m => m.icon + Math.round(m.at)).join()
    if (key === marksShown) return
    marksShown = key
    source('marks', collection(list.map(m => feature('Point', ll(m.pos), { icon: m.icon }))))
  }
  // With a route shown only its own signs stay: other signs and names along lines end up lying across it.
  // Signs of what is closed also stay while navigating: there the skier passes them.
  const otherSigns = () => {
    const show = (ids, on) => { for (const id of ids) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none') }
    show(['piste-sign', 'lift-badge', 'piste-name', 'lift-name'], !route)
    show(['shut-sign', 'shut-badge'], !route || navigating)
  }

  // ---- camera state ----
  let pad = { top: 0, bottom: 0, left: 0, right: 0 }, lastFit = null, tilted = false
  let me = null, route = null, navigating = false, following = false, held = false
  const s = { pos: null, from: null, to: null, at: 0, fromAt: null, toAt: null, t0: 0, dur: 1000, lastFix: 0, heading: 0, target: 0, camBearing: 0, zoom: NAV_ZOOM, zoomTarget: NAV_ZOOM, painted: -1, fixes: 0 }
  let frame = 0, last = 0, blend = null

  const relief = on => {
    if (on === Boolean(map.getTerrain())) return
    map.setTerrain(on ? { source: 'dem', exaggeration: 1.15 } : null)
    // Draped lines are drawn into textures sized for 1x screens, which shows as jagged route edges. Not a public
    // option: check this again if the vendored MapLibre is upgraded.
    if (on && devicePixelRatio > 1) map.painter.renderToTexture.rttSize = map.terrain.tileManager.tileSize * 3
    map.setLayoutProperty('building3d', 'visibility', on ? 'visible' : 'none')
    map.setLayoutProperty('building', 'visibility', on ? 'none' : 'visible')
  }
  map.on('pitch', () => { tilted = map.getPitch() > 15; relief(tilted) })

  const navPadding = () => {
    const h = element_.clientHeight
    // The arrow sits a fixed way above the bottom panel: the middle of the padded box.
    return { ...pad, top: Math.max(pad.top, h - pad.bottom - 220) }
  }

  // White arrows lie on the ground every 46 m, like the design's; those behind the skier are switched off one by one.
  let arrows = [], gone = 0
  const resetArrows = () => { map.removeFeatureState({ source: 'arrows' }); gone = 0 }
  const routeShapes = next => {
    arrows = []
    for (let at = 20; next && at < next.metres - 12; at += 46) arrows.push(at)
    source('arrows', collection(arrows.map((at, id) => {
      const p = pointAt(next.line, at), q = pointAt(next.line, at + 4)
      const dy = (q[0] - p[0]) * KY, dx = (q[1] - p[1]) * KX, len = Math.hypot(dx, dy) || 1, y = dy / len, x = dx / len
      const ring = [[3.3, 0], [-1.2, 2.9], [-3.3, 2.9], [1.2, 0], [-3.3, -2.9], [-1.2, -2.9]].map(([u, v]) => [p[1] + (x * u - y * v) / KX, p[0] + (y * u + x * v) / KY])
      return { ...feature('Polygon', [[...ring, ring[0]]]), id }
    })))
    resetArrows()
    source('legs', collection((next?.steps ?? []).filter(step => step.type !== 'piste').map(step => feature('LineString',
      [pointAt(next.line, step.from), ...next.line.filter(p => p[3] > step.from && p[3] < step.to), pointAt(next.line, step.to)].map(ll), { type: step.type }))))
  }
  const routeMode = () => {
    state.nav = navigating
    for (const id of ['route-dash-lift', 'route-dash-walk']) map.setLayoutProperty(id, 'visibility', navigating ? 'none' : 'visible')
    map.setLayoutProperty('route-arrow', 'visibility', navigating ? 'visible' : 'none')
  }

  const setProgress = at => {
    showMarks()
    const f = route ? clamp(at / route.metres, 0, 1) : 0
    // Each repaint re-drapes the terrain and costs a frame. The arrow hides a lag of 10 m.
    if (route && Math.abs(at - s.painted) < 10 && f < 1) return
    s.painted = at; state.progress = f
    for (const l of layers(C, state)) if (l.paint['line-gradient']) map.setPaintProperty(l.id, 'line-gradient', l.paint['line-gradient'])
    if (gone && arrows[gone - 1] > at + 4) resetArrows()
    while (gone < arrows.length && arrows[gone] <= at + 4) map.setFeatureState({ source: 'arrows', id: gone++ }, { gone: true })
  }

  const step = now => {
    frame = 0
    const dt = Math.min(100, now - last); last = now
    const approach = tau => 1 - Math.exp(-dt / tau)
    const g = s.to ? clamp((now - s.t0) / s.dur, 0, 1) : 1
    if (s.to) {
      if (s.fromAt !== null) { s.at = lerp(s.fromAt, s.toAt, g); s.pos = pointAt(route.line, s.at) }
      else s.pos = [lerp(s.from[0], s.to[0], g), lerp(s.from[1], s.to[1], g)]
    }
    s.heading = lerpAngle(s.heading, s.target, approach(40))
    // Far slower than the arrow, so a turn of the phone shows on the arrow first and the map swings round after it.
    s.camBearing = lerpAngle(s.camBearing, s.target, approach(450))
    s.zoom += (s.zoomTarget - s.zoom) * approach(900)
    if (!s.pos) return
    arrow.setLngLat(ll(s.pos)).setRotation(s.heading)
    if (route) setProgress(s.at)

    if (following && !held) {
      const cam = { center: ll(s.pos), zoom: s.zoom, pitch: NAV_PITCH, bearing: s.camBearing, padding: navPadding() }
      if (blend) {
        const t = blend.dur ? clamp((now - blend.t0) / blend.dur, 0, 1) : 1, e = t * t * (3 - 2 * t), a = blend.from
        cam.center = [lerp(a.center.lng, cam.center[0], e), lerp(a.center.lat, cam.center[1], e)]
        cam.zoom = lerp(a.zoom, cam.zoom, e); cam.pitch = lerp(a.pitch, cam.pitch, e); cam.bearing = lerpAngle(a.bearing, cam.bearing, e)
        for (const side of ['top', 'bottom', 'left', 'right']) cam.padding[side] = lerp(a.padding[side] ?? 0, cam.padding[side], e)
        if (t === 1) blend = null
      }
      map.jumpTo(cam)
    }
    const busy = g < 1 || blend || Math.abs(turn(s.heading, s.target)) > .2 || (following && !held && (Math.abs(turn(s.camBearing, s.target)) > .2 || Math.abs(s.zoom - s.zoomTarget) > .005))
    if (busy) wake()
  }
  const wake = () => {
    if (frame || !navigating) return
    const now = performance.now()
    if (now - last > 100) last = now - 16
    frame = requestAnimationFrame(step)
  }

  const glideIn = dur => {
    following = true
    blend = { t0: performance.now(), dur: reduced() ? 0 : dur, from: { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), padding: map.getPadding() } }
    wake()
  }

  // ---- gestures: a finger on the map holds the camera still; a real drag, turn or pinch ends following ----
  const onPan = [], onPick = []
  const surface = map.getCanvasContainer()
  surface.addEventListener('pointerdown', () => { held = true; map.stop() })
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { if (held) { held = false; wake() } })
  for (const type of ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart']) map.on(type, e => {
    if (!e.originalEvent) return
    following = false; blend = null; lastFit = null
    for (const fn of onPan) fn()
  })

  // ---- picking ----
  const RANK = { valley: 0, village: 0, hamlet: 0, hut: 0, 'lift-badge': 1, 'shut-badge': 1, lift: 1, station: 1, 'lift-name': 1, 'piste-sign': 2, 'shut-sign': 2, piste: 2, shut: 2, 'piste-name': 2, area: 2 }
  const screenDistance = (f, p) => {
    const g = f.geometry
    if (g.type === 'Point') return Math.hypot(map.project(g.coordinates).x - p.x, map.project(g.coordinates).y - p.y)
    let best = Infinity, a = null
    for (const c of g.type === 'Polygon' ? g.coordinates[0] : g.coordinates) {
      const b = map.project(c)
      if (a) {
        const dx = b.x - a.x, dy = b.y - a.y, t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1)
        best = Math.min(best, Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y))
      }
      a = b
    }
    return best
  }
  const itemOf = f => {
    const id = f.layer.id
    if (id === 'valley') return data.valleys[f.properties.i]
    if (RANK[id] === 0) return data.places[f.properties.i]
    if (id === 'station') {
      const [x, y] = f.geometry.coordinates
      return data.lifts.find(l => [l.line[0], l.line.at(-1)].some(p => Math.abs(p[1] - x) < 1e-4 && Math.abs(p[0] - y) < 1e-4))
    }
    return (RANK[id] === 1 ? data.lifts : data.pistes)[f.properties.i]
  }
  map.on('click', ({ point: p }) => {
    // 44 px target.
    const found = map.queryRenderedFeatures([[p.x - 22, p.y - 22], [p.x + 22, p.y + 22]], { layers: Object.keys(RANK).filter(id => map.getLayer(id)) })
    let best = null
    for (const f of found) {
      const score = RANK[f.layer.id] * 1000 + screenDistance(f, p)
      if (!best || score < best.score) best = { score, f }
    }
    const item = best && itemOf(best.f)
    if (item) for (const fn of onPick) fn(item)
  })

  // ---- framing ----
  const fit = (points, options) => {
    lastFit = () => {
      const b = new gl.LngLatBounds()
      for (const p of points) b.extend(ll(p))
      map.fitBounds(b, { bearing: 0, pitch: tilted ? 55 : 0, maxZoom: 15.5, padding: { top: 56, bottom: 36, left: 40, right: 40 }, duration: reduced() ? 0 : 900, ...options })
    }
    map.setPadding(pad)
    lastFit()
  }

  let selected = null
  const partsOf = item => {
    const isLift = data.lifts.some(l => l.id === item.id)
    const parts = isLift ? [item] : data.pistes.filter(p => p.id === item.id || (p.v === item.v && p.level === item.level && p.name === item.name && p.ref === item.ref && (item.name || item.ref)))
    return { isLift, parts }
  }
  const highlight = () => {
    const { isLift, parts } = selected ? partsOf(selected) : { parts: [] }
    source('sel', collection(parts.map(p => feature('LineString', p.line.map(ll), { g: closed.has(p.id) ? 4 : isLift ? 3 : grade(p.level) }))))
  }

  const showItem = item => {
    selected = item && !item.at ? item : null
    highlight()
    if (!route) setPin(null)
    if (!item) return
    if (item.at) {
      setPin(item.at)
      map.setPadding(pad)
      lastFit = () => map.flyTo({ center: ll(item.at), zoom: 15.2, duration: reduced() ? 0 : 1200 })
      return lastFit()
    }
    const { isLift, parts } = partsOf(item)
    const ends = item.line
    setPin(isLift || ends[0][2] >= ends.at(-1)[2] ? ends[0] : ends.at(-1))
    fit(parts.flatMap(p => p.line))
  }

  const setClosed = next => {
    if (next.size === closed.size && [...next].every(id => closed.has(id))) return
    closed = new Set(next)
    source('pistes', pisteData()); source('areas', areaData()); source('bases', badgeData())
    marks = routeMarks(route); showMarks(); highlight()
  }

  const showRoute = (next, { fit: doFit = true } = {}) => {
    route = next
    state.route = next; state.pale = Boolean(next); state.progress = 0; s.painted = -1; s.at = 0; s.fromAt = null
    paint(); otherSigns(); routeShapes(next)
    marks = routeMarks(next); showMarks()
    source('route', next ? feature('LineString', next.line.map(ll)) : NONE)
    selected = null; highlight()
    if (!next) { startMark.remove(); setPin(null); lastFit = null; return }
    put(startMark, next.line[0]); setPin(next.line.at(-1), next.line[0])
    if (navigating) { startMark.remove(); setPin(next.line.at(-1)) }
    else if (doFit) fit(next.line)
  }

  const showMe = () => {
    if (!me || navigating) { cone.remove(); dot.remove(); source('halo', NONE); return }
    const { pos, heading, accuracy } = me
    if (heading === null || heading === undefined) cone.remove()
    else put(cone.setRotation(heading), pos)
    put(dot, pos)
    source('halo', accuracy > 0 ? feature('Polygon', [Array.from({ length: 49 }, (_, i) => {
      const a = i / 48 * 2 * Math.PI, r = Math.min(accuracy, 500)
      return [pos[1] + r * Math.cos(a) / KX, pos[0] + r * Math.sin(a) / KY]
    })]) : NONE)
  }

  const nav = ({ pos, heading, at, speed }) => {
    if (!navigating || !pos) return
    const now = performance.now()
    const onRoute = route && Number.isFinite(at) && dist(pointAt(route.line, at), pos) < 8
    if (!s.to || pos[0] !== s.to[0] || pos[1] !== s.to[1]) {
      const first = !s.fixes++
      // Glide over the time the last fix took to arrive, a touch longer so the arrow never stalls between two.
      s.dur = first ? 1 : clamp((now - s.lastFix) * 1.08, 80, 2500)
      s.lastFix = now; s.t0 = now
      s.from = first ? pos : s.pos; s.to = pos
      const along = onRoute && !first && s.pos && dist(pointAt(route.line, s.at), s.pos) < 8 && Math.abs(at - s.at) < 500
      s.fromAt = along ? s.at : null; s.toAt = along ? at : null
      if (first) s.pos = pos
      if (!along && Number.isFinite(at)) s.at = at
    }
    const course = heading ?? (s.from && dist(s.from, pos) > 3 ? bearingTo(s.from, pos) : null)
    if (course !== null) s.target = course
    if (Number.isFinite(speed)) s.zoomTarget = NAV_ZOOM - clamp((speed - 4) / 10, 0, 1) * .8
    wake()
  }

  const startNav = () => {
    navigating = true; lastFit = null
    const start = me?.pos ?? route?.line[0]
    const ahead = route && pointAt(route.line, 40)
    Object.assign(s, { pos: start ?? null, from: start, to: null, at: 0, fromAt: null, fixes: 0, painted: -1, zoom: NAV_ZOOM, zoomTarget: NAV_ZOOM })
    s.heading = s.target = s.camBearing = me?.heading ?? (route ? bearingTo(route.line[0], ahead) : map.getBearing())
    showMe(); startMark.remove(); showMarks(); routeMode(); otherSigns(); paint(); resetArrows()
    if (route) setPin(route.line.at(-1))
    if (start) put(arrow.setRotation(s.heading), start)
    relief(true); tilted = true
    last = performance.now()
    glideIn(1600)
  }

  const stopNav = () => {
    if (!navigating) return
    navigating = following = false; blend = null
    cancelAnimationFrame(frame); frame = 0
    arrow.remove()
    state.progress = 0; s.painted = -1
    routeMode(); otherSigns(); paint(); showMarks(); resetArrows()
    if (route) { put(startMark, route.line[0]); setPin(route.line.at(-1), route.line[0]) }
    showMe()
    map.easeTo({ pitch: 0, bearing: 0, zoom: 14.5, padding: pad, duration: reduced() ? 0 : 800 })
  }

  return {
    onPick: fn => onPick.push(fn),
    onPan: fn => onPan.push(fn),
    setTheme(d) {
      C = d ? DARK : LIGHT
      for (const id of drawn) map.updateImage(id, draw(id))
      paint(); map.setSky(skyFor(C)); creditTheme()
    },
    setPadding(p) {
      pad = { top: p.top ?? 0, bottom: p.bottom ?? 0, left: p.left ?? 0, right: p.right ?? 0 }
      // The credit sits just above the bottom panel and beside a side panel.
      Object.assign(element_.querySelector('.maplibregl-ctrl-bottom-left').style, { left: `${pad.left}px`, bottom: `${pad.bottom}px` })
      if (navigating) return wake()
      const refit = map.isMoving() && lastFit
      map.setPadding(pad)
      if (refit) lastFit()
    },
    home(v) {
      current = v === undefined ? current : valleyOf(v)
      map.setPadding(pad)
      lastFit = () => map.easeTo({ ...homeView(), bearing: 0, pitch: 0, duration: reduced() ? 0 : 900 })
      lastFit()
    },
    setClosed,
    showItem, showRoute,
    setMe(next) { me = next; showMe() },
    flyToMe() {
      if (!me) return
      lastFit = null
      map.easeTo({ center: ll(me.pos), zoom: Math.max(map.getZoom(), 15.5), padding: pad, duration: reduced() ? 0 : 900 })
    },
    toggle3D() {
      tilted = !tilted
      if (tilted) relief(true)
      map.easeTo({ pitch: tilted ? 60 : 0, bearing: tilted ? map.getBearing() : 0, duration: reduced() ? 0 : 700 })
      return tilted
    },
    startNav, stopNav, nav,
    follow(on) {
      if (!navigating) return
      if (on && !following) { held = false; s.camBearing = s.target; glideIn(700) }
      else if (!on) { following = false; blend = null }
    },
  }
}
