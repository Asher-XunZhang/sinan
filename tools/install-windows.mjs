import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { codexArgsFor, codexCommand } from '../plugins/codex-council/lib/cli.mjs'

const source = fileURLToPath(new URL('../', import.meta.url))
const plugin = 'plugins/codex-council'
const catalog = '.agents/plugins/marketplace.json'
const port = Number(process.env.COUNCIL_PORT || 47831)
const url = 'http://127.0.0.1:' + port
const env = { ...process.env, COUNCIL_CODEX: codexCommand() }
const run = (file, args) =>
  execFileSync(file, args, { env, encoding: 'utf8', windowsHide: true, stdio: 'pipe', timeout: 60000 })
const list = (...args) => JSON.parse(run(...codexArgsFor(env.COUNCIL_CODEX, ['plugin', ...args, '--json'])))

function installRoot(current) {
  const local = env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  const root = resolve(local, 'Sinan', 'marketplace')
  // Keep a manually registered checkout in place. Never copy a ZIP over it.
  if (current && relative(root, current.root)) {
    if (!relative(source, current.root)) return source
    throw Error(
      '司南已从其他目录安装。请将新版解压到原安装目录，再双击 Install-Sinan.cmd。原目录为 ' + current.root,
    )
  }
  const marker = join(root, '.sinan-installer')
  mkdirSync(root, { recursive: true })
  if (!existsSync(marker) && readdirSync(root).length)
    throw Error('安装目录中已有其他文件，未覆盖。请检查 ' + root)
  writeFileSync(marker, 'Sinan\n')
  for (const path of [catalog, plugin, 'tools/install.mjs'])
    cpSync(join(source, path), join(root, path), { recursive: true })
  return root
}

async function get(endpoint) {
  const response = await fetch(url + '/api/' + endpoint, {
    headers: { 'x-council': '1', Connection: 'close' },
    signal: AbortSignal.timeout(4000),
    redirect: 'error',
  })
  if (!response.ok) throw Error('司南服务未就绪。')
  return response.json()
}

async function status() {
  try {
    const s = await get('status')
    if (
      s.service === 'codex-council' &&
      s.url === url &&
      typeof s.version === 'string' &&
      Number.isSafeInteger(s.pid) &&
      s.pid > 1
    )
      return s
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return null
  }
  throw Error('无法确认端口 ' + port + ' 上的服务是司南。请检查端口占用后重试。')
}

async function checkIdle(previous) {
  const state = await get('state')
  if (
    state.jobs.some((j) => ['queued', 'running', 'stopping'].includes(j.status)) ||
    [...(state.orgs || []), ...state.jobs].some((x) => x.dialogue?.some((m) => m.status === 'thinking'))
  )
    throw Error('司南还有任务在运行或排队。请等任务结束后再双击安装，当前服务会继续运行。')
  if ((await status())?.pid !== previous.pid) throw Error('司南服务已切换，请重新安装。')
}

async function stopPrevious(previous) {
  // A process ID returned over HTTP alone does not identify a Sinan process.
  const shell = join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const command = run(shell, [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `(Get-CimInstance Win32_Process -Filter "ProcessId = ${previous.pid} AND Name = 'node.exe'").CommandLine`,
  ])
  if (!/[\\/]council\.mjs"?\s+"?serve"?\s*$/i.test(command))
    throw Error('无法确认旧版司南的进程。请先关闭旧服务，再双击安装。')
  await checkIdle(previous)
  process.kill(previous.pid, 'SIGTERM')
  for (let i = 0; i < 30; i++) {
    await wait(100)
    if (!(await status())) return
  }
  throw Error('旧服务仍在运行，请稍后重试。')
}

async function main() {
  if (process.platform !== 'win32') throw Error('请在 Windows 上运行此安装程序。')
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('COUNCIL_PORT 端口号无效。')
  for (const path of [
    catalog,
    'tools/install.mjs',
    ...[
      '.codex-plugin/plugin.json',
      '.mcp.json',
      'council.mjs',
      'mcp.mjs',
      'public/app.js',
      'public/app.css',
      'public/bridge.js',
      'public/index.html',
      'vendor/yaml.mjs',
      'templates/company.yaml',
      'templates/government.yaml',
      'templates/dynasty.yaml',
      'templates/military.yaml',
      'skills/council/SKILL.md',
      'skills/humanizer-zh/SKILL.md',
      'skills/humanizer-zh/LICENSE',
    ].map((p) => join(plugin, p)),
  ])
    if (!existsSync(join(source, path))) throw Error('缺少 ' + path + '。请完整解压 ZIP 后重试。')
  const { version } = JSON.parse(readFileSync(join(source, plugin, '.codex-plugin/plugin.json')))
  console.log('正在检查 Codex 和司南服务…')
  let markets
  try {
    markets = list('marketplace', 'list')
  } catch {
    throw Error('无法使用 Codex 插件功能。请安装或更新 Codex 并登录，再双击安装。')
  }
  const current = (markets.marketplaces || markets).find((m) => m.name === 'sinan-local')
  const previous = await status()
  // A republished package may contain new server code with the same version.
  if (previous) {
    if (previous.version.localeCompare(version, 'en', { numeric: true }) > 0)
      throw Error('正在运行的司南版本更新，请使用最新安装包。')
    await checkIdle(previous)
  }
  const root = installRoot(current)
  console.log('正在为当前用户安装司南 ' + version + '…')
  run(process.execPath, [join(root, 'tools/install.mjs')])
  const installed = list('list', '--marketplace', 'sinan-local').installed.find(
    (p) => p.pluginId === 'codex-council@sinan-local',
  )
  if (!installed?.enabled || installed.version.split('+')[0] !== version)
    throw Error('未能确认插件已启用，请检查 Codex 的插件列表。')
  if (previous) await stopPrevious(previous)
  run(process.execPath, [join(root, plugin, 'council.mjs'), 'start'])
  if ((await status())?.version !== version) throw Error('新版司南尚未启动，请检查本地服务后重试。')
  console.log('司南已安装并启动。重新打开 Codex 后即可使用插件。\n控制台 ' + url)
  if (env.SINAN_NO_OPEN !== '1') {
    try {
      run(join(env.SystemRoot, 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url])
    } catch {
      throw Error('请在浏览器中打开 ' + url)
    }
  }
}

main().catch((error) => {
  console.error(error.stderr?.trim() || error.message)
  process.exitCode = 1
})
