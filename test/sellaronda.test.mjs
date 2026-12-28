import test from 'node:test'
import assert from 'node:assert/strict'
import { metres } from '../app/route.js'
import { data, go, place } from './shared.mjs'

const villages = [['Corvara in Badia', '3'], ['Selva di Val Gardena', '4'], ['Canazei', '5'], ['Arabba', '6']]
const at = ([name, v]) => place(name, v)

for (const avoidBlack of [false, true]) test(`Sellaronda: Corvara and Selva, Canazei, Arabba and back${avoidBlack ? ' without black runs' : ''}`, () => {
  const [home, ...others] = villages
  for (const other of others) for (const [a, b] of [[home, other], [other, home]]) {
    const from = at(a), to = at(b), r = go(from, to, { avoidBlack }), what = `${a[0]} > ${b[0]}`
    assert.ok(r, what)
    const crow = metres(from.at, to.at)
    assert.ok(r.metres > crow && r.metres < 3 * crow, `${what}: ${r.metres | 0} m for ${crow | 0} m straight`)
    // Over lifts and pistes: walking only to the first lift, from the last run, and across short joins.
    const walks = r.steps.filter(s => s.type === 'walk').map(s => s.to - s.from)
    assert.ok(walks.every(m => m < 600), `${what}: walks ${walks.map(Math.round)}`)
    for (const type of ['lift', 'piste']) assert.ok(r.steps.filter(s => s.type === type).length >= 2, what)
    if (avoidBlack) assert.ok(!r.levels.has('advanced') && !r.levels.has('expert'), what)
  }
})

test('with a tenth of everything closed, no route touches what is closed', () => {
  const closed = new Set([...data.lifts, ...data.pistes].filter((_, i) => i % 10 === 0).map(w => w.id))
  let found = 0
  for (const a of villages) for (const b of villages) {
    const r = go(at(a), at(b), { closed })
    found += !!r && a !== b
    for (const s of r?.steps ?? []) assert.ok(!closed.has(s.id), `${a[0]} > ${b[0]} uses ${s.name}`)
  }
  assert.ok(found > 0)
})
