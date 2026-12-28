// Screens and the wiring between route, map, position and trip.
import { buildGraph, createRider, findRoute, firstClosed, isUnknown, mergeSteps, metres, pointsFor } from './route.js'
import { createSheet } from './sheet.js'
import { chooseHeading, createPosition, playRoute } from './position.js'
import { createTrip } from './trip.js'
import { createStatus, unknownNote } from './status.js'
import { ago, cleanName, createGroup, formatCode, parseCode, newCode, serverFor } from './group.js'
import { CLS, LEVEL, LIFT, PLACE, buildIndex, cap, liftKind, pisteKey, search as find, title, valleyName, plain } from './search.js'

const $ = id => document.getElementById(id)
const ME = { name: 'My location', me: true }

// An invite link's code is read and taken out of the address bar at once, before anything else can see it.
function takeInvite() {
  const found = /^#join=(.*)/.exec(location.hash)
  if (!found) return null
  history.replaceState(history.state, '', location.pathname + location.search)
  return parseCode(found[1]) ?? ''
}
let invite = takeInvite()

const data = await (await fetch('data.json')).json()
// The graph and the search list take a while on a phone: built after the first paint, or at first need.
let built
const graph = () => built ??= buildGraph(data)
const status = createStatus(data)
const rider = createRider()

// ---------- small helpers ----------
function el(tag, cls, ...kids) { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e }
function icon(name) {
  const t = document.createElement('template')
  t.innerHTML = `<svg class="i" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`
  return t.content.firstChild
}
// Only touch text that changes, so screen readers don't repeat it on every GPS reading.
const set = (node, text) => { if (node.textContent !== text) node.textContent = text }
const dist = m => m < 995 ? `${Math.max(0, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`
const clock = sec => new Date(Date.now() + sec * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const mins = sec => Math.max(1, Math.round(sec / 60))
const duration = sec => mins(sec) < 60 ? [mins(sec), 'min'] : [mins(sec) / 60 | 0, 'h', mins(sec) % 60, 'min']
function number(node, parts) {
  if (node.textContent === parts.join('')) return
  node.replaceChildren(...parts.map((p, i) => i % 2 ? el('small', '', p) : `${i ? ' ' : ''}${p}`))
}

// ---------- names ----------
// Lifts and pistes often share a name, so a lift always says which lift it is.
const liftName = w => w.name ? `${w.name} ${liftKind(w)[1].toLowerCase()}` : liftKind(w)[1]
const pisteName = w => w.name ?? (w.ref ? `Piste ${w.ref}` : w.park ? 'Fun slope' : 'Connecting piste')

function badge(w) {
  if (w.me) return el('span', 'tile quiet', icon('you'))
  if (w.level) { const s = el('span', `sign ${CLS[w.level]}${(w.ref?.length ?? 0) > 3 ? ' longer' : (w.ref?.length ?? 0) > 2 ? ' long' : ''}`); s.append(w.ref || icon('ski')); return s }
  if (w.kind in LIFT) return el('span', 'tile lift', icon(liftKind(w)[0]))
  const [cls, name] = PLACE[w.kind] ?? ['quiet', 'walk']
  return el('span', `tile ${cls}`, icon(name))
}

// ---------- valleys ----------
const valleys = new Map(data.valleys.map(v => [v.id, v]))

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
const allShut = ids => ids.length > 0 && ids.every(id => status.value?.closed.has(id))
const piecesOf = w => w.level && (w.name || w.ref) ? data.pistes.filter(p => pisteKey(p) === pisteKey(w)).map(p => p.id) : w.id ? [w.id] : []

// ---------- search index ----------
const spot = w => w.at ?? w.line[0]

let index
const items = () => index ??= buildIndex(data, data.places.filter(p => pointsFor(graph(), p).length))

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
  if (s === 'group' && !family) s = 'explore'
  if (s !== st.s) history.replaceState({ ...st, s }, '')
  const leaving = nav && s !== 'nav' && s !== 'steps' && s !== 'group'
  const was = shown
  shown = s
  // Start, End and Back from the preview hand over: see [data-handover] in style.css.
  if (was !== s) handOver((was === 'route' || was === 'nav') && (s === 'route' || s === 'nav' || s === 'explore'))
  for (const id of ['explore', 'valleys', 'search', 'route', 'nav', 'steps', 'group']) $(id).inert = id !== s
  // Home and search are one sheet: it lives in #search and stays in use on the home screen.
  const finding = s === 'explore' || s === 'search'
  if (finding) {
    $('search').inert = false
    $('search').toggleAttribute('data-open', s === 'search')
    $('where').hidden = s === 'search'
    $('q').tabIndex = s === 'search' ? 0 : -1
    $('q').ariaHidden = s !== 'search' // at home the button over it speaks for it
  }
  if (s !== 'valleys') $('remove').close()
  if (s !== 'group') { $('leaveask').close(); $('group').contains(document.activeElement) && document.activeElement.blur() }
  if (s !== 'search') $('q').blur()
  // The map takes its new padding first: setting it later would cut short the camera moves below.
  if (was === 'route' && s !== 'route') sheet.hide()
  if (s === 'route' && was !== 'route') { atRest = 'middle'; drawn = null; options(false) }
  padding()
  if (leaving) endNav()
  if (s === 'explore') {
    from = ME; to = route = null; waiting = false; anyway = false
    map.showRoute(null); map.showItem(null)
    if (was === 'valleys') $('valley').focus()
    // What a pull on the sheet brings up.
    if (ready) openSearch()
  }
  if (s === 'valleys' && was !== 'valleys') { $('fail').textContent = ''; board(); valleySheet.show('full'); $('valleysback').focus({ preventScroll: true }) }
  else if (s !== 'valleys' && was === 'valleys') valleySheet.hide()
  if (s === 'search' && was !== 'search') openSearch()
  if (finding) {
    const want = s === 'search' ? 'full' : homeRest
    if (was !== 'explore' && was !== 'search') finder.show(want)
    else if (finder.stop !== want) finder.to(want)
  } else if (was === 'explore' || was === 'search') finder.hide()
  if (s === 'group' && was !== 'group') { asking = 'new'; $('copied').textContent = $('joinfail').textContent = ''; party(); $('groupback').focus({ focusVisible: false }) }
  if (s === 'route' && was !== 'route') {
    if (from.me && !me) position.start()
    plan()
    sheet.show('middle')
  }
}

let handingOver
function handOver(on) {
  clearTimeout(handingOver)
  document.body.toggleAttribute('data-handover', on)
  // Gone once it has played, so that panels unhidden later don't replay it.
  if (on) handingOver = setTimeout(() => document.body.removeAttribute('data-handover'), 600)
}

let padded = ''
function setPadding(p, refit = false) {
  if (!hasMap || JSON.stringify(p) === padded) return
  padded = JSON.stringify(p)
  map.setPadding(p, { refit })
}

const wideScreen = () => innerWidth >= 760
const headerBottom = () => { const card = document.querySelector('.ends'); return card.offsetTop + card.offsetHeight }

function padding(refit) {
  const wide = wideScreen(), left = wide ? 428 : 0
  $('route').style.setProperty('--sheet-top', `${headerBottom() + 12}px`)
  if (shown === 'explore') {
    // The sheet's resting height, under the tool stack and the map credit; beside the map where it is only a column.
    const under = wide ? 0 : finder.visible(homeRest), column = !wide && $('finder').offsetWidth < innerWidth ? $('finder').offsetWidth : 0
    document.body.style.setProperty('--dock', `${column ? 0 : under}px`)
    setPadding({ top: wide ? 0 : $('valley').offsetTop + $('valley').offsetHeight + 16, bottom: column ? 0 : under, left: left || column })
  }
  if (shown === 'route') {
    // Where the sheet comes to rest, not where it is while still moving. Full leaves the camera as it was.
    const under = !$('stuck').hidden ? $('stuck').offsetHeight : sheet.visible(atRest)
    setPadding({ top: wide ? 0 : headerBottom(), bottom: wide ? 0 : under, left }, refit)
  }
  if (shown === 'nav') {
    const card = $('next').offsetTop + $('next').offsetHeight
    $('nav').style.setProperty('--below', `${card + 8}px`)
    $('nav').style.setProperty('--dash', `${$('dash').offsetHeight}px`)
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
}
// iPhones only open the keyboard from inside a tap, and pan the page to a field that is low down: it is elsewhere for that moment.
function type() {
  const q = $('q')
  $('search').inert = false
  q.style.transform = 'translateY(-2000px)'
  q.focus({ preventScroll: true })
  requestAnimationFrame(() => { q.style.transform = '' })
}

// ---------- the home and search sheet: low (the field), middle (and the three kinds), full (search) ----------
let homeRest = 'middle', backing = false, steppedBack = -1000
// One step back from search or the valleys, once, however many ways ask for it. Both outlive the step while sliding down: a second tap would leave the app.
const back = () => { if ((shown === 'search' || shown === 'valleys') && !backing) { backing = true; steppedBack = performance.now(); history.back() } }
const finder = createSheet($('finder'), {
  heights() {
    // Search opened from the preview has nothing to rest on: down is away.
    if (state().under === 'route') return { low: 0, full: Infinity }
    const pad = parseFloat(getComputedStyle($('finder')).scrollPaddingBottom) || 16, end = node => node.offsetTop + node.offsetHeight + pad
    return { low: end($('bar')), middle: end($('slot')), full: Infinity }
  },
  scroller: $('hits'), fixed: wideScreen,
  onSettle(stop) {
    $('pull').setAttribute('aria-expanded', stop === 'full')
    $('pull').setAttribute('aria-label', stop === 'full' ? 'Show less' : 'Show more')
    if (shown === 'search' && stop !== 'full') {
      if (state().under !== 'route') homeRest = stop
      back()
    } else if (shown === 'explore') {
      if (stop === 'full') go('search', { field: 'to', under: 'explore' })
      else { homeRest = stop; padding() }
    }
  },
})
// The valleys: one height. Pulled down, it is one step back.
const valleySheet = createSheet($('board'), {
  heights: () => ({ low: 0, full: Infinity }), scroller: $('boardlist'), fixed: wideScreen,
  onSettle: stop => { if (stop !== 'full' && shown === 'valleys') back() },
})
$('pull').onclick = () => finder.to(finder.stop === 'low' ? 'middle' : finder.stop === 'middle' ? 'full' : homeRest)

function results() {
  const words = plain($('q').value).split(/\s+/).filter(Boolean), field = state().field
  const near = me && data.valleys.some(v => metres(me.pos, v.at) < 25000), origin = near ? me.pos : valley.at
  const far = i => metres(origin, spot(i.item))
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-pressed', b.dataset.kind === kind)
  $('tabs').style.setProperty('--at', ['', 'piste', 'lift', 'hut'].indexOf(kind))
  $('wipe').hidden = !$('q').value
  // Under a heading that names the valley, the rows need not.
  const here = `, ${valleyName(valley)}`
  const row = (i, headed) => {
    const alt = i.alt, byAlt = alt && words.length && words.some(w => !i.plainName.includes(w) && plain(alt).includes(w))
    const text = headed === true && i.about.endsWith(here) ? i.about.slice(0, -here.length) : i.about
    const about = byAlt ? [`${text}, `, ...bold(alt, words)] : [text]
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
    out.push(...find(items(), $('q').value, { valley: valley.id, far, kind }).map(i => row(i)))
  } else {
    const recent = load('skips-recent', []).map(id => inKind.find(i => i.id === id)).filter(Boolean)
    if (recent.length) out.push(el('h2', 'head', 'Recent'), ...recent.map(i => row(i)))
    const local = inKind.filter(i => i.item.v === valley.id)
    if (!kind) {
      let villages = local.filter(i => i.item.kind === 'village')
      if (villages.length < 3) villages = local.filter(i => i.item.kind === 'village' || i.item.kind === 'hamlet')
      out.push(el('h2', 'head', `Villages in ${valleyName(valley)}`), ...villages.sort((a, b) => far(a) - far(b)).map(i => row(i, true)))
    } else {
      local.sort((a, b) => near ? far(a) - far(b) : a.name.localeCompare(b.name))
      out.push(el('h2', 'head', `${{ piste: 'Pistes', lift: 'Lifts', hut: 'Huts' }[kind]} in ${valleyName(valley)}`), ...local.map(i => row(i, true)))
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
const search = field => { type(); go('search', { field, under: shown }) }

// ---------- route ----------
function plan() {
  route = null; waiting = false
  document.querySelector('.ends').classList.toggle('me', Boolean(from.me))
  $('from').textContent = title(from); $('to').textContent = title(to)
  $('from').setAttribute('aria-label', `From ${title(from)}. Change`)
  $('to').setAttribute('aria-label', `To ${to.kind in LIFT ? liftName(to) : title(to)}. Change`)
  if (to.kind in LIFT) $('to').textContent = liftName(to)
  if (from.kind in LIFT) $('from').textContent = liftName(from)
  let why = '', start = [], stuck = null
  // A status too old to count is, for routes, no status.
  const known = status.value && !status.value.old ? status.value : null, avoidBlack = $('avoid').checked
  const closed = known && $('avoidclosed').checked && !anyway ? known.closed : undefined
  $('closedrow').hidden = !known
  if (from.me && !me) {
    waiting = true
    why = gpsError === 'denied' ? 'Location access is off, so choose where you are starting from.'
      : gpsError === 'unsupported' ? 'This browser can’t share your location.'
      : gpsError ? 'Your position can’t be found right now.' : 'Finding your position…'
  } else {
    const ride = from.me && rider.on(graph())
    start = ride ? [ride] : pointsFor(graph(), from.me ? { at: me.pos } : from)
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
          // The lift being ridden is no obstacle.
          const way = closedOn(other.steps.slice(other.ride ? 1 : 0), closed)
          if (way) stuck = { route: other, way }
          else why = `No open way there as of ${asOf()}.`
        }
        else if (a && b && !linked(a.id, b.id)) why = `You can’t ski from ${valleyName(a)} to ${valleyName(b)}. Take the road or a ski bus.`
        else why = avoidBlack && find(false) ? 'No way there without a black run.' : 'No connected way there in the map data.'
      } else if (!route.steps.length) why = 'You’re already there.'
    }
  }
  const wasStuck = $('sheet').hidden
  $('stuck').hidden = !stuck
  $('sheet').hidden = Boolean(stuck)
  // Another panel covers another part of the map: the same route is framed again.
  if (wasStuck !== Boolean(stuck)) drawn = null
  if (stuck) {
    const way = stuck.way, lift = way.type === 'lift', mark = badge(way)
    mark.classList.add('shut'); mark.setAttribute('aria-hidden', 'true')
    $('shutmark').replaceChildren(mark)
    set($('shutname'), `${lift ? way.name ?? liftKind(way)[1] : pisteName(way)} is closed`)
    set($('shutwhy'), `There is no open way to ${title(to)} without this ${lift ? liftKind(way)[1].toLowerCase() : 'piste'}. Closed as of ${asOf()}.`)
    padding()
    draw(stuck.route)
    return
  }
  const ok = !why
  // The switch stays reachable when it is the reason there is no route.
  const blocked = !ok && start.length > 0 && !route && ($('avoid').checked || Boolean(closed?.size))
  $('plan').hidden = !ok && !blocked
  $('problem').hidden = ok
  $('pickstart').hidden = start.length > 0
  for (const id of ['sum', 'chain', 'climb', 'legs']) $(id).hidden = !ok
  if (blocked) options(true)
  const black = $('avoid').checked, shutToo = !$('closedrow').hidden && $('avoidclosed').checked && !anyway
  set($('moreon'), black && shutToo ? 'Avoiding both' : black ? 'Avoiding black runs' : shutToo ? 'Avoiding closures' : '')
  $('seen').hidden = !ok || !known
  $('sheet').classList.toggle('short', !ok)
  $('grab').hidden = !ok
  set($('why'), why)
  // The same route again (new status, a switch that changes nothing) leaves the reader's place alone.
  const same = ok && keyOf(route) === drawn
  if (ok) {
    const lifts = route.steps.filter(s => s.type === 'lift').length
    number($('mins'), duration(route.sec))
    $('far').textContent = `${dist(route.metres)} · ${lifts} ${lifts === 1 ? 'lift' : 'lifts'} · Arrive\u00a0${clock(route.sec)}`
    const across = $('chain').scrollLeft, down = $('under').scrollTop
    $('chain').replaceChildren(...chain(route))
    $('climb').replaceChildren(profile(route, innerHeight <= 700 ? 80 : 104))
    $('legs').replaceChildren(...legs(route))
    $('chain').scrollLeft = same ? across : 0
    $('under').scrollTop = same ? down : 0
    fade()
    if (known) {
      const gone = allShut(piecesOf(to)) ? `${to.kind in LIFT ? liftName(to) : title(to)} is closed. ` : '', missing = unknownNote(route.steps, status.value.unknown, { piece, liftLabel, dest: destStep() })
      $('seen').replaceChildren(gone, ...missing ? [el('b', '', missing)] : [], `Lifts and pistes checked ${asOf()}`)
    }
  }
  // The map fits inside whatever the panels leave, so it has to know their size first.
  padding()
  // Back from "it is closed", the sheet comes up from below again.
  if (wasStuck) sheet.show(atRest)
  else sheet.update()
  fitOptions()
  draw(ok ? route : null)
  if (!ok) map.showItem(to)
}

let drawn = null
const keyOf = r => r && `${to.id ?? title(to)} ${Math.round(r.metres)} ${r.steps.map(s => s.id)}`
function draw(r) {
  const key = keyOf(r)
  map.showRoute(r, { fresh: !r || key !== drawn })
  drawn = key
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
  const steps = mergeSteps(r.steps, isShut)
  return steps.map((s, i) => {
    const cls = s.type === 'piste' ? CLS[s.level] : s.type, name = el('span', 'n'), small = el('span', 'sub')
    if (s.type === 'walk') {
      const n = steps[i + 1]
      name.textContent = `Walk to ${!n ? title(to) : n.type === 'lift' ? 'the lift' : pisteName(n)}`
    } else if (s.type === 'lift') {
      name.textContent = s.name ?? liftKind(s)[1]
      small.textContent = `${liftKind(s)[1]}${s.down ? ' down' : ''}, about ${mins(s.sec)} min`
    } else {
      name.textContent = pisteName(s)
      small.textContent = s.park ? 'Fun slope' : `${cap(LEVEL[cls])} piste`
    }
    if (unknownStep(s)) small.textContent += ', status unknown'
    const mark = s.type === 'walk' ? el('span', 'tile quiet', icon('walk')) : shut(badge(s), s)
    return el('li', `leg ${cls}${at >= s.to ? ' done' : ''}`, mark, el('span', '', name, small), el('span', 'd', dist(s.to - s.from)))
  })
}

// The signs to follow, in order. Neighbours that look alike are one sign.
function chain(r) {
  const out = []
  let drawnMark
  // Walks are not signed; the steps list has them.
  for (const s of mergeSteps(r.steps, isShut).filter(s => s.type !== 'walk')) {
    const mark = shut(badge(s), s)
    mark.setAttribute('aria-hidden', 'true')
    const name = s.type === 'lift' ? liftName(s) : `${pisteName(s)}, ${LEVEL[CLS[s.level]]}`
    if (mark.outerHTML === drawnMark) out.at(-1).lastChild.append(`, ${name}`)
    else out.push(el('li', '', mark, el('span', 'sr', name)))
    drawnMark = mark.outerHTML
  }
  return out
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
  const t0 = marks ? 22 : 9, X = m => 2.5 + m / (r.metres || 1) * (w - 5), Y = e => t0 + (top - e) / (top - low || 1) * (h - t0 - (marks ? 22 : 5))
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
    const label = (p, x, y, anchor) => `<text x="${x.toFixed(0)}" y="${y.toFixed(0)}" text-anchor="${anchor}">${metresHigh(p[2])}</text>`
    // Start and end sit on the margins, on one baseline; the highest point stays over its place.
    const x = X(highest[3]), near = x < 40 ? 'start' : x > w - 40 ? 'end' : 'middle'
    o += label(L[0], 0, h - 4, 'start') + label(highest, near === 'start' ? 0 : near === 'end' ? w : x, Y(top) - 10, near)
    if (r.metres - highest[3] > 200) o += label(L.at(-1), w, h - 4, 'end')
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

// ---------- the route sheet: low, middle, full ----------
const room = () => innerHeight - headerBottom() - 220
function heights() {
  const box = $('sheet'), pad = parseFloat(getComputedStyle(box).scrollPaddingBottom) || 16
  const end = node => node.offsetTop + node.offsetHeight + pad
  const section = $('opts').hidden ? $('more') : $('opts')
  // Only a sentence to say: one height, its own.
  if (box.classList.contains('short')) return { middle: end($('plan').hidden ? $('problem') : section) }
  const low = end($('sum'))
  // A short screen never rests with the Options row half under the home bar: it stays just below the edge.
  const cut = end($('more')) > room() && $('more').offsetTop < room()
  return { low, middle: Math.max(low, cut ? $('more').offsetTop : Math.min(end(section), room())), full: Infinity }
}
// Open switches that don't fit whole above the home bar at the middle stop: all the way up.
function fitOptions() {
  const pad = parseFloat(getComputedStyle($('sheet')).scrollPaddingBottom) || 16
  if (!$('opts').hidden && sheet.stop === 'middle' && !$('sheet').classList.contains('short') && $('opts').offsetTop + $('opts').offsetHeight + pad > room()) sheet.to('full')
}
let atRest = 'middle'
const sheet = createSheet($('sheet'), {
  heights, scroller: $('under'), fixed: wideScreen,
  onSettle(stop) {
    $('grab').setAttribute('aria-expanded', stop === 'full')
    $('grab').setAttribute('aria-label', stop === 'full' ? 'Show less' : 'Show more')
    if (stop === 'full') return
    atRest = stop
    if (shown === 'route') padding(true)
  },
})
$('grab').onclick = () => sheet.to(sheet.stop === 'middle' ? 'full' : 'middle')

function options(open) {
  $('opts').hidden = !open
  $('more').setAttribute('aria-expanded', open)
}
$('more').onclick = () => {
  const open = $('opts').hidden
  options(open)
  padding(true)
  sheet.update()
  fitOptions()
}

// A soft edge says there are more signs to the side.
function fade() { const c = $('chain'); c.classList.toggle('fade', c.scrollWidth - c.clientWidth - c.scrollLeft > 1) }
$('chain').onscroll = fade

// ---------- position ----------
position.onFix(fix => {
  me = fix; gpsError = null
  family?.fix(fix)
  rider.add(fix)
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
  if (error === 'denied') family?.lost()
  if (shown === 'group') party()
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
  // A preview is skied by no one, so it must not mix with where the phone really is.
  nav.trip = createTrip({ graph: graph(), route, to, avoidBlack: $('avoid').checked, closed: nav.closed, rider: preview ? undefined : rider })
  offline.then(o => o.saveCells([...new Set(route.line.map(cellOf))])).catch(e => console.warn('Route not saved:', e))
  awake()
  go('nav')
  $('arrived').hidden = true
  for (const id of ['next', 'dash', 'speed', 'follow']) $(id).hidden = false
  $('run').hidden = !preview
  map.setMe(null)
  map.showRoute(route, { fit: false })
  map.startNav()
  $('recentre').hidden = true // no leaving animation for one left over from the last trip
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
    const { ride } = nav.trip.route
    say(ride ? `New route from the top of ${liftName(ride)}.` : 'New route from where you are.')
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
  const next = avoid && findRoute(graph(), nav.trip.from(), pointsFor(graph(), to), { avoidBlack: $('avoid').checked, closed: nav.closed })
  if (next) {
    say(`${name} has closed. This is a new route.`)
    nav.trip = createTrip({ graph: graph(), route: next, to, avoidBlack: $('avoid').checked, closed: nav.closed, rider: nav.trip.rider })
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
  // A route that starts on a lift starts with the skier already sitting on it.
  const boarding = riding && t.at - step.from < 40 && !(nav.trip.route.ride && step === steps[0])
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
  if (me || family?.group?.sharing) position.start()
  map.setMe(me && { pos: me.pos, heading: me.course, accuracy: me.accuracy })
}

function following(on) {
  nav.panned = !on
  const b = $('recentre')
  for (const a of b.getAnimations({ subtree: true })) a.cancel()
  if (!on || b.hidden) { b.hidden = on; return }
  // Tapped: it presses in, the icon shoots up and the pill leaves towards the skier. A new drag cancels all of it.
  const still = matchMedia('(prefers-reduced-motion:reduce)').matches, timing = { duration: still ? 150 : 280, fill: 'forwards' }
  const r = b.getBoundingClientRect(), x = (innerWidth / 2 - r.x - r.width / 2) * .5, y = (innerHeight - $('dash').offsetHeight - 110 - r.y - r.height / 2) * .5
  const press = { transform: 'scale(.92)', opacity: 1 }
  if (!still) b.querySelector('.i').animate([{ transform: 'none', opacity: 1 }, { transform: 'none', opacity: 1, offset: .2, easing: 'ease-out' }, { transform: 'translateY(-32px)', opacity: 1, offset: .65 }, { transform: 'translateY(-44px)', opacity: 0 }], timing)
  b.animate(still ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'none', opacity: 1, easing: 'ease-out' }, { ...press, offset: .25, easing: 'ease-in' }, { transform: `translate(${x}px,${y}px) scale(.5)`, opacity: 0 }], timing)
    .finished.then(() => { b.hidden = true; for (const a of b.getAnimations({ subtree: true })) a.cancel() }, () => {})
}

function paused() {
  const p = nav.player.paused
  $('pause').replaceChildren(icon(p ? 'play' : 'pause'), p ? 'Play' : 'Pause')
  $('hint').hidden = !p
}

// ---------- theme ----------
const root = document.documentElement, scheme = matchMedia('(prefers-color-scheme: dark)')
// Light from 7 to 18, the phone's own setting otherwise. index.html does the same before the first paint.
const byDefault = () => { const h = new Date().getHours(); return (h < 7 || h >= 18) && scheme.matches }
const followClock = () => { if (!chosen() && byDefault() !== (root.dataset.theme === 'dark')) theme(byDefault()) }
function theme(dark) {
  root.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name=theme-color]').content = dark ? '#1C1C1E' : '#FFFFFF'
  $('theme').replaceChildren(icon(dark ? 'sun' : 'moon'))
  $('theme').setAttribute('aria-label', dark ? 'Light mode' : 'Dark mode')
  map.setTheme(dark)
}
const chosen = () => { try { return localStorage.getItem('skips-theme') } catch { return null } }
scheme.addEventListener('change', followClock)
$('theme').onclick = () => {
  const dark = root.dataset.theme !== 'dark'
  save('skips-theme', dark ? 'dark' : 'light')
  theme(dark)
}
theme(root.dataset.theme === 'dark')

// ---------- controls ----------
$('where').onclick = () => search('to')
for (const b of document.querySelectorAll('.kinds button')) b.onclick = () => go('search', { field: 'to', under: 'explore', kind: b.dataset.kind })
for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => { kind = b.dataset.kind; history.replaceState({ ...state(), kind }, ''); results() }
$('q').oninput = results
$('q').onkeydown = e => { if (e.key === 'Enter') $('hits').querySelector('button')?.click() }
addEventListener('keydown', e => {
  // A question on top closes by itself.
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) back()
  // Only a keyboard gets a ring round the field: a finger can see where it tapped.
  if (e.key === 'Tab') document.body.dataset.keys = ''
})
addEventListener('pointerdown', () => { delete document.body.dataset.keys }, true)
$('wipe').onclick = () => { $('q').value = ''; results(); $('q').focus() }
$('searchback').onclick = back
for (const b of [document.querySelector('.ends .back'), $('closesteps'), $('end')]) b.onclick = () => history.back()
$('from').onclick = () => search('from')
$('to').onclick = () => search('to')
$('pickstart').onclick = () => search('from')
$('avoid').onchange = plan
$('avoidclosed').checked = load('skips-closed', true)
$('avoidclosed').onchange = () => { anyway = false; save('skips-closed', $('avoidclosed').checked); plan() }
$('elsewhere').onclick = () => search('to')
$('anyway').onclick = () => { anyway = true; plan(); $('start').focus() }
$('valley').onclick = () => go('valleys')
$('valleysback').onclick = back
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
  type()
  pending = () => { from = ME; to = route = null; map.showRoute(null); go('search', { field: 'to', under: 'explore' }) }
  history.go(-state().d)
}
document.addEventListener('visibilitychange', () => { if (nav) awake() })
let pending = null
addEventListener('popstate', () => {
  // A link to this same page also comes here: it is not a step back, and hashchange deals with it.
  if (location.hash.startsWith('#join=')) return
  backing = false
  const next = pending; pending = null; (next ?? render)()
})
addEventListener('resize', () => { padding(); sheet.update(false); finder.update(false); valleySheet.update(false); fade() })
// The keyboard covers the foot of the page without resizing it: the list gets that much more room to scroll.
visualViewport?.addEventListener('resize', () => $('search').style.setProperty('--kb', `${Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop)}px`))
// Buttons over the map sit above the bottom panel, whatever its height.
new ResizeObserver(() => { if ($('dash').offsetHeight) document.body.style.setProperty('--dash', `${$('dash').offsetHeight}px`) }).observe($('dash'))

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
  if (shown === 'explore' && ready) openSearch()
  quietSave()
}
function pickValley(v) {
  save('skips-picked', true)
  setValley(v)
}

function board() {
  const s = status.value, checked = s && day(s.checked)
  set($('when'), !s ? 'What is open is not known yet.' : checked === 'today' ? `Open today, checked at ${time(s.checked)}` : `Open as of ${checked} at ${time(s.checked)}`)
  const sorted = [...data.valleys].sort((a, b) => metres(valley.at, a.at) - metres(valley.at, b.at))
  const near = sorted.filter(v => linked(valley.id, v.id)), rest = sorted.filter(v => !near.includes(v))
  const row = v => {
    const here = v === valley, n = s?.valleys.get(v.id), keep = el('button', 'keep')
    const heading = el('span', 'n', valleyName(v)), title = el('span', 't', heading)
    // Nothing official, no numbers: the map's own totals do not match the official ones.
    if (n) title.append(el('span', 'sub', el('span', '', `${n.lifts[0]} of ${n.lifts[1]} lifts`), ' · ', el('span', '', `${n.pistes[0]} of ${n.pistes[1]} pistes`)))
    const name = el('button', 'name', title)
    if (here) {
      const mark = el('span', 'mark', 'Selected')
      mark.ariaHidden = 'true' // aria-current says it
      heading.append(' ', mark)
      name.setAttribute('aria-current', 'true')
    }
    name.onclick = () => {
      if (backing) return // already on the way out
      pickValley(v)
      pending = () => { render(); map.home(v) }
      back()
    }
    keeps.set(v.id, keep)
    keep.onclick = () => saved.has(v.id) ? askRemove(v) : saving.has(v.id) || keepValley(v)
    return el('li', here ? 'row here' : 'row', name, keep)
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
      b.replaceChildren(is === 'going' ? el('span', 'ring') : is === 'kept' ? el('span', 'tick', icon('check')) : icon('save'))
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

// ---------- the group: family on the map ----------
const stored = () => { try { return localStorage.getItem('skips-server') } catch { return null } }
const server = serverFor(location.hostname, stored())
// An iPhone's browser and its Home Screen app do not share storage, so an invite opened here may be wanted there.
const iphoneBrowser = (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
  && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches
// What the form is for: a new group, a typed code, or the code of an invite link.
let asking = 'new', busy = false
const family = server ? createGroup({
  server,
  onChange: () => party(),
  refresh: () => { if (gpsError !== 'denied') { position.start(); position.refresh() } },
}) : null

let spots
function nearby(pos) {
  spots ??= [...data.places.filter(p => p.name), ...data.lifts.filter(l => l.name).flatMap(l => [l.line[0], l.line.at(-1)].map(at => ({ name: liftName(l), at })))]
  let best, d = 300
  for (const s of spots) { const m = metres(pos, s.at); if (m < d) { d = m; best = s } }
  return best?.name
}
const initial = name => [...name][0].toUpperCase()

const people = new Map()
function personRow(id) {
  const mark = el('span', 'mono'), name = el('span', 'who'), sub = el('span', 'sub'), find = el('button', 'find', mark, el('span', 't', name, sub)), route = el('button', 'there', 'Go there')
  mark.setAttribute('aria-hidden', 'true')
  const member = () => family.members.find(m => m.id === id)
  // The map is what was asked for: leave the group screen, and the preview under it, but never the navigation.
  find.onclick = () => {
    const m = member()
    if (!m) return
    pending = () => {
      render()
      if (nav) { following(false); map.follow(false) }
      map.flyTo(m.pos)
    }
    history.go(nav ? -1 : -state().d)
  }
  route.onclick = () => {
    const m = member()
    if (!m) return
    pending = () => { from = ME; to = { name: m.name, at: m.pos }; anyway = false; go('route') }
    history.go(-state().d)
  }
  return Object.assign(el('li', '', find, route), { mark, who: name, sub, route })
}

function party() {
  if (!family) return
  const g = family.group, online = navigator.onLine, now = family.now()
  for (const b of document.querySelectorAll('.party-open')) {
    b.classList.toggle('on', Boolean(g?.sharing))
    b.setAttribute('aria-label', g?.sharing ? 'Group, sharing your location' : 'Group')
  }
  map.setMembers(family.members.filter(m => now - m.at < 12 * 3600e3).map(m => ({ id: m.id, pos: m.pos, name: m.name, letter: initial(m.name), faded: now - m.at > 120e3 })))
  if (shown !== 'group') return
  set($('away'), !online ? g ? 'No internet. Showing the last known positions.' : 'No internet. Connect to create or join a group.'
    : g && family.broken ? 'Can’t reach the group right now. Trying again.' : '')
  $('joinform').hidden = Boolean(g)
  $('mygroup').hidden = !g
  if (!g) {
    const link = asking === 'link'
    $('intro').hidden = link
    $('athome').hidden = !(link && iphoneBrowser)
    if (link) set($('homecode'), formatCode(invite))
    $('codefield').hidden = asking !== 'code'
    $('known').hidden = !link
    set($('join'), busy ? 'One moment…' : link ? iphoneBrowser ? 'Join here' : 'Join' : asking === 'code' ? 'Join' : 'Create a group')
    set($('other'), asking === 'new' ? 'Join with a code' : 'Create a new group instead')
    $('join').disabled = busy || !online
    $('other').disabled = busy
    return
  }
  $('share').checked = g.sharing
  set($('unseen'), !g.sharing ? 'The group can’t see you.' : gpsError === 'denied' ? 'Location access is off, so the group can’t see you.' : '')
  set($('groupcode'), formatCode(g.code))
  $('invite').disabled = !online
  $('invited').hidden = !(invite && invite !== g.code)
  set($('alone'), family.members.length ? '' : 'No one else is sharing yet. If someone should be here, check that they have this code.')
  for (const [id, row] of people) if (!family.members.some(m => m.id === id)) { row.remove(); people.delete(id) }
  family.members.forEach((m, i) => {
    let row = people.get(m.id)
    if (!row) people.set(m.id, row = personRow(m.id))
    set(row.mark, initial(m.name))
    set(row.who, m.name)
    const place = nearby(m.pos)
    set(row.sub, [ago(now - m.at), me && dist(metres(me.pos, m.pos)), place && `near ${place}`].filter(Boolean).join(' · '))
    row.route.setAttribute('aria-label', `Go to ${m.name}`)
    // Moved only when the order changes, so a finger or the keyboard keeps its place.
    if ($('people').children[i] !== row) $('people').insertBefore(row, $('people').children[i] ?? null)
  })
}

async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); done('Copied.') } catch { done('Copying didn’t work. Read the code out instead.') }
}

function showInvite() {
  if (invite === null || !family) return
  if (shown !== 'group') go('group')
  if (!family.group) asking = invite ? 'link' : 'code'
  if (invite === '') set($('joinfail'), 'That invite link is not complete. Ask for the code.')
  party()
}

if (family) {
  for (const b of document.querySelectorAll('.party-open')) { b.hidden = false; b.onclick = () => go('group') }
  $('groupback').onclick = () => history.back()
  $('other').onclick = () => { asking = asking === 'new' ? 'code' : 'new'; invite = null; $('joinfail').textContent = ''; party() }
  $('copycode').onclick = () => copy(formatCode(invite), t => set($('copycode'), t === 'Copied.' ? t : 'Copy didn’t work'))
  $('joinform').onsubmit = async e => {
    e.preventDefault()
    if (busy || !navigator.onLine || family.group) return
    const name = cleanName($('yourname').value)
    const code = asking === 'new' ? newCode() : asking === 'link' ? invite : parseCode($('code').value)
    const fail = !code ? 'That code doesn’t look right. It has 12 letters and numbers.' : !name ? 'Type your name first.' : ''
    set($('joinfail'), fail)
    if (fail) return (code ? $('yourname') : $('code')).focus()
    busy = true; party()
    document.activeElement?.blur()
    try {
      // The tap that joins is the consent to share: it says so right above the button.
      await family.join(code, name)
      invite = null; asking = 'new'; $('code').value = ''
      if (gpsError === 'denied') gpsError = null
      position.start()
      position.refresh()
    } catch {
      set($('joinfail'), 'That didn’t work. Try again.')
    }
    busy = false; party()
  }
  $('share').onchange = () => {
    family.share($('share').checked)
    if (!$('share').checked) return
    if (gpsError === 'denied') gpsError = null
    position.start()
    position.refresh()
  }
  $('invite').onclick = async () => {
    const code = formatCode(family.group.code), url = `${location.origin}${location.pathname}#join=${code}`, text = `Join my SkiPS group. Code: ${code}`
    set($('copied'), '')
    try {
      if (navigator.share) return await navigator.share({ title: 'SkiPS', text, url })
    } catch (e) {
      if (e.name === 'AbortError') return
    }
    copy(`${text}\n${url}`, t => set($('copied'), t))
  }
  $('leave').onclick = () => {
    set($('leavetext'), `Leave this group? Your position is removed for everyone${navigator.onLine ? '' : ' once you’re back online'}.`)
    $('leaveask').returnValue = ''
    $('leaveask').showModal()
  }
  $('leaveask').onclose = () => {
    if ($('leaveask').returnValue !== 'leave') return
    family.leave()
    asking = invite ? 'link' : 'new'
    party()
  }
  setInterval(party, 10000)
  if (family.group?.sharing) position.start()
  // An invite opened while the app is already up.
  addEventListener('hashchange', () => {
    const next = takeInvite()
    if (next === null) return
    invite = next
    // The link made a history entry of its own: step off it, then show the invite over whatever was open.
    pending = () => { render(); showInvite() }
    history.back()
  })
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
document.addEventListener('visibilitychange', () => { refresh(); showStatus(); followClock() })
setInterval(() => { refresh(); showStatus(); followClock() }, 10000)
addEventListener('online', () => refresh(true))
refresh()

history.replaceState({ s: 'explore', d: 0 }, '')
render()
party()
showInvite()

if ('serviceWorker' in navigator && (!['localhost', '127.0.0.1'].includes(location.hostname) || new URLSearchParams(location.search).has('sw')))
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('Offline use is unavailable:', e))

try {
  const { createMap } = await import('./map.js')
  map = await createMap($('map'), data, { dark: root.dataset.theme === 'dark', valley })
  hasMap = true
  map.setTheme(root.dataset.theme === 'dark')
  map.onPick(item => {
    if (nav || (shown !== 'explore' && shown !== 'route')) return
    // The second tap of a double tap on close lands on the map, which the sheet has just left.
    if (performance.now() - steppedBack < 500) return
    if (item.cells) { pickValley(item); return map.home(item) }
    to = item; anyway = false
    if (shown === 'explore') { from = ME; go('route') } else { if (from.me && !me) position.start(); plan() }
  })
  map.onPan(() => { if (nav && !nav.panned) following(false) })
  // Whatever was chosen while the map was loading.
  padding()
  showStatus()
  map.onMember(() => { if (['explore', 'route', 'nav'].includes(shown)) go('group') })
  party()
  if (nav) { map.showRoute(route, { fit: false }); map.startNav(); if (nav.t) steer() }
  else {
    if (me) map.setMe({ pos: me.pos, heading: me.course, accuracy: me.accuracy })
    if (shown === 'route') { drawn = null; plan() }
    else map.home(valley)
  }
} catch (e) {
  console.warn('No map:', e)
  note('')
  $('note').textContent = 'The map can’t be shown on this device. Search and steps still work.'
  $('tilt').disabled = true
}

// Everything that can wait until the screen is up.
setTimeout(() => { items(); ready = true; if (shown === 'explore') openSearch(); quietSave() }, 300)
addEventListener('online', quietSave)
