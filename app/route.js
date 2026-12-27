// Pure routing and tracking logic: no map, no browser APIs.
const KY = 111320, KX = KY * Math.cos(46.56 * Math.PI / 180)
export const metres = (a, b) => Math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * KX)

const STEP = 20          // metres between points on a piste
const REACH = 1000       // furthest a place may be from a piste or lift
const SPEED = { novice: 4, easy: 5, intermediate: 6, advanced: 5, expert: 4 } // m/s, relaxed
const BLACK = new Set(['advanced', 'expert'])
const walk = (d, climb) => d + Math.max(0, climb) * 6

function resample(line) {
  const out = [line[0]]
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], n = Math.max(1, Math.round(metres(a, b) / STEP))
    for (let k = 1; k <= n; k++) out.push(a.map((v, j) => v + (b[j] - v) * k / n))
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
  const CELL = 150, grid = new Map(), key = (x, y) => x * 1e5 + y
  const cell = p => [Math.floor(p[1] * KX / CELL), Math.floor(p[0] * KY / CELL)]
  nodes.forEach((p, i) => { const k = key(...cell(p)); grid.has(k) ? grid.get(k).push(i) : grid.set(k, [i]) })
  nodes.forEach((p, i) => {
    const [cx, cy] = cell(p)
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const j of grid.get(key(x, y)) ?? []) {
      if (owner[i] === owner[j]) continue
      const d = metres(p, nodes[j]), n = stations.has(i) + stations.has(j)
      if (d <= [30, 80, 150][n]) edges[i].push({ to: j, sec: d < 3 ? 2 : 15 + walk(d, nodes[j][2] - p[2]) })
    }
  })
  return { nodes, edges, ways, owner }
}

/** Where a piste, lift, place or GPS position joins the network: [{ node, sec, at? }], empty if too far away. */
export function pointsFor(graph, item) {
  if (item.id) {
    const w = graph.ways.find(w => w.id === item.id)
    const top = w.type === 'lift' ? w.nodes[0] : w.nodes.reduce((a, b) => graph.nodes[b][2] > graph.nodes[a][2] ? b : a)
    return [{ node: top, sec: 0 }]
  }
  const near = graph.nodes.map((p, node) => ({ node, d: metres(p, item.at), climb: Math.abs(p[2] - (item.at[2] ?? p[2])) }))
  const min = near.reduce((m, n) => Math.min(m, n.d), Infinity)
  // A skier on a piste stays on it. From a village or hut, people walk a bit to a better lift or piste.
  const more = item.kind || min > 60 ? 300 : 60
  return min > REACH ? [] : near.filter(n => n.d <= min + more).map(n => ({ node: n.node, sec: walk(n.d, n.climb), at: item.at }))
}

export function findRoute(graph, from, to, { avoidBlack = false } = {}) {
  const { nodes, edges } = graph, best = new Map(), prev = new Map(), heap = []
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
  const relax = (n, sec, via) => { if (sec < (best.get(n) ?? Infinity)) { best.set(n, sec); prev.set(n, via); push([sec, n]) } }
  const goal = new Map(to.map(t => [t.node, t.sec]))
  let end = null, total = Infinity
  for (const f of from) relax(f.node, f.sec, null)
  while (heap.length) {
    const [sec, n] = pop()
    if (sec >= total) break
    if (sec > best.get(n)) continue
    if (goal.has(n) && sec + goal.get(n) < total) { total = sec + goal.get(n); end = n }
    for (const e of edges[n]) if (!(avoidBlack && BLACK.has(e.way?.level))) relax(e.to, sec + e.sec, { n, e })
  }
  if (end === null) return null
  const hops = []
  for (let n = end, v; (v = prev.get(n)); n = v.n) hops.unshift(v)
  const start = hops.length ? hops[0].n : end
  return describe(nodes, hops, start, total, from.find(f => f.node === start), to.find(t => t.node === end))
}

const sameWay = (a, b) => a.type === b.type && a.name === b.name && (a.name || a.ref === b.ref) && a.level === b.level && (a.type !== 'lift' || a.id === b.id)

function describe(nodes, hops, start, sec, first, last) {
  // Places and GPS positions are off the network: add the walk to and from it.
  const spot = (p, n) => [...p.slice(0, 2), p[2] ?? nodes[n][2]]
  if (first?.at) hops = [{ e: { line: [null, nodes[start]], sec: first.sec } }, ...hops]
  if (last?.at) hops = [...hops, { e: { line: [null, spot(last.at, last.node)], sec: last.sec } }]
  const line = [[...(first?.at ? spot(first.at, start) : nodes[start]), 0]], levels = new Set()
  let steps = [], at = 0
  for (const { e } of hops) {
    const from = at
    for (const p of e.line?.slice(1) ?? [nodes[e.to]]) { at += metres(line.at(-1), p); line.push([p[0], p[1], p[2], at]) }
    const w = e.way
    if (w?.level) levels.add(w.level)
    const s = { type: w?.type ?? 'walk', id: w?.id, name: w?.name, ref: w?.ref, level: w?.level, kind: w?.kind, down: e.down, from, to: at, sec: e.sec }
    const last = steps.at(-1)
    if (last && sameWay(last, s)) { last.to = at; last.sec += s.sec } else steps.push(s)
  }
  // Fold stretches too short to notice into the next step. Lifts and black runs always stay visible.
  const minor = s => s.type !== 'lift' && !BLACK.has(s.level) && s.to - s.from < 80
  const out = []
  let held = null
  for (const s of steps) {
    if (held) { s.from = held.from; s.sec += held.sec; held = null }
    const last = out.at(-1)
    if (last && sameWay(last, s)) { last.to = s.to; last.sec += s.sec }
    else if (minor(s)) held = s
    else out.push(s)
  }
  if (held) { const last = out.at(-1); if (last) { last.to = held.to; last.sec += held.sec } else if (held.to > 0) out.push(held) }
  return { sec, metres: at, line, steps: out, levels }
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
      const score = off + Math.abs(pt - at) * .1
      if (score < best.score) best = { at: pt, off, score }
    }
    return best
  }
  const near = search(at - 60, at + 600)
  return near.off <= 60 ? near : search(at - 60, Infinity)
}
