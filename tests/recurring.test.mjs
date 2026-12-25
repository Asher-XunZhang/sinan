import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { prepareScript } from '../plugins/codex-council/lib/review-script.mjs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { dimensions } from '../plugins/codex-council/lib/acceptance.mjs'
import {
  economyPlan,
  economyAdvice,
  playbook,
  reviewDigest,
  reviewTimelines,
} from '../plugins/codex-council/lib/recurring.mjs'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { change, pending } from '../plugins/codex-council/lib/domain.mjs'
import { reflectionGroups } from '../plugins/codex-council/lib/practice.mjs'
import { captureReviewBase, freshProject } from '../plugins/codex-council/lib/branch-workspace.mjs'
import { taskUsage } from '../plugins/codex-council/lib/task-usage.mjs'

const all = (make) => Object.fromEntries(Object.keys(dimensions).map((k) => [k, make(k)]))
const checks = { method: '从入口逐一比对', verified: '逐项一致', gaps: '未核对打印效果' }
const coverage = all((k) => ({ status: 'pass', evidence: k + ' 已比对' }))
const criteria = all((k) => ({ required: true, test: '核对 ' + k }))
const method = { id: 'm', version: 2 }
const recipe = {
  entry: 'tests/ledger.test.mjs',
  input: '空账和跨月数据',
  assertion: '单独核算分项合计并核对账单',
}
function job(n) {
  const steps = [
    { phase: 'dispatch', actor: 'chief' },
    { phase: 'criteria', actor: 'checker', subject: 'writer', criteria },
    {
      phase: 'work',
      actor: 'writer',
      attempt: 1,
      independent: true,
      evidence: { source: 'sha', verified: '自测' },
      usedMethod: method,
      playbook: recipe,
      practice: { used: 'm', economy: '合并重复读数' },
    },
    {
      phase: 'review',
      actor: 'checker',
      subject: 'writer',
      attempt: 1,
      independent: true,
      coverage,
      checks,
    },
    { phase: 'report', actor: 'chief' },
  ]
  return structuredClone({
    id: 'T' + n,
    kind: 'work',
    status: 'done',
    started: n * 10,
    ended: n * 10 + 8,
    goal: '核对账单',
    project: 'p',
    org: 'ledger',
    revision: 1,
    contextKey: 'c',
    trialContext: 'key',
    owner: 'auto',
    cooperation: { plan: 'chain', verified: false },
    steps: steps.map((x, i) => ({
      ...x,
      branch: '1',
      status: 'done',
      tokens: 100,
      startedAt: n * 10 + i,
      at: n * 10 + i + 1,
    })),
    reflections: [{ actor: 'writer', tokens: 50, status: 'done' }],
    reviewCheck: { audit: 'A' + n },
  })
}
function audit(n) {
  return {
    id: 'A' + n,
    kind: 'audit',
    reviewOf: ['T' + n],
    revision: 1,
    org: 'ledger',
    automatic: true,
    started: n * 10 + 8,
    ended: n * 10 + 9,
    status: 'done',
    steps: [{ phase: 'propose', tokens: 40 }],
    reflections: [{ local: true, status: 'done' }],
  }
}
const orgs = [{ id: 'ledger', rev: 1 }]
test('costs include paid retrospectives once and never divide a shared or incomplete audit', () => {
  const a = audit(1),
    b = audit(2),
    j = job(3),
    jobs = [job(2), a, b, job(1)]
  assert.deepEqual(
    economyPlan(jobs, j).costs.map((x) => x.total),
    [590, 590],
  )
  jobs[0].economy = { brief: true }
  b.steps[0].tokens = 340
  const growth = economyPlan(jobs, j)
  assert.equal(growth.auditGrowth, true)
  assert.equal(growth.brief, true)
  assert.equal(growth.backoff, false)
  a.reviewOf.push('other')
  delete b.steps[0].tokens
  const costs = economyPlan(jobs, j).costs
  assert.deepEqual(
    costs.map((x) => x.total),
    [undefined, undefined],
  )
  assert.equal(costs[0].work, 550)
  delete jobs[0].steps[0].tokens
  assert.equal(economyPlan(jobs, j), undefined)
})
test('only a stable pair with independent mandatory evidence may inform a repeat', () => {
  for (const mutate of [
    (x) => (x.org = 'another'),
    (x) => (x.project = 'other'),
    (x) => (x.goal += '并迁移所有历史记录'),
    (x) => (x.contextKey = 'changed'),
    (x) => (x.trialContext = 'changed'),
    (x) => (x.promptVersion = 8),
    (x) => x.revision++,
    (x) => (x.cooperation.missed = 1),
    (x) => (x.cooperation.external = true),
    (x) => (x.cooperation.rework = true),
    (x) => (x.cooperation.plan = 'other'),
    (x) => (x.status = 'blocked'),
    (x) => (x.reflections[0].status = 'failed'),
    (x) => (x.routingFeedback = { kind: 'miss' }),
    (x) => (x.deliveryTrial = { mode: 'direct' }),
    (x) => (x.dialogue = [{ kind: 'order' }]),
    (x) => (x.steps[3].actor = 'writer'),
    (x) => delete x.steps[3].coverage.entry,
    (x) => (x.steps[3].coverage.entry.status = 'unknown'),
    (x) => (x.steps[3].returnForCorrection = true),
    (x) => (x.steps[3].branch = '2'),
    (x) => delete x.steps[1].criteria,
    (x) => (x.steps[2].attempt = 2),
    (x) => delete x.steps[2].evidence.source,
  ]) {
    const row = job(2)
    mutate(row)
    assert.equal(economyPlan([job(1), row], job(3)), undefined, String(mutate))
  }
  const jobs = [job(1), job(2), job(3), audit(3)]
  const digest = reviewDigest({ jobs, orgs }, jobs[3])
  assert.equal(digest[0].完整复核, false)
  assert.equal(digest[0].复核[0].缺口, checks.gaps)
  assert.equal(digest[0].阶段和等待.length, 5)
  for (const extra of [
    { automatic: false },
    { administrator: 'a' },
    { study: {} },
    { prepares: 'T3' },
    { reviewOf: ['T3', 'unknown'] },
  ])
    assert.equal(reviewDigest({ jobs, orgs }, { ...jobs[3], ...extra }), undefined)
  assert.equal(
    reviewDigest({ jobs, orgs: [{ ...orgs[0], deliveryTrials: [{ state: 'testing' }] }] }, jobs[3]),
    undefined,
  )
  const earlier = [0, 1, 2].map((i) => ({ ...audit(i), focusedReview: true }))
  assert.equal(reviewDigest({ jobs: [...jobs, ...earlier], orgs }, jobs[3]), undefined)
})
test('report time includes the queue, excludes reflections and never infers full verification', () => {
  const jobs = [job(1), job(2), job(3), audit(3)]
  jobs[1].created = 17
  jobs[2].created = 25
  const digest = () => reviewDigest({ jobs, orgs }, jobs[3])[0]
  assert.equal(digest().本轮.提交到汇报秒, 0.01)
  assert.equal(digest().前两轮[0].提交到汇报秒, 0.008)
  assert.equal(digest().前两轮[0].完整复核, false)
  assert.equal(digest().前两轮[1].提交到汇报秒, undefined)
  jobs[2].economy = economyPlan(jobs, jobs[2])
  const advice = economyAdvice({ jobs, orgs }, jobs[2], { id: 'chief' }, 'dispatch', {}, [])
  assert.match(advice, /"完整复核":false,"提交到汇报秒":0.008/)
  jobs[2].steps.at(-1).at = 39
  assert.equal(digest().本轮.提交到汇报秒, undefined)
})
test('a late correction, higher cost, reassignment or method revision withdraws the old recipe', () => {
  const jobs = [job(1), job(2)],
    j = job(3)
  j.economy = economyPlan(jobs, j)
  const advice = (m = method, actor = 'writer', phase = 'work') =>
    economyAdvice({ jobs, orgs }, j, { id: actor }, phase, { branch: '1' }, [m])
  assert.match(advice(), /跨月数据/)
  for (const m of [
    { ...method, candidate: true },
    { ...method, version: 3 },
    { ...method, disabled: true },
  ])
    assert.doesNotMatch(advice(m), /跨月数据/)
  assert.doesNotMatch(advice(method, 'checker', 'review'), /跨月数据/)
  assert.doesNotMatch(advice(method, 'other'), /跨月数据/)
  assert.match(advice(method, 'chief', 'dispatch'), /试行精简交接/)
  jobs[1].routingFeedback = { kind: 'miss' }
  assert.equal(advice(), '')
  delete jobs[1].routingFeedback
  jobs[1].economy = { brief: true }
  jobs[1].steps[0].tokens = 300
  j.economy = economyPlan(jobs, j)
  assert.equal(j.economy.brief, false)
  assert.equal(j.economy.backoff, true)
  assert.doesNotMatch(advice(), /跨月数据/)
  assert.equal(playbook(orgs[0], { ...recipe, input: 'https://external.example/' }), undefined)
})
test('extra checking does not undo an efficient handoff, but unexplained growth still does', () => {
  const jobs = [job(1), job(2)]
  const j = job(3)
  jobs[1].economy = { brief: true }
  jobs[1].steps[3].tokens = 500
  j.economy = economyPlan(jobs, j)
  assert.equal(j.economy.costs[0].work, 950)
  assert.equal(j.economy.backoff, false)
  assert.equal(j.economy.brief, true)
  jobs[1].reflections[0].tokens = 200
  assert.equal(economyPlan(jobs, j).backoff, true)
})
test('a reviewer can learn to batch costly calls without claiming a method or leaking checks', () => {
  const jobs = [job(1), job(2)]
  const j = job(3)
  const prior = jobs[1].steps[3]
  prior.practice = { used: '', economy: '合并校验凭据' }
  prior.operations = { total: 7 }
  jobs[0].steps[3].operations = { total: 3 }
  prior.playbook = recipe
  j.economy = economyPlan(jobs, j)
  const hint = (id, phase, branch = '1') => economyAdvice({ jobs, orgs }, j, { id }, phase, { branch }, [])
  assert.match(hint('checker', 'review'), /合并校验凭据/)
  assert.match(hint('checker', 'review'), /7、3 次/)
  assert.doesNotMatch(hint('checker', 'review'), /跨月数据/)
  assert.doesNotMatch(hint('checker', 'review', '2'), /合并校验凭据|7、3 次/)
  assert.doesNotMatch(hint('writer', 'work'), /合并校验凭据|7、3 次/)
  prior.usedMethod = method
  prior.practice.used = method.id
  assert.doesNotMatch(hint('checker', 'review'), /合并校验凭据|跨月数据/)
  jobs[1].cooperation.missed = 1
  assert.equal(hint('checker', 'review'), '')
})
test('only the original offline reviewer receives opt-in source as temporary data', () => {
  const previous = job(1)
  const step = previous.steps[3]
  step.operations = { total: 3 }
  const spec = () => ({
    phase: 'review',
    role: { id: step.actor },
    outputSchema: { properties: {}, required: [] },
    prompt: '',
  })
  const attempt = prepareScript(previous, spec(), step, [method])
  const next = job(2)
  const text = 'throw Error("never execute")'
  for (const checkScript of ['reuse', 'x'.repeat(24001), 'access_token = "s"', 'https://site', '']) {
    assert.equal(attempt.save(next, { status: 'done', checkScript }), undefined)
  }
  assert.equal(attempt.save(next, { status: 'blocked', checkScript: text }), undefined)
  assert.equal(attempt.save(next, { status: 'done', checkScript: text, used: 'm' }), 'saved')
  attempt.dispose()
  for (const extra of [
    { write: true },
    { networkAccess: true },
    { role: { id: 'writer' } },
    { phase: 'work' },
  ])
    assert.equal(prepareScript(next, { ...spec(), ...extra }, step, [method]), undefined)
  assert.equal(prepareScript(next, spec(), { ...step, subject: 'another' }, [method]), undefined)
  assert.equal(prepareScript(next, spec(), step, [{ ...method, version: 3 }]), undefined)
  const review = spec()
  const active = prepareScript(next, review, step, [method])
  const file = JSON.parse(review.prompt.match(/"[^"]+check\.txt"/)[0])
  try {
    assert.equal(readFileSync(file, 'utf8'), text)
    assert.doesNotMatch(review.prompt, /never execute/)
    assert.equal(active.save(job(3), { status: 'done', checkScript: 'reuse' }), 'reportedReuse')
  } finally {
    active.dispose()
  }
  assert.equal(existsSync(file), false)
})
test('broad reviews share bounded whole timelines and leave long jobs for lookup', () => {
  const long = job(33)
  long.steps = Array(25).fill(long.steps[0])
  const list = Array.from({ length: 32 }, (_, i) => job(i))
  list[0].steps[2].waits = [{ at: 1, reason: 'capacity' }]
  const packed = reviewTimelines([long, ...list])
  assert.equal(packed.has(long.id), false)
  assert.equal(packed.get('T0').length, 6)
  assert.ok(packed.get('T0').some((r) => r[3] === 'capacity' && r[5] === 1 && r[6] === 2))
  assert.ok([...packed.values()].reduce((n, rows) => n + JSON.stringify(rows).length, 0) <= 6000)
  assert.ok(packed.size < list.length)
})
function folder(t, cleanup) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-repeats-')))
  t.after(async () => {
    try {
      await cleanup?.()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  return dir
}
test('the executable fingerprint check measures fresh bytes, additions and removals, fails closed beyond bounds', (t) => {
  const root = folder(t),
    home = join(root, 'state'),
    path = join(root, 'project')
  mkdirSync(home)
  mkdirSync(path)
  const put = (k, v) => writeFileSync(join(path, k), v)
  put('before', 'first')
  put('gone', 'removed')
  const project = freshProject({ kind: 'work', directory: path, write: true }, home, true)
  const inspect = captureReviewBase(project, [], true)
  assert.equal(inspect().count, 0)
  put('before', 'second')
  put('new', 'added')
  rmSync(join(path, 'gone'))
  const sha = (v) => createHash('sha256').update(v).digest('hex')
  assert.deepEqual(inspect().hashes.sort(), [
    ['before', sha('first'), sha('second')],
    ['gone', sha('removed'), null],
    ['new', null, sha('added')],
  ])
  put('oversized', Buffer.alloc(17 * 1024 * 1024))
  assert.equal(inspect().count, undefined)
  assert.equal(inspect().hashes, undefined)
})

// Real scheduler, storage, history, coverage checks and ballot. Only the provider is replaced.
for (const template of ['government', 'military'])
  test(
    template + ' repeat keeps independent checking and a full ballot, then reopens on adverse evidence',
    async (t) => {
      let q, db
      const dir = folder(t, async () => {
          try {
            await q?.stop()
          } finally {
            db?.close()
          }
        }),
        home = join(dir, 'state'),
        project = join(dir, 'project')
      for (const path of [home, project]) mkdirSync(path)
      writeFileSync(join(project, 'source.csv'), '1,2')
      const models = [{ name: 'general', levels: ['medium', 'high'] }]
      db = openStore(home, models)
      const org = db.update((s) => change(s, { type: 'createOrg', name: '对照组织', template }, models))
      const current = () => db.read().orgs.find((o) => o.id === org)
      const act = (a) => db.update((s) => change(s, { ...a, org, rev: current().rev }, models))
      act({ type: 'policy', mode: 'auto', every: 1 })
      const p = act({
        type: 'project',
        name: '财务对照',
        directory: project,
        owner: 'auto',
        review: 'parent',
        goal: '更新月度账单',
        interval: 0,
        write: true,
      })
      const roles = current().roles,
        chief = roles.find((r) => !r.parent)
      const lead = roles.find(
        (r) =>
          r.parent === chief.id &&
          roles.some((child) => child.parent === r.id && !roles.some((x) => x.parent === child.id)),
      )
      const worker = roles.find((r) => r.parent === lead.id && !roles.some((x) => x.parent === r.id))
      const seen = []
      let round = 0
      q = scheduler(
        db,
        home,
        async ({ phase, prompt, jobId, role }) => {
          const j = db.read().jobs.find((j) => j.id === jobId)
          seen.push({ phase, prompt, actor: role.id, round, kind: j.kind })
          const result = {
            status: 'done',
            summary: '已核对原始凭据',
            tokens: 100,
            usage: { input: 95, cached: 30, output: 5 },
          }
          switch (phase) {
            case 'dispatch':
              return {
                ...result,
                reason: '按职责处理',
                assignments: [
                  {
                    role: role.id === chief.id ? lead.id : worker.id,
                    task: '核对原始凭据',
                    write: true,
                    parallel: false,
                    after: [],
                    needs: [],
                  },
                ],
              }
            case 'work':
              writeFileSync(join(project, 'result.txt'), String(round))
              return { ...result, evidence: { verified: '复算账单', source: '原始数据', gaps: '' } }
            case 'criteria':
              return { ...result, criteria }
            case 'review':
              return { ...result, coverage, checks, returnForCorrection: false, lessonSignal: '' }
            case 'reflect':
              return {
                ...result,
                entries: reflectionGroups(db.read(), j, j.outcome)
                  .get(role.id)
                  .map((r) => ({ step: r.step, lesson: '检查账目', next: '核算明细' })),
              }
            case 'vote':
              return {
                ...result,
                approve: true,
                reason: '同意维持',
                lessonSignal: round === 4 ? '有疑点待复盘' : '',
              }
            case 'propose':
              return {
                ...result,
                keep: true,
                reason: '维持现状',
                roster: [],
                methods: [],
                relations: [],
                handoffs: [],
                trials: [],
                lessonSignal: '',
              }
            default:
              return result
          }
        },
        models,
      )

      async function run() {
        round++
        const id = act({ type: 'run', id: p })
        q.tick()
        for (let i = 0; i < 300 && db.read().jobs.some(pending); i++) await sleep(5)
        const j = db.read().jobs.find((x) => x.id === id)
        assert.equal(j.status, 'done', j.message || JSON.stringify(j.steps.map((x) => x.phase)))
        const a = db.read().jobs.find((x) => x.id === j.reviewCheck.audit)
        assert.equal(a?.status, 'done', a?.message)
        assert.equal(j.cooperation.verified, false)
        assert.deepEqual(
          j.steps.filter((x) => x.phase === 'review').map((x) => x.actor),
          [lead.id],
        )
        assert.equal(
          a.steps.filter((x) => ['vote', 'propose'].includes(x.phase)).length,
          roles.filter((r) => r.voter).length,
        )
        assert.equal(a.steps.at(-1).phase, 'report')
        assert.equal(
          taskUsage(a).total,
          100 * (a.steps.length + a.reflections.filter((x) => !x.local).length),
        )
        return { j, a }
      }
      for (let i = 0; i < 2; i++) {
        const { j, a } = await run()
        assert.equal(j.economy, undefined)
        assert.equal(a.focusedReview, undefined)
      }
      const { j, a } = await run()
      assert.ok(j.economy.brief)
      assert.equal(j.steps.find((x) => x.phase === 'review').comparedFiles, 1)
      assert.ok(a.focusedReview)
      assert.ok(a.reflections.some((x) => x.local))
      assert.ok(
        seen.some((x) => x.round === 3 && x.phase === 'dispatch' && x.prompt.includes('试行精简交接')),
      )
      assert.ok(
        seen.some((x) => x.round === 3 && x.phase === 'vote' && x.prompt.includes('未核对打印效果')),
      )
      assert.ok(seen.filter((x) => x.phase === 'criteria').every((x) => !x.prompt.includes('试行精简交接')))
      const next = await run()
      assert.equal(next.a.focusedReview, true)
      assert.ok(!next.a.reflections.some((x) => x.local))
      const third = await run()
      assert.equal(third.a.focusedReview, true)
      const wide = await run()
      assert.equal(wide.a.focusedReview, undefined)
      assert.ok(wide.j.economy.brief)
      assert.ok(!wide.a.reflections.some((x) => x.local))
      for (const stage of ['propose', 'vote']) {
        const prompt = seen.find((x) => x.round === 6 && x.phase === stage).prompt
        assert.ok(prompt.includes('"分支时间线":[') && prompt.includes(j.id))
        assert.match(prompt, /"已验证":false,"复核缺口":\["未核对打印效果"\]/)
        assert.match(prompt, /时间段数为 0/)
      }
      db.update((s) => {
        s.jobs.find((x) => x.id === wide.j.id).routingFeedback = { kind: 'miss', at: Date.now() }
      })
      const adverse = await run()
      assert.equal(adverse.j.economy, undefined)
      assert.equal(adverse.a.focusedReview, undefined)
      assert.ok(!adverse.a.reflections.some((x) => x.local))
    },
  )
