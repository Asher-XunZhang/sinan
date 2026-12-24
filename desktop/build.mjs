import { packager } from '@electron/packager'
import { Resvg } from '@resvg/resvg-js'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const root = join(import.meta.dirname, '..')
const out = join(root, 'output/desktop')
mkdirSync(out, { recursive: true })
const temp = mkdtempSync(join(out, 'stage-'))
const stage = join(temp, 'app')
const resources = join(temp, 'codex-council')
const read = (p) => readFileSync(join(root, p), 'utf8')
const { version } = JSON.parse(read('package.json'))
const electronVersion = JSON.parse(read('desktop/package.json')).devDependencies.electron
const checks = JSON.parse(read('desktop/node_modules/electron/checksums.json'))
const svg = read('ui/sinan.svg')
const png = (width, src = svg) =>
  new Resvg(src, { fitTo: { mode: 'width', value: width } }).render().asPng()
const icon = join(temp, 'sinan')
const winIcon = () => {
  const im = png(256, read('plugins/codex-council/assets/compass.svg'))
  const header = Buffer.from('00000100010000000000010020000000000016000000', 'hex')
  header.writeUInt32LE(im.length, 14)
  writeFileSync(icon + '.ico', Buffer.concat([header, im]))
}
function macIcon() {
  const set = icon + '.iconset'
  mkdirSync(set)
  for (const size of [16, 32, 128, 256, 512])
    for (const scale of [1, 2])
      writeFileSync(
        join(set, 'icon_' + size + 'x' + size + (scale === 1 ? '' : '@2x') + '.png'),
        png(size * scale),
      )
  execFileSync('iconutil', ['-c', 'icns', set])
}
try {
  mkdirSync(stage)
  for (const f of ['main.mjs', 'floating.mjs', 'service.mjs', 'panel.mjs', 'preload.cjs'])
    cpSync(join(import.meta.dirname, f), join(stage, f))
  for (const f of [
    'lib',
    'assets',
    'public',
    'skills',
    'vendor',
    'templates',
    'council.mjs',
    'THIRD_PARTY_NOTICES.txt',
  ])
    cpSync(join(root, 'plugins/codex-council', f), join(resources, f), { recursive: true })
  cpSync(join(root, 'LICENSE'), join(resources, 'LICENSE'))
  writeFileSync(
    join(stage, 'package.json'),
    JSON.stringify({ name: 'sinan', productName: '司南', version, main: 'main.mjs', type: 'module' }),
  )
  const compass = read('plugins/codex-council/assets/compass.svg')
  writeFileSync(join(stage, 'tray.png'), png(32, compass))
  for (let count = 0; count <= 10; count++) {
    // macOS tints a template by its alpha channel. Cut the axle and
    // pending count out of the silhouette so both survive a dark menu bar.
    const width = count ? 40 : 20
    const badge = count ? `<circle cx="30" cy="10" r="9"/>` : ''
    const label = count
      ? `<text x="30" y="14" text-anchor="middle" font-family="Helvetica Neue, Helvetica, sans-serif" font-weight="bold" font-size="${count === 10 ? 10 : 12}">${count === 10 ? '9+' : count}</text>`
      : ''
    const art = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20">
      <mask id="cut"><rect width="100%" height="100%" fill="white"/><circle cx="10" cy="10" r="1.8"/>${label}</mask>
      <g mask="url(#cut)"><path transform="translate(10 10) rotate(39) scale(.38)" d="M-10.3 0-2.1-22Q0-27 2.1-22L10.3 0 2.1 22Q0 27-2.1 22Z"/>${badge}</g></svg>`
    writeFileSync(join(stage, 'tray-' + count + '@2x.png'), png(width * 2, art))
  }
  for (const platform of process.argv.length > 2 ? process.argv.slice(2) : [process.platform]) {
    if (!['darwin', 'win32'].includes(platform)) throw Error('平台应为 darwin 或 win32')
    const mac = platform === 'darwin'
    const arch = mac ? 'arm64' : 'x64'
    if (mac) macIcon()
    else winIcon()
    const cache = join(out, 'cache')
    const zip = 'electron-v' + electronVersion + '-' + platform + '-' + arch + '.zip'
    let electronZipDir
    if (existsSync(join(cache, zip))) {
      if (
        createHash('sha256')
          .update(readFileSync(join(cache, zip)))
          .digest('hex') !== checks[zip]
      )
        throw Error('Electron 缓存校验失败')
      electronZipDir = cache
    }
    const [dest] = await packager({
      dir: stage,
      platform,
      arch,
      electronVersion,
      electronZipDir,
      name: '司南',
      appBundleId: 'local.sinan.desktop',
      out,
      icon: icon + (mac ? '.icns' : '.ico'),
      asar: true,
      prune: false,
      overwrite: true,
      extraResource: [resources],
    })
    const bundle = mac ? join(dest, '司南.app') : dest
    if (mac) {
      execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle])
      execFileSync('codesign', ['--verify', '--deep', '--strict', bundle])
    }
    if (process.platform === 'darwin') {
      const archive = join(out, 'Sinan-' + platform + '-' + arch + '.zip')
      if (mac) {
        execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, archive])
      } else {
        // ditto omits the UTF-8 flag on non-ASCII ZIP entries. Windows readers
        // can otherwise decode the executable and parent folder as legacy text.
        execFileSync('python3', ['-I', '-m', 'zipfile', '-c', archive, bundle])
      }
    }
    console.log(bundle)
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}
