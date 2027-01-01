import { codexEnvironment } from './codex-sessions.mjs'
import { check } from './domain.mjs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { spawnCodex } from './cli.mjs'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
export function codexArgs({ role, cwd, write }, dir) {
  const args = [
    'exec',
    ...(process.platform === 'darwin' ? ['--enable', 'respect_system_proxy'] : []),
    '--ephemeral',
    '--json',
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    '--sandbox',
    write ? 'workspace-write' : 'read-only',
    '-C',
    cwd,
    '--color',
    'never',
    '--output-schema',
    join(dir, 'schema.json'),
    '-o',
    join(dir, 'result.json'),
  ]
  if (role.model) args.push('-m', role.model)
  if (role.effort) args.push('-c', 'model_reasoning_effort=' + JSON.stringify(role.effort))
  return [...args, '-']
}

export async function codexMaintenance(spec, signal, onPid) {
  const dir = mkdtempSync(join(tmpdir(), 'sinan-run-'))
  const env = codexEnvironment()
  const args = codexArgs(spec, dir)
  if (['optimize', 'criteria', 'handover'].includes(spec.phase))
    args.splice(1, 0, '--disable', 'shell_tool', '--disable', 'unified_exec', '-c', 'web_search="disabled"')
  writeFileSync(join(dir, 'schema.json'), JSON.stringify(spec.outputSchema))
  let timer, killTimer, stop, tokens, breakdown
  try {
    signal.throwIfAborted()
    if (spec.phase === 'handover') {
      for (const [i, image] of (spec.historyImages || []).entries()) {
        const file = join(dir, 'history-' + i + '.' + image.type)
        writeFileSync(file, Buffer.from(image.url.split(',')[1], 'base64'), { flag: 'wx', mode: 0o600 })
        args.splice(1, 0, '--image', file)
      }
    }
    check(realpathSync(spec.cwd) === spec.cwd, '项目路径已经变化，请核对后再运行。')
    await new Promise((resolve, reject) => {
      const proc = spawnCodex(args, {
        cwd: spec.cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
      })
      let tail = '',
        expired = false
      createInterface({ input: proc.stdout }).on('line', (line) => {
        try {
          const { type, usage, item } = JSON.parse(line)
          if (item && (type === 'item.started' || type === 'item.completed')) {
            const normalized = item.type?.replace(/_([a-z])/g, (_, c) => c.toUpperCase())
            if (normalized === 'agentMessage' && item.phase === 'commentary' && type === 'item.completed')
              spec.onUpdate?.(item.text, undefined, item.id)
            else if (spec.onOperation)
              spec.onOperation(
                { ...item, type: normalized, exitCode: item.exit_code ?? item.exitCode },
                type === 'item.started' ? 'item/started' : 'item/completed',
              )
          }
          if (type === 'turn.completed' && Number.isFinite(usage?.input_tokens + usage?.output_tokens)) {
            const { input_tokens: input, cached_input_tokens: cached, output_tokens: output } = usage
            tokens = input + output
            if ([input, cached, output].every((n) => Number.isSafeInteger(n) && n >= 0) && cached <= input)
              breakdown = { input, cached, output }
          }
        } catch {}
      })
      proc.stderr.setEncoding('utf8')
      proc.stderr.on('data', (d) => {
        tail = (tail + d).slice(-2500)
      })
      proc.stdin.on('error', () => {})
      const kill = (sig) => {
        if (proc.pid)
          try {
            if (process.platform === 'win32') proc.kill(sig)
            else process.kill(-proc.pid, sig)
          } catch {}
      }
      stop = () => {
        if (killTimer) return
        kill('SIGTERM')
        killTimer = setTimeout(() => kill('SIGKILL'), 5000)
      }
      proc.once('error', reject)
      proc.once('close', (code) => {
        if (expired) reject(Error('阶段超过 30 分钟，已停止。'))
        else if (code !== 0) reject(Error(tail.trim() || 'Codex 进程异常退出。'))
        else resolve()
      })
      signal.addEventListener('abort', stop, { once: true })
      timer = setTimeout(
        () => {
          expired = true
          stop()
        },
        30 * 60 * 1000,
      )
      if (proc.pid) onPid(proc.pid)
      proc.stdin.end(spec.prompt)
    })
    signal.throwIfAborted()
    const result = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'))
    return { ...result, tokens, ...(['criteria', 'handover'].includes(spec.phase) && breakdown && { usage: breakdown }) }
  } finally {
    clearTimeout(timer)
    clearTimeout(killTimer)
    if (stop) signal.removeEventListener('abort', stop)
    rmSync(dir, { recursive: true, force: true })
  }
}
