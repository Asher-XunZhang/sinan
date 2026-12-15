import { build } from 'esbuild'
import { writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const target = 'plugins/codex-council'
// Keep the desktop master square. Only the plugin and web preview need a mask.
const icon = readFileSync('ui/sinan.svg', 'utf8')
writeFileSync(target + '/assets/compass.svg', icon.replace('<rect ', '<rect rx="30" '))
const { metafile } = await build({
  entryPoints: ['ui/app.jsx', 'ui/bridge.js'],
  bundle: true,
  minify: true,
  metafile: true,
  outdir: target + '/public',
  legalComments: 'inline',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const deps = new Set(
  Object.keys(metafile.inputs)
    .filter((x) => x.startsWith('node_modules/'))
    .map((x) => {
      const [, name, sub] = x.split('/')
      return name.startsWith('@') ? name + '/' + sub : name
    }),
)
const notices = [...deps].sort().map((name) => {
  const root = join('node_modules', name === 'react-compiler-runtime' ? 'react' : name)
  const license = readdirSync(root).find((f) => /^licen[cs]e(\..*)?$/i.test(f))
  if (!license) throw Error('Missing license for ' + name)
  return name + '\n' + readFileSync(join(root, license), 'utf8')
})
writeFileSync(target + '/THIRD_PARTY_NOTICES.txt', notices.join('\n\n'))
