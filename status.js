// Which lifts and pistes are open, from Open Data Hub (CC0). Nothing about the user is sent.
import { isUnknown } from './route.js'

const URL = 'https://tourism.api.opendatahub.com/v1/ODHActivityPoi?source=dss&fields=Id,IsOpen,Active&pagesize=2000'
const KEY = 'skips-status'

/** Official answer to Map("lift:3_331" -> open). Throws on anything that is not a whole, believable answer. */
function parse({ Items, TotalResults }) {
  const valid = Items.filter(i => typeof i?.Id === 'string' && typeof i.IsOpen === 'boolean')
  // shortcut: one page only; once the official list passes 2000 records this rejects it and paging is needed.
  if (valid.length < 500 || Items.length < TotalResults) throw new Error('implausible status answer')
  const open = new Map()
  for (const i of valid) {
    const id = /:((?:lift|slope):\d+_\w+)$/.exec(i.Id)?.[1]
    if (id && i.Active !== false) open.set(id, i.IsOpen)
  }
  return open
}

// The one place that decides how old a status may be: yesterday's still counts, anything older closes nothing.
export function outdated(checked, now = Date.now()) {
  const yesterday = new Date(now)
  yesterday.setHours(0, 0, 0, 0)
  yesterday.setDate(yesterday.getDate() - 1)
  return checked < yesterday.getTime()
}

export function readStatus(data, open, checked) {
  const closed = new Set(), unknown = new Set(), valleys = new Map()
  for (const [id, isOpen] of open) {
    const [, kind, v] = /^(\w+):(\d+)_/.exec(id)
    if (v === '0') continue
    if (!valleys.has(v)) valleys.set(v, { lifts: [0, 0], pistes: [0, 0] })
    const count = valleys.get(v)[kind === 'lift' ? 'lifts' : 'pistes']
    count[0] += isOpen; count[1]++
  }
  for (const [kind, ways] of [['lift', data.lifts], ['slope', data.pistes]]) for (const w of ways) {
    const known = (w.dss ?? []).map(id => open.get(`${kind}:${id}`)).filter(o => o !== undefined)
    if (!known.length) unknown.add(w.id)
    // Records that disagree never read as open: a run or lift is then unknown. An outline is closed, so no shortcut
    // leads across a closed run; an open run inside it has its own line.
    else if (known.includes(false)) (w.area || !known.includes(true) ? closed : unknown).add(w.id)
  }
  const nothing = new Set()
  // Asked at every read: an app left open outlives its status.
  return { get closed() { return outdated(checked) ? nothing : closed }, get unknown() { return outdated(checked) ? nothing : unknown }, get old() { return outdated(checked) }, valleys, checked }
}

// What the signs call a piste; nothing for one without name and number.
function sign({ name, ref }) {
  if (!name) return ref && `piste ${ref}`
  // "Furcia 12 A" already carries its number, 12A.
  const words = name.toLowerCase().split(' '), r = ref?.toLowerCase()
  return !r || words.some((w, i) => w === r || w + words[i + 1] === r) ? name : `${name} ${ref}`
}

/**
 * "Status unknown: ..." for the lifts and signposted pistes on the way, or ''. `piece` finds a piste by id,
 * `liftLabel` names a lift step, `dest` is the destination as a step, if it is a lift or piste.
 */
export function unknownNote(steps, unknown, { piece, liftLabel, dest }) {
  const found = new Map()
  for (const s of dest ? [...steps, dest] : steps) {
    if (!isUnknown(s, unknown)) continue
    if (s.type === 'lift') { found.set(s.id, { lift: true, label: liftLabel(s) }); continue }
    if (s === dest && !s.name && !s.ref) { found.set(s, { label: 'this piste' }); continue }
    // A step goes by its first piece: name the pieces nobody checked, each by its own sign.
    const signs = new Map()
    for (const [id, m] of s.on) if (unknown.has(id)) {
      const label = sign(piece(id))
      if (label) signs.set(label, (signs.get(label) ?? 0) + m)
    }
    if ([...signs.values()].reduce((a, b) => a + b, 0) < 200) continue
    for (const [label, m] of signs) if (m >= 50) found.set(label, { label })
  }
  if (!found.size) return ''
  const all = [...found.values()], labels = all.map(f => f.label)
  const count = (lift, word) => { const n = all.filter(f => Boolean(f.lift) === lift).length; return n ? `${n} ${word}${n === 1 ? '' : 's'}` : '' }
  // Names for one or two; counts from three on, or when two would read the same.
  const what = all.length < 3 && new Set(labels).size === all.length ? labels : [count(true, 'lift'), count(false, 'piste')].filter(Boolean)
  return `Status unknown: ${what.join(', ')}`
}

export function createStatus(data) {
  let changed = () => {}
  const status = {
    value: null,
    onChange(fn) { changed = fn },
    async load() {
      try {
        const res = await fetch(URL, { signal: AbortSignal.timeout(10000), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' })
        if (!res.ok) return false
        const open = parse(await res.json()), checked = Date.now()
        status.value = readStatus(data, open, checked)
        try { localStorage.setItem(KEY, JSON.stringify({ checked, open: [...open] })) } catch {}
        changed(status.value)
        return true
      } catch { return false }
    },
  }
  try {
    const { open, checked } = JSON.parse(localStorage.getItem(KEY))
    if (open.length) status.value = readStatus(data, new Map(open), checked)
  } catch {}
  return status
}
