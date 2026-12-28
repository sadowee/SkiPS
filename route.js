// Pure routing and tracking logic: no map, no browser APIs.
const KY = 111320, KX = KY * Math.cos(46.56 * Math.PI / 180)
export const metres = (a, b) => Math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * KX)

const STEP = 20          // metres between points on a piste
const REACH = 1000       // furthest a place may be from a piste or lift
const SPEED = { novice: 4, easy: 5, intermediate: 6, advanced: 5, expert: 4 } // m/s, relaxed
const BACK = 3             // how much more a step back along the route counts than a step on
const BLACK = new Set(['advanced', 'expert'])
// Grid for finding neighbouring points: one number per CELL x CELL square.
const CELL = 80
const col = p => Math.floor(p[1] * KX / CELL), row = p => Math.floor(p[0] * KY / CELL), key = (x, y) => x * 1e5 + y
const walk = (d, climb) => d + Math.max(0, climb) * 6

function resample(line) {
  const out = [line[0]]
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], n = Math.max(1, Math.round(metres(a, b) / STEP))
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, a[2] + (b[2] - a[2]) * k / n])
  }
  return out
}

export function buildGraph(data) {
  const nodes = [], owner = [], edges = [], ways = [], stations = new Set()
  const add = (p, w) => { nodes.push(p); owner.push(w); edges.push([]); return nodes.length - 1 }

  for (const src of data.lifts) {
    const w = { ...src, type: 'lift' }, i = ways.push(w) - 1
    const a = add(src.line[0], i), b = add(src.line.at(-1), i)
    w.nodes = [a, b]; stations.add(a).add(b)
    const wait = src.kind === 'magic_carpet' ? 30 : 120, ride = src.min * 60
    edges[a].push({ to: b, sec: wait + ride, way: w, line: src.line })
    // Riding down is allowed where the lift takes passengers both ways, but skiing is preferred.
    const drop = src.line.at(-1)[2] - src.line[0][2]
    if (src.two) edges[b].push({ to: a, sec: wait + ride + (drop > 50 ? 600 : 0), way: w, line: [...src.line].reverse(), down: drop > 50 })
  }
  for (const src of data.pistes) {
    const w = { ...src, type: 'piste' }, i = ways.push(w) - 1, pts = resample(src.line)
    const ids = w.nodes = pts.map(p => add(p, i)), speed = SPEED[src.level] ?? 5
    for (let k = 1; k < ids.length; k++) {
      const d = metres(pts[k - 1], pts[k])
      if (!src.both) { edges[ids[k - 1]].push({ to: ids[k], sec: d / speed, way: w }); continue }
      // Heights are only good to a few metres, so take the slope over a longer stretch.
      const lo = Math.max(0, k - 4), hi = Math.min(pts.length - 1, k + 3)
      const slope = (pts[hi][2] - pts[lo][2]) / Math.max(1, (hi - lo) * STEP)
      const cost = s => s < -.03 ? d / speed : s < .02 ? d / 2 : walk(d, d * s) * 3
      edges[ids[k - 1]].push({ to: ids[k], sec: cost(slope), way: w })
      edges[ids[k]].push({ to: ids[k - 1], sec: cost(-slope), way: w })
    }
  }

  // Pistes and lifts that end or pass close together are joined by a short glide or walk.
  // This pair loop is most of the build time: flat arrays, and no Math.hypot, which is slow.
  const grid = new Map(), xs = new Float64Array(nodes.length), ys = new Float64Array(nodes.length)
  nodes.forEach((p, i) => {
    xs[i] = p[1] * KX; ys[i] = p[0] * KY
    const k = key(col(p), row(p)), at = grid.get(k)
    at ? at.push(i) : grid.set(k, [i])
  })
  // A station reaches 150 m, any other point 80 m at most.
  for (const [k, here] of grid) {
    const around = r => {
      const out = []
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) { const c = grid.get(k + dx * 1e5 + dy); if (c) out.push(c) }
      return out
    }
    const close = around(1), wide = here.some(i => stations.has(i)) && around(2)
    for (const i of here) {
      const p = nodes[i], station = stations.has(i)
      for (const c of station ? wide : close) for (const j of c) {
        const dx = xs[i] - xs[j], dy = ys[i] - ys[j], sq = dx * dx + dy * dy
        if (sq > 150 * 150 || owner[i] === owner[j]) continue
        const d = Math.sqrt(sq), n = station + stations.has(j)
        if (d <= [30, 80, 150][n]) edges[i].push({ to: j, sec: d < 3 ? 2 : 15 + walk(d, nodes[j][2] - p[2]) })
      }
    }
  }
  return { nodes, edges, ways, owner, grid }
}

/** Where a piste, lift, place or GPS position joins the network: [{ node, sec, at? }], empty if too far away. */
export function pointsFor(graph, item) {
  if (item.id) {
    const w = graph.ways.find(w => w.id === item.id)
    const top = w.type === 'lift' ? w.nodes[0] : w.nodes.reduce((a, b) => graph.nodes[b][2] > graph.nodes[a][2] ? b : a)
    return [{ node: top, sec: 0 }]
  }
  // Search the grid ring by ring, until it covers everything that can still count.
  const near = [], cx = col(item.at), cy = row(item.at)
  let min = Infinity
  for (let r = 0; (r - 1) * CELL < Math.min(min, REACH) + 300; r++)
    for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y += Math.abs(x - cx) === r ? 1 : 2 * r || 1)
      for (const node of graph.grid.get(key(x, y)) ?? []) {
        const p = graph.nodes[node], d = metres(p, item.at)
        near.push({ node, d, climb: Math.abs(p[2] - (item.at[2] ?? p[2])) })
        if (d < min) min = d
      }
  // A skier on a piste stays on it. From a village or hut, people walk a bit to a better lift or piste.
  const more = item.kind || min > 60 ? 300 : 60
  return min > REACH ? [] : near.filter(n => n.d <= min + more).sort((a, b) => a.node - b.node).map(n => ({ node: n.node, sec: walk(n.d, n.climb), at: item.at }))
}

// Nearest point of a lift's line: metres off and along it, the vertex after it and the height there.
function project(line, pos) {
  let best = { off: Infinity }, run = 0
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], dx = (b[1] - a[1]) * KX, dy = (b[0] - a[0]) * KY, len = dx * dx + dy * dy
    const x = (pos[1] - a[1]) * KX, y = (pos[0] - a[0]) * KY
    const t = len ? Math.min(1, Math.max(0, (x * dx + y * dy) / len)) : 0, off = Math.hypot(t * dx - x, t * dy - y)
    if (off < best.off) best = { off, along: run + t * Math.sqrt(len), i, h: a[2] + (b[2] - a[2]) * t }
    run += Math.sqrt(len)
  }
  best.total = run
  return best
}

/** Which lift the skier is sitting on, told by positions alone: phones often give no course. */
// shortcut: riding down a two-way lift is not noticed; it looks like skiing under it, so telling them apart needs speed or height.
export function createRider() {
  const trail = []
  let now = null
  return {
    add({ pos, accuracy }) {
      if (accuracy > 150) return
      now = { pos, reach: Math.max(30, Math.min(accuracy || 0, 60)) }
      // Standing still must not push the ride out of the short trail.
      if (!trail.length || metres(trail.at(-1).pos, pos) >= 10) { trail.push(now); if (trail.length > 30) trail.shift() }
    },
    /** The ride as a place findRoute can start from, or null. `prefer`: lifts that win over a closer one. */
    on(graph, prefer = []) {
      let best = null
      for (const way of graph.ways) {
        if (way.type !== 'lift' || !now) continue
        // Most lifts are nowhere near: a box round each says so cheaply. .001 degrees is past the furthest reach.
        const [south, west, north, east] = way.box ??= [0, 1].flatMap((_, hi) => [0, 1].map(j => Math[hi ? 'max' : 'min'](...way.line.map(p => p[j])) + (hi ? .001 : -.001)))
        const [lat, lon] = now.pos
        if (lat < south || lat > north || lon < west || lon > east) continue
        const here = project(way.line, now.pos), left = here.total - here.along
        // At the top station the ride is over.
        if (here.off > now.reach || left < 30) continue
        let low = here.along, lowH = here.h, off = here.off, odd = 0
        const seen = [now.pos]
        for (let i = trail.length - 1; i >= 0; i--) {
          if (trail[i] === now) continue
          const p = project(way.line, trail[i].pos)
          // One stray fix is noise, two in a row are not.
          if (p.off > trail[i].reach || p.along > low + 15) { if (odd++) break; continue }
          odd = 0
          if (p.along < low) { low = p.along; lowH = p.h }
          off += p.off; seen.push(trail[i].pos)
        }
        // It must have climbed too: beside a flat or dipping stretch a skier can be going the lift's way.
        if (seen.length < 3 || here.along - low < 50 || here.h - lowH < 3) continue
        const score = prefer.includes(way.id) ? -1 : off / seen.length
        if (!best || score < best.score) best = { score, way, here, left, seen, mean: off / seen.length }
      }
      if (!best) return null
      const { way, here, left, seen, mean } = best
      // How much further these positions are from a route than from the lift: whether it can explain them too.
      const strays = line => seen.reduce((t, p) => t + project(line, p).off, 0) / seen.length - mean
      return { node: way.nodes[1], sec: way.min * 60 * left / here.total, ride: { way, line: [[now.pos[0], now.pos[1], here.h], ...way.line.slice(here.i)], strays } }
    },
  }
}

export function findRoute(graph, from, to, { avoidBlack = false, closed } = {}) {
  const { nodes, edges, ways, owner } = graph, heap = [], prev = new Array(nodes.length)
  const best = new Float64Array(nodes.length).fill(Infinity)
  // A fun slope is no way through: only one the route starts or ends on is used, told by the nearest point of each end.
  const park = w => `${w.v}|${w.name ?? w.id}`
  const mine = new Set([from, to].filter(l => l.length).map(l => park(ways[owner[l.reduce((a, b) => b.sec < a.sec ? b : a).node]])))
  const shut = closed?.size || ways.some(w => w.park) ? ways.map(w => closed?.has(w.id) || (w.park && !mine.has(park(w)))) : null
  const push = e => {
    let i = heap.push(e) - 1
    while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p }
  }
  const pop = () => {
    const top = heap[0], last = heap.pop()
    if (heap.length) {
      heap[0] = last
      for (let i = 0; ;) {
        let c = 2 * i + 1
        if (c >= heap.length) break
        if (heap[c + 1]?.[0] < heap[c][0]) c++
        if (heap[i][0] <= heap[c][0]) break
        ;[heap[c], heap[i]] = [heap[i], heap[c]]; i = c
      }
    }
    return top
  }
  const relax = (n, sec, via) => { if (sec < best[n]) { best[n] = sec; prev[n] = via; push([sec, n]) } }
  // Someone already on the lift they are heading for has its top to go to, not its bottom.
  const on = from[0]?.ride?.way
  if (on && to.some(t => !t.at && t.node === on.nodes[0])) to = [{ node: on.nodes[1], sec: 0 }]
  const goal = new Map(to.map(t => [t.node, t.sec]))
  let end = null, total = Infinity
  for (const f of from) relax(f.node, f.sec, null)
  while (heap.length) {
    const [sec, n] = pop()
    if (sec >= total) break
    if (sec > best[n]) continue
    if (goal.has(n) && sec + goal.get(n) < total) { total = sec + goal.get(n); end = n }
    for (const e of edges[n]) {
      if (avoidBlack && BLACK.has(e.way?.level)) continue
      // A point on a closed way is only a place to start or end at, reached on foot from an open one.
      if (shut && (e.way ? shut[owner[n]] : shut[owner[e.to]] && !goal.has(e.to))) continue
      relax(e.to, sec + e.sec, { n, e })
    }
  }
  if (end === null) return null
  const hops = []
  for (let n = end, v; (v = prev[n]); n = v.n) hops.unshift(v)
  const start = hops.length ? hops[0].n : end
  return describe(nodes, hops, start, total, from.find(f => f.node === start), to.find(t => t.node === end))
}

const sameWay = (a, b) => a.type === b.type && a.name === b.name && (a.name || a.ref === b.ref) && a.level === b.level && a.park === b.park && !a.down === !b.down && (a.type !== 'lift' || a.id === b.id)

// Metres skied on each way a step covers, the ways in the order they are travelled.
function join(step, on) {
  for (const [id, m] of on) step.on.set(id, (step.on.get(id) ?? 0) + m)
  return step.on
}

/** The first closed lift or piste the steps run over: its id, or undefined. */
export const firstClosed = (steps, closed) => steps.flatMap(s => [...s.on.keys()]).find(id => closed.has(id))

/** Nobody has a status for this step: the lift itself, or 200 m or more skied on such pistes, so tiny links don't count. */
export function isUnknown(step, unknown) {
  if (!unknown?.size || step.type === 'walk') return false
  if (step.type === 'lift') return unknown.has(step.id)
  let m = 0
  for (const [id, on] of step.on) if (unknown.has(id)) m += on
  return m >= 200
}

function describe(nodes, hops, start, sec, first, last) {
  // Places and GPS positions are off the network: add the walk to and from it.
  const spot = (p, n) => [...p.slice(0, 2), p[2] ?? nodes[n][2]]
  const ride = first?.ride
  if (ride) hops = [{ e: { line: ride.line, sec: first.sec, way: ride.way } }, ...hops]
  if (first?.at) hops = [{ e: { line: [null, nodes[start]], sec: first.sec } }, ...hops]
  if (last?.at) hops = [...hops, { e: { line: [null, spot(last.at, last.node)], sec: last.sec } }]
  const line = [[...(ride ? ride.line[0] : first?.at ? spot(first.at, start) : nodes[start]), 0]], levels = new Set()
  let steps = [], at = 0
  for (const { e } of hops) {
    const from = at
    for (const p of e.line?.slice(1) ?? [nodes[e.to]]) { at += metres(line.at(-1), p); line.push([p[0], p[1], p[2], at]) }
    const w = e.way
    if (w?.level) levels.add(w.level)
    const s = { type: w?.type ?? 'walk', id: w?.id, on: new Map(w ? [[w.id, at - from]] : []), name: w?.name, ref: w?.ref, level: w?.level, park: w?.park, kind: w?.kind, down: e.down, from, to: at, sec: e.sec }
    const last = steps.at(-1)
    if (last && sameWay(last, s)) { last.to = at; last.sec += s.sec; join(last, s.on) } else steps.push(s)
  }
  // Fold stretches too short to notice into the next step. Lifts and black runs always stay visible.
  const minor = s => s.type !== 'lift' && !BLACK.has(s.level) && s.to - s.from < 80
  const out = []
  let held = null
  for (const s of steps) {
    if (held) { s.from = held.from; s.sec += held.sec; s.on = join(held, s.on); held = null }
    const last = out.at(-1)
    if (last && sameWay(last, s)) { last.to = s.to; last.sec += s.sec; join(last, s.on) }
    else if (minor(s)) held = s
    else out.push(s)
  }
  if (held) { const last = out.at(-1); if (last) { last.to = held.to; last.sec += held.sec; join(last, held.on) } else if (held.to > 0) out.push(held) }
  return { sec, metres: at, line, steps: out, levels, ride: ride?.way }
}

/** Nearest point of the route: { at: metres along it, off: metres away from it }. `at` is the previous answer. */
export function locate(line, pos, at) {
  const y = pos[0] * KY, x = pos[1] * KX
  const search = (lo, hi) => {
    let best = { at, off: Infinity, score: Infinity }
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i]
      if (b[3] < lo || a[3] > hi) continue
      const ax = a[1] * KX, ay = a[0] * KY, dx = b[1] * KX - ax, dy = b[0] * KY - ay, len = dx * dx + dy * dy
      const t = len ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / len)) : 0
      const off = Math.hypot(ax + t * dx - x, ay + t * dy - y), pt = a[3] + t * (b[3] - a[3])
      // Pistes often run beside the lift just ridden, so prefer the spot closest to where the skier was.
      // Going back counts for more, or a piste running back under a lift drags the skier down the lift.
      const score = off + (pt > at ? pt - at : (at - pt) * BACK) * .1
      if (score < best.score) best = { at: pt, off, score }
    }
    return best
  }
  const near = search(at - 60, at + 600)
  return near.off <= 60 ? near : search(at - 60, Infinity)
}

/** Neighbouring pistes under one sign, as one leg: same level and number, or without a number the same name. A closed and an open one stay apart. */
export function mergeSteps(steps, closed = () => false) {
  const out = []
  let longest
  for (const s of steps) {
    const last = out.at(-1)
    if (last?.type === 'piste' && s.type === 'piste' && last.level === s.level && last.park === s.park && last.ref === s.ref
      && (s.ref || last.name === s.name) && closed(last) === closed(s)) {
      if (s.to - s.from > longest) { longest = s.to - s.from; if (s.ref) last.name = s.name }
      last.to = s.to; last.sec += s.sec; join(last, s.on)
    } else {
      out.push({ ...s, on: new Map(s.on) })
      longest = s.to - s.from
    }
  }
  return out
}
