import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SERVER, ago, applyEvent, cleanName, derive, due, formatCode, newCode, newMember, parseCode, seal, seenAt, serverFor, unseal } from '../app/group.js'
import { startFirebase } from './firebase.mjs'

const value = { n: 'Ana', p: [46.55, 11.87], a: 8, h: null, t: 1000 }

test('codes are read in any case, spacing or from a pasted link', () => {
  const code = newCode()
  assert.match(code, /^[0-9A-HJKMNP-TV-Z]{12}$/)
  assert.notEqual(newCode(), code)
  assert.equal(parseCode(formatCode(code).toLowerCase()), code)
  assert.equal(parseCode(` Join my group: https://x.test/SkiPS/#join=${formatCode(code)} `), code)
  assert.equal(parseCode('oOiI lL00—1111'), '001111001111')
  for (const bad of ['', 'ABCD-EFGH', 'ABCD-EFGH-JKMNP', 'ABCD-EFGH-JKMU', 'https://x.test/#join=', null]) assert.equal(parseCode(bad), null)
})

test('the room and key are stable for a code and differ between codes', async () => {
  const [a, again, b] = await Promise.all(['ABCDEFGHJKMN', 'ABCDEFGHJKMN', 'ABCDEFGHJKMP'].map(derive))
  assert.deepEqual(a, again)
  assert.notEqual(a.room, b.room); assert.notEqual(a.key, b.key); assert.notEqual(a.room, a.key)
  assert.equal(a.room.length, 43); assert.equal(newMember().length, 22)
})

test('only the right group opens an entry, and only in its own place', async () => {
  const g = await derive('ABCDEFGHJKMN'), other = await derive('ABCDEFGHJKMP'), member = newMember()
  const d = await seal(g, member, value)
  assert.ok(d.length < 700)
  assert.ok(!d.includes('Ana'))
  assert.deepEqual(await unseal(g, member, d), { name: 'Ana', pos: [46.55, 11.87], accuracy: 8, course: null, t: 1000 })
  assert.equal(await unseal(g, newMember(), d), null)
  assert.equal(await unseal({ ...g, room: other.room }, member, d), null)
  assert.equal(await unseal({ ...g, key: other.key }, member, d), null)
  for (const junk of ['', 'x', '!!!', d.slice(0, -3), `A${d}`, undefined]) assert.equal(await unseal(g, member, junk), null)
  for (const bad of [{ n: 5 }, { n: '  ' }, { p: [91, 0] }, { p: [1] }, { p: ['1', '2'] }, { a: -1 }, { h: 400 }, { t: 'now' }])
    assert.equal(await unseal(g, member, await seal(g, member, { ...value, ...bad })), null, JSON.stringify(bad))
})

test('hostile names are cut down to one short line', () => {
  assert.equal(cleanName('  Ana \u202e\nB\u0000  '), 'Ana B')
  assert.equal(cleanName('x'.repeat(50)).length, 20)
  assert.equal([...cleanName('🎿'.repeat(30))].length, 20)
  // Markup stays text: the page only ever sets it as text.
  assert.equal(cleanName('<img src=x>'), '<img src=x>')
})

test('sends on a move at most every 10 s, else every 60 s', () => {
  const at = [46.55, 11.87], moved = [46.5502, 11.87], sent = { at: 0, pos: at }
  assert.ok(due(null, at, 0))
  assert.ok(!due(sent, moved, 9000))
  assert.ok(due(sent, moved, 10000))
  assert.ok(!due(sent, [46.55005, 11.87], 30000))
  assert.ok(due(sent, at, 60000))
  assert.ok(due({ at: 0, pos: null }, at, 10000), 'a failed try is tried again')
  assert.ok(!due({ at: 0, pos: null }, at, 9000))
})

test('ages read plainly, and an old entry played back stays old', () => {
  assert.deepEqual([0, 89e3, 4 * 60e3, 3 * 3600e3, 50 * 3600e3, -5000].map(ago), ['Now', 'Now', '4 min ago', '3 h ago', '2 d ago', 'Now'])
  assert.equal(seenAt(1000000, 999000), 1000000)
  assert.equal(seenAt(9000000, 1000), 121000)
})

test('the event stream is applied, and odd paths are ignored', () => {
  const a = 'a'.repeat(22), b = 'b'.repeat(22)
  let all = applyEvent({}, 'put', { path: '/', data: { [a]: { d: '1', t: 1 }, short: { d: 'x' } } })
  assert.deepEqual(all, { [a]: { d: '1', t: 1 } })
  all = applyEvent(all, 'put', { path: `/${b}`, data: { d: '2', t: 2 } })
  all = applyEvent(all, 'patch', { path: `/${a}`, data: { t: 3 } })
  assert.deepEqual(all[a], { d: '1', t: 3 })
  all = applyEvent(all, 'patch', { path: '/', data: { [`${b}/d`]: '4', __proto__x: { d: 'x' } } })
  assert.equal(all[b].d, '4')
  all = applyEvent(all, 'put', { path: `/${a}`, data: null })
  assert.deepEqual(Object.keys(all), [b])
  assert.deepEqual(applyEvent(all, 'put', { path: '/', data: null }), {})
})

test('one server for everyone, and only this machine can be given another', () => {
  assert.match(SERVER, /^https:\/\/[\w.-]+\.firebasedatabase\.app$/)
  assert.equal(serverFor('example.github.io', 'https://evil.test'), SERVER)
  assert.equal(serverFor('localhost.evil.test', 'https://evil.test'), SERVER)
  assert.equal(serverFor('127.0.0.1', 'http://127.0.0.1:1'), 'http://127.0.0.1:1')
})

test('the stand-in keeps the database rules', async () => {
  const rules = JSON.parse(readFileSync(new URL('../docs/firebase-rules.json', import.meta.url))).rules
  assert.ok(!rules['.read'] && !rules['.write'], 'closed unless a rule opens it')
  assert.equal(rules.g['.read'], undefined)
  const db = await startFirebase(), room = 'r'.repeat(43), member = 'm'.repeat(22)
  const at = (path, method = 'GET', body) => fetch(`${db.url}/${path}.json`, { method, body: body && JSON.stringify(body) }).then(r => r.status)
  const good = { d: 'x', t: { '.sv': 'timestamp' } }
  assert.equal(await at(`g/${room}/${member}`, 'PUT', good), 200)
  assert.equal(await at(`g/${room}`), 200)
  for (const path of ['', 'g', 'g/short', `g/${room}x`]) assert.equal(await at(path), 401, path)
  assert.equal(await at(`g/${room}/short`, 'PUT', good), 401)
  assert.equal(await at(`g/${room}`, 'DELETE'), 401)
  for (const bad of [{ d: 'x' }, { d: 'x'.repeat(700), t: good.t }, { d: 5, t: good.t }, { d: 'x', t: 5 }, { ...good, extra: 1 }])
    assert.equal(await at(`g/${room}/${member}`, 'PUT', bad), 401, JSON.stringify(bad).slice(0, 60))
  assert.equal(await at(`g/${room}/${member}`, 'DELETE'), 200)
  await db.close()
})
