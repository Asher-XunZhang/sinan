import assert from 'node:assert/strict'
import { choose } from './picker.mjs'

export async function historyScope(ctx, url, state, output) {
  const page = await ctx.newPage()
  page.setDefaultTimeout(3500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const org = state.orgs[0]
  const [chief, lead, , , worker, reviewer] = org.roles
  const now = Date.now()
  const demo = (id, project, title, status, i) => ({
    id,
    project,
    projectName: project === 'a' ? '持续自优化' : '交付' + '协作计划'.repeat(12),
    org: org.id,
    kind: 'work',
    goal: title,
    shortTitle: title,
    status,
    created: now - i * 60000,
    snapshot: org.roles,
    dialogue: [],
    steps: [chief, lead, worker].map((r, k) => ({
      actor: r.id,
      role: r.title,
      phase: k === 2 ? 'work' : 'dispatch',
      status: 'done',
      at: now - i * 60000 + k,
      summary: '摘要',
    })),
    live:
      status === 'running'
        ? [
            {
              actor: reviewer.id,
              role: reviewer.title,
              key: id,
              phase: 'review',
              branch: '1.1',
              since: now - 1500,
            },
          ]
        : [],
  })
  const job = demo('primary', 'a', '自主修复司南产品缺陷', 'running', 1)
  state.jobs = [
    job,
    demo('second', 'b', '核对交付', 'done', 3),
    ...Array.from({ length: 11 }, (_, i) => demo('past-' + i, 'a', '自主验收 ' + (i + 1), 'done', i + 5)),
  ]
  const button = (name) => page.getByRole('button', { name, exact: true })
  const side = page.locator('.chat-side'),
    list = side.locator('.desk-recent'),
    box = page.locator('.history-browser')
  const open = side.locator('.history-label button'),
    pick = side.locator('.project-scope .picker'),
    q = side.getByLabel('搜索最近对话')
  const badges = side.locator('.desk-member .role-status')
  const states = () => badges.evaluateAll((nodes) => nodes.map((n) => n.dataset.state))
  try {
    await page.addInitScript(() => {
      window.sinanDesktop = {
        mac: true,
        report() {},
        mode() {},
        onCommand() {
          return () => {}
        },
      }
    })
    await page.setViewportSize({ width: 1280, height: 850 })
    await page.route('**/api/state', (r) => r.fulfill({ json: state }))
    await page.goto(url + '/?tab=chat')
    await badges.first().waitFor()
    assert.deepEqual(await states(), ['done', 'done', 'done', 'review'])
    await side.screenshot({ path: output + '/history-sidebar.png' })
    await button('展开核对交付').click()
    assert.deepEqual(await states(), ['done', 'done', 'done'])
    await button('展开自主修复司南产品缺陷').click()
    await choose(pick, 'a')
    await q.fill('自主')
    await side.screenshot({ path: output + '/history-filter.png' })
    await list.evaluate((el) => (el.scrollTop = 112))
    const scroll = await list.evaluate((el) => el.scrollTop)
    assert.ok(scroll > 0)
    assert.equal((await open.textContent()).trim(), '历史检索')
    await open.click()
    const input = box.getByRole('searchbox'),
      project = box.locator('.project-scope .picker')
    assert.equal(await input.inputValue(), '自主')
    assert.equal(await project.getAttribute('data-value'), 'a')
    await box.screenshot({ path: output + '/history-overlay.png' })
    await choose(project, 'b')
    await box.getByText('共 0 条').waitFor()
    await input.fill('交付')
    await box.getByText('共 1 条').waitFor()
    await box.getByLabel('关闭', { exact: true }).click()
    assert.equal(await list.evaluate((el) => el.scrollTop), scroll)
    assert.equal(await q.inputValue(), '自主')
    assert.equal(await pick.getAttribute('data-value'), 'a')
    assert.deepEqual(await states(), ['done', 'done', 'done', 'review'])
    await q.press('Enter')
    assert.equal(await project.getAttribute('data-value'), 'a')
    await input.press('Escape')
    assert.equal(await input.inputValue(), '')
    await input.press('Escape')
    await box.waitFor({ state: 'hidden' })
    await q.fill('')
    await choose(pick, 'b')
    await page.setViewportSize({ width: 780, height: 650 })
    await page.evaluate(() => (document.documentElement.style.zoom = '125%'))
    await button('展开核对交付').click()
    await button('收起核对交付').waitFor()
    await side.screenshot({ path: output + '/history-zoom.png' })
    assert.ok(await side.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await choose(pick, 'a')
    // The current conversation may already be open after a sidebar remount.
    const primary = list.getByRole('button', { name: /^(展开|收起)自主修复司南产品缺陷$/ })
    if ((await primary.getAttribute('aria-expanded')) === 'false')
      await button('展开自主修复司南产品缺陷').click()
    await button('收起自主修复司南产品缺陷').waitFor()
    job.live[0].phase = 'work'
    state.seq++
    await side.locator('[data-state="running"]').waitFor()
    job.live[0].phase = 'waiting'
    state.seq++
    await side.locator('[data-state="waiting"]').waitFor()
    await open.click()
    await page.setViewportSize({ width: 390, height: 710 })
    await choose(project, 'b')
    assert.ok(await box.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await box.screenshot({ path: output + '/history-narrow.png' })
    await page.keyboard.press('Escape')
    await box.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 1280, height: 850 })
    const child = state.jobs.find((x) => x.id === 'second')
    Object.assign(job, {
      status: 'blocked',
      live: [],
      ended: now,
      repair: { state: 'active', child: child.id },
    })
    child.repairFor = job.id
    state.seq++
    await button('查看修复对话').waitFor()
    assert.equal(await button('从断点继续').count(), 0)
    assert.ok((await page.locator('.workspace-button').first().innerText()).includes('等待修复'))
    await button('查看修复对话').click()
    await button('查看原任务').waitFor()
    await page.setViewportSize({ width: 390, height: 710 })
    await button('查看原任务').click()
    await button('查看修复对话').waitFor()
    await page.screenshot({ path: output + '/repair-thread.png' })
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
