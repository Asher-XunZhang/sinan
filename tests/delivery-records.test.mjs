import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deliveryRefs, readDelivery, signOffInput } from '../plugins/codex-council/lib/delivery-records.mjs'
const work = {
  phase: 'work',
  actor: 'a',
  role: 'worker',
  instanceId: 'W',
  branch: '1.1',
  attempt: 3,
  status: 'done',
  at: 11,
  summary: 'work',
}
const review = {
  phase: 'review',
  actor: 'b',
  role: 'reviewer',
  subject: 'a',
  branch: '1.1',
  attempt: 3,
  reviewOf: 'W',
  status: 'done',
  at: 12,
  summary: 'review',
}
test('handoff follows the final producer and all its reviewers, not adjacent work or a previous instance', () => {
  const job = {
    id: 'task',
    steps: [
      { ...work, attempt: 2 },
      { ...review, attempt: 2 },
      work,
      { ...review, reviewOf: 'X' },
      { ...review, branch: '1.2' },
      { ...review, attempt: 2 },
      { ...review, advisory: true },
      { ...review, subject: 'someone else' },
      { ...review, actor: 'a' },
      { ...review, actor: 'c' },
      review,
    ],
  }
  const refs = deliveryRefs(job, work.branch, work.actor)
  assert.deepEqual(
    refs.map((x) => x.slot),
    [2, 9, 10],
  )
  assert.deepEqual(deliveryRefs(job, work.branch, 'someone else'), [])
  const result = { receiptRefs: refs, branch: '1.1', status: 'done', summary: 'outdated' }
  const [inbox] = signOffInput(job, [result])
  assert.equal(inbox.delivery.summary, 'work')
  assert.deepEqual(
    inbox.reviews.map((x) => x.actor),
    ['c', 'b'],
  )
  assert.equal(readDelivery({ ...job, id: 'other' }, refs[2]), undefined)
  assert.equal(readDelivery(job, { ...refs[2], slot: 9 }), undefined)
  assert.throws(() => signOffInput(job, [{ ...result, branch: '1.4' }]))
  job.steps[10] = { ...review, summary: 'changed' }
  assert.throws(() => signOffInput(job, [result]))
})
test('resumed delivery references identify the saved step separately from the live step', () => {
  const job = { id: 'linked', restart: { steps: [work] }, steps: [review] }
  const refs = deliveryRefs(job, '1.1', 'a')
  assert.equal(refs[0].slot, refs[1].slot)
  assert.equal(refs[0].restart, true)
  assert.equal(readDelivery(job, refs[0]).summary, 'work')
  assert.equal(readDelivery(job, refs[1]).summary, 'review')
})

test('restart planning keeps the public evidence after the feed preview', async () => {
  const { restartPlan } = await import('../plugins/codex-council/lib/resumption.mjs')
  const old = {
    id: 'previous',
    owner: work.actor,
    steps: [
      { ...work, summary: 'A'.repeat(6000), receiptTail: 'implementation receipt' },
      { ...review, summary: 'B'.repeat(6000), receiptTail: 'verification receipt' },
    ],
  }
  const restart = restartPlan(old, { roles: [{ id: work.actor }] })
  const job = { id: 'new', restart, steps: [] }
  const refs = deliveryRefs(job, work.branch, work.actor)
  const [packet] = signOffInput(job, [{ branch: work.branch, receiptRefs: refs }])
  assert.ok(packet.delivery.summary.endsWith('implementation receipt'))
  assert.ok(packet.reviews[0].summary.endsWith('verification receipt'))
})
