import assert from 'node:assert/strict'
import { choose } from './picker.mjs'
export async function topicsUI(ctx, url, state, output) {
  const page = await ctx.newPage()
  const errors = []
  page.setDefaultTimeout(4000)
  page.on('pageerror', (e) => errors.push(e.message))
  const o = state.orgs[0],
    [one, two] = o.roles.filter((x) => x.voter)
  const p = {
    id: 'topic',
    org: o.id,
    owner: 'auto',
    review: 'adaptive',
    directory: '/example',
    goal: '自主选择维护目标',
    name: '长期维护',
    priority: 1,
    interval: 480,
  }
  const x = {
    id: '1',
    authors: [one.id],
    problem: '无法提交',
    impact: '无法继续',
    evidence: '存在记录',
    verify: '回访失败率',
  }
  const now = Date.now()
  const j = {
    org: o.id,
    id: 'demo',
    snapshot: o.roles,
    kind: 'work',
    project: p.id,
    goal: p.goal,
    status: 'done',
    created: now - 60000,
    ended: now,
    steps: [],
    dialogue: [],
    topicDecision: {
      candidates: [x],
      selected: x,
      decider: one.id,
      reason: '无法继续',
      ratings: [{ actor: one.id, order: ['1'], reason: '优先恢复' }],
    },
  }
  state.projects = [p]
  state.jobs = [j]
  const actions = []
  const card = page.locator('article.project')
  try {
    await page.route('**/api/state', (r) => r.fulfill({ json: state }))
    await page.route('**/api/action', (r) => {
      const a = r.request().postDataJSON()
      actions.push(a)
      if (a.type === 'project') p.topics = a.topics
      if (a.type === 'topicRelease')
        j.topicRelease = { at: Date.now(), version: a.version, evidence: a.evidence }
      if (a.type === 'topicObservation') j.topicObservations = [a]
      state.seq++
      return r.fulfill({ json: { state, result: true } })
    })
    await page.goto(url + '/?tab=projects')
    const release = card.locator('.project-release')
    await release.locator(':scope > summary').click()
    await release.getByText('配置发布').click()
    await choose(release.locator('.picker[aria-label="交付类型"]'), 'service')
    await release.getByLabel('交付文件').fill('release.json')
    await release.getByLabel('发布目标').fill('staging')
    await release.getByLabel('验收条件').fill('新版本生效，回放成功')
    await release.getByLabel('独立复核并签收后自动发布').check()
    await release.getByLabel('允许回退', { exact: false }).check()
    await release.getByText('如何连接 CI/CD').click()
    assert.match(await release.locator('pre').innerText(), /"project": "topic"/)
    await release.getByText('如何连接 CI/CD').click()
    await release.screenshot({ path: output + '/release-settings.png' })
    await release.getByText('保存发布设置').click()
    assert.deepEqual(actions.at(-1).config, {
      kind: 'service',
      target: 'staging',
      artifact: 'release.json',
      condition: '新版本生效，回放成功',
      auto: true,
      rollback: true,
    })
    await release.locator(':scope > summary').click()
    await card.getByTitle('项目设置').click()
    await page.getByLabel('自主选题', { exact: true }).check()
    const form = page.locator('.topic-settings')
    for (const [name, id] of [
      ['提出候选', one.id],
      ['独立排序', two.id],
    ]) {
      await form.getByLabel(name, { exact: true }).first().click()
      await page.locator('.picker-list:visible .picker-item[data-value="' + id + '"]').click()
      await page.keyboard.press('Escape')
    }
    await choose(form.locator('.picker[aria-label="选题决策"]'), one.id)
    await choose(form.locator('.picker[aria-label="交付负责人"]'), two.id)
    await form.screenshot({ path: output + '/topic-settings.png' })
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.locator('.topic-settings').waitFor({ state: 'hidden' })
    assert.deepEqual(actions.at(-1).topics, {
      proposers: [one.id],
      raters: [two.id],
      decider: one.id,
      lead: two.id,
    })
    const history = card.locator('.topic-history')
    await history.locator('summary').first().click()
    await history.getByText('候选与独立排序').click()
    await history.getByText('登记已发布版本').click()
    await history.getByLabel('发布版本', { exact: true }).fill('v1')
    await history.getByLabel('发布依据').fill('已核对')
    await history.getByText('保存记录').click()
    await history.getByText('用户收益待验证').waitFor()
    await page.setViewportSize({ width: 700, height: 720 })
    await page.evaluate(() => (document.documentElement.style.zoom = '125%'))
    const disclosure = history.locator('details').last()
    if (!(await disclosure.evaluate((d) => d.open))) await disclosure.locator('summary').click()
    await history.getByLabel('同类任务数').fill('6')
    await history.getByLabel('问题复发').fill('1')
    await history.getByLabel('观察范围与依据').fill('版本 v1 首次复发')
    await history.getByText('保存记录').click()
    await history.getByText(/人工纠偏 未知/).waitFor()
    assert.equal(actions.at(-1).escapes, null)
    assert.equal(actions.at(-1).recurrence, 1)
    assert.equal(actions.at(-1).samples, 6)
    await history.getByText(/需核查/).waitFor()
    assert(await history.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await history.screenshot({ path: output + '/topic-history.png' })
    const prev = {
      ...j,
      id: 'earlier',
      ended: now - 65000,
      goal: '上一轮交付',
      learning: { candidates: 2, tokens: 750 },
    }
    j.learning = { candidates: 1, promoted: 1, tokens: 1200, rework: 1, passed: 1 }
    j.steps = [
      { actor: one.id, role: one.title, branch: '1', phase: 'work', status: 'done', attempt: 1 },
      {
        role: two.title,
        subject: one.id,
        phase: 'review',
        status: 'blocked',
        branch: '1',
        attempt: 1,
        summary: '首次遗漏停用情况',
      },
      {
        actor: one.id,
        role: one.title,
        phase: 'work',
        status: 'done',
        attempt: 2,
        branch: '1',
        summary: '补充停用检查',
      },
    ]
    j.learningRefs = [
      { actor: one.id, method: 'here', key: 'candidates' },
      { actor: one.id, method: 'other', key: 'promoted' },
    ]
    o.books = {
      [one.id]: {
        methods: [
          { id: 'here', project: p.id, how: '核对原始退回记录', verify: '全部用例通过' },
          { id: 'other', project: 'private', how: '跨项目原文' },
        ],
      },
    }
    prev.learning.passed = 1
    prev.learning.promoted = 1
    prev.steps = [
      {
        phase: 'work',
        actor: one.id,
        usedMethod: { id: 'prior', version: 1, candidate: true, how: '旧记录中已评分的候选' },
      },
    ]
    o.books[one.id].history = [
      { job: prev.id, project: p.id, reused: 'prior', grade: 'passed', phase: 'work' },
    ]
    state.jobs = [prev, j]
    state.seq++
    await page.setViewportSize({ width: 1200, height: 850 })
    await page.goto(url + '/?tab=office')
    const summary = page.locator('.learning-summary')
    await summary.locator('summary').first().click()
    for (const key of ['平均每项 tokens', '环境或依赖受阻'])
      assert.equal(
        await summary
          .getByRole('row', { name: new RegExp(key) })
          .locator('button')
          .count(),
        0,
      )
    await summary.getByLabel('最近一组 · 新增候选方法 1').click()
    await summary.getByText('核对原始退回记录').waitFor()
    await summary.getByLabel('最近一组 · 通过试用的方法 1').click()
    assert.doesNotMatch(await summary.innerText(), /跨项目原文/)
    await summary.getByLabel('上一组 · 通过试用的方法 1').click()
    await summary.getByText('旧记录中已评分的候选').waitFor()
    await summary.getByLabel('上一组 · 新增候选方法 2').click()
    await summary.getByText(/未保留明细/).waitFor()
    await summary.getByLabel('最近一组 · 发生返工 1').click()
    await summary.getByText(/首次遗漏停用情况/).waitFor()
    await summary.screenshot({ path: output + '/learning-details.png' })
    await page.setViewportSize({ width: 390, height: 770 })
    assert(await summary.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await summary.getByRole('button', { name: '收起', exact: true }).click()
    assert.equal(await summary.locator('.sample-list').count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
