import assert from 'node:assert/strict'

// Use an isolated board and exercise real browser selections in both views of one handoff.
export async function chatSelection(ctx, url, state) {
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5000)
  const o = state.orgs[0],
    [, lead, , , , worker] = o.roles
  const task = '请重点核查文件导出时空字段的处理方式，补充测试。'
  const goal = '请查看 feature/export-cleanup 分支上导出数据的空值处理逻辑，验证列顺序。'
  const title = '核查导出文件空字段'
  const live = {
    actor: worker.id,
    role: worker.title,
    phase: 'work',
    task,
    since: Date.now() - 30000,
    waits: [
      { at: Date.now() - 50000, reason: 'actor' },
      { at: Date.now() - 40000, reason: 'directory' },
    ],
    branch: '1.1.1',
    attempt: 1,
    key: 1,
    turnId: 'doing',
  }
  const step = {
    actor: lead.id,
    role: lead.title,
    phase: 'dispatch',
    status: 'done',
    turnId: 'dispatch',
    duration: 53501,
    at: Date.now() - 60000,
    summary: '由后端工程师检查导出逻辑。',
    assignments: [{ title: worker.title, role: worker.id, task }],
  }
  const job = {
    id: 'work',
    org: o.id,
    kind: 'work',
    status: 'running',
    goal: goal + '\n用户已明确确认以上请求。',
    created: Date.now(),
    projectName: '示例项目',
    live: [
      live,
      {
        key: 2,
        actor: o.roles[6].id,
        role: o.roles[6].title,
        phase: 'waiting',
        waitingFor: 'respond',
        since: live.since - 10000,
      },
    ],
    originMessage: 'receipt',
    assignment: { from: lead.id, to: worker.id, reason: '只需检查字段。' },
    dialogue: [
      {
        id: 'receipt',
        initialProcess: { responseTime: 28965, responseTurn: { threadId: 'initial', turnId: 'question' } },
        actor: lead.id,
        role: lead.title,
        at: step.at - 5,
        kind: 'message',
        status: 'answered',
        text: '检查一下',
        route: 'assign',
        next: 'work',
        reply: '已派工。只需检查字段。',
      },
    ],
    steps: [
      {
        actor: lead.id,
        role: lead.title,
        phase: 'dispatch',
        at: step.at - 1,
        intake: true,
        status: 'done',
        summary: '团队分工 · 执行人 · 只需检查字段。',
      },
      step,
    ],
  }
  o.dialogue = [
    {
      id: 'original',
      conversation: 'chat',
      actor: lead.id,
      role: lead.title,
      text: goal,
      at: job.created - 1000,
      shortTitle: title,
      kind: 'message',
      status: 'answered',
      reply: '收到。',
    },
  ]
  state.jobs = [job]
  const btn = (name) => page.getByRole('button', { name, exact: true })
  async function quote(target) {
    await target.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await target.scrollIntoViewIfNeeded()
    const box = await target.evaluate((el) => {
      const range = document.createRange()
      const text = el.firstChild
      range.setStart(text, 1)
      range.setEnd(text, 5)
      const { x, y, width, height } = range.getBoundingClientRect()
      return { x, y: y + height / 2, width }
    })
    await page.mouse.move(box.x + 1, box.y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 1, box.y, { steps: 5 })
    assert.equal(await page.evaluate(() => getSelection().toString()), '重点核查')
    assert.equal(await btn('添加到对话').count(), 0)
    await page.mouse.up()
    await btn('添加到对话').click()
    await page.getByLabel('批注 1').fill('检查这处')
    await btn('保存注释').click()
  }
  async function edit() {
    await btn('1 条注释').click()
    await btn('编辑注释 1').click()
    assert.equal(await page.getByLabel('批注 1').inputValue(), '检查这处')
    assert.equal(await page.evaluate(() => [...CSS.highlights.get('sinan-note')][0].toString()), '重点核查')
    await btn('保存注释').click()
    await btn('移除全部注释').click()
  }
  try {
    await page.setViewportSize({ width: 1250, height: 850 })
    await page.route('**/api/state', (r) => r.fulfill({ json: state }))
    let available = false
    await page.route('**/api/titles', (r) =>
      available
        ? r.fulfill({ json: { titles: [['work', title]], pending: false } })
        : r.fulfill({ status: 404, json: { error: '路径无效。' } }),
    )
    const oldService = page.waitForResponse((r) => r.url().endsWith('/api/titles') && r.status() === 404)
    await page.goto(url + '/?tab=chat')
    await oldService
    const trigger = page.getByLabel('当前任务', { exact: true })
    await btn('历史检索').click()
    const taskTitle = page.locator('.history-result[data-id="work"] .history-open span')
    assert.notEqual(await taskTitle.textContent(), title)
    available = true
    await taskTitle.filter({ hasText: title }).waitFor()
    assert.equal(await taskTitle.textContent(), title)
    await page.locator('.history-browser button[aria-label="关闭"]').click()
    await trigger.getByText(title).waitFor()
    await trigger.click()
    const rows = page.locator('.picker-list:visible .picker-item')
    await rows.first().waitFor()
    assert.equal(await rows.count(), 2)
    assert.ok(
      (await rows.allTextContents()).every((x) => x.includes(title) && !x.includes('用户已明确确认')),
    )
    await page.keyboard.press('Escape')
    await btn('历史检索').click()
    await page.locator('.history-browser input').first().fill('feature/export-cleanup')
    assert.equal(await page.locator('.history-open').count(), 2)
    await page.locator('.history-browser button[aria-label="关闭"]').click()
    await btn(lead.title).click()
    const feed = page.locator('.chat-feed')
    await feed.getByText('首次需求分析 · 用时 28 秒', { exact: true }).waitFor()
    await feed.locator('.process-duration').getByText('用时 53 秒', { exact: true }).waitFor()
    assert.equal(await feed.locator('summary.process-trigger').count(), 0)
    assert.equal(await feed.getByText('本轮没有记录到中间进展。').count(), 0)
    const progress = page.locator('.chat-progress>button')
    await progress.press('Enter')
    const events = page.locator('.key-events')
    await events.getByText(lead.title + ' · 提出分工').waitFor()
    await events.getByText('待协调').waitFor()
    await events.getByText(worker.title + ' · 执行', { exact: false }).waitFor()
    assert.equal(await events.getByText(/只需检查字段/).count(), 0)
    await page.locator('.chat-progress').screenshot({ path: 'output/playwright/progress-key.png' })
    await btn('分支时间线').click()
    await page.locator('.lane-list').getByText('等项目目录释放').waitFor()
    await page.locator('.lane-list').getByText('等岗位空闲').waitFor()
    await page.locator('.chat-progress').screenshot({ path: 'output/playwright/progress-branches.png' })
    await progress.click()
    await page.locator('.chat-feed').getByText('已派工。只需检查字段。').waitFor()
    assert.equal(await page.locator('.chat-feed .stage-reply').count(), 1)
    assert.equal(
      await page
        .locator('.chat-feed')
        .getByText(/只需检查字段。/)
        .count(),
      1,
    )
    await page.locator('.stage-reply summary').click()
    await quote(page.locator('.chat-feed article .reply-markdown p').filter({ hasText: task }))
    await edit()
    await btn(worker.title).click()
    await quote(page.locator('.chat-running span'))
    job.live = []
    job.steps.push({ ...live, summary: '已核查空字段。', at: Date.now() })
    state.seq++
    await page.locator('.task-note').filter({ hasText: task }).waitFor()
    await edit()
    // A long, repeated goal stays out of the reading area. Its actual text
    // remains quotable during the turn and after the live node is replaced.
    const longTask = task.repeat(32) + '\n' + '末尾凭据'
    const longRun = { ...live, task: longTask, attempt: 2, key: 3, turnId: 'long' }
    const originalGoal = job.goal
    job.goal = longTask
    job.live = [longRun]
    state.seq++
    const requirements = page.locator('.chat-running')
    await requirements.locator('summary').waitFor()
    assert.ok(!(await requirements.innerText()).includes('末尾凭据'))
    const goalNote = feed.locator('.chat-goal')
    assert.ok(!(await goalNote.innerText()).includes('末尾凭据'))
    const goalSummary = goalNote.getByText('任务要求', { exact: true })
    await goalSummary.press('Enter')
    assert.equal(await goalNote.locator('p[data-response="work:goal"]').textContent(), longTask)
    await goalSummary.press('Space')
    job.goal = originalGoal
    await requirements.locator('summary').press('Enter')
    const instruction = requirements.locator('[data-response]')
    assert.equal(await instruction.textContent(), longTask)
    await quote(instruction)
    job.live = []
    job.steps.push({ ...longRun, summary: '补充核查完成。', at: Date.now() })
    state.seq++
    const archived = page.locator('article .task-note').filter({ hasText: '末尾凭据' })
    await archived.locator('summary').waitFor()
    assert.equal(await archived.locator('[data-response]').textContent(), longTask)
    await edit()
    assert.ok(await archived.locator('[data-response]').isVisible())
    job.instances = [1, 2].map((number) => ({
      id: 'replica' + number,
      number,
      actor: worker.id,
      role: worker.title,
      task: '独立功能' + number,
      branch: '1.' + number,
      status: 'running',
    }))
    job.live = job.instances.map((row) => ({
      ...live,
      instanceNumber: row.number,
      instanceId: row.id,
      workerId: row.id,
      task: row.task,
      turnId: row.id,
      key: row.number,
      branch: row.branch,
    }))
    state.seq++
    await page.getByRole('button', { name: /#02 · .*独立功能2/ }).click()
    await page.locator('.chat-running').getByText('独立功能2', { exact: false }).waitFor()
    assert.equal(await page.locator('.chat-running').getByText('独立功能1', { exact: false }).count(), 0)
    await btn('停止实例').waitFor()
    await btn('立即暂停').waitFor()
    Object.assign(job.instances[1], { status: 'pausing', interrupting: true })
    state.seq++
    await page.locator('.worker-context').getByText('暂停中', { exact: true }).waitFor()
    assert.equal(await btn('继续实例').count(), 0)
    Object.assign(job.instances[1], { status: 'paused', interrupting: false })
    state.seq++
    await btn('继续实例').waitFor()
    await page.getByRole('button', { name: /#02 · 已暂停/ }).waitFor()
    job.instances[1].status = 'running'
    state.seq++
    await btn('立即暂停').waitFor()
    await btn('岗位总览').click()
    await page.locator('nav').getByRole('button', { name: '组织架构', exact: true }).click()
    await page.locator('[data-worker="replica1"]').waitFor()
    assert.equal(await page.locator('[data-worker]').count(), 2)
    await page.locator('[data-worker="replica2"] strong').waitFor()
    assert.ok(
      await page
        .locator('[data-worker] strong')
        .evaluateAll((nodes) => nodes.every((n) => n.scrollWidth <= n.clientWidth + 1)),
    )
    await page.screenshot({ path: 'output/playwright/instance-nodes.png' })
    await page
      .locator('.role:has([data-worker])')
      .screenshot({ path: 'output/playwright/instances-group.png' })
    assert.equal(await page.locator('.react-flow__node:has([data-worker])').count(), 1)
    assert.equal(await page.locator('.react-flow__node:has([data-worker]) .work-preview').count(), 0)
    await page.locator('[data-worker="replica2"]').click()
    await btn('停止实例').waitFor()
    await btn('岗位总览').click()
    const base = Date.now() - 1200 * 3600000
    job.steps = Array.from({ length: 1200 }, (_, i) => ({
      ...step,
      phase: 'work',
      branch: '1.' + (i + 1),
      at: base + i * 3600000,
      startedAt: base + i * 3600000 - 1000,
      assignments: undefined,
      turnId: 'old' + i,
    }))
    job.live = []
    job.instances = []
    job.status = 'done'
    job.ended = Date.now()
    const audit = {
      id: 'auditExample',
      org: o.id,
      goal: '查证交付周期',
      kind: 'audit',
      status: 'running',
      created: Date.now(),
      started: Date.now(),
      timelineJobs: [job.id],
      live: [{ ...live, phase: 'vote' }],
      steps: [],
    }
    state.jobs = [audit, job]
    state.seq++
    await page.reload()
    await page.locator('nav').getByRole('button', { name: '角色对话', exact: true }).click()
    await progress.click()
    await page.getByLabel('复盘依据').selectOption(job.id)
    // 1,200 steps + the terminal event must not repeat the prior page.
    await page.locator('.time-pages').filter({ hasText: '1201 项' }).waitFor()
    assert.equal(await page.locator('.key-events li').count(), 1)
    await page.locator('.time-pages').getByText('上一页').click()
    assert.equal(await page.locator('.key-events li').count(), 24)
    await page.locator('.key-events').getByText('· 1.1200', { exact: true }).waitFor()
    await page.locator('.time-pages').getByText('最早').click()
    await page.getByText('· 1.1', { exact: true }).waitFor()
    assert.equal(await page.locator('.key-events li').count(), 24)
    await btn('分支时间线').click()
    await page.locator('.time-pages').getByText('最早').click()
    await page
      .locator('.lane-row')
      .first()
      .getByText('1.1 · ' + lead.title, { exact: false })
      .waitFor()
    await page.locator('.time-pages').getByText('下一页').click()
    assert.match(await page.locator('.lane-row').first().textContent(), /1\.25 ·/)
    await page.setViewportSize({ width: 470, height: 750 })
    await page.locator('.chat-progress').screenshot({ path: 'output/playwright/long-branches.png' })
    assert.ok(await page.locator('.chat-progress').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await page.locator('.time-pages').getByText('最新').click()
    assert.match(await page.locator('.lane-row').last().textContent(), /1\.1200 ·/)
    state.jobs = Array.from({ length: 80 }, (_, i) => ({
      ...job,
      id: 'run' + i,
      goal: '持续交付 ' + i,
      project: 'p',
      directory: '/example',
      created: base + i * 3600000,
      conversationRoot: 'run0',
      followUp: i ? 'run' + (i - 1) : undefined,
      dialogue: [],
      steps: [job.steps[i]],
      status: i === 79 ? 'running' : 'done',
      ended: i === 79 ? undefined : base + i * 3600000 + 1,
    })).reverse()
    state.seq++
    await page.setViewportSize({ width: 1210, height: 820 })
    await page.reload()
    await page.locator('nav').getByRole('button', { name: '角色对话', exact: true }).click()
    await progress.click()
    const rounds = page.getByLabel('执行轮次', { exact: true })
    await rounds.selectOption('run0')
    await page.locator('.key-events').getByText('· 1.1', { exact: true }).waitFor()
    await btn('分支时间线').click()
    await rounds.selectOption('run40')
    assert.match(await page.locator('.lane-row').first().textContent(), /1\.41 ·/)
    state.jobs[0].steps.push(job.steps[80])
    state.seq++
    await page.waitForTimeout(1500)
    assert.equal(await rounds.inputValue(), 'run40')
    assert.match(await page.locator('.lane-row').first().textContent(), /1\.41 ·/)
    await rounds.selectOption('run79')
    await page.locator('.lane-row').filter({ hasText: '1.81 ·' }).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
