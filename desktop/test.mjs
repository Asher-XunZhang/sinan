import { materialBrowser } from '../tests/material-browser.mjs'
import { zstdCompressSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from 'node:net'
const session = 'sinan-desktop-' + process.pid
const temp = realpathSync(mkdtempSync(join(tmpdir(), session)))
const profile = join(temp, 'profile')
const sourceId = '01929a42-a010-7000-9d9d-012345678912'
const sessions = join(temp, '.dsh', 'sessions', 'test', sourceId)
mkdirSync(sessions, { recursive: true })
writeFileSync(
  join(sessions, 'session.v4.jsonl.zstd'),
  zstdCompressSync(JSON.stringify({ type: 'session', version: 4, id: sourceId })),
)
const server = createServer()
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = String(server.address().port)
await new Promise((r) => server.close(r))
const endpoint = 'http://127.0.0.1:' + port + '/api/'
const status = () =>
  fetch(endpoint + 'status', { headers: { 'x-council': '1' } })
    .then((r) => r.json())
    .catch(() => null)
const out = resolve('output/desktop')
const executablePath = join(out, '司南-darwin-arm64/司南.app/Contents/MacOS/司南')
let app, page, pid
const processes = () =>
  execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .filter((line) => line.includes(profile))
    .map((line) => line.trim().split(/\s+/).slice(0, 2))
const errors = []
try {
  app = await electron.launch({
    executablePath,
    args: ['--user-data-dir=' + profile],
    timeout: 18000,
    env: {
      ...process.env,
      HOME: temp,
      DSH_HOME: join(temp, '.dsh'),
      USERPROFILE: temp,
      CODEX_HOME: temp + '/.codex',
      COUNCIL_HOME: temp,
      COUNCIL_PORT: port,
      COUNCIL_CODEX: resolve('tests/role-cli.mjs'),
      COUNCIL_DSH: resolve('tests/fixture-dsh.mjs'),
    },
  })
  console.log({ session, profile, controller: process.pid, pid: app.process().pid, children: processes() })
  page = await app.firstWindow()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 200))
  })
  page.setDefaultTimeout(9000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = (name) =>
    page.screenshot({ omitBackground: true, scale: 'css', path: join(out, name + '.png') })
  await page.locator('.start .brief-hero').waitFor()
  await button('外观与主题').click()
  const studio = page.locator('.appearance')
  await studio.getByRole('button', { name: '北辰', exact: true }).click()
  await studio.getByLabel('首页摘要').check()
  await studio.getByLabel('用量明细').selectOption('1')
  await studio.getByRole('button', { name: '应用', exact: true }).click()
  await page.locator('html[data-scheme=dark] .star-stage').waitFor()
  await shot('live-theme')
  await page.reload()
  await page.locator('.star-stage').waitFor()
  await page.locator('.usage-summary .textlink').click()
  await page.locator('.usage-page').waitFor()
  await button('首页').click()
  await button('外观与主题').click()
  await studio.getByRole('button', { name: '恢复默认' }).click()
  await studio.getByRole('button', { name: '应用', exact: true }).click()
  await page.locator('.brief-hero').waitFor()
  await button('角色对话').click()
  await button('新对话').waitFor()
  const service = await status()
  pid = service.pid
  assert.deepEqual(
    service.agents.map((x) => x.id),
    ['codex', 'dsh'],
  )
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
  assert.equal(await page.evaluate(async () => (await fetch('/api/state')).status), 403)
  for (const name of ['组织架构', '项目', '组织决议', 'CEO 办公室', '角色对话']) {
    await page.locator('nav').getByRole('button', { name, exact: true }).click()
    if (name === '组织架构') {
      await page.locator('.react-flow__node').first().waitFor()
      await wait(450)
      await shot('organization')
    }
  }
  const resize = async (width, height = 805) => {
    const gap = await app.evaluate(({ BaseWindow }, [width, height]) => {
      const w = BaseWindow.getAllWindows().find((w) => w.isVisible())
      w.setSize(width, height)
      return w.getContentBounds().y - w.getBounds().y
    }, [width, height])
    assert.equal(gap, 0)
    await page.waitForFunction((w) => innerWidth === w, width)
    assert.ok(
      await page
        .locator('header')
        .first()
        .evaluate((h) => h.querySelector('.left').getBoundingClientRect().left >= 86),
    )
    assert.ok(await button('司南设置').evaluate((b) => b.getBoundingClientRect().right <= innerWidth))
  }
  for (const w of [1024, 620, 1260]) await resize(w)
  await page.locator('nav').getByRole('button', { name: '项目', exact: true }).click()
  await button('接入项目').first().click()
  const picker = page.getByLabel('技术复核', { exact: true })
  assert.match(await picker.innerText(), /由组织按任务安排/)
  await picker.focus()
  await picker.press('Enter')
  await page.getByRole('option', { name: '执行人的直属上级' }).waitFor()
  await shot('review-options')
  await page.keyboard.press('Escape')
  await resize(620)
  await picker.scrollIntoViewIfNeeded()
  await page.getByText(/负责人选择独立复核人.*返工不设固定次数/).waitFor()
  await shot('review-narrow')
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  await resize(1260)
  await page.locator('nav').getByRole('button', { name: '角色对话', exact: true }).click()
  await button('司南设置').click()
  await page.getByText('司南设置', { exact: true }).first().waitFor()
  await button('保存的资料').click()
  mkdirSync(join(temp, 'Desktop'), { recursive: true })
  await materialBrowser({ page, home: temp, output: out, resize })
  await button('Agent 接入').click()
  const directory = page.getByRole('region', { name: '本机已检测到' })
  const codex = directory.getByRole('button', { name: /Codex/ })
  await codex.getByText(/a\*\*\*@example\.com/).waitFor()
  await shot('agents')
  await codex.press('Enter')
  await page.getByText('a***@example.com', { exact: true }).waitFor()
  await shot('agent-account')
  await page.keyboard.press('Escape')
  assert.ok(await codex.evaluate((e) => e === document.activeElement))
  await directory.getByRole('button', { name: /DeepSeek Harness/ }).click()
  await button('用 API Key 登录').click()
  await page.getByLabel('DeepSeek API Key', { exact: true }).fill('temporary-test-only')
  await page.locator('.agent-key').getByText('取消', { exact: true }).click()
  await button('断开本机配置').click()
  await button('确认断开本机配置').click()
  await button('使用本机配置').click()
  await button('断开本机配置').waitFor()
  await resize(620)
  await shot('agents-narrow')
  await resize(1260)
  await button('会话检索').click()
  await button('添加会话').click()
  await page.getByText('研发讨论 5').click()
  await page.getByRole('combobox', { name: '会话来源' }).click()
  await page.getByRole('option', { name: 'DeepSeek Harness' }).click()
  await page
    .getByText('本地对话 · ' + sourceId.slice(-8), { exact: false })
    .first()
    .click()
  await page.getByText('已选 2 条').waitFor()
  await shot('mixed')
  assert.equal(await button('开始复盘').count(), 0)
  await button('仅授权检索').click()
  await button('司南设置').click()
  await button('会话检索').click()
  await page.getByText('共 2 项').waitFor()
  await shot('sources')
  await page.getByRole('combobox', { name: '会话来源' }).click()
  await page.getByRole('option', { name: 'DeepSeek Harness' }).click()
  await page.getByText('共 1 项').waitFor()
  await button('移除').click()
  await button('确认移除').click()
  await page.getByText('共 0 项').waitFor()
  await page.keyboard.press('Escape')
  const message = page.getByLabel('消息内容')
  await message.fill('这份草稿在窗口间保留')
  await button('打开悬浮窗').click()
  await page.locator('[data-desktop=float]').waitFor()
  assert.equal(await message.inputValue(), '这份草稿在窗口间保留')
  assert.equal(
    await app.evaluate(({ BaseWindow }) =>
      BaseWindow.getAllWindows()
        .find((w) => w.isVisible())
        .isAlwaysOnTop(),
    ),
    true,
  )
  await shot('float')
  await button('选择收件人').click()
  await page.locator('[data-desktop=tree]').waitFor()
  await shot('tree')
  await button('选择收件人').click()
  await page.locator('[data-desktop=float]').waitFor()
  await button('查看当前对话').click()
  await page.locator('[data-desktop=chat]').waitFor()
  await shot('chat')
  await button('查看当前对话').click()
  await button('对话树').click()
  await page.locator('[data-desktop=tree]').waitFor()
  await button('收起悬浮窗').click()
  await page.locator('[data-desktop=mini]').waitFor()
  const compass = button('展开悬浮窗')
  const bounds = () =>
    app.evaluate(({ BaseWindow }) =>
      BaseWindow.getAllWindows()
        .find((w) => w.isVisible())
        .getBounds(),
    )
  const origin = await bounds()
  await shot('mini')
  assert.ok(
    await compass.evaluate(
      (b) =>
        !b.contains(document.elementFromPoint(36, 36)) && b.contains(document.elementFromPoint(64, 64)),
    ),
  )
  await app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .find((w) => w.getURL() === 'sinan://app/')
      .setZoomFactor(1.25),
  )
  await page.waitForFunction(
    () =>
      innerWidth === 128 && Math.abs(devicePixelRatio / 1.25 - Math.round(devicePixelRatio / 1.25)) < 0.01,
  )
  assert.equal((await bounds()).width, 160)
  await app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .find((w) => w.getURL() === 'sinan://app/')
      .setZoomFactor(1),
  )
  await page.waitForFunction(() => innerWidth === 128)
  assert.equal((await bounds()).width, 128)
  assert.match(await compass.getAttribute('aria-description'), /在线/)
  // Real renderer pointer capture. Send one motion event, then release at
  // the same screen position relative to the now moved native window.
  await page.mouse.move(64, 64)
  await page.mouse.down()
  await page.mouse.move(112, 95)
  await wait(150)
  const moved = await bounds()
  assert.ok(moved.x > origin.x + 25, JSON.stringify({ origin, moved }))
  await page.mouse.move(64, 64)
  await page.mouse.up()
  await wait(120)
  assert.ok(await compass.isVisible())
  const area = await app.evaluate(({ screen }, rect) => screen.getDisplayMatching(rect).workArea, origin)
  // Release when the transparent window, not the smaller dial, hits the top.
  const beforeTop = await bounds()
  await page.mouse.move(64, 64)
  await page.mouse.down()
  await page.mouse.move(64, area.y + 64 - beforeTop.y)
  await wait(150)
  const atTop = await bounds()
  await page.mouse.move(64, area.y + 64 - atTop.y)
  await page.mouse.up()
  await page.locator('.mini-anchor[data-side=top][data-tab]').waitFor()
  assert.equal((await bounds()).y, area.y)
  await page.mouse.move(64, 12)
  await page.locator('.mini-anchor[data-side=top]:not([data-tab])').waitFor()
  // The tab loses its attribute before the animated hit region has unfolded.
  await page.waitForFunction(() => {
    const button = document.querySelector('.mini-anchor[data-side=top]:not([data-tab]) .float-mini')
    return (
      button?.contains(document.elementFromPoint(64, 12)) &&
      !button.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running')
    )
  })
  await page.mouse.down()
  await page.mouse.move(64, 200)
  await page.locator('.mini-anchor[data-moving]').waitFor()
  // The next pointer event is relative to the moved native window.
  for (let i = 0; i < 50 && (await bounds()).y === atTop.y; i++) await wait(30)
  assert.ok((await bounds()).y > atTop.y)
  await page.mouse.move(64, 64)
  await page.mouse.up()
  await page.locator('.mini-anchor:not([data-side])').waitFor()
  const dragged = await bounds()
  await page.mouse.down()
  await page.mouse.move(area.x + 6 - dragged.x, 64)
  await wait(150)
  const drop = await bounds()
  await page.mouse.move(area.x + 6 - drop.x, 64)
  await page.mouse.up()
  await page.locator('.mini-anchor[data-side=left]').waitFor()
  assert.equal((await bounds()).x, area.x)
  await page.mouse.move(110, 110)
  await page.locator('.mini-anchor[data-tab]').waitFor()
  await wait(210)
  await shot('mini-left')
  await page.mouse.move(12, 64)
  await page.locator('.mini-anchor:not([data-tab])').waitFor()
  await page.mouse.move(110, 110)
  for (const [key, side] of [
    ['Up', 'top'],
    ['Right', 'right'],
    ['Down', 'bottom'],
  ]) {
    await compass.press('Shift+Arrow' + key)
    await page.locator('.mini-anchor[data-side=' + side + '][data-tab]').waitFor()
    const rect = await bounds()
    // The Dock can resize the work area while we manipulate the floating window.
    const liveArea = await app.evaluate(({ screen }, r) => screen.getDisplayMatching(r).workArea, rect)
    if (side === 'right') assert.equal(rect.x + rect.width, liveArea.x + liveArea.width)
    if (side === 'top') assert.equal(rect.y, liveArea.y)
    if (side === 'bottom') assert.equal(rect.y + rect.height, liveArea.y + liveArea.height)
    await wait(210)
    await shot('mini-' + side)
  }
  assert.equal(JSON.parse(readFileSync(join(profile, 'mini-position.json'))).edge, 'bottom')
  await compass.press('Enter')
  await button('返回主窗口').click()
  await page.locator('[data-desktop=main]').waitFor()
  assert.equal(await message.inputValue(), '这份草稿在窗口间保留')
  await message.fill('回执选项测试')
  await button('发送').click()
  await page.getByText('白鹭', { exact: true }).first().waitFor()
  await button('最近对话').click()
  await page.locator('.desk-item').first().waitFor()
  await shot('conversation')
  await button('打开悬浮窗').click()
  await button('收起悬浮窗').click()
  await page.locator('.mini-anchor[data-side=bottom][data-tab] .mini-pending').waitFor()
  await wait(210)
  await shot('mini-decision')
  assert.equal(await page.locator('.mini-pending').innerText(), '1')
  assert.match(await compass.getAttribute('aria-description'), /1 项待决策/)
  assert.ok(
    await page.locator('.mini-pending').evaluate((el) => {
      const b = el.getBoundingClientRect()
      return (
        b.top >= 0 &&
        b.bottom <= innerHeight &&
        b.left >= 0 &&
        b.right <= innerWidth &&
        el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2))
      )
    }),
  )
  const pending = page.locator('.mini-pending')
  const slot = await pending.boundingBox()
  const needle = await compass.locator('.mini-dial').boundingBox()
  assert.ok(needle && needle.width >= 18 && needle.x + needle.width <= slot.x)
  assert.ok(Math.abs((needle.x + slot.x + slot.width) / 2 - 64) < 2)
  await page.mouse.move(64, 112)
  await page.locator('.mini-anchor:not([data-tab]) .mini-pending').waitFor()
  await wait(210)
  await compass.hover()
  await page.locator('.mini-info').waitFor()
  await shot('mini-badge')
  await pending.click()
  await button('返回主窗口').click()
  const next = app.waitForEvent('window', { timeout: 6000 })
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('tray').click())
  const pop = await next
  await pop.locator('.tray-card').first().waitFor({ timeout: 5000 })
  await wait(260)
  await pop.screenshot({ scale: 'css', path: join(out, 'tray.png') })
  await pop.locator('.tray-card[data-kind=pending]').first().click()
  await page
    .locator('nav')
    .getByRole('button', { name: /CEO 办公室/ })
    .waitFor()
  await page.getByText('白鹭', { exact: true }).first().waitFor()
  await shot('office')
  await button('角色对话').click()
  await button('编辑角色').click()
  await page.getByRole('combobox', { name: '接入的 Agent' }).click()
  await page.getByRole('option', { name: /DeepSeek Harness/ }).click()
  await shot('engines')
  await button('保存').click()
  await page
    .locator('.chat-head')
    .getByText(/DeepSeek Harness/)
    .waitFor()
  await button('新对话').click()
  await message.fill('检查这条消息使用哪个工具')
  await button('发送').click()
  await page.getByText('已通过 dsh 收到这条消息', { exact: true }).first().waitFor()
  await button('最近对话').click()
  await shot('harness')
  assert.deepEqual(errors, [])
  console.log('Desktop checks passed')
} catch (e) {
  if (page && !page.isClosed()) {
    console.error((await page.locator('body').innerText()).slice(-520), errors)
    await page.screenshot({ path: join(out, 'failure.png') })
  }
  if (existsSync(join(temp, 'service.log')))
    console.error(readFileSync(join(temp, 'service.log'), 'utf8').slice(-560))
  throw e
} finally {
  const current = await status()
  if (current?.service === 'codex-council' && (!pid || current.pid === pid)) {
    const command = execFileSync('ps', ['-p', String(current.pid), '-o', 'command='], { encoding: 'utf8' })
    if (command.includes('司南.app/Contents/Resources/codex-council/council.mjs serve'))
      process.kill(current.pid, 'SIGTERM')
  }
  await app?.close()
  for (let i = 0; i < 35 && (processes().length || (await status())); i++) await wait(120)
  const left = processes()
  console.log({ session, left, service: !!(await status()) })
  rmSync(temp, { recursive: true, force: true })
  assert.equal(left.length, 0)
  assert.equal(await status(), null)
}
