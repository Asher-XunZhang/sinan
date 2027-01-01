import { redact } from './redact.mjs'
import { spawnCodex } from './cli.mjs'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { check } from './domain.mjs'

export async function withServer(fn, signal, { timeout = 30000, onClose, notify } = {}) {
  signal?.throwIfAborted()
  const child = spawnCodex(['app-server', '--stdio'], { cwd: homedir(), stdio: ['pipe', 'pipe', 'ignore'] })
  const exited = new Promise((resolve) => child.once('close', resolve))
  let id = 0
  const pending = new Map()
  const error = () => {
    for (const r of pending.values())
      r.reject(Error('无法读取本机 Codex 对话，请确认应用已登录且版本支持历史记录。'))
    pending.clear()
    onClose?.()
  }
  child.on('error', error)
  child.stdin.on('error', error)
  child.on('close', error)
  const end = () => {
    error()
    child.stdin.end()
    child.kill()
  }
  const timer = setTimeout(end, timeout)
  signal?.addEventListener('abort', end, { once: true })
  createInterface({ input: child.stdout }).on('line', (line) => {
    let m
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if (m.method) return notify?.(m.method, m.params)
    const r = pending.get(m.id)
    if (!r) return
    timer.refresh()
    pending.delete(m.id)
    if (m.error) r.reject(Error('读取对话失败，' + String(m.error.message).slice(0, 200)))
    else r.resolve(m.result)
  })
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      if (child.killed || child.stdin.destroyed || child.exitCode !== null)
        return reject(Error('读取 Codex 对话超时。'))
      pending.set(++id, { resolve, reject })
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    })
  try {
    await rpc('initialize', {
      clientInfo: { name: 'sinan_history', title: '司南 · 对话复盘', version: '0.12.2' },
      capabilities: { experimentalApi: true },
    })
    child.stdin.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n')
    return await fn(rpc)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', end)
    end()
    const force = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }, 1800)
    await exited
    clearTimeout(force)
  }
}
export async function listCodex({ search, cursor }) {
  const params = { limit: 24, sortKey: 'updated_at', currentAccountOnly: true, archived: false }
  if (search) params.searchTerm = String(search).slice(0, 160)
  if (cursor) params.cursor = String(cursor).slice(0, 4096)
  const { data, nextCursor } = await withServer((rpc) => rpc('thread/list', params))
  return {
    threads: data.map((t) => ({
      id: t.id,
      title: redact(t.name || t.preview || '未命名对话').slice(0, 90),
      updated: t.updatedAt * 1000,
      cwd: typeof t.cwd === 'string' ? t.cwd : undefined,
      active: t.status?.type === 'active',
    })),
    nextCursor,
  }
}
// When a role resumes its Codex thread, only expose turns owned by the selected execution.
export async function executionTurns(rpc, session, cursor) {
  const seen = new Set()
  const owned = session.turnIds && new Set(session.turnIds)
  const data = []
  let nextCursor = cursor || null
  do {
    check(!seen.has(nextCursor), '会话分页位置重复。')
    seen.add(nextCursor)
    const page = await rpc('thread/turns/list', {
      threadId: session.threadId,
      limit: 6,
      sortDirection: 'desc',
      itemsView: 'full',
      cursor: nextCursor,
    })
    if (!owned) return page
    data.push(...page.data.filter((row) => owned.has(row.id)))
    nextCursor = data.some((row) => row.id === session.turnIds[0]) ? null : page.nextCursor
  } while (!data.length && nextCursor)
  return { data, nextCursor }
}

export function codexReader(consume, signal, open = withServer) {
  return open(
    (rpc) =>
      consume({
        page: (id, cursor) =>
          rpc('thread/turns/list', {
            threadId: id,
            limit: 24,
            sortDirection: 'desc',
            itemsView: 'full',
            cursor,
          }),
        owned: (session, cursor) => executionTurns(rpc, session, cursor),
      }),
    signal,
  )
}
