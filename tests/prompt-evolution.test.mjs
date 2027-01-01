import test from 'node:test'
import assert from 'node:assert/strict'
import { seed } from '../plugins/codex-council/lib/domain.mjs'
import { recall } from '../plugins/codex-council/lib/practice.mjs'
import {
  delegationOptions,
  commitDelegation,
  reconcileOffice,
} from '../plugins/codex-council/lib/prompt-lead.mjs'
import { assignEditor } from '../plugins/codex-council/lib/prompt-office.mjs'
import {
  fieldResult,
  assessVersion,
  policyFor,
  recordAttempt,
} from '../plugins/codex-council/lib/prompt-evolution.mjs'
const org = () => seed([{ name: 'model', levels: ['medium'] }]).orgs[0]

test('only a current chief can delegate and reclaim after delivery, with no extra decision call', () => {
  const o = org(),
    p = o.promptOffice,
    chief = o.roles.find((r) => !r.parent),
    recipient = o.roles.find((r) => r.parent)
  const spec = { prompt: '', outputSchema: { properties: {}, required: [] } }
  const j = { id: 'w', kind: 'work', status: 'done', revision: o.rev, promptMandate: 0, steps: [] }
  assert.equal(delegationOptions(o, j, recipient, 'report', spec), undefined)
  assert.equal(delegationOptions(o, j, chief, 'work', spec), undefined)
  assert.equal(delegationOptions(o, j, chief, 'report', spec), 0)
  assert.ok(spec.outputSchema.properties.promptEditor.enum.includes(recipient.id))
  const step = {
    actor: chief.id,
    status: 'done',
    phase: 'report',
    editorChoice: { id: recipient.id, generation: 0, reason: '复核岗位经常发现同类遗漏。' },
  }
  j.steps.push(step)
  for (const extra of [
    { status: 'blocked' },
    { revision: o.rev + 1 },
    { steps: [{ ...step, actor: recipient.id }] },
    { steps: [{ ...step, advisory: true }] },
    { promptMandate: 3 },
  ])
    assert.equal(commitDelegation(o, { ...j, ...extra }), undefined)
  assert.equal(p.editor, chief.id)
  assert.ok(commitDelegation(o, j))
  assert.equal(p.editor, recipient.id)
  assert.equal(p.delegation.job, 'w')
  assert.equal(commitDelegation(o, j), undefined)
  step.editorChoice = { id: chief.id, generation: ++j.promptMandate, reason: '职责改变，接回。' }
  assert.ok(commitDelegation(o, j))
  assert.equal(p.editor, chief.id)
  assignEditor(o, { editor: recipient.id, auto: true })
  assert.equal(
    delegationOptions(o, { ...j, promptMandate: p.generation }, chief, 'report', spec),
    undefined,
  )
  assignEditor(o, { editor: '' })
  reconcileOffice(o)
  assert.ok(!p.auto && !p.editor)
})
test('migration preserves opt-outs, defaults only missing offices, and handles a departing delegate', () => {
  const o = org()
  delete o.promptOffice
  o.count = 73
  reconcileOffice(o)
  const p = o.promptOffice
  assert.equal(p.lastCount, 73)
  const root = p.editor
  p.editor = 'former'
  p.run = { id: 1 }
  reconcileOffice(o)
  assert.equal(p.editor, root)
  assert.equal(p.run, undefined)
  p.delegable = false
  p.editor = 'former'
  reconcileOffice(o)
  assert.equal(p.editor, '')
  assert.equal(p.auto, false)
})

test('a relevant example survives while a counterexample and an unrelated task omit the method', () => {
  const o = org(),
    r = o.roles[4]
  const method = {
    id: 'm',
    project: 'p',
    phase: 'work',
    when: '账本含收款和退款，需要计算净额',
    avoid: '排除退款的单项统计',
    how: '分别累计正负数',
    verify: '逐行复算',
    candidate: true,
    good: 0,
    bad: 0,
    last: 1,
  }
  o.books = { [r.id]: { duty: r.duty, methods: [method], history: [] } }
  const count = (goal, task) => recall(o, r, { goal, project: 'p' }, 'work', task).methods.length
  assert.equal(count('计算收款和退款的净额'), 1)
  assert.equal(count('只统计正数发生额，排除退款'), 0)
  assert.equal(count('调整网页菜单配色'), 0)
  assert.equal(count('核对导入数据', '根据退款计算净额'), 1)
  assert.equal(count('核对导入数据', '排除退款的单项统计'), 0)
})

const version = { id: 1, from: 0, at: 100, calls: 2, tokens: 30, metered: 2 }
function work(id, newer = false) {
  const tokens = newer ? 40 : 100
  return {
    id,
    org: 'o',
    project: 'p',
    contextKey: 'model',
    kind: 'work',
    goal: '逐行核对报表中的收款金额',
    created: newer ? 110 : 1,
    ended: newer ? 152 : 80,
    promptVersion: newer ? 1 : 0,
    cooperation: { verified: true, tokens },
    status: 'done',
    steps: [{ phase: 'work', tokens }],
  }
}
test('cost includes failed searches, shared audits only once and unknown readings never earn savings', () => {
  const p = { active: 0 }
  const budget = { limit: 5 }
  recordAttempt(p, {}, budget, { calls: 1, metered: 1, tokens: 15 })
  const searchCost = recordAttempt(p, {}, budget, { calls: 2, metered: 2, tokens: 30, adopted: true })
  assert.deepEqual(searchCost, { calls: 3, metered: 3, tokens: 45 })
  assert.equal(p.unallocated, undefined)
  const jobs = [work('a'), work('b'), work('c', true), work('d', true)]
  assert.equal(fieldResult(jobs, 'o', version).verdict, 'better')
  const audit = {
    id: 'review',
    org: 'o',
    kind: 'audit',
    reviewOf: ['c', 'd'],
    steps: [{ phase: 'vote', tokens: 85 }],
    status: 'done',
  }
  jobs.push(audit)
  const result = fieldResult(jobs, 'o', { ...version, searchCost })
  assert.equal(result.after.fullUnit, 105)
  assert.equal(result.verdict, 'tradeoff')
  assert.equal(fieldResult(jobs, 'o', { ...version, metered: 1 }).after.fullUnit, null)
  audit.reviewOf.push('outside')
  assert.equal(fieldResult(jobs, 'o', version).verdict, 'pending')
  assert.equal(fieldResult(jobs, 'another', version).pairs, 0)
})
test('an explicit miss rolls back the automatic candidate without rewriting a running job or a user choice', () => {
  const jobs = [work('a'), work('b', true)]
  const p = {
    auto: true,
    active: 1,
    versions: [{ ...version }],
    trials: [{ version: 1 }],
    generation: 1,
    pinnedVersion: 1,
  }
  const o = { id: 'o', promptOffice: p, count: 4 }
  const check = () => assessVersion({ jobs }, o, jobs[1], () => {})
  jobs[1].routingFeedback = { kind: 'miss' }
  check()
  assert.equal(p.active, 1)
  delete p.pinnedVersion
  jobs[1].cooperation.external = true
  check()
  assert.equal(p.active, 1)
  delete jobs[1].cooperation.external
  check()
  assert.equal(p.active, 0)
  assert.equal(p.versions[0].reverted.job, 'b')
  assert.equal(p.trials[0].field.verdict, 'regression')
  assert.equal(jobs[1].promptVersion, 1)
})
test('two failed searches cool down once; new signals, user requests and misses bypass the delay', () => {
  const p = { active: 0, versions: [] }
  const metrics = { repeated: ['work'], handoffs: { recurring: 0 }, quality: { missed: 0 } }
  const decide = () => policyFor(p, {}, metrics, false, true)
  for (let i = 0; i < 2; i++) recordAttempt(p, {}, decide(), { calls: 2, metered: 2, tokens: 44 })
  assert.equal(decide().skip, true)
  assert.equal(policyFor(p, { project: 'different' }, metrics, false, true).skip, false)
  assert.equal(policyFor(p, {}, metrics, true, true).skip, false)
  metrics.quality.missed++
  assert.equal(decide().skip, false)
  metrics.quality.missed--
  recordAttempt(p, {}, decide(), { calls: 0, metered: 0 })
  assert.equal(decide().skip, false)
})
