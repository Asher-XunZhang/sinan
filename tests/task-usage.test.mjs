import test from 'node:test'
import assert from 'node:assert/strict'
import { taskUsage, meterFor, clearSettled } from '../plugins/codex-council/lib/task-usage.mjs'
import { usageDelta } from '../plugins/codex-council/lib/codex-sessions.mjs'

test('in-flight updates, replay, parallel instances and final receipts do not inflate the task total', () => {
  let s = { jobs: [{ id: 'a', org: 'o', status: 'running', steps: [] }] }
  const store = { read: () => s, update: (fn) => fn(s) }
  const add = (i) =>
    meterFor(store, s.jobs[0], { id: 'r', title: '工程师' }, 'work', { instanceNumber: i, attempt: i })
  const first = add(1),
    other = add(2)
  const totals = (n) => ({ totalTokens: n, inputTokens: n - 2, cachedInputTokens: n - 4, outputTokens: 2 })
  const row = { threadId: 'A', turnId: '1', ...usageDelta(undefined, totals(18)) }
  first(row)
  first(row)
  first({ ...row, tokens: 12 })
  other({ threadId: 'B', turnId: '1', tokens: 11 })
  s = JSON.parse(JSON.stringify(s))
  const j = s.jobs[0]
  assert.equal(taskUsage(j).total, 29)
  first({ ...row, ...usageDelta(undefined, totals(28)) })
  const data = taskUsage(j)
  assert.equal(data.people.get('工程师 #01'), 28)
  assert.equal(data.people.get('工程师 #02'), 11)
  assert.equal(data.repair, 11)
  assert.deepEqual([data.input, data.output, data.cached, data.undivided], [26, 2, 24, 11])
  j.steps.push({ ...j.pendingUsage[0] }, { ...j.pendingUsage[0], advisory: true })
  assert.equal(taskUsage(j).total, 39)
  clearSettled(j)
  assert.equal(j.pendingUsage.length, 1)
  first({ ...row, turnId: '2', ...usageDelta(totals(28), totals(45)) })
  assert.equal(taskUsage(j).total, 56)
  j.status = 'interrupted'
  first({ ...row, turnId: '2', tokens: 200 })
  assert.ok(taskUsage(j).partial)
  assert.equal(taskUsage(j).total, 56)
})
test('preflight and resume stay scoped, new requests, automatic review and copied restart steps stay separate', () => {
  const base = {
    kind: 'work',
    org: 'o',
    project: 'p',
    directory: '/p',
    conversationRoot: 'c',
    status: 'done',
  }
  const a = {
    ...base,
    id: 'a',
    status: 'blocked',
    steps: [{ tokens: 2 }],
    prerequisite: { actor: 'ceo', decisionRun: 'b' },
  }
  const b = {
    kind: 'audit',
    org: 'o',
    id: 'b',
    origin: 'a',
    prepares: 'a',
    administrator: 'ceo',
    status: 'running',
    steps: [{ tokens: 3 }],
  }
  const c = { ...base, id: 'c', preparedBy: 'b', followUp: 'a', decisionId: 'v', steps: [{ tokens: 5 }] }
  const d = { ...base, id: 'd', followUp: 'c', steps: [{ tokens: 7 }], restart: { steps: c.steps } }
  const jobs = [a, b, c, d, { ...b, id: 'auto', reviewOf: ['c'], automatic: true }]
  assert.equal(taskUsage(a, jobs).total, 5)
  a.prerequisite.next = 'c'
  b.appliedDecision = 'v'
  b.status = 'done'
  assert.equal(taskUsage(c, jobs).total, 10)
  assert.equal(taskUsage(d, jobs).total, 7)
  d.resumeOf = 'c'
  assert.equal(taskUsage(d, jobs).total, 17)
  b.appliedDecision = 'other'
  assert.equal(taskUsage(d, jobs).total, 12)
  assert.equal(taskUsage(d, jobs).partial, true)
  for (const field of ['directory', 'org', 'project', 'conversationRoot'])
    assert.equal(taskUsage({ ...d, [field]: 'other' }, jobs).total, 7)
})
