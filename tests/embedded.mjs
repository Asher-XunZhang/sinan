import assert from 'node:assert/strict'
import { templateFor } from '../plugins/codex-council/lib/portable.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

export async function embedded(page, home, port, state) {
  const root = resolve('plugins/codex-council')
  const { command, args, cwd } = JSON.parse(readFileSync(join(root, '.mcp.json'))).mcpServers.sinan
  const server = spawn(command, args, {
    cwd: resolve(root, cwd),
    windowsHide: true,
    env: { ...process.env, HOME: home, USERPROFILE: home, COUNCIL_HOME: home, COUNCIL_PORT: String(port) },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const pending = new Map()
  let id = 0
  createInterface({ input: server.stdout }).on('line', (line) => {
    const msg = JSON.parse(line),
      waiter = pending.get(msg.id)
    if (!waiter) return
    if (msg.error) waiter.reject(Error(msg.error.message))
    else waiter.resolve(msg.result)
    pending.delete(msg.id)
  })
  function request(method, params = {}) {
    const key = ++id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('timeout ' + method)), 5500)
      pending.set(key, {
        resolve: (x) => {
          clearTimeout(timer)
          resolve(x)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: key, method, params }) + '\n')
    })
  }
  try {
    await request('initialize', {
      protocolVersion: '2025-11-25',
      clientInfo: { name: 'ui-test', version: '1' },
      capabilities: {},
    })
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    const { tools } = await request('tools/list')
    const tool = tools.find((t) => t.name === 'open_council')
    assert.deepEqual(
      tool._meta['openai/ui'].entrypoints.map((x) => x.type),
      ['global', 'thread'],
    )
    const call = (name, args) => request('tools/call', { name, arguments: args })
    const result = await call(tool.name, {})
    assert.match(result.content[0].text, /司南/)
    const { contents } = await request('resources/read', { uri: tool._meta.ui.resourceUri })
    assert.equal(contents[0].mimeType, 'text/html;profile=mcp-app')
    await page.setViewportSize({ width: 1250, height: 800 })
    await page.goto('about:blank')
    await page.exposeFunction('rpc', call)
    await page.evaluate((html) => {
      const iframe = document.createElement('iframe')
      iframe.setAttribute('sandbox', 'allow-scripts')
      iframe.style = 'width:100vw;height:100vh;border:0'
      document.body.style = 'margin:0'
      window.addEventListener('message', async ({ data, source }) => {
        if (source !== iframe.contentWindow || data?.id == null) return
        const { id, method, params } = data
        let result
        if (method === 'ui/initialize')
          result = {
            protocolVersion: params.protocolVersion,
            hostInfo: { name: 'host', version: '1' },
            hostCapabilities: { serverTools: {} },
            hostContext: { displayMode: 'fullscreen' },
          }
        else if (method === 'tools/call') result = await window.rpc(params.name, params.arguments)
        else throw Error('Unexpected request ' + method)
        source.postMessage({ jsonrpc: '2.0', id, result }, '*')
      })
      iframe.srcdoc = html
      document.body.appendChild(iframe)
    }, contents[0].text)
    const frame = page.frameLocator('iframe')
    await frame.locator('[data-role="首席执行官"]').waitFor()
    await frame.getByRole('button', { name: '新增角色', exact: true }).click()
    await frame.getByLabel('角色名称').fill('测试专员')
    await frame.getByLabel('职责').fill('验证控制台读写')
    await frame.getByRole('button', { name: '保存', exact: true }).click()
    await frame.locator('[data-role="测试专员"]').waitFor()
    assert.ok((await state()).orgs[0].roles.some((r) => r.title === '测试专员'))
    const btn = (name) => frame.getByRole('button', { name, exact: true }).first()
    await btn('项目').click()
    await btn('接入项目').click()
    await btn('选择目录').click()
    await btn('研发 01').click()
    await btn('选择此目录').click()
    assert.equal(await frame.getByLabel('项目名称').inputValue(), '研发 01')
    assert.equal(await frame.getByLabel('项目目录').inputValue(), join(home, 'Projects', '研发 01'))
    await btn('取消').click()
    await btn('星河科技').click()
    await btn('导出组织').click()
    await btn('组织与手册 JSON').click()
    await frame.getByText('已导出到', { exact: false }).waitFor()
    assert.equal(readdirSync(home + '/Downloads').length, 2)
    await frame
      .getByLabel('导入组织文件')
      .setInputFiles(
        home + '/Downloads/' + readdirSync(home + '/Downloads').find((f) => f.endsWith('.sinan.json')),
      )
    await btn('星河科技 · 副本 3').waitFor()
    await btn('星河科技 · 副本 3').click()
    await btn('删除当前组织').click()
    await btn('取消').click()
    assert.ok((await state()).orgs.some((o) => o.name === '星河科技 · 副本 3'))
    await btn('星河科技 · 副本 3').click()
    await btn('删除当前组织').click()
    await btn('确认删除').click()
    await btn('星河科技').waitFor()
    assert.ok(!(await state()).orgs.some((o) => o.name === '星河科技 · 副本 3'))
    await btn('星河科技').click()
    await btn('新建组织').click()
    await btn('下载军队 YAML').click()
    await frame.getByText(/示例已保存到/).waitFor()
    const yaml = join(
      home,
      'Downloads',
      readdirSync(join(home, 'Downloads')).find((f) => f.startsWith('sinan-military-')),
    )
    const input = frame.getByLabel('选择 YAML 模板')
    await input.setInputFiles({ name: 'bad.yml', mimeType: 'text/yaml', buffer: Buffer.from('roles: []') })
    await frame.getByRole('alert').waitFor()
    await input.setInputFiles(yaml)
    await frame.getByText(/角色配置 · 9 人/).waitFor()
    await frame.getByLabel('组织名称', { exact: true }).fill('临时指挥部')
    await btn('保存').click()
    await frame.locator('[data-role="指挥官"]').waitFor()
    assert.equal((await state()).orgs.at(-1).roles.length, 9)
    const original = (await state()).orgs[0]
    await btn('临时指挥部').click()
    await btn('星河科技').click()
    await btn('星河科技').click()
    await btn('导出组织').click()
    await btn('组织模板 YAML').click()
    await frame.getByText(/已导出到.*\.yaml/).waitFor()
    const template = readdirSync(join(home, 'Downloads')).find(
      (f) => f.startsWith('司南-') && f.endsWith('.yaml') && !f.endsWith('.sinan.yaml'),
    )
    await btn('星河科技').click()
    const chooser = page.waitForEvent('filechooser')
    await btn('导入 YAML 或 JSON').click()
    await (await chooser).setFiles(join(home, 'Downloads', template))
    await frame.getByText('角色配置 · ' + original.roles.length + ' 人').waitFor()
    assert.equal(await frame.getByLabel('组织名称', { exact: true }).inputValue(), original.name)
    await frame.getByLabel('组织名称', { exact: true }).fill('模板复建')
    await btn('保存').click()
    await btn('模板复建').waitFor()
    const rebuilt = (await state()).orgs.at(-1)
    assert.deepEqual(templateFor(rebuilt), { ...templateFor(original), name: '模板复建' })
    assert.notEqual(original.roles[0].id, rebuilt.roles[0].id)
    await btn('模板复建').click()
    await btn('新建组织').click()
    await frame.getByText('自定义角色和分工').click()
    await frame.getByLabel('组织名称', { exact: true }).fill('独立工作室')
    await frame.getByLabel('角色名称').fill('主理人')
    await btn('添加角色').click()
    await frame.getByLabel('角色名称').fill('策展人')
    await frame.getByLabel('职责').fill('策划展览')
    await btn('保存').click()
    await frame.locator('[data-role="策展人"]').waitFor()
    const custom = (await state()).orgs.at(-1)
    assert.equal(custom.roles[1].parent, custom.roles[0].id)
    assert.equal(custom.roles[1].rank, 2)
    console.log('MCP global entrypoint, sandboxed UI and persisted writes passed')
  } catch (error) {
    if (!process.env.SINAN_DEMO) await page.screenshot({ path: 'output/playwright/embedded-failure.png' })
    throw error
  } finally {
    await page.goto('about:blank').catch(() => {})
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit')
      server.stdin.end()
      const timeout = setTimeout(() => server.kill(), 1500)
      await exited
      clearTimeout(timeout)
    }
  }
}
