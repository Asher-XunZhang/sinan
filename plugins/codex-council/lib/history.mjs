import { spawnCodex } from './cli.mjs'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { check } from './domain.mjs'
import { recipient } from './dialogue.mjs'

export async function withServer(fn, signal) {
  signal?.throwIfAborted()
  const child = spawnCodex(['app-server', '--stdio'], { cwd: homedir(), stdio: ['pipe', 'pipe', 'ignore'] })
  const exited = new Promise((resolve) => child.once('close', resolve))
  let id = 0
  const pending = new Map()
  const error = () => {
    for (const r of pending.values())
      r.reject(Error('无法读取本机 Codex 对话，请确认应用已登录且版本支持历史记录。'))
    pending.clear()
  }
  child.on('error', error)
  child.stdin.on('error', error)
  child.on('close', error)
  const end = () => {
    error()
    child.stdin.end()
    child.kill()
  }
  const timer = setTimeout(end, 30000)
  signal?.addEventListener('abort', end, { once: true })
  createInterface({ input: child.stdout }).on('line', (line) => {
    let m
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    const r = pending.get(m.id)
    if (!r || m.method) return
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
      clientInfo: { name: 'sinan_history', title: '司南 · 对话复盘', version: '0.6.2' },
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
export async function listThreads({ search, cursor }) {
  const params = { limit: 24, sortKey: 'updated_at', currentAccountOnly: true, archived: false }
  if (search) params.searchTerm = String(search).slice(0, 160)
  if (cursor) params.cursor = String(cursor).slice(0, 4096)
  const { data, nextCursor } = await withServer((rpc) => rpc('thread/list', params))
  return {
    threads: data.map((t) => ({
      id: t.id,
      title: (t.name || t.preview || '未命名对话').slice(0, 90),
      updated: t.updatedAt * 1000,
    })),
    nextCursor,
  }
}
function redact(value) {
  return value
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{10,}|ghp_\w+|Bearer\s+[\w.-]+)\b/gi, '[已略去]')
    .replace(/((?:password|api[_-]?key|token|secret|密码)\s*[:=]\s*)\S+/gi, '$1[已略去]')
    .replaceAll(homedir(), '~')
}
export async function roleHistory(s, a) {
  const { j } = recipient(s, a)
  const session = j?.sessions?.find((x) => x.actor === a.actor)
  check(session?.threadId && !j.study, '该角色没有可读取的持久会话。')
  return withServer(async (rpc) => {
    const result = await rpc('thread/turns/list', {
      threadId: session.threadId,
      limit: 6,
      sortDirection: 'desc',
      itemsView: 'full',
      cursor: typeof a.cursor === 'string' ? a.cursor.slice(0, 4096) : null,
    })
    const messages = []
    for (const turn of result.data.reverse()) {
      for (const i of turn.items || []) {
        if (i.type === 'userMessage') {
          const text = i.content
            .filter((x) => x.type === 'text')
            .map((x) => x.text)
            .join('\n')
          if (text && !/^# AGENTS\.md instructions|^<environment_context>/.test(text))
            messages.push({ from: '任务输入', text: redact(text).slice(0, 24000) })
        }
        if (i.type === 'agentMessage' && i.text)
          messages.push({ from: session.role, text: redact(i.text).slice(0, 24000) })
      }
    }
    return { messages, nextCursor: result.nextCursor }
  })
}
export function extract(turn) {
  if (turn.status !== 'completed') return
  const messages = []
  for (const i of turn.items) {
    if (i.type === 'userMessage') {
      const input = i.content
        .filter((x) => x.type === 'text')
        .map((x) => x.text)
        .join('\n')
      if (input && !/^# AGENTS\.md instructions|^<environment_context>/.test(input))
        messages.push('用户 ' + redact(input).slice(0, 1200))
    }
    if (i.type === 'agentMessage' && (!i.phase || i.phase === 'final_answer' || i.phase === 'finalAnswer'))
      messages.push('回复 ' + redact(i.text).slice(0, 1600))
  }
  if (messages.some((m) => m.startsWith('用户 '))) return messages.join('\n').slice(0, 3000)
}
export async function readHistory(study, signal) {
  return withServer(async (rpc) => {
    const records = []
    for (const thread of study.threads) {
      let cursor = null,
        size = 0
      const selected = []
      for (let page = 0; page < 3; page++) {
        const result = await rpc('thread/turns/list', {
          threadId: thread.id,
          limit: 8,
          sortDirection: 'desc',
          itemsView: 'full',
          cursor,
        })
        for (const turn of result.data) {
          const text = extract(turn)
          if (!text) continue
          selected.push({ thread: thread.id, title: thread.title, turn: turn.id, text })
          size += text.length
          if (size >= 14000) break
        }
        cursor = result.nextCursor
        if (!cursor || size >= 14000) break
      }
      check(selected.length, '「' + thread.title + '」没有可用的已完成对话轮次。')
      records.push(...selected.reverse())
    }
    return records.map((r, i) => ({ ...r, key: 'T' + (i + 1) }))
  }, signal)
}
