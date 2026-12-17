import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, dirname, join, isAbsolute } from 'node:path'

// npm's Windows shim needs a shell. Run its JS entry directly so paths and
// arguments stay separate, including paths containing spaces or ampersands.
function npmEntry(dir) {
  const script = join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
  if (existsSync(join(dir, 'codex.cmd')) && existsSync(script)) return script
}

// Keep installation, background tasks, history and presentation on the same CLI.
export function codexCommand(env = process.env) {
  if (env.COUNCIL_CODEX) {
    const cli = env.COUNCIL_CODEX
    if (process.platform === 'win32' && /[\\/]codex\.cmd$/i.test(cli)) return npmEntry(dirname(cli)) || cli
    return cli
  }
  if (process.platform !== 'win32') {
    const bundled =
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
    return existsSync(bundled) ? bundled : 'codex'
  }
  if (env.CODEX_APP_RUNTIME_CLI_PATH && existsSync(env.CODEX_APP_RUNTIME_CLI_PATH))
    return env.CODEX_APP_RUNTIME_CLI_PATH
  const dirs = (env.PATH || env.Path || '')
    .split(delimiter)
    .map((s) => s.replace(/^"|"$/g, ''))
    .filter(Boolean)
  for (const dir of dirs) {
    const exe = join(dir, 'codex.exe')
    if (existsSync(exe)) return exe
    const script = npmEntry(dir)
    if (script) return script
  }
  // The desktop client may be installed only for the signed-in Windows user.
  if (env.SystemRoot) {
    try {
      const shell = join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      const root = execFileSync(
        shell,
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation',
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 4000 },
      ).trim()
      const exe = join(root, 'app', 'resources', 'codex.exe')
      if (root && existsSync(exe)) return exe
    } catch {
      // AppX is optional.
    }
  }
  return 'codex'
}

export function codexArgsFor(command, args) {
  return /\.m?js$/i.test(command) ? [process.execPath, [command, ...args]] : [command, args]
}

export function spawnCodex(args, options) {
  const [file, argv] = codexArgsFor(codexCommand(), args)
  return spawn(file, argv, { ...options, windowsHide: true })
}

export function agentCommand(id, env = process.env) {
  if (!['codex', 'dsh'].includes(id)) return
  const windows = process.platform === 'win32'
  const name = id === 'codex' ? codexCommand(env) : env.COUNCIL_DSH || (windows ? 'dsh.exe' : 'dsh')
  const entries = (env.PATH || env.Path || '')
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir.replace(/^"|"$/g, ''), name))
  if (process.platform === 'darwin' && id === 'dsh' && !env.COUNCIL_DSH)
    entries.push('/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh')
  if (windows && name === 'codex') entries.unshift(...entries.map((p) => p + '.exe'))
  return (isAbsolute(name) ? [name] : entries).find((p) => isAbsolute(p) && existsSync(p))
}
