import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { promisify } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'

const run = promisify(execFile)
function busy(state) {
  return (
    state.requests?.length ||
    state.jobs.some((j) => ['queued', 'running', 'stopping'].includes(j.status)) ||
    state.orgs.some((o) => o.promptOffice?.run) ||
    [...state.jobs, ...state.orgs].some((x) =>
      x.dialogue?.some((m) => ['thinking', 'sending', 'confirming'].includes(m.status)),
    )
  )
}

// The old plugin has no shutdown API. A status payload alone cannot identify a process.
// Only offer a user-initiated handover of a verified idle macOS 0.8.1 server.
export async function switchService(port, start) {
  if (
    process.platform !== 'darwin' ||
    existsSync(join(homedir(), 'Library/LaunchAgents/local.sinan.codex-council.plist'))
  )
    throw Error('请先通过原安装方式关闭旧版自启和服务，再点击重连。')
  async function get(path) {
    const res = await fetch('http://127.0.0.1:' + port + '/api/' + path, {
      headers: { 'x-council': '1' },
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    })
    if (!res.ok) throw Error('无法检查当前服务。')
    return res.json()
  }
  const info = await get('status')
  const pid = info.pid
  if (info.agents?.some((a) => a.auth)) return
  if (
    info.service !== 'codex-council' ||
    info.version !== '0.8.1' ||
    !Number.isSafeInteger(pid) ||
    pid <= 1
  )
    throw Error('未识别当前服务，请通过原安装方式更新。')
  const home = process.env.COUNCIL_HOME || join(homedir(), '.local/share/codex-council')
  const opts = { timeout: 4000 }
  const command = (
    await run('/bin/ps', ['-ww', '-p', String(pid), '-o', 'uid=,command='], opts)
  ).stdout.trim()
  const owns = async (args) =>
    (await run('/usr/sbin/lsof', ['-nP', '-a', '-p', String(pid), '-Fp', ...args], opts)).stdout
      .split('\n')
      .includes('p' + pid)
  if (
    !command.startsWith(process.getuid() + ' ') ||
    !/\/codex-council\/(?:0\.8\.1\/)?council\.mjs serve$/.test(command) ||
    !(await owns(['-iTCP:' + port, '-sTCP:LISTEN'])) ||
    !(await owns([join(home, 'council.sqlite')]))
  )
    throw Error('旧服务与当前数据目录不匹配，已保留原服务。')
  if (busy(await get('state'))) throw Error('请等待任务和回执处理完毕后再切换。')
  if ((await get('status')).pid !== pid) throw Error('服务已更换，请重试。')
  process.kill(pid, 'SIGTERM')
  for (let i = 0; i < 80; i++) {
    await wait(100)
    try {
      process.kill(pid, 0)
    } catch (e) {
      if (e.code !== 'ESRCH') throw e
      await start()
      if (!(await get('status')).agents?.some((a) => a.auth)) throw Error('旧服务重新启动，请先关闭自启。')
      return
    }
  }
  throw Error('原服务仍在退出，稍后可点击重连。')
}
