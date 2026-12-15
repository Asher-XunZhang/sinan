import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdirSync, existsSync, unlinkSync, readFileSync } from 'node:fs'

export function login(enable, self, home, port) {
  if (process.platform !== 'darwin') throw Error('登录自启只支持 macOS。')
  const label = 'local.sinan.codex-council',
    domain = 'gui/' + process.getuid()
  const file = join(homedir(), 'Library', 'LaunchAgents', label + '.plist')
  const ctl = (...args) => execFileSync('/bin/launchctl', args, { stdio: 'pipe' })
  const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  if (existsSync(file) && !readFileSync(file, 'utf8').includes('<string>' + label + '</string>'))
    throw Error('同名服务已存在。')
  if (!enable) {
    let loaded = true
    try {
      ctl('print', domain + '/' + label)
    } catch {
      loaded = false
    }
    if (loaded) ctl('bootout', domain + '/' + label)
    if (existsSync(file)) unlinkSync(file)
    return console.log('已取消登录自启。')
  }
  if (existsSync(file)) throw Error('已存在自启配置。更新前请先关闭自启。')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(
    file,
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${esc(process.execPath)}</string><string>${esc(self)}</string><string>serve</string></array>
<key>WorkingDirectory</key><string>${esc(home)}</string>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>EnvironmentVariables</key><dict>
<key>COUNCIL_HOME</key><string>${esc(home)}</string><key>COUNCIL_PORT</key><string>${port}</string>
<key>PATH</key><string>${esc(process.env.PATH)}</string>
</dict>
<key>StandardErrorPath</key><string>${esc(join(home, 'service.log'))}</string>
</dict></plist>`,
  )
  try {
    ctl('bootstrap', domain, file)
  } catch (e) {
    unlinkSync(file)
    throw e
  }
  console.log('已启用登录自启。')
}
