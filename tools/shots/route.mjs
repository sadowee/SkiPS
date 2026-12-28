// Pictures of the route preview, light and dark, as an iPhone 15 shows it (393x852, status bar 59, home bar 34).
// Usage: node tools/shots/route.mjs <folder> [from] [to]
import { createServer } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { chromium } from 'playwright'

const app = resolve(import.meta.dirname, '../../app'), [out = 'shots', from = 'Corvara', to = 'Selva'] = process.argv.slice(2)
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' }
const server = createServer((q, r) => {
  const path = resolve(join(app, decodeURIComponent(new URL(q.url, 'http://x').pathname)))
  try {
    const file = path === app ? join(app, 'index.html') : path
    if (!file.startsWith(app)) throw 0
    r.writeHead(200, { 'content-type': TYPE[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file))
  } catch { r.writeHead(404).end() }
}).listen(0, '127.0.0.1')
await new Promise(r => server.once('listening', r))
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-angle=metal', '--enable-gpu'] })
await Promise.all(['light', 'dark'].map(async theme => {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, colorScheme: theme, reducedMotion: 'no-preference' })
  await context.addInitScript(t => localStorage.setItem('skips-theme', t), theme)
  const page = await context.newPage(), errors = []
  page.on('pageerror', e => errors.push(e.message))
  await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34, topMax: 59, bottomMax: 34 } })
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  await page.waitForSelector('.maplibregl-marker, .maplibregl-canvas'); await page.waitForTimeout(2500)
  const pick = async (button, name) => { await page.click(button); await page.fill('#q', name); await page.locator('.hit').first().click(); await page.waitForTimeout(400) }
  await pick('#where', to); await pick('#from', from)
  await page.waitForTimeout(4000)
  // The status and home bars of the phone, so nothing is judged as if they were not there.
  await page.evaluate(dark => {
    const bar = document.createElement('div')
    bar.innerHTML = `<div style="position:fixed;z-index:99;top:0;left:0;right:0;height:59px;pointer-events:none;font:600 17px system-ui;color:${dark ? '#fff' : '#000'};padding:20px 0 0 52px">9:41</div><div style="position:fixed;z-index:99;top:11px;left:50%;margin-left:-63px;width:126px;height:37px;border-radius:20px;background:#000"></div><div style="position:fixed;z-index:99;bottom:8px;left:50%;margin-left:-70px;width:140px;height:5px;border-radius:3px;background:${dark ? '#fff' : '#000'}"></div>`
    document.body.append(bar)
  }, theme === 'dark')
  const shot = name => page.screenshot({ path: join(out, `${name}-${theme}.png`) })
  await shot('middle')
  await page.click('#grab'); await page.waitForTimeout(1200); await shot('full')
  await page.click('#grab'); await page.waitForTimeout(1200)
  await page.click('#more'); await page.waitForTimeout(1200); await shot('options')
  await page.click('#more'); await page.waitForTimeout(1200)
  // Down to the low stop, with a finger.
  const cdp = await context.newCDPSession(page), { y } = await page.locator('#grab').boundingBox()
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 196, y }] })
  await touch('touchStart', y + 12)
  for (let d = 12; d <= 300; d += 12) { await touch('touchMove', y + 12 + d); await page.waitForTimeout(16) }
  await touch('touchEnd'); await page.waitForTimeout(1500); await shot('low')
  console.log(theme, 'errors:', errors)
}))
await browser.close(); server.close()
