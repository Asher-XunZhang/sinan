import { cooperationOutcome as outcome, followThrough } from '../plugins/codex-council/lib/efficiency.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import {
  advice,
  comparable,
  contextKey,
  forecast,
  mayCombine,
  recordCollaboration,
} from '../plugins/codex-council/lib/collaboration.mjs'
import { taskSessions, usageDelta } from '../plugins/codex-council/lib/sessions.mjs'

const roles = [
  { id: 'a', title: 'A' },
  { id: 'b', title: 'B', parent: 'a' },
  { id: 'c', title: 'C', parent: 'b' },
  { id: 'd', title: 'D', parent: 'b' },
]
const next = {
  org: 'o',
  project: 'p',
  id: 'test',
  goal: '核算账单去重后的实际收款 2500',
  review: 'parent',
  links: [],
  contextKey: 'v1',
}
function previous(n, worker = 'c', tokens = 100, seconds = 10) {
  const j = {
    ...next,
    id: 'job' + n,
    // Distinct jobs repeat the same input. Varying the work itself no
    // longer establishes which configuration was more efficient.
    goal: next.goal,
    kind: 'work',
    status: 'done',
    started: n * 100000,
    ended: n * 100000 + seconds * 1000,
    steps: [
      { actor: 'b', phase: 'dispatch', assignments: [{ role: worker, after: [] }] },
      { actor: worker, accountable: 'b', phase: 'work', attempt: 1, branch: '1' },
      {
        actor: 'b',
        subject: worker,
        phase: 'review',
        attempt: 1,
        branch: '1',
        checks: { mode: 'full', verified: '原件', method: '交叉核验' },
      },
      { actor: 'b', phase: 'accept' },
      { actor: 'a', phase: 'report' },
    ].map((s) => ({ status: 'done', tokens: tokens / 5, ...s })),
  }
  recordCollaboration(j)
  return j
}
test('unseen tasks use only previous independent jobs, allowing different winners and late corrections', () => {
  const jobs = [
    previous(1),
    previous(2),
    previous(3, 'c', 500, 40),
    previous(4, 'd', 120, 12),
    previous(5, 'd', 120, 12),
    previous(6, 'd', 120, 12),
  ]
  const copy = jobs.map((x) => ({
    ...x,
    org: 'different',
    cooperation: {
      ...x.cooperation,
      tokens: x.steps[1].actor === 'd' ? 50 : 100,
      seconds: x.steps[1].actor === 'd' ? 5 : 10,
    },
  }))
  const pool = [...jobs, ...copy, { ...previous(7), id: 'test', routingFeedback: { kind: 'miss' } }]
  const east = forecast(pool, next)
  const west = forecast(pool, { ...next, org: 'different' })
  const heldOut = { ...previous(8), baseline: east }
  assert.deepEqual(followThrough([...jobs, heldOut]), { tested: 1, passed: 1, issues: 0, unknown: 0 })
  heldOut.routingFeedback = { kind: 'miss' }
  assert.equal(followThrough([heldOut]).issues, 1)
  assert.equal(followThrough([{ ...heldOut, baseline: west }]).tested, 0)
  assert.equal(east.sources.length, 6)
  assert.equal(east.efficient, true)
  assert.equal(west.efficient, true)
  assert.equal(east.plan, jobs[0].cooperation.plan)
  assert.equal(west.plan, jobs[5].cooperation.plan)
  assert.notEqual(west.plan, east.plan)
  const tip = () => advice({ jobs }, { roles }, next, roles[1], 'dispatch')
  assert.equal(tip().data.参考.分工或核验[0].执行, 'C')
  jobs[0].routingFeedback = { kind: 'miss', at: 1e7, note: '漏掉了负数' }
  assert.equal(tip().data.参考.分工或核验[0].执行, 'D')
  assert.equal(tip().data.观察.用户反馈, '漏掉了负数')
  assert.equal(advice({ jobs }, { roles }, next, roles[1], 'review', 'c').data.参考, undefined)
  assert.equal(east.wins, 3)
  assert.equal(forecast(jobs.slice(1), next).efficient, undefined)
  delete jobs[0].routingFeedback
  assert.equal(tip().data.参考.分工或核验[0].执行, 'C')
  jobs[0].cooperation.tokens = undefined
  assert.equal(forecast(jobs, next).efficient, undefined)
  jobs[0].cooperation.tokens = 100
  jobs[0].cooperation.seconds = 15
  assert.equal(forecast(jobs, next).efficient, undefined)
  assert.equal(forecast([previous(1)], next).plan, undefined)
  assert.equal(forecast([], next), undefined)
})
test('job similarity and configuration boundaries survive renames, reject duty, grant and project changes', () => {
  const project = { goal: '日常核算', owner: 'auto' }
  const key = (changes = {}, org = { roles }) => contextKey(org, project, { ...next, ...changes })
  assert.equal(key(), key({}, { roles: roles.map((r) => ({ ...r, title: '改名' + r.id })) }))
  for (const field of [
    'parent',
    'duty',
    'effort',
    'model',
    'canManageRules',
    'canManageOrg',
    'canImproveResponse',
  ]) {
    assert.notEqual(key(), key({}, { roles: roles.map((r) => ({ ...r, [field]: 'changed' })) }))
  }
  for (const update of [
    { networkAccess: true },
    { ask: true },
    { write: true },
    { manager: 'a' },
    { review: 'none' },
    { links: [{ source: 'b', target: 'c', kind: 'audit' }] },
  ])
    assert.notEqual(key(), key(update))
  assert.notEqual(key(), key({}, { roles, rulebook: { enabled: true, version: '2' } }))
  const first = previous(1)
  for (const change of [
    { org: 'z' },
    { project: 'z' },
    { goal: '创作短篇小说' },
    { status: 'canceled' },
    { contextKey: 'v2' },
    { cooperation: undefined },
  ]) {
    assert.equal(comparable([{ ...first, ...change }], next).length, 0)
  }
})
test('missed instructions, unknown coverage and external issues cannot lower the review bar', () => {
  const j = previous(1)
  const joint = (change = {}) => mayCombine([j], { ...next, ...change }, roles[2], roles[1])
  assert.equal(joint(), true)
  for (const x of [
    { conflicts: [{}] },
    { dialogue: [{}] },
    { manager: 'd' },
    { links: [{ kind: 'audit', target: 'c', source: 'd' }] },
    { links: [{ kind: 'review', target: 'c', source: 'd' }] },
  ])
    assert.equal(joint(x), false)
  j.dialogue = [
    { kind: 'order', at: 100, received: 126, status: 'sent' },
    { kind: 'notice', status: 'missed' },
  ]
  recordCollaboration(j)
  assert.equal(j.cooperation.missed, 1)
  assert.equal(j.cooperation.maxAckMs, 26)
  assert.equal(outcome(j), 'unknown')
  assert.equal(joint(), false)
  j.dialogue = []
  j.steps[2].checks = {}
  recordCollaboration(j)
  assert.equal(outcome(j), 'unknown')
  j.routingFeedback = { kind: 'verified' }
  assert.equal(joint(), false)
  j.steps[2].status = 'blocked'
  j.steps[2].blockedBy = 'environment'
  j.status = 'blocked'
  recordCollaboration(j)
  assert.equal(outcome(j), 'unknown')
})
test('versioned context is restricted to an uninterrupted thread, and usage gaps are not apportioned', async (t) => {
  let epoch = 0,
    fails = false,
    counter = 0,
    compact = false
  const prompts = []
  const pool = taskSessions(
    { id: 'test' },
    process.cwd(),
    () => {},
    () => ({
      async rpc(method) {
        if (method === 'thread/start') return { thread: { id: 'thread' + ++counter } }
      },
      async turn(params, signal, start) {
        prompts.push(params.input[0].text)
        start('turn')
        if (compact) epoch++
        if (fails) throw Error('offline')
        return {}
      },
      contextVersion: () => epoch,
      async close() {},
    }),
  )
  t.after(() => pool.close())
  const bg = { rules: '规则'.repeat(50), project: '项目背景', 'memory/review': '核验方法' }
  const run = (update = {}, background = bg) =>
    pool.run(
      {
        role: roles[1],
        cwd: realpathSync('.'),
        background,
        backgroundVersion: ['v1'],
        prompt: Object.values(background).join('') + '本轮' + prompts.length,
        ...update,
      },
      new AbortController().signal,
    )
  assert.equal((await run()).contextReuse, undefined)
  assert.ok((await run()).contextReuse.memory)
  assert.doesNotMatch(prompts.at(-1), /项目背景/)
  assert.match(prompts.at(-1), /本轮1/)
  await run({}, { ...bg, project: '新项目背景' })
  assert.match(prompts.at(-1), /新项目背景/)
  assert.equal((await run({ role: roles[2] })).contextReuse, undefined)
  epoch++
  assert.equal((await run()).contextReuse, undefined)
  compact = true
  await run()
  compact = false
  assert.equal((await run()).contextReuse, undefined)
  fails = true
  await assert.rejects(run(), /offline/)
  fails = false
  assert.equal((await run()).contextReuse, undefined)
  assert.equal((await run({ write: true })).contextReuse, undefined)
  assert.equal((await run({ write: true, backgroundVersion: ['v2'] })).contextReuse, undefined)
  const total = (n) => ({
    totalTokens: 10 * n,
    inputTokens: 8 * n,
    cachedInputTokens: 5 * n,
    outputTokens: 2 * n,
  })
  assert.deepEqual(usageDelta(total(1), total(3)), {
    tokens: 20,
    usage: { input: 16, cached: 10, output: 4 },
  })
  assert.deepEqual(usageDelta(undefined, total(1)), {
    tokens: 10,
    usage: { input: 8, cached: 5, output: 2 },
  })
  assert.deepEqual(usageDelta(null, total(3)), {})
  assert.deepEqual(usageDelta(total(3), total(1)), {})
  assert.deepEqual(usageDelta(undefined, { ...total(1), cachedInputTokens: 100 }), { tokens: 10 })
})
