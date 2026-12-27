// The only module that knows MapLibre's [lon, lat]. Colours, widths and markers follow design/maps.py.
import * as gl from './maplibre/maplibre-gl.mjs'

const LIGHT = { land: '#F7F9FC', wood: '#D3E4DA', rock: '#E9EDF3', town: '#ECEAEA', water: '#A8D0F0', building: '#D3D3DA', road: '#fff', roadedge: '#CDD5E0', main: '#FBE3A2', mainedge: '#E3C677',
  runs: ['#1766E8', '#CE2B26', '#15181E'], pale: ['#A8C8F6', '#EDB0AD', '#A5ADB9'], case: '#fff', rim: '#fff', palerim: '#fff', lift: '#1C2F4D', palelift: '#7B879B', ink: '#0F1C30', tile: '#1C2F4D', label: '#1C2F4D', slate: '#53617A',
  tree: '#B4CFC0', sign: ['#1766E8', '#CE2B26', '#15181E'], signrim: '#fff', hut: '#8A5427', shadow: 'rgba(58,92,148,.52)', glow: 'rgba(255,255,255,.95)', accent: 'rgba(58,92,148,.12)',
  route: ['#fff', '#0A35A8', '#1357F5'], past: '#A9B5C6', sky: ['#BFDCF5', '#E3EFFA', '#EDF4FB'] }
const DARK = { land: '#1D2A40', wood: '#1A3540', rock: '#26334A', town: '#29344A', water: '#2A5C8C', building: '#3A4A66', road: '#40526F', roadedge: '#18233A', main: '#8A7440', mainedge: '#18233A',
  runs: ['#4C92FF', '#FF5F55', '#080B10'], pale: ['#35578C', '#7C444B', '#111827'], case: '#111B2D', rim: '#DCE6F3', palerim: '#64748E', lift: '#C4D2E8', palelift: '#6B7F9F', ink: '#F2F6FC', tile: '#40587F', label: '#D3DFF0', slate: '#A6B6CD',
  tree: '#132C37', sign: ['#2B72EE', '#D93A33', '#0A0D13'], signrim: '#DCE6F3', hut: '#A2683A', shadow: 'rgba(3,7,16,.7)', glow: 'rgba(150,185,240,.30)', accent: 'rgba(3,7,16,.2)',
  route: ['#0B1424', '#A9C6FF', '#3F7DFF'], past: '#5F7392', sky: ['#0A1222', '#14203A', '#1D2A40'] }

const FONT = 'SkiPS Map'
const NAV_ZOOM = 17, NAV_PITCH = 63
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

// Condensed like the design's labels: a face declared at 90% width pins the variable axis, even on canvas.
async function loadFont() {
  const faces = [['latin', 'U+20-7E,U+A0-FF,U+131,U+152-153,U+2C6,U+2DA,U+2DC,U+2013-2014,U+2018-201E,U+2022,U+2026,U+20AC,U+2212'],
    ['latin-ext', 'U+100-130,U+132-137,U+139-148,U+14A-14D,U+150-151,U+154-17E,U+192,U+1A0-1A1,U+1AF-1B0,U+218-21B,U+1E80-1E85,U+1E9E']]
  await Promise.all(faces.map(([name, unicodeRange]) => {
    const face = new FontFace(FONT, `url("${new URL(`fonts/mona-sans-${name}-wdth-normal.woff2`, import.meta.url)}")`, { weight: '200 900', stretch: '90%', unicodeRange })
    document.fonts.add(face)
    return face.load()
  }))
}

async function loadIcons() {
  const doc = new DOMParser().parseFromString(await (await fetch(new URL('icons.svg', import.meta.url))).text(), 'image/svg+xml')
  return Object.fromEntries([...doc.querySelectorAll('symbol')].map(s => [s.id, [...s.querySelectorAll('path')].map(p => ({ path: new Path2D(p.getAttribute('d')), line: +p.getAttribute('stroke-width') }))]))
}

// Elevation is only real over the ski area (the zoom 13 tiles of data.bounds); the files repeat the edge pixels beyond
// it, which shades as streaks. So every tile is rebuilt from the real part, mirrored outwards: hills to the horizon.
function demProtocol([[south, west], [north, east]]) {
  const col = lon => Math.round((lon + 180) / 360 * 8192) / 8192
  const row = lat => Math.round((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 8192) / 8192
  const real = [col(west), row(north), col(east), row(south)]
  const mosaics = []
  const mosaic = async z => {
    const [x0, y0, x1, y1] = real.map(v => Math.round(v * 2 ** z * 256))
    const c = new OffscreenCanvas(x1 - x0, y1 - y0).getContext('2d', { willReadFrequently: true })
    const jobs = []
    for (let x = Math.floor(x0 / 256); x * 256 < x1; x++) for (let y = Math.floor(y0 / 256); y * 256 < y1; y++) jobs.push((async () => {
      const png = await (await fetch(new URL(`terrain/${z}/${x}/${y}.png`, import.meta.url))).blob()
      c.drawImage(await createImageBitmap(png, { colorSpaceConversion: 'none' }), x * 256 - x0, y * 256 - y0)
    })())
    await Promise.all(jobs)
    return { x0, y0, w: x1 - x0, h: y1 - y0, px: new Uint32Array(c.getImageData(0, 0, x1 - x0, y1 - y0).data.buffer) }
  }
  const mirror = (v, n) => { v = ((v % (2 * n)) + 2 * n) % (2 * n); return v < n ? v : 2 * n - 1 - v }
  gl.addProtocol('skidem', async ({ url }) => {
    const [z, x, y] = url.slice(url.indexOf('//') + 2).split('/').map(Number)
    const m = await (mosaics[z] ??= mosaic(z))
    const out = new ImageData(256, 256), px = new Uint32Array(out.data.buffer)
    for (let j = 0; j < 256; j++) {
      const from = mirror(y * 256 + j - m.y0, m.h) * m.w
      for (let i = 0; i < 256; i++) px[j * 256 + i] = m.px[from + mirror(x * 256 + i - m.x0, m.w)]
    }
    return { data: await createImageBitmap(out, { colorSpaceConversion: 'none' }) }
  })
}

const R = 2 // image pixel ratio
function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w * R; c.height = h * R
  const x = c.getContext('2d', { willReadFrequently: true }); x.scale(R, R); draw(x)
  return x.getImageData(0, 0, c.width, c.height)
}
function glyph(x, paths, left, top, size) {
  x.save(); x.translate(left, top); x.scale(size / 256, size / 256); x.fillStyle = x.strokeStyle = '#fff'; x.lineCap = x.lineJoin = 'round'
  for (const { path, line } of paths) line ? (x.lineWidth = line, x.stroke(path)) : x.fill(path) // the chair and drag lift icons are lines
  x.restore()
}
// Navy or timber rounded square: shape says "lift" or "hut".
const tile = (C, fill, icon, s) => canvas(s + 8, s + 8, x => {
  x.shadowColor = 'rgba(15,28,48,.35)'; x.shadowBlur = 6; x.shadowOffsetY = 3
  x.beginPath(); x.roundRect(4, 4, s, s, s * .31); x.fillStyle = '#fff'; x.fill()
  x.shadowColor = 'transparent'
  x.beginPath(); x.roundRect(6, 6, s - 4, s - 4, s * .31 - 2); x.fillStyle = fill; x.fill()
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
  x.beginPath(); x.arc(15, 15, 12, 0, 7); x.fillStyle = g === 2 ? C.signrim : '#fff'; x.fill()
  x.shadowColor = 'transparent'
  x.beginPath(); x.arc(15, 15, 10.2, 0, 7); x.fillStyle = C.sign[g]; x.fill()
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'
  x.font = `780 ${ref.length < 3 ? 11.5 : 9.5}px "${FONT}"`; x.fillText(ref, 15, 15.6)
})
const summit = C => canvas(12, 10, x => {
  x.beginPath(); x.moveTo(6, 1); x.lineTo(11, 9); x.lineTo(1, 9); x.closePath()
  x.lineWidth = 2; x.lineJoin = 'round'; x.strokeStyle = C.case; x.stroke(); x.fillStyle = C.slate; x.fill()
})

/** Every layer, from the theme. Repainting is just building this list again and re-applying the paint. */
function layers(C, { pale, progress }) {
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
  // Route edge and core turn grey behind the skier by moving one gradient stop.
  const route = (id, color, behind, width) => {
    const l = line(id, 'route', color, width)
    delete l.paint['line-color']
    l.paint['line-gradient'] = ['step', ['line-progress'], behind, Math.max(progress, 1e-6), color]
    return l
  }
  const text = (font, size, color, extra = {}) => ({ type: 'symbol', layout: { 'text-field': ['get', 'name'], 'text-font': [font, FONT], 'text-size': size, 'text-letter-spacing': -.01, 'text-padding': 4, ...extra },
    paint: { 'text-color': color, 'text-halo-color': C.case, 'text-halo-width': 1.8, 'text-halo-blur': .3 } })
  const place = (id, kinds, minzoom, spec) => ({ id, source: 'places', minzoom, filter: ['in', ['get', 'kind'], ['literal', kinds]], ...spec })

  return [
    { id: 'land', type: 'background', paint: { 'background-color': C.land } },
    area('rock'), area('wood'),
    { id: 'trees', type: 'fill', source: 'base', minzoom: 14.5, ...k('wood'), paint: { 'fill-pattern': 'trees', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.5, 1] } },
    area('town'), area('water'),
    { id: 'shade', type: 'hillshade', source: 'shade', paint: { 'hillshade-shadow-color': C.shadow, 'hillshade-highlight-color': C.glow, 'hillshade-accent-color': C.accent, 'hillshade-illumination-direction': 315, 'hillshade-illumination-anchor': 'map',
      'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 11, .55, 14, .62, 17, .85] } },
    line('stream', 'base', C.water, ['interpolate', ['exponential', 1.5], ['zoom'], 11, ['case', ['has', 'big'], 1.2, .4], 17, ['case', ['has', 'big'], 7, 3]], k('stream')),
    fill('building', 'base', C.building, { ...k('building'), minzoom: 13 }),
    ...road(3, 13, C.road, C.roadedge, [.3, 1.2, 8]), ...road(2, 11, C.road, C.roadedge, [1, 2.6, 13]), ...road(1, 0, C.main, C.mainedge, [2, 4.4, 17]),
    { id: 'building3d', type: 'fill-extrusion', source: 'base', minzoom: 15, filter: k('building').filter, layout: { visibility: 'none' },
      paint: { 'fill-extrusion-color': C.building, 'fill-extrusion-height': z(15, 0, 15.6, 7), 'fill-extrusion-opacity': .9 } },
    { id: 'fade', type: 'fill', source: 'fade', paint: { 'fill-color': C.land, 'fill-opacity': ['get', 'o'], 'fill-antialias': false } },
    fill('area', 'areas', byGrade(runs), { paint: { 'fill-color': byGrade(runs), 'fill-opacity': .16 } }),
    line('piste-case', 'pistes', ['match', ['get', 'g'], 2, pale ? C.palerim : C.rim, C.case], z(11, 2.6, 13, 5, 14, 7, 16, 11, 18, 20)),
    line('piste', 'pistes', byGrade(runs), z(11, 1.4, 13, 2.8, 14, 4, 16, 7, 18, 14)),
    line('lift-case', 'lifts', C.case, z(11, 2, 14, 3.8, 18, 7), { paint: { 'line-color': C.case, 'line-width': z(11, 2, 14, 3.8, 18, 7), 'line-opacity': .85 } }),
    line('lift', 'lifts', lift, z(11, .9, 14, 1.7, 18, 3.2)),
    line('sel-case', 'sel', ['match', ['get', 'g'], 2, C.rim, C.case], z(11, 8, 14, 12, 18, 24)),
    line('sel', 'sel', ['match', ['get', 'g'], 0, C.runs[0], 1, C.runs[1], 2, C.runs[2], C.lift], z(11, 4.5, 14, 7, 18, 16)),
    line('route-out', 'route', C.route[0], z(11, 9, 14, 13, 17, 26, 19, 36)),
    route('route-edge', C.route[1], C.past, z(11, 6.5, 14, 10, 17, 21, 19, 30)),
    route('route-core', C.route[2], C.past, z(11, 3.6, 14, 6.4, 17, 15, 19, 22)),
    { id: 'station', type: 'circle', source: 'stations', minzoom: 11.8, paint: { 'circle-radius': z(12, 1.6, 14, 3, 18, 6), 'circle-color': C.case, 'circle-stroke-color': lift, 'circle-stroke-width': z(12, 1, 14, 1.6, 18, 2.6), 'circle-pitch-alignment': 'map' } },
    { id: 'halo', type: 'fill', source: 'halo', paint: { 'fill-color': C.route[2], 'fill-opacity': .13, 'fill-outline-color': C.route[2] } },

    // Labels: the higher the layer, the earlier it is placed, so the less likely to be dropped.
    { id: 'peak', source: 'base', minzoom: 12.6, ...k('peak'), ...text('Semibold', 11, C.slate, { 'icon-image': 'summit', 'text-field': ['format', ['get', 'name'], {}, '\n', {}, ['to-string', ['get', 'ele']], { 'font-scale': .9 }], 'text-anchor': 'top', 'text-offset': [0, .5], 'symbol-sort-key': ['-', 0, ['to-number', ['get', 'ele'], 0]] }) },
    { id: 'piste-name', source: 'pistes', minzoom: 14.6, filter: ['has', 'name'], ...text('Bold', 12, ['match', ['get', 'g'], 1, C.runs[1], 2, C.ink, C.runs[0]], { 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-offset': [0, -1.15], 'text-max-angle': 30, 'text-pitch-alignment': 'viewport' }) },
    { id: 'piste-sign', type: 'symbol', source: 'pistes', minzoom: 13.2, filter: ['has', 'sign'], layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'icon-image': ['get', 'sign'], 'icon-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport', 'icon-padding': 14 }, paint: {} },
    { id: 'lift-name', source: 'lifts', minzoom: 13.8, ...text('Semibold', 11.5, C.label, { 'symbol-placement': 'line-center', 'text-offset': [0, 1], 'text-max-angle': 30, 'text-pitch-alignment': 'viewport' }) },
    place('hut', ['hut', 'food'], 13.8, text('Semibold', 11.5, C.ink, { 'icon-image': 'hut', 'text-optional': true, 'text-anchor': 'top', 'text-offset': [0, 1], 'text-max-width': 8 })),
    { id: 'lift-badge', type: 'symbol', source: 'bases', minzoom: 12.4, layout: { 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 12.4, .7, 14.5, 1], 'icon-padding': 1 }, paint: {} },
    place('hamlet', ['hamlet', 'pass'], 13, text('Semibold', 12, C.label)),
    place('village', ['village'], 0, text('Extra Bold', ['interpolate', ['linear'], ['zoom'], 11, 13, 15, 17], C.ink, { 'text-max-width': 8, 'text-variable-anchor': ['center', 'left', 'right', 'top'], 'text-radial-offset': 1.4 })),
    // Signs and badges of the route's own legs.
    { id: 'route-mark', type: 'symbol', source: 'marks', layout: { 'icon-image': ['get', 'icon'], 'icon-padding': 2 }, paint: {} },
    // Nothing to see: it keeps labels out from under the start ring and the destination pin.
    { id: 'pin-space', type: 'symbol', source: 'dest', layout: { 'icon-image': ['get', 'icon'], 'icon-anchor': ['get', 'anchor'], 'icon-allow-overlap': true }, paint: {} },
  ]
}

const skyFor = C => ({ 'sky-color': C.sky[0], 'horizon-color': C.sky[1], 'fog-color': C.sky[2], 'sky-horizon-blend': .6, 'horizon-fog-blend': .6, 'fog-ground-blend': .3, 'atmosphere-blend': 0 })

function element(html, size) {
  const e = document.createElement('div')
  e.style.cssText = `width:${size}px;height:${size}px;pointer-events:none;line-height:0`
  e.innerHTML = html
  return e
}
const ARROW = 'M0-40 34 26Q36 33 28 31L0 18-28 31Q-36 33-34 26Z'
const arrowSvg = `<svg width="84" height="84" viewBox="-52 -52 104 104" aria-hidden="true"><defs><radialGradient id="sk-under"><stop offset=".4" stop-color="#0F1C30" stop-opacity=".4"/><stop offset="1" stop-color="#0F1C30" stop-opacity="0"/></radialGradient><linearGradient id="sk-arrow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4C86FF"/><stop offset="1" stop-color="#1357F5"/></linearGradient></defs><circle r="52" fill="url(#sk-under)"/><path d="${ARROW}" fill="#fff" stroke="#fff" stroke-width="13" stroke-linejoin="round"/><path d="${ARROW}" fill="url(#sk-arrow)"/><path d="M0-40 34 26Q36 33 28 31L0 18Z" fill="#0A35A8"/></svg>`
const coneSvg = '<svg width="120" height="120" viewBox="-60 -60 120 120" aria-hidden="true"><defs><radialGradient id="sk-cone" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="58"><stop offset=".1" stop-color="#1357F5" stop-opacity=".55"/><stop offset="1" stop-color="#1357F5" stop-opacity="0"/></radialGradient></defs><path d="M0 0-31-49Q0-66 31-49Z" fill="url(#sk-cone)"/></svg>'
const dotSvg = '<svg width="30" height="30" viewBox="-15 -15 30 30" role="img" aria-label="You are here"><circle r="12" fill="#0F1C30" opacity=".18" cy="1.5"/><circle r="11" fill="#fff"/><circle r="7.5" fill="#1357F5"/></svg>'
const startSvg = '<svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden="true"><circle r="7" fill="#fff" stroke="#0F1C30" stroke-width="3.5"/></svg>'
const pinSvg = '<svg width="34" height="48" viewBox="-17 -45 34 48" role="img" aria-label="Destination"><ellipse rx="7" ry="3" fill="#0F1C30" opacity=".25"/><path d="M0 0c-3-10-15-15-15-28a15 15 0 0 1 30 0C15-15 3-12 0 0z" fill="#CE2B26" stroke="#fff" stroke-width="2"/><circle cy="-28" r="5.5" fill="#fff"/></svg>'

export async function createMap(element_, data, { dark = false } = {}) {
  let C = dark ? DARK : LIGHT
  const [, icons, base] = await Promise.all([loadFont(), loadIcons(), fetch(new URL('basemap.geojson', import.meta.url)).then(r => r.json())])

  const [[south, west], [north, east]] = data.bounds
  demProtocol(data.bounds)
  const dem = () => ({ type: 'raster-dem', tiles: ['skidem://{z}/{x}/{y}'], encoding: 'terrarium', tileSize: 256, minzoom: 10, maxzoom: 13 })
  // "Home" is the heart of the area: La Villa, San Cassiano, Corvara and Colfosco. Wider screens see more around it.
  const homeBox = [[46.53, 11.848], [46.595, 11.94]]
  const geo = (d, extra) => ({ type: 'geojson', data: d, ...extra })

  const lines = data.pistes.map((p, i) => ({ p, i })).filter(x => !x.p.area)
  const signName = p => p.ref && `sign-${grade(p.level)}-${p.ref}`
  const pisteFeature = ({ p, i }) => feature('LineString', p.line.map(ll), { i, g: grade(p.level), ...(p.name && { name: p.name }), ...(p.ref && { sign: signName(p) }) })
  const liftIcon = kind => kind === 'gondola' || kind === 'cable_car' ? 'gondola' : kind === 'chair_lift' ? 'chair' : 'drag'
  const sources = {
    base: geo(base, { attribution: '© OpenStreetMap contributors<span class="maplibregl-ctrl-attrib-more"> | Terrain: Mapzen, AWS</span>', maxzoom: 15 }),
    shade: dem(),
    dem: dem(),
    areas: geo(collection(data.pistes.map((p, i) => p.area && feature('Polygon', [p.line.map(ll)], { i, g: grade(p.level) })).filter(Boolean))),
    pistes: geo(collection(lines.map(pisteFeature))),
    lifts: geo(collection(data.lifts.map((l, i) => feature('LineString', l.line.map(ll), { i, name: l.name ?? '' })))),
    stations: geo(collection(data.lifts.flatMap(l => [l.line[0], l.line.at(-1)].map(p => feature('Point', ll(p)))))),
    bases: geo(collection(data.lifts.map((l, i) => feature('Point', ll(l.line[0]), { i, icon: liftIcon(l.kind) })))),
    places: geo(collection(data.places.map((p, i) => feature('Point', ll(p.at), { i, name: p.name, kind: p.kind })))),
    sel: geo(NONE), halo: geo(NONE), dest: geo(NONE), marks: geo(NONE),
    // The basemap stops short of the northern terrain edge, at 46.63.
    fade: geo(edgeFade([[south, west], [46.63, east]]), { tolerance: 0 }),
    route: geo(NONE, { lineMetrics: true, tolerance: .2 }),
  }

  const state = { pale: false, progress: 0 }
  // Never so far out that the area is a postage stamp.
  const MIN_ZOOM = 10.6 + Math.log2(Math.max(1, element_.clientWidth / 600)), MAX_ZOOM = 18.5
  const map = new gl.Map({
    container: element_,
    style: { version: 8, sources, layers: layers(C, state), sky: skyFor(C) },
    bounds: homeBox.map(ll), fitBoundsOptions: { padding: 4 },
    minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM, maxPitch: 70,
    attributionControl: false,
    fadeDuration: 150,
    // Only the centre is held to the ski area, so a phone-shaped view can still zoom out.
    transformConstrain: (c, zoom) => ({ center: new gl.LngLat(clamp(c.lng, west - .01, east + .01), clamp(c.lat, south - .01, north + .01)), zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM) }),
  })
  const attribution = new gl.AttributionControl({ compact: true })
  map.addControl(attribution, 'bottom-left')
  // MapLibre opens the compact credit by itself; the OSM name stays visible, the rest sits behind the i.
  const css = document.createElement('style')
  css.textContent = `.maplibregl-ctrl-attrib.maplibregl-compact{min-height:0;margin:0 0 4px 6px;padding:1px 24px 1px 8px;font:500 10px/16px "Mona Sans",system-ui,sans-serif;background:var(--sk-credit)}
.maplibregl-ctrl-attrib.maplibregl-compact .maplibregl-ctrl-attrib-inner{display:block;color:inherit}
.maplibregl-ctrl-attrib.maplibregl-compact:not(.maplibregl-compact-show) .maplibregl-ctrl-attrib-more{display:none}
.maplibregl-ctrl-attrib.maplibregl-compact .maplibregl-ctrl-attrib-button{right:0;left:auto;height:18px;width:20px;background-size:14px;background-position:center;background-color:transparent;opacity:.55}
.maplibregl-ctrl-bottom-left .maplibregl-ctrl-attrib{color:var(--sk-credit-ink)}`
  document.head.append(css)
  const creditTheme = () => {
    element_.style.setProperty('--sk-credit', C === DARK ? 'rgba(17,27,45,.75)' : 'rgba(255,255,255,.75)')
    element_.style.setProperty('--sk-credit-ink', C === DARK ? '#A6B6CD' : '#53617A')
  }
  creditTheme()

  const images = () => {
    const out = { summit: summit(C), trees: trees(C), hut: tile(C, C.hut, icons.hut, 20), 'pin-space': canvas(28, 40, () => {}), 'ring-space': canvas(24, 24, () => {}) }
    for (const name of ['gondola', 'chair', 'drag']) out[name] = tile(C, C.tile, icons[name], 24)
    for (const { p } of lines) if (p.ref) out[signName(p)] ??= sign(C, grade(p.level), p.ref)
    return out
  }
  for (const [id, img] of Object.entries(images())) map.addImage(id, img, { pixelRatio: R })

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
  const endMark = new gl.Marker({ element: element(pinSvg, 34), anchor: 'bottom', offset: [0, 3], subpixelPositioning: true, opacityWhenCovered: '1' })
  endMark.getElement().style.height = '48px'
  const put = (m, pos) => m.setLngLat(ll(pos)).addTo(map)
  const setPin = (pos, start) => {
    if (pos) put(endMark, pos)
    else endMark.remove()
    source('dest', collection([pos && feature('Point', ll(pos), { icon: 'pin-space', anchor: 'bottom' }), start && feature('Point', ll(start), { icon: 'ring-space', anchor: 'center' })].filter(Boolean)))
  }

  // One sign or badge along each leg of the route (two on long runs). While navigating, those already reached go.
  let marks = [], marksShown = ''
  const routeMarks = next => (next?.steps ?? []).flatMap(step => {
    const lift = step.type === 'lift' && data.lifts.find(l => l.id === step.id)
    const icon = lift ? liftIcon(lift.kind) : step.type === 'piste' && step.ref && `sign-${grade(step.level)}-${step.ref}`
    const long = step.to - step.from > 900
    return icon ? (long ? [.3, .7] : [.5]).map(k => { const at = lerp(step.from, step.to, k); return { at, icon, pos: pointAt(next.line, at) } }) : []
  })
  const showMarks = () => {
    const list = navigating ? marks.filter(m => m.at > s.at + 70) : marks
    const key = list.map(m => m.icon + Math.round(m.at)).join()
    if (key === marksShown) return
    marksShown = key
    source('marks', collection(list.map(m => feature('Point', ll(m.pos), { icon: m.icon }))))
  }
  // With a route shown only its own signs stay: other signs and names along lines end up lying across it.
  const otherSigns = on => { for (const id of ['piste-sign', 'lift-badge', 'piste-name', 'lift-name']) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none') }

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

  const setProgress = at => {
    showMarks()
    const f = route ? clamp(at / route.metres, 0, 1) : 0
    // Each repaint re-drapes the terrain and costs a frame. The arrow hides a lag of 10 m.
    if (route && Math.abs(at - s.painted) < 10 && f < 1) return
    s.painted = at; state.progress = f
    for (const l of layers(C, state)) if (l.paint['line-gradient']) map.setPaintProperty(l.id, 'line-gradient', l.paint['line-gradient'])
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
  const RANK = { village: 0, hamlet: 0, hut: 0, 'lift-badge': 1, lift: 1, station: 1, 'lift-name': 1, 'piste-sign': 2, piste: 2, 'piste-name': 2, area: 2 }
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

  const showItem = item => {
    source('sel', NONE)
    if (!route) setPin(null)
    if (!item) return
    if (item.at) {
      setPin(item.at)
      map.setPadding(pad)
      lastFit = () => map.flyTo({ center: ll(item.at), zoom: 15.2, duration: reduced() ? 0 : 1200 })
      return lastFit()
    }
    const isLift = data.lifts.some(l => l.id === item.id)
    const parts = isLift ? [item] : data.pistes.filter(p => p.id === item.id || (p.level === item.level && p.name === item.name && p.ref === item.ref && (item.name || item.ref)))
    source('sel', collection(parts.map(p => feature('LineString', p.line.map(ll), { g: isLift ? 3 : grade(p.level) }))))
    const ends = item.line
    setPin(isLift || ends[0][2] >= ends.at(-1)[2] ? ends[0] : ends.at(-1))
    fit(parts.flatMap(p => p.line))
  }

  const showRoute = (next, { fit: doFit = true } = {}) => {
    route = next
    state.pale = Boolean(next); state.progress = 0; s.painted = -1; s.at = 0; s.fromAt = null
    paint(); otherSigns(!next)
    marks = routeMarks(next); showMarks()
    source('route', next ? feature('LineString', next.line.map(ll)) : NONE)
    source('sel', NONE)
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
    showMe(); startMark.remove(); showMarks()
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
    paint(); showMarks()
    if (route) { put(startMark, route.line[0]); setPin(route.line.at(-1), route.line[0]) }
    showMe()
    map.easeTo({ pitch: 0, bearing: 0, zoom: 14.5, padding: pad, duration: reduced() ? 0 : 800 })
  }

  return {
    onPick: fn => onPick.push(fn),
    onPan: fn => onPan.push(fn),
    setTheme(d) {
      C = d ? DARK : LIGHT
      for (const [id, img] of Object.entries(images())) map.updateImage(id, img)
      paint(); map.setSky(skyFor(C)); creditTheme()
    },
    setPadding(p) {
      pad = { top: p.top ?? 0, bottom: p.bottom ?? 0, left: p.left ?? 0, right: p.right ?? 0 }
      // The credit must not hide under a side panel.
      element_.querySelector('.maplibregl-ctrl-bottom-left').style.left = `${pad.left}px`
      if (navigating) return wake()
      const refit = map.isMoving() && lastFit
      map.setPadding(pad)
      if (refit) lastFit()
    },
    home() {
      fit(homeBox, { padding: 4, pitch: 0 })
    },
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
