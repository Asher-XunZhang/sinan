import test from 'node:test'
import assert from 'node:assert/strict'
import { streamsFor } from '../plugins/codex-council/lib/replies.mjs'
import { operationLog } from '../plugins/codex-council/lib/progress.mjs'
import { indexUpdates, elapsed } from '../ui/process.mjs'

test('public progress streams are scoped per turn, separate from answers and cleared on stop', () => {
  const server = streamsFor({}),
    visible = [],
    foreign = []
  const stop = server.listen('org', (x) => visible.push(x))
  const other = server.listen('outside', (x) => foreign.push(x))
  const task = server.start({ org: 'org', job: 'task', actor: 'dev', phase: 'review' })
  task.delta('ignored', 'private', 'unknown')
  task.delta('核对', 'progress', 'commentary', 'run')
  assert.equal(visible.length, 1)
  assert.equal(visible[0].text, '核对')
  assert.equal(visible[0].turnId, 'run')
  const id = visible[0].id
  task.delta('数据', 'progress', 'commentary', 'run')
  task.delta('', 'progress', 'progressEnd')
  assert.deepEqual(
    visible.slice(-2).map((x) => [x.id, x.text, x.done]),
    [
      [id, '核对数据', undefined],
      [id, undefined, true],
    ],
  )
  task.delta('{"answer":"已核对","internal":"never"}', 'answer')
  assert.equal(visible.at(-1).text, '已核对')
  const refresh = []
  server.listen('org', (x) => refresh.push(x))()
  assert.equal(refresh.length, 1)
  assert.ok(!refresh[0].progress)
  task.end()
  task.delta('late', 'more', 'commentary', 'run')
  server.listen('org', (x) => refresh.push(x))()
  assert.equal(refresh.length, 1)
  assert.deepEqual(foreign, [])
  assert.doesNotMatch(JSON.stringify(visible), /never|late|ignored/)
  stop()
  other()
})
test('public activity does not copy payloads or count duplicate item completions', () => {
  const snapshots = []
  const log = operationLog((x) => snapshots.push(x))
  const item = {
    id: 'id',
    type: 'commandExecution',
    command: 'private',
    status: 'completed',
    aggregatedOutput: 'secret',
  }
  log.record(item, 'item/completed', 1000)
  log.record({ ...item, id: '2' }, 'item/completed', 1500)
  log.record({ ...item, id: '2' }, 'item/completed', 1800)
  log.record({ ...item, id: '3', exitCode: 1 }, 'item/completed', 4100)
  log.record({ type: 'reasoning', id: '4', text: 'private' })
  assert.equal(snapshots.length, 3)
  assert.equal(snapshots[0].rows[0].count, 1)
  assert.deepEqual(
    log.snapshot().rows.map((x) => [x.kind, x.status, x.count]),
    [
      ['command', 'done', 1],
      ['command', 'done', 1],
      ['command', 'error', 1],
    ],
  )
  assert.doesNotMatch(JSON.stringify(log.snapshot()), /secret|private/)
})
test('legacy progress fits only a unique time window and never crosses roles or retries', () => {
  const step = { actor: 'a', phase: 'review', duration: 100, at: 200, turnId: 't1' }
  const live = { actor: 'a', phase: 'review', since: 199, turnId: 't2' }
  const note = { actor: 'a', phase: 'review', at: 150 }
  const updates = [
    note,
    { ...note, turnId: 't2' },
    { ...note, at: 199 },
    { ...note, actor: 'b' },
    { ...note, turnId: 't0' },
  ]
  const result = indexUpdates({ steps: [step], live: [live], updates })
  assert.deepEqual(result.groups.get(step), [note])
  assert.deepEqual(result.groups.get(live), [updates[1]])
  assert.deepEqual(result.remaining, updates.slice(2))
  assert.equal(elapsed(931000), '15 分钟 31 秒')
})

test('interrupted turns keep public tool events exactly once without retaining private arguments', async () => {
  const { preserveTurn } = await import('../plugins/codex-council/lib/progress.mjs')
  const log = operationLog(() => {})
  const item = { id: 'i', type: 'dynamicToolCall', tool: 'sinan_search_history', arguments: 'sensitive' }
  log.record(item, 'item/started', 100)
  const job = { steps: [] },
    live = {
      actor: 'a',
      phase: 'propose',
      since: 50,
      turnId: 't',
      threadId: 'th',
      operations: log.snapshot(),
      pid: 1,
    }
  preserveTurn(job, live, 101)
  preserveTurn(job, live, 102)
  log.record({ ...item, success: false }, 'item/completed', 103)
  assert.equal(job.publicTurns.length, 1)
  assert.equal(job.publicTurns[0].operations.rows[0].status, 'running')
  assert.equal(log.snapshot().rows[0].status, 'error')
  assert.doesNotMatch(JSON.stringify(job), /sensitive|pid/)
})
