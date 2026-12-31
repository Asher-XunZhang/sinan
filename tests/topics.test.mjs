import {
  prepareTrial,
  reserveTopicTrial,
  currentTrial,
  trialContext,
} from '../plugins/codex-council/lib/delivery-trials.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { change, pending } from '../plugins/codex-council/lib/domain.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { dimensions } from '../plugins/codex-council/lib/acceptance.mjs'
import {
  topicStats,
  topicPolicy,
  chooseTopic,
  pinTopics,
  recordTopic,
} from '../plugins/codex-council/lib/topics.mjs'
import { comparable } from '../plugins/codex-council/lib/comparable.mjs'
import { evaluateTrial } from '../plugins/codex-council/lib/trial-evaluation.mjs'
import { taskUsage } from '../plugins/codex-council/lib/task-usage.mjs'

const cols = (f) => Object.fromEntries(Object.keys(dimensions).map((k) => [k, f(k)]))
const candidate = (problem) => ({
  problem,
  category: '间歇性故障',
  impact: '影响下游验收',
  evidence: '已复现 ' + problem,
  verify: '回访同类任务的失败次数',
})
const cases = [candidate('设定未保存'), candidate('用户无法交接')]
test('project selection uses blind ballots, adjudicates once, routes only the winner and can make a no-change decision', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-topics-')))
  let db, q
  t.after(async () => {
    try {
      await q?.stop()
    } finally {
      db?.close()
      rmSync(home, { recursive: true, force: true })
    }
  })
  const path = join(home, 'project')
  mkdirSync(path)
  const models = [{ name: 'general', levels: ['medium', 'high'] }]
  db = openStore(home, models)
  const org = db.update((s) =>
    change(s, { type: 'createOrg', name: '对照组织', template: 'government' }, models),
  )
  const current = () => db.read().orgs.find((o) => o.id === org)
  const act = (a) => db.update((s) => change(s, { ...a, org, rev: current().rev }, models))
  const roles = current().roles
  const lead = roles.find((r) => r.voter && roles.some((x) => x.parent === r.id))
  const other = roles.find((r) => r.voter && r !== lead)
  const worker = roles.find((r) => r.parent === lead.id)
  const config = {
    type: 'project',
    name: '验证',
    goal: '观察证据，自主优化',
    directory: path,
    owner: 'auto',
    review: 'parent',
    write: true,
    topics: { decider: lead.id, proposers: [lead.id, other.id], raters: [other.id], lead: lead.id },
  }
  assert.throws(() => act({ ...config, review: lead.id }), /负责人/)
  const project = act(config)
  const events = []
  let list = cases
  q = scheduler(
    db,
    home,
    async (spec) => {
      const { phase, prompt, role } = spec
      events.push({ phase, role: role.id, prompt, write: spec.write, cwd: spec.cwd })
      const result = {
        status: 'done',
        summary: '本轮结果',
        tokens: 100,
        usage: { input: 95, cached: 30, output: 5 },
      }
      if (phase === 'exploreTopic') return { ...result, candidates: list }
      if (phase === 'rankTopic')
        return {
          ...result,
          summary: '意见仅本人可见' + role.id,
          order: list.length === 1 ? ['1'] : role.id === lead.id ? ['1', '2'] : ['2', '1'],
        }
      if (phase === 'decideTopic')
        return { ...result, choice: '2', material: true, summary: '影响下游，先修交接' }
      if (phase === 'dispatch')
        return {
          ...result,
          reason: '依职责办理',
          assignments: [
            { role: worker.id, task: '核对交接', write: true, parallel: false, after: [], needs: [] },
          ],
        }
      if (phase === 'criteria')
        return { ...result, criteria: cols((k) => ({ required: true, test: '比对' + k })) }
      if (phase === 'work') return { ...result, evidence: { verified: '自测', source: '已核对', gaps: '' } }
      if (phase === 'review')
        return {
          ...result,
          coverage: cols((k) => ({ status: 'pass', evidence: k + '已验证' })),
          checks: { method: '比对', verified: '一致', gaps: '' },
          returnForCorrection: false,
          lessonSignal: '',
        }
      return result
    },
    models,
  )
  async function run(options = {}) {
    events.length = 0
    const id = act({ type: 'run', id: project, ...options })
    q.tick()
    for (let n = 0; n < 500 && db.read().jobs.some((x) => x.id === id && pending(x)); n++) await sleep(5)
    const j = db.read().jobs.find((x) => x.id === id)
    assert.equal(j.status, 'done', j.message || JSON.stringify(events.map((x) => x.phase)))
    return j
  }
  const first = await run()
  assert.equal(first.goal, config.goal)
  assert.equal(first.topicDecision.candidates.length, 2)
  assert.equal(first.topicDecision.changed, true)
  assert.equal(first.topicDecision.material, true)
  const votes = events.filter((e) => e.phase === 'rankTopic')
  assert.equal(votes.length, 2)
  for (const v of votes) {
    assert.notEqual(v.cwd, path)
    assert(!v.write)
    assert(!v.prompt.includes('意见仅本人可见'))
    assert(v.prompt.includes('设定未保存') && v.prompt.includes('用户无法交接'))
  }
  assert.equal(events.filter((e) => e.phase === 'decideTopic').length, 1)
  assert.equal(events.filter((e) => e.phase === 'work').length, 1)
  for (const x of events.filter((x) =>
    ['dispatch', 'work', 'review', 'accept', 'report'].includes(x.phase),
  )) {
    assert(x.prompt.includes('用户无法交接'), x.phase)
    assert(!x.prompt.includes('设定未保存'), x.phase)
  }
  assert.equal(events.find((x) => x.phase === 'review').role, lead.id)
  assert.equal(
    taskUsage(first).total,
    100 * (first.steps.length + (first.reflections || []).filter((x) => !x.local).length),
  )
  assert.equal(topicStats(first).state, 'unreleased')
  const observe = {
    type: 'topicObservation',
    id: first.id,
    version: 'v1',
    evidence: '发布后抽样，首次',
    recurrence: 0,
    corrections: null,
    escapes: 0,
  }
  assert.throws(() => act(observe), /发布版本/)
  act({ type: 'topicRelease', id: first.id, version: 'v1', evidence: '已发布的提交 A' })
  act(observe)
  assert.throws(() => act(observe), /已经记录/)
  assert.equal(topicStats(db.read().jobs.find((x) => x.id === first.id)).state, 'unknown')
  list = []
  const skip = await run()
  assert(skip.topicDecision && !skip.topicDecision.selected)
  assert.equal(skip.cooperation, undefined)
  const { waitingFor } = await import('../plugins/codex-council/lib/dependencies.mjs')
  assert.match(
    waitingFor(db.read(), {
      ...skip,
      id: 'consumer',
      conversationRoot: skip.id,
      dependency: { id: skip.id },
    }),
    /暂缓选题/,
  )
  assert(!events.some((x) => x.write || x.phase === 'work'))
  assert(events[0].prompt.includes('发布后抽样'))
  list = cases.slice(0, 1)
  await run()
  assert.equal(events.filter((x) => x.phase === 'rankTopic').length, 1)
  assert(!events.some((x) => x.phase === 'decideTopic'))
})

import { contextKey } from '../plugins/codex-council/lib/collaboration.mjs'
function setup() {
  const o = {
    id: 'o',
    roles: [
      { id: 'root' },
      { id: 'one', parent: 'root', voter: true },
      { id: 'two', parent: 'root', voter: true },
      { id: 'dev', parent: 'one' },
    ],
    links: [],
  }
  const p = {
    id: 'p',
    org: o.id,
    owner: 'auto',
    review: 'adaptive',
    goal: '周期维护',
    directory: '/example',
    manager: null,
  }
  p.topics = topicPolicy(o, p, { proposers: ['one'], raters: ['one', 'two'], decider: 'one', lead: 'dev' })
  const j = {
    id: 'original',
    kind: 'work',
    goal: p.goal,
    org: o.id,
    project: p.id,
    directory: p.directory,
    review: p.review,
    owner: 'auto',
    manager: null,
    snapshot: structuredClone(o.roles),
    links: [],
    source: '周期',
    status: 'running',
    steps: [],
  }
  pinTopics(o, p, j)
  j.contextKey = contextKey(o, p, j)
  j.trialContext = trialContext(j)
  const s = { orgs: [o], projects: [p], jobs: [j] }
  return { o, p, j, s, store: { read: () => s, update: (cb) => cb(s) } }
}
const good = (role, phase) => ({
  summary: '优先改善用户体验',
  status: 'done',
  candidates: cases,
  order: role.id === 'one' ? ['1', '2'] : ['2', '1'],
  choice: role.id === 'one' ? '1' : '2',
  material: true,
})
const signal = new AbortController().signal
test('selection trial requires a real dispute, stays in its workload, cannot dispatch or bypass a revoked seat and rolls back on a later miss', async () => {
  const { s, o, p, j, store } = setup()
  await chooseTopic(store, j.id, good, signal)
  Object.assign(j, { ended: 1, status: 'done', cooperation: { verified: true } })
  const plan = {
    trials: [
      {
        action: 'start',
        lead: 'two',
        project: p.id,
        mode: 'topic',
        limit: 2,
        hypothesis: '理解不同用户需求',
        criteria: '更少复发',
        rollback: '出现漏检',
        baseline: [j.id],
      },
    ],
  }
  const propose = () => prepareTrial(s, o, plan, o.roles, [], new Map(o.roles.map((r) => [r.id, r.id])), [])
  j.topicDecision.material = false
  assert.throws(propose, /真实选题分歧/)
  j.topicDecision.material = true
  const t = propose()
  o.deliveryTrials = [t]
  assert.equal(currentTrial(o, p)?.id, t.id)
  const run = {
    ...j,
    id: 'second',
    owner: 'auto',
    assignment: undefined,
    status: 'running',
    ended: null,
    topicDecision: null,
    cooperation: null,
  }
  s.jobs.unshift(run)
  assert(!reserveTopicTrial(s, run, '新需求', j.topicDecision.ratings))
  assert.equal(t.used, 0)
  await chooseTopic(store, run.id, good, signal, reserveTopicTrial)
  assert.equal(run.topicDecision.decider, 'two')
  assert.equal(run.topicDecision.selected.id, '2')
  assert.equal(run.owner, 'dev')
  assert.equal(t.used, 1)
  assert(!run.deliveryTrial)
  assert(!currentTrial(o, { ...p, org: 'other' }))
  o.roles[2].voter = false
  assert(!currentTrial(o, p))
  o.roles[2].voter = true
  run.status = 'done'
  run.steps = [{ phase: 'work', actor: 'dev', status: 'done' }]
  recordTopic(o, run, { type: 'topicRelease', version: 'v1', evidence: '发布记录' })
  recordTopic(o, run, {
    type: 'topicObservation',
    version: 'v1',
    evidence: '线上复现',
    escapes: 1,
    recurrence: null,
    corrections: 0,
  })
  assert.equal(t.state, 'stopped')
  assert(!currentTrial(o, p))
  assert.equal(topicStats(run).state, 'regressed')
  const resumed = { ...run, topicDecision: null }
  pinTopics(o, p, resumed, run)
  assert.equal(resumed.topicDecision.selected.id, '2')
  assert.equal(resumed.topicDecision.source, run.id)
  assert.equal(comparable([j], run).length, 1)
  assert.equal(comparable([j], { ...run, topicDecision: { selected: { category: '新需求' } } }).length, 0)
})
test('revocation or malformed rank stops before disposition, legacy and specific tasks incur no topic call', async () => {
  const { s, p, o, j, store } = setup()
  const legacy = { ...j, topicPolicy: undefined }
  pinTopics(o, { ...p, topics: null }, legacy)
  assert(!legacy.topicPolicy)
  pinTopics(o, p, Object.assign(legacy, { goal: '指定修复' }))
  assert(!legacy.topicPolicy)
  assert.throws(() => topicPolicy(o, p, { ...p.topics, raters: ['dev'] }), /决策席位/)
  await assert.rejects(
    chooseTopic(store, j.id, (r, k) => ({ ...good(r, k), order: ['2', '2'] }), signal),
    /完整排序/,
  )
  assert(!j.topicDecision)
  await assert.rejects(
    chooseTopic(
      store,
      j.id,
      (r, k) => {
        if (k === 'decideTopic') s.orgs[0].roles[2].voter = false
        return good(r, k)
      },
      signal,
    ),
    /决策席位/,
  )
  assert(!j.assignment)
})
test('no observation denominator cannot establish zero recurrence or silence a known regression', () => {
  const org = { id: 'o' }
  const job = {
    org: 'o',
    status: 'done',
    steps: [{ phase: 'work', status: 'done' }],
    topicDecision: { selected: {} },
    topicRelease: { version: 'v1' },
  }
  const measurement = {
    type: 'topicObservation',
    version: 'v1',
    recurrence: 0,
    corrections: 0,
    escapes: 0,
    evidence: '无同类任务',
  }
  const legacy = { ...job, topicObservations: [measurement] }
  assert.equal(topicStats(legacy).state, 'unknown')
  assert.equal(topicStats(legacy).samples, null)
  assert.throws(() => recordTopic(org, job, { ...measurement, samples: 0 }), /样本/)
  assert.throws(() => recordTopic(org, job, { ...measurement, samples: 0.1 }), /样本/)
  recordTopic(org, job, { ...measurement, evidence: '三次同类任务', samples: 3 })
  recordTopic(org, job, { ...measurement, evidence: '另外一次', samples: 1 })
  assert.equal(topicStats(job).samples, 4)
  assert.equal(topicStats(job).state, 'observed')
  recordTopic(org, job, { ...measurement, evidence: '已有漏检', escapes: 1 })
  assert.equal(topicStats(job).state, 'regressed')
})
test('a faster topic trial without comparable post-release observations cannot be adopted', () => {
  const row = {
    job: 'base',
    verified: true,
    status: 'done',
    tokens: 100,
    seconds: 20,
    rework: false,
    impact: { state: 'observed' },
  }
  const sample = { ...row, job: 'trial', matches: ['base'], tokens: 80 }
  const assess = (state) =>
    evaluateTrial({ state: 'testing', limit: 1 }, [row], [{ ...sample, impact: { state } }])
  assert.match(assess('unreleased').block, /发布后/)
  assert.match(assess('unknown').block, /发布后/)
  assert.match(assess('regressed').block, /发布后/)
  assert.equal(assess('observed').block, undefined)
})
