import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { buildGraph, findRoute, metres, pointsFor } from '../app/route.js'
import { readStatus } from '../app/status.js'

const at = p => new URL(p, import.meta.url)
const data = JSON.parse(readFileSync(at('../app/data.json')))
const official = JSON.parse(readFileSync(at('official.json'))) // written by tools/build.py
const [[south, west], [north, east]] = data.bounds
const all = [...data.lifts, ...data.pistes, ...data.places], ids = new Set(data.valleys.map(v => v.id))
const inside = p => p[0] >= south && p[0] <= north && p[1] >= west && p[1] <= east

test('12 valleys, and everything belongs to one of them', () => {
  assert.deepEqual(data.valleys.map(v => v.id), Array.from({ length: 12 }, (_, i) => String(i + 1)))
  assert.deepEqual(all.filter(x => !ids.has(x.v)).map(x => x.id ?? x.name), [])
})

test('coordinates lie inside the bounds', () => {
  for (const x of [...data.lifts, ...data.pistes]) assert.ok(x.line.every(inside), `${x.id}`)
  for (const p of data.places) assert.ok(inside(p.at), p.name)
})

// Distance from a point to a line, segment by segment.
function off(p, line) {
  let best = Infinity
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], n = Math.max(1, Math.ceil(metres(a, b) / 20))
    for (let k = 0; k <= n; k++) best = Math.min(best, metres(p, [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]))
  }
  return best
}

test('no official record is attached far from where it is', () => {
  const nearest = new Map()
  for (const [kind, list] of [['lift', data.lifts], ['slope', data.pistes]]) for (const x of list) for (const id of x.dss ?? []) {
    const key = `${kind}:${id}`, c = official[key]
    assert.ok(c, `${key} is not in official.json`)
    if (!c.length) continue // matched by hand or by exact name: tools/build.py says which
    let d = Infinity
    for (let i = 0; i < c.length; i += 2) d = Math.min(d, off([c[i], c[i + 1]], x.line))
    nearest.set(key, Math.min(d, nearest.get(key) ?? Infinity))
  }
  assert.deepEqual([...nearest].filter(([k, d]) => d > (k.startsWith('lift') ? 500 : 610)), [])
})

// Official records that found their line, per valley 1 to 12, when this was written.
const FLOOR = {
  lifts: [34, 32, 47, 76, 49, 22, 28, 34, 20, 24, 21, 23],
  pistes: [78, 50, 90, 165, 71, 38, 66, 74, 33, 45, 54, 46],
}

test('matching does not get worse', () => {
  for (const [kind, floor] of Object.entries(FLOOR)) {
    const got = new Set(data[kind].flatMap(x => x.dss ?? []))
    floor.forEach((n, i) => {
      const have = [...got].filter(id => id.startsWith(`${i + 1}_`)).length
      assert.ok(have >= n, `valley ${i + 1} ${kind}: ${have} < ${n}`)
    })
  }
})

test('matches that were wrong or missed once stay right', () => {
  const dss = id => [...data.lifts, ...data.pistes].find(x => x.id === id).dss
  assert.deepEqual(dss(143758047), ['2_292'])   // Ried gondola, not the valley train
  assert.deepEqual(dss(25999818), ['7_551'])    // Rotwand, not Rotwandwiesen
  assert.deepEqual(dss(54237694), ['7_552'])
  assert.deepEqual(dss(20922149), ['3_351'])    // Sponata chair, not the ski bus
  assert.deepEqual(dss(32151007), ['3_215728']) // La Baita - Pralongià, found by its whole name
})

// Each line was once attached to records of other runs, or to the wrong one of two.
const ONCE_WRONG = {
  32150681: '3_805336213', 30074448: '6_215784', 444527348: '3_215667', 474419905: '3_215667',
  837250287: '4_2670567 5_216033', 1337140560: '4_2670567 5_216033', 30075928: '3_215709', 58230678: '9_216263',
  32196965: '4_216112', 32558799: '4_216114', 32200060: '3_215720', 1107322387: '3_215722',
  32123154: '6_612505', 1122492145: '6_65186381', 51997472: '6_65186381',
  58178098: '9_216282', 58178116: '9_216283', 202673289: '9_216266', 1024634309: '9_216267',
  1580241665: '2_3279', 106092217: '2_1778593535', 746140005: '8_184922', 904548210: '8_40572335',
  678450750: '4_216140', 48800393: '3_215736 3_609792', 32150679: '3_215733', 144922214: '1_215898', 1131551147: '',
  49358896: '1_215848 1_30683525', 99343073: '', 767865776: '', 374172319: '1_215923', 329615097: '5_182269', 30075934: '3_215752', 30075938: '3_215731', 913615878: '',
}

test('pistes carry only their own records', () => {
  for (const [id, want] of Object.entries(ONCE_WRONG)) {
    const p = data.pistes.find(p => p.id === Number(id))
    assert.equal((p.dss ?? []).join(' '), want, `${id} ${p.name}`)
  }
})

// A rough copy of exact() in tools/build.py: whole names, "Verbindung" and its likes as one word.
const whole = s => s.replace(/\(.*?\)/g, '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
  .replace(/ß/g, 'ss').normalize('NFKD').replace(/\p{M}/gu, '')
  .replace(/\b(verbindungspiste|verbindung|collegamento|raccordo)\b/g, 'link').replace(/[^a-z0-9]/g, '')

test('a piece named like one of its records carries none named otherwise', () => {
  const names = JSON.parse(readFileSync(at('names.json'))) // the official titles, written by tools/build.py
  const bad = data.pistes.filter(p => {
    if (!p.name || !p.dss || p.id === 48800393) return false // one line, two official runs: also Pralongià - San Cassiano
    const same = p.dss.filter(i => names[i].some(n => whole(n) === whole(p.name)))
    return same.length > 0 && same.length < p.dss.length
  })
  assert.deepEqual(bad.map(p => `${p.id} ${p.name}: ${p.dss}`), [])
})

test('the data stays small', () => assert.ok(statSync(at('../app/data.json')).size < 3e6))

test('every map cell of every valley exists', () => {
  for (const v of data.valleys) {
    assert.ok(v.cells.length, v.name)
    for (const c of v.cells) {
      const [x, y] = c.split('-')
      for (const f of [`map/12/${c}.bin`, `terrain/12/${x}/${y}.png`]) assert.ok(existsSync(at(`../app/${f}`)), `${v.name}: ${f}`)
    }
  }
})

const granRisa = data.pistes.filter(p => p.name === 'Gran Risa' && p.v === '3')

test('every piece of Gran Risa, outline included, has its official id', () => {
  assert.ok(granRisa.length > 1)
  assert.deepEqual(granRisa.filter(p => String(p.dss) !== '3_215726').map(p => p.id), [])
})

test('with Gran Risa closed, no route in Alta Badia uses any piece of it', () => {
  const open = new Map(Object.keys(official).map(k => [k, k !== 'slope:3_215726']))
  const { closed } = readStatus(data, open, Date.now()), graph = buildGraph(data), gone = new Set(granRisa.map(p => p.id))
  for (const id of gone) assert.ok(closed.has(id), `${id} is not closed`)
  // From the top of every Alta Badia lift to its bottom and to every other: each search floods the whole valley.
  const lifts = data.lifts.filter(l => l.v === '3')
  const ends = [...lifts, ...granRisa].map(w => pointsFor(graph, w))
  for (const from of lifts.map(l => pointsFor(graph, l))) for (const to of ends) {
    for (const s of findRoute(graph, from, to, { closed })?.steps ?? []) assert.ok(!gone.has(s.id), `route over ${s.id}`)
  }
})

test('touching pieces of one name and number are not left mixed', () => {
  const named = data.pistes.filter(p => p.name), left = []
  const touch = (a, b) => a.line.some(p => off(p, b.line) <= 45) || b.line.some(p => off(p, a.line) <= 45)
  for (const a of named) if (a.dss) for (const b of named) {
    if (!b.dss && a.name === b.name && a.ref === b.ref && a.level === b.level && a.v === b.v && touch(a, b)) left.push(`${a.name} ${a.id} ${b.id}`)
  }
  assert.deepEqual(left, [])
})

const piste = id => data.pistes.find(p => p.id === id), lift = id => data.lifts.find(l => l.id === id)

test('slopes and links that are tagged otherwise in OpenStreetMap are in', () => {
  assert.equal(piste(49248795), undefined) // a path along Lendina, which is there already
  for (const id of [776226816, 498827778, 1135192878]) assert.ok(piste(id), `${id}`) // downhill;sled, "yes", a connection
  for (const id of [119438623, 405753291]) assert.equal(piste(id), undefined, `${id} is a road`)
})

test('lifts and pistes that are gone or being built are left out', () => {
  for (const id of [1054631065, 1054631063, 1479343518, 25931352, 142074857]) assert.equal(lift(id), undefined, `${id}`)
  for (const id of [208446692, 1597387738, 909087150]) assert.equal(piste(id), undefined, `${id}`)
})

test('a second name is never the name of another run', () => {
  assert.equal(piste(52331809).alt ?? '', '')   // Sanon 1, called "Sanon 2" in English by mistake
  assert.doesNotMatch(piste(851571521).alt ?? '', /Prati/)
})

test('parks are marked, and only those with an official record', () => {
  const parks = data.pistes.filter(p => p.park)
  assert.deepEqual(parks.filter(p => !p.dss).map(p => p.id), [])
  assert.deepEqual(piste(920996108).dss, ['3_215734'])
  assert.ok(piste(920996108).park)
  assert.match(piste(255023825).alt, /Goldknopf/)
})

test('railways a skier takes are lifts', () => {
  for (const [id, dss] of [[386837388, '4_363'], [30074441, '3_331'], [30213571, '4_358']]) {
    const l = lift(id)
    assert.equal(`${l.kind} ${l.dss} ${l.two}`, `funicular ${dss} true`)
  }
  const { line } = lift(386837388) // stitched from its pieces, bottom to top
  assert.ok(line.at(-1)[2] - line[0][2] > 700)
})

test('a route relation names its unnamed pieces', () => assert.equal(piste(673609558).ref, '25'))

test('other names never repeat the name', () => {
  const plain = s => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const bad = [...data.lifts, ...data.pistes].filter(x => x.alt && x.name && x.alt.split(' / ').some(a => plain(a) === plain(x.name)))
  assert.deepEqual(bad.map(x => `${x.id} ${x.name}: ${x.alt}`), [])
})

test('slopes matched by hand keep their line', () => {
  for (const [id, want] of [[374172311, '1_215836'], [238192362, '7_182959'], [773742065, '7_84479488'], [231609291, '7_71823328'],
    [982919761, '2_1458476'], [1349462067, '2_1458477'], [245598090, '7_183145'], [249373839, '10_215945'], [654261088, '11_1798219716 11_187547']]) {
    assert.equal(piste(id).dss.join(' '), want, `${id}`)
  }
})
