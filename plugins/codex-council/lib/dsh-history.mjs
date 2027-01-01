import { redact } from './redact.mjs'
// ACP session/list doesn't grant transcript access. Only decode known, local
// dsh v4 records, never run session/resume to preview or index a conversation.
import { readdir, readFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { zstdDecompress } from 'node:zlib'
import { promisify } from 'node:util'
import { dshHome } from './dsh-account.mjs'
import { validSource } from './agents.mjs'
const decompress = promisify(zstdDecompress)
async function children(path) {
  try {
    const dir = await lstat(path)
    if (!dir.isDirectory()) throw Error('会话目录无效。')
    return await readdir(path, { withFileTypes: true })
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw e
  }
}
async function index(home, signal) {
  const root = join(home, 'sessions')
  const files = new Map()
  for (const dir of await children(root)) {
    signal?.throwIfAborted()
    if (!dir.isDirectory()) continue
    for (const s of await children(join(root, dir.name))) {
      if (s.isDirectory() && validSource('dsh:' + s.name))
        files.set(s.name, files.has(s.name) ? null : join(root, dir.name, s.name, 'session.v4.jsonl.zstd'))
    }
  }
  return files
}
export async function listDsh({ search = '', cursor = 0 }) {
  const home = dshHome()
  const rows = []
  const q = String(search).slice(0, 160).trim().toLowerCase()
  const files = await index(home)
  let skipped = 0
  const cache = join(home, 'storages', 'session_projcache', 'sessions')
  for (const [id, path] of files) {
    try {
      const stat = await lstat(path)
      if (!stat.isFile() || !stat.size || stat.size > 32 * 1024 * 1024) throw Error()
      let title
      try {
        const meta = join(cache, id + '.json')
        const info = await lstat(meta)
        if (info.isFile() && info.size < 2 * 1024 * 1024)
          title = JSON.parse(await readFile(meta, 'utf8')).record?.rows?.title?.val
      } catch {}
      title =
        typeof title === 'string' && title.trim()
          ? redact(title).trim().slice(0, 90)
          : '本地对话 · ' + id.slice(-8)
      if (!q || (title + ' ' + id).toLowerCase().includes(q))
        rows.push({ id: 'dsh:' + id, title, updated: Math.floor(stat.mtimeMs) })
    } catch {
      skipped++
    }
  }
  rows.sort((a, b) => b.updated - a.updated || a.id.localeCompare(b.id))
  const at = /^\d{1,8}$/.test(String(cursor)) ? Number(cursor) : 0
  return {
    threads: rows.slice(at, at + 24),
    nextCursor: rows.length > at + 24 ? String(at + 24) : null,
    skipped,
  }
}

function text(parts) {
  return Array.isArray(parts)
    ? parts
        .filter((p) => p.type === 'text' && typeof p.text === 'string')
        .map((p) => p.text)
        .join('\n')
    : ''
}
// dsh v4 writes one final reading per assistant step. Cache reads and writes
// are separate from inputTokens. Reject incomplete or ambiguous turns.
export function dshStepUsage(steps) {
  let input = 0,
    cached = 0,
    output = 0
  const seen = new Set()
  for (const { step, usage } of steps) {
    if (!usage || !Number.isSafeInteger(step) || seen.has(step)) return
    seen.add(step)
    const {
      inputTokens: i,
      outputTokens: o,
      cacheReadTokens: r = 0,
      cacheWriteTokens: w = 0,
      totalTokens: n,
    } = usage
    if (![i, o, r, w, n].every((v) => Number.isSafeInteger(v) && v >= 0) || i + r + w + o !== n || !n)
      return
    input += i + r + w
    cached += r
    output += o
  }
  if (seen.size && Number.isSafeInteger(input + output))
    return { tokens: input + output, usage: { input, cached, output } }
}
async function transcript(id, signal, home = dshHome(), files, studyText = false, meter) {
  const path = (await (files || index(home, signal))).get(id)
  if (!path) throw Error('未找到对应的 DeepSeek Harness 会话。')
  const stat = await lstat(path)
  if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw Error('会话文件不可用或过大。')
  const raw = await decompress(await readFile(path, { signal }), { maxOutputLength: 64 * 1024 * 1024 })
  const turns = []
  let current, tip
  for (const [i, line] of raw.toString().split('\n').entries()) {
    if (!line.trim()) continue
    const { type, version, id: session, time, data } = JSON.parse(line)
    if (i === 0 && (type !== 'session' || version !== 4 || session !== id))
      throw Error('会话格式或编号不匹配。')
    if (type === 'turn/start') {
      if (current && studyText) throw Error('上一轮对话未结束或记录不完整，请检查会话后重试。')
      tip = null
      current = {
        number: data.turn,
        startedAt: Math.floor(time / 1000),
        input: [],
        answer: '',
        messages: [],
        readings: [],
      }
    }
    if (!current) continue
    if (type === 'user/message') {
      const message = text(data.content)
      if (studyText && Array.isArray(data.content)) {
        const content = data.content.map((block, index) =>
          !current.input.length && !index && block.type === 'text'
            ? { ...block, text: block.text.replace(/^\[sinan:[\da-f-]{36}\]\n/, '') }
            : block,
        )
        current.messages.push({ type: 'userMessage', content })
      }
      current.input.push(message)
      tip = current.input[0].match(/^\[sinan:([\da-f-]{36})\]\n/)?.[1]
    }
    if (data?.turn !== current.number) continue
    if (type === 'assistant/message' && data.message?.role === 'assistant') {
      if (meter) current.readings.push({ step: data.step, usage: data.usage })
      current.answer = text(data.message.content)
      if (studyText && current.answer)
        current.messages.push({ type: 'agentMessage', phase: 'commentary', text: current.answer })
    }
    if (studyText && data.message?.role === 'tool' && Array.isArray(data.message.content))
      current.messages.push({ type: 'mcpToolCall', result: { content: data.message.content } })
    if (type !== 'turn/end') continue
    const input = current.input.join('\n')
    if (studyText && current.answer && current.messages.at(-1)?.type === 'agentMessage')
      current.messages.at(-1).phase = 'final_answer'
    const completed = data.reason?.kind === 'completed'
    if (studyText ? current.messages.length : input && completed && current.answer) {
      const owner = input.match(/^\[sinan:([\da-f-]{36})\]\n/)
      if (meter && completed && owner?.[1] === meter)
        turns.push({ reading: dshStepUsage(current.readings) })
      else if (!meter)
        turns.push({
          id: owner?.[1] || String(current.number),
          status: completed ? 'completed' : 'interrupted',
          startedAt: current.startedAt,
          items: studyText
            ? current.messages
            : [
                {
                  type: 'userMessage',
                  content: [{ type: 'text', text: input.slice(owner?.[0].length || 0) }],
                },
                ...(current.answer ? [{ type: 'agentMessage', text: current.answer }] : []),
              ],
        })
    }
    current = null
  }
  if (studyText && current && !meter)
    turns.push({ id: String(current.number), status: 'inProgress', items: current.messages })
  signal?.throwIfAborted()
  if (home !== dshHome()) throw Error('已切换账号，请重新读取。')
  return { tip, turns: turns.reverse() }
}

// Match the client-issued marker of this turn only. Do not charge old
// sessions, poll other agents or fall back to context-window occupancy.
export async function dshReading({ threadId, turnId }, signal, home) {
  try {
    if (!turnId || home !== dshHome()) return
    const { tip, turns } = await transcript(threadId, signal, home, undefined, false, turnId)
    if (turns.length === 1 && tip === turnId) return turns[0].reading
  } catch {
    signal?.throwIfAborted()
  }
}
export async function currentDshTip(session, signal) {
  try {
    const { tip } = await transcript(session.threadId, signal)
    return !!tip && tip === session.turnIds?.at(-1)
  } catch {
    signal?.throwIfAborted()
    return false
  }
}
export function dshReader(consume, signal) {
  let files
  const home = dshHome()
  const read = async (id, studyText) =>
    (await transcript(id, signal, home, (files ??= index(home, signal)), studyText)).turns
  return consume({
    async page(id, cursor, studyText) {
      if (!validSource(id) || !id.startsWith('dsh:')) throw Error('无效的会话来源。')
      return { data: await read(id.slice(4), studyText) }
    },
    async owned(session, cursor) {
      if (!session.turnIds?.length) throw Error('该执行没有可核对的轮次。')
      const ids = new Set(session.turnIds)
      const turns = (await read(session.threadId)).filter((t) => ids.has(t.id))
      if (!turns.length) throw Error('未找到可核对的已完成轮次。')
      const start = /^\d{1,8}$/.test(cursor) ? Number(cursor) : 0
      return {
        data: turns.slice(start, start + 6),
        nextCursor: start + 6 < turns.length ? String(start + 6) : null,
      }
    },
  })
}
