import assert from 'node:assert/strict'

// Exercise a bigger registry without installing providers or touching real credentials.
export async function agentDirectory(ctx, url, state, output) {
  const page = await ctx.newPage()
  const agents = state.agents
  const calls = []
  const button = (name) => page.getByRole('button', { name, exact: true })
  async function open(catalog) {
    state.agents = catalog
    await page.goto(url)
    await button('司南设置').click()
    await button('Agent 接入').click()
  }
  try {
    page.setDefaultTimeout(4500)
    await page.route('**/api/state', (r) => r.fulfill({ json: state }))
    await page.route('**/api/action', (r) => {
      const cmd = r.request().postDataJSON()
      assert.equal(cmd.op, 'read')
      calls.push(cmd.type)
      return r.fulfill({ status: 400, json: { error: '无法读取测试账号' } })
    })
    await open([])
    await page.getByText(/当前服务没有提供/).waitFor()
    await open(undefined)
    await page.locator('.agent-list button').click()
    await page.getByText('暂时无法读取账号').waitFor()
    assert.deepEqual(calls, ['account'])
    await open([
      ...agents.map((a) => ({ ...a, installed: true })),
      { id: 'claude', title: 'Claude Code', installed: true, protocol: 'acp' },
      { id: 'antigravity', title: 'Antigravity', installed: false, protocol: 'acp' },
      { id: 'trae', title: 'Trae', installed: false },
      ...Array.from({ length: 16 }, (_, i) => ({
        id: 'custom-' + i,
        title: '独立工作区 ' + i,
        installed: false,
      })),
      { id: 'long', title: 'LongName'.repeat(9), installed: false },
    ])
    const rows = page.locator('.agent-list button')
    const search = page.getByRole('textbox', { name: '搜索 Agent' })
    await search.waitFor()
    assert.equal(await rows.count(), 22)
    await page.getByRole('dialog').screenshot({ path: output + '/agent-directory.png' })
    await search.fill('acP')
    assert.equal(await rows.count(), 3)
    await search.fill('DSH')
    assert.equal(await rows.count(), 1)
    await search.fill('claude')
    await rows.first().press('Enter')
    await page.getByText('请在 Claude Code 中管理账号。').waitFor()
    await page.keyboard.press('Escape')
    assert.equal(await search.inputValue(), 'claude')
    assert.ok(await rows.first().evaluate((e) => e === document.activeElement))
    await search.fill('missing-agent')
    await page.getByText(/没有匹配的 Agent/).waitFor()
    await button('显示全部').click()
    await page.setViewportSize({ width: 375, height: 700 })
    await page.addStyleTag({ content: '.agent-settings{font-size:125%}' })
    await rows.last().focus()
    const top = () => page.locator('.agent-list').evaluate((el) => el.scrollTop)
    const before = await top()
    assert.ok(before > 0)
    await rows.last().press('Enter')
    await page.getByText(/请安装 LongName/).waitFor()
    await button('Agent 列表').click()
    assert.equal(await top(), before)
    assert.ok(
      await page
        .locator('.agent-list, .pref-detail, .modal')
        .evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth + 1)),
    )
    await search.fill('antigravity')
    await search.press('Escape')
    assert.equal(await search.inputValue(), '')
    assert.equal(calls.filter((c) => c === 'account').length, 1)
    assert.ok(calls.includes('agentAccount'))
  } finally {
    await page.close()
  }
}
