// A sheet with resting heights that follows the finger and keeps its speed. Transform only; it knows nothing of the app.

/** Damped spring after dt seconds, solved exactly: [position, velocity]. */
export function spring(x, v, to, zeta, dt, response = .35) {
  const w = 2 * Math.PI / response, d = x - to
  if (zeta >= 1) {
    const b = v + w * d, e = Math.exp(-w * dt)
    return [to + (d + b * dt) * e, (v - w * b * dt) * e]
  }
  const wd = w * Math.sqrt(1 - zeta * zeta), b = (v + zeta * w * d) / wd, e = Math.exp(-zeta * w * dt), c = Math.cos(wd * dt), s = Math.sin(wd * dt)
  return [to + e * (d * c + b * s), e * (v * c - (d * wd + zeta * w * b) * s)]
}
/** How much further a flick at v px/s would carry. */
export const project = (v, decay = .998) => v / 1000 * decay / (1 - decay)
/** Resistance past an end: how far it moves for a finger `over` px beyond it. */
export const rubber = (over, size) => over * size * .55 / (size + .55 * Math.abs(over))
export const nearest = (stops, y) => Object.keys(stops).reduce((a, b) => Math.abs(stops[b] - y) < Math.abs(stops[a] - y) ? b : a)
/** px/s over the last 80 ms of [time, y] samples; a finger held still has none. */
export function velocity(samples, now) {
  const late = samples.filter(s => now - s[0] <= 80)
  if (!late.length) return 0
  const a = late.length > 1 ? late[0] : samples.at(-2), b = late.at(-1)
  return a && b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) * 1000 : 0
}

const SLOP = 10

// `heights` gives the visible px of each stop, `scroller` scrolls by itself at the stop called full.
// The element's bottom padding is what hangs below the screen, so that pulling past the top shows no gap.
export function createSheet(el, { heights, scroller, fixed = () => false, onSettle = () => {} }) {
  let y = 0, v = 0, goal = 0, stop = 'middle', hidden = true, frame = 0, drag = null, touch = null, swallow = false
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const height = () => Math.max(0, el.offsetHeight - (parseFloat(getComputedStyle(el).paddingBottom) || 0))
  const shown = name => Math.max(0, Math.min(heights()[name] ?? heights().middle, height()))
  const stops = () => Object.fromEntries(Object.keys(heights()).map(k => [k, height() - shown(k)]))
  const known = (s, name) => name in s ? name : 'middle' in s ? 'middle' : Object.keys(s)[0]
  const paint = () => { el.style.transform = y ? `translate3d(0,${y}px,0)` : '' }
  const halt = () => { cancelAnimationFrame(frame); frame = 0 }
  const rest = () => {
    el.classList.remove('moving')
    if (stop !== 'full') scroller.scrollTop = 0
  }
  const jump = to => { halt(); y = goal = to; v = 0; paint(); rest() }

  function move(to, speed = 0, zeta = 1) {
    halt()
    goal = to; v = speed
    if (still.matches) {
      const far = Math.abs(to - y) >= 1
      jump(to)
      if (far) el.animate?.([{ opacity: 0 }, { opacity: 1 }], 150)
      return
    }
    el.classList.add('moving')
    let last = performance.now()
    const tick = now => {
      [y, v] = spring(y, v, goal, zeta, Math.max(0, Math.min(.064, (now - last) / 1000)))
      last = now
      if (Math.abs(y - goal) < .5 && Math.abs(v) < 10) return jump(goal)
      paint()
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }

  // A wide screen has no stops: everything shows and nothing moves.
  function pin() { halt(); y = goal = 0; paint(); stop = el.dataset.stop = 'full'; el.classList.remove('moving') }

  function to(name, speed, zeta) {
    if (fixed()) return pin()
    const s = stops()
    stop = el.dataset.stop = known(s, name)
    move(s[stop], speed, zeta)
    onSettle(stop)
  }

  // ---- the finger ----
  const claim = d => {
    halt()
    d.claimed = true; d.base = y; d.samples = []
    el.classList.add('moving')
  }
  const follow = (d, clientY, time) => {
    const s = Object.values(stops()), top = Math.min(...s), bottom = Math.max(...s), raw = d.base + clientY - d.y
    y = raw < top ? top + rubber(raw - top, height()) : raw > bottom ? bottom + rubber(raw - bottom, height()) : raw
    d.samples.push([time, clientY])
    paint()
  }
  const release = (d, time) => {
    const speed = time === undefined ? 0 : velocity(d.samples, time), s = stops()
    to(nearest(s, y + project(speed)), speed, Math.abs(speed) > 500 ? .85 : 1)
  }

  el.addEventListener('pointerdown', e => {
    swallow = false
    if (hidden || fixed() || !e.isPrimary || e.button) return
    // At full the list scrolls by itself; the touch handlers below take over from its top.
    if (stop === 'full' && !frame && scroller.contains(e.target)) return
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, caught: Boolean(frame) }
    halt() // caught in mid-air: it stays under the finger
  })
  el.addEventListener('pointermove', e => {
    const d = drag
    if (!d || e.pointerId !== d.id) return
    if (e.pointerType === 'mouse' && !e.buttons) return up(e) // let go outside the sheet
    if (!d.claimed) {
      const dx = Math.abs(e.clientX - d.x), dy = Math.abs(e.clientY - d.y)
      if (Math.max(dx, dy) < SLOP || dx > dy) return
      claim(d)
      d.y = e.clientY // from here, so taking hold never jumps
      el.setPointerCapture?.(e.pointerId)
    }
    follow(d, e.clientY, e.timeStamp)
  })
  const up = e => {
    const d = drag
    if (!d || e.pointerId !== d.id) return
    drag = null
    if (d.claimed) {
      // The click that may follow a drag is not a tap.
      swallow = true
      setTimeout(() => { swallow = false })
      release(d, e.type === 'pointercancel' ? undefined : e.timeStamp)
    } else if (d.caught) move(goal)
  }
  el.addEventListener('pointerup', up)
  el.addEventListener('pointercancel', up)
  el.addEventListener('click', e => { if (swallow && e.detail) { swallow = false; e.stopPropagation(); e.preventDefault() } }, true)

  el.addEventListener('touchstart', e => {
    const t = e.touches[0]
    touch = e.touches.length === 1 && stop === 'full' && !hidden && !fixed() && !drag && scroller.contains(e.target) ? { x: t.clientX, y: t.clientY } : null
  }, { passive: true })
  el.addEventListener('touchmove', e => {
    const d = touch, t = e.touches[0]
    if (!d) return
    if (!d.claimed) {
      const dx = t.clientX - d.x, dy = t.clientY - d.y
      if (scroller.scrollTop > 0 || dy < 0 || Math.abs(dx) > Math.max(dy, SLOP / 2)) { touch = null; return }
      // Held back from the first move, or the browser takes the gesture for good.
      if (e.cancelable) e.preventDefault()
      if (dy < SLOP) return
      claim(d)
      d.y = t.clientY
    }
    if (e.cancelable) e.preventDefault()
    follow(d, t.clientY, e.timeStamp)
  }, { passive: false })
  const lift = e => {
    const d = touch
    touch = null
    if (d?.claimed) release(d, e.type === 'touchcancel' ? undefined : e.timeStamp)
  }
  el.addEventListener('touchend', lift)
  el.addEventListener('touchcancel', lift)

  return {
    get stop() { return stop },
    to,
    visible: name => fixed() ? 0 : shown(name),
    /** Content or screen size changed: the stop stays, its height may not. */
    update(animate = true) {
      if (hidden || drag?.claimed || touch?.claimed) return
      if (fixed()) return pin()
      const s = stops()
      stop = el.dataset.stop = known(s, stop)
      if (!animate) jump(s[stop])
      else if (Math.abs(s[stop] - goal) >= 1) move(s[stop])
    },
    show(name) {
      hidden = false
      if (fixed()) return pin()
      halt()
      // From below the screen; without motion it is simply there, and the screen's own fade shows it.
      y = still.matches ? stops()[known(stops(), name)] : height() + 40
      paint()
      to(name)
      el.classList.remove('moving') // nor on the way in
    },
    hide() {
      hidden = true; drag = touch = null
      if (!fixed() && !still.matches) move(height() + 40)
      el.classList.remove('moving') // what is below the fold stays unseen on the way out
    },
  }
}
