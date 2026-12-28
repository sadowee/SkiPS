// Every pair of lifts, split into four files so they run side by side.
import test from 'node:test'
import assert from 'node:assert/strict'
import { go, inValley } from './shared.mjs'

export const part = n => test(`avoiding black runs holds for every lift pair, part ${n + 1} of 4`, () => {
  const ls = inValley('lifts').filter(l => l.name)
  let black = 0
  ls.forEach((a, i) => {
    if (i % 4 !== n) return
    for (const b of ls) {
      const r = go(a, b, { avoidBlack: true })
      if (r) assert.ok(!r.levels.has('advanced') && !r.levels.has('expert'), `${a.name} > ${b.name}`)
      black += go(a, b)?.levels.has('advanced') ? 1 : 0
    }
  })
  assert.ok(black > 0, 'the switch must actually change something')
})
