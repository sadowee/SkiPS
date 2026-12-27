import { buildGraph, findRoute, locate, metres, pointsFor } from './route.js'

const $ = id => document.getElementById(id)
const COLOUR = { novice: '#1668d6', easy: '#1668d6', intermediate: '#d9202b', advanced: '#16181d', expert: '#16181d' }
const LEVEL = { novice: 'blue', easy: 'blue', intermediate: 'red', advanced: 'black', expert: 'black' }
const LIFT = { gondola: 'gondola', cable_car: 'cable car', chair_lift: 'chairlift', platter: 'drag lift', drag_lift: 'drag lift', magic_carpet: 'moving carpet' }
const KIND = { village: 'Village', town: 'Village', hamlet: 'Hamlet', pass: 'Mountain pass', hut: 'Mountain hut', food: 'Food and drink' }
const ME = { name: 'My location', me: true }

const data = await (await fetch('data.json')).json()
const graph = buildGraph(data)

// ---------- names ----------
const plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const cap = s => s[0].toUpperCase() + s.slice(1)
const title = w => w.name ?? (w.type === 'walk' ? 'Walk' : w.kind in LIFT ? cap(LIFT[w.kind]) : w.ref ? `Piste ${w.ref}` : `Unnamed ${LEVEL[w.level]} piste`)
const detail = w => w.kind in LIFT ? cap(LIFT[w.kind]) : w.level ? `${cap(LEVEL[w.level])} piste${w.ref ? ' ' + w.ref : ''}` : KIND[w.kind] ?? ''
const dist = m => m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m'
const time = s => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${m / 60 | 0} h ${m % 60} min` }

function el(tag, cls, ...kids) { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e }
const sign = w => w.level ? el('span', `sign ${w.level}`, w.ref ?? '') : el('span', w.kind in LIFT ? 'sign lift' : 'sign', w.kind in LIFT ? w.down ? '↓' : '↑' : w.type === 'walk' ? '→' : '•')

// A piste is mapped in several pieces: list it once, by the piece that starts highest.
const pistes = new Map()
for (const p of data.pistes) if (p.name || p.ref) {
  const k = plain(`${p.name ?? p.ref}|${p.level}`), old = pistes.get(k)
  if (!old || p.line[0][2] > old.line[0][2]) pistes.set(k, p)
}
const places = data.places.filter(p => pointsFor(graph, p).length)
const items = [...places.filter(p => p.kind === 'village'), ...data.lifts.filter(l => l.name), ...pistes.values(), ...places.filter(p => p.kind !== 'village')]
  .map(item => ({ item, key: plain(`${title(item)} ${item.alt ?? ''} ${detail(item)}`) }))

function find(q) {
  const words = plain(q).split(/\s+/).filter(Boolean)
  if (!words.length) return items.slice(0, 5).map(i => i.item)
  const rank = k => k.startsWith(words[0]) ? 0 : k.includes(' ' + words[0]) ? 1 : 2
  return items.filter(i => words.every(w => i.key.includes(w))).sort((a, b) => rank(a.key) - rank(b.key)).slice(0, 25).map(i => i.item)
}

// ---------- map ----------
const map = L.map('map', { zoomControl: false, minZoom: 9.5, maxZoom: 17, zoomSnap: .25, maxBounds: L.latLngBounds(data.bounds).pad(1), renderer: L.canvas({ tolerance: 10, padding: .4 }) })
const HOME = L.latLngBounds([[46.525, 11.835], [46.6, 11.945]])
map.fitBounds(HOME)
map.attributionControl.setPrefix(false).setPosition('topright').addAttribution('© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · terrain: Mapzen/AWS')
L.imageOverlay('relief.jpg', data.bounds).addTo(map)
const flat = line => line.map(p => [p[0], p[1]])
for (const r of data.roads) L.polyline(r, { color: '#a9b4c2', weight: 2, interactive: false }).addTo(map)
for (const p of data.pistes) if (p.area) L.polygon(flat(p.line), { stroke: false, fillColor: COLOUR[p.level], fillOpacity: .16, interactive: false }).addTo(map)
for (const p of data.pistes) if (!p.area) L.polyline(flat(p.line), { color: COLOUR[p.level], weight: 3.5, opacity: .85 }).on('click', () => choose('to', p)).addTo(map)
for (const l of data.lifts) L.polyline(flat(l.line), { color: '#13233d', weight: 2.5, dashArray: '8 4' }).on('click', () => choose('to', l)).addTo(map)

const label = (at, node) => L.marker(at, { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: node }) })
const layers = [[0, L.layerGroup()], [14, L.layerGroup()], [15, L.layerGroup()]]
const mid = line => line[line.length >> 1]
for (const p of data.places) if (p.kind === 'village') label(p.at, el('span', 'tag village', p.name)).addTo(layers[0][1])
for (const l of data.lifts) if (l.name) { const a = l.line[0], b = l.line.at(-1); label([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], el('span', 'tag', l.name)).addTo(layers[1][1]) }
for (const p of data.pistes) if (p.ref && !p.area) label(mid(p.line), el('span', `tag sign ${p.level}`, p.ref)).addTo(layers[1][1])
for (const p of places) if (p.kind === 'hut' || p.kind === 'pass') label(p.at, el('span', 'tag hut', p.name)).addTo(layers[2][1])
const showLabels = () => layers.forEach(([z, g]) => map.getZoom() >= z ? g.addTo(map) : g.remove())
map.on('zoomend', showLabels); showLabels()

// ---------- state ----------
let from = ME, to = null, route = null, nav = null, me = null, follow = false, watch = null, editing = null
const say = text => { $('message').textContent = text; if (text) $('sheet').hidden = false }

const routeLayer = L.layerGroup().addTo(map)
function drawRoute(at = 0) {
  routeLayer.clearLayers()
  if (!route) return
  const rest = flat(route.line.filter(p => p[3] >= at))
  if (nav?.pos) rest.unshift(nav.pos)
  if (rest.length < 2) return
  L.polyline(rest, { color: '#13233d', weight: 13, interactive: false }).addTo(routeLayer)
  L.polyline(rest, { color: '#ffd21f', weight: 9, interactive: false }).addTo(routeLayer)
  const gap = nav ? 260 : Math.max(260, route.metres / 25)
  for (let next = at + 120, i = 1; i < route.line.length; i++) {
    const a = route.line[i - 1], b = route.line[i]
    if (b[3] < next) continue
    next = b[3] + gap
    const turn = Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * 180 / Math.PI
    const arrow = el('div', 'arrow', '▲'); arrow.style.transform = `rotate(${turn}deg)`
    L.marker([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], { interactive: false, icon: L.divIcon({ className: '', iconSize: [14, 14], html: arrow }) }).addTo(routeLayer)
  }
  L.circleMarker(rest.at(-1), { radius: 8, color: '#13233d', weight: 4, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(routeLayer)
}

// ---------- planning ----------
function choose(which, item) {
  if (nav) return
  if (which === 'to') to = item; else from = item
  $(which).value = title(item); $(which).blur()
  editing = null; $('results').hidden = true
  $('from-row').hidden = $('clear').hidden = !to
  $('from').value = title(from)
  plan()
}

function plan() {
  route = null; drawRoute(); say('')
  $('sheet').hidden = !to; $('plan').hidden = true; $('locate').hidden = !!to
  if (!to) return
  if (from.me && !me) { say('Finding your position…'); return track() }
  const start = pointsFor(graph, from.me ? { at: me.pos } : from)
  if (!start.length) return say(from.me ? 'You’re not near the Alta Badia pistes right now. Choose a starting place above.' : `No piste or lift near ${title(from)}.`)
  const opts = { avoidBlack: $('avoid').checked }
  route = findRoute(graph, start, pointsFor(graph, to), opts)
  $('plan').hidden = false
  for (const id of ['summary', 'steps', 'start', 'preview']) $(id).hidden = !route?.steps.length
  if (!route) return say(opts.avoidBlack ? 'No way there without a black run.' : 'No connected way there in the map data.')
  if (!route.steps.length) return say('You’re already there.')
  const lifts = route.steps.filter(s => s.type === 'lift').length
  $('summary').replaceChildren(`About ${time(route.sec)}`, el('small', '', `${dist(route.metres)}, ${lifts} ${lifts === 1 ? 'lift' : 'lifts'}${route.levels.has('advanced') || route.levels.has('expert') ? ', includes a black run' : ''}`))
  $('steps').replaceChildren(...route.steps.map((s, i) => el('li', '', sign(s), el('div', '', instruction(s, i), el('small', '', s.type === 'walk' ? dist(s.to - s.from) : `${detail(s)}, ${s.type === 'lift' ? time(s.sec) + ' with queue' : dist(s.to - s.from)}`)))))
  drawRoute()
  map.fitBounds(L.latLngBounds(flat(route.line)), { paddingTopLeft: [30, 140], paddingBottomRight: [30, $('sheet').offsetHeight + 30] })
}

function instruction(s, i) {
  // Lifts and pistes often share a name, so always say which one is meant.
  const full = w => w.type === 'lift' ? `the ${w.name ? w.name + ' ' : ''}${LIFT[w.kind]}` : w.name ?? title(w).replace(/^[PU]/, c => c.toLowerCase())
  if (s.type === 'walk') { const n = route.steps[i + 1]; return `Walk or glide to ${n ? full(n) : title(to)}` }
  return `${s.type === 'lift' ? s.down ? 'Ride down on' : 'Take' : 'Ski'} ${full(s)}`
}

// ---------- position ----------
const dot = L.marker([0, 0], { icon: L.divIcon({ className: 'me', iconSize: [22, 22] }), interactive: false, zIndexOffset: 1000 })
const halo = L.circle([0, 0], { radius: 0, stroke: false, fillColor: '#1668d6', fillOpacity: .15, interactive: false })

function track() {
  if (!('geolocation' in navigator)) return say('This browser can’t share your position. Choose a starting place above.')
  if (watch === null) watch = navigator.geolocation.watchPosition(
    p => { if (!nav?.preview) fix([p.coords.latitude, p.coords.longitude], p.coords.accuracy) },
    e => {
      if (e.code === 1) { navigator.geolocation.clearWatch(watch); watch = null }
      const why = e.code === 1 ? 'Location access is off for this page.' : 'No GPS signal yet.'
      if (nav && !nav.preview) say(why); else if (!me) say(`${why} You can choose a starting place instead.`)
    },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 })
}

function fix(pos, accuracy) {
  const first = !me
  if (!nav?.preview) me = { pos, accuracy }
  dot.setLatLng(pos).addTo(map); halo.setLatLng(pos).setRadius(accuracy).addTo(map)
  if (nav) return advance(pos, accuracy)
  if (first && to && from.me) plan()
  else if (first) say('')
  if (first && !to) { $('sheet').hidden = true; if (L.latLngBounds(data.bounds).contains(pos)) map.setView(pos, 15); else { say('You’re not near the Alta Badia pistes right now.') } }
}

// ---------- navigation ----------
async function awake() { try { if (nav && !document.hidden) nav.lock = await navigator.wakeLock?.request('screen') } catch { /* the phone may refuse, for example on low battery */ } }

function begin(preview) {
  nav = { at: 0, miss: 0, preview, pos: null }
  $('search').hidden = $('plan').hidden = true; $('driving').hidden = $('banner').hidden = $('locate').hidden = false
  say(preview ? 'Preview: this is not your real position.' : me ? '' : 'Finding your position…')
  setFollow(true); show()
  if (preview) {
    const step = route.metres / 400
    let m = 0
    nav.timer = setInterval(() => {
      m = Math.min(route.metres, m + step)
      const i = Math.max(1, route.line.findIndex(p => p[3] >= m)), a = route.line[i - 1], b = route.line[i], t = (m - a[3]) / (b[3] - a[3] || 1)
      fix([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], 5)
    }, 150)
  } else { awake(); track(); if (me) advance(me.pos, me.accuracy) }
}

function finish() {
  clearInterval(nav.timer); nav.lock?.release().catch(() => {})
  nav = null; setFollow(false)
  $('banner').hidden = $('driving').hidden = true; $('search').hidden = false
  if (me) dot.setLatLng(me.pos), halo.setLatLng(me.pos).setRadius(me.accuracy); else dot.remove(), halo.remove()
  plan()
}

function advance(pos, accuracy) {
  if (nav.done) return
  if (accuracy > 150) return say('Weak GPS signal. Position may be wrong.')
  const got = locate(route.line, pos, nav.at)
  if (got.off > Math.max(60, accuracy)) {
    // One bad reading is normal between trees and under lifts; three in a row means the skier left the route.
    // shortcut: someone riding a lift that isn't on the route is rerouted from the nearest piste below, until they get off.
    if (++nav.miss >= 3) {
      nav.miss = 0
      const start = pointsFor(graph, { at: pos })
      const fresh = start.length ? findRoute(graph, start, pointsFor(graph, to), { avoidBlack: $('avoid').checked }) : null
      if (!fresh) say(start.length ? 'You left the route, and there’s no way from here.' : 'You’re too far from the pistes for directions.')
      else { route = fresh; nav.at = 0; nav.pos = pos; say('New route from where you are.') }
    }
  } else {
    nav.miss = 0; nav.at = got.at; nav.pos = pos
    if (!nav.preview) say('')
  }
  show()
  if (follow) map.setView(pos, Math.max(map.getZoom(), 15), { animate: !nav.preview })
}

function show() {
  const { steps } = route, i = Math.max(0, steps.findIndex(s => nav.at < s.to)), s = steps[i], n = steps[i + 1]
  const left = route.metres - nav.at
  drawRoute(nav.at)
  if (left < 40) {
    nav.done = true; clearInterval(nav.timer)
    $('now').replaceChildren(`You’re at ${title(to)}`); $('next').textContent = ''; $('left').textContent = 'Arrived'
    return
  }
  const text = instruction(s, i), then = n ? `In ${dist(s.to - nav.at)}: ${instruction(n, i + 1)}` : `${dist(left)} to ${title(to)}`
  // Only touch the text when it changes, so screen readers don't repeat it on every GPS reading.
  if ($('now').textContent !== sign(s).textContent + text) $('now').replaceChildren(sign(s), el('span', '', text))
  if ($('next').textContent !== then) $('next').textContent = then
  const sec = steps.slice(i + 1).reduce((t, x) => t + x.sec, s.sec * (s.to - nav.at) / (s.to - s.from))
  $('left').textContent = `${time(sec)}, ${dist(left)} left`
}

function setFollow(on) { follow = on; $('locate').classList.toggle('on', on) }

// ---------- controls ----------
function results() {
  const q = editing.value === editing.dataset.was ? '' : editing.value, list = find(q)
  if (editing.id === 'from' && plain(ME.name).includes(plain(q))) list.unshift(ME)
  $('results').hidden = false
  $('results').replaceChildren(...list.map(item => {
    const b = el('button', '', sign(item), el('span', '', title(item), el('small', '', item.me ? 'Use GPS' : detail(item))))
    b.onclick = () => choose($('results').dataset.for, item)
    return el('li', '', b)
  }))
  if (!list.length) $('results').append(el('p', '', 'Nothing by that name in Alta Badia.'))
}
for (const id of ['from', 'to']) {
  const open = () => { if (editing === $(id)) return; editing = $(id); $('results').dataset.for = id }
  $(id).onfocus = () => { open(); editing.dataset.was = editing.value; editing.select(); results() }
  $(id).oninput = () => { open(); results() }
  $(id).onkeydown = e => { if (e.key === 'Enter') $('results').querySelector('button')?.click(); if (e.key === 'Escape') closeResults() }
}
function closeResults() {
  if (!editing) return
  editing.blur(); editing = null; $('results').hidden = true
  $('from').value = title(from); $('to').value = to ? title(to) : ''
}
map.on('click', closeResults)
map.on('dragstart', () => { closeResults(); setFollow(false) })
$('clear').onclick = () => { to = null; from = ME; $('to').value = ''; $('from-row').hidden = $('clear').hidden = true; editing = null; $('results').hidden = true; plan(); map.fitBounds(HOME) }
$('avoid').onchange = plan
$('start').onclick = () => begin(false)
$('preview').onclick = () => begin(true)
$('end').onclick = finish
$('locate').onclick = () => {
  if (nav) { setFollow(true); if (nav.pos) map.setView(nav.pos, Math.max(map.getZoom(), 15)); return }
  if (me) map.setView(me.pos, 15); else { say('Finding your position…'); track() }
}
document.addEventListener('visibilitychange', () => { if (nav && !nav.preview) awake() })

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('Offline use is unavailable:', e))
