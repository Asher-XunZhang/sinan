import assert from 'node:assert/strict'

// Model the desktop bridge and poll transitions, keeping work and its organization decision distinct.
export async function checkPreparation(ctx, url, state, output) {
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5000)
  const o = state.orgs[0],
    ceo = o.roles[0],
    now = Date.now()
  const parent = {
    id: 'initial',
    org: o.id,
    kind: 'work',
    owner: ceo.id,
    shortTitle: '演示自主增岗与并行协作',
    project: 'p',
    projectName: '示例项目',
    goal: '请团队自选项目，实际增岗并安排两名同岗实例。',
    conversationRoot: 'root',
    originMessage: 'origin',
    status: 'blocked',
    created: now - 2000,
    ended: now - 1000,
    steps: [
      {
        role: ceo.title,
        actor: ceo.id,
        phase: 'dispatch',
        summary: '先增设测试岗位。',
        at: now - 1000,
        status: 'done',
      },
    ],
    prerequisite: { actor: ceo.id, decisionRun: 'change' },
    message: '岗位尚未生效。',
  }
  o.dialogue = [
    {
      conversation: 'root',
      id: 'origin',
      next: parent.id,
      route: 'assign',
      actor: ceo.id,
      role: ceo.title,
      kind: 'message',
      text: parent.goal,
      at: now - 4000,
      shortTitle: parent.shortTitle,
      status: 'answered',
      reply: '先核对岗位配置。',
    },
  ]
  const decision = {
    id: 'change',
    org: o.id,
    kind: 'audit',
    goal: '增设测试岗位，允许两个实例并行执行',
    prepares: parent.id,
    origin: parent.id,
    administrator: ceo.id,
    owner: ceo.id,
    created: now - 1000,
    steps: [],
    status: 'queued',
  }
  state.jobs = [decision, parent]
  const actions = []
  const button = (name) => page.getByRole('button', { name, exact: true })
  const progress = page.locator('.chat-progress')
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
    await page.setViewportSize({ width: 1240, height: 760 })
    await page.route('**/api/state', (r) => r.fulfill({ json: state }))
    await page.route('**/api/action', (r) => {
      actions.push(r.request().postDataJSON())
      const op = actions.at(-1)
      if (op.type === 'resumeWork') {
        if (op.verifiedAbsent) return r.fulfill({ status: 400, json: { error: '测试拒绝本次续接' } })
        const result = 'follow-' + op.id
        state.jobs.unshift({
          ...parent,
          id: result,
          resumeOf: parent.id,
          followUp: parent.id,
          steps: [],
          status: 'queued',
          created: Date.now(),
          ended: undefined,
        })
        state.seq++
        return r.fulfill({ json: { state, result } })
      }
      decision.status = 'stopping'
      state.seq++
      return r.fulfill({ json: { state } })
    })
    await page.goto(url + '/?tab=chat')
    await progress.getByText(/等待组织调整/).waitFor()
    assert.equal(await page.locator('.task-meter').count(), 0)
    assert.equal(await page.locator('.desk-item .history-trash').isDisabled(), true)
    Object.assign(decision, {
      status: 'running',
      started: now,
      live: [{ actor: ceo.id, role: ceo.title, phase: 'propose', since: now, key: 'one' }],
    })
    state.seq++
    await progress.getByText(/组织调整中/).waitFor()
    await page
      .locator('.desk-item small')
      .getByText(/组织调整中/)
      .waitFor()
    assert.equal(await page.getByText(/已结束（受阻）|因阻塞结束/).count(), 0)
    assert.equal(
      await page.locator('.desk-member .role-status').first().getAttribute('data-state'),
      'running',
    )
    await page.screenshot({ path: output + '/preparation.png' })
    state.settings = { ...state.settings, showTaskUsage: true }
    state.seq++
    const meter = progress.locator('.task-meter > button')
    await meter.filter({ hasText: '待回传' }).waitFor()
    parent.steps[0].tokens = 12000
    const reading = {
      threadId: 'thread',
      turnId: 'round',
      role: ceo.title,
      phase: 'propose',
      tokens: 2300,
      at: now,
    }
    decision.pendingUsage = [reading]
    state.seq++
    await meter.filter({ hasText: '14,300' }).press('Enter')
    const panel = page.getByRole('dialog', { name: '本次委托用量' })
    await panel.getByText('开工核对').waitFor()
    await panel.getByText('组织调整', { exact: true }).waitFor()
    reading.tokens = 2800
    state.seq++
    await panel.getByText('14,800', { exact: true }).waitFor()
    await panel.getByText('按执行人').click()
    await panel.getByText(ceo.title, { exact: true }).waitFor()
    await panel.getByText('输入输出').click()
    await panel.getByText(/只记录了总量/).waitFor()
    await panel.getByText('按阶段').click()
    for (const width of [1240, 390, 320]) {
      await page.setViewportSize({ width, height: 760 })
      await page.waitForFunction(() => {
        const el = document.querySelector('.meter-panel:popover-open')
        return el && el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().left >= 0
      })
      assert.ok(await progress.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      await page.screenshot({ path: output + '/meter-' + width + '.png' })
    }
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 1240, height: 760 })
    state.settings.showTaskUsage = false
    state.seq++
    await meter.waitFor({ state: 'detached' })
    await progress.getByRole('button').first().press('Enter')
    await page
      .locator('.progress-detail')
      .getByText(/拟定方案/)
      .first()
      .waitFor()
    await progress.getByRole('button').first().click()
    await button('展开工作区').click()
    await button('查看组织调整记录').waitFor()
    for (const name of ['从断点继续', '重新分工', '核对中断操作'])
      assert.equal(await button(name).count(), 0)
    // Move to the next control before the next paint, as a fast keyboard user can.
    const focused = await button('切换工作区').evaluate(async (toggle) => {
      const stop = toggle.closest('.conversation').querySelector('.chat-head .destructive')
      toggle.click()
      await Promise.resolve()
      const restored = document.activeElement === toggle
      stop.focus()
      await new Promise(requestAnimationFrame)
      return [restored, document.activeElement === stop]
    })
    assert.deepEqual(focused, [true, true], '收起工作区后，焦点应先回到入口，再留在用户选中的停止按钮')
    await page.setViewportSize({ width: 390, height: 760 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await button('停止组织调整').press('Enter')
    await progress.getByText(/正在停止组织调整/).waitFor()
    assert.deepEqual(
      actions.map((x) => [x.type, x.id]),
      [['cancel', decision.id]],
    )
    Object.assign(decision, { status: 'canceled', ended: now + 1, live: [] })
    state.seq++
    await page.getByText('已取消本次调整，项目未开工。', { exact: true }).first().waitFor()
    await page.setViewportSize({ width: 1240, height: 760 })
    Object.assign(decision, { status: 'failed', message: '调整未获授权。' })
    state.seq++
    await page.locator('.task-ended').getByText('调整未获授权。').waitFor()
    Object.assign(decision, { status: 'done', appliedDecision: 'accepted', message: '' })
    parent.prerequisite.next = 'new'
    state.jobs.unshift({
      ...parent,
      id: 'new',
      preparedBy: decision.id,
      deliveryPlan: { meeting: 'new-opening', decision: '接口已经确认，授权后执行' },
      instances: [
        {
          id: 'assigned',
          actor: o.roles[1].id,
          role: o.roles[1].title,
          branch: '1.2',
          number: 2,
          status: 'running',
          task: '已派出',
          route: [ceo.title, o.roles[1].title],
        },
      ],
      direction: {
        id: 'new-opening',
        opening: true,
        chief: ceo.title,
        topic: '共同确定项目和验收范围',
        attendees: o.roles.slice(1, 4).map((r) => r.id),
      },
      followUp: parent.id,
      prerequisite: undefined,
      steps: [],
      status: 'running',
      message: undefined,
      created: now + 2,
      ended: undefined,
      live: [{ actor: ceo.id, role: ceo.title, phase: 'dispatch', since: now + 2, key: 'two' }],
    })
    state.seq++
    await button('立即终止').waitFor()
    await page.locator('.team-order').getByText('共同确定项目和验收范围').waitFor()
    for (const r of o.roles.slice(1, 4))
      assert.ok((await page.locator('.team-order').innerText()).includes(r.title))
    await page.reload()
    await page
      .locator('.team-order')
      .getByText(/开工前共同决策/)
      .waitFor()
    await button('立即终止').waitFor()
    assert.equal(await page.locator('.task-ended').count(), 0)
    assert.equal(await page.getByText(/因阻塞结束|已结束（受阻）/).count(), 0)
    await progress.getByRole('button').first().press('Enter')
    const chain = page.locator('.progress-detail .trial')
    await chain.locator('summary').press('Enter')
    await chain.getByText(/接口已经确认/).waitFor()
    assert.ok((await chain.innerText()).includes(ceo.title + ' → ' + o.roles[1].title + ' #02'))
    await progress.getByRole('button').first().click()
    // An invalid render payload in one transcript must not take the whole window down.
    const composer = page.getByLabel('消息内容')
    await composer.fill('保留未发送的草稿')
    const opening = state.jobs[0].direction
    state.jobs[0].direction = { ...opening, chief: { invalid: true } }
    state.seq++
    await page.locator('.chat-recovery').waitFor()
    await page.locator('.desk-item').first().waitFor()
    state.jobs[0].direction = opening
    o.name = '恢复测试组织'
    state.seq++
    await page.getByRole('button', { name: '恢复测试组织' }).waitFor()
    await button('重新显示').press('Enter')
    await composer.waitFor()
    assert.equal(await composer.inputValue(), '保留未发送的草稿')
    assert.equal(actions.length, 1, 'retrying the display must not dispatch anything')
    state.projects = [
      {
        id: 'p',
        name: '示例项目',
        directory: '/example',
        review: 'adaptive',
        owner: 'auto',
        org: o.id,
        goal: parent.goal,
        priority: 1,
        interval: 0,
      },
    ]
    const trial = {
      project: 'p',
      id: 'experiment',
      mode: 'direct',
      lead: o.roles[1].id,
      used: 1,
      limit: 1,
      state: 'testing',
      hypothesis: '减少重复安排',
      criteria: '同等质量',
      rollback: '漏检后停止',
      baselineMetrics: [],
      results: [{ job: 'new', status: 'done', tokens: 12345, verified: true, matches: [] }],
    }
    o.deliveryTrials = [trial]
    state.seq++
    await page.goto(url + '/?tab=projects')
    const card = page.locator('article.project .trial')
    await card
      .locator('summary')
      .filter({ hasText: /已达上限.*单实例交付/ })
      .press('Enter')
    await card.getByText(/暂无可比基线/).waitFor()
    for (const width of [1240, 390]) {
      await page.setViewportSize({ width, height: 760 })
      assert.ok(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    }
    await button('停止试验').press('Enter')
    await page.waitForTimeout(200)
    assert.equal(actions.at(-1)?.type, 'stopTrial')
    assert.equal(actions.at(-1)?.trial, trial.id)
    // Work blocked after dispatch offers two distinct starts. Check both
    // the visible default and the action sent to the scheduler.
    delete parent.prerequisite
    parent.started = parent.created
    parent.assignment = { team: true, from: ceo.id, to: ceo.id }
    state.jobs = [parent]
    for (const [width, label, mode] of [
      [1240, '从断点继续', 'continue'],
      [390, '重新分工', 'plan'],
    ]) {
      parent.id = o.dialogue[0].next = 'parent-' + mode
      state.jobs = [parent]
      state.seq++
      await page.setViewportSize({ width, height: 760 })
      await page.goto(url + '/?tab=chat')
      await button('从断点继续').waitFor()
      await button('重新分工').waitFor()
      for (const name of ['从断点继续', '重新分工']) {
        assert.ok(
          await button(name).evaluate(
            (el) =>
              el.getBoundingClientRect().right <= innerWidth + 1 &&
              el.getBoundingClientRect().left >= 0 &&
              el.scrollWidth <= el.clientWidth + 1,
          ),
        )
      }
      await page.screenshot({ path: output + '/restart-' + width + '.png' })
      await button(label).click()
      const dialog = page.getByRole('dialog', { name: label, exact: true })
      assert.equal(await dialog.locator('input:checked').inputValue(), mode)
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      const [request] = await Promise.all([
        page.waitForRequest('**/api/action'),
        button('确认' + label).click(),
      ])
      const { type, id, restart } = request.postDataJSON()
      assert.deepEqual([type, id, restart], ['resumeWork', parent.id, mode])
      await dialog.waitFor({ state: 'hidden' })
    }
    state.jobs = [parent]
    parent.id = o.dialogue[0].next = 'paused'
    parent.stoppedAt = [{ actor: ceo.id, phase: 'work', uncertain: true, task: '发布结果待核实' }]
    state.seq++
    await page.reload()
    await button('核对中断操作').click()
    await button('开始只读核对').waitFor()
    assert.equal(await button('重新分工').count(), 0)
    await page.locator('.restart-effects input').check()
    const evidence = page.getByLabel('未生效的核对依据')
    await evidence.fill('已核对目的地和版本')
    await button('按核对结果重试').click()
    await page
      .locator('dialog.restart')
      .getByText(/未能确认续接/)
      .waitFor()
    assert.equal(await evidence.inputValue(), '已核对目的地和版本')
    await page.keyboard.press('Escape')
    delete parent.stoppedAt
    parent.id = o.dialogue[0].next = 'blocked-parent'
    state.jobs = [
      {
        ...parent,
        id: 'queued-child',
        goal: '后续核查列宽',
        shortTitle: '后续核查列宽',
        status: 'queued',
        created: Date.now(),
        started: undefined,
        ended: undefined,
        steps: [],
        dependency: { id: parent.id },
        followUp: parent.id,
      },
      parent,
    ]
    state.seq++
    await page.goto(url + '/?tab=projects')
    await page.getByLabel('搜索项目', { exact: true }).fill('后续核查列宽')
    await page.locator('article.project').waitFor()
    await button('从断点继续').click()
    await page
      .locator('dialog.restart .restart-topic')
      .filter({ hasText: /演示自主增岗/ })
      .waitFor()
    await page.keyboard.press('Escape')
    await page.goto(url + '/?tab=chat')
    parent.status = 'done'
    parent.id = o.dialogue[0].next = 'archived'
    state.jobs = [
      {
        ...parent,
        id: 'waiting',
        created: Date.now(),
        status: 'queued',
        started: undefined,
        ended: undefined,
        steps: [],
        dependency: { id: parent.id },
        recheckUpstream: parent.id,
        waitingReason: '项目验收约定已变化，需按新版本重新验收。',
      },
      parent,
    ]
    state.seq++
    await page.reload()
    await button('重新验收上游').click()
    assert.equal(await button('重新分工').count(), 0)
    const [recheck] = await Promise.all([
      page.waitForRequest('**/api/action'),
      button('确认重新验收上游').click(),
    ])
    assert.equal(recheck.postDataJSON().id, parent.id)
    assert.equal(recheck.postDataJSON().restart, undefined)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
