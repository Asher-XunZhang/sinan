import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
export async function materialBrowser({ page, home, output, resize }) {
  const view = page.locator('.materials')
  const button = (name) => view.getByRole('button', { name, exact: true })
  const open = (name) => view.locator('button.mat-line').filter({ hasText: name }).first().click()
  const query = view.getByLabel('搜索资料')
  const expectCount = (n) => view.getByText('共 ' + n + ' 项', { exact: true }).waitFor()
  if (!resize) {
    await open('角色对话')
    await view.locator('.mat-line').first().click()
    await view.locator('.mat-line').first().click()
    await button('删除').click()
    await button('确认删除').click()
    await expectCount(0)
    await button('全部资料').click()
  }
  const items = Array.from({ length: 187 }, (_, i) => {
    const role = [
      '项目协调',
      '数据分析',
      '体验设计',
      '研发管理',
      '技术写作',
      '产品研究',
      '质量保障',
      '平台工程',
      '后端开发',
      '前端开发',
      '客户支持',
    ][i % 11]
    const base = { title: '执行 · 产品迭代', group: role, phase: 'work', at: 1730000000000 + i * 10000 }
    if (i < 11)
      return { ...base, title: '岗位通用', kind: 'methodology', data: { text: '核对范围并明确交付条件。' } }
    if (i < 105)
      return {
        ...base,
        kind: 'method',
        data: {
          when: '核对第 ' + i + ' 批接口变更',
          how: '复查原有用例和边界条件。',
          avoid: '',
          verify: '对比回放结果。',
        },
      }
    if (i < 170)
      return {
        ...base,
        kind: 'history',
        data: { lesson: '先核对交接清单 ' + i, next: '匹配交付范围。', feedback: '已完成' },
      }
    return {
      ...base,
      title: '版本验收 ' + i,
      group: '协作看板',
      kind: 'dialogue',
      data: { text: '确认第 ' + i + ' 项需求。' },
    }
  })
  const file = (rows) =>
    view.getByLabel('选择资料文件').setInputFiles({
      name: '验证.materials.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ format: 'sinan.materials', version: 1, items: rows })),
    })
  const twoFiles = [items.slice(0, 101), items.slice(100)].map((list, i) => ({
    name: i + '.materials.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 'sinan.materials', version: 1, items: list })),
  }))
  await view.getByLabel('选择资料文件').setInputFiles(twoFiles)
  await view.getByText('新增 187 项 · 重复 1 项 · 冲突 0 项').waitFor()
  await button('导入 187 项').click()
  await expectCount(187)
  await view.locator('.mat-line').first().waitFor()
  if (!process.env.SINAN_DEMO)
    await page
      .locator('.modal')
      .last()
      .screenshot({ path: output + '/materials.png' })
  await open('岗位手册')
  await button('下一页').click()
  await view.getByLabel('跳到第几页').selectOption('1')
  await view.getByLabel('跳到第几页').selectOption('2')
  await open('平台工程')
  await button('Skill').click()
  await query.fill('肯定没有匹配的词')
  await expectCount(0)
  await query.fill('接口变更')
  await expectCount(8)
  if (!process.env.SINAN_DEMO)
    await page
      .locator('.modal')
      .last()
      .screenshot({ path: output + '/materials-list.png' })
  await button('全部资料').click()
  await query.fill('交接清单')
  await expectCount(65)
  await button('下一页').click()
  await open('交接清单')
  await button('编辑').click()
  await view.getByLabel('复盘心得').fill('交接清单已校对')
  await button('保存').click()
  await view.getByText('交接清单已校对', { exact: true }).waitFor()
  await button('返回搜索结果').click()
  assert.equal(await view.getByLabel('跳到第几页').inputValue(), '2')
  if (resize) await resize(620)
  else await page.setViewportSize({ width: 510, height: 740 })
  assert(await view.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  if (resize) await resize(1260)
  else await page.setViewportSize({ width: 1440, height: 900 })
  await button('导出').click()
  await view.getByLabel('保存目录').fill(home)
  const done = page.waitForResponse((r) => r.url().endsWith('/api/export'))
  await button('导出 JSON').click()
  assert((await done).ok())
  const exported = JSON.parse(
    readFileSync(home + '/' + readdirSync(home).find((x) => x.endsWith('.materials.json')), 'utf8'),
  )
  assert.equal(exported.items.length, 65)
  assert(exported.items.some((m) => m.data.lesson === '交接清单已校对'))
  await file(items)
  await view.getByText('新增 0 项 · 重复 186 项 · 冲突 1 项').waitFor()
  await button('取消').click()
  await button('清空搜索').click()
  await expectCount(187)
  await query.fill('接口变更')
  await expectCount(94)
  await button('批量选择').click()
  await button('全选当前结果（94）').click()
  await view.getByText('已选 94 项').waitFor()
  await button('清空选择').click()
  await view.getByLabel('本页全选').check()
  await button('下一页').click()
  const box = view.locator('.mat-line input').first()
  await box.press('Space')
  assert(await box.isChecked())
  assert(
    await box.evaluate((el) => {
      const b = el.getBoundingClientRect(),
        text = el.nextElementSibling.getBoundingClientRect()
      return b.right < text.left && b.top >= text.top && b.bottom <= text.bottom
    }),
  )
  assert(
    await view.locator('.mat-pages label').evaluate((el) => getComputedStyle(el).flexDirection === 'row'),
  )
  if (!resize) {
    await page.setViewportSize({ width: 540, height: 780 })
    await view.evaluate((el) => (el.style.zoom = '1.25'))
    assert(await view.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await view.evaluate((el) => (el.style.zoom = ''))
    await page.setViewportSize({ width: 1440, height: 900 })
  }
  await query.focus()

  await view.getByText('已选 9 项').waitFor()
  if (!process.env.SINAN_DEMO)
    await page
      .locator('.modal')
      .last()
      .screenshot({ path: output + '/material-selection.png' })
  await button('导出选中').click()
  await button('选择目录').click()
  const picker = page.getByRole('dialog', { name: '选择导出目录' })
  await picker.getByRole('button', { name: '桌面', exact: true }).click()
  const target = join(home, 'Desktop')
  await picker.locator('.directory-picker[aria-busy="false"]').waitFor()
  assert.equal(await picker.getByLabel('目录路径').inputValue(), target)
  const choose = picker.getByRole('button', { name: '选择此目录' })
  if (resize) await resize(620, 450)
  else await page.setViewportSize({ width: 620, height: 450 })
  const fullyVisible = (button) =>
    button.evaluate((el) => {
      const { x, width, top, bottom } = el.getBoundingClientRect()
      return [top + 2, bottom - 2].every((y) => el.contains(document.elementFromPoint(x + width / 2, y)))
    })
  assert(await fullyVisible(choose), '「选择此目录」按钮应完整可见，无需自动滚动')
  await choose.click()
  await picker.waitFor({ state: 'detached' })
  assert(await fullyVisible(button('导出 JSON')), '返回后应能直接导出')
  if (resize) await resize(1260)
  else await page.setViewportSize({ width: 1440, height: 900 })
  assert.equal(await view.getByLabel('保存目录').inputValue(), target)
  const sent = page.waitForResponse((r) => r.url().endsWith('/api/export'))
  await button('导出 JSON').click()
  assert((await sent).ok())
  const path =
    home + '/Desktop/' + readdirSync(home + '/Desktop').find((x) => x.endsWith('.materials.json'))
  const saved = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(saved.items.length, 9)
  assert(saved.items.every((r) => r.kind === 'method'))
  await button('删除选中').click()
  await view.getByText('Skill 9 项').waitFor()
  await button('取消').click()
  await expectCount(94)
  await button('删除选中').click()
  await button('确认删除').click()
  await expectCount(85)
  await button('清空搜索').click()
  await expectCount(178)
  await view.getByLabel('选择资料文件').setInputFiles(path)
  await button('导入 9 项').click()
  await expectCount(187)
}
