import { conversationGroups } from '../plugins/codex-council/lib/lineage.mjs'
import { displayTitle, needsTitle, titleSource } from '../plugins/codex-council/lib/titles.mjs'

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
        return { id: j.id, ...heading(j), job: j, messages, at }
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
