import { build } from 'esbuild'
import { writeFileSync, readFileSync, readdirSync, mkdirSync } from 'node:fs'
import { stringify } from 'yaml'
import { example } from '../plugins/codex-council/lib/templates.mjs'
import { join } from 'node:path'
const target = 'plugins/codex-council'
// The installed plugin runs without node_modules. Ship the same YAML writer as the examples.
await build({
  stdin: { contents: "export { stringify, parseDocument } from 'yaml'", resolveDir: process.cwd() },
  bundle: true,
  format: 'esm',
  minify: true,
  outfile: target + '/vendor/yaml.mjs',
})
mkdirSync(target + '/templates', { recursive: true })
for (const id of ['company', 'government', 'dynasty', 'military']) {
  const hint =
    '# 角色名称须唯一。parent 填直属上级的名称，只有最高负责人填 null。\n# voter 表示参与表决。开启定期复盘时，至少要有两人参与表决。\n# model 可省略。@primary 表示优先使用本机首选模型。\n'
  writeFileSync(
    target + '/templates/' + id + '.yaml',
    hint +
      '# 最高负责人在第 1 层，层级仅按直属关系计算，项目授权不改变层级。\n' +
      stringify(example(id), { lineWidth: 0 }),
  )
}
// Keep the desktop master square. Only the plugin and web preview need a mask.
const icon = readFileSync('ui/sinan.svg', 'utf8')
writeFileSync(target + '/assets/compass.svg', icon.replace('<rect ', '<rect rx="30" '))
const { metafile } = await build({
  entryPoints: ['ui/app.jsx', 'ui/bridge.js'],
  bundle: true,
  minify: true,
  metafile: true,
  outdir: target + '/public',
  // Escape embedded whitespace in the parser's lookup tables in the checked-in bundle.
  supported: { 'template-literal': false },
  legalComments: 'inline',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const deps = new Set(
  Object.keys(metafile.inputs)
    // esbuild resolves linked dependencies to paths outside the checkout.
    .map((x) => ('/' + x.replaceAll('\\', '/')).split('/node_modules/').slice(1).at(-1))
    .filter(Boolean)
    .map((x) => {
      const [name, sub] = x.split('/')
      return name.startsWith('@') ? name + '/' + sub : name
    }),
)
if (!deps.size) throw Error('No bundled dependencies found for third-party notices')
const notices = [...deps].sort().map((name) => {
  const root = join('node_modules', name === 'react-compiler-runtime' ? 'react' : name)
  const license = readdirSync(root).find((f) => /^licen[cs]e(\..*)?$/i.test(f))
  if (!license) throw Error('Missing license for ' + name)
  return name + '\n' + readFileSync(join(root, license), 'utf8')
})
writeFileSync(target + '/THIRD_PARTY_NOTICES.txt', notices.join('\n\n'))
