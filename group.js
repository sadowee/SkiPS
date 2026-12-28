// Family groups with live locations. The server only ever holds sealed entries under a room id; both the room id and
// the key come from a code that stays on the phones. Never log positions or the code.
import { metres } from './route.js'

/** The database's address. Empty: the whole feature is hidden. */
export const SERVER = 'https://skips-718e4-default-rtdb.europe-west1.firebasedatabase.app'
// A test server can only be put in on the developer's own machine.
export const serverFor = (hostname, stored) => (['localhost', '127.0.0.1'].includes(hostname) && stored) || SERVER

const STALE = 48 * 3600e3, KEEP = 'skips-group', GONE = 'skips-group-gone'
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', ID = /^[A-Za-z0-9_-]{22}$/
const bytes = s => new TextEncoder().encode(s)
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const random = n => crypto.getRandomValues(new Uint8Array(n))

// 256 is a multiple of 32, so every letter is as likely as the next: 60 bits.
export const newCode = () => Array.from(random(12), b => ALPHA[b & 31]).join('')
export const formatCode = code => code.match(/.{4}/g).join('-')
/** A typed code or a pasted invite link, or null. */
export function parseCode(text) {
  const s = String(text ?? ''), code = (/#join=([^\s&]*)/.exec(s)?.[1] ?? s).toUpperCase()
    .replace(/[\s\p{Pd}]/gu, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(code) ? code : null
}

/** One line, at most 20 characters, nothing that could reorder the text around it. */
export const cleanName = s => [...String(s).replace(/[\p{Cc}\p{Zl}\p{Zp}\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu, '').trim()].slice(0, 20).join('').trim()

export async function derive(code) {
  const base = await crypto.subtle.importKey('raw', bytes(code), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes('skips-group-v1'), iterations: 600000 }, base, 512)
  return { room: b64(bits.slice(0, 32)), key: b64(bits.slice(32)) }
}
export const newMember = () => b64(random(16))

const aes = key => crypto.subtle.importKey('raw', unb64(key), 'AES-GCM', false, ['encrypt', 'decrypt'])
// Room and member ids have fixed lengths, so joined they name one place only.
const gcm = (iv, room, member) => ({ name: 'AES-GCM', iv, additionalData: bytes(room + member) })

export async function seal({ key, room }, member, value) {
  const iv = random(12), sealed = new Uint8Array(await crypto.subtle.encrypt(gcm(iv, room, member), await aes(key), bytes(JSON.stringify(value))))
  return b64(new Uint8Array([...iv, ...sealed]))
}
const within = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi
/** What one member sent, or null for anything that is not exactly that. */
export async function unseal({ key, room }, member, d) {
  try {
    const all = unb64(d), v = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(gcm(all.slice(0, 12), room, member), await aes(key), all.slice(12))))
    const name = typeof v.n === 'string' && cleanName(v.n)
    if (!name || !Array.isArray(v.p) || v.p.length !== 2 || !within(v.p[0], -90, 90) || !within(v.p[1], -180, 180)
      || !within(v.a, 0, 10000) || !(v.h === null || within(v.h, 0, 360)) || !within(v.t, 0, 1e14)) return null
    return { name, pos: [v.p[0], v.p[1]], accuracy: v.a, course: v.h, t: v.t }
  } catch { return null }
}

/** Is it time to send? `sent` is the last try: { at, pos: null if it failed }. */
export function due(sent, pos, now) {
  if (!sent) return true
  const since = now - sent.at
  return since >= 60000 || (since >= 10000 && (!sent.pos || Boolean(pos && metres(sent.pos, pos) > 10)))
}

export function ago(ms) {
  if (ms < 90e3) return 'Now'
  if (ms < 3600e3) return `${Math.floor(ms / 60e3)} min ago`
  if (ms < 86400e3) return `${Math.floor(ms / 3600e3)} h ago`
  return `${Math.floor(ms / 86400e3)} d ago`
}
// The server says when it got an entry. An old one played back would look new, so the sealed time of the fix caps it.
export const seenAt = (serverTime, fixTime) => Math.min(serverTime, fixTime + 120e3)

/** The server's event stream applied to what is held: member id -> { d, t }. */
export function applyEvent(all, type, { path, data }) {
  const out = { ...all }
  const at = ([member, field, ...deeper], value) => {
    if (!ID.test(member) || deeper.length) return
    if (field === undefined) {
      if (value && typeof value === 'object') out[member] = value
      else delete out[member]
    } else if (value === null) delete out[member]
    else if (field === 'd' || field === 't') out[member] = { ...out[member], [field]: value }
  }
  const keys = path.split('/').filter(Boolean)
  if (type === 'patch') for (const [k, v] of Object.entries(data ?? {})) at([...keys, ...k.split('/').filter(Boolean)], v)
  else if (keys.length) at(keys, data)
  else {
    for (const k of Object.keys(out)) delete out[k]
    for (const [k, v] of Object.entries(data ?? {})) at([k], v)
  }
  return out
}

const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
const keep = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode: nothing is remembered */ } }

/** The group on this phone and its traffic. `refresh` asks the phone for a fix; `onChange` means: draw again. */
export function createGroup({ server, onChange, refresh }) {
  let group = load(KEEP, null), gone = load(GONE, []), entries = {}, members = [], opened = new Map()
  let stream = null, timer = 0, wait = 0, broken = false, latest = null, sent = null, offset = null, queue = Promise.resolve(), turn = 0
  const url = (room, member) => `${server}/g/${room}${member ? `/${member}` : ''}.json`
  const request = (to, options) => fetch(to, { ...options, signal: AbortSignal.timeout(10000) })
  // One write at a time, so a position on its way can never land after its own removal.
  const write = job => queue = queue.then(job).catch(() => {})
  const now = () => Date.now() + (offset ?? 0)

  // ---- leaving no trace: removals are remembered until the server has taken them ----
  const flush = () => write(async () => {
    for (const path of [...gone]) {
      if (!navigator.onLine) return
      const [room, member] = path.split('/')
      if (!(group?.sharing && group.room === room && group.member === member) && !(await request(url(room, member), { method: 'DELETE' })).ok) continue
      gone = gone.filter(p => p !== path); keep(GONE, gone)
    }
  })
  function remove({ room, member }) {
    const path = `${room}/${member}`
    if (!gone.includes(path)) gone.push(path)
    keep(GONE, gone)
    return flush()
  }

  // ---- sending: only while on screen, only real and current fixes ----
  function tick() {
    const g = group
    if (!g?.sharing || document.hidden || !navigator.onLine || !due(sent, latest?.pos, Date.now())) return
    if (!latest || Date.now() - latest.seen > 15000) return refresh()
    const fix = latest, attempt = sent = { at: Date.now(), pos: null }
    write(async () => {
      if (group !== g || document.hidden) return
      const d = await seal(g, g.member, { n: g.name, p: fix.pos.map(v => Math.round(v * 1e5) / 1e5), a: Math.round(fix.accuracy), h: Number.isFinite(fix.course) ? Math.round(fix.course) % 360 : null, t: fix.seen + (offset ?? 0) })
      if (group !== g) return
      const res = await request(url(g.room, g.member), { method: 'PUT', body: JSON.stringify({ d, t: { '.sv': 'timestamp' } }) })
      if (!res.ok) return
      attempt.pos = fix.pos
      const { t } = await res.json()
      if (Number.isFinite(t)) offset = t - Date.now()
    })
  }

  // ---- listening ----
  async function update() {
    const g = group, mine = ++turn, next = new Map(), list = []
    for (const [id, entry] of Object.entries(entries)) {
      if (!Number.isFinite(entry?.t) || typeof entry.d !== 'string') continue
      // Only by the server's clock: a phone set days ahead must not wipe the family.
      if (offset !== null && now() - entry.t > STALE) { write(() => request(url(g.room, id), { method: 'DELETE' })); delete entries[id]; continue }
      if (id === g.member) { if (!g.sharing) remove(g); continue }
      const key = `${id}.${entry.d}`, value = opened.has(key) ? opened.get(key) : await unseal(g, id, entry.d)
      next.set(key, value)
      if (value) list.push({ id, name: value.name, pos: value.pos, accuracy: value.accuracy, course: value.course, at: seenAt(entry.t, value.t) })
    }
    if (mine !== turn || group !== g) return
    opened = next
    members = list.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    onChange()
  }
  function close() {
    clearTimeout(timer)
    stream?.close()
    stream = null
  }
  function listen() {
    close()
    if (!group || document.hidden || !navigator.onLine) return
    const es = stream = new EventSource(url(group.room))
    const fail = () => {
      if (stream !== es) return
      close()
      broken = true
      onChange()
      timer = setTimeout(listen, wait = Math.min(60000, wait * 2 || 2000))
    }
    for (const type of ['put', 'patch']) es.addEventListener(type, e => {
      if (stream !== es) return
      try { entries = applyEvent(entries, type, JSON.parse(e.data)) } catch { return }
      wait = 0; broken = false
      update()
    })
    es.addEventListener('cancel', fail)
    es.addEventListener('auth_revoked', fail)
    es.onerror = fail
  }

  function become(next) {
    close()
    group = next
    entries = {}; members = []; opened = new Map(); sent = null; broken = false; wait = 0; turn++
    listen()
    onChange()
  }
  function resume() { sent = null; listen(); flush(); tick() }

  addEventListener('online', () => { resume(); onChange() })
  addEventListener('offline', () => { close(); onChange() })
  document.addEventListener('visibilitychange', () => document.hidden ? close() : resume())
  // Another tab of the app left or stopped sharing: this one must too.
  addEventListener('storage', e => { if (e.key === KEEP || e.key === null) { gone = load(GONE, []); become(load(KEEP, null)) } })
  setInterval(tick, 5000)
  setInterval(() => { if (!document.hidden) flush() }, 30000)
  // Not at once: resuming may call back into the page, which does not hold this group yet.
  queueMicrotask(resume)

  return {
    get group() { return group },
    get members() { return members },
    get broken() { return broken },
    now,
    async join(code, name) {
      const secret = await derive(code)
      if (group) this.leave()
      const next = { code, ...secret, member: newMember(), name: cleanName(name), sharing: true }
      keep(KEEP, next)
      become(next)
      tick()
    },
    share(on) {
      if (!group) return
      group = { ...group, sharing: on }
      keep(KEEP, group)
      sent = null
      if (on) { gone = gone.filter(p => p !== `${group.room}/${group.member}`); keep(GONE, gone); tick() }
      else remove(group)
      onChange()
    },
    leave() {
      const old = group
      if (!old) return
      keep(KEEP, null)
      become(null)
      remove(old)
    },
    fix({ pos, accuracy, course }) {
      if (!(accuracy <= 150)) return
      latest = { pos, accuracy, course, seen: Date.now() }
      tick()
    },
    /** Location access was taken away: what is held is no longer where the phone is. */
    lost() { latest = null },
  }
}
