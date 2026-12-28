// Follows a skier along a route: no browser APIs.
import { createRider, findRoute, locate, pointsFor } from './route.js'

function point(line, m) {
  const i = Math.max(1, line.findIndex(p => p[3] >= m)), a = line[i - 1], b = line[i] ?? a
  const t = Math.min(1, Math.max(0, (m - a[3]) / (b[3] - a[3] || 1)))
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

function ahead({ line, metres }, at) {
  const from = Math.max(0, Math.min(at, metres - 15)), a = point(line, from), b = point(line, Math.min(metres, from + 15))
  const north = b[0] - a[0], east = (b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180)
  return north || east ? (Math.atan2(east, north) * 180 / Math.PI + 360) % 360 : null
}

export function createTrip({ graph, route, to, avoidBlack = false, closed, rider = createRider() }) {
  let at = 0, miss = 0, state = 'on', pos = route.line[0].slice(0, 2), ride = null, stranded

  function report(now = state, rerouted = false) {
    const { steps, metres } = trip.route, done = state === 'arrived'
    const i = steps.findIndex(s => at < s.to), k = i < 0 ? steps.length - 1 : i, step = steps[k] ?? null
    const stepLeft = step && !done ? Math.max(0, step.to - at) : 0
    const sec = step && !done ? steps.slice(k + 1).reduce((t, s) => t + s.sec, step.sec * stepLeft / (step.to - step.from || 1)) : 0
    return { at, pos, bearing: ahead(trip.route, at), step, next: steps[k + 1] ?? null, stepLeft, left: { metres: done ? 0 : metres - at, sec }, state: now, rerouted }
  }

  function reroute(from, raw) {
    const fresh = from.length ? findRoute(graph, from, pointsFor(graph, to), { avoidBlack, closed }) : null
    pos = raw
    if (!fresh) { state = from.length ? 'lost' : 'far'; return report() }
    trip.route = fresh; at = 0; miss = 0; state = 'on'
    return report('on', true)
  }

  const trip = {
    route,
    rider,
    /** Where a new route can start from: the top of the lift being ridden, or the position. */
    from: () => ride ? [ride] : pointsFor(graph, { at: pos }),
    update({ pos: raw, accuracy }) {
      if (accuracy > 150) return report('weak')
      rider.add({ pos: raw, accuracy })
      if (!trip.route.steps.length) state = 'arrived'
      if (state === 'arrived') { pos = raw; return report() }
      const got = locate(trip.route.line, raw, at), off = got.off > Math.max(60, accuracy)
      // The route's lifts at this spot.
      const here = trip.route.steps.filter(s => s.type === 'lift' && !s.down && s.from <= got.at + 100 && s.to > got.at - 30).map(s => s.id)
      ride = rider.on(graph, here)
      // On another lift: the 50 m the rider needs is confirmation enough. Not when the skier
      // could as well be following the route, which often runs right beside a lift.
      if (ride && (off || (!here.includes(ride.ride.way.id) && ride.ride.strays(trip.route.line) > 10))) {
        const { id } = ride.ride.way
        if (id === stranded) { pos = raw; state = 'lost'; return report() }
        const out = reroute([ride], raw)
        stranded = out.rerouted ? undefined : id
        return out
      }
      // A bad reading can also land on a much later part of the route, so a long jump ahead needs confirming too.
      if (off || got.at > at + 600) {
        if (++miss < 3) return report()
        if (off) return reroute(pointsFor(graph, { at: raw }), raw)
      }
      miss = 0
      // locate can slip back further than its 60 m along a long lift segment.
      at = Math.max(got.at, at - 60); pos = got.off <= 25 ? point(trip.route.line, at) : raw
      state = trip.route.metres - at < 40 ? 'arrived' : 'on'
      return report()
    },
  }
  return trip
}
