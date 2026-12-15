import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const writingSkill = root + '/plugins/codex-council/skills/humanizer-zh/'
if (
  !existsSync(writingSkill + 'LICENSE') ||
  !/^name: humanizer-zh$/m.test(readFileSync(writingSkill + 'SKILL.md', 'utf8'))
)
  throw Error('缺少随插件分发的 humanizer-zh 技能或许可，请重新下载完整版本。')
const bundled = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
const codex = process.env.COUNCIL_CODEX || (existsSync(bundled) ? bundled : 'codex')
const run = (...args) => execFileSync(codex, ['plugin', ...args], { encoding: 'utf8' }).trim()
const list = JSON.parse(run('marketplace', 'list', '--json'))
const current = (list.marketplaces || list).find((m) => m.name === 'sinan-local')
if (current && current.root !== root) {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const catalog = JSON.parse(fs.readFileSync(path.join(current.root, '.agents/plugins/marketplace.json')))
  const spec = catalog.plugins.find((p) => p.name === 'codex-council')
  if (!spec || path.resolve(current.root, spec.source.path) !== path.join(root, 'plugins/codex-council'))
    throw Error('sinan-local 已指向 ' + current.root)
}
if (!current) console.log(run('marketplace', 'add', root))
console.log(run('add', 'codex-council@sinan-local'))
console.log(run('list', '--marketplace', 'sinan-local'))
console.log('司南已随插件安装 humanizer-zh 说人话技能，未改动全局技能。')
