import { appearanceUI } from './appearance-ui.mjs'
import { topicsUI } from './topics-ui.mjs'
import { historyScope } from './history-scope.mjs'
import { materialBrowser } from './material-browser.mjs'
import { graphLayout } from './graph-layout.mjs'
import { checkPreparation } from './preparation.mjs'
import { officeReports } from './office-reports.mjs'
import { agentDirectory } from './agent-directory.mjs'
import { choose } from './picker.mjs'
import { embedded } from './embedded.mjs'
import { chatSelection } from './chat-selection.mjs'
import { activity } from './activity.mjs'
import { taskFactsUI } from './task-facts-ui.mjs'
import { chromium } from 'playwright-core'
import { spawn, execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
  readFileSync,
  linkSync,
  symlinkSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
const session = 'sinan-ui-' + process.pid
const home = realpathSync(mkdtempSync(tmpdir() + '/' + session + '-'))
const profile = join(home, 'isolated-profile')
const output = process.env.SINAN_DEMO ? 'docs/media' : 'output/playwright'
mkdirSync(output, { recursive: true })
const port = 50000 + (process.pid % 9000)
const url = 'http://127.0.0.1:' + port
const projectPath = join(home, 'Projects', '研发 01', '示例项目')
mkdirSync(projectPath, { recursive: true })
mkdirSync(home + '/Projects/.隐藏目录')
writeFileSync(home + '/Projects/private.txt', 'test')
const fileLinks = [join(home, 'Projects', 'private.txt'), join(home, 'Projects', '普通文件链接')]
try {
  symlinkSync(...fileLinks)
} catch (error) {
  if (process.platform !== 'win32' || error.code !== 'EPERM') throw error
  linkSync(...fileLinks)
}
for (const d of [
  'Projects/设计组',
  'Projects/运营组',
  'Projects/研发 02',
  'Projects/文档',
  'Desktop',
  'Documents',
])
  mkdirSync(home + '/' + d)
const app = spawn(process.execPath, ['plugins/codex-council/council.mjs', 'serve'], {
  env: {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: home + '/.codex',
    COUNCIL_HOME: home,
    COUNCIL_PORT: String(port),
    COUNCIL_CODEX: resolve('tests/role-cli.mjs'),
  },
  stdio: ['ignore', 'pipe', 'inherit'],
  windowsHide: true,
})
function processes() {
  const output =
    process.platform === 'win32'
      ? execFileSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `[Console]::OutputEncoding = [Text.Encoding]::UTF8
       Get-CimInstance Win32_Process -Filter "Name LIKE '%chrome%.exe' OR Name = 'chromium.exe'" |
         ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name) $($_.CommandLine)" }`,
          ],
          { encoding: 'utf8', windowsHide: true },
        )
      : execFileSync('ps', ['-ax', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
  return output
    .split('\n')
    .filter((line) => line.includes(profile))
    .map((line) => line.trim().split(/\s+/).slice(0, 3))
}
let ctx, page
async function checkInterval(page, state, btn) {
  const viewport = page.viewportSize()
  const cycle = page.getByLabel('定期维护', { exact: true })
  const units = page.getByLabel('周期单位')
  const amount = page.getByLabel('间隔数值')
  const network = page.getByLabel('项目联网')
  const inherited = (await state()).settings?.network ? '开启' : '关闭'
  async function saveAndReopen(minutes, value, unit) {
    await btn('保存').click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    const project = (await state()).projects[0]
    assert.equal(project.interval, minutes)
    assert.equal(project.network ?? 'inherit', 'inherit')
    await btn('项目设置').click()
    assert.equal(await cycle.getAttribute('data-value'), 'custom')
    assert.equal(await amount.inputValue(), value)
    assert.equal(await units.getAttribute('data-value'), unit)
    assert.equal(await network.getAttribute('data-value'), 'inherit')
  }
  assert.equal(await network.getAttribute('data-value'), 'inherit')
  assert.ok((await network.innerText()).includes('跟随司南默认 · ' + inherited))
  await page.setViewportSize({ width: 390, height: 840 })
  await choose(cycle, 'custom')
  for (const [unit, value] of [
    ['1', '14'],
    ['1440', '366'],
    ['60', '0'],
    ['60', '2.5'],
    ['60', ''],
  ]) {
    if ((await units.getAttribute('data-value')) !== unit) await choose(units, unit)
    await amount.fill(value)
    assert.ok(await btn('保存').isDisabled(), unit + '/' + value)
  }
  await amount.fill('8')
  await page.getByText('每 8 小时运行一次，每天 3 次', { exact: true }).waitFor()
  for (const field of [amount, units, network]) {
    const r = await field.boundingBox()
    assert.ok(r.x >= 0 && r.x + r.width <= 390)
  }
  await saveAndReopen(480, '8', '60')
  await page.setViewportSize(viewport)
  await choose(units, '1')
  await amount.fill('90')
  await saveAndReopen(90, '90', '1')
}

async function run() {
  await Promise.race([
    once(app.stdout, 'data'),
    once(app, 'exit').then(() => {
      throw Error('service failed')
    }),
  ])
  ctx = await chromium.launchPersistentContext(profile, {
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    viewport: { width: 1440, height: 900 },
  })
  console.log({
    session,
    controller: process.pid,
    service: app.pid,
    profile,
    browserAndChildren: processes(),
  })
  page = ctx.pages()[0]
  const errors = []
  page.on('pageerror', (e) => {
    console.log(e)
    errors.push(e.message)
  })
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) console.log(m.text().slice(0, 240))
  })
  page.setDefaultTimeout(4500)
  const btn = (name) => page.getByRole('button', { name, exact: true }).first()
  const card = (name) => page.locator('[data-role="' + name + '"]')
  const state = async () =>
    await (await ctx.request.get(url + '/api/state', { headers: { 'x-council': '1' } })).json()
  const parent = async (title) => {
    const roles = (await state()).orgs[0].roles
    return roles.find((r) => r.id === roles.find((r) => r.title === title).parent)?.title
  }
  const connect = async (from, to) => {
    await from.click({ button: 'right' })
    await page.locator('.role-menu').getByText('调整关系').click()
    await page.locator('.pick-role').waitFor()
    await to.click()
  }
  const moveCard = async (from, to) => {
    const button = 'left'
    const a = await from.boundingBox(),
      b = await to.boundingBox()
    assert.ok(a?.width && b?.width)
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down({ button })
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 24 })
    await page.mouse.up({ button })
    await wait(380)
  }
  if (process.env.SINAN_DEMO) await (await import('./demo.mjs')).record(ctx, url, await state())
  if (!process.argv.includes('--task-facts') && !process.argv.includes('--history-scope'))
    await topicsUI(ctx, url, await state(), output)
  if (!process.argv.includes('--task-facts') && !process.argv.includes('--history-scope'))
    await (await import('./decisions-ui.mjs')).decisionsUI(ctx, url, await state(), output)
  if (process.argv.includes('--topics')) {
    await activity(ctx, url, await state())
    return
  }
  if (!process.argv.includes('--task-facts')) await historyScope(ctx, url, await state(), output)
  if (process.argv.includes('--history-scope')) return
  await taskFactsUI(ctx, url, await state(), projectPath)
  if (process.argv.includes('--task-facts')) return
  await appearanceUI(ctx, url, await state(), output)
  await graphLayout(ctx, url, await state(), output)
  await checkPreparation(ctx, url, await state(), output)
  await agentDirectory(ctx, url, await state(), output)
  await activity(ctx, url, await state())
  await officeReports(ctx, url, await state(), output)
  await chatSelection(ctx, url, await state())
  await page.goto(url + '/?tab=graph')
  await card('首席执行官').waitFor()
  await wait(500)
  console.log('nodes', await card('首席执行官').boundingBox())
  await page.screenshot({ path: output + '/organization.png' })
  await btn('司南设置').click()
  const switches = page.getByRole('dialog').getByRole('switch')
  assert.equal(await switches.first().isChecked(), false)
  assert.equal(await btn('保存权限').count(), 0)
  await page.route(
    '**/api/action',
    (r) => r.fulfill({ status: 409, json: { error: '模拟权限保存冲突' } }),
    { times: 1 },
  )
  await switches.first().click()
  await page.getByText('未保存，已恢复上次的设置').waitFor()
  assert.equal(await switches.first().isChecked(), false)
  const saved = page.waitForResponse(
    async (r) => r.url().endsWith('/api/action') && (await r.json()).state?.settings?.ask === true,
  )
  await page.route(
    '**/api/action',
    async (r) => {
      await wait(280)
      await r.continue()
    },
    { times: 1 },
  )
  await switches.first().check()
  await switches.last().check()
  await switches.first().uncheck()
  await btn('关闭').click()
  await saved
  await btn('司南设置').click()
  assert.equal(await switches.first().isChecked(), false)
  assert.equal(await switches.last().isChecked(), true)
  await page.screenshot({ path: output + '/settings.png' })
  await btn('对话偏好').click()
  const usageSwitch = page.getByRole('switch', { name: '显示任务用量' })
  assert.ok(!(await usageSwitch.isChecked()))
  for (const enabled of [true, false]) {
    const save = page.waitForResponse(
      async (r) =>
        r.url().endsWith('/api/action') && (await r.json()).state?.settings?.showTaskUsage === enabled,
    )
    await usageSwitch.click()
    await save
    assert.equal((await state()).settings.showTaskUsage, enabled)
  }
  await btn('YAML 模板').click()
  const yaml = page.getByLabel('模板 YAML')
  await page.waitForFunction(() => document.querySelector('.pref-code')?.value.includes('研发总监'))
  const builtin = await yaml.inputValue()
  assert.ok(await btn('恢复默认').isDisabled())
  await yaml.fill('version: invalid')
  await btn('恢复默认').click()
  await btn('确认恢复默认').click()
  assert.equal(await yaml.inputValue(), builtin)
  assert.ok(await btn('恢复默认').isDisabled())
  await yaml.fill(builtin.replaceAll('研发总监', '技术负责人'))
  await btn('保存模板').click()
  await btn('恢复默认').click()
  await btn('确认恢复默认').click()
  await page.waitForFunction(() => document.querySelector('.pref-code')?.value.includes('研发总监'))
  await btn('Agent 接入').click()
  await page.locator('.agent-list').getByRole('button', { name: /Codex/ }).click()
  await page.getByText('a***@example.com').waitFor()
  await btn('切换 Codex 账号').click()
  await page.getByText('打开官方登录页').waitFor()
  await btn('取消登录').click()
  await btn('切换 Codex 账号').waitFor()
  await btn('会话检索').click()
  await btn('添加会话').click()
  await page.getByText('研发讨论 5').waitFor()
  await btn('全选已加载').click()
  await page.getByText('已选 6 条').waitFor()
  await btn('仅授权检索').click()
  await btn('角色对话').click()
  await choose(page.getByLabel('发送快捷键'), 'enter')
  await page.waitForFunction(() => document.querySelector('.send-key')?.dataset.value === 'enter')
  const composer = page.getByLabel('消息内容')
  await composer.fill('检索已选会话')
  await composer.press('Shift+Enter')
  assert.equal(await composer.inputValue(), '检索已选会话\n')
  await composer.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(await composer.inputValue(), '检索已选会话\n')
  await composer.press('Enter')
  await page.getByText('命中 6 条授权会话').waitFor({ timeout: 8000 })
  assert.equal(
    await page
      .locator('.chat-feed small')
      .filter({ hasText: /依据 · .*轮次/ })
      .count(),
    1,
  )
  const firstChat = await page.getByLabel('当前任务').getAttribute('data-value')
  await btn('新对话').click()
  assert.equal(await page.locator('.chat-feed article').count(), 0)
  assert.equal(await page.getByLabel('执行项目').count(), 0)
  await composer.fill('保留这份草稿')
  const trigger = page.getByLabel('当前任务')
  const emptyScope = await trigger.getAttribute('data-value')
  await trigger.click()
  const menu = page.locator('.history-menu')
  await menu.getByLabel('删除对话').first().click()
  await btn('取消').click()
  assert.equal(await trigger.getAttribute('data-value'), emptyScope)
  assert.equal(await composer.inputValue(), '保留这份草稿')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await choose(page.getByLabel('当前任务'), firstChat)
  await page.getByText('命中 6 条授权会话').waitFor()
  await page.getByLabel('消息内容').fill('先向我确认再预约')
  await btn('发送').click()
  await page.getByText('起止时间是什么？').waitFor()
  assert.equal((await state()).jobs.length, 0)
  await btn('取消执行').click()
  await btn('司南设置').click()
  await btn('保存的资料').click()
  await materialBrowser({ page, home, output })
  await btn('关闭').click()
  await btn('组织架构').click()
  assert.equal(await btn('交给 CEO').count(), 0)
  await btn('CEO 办公室').click()
  const intake = page.locator('.office-compose')
  await intake.getByLabel('发给首席执行官').fill('这周可以先做什么？')
  await intake.getByRole('button', { name: '接入项目' }).click()
  await page.getByLabel('项目目录').waitFor()
  await btn('取消').click()
  assert.equal(await intake.locator('textarea').inputValue(), '这周可以先做什么？')
  await intake.getByRole('button', { name: '发送' }).click()
  await page.locator('.chat-feed').getByText('这周可以先做什么？').waitFor()
  await page.locator('.chat-feed .mine').getByText('已回复', { exact: true }).waitFor()
  assert.equal((await state()).jobs.length, 0)
  await page.locator('.chat-feed .role-reply').first().waitFor()
  await page.locator('.chat-feed').screenshot({ path: output + '/dialogue-bubbles.png' })
  await btn('组织架构').click()
  for (const [op, label] of [
    ['lock', '锁定角色'],
    ['unlock', '解锁角色'],
  ]) {
    await page.locator('.batch-trigger').click()
    const batch = page.locator('.batch')
    await choose(batch.getByRole('combobox').first(), op)
    for (const who of ['前端工程师', '后端工程师'])
      await batch.getByRole('checkbox', { name: new RegExp(who) }).check()
    await btn('确认' + label).click()
    await batch.waitFor({ state: 'hidden' })
    const people = (await state()).orgs[0].roles.filter((r) =>
      ['前端工程师', '后端工程师'].includes(r.title),
    )
    assert.deepEqual(
      people.map((r) => r.pinned),
      [op === 'lock', op === 'lock'],
    )
  }
  await card('研发总监').click({ button: 'right' })
  await page.locator('.role-menu').getByText('编辑角色').click()
  const roleForm = page.getByRole('dialog')
  await roleForm.getByRole('checkbox', { name: '管理组织架构' }).check()
  await roleForm.getByRole('checkbox', { name: '优化指令响应' }).check()
  await roleForm.screenshot({ path: 'output/playwright/permissions.png' })
  await btn('取消').click()
  await page.getByText('岗位手册', { exact: true }).click()
  await page.getByRole('dialog').getByText('完成任务后', { exact: false }).waitFor()
  const guide = roleForm.getByText('方法论与生效范围', { exact: false }).first()
  await guide.focus()
  await guide.press('Enter')
  await roleForm.getByText('角色会根据实践记录', { exact: false }).waitFor()
  await roleForm.getByText('问题定义、分析思路', { exact: false }).waitFor()
  await roleForm.screenshot({ path: 'output/playwright/methodology.png' })
  await guide.press('Enter')
  await btn('关闭').click()
  await card('首席执行官').click({ button: 'right' })
  await page.locator('.role-menu').waitFor()
  assert.equal(await page.locator('.role-menu .danger').count(), 0)
  await page.locator('.role-menu').getByText('编辑角色').click()
  const ruleAccess = roleForm.getByRole('checkbox', { name: '管理组织规则' })
  assert.ok(await ruleAccess.isChecked())
  assert.ok(await roleForm.getByRole('checkbox', { name: '管理组织架构' }).isDisabled())
  await ruleAccess.uncheck()
  assert.equal(await roleForm.getByLabel('职责').count(), 0)
  assert.equal(await roleForm.getByLabel('直属上级').count(), 0)
  assert.ok(await roleForm.getByLabel('模型 ID').isVisible())
  const originalChief = (await state()).orgs[0].roles[0]
  await roleForm.getByLabel('角色名称').fill('总负责人')
  await choose(roleForm.getByRole('combobox').last(), { index: 0 })
  await btn('保存').click()
  await roleForm.waitFor({ state: 'hidden' })
  assert.equal((await state()).orgs[0].roles[0].effort, '')
  assert.equal((await state()).orgs[0].roles[0].canManageRules, false)
  await page.reload()
  await card('总负责人').click()
  assert.equal((await state()).orgs[0].roles[0].id, originalChief.id)
  assert.equal(await parent('研发总监'), '总负责人')
  await btn('编辑角色').click()
  await ruleAccess.check()
  await roleForm.getByLabel('角色名称').fill('首席执行官')
  await btn('保存').click()
  await card('首席执行官').waitFor()
  await card('研发总监').click({ button: 'right' })
  await page.locator('.role-menu .danger').click()
  await page.getByText(/将直接向「首席执行官」汇报/).waitFor()
  await btn('确认删除').click()
  await card('研发总监').waitFor({ state: 'detached' })
  assert.equal(await parent('后端工程师'), '首席执行官')
  await btn('组织决议').click()
  await btn('撤销调整').click()
  await btn('组织架构').click()
  await card('研发总监').waitFor()
  await wait(500)
  await card('后端工程师').click({ button: 'right' })
  await page.locator('.role-menu').getByText('调整关系').click()
  await page.keyboard.press('Escape')
  await page.locator('.pick-role').waitFor({ state: 'detached' })
  await moveCard(card('后端工程师'), card('产品总监'))
  assert.equal(await parent('后端工程师'), '研发总监')
  assert.ok((await state()).orgs[0].roles.find((r) => r.title === '后端工程师').pos)
  await btn('整理布局').click()
  await wait(550)
  async function reassign(from, to) {
    await connect(from, to)
    await page
      .getByRole('dialog')
      .getByText(/直属上级将由/)
      .waitFor()
    await btn('保存').click()
    await wait(480)
  }
  async function relationCard(from, to) {
    await connect(card(from), card(to))
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    const info = await dialog.evaluate((node) => ({
      text: node.innerText,
      fields: Array.from(
        node.querySelectorAll('.picker,input:not([type=hidden])'),
        (el) => el.dataset.value ?? el.value,
      ),
      selected: node.querySelector('.relation-options .selected').innerText,
    }))
    await btn('取消').click()
    return info
  }
  for (const [a, b] of [
    ['产品总监', '后端工程师'],
    ['研发总监', '前端工程师'],
    ['运营总监', '产品总监'],
    ['项目经理', '后端工程师'],
  ])
    assert.notDeepEqual((await relationCard(a, b)).fields, (await relationCard(b, a)).fields)
  await connect(card('产品总监'), card('运营总监'))
  await page.getByRole('dialog').getByText('平级协作', { exact: true }).waitFor()
  assert.equal(
    await page
      .getByRole('dialog')
      .getByText(/直属管理|项目管理/)
      .count(),
    2,
  )
  await btn('取消').click()
  await reassign(card('产品总监'), card('后端工程师'))
  assert.equal(await parent('后端工程师'), '产品总监')
  await btn('撤销最近一次改线').click()
  await wait(300)
  assert.equal(await parent('后端工程师'), '研发总监')
  await reassign(card('运营总监').locator('strong'), card('前端工程师').locator('.model'))
  assert.equal(await parent('前端工程师'), '运营总监')
  await reassign(card('研发总监'), card('前端工程师'))
  assert.equal(await parent('前端工程师'), '研发总监')
  await page.locator('.filter-toggle').click()
  const department = page.getByLabel('部门筛选', { exact: true })
  await department.click()
  const departmentItems = page.locator('.picker-list:visible [role="option"] .picker-label')
  await departmentItems.nth(3).waitFor()
  const names = await departmentItems.allTextContents()
  assert.deepEqual(
    names.map((x) => x.trim()),
    ['全部部门', '研发部', '运营部', '产品部'],
  )
  await page.locator('.picker-list:visible [role="option"]').filter({ hasText: '研发部' }).click()
  await page.locator('.layer-panel').getByText('完成').click()
  assert.match(await page.getByLabel('移除部门筛选').innerText(), /研发部/)
  await page.getByLabel('移除部门筛选').click()
  await page.locator('.filter-toggle').click()
  await choose(page.getByLabel('关系筛选', { exact: true }), 'mentor')
  await page.locator('.layer-panel').getByText('完成').click()
  await connect(card('运营总监'), card('前端工程师'))
  await page.getByRole('dialog').getByText('技术指导', { exact: true }).click()
  await btn('保存').click()
  await wait(300)
  assert.equal(await parent('前端工程师'), '研发总监')
  assert.equal(
    (await state()).orgs[0].links.find((l) => l.kind === 'mentor').target,
    (await state()).orgs[0].roles[4].id,
  )
  await page.locator('.filter-toggle').click()
  await choose(page.getByLabel('关系筛选', { exact: true }), 'manage')
  await page.locator('.layer-panel').getByText('完成').click()
  await card('项目经理').click()
  await wait(500)
  await page.screenshot({ path: output + '/matrix.png' })
  await page.locator('.filter-toggle').click()
  await choose(page.getByLabel('关系筛选', { exact: true }), 'parent')
  await page.locator('.layer-panel').getByText('完成').click()
  await reassign(card('运营总监'), card('前端工程师'))
  assert.equal(await parent('前端工程师'), '运营总监')
  await page.reload()
  await card('前端工程师').click()
  await btn('编辑角色').click()
  const ceiling = page.getByRole('spinbutton', { name: /每个项目的同岗并发上限/ })
  assert.equal(await ceiling.inputValue(), '')
  await ceiling.fill('6')
  await page.getByLabel('角色名称').fill('前端工程师 02')
  await choose(page.getByLabel('推理档位'), 'low')
  await btn('保存').click()
  await card('前端工程师 02').waitFor()
  await card('前端工程师 02').click({ button: 'right' })
  await page.locator('.role-menu').getByText('编辑角色').click()
  assert.equal(await ceiling.inputValue(), '6')
  await ceiling.fill('')
  await btn('保存').click()
  await ceiling.waitFor({ state: 'hidden' })
  assert.equal(
    (await state()).orgs[0].roles.find((x) => x.title === '前端工程师 02').instanceLimit,
    undefined,
  )
  await btn('项目').click()
  await btn('接入项目').click()
  await page.getByLabel('项目名称').fill('验证目录')
  await page.getByText('由组织按任务安排', { exact: true }).waitFor()
  await btn('选择目录').click()
  await btn('研发 01').waitFor()
  const address = page.getByRole('textbox', { name: '目录路径', exact: true })
  const pickerProject = page.getByRole('dialog', { name: '选择项目目录' })
  if (process.platform === 'win32') {
    const disks = pickerProject.getByRole('group', { name: '此电脑' })
    const expected = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', '[IO.DriveInfo]::GetDrives().Name'],
      { encoding: 'utf8', windowsHide: true },
    ).trim().split(/\r?\n/)
    await disks.waitFor()
    assert.deepEqual(await disks.locator('button[aria-pressed]').allTextContents(),
      expected.map((root) => root.slice(0, 2)))
  }
  assert.equal(await address.inputValue(), join(home, 'Projects'))
  await address.fill(join(home, 'Projects', 'private.txt'))
  await btn('选择此目录').click()
  await pickerProject.getByRole('alert').waitFor()
  assert.equal(await address.inputValue(), join(home, 'Projects', 'private.txt'))
  await address.fill(join(home, 'Projects'))
  await address.press('Enter')
  await pickerProject.locator('.directory-picker[aria-busy="false"]').waitFor()
  await btn('研发 01').waitFor()
  assert.equal(await page.getByText('private.txt').count(), 0)
  assert.equal(await page.getByText('普通文件链接').count(), 0)
  assert.equal(await page.getByText('.隐藏目录').count(), 0)
  await page.getByLabel('显示隐藏目录').check()
  await btn('.隐藏目录').waitFor()
  await page.getByLabel('显示隐藏目录').uncheck()
  await btn('.隐藏目录').waitFor({ state: 'hidden' })
  await btn('研发 01').click()
  await btn('示例项目').waitFor()
  await btn('返回上级目录').click()
  await btn('运营组').waitFor()
  await page.getByLabel('搜索当前目录').fill('研发')
  assert.equal(await btn('运营组').count(), 0)
  await btn('研发 01').click()
  await btn('示例项目').click()
  await page.getByText('没有可见的子目录').waitFor()
  await btn('选择此目录').click()
  await pickerProject.waitFor({ state: 'detached' })
  assert.equal(await page.getByLabel('项目目录').inputValue(), projectPath)
  assert.equal(await page.getByLabel('项目名称').inputValue(), '验证目录')
  await btn('选择目录').click()
  await page.getByText('没有可见的子目录').waitFor()
  await btn('返回上级目录').click()
  await btn('示例项目').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.getByLabel('项目目录').inputValue(), projectPath)
  await page.getByLabel('长期维护目标').fill('周期可暂停')
  await page.getByText('CEO 逐级派工', { exact: true }).waitFor()
  await choose(page.getByLabel('项目优先级'), '2')
  await checkInterval(page, state, btn)
  await choose(page.getByLabel('定期维护'), '60')
  await btn('保存').click()
  assert.equal((await state()).projects[0].priority, 2)
  assert.equal((await state()).projects[0].review, 'adaptive')
  assert.equal((await state()).projects[0].directory, projectPath)
  const releasePanel = page.locator('.project-release').first()
  await releasePanel.locator('summary').click()
  await releasePanel.getByRole('button', { name: '修改规则' }).click()
  await releasePanel.getByLabel('递增位置').selectOption('minor')
  await releasePanel.getByLabel('基准版本').fill('0.11.5')
  await releasePanel.getByLabel('步长').fill('2')
  assert.equal(await releasePanel.locator('output').textContent(), '下一版 v0.13.0')
  await releasePanel.getByRole('button', { name: '保存规则' }).click()
  await releasePanel.getByText('次版本号 +2 · 下一版 v0.13.0').waitFor()
  assert.equal((await state()).projects[0].numbering.step, 2)
  await releasePanel.locator('summary').click()
  await btn('司南设置').click()
  await page.getByLabel('允许执行角色修改项目文件').check()
  await choose(page.getByLabel('验证目录 · 联网'), 'off')
  await page.getByText('已自动保存').waitFor()
  await btn('关闭').click()
  await btn('项目设置').click()
  const preferences = page.getByRole('dialog', { name: '项目设置' })
  const prefButton = (name) => preferences.getByRole('button', { name, exact: true })
  await preferences.getByLabel('项目名称').fill('尚未保存的项目名')
  await prefButton('发布设置').click()
  await preferences.getByLabel('交付文件').fill('dist/index.html')
  await preferences.getByLabel('验收条件').fill('入口可用')
  await prefButton('版本递增').click()
  assert.equal(await preferences.getByLabel('步长').inputValue(), '2')
  await prefButton('基本设置').click()
  assert.equal(await preferences.getByLabel('项目名称').inputValue(), '尚未保存的项目名')
  await prefButton('发布设置').click()
  assert.equal(await preferences.getByLabel('交付文件').inputValue(), 'dist/index.html')
  await prefButton('保存发布设置').click()
  await preferences.getByLabel('项目名称').waitFor()
  const savedProject = (await state()).projects[0]
  assert.equal(savedProject.name, '验证目录')
  assert.equal(savedProject.channel.artifact, 'dist/index.html')
  assert.equal(savedProject.channel.auto, false)
  await prefButton('发布设置').click()
  await prefButton('关闭发布').click()
  await preferences.getByLabel('项目名称').waitFor()
  assert.equal((await state()).projects[0].channel, undefined)
  await preferences.getByLabel('项目名称').fill('验证目录')
  await choose(page.getByLabel('技术复核', { exact: true }), 'parent')
  assert.equal(await page.getByLabel('允许执行角色修改项目文件').isChecked(), true)
  assert.equal(await page.getByLabel('项目联网').getAttribute('data-value'), 'off')
  await page.getByLabel('允许执行角色修改项目文件').uncheck()
  await btn('保存').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal((await state()).projects[0].write, false)
  assert.equal((await state()).projects[0].review, 'parent')
  await page.route('**/api/threads', (route) =>
    route.fulfill({
      json: {
        threads: [
          {
            id: '00000000-0000-0000-0000-000000000001',
            title: '排查遗漏的空字段测试',
            updated: Date.now(),
          },
        ],
      },
    }),
  )
  await btn('组织决议').click()
  await page.locator('.decisions-actions button').last().click()
  const policy = page.getByRole('dialog', { name: '组织决策设置' })
  const timing = policy.getByLabel('复盘时机')
  const adoption = policy.getByRole('combobox', { name: '定期复盘后的处理方式' })
  const previousMode = await adoption.getAttribute('data-value')
  await choose(adoption, 'off')
  await policy.getByText(/已关闭定期组织复盘/).waitFor()
  assert.equal(await timing.count(), 0)
  assert.equal(await policy.getByRole('spinbutton').count(), 0)
  await choose(adoption, previousMode)
  await choose(timing, 'rotation')
  await policy.getByText(/额外调用一次/).waitFor()
  await choose(timing, 'named')
  await choose(policy.getByRole('combobox', { name: '指定决策者', exact: true }), { index: 1 })
  await policy.screenshot({ path: output + '/timing.png' })
  await btn('保存').click()
  await policy.waitFor({ state: 'hidden' })
  assert.equal((await state()).orgs[0].policy.timing, 'named')
  await page.locator('.decisions-actions button').last().click()
  await choose(timing, 'chief')
  await policy.getByText(/无需额外调用/).waitFor()
  await choose(timing, 'fixed')
  await btn('保存').click()
  await policy.waitFor({ state: 'hidden' })
  await btn('从对话复盘').click()
  await page.getByRole('checkbox', { name: /排查遗漏/ }).check()
  assert.ok(await btn('开始复盘').isEnabled())
  await btn('取消').click()
  await btn('项目').click()
  await btn('暂停周期').click()
  await btn('恢复周期').waitFor()
  await btn('CEO 办公室').click()
  await intake.getByLabel('关联项目').waitFor()
  await intake.getByRole('button', { name: '排期' }).click()
  await choose(intake.getByLabel('任务优先级'), '2')
  await intake.getByLabel('有其他工作在等这项结果').check()
  await intake.getByLabel('截止时间').fill('2020-01-01T11:23')
  await intake.locator('textarea').fill('请先看看需要哪些资料？')
  await intake.getByRole('button', { name: '发送' }).click()
  await intake.getByRole('alert').waitFor()
  await intake.getByLabel('截止时间').fill('')
  await page.locator('.toast').waitFor({ state: 'hidden', timeout: 7500 })
  await page.screenshot({ path: output + '/office.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await intake.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.screenshot({ path: output + '/office-compact.png' })
  await page.setViewportSize({ width: 1360, height: 900 })
  await intake.getByRole('button', { name: '发送' }).click()
  await page.locator('.chat-feed').getByText('请先看看需要哪些资料？').waitFor()
  await page.locator('.chat-feed .mine').getByText('已回复', { exact: true }).waitFor()
  const officeNote = (await state()).orgs[0].dialogue.at(-1)
  assert.deepEqual(officeNote.schedule, { priority: 2, blocking: true })
  assert.equal(officeNote.route, 'answer')
  await btn('项目').click()
  await btn('Agent公司').click()
  await btn('组织 YAML 与导出').click()
  await btn('组织与手册 YAML').click()
  await btn('导出文件').click()
  await page.getByText('已导出到', { exact: false }).waitFor()
  const [file] = readdirSync(home + '/Downloads')
  assert.ok(file.endsWith('.sinan.yaml'))
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).last().click()
  await page.getByLabel('导入组织文件').setInputFiles(home + '/Downloads/' + file)
  await btn('Agent公司 · 副本 2').waitFor()
  assert.equal((await state()).projects.length, 1)
  await btn('项目').click()
  await btn('接入项目').click()
  await choose(page.getByLabel('沿用导入的项目分工'), { label: '验证目录' })
  assert.equal(await page.getByLabel('项目目录').inputValue(), '')
  assert.equal(await page.getByLabel('项目负责人').count(), 0)
  assert.equal(await page.getByLabel('定期维护').getAttribute('data-value'), '0')
  await btn('取消').click()
  await btn('Agent公司 · 副本 2').click()
  await btn('新建组织').click()
  await page.getByLabel('组织名称', { exact: true }).fill('长安')
  await page.getByText('三省六部').click()
  assert.equal(await page.getByLabel(/添加独立岗位/).isChecked(),false)
  await btn('保存').click()
  await card('工部').waitFor()
  const dynasty=(await state()).orgs[2]
  assert.equal(dynasty.promptOffice.editor,dynasty.roles.find(r=>!r.parent).id)
  assert.ok(dynasty.promptOffice.auto && dynasty.promptOffice.delegable)
  await btn('决策设置').click()
  await choose(page.getByLabel('定期复盘后的处理方式'), 'auto')
  await btn('保存').click()
  await wait(250)
  assert.equal((await state()).orgs[2].policy.mode, 'auto')
  const gate = page.getByRole('switch', { name: '允许自动调整架构' })
  await gate.press('Space')
  await page.locator('.structure-toggle[aria-checked="false"]').waitFor()
  await btn('组织决议').click()
  await page.getByText(/架构变更需你采纳/).waitFor()
  assert.equal(await gate.getAttribute('aria-checked'), 'false')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(url + '/?tab=events')
  await page.locator('.structure-toggle[aria-checked="false"]').waitFor()
  assert.ok(await page.locator('.decision-intro').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.screenshot({ path: output + '/manual-structure.png' })
  await gate.click()
  await page.locator('.structure-toggle[aria-checked="true"]').waitFor()
  assert.equal((await state()).orgs[2].policy.mode, 'auto')
  await page.goto(url + '/?tab=graph')
  await card('工部').waitFor()
  await wait(450)
  await page.screenshot({ path: output + '/mobile.png' })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const sample = await state(),
    org = sample.orgs[0].id
  const raw = '原始核验记录，未经过界面润色。'
  const office = {
    org,
    status: 'done',
    source: '对话复盘',
    kind: 'audit',
    id: 'office',
    goal: '复盘最近的交付',
    created: Date.now(),
    started: Date.now() - 79000,
    ended: Date.now(),
    study: {
      threads: [{ id: '00000000-0000-0000-0000-000000000001', title: '核对空值' }],
      project: null,
      turns: 20,
    },
    steps: [
      {
        phase: 'report',
        role: '首席执行官',
        duration: 16000,
        tokens: 154440,
        summary: raw,
        ballot: {
          votesFor: 3,
          totalVotes: 3,
          passed: true,
          proposesOrganizationChange: false,
          organizationChanged: false,
        },
      },
    ],
  }
  const combined = '研发总监统一派给前端工程师，两个部门共用同一份结果。'
  const negotiated = {
    org,
    id: 'work',
    learning: { candidates: 1, promoted: 1, passed: 1, unconfirmed: 0, failed: 0, reverted: 0, rework: 0 },
    status: 'done',
    kind: 'work',
    source: '手动',
    projectName: '示例项目',
    goal: '核对服务状态，向两个部门报告核验结果',
    created: Date.now(),
    steps: [
      {
        phase: 'report',
        role: '首席执行官',
        duration: 18000,
        summary: '服务已就绪。前端工程师核对了一次，两个部门都通过了验收。',
      },
    ],
    conflicts: [
      {
        id: 'case',
        target: '前端工程师',
        status: 'agreed',
        resolution: combined,
        requests: [
          { manager: '研发总监', via: '直属', project: '示例项目', task: '核实服务状态', ref: 'D1' },
          { manager: '产品总监', via: '项目管理', project: '示例项目', task: '核实服务状态', ref: 'D2' },
        ],
        opinions: [
          { phase: 'negotiate', role: '研发总监', plan: combined, reason: '两项工作检查的内容相同。' },
          {
            phase: 'respond',
            role: '产品总监',
            plan: combined,
            reason: '同一份核验结果足以满足产品验收要求。',
          },
        ],
      },
    ],
  }
  negotiated.sessions = [
    { actor: 'lead', role: '首席执行官', threadId: 'example-session-01', turns: 2, status: 'archived' },
  ]
  Object.assign(negotiated.steps[0], { threadId: 'example-session-01', round: 1 })
  negotiated.reflectionCount = 1
  negotiated.reflections = [{ actor: 'lead', status: 'done' }]
  negotiated.learning.tokens = 994899
  negotiated.steps[0].tokens = 857059
  negotiated.reflections[0].tokens = 137840
  negotiated.ended = office.started - 1000
  sample.orgs[0].studyHistory = office.study.threads.map((t) => ({
    ...t,
    title: '核对空值与边界条件 · ' + 'very-long-session-name'.repeat(3),
    job: office.id,
    at: office.ended,
    count: 2,
    result: '已复盘',
  }))
  sample.jobs = [office, negotiated]
  sample.events = [
    {
      id: 'study',
      job: 'office',
      org,
      proposal: 'declined',
      votes: [{ approve: true }, { approve: true }, { approve: true }],
      plan: { changes: ['候选方法'], methods: [{}] },
    },
  ]
  sample.seq += 100
  await page.route('**/api/state', (route) => route.fulfill({ json: sample }))
  await page.route('**/api/briefs', (route) =>
    route.fulfill({
      json: {
        copies: route
          .request()
          .postDataJSON()
          .texts.map((text) =>
            text === raw
              ? {
                  lead: '团队暂不增员，建议在评审时逐项核对新旧实现的差异。',
                  text: '对照结果表明，评审时可能会漏掉差异。',
                }
              : text,
          ),
      },
    }),
  )
  await page.evaluate(() => localStorage.removeItem('org'))
  await page.goto(url + '/?tab=office')
  const reports = page.getByRole('region', { name: '任务汇报' })
  const openReport = (id) => reports.locator('.report-open[data-id="' + id + '"]')
  await openReport('office').waitFor()
  assert.equal(await page.locator('.entry .local-usage').count(), 0)
  await openReport('office').press('Enter')
  await page.getByText('未绑定项目').waitFor()
  await page.getByText('方案已放弃', { exact: true }).waitFor()
  const briefingRequests = []
  const collectBriefs = (request) => {
    if (request.url().endsWith('/api/briefs')) briefingRequests.push(request.postData())
  }
  page.on('request', collectBriefs)
  const usage = page.locator('.entry .local-usage').first()
  await usage.locator('summary').click()
  await usage.getByText(/本次复盘 · 154,440/).waitFor()
  await usage.getByText(/此前 1 项项目任务 · 994,899/).waitFor()
  await usage.getByText('137,840').waitFor()
  await usage.screenshot({ path: output + '/usage.png' })
  await usage.locator('summary').click()
  page.off('request', collectBriefs)
  assert.doesNotMatch(briefingRequests.join(' '), /用量明细|154,440|994,899|137,840/)
  await btn('重新复盘').click()
  const replay = page.getByRole('dialog', { name: '从对话复盘' })
  await replay.getByText('已选 1 条').waitFor()
  await replay.getByText(/已复盘会话/).click()
  await replay.getByRole('cell', { name: /^2(\s*次)?$/ }).waitFor()
  const historySearch = replay.getByLabel('搜索已复盘会话')
  await historySearch.fill('无此标题')
  await replay.getByText('没有匹配的会话').waitFor()
  await historySearch.fill('00000001')
  await historySearch.press('Tab')
  const selected = replay.getByRole('checkbox', { name: /核对空值与边界条件/ })
  assert.ok(await selected.evaluate((e) => document.activeElement === e))
  await selected.press('Space')
  await replay.getByText('已选 0 条').waitFor()
  await replay.getByRole('button', { name: '重新复盘' }).click()
  await replay.getByText('已选 1 条').waitFor()
  assert.equal(await replay.getByLabel(/允许本组织所有角色/).isChecked(), false)
  assert.equal(await replay.getByLabel(/同时审议/).isChecked(), false)
  await replay.screenshot({ path: output + '/study-history.png' })
  assert.ok(await replay.locator('.thread-list').evaluate((el) => el.scrollWidth <= el.clientWidth))
  assert.ok(await replay.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await btn('取消').click()
  await page.getByText(/团队暂不增员/).waitFor()
  await btn('看原文').click()
  await page.locator('.report').getByText(raw, { exact: false }).waitFor()
  await btn('看简报').click()
  await btn('展开说明').click()
  await page.getByText(/对照结果表明/).waitFor()
  await btn('收起说明').click()
  await page.locator('.learning-summary summary').click()
  await page.getByText('通过试用的方法', { exact: true }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.locator('.learning-summary summary').click()
  await btn('返回列表').click()
  assert.ok(await openReport('office').evaluate((el) => el === document.activeElement))
  await openReport('work').click()
  await page.getByText('查看各方的安排和理由').click()
  await page.getByText(/产品总监 · 回应方案/).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.locator('.session-list summary').click()
  await page.getByText('example-session-01', { exact: true }).waitFor()
  await page.getByText('2 轮 · 已归档').waitFor()
  await page.setViewportSize({ width: 1250, height: 1510 })
  await page.evaluate(() => (document.querySelector('.page').scrollTop = 0))
  await page.screenshot({ path: output + '/negotiation.png' })
  sample.jobs[0] = { ...sample.jobs[0], status: 'blocked', ended: Date.now(), message: '操作未通过验收' }
  await page.reload()
  await btn('角色对话').click()
  await page.getByText(/因阻塞结束，无需中止/).click()
  await page.getByText('操作未通过验收').first().waitFor()
  assert.equal(await btn('立即终止').count(), 0)
  const [head, lead, , , front, back] = sample.orgs[0].roles
  const reviews = {
    ...negotiated,
    id: 'run-check',
    project: sample.projects[0].id,
    status: 'running',
    steps: [],
    created: Date.now(),
    owner: head.id,
    live: [
      { actor: lead.id, role: lead.title, phase: 'review', task: '检查交付' },
      { actor: back.id, role: back.title, phase: 'work', task: '执行回归' },
    ],
    dialogue: [
      {
        id: 'reply',
        actor: head.id,
        role: head.title,
        kind: 'message',
        text: '进展',
        reply: '见记录',
        status: 'answered',
        at: Date.now(),
      },
    ],
  }
  sample.projects.push({ ...sample.projects[0], id: 'unrelated-2', name: '第二项目' })
  const other = {
    ...reviews,
    id: 'another-run',
    project: 'unrelated-2',
    projectName: '第二项目',
    status: 'queued',
    goal: '校验旧版文件',
    waitingReason: '等待同一工作目录释放',
    live: [],
    dialogue: [],
  }
  sample.jobs.unshift(
    reviews,
    other,
    { ...other, id: 'another-root', goal: '导出旧版文件', status: 'done', waitingReason: undefined },
    {
      ...office,
      id: 'hidden',
      source: '自动复盘 · 分工',
      automatic: true,
      shortTitle: '系统分工复盘',
    },
  )
  sample.requests = [
    {
      id: 'q',
      org,
      job: reviews.id,
      actor: front.id,
      role: front.title,
      kind: 'input',
      questions: [{ question: '继续吗？' }],
      at: Date.now(),
    },
  ]
  sample.seq++
  await page.goto(url + '/?tab=chat')
  const roster = page.locator('.chat-roles')
  const scan = roster.locator('[data-state="review"] svg').first()
  await scan.waitFor()
  await roster.getByText('执行中', { exact: true }).first().waitFor()
  await roster.getByText('待确认', { exact: true }).first().waitFor()
  await roster
    .locator('[data-state="done"][title="已回复"]')
    .filter({ hasText: '已完成' })
    .first()
    .waitFor()
  reviews.assignment = { from: head.id, to: front.id, team: true }
  reviews.steps = [
    {
      phase: 'dispatch',
      status: 'done',
      actor: front.id,
      role: front.title,
      summary: '已安排工程师核验交付。',
      assignments: [{ role: back.id, task: '执行回归', title: back.title }],
    },
  ]
  sample.seq++
  await roster
    .locator('[data-state="waiting"][title="等待团队汇报"]')
    .filter({ hasText: '等待中' })
    .waitFor()
  await roster.getByText('执行中', { exact: true }).first().waitFor()
  const radius = await scan.evaluate((svg) => {
    const motion = svg.getAnimations()[0]
    motion.pause()
    motion.currentTime = 0
    const start = svg.getBoundingClientRect().x
    motion.currentTime = motion.effect.getTiming().duration / 2
    const delta = start - svg.getBoundingClientRect().x
    motion.play()
    return delta
  })
  assert.equal(radius, 8)
  await roster.screenshot({ path: output + '/role-status.png' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await scan.evaluate((el) => el.getAnimations().length), 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await btn('历史检索').click()
  const scope = page.getByRole('combobox', { name: '按项目查看会话' })
  await choose(scope, { label: /第二项目.*2 组/ })
  assert.equal(await page.locator('.history-browser .history-result').count(), 2)
  await choose(scope, '')
  const auto = page.getByLabel(/显示自动会话/)
  assert.equal(await auto.isChecked(), false)
  await auto.check()
  assert.equal(await auto.isChecked(), true)
  await auto.uncheck()
  await page.keyboard.press('Escape')
  await page
    .locator('.chat-progress')
    .getByText(/待你确认/)
    .waitFor()
  await btn('CEO 办公室').click()
  const scopeOffice = async (id) => {
    await page.getByLabel('筛选项目').click()
    await page.locator('.picker-list:visible [data-value="' + id + '"]').click()
    await page.keyboard.press('Escape')
  }
  await scopeOffice('unrelated-2')
  await reports.getByText('等待同一工作目录释放').waitFor()
  assert.equal(await reports.locator('.report-item').count(), 2)
  await scopeOffice('')
  await openReport('run-check').waitFor()
  await btn('按项目分组').click()
  await reports.locator('.report-heading').first().waitFor()
  await btn('按状态排列').click()
  const overview = page.locator('.project-overview')
  await btn('组织架构').click()
  await overview.locator('summary').filter({ hasText: '第二项目' }).click()
  await overview.screenshot({ path: output + '/overview.png' })
  await overview.getByText('等待同一工作目录释放').click()
  await page
    .locator('.chat-progress')
    .getByText(/等待同一工作目录释放/)
    .waitFor()
  await btn('项目').click()
  await page.getByLabel('搜索项目', { exact: true }).fill('第二项目')
  await page
    .getByLabel('项目列表')
    .getByRole('button', { name: /第二项目/ })
    .click()
  await page.locator('.project-threads summary').filter({ hasText: '第二项目' }).waitFor()
  await page.locator('.project-threads').getByText('等待同一工作目录释放').waitFor()
  await page.screenshot({ path: output + '/projects.png' })
  const previousSize = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.locator('.projects-browser').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.screenshot({ path: output + '/projects-narrow.png' })
  await page.setViewportSize(previousSize)
  await btn('组织决议').click()
  await page.getByLabel('按任务查看决议').waitFor()
  await choose(page.getByLabel('按任务查看决议'), 'run-check')
  await page.getByText(/任务尚未结束/).waitFor()
  await page.unroute('**/api/state')
  await page.unroute('**/api/briefs')
  mkdirSync(join(projectPath, '资料'))
  writeFileSync(join(projectPath, '资料', '说明.md'), '# 项目说明\n\n![附图](<进展 图.png>)')
  writeFileSync(join(projectPath, '资料', '进展 图.png'), readFileSync('docs/media/app-icon.png'))
  writeFileSync(join(projectPath, '资料', '检查 记录.txt'), '项目文件内容')
  writeFileSync(
    join(projectPath, '资料', '页面.html'),
    '<h1>验收画布</h1><script>document.body.innerHTML="不应执行"</script>',
  )
  await embedded(page, home, port, state)
  const original = (await state()).orgs[0]
  const action = await ctx.request.post(url + '/api/action', {
    headers: { 'x-council': '1' },
    data: {
      type: 'run',
      org: original.id,
      rev: original.rev,
      id: (await state()).projects[0].id,
      owner: original.roles[4].id,
      goal: '验证任务会话',
    },
  })
  assert.ok(action.ok())
  await page.goto(url)
  await btn('角色对话').click()
  await btn('收起运营总监的下属').click()
  assert.equal(await btn('项\u76ee经理').count(), 0)
  await page.getByLabel('搜索对话角色').fill('后端工程师')
  await btn('后端工程师（项目管理）').click()
  assert.equal(await page.locator('.chat-head h2').innerText(), '后端工程师')
  await btn('后端工程师').click()
  assert.equal(await page.locator('.chat-head h2').innerText(), '后端工程师')
  await page.getByLabel('搜索对话角色').fill('')
  await btn('展开运营总监的下属').click()
  await page.locator('.chat-side').getByRole('button', { name: '运营总监', exact: true }).click()
  await page.getByText('正在准备交付', { exact: true }).waitFor({ timeout: 8000 })
  const ws = page.getByRole('complementary', { name: '工作区' })
  const wsTab = (name) => ws.getByRole('tab', { name, exact: true })
  assert.equal(await ws.count(), 0)
  await page.getByLabel('消息内容').fill('进展如何？')
  await btn('展开工作区').click()
  await ws.getByText('验证任务会话', { exact: true }).first().waitFor()
  await page.keyboard.press('ArrowRight')
  await ws.getByRole('button', { name: '资料', exact: true }).click()
  await ws.getByText('检查 记录.txt', { exact: true }).click()
  await ws.getByText('项目文件内容', { exact: true }).waitFor()
  writeFileSync(join(projectPath, '资料', '检查 记录.txt'), '磁盘已更新')
  await ws.getByLabel('刷新文件').click()
  await ws.getByText('磁盘已更新', { exact: true }).waitFor()
  writeFileSync(join(projectPath, '资料', '检查 记录.txt'), '项目文件内容')
  await ws.getByLabel('返回列表').click()
  await ws.getByText('检查 记录.txt', { exact: true }).waitFor()
  await page.screenshot({ path: output + '/workspace-files.png' })
  await ws.getByText('任务变更').click()
  await ws.getByText(/资料\/检查 记录.txt/).waitFor()
  await wsTab('终端').click()
  await ws.getByText('检查文档结构…', { exact: true }).waitFor()
  await page.screenshot({ path: output + '/workspace-terminal.png' })
  await ws.getByLabel('放大工作区').click()
  await ws.getByLabel('恢复工作区大小').waitFor()
  await page.keyboard.press('Escape')
  await ws.waitFor({ state: 'hidden' })
  assert.equal(await page.getByLabel('消息内容').inputValue(), '进展如何？')
  assert.equal((await state()).jobs[0].status, 'running')
  await btn('查看 Codex 原始对话').click()
  await page.getByText('核对交付标准', { exact: true }).waitFor()
  await page.getByLabel('消息内容').fill('进展如何？')
  writeFileSync(join(home, 'qa-turn-stream-check'), '1')
  await btn('发送').click()
  const progressLine = page.locator('.turn-process').filter({ hasText: '正在核对项目目录' })
  await progressLine.getByText('正在核对项目目录', { exact: true }).waitFor({ timeout: 9000 })
  assert.equal((await state()).jobs[0].dialogue[0].reply, undefined)
  const op = progressLine.locator('[data-response^="op:"]')
  await op.filter({ hasText: '检索历史会话 · 进行中' }).waitFor()
  const opId = await op.getAttribute('data-response')
  const opTurn = await op.getAttribute('data-turn')
  assert.ok(opTurn)
  const publicText = progressLine.locator('.progress-text')
  const originalId = await publicText.getAttribute('data-response')
  assert.ok(originalId?.includes('announced'))
  await publicText.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await publicText.scrollIntoViewIfNeeded()
  const selection = await publicText.evaluate((el) => {
    const r = document.createRange()
    r.setStart(el.firstChild, 2)
    r.setEnd(el.firstChild, 6)
    const box = r.getBoundingClientRect()
    return { x: box.x, y: box.y + box.height / 2, end: box.right }
  })
  await page.mouse.move(selection.x + 1, selection.y)
  await page.mouse.down()
  await page.mouse.move(selection.end - 1, selection.y, { steps: 6 })
  await page.mouse.up()
  assert.equal(await page.evaluate(() => getSelection().toString()), '核对项目')
  await btn('添加到对话').click()
  await page.getByLabel('批注 1').fill('请检查本次变更')
  await btn('保存注释').click()
  assert.equal((await state()).jobs[0].dialogue[0].status, 'thinking')
  const streamedSeconds = async () => {
    const label = await progressLine.locator('.process-trigger').innerText()
    assert.match(label, /用时/)
    return (
      Number(label.match(/(\d+) 小时/)?.[1] || 0) * 3600 +
      Number(label.match(/(\d+) 分钟/)?.[1] || 0) * 60 +
      (label.includes('不到') ? 0 : Number(label.match(/(\d+) 秒/)?.[1] || 0))
    )
  }
  const whileStreaming = await streamedSeconds()
  await progressLine.screenshot({ path: output + '/process-live.png' })
  writeFileSync(join(home, 'qa-turn-stream-continue'), '1')
  await progressLine.getByText('正在核对项目目录和交付清单。', { exact: true }).waitFor()
  await btn('1 条注释').click()
  await btn('编辑注释 1').click()
  assert.equal(await page.evaluate(() => [...CSS.highlights.get('sinan-note')][0].toString()), '核对项目')
  await page.screenshot({ path: output + '/process-quote.png' })
  await btn('保存注释').click()
  writeFileSync(join(home, 'qa-turn-stream-finish'), '1')
  await page.locator('.live-step ol li strong').filter({ hasText: '交付质量' }).waitFor({ timeout: 8500 })
  assert.equal((await state()).jobs[0].dialogue[0].status, 'thinking')
  const reply = page
    .locator('.chat-feed article:not(.live-step) .reply-markdown')
    .filter({ hasText: '交付质量' })
  await reply.locator('li strong').filter({ hasText: '协作效率' }).waitFor({ timeout: 9000 })
  assert.equal(await publicText.isVisible(), false)
  await btn('1 条注释').click()
  await btn('编辑注释 1').click()
  assert.equal(await publicText.getAttribute('data-response'), originalId)
  assert.equal(await page.evaluate(() => [...CSS.highlights.get('sinan-note')][0].toString()), '核对项目')
  await btn('保存注释').click()
  await btn('移除全部注释').click()
  await progressLine.getByText('正在核对项目目录和交付清单。', { exact: true }).waitFor()
  assert.equal(await publicText.count(), 1)
  assert.equal(await op.innerText(), '检索历史会话 · 已完成')
  assert.equal(await op.getAttribute('data-response'), opId)
  assert.equal(await op.getAttribute('data-turn'), opTurn)
  const processReceipt = (await state()).jobs[0].dialogue[0]
  assert.equal(processReceipt.responseTurn.turnId, opTurn)
  assert.equal(processReceipt.operations.total, 1)
  assert.doesNotMatch(JSON.stringify(processReceipt), /never-echo|private-result/)
  const completedSeconds = await streamedSeconds()
  console.log('Elapsed seconds before / after reply', whileStreaming, completedSeconds)
  assert.ok(completedSeconds >= whileStreaming, 'elapsed time moved backwards after streaming')
  await progressLine.screenshot({ path: output + '/process-done.png' })
  await progressLine.locator('.process-trigger').click()
  assert.equal(await publicText.isVisible(), false)
  console.log('Live public progress, quoted before completion and re-opened after final answer passed')
  assert.equal(await reply.locator('ol > li').count(), 2)
  assert.equal(await reply.locator('pre code').innerText(), '**原样保留**')
  assert.equal(await reply.locator('table td').first().innerText(), '已核对')
  assert.equal(await reply.locator('script,iframe').count(), 0)
  await reply.getByRole('img', { name: '插图' }).waitFor()
  await reply.getByRole('img', { name: '插图' }).evaluate((img) => img.decode())
  assert.equal(await reply.locator('img').count(), 1)
  assert.equal(await reply.locator('a').count(), 1)
  assert.equal(await reply.locator('a').getAttribute('href'), 'https://example.org/')
  assert.ok((await state()).jobs[0].dialogue[0].reply.includes('**交付质量**'))
  await reply.screenshot({ path: 'output/playwright/reply-preview.png' })
  assert.ok(await reply.evaluate((e) => !!e.closest('.role-reply')))
  await page
    .locator('.chat-feed .role-reply')
    .filter({ hasText: '交付质量' })
    .screenshot({ path: output + '/rich-bubble.png' })
  assert.equal(await btn('下达指令').count(), 0)
  const words = reply.locator('li strong').first()
  await words.scrollIntoViewIfNeeded()
  await words.selectText()
  await page.waitForTimeout(40)
  assert.equal(await btn('添加到对话').count(), 0)
  await page.evaluate(() => getSelection().removeAllRanges())
  const { x: wx, y: wy, width: ww, height: wh } = await words.boundingBox()
  for (const backwards of [false, true]) {
    const start = wx + 1,
      end = wx + ww - 1,
      line = wy + wh / 2
    await page.mouse.move(backwards ? end : start, line)
    await page.mouse.down()
    await page.mouse.move(backwards ? start : end, line, { steps: 6 })
    assert.equal(await page.evaluate(() => window.getSelection().toString()), '交付质量')
    assert.equal(await btn('添加到对话').count(), 0)
    await page.mouse.up()
    await btn('添加到对话').waitFor()
    if (!backwards) {
      await page.keyboard.press('Escape')
      await btn('添加到对话').waitFor({ state: 'hidden' })
      await page.evaluate(() => getSelection().removeAllRanges())
    }
  }
  await btn('添加到对话').click()
  const note = page.getByLabel('批注 1')
  await note.fill('单独回应这段')
  await page.locator('.note-editor.compact').waitFor()
  await note.press('Shift+Enter')
  await note.pressSequentially('请核对进展')
  await page.locator('.note-editor.expanded').waitFor()
  await btn('保存注释').click()
  await page.locator('.chat-feed').evaluate((el) => {
    el.scrollTop = 0
  })
  await btn('1 条注释').click()
  await btn('编辑注释 1').click()
  assert.equal(await note.inputValue(), '单独回应这段\n请核对进展')
  assert.equal(await page.evaluate(() => [...CSS.highlights.get('sinan-note')][0].toString()), '交付质量')
  await note.fill('撤销编辑')
  await page.keyboard.press('Escape')
  await btn('1 条注释').click()
  await page
    .locator('.note-menu')
    .getByText(/请核对进展/)
    .waitFor()
  await page.keyboard.press('Escape')
  await btn('发送').click()
  await page.getByText('已收到选文与批注').waitFor()
  await page.locator('.quote-ref').first().click()
  assert.equal(await page.evaluate(() => window.getSelection().toString()), '交付质量')
  await page.getByLabel('消息内容').fill('测试原生确认')
  await choose(page.getByLabel('发送方式'), 'order')
  await page.locator('.delivery-hint').waitFor()
  await btn('发送指令').click()
  await page.getByText('核查哪份文档？').waitFor()
  await page.getByText('安装手册', { exact: false }).first().click()
  await btn('提交答案').click()
  await page.getByText('echo sample').waitFor()
  await btn('拒绝').click()
  await page.getByText('已收到拒绝决定').waitFor()
  await page.getByLabel('消息内容').fill('先检查文档')
  await btn('发送').click()
  await page.getByText('已按要求先检查文档', { exact: true }).waitFor({ timeout: 9000 })
  assert.equal((await state()).jobs[0].dialogue.find((x) => x.kind === 'order').status, 'sent')
  await page.screenshot({ path: output + '/dialogue.png' })
  await btn('展开工作区').click()
  await ws.getByText(/此任务已完成/).waitFor({ timeout: 12000 })
  await page.locator('.toast').waitFor({ state: 'hidden', timeout: 7500 })
  await page.screenshot({ path: output + '/workspace-task.png' })
  await wsTab('终端').click()
  await ws.getByText('归档测试已通过', { exact: true }).waitFor()
  await ws.getByText(/退出码 0/).waitFor()
  await ws.getByLabel('收起工作区').click()
  const record = page.locator('.chat-goal .cooperation')
  await record.locator('summary').click()
  await record.getByText(/暂无可对照的同类任务/).waitFor()
  await record.getByText(/独立复核 ·/).waitFor()
  assert.match(await record.innerText(), /交付证据/)
  await record
    .getByText(/针对性复核 ·/)
    .first()
    .waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await record.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.setViewportSize({ width: 1180, height: 900 })
  await page.reload()
  await btn('角色对话').click()
  await page.locator('.chat-side').getByRole('button', { name: '运营总监', exact: true }).click()
  await reply.locator('ol strong').filter({ hasText: '交付质量' }).waitFor()
  await reply.scrollIntoViewIfNeeded()
  await reply.getByRole('img', { name: '插图' }).click()
  await page
    .getByRole('dialog')
    .getByRole('img')
    .evaluate((img) => img.decode())
  await btn('关闭').click()
  await reply.getByRole('button', { name: '检查文件' }).click()
  await page.getByRole('dialog').getByText('项目文件内容', { exact: true }).waitFor()
  await btn('另存为').click()
  await btn('选择此目录').click()
  await page.getByText(/已保存到/).waitFor()
  assert.equal(readFileSync(join(home, 'Projects', '检查 记录.txt'), 'utf8'), '项目文件内容')
  await btn('关闭').click()
  await reply.getByRole('button', { name: '说明文档' }).click()
  await page.getByRole('dialog').getByRole('heading', { name: '项目说明' }).waitFor()
  await page
    .getByRole('dialog')
    .getByRole('img', { name: '附图' })
    .evaluate((img) => img.decode())
  await btn('关闭').click()
  await reply.getByRole('button', { name: '网页' }).click()
  await page.frameLocator('.attachment-preview iframe').getByText('验收画布').waitFor()
  await btn('关闭').click()
  await reply.getByRole('button', { name: '缺少的文件' }).click()
  await page
    .getByRole('alert')
    .filter({ hasText: '文件不存在或无法读取。' })
    .first()
    .waitFor({ timeout: 2000 })
  await btn('关闭').click()
  assert.ok(await btn('发送').isDisabled())
  assert.equal(await page.getByLabel('执行项目').count(), 0)
  assert.equal(await btn('新建任务').count(), 0)
  await composer.fill('保留草稿')
  for (const [oldName, newName] of [
    ['运营总监', '运营主管'],
    ['运营主管', '运营总监'],
  ]) {
    await page.locator('.chat-head').getByRole('button', { name: '编辑角色' }).click()
    const title = roleForm.getByLabel('角色名称')
    assert.equal(await title.inputValue(), oldName)
    await title.fill(newName)
    await roleForm.getByRole('button', { name: '保存', exact: true }).click()
    await page.locator('.chat-head h2').getByText(newName).waitFor()
    assert.equal(await composer.inputValue(), '保留草稿')
  }
  await composer.fill('')
  const finished = (await state()).jobs[0]
  await btn('新对话').click()
  assert.equal(await page.locator('.chat-feed article').count(), 0)
  await btn('展开工作区').click()
  await ws.getByText(/当前对话还没有任务/).waitFor()
  await wsTab('终端').click()
  assert.equal(await ws.locator('.ws-console').count(), 0)
  await wsTab('文件').click()
  await choose(ws.getByLabel('浏览项目'), (await state()).projects[0].id)
  await ws.getByRole('button', { name: '资料', exact: true }).waitFor()
  await ws.getByLabel('收起工作区').click()
  await composer.fill('新建检查任务')
  await btn('发送').click()
  await choose(page.getByLabel('执行项目'), { index: 1 })
  await btn('取消执行').click()
  assert.equal((await state()).jobs[0].id, finished.id)
  await choose(page.getByLabel('当前任务'), finished.id)
  await page.locator('.chat-side').getByRole('button', { name: '首席执行官', exact: true }).click()
  await btn('展开工作区').click()
  await ws.getByText(/明确要求执行会在/).waitFor()
  await ws.getByLabel('收起工作区').click()
  const chooser = page.waitForEvent('filechooser')
  await btn('添加附件').click()
  await (await chooser).setFiles(['docs/media/app-icon.png'])
  await page.locator('.chat-bottom .chat-file img').evaluate((img) => img.decode())
  await composer.evaluate((el) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['输入样本975'], '检查要求.txt', { type: 'text/plain' }))
    transfer.items.add(new File(['临时文件'], '移除.txt', { type: 'text/plain' }))
    for (const type of ['dragover', 'drop'])
      el.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }))
  })
  await btn('移除附件 移除.txt').click()
  await composer.fill('检查本轮附件')
  await page.locator('.toast').waitFor({ state: 'hidden', timeout: 7500 })
  await page.screenshot({ path: output + '/chat-uploads.png' })
  await btn('发送').click()
  await page.getByText('收到图像和检查要求', { exact: true }).waitFor()
  const uploaded = (await state()).jobs.find((j) => j.id === finished.id).dialogue.at(-1)
  assert.equal(uploaded.files.length, 2)
  assert.ok(!JSON.stringify(uploaded).includes('base64'))
  assert.equal(await page.locator('.chat-bottom .chat-file').count(), 0)
  await btn('重新编辑').click()
  assert.equal(await page.locator('.chat-bottom .chat-file').count(), 2)
  await btn('移除附件 app-icon.png').click()
  await btn('移除附件 检查要求.txt').click()
  await composer.fill('当时检查的是什么？')
  await btn('发送').click()
  await page.locator('.chat-feed .mine').getByText('当时检查的是什么？', { exact: true }).waitFor()
  await btn('重新编辑').click({ timeout: 10000 })
  assert.equal(await composer.inputValue(), '当时检查的是什么？')
  await composer.fill('新建检查任务')
  await btn('发送').click()
  await btn('展开工作区').click()
  await ws.getByRole('heading', { name: '新建检查任务' }).waitFor()
  await ws.getByText('首席执行官 → 运营总监').waitFor()
  assert.equal(await page.locator('.chat-bottom .workspace, .chat-feed .workspace').count(), 0)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.workspace.ws-overlay').waitFor()
  await page.locator('.chat-side').waitFor({ state: 'hidden' })
  assert.ok(await ws.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.screenshot({ path: output + '/workspace-compact.png' })
  await page.setViewportSize({ width: 1180, height: 900 })
  await page.locator('.workspace.ws-overlay').waitFor({ state: 'hidden' })
  await ws.locator('.ws-tree > summary').click()
  await ws.getByRole('button', { name: '运营总监', exact: true }).click()
  const currentProgress = async () => {
    const currentId = (await state()).jobs[0].id
    return page
      .locator(`.chat-feed .turn-process[open] .progress-text[data-response^="${currentId}:"]`)
      .filter({ hasText: /^正在准备交付$/ })
  }
  await (await currentProgress()).waitFor()
  await page.locator('.chat-feed').getByText('已按要求先检查文档', { exact: true }).waitFor()
  await page.screenshot({ path: output + '/workspace-linked.png' })
  await ws.getByRole('button', { name: '首席执行官', exact: true }).click()
  await ws.locator('.ws-earlier > summary').click()
  await ws.locator('.ws-earlier button').last().click()
  await ws.getByRole('button', { name: '返回当前执行' }).click()
  assert.equal(await page.getByLabel('当前任务').getAttribute('data-value'), finished.id)
  assert.equal((await state()).jobs[0].followUp, finished.id)
  await composer.fill('现在进展如何？')
  await btn('发送').click()
  await page.getByText('现在进展如何？', { exact: true }).waitFor()
  assert.equal((await state()).jobs[0].dialogue.at(-1).text, '现在进展如何？')
  await btn('立即终止').waitFor()
  await btn('查看执行记录').click()
  await page.locator('.chat-head h2').getByText('运营总监').waitFor()
  await page.getByText('首席执行官 → 运营总监').waitFor()
  assert.equal(await page.getByLabel('执行项目').count(), 0)
  await btn('立即终止').waitFor()
  await (await currentProgress()).waitFor()
  const old = (await state()).jobs[0]
  const feedback = page.locator('.routing-feedback')
  await feedback.locator('summary').click()
  await choose(feedback.getByLabel('反馈类型'), 'route')
  await feedback.getByLabel('分工反馈').fill('本类核对请考虑不同岗位的独立性')
  await btn('记录反馈').click()
  await feedback.locator('summary').filter({ hasText: '已记录' }).click()
  assert.equal((await state()).jobs[0].routingFeedback.kind, 'route')
  assert.equal((await state()).jobs[0].routingFeedback.note, '本类核对请考虑不同岗位的独立性')
  await btn('移除反馈').click()
  await feedback
    .locator('summary')
    .filter({ hasText: '分工反馈' })
    .getByText('已记录')
    .waitFor({ state: 'hidden' })
  await page.waitForFunction(
    () => !document.querySelector('.routing-feedback summary')?.textContent.includes('已记录'),
  )
  assert.equal((await state()).jobs[0].routingFeedback, undefined)
  assert.equal(old.owner, original.roles.find((r) => r.title === '运营总监').id)
  await page.locator('.chat-side').getByRole('button', { name: '多选', exact: true }).click()
  await btn('后端工程师（项目管理）').click()
  assert.equal(await btn('后端工程师').getAttribute('aria-pressed'), 'true')
  await btn('产品总监').click()
  await page.getByLabel('消息内容').fill('先检查文档')
  await btn('发送给 2 人').click()
  await page.getByText('指令已收到，正在协调', { exact: true }).last().waitFor()
  assert.equal((await state()).jobs[0].dialogue.filter((x) => x.kind === 'order').length, 2)
  await btn('全体成员').click()
  const teamMessage = async (text) => {
    await page.getByLabel('消息内容').fill(text)
    await btn('发给首席执行官').click()
  }
  await teamMessage('进度如何？')
  await page.getByText(/仅答复/).waitFor()
  await teamMessage('验收时同时核对来源')
  await page.getByText(/沿用当前任务/).waitFor()
  await page.getByText('查看各岗位送达情况').click()
  await page.getByText('运营总监 · 团队指令 · 已送达').waitFor()
  assert.equal((await state()).jobs[0].live[0].turnId, old.live[0].turnId)
  await teamMessage('终止旧方案，改为检查交付日期')
  await page.locator('.chat-goal p').filter({ hasText: '改为检查交付日期' }).waitFor()
  await page
    .locator('.workspace-button')
    .getByText(/进行中|执行中|分工中/)
    .waitFor({ timeout: 16000 })
  await (await currentProgress()).waitFor({ timeout: 16000 })
  const [next, prior] = (await state()).jobs
  assert.equal(prior.status, 'canceled')
  assert.equal(prior.id, old.id)
  assert.equal(next.status, 'running')
  assert.ok(next.started >= prior.ended)
  assert.notEqual(next.live[0].threadId, old.live[0].threadId)
  assert.equal(next.replaces, old.id)
  assert.equal(next.goal, '改为检查交付日期')
  await btn('项目').click()
  await btn('立即终止').click()
  await btn('角色对话').click()
  await page
    .locator('.workspace-button')
    .getByText(/已取消/)
    .waitFor({ timeout: 16000 })
  assert.equal((await state()).jobs[0].status, 'canceled')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.chat-side').waitFor({ state: 'hidden' })
  await btn('从断点继续').click()
  const restart = page.getByRole('dialog', { name: '从断点继续' })
  assert.ok(await restart.getByRole('radio').first().isChecked())
  assert.ok(await restart.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.screenshot({ path: output + '/restart-mobile.png' })
  await restart.getByRole('button', { name: '取消' }).click()
  assert.equal((await state()).jobs[0].status, 'canceled')
  await btn('从断点继续').click()
  await btn('确认从断点继续').click()
  await btn('立即终止').waitFor({ timeout: 7000 })
  let resumed
  for (let i = 0; i < 100; i++) {
    resumed = (await state()).jobs[0]
    if (resumed.live?.[0]?.threadId || resumed.status === 'failed') break
    await wait(80)
  }
  assert.equal(resumed.resumeOf, next.id)
  assert.equal(resumed.live?.[0]?.threadId, next.live[0].threadId, resumed.message)
  await btn('立即终止').click()
  await page
    .locator('.workspace-button')
    .getByText(/已取消/)
    .waitFor({ timeout: 16000 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await btn('司南设置').click()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: output + '/settings-mobile.png' })
  await btn('关闭').click()
  assert.deepEqual(errors, [])
  await page.setViewportSize({ width: 1180, height: 900 })
  await btn('组织决议').click()
  await btn('从对话复盘').click()
  await page.getByRole('checkbox', { name: /排查遗漏/ }).check()
  await btn('开始复盘').click()
  const participants = original.roles.length
  await page
    .getByText(new RegExp(participants + ' 个岗位参与学习，' + participants + ' 条方法已加入试用'))
    .first()
    .waitFor({ timeout: 10000 })
  await btn('查看岗位学习记录').click()
  await page
    .getByText('查看 ' + participants + ' 个岗位的学习结果')
    .first()
    .click()
  const firstStudy = await state()
  assert.equal(firstStudy.jobs[0].study.materials, undefined)
  assert.ok(firstStudy.jobs[0].steps.every((x) => x.phase === 'learn'))
  assert.equal(firstStudy.jobs[0].ruleReview.status, 'keep')
  assert.equal(firstStudy.jobs[0].approaches.length, participants)
  const originalSources = firstStudy.orgs[0].sources
  await btn('从对话复盘').click()
  await replay.getByText(/已复盘会话/).click()
  await replay.getByRole('button', { name: '重新复盘' }).first().click()
  await replay.screenshot({ path: output + '/study-desktop.png' })
  assert.ok(await replay.locator('.thread-list').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await btn('开始复盘').click()
  await page
    .getByText(/个岗位参与学习，0 条方法已加入试用/)
    .first()
    .waitFor({ timeout: 10000 })
  const studied = await state()
  assert.equal(studied.orgs[0].studyHistory[0].count, 2)
  assert.equal(studied.jobs[0].learned.failed, 0)
  assert.deepEqual(studied.orgs[0].sources, originalSources)
  assert.deepEqual(errors, [])
  // Exercise the real local service, including deletion on a page boundary.
  await btn('角色对话').click()
  await btn('新对话').click()
  const applicant = studied.orgs[0].roles.find((r) => r.parent && !r.canManageRules)
  await btn(applicant.title).click()
  await composer.fill('请写入组织规则，交付附数据来源')
  await btn('发送').click()
  await page.getByText(/组织规则已生效/).waitFor({ timeout: 9000 })
  const trail = page.locator('.approval-trace')
  await trail
    .getByText(/批准本次/)
    .first()
    .click()
  await trail.getByText(/只需本次交接约定/).waitFor()
  assert.equal((await state()).jobs.length, studied.jobs.length)
  const cid = await page.getByLabel('当前任务').getAttribute('data-value')
  await btn('司南设置').click()
  await btn('组织规则').click()
  await page.locator('.pref-rule').getByText('交付时附上数据来源。', { exact: true }).waitFor()
  const toggle = page.getByRole('switch')
  await toggle.click()
  await page.getByText('已停用', { exact: true }).waitFor()
  assert.equal((await state()).orgs[0].rulebook.enabled, false)
  await btn('编辑规则').click()
  await page.getByLabel('共同工作规则').fill('交付附上原文链接。')
  await btn('保存规则').click()
  await page.getByText('交付附上原文链接。', { exact: true }).waitFor()
  await btn('关闭').click()
  await btn('历史检索').click()
  const library = page.getByRole('dialog', { name: '历史检索' })
  const find = library.getByRole('searchbox')
  const top = library.locator('.history-result').first()
  assert.equal(await top.getAttribute('data-id'), cid)
  await find.fill('数据来源')
  await top.locator('.history-open').click()
  await page.locator('.chat-feed [data-match=true]').waitFor()
  await btn('历史检索').click()
  await find.fill('数据来源')
  await top.getByLabel('删除对话').click()
  await btn('取消').click()
  assert.equal(await find.inputValue(), '数据来源')
  await top.getByLabel('删除对话').click()
  await btn('确认删除对话').click()
  await library.getByText('共 0 条').waitFor()
  const afterRemoval = (await state()).orgs[0]
  assert.ok(!afterRemoval.dialogue.some((x) => x.conversation === cid))
  assert.equal(afterRemoval.rulebook.text, '交付附上原文链接。')
  await find.fill('验证任务会话')
  const groupId = await top.getAttribute('data-id')
  const belongs = (j) => j.id === groupId || j.conversationRoot === groupId
  const idsBefore = (await state()).jobs
  const toDelete = idsBefore.filter(belongs)
  assert.ok(toDelete.length > 1)
  await top.getByLabel('删除任务').click()
  await page
    .locator('.delete-dialog')
    .getByText(new RegExp(toDelete.length + ' 次执行记录'))
    .waitFor()
  await btn('确认删除任务').click()
  await library.getByText('共 0 条').waitFor()
  assert.deepEqual(
    (await state()).jobs.map((x) => x.id),
    idsBefore.filter((x) => !belongs(x)).map((x) => x.id),
  )
  await find.fill('')
  await page.setViewportSize({ width: 320, height: 620 })
  const projectStrip = library.locator('.project-scope')
  if (await projectStrip.count())
    assert.ok(
      (await projectStrip.boundingBox()).y < (await library.locator('.history-results').boundingBox()).y,
    )
  await library.screenshot({ path: output + '/library.png' })
  assert.ok(await library.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.keyboard.press('Escape')
  await library.waitFor({ state: 'hidden' })
  await trigger.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1180, height: 900 })
  await trigger.waitFor({ state: 'visible' })
  await trigger.click()
  const victim = menu
    .locator('.history-result:not(.selected)')
    .filter({ has: page.locator('.history-trash:not(:disabled)') })
    .first()
  await victim.waitFor()
  const victimId = await victim.getAttribute('data-id')
  const beforeDeletion = await trigger.getAttribute('data-value')
  await menu.screenshot({ path: output + '/history-menu.png' })
  assert.ok(await menu.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await victim.locator('.history-trash').click()
  await page.locator('.delete-dialog .destructive').click()
  await page.locator('.delete-dialog').waitFor({ state: 'hidden' })
  assert.equal(await trigger.getAttribute('data-value'), beforeDeletion)
  const after = await state()
  assert.ok(!after.jobs.some((j) => j.id === victimId || j.conversationRoot === victimId))
  assert.ok(!after.orgs[0].dialogue.some((m) => m.conversation === victimId))
  await page.setViewportSize({ width: 1180, height: 840 })
  const ask = page.locator('.question-dock .ask-panel')
  for (const [i, label] of ['甲', '乙', '丙'].entries()) {
    if (i < 2) await btn('新对话').click()
    await composer.fill('回执选项测试' + label)
    await btn('发送').click()
    await page
      .locator('nav .decision-count')
      .getByText(String(i + 1), { exact: true })
      .waitFor()
    if (i < 2) await ask.getByText('回执选项测试' + label + '选哪个？').waitFor()
  }
  await ask.getByText(/还有 1 项/).waitFor()
  const snapshot = await state()
  const later = snapshot.orgs[0].dialogue.find((m) => m.text === '回执选项测试丙')
  const stale = await ctx.request.post(url + '/api/action', {
    headers: { 'x-council': '1' },
    data: {
      type: 'confirmMessage',
      org: snapshot.orgs[0].id,
      rev: snapshot.orgs[0].rev,
      id: later.id,
      allow: true,
      values: ['提前提交'],
    },
  })
  assert.match((await stale.json()).error, /更早的问题/)
  await ask.getByText('星河', { exact: true }).click()
  await btn('收起问题').click()
  await page.locator('.question-resume').click()
  assert.equal(await ask.locator('input').inputValue(), '星河')
  await btn('CEO 办公室').click()
  const inbox = page.locator('.inbox'),
    detail = inbox.locator('.inbox-review')
  assert.equal(await inbox.locator('.inbox-list button').count(), 2)
  await detail.getByText('白鹭', { exact: true }).click()
  await btn('稍后处理').click()
  await detail.getByText('回执选项测试乙选哪个？').waitFor()
  assert.equal(await detail.locator('input').inputValue(), '星河')
  await inbox.screenshot({ path: output + '/office-inbox.png' })
  const sendAnswer = async () => detail.getByRole('button', { name: '提交答案' }).click()
  await sendAnswer()
  await detail.getByText('回执选项测试丙选哪个？').waitFor()
  assert.equal(await detail.locator('input').inputValue(), '')
  await inbox.locator('.inbox-list button').filter({ hasText: '回执选项测试甲' }).click()
  assert.equal(await detail.locator('input').inputValue(), '白鹭')
  await sendAnswer()
  await detail.getByText('回执选项测试丙选哪个？').waitFor()
  await page.setViewportSize({ width: 390, height: 840 })
  assert.ok(await inbox.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await detail.locator('input').fill('自由填写')
  await sendAnswer()
  await inbox.waitFor({ state: 'hidden' })
  await page.locator('.office-compose').waitFor()
  assert.equal(await page.locator('nav .decision-count').count(), 0)
  const completed = await state()
  const receipts = completed.orgs[0].dialogue.filter((x) => x.responseTo)
  assert.deepEqual(
    receipts.map((x) => x.text),
    ['星河', '白鹭', '自由填写'],
  )
  for (const x of receipts)
    assert.equal(x.conversation, completed.orgs[0].dialogue.find((m) => m.id === x.responseTo).conversation)
  assert.equal(completed.jobs.length, after.jobs.length)
  assert.deepEqual(errors, [])
  await btn('组织架构').click()
  await btn('系统提示词').click()
  const promptOffice = page.getByRole('dialog', { name: '系统提示词' })
  await promptOffice.getByText(/最高负责人可在交付后委派维护人/).waitFor()
  await btn('管理权限').click()
  await choose(promptOffice.getByLabel('授权岗位'), 'specialist')
  await btn('添加并授权').click()
  await btn('立即优化').click()
  await promptOffice.getByText(/已校验并启用提示词 v1/).waitFor({ timeout: 10000 })
  assert.ok(await promptOffice.evaluate((el) => el.scrollWidth <= el.clientWidth))
  const trials = promptOffice.getByText(/候选评测记录 · 最近 1 次/)
  await trials.focus()
  await page.keyboard.press('Enter')
  await promptOffice.getByText(/基线 v0 通过 9\/9 项，候选通过 9\/9 项/).waitFor()
  assert.ok(await promptOffice.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.screenshot({ path: output + '/prompt-mobile.png' })
  await page.setViewportSize({ width: 1280, height: 920 })
  await page.screenshot({ path: output + '/prompt-review.png' })
  await choose(page.getByLabel('提示词版本'), '0')
  await btn('恢复到 v0').click()
  await promptOffice.getByText(/当前 v0/).waitFor()
  assert.equal((await state()).orgs[0].promptOffice.active, 0)
  await btn('撤销授权').click()
  await promptOffice.getByText('未授权维护人').waitFor()
  assert.equal((await state()).jobs.length, completed.jobs.length)
  assert.deepEqual(errors, [])
  await page.keyboard.press('Escape')
  await btn('角色对话').click()
  await btn('新对话').click()
  await composer.fill('自选演示项目，展示并行分工')
  await btn('发送').click()
  await ask.getByLabel('执行项目').waitFor()
  await composer.fill('请自选题目，不用已有项目')
  await btn('补充要求').click()
  await ask.getByText(/已补充 · 请自选题目/).waitFor()
  assert.equal((await state()).orgs[0].dialogue.filter((m) => m.status === 'confirming').length, 1)
  await page.locator('.toast').waitFor({ state: 'hidden', timeout: 7500 })
  const blank = ask.getByRole('button', { name: '新建空白项目', exact: true })
  await blank.waitFor()
  await page.screenshot({ path: output + '/project-options.png' })
  await blank.click()
  await ask.getByLabel('新项目名称').fill('并行分工演示')
  await ask.getByLabel('补充要求').fill('保留讨论记录')
  await btn('收起问题').click()
  await page.locator('.question-resume').click()
  assert.equal(await ask.getByLabel('补充要求').inputValue(), '保留讨论记录')
  await ask.getByLabel('补充要求').focus()
  await page.screenshot({ path: output + '/custom-project.png' })
  await page.setViewportSize({ width: 390, height: 800 })
  assert.ok(await ask.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.locator('.chat-side').waitFor({ state: 'hidden' })
  await btn('新建空白项目并执行').click()
  await ask.waitFor({ state: 'hidden' })
  const freshState = await state()
  const independent = freshState.projects.find((p) => p.name === '并行分工演示')
  assert.ok(independent.write)
  assert.equal(dirname(realpathSync(independent.directory)), join(home, 'Sinan Projects'))
  const queued = freshState.jobs.filter((j) => j.project === independent.id)
  assert.equal(queued.length, 1)
  assert.match(queued[0].goal, /请自选题目[^]*保留讨论记录/)
  assert.equal(freshState.orgs[0].dialogue.filter((m) => m.status === 'confirming').length, 0)
  assert.deepEqual(errors, [])
  await page.setViewportSize({ width: 1160, height: 790 })
  await btn('项目').click()
  // Both earlier review flows use the same mocked selection. Handover needs the CLI's cwd.
  await page.unroute('**/api/threads')
  await btn('从会话接手').click()
  const pick = page.getByRole('dialog', { name: '从会话接手' })
  await pick.getByRole('radio', { name: /研发讨论 0/ }).check()
  assert.equal(await pick.getByLabel('接手目录').inputValue(), join(home, 'Projects', '研发 02'))
  assert.equal(await pick.getByRole('checkbox').isChecked(), false)
  await pick.getByText('本次读取 · 仅对话文字').click()
  for (const name of ['内嵌图片', '附件正文', '脱敏工具结果']) {
    const extra = pick.getByRole('checkbox', { name })
    assert.equal(await extra.isChecked(), false)
    await extra.check()
  }
  await page.setViewportSize({width:390, height:720})
  const startHandover = pick.getByRole('button',{name:'接手并继续'})
  assert.ok(await startHandover.evaluate(el=>{
    const r=el.getBoundingClientRect()
    return r.right<=innerWidth && r.bottom<=innerHeight && r.top>0 &&
      el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
  }))
  await startHandover.click()
  await pick.waitFor({state:'hidden'})
  for(let i=0;i<120;i++) {
    const j = (await state()).jobs.find(x=>x.sessionImport)
    if (j && ['failed','blocked','done'].includes(j.status)) break
    await wait(100)
  }
  const afterTakeover=await state()
  const fromConversation=afterTakeover.jobs.find(x=>x.sessionImport)
  assert.equal(fromConversation.status,'blocked',fromConversation.message)
  assert.equal(fromConversation.sessionImport.decision,'pause')
  assert.deepEqual(fromConversation.sessionImport.materials, { images: true, attachments: true, tools: true })
  assert.match(afterTakeover.projects.find(p=>p.id===fromConversation.project).handover.materialSummary, /工具结果 1 条/)
  assert.equal(afterTakeover.projects.find(p=>p.id===fromConversation.project).handover.brief.preferences,'键盘操作')
  await page.setViewportSize({width:1160,height:790})
  await btn('项目').click()
  await page.getByText(/交接记录 · 研发讨论 0/).first().click()
  await page.getByText(/键盘操作/).last().waitFor()
  assert.deepEqual(errors, [])
  console.log('UI passed')
}
try {
  await run()
} catch (err) {
  if (page && !process.env.SINAN_DEMO)
    await page.screenshot({ path: output + '/failure.png' }).catch(() => {})
  throw err
} finally {
  if (ctx) await ctx.close().catch(() => {})
  if (app.exitCode === null && app.signalCode === null) {
    app.kill('SIGTERM')
    await once(app, 'exit')
  }
  for (const sig of ['SIGTERM', 'SIGKILL']) {
    await wait(400)
    for (const [pid, , name] of processes())
      if (/chrome|chromium/i.test(name))
        try {
          process.kill(Number(pid), sig)
        } catch {}
  }
  await wait(250)
  const left = processes()
  console.log({ session, left })
  if (!left.length) rmSync(home, { recursive: true, force: true })
  assert.deepEqual(left, [])
}
