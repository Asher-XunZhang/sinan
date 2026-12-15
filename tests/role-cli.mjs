import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
// A deterministic Codex app-server for the UI fixture. The first work turn
// stays open until the original thread and turn receive a matching steer.
if (!process.argv.includes('app-server')) process.exit(1)
const emit = (value) => console.log(JSON.stringify(value))
const current = new Map()
let steered = false
function finish(threadId, result) {
  const turn = current.get(threadId)
  emit({
    method: 'turn/completed',
    params: {
      threadId,
      turn: {
        id: turn,
        status: 'completed',
        items: [{ type: 'agentMessage', phase: 'final_answer', text: JSON.stringify(result) }],
      },
    },
  })
  current.delete(threadId)
}
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params: p } = JSON.parse(line)
  if (id === undefined) continue
  const ok = (result) => emit({ id, result })
  if (method === 'thread/start') ok({ thread: { id: randomUUID() } })
  else if (method === 'thread/turns/list')
    ok({ data: [{ items: [{ type: 'userMessage', content: [{ type: 'text', text: '核对交付标准' }] }] }] })
  else if (method === 'turn/start') {
    const turnId = randomUUID()
    current.set(p.threadId, turnId)
    ok({ turn: { id: turnId } })
    if (p.outputSchema.properties.answer)
      finish(p.threadId, { answer: p.sandboxPolicy.type === 'readOnly' ? '正在核对清单' : '权限异常' })
    else if (steered) finish(p.threadId, { status: 'done', summary: '核验完成', entries: [] })
    else
      emit({
        method: 'item/completed',
        params: {
          turnId,
          threadId: p.threadId,
          item: { phase: 'commentary', type: 'agentMessage', text: '正在准备交付' },
        },
      })
  } else if (method === 'turn/steer') {
    if (
      !p.expectedTurnId ||
      current.get(p.threadId) !== p.expectedTurnId ||
      !p.input[0].text.includes('先检查文档')
    )
      emit({ id, error: { message: 'wrong turn or instruction' } })
    else {
      ok({ turnId: p.expectedTurnId })
      steered = true
      finish(p.threadId, { status: 'done', summary: '已按要求先检查文档' })
    }
  } else ok({})
}
