import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export async function checkFocus(page, selector) {
  const input = page.locator(selector + ' input').first()
  await input.focus()
  assert.deepEqual(
    await input.evaluate((el) => {
      const inner = getComputedStyle(el),
        outer = getComputedStyle(el.parentNode)
      return [
        outer.outlineStyle,
        outer.outlineOffset,
        inner.outlineStyle,
        inner.boxShadow,
        inner.borderWidth,
        el.offsetHeight <= el.parentNode.offsetHeight,
      ]
    }),
    ['solid', '-2px', 'none', 'none', '0px', true],
    selector,
  )
}
export async function appearanceUI(ctx, url, state, output) {
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5500)
  const { id: org, roles } = state.orgs[0]
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const studio = page.locator('.appearance')
  const editor = () => btn('外观与主题').click()
  const choice = (label, value) => studio.getByLabel(label, { exact: true }).selectOption(String(value))
  const shot = (name) => page.screenshot({ path: output + '/theme-' + name + '.png' })
  const openDetail = async () => {
    await page.locator('.usage-entry').click()
    await page
      .locator('.usage-peek')
      .getByRole('button', { name: /查看用量明细/ })
      .click()
    await page.locator('.usage-detail').waitFor()
  }
  // Keep the sample and this page on the same local day even across midnight.
  // Other pages in the shared context still need a live clock.
  const at = new Date().setHours(12, 0, 0, 0)
  await page.addInitScript((time) => {
    window.Date = class extends Date {
      constructor(...args) {
        super(...(args.length ? args : [time]))
      }
      static now() {
        return time
      }
    }
  }, at)
  const scope = '.start .office-compose textarea'
  const draft = '核对之前的交付，保留这份草稿'
  const scheme = () => page.evaluate(() => document.documentElement.dataset.scheme)
  const ui = () =>
    page.evaluate(() => [
      document.querySelector('.start')?.dataset.home,
      document.querySelector('.shell').dataset.nav,
    ])
  const sample = [
    '汇总本周的客户反馈',
    '检查服务启动耗时',
    '更新入门文档',
    '整理里程碑和待办事项',
    '验证数据导出',
    '核对版本兼容性',
    '修正目录选择器',
    '检查回执与变更范围',
  ]
  const projects = ['设计工作室', '桌面应用', '帮助中心'].map((name, i) => ({
    org,
    id: 'p' + i,
    name,
    directory: '/sample/' + i,
  }))
  const jobs = sample.map((goal, i) => {
    const p = projects[i % projects.length]
    const tokens = [92560, 12456, 680000, 492030, 747056, 280566, 450122, 63666][i]
    return {
      org,
      goal,
      id: 'run' + i,
      project: p.id,
      projectName: p.name,
      directory: p.directory,
      source: '手动',
      kind: 'work',
      created: at - 86400000 * i,
      status: ['running', 'running', 'queued', 'blocked'][i] || 'done',
      live:
        i < 2
          ? roles.slice(i * 3, i * 3 + 3).map((r, k) => ({
              key: k + 1,
              phase: ['work', 'waiting', 'review'][k],
              actor: r.id,
              role: r.title,
              task: goal,
            }))
          : [],
      steps: [
        {
          phase: 'work',
          agent: i % 2 ? 'dsh' : 'codex',
          actor: roles[i % roles.length].id,
          role: roles[i % roles.length].title,
          tokens,
          at: at - 86400000 * i,
          usage: { input: tokens - 6000, cached: 4000, output: 6000 },
        },
      ],
      reflections:
        i === 0
          ? [
              { agent: 'dsh', at, tokens: 134, usage: { input: 74, output: 60, cached: 11 } },
              { agent: 'dsh', at },
            ]
          : [],
      message: i === 3 ? '等待上游验证。' : i > 3 ? '已完成核对，结果与预期一致。' : '',
    }
  })
  try {
    await page.route('**/api/state', (r) => r.fulfill({ json: { ...state, projects, jobs } }))
    await page.goto(url)
    await page.locator(scope).fill(draft)
    await checkFocus(page, '.brief-search')
    await page.setViewportSize({ width: 1360, height: 905 })
    for (const [i, name] of ['潮汐', '北辰', '远山', '序列'].entries()) {
      await editor()
      await btn(name).click()
      if (i > 0) {
        assert.equal(await studio.getByLabel('首页摘要').isChecked(), true)
        assert.equal(await studio.getByLabel('顶部速览').isChecked(), false)
        assert.equal(await studio.getByLabel('用量明细').inputValue(), '1')
        await studio.getByLabel('首页摘要').uncheck()
        await studio.getByLabel('顶部速览').check()
        await choice('用量明细', 0)
      }
      await btn('应用').click()
      assert.deepEqual(await ui(), [String(i), String(i)])
      await page.locator(scope).blur()
      await page.waitForTimeout(200)
      await shot(i)
      assert.equal(await page.locator(scope).inputValue(), draft)
      if (i === 1) assert.equal(await page.locator('.participant').count(), 6)
      if (i === 3) {
        await page.locator('.summary-row').first().press('ArrowDown')
        assert.equal(await page.locator('.reading h2').textContent(), sample[1])
      }
      const entry = page.locator('.usage-entry')
      assert.match(await entry.innerText(), /92\.7K/)
      assert.match(await entry.getAttribute('aria-description'), /92,694 Token.*1 轮未上报/)
      if (i === 0) {
        await openDetail()
        await page.getByLabel('每日 Token 预算').fill('200000')
        await btn('保存预算').click()
        await btn('关闭用量').click()
        await entry.getByText('46%', { exact: true }).waitFor()
        assert.ok(await entry.locator('.usage-track > span').evaluate((e) => e.offsetWidth > 0))
        await shot('budget')
        await page.setViewportSize({ width: 390, height: 780 })
        assert.ok(await entry.evaluate((e) => {
          const r = e.getBoundingClientRect()
          return r.left >= 0 && r.right <= innerWidth && e.scrollWidth <= e.clientWidth &&
            e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
        }))
        await shot('budget-mobile')
        await page.setViewportSize({ width: 1360, height: 905 })
        await openDetail()
        await page.getByLabel('每日 Token 预算').fill('90000')
        await btn('保存预算').click()
        assert.equal(await entry.getAttribute('data-limit'), 'reached')
        await page.getByLabel('每日 Token 预算').fill('')
        await btn('保存预算').click()
        await btn('关闭用量').click()
        assert.equal(await entry.locator('.usage-track').count(), 0)
      }
      await openDetail()
      assert.equal(await page.locator('.usage-bars button').count(), 7)
      const sources = page.getByRole('group', { name: '按 Agent 筛选' })
      const dsh = sources.getByRole('button', { name: /DeepSeek Harness/ })
      await dsh.click()
      await btn('今天').click()
      await dsh.click()
      assert.equal(await page.locator('.usage-job b').first().textContent(), '134')
      assert.equal(await page.locator('.usage-job').count(), 1)
      assert.match(await page.locator('.usage-job small').first().textContent(), /DeepSeek Harness/)
      assert.match(await dsh.textContent(), /1 轮未上报/)
      await sources.getByRole('button', { name: /Codex/ }).click()
      assert.equal(await page.locator('.usage-job b').first().textContent(), '92,560')
      await btn('30 天').click()
      assert.equal(await page.locator('.usage-bars button').count(), 30)
      if (i === 1) {
        await btn('7 天').click()
        await page.getByLabel('用量范围').selectOption('p0')
        await page.getByLabel('每日 Token 预算').fill('400')
        const writes = await btn('保存预算').evaluate((button) => {
          let count = 0
          const save = Storage.prototype.setItem
          Storage.prototype.setItem = function (...args) {
            if (args[1] === '400') count++
            return save.apply(this, args)
          }
          try {
            button.click()
            button.click()
            return count
          } finally {
            Storage.prototype.setItem = save
          }
        })
        assert.equal(writes, 1)
        await page.getByText('已达预算 · 设计工作室', { exact: true }).waitFor()
        await shot('usage')
        await page.getByLabel('每日 Token 预算').fill('')
        await btn('保存预算').click()
        await page.locator('.usage-entry i').waitFor({ state: 'hidden' })
      }
      await btn('关闭用量').click()
      await editor()
      await studio.getByLabel('首页摘要').check()
      await studio.getByLabel('顶部速览').uncheck()
      await choice('用量明细', 1)
      await btn('应用').click()
      await page.locator('.usage-summary').waitFor()
      assert.equal(await page.locator('.usage-summary .usage-bars button').count(), 7)
      if (i === 0) await shot('summary')
      await page.locator('.usage-summary .textlink').click()
      await page.locator('.usage-page').waitFor()
      if (i === 2) await shot('page')
      await page.locator('nav').getByRole('button', { name: '首页' }).click()
      await page.locator('.usage-entry').click()
      await page.locator('.usage-page').waitFor()
      await page.locator('nav').getByRole('button', { name: '首页' }).click()
    }
    await editor()
    for (let layout = 0; layout < 4; layout++) {
      await choice('默认首页', layout)
      for (let nav = 0; nav < 4; nav++) {
        await choice('导航方式', nav)
        assert.deepEqual(await ui(), [String(layout), String(nav)])
        assert.equal(await page.locator(scope).inputValue(), draft)
      }
    }
    await page.keyboard.press('Escape')
    assert.deepEqual(await ui(), ['3', '3'])
    await editor()
    await btn('恢复默认').click()
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await page.waitForFunction(() => document.documentElement.dataset.scheme === 'dark')
    assert.equal(
      await page.locator('.scenery').evaluate((el) => el.getAnimations({ subtree: true }).length),
      0,
    )
    await page.emulateMedia({ colorScheme: 'light' })
    await page.waitForFunction(() => document.documentElement.dataset.scheme === 'light')
    await choice('基础配色', 2)
    await choice('显示模式', 2)
    await page.getByLabel('自选强调色').fill('#000000')
    await page.getByLabel('主题名称').fill('林间夜色')
    await page.getByLabel('选择壁纸文件').setInputFiles(output + '/theme-0.png')
    await btn('移除壁纸').waitFor()
    await shot('editor')
    const downloaded = page.waitForEvent('download')
    await btn('导出').click()
    const content = readFileSync(await (await downloaded).path())
    const data = JSON.parse(content)
    assert.match(data.theme.wallpaper, /^data:image\/webp/)
    assert.ok(!content.includes(draft))
    await btn('保存主题').click()
    await page.reload()
    await page.locator('.start[data-home="0"]').waitFor()
    assert.equal(await scheme(), 'dark')
    assert.equal(await page.locator(scope).inputValue(), draft)
    await editor()
    await btn('删除主题 林间夜色').click()
    await btn('确认删除').click()
    await btn('应用').click()
    await editor()
    await page
      .getByLabel('选择主题文件')
      .setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
    await studio.getByRole('alert').waitFor()
    await page
      .getByLabel('选择主题文件')
      .setInputFiles({ name: 'good.json', mimeType: 'application/json', buffer: content })
    await btn('移除壁纸').waitFor()
    await btn('保存主题').click()
    await page.reload()
    await page.locator('html[data-wall=true] .start').waitFor()
    await editor()
    await btn('恢复默认').click()
    await btn('应用').click()
    await editor()
    await btn('林间夜色').click()
    await btn('移除壁纸').click()
    await btn('更新主题').click()
    assert.equal(await page.evaluate(() => document.documentElement.dataset.wall), 'false')
    await page.setViewportSize({ width: 390, height: 820 })
    for (const name of ['首页', '组织架构', 'CEO 办公室', '角色对话', '项目', '组织决议']) {
      await page.locator('nav').getByRole('button', { name, exact: true }).click()
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll('nav button,header .right button')].every(
              (b) => b.getBoundingClientRect().right <= innerWidth + 1,
            ),
        ),
        name,
      )
      if (name === '首页') await shot('narrow')
    }
    await page.setViewportSize({ width: 1240, height: 870 })
    await btn('组织架构').click()
    await checkFocus(page, '.finder')
    const card = page.locator('.role').first()
    await card.waitFor()
    assert.equal(await card.evaluate((el) => getComputedStyle(el).colorScheme), 'dark')
    assert.notEqual(await card.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)')
    await btn('司南设置').click()
    const prefs = page.getByRole('dialog', { name: '司南设置' })
    for (const [width, height] of [
      [390, 590],
      [1240, 870],
    ]) {
      await page.setViewportSize({ width, height })
      const frame = await prefs.boundingBox()
      assert.ok(frame.x >= 0 && frame.y >= 0 && frame.width <= width && frame.height <= height)
      for (const name of ['对话偏好', '权限', '保存的资料']) {
        await btn(name).click()
        assert.deepEqual(await prefs.boundingBox(), frame, name)
        if (width === 390 && name === '权限') {
          const bottom = await prefs.locator('.pref-detail').evaluate((el) => {
            el.scrollTop = el.scrollHeight
            return el.scrollTop
          })
          assert.ok(bottom > 0)
          assert.deepEqual(await prefs.boundingBox(), frame)
        }
      }
    }
    await checkFocus(page, '.mat-search')
    await shot('search')
    await page.keyboard.press('Escape')
    await btn('CEO 办公室').click()
    await checkFocus(page, '.report-search')
    assert.equal(await page.locator('.office-compose textarea').inputValue(), draft)
    await editor()
    await btn('北辰').click()
    await btn('应用').click()
    assert.equal(await page.locator('.office-compose textarea').inputValue(), draft)
    await openDetail()
    await page.locator('.usage-job').first().click()
    await page.locator('.report-detail').waitFor()
    assert.deepEqual(errors, [])
  } catch (e) {
    await shot('failure')
    console.error(errors)
    throw e
  } finally {
    await page
      .evaluate(() => {
        for (const k of Object.keys(localStorage))
          if (
            k.startsWith('sinan:appearance:') ||
            k.startsWith('sinan:office:') ||
            k.startsWith('sinan:daily:')
          )
            localStorage.removeItem(k)
      })
      .catch(() => {})
    await page.close()
  }
}
