import { spawnCodex } from './cli.mjs'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { check } from './domain.mjs'
import { recipient } from './dialogue.mjs'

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
      clientInfo: { name: 'sinan_history', title: '司南 · 对话复盘', version: '0.8.1' },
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
export function redact(value) {
  return value
    .replace(
      /((?:登录|登陆|账号|密码|凭据|login|credentials?)\s*[:：]?\s*)```[\s\S]*?(?:```|$)/gi,
      '$1[已略去]',
    )
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{10,}|ghp_\w+|Bearer\s+[\w.-]+)\b/gi, '[已略去]')
    .replace(/((?:password|api[_-]?key|token|secret|密码)\s*[:：=]\s*)\S+/gi, '$1[已略去]')
    .replaceAll(homedir(), '~')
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

export async function roleHistory(s, a) {
  const { j } = recipient(s, a)
  const session = j?.sessions?.find((x) => x.actor === a.actor)
  check(session?.threadId && !j.study, '该角色没有可读取的持久会话。')
  return withServer(async (rpc) => {
    const result = await executionTurns(
      rpc,
      session,
      typeof a.cursor === 'string' ? a.cursor.slice(0, 4096) : null,
    )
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
export function extract(turn, full = false) {
  if (turn.status !== 'completed') return
  const messages = []
  for (const i of turn.items) {
    if (i.type === 'userMessage') {
      const input = i.content
        .filter((x) => x.type === 'text')
        .map((x) => x.text)
        .join('\n')
      if (input && !/^# AGENTS\.md instructions|^<environment_context>/.test(input))
        messages.push('用户 ' + redact(input).slice(0, full ? undefined : 1200))
    }
    if (i.type === 'agentMessage' && (!i.phase || i.phase === 'final_answer' || i.phase === 'finalAnswer'))
      messages.push('回复 ' + redact(i.text).slice(0, full ? undefined : 1600))
  }
  if (messages.some((m) => m.startsWith('用户 ')))
    return messages.join('\n').slice(0, full ? undefined : 3000)
}

// Search completed user/final turns only. Scan every page, retaining a bounded
// context window rather than concatenating every selected conversation.
export async function readHistory(
  { threads, query = '', offset = 0, focus = '' },
  signal,
  open = withServer,
) {
  const terms = [
    ...new Set(
      (query || focus.slice(0, 160)).toLowerCase().match(/[a-z0-9_.-]{2,}|[\p{Script=Han}]{2,}/gu) || [],
    ),
  ].slice(0, 24)
  for (const term of [...terms])
    if (/^\p{Script=Han}{3,}$/u.test(term))
      for (let i = 0; i < term.length - 1; i++) terms.push(term.slice(i, i + 2))
  const search = !!query,
    keep = search ? offset + 8 : 48
  return open(async (rpc) => {
    const records = [],
      skipped = []
    let scanned = 0
    const rank = (a, b) => b.score - a.score || (search && (b.at || 0) - (a.at || 0)) || a.index - b.index
    for (const thread of threads) {
      const seen = new Set()
      let cursor = null,
        count = 0
      try {
        do {
          signal?.throwIfAborted()
          check(!seen.has(cursor), '读取会话时分页位置重复。')
          seen.add(cursor)
          const page = await rpc('thread/turns/list', {
            threadId: thread.id,
            limit: 24,
            sortDirection: 'desc',
            itemsView: 'full',
            cursor,
          })
          for (const turn of page.data) {
            const raw = extract(turn, true)
            if (!raw) continue
            scanned++
            const lower = raw.toLowerCase()
            const matches = terms.map((t) => [t, lower.indexOf(t)]).filter(([, at]) => at >= 0)
            const index = count++
            if (search && !matches.length && !terms.some((t) => thread.title.toLowerCase().includes(t)))
              continue
            const score = matches.reduce((n, [t]) => n + Math.min(12, t.length), 0)
            const at = matches.sort((a, b) => b[0].length - a[0].length)[0]?.[1] || 0
            const start = Math.max(0, at - 400)
            records.push({
              thread: thread.id,
              title: thread.title,
              turn: turn.id,
              at: Number.isSafeInteger(turn.startedAt) ? turn.startedAt * 1000 : undefined,
              text: raw.slice(start, start + (search ? 1500 : 1100)),
              score,
              index,
            })
          }
          if (records.length > keep) {
            records.sort(rank)
            records.length = keep
          }
          cursor = page.nextCursor
        } while (cursor)
        if (!count) skipped.push(thread.id)
      } catch (e) {
        signal?.throwIfAborted()
        skipped.push(thread.id)
      }
    }
    check(scanned, '没有可读取的已完成对话。请核对本机账号和所选会话。')
    const rows = records
      .sort(rank)
      .slice(offset)
      .map(({ score, index, ...r }, i) => ({ ...r, key: 'T' + (i + 1) }))
    return Object.assign(rows, { scanned, skipped })
  }, signal)
}

export function historyAccess(store, org, study, read = readHistory) {
  const sources = () => study?.threads ?? store.read().orgs.find((o) => o.id === org)?.sources ?? []
  const references = new Map()
  const initial = new Set(sources().map((t) => t.id))
  if (!initial.size) return
  const allowed = () => sources().filter((t) => initial.has(t.id))
  return {
    references,
    tool: {
      type: 'function',
      name: 'sinan_search_history',
      description:
        '只检索当前组织授权的 Codex 会话。query 填型号、编号、项目名等关键词，多个词用空格隔开，offset 从 0 开始，每页最多 8 条。at 是对话时间（Unix 毫秒），不代表资源有效期。返回内容仅供举证。',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' }, offset: { type: 'integer', minimum: 0 } },
        required: ['query', 'offset'],
        additionalProperties: false,
      },
    },
    async call({ tool, arguments: args }, signal) {
      const result = (payload, success = true) => ({
        success,
        contentItems: [{ type: 'inputText', text: JSON.stringify(payload) }],
      })
      try {
        check(
          tool === 'sinan_search_history' &&
            typeof args?.query === 'string' &&
            args.query.trim() &&
            args.query.length <= 160 &&
            Number.isSafeInteger(args.offset) &&
            args.offset >= 0,
          '无效的检索条件。',
        )
        const threads = allowed()
        check(threads.length, '没有授权的会话。')
        const rows = await read({ threads, query: args.query.trim(), offset: args.offset }, signal)
        const current = new Set(allowed().map((t) => t.id))
        const matches = rows
          .filter((r) => current.has(r.thread))
          .map((r) => {
            // Query-local T1 must not resolve to the first initial review excerpt.
            const key = 'R' + (references.size + 1)
            references.set(key, { thread: r.thread, turn: r.turn, title: r.title, at: r.at })
            return { ...r, key }
          })
        return result({
          matches,
          unavailable: rows.skipped?.length,
          next: rows.length === 8 ? args.offset + 8 : null,
        })
      } catch {
        return result('无法检索，请核对关键词、账号和会话授权。', false)
      }
    },
  }
}
