import assert from 'node:assert/strict'
import test from 'node:test'
import { deliveryIssue } from '../plugins/codex-council/lib/harness.mjs'
import { recordCollaboration } from '../plugins/codex-council/lib/collaboration.mjs'
import { reviewDepth } from '../plugins/codex-council/lib/acceptance.mjs'
import { taskUsage } from '../plugins/codex-council/lib/task-usage.mjs'
import { stageUsage } from '../plugins/codex-council/lib/efficiency.mjs'
import { handoffContext } from '../plugins/codex-council/lib/schedule-evidence.mjs'

const work = {
  actor: 'a',
  branch: '1.1',
  attempt: 1,
  phase: 'work',
  status: 'done',
  summary: 'w',
  instanceId: 'w',
  tokens: 32,
}
const review = {
  ...work,
  phase: 'review',
  actor: 'b',
  subject: 'a',
  instanceId: 'r',
  reviewOf: 'w',
  checks: { method: 'sample', verified: 'checked' },
  tokens: 41,
}
const job = {
  kind: 'work',
  org: 'o',
  project: 'p',
  goal: '统计订单金额',
  directory: process.cwd(),
  contextKey: 'key',
  review: 'b',
  id: 'j',
  status: 'done',
  snapshot: [{ id: 'b' }, { id: 'a', title: '执行者', parent: 'b' }],
}

test('settled charge wins, interrupted usage remains visible and cannot train cost comparisons', () => {
  const j = {
    ...job,
    steps: [{ ...review, threadId: 't', turnId: 'b' }],
    pendingUsage: [
      { threadId: 't', turnId: 'a', phase: 'review', tokens: 11 },
      { threadId: 't', turnId: 'b', phase: 'review', tokens: 28 },
    ],
  }
  assert.equal(taskUsage(j).total, 52)
  assert.deepEqual(stageUsage(j), { total: 52, complete: false, stages: { review: 52 } })
  recordCollaboration(j)
  assert.equal(j.cooperation.tokens, undefined)
  j.steps.push({ ...review, threadId: 't', turnId: 'a', tokens: 13 })
  assert.deepEqual(stageUsage(j), { total: 54, complete: true, stages: { review: 54 } })
  assert.equal(taskUsage(j).total, 54)
})

test('unrelated goals cannot reset or trigger the prior comparable review decision', () => {
  const prior = { ...job, id: 'prior', routingFeedback: { kind: 'miss' }, cooperation: {}, ended: 2 }
  const other = { ...job, id: 'other', goal: '检查文档错字', cooperation: {}, ended: 3 }
  assert.equal(reviewDepth(job, '', [other, prior], false).full, true)
  assert.equal(reviewDepth(other, '', [prior], false).full, false)
  assert.equal(reviewDepth(job, '', [{ ...prior, project: 'foreign' }], false).full, false)
  assert.equal(reviewDepth(job, '', [other], true).full, true)
})
test('checkpointed public assignments reach only the intended siblings', () => {
  const dispatch = {
    phase: 'dispatch',
    status: 'done',
    branch: '1',
    assignments: [{ task: 'read' }, { task: 'write order.csv' }],
  }
  const j = {
    steps: [],
    assignment: { team: true },
    restart: { steps: [dispatch, { ...work, summary: 'private' }] },
  }
  assert.match(handoffContext(j, '1.1'), /order\.csv/)
  assert.doesNotMatch(handoffContext(j, '1.1'), /private/)
  j.steps.push({ ...dispatch, assignments: [{ task: 'read' }, { task: 'write invoice.csv' }] })
  assert.doesNotMatch(handoffContext(j, '1.1'), /order\.csv/)
})
test('a resumed review can certify only the original producer and does not pay twice', () => {
  const j = {
    ...job,
    restart: { steps: [work] },
    steps: [review, { phase: 'report', status: 'done', actor: 'b', summary: 'approved', tokens: 10 }],
  }
  assert.equal(deliveryIssue(j), undefined)
  recordCollaboration(j)
  assert.equal(j.cooperation.verified, true)
  assert.equal(j.cooperation.tokens, 51)
  j.steps[0] = { ...review, reviewOf: 'another' }
  recordCollaboration(j)
  assert.equal(j.cooperation.verified, false)
  assert.ok(deliveryIssue(j))
})

test('superseded literal and stale review cannot become simultaneous report obligations', async () => {
  const { currentLiterals, verifiedLiteral } =
    await import('../plugins/codex-council/lib/delivery-records.mjs')
  const latest = { ...work, attempt: 2, summary: 'amount ', receiptTail: '12', instanceId: 'new' }
  const j = {
    restart: {
      steps: [
        { ...work, summary: 'amount 10' },
        { ...review, carry: 'amount 10' },
      ],
    },
    steps: [latest],
  }
  const check = { ...review, attempt: 2, reviewOf: 'new', carry: 'amount 12' }
  assert.deepEqual(currentLiterals(j), [])
  assert.equal(verifiedLiteral(j, check, check.carry), 'amount 12')
  assert.equal(verifiedLiteral(j, check, 'amount 10'), undefined)
  j.steps.push(check, { ...review, carry: 'amount 10' })
  assert.deepEqual(currentLiterals(j), ['amount 12'])
  j.steps.push({ ...check, status: 'blocked' })
  assert.deepEqual(currentLiterals(j), [])
})

test('project recovery follows the queued dependency within its conversation and workspace only', async () => {
  const { projectRecovery } = await import('../ui/history.mjs')
  const upstream = { ...job, id: 'blocked', status: 'blocked', conversationRoot: 'root' }
  const downstream = { ...upstream, id: 'waiting', status: 'queued', dependency: { id: upstream.id } }
  const parent = (p) => projectRecovery([downstream, p], { id: job.project, org: job.org })
  assert.equal(parent(upstream), upstream)
  for (const invalid of [
    { org: 'other' },
    { directory: 'other' },
    { project: 'other' },
    { conversationRoot: 'other' },
    { status: 'done' },
  ])
    assert.equal(parent({ ...upstream, ...invalid }), downstream)
})
