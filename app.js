// Screens and the wiring between route, map, position and trip.
import { buildGraph, findRoute, firstClosed, isUnknown, metres, pointsFor } from './route.js'
import { chooseHeading, createPosition, playRoute } from './position.js'
import { createTrip } from './trip.js'
import { createStatus, unknownNote } from './status.js'

const $ = id => document.getElementById(id)
const CLS = { novice: 'easy', easy: 'easy', intermediate: 'intermediate', advanced: 'advanced', expert: 'advanced' }
const LEVEL = { easy: 'blue', intermediate: 'red', advanced: 'black' }
const LIFT = { gondola: ['gondola', 'Gondola'], cable_car: ['gondola', 'Cable car'], chair_lift: ['chair', 'Chairlift'], platter: ['drag', 'Drag lift'], drag_lift: ['drag', 'Drag lift'], magic_carpet: ['drag', 'Moving carpet'] }
const PLACE = { village: ['quiet', 'town', 'Village'], hamlet: ['quiet', 'town', 'Hamlet'], pass: ['quiet', 'peak', 'Mountain pass'], hut: ['hut', 'hut', 'Mountain hut'], food: ['hut', 'hut', 'Food and drink'] }
const ME = { name: 'My location', me: true }

const data = await (await fetch('data.json')).json()
// The graph and the search list take a while on a phone: built after the first paint, or at first need.
let built
const graph = () => built ??= buildGraph(data)
const status = createStatus(data)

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

// ---------- valleys ----------
const SHORT = { 1: 'Cortina d’Ampezzo', 7: '3 Peaks', 9: 'San Martino, Passo Rolle' }
const valleys = new Map(data.valleys.map(v => [v.id, v]))
const valleyName = v => SHORT[v.id] ?? v.name.replace(' / ', ', ')

function cellOf([lat, lon]) {
  const n = 2 ** 12, y = Math.asinh(Math.tan(lat * Math.PI / 180))
  return `${Math.floor((lon + 180) / 360 * n)}-${Math.floor((1 - y / Math.PI) / 2 * n)}`
}
function valleyAt(pos) {
  const cell = cellOf(pos)
  return data.valleys.filter(v => v.cells.includes(cell)).sort((a, b) => metres(pos, a.at) - metres(pos, b.at))[0]
}

// Linked on skis: lifts of both lie in one loop of the graph, so there is a way there and back.
let areas
function linked(a, b) {
  areas ??= loops()
  return a === b || [...areas.get(a)].some(c => areas.get(b).has(c))
}
function loops() {
  const { edges, ways } = graph(), n = edges.length
  const index = new Int32Array(n), low = new Int32Array(n), comp = new Int32Array(n), next = new Int32Array(n), stack = [], path = []
  let k = 0, c = 0
  for (let s = 0; s < n; s++) {
    if (!index[s]) path.push(s)
    // Strongly connected components (Tarjan), without recursion.
    while (path.length) {
      const v = path.at(-1)
      if (!index[v]) { index[v] = low[v] = ++k; stack.push(v) }
      if (next[v] < edges[v].length) {
        const w = edges[v][next[v]++].to
        if (!index[w]) path.push(w)
        else if (!comp[w]) low[v] = Math.min(low[v], index[w])
      } else {
        path.pop()
        const u = path.at(-1)
        if (u !== undefined) low[u] = Math.min(low[u], low[v])
        if (low[v] === index[v]) { c++; let w; do comp[w = stack.pop()] = c; while (w !== v) }
      }
    }
  }
  const out = new Map(data.valleys.map(v => [v.id, new Set()]))
  for (const w of ways) if (w.type === 'lift') out.get(w.v)?.add(comp[w.nodes[0]])
  return out
}

// ---------- what is open ----------
function day(t) {
  const d = new Date(t), today = new Date(), yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  return d.toDateString() === today.toDateString() ? 'today'
    : d.toDateString() === yesterday.toDateString() ? 'yesterday'
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
}
const time = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const asOf = () => `${day(status.value.checked)}, ${time(status.value.checked)}`
const isShut = w => Boolean(status.value?.closed.has(w.id))
const shut = (mark, w) => { if (isShut(w)) mark.classList.add('shut'); return mark }

const closedOn = (steps, closed) => {
  const id = firstClosed(steps, closed)
  return id !== undefined && graph().ways.find(w => w.id === id)
}

// A piste is mapped in several pieces; it is closed when all of them are.
const pisteKey = p => `${p.v}|${p.name ?? p.ref}|${p.level}`
const allShut = ids => ids.length > 0 && ids.every(id => status.value?.closed.has(id))
const piecesOf = w => w.level && (w.name || w.ref) ? data.pistes.filter(p => pisteKey(p) === pisteKey(w)).map(p => p.id) : w.id ? [w.id] : []

// ---------- search index ----------
const plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ' ')
const spot = w => w.at ?? w.line[0]

function sub(w) {
  const what = w.level ? `${cap(LEVEL[CLS[w.level]])} piste` : w.kind in LIFT ? liftKind(w)[1] : PLACE[w.kind]?.[2] ?? ''
  const v = valleys.get(w.v)
  return v ? `${what}, ${valleyName(v)}` : what
}

let index
function items() {
  if (index) return index
  // A piste is mapped in several pieces: list it once, by the piece that starts highest.
  const pistes = new Map()
  for (const p of data.pistes) if (p.name || p.ref) {
    const k = pisteKey(p), old = pistes.get(k)
    if (!old) pistes.set(k, { top: p, ids: [p.id] })
    else { old.ids.push(p.id); if (p.line[0][2] > old.top.line[0][2]) old.top = p }
  }
  const all = [
    ...data.places.filter(p => pointsFor(graph(), p).length).map(item => ({ item, ids: [] })),
    ...data.lifts.filter(l => l.name).map(item => ({ item, ids: [item.id] })),
    ...[...pistes.values()].map(p => ({ item: p.top, ids: p.ids })),
  ]
  return index = all.map(({ item, ids }) => {
    const name = title(item), about = sub(item)
    return {
      item, ids, name, about, id: `${name}|${item.level ?? item.kind}|${item.v}`, plainName: plain(name),
      key: plain(`${name} ${item.alt ?? ''} ${item.ref ?? ''} ${about}`),
      cat: item.level ? 'piste' : item.kind in LIFT ? 'lift' : item.kind === 'hut' || item.kind === 'food' ? 'hut' : 'place',
    }
  })
}

function bold(text, words) {
  const chars = [...text], p = chars.map(plain), flat = p.join(''), at = p.flatMap((s, i) => Array(s.length).fill(i)), on = new Set()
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
let valley = valleys.get(load('skips-valley', '3')) ?? valleys.get('3') ?? data.valleys[0], anyway = false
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
  for (const id of ['explore', 'valleys', 'search', 'route', 'nav', 'steps']) $(id).inert = id !== s
  if (s !== 'valleys') $('remove').close()
  if (s !== 'search') $('q').blur()
  // The map takes its new padding first: setting it later would cut short the camera moves below.
  padding()
  if (leaving) endNav()
  if (s === 'explore') {
    from = ME; to = route = null; waiting = false; anyway = false
    map.showRoute(null); map.showItem(null)
    if (was === 'valleys') $('valley').focus()
  }
  if (s === 'valleys' && was !== 'valleys') { $('fail').textContent = ''; board(); $('valleysback').focus() }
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
    const peek = !$('stuck').hidden ? $('stuck').offsetHeight : $('sheet').classList.contains('short') ? $('sheet').offsetHeight
      : Math.min($('sheet').classList.contains('tall') ? 500 : 476, innerHeight * (innerHeight <= 700 ? .64 : .6))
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
  const near = me && data.valleys.some(v => metres(me.pos, v.at) < 25000), origin = near ? me.pos : valley.at
  const far = i => metres(origin, spot(i.item))
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-pressed', b.dataset.kind === kind)
  const row = i => {
    const alt = i.item.alt, byAlt = alt && words.length && words.some(w => !i.plainName.includes(w) && plain(alt).includes(w))
    const about = byAlt ? [`${i.about}, `, ...bold(alt, words)] : [i.about]
    const off = allShut(i.ids), mark = badge(i.item)
    if (off) mark.classList.add('shut')
    const b = el('button', off ? 'hit shut' : 'hit', mark, el('span', 't', el('span', 'n', ...bold(i.name, words)), el('span', 'sub', ...about)))
    if (off || near) b.append(el('span', 'd', off ? 'Closed' : dist(far(i))))
    b.onclick = () => choose(i)
    return b
  }
  const mine = () => {
    const b = el('button', 'hit', badge(ME), el('span', 't', el('span', 'n', ...bold(ME.name, words)), el('span', 'sub', 'Use GPS')))
    b.onclick = () => choose({ item: ME })
    return b
  }
  const inKind = items().filter(i => !kind || i.cat === kind)
  const out = []
  if (field === 'from' && words.every(w => plain('my location your location').includes(w))) out.push(mine())
  if (words.length) {
    const rank = i => i.plainName.startsWith(words[0]) ? 0 : i.plainName.includes(' ' + words[0]) ? 1 : i.plainName.includes(words[0]) ? 2 : 3
    const found = inKind.filter(i => words.every(w => i.key.includes(w)))
      .map(i => [i.item.v === valley.id ? 0 : 1, rank(i), far(i), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).slice(0, 40)
    out.push(...found.map(f => row(f[3])))
  } else {
    const recent = load('skips-recent', []).map(id => inKind.find(i => i.id === id)).filter(Boolean)
    if (recent.length) out.push(el('h2', 'head', 'Recent'), ...recent.map(row))
    const here = inKind.filter(i => i.item.v === valley.id)
    if (!kind) {
      let villages = here.filter(i => i.item.kind === 'village')
      if (villages.length < 3) villages = here.filter(i => i.item.kind === 'village' || i.item.kind === 'hamlet')
      out.push(el('h2', 'head', `Villages in ${valleyName(valley)}`), ...villages.sort((a, b) => far(a) - far(b)).map(row))
    } else {
      here.sort((a, b) => near ? far(a) - far(b) : a.name.localeCompare(b.name))
      out.push(el('h2', 'head', `${{ piste: 'Pistes', lift: 'Lifts', hut: 'Huts' }[kind]} in ${valleyName(valley)}`), ...here.map(row))
    }
  }
  if (!out.length) out.push(el('p', 'empty', 'Nothing by that name.',
    el('span', 'sub', kind ? 'Try the All tab, or fewer letters.' : 'Try fewer letters, or a village such as Corvara.')))
  $('hits').replaceChildren(...out)
  $('hits').scrollTop = 0
}

function choose({ item, id }) {
  const st = state()
  if (id) save('skips-recent', [id, ...load('skips-recent', []).filter(x => x !== id)].slice(0, 4))
  if (st.field === 'from') from = item; else to = item
  anyway = false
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
  let why = '', start = [], stuck = null
  // A status too old to count is, for routes, no status.
  const known = status.value && !status.value.old ? status.value : null, avoidBlack = $('avoid').checked
  const closed = known && $('avoidclosed').checked && !anyway ? known.closed : undefined
  $('closedrow').hidden = $('seen').hidden = !known
  $('sheet').classList.toggle('tall', Boolean(known))
  if (from.me && !me) {
    waiting = true
    why = gpsError === 'denied' ? 'Location access is off, so choose where you are starting from.'
      : gpsError === 'unsupported' ? 'This browser can’t share your location.'
      : gpsError ? 'Your position can’t be found right now.' : 'Finding your position…'
  } else {
    start = pointsFor(graph(), from.me ? { at: me.pos } : from)
    if (!start.length) {
      waiting = from.me
      why = from.me ? 'You’re not near the pistes.' : `No piste or lift is near ${title(from)}.`
    } else {
      const goal = pointsFor(graph(), to), find = (black, shut) => findRoute(graph(), start, goal, { avoidBlack: black, closed: shut })
      route = find(avoidBlack, closed)
      if (!route) {
        let other
        const a = from.me ? valleyAt(me.pos) : valleys.get(from.v), b = valleys.get(to.v)
        if (avoidBlack && find(false, closed)) why = 'No way there without a black run.'
        else if (closed && (other = find(avoidBlack))) {
          const way = closedOn(other.steps, closed)
          if (way) stuck = { route: other, way }
          else why = `No open way there as of ${asOf()}.`
        }
        else if (a && b && !linked(a.id, b.id)) why = `You can’t ski from ${valleyName(a)} to ${valleyName(b)}. Take the road or a ski bus.`
        else why = avoidBlack && find(false) ? 'No way there without a black run.' : 'No connected way there in the map data.'
      } else if (!route.steps.length) why = 'You’re already there.'
    }
  }
  $('stuck').hidden = !stuck
  $('sheet').hidden = Boolean(stuck)
  if (stuck) {
    const way = stuck.way, lift = way.type === 'lift', mark = badge(way)
    mark.classList.add('shut'); mark.setAttribute('aria-hidden', 'true')
    $('shutmark').replaceChildren(mark)
    set($('shutname'), `${lift ? way.name ?? liftKind(way)[1] : pisteName(way)} is closed`)
    set($('shutwhy'), `There is no open way to ${title(to)} without this ${lift ? liftKind(way)[1].toLowerCase() : 'piste'}. Closed as of ${asOf()}.`)
    padding()
    map.showRoute(stuck.route)
    return
  }
  const ok = !why
  // The switch stays reachable when it is the reason there is no route.
  const blocked = !ok && start.length > 0 && !route && ($('avoid').checked || Boolean(closed?.size))
  $('plan').hidden = !ok && !blocked
  $('problem').hidden = ok
  $('pickstart').hidden = start.length > 0
  for (const n of document.querySelectorAll('#plan > :not(.opts)')) n.hidden = !ok
  $('seen').hidden = !ok || !known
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
    if (known) {
      const gone = allShut(piecesOf(to)) ? `${to.kind in LIFT ? liftName(to) : title(to)} is closed. ` : '', missing = unknownNote(route.steps, status.value.unknown, { piece, liftLabel, dest: destStep() })
      $('seen').replaceChildren(gone, ...missing ? [el('b', '', missing)] : [], `Open and closed as of ${asOf()}`)
    }
  }
  // The map fits inside whatever the panels leave, so it has to know their size first.
  padding()
  map.showRoute(ok ? route : null)
  if (!ok) map.showItem(to)
}

const unknownStep = s => isUnknown(s, status.value?.unknown)

let byId
const piece = id => (byId ??= new Map(data.pistes.map(p => [p.id, p]))).get(id)
const liftLabel = s => s.name ? liftName(s) : `a ${liftKind(s)[1].toLowerCase()}`
const length = ({ line }) => line.reduce((m, p, i) => i ? m + metres(line[i - 1], p) : 0, 0)
// The destination itself as a step, with all its length, if it is a lift or piste.
const destStep = () => to.kind in LIFT ? { type: 'lift', id: to.id, kind: to.kind, name: to.name }
  : to.level ? { type: 'piste', name: to.name, ref: to.ref, on: new Map(piecesOf(to).map(id => [id, length(piece(id))])) } : null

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
    if (unknownStep(s)) small.textContent += ', status unknown'
    const mark = s.type === 'walk' ? el('span', 'tile quiet', icon('walk')) : shut(badge(s), s)
    return el('li', `leg ${cls}${at >= s.to ? ' done' : ''}`, mark, el('span', '', name, small), el('span', 'd', dist(s.to - s.from)))
  })
}

// The signs to follow, in order.
function chain(r) {
  return r.steps.map(s => {
    const mark = s.type === 'walk' ? el('span', 'tile quiet', icon('walk')) : shut(badge(s), s)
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
  if (!load('skips-picked', false)) { const v = valleyAt(fix.pos); if (v && v !== valley) setValley(v) }
  if (nav) { if (!nav.preview) { nav.problem = ''; feed(fix) } return }
  map.setMe({ pos: fix.pos, heading: compass ?? fix.course, accuracy: fix.accuracy })
  const near = () => pointsFor(graph(), { at: fix.pos }).length > 0
  if (flyNext) {
    flyNext = false
    if (near()) { map.flyToMe(); note('') } else note('You’re not near the pistes.')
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
  nav = { preview, problem: '', said: null, heading: null, fix: null, panned: false, done: false, key: '', on: null, upto: 0, trail: { metres: 0, line: [], steps: [] } }
  // The trip keeps this set and reads it at every reroute, so later status goes into it in place.
  const all = status.value?.closed ?? new Set()
  nav.seen = new Set(all)
  nav.closed = new Set(anyway || !$('avoidclosed').checked ? [] : all)
  nav.trip = createTrip({ graph: graph(), route, to, avoidBlack: $('avoid').checked, closed: nav.closed })
  offline.then(o => o.saveCells([...new Set(route.line.map(cellOf))])).catch(e => console.warn('Route not saved:', e))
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
    say('New route from where you are.')
    newRoute(nav.trip.route)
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

const say = text => { nav.said = { text, until: Date.now() + 8000 } }
function newRoute(next) {
  route = next
  map.showRoute(route, { fit: false })
  redraw()
  nav.key = ''
}

// New status while under way: tell the skier if something ahead has closed, and go round it.
function statusOnTheWay() {
  const now = status.value.closed, fresh = new Set([...now].filter(id => !nav.seen.has(id)))
  for (const id of nav.seen) if (!now.has(id)) { nav.seen.delete(id); nav.closed.delete(id) }
  for (const id of fresh) nav.seen.add(id)
  const avoid = $('avoidclosed').checked
  if (avoid) for (const id of fresh) nav.closed.add(id)
  if (nav.done || !fresh.size) return
  const at = nav.t?.at ?? 0, way = closedOn(nav.trip.route.steps.filter(s => s.to > at), fresh)
  if (!way) return
  const name = way.type === 'lift' ? liftName(way) : pisteName(way), pos = nav.t?.pos ?? nav.trip.route.line[0].slice(0, 2)
  const next = avoid && findRoute(graph(), pointsFor(graph(), { at: pos }), pointsFor(graph(), to), { avoidBlack: $('avoid').checked, closed: nav.closed })
  if (next) {
    say(`${name} has closed. This is a new route.`)
    nav.trip = createTrip({ graph: graph(), route: next, to, avoidBlack: $('avoid').checked, closed: nav.closed })
    newRoute(next)
    if (nav.preview) { nav.player.stop(); nav.player = playRoute(next, feed); paused() }
  } else say(avoid ? `${name} has closed. There is no other open way.` : `${name} has closed.`)
  const last = nav.fix
  if (last) feed(nav.preview ? { ...last, pos } : last)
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
    $('badge').replaceChildren(shut(badge(step), step))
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
    : Date.now() < nav.said?.until ? nav.said.text : ''
  if ($('problemtext').textContent === text) return
  set($('problemtext'), text)
  $('alert').hidden = !text
  padding()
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
$('avoidclosed').checked = load('skips-closed', true)
$('avoidclosed').onchange = () => { anyway = false; save('skips-closed', $('avoidclosed').checked); plan() }
$('elsewhere').onclick = () => search('to')
$('anyway').onclick = () => { anyway = true; plan(); $('start').focus() }
$('valley').onclick = () => go('valleys')
$('valleysback').onclick = () => history.back()
$('start').onclick = start
$('mine').onclick = () => {
  position.startCompass() // iPhones only allow this inside a tap
  if (me && pointsFor(graph(), { at: me.pos }).length) return map.flyToMe()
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

// ---------- valleys: what is open, and what is on the phone ----------
const offline = import('./offline.js')
offline.catch(e => console.warn('Offline valleys are unavailable:', e))
const saved = new Set(), saving = new Map(), keeps = new Map()
const savedKnown = offline.then(o => o.savedValleys()).then(list => { for (const v of list) saved.add(v.id ?? v); paintKeeps() }).catch(() => {})

function valleyButton() {
  const s = status.value, lifts = s?.valleys.get(valley.id)?.lifts
  set($('valleyname'), valleyName(valley))
  set($('valleyopen'), !lifts ? '' : day(s.checked) === 'today' ? `${lifts[0]} of ${lifts[1]} lifts open` : `Lifts as of ${day(s.checked)}`)
  $('map').setAttribute('aria-label', `Ski map of ${valleyName(valley)}`)
}

function setValley(v) {
  valley = v
  save('skips-valley', JSON.stringify(v.id))
  valleyButton()
  quietSave()
}
function pickValley(v) {
  save('skips-picked', true)
  setValley(v)
}

function board() {
  const s = status.value, checked = s && day(s.checked)
  set($('when'), !s ? 'What is open is not known yet.' : checked === 'today' ? `Open today, checked at ${time(s.checked)}` : `As of ${checked} at ${time(s.checked)}`)
  $('boardhead').classList.toggle('unknown', !s)
  const sorted = [...data.valleys].sort((a, b) => metres(valley.at, a.at) - metres(valley.at, b.at))
  const near = sorted.filter(v => linked(valley.id, v.id)), rest = sorted.filter(v => !near.includes(v))
  const count = (pair, what) => {
    if (!pair) return el('span', 'num')
    const n = el('span', 'num', `${pair[0]}`, el('small', '', `/${pair[1]}`))
    n.setAttribute('role', 'img'); n.setAttribute('aria-label', `${pair[0]} of ${pair[1]} ${what} open`)
    return n
  }
  const row = v => {
    const name = el('button', 'name', valleyName(v)), keep = el('button', 'keep')
    name.onclick = () => {
      pickValley(v)
      pending = () => { render(); map.home(v) }
      history.back()
    }
    if (v === valley) name.setAttribute('aria-current', 'true')
    keeps.set(v.id, keep)
    keep.onclick = () => saved.has(v.id) ? askRemove(v) : saving.has(v.id) || keepValley(v)
    const n = s?.valleys.get(v.id)
    return el('li', `line row${v === valley ? ' here' : ''}`, name, count(n?.lifts, 'lifts'), count(n?.pistes, 'pistes'), keep)
  }
  const group = (title, list) => list.length ? [el('h2', '', title), el('ul', '', ...list.map(row))] : []
  $('boardlist').replaceChildren(...group(near.length > 1 ? `Linked to ${valleyName(valley)} on skis` : 'Your valley', near), ...group('Other valleys', rest))
  paintKeeps()
}

function paintKeeps() {
  for (const [id, b] of keeps) {
    const name = valleyName(valleys.get(id)), part = saving.get(id)
    const is = saved.has(id) ? 'kept' : part !== undefined ? 'going' : 'save'
    if (b.dataset.is !== is) {
      b.dataset.is = is
      b.className = `keep ${is}`
      b.replaceChildren(is === 'going' ? el('span', 'ring') : icon(is === 'kept' ? 'check' : 'save'))
    }
    if (is === 'going') b.firstChild.style.setProperty('--p', `${Math.round(part * 100)}%`)
    b.setAttribute('aria-label', is === 'kept' ? `${name} is saved for offline. Remove` : is === 'going' ? `Saving ${name}, ${Math.round(part * 100)} percent` : `Save ${name} for offline`)
  }
}

async function keepValley(v, quiet = false) {
  if (saving.has(v.id)) return
  if (!quiet) { $('fail').textContent = ''; save('skips-removed', load('skips-removed', []).filter(id => id !== v.id)) }
  saving.set(v.id, 0); paintKeeps()
  try {
    await (await offline).saveValley(v, part => { saving.set(v.id, part); paintKeeps() })
    saved.add(v.id)
    if (!quiet) set($('saidsave'), `${valleyName(v)} is saved for offline.`)
  } catch (e) {
    // 'removed' means the skier took it back while it was saving.
    if (e?.code === 'removed') return
    console.warn('Not saved:', e)
    const why = e?.code === 'full' ? 'this phone’s storage is full. Free some space and try again.'
      : e?.code === 'offline' || !navigator.onLine ? 'no signal. Try again when you’re online.'
      : 'something went wrong. Try again.'
    if (!quiet) set($('fail'), `${valleyName(v)} was not saved: ${why}`)
  } finally {
    saving.delete(v.id); paintKeeps()
  }
}

// The chosen valley saves itself, unless the phone asks to save data or the skier has removed it.
let ready = false
async function quietSave() {
  if (!ready) return
  await savedKnown
  if (!navigator.connection?.saveData && navigator.onLine && !saved.has(valley.id) && !load('skips-removed', []).includes(valley.id)) keepValley(valley, true)
}

let removing = null
function askRemove(v) {
  removing = v
  set($('removetext'), `Remove ${valleyName(v)} from this phone?`)
  $('remove').returnValue = ''
  $('remove').showModal()
}
$('remove').onclose = async () => {
  const v = removing
  if ($('remove').returnValue !== 'remove') return
  save('skips-removed', [...load('skips-removed', []), v.id])
  try {
    await (await offline).removeValley(v)
    saved.delete(v.id); paintKeeps()
    set($('saidsave'), `${valleyName(v)} is no longer saved.`)
  } catch (e) {
    console.warn('Not removed:', e)
    set($('fail'), `${valleyName(v)} could not be removed. Try again.`)
  }
}

// ---------- status ----------
let due = 0, loading = false
async function refresh(now = false) {
  if (document.hidden || loading || (!now && Date.now() < due)) return
  loading = true
  // Every ten minutes; after a failure, such as no signal, again in one.
  due = Date.now() + (await status.load() ? 600000 : 60000)
  loading = false
}
function showStatus() {
  valleyButton()
  if (status.value) map.setClosed(status.value.closed)
}
status.onChange(() => {
  showStatus()
  if (shown === 'valleys') {
    // The rows are drawn anew: put the focus back where it was.
    const all = () => [...$('boardlist').querySelectorAll('button')], at = all().indexOf(document.activeElement)
    board()
    all()[at]?.focus()
  }
  if (shown === 'search') { const top = $('hits').scrollTop; results(); $('hits').scrollTop = top }
  if (nav) statusOnTheWay()
  else if (shown === 'route') plan()
})
valleyButton()
// Shown again too: the day may have turned since.
document.addEventListener('visibilitychange', () => { refresh(); showStatus() })
setInterval(() => { refresh(); showStatus() }, 10000)
addEventListener('online', () => refresh(true))
refresh()

history.replaceState({ s: 'explore', d: 0 }, '')
render()

if ('serviceWorker' in navigator && (!['localhost', '127.0.0.1'].includes(location.hostname) || new URLSearchParams(location.search).has('sw')))
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('Offline use is unavailable:', e))

try {
  const { createMap } = await import('./map.js')
  map = await createMap($('map'), data, { dark: root.dataset.theme === 'dark', valley })
  hasMap = true
  map.setTheme(root.dataset.theme === 'dark')
  map.onPick(item => {
    if (nav || (shown !== 'explore' && shown !== 'route')) return
    if (item.cells) { pickValley(item); return map.home(item) }
    to = item; anyway = false
    if (shown === 'explore') { from = ME; go('route') } else { if (from.me && !me) position.start(); plan() }
  })
  map.onPan(() => { if (nav && !nav.panned) following(false) })
  // Whatever was chosen while the map was loading.
  padding()
  showStatus()
  if (nav) { map.showRoute(route, { fit: false }); map.startNav(); if (nav.t) steer() }
  else {
    if (me) map.setMe({ pos: me.pos, heading: me.course, accuracy: me.accuracy })
    if (shown === 'route') plan()
    else map.home(valley)
  }
} catch (e) {
  console.warn('No map:', e)
  note('')
  $('note').textContent = 'The map can’t be shown on this device. Search and steps still work.'
  $('tilt').disabled = true
}

// Everything that can wait until the screen is up.
setTimeout(() => { items(); ready = true; quietSave() }, 300)
addEventListener('online', quietSave)
