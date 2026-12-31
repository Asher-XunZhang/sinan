import {checkFocus} from './appearance-ui.mjs'
import assert from 'node:assert/strict'
import { choose } from './picker.mjs'
export async function decisionsUI(ctx, url, state, output) {
  const page = await ctx.newPage()
  try {
    page.setDefaultTimeout(3500)
    const o = state.orgs[0],
      now = Date.now(),
      org = o.id
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    state.events = Array.from({ length: 67 }, (_, i) => ({
      org,
      id: 'event-' + i,
      at: now - i * 4000000,
      message: [
        '试行独立选题与交付',
        '核对试用方法的验证依据',
        '更新项目「客户端维护」',
        '维持现有分工',
        '修改岗位管理关系',
        '更新组织复盘设置',
      ][i % 6],
      source: ['集体决策', '任务复盘', '手动', '集体决策', '手动', '手动'][i % 6],
      ...(i % 6 === 0
        ? {
            reason: '第 ' + i + ' 项提案。分别收集两份选题建议，先核对用户影响，再确定交付顺序。',
            proposal: i < 13 ? 'pending' : 'accepted',
            deferred: i === 6,
            revision: i === 12 ? -1 : o.rev,
            plan: { changes: ['调整选题与交付职责'], roles: [] },
            votes: o.roles.slice(0, 3).map((r, n) => ({
              title: r.title,
              summary: ['独立选择两份候选再排序', '先确认问题可以复现', '先核对样本量'][n],
              approve: n < 2,
            })),
          }
        : {}),
    }))
    state.jobs = []
    await page.route('**/api/state', (r) => r.fulfill({ json: state }))
    await page.setViewportSize({ width: 1280, height: 930 })
    await page.goto(url + '/?tab=events')
    const browser = page.locator('.dec-browser')
    const rows = browser.locator('.dec-row')
    const pending = browser.getByRole('button', { name: '待我处理 · 1' })
    await pending.waitFor()
    await checkFocus(page,'.dec-tools label')
    assert.equal(await rows.count(), 10)
    await browser.locator('.decision-evidence summary').click()
    await page.screenshot({ path: output + '/decision-browser.png' })
    await pending.dblclick()
    assert.equal(await rows.count(), 1)
    await pending.click()
    await browser.getByLabel('下一页决议').click()
    assert.match(await browser.locator('.dec-pager').innerText(), /2\s*\/\s*7/)
    await browser.getByRole('button', { name: /项目调整/ }).click()
    await browser.getByLabel('搜索组织决议').fill('客户端维护')
    assert.equal(await rows.count(), 10)
    await browser.getByText('清除筛选').first().click()
    await browser.getByLabel('搜索组织决议').fill('第 66 项')
    assert.equal(await rows.count(), 1)
    await browser.getByText('清除筛选').first().click()
    await choose(browser.getByLabel('决议状态'), '已过期')
    assert.equal(await rows.count(), 1)
    assert.equal(await browser.getByText('采纳方案').count(), 0)
    await browser.getByText('清除筛选').first().click()
    await page.setViewportSize({ width: 390, height: 780 })
    await browser.getByLabel('下一页决议').click()
    await rows.nth(3).click()
    await browser.getByText('返回决议列表').click()
    assert.match(await browser.locator('.dec-pager').innerText(), /2\s*\/\s*7/)
    assert(await browser.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await page.screenshot({ path: output + '/decision-compact.png', fullPage: true })
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
