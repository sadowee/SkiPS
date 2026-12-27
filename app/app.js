// Screens and the wiring between route, map, position and trip.
import { buildGraph, findRoute, metres, pointsFor } from './route.js'
import { chooseHeading, createPosition, playRoute } from './position.js'
import { createTrip } from './trip.js'

const $ = id => document.getElementById(id)
const CLS = { novice: 'easy', easy: 'easy', intermediate: 'intermediate', advanced: 'advanced', expert: 'advanced' }
const LEVEL = { easy: 'blue', intermediate: 'red', advanced: 'black' }
const LIFT = { gondola: ['gondola', 'Gondola'], cable_car: ['gondola', 'Cable car'], chair_lift: ['chair', 'Chairlift'], platter: ['drag', 'Drag lift'], drag_lift: ['drag', 'Drag lift'], magic_carpet: ['drag', 'Moving carpet'] }
const PLACE = { village: ['quiet', 'town', 'Village'], hamlet: ['quiet', 'town', 'Hamlet'], pass: ['quiet', 'peak', 'Mountain pass'], hut: ['hut', 'hut', 'Mountain hut'], food: ['hut', 'hut', 'Food and drink'] }
const ME = { name: 'My location', me: true }

const data = await (await fetch('data.json')).json()
const graph = buildGraph(data)

// ---------- small helpers ----------
function el(tag, cls, ...kids) { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e }
function icon(name) {
  const t = document.createElement('template')
  t.innerHTML = `<svg class="i" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`
  return t.content.firstChild
}
// Only touch text that changes, so screen readers don't repeat it on every GPS reading.
const set = (node, text) => { if (node.textContent !== text) node.textContent = text }
const cap = s => s[0].toUpperCase() + s.slice(1)
const dist = m => m < 995 ? `${Math.max(0, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`
const clock = sec => new Date(Date.now() + sec * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const mins = sec => Math.max(1, Math.round(sec / 60))
const duration = sec => mins(sec) < 60 ? [mins(sec), 'min'] : [mins(sec) / 60 | 0, 'h', mins(sec) % 60, 'min']
function number(node, parts) {
  if (node.textContent === parts.join('')) return
  node.replaceChildren(...parts.map((p, i) => i % 2 ? el('small', '', p) : `${i ? ' ' : ''}${p}`))
}

// ---------- names ----------
const liftKind = w => LIFT[w.kind]
const title = w => w.me ? 'Your location'
  : w.name ?? (w.kind in LIFT ? liftKind(w)[1] : w.ref ? `Piste ${w.ref}` : w.level ? `Unnamed ${LEVEL[CLS[w.level]]} piste` : 'Walk')
// Lifts and pistes often share a name, so a lift always says which lift it is.
const liftName = w => w.name ? `${w.name} ${liftKind(w)[1].toLowerCase()}` : liftKind(w)[1]
const pisteName = w => w.name ?? (w.ref ? `Piste ${w.ref}` : 'Connecting piste')

function badge(w) {
  if (w.me) return el('span', 'tile quiet', icon('you'))
  if (w.level) { const s = el('span', `sign ${CLS[w.level]}${(w.ref?.length ?? 0) > 2 ? ' long' : ''}`); s.append(w.ref || icon('ski')); return s }
  if (w.kind in LIFT) return el('span', 'tile lift', icon(liftKind(w)[0]))
  const [cls, name] = PLACE[w.kind] ?? ['quiet', 'walk']
  return el('span', `tile ${cls}`, icon(name))
}

// ---------- search index ----------
const plainChar = c => c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/u, ' ')
const plain = s => [...s].map(plainChar).join('')
const spot = w => w.at ?? w.line[0]

const villages = data.places.filter(p => p.kind === 'village')
function liftSub(l) {
  const near = villages.map(v => [metres(v.at, l.line[0]), v.name]).sort((a, b) => a[0] - b[0])[0]
  return near && near[0] < 1500 ? `${liftKind(l)[1]} from ${near[1]}` : liftKind(l)[1]
}
function sub(w) {
  if (w.level) {
    const drop = Math.round(Math.abs(w.line[0][2] - w.line.at(-1)[2]))
    return `${cap(LEVEL[CLS[w.level]])} piste${drop >= 20 ? `, ${drop} m drop` : ''}`
  }
  return w.kind in LIFT ? liftSub(w) : PLACE[w.kind]?.[2] ?? ''
}

// A piste is mapped in several pieces: list it once, by the piece that starts highest.
const pistes = new Map()
for (const p of data.pistes) if (p.name || p.ref) {
  const k = `${p.name ?? p.ref}|${p.level}`, old = pistes.get(k)
  if (!old || p.line[0][2] > old.line[0][2]) pistes.set(k, p)
}
const items = [...villages, ...data.lifts.filter(l => l.name), ...pistes.values(), ...data.places.filter(p => p.kind !== 'village')]
  .filter(w => w.level || w.kind in LIFT || pointsFor(graph, w).length)
  .map(item => {
    const name = title(item), about = sub(item)
    return {
      item, name, about, id: `${name}|${item.level ?? item.kind}`, plainName: plain(name),
      key: plain(`${name} ${item.alt ?? ''} ${item.ref ?? ''} ${about}`),
      cat: item.level ? 'piste' : item.kind in LIFT ? 'lift' : item.kind === 'hut' || item.kind === 'food' ? 'hut' : 'place',
    }
  })

function bold(text, words) {
  const chars = [...text], p = chars.map(plainChar), flat = p.join(''), at = p.flatMap((s, i) => Array(s.length).fill(i)), on = new Set()
  for (const w of words) for (let i = flat.indexOf(w); i >= 0; i = flat.indexOf(w, i + 1)) for (let k = i; k < i + w.length; k++) on.add(at[k])
  const out = []
  for (let i = 0; i < chars.length;) {
    let j = i
    while (j < chars.length && on.has(j) === on.has(i)) j++
    const part = chars.slice(i, j).join('')
    out.push(on.has(i) ? el('b', '', part) : part)
    i = j
  }
  return out
}

// ---------- storage ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
const save = (k, v) => { try { localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)) } catch { /* private mode: nothing is remembered */ } }

// ---------- state ----------
let from = ME, to = null, route = null, me = null, gpsError = null, waiting = false, nav = null, flyNext = false, compass = null, shown = null
const position = createPosition()
// Until the map is ready, and if it can't start, every call to it does nothing.
let map = new Proxy({}, { get: () => () => {} }), hasMap = false

const state = () => history.state ?? { s: 'explore', d: 0 }
function go(s, extra = {}, replace = false) {
  const d = state().d + (replace ? 0 : 1)
  history[replace ? 'replaceState' : 'pushState']({ s, d, ...extra }, '')
  render()
}

function render() {
  const st = state()
  let { s } = st
  if ((s === 'nav' || s === 'steps') && !nav) s = to ? 'route' : 'explore'
  if (s === 'route' && !to) s = 'explore'
  if (s !== st.s) history.replaceState({ ...st, s }, '')
  const leaving = nav && s !== 'nav' && s !== 'steps'
  const was = shown
  shown = s
  for (const id of ['explore', 'search', 'route', 'nav', 'steps']) $(id).inert = id !== s
  if (s !== 'search') $('q').blur()
  // The map takes its new padding first: setting it later would cut short the camera moves below.
  padding()
  if (leaving) endNav()
  if (s === 'explore') {
    from = ME; to = route = null; waiting = false
    map.showRoute(null); map.showItem(null)
  }
  if (s === 'search' && was !== 'search') openSearch()
  if (s === 'route' && was !== 'route') {
    $('sheet').classList.remove('full')
    if (from.me && !me) position.start()
    plan()
  }
}

let padded = ''
function setPadding(p) {
  if (!hasMap || JSON.stringify(p) === padded) return
  padded = JSON.stringify(p)
  map.setPadding(p)
}

function padding() {
  const wide = innerWidth >= 760, left = wide ? 428 : 0
  const ends = document.querySelector('.ends').offsetHeight
  $('route').style.setProperty('--sheet-top', `${ends + 10}px`)
  if (shown === 'explore') setPadding({ top: 0, bottom: wide ? 0 : $('dock').offsetHeight, left })
  if (shown === 'route') {
    // The sheet's resting height, worked out rather than measured while it may still be moving.
    const peek = $('sheet').classList.contains('short') ? $('sheet').offsetHeight : Math.min(476, innerHeight * (innerHeight <= 700 ? .64 : .6))
    setPadding({ top: wide ? 0 : ends, bottom: wide ? 0 : peek, left })
  }
  if (shown === 'nav') {
    const card = $('next').offsetHeight
    // Below the Then tab that hangs from the card.
    $('nav').style.setProperty('--below', `${card + ($('then').hidden ? 0 : 46) + 8}px`)
    if (nav.done) setPadding({ top: 0, bottom: wide ? 0 : $('arrived').offsetHeight, left })
    else setPadding({ top: wide ? 0 : card, bottom: wide ? 0 : $('dash').offsetHeight, left })
  }
}

// ---------- search ----------
let kind = ''
function openSearch() {
  const st = state()
  kind = st.kind ?? ''
  $('q').value = ''
  $('q').placeholder = st.field === 'from' ? 'Start from' : 'Where to?'
  $('q').setAttribute('aria-label', $('q').placeholder)
  results()
  $('q').focus()
}

function results() {
  const words = plain($('q').value).split(/\s+/).filter(Boolean), field = state().field
  const near = me && metres(me.pos, villages[0].at) < 25000
  const far = i => near ? metres(me.pos, spot(i.item)) : 0
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-pressed', b.dataset.kind === kind)
  const row = i => {
    const alt = i.item.alt, byAlt = alt && words.length && words.some(w => !i.plainName.includes(w) && plain(alt).includes(w))
    const about = byAlt ? [`${i.about}, `, ...bold(alt, words)] : [i.about]
    const b = el('button', 'hit', badge(i.item), el('span', 't', el('span', 'n', ...bold(i.name, words)), el('span', 'sub', ...about)))
    if (near) b.append(el('span', 'd', dist(far(i))))
    b.onclick = () => choose(i)
    return b
  }
  const mine = () => {
    const b = el('button', 'hit', badge(ME), el('span', 't', el('span', 'n', ...bold(ME.name, words)), el('span', 'sub', 'Use GPS')))
    b.onclick = () => choose({ item: ME })
    return b
  }
  const inKind = items.filter(i => !kind || i.cat === kind)
  const out = []
  if (field === 'from' && words.every(w => plain('my location your location').includes(w))) out.push(mine())
  if (words.length) {
    const rank = i => i.plainName.startsWith(words[0]) ? 0 : i.plainName.includes(' ' + words[0]) ? 1 : i.plainName.includes(words[0]) ? 2 : 3
    const found = inKind.filter(i => words.every(w => i.key.includes(w)))
      .map(i => [rank(i), far(i), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 40)
    out.push(...found.map(f => row(f[2])))
  } else {
    const recent = load('skips-recent', []).map(id => inKind.find(i => i.id === id)).filter(Boolean)
    if (recent.length) out.push(el('h2', 'head', 'Recent'), ...recent.map(row))
    if (!kind) out.push(el('h2', 'head', 'Villages'), ...inKind.filter(i => i.item.kind === 'village').map(row))
    else {
      const all = [...inKind].sort((a, b) => near ? far(a) - far(b) : a.name.localeCompare(b.name))
      out.push(el('h2', 'head', { piste: 'All pistes', lift: 'All lifts', hut: 'All huts' }[kind]), ...all.map(row))
    }
  }
  if (!out.length) out.push(el('p', 'empty', 'Nothing by that name in Alta Badia.',
    el('span', 'sub', kind ? 'Try the All tab, or fewer letters.' : 'Try fewer letters, or a village such as Corvara.')))
  $('hits').replaceChildren(...out)
  $('hits').scrollTop = 0
}

function choose({ item, id }) {
  const st = state()
  if (id) save('skips-recent', [id, ...load('skips-recent', []).filter(x => x !== id)].slice(0, 4))
  if (st.field === 'from') from = item; else to = item
  if (st.under === 'route') history.back()
  else go('route', {}, true)
}
const search = (field, extra = {}) => go('search', { field, under: shown, ...extra })

// ---------- route ----------
function plan() {
  route = null; waiting = false
  $('from').textContent = title(from); $('to').textContent = title(to)
  $('from').setAttribute('aria-label', `From ${title(from)}. Change`)
  $('to').setAttribute('aria-label', `To ${to.kind in LIFT ? liftName(to) : title(to)}. Change`)
  if (to.kind in LIFT) $('to').textContent = liftName(to)
  if (from.kind in LIFT) $('from').textContent = liftName(from)
  let why = '', start = []
  if (from.me && !me) {
    waiting = true
    why = gpsError === 'denied' ? 'Location access is off, so choose where you are starting from.'
      : gpsError === 'unsupported' ? 'This browser can’t share your location.'
      : gpsError ? 'Your position can’t be found right now.' : 'Finding your position…'
  } else {
    start = pointsFor(graph, from.me ? { at: me.pos } : from)
    if (!start.length) {
      waiting = from.me
      why = from.me ? 'You’re not near the Alta Badia pistes.' : `No piste or lift is near ${title(from)}.`
    } else {
      route = findRoute(graph, start, pointsFor(graph, to), { avoidBlack: $('avoid').checked })
      if (!route) why = $('avoid').checked ? 'No way there without a black run.' : 'No connected way there in the map data.'
      else if (!route.steps.length) why = 'You’re already there.'
    }
  }
  const ok = !why
  // The switch stays reachable when it is the reason there is no route.
  const blocked = !ok && start.length > 0 && !route && $('avoid').checked
  $('plan').hidden = !ok && !blocked
  $('problem').hidden = ok
  $('pickstart').hidden = start.length > 0
  for (const n of document.querySelectorAll('#plan > :not(#avoidrow)')) n.hidden = !ok
  $('sheet').classList.toggle('short', !ok)
  $('grab').hidden = !ok
  set($('why'), why)
  if (ok) {
    const lifts = route.steps.filter(s => s.type === 'lift').length
    number($('mins'), duration(route.sec))
    $('arrive').textContent = `Arrive ${clock(route.sec)}`
    $('far').textContent = `${dist(route.metres)}, ${lifts} ${lifts === 1 ? 'lift' : 'lifts'}`
    $('chain').replaceChildren(...chain(route))
    $('chain').scrollLeft = 0
    $('climb').replaceChildren(profile(route, 104))
    $('legs').replaceChildren(...legs(route))
    $('legs').scrollTop = 0
  }
  // The map fits inside whatever the panels leave, so it has to know their size first.
  padding()
  map.showRoute(ok ? route : null)
  if (!ok) map.showItem(to)
}

function legs(r, at = -1) {
  return r.steps.map((s, i) => {
    const cls = s.type === 'piste' ? CLS[s.level] : s.type, name = el('span', 'n'), small = el('span', 'sub')
    if (s.type === 'walk') {
      const n = r.steps[i + 1]
      name.textContent = `Walk to ${!n ? title(to) : n.type === 'lift' ? 'the lift' : pisteName(n)}`
    } else if (s.type === 'lift') {
      name.textContent = s.name ?? liftKind(s)[1]
      small.textContent = `${liftKind(s)[1]}${s.down ? ' down' : ''}, about ${mins(s.sec)} min`
    } else {
      name.textContent = pisteName(s)
      small.textContent = `${cap(LEVEL[cls])} piste`
    }
    const mark = s.type === 'walk' ? el('span', 'tile quiet', icon('walk')) : badge(s)
    return el('li', `leg ${cls}${at >= s.to ? ' done' : ''}`, mark, el('span', '', name, small), el('span', 'd', dist(s.to - s.from)))
  })
}

// The signs to follow, in order.
function chain(r) {
  return r.steps.map(s => {
    const mark = s.type === 'walk' ? el('span', 'tile quiet', icon('walk')) : badge(s)
    mark.setAttribute('aria-hidden', 'true')
    return el('li', '', mark, el('span', 'sr', s.type === 'walk' ? 'Walk' : s.type === 'lift' ? liftName(s) : `${pisteName(s)}, ${LEVEL[CLS[s.level]]}`))
  })
}

function pointAt(L, m) {
  const i = Math.max(1, L.findIndex(p => p[3] >= m)), a = L[i - 1], b = L[i] ?? a, k = Math.min(1, Math.max(0, (m - a[3]) / (b[3] - a[3] || 1)))
  return [...[0, 1, 2].map(j => a[j] + (b[j] - a[j]) * k), a[3] + (b[3] - a[3]) * k]
}

// Panels are as wide as the screen, up to the desktop column, so the chart's text keeps its real size.
const chartWidth = () => (innerWidth >= 760 ? 400 : innerWidth) - 32
const metresHigh = e => `${Math.round(e).toLocaleString('en-GB')} m`

// Climbs and descents of the whole route, coloured by leg (ported from design/wayfinder/maps.py). No names go in here.
function profile(r, h, { at, marks = true } = {}) {
  const L = r.line, w = chartWidth(), highest = L.reduce((a, b) => b[2] > a[2] ? b : a), top = highest[2], low = Math.min(...L.map(p => p[2]))
  const t0 = marks ? 22 : 9, X = m => 3 + m / (r.metres || 1) * (w - 6), Y = e => t0 + (top - e) / (top - low || 1) * (h - t0 - (marks ? 22 : 5))
  const line = (a, b) => 'M' + L.filter(p => p[3] >= a - 1 && p[3] <= b + 1).map(p => `${X(p[3]).toFixed(1)} ${Y(p[2]).toFixed(1)}`).join('L')
  const J = 'fill="none" stroke-linejoin="round" stroke-linecap="round"'
  let o = ''
  for (const s of r.steps) {
    const d = line(s.from, s.to)
    const cls = s.type === 'piste' ? CLS[s.level] : s.type === 'lift' ? 'cable' : 'walk'
    const dash = s.type === 'walk' ? ' stroke-dasharray=".1 7"' : s.type === 'lift' ? ' stroke-dasharray="7 7"' : ''
    if (cls === 'advanced') o += `<path ${J} class="rim" stroke-width="8" d="${d}"/>`
    o += `<path ${J} class="${cls}" stroke-width="5"${dash} d="${d}"/>`
  }
  if (marks) {
    const label = (p, dy, anchor) => `<text x="${Math.min(w, Math.max(0, X(p[3]))).toFixed(0)}" y="${(Y(p[2]) + dy).toFixed(0)}" text-anchor="${anchor}">${metresHigh(p[2])}</text>`
    o += label(L[0], 21, 'start') + label(highest, -10, X(highest[3]) > w - 40 ? 'end' : X(highest[3]) < 40 ? 'start' : 'middle')
    if (r.metres - highest[3] > 200) o += label(L.at(-1), 21, 'end')
  }
  if (at !== undefined) o += `<path ${J} class="veil" stroke-width="8"/><path ${J} class="past" stroke-width="4"/><circle r="7.5" class="you" stroke-width="3"/>`
  const t = document.createElement('template')
  t.innerHTML = `<svg class="profile" role="img" aria-label="Climbs and descents along the way" viewBox="0 0 ${w} ${h}">${o}</svg>`
  const node = t.content.firstChild
  node.move = m => {
    for (const p of node.querySelectorAll('.veil, .past')) p.setAttribute('d', line(0, m))
    const p = pointAt(L, m), dot = node.querySelector('.you')
    dot.setAttribute('cx', X(m).toFixed(1)); dot.setAttribute('cy', Y(p[2]).toFixed(1))
  }
  if (at !== undefined) node.move(at)
  return node
}

// ---------- the sheet: tap or drag between peek and full ----------
function expand(full) {
  $('sheet').classList.toggle('full', full)
  $('grab').setAttribute('aria-expanded', full)
  $('grab').setAttribute('aria-label', full ? 'Show less' : 'Show more')
}
let drag = null, dragged = false
for (const handle of [$('grab'), document.querySelector('.sum')]) {
  handle.onpointerdown = e => {
    drag = { y: e.clientY, h: $('sheet').offsetHeight, moved: 0 }; dragged = false
    handle.setPointerCapture(e.pointerId)
  }
  handle.onpointermove = e => {
    if (!drag || innerWidth >= 760) return
    drag.moved = e.clientY - drag.y
    if (Math.abs(drag.moved) < 6) return
    dragged = true
    $('sheet').classList.add('drag')
    $('sheet').style.height = `${Math.min(innerHeight - 100, Math.max(200, drag.h - drag.moved))}px`
  }
  handle.onpointerup = handle.onpointercancel = () => {
    if (!drag) return
    $('sheet').classList.remove('drag'); $('sheet').style.height = ''
    if (dragged && Math.abs(drag.moved) > 30) expand(drag.moved < 0)
    drag = null
  }
}
$('grab').onclick = () => { if (!dragged) expand(!$('sheet').classList.contains('full')); dragged = false }

// ---------- position ----------
position.onFix(fix => {
  me = fix; gpsError = null
  $('mine').classList.add('on')
  if (nav) { if (!nav.preview) { nav.problem = ''; feed(fix) } return }
  map.setMe({ pos: fix.pos, heading: compass ?? fix.course, accuracy: fix.accuracy })
  const near = () => pointsFor(graph, { at: fix.pos }).length > 0
  if (flyNext) {
    flyNext = false
    if (near()) { map.flyToMe(); note('') } else note('You’re not near the Alta Badia pistes.')
  }
  // Once a fix has been judged outside the area, wait for one inside it rather than replanning every second.
  if (shown === 'route' && waiting && ($('why').textContent === 'Finding your position…' || near())) plan()
})
position.onHeading(h => {
  compass = h
  if (nav) { if (nav.fix) steer() }
  else if (me) map.setMe({ pos: me.pos, heading: h, accuracy: me.accuracy })
})
position.onError(error => {
  gpsError = error
  if (error === 'denied') { me = null; $('mine').classList.remove('on'); map.setMe(null) }
  if (nav) {
    if (!nav.preview) { nav.problem = error === 'denied' ? 'Location access is off.' : 'No GPS signal.'; alerts() }
    return
  }
  if (flyNext) { flyNext = false; note(error === 'denied' ? 'Location access is off for this page.' : 'Your position can’t be found right now.') }
  if (shown === 'route' && waiting && !me) plan()
})

let noteTimer
function note(text) {
  clearTimeout(noteTimer)
  set($('note'), text)
  if (text) noteTimer = setTimeout(() => set($('note'), ''), 6000)
}

// ---------- navigation ----------
async function awake() {
  try { if (nav && !nav.done && !document.hidden) nav.lock = await navigator.wakeLock?.request('screen') } catch { /* the phone may refuse, for example on low battery */ }
}

function start() {
  const preview = !from.me
  if (!preview && me) { plan(); if (!route?.steps.length) return }
  compass = null
  position.startCompass()
  nav = { preview, problem: '', rerouted: 0, heading: null, fix: null, panned: false, done: false, key: '', on: null, upto: 0, trail: { metres: 0, line: [], steps: [] } }
  nav.trip = createTrip({ graph, route, to, avoidBlack: $('avoid').checked })
  awake()
  go('nav')
  $('arrived').hidden = true
  for (const id of ['next', 'dash', 'speed', 'follow']) $(id).hidden = false
  $('run').hidden = !preview
  map.setMe(null)
  map.showRoute(route, { fit: false })
  map.startNav()
  following(true)
  redraw()
  if (preview) { nav.player = playRoute(route, feed); paused() }
  else position.start()
  feed(preview || !me ? { pos: route.line[0].slice(0, 2), accuracy: 5, speed: 0, course: null } : me)
  padding()
}

function redraw() {
  nav.graphic = profile(nav.trip.route, 46, { at: 0, marks: false })
  $('progress').replaceChildren(nav.graphic)
}

function steer() {
  const h = chooseHeading({ course: nav.fix.course, speed: nav.fix.speed, compass, routeBearing: nav.t.bearing, previous: nav.heading })
  nav.heading = h
  map.nav({ pos: nav.t.pos, heading: h.heading, at: nav.t.at, speed: nav.fix.speed })
}

function feed(fix) {
  if (!nav || nav.done) return
  const t = nav.trip.update(fix)
  nav.fix = fix; nav.t = t
  if (t.rerouted) {
    route = nav.trip.route
    nav.rerouted = Date.now() + 6000
    map.showRoute(route, { fit: false })
    redraw()
    nav.key = ''
  }
  if (t.state === 'on' || t.state === 'arrived') remember(t.at)
  steer()
  set($('kmh'), String(Math.round((fix.speed || 0) * 3.6)))
  alerts()
  if (t.state === 'arrived') return arrive()
  card(t)
  nav.graphic.move(t.at)
  set($('left'), duration(t.left.sec).join(' '))
  set($('rest'), `${dist(t.left.metres)}, arrive ${clock(t.left.sec)}`)
}

function card(t) {
  const { step, next } = t, steps = nav.trip.route.steps
  if (!step) return
  const riding = step.type === 'lift'
  const change = riding ? step : next
  const after = riding ? next : steps[steps.indexOf(step) + 2]
  const distance = next || riding ? t.stepLeft : t.left.metres
  const parts = dist(distance).split(' ')
  number($('togo'), parts)
  const boarding = riding && t.at - step.from < 40
  const key = `${steps.indexOf(step)}${boarding}`
  if (nav.key === key) return
  nav.key = key
  const tile = w => w.type === 'walk' ? el('span', 'tile quiet', icon('walk')) : badge(w)
  const words = w => w.type === 'walk' ? 'Walk' : w.type === 'lift' ? liftName(w) : pisteName(w)
  const shownStep = change ?? step
  const cls = shownStep.type === 'piste' ? CLS[shownStep.level] : shownStep.type
  $('next').className = `next ${cls}`
  if (riding) {
    $('badge').replaceChildren(badge(step))
    set($('what'), `${boarding ? 'Take' : 'Stay on'} ${liftName(step)}`)
  } else if (next) {
    $('badge').replaceChildren(tile(next))
    set($('what'), next.type === 'walk' ? cap(walkTo(after)) : words(next))
  } else {
    $('badge').replaceChildren(el('span', 'tile', icon('pin')))
    set($('what'), to.kind in LIFT ? liftName(to) : title(to))
  }
  const following = after && (after.type === 'walk' ? walkTo(steps[steps.indexOf(after) + 1]) : words(after))
  $('then').hidden = !after
  if (after) $('then').replaceChildren('Then', tile(after), el('span', '', following))
  if (!$('steps').inert) $('navlegs').replaceChildren(...legs(nav.trip.route, t.at))
  padding()
}
const walkTo = n => `walk to ${!n ? title(to) : n.type === 'lift' ? liftName(n) : pisteName(n)}`

function alerts() {
  const s = nav.t?.state
  const text = !nav.preview && nav.problem ? nav.problem
    : s === 'weak' ? 'Weak GPS signal. Your position may be off.'
    : s === 'lost' ? 'No way to your destination from here.'
    : s === 'far' ? 'You’re too far from the pistes for directions.'
    : Date.now() < nav.rerouted ? 'New route from where you are.' : ''
  set($('problemtext'), text)
  if ($('alert').hidden === !!text) { $('alert').hidden = !text; padding() }
}

// What was actually skied, built up as it happens, so a new route never changes what is already behind.
function remember(at) {
  const r = nav.trip.route, { trail } = nav
  if (nav.on !== r) { nav.on = r; nav.upto = 0 }
  if (at <= nav.upto) return
  const points = [pointAt(r.line, nav.upto), ...r.line.filter(p => p[3] > nav.upto && p[3] < at), pointAt(r.line, at)]
  nav.upto = at
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], s = r.steps.find(s => (a[3] + b[3]) / 2 < s.to) ?? r.steps.at(-1)
    if (!s) return
    if (!trail.line.length) trail.line.push([a[0], a[1], a[2], 0])
    const from = trail.metres
    trail.metres += b[3] - a[3]
    trail.line.push([b[0], b[1], b[2], trail.metres])
    let last = trail.steps.at(-1)
    if (!last || last.type !== s.type || last.id !== s.id || last.level !== s.level) trail.steps.push(last = { type: s.type, id: s.id, level: s.level, from, down: 0 })
    last.to = trail.metres
    if (s.type === 'piste') last.down += Math.max(0, a[2] - b[2])
  }
}

function arrive() {
  nav.done = true
  nav.player?.stop()
  nav.lock?.release().catch(() => {})
  for (const id of ['next', 'dash', 'speed', 'run', 'follow', 'recentre']) $(id).hidden = true
  const { trail } = nav, lifts = trail.steps.filter(s => s.type === 'lift').length
  $('where-now').textContent = `${to.kind in LIFT ? liftName(to) : title(to)}, ${clock(0)}`
  $('done-profile').replaceChildren(...trail.line.length > 1 ? [profile(trail, 112)] : [])
  $('down').textContent = metresHigh(trail.steps.reduce((m, s) => m + s.down, 0))
  $('travelled').textContent = dist(trail.metres)
  $('rode').textContent = lifts
  $('rodeword').textContent = lifts === 1 ? 'lift' : 'lifts'
  $('arrived').hidden = false
  if (state().s === 'steps') history.back()
  padding()
  $('wherenext').focus()
}

function endNav() {
  nav.player?.stop()
  nav.lock?.release().catch(() => {})
  nav = null
  map.stopNav()
  // Stops the compass; the position watch starts again if it was in use.
  position.stop(); compass = null
  if (me) position.start()
  map.setMe(me && { pos: me.pos, heading: me.course, accuracy: me.accuracy })
}

function following(on) {
  nav.panned = !on
  $('recentre').hidden = on
}

function paused() {
  const p = nav.player.paused
  $('pause').replaceChildren(icon(p ? 'play' : 'pause'), p ? 'Play' : 'Pause')
  $('hint').hidden = !p
}

// ---------- theme ----------
const root = document.documentElement, scheme = matchMedia('(prefers-color-scheme: dark)')
function theme(dark) {
  root.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name=theme-color]').content = dark ? '#16223A' : '#FFFFFF'
  $('theme').replaceChildren(icon(dark ? 'sun' : 'moon'))
  $('theme').setAttribute('aria-label', dark ? 'Light mode' : 'Dark mode')
  map.setTheme(dark)
}
const chosen = () => { try { return localStorage.getItem('skips-theme') } catch { return null } }
scheme.addEventListener('change', e => { if (!chosen()) theme(e.matches) })
$('theme').onclick = () => {
  const dark = root.dataset.theme !== 'dark'
  save('skips-theme', dark ? 'dark' : 'light')
  theme(dark)
}
theme(root.dataset.theme === 'dark')

// ---------- controls ----------
$('where').onclick = () => search('to')
for (const b of document.querySelectorAll('.kinds button')) b.onclick = () => search('to', { kind: b.dataset.kind })
for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => { kind = b.dataset.kind; history.replaceState({ ...state(), kind }, ''); results() }
$('q').oninput = results
$('q').onkeydown = e => { if (e.key === 'Enter') $('hits').querySelector('button')?.click(); if (e.key === 'Escape') history.back() }
$('wipe').onclick = () => { $('q').value = ''; results(); $('q').focus() }
for (const b of [$('searchback'), document.querySelector('.ends .back'), $('closesteps'), $('end')]) b.onclick = () => history.back()
$('from').onclick = () => search('from')
$('to').onclick = () => search('to')
$('pickstart').onclick = () => search('from')
$('avoid').onchange = plan
$('start').onclick = start
$('mine').onclick = () => {
  position.startCompass() // iPhones only allow this inside a tap
  if (me && pointsFor(graph, { at: me.pos }).length) return map.flyToMe()
  flyNext = true
  note('Finding your position…')
  position.start()
}
$('tilt').onclick = () => { const on = map.toggle3D(); if (hasMap) { $('tilt').setAttribute('aria-pressed', !!on); $('tilt').classList.toggle('on', !!on) } }
$('again').onclick = $('recentre').onclick = () => { following(true); map.follow(true) }
$('pause').onclick = () => { nav.player.paused ? nav.player.resume() : nav.player.pause(); paused() }
$('allsteps').onclick = () => { $('navlegs').replaceChildren(...legs(nav.trip.route, nav.t.at)); go('steps') }
$('done').onclick = () => history.go(-state().d)
$('wherenext').onclick = () => {
  // Focus now: iPhones only open the keyboard from inside a tap.
  $('search').inert = false
  $('q').focus()
  pending = () => { from = ME; to = route = null; map.showRoute(null); go('search', { field: 'to', under: 'explore' }) }
  history.go(-state().d)
}
document.addEventListener('visibilitychange', () => { if (nav) awake() })
let pending = null
addEventListener('popstate', () => { const next = pending; pending = null; (next ?? render)() })
addEventListener('resize', padding)
// Buttons over the map sit above the bottom panel, whatever its height.
for (const id of ['dock', 'dash']) new ResizeObserver(() => { if ($(id).offsetHeight) document.body.style.setProperty(`--${id}`, `${$(id).offsetHeight}px`) }).observe($(id))

history.replaceState({ s: 'explore', d: 0 }, '')
render()

if ('serviceWorker' in navigator && (!['localhost', '127.0.0.1'].includes(location.hostname) || new URLSearchParams(location.search).has('sw')))
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('Offline use is unavailable:', e))

try {
  const { createMap } = await import('./map.js')
  map = await createMap($('map'), data, { dark: root.dataset.theme === 'dark' })
  hasMap = true
  map.setTheme(root.dataset.theme === 'dark')
  map.onPick(item => {
    if (nav || (shown !== 'explore' && shown !== 'route')) return
    to = item
    if (shown === 'explore') { from = ME; go('route') } else { if (from.me && !me) position.start(); plan() }
  })
  map.onPan(() => { if (nav && !nav.panned) following(false) })
  // Whatever was chosen while the map was loading.
  padding()
  if (nav) { map.showRoute(route, { fit: false }); map.startNav(); if (nav.t) steer() }
  else {
    if (me) map.setMe({ pos: me.pos, heading: me.course, accuracy: me.accuracy })
    if (shown === 'route') plan()
    else map.home()
  }
} catch (e) {
  console.warn('No map:', e)
  note('')
  $('note').textContent = 'The map can’t be shown on this device. Search and steps still work.'
  $('tilt').disabled = true
}
