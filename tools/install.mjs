import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { codexCommand, codexArgsFor } from '../plugins/codex-council/lib/cli.mjs'

const root = resolve(fileURLToPath(new URL('../', import.meta.url)))
const plugin = join(root, 'plugins', 'codex-council')
const writingSkill = join(plugin, 'skills', 'humanizer-zh')
if (Number(process.versions.node.split('.')[0]) < 24) throw Error('司南需要 Node.js 24 或更高版本。')
if (
  !existsSync(join(writingSkill, 'LICENSE')) ||
  !/^name: humanizer-zh$/m.test(readFileSync(join(writingSkill, 'SKILL.md'), 'utf8'))
)
  throw Error('缺少随插件分发的 humanizer-zh 技能或许可，请重新下载完整版本。')
const codex = codexCommand()
const run = (...args) => {
  const [file, argv] = codexArgsFor(codex, ['plugin', ...args])
  return execFileSync(file, argv, { encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).trim()
}
const list = JSON.parse(run('marketplace', 'list', '--json'))
const current = (list.marketplaces || list).find((m) => m.name === 'sinan-local')
if (current && resolve(current.root) !== root) {
  const catalog = JSON.parse(readFileSync(join(current.root, '.agents/plugins/marketplace.json')))
  const spec = catalog.plugins.find((p) => p.name === 'codex-council')
  if (!spec || resolve(current.root, spec.source.path) !== plugin)
    throw Error('sinan-local 已指向 ' + current.root)
}
if (!current) console.log(run('marketplace', 'add', root))

// A desktop launch may not inherit the installing shell's PATH. Codex copies
// this entry during install. Keep the checkout portable and the cache managed by Codex.
function desktopNode() {
  const stable = join(
    homedir(),
    '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe',
  )
  if (/OpenAI\.CodexPrimaryRuntime/i.test(process.execPath) && existsSync(stable)) {
    try {
      const version = execFileSync(stable, ['--version'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 3000,
      })
      if (Number(version.match(/^v(\d+)/)?.[1]) >= 24) return stable
    } catch {
      // The running installer already has a compatible Node.
    }
  }
  return process.execPath
}
// Override the marketplace source for just this command. The registered
// marketplace continues to point to the user's checkout, including on failure.
const temp = realpathSync(tmpdir())
const stage = mkdtempSync(join(temp, 'sinan-install-'))
try {
  const catalog = '.agents/plugins/marketplace.json'
  const copy = join(stage, 'plugins', 'codex-council')
  cpSync(join(root, catalog), join(stage, catalog))
  cpSync(plugin, copy, { recursive: true })
  const config = join(copy, '.mcp.json')
  const manifest = JSON.parse(readFileSync(config, 'utf8'))
  const server = manifest.mcpServers.sinan
  if (process.platform === 'win32') server.command = desktopNode()
  else Object.assign(server, { command: '/bin/sh', args: ['./sinan-mcp'] })
  writeFileSync(config, JSON.stringify(manifest, null, 2) + '\n')
  const source = 'marketplaces.sinan-local.source=' + JSON.stringify(stage)
  const install = () => run('add', 'codex-council@sinan-local', '-c', source)
  try {
    console.log(install())
  } catch (error) {
    // Windows may keep the previous MCP process's working directory locked.
    // Let Codex install a separate build without stopping the active session.
    if (
      process.platform !== 'win32' ||
      !/failed to (?:back up|detach) plugin cache entry/i.test(error.stderr) ||
      !/os error (5|32|33)\b/i.test(error.stderr)
    )
      throw error
    const descriptor = join(copy, '.codex-plugin', 'plugin.json')
    const data = JSON.parse(readFileSync(descriptor, 'utf8'))
    data.version += (data.version.includes('+') ? '.' : '+') + 'windows.' + Date.now()
    writeFileSync(descriptor, JSON.stringify(data, null, 2) + '\n')
    console.log('旧版插件目录正在使用，将安装到新的缓存目录。重新打开 Codex 后即可使用新版。')
    console.log(install())
  }
} finally {
  if (dirname(realpathSync(stage)) === temp) rmSync(stage, { recursive: true, force: true, maxRetries: 3 })
}
console.log(run('list', '--marketplace', 'sinan-local'))
console.log('司南已随插件安装 humanizer-zh 说人话技能，未改动全局技能。')
