import assert from 'node:assert/strict'

// Exercise the real board with a wide instance group and two matrix links.
export async function graphLayout(ctx, url, state, output) {
  const o = state.orgs[0],
    page = await ctx.newPage(),
    errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(5000)
  const [, , , , engineer] = o.roles
  const qa = { ...engineer, title: '测试开发工程师', rank: 3, face: 6, id: 'qa' }
  const data = { ...qa, title: '示例数据工程师', face: 0, id: 'data' }
  o.roles.push(qa, data)
  const instances = ['常规样例 · normal.json', '边界样例 · edge.json'].map((task, i) => ({
    id: 'sample-' + i,
    number: i + 1,
    actor: data.id,
    role: data.title,
    status: i ? 'queued' : 'running',
    branch: '1.1.' + (i + 3),
    task,
    limit: 1,
  }))
  const job = {
    id: 'turn',
    org: o.id,
    owner: o.roles[0].id,
    kind: 'work',
    project: 'p',
    projectName: '验证自主扩编与并行协作',
    goal: '交付样例',
    status: 'running',
    created: Date.now() - 60000,
    steps: [],
    instances,
    live: [
      {
        key: 1,
        phase: 'work',
        actor: data.id,
        instanceId: instances[0].id,
        task: instances[0].task,
        since: Date.now(),
      },
    ],
  }
  state.projects = [{ org: o.id, id: 'p', name: job.projectName }]
  state.jobs = [job]
  let resets = 0
  try {
    await page.setViewportSize({ width: 1580, height: 960 })
    await page.route('**/api/state', (r) => r.fulfill({ json: state }))
    await page.route('**/api/action', (r) => {
      if (r.request().postDataJSON().type === 'layout') {
        for (const role of o.roles) delete role.pos
        resets++
      }
      state.seq++
      return r.fulfill({ json: { state } })
    })
    await page.goto(url + '/?tab=graph')
    await page.locator('[data-worker="sample-1"]').waitFor()
    const organize = page.getByRole('button', { name: '整理布局', exact: true })
    await organize.click()
    await page.waitForTimeout(650)
    assert.equal(await page.locator('.react-flow__edge-path').count(), 10)
    await page.locator('.filter-toggle').click()
    await page.getByLabel('关系筛选', { exact: true }).click()
    await page.getByRole('option', { name: '全部关系' }).click()
    await page.locator('.layer-panel').getByText('完成').click()
    await page.waitForTimeout(400)
    const check = async (compact = false) => {
      const result = await page.evaluate(() => {
        const rects = (selector) =>
          [...document.querySelectorAll(selector)].map((el) => el.getBoundingClientRect())
        const nodes = rects('.react-flow__node-role'),
          labels = rects('.lineLabel'),
          board = document.querySelector('.react-flow').getBoundingClientRect()
        const failures = []
        const boxes = nodes.concat(labels)
        for (const [i, b] of boxes.entries()) {
          if (
            b.left < board.left - 1 ||
            b.top < board.top - 1 ||
            b.right > board.right + 1 ||
            b.bottom > board.bottom + 1
          )
            failures.push(['clipped', i])
          for (const [j, c] of boxes.entries())
            if (j > i && b.left < c.right && c.left < b.right && b.top < c.bottom && c.top < b.bottom)
              failures.push(['overlap', i, j])
        }
        const edges = document.querySelectorAll('.react-flow__edge-path')
        for (const path of edges) {
          const m = path.getScreenCTM(),
            length = path.getTotalLength()
          for (let d = 0; d < length; d += 2) {
            const { x, y } = path.getPointAtLength(d).matrixTransform(m)
            if (nodes.some((b) => x > b.left + 1 && x < b.right - 1 && y > b.top + 1 && y < b.bottom - 1)) {
              failures.push(['crossed card', path.id])
              break
            }
          }
        }
        return { nodes: nodes.length, edges: edges.length, labels: labels.length, failures }
      })
      assert.deepEqual(result, { nodes: 11, edges: 12, labels: compact ? 0 : 2, failures: [] })
    }
    await page.locator('.react-flow').screenshot({ path: output + '/organized.png' })
    assert.equal(resets, 1)
    await check()
    const fold = page.locator('[data-role="研发总监"] .fold')
    await fold.click()
    await page.locator('[data-worker="sample-1"]').waitFor({ state: 'detached' })
    await fold.click()
    await page.locator('[data-worker="sample-1"]').waitFor()
    await page.waitForTimeout(450)
    await check()
    await page.setViewportSize({ width: 930, height: 745 })
    await organize.click()
    await page.waitForTimeout(550)
    await page.screenshot({ path: output + '/narrow-graph.png' })
    assert.equal(resets, 2)
    await check()
    await page.setViewportSize({ width: 390, height: 750 })
    await page.locator('.compact.role').first().waitFor()
    await page.waitForTimeout(600)
    await check(true)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
