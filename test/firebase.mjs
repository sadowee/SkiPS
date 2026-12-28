// A small local stand-in for the database: REST and the event stream, enforcing docs/firebase-rules.json.
import { createServer } from 'node:http'

const ROOM = /^[A-Za-z0-9_-]{43}$/, MEMBER = /^[A-Za-z0-9_-]{22}$/

export async function startFirebase() {
  const rooms = new Map(), listeners = new Map(), writes = []
  const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  const tell = (room, path, data) => { for (const res of listeners.get(room) ?? []) send(res, 'put', { path, data }) }
  const server = createServer(async (req, res) => {
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-methods', 'GET, PUT, DELETE')
    if (req.method === 'OPTIONS') return res.writeHead(204).end()
    const deny = () => res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"Permission denied"}')
    const found = /^\/g\/([^/]+?)(?:\/([^/]+?))?\.json$/.exec(req.url)
    if (!found || !ROOM.test(found[1])) return deny()
    const [, room, member] = found
    if (req.method === 'GET') {
      if (member) return deny()
      const all = rooms.get(room) ?? null
      if (req.headers.accept !== 'text/event-stream') return res.writeHead(200).end(JSON.stringify(all))
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      if (!listeners.has(room)) listeners.set(room, new Set())
      listeners.get(room).add(res)
      req.on('close', () => listeners.get(room).delete(res))
      return send(res, 'put', { path: '/', data: all })
    }
    if (!member || !MEMBER.test(member)) return deny()
    if (req.method === 'DELETE') {
      writes.push({ method: 'DELETE', room, member })
      delete rooms.get(room)?.[member]
      tell(room, `/${member}`, null)
      return res.writeHead(200).end('null')
    }
    if (req.method !== 'PUT') return deny()
    let body = ''
    for await (const chunk of req) body += chunk
    let v
    try { v = JSON.parse(body) } catch { return res.writeHead(400).end() }
    const now = Date.now()
    if (v?.t?.['.sv'] === 'timestamp') v.t = now
    if (!v || Object.keys(v).sort().join() !== 'd,t' || typeof v.d !== 'string' || v.d.length >= 700 || v.t !== now) return deny()
    writes.push({ method: 'PUT', room, member, body })
    if (!rooms.has(room)) rooms.set(room, {})
    rooms.get(room)[member] = v
    tell(room, `/${member}`, v)
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v))
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    rooms, writes,
    close() { server.closeAllConnections(); return new Promise(r => server.close(r)) },
  }
}
