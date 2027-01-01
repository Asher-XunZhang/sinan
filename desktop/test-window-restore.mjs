import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

// A live DOM and capturePage alone can both look healthy when the native
// content view has zero size. Check the owner, its child and the page together.
export async function verifyWindowRestore(app, page) {
  const draft = page.getByLabel('消息内容')
  const checkTitleBar = async () => {
    await page.waitForFunction(() => {
      const header = document.querySelector('.shell > header')
      const settings = header?.querySelector('.right > :last-child')
      const area = navigator.windowControlsOverlay?.getTitlebarAreaRect()
      if (!settings || !area?.height || area.width >= innerWidth) return false
      const r = settings.getBoundingClientRect()
      return (
        header.getBoundingClientRect().top === 0 &&
        getComputedStyle(header).getPropertyValue('app-region') === 'drag' &&
        r.right <= area.right &&
        settings.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      )
    })
  }
  await checkTitleBar()
  // Renderer clicks alone bypass native Windows hit testing. Check both
  // native obstacles before clicking, then make sure dragging is restored.
  const closePanel = async (button, panel) => {
    await button.waitFor()
    const safe = await button.evaluate((el) => {
      const header = document.querySelector('.shell > header')
      const rect = el.getBoundingClientRect()
      const area = navigator.windowControlsOverlay.getTitlebarAreaRect()
      return (
        getComputedStyle(header).getPropertyValue('app-region') !== 'drag' &&
        (rect.right <= area.right || rect.top >= area.bottom) &&
        el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
      )
    })
    assert.ok(safe, 'close button must be outside draggable and native caption areas')
    await button.click()
    await panel.waitFor({ state: 'detached' })
    await checkTitleBar()
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.locator('.usage-entry').click()
  if (await page.locator('.usage-peek').count()) await page.locator('.usage-peek .textlink').last().click()
  await closePanel(button('关闭用量'), page.locator('dialog.usage-detail'))
  await button('外观与主题').click()
  await closePanel(button('取消预览'), page.locator('dialog.appearance'))
  await button('司南设置').click()
  await closePanel(button('关闭'), page.locator('.shade .modal'))
  const text = '窗口恢复测试，不发送'
  await draft.fill(text)
  const start = await app.evaluate(({ BaseWindow }) => {
    const host = BaseWindow.getAllWindows().find((w) => w.isVisible())
    const view = host.contentView.children[0]
    return { id: host.id, page: view.webContents.id, bounds: host.getNormalBounds() }
  })
  const main = async (label, same = true) => {
    await page.waitForSelector('[data-desktop=main]')
    await wait(300)
    const frame = await app.evaluate(({ BaseWindow }) => {
      const windows = BaseWindow.getAllWindows()
      const hosts = windows.filter((w) => w.isVisible() && !w.isMinimized())
      const host = hosts[0]
      const view = host?.contentView.children[0]
      return {
        visible: hosts.length,
        count: windows.length,
        id: host?.id,
        page: view?.webContents.id,
        bounds: host?.getNormalBounds(),
        client: host?.getContentBounds(),
        view: view?.getBounds(),
      }
    })
    assert.equal(frame.visible, 1, label)
    assert.equal(frame.page, start.page, label)
    if (same) assert.equal(frame.id, start.id, label)
    assert.ok(frame.client.width > 0 && frame.client.height > 0, label)
    const { width, height } = frame.client
    assert.deepEqual(frame.view, { x: 0, y: 0, width, height }, label)
    await page.waitForFunction(
      ([w, h]) => Math.abs(innerWidth - w) <= 1 && Math.abs(innerHeight - h) <= 1,
      [width, height],
    )
    assert.equal(await draft.inputValue(), text, label)
    await page.locator('nav').waitFor()
    await checkTitleBar()
    return frame
  }
  const primary = async (action) =>
    app.evaluate(
      ({ BaseWindow }, { id, action }) => {
        BaseWindow.fromId(id)[action]()
      },
      { id: start.id, action },
    )
  const tray = async (name) => {
    const first = app.windows().length === 1 ? app.waitForEvent('window', { timeout: 5000 }) : null
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('tray').click())
    const pop = first ? await first : app.windows().find((p) => p !== page)
    await pop.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
  }
  await primary('minimize')
  await wait(250)
  await tray('悬浮窗')
  await page.waitForSelector('[data-desktop=float]')
  await page.evaluate(() => window.sinanDesktop.mode('mini'))
  await page.waitForSelector('[data-desktop=mini]')
  await tray('主窗口')
  const original = await main('minimized main → tray → float → mini → tray → main')
  const wake = () =>
    app.evaluate(({ powerMonitor }) => {
      powerMonitor.emit('resume')
      powerMonitor.emit('unlock-screen')
    })
  await primary('minimize')
  await wait(250)
  await wake()
  assert.ok(await app.evaluate(({ BaseWindow }, id) => BaseWindow.fromId(id).isMinimized(), start.id))
  await primary('restore')
  await main('restore after wake')
  await primary('close')
  await wake()
  assert.ok(await app.evaluate(({ BaseWindow }, id) => !BaseWindow.fromId(id).isVisible(), start.id))
  await tray('主窗口')
  await main('tray after wake')
  // Inject the lost bounds independently of the original minimize sequence.
  await app.evaluate(({ BaseWindow }, id) => {
    BaseWindow.fromId(id).contentView.children[0].setBounds({ x: 0, y: 0, width: 0, height: 0 })
  }, start.id)
  await wake()
  await main('zero-size child on resume')
  // Two transient zero readings while the monitor changes. The OS does
  // not guarantee another resize once getContentBounds becomes valid.
  const lostSize = await app.evaluate(({ BaseWindow, powerMonitor }, id) => {
    const w = BaseWindow.fromId(id)
    const size = w.getContentBounds.bind(w)
    const view = w.contentView.children[0]
    view.setBounds({ x: 0, y: 0, width: 128, height: 128 })
    let left = 2
    w.getContentBounds = () => {
      if (--left === 0) w.getContentBounds = size
      return { x: 0, y: 0, width: 0, height: 0 }
    }
    powerMonitor.emit('resume')
    return view.getBounds()
  }, start.id)
  assert.equal(lostSize.width, 128)
  await main('delayed monitor geometry')
  await page.evaluate(() => {
    for (const m of ['float', 'mini', 'main', 'float', 'main']) window.sinanDesktop.mode(m)
  })
  await main('rapid owner changes')
  for (let i = 0; i < 4; i++) await wake()
  const stable = await main('repeated resume and unlock')
  assert.deepEqual(stable.bounds, start.bounds)
  let previous = start.id
  for (let i = 0; i < 3; i++) {
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('repair-display').click())
    const repaired = await main('explicit native window repair', false)
    assert.notEqual(repaired.id, previous)
    previous = repaired.id
    assert.equal(repaired.count, original.count)
    assert.deepEqual(repaired.bounds, start.bounds)
  }
  await draft.fill('')
  console.log(
    'Passed: native bounds, tray, minimize, simulated wake/unlock, repeated repair and draft continuity',
  )
}
