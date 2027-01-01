import { materialReader } from './history-materials.mjs'
import { runtime } from './agent-runtime.mjs'
import { sourceAgent } from './agents.mjs'
import { check } from './domain.mjs'
import { recipient } from './dialogue.mjs'
import { redact } from './redact.mjs'
export { redact }
export { withServer, executionTurns } from './codex-history.mjs'
export function listThreads({ agent = 'codex', ...params }) {
  return runtime({ agent }).list(params)
}
export async function roleHistory(s, a) {
  const { j } = recipient(s, a)
  const session = j?.sessions?.find((x) => x.actor === a.actor && x.instanceId === a.instanceId)
  check(session?.threadId && !j.study, '该角色没有可读取的持久会话。')
  return runtime(session).read(async (reader) => {
    const result = await reader.owned(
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
export function extract(turn, full = false, studyText = false, view) {
  const partial = studyText && ['interrupted', 'failed'].includes(turn.status)
  if (turn.status !== 'completed' && !partial) return
  const messages = []
  for (const i of (view ?? materialReader().turn(turn)).items) {
    if (studyText && i.type === 'material') messages.push(i.text)
    if (i.type === 'userMessage') {
      const input = i.content
        .filter((x) => x.type === 'text')
        .map((x) => x.text)
        .join('\n')
      if (input && !/^# AGENTS\.md instructions|^<environment_context>/.test(input))
        messages.push('用户 ' + redact(input).slice(0, full ? undefined : 1200))
    }
    if (studyText && i.type === 'agentMessage' && i.phase === 'commentary' && i.text)
      messages.push('进度 ' + redact(i.text))
    if (i.type === 'agentMessage' && (!i.phase || i.phase === 'final_answer' || i.phase === 'finalAnswer'))
      messages.push('回复 ' + redact(i.text).slice(0, full ? undefined : 1600))
  }
  if (studyText ? messages.length : messages.some((m) => m.startsWith('用户 ')))
    return (
      (partial ? '[本轮中断或失败，不能认定完成]\n' : '') +
      messages.join('\n').slice(0, full ? undefined : 3000)
    )
}

// Study can also inspect visible progress and interrupted turns. The per-job
// directory is never serialized into the prompt or stored in the database.
export async function readHistory(
  { threads, query = '', offset = 0, focus = '', studyText = false, target, complete = false, materials },
  signal,
  open,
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

  // Reserve a best matching excerpt per selected source before filling
  // remaining places globally. Search pagination still follows one ranking.
  // Keep the full text in memory only for an explicit, one-off review or handover.
  const whole = complete ? new Map() : null
  const readerOptions = materialReader(complete && studyText ? materials : undefined)
  const catalog = []
  const representatives = new Map()
  const records = [],
    skipped = []
  let scanned = 0,
    scannedChars = 0
  const rank = (a, b) => b.score - a.score || (search && (b.at || 0) - (a.at || 0)) || a.index - b.index
  const groups = Map.groupBy(threads, (t) => sourceAgent(t.id))
  for (const [agent, group] of groups) {
    let ready = false
    try {
      await runtime({ agent }).read(
        async (reader) => {
          ready = true
          for (const thread of group) {
            const seen = new Set()
            const transcript = []
            const ids = new Set()
            if (complete) whole.set(thread.id, transcript)
            let cursor = null,
              count = 0
            try {
              do {
                signal?.throwIfAborted()
                check(!seen.has(cursor), '读取会话时分页位置重复。')
                seen.add(cursor)
                const page = await reader.page(thread.id, cursor, studyText)
                for (const turn of page.data) {
                  if (complete) {
                    check(
                      ['completed', 'interrupted', 'failed'].includes(turn.status),
                      '会话有未结束的轮次，请等原会话结束后重试。',
                    )
                    check(turn.id && !ids.has(turn.id), '会话轮次重复或缺少编号，请重新读取。')
                    ids.add(turn.id)
                  }
                  if (target && turn.id !== target.turn) continue
                  const view = readerOptions.turn(turn)
                  const fullText = extract(turn, true, studyText, view)
                  if (!fullText) continue
                  // Search, directory previews and structure votes never receive optional materials.
                  const raw = readerOptions.stats ? extract(turn, true, studyText) || '〔仅有补充材料〕' : fullText
                  scanned++
                  scannedChars += fullText.length
                  const ref = {
                    agent,
                    thread: thread.id,
                    title: thread.title,
                    turn: turn.id,
                    at: Number.isSafeInteger(turn.startedAt) ? turn.startedAt * 1000 : undefined,
                  }
                  if (complete) {
                    const row = { ...ref, status: turn.status, text: fullText }
                    if (view.images.length) Object.defineProperty(row, 'images', { value: view.images })
                    transcript.push(row)
                  }
                  if (target) {
                    // Never cut a surrogate pair across pages. The caller follows next verbatim.
                    check(offset < raw.length, '已超出该轮内容。')
                    let end = Math.min(offset + 6000, raw.length)
                    if (end < raw.length && /[\uD800-\uDBFF]/.test(raw[end - 1])) end--
                    records.push({
                      ...ref,
                      text: raw.slice(offset, end),
                      length: raw.length,
                      next: end < raw.length ? end : null,
                    })
                    return
                  }
                  if (studyText && !search)
                    catalog.push({
                      ...ref,
                      key: 'D' + (catalog.length + 1),
                      length: raw.length,
                      preview: raw.slice(0, 100),
                      status: turn.status,
                    })
                  const lower = raw.toLowerCase()
                  const matches = terms.map((t) => [t, lower.indexOf(t)]).filter(([, at]) => at >= 0)
                  const index = count++
                  if (
                    search &&
                    !matches.length &&
                    !terms.some((t) => thread.title.toLowerCase().includes(t))
                  )
                    continue
                  const score = matches.reduce((n, [t]) => n + Math.min(12, t.length), 0)
                  const at = matches.sort((a, b) => b[0].length - a[0].length)[0]?.[1] || 0
                  const start = Math.max(0, at - 400)
                  const record = {
                    ...ref,
                    ...(studyText && { length: raw.length, status: turn.status, offset: start }),
                    text: raw.slice(start, start + (search ? 1500 : 1100)),
                    score,
                    index,
                  }
                  if (
                    !search &&
                    (!representatives.has(thread.id) || rank(record, representatives.get(thread.id)) < 0)
                  )
                    representatives.set(thread.id, record)
                  records.push(record)
                }
                if (records.length > keep) {
                  records.sort(rank)
                  records.length = keep
                }
                cursor = page.nextCursor
              } while (cursor)
              if (!count) {
                if (complete) throw Error('所选会话没有可读取的文字，请检查会话后重试。')
                skipped.push(thread.id)
              }
            } catch (e) {
              signal?.throwIfAborted()
              if (complete) throw e
              skipped.push(thread.id)
            }
          }
        },
        signal,
        open,
      )
    } catch (error) {
      signal?.throwIfAborted()
      if (ready || complete) throw error
      skipped.push(...group.map((t) => t.id))
    }
  }
  check(scanned, '没有可读取的已完成对话。请核对本机账号和所选会话。')
  if (target) return records
  const selected = search
    ? records
    : [...new Set([...representatives.values(), ...records.sort(rank)])].slice(0, keep)
  const rows = selected
    .sort(rank)
    .slice(offset)
    .map(({ score, index, ...r }, i) => ({ ...r, key: 'T' + (i + 1) }))
  if (catalog.length) Object.defineProperty(rows, 'catalog', { value: catalog })
  if (complete) {
    const keys = new Map(rows.map((r) => [JSON.stringify([r.thread, r.turn]), r.key]))
    let next = keys.size
    const full = threads.flatMap(({ id }) => whole.get(id).reverse())
    for (const row of full) row.key = keys.get(JSON.stringify([row.thread, row.turn])) || 'T' + ++next
    Object.defineProperty(rows, 'full', { value: full })
    if (readerOptions.stats) Object.defineProperty(rows, 'materialStats', { value: readerOptions.stats })
  }
  return Object.assign(rows, {
    scanned,
    skipped,
    scannedChars,
    excerptChars: rows.reduce((n, x) => n + x.text.length, 0),
  })
}

export function historyAccess(store, org, study, read = readHistory) {
  const sources = () => study?.threads ?? store.read().orgs.find((o) => o.id === org)?.sources ?? []
  const references = new Map()
  let directory = []
  const excerpts = new Map()
  // Persist only identifiers for evidence actually returned. A directory
  // preview on its own is not a source for revising a role's methodology.
  const studyEvidence = new Map()
  function cite(key, row) {
    if (study && row.turn && initial.has(row.thread))
      studyEvidence.set(key, { thread: row.thread, turn: row.turn })
  }
  const expanded = new Set()
  let chars = 0,
    pages = 0
  const initial = new Set(sources().map((t) => t.id))
  if (!initial.size) return
  const allowed = () => sources().filter((t) => initial.has(t.id))
  return {
    references,
    studyEvidence,
    attach(records) {
      if (!study) return
      directory = records.catalog || []
      for (const x of records.full || records) {
        cite(x.key, x)
        excerpts.set(x.key, { thread: x.thread, turn: x.turn, title: x.title, at: x.at })
      }
    },
    stats: () => ({ expanded: expanded.size, pages, chars }),
    tool: {
      type: 'function',
      name: 'sinan_search_history',
      description:
        '只检索当前组织授权的 Agent 会话。query 填型号、编号、项目名等关键词，多个词用空格隔开，offset 从 0 开始，每页最多 8 条。at 是对话时间（Unix 毫秒），不代表资源有效期。返回内容仅供举证。' +
        (study
          ? '复盘时 query 为 @index 可列出所有轮次，每页 24 轮。@read T1 或 @read D1 或 @read R1 读取对应完整文字，offset 为字符位置。从 0 起按 next 翻页，null 表示已到末尾。'
          : ''),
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
        const query = args.query.trim(),
          offset = args.offset
        signal?.throwIfAborted()
        if (study && query === '@index') {
          const entries = directory
            .slice(offset, offset + 24)
            .filter((x) => threads.some((t) => t.id === x.thread))
          for (const { key, thread, turn, title, at } of entries)
            references.set(key, { thread, turn, title, at })
          return result({
            entries,
            total: directory.length,
            next: offset + 24 < directory.length ? offset + 24 : null,
          })
        }
        const key = study && /^@read\s+([TDR]\d+)$/i.exec(query)?.[1].toUpperCase()
        if (key) {
          const ref = excerpts.get(key) || references.get(key)
          const thread = threads.find((t) => t.id === ref?.thread)
          check(thread && ref.turn != null, '无效的来源。')
          const [row] = await read({ threads: [thread], studyText: true, target: ref, offset }, signal)
          signal?.throwIfAborted()
          check(
            row &&
              row.thread === ref.thread &&
              row.turn === ref.turn &&
              allowed().some((t) => t.id === row.thread),
            '该轮已不可用。',
          )
          cite(key, row)
          expanded.add(JSON.stringify([row.thread, row.turn]))
          pages++
          chars += row.text.length
          return result({ ...row, key, offset })
        }
        const rows = await read({ threads, query, offset, studyText: !!study }, signal)
        const current = new Set(allowed().map((t) => t.id))
        const matches = rows
          .filter((r) => current.has(r.thread))
          .map((r) => {
            // Query-local T1 must not resolve to the first initial review excerpt.
            const key = 'R' + (references.size + 1)
            cite(key, r)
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
