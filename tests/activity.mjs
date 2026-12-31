import { choose } from './picker.mjs'
import assert from 'node:assert/strict'
import { change, nextJob } from '../plugins/codex-council/lib/domain.mjs'

export async function activity(ctx, url, state) {
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(5000)
  const { id: org, roles } = state.orgs[0]
  const [ceo, lead, , , worker] = roles
  const route = [ceo.title, lead.title, worker.title]
  const task = '验证窄屏导航栏和订单页布局。'
  const since = Date.now() - 65000
  const job = { id: 'a', org, status: 'running', project: 'p', projectName: '客户端', steps: [] }
  state.projects = [{ id: 'p', org, name: job.projectName }]
  state.jobs = [
    {
      ...job,
      id: 'b',
      project: 'q',
      projectName: '发布检查',
      live: [{ key: 1, actor: worker.id, phase: 'waiting', waitingFor: 'review', task: '复核接口' }],
    },
    {
      ...job,
      current: worker.title,
      live: [
        {
          key: 1,
          actor: worker.id,
          phase: 'work',
          task,
          route,
          assignedBy: roles[2].id,
          attempt: 2,
          since,
        },
        { key: 2, actor: lead.id, phase: 'review', task: '检查兼容性' },
      ],
    },
  ]
  const card = page.locator('[data-role="' + worker.title + '"]')
  let offline = false
  try {
    await page.clock.install()
    await page.route('**/api/state', (r) => (offline ? r.abort() : r.fulfill({ json: state })))
    await page.goto(url + '/?tab=graph')
    await card.getByText('返工中').waitFor()
    await card.getByText('+1').waitFor()
    const glow = async (target) =>
      target.first().evaluate((el) => getComputedStyle(el, '::before').animationName)
    const running = card.locator('.work-badge')
    assert.equal(await glow(running), 'work-halo')
    assert.equal(await glow(page.locator('.work-badge[data-state="waiting"]')), 'none')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(await glow(running), 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    assert.equal(await page.locator('.work-role').count(), 2)
    assert.equal(await page.locator('.work-item').count(), 3)
    assert.equal(await page.locator('.work-item time').count(), 1)
    await choose(page.getByLabel('项目筛选'), 'p')
    assert.equal(await page.locator('.work-item').count(), 2)
    assert.equal(await card.getByText('+1').count(), 0)
    await choose(page.getByLabel('项目筛选'), '')
    await page.locator('[data-role="' + lead.title + '"] .fold').click()
    await card.waitFor({ state: 'hidden' })
    await page.locator('.work-role').filter({ hasText: worker.title }).click()
    await page.locator('.role-work').getByText(route.join(' → '), { exact: false }).waitFor()
    await page
      .locator('.role-work')
      .locator('[title="等待技术复核"]')
      .filter({ hasText: '等待中' })
      .waitFor()
    await page.locator('.dispatch-key').filter({ hasText: roles[2].title }).waitFor()
    await page.locator('.react-flow__edge[data-id^="dispatch-"]').waitFor({ state: 'attached' })
    await card.waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await card.locator('.work-preview').getByText('返工中').waitFor()
    await page.getByRole('button', { name: /工作动态 · 2 人/ }).click()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    offline = true
    await page.clock.fastForward(4000)
    await page.getByText(/连接已断开/).waitFor()
    assert.equal(await glow(running), 'none')
    assert.equal(await page.locator('.work-item time').count(), 0)
    const review = page.getByRole('button', { name: '立即复盘' })
    assert.ok(await review.isDisabled())
    offline = false
    state.jobs[0].status = 'canceled'
    state.jobs[1].live = []
    state.seq++
    await page.clock.fastForward(4000)
    await page.getByText(/暂无进行中/).waitFor()
    assert.equal(await page.locator('.role[data-state]').count(), 0)
    await page.getByRole('button', { name: '收起详情' }).click()
    const calls = []
    const submitting = Promise.withResolvers()
    await page.route('**/api/action', async (r) => {
      const action = r.request().postDataJSON()
      calls.push(action)
      await submitting.promise
      try {
        const result = change(state, action, state.models)
        state.seq++
        await r.fulfill({ json: { result, state } })
      } catch (error) {
        await r.fulfill({ status: 400, json: { error: error.message } })
      }
    })
    await review.dblclick()
    assert.ok(await page.getByRole('button', { name: '提交中…' }).isDisabled())
    submitting.resolve()
    await page.getByText('组织复盘 · 等待中').waitFor()
    assert.equal(calls.length, 1)
    const audit = state.jobs[0]
    assert.equal(audit.kind, 'audit')
    assert.equal(audit.source, '手动')
    assert.equal(audit.org, org)
    assert.equal(nextJob(state), undefined)
    await page.getByRole('button', { name: '组织决议' }).click()
    await page.getByText('组织复盘 · 等待中').waitFor()
    await page.getByRole('button', { name: '查看任务' }).click()
    await page.getByText(audit.goal).waitFor()
    state.jobs.find((j) => j.id === 'a').status = 'done'
    assert.equal(nextJob(state), audit.id)
    change(state, { type: 'cancel', id: audit.id, org, rev: state.orgs[0].rev }, state.models)
    state.seq++
    await page.clock.fastForward(4000)
    await page.getByRole('button', { name: '组织决议' }).click()
    await review.click()
    await page.getByText('组织复盘 · 等待中').waitFor()
    assert.equal(calls.length, 2)
    assert.equal(nextJob(state), state.jobs[0].id)
    // A legacy CEO report may contradict the recorded vote. Keep the original
    // accessible without letting it replace the system's decision.
    const completed = state.jobs[0]
    completed.status = 'done'
    completed.steps = [{ phase: 'report', summary: '旧汇报 passed=false' }]
    state.events.unshift({
      id: 'legacy',
      org,
      at: Date.now(),
      job: completed.id,
      message: '维持现有分工',
      votes: roles.slice(1, 4).map(({ title }) => ({ title, approve: true, summary: '同意' })),
    })
    state.seq++
    await page.clock.fastForward(4000)
    for (const tab of ['组织决议', 'CEO 办公室']) {
      if (tab === 'CEO 办公室') {
        await page.getByRole('button', { name: tab }).click()
        await page.locator('.report-open[data-id="' + completed.id + '"]').click()
      }
      await page.getByText('表决通过（3/3 票赞成）').waitFor()
      await page.getByText('组织架构未变').waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    assert.ok(!(await page.locator('.report').getByText('旧汇报 passed=false').isVisible()))
    await page.getByText('查看当时的 CEO 汇报').click()
    await page.locator('.report').getByText('旧汇报 passed=false').waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
