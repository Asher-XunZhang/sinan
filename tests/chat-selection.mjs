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
    branch: '1.1.1',
    attempt: 1,
    key: 1,
    turnId: 'doing',
  }
  const step = {
    actor: lead.id,
    role: lead.title,
    phase: 'dispatch',
    turnId: 'dispatch',
    at: Date.now(),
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
    live: [live],
    steps: [step],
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
    await btn('查看全部').click()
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
    await btn('查看全部').click()
    await page.locator('.history-browser input').first().fill('feature/export-cleanup')
    assert.equal(await page.locator('.history-open').count(), 2)
    await page.locator('.history-browser button[aria-label="关闭"]').click()
    await btn(lead.title).click()
    await quote(page.locator('.chat-feed article .reply-markdown p').filter({ hasText: task }))
    await edit()
    await btn(worker.title).click()
    await quote(page.locator('.chat-running span'))
    job.live = []
    job.steps.push({ ...live, summary: '已核查空字段。', at: Date.now() })
    state.seq++
    await page.locator('.task-note').filter({ hasText: task }).waitFor()
    await edit()
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
