import test from 'node:test'
import assert from 'node:assert/strict'
import { deliveryPairs, outcomes } from '../plugins/codex-council/lib/prompt-outcomes.mjs'

test('compare within project and model context without reusing a baseline or hiding blocked costs', () => {
  const old = {
    id: 'old',
    org: 'a',
    project: 'p',
    contextKey: 'cx',
    goal: '核查业务入口的实际输出',
    kind: 'work',
    status: 'done',
    cooperation: { verified: true, tokens: 75 },
    steps: [
      { phase: 'work', tokens: 50 },
      { phase: 'review', tokens: 25 },
    ],
    ended: 1,
  }
  const update = { ...old, id: 'new', promptVersion: 1, ended: 3 }
  const jobs = [
    old,
    update,
    { ...update, id: 'other', ended: 4 },
    { ...old, id: 'wrong', contextKey: 'wrong' },
    { ...old, id: 'cross', project: 'q' },
  ]
  const pairs = deliveryPairs(jobs, { id: 1, from: 0, at: 2 })
  assert.deepEqual(
    pairs.map(([a, b]) => [a.id, b.id]),
    [['old', 'other']],
  )
  const blocked = { ...update, status: 'blocked', cooperation: { tokens: 75 } }
  assert.equal(outcomes([old, blocked]).unit, 150)
  assert.equal(outcomes([old, { ...blocked, steps: [] }]).unit, null)
  assert.equal(outcomes([{ ...old, routingFeedback: { kind: 'miss' } }]).qualified, 0)
  assert.equal(outcomes([{ ...old, cooperation: { ...old.cooperation, rework: true } }]).first, 0)
  assert.equal(outcomes([{ ...old, cooperation: { ...old.cooperation, missed: 1 } }]).assessed, 0)
})
