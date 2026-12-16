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
  check(['done', 'blocked', 'failed', 'canceled'].includes(job.status), '请等待任务结束或先终止任务。')
  check((job.dialogue?.at(-1)?.id || '') === a.last, '任务对话有变化，请重新核对。')
  if (job.dialogue?.length) removeConversation(job, { ...a, job: job.id })
  s.jobs.splice(s.jobs.indexOf(job), 1)
  for (const scope of [o, ...s.jobs.filter((x) => x.org === o.id)])
    for (const m of scope.dialogue || []) if (m.next === job.id) delete m.next
}
