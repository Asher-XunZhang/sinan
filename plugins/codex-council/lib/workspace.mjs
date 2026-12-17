import { supports, agentOf } from './agents.mjs'
import { readdir, realpath, lstat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { check, item } from './domain.mjs'
import { attachment } from './attachment.mjs'
import { redact } from './redact.mjs'
import { runtime } from './agent-runtime.mjs'

const names = new Intl.Collator('zh-CN', { numeric: true })
const visible = (name) => !!name && !name.startsWith('.') && !/[\\/:\x00-\x1f]/.test(name)
const pathParts = (path) =>
  typeof path === 'string' && path.length <= 4096 && path.split('/').every(visible)

// Only look up the canonical directory on the server. A workspace path is literal, never a URL.
async function files(s, j, { org, project, view, path = '', offset = 0 }) {
  const p = item(s.projects, project)
  check(
    p.org === org &&
      (!j || ((j.project || j.study?.project) === p.id && (!j.directory || j.directory === p.directory))),
    '项目与当前任务不匹配。',
  )
  check(path === '' || pathParts(path), '请选择项目内的可见路径。')
  const target = resolve(p.directory, path)
  try {
    check((await realpath(target)) === target, '无法打开链接或已移动的目录。')
    const meta = await lstat(target)
    if (view === 'file') {
      check(meta.isFile(), '请选择普通文件。')
      return await attachment(s, { org, job: j?.id, href: encodeURIComponent(target) })
    }
    check(meta.isDirectory(), '请选择目录。')
    check(Number.isSafeInteger(offset) && offset >= 0, '分页位置无效。')
    const rows = (await readdir(target, { withFileTypes: true }))
      .filter((x) => visible(x.name) && (x.isFile() || x.isDirectory()))
      .map((x) => ({ name: x.name, folder: x.isDirectory() }))
      .sort((a, b) => b.folder - a.folder || names.compare(a.name, b.name))
    return { rows: rows.slice(offset, offset + 100), total: rows.length }
  } catch (e) {
    if (e.code) throw Error('路径已变化或无法读取，请刷新目录。')
    throw e
  }
}

const maxOutput = 16000
const clean = (text) =>
  redact(
    stripVTControlCharacters(text)
      .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[已略去]')
      .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1[已略去]@')
      .replace(/(\b(?:authorization|cookie|set-cookie|x-api-key)\s*:\s*)[^\r\n]*/gi, '$1[已略去]'),
  )

// One bounded buffer per scheduled task. Never add console data to the state snapshot or model context.
export function taskActivity(job) {
  const commands = new Map(),
    changes = new Map()
  let revision = 0,
    limited = false
  function put(map, key, row, limit) {
    map.set(key, row)
    if (map.size > limit) {
      const oldest = [...map].reduce((a, b) => (a[1].at <= b[1].at ? a : b))
      map.delete(oldest[0])
      limited = true
    }
    revision++
  }
  function record(role, method, p, at = Date.now()) {
    const { item, threadId, turnId } = p
    if (
      method === 'item/completed' &&
      item?.type === 'fileChange' &&
      item.status === 'completed' &&
      job.directory
    ) {
      for (const file of item.changes || []) {
        const dest = file.kind?.move_path || file.kind?.movePath || file.path
        if (typeof dest !== 'string') continue
        const rel = relative(job.directory, resolve(job.directory, dest))
        const path = rel.split(sep).join('/')
        if (isAbsolute(rel) || !pathParts(path) || changes.get(path)?.at > at) continue
        put(changes, path, { path, role, at, kind: file.kind?.type || 'update' }, 100)
      }
      return
    }
    const key = JSON.stringify([p.agent || 'codex', threadId, turnId, item?.id || p.itemId])
    const prev = commands.get(key)
    if (method === 'item/commandExecution/outputDelta') {
      if (!prev || typeof p.delta !== 'string' || prev.truncated) return
      prev.output += p.delta
      prev.truncated = prev.output.length > maxOutput
      prev.output = prev.output.slice(0, maxOutput)
      revision++
    } else if (item?.type === 'commandExecution') {
      const output = item.aggregatedOutput || prev?.output || ''
      put(
        commands,
        key,
        {
          id: key,
          role,
          at: item.startedAtMs || prev?.at || at,
          command: (item.command || prev?.command || '').slice(0, 4096),
          cwd: (item.cwd || prev?.cwd || '').slice(0, 4096),
          status: item.status,
          exitCode: item.exitCode,
          duration: item.durationMs,
          output: output.slice(0, maxOutput),
          truncated: output.length > maxOutput || (!item.aggregatedOutput && !!prev?.truncated),
        },
        50,
      )
    }
  }
  function read(since) {
    if (since === revision) return { unchanged: true }
    const recent = (a, b) => b.at - a.at
    return {
      revision,
      limited,
      changes: [...changes.values()].sort(recent),
      commands: [...commands.values()]
        .reverse()
        .sort(recent)
        .map((x) => ({
          ...x,
          command: clean(x.command),
          cwd: clean(x.cwd),
          output: clean(x.output),
        })),
    }
  }
  return { record, read }
}

async function archived(job, signal, open) {
  const log = taskActivity(job)
  if (job.study) return log.read()
  const all = (job.sessions || []).filter((x) => x.threadId)
  const sessions = all.filter((x) => supports(x, 'archivedTools'))
  const liveOnly = [...new Set(all.filter((x) => !supports(x, 'archivedTools')).map((x) => x.role))]
  if (!sessions.length) return { ...log.read(), liveOnly }
  const missing = []
  let more = false
  for (const [agent, group] of Map.groupBy(sessions, agentOf)) {
    await runtime({ agent }).read(
      async (reader) => {
        for (const session of group) {
          signal?.throwIfAborted()
          try {
            const page = await reader.owned(session)
            more ||= !!page.nextCursor
            for (const turn of page.data.reverse()) {
              for (const item of turn.items || []) {
                if (item.type !== 'commandExecution' && item.type !== 'fileChange') continue
                log.record(
                  session.role,
                  'item/completed',
                  { item, agent, threadId: session.threadId, turnId: turn.id },
                  item.completedAtMs || turn.completedAt * 1000 || turn.startedAt * 1000 || 0,
                )
              }
            }
          } catch {
            missing.push(session.role)
          }
        }
      },
      signal,
      open,
    )
  }
  const result = log.read()
  return { ...result, limited: result.limited || more, missing, liveOnly }
}

export async function workspace(s, args, queue, signal, open) {
  item(s.orgs, args.org)
  const j = args.job === undefined ? null : item(s.jobs, args.job)
  check(!j || j.org === args.org, '任务不属于当前组织。')
  if (args.view === 'folder' || args.view === 'file') return files(s, j, args)
  check(args.view === 'activity' && j, '请选择任务。')
  const log = queue.activity(j.id)
  if (log) return { ...log.read(args.since), live: true }
  return archived(j, signal, open)
}
