// What can be searched, what it is called and in which order it is listed. No map, no browser APIs.
import { metres } from './route.js'

export const CLS = { novice: 'easy', easy: 'easy', intermediate: 'intermediate', advanced: 'advanced', expert: 'advanced' }
export const LEVEL = { easy: 'blue', intermediate: 'red', advanced: 'black' }
export const LIFT = { gondola: ['gondola', 'Gondola'], cable_car: ['gondola', 'Cable car'], funicular: ['gondola', 'Funicular'], mixed_lift: ['gondola', 'Mixed lift'], chair_lift: ['chair', 'Chairlift'], platter: ['drag', 'Drag lift'], drag_lift: ['drag', 'Drag lift'], 't-bar': ['drag', 'T-bar'], rope_tow: ['drag', 'Rope tow'], magic_carpet: ['drag', 'Moving carpet'] }
export const PLACE = { village: ['quiet', 'town', 'Village'], hamlet: ['quiet', 'town', 'Hamlet'], pass: ['quiet', 'peak', 'Mountain pass'], hut: ['hut', 'hut', 'Mountain hut'], food: ['hut', 'hut', 'Food and drink'] }
// Big lifts first under their village.
const SIZE = ['cable_car', 'gondola', 'mixed_lift', 'funicular', 'chair_lift', 'platter', 'drag_lift', 't-bar', 'rope_tow', 'magic_carpet']

const SHORT = { 1: 'Cortina d’Ampezzo', 7: '3 Peaks', 9: 'San Martino, Passo Rolle' }
export const valleyName = v => SHORT[v.id] ?? v.name.replace(' / ', ', ')
export const cap = s => s[0].toUpperCase() + s.slice(1)
export const liftKind = w => LIFT[w.kind]
export const title = w => w.me ? 'Your location'
  : w.name ?? (w.kind in LIFT ? liftKind(w)[1] : w.ref ? `Piste ${w.ref}` : w.park ? 'Fun slope' : w.level ? `Unnamed ${LEVEL[CLS[w.level]]} piste` : 'Walk')
export const plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ' ')
export const pisteKey = p => `${p.v}|${p.name ?? p.ref ?? p.id}|${p.level}|${p.park ?? ''}`

/**
 * The village each lift belongs to: Map(lift -> { place, top }). By its bottom station, within 650 m of a village
 * (Selva's Dantercëpies gondola starts 605 m from its village point) or 300 m of a hamlet; failing that, `top`:
 * its top station within 300 m.
 */
export function villages(lifts, places) {
  const of = kind => places.filter(p => p.kind === kind), V = of('village'), H = of('hamlet'), out = new Map()
  const nearest = (list, at, max) => list.reduce((best, place) => { const d = metres(place.at, at); return d <= max && !(best?.d <= d) ? { place, d } : best }, null)?.place
  for (const lift of lifts) {
    const [bottom, top] = [lift.line[0], lift.line.at(-1)].sort((a, b) => a[2] - b[2])
    const below = nearest(V, bottom, 650) ?? nearest(H, bottom, 300), place = below ?? nearest([...V, ...H], top, 300)
    if (place) out.set(lift, { place, top: !below })
  }
  return out
}

/** Everything that can be found. `places` are those of data.places a route can reach. */
export function buildIndex(data, places) {
  const valleys = new Map(data.valleys.map(v => [v.id, v])), home = villages(data.lifts, places), of = new Map()
  // A piste is mapped in several pieces: list it once, by the piece that starts highest.
  const pistes = new Map()
  for (const p of data.pistes) if (p.name || p.ref || p.park) {
    const k = pisteKey(p), old = pistes.get(k) ?? { top: p, ids: [], alt: new Set() }
    pistes.set(k, old)
    old.ids.push(p.id)
    if (p.alt) old.alt.add(p.alt)
    if (p.line[0][2] > old.top.line[0][2]) old.top = p
  }
  const all = [
    ...places.map(item => ({ item, ids: [] })),
    ...data.lifts.filter(l => l.name).map(item => ({ item, ids: [item.id], alt: item.alt })),
    ...[...pistes.values()].map(p => ({ item: p.top, ids: p.ids, alt: [...p.alt].join(' ') })),
  ]
  const index = all.map(({ item, ids, alt = item.alt }) => {
    const name = title(item), v = valleys.get(item.v), where = v ? valleyName(v) : '', h = home.get(item)
    const what = item.park ? 'Fun slope' : item.level ? `${cap(LEVEL[CLS[item.level]])} piste` : item.kind in LIFT ? liftKind(item)[1] : PLACE[item.kind]?.[2] ?? ''
    // The valley is left out where the village's name already says it.
    const about = h ? [`${what} ${h.top ? 'to' : 'from'} ${h.place.name}`, ...where && !plain(h.place.name).includes(plain(where.split(',')[0])) ? [where] : []].join(', ')
      : where ? `${what}, ${where}` : what
    const entry = {
      item, ids, alt, name, about, id: `${name}|${item.level ?? item.kind}|${item.v}`, plainName: plain(name),
      key: plain(`${name} ${alt ?? ''} ${item.ref ?? ''} ${about} ${where}`),
      cat: item.level ? 'piste' : item.kind in LIFT ? 'lift' : item.kind === 'hut' || item.kind === 'food' ? 'hut' : 'place',
    }
    if (h) of.set(h.place, [...of.get(h.place) ?? [], entry])
    return entry
  })
  for (const i of index) if (of.has(i.item)) i.lifts = of.get(i.item)
  return index
}

/**
 * The entries matching every typed word, in any order: those of the chosen valley first, then those with every word in the name, then by how the name
 * starts, then nearest. A village typed by its name leads, followed by its lifts, big ones first.
 */
export function search(index, query, { valley, far, kind = '' }) {
  const words = plain(query).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const rank = i => i.plainName.startsWith(words[0]) ? 0 : i.plainName.includes(' ' + words[0]) ? 1 : i.plainName.includes(words[0]) ? 2 : 3
  // Words found only in the second line count for less: "col alt" is not every "Col" in Alta Badia.
  const named = i => words.every(w => i.plainName.includes(w)) ? 0 : 1
  const found = index.filter(i => words.every(w => i.key.includes(w)))
    .map(i => [i.item.v === valley ? 0 : 1, named(i), rank(i), far(i), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]).map(f => f[4])
  const lead = found.find(i => i.lifts && [i.plainName, plain(i.alt ?? '')].some(n =>
    words.every(w => n.includes(w)) && words.some(w => n.startsWith(w) || n.includes(' ' + w))))
  const first = lead ? [lead, ...[...lead.lifts].sort((a, b) => SIZE.indexOf(a.item.kind) - SIZE.indexOf(b.item.kind) || far(a) - far(b))] : []
  return [...new Set([...first, ...found])].filter(i => !kind || i.cat === kind).slice(0, 40)
}
