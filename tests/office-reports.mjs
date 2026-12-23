import assert from 'node:assert/strict'
import { choose } from './picker.mjs'

export async function officeReports(ctx, url, state, output) {
  const page = await ctx.newPage()
  page.setDefaultTimeout(5500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const org = state.orgs[0].id
  const projects = ['司南', '数据平台', '交付中心'].map((name, i) => ({
    id: 'p' + i,
    org,
    name,
    directory: '/example/' + i,
  }))
  state.projects = projects
  const now = Date.now()
  const samples = [
    ['修复悬浮窗顶部吸附', '拖离屏幕上沿后，悬浮窗应恢复为自由移动状态。'],
    ['核对增量导出结果', '等待同一工作目录释放'],
    ['恢复历史版本导入', '旧版配置缺少版本字段，等待兼容性验证。'],
    ['复盘多角色协作', '保留独立验收，精简常规任务的复盘。'],
    ['统一报表中的空值格式', '预览与正式下载结果一致，保留了 0 和空字符串。'],
    ['补齐上线前的回滚检查', '已验证旧版本恢复流程，补充了回滚说明。'],
    ['优化角色对话的分组', '同一任务的续办和复工记录已归为一组。'],
    ['追踪重复写入的原因', '已确认由超时重试引起，幂等校验已生效。'],
    ['整理本周交付清单', '已汇总验收结果和待跟进事项。'],
    ['核对复工后的执行岗位', '已恢复原任务上下文和工作目录。'],
    ['检查历史记录的读取范围', '已经逐页核验授权范围内的历史记录。'],
    ['验证跨版本恢复流程', '旧版快照可以在新版中继续使用。'],
  ]
  state.jobs = Array.from({ length: 121 }, (_, i) => {
    const [base, text] = samples[i % samples.length],
      p = projects[i % 3]
    const status = ['running', 'queued', 'blocked'][i] || 'done'
    const goal = i < 12 ? base : '第 ' + i + ' 项 · ' + base
    return {
      id: 'r' + i,
      org,
      kind: 'work',
      project: p.id,
      projectName: p.name,
      directory: p.directory,
      created: now - 1800000 * i,
      status,
      source: '手动',
      goal,
      live: i === 0 ? [{ key: 'one', phase: 'review', role: '研发总监', task: goal }] : [],
      waitingReason: i === 1 ? text : undefined,
      message: i === 2 ? text : undefined,
      steps:
        i < 3
          ? []
          : [{ phase: 'report', role: '首席执行官', summary: text + '\n\n' + '验收记录。'.repeat(120) }],
    }
  })
  state.jobs[3] = {
    ...state.jobs[3],
    kind: 'audit',
    source: '对话复盘',
    study: { project: 'p0', threads: [], structure: false },
    learned: { participants: 9, added: 18 },
  }
  state.jobs.push({ ...state.jobs[3], id: 'auto', goal: '例行学习', automatic: true })
  state.jobs.push({
    ...state.jobs[4],
    id: 'older',
    goal: '核对旧报表',
    created: now - 1e9,
    conversationRoot: 'r4',
    steps: [{ phase: 'report', role: '首席执行官', summary: '历史批号 ABC-418' }],
  })
  const region = page.getByRole('region', { name: '任务汇报' })
  const item = (id) => region.locator('.report-open[data-id="' + id + '"]')
  const detail = page.getByRole('region', { name: '任务详情' })
  const search = region.getByLabel('搜索任务汇报')
  const btn = (name) => page.getByRole('button', { name, exact: true })
  let briefCalls = 0
  try {
    await page.route('**/api/state', (r) => r.fulfill({ json: state }))
    await page.route('**/api/briefs', (r) => {
      briefCalls++
      return r.fulfill({ json: { copies: r.request().postDataJSON().texts } })
    })
    await page.goto(url + '/?tab=office')
    await item('r4')
      .getByText(/2 次执行/)
      .waitFor()
    assert.equal(await region.locator('.report-open').count(), 12)
    assert.equal(await page.locator('.entry .report').count(), 0)
    await page.setViewportSize({ width: 1280, height: 905 })
    await page.screenshot({ path: output + '/reports.png' })
    await region.screenshot({ path: output + '/reports-list.png' })
    assert.equal(briefCalls, 0)
    const searchBox = await search.boundingBox(),
      border = await region.locator('.report-search').boundingBox()
    assert.ok(searchBox.y >= border.y && searchBox.y + searchBox.height <= border.y + border.height)
    await region.getByRole('button', { name: /受阻 1/ }).click()
    assert.equal(await region.locator('.report-open').count(), 1)
    await region.getByRole('button', { name: /全部 121/ }).click()
    await search.fill('ABC-418')
    await item('r4').press('Enter')
    await detail.getByText('核对旧报表', { exact: true }).waitFor()
    await choose(detail.getByLabel('执行记录'), 'r4')
    await detail.getByRole('heading', { name: samples[4][0] }).waitFor()
    await btn('返回列表').click()
    assert.equal(await search.inputValue(), 'ABC-418')
    await btn('清除搜索').click()
    await region.getByLabel('显示自动记录', { exact: false }).check()
    await item('auto').waitFor()
    await region.getByLabel('显示自动记录', { exact: false }).uncheck()
    await btn('下一页').click()
    await item('r12').press('Space')
    await btn('上一项').click()
    await detail.getByRole('heading', { name: samples[11][0] }).waitFor()
    await btn('下一项').click()
    await page.keyboard.press('Escape')
    assert.ok(await item('r12').evaluate((el) => el === document.activeElement))
    await btn('上一页').click()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => (document.querySelector('.page').scrollTop = 0))
    await page.screenshot({ path: output + '/reports-narrow.png' })
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 824 })
      assert.ok(await page.locator('.page').evaluate((el) => el.scrollWidth <= el.clientWidth))
      await item('r4').click()
      assert.ok(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth))
      await btn('返回列表').click()
    }
    await page.evaluate(() => (document.querySelector('.office-reports').style.zoom = '1.25'))
    assert.ok(await region.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await page.evaluate(() => (document.querySelector('.office-reports').style.zoom = ''))
    await search.fill('没有此项')
    await btn('清除筛选').click()
    await item('r0').click()
    state.jobs[0].status = 'done'
    state.jobs[0].live = []
    state.seq++
    await detail.locator('.status.done').waitFor()
    await detail.getByRole('heading', { name: samples[0][0] }).waitFor()
    assert.deepEqual(errors, [])
  } catch (e) {
    await page.screenshot({ path: output + '/reports-error.png' })
    throw e
  } finally {
    await page.close()
  }
}
