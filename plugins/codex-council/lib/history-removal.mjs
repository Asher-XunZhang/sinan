import { conversationGroups, groupReceipt, preparationFor } from './lineage.mjs'
import { check, pending } from './domain.mjs'

export function removeConversation(scope, a) {
  const belongs = (m) => a.job || (m.conversation || 'legacy') === a.conversation
  const messages = scope.dialogue?.filter(belongs)
  check(a.confirm === true, '请确认删除。')
  check(messages?.length && messages.at(-1).id === a.last, '对话有变化，请重新核对。')
  check(
    !pending(scope) &&
      !messages.some((m) => ['thinking', 'sending', 'waiting', 'confirming'].includes(m.status)),
    '仍有任务或消息正在处理。',
  )
  scope.dialogue = scope.dialogue.filter((m) => !belongs(m))
}

export function removeJob(s, o, job, a) {
  check(a.confirm === true, '请确认删除任务。')
  check(
    !s.projects.some(
      (p) =>
        p.release?.job === job.id &&
        ['queued', 'sending', 'waiting', 'unknown', 'paused'].includes(p.release.state),
    ),
    '请先核对当前发布。',
  )
  check(
    !s.jobs.some(
      (j) =>
        ['reserved', 'active'].includes(j.repair?.state) && (j.id === job.id || j.repair.child === job.id),
    ),
    '请等独立修复结束后再删除。',
  )
  check(!preparationFor(s.jobs, job)?.waiting, '组织调整尚未结束，暂不能删除原任务。')
  check(['done', 'blocked', 'failed', 'canceled'].includes(job.status), '请等待任务结束或先终止任务。')
  check((job.dialogue?.at(-1)?.id || '') === a.last, '任务对话有变化，请重新核对。')
  if (job.dialogue?.length) removeConversation(job, { ...a, job: job.id })
  s.jobs.splice(s.jobs.indexOf(job), 1)
  for (const scope of [o, ...s.jobs.filter((x) => x.org === o.id)])
    for (const m of scope.dialogue || []) if (m.next === job.id) delete m.next
}

export function removeThread(s, o, a) {
  const group = conversationGroups(o, s.jobs).find((g) => g.id === a.id)
  check(
    group && a.confirm === true && JSON.stringify(a.receipt) === JSON.stringify(groupReceipt(group)),
    '会话已变化，请重新确认删除范围。',
  )
  const ids = new Set(group.executions.map((j) => j.id))
  check(
    !s.jobs.some((t) => pending(t) && (ids.has(t.id) || ids.has(t.dependency?.id) || ids.has(t.resumeOf))),
    '请先结束会话中的任务。',
  )
  if (group.chat.length)
    removeConversation(o, { conversation: a.id, confirm: true, last: group.chat.at(-1).id })
  for (const j of group.executions)
    removeJob(s, o, j, { confirm: true, last: j.dialogue?.at(-1)?.id || '' })
}
