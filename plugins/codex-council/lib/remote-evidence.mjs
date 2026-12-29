import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

// Never run commands from logs. Only compare a narrow set of read-only
// provider observations. Unknown syntax cannot prove that a write succeeded.
const key = (kind, ...parts) =>
  kind + ':' + createHash('sha256').update(JSON.stringify(parts)).digest('hex')
const name = /^[A-Za-z0-9_][A-Za-z0-9_.\/-]*$/
function words(command) {
  if (typeof command !== 'string') return []
  const shell = command.trim().match(/^(?:\S+\/)?(?:zsh|bash|sh) -[lc]+ (['"])([^'"]+)\1$/)
  const raw = (shell?.[2] || command).trim()
  return /[;&|$><`\\\n'"]/.test(raw) ? [] : raw.split(/\s+/)
}

// Resolve only a sanitized ref in the scheduler's already-authorized working
// directory. A remote tip alone could predate the interrupted push.
function sourceObject(cwd, source) {
  if (!cwd || !name.test(source)) return
  if (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(source)) return source
  try {
    const sha = execFileSync(
      'git',
      ['--no-optional-locks', 'rev-parse', '--verify', '--end-of-options', source],
      {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 1200,
        maxBuffer: 512,
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      },
    ).trim()
    if (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) return sha
  } catch {
    /* Cannot infer success without the original object. */
  }
}
export function trackRemote(effects, item, completed, seen, cwd, started) {
  if (item.type !== 'commandExecution' || !item.command) return
  const parts = words(item.command)
  const [tool, action, ...args] = parts
  if (tool === 'git' && action === 'push') {
    if (started) return
    const [target, ...refs] = args.filter(
      (x) => !['--atomic', '--porcelain', '-u', '--set-upstream'].includes(x),
    )
    if (!target || !name.test(target) || !refs.length || refs.length > 8 || (item.cwd && item.cwd !== cwd))
      return effects.add('unknown')
    for (const ref of refs) {
      const dest = ref.split(':').at(-1)
      const expected = sourceObject(cwd, ref.split(':')[0])
      if (!expected || !name.test(dest) || dest === 'HEAD' || ref.split(':').length > 2)
        effects.add('unknown')
      else
        effects.add(key('push', target, dest.startsWith('refs/') ? dest : 'refs/heads/' + dest, expected))
    }
  } else if (
    tool === 'gh' &&
    action === 'release' &&
    args[0] === 'create' &&
    name.test(args[1] || '') &&
    !args.some((a) => a === '-R' || a.startsWith('--repo') || a === '--draft')
  ) {
    effects.add(key('release', args[1]))
  } else if (/\bgit\s+(?:-[^;|]+?\s+)?push\b|\bgh\s+release\s+(?:create|upload|edit)\b/.test(item.command))
    effects.add('unknown')
  if (!seen || !completed || item.exitCode !== 0 || typeof item.aggregatedOutput !== 'string') return
  if (tool === 'git' && action === 'ls-remote') {
    const [target, ...refs] = args.filter(
      (a) => ['--refs', '--exit-code', '--heads', '--tags'].includes(a) === false,
    )
    if (!name.test(target || '') || !refs.every((r) => name.test(r))) return
    for (const line of item.aggregatedOutput.trim().split('\n')) {
      const match = line.match(/^([0-9a-f]{40}|[0-9a-f]{64})\s+(refs\/[^\s]+)$/)
      if (match) seen.set(key('push', target, match[2], match[1]), match[1])
    }
  }
  if (
    tool === 'gh' &&
    action === 'release' &&
    args[0] === 'view' &&
    args.length === 4 &&
    args[2] === '--json' &&
    name.test(args[1])
  ) {
    try {
      const row = JSON.parse(item.aggregatedOutput)
      if (row.tagName === args[1] && row.isDraft === false)
        seen.set(key('release', row.tagName), row.tagName)
    } catch {
      /* No structured confirmation. */
    }
  }
}

export function remoteConfirmed(effects, seen, observation) {
  return [...effects].every(
    (id) => seen.has(id) && typeof observation === 'string' && observation.includes(seen.get(id)),
  )
}
