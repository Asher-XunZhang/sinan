// Exercise the packaged Windows app without moving the user's mouse. Playwright
// sends events only to this renderer. The OS cursor is an independent input.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { _electron as electron } from 'playwright-core'
import { verifyWindowRestore } from './test-window-restore.mjs'

const executablePath = resolve(process.argv[2] || 'output/desktop/司南-win32-x64/司南.exe')
const home = mkdtempSync(join(tmpdir(), 'sinan-mini-'))
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = String(socket.address().port)
await new Promise((resolve) => socket.close(resolve))
const env = { ...process.env, COUNCIL_HOME: home, COUNCIL_PORT: port, CODEX_HOME: join(home, '.codex') }
const service = spawn(
  process.execPath,
  [resolve(executablePath, '../resources/codex-council/council.mjs'), 'serve'],
  {
    env,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'inherit'],
  },
)
let app
try {
  for (let i = 0; ; i++) {
    const status = await fetch('http://127.0.0.1:' + port + '/api/status', {
      headers: { 'x-council': '1' },
    })
      .then((r) => r.json())
      .catch(() => null)
    if (status?.pid === service.pid) break
    if (i > 80 || service.exitCode !== null) throw Error('Test service unavailable')
    await wait(100)
  }
  app = await electron.launch({
    executablePath,
    env,
    args: ['--user-data-dir=' + join(home, 'profile')],
    timeout: 18000,
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(7000)
  await page.waitForSelector('[data-desktop=main]')
  await page.getByRole('button', { name: '角色对话', exact: true }).click()
  await verifyWindowRestore(app, page)
  const bounds = () =>
    app.evaluate(({ BaseWindow }) =>
      BaseWindow.getAllWindows()
        .find((w) => w.isVisible())
        .getBounds(),
    )
  const cursor = (point) =>
    app.evaluate(({ screen }, p) => {
      screen.getCursorScreenPoint = () => p
    }, point)
  const mode = (name) => page.waitForSelector('[data-desktop=' + name + ']')
  const mini = async () => {
    await page.evaluate(() => window.sinanDesktop.mode('mini'))
    await mode('mini')
    await page.mouse.move(64, 64)
  }
  await mini()
  const origin = await bounds()
  const start = { x: origin.x + 64, y: origin.y + 64 }
  await cursor(start)
  await page.mouse.down()
  // A moving transparent host can generate more mouse events with changing
  // renderer coordinates even when the physical pointer hasn't moved.
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(64 + i * 5, 64 + i * 5)
    await wait(30)
  }
  await wait(240)
  assert.deepEqual(await bounds(), origin, 'stationary hold must not move the native window')
  await page.mouse.up()
  await mode('float')
  await mini()
  await page.mouse.down()
  await cursor({ x: start.x + 2, y: start.y + 1 })
  await page.mouse.move(76, 75)
  await wait(100)
  assert.deepEqual(await bounds(), origin)
  await cursor({ x: start.x + 60, y: start.y + 35 })
  await page.mouse.move(89, 80)
  await page.waitForSelector('.mini-anchor[data-moving]')
  const moved = await bounds()
  assert.equal(moved.x, origin.x + 60)
  assert.equal(moved.y, origin.y + 35)
  await page.mouse.move(64, 64)
  await wait(160)
  assert.deepEqual(await bounds(), moved)
  await page.mouse.up()
  await page.waitForSelector('.mini-anchor:not([data-moving])')
  assert.deepEqual(await bounds(), moved)
  await page.mouse.down()
  await cursor(start)
  await page.mouse.move(53, 54)
  await page.waitForSelector('.mini-anchor[data-moving]')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForSelector('.mini-anchor:not([data-moving])')
  assert.deepEqual(await bounds(), moved)
  const area = await app.evaluate(({ screen }, rect) => screen.getDisplayMatching(rect).workArea, moved)
  await cursor({ x: moved.x + 64, y: moved.y + 64 })
  await page.mouse.move(64, 64)
  await page.mouse.down()
  const left = { x: area.x + 6, y: start.y }
  await cursor(left)
  await page.mouse.move(22, 60)
  await page.mouse.up()
  await page.waitForSelector('.mini-anchor[data-side=left]')
  const docked = await bounds()
  assert.equal(docked.x, area.x)
  // Wait until the docking animation puts the visible surface under the press.
  await page.waitForFunction(() => document.elementFromPoint(12, 64)?.closest('.float-mini'))
  await page.mouse.move(12, 64)
  await page.waitForSelector('.mini-anchor:not([data-tab])')
  await page.mouse.down()
  await page.mouse.move(32, 78)
  await wait(150)
  assert.deepEqual(await bounds(), docked)
  await cursor(start)
  await page.mouse.move(44, 82)
  await page.mouse.up()
  await page.waitForSelector('.mini-anchor:not([data-side]):not([data-moving])')
  assert.deepEqual(await bounds(), origin)
  await page.keyboard.press('Shift+ArrowRight')
  await page.waitForSelector('.mini-anchor[data-side=right]')
  const right = await bounds()
  assert.ok(Math.abs(right.x + right.width - (area.x + area.width)) <= 1)
  // Give the dock button a separate keyboard activation after the pointer drop.
  await wait(300)
  await page.keyboard.press('Enter')
  await mode('float')
  console.log('Passed: stationary hold, click, jitter, drag, stop, drop, cancel, dock, undock and keyboard')
} finally {
  await app?.close()
  if (service.exitCode === null && service.signalCode === null) {
    const stopped = once(service, 'exit')
    service.kill()
    await stopped
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
}
