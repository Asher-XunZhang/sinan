import { conversationGroups, preparationFor, rootId } from '../plugins/codex-council/lib/lineage.mjs'
import { displayTitle, needsTitle, titleSource } from '../plugins/codex-council/lib/titles.mjs'

// The newest row may only be waiting for the recoverable job. Never
// redirect across a conversation, project, or working directory.
export function projectRecovery(jobs, p) {
  const current = jobs.find((x) => x.org === p.org && x.project === p.id && x.kind === 'work')
  const seen = new Set()
  let j = current
  while (j?.status === 'queued' && j.dependency?.id && !j.recheckUpstream && !seen.has(j.id)) {
    seen.add(j.id)
    const parent = jobs.find(
      (x) =>
        x.id === j.dependency.id &&
        x.org === j.org &&
        x.project === j.project &&
        x.directory === j.directory &&
        x.kind === 'work',
    )
    if (!parent || rootId(jobs, parent) !== rootId(jobs, current)) break
    if (['blocked', 'failed'].includes(parent.status)) return parent
    j = parent
  }
  return current
}

function heading(record) {
  const source = titleSource(record)
  return { title: displayTitle(record, source), needsTitle: needsTitle(record, source) }
}

// One activity order for the compact picker and paged history. Reading is not activity.
function time(x) {
  return Math.max(x.at || 0, x.started || 0, x.ended || 0, x.created || 0, x.updated || 0)
}
export function threads(messages = []) {
  const groups = new Map()
  for (const m of messages) {
    const id = m.conversation || 'legacy'
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(m)
  }
  return Array.from(groups, ([id, messages]) => ({
    id,
    messages,
    ...(id === 'legacy' ? { title: '早期独立对话' } : heading(messages[0])),
    at: messages.reduce((max, m) => Math.max(max, time(m)), 0),
  }))
}

export function timeline(o, jobs) {
  return conversationGroups(o, jobs)
    .map((group) => {
      const { chat, executions } = group
      const items = executions.map((j) => {
        const messages = j.dialogue || []
        let at = Math.max(time(j), j.routingFeedback?.at || 0)
        for (const group of [messages, j.steps, j.live, j.updates, j.meetings, j.sessions])
          for (const x of group || []) at = Math.max(at, time(x))
        const preparation = preparationFor(jobs, j)
        if (preparation) at = Math.max(at, time(preparation.audit))
        return { id: j.id, ...heading(j), job: j, messages, at, preparation }
      })
      if (chat.length) items.unshift(threads(chat)[0])
      const current =
        executions.find((j) => ['running', 'stopping', 'interrupted'].includes(j.status)) ||
        executions.findLast((j) => j.status === 'queued' && !j.dependency) ||
        executions.findLast((j) => !j.dependency || j.status !== 'queued') ||
        executions.at(-1)
      const topic = items.find((row) => row.id === group.id) || items[0]
      return {
        ...topic,
        ...group,
        automatic:
          !chat.length &&
          !!executions.length &&
          executions.every(
            (j) =>
              !j.originMessage &&
              (j.automatic ||
                j.source === '周期' ||
                j.source?.startsWith('自动复盘 · ') ||
                (j.kind === 'audit' && j.administrator && j.origin)),
          ),
        job: current,
        preparation: items.find((part) => part.job === current)?.preparation,
        items,
        messages: items.flatMap((x) => x.messages),
        at: Math.max(...items.map((x) => x.at)),
      }
    })
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
}

export function findRecord(row, query) {
  const needle = query.trim().toLowerCase()
  if (!needle) return {}
  if (row.items) {
    for (const part of row.items.toReversed()) {
      const hit = findRecord(part, needle)
      if (hit) return { ...hit, scope: part.id }
    }
    if (row.title.toLowerCase().includes(needle)) return {}
    return
  }
  const job = row.job
  const contains = (x) => typeof x === 'string' && x.toLowerCase().includes(needle)
  if ([job?.goal, job?.projectName, row.id].some(contains)) return {}
  for (const list of [row.messages, job?.steps, job?.updates]) {
    for (let i = (list?.length || 0) - 1; i >= 0; i--) {
      const x = list[i]
      const text = [
        x.text,
        x.reply,
        x.summary,
        x.task,
        x.role,
        x.order,
        x.error,
        ...(x.files || []).map((f) => f.name),
        ...(x.annotations || []).flatMap((n) => [n.annotation, n.text]),
      ].find(contains)
      if (!text) continue
      const start = Math.max(0, text.toLowerCase().indexOf(needle) - 16)
      return {
        actor: x.kind === 'team' ? '@team' : x.actor,
        role: x.role,
        clip: (start ? '…' : '') + text.slice(start, start + 96),
        entry: x,
      }
    }
  }
  if (contains(row.title)) return {}
  if (contains(job?.message)) return { clip: job.message }
  if (contains(job?.assignment?.toTitle)) return { actor: job.assignment.to, clip: job.assignment.toTitle }
  if (contains(job?.assignment?.fromTitle))
    return { actor: job.assignment.from, clip: job.assignment.fromTitle }
}

// Preserve the original conversation and its full deletion receipt. A project's
// view can point at a particular execution without splitting that conversation.
export function projectBuckets(rows, projects = [], requests = []) {
  const names = new Map(projects.map((p) => [p.id, p.name]))
  const pending = new Set(requests.map((r) => r.job || r.conversation).filter(Boolean))
  const groups = new Map()
  for (const row of rows) {
    const preparations = new Map(row.items?.filter((x) => x.preparation).map((x) => [x.job, x.preparation]))
    const ids = new Set(row.executions.map((j) => j.project || j.study?.project).filter(Boolean))
    if (!ids.size) for (const m of row.chat) if (m.project) ids.add(m.project)
    if (!ids.size) ids.add(row.job ? '@organization' : '@chat')
    for (const id of ids) {
      const jobs = row.executions.filter((j) => (j.project || j.study?.project || '@organization') === id)
      const approval = jobs.find(
        (j) => pending.has(j.id) || j.dialogue?.some((m) => m.status === 'confirming'),
      )
      const status = (j) => preparations.get(j)?.status || j?.status
      const running = jobs.find((j) => ['running', 'stopping'].includes(status(j)))
      const waiting = jobs.find((j) => status(j) === 'queued')
      const target = approval || running || waiting || jobs.at(-1)
      const needsAnswer = approval || pending.has(row.id) || row.chat.some((m) => m.status === 'confirming')
      const state = needsAnswer
        ? 'decision'
        : running
          ? 'active'
          : waiting
            ? 'waiting'
            : ['blocked', 'failed', 'interrupted'].includes(status(target))
              ? 'blocked'
              : 'idle'
      if (!groups.has(id))
        groups.set(id, {
          id,
          name:
            names.get(id) ||
            target?.projectName ||
            (id === '@chat' ? '独立对话' : id === '@organization' ? '组织讨论' : '已移除项目'),
          entries: [],
          active: 0,
          waiting: 0,
          decision: 0,
          blocked: 0,
          idle: 0,
        })
      const group = groups.get(id)
      group.entries.push({ row, state, target, preparation: preparations.get(target) })
      group[state]++
    }
  }
  const order = { decision: 0, active: 1, waiting: 2, blocked: 3, idle: 4 }
  for (const g of groups.values()) g.entries.sort((a, b) => order[a.state] - order[b.state])
  return [...groups.values()]
}
