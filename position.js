// GPS and compass. Headings are degrees clockwise from north, or null when unknown.
import { metres } from './route.js'

const RAD = Math.PI / 180
const turn = d => ((d % 360) + 360) % 360
const bearing = (a, b) => turn(Math.atan2((b[1] - a[1]) * Math.cos(a[0] * RAD), b[0] - a[0]) / RAD)

export function compassHeading(event, screenAngle = 0) {
  const { webkitCompassHeading: ios, webkitCompassAccuracy: acc, alpha, beta, gamma } = event
  if (Number.isFinite(ios)) return acc < 0 ? null : turn(ios + screenAngle)
  if (!(event.absolute === true || event.type === 'deviceorientationabsolute') || ![alpha, beta, gamma].every(Number.isFinite)) return null
  const [ca, sa, cb, sb, cg, sg, cs, ss] = [alpha, beta, gamma, screenAngle].flatMap(d => [Math.cos(d * RAD), Math.sin(d * RAD)])
  // Screen-up (the phone's top in portrait) plus the back camera, flattened: stable from flat to upright.
  // Screen-up, not the phone's top turned afterwards, or landscape held upright would be 45 degrees out.
  const east = cs * (-sa * cb) + ss * (ca * cg - sa * sb * sg) - ca * sg - sa * sb * cg
  const north = cs * (ca * cb) + ss * (sa * cg + ca * sb * sg) - sa * sg + ca * sb * cg
  return turn(Math.atan2(east, north) / RAD)
}

/** Returns { heading, source: 'course'|'compass'|'last'|'route'|null, course: last known }; pass it back as `previous`. */
export function chooseHeading({ course, speed, compass, routeBearing, previous }) {
  const now = Number.isFinite(course) ? course : null, last = now ?? previous?.course ?? null
  const moving = speed >= (previous?.source === 'course' ? 2 : 3)
  const [heading, source] = moving && now !== null ? [now, 'course']
    : compass != null ? [compass, 'compass']
    : last !== null ? [last, 'last']
    : routeBearing != null ? [routeBearing, 'route'] : [null, null]
  return { heading, source, course: last }
}

export const smoothAngle = (from, to, amount) => from == null ? turn(to) : turn(from + (turn(to - from + 180) - 180) * amount)

export function createPosition() {
  const on = { fix() {}, heading() {}, error() {} }
  let watch = null, anchor = null, derived = {}, heard = null, smooth = null, sent = null, sentAt = 0

  function fix({ coords: c, timestamp }) {
    const pos = [c.latitude, c.longitude], here = { pos, t: timestamp }
    let course = Number.isFinite(c.heading) ? c.heading : null
    let speed = c.speed >= 0 ? c.speed : null
    // Some phones give no course, so take it from the last fix more than 8 m away.
    if (c.accuracy <= 30) {
      const d = anchor ? metres(anchor.pos, pos) : 0
      if (!anchor) anchor = here
      else if (d > 8) { derived = { course: bearing(anchor.pos, pos), speed: d / Math.max(1, (timestamp - anchor.t) / 1000), t: timestamp }; anchor = here }
    }
    const fresh = timestamp - derived.t < 5000
    speed ??= fresh ? derived.speed : 0
    if (course === null && fresh && c.speed !== 0) course = derived.course
    api.last = { pos, accuracy: c.accuracy, speed, course }
    on.fix(api.last)
  }

  function orient(e) {
    const raw = compassHeading(e, globalThis.screen?.orientation?.angle ?? window.orientation ?? 0)
    if (raw === null) return
    smooth = smoothAngle(smooth, raw, .3)
    const now = Date.now()
    if (now - sentAt < 50 || (sent !== null && Math.abs(turn(smooth - sent + 180) - 180) < .5)) return
    sentAt = now
    on.heading(sent = smooth)
  }

  function endWatch() {
    if (watch !== null) navigator.geolocation.clearWatch(watch)
    watch = null
  }

  const api = {
    last: null,
    start() {
      if (!globalThis.navigator?.geolocation) return on.error('unsupported')
      watch ??= navigator.geolocation.watchPosition(fix, e => {
        if (e.code === 1) endWatch()
        on.error(e.code === 1 ? 'denied' : 'unavailable')
      }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 })
    },
    async startCompass() {
      try {
        const D = globalThis.DeviceOrientationEvent
        if (!D) return false
        // iPhones only allow this inside a tap, so nothing may be awaited before it.
        if (D.requestPermission && await D.requestPermission() !== 'granted') return false
        heard = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation'
        window.addEventListener(heard, orient)
        return true
      } catch { return false }
    },
    /** A fix now, for a phone that lies still and so reports nothing new. */
    refresh() {
      if (watch !== null) navigator.geolocation.getCurrentPosition(fix, () => {}, { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 })
    },
    stop() {
      endWatch()
      if (heard) window.removeEventListener(heard, orient)
      heard = anchor = smooth = sent = null
      derived = {}
    },
    onFix(fn) { on.fix = fn },
    onHeading(fn) { on.heading = fn },
    onError(fn) { on.error = fn },
  }
  return api
}

const PACE = { piste: 10, lift: 5, walk: 1.4 } // m/s
const FASTER = 4

/** Skis the route by itself, one fix a second. */
export function playRoute(route, onFix) {
  const { line, steps } = route
  let m = 0, done = false, paused = false, course = null, speed = 0
  const timer = setInterval(() => {
    if (done) return
    if (!paused) {
      speed = PACE[(steps.find(s => m < s.to) ?? steps.at(-1))?.type] ?? PACE.walk
      m = Math.min(route.metres, m + speed * FASTER)
    }
    const i = Math.max(1, line.findIndex(p => p[3] >= m)), a = line[i - 1], b = line[i] ?? a, t = (m - a[3]) / (b[3] - a[3] || 1)
    if (!paused) course = bearing(a, b)
    onFix({ pos: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], accuracy: 5, speed: paused ? 0 : speed, course: paused ? null : course })
    if (m >= route.metres) { done = true; clearInterval(timer) }
  }, 1000)
  return {
    pause() { paused = true },
    resume() { paused = false },
    stop() { clearInterval(timer) },
    get paused() { return paused },
  }
}
