import test from 'node:test'
import assert from 'node:assert/strict'
import { organization } from '../plugins/codex-council/lib/templates.mjs'
import { blueprint } from '../plugins/codex-council/lib/blueprint.mjs'
import {
  learn,
  recall,
  memoryLimit,
  examplesForReview,
  sourceMethods,
} from '../plugins/codex-council/lib/practice.mjs'
import { nextAction, tokenBreakdown } from '../plugins/codex-council/lib/efficiency.mjs'
import { deliveryIssue } from '../plugins/codex-council/lib/harness.mjs'
import { learningWindows, guidance } from '../plugins/codex-council/lib/learning.mjs'
test('live advice respects the branch and preserves independent reviews; overhead is counted once', () => {
  const job = {
    org: 'o',
    kind: 'work',
    status: 'done',
    steps: [
      { branch: '1.1', phase: 'review', status: 'done', tokens: 30 },
      { branch: '1.10', phase: 'review', status: 'blocked', tokens: 50 },
      { phase: 'coordinate', advisory: true },
    ],
    learning: { tokens: 120 },
    reflections: [{ tokens: 20 }, { local: true }],
    meetings: [{ status: 'resolved', lines: [{ tokens: 20 }] }],
  }
  assert.equal(nextAction(job, 'review', { branch: '1.1' }), '')
  assert.match(nextAction(job, 'accept', { branch: '1.1' }), /已有独立复核/)
  assert.match(nextAction(job, 'report', {}), /仍受阻/)
  assert.deepEqual(tokenBreakdown([job, { ...job, org: 'other' }, { ...job, learning: {} }], 'o'), {
    任务数: 1,
    阶段用量: { review: 80, reflect: 20, meeting: 20 },
  })
})
test('a positive executive report cannot replace independent checks on the final delivery', () => {
  const step = (phase, actor, attempt = 1) => ({
    phase,
    actor,
    attempt,
    subject: 'engineer',
    status: 'done',
    summary: 'verified',
    branch: '1.1',
  })
  const report = step('report', 'chief')
  const job = {
    kind: 'work',
    review: 'parent',
    snapshot: [
      { id: 'chief', parent: null },
      { id: 'engineer', parent: 'chief', title: '工程师' },
    ],
    links: [{ source: 'auditor', target: 'engineer', kind: 'audit' }],
    steps: [report],
  }
  assert.match(deliveryIssue(job), /执行记录/)
  job.steps = [
    step('work', 'engineer'),
    step('review', 'chief'),
    step('work', 'engineer', 2),
    { ...step('review', 'chief', 2), branch: '1.2' },
    report,
  ]
  assert.match(deliveryIssue(job), /技术复核/)
  job.steps.splice(-1, 0, step('review', 'chief', 2))
  assert.match(deliveryIssue(job), /监督审计/)
  job.steps.splice(-1, 0, step('inspect', 'auditor'))
  assert.equal(deliveryIssue(job), undefined)
  const latest = job.steps.findLast((s) => s.phase === 'review')
  latest.checks = { mode: 'targeted', method: '检查变更', verified: '' }
  assert.match(deliveryIssue(job), /技术复核/)
  latest.checks.verified = '已对照新版原始清单'
  assert.equal(deliveryIssue(job), undefined)
  job.review = 'engineer'
  assert.match(deliveryIssue(job), /技术复核/)
  job.review = 'none'
  assert.equal(deliveryIssue(job), undefined)
  job.manager = 'manager'
  assert.match(deliveryIssue(job), /项目负责人/)
})
test('usage samples distinguish first-pass work, rework and unmetered jobs', () => {
  const jobs = [500, 500, 900, undefined].map((tokens, ended) => ({
    org: 'o',
    project: 'p',
    ended,
    kind: 'work',
    steps: [{ phase: 'work', status: 'done', attempt: ended === 2 ? 2 : 1 }],
    learning: { tokens, rework: ended === 2 ? 1 : 0 },
    status: ended === 3 ? 'blocked' : 'done',
  }))
  const { current, previous } = learningWindows(jobs, 'o', 'p')
  assert.equal(current.firstPass, 0)
  assert.equal(previous.firstPass, 2)
  assert.equal(current.metered, 1)
  assert.equal(current.meanTokens, 900)
  assert.equal(previous.meanTokens, 500)
  assert.doesNotMatch(JSON.stringify(guidance(jobs, 'o', 'p')), /用量上升/)
  jobs[3].learning.tokens = 700
  assert.match(JSON.stringify(guidance(jobs, 'o', 'p')), /用量上升/)
})

const practice = { when: '核对导入文件', how: '按字节检查', verify: '核对末尾换行' }
function fixture(template = 'company', definition) {
  const o = organization('回放', template, [], definition)
  const s = { orgs: [o], projects: [{ id: 'P', org: o.id }], jobs: [] }
  const worker = o.roles.at(-1),
    reviewer = o.roles[0]
  const memory = (project = 'P') => recall(o, worker, { goal: '核对导入文件', project }, 'work')
  function run({
    draft,
    used,
    review = 'done',
    status = 'done',
    rework = false,
    project = 'P',
    blockedBy,
    tokens,
  } = {}) {
    const offered = memory(project).methods.map((m) => m.id)
    const i = s.jobs.length + 1
    const job = {
      id: 'job-' + i,
      org: o.id,
      kind: 'work',
      project,
      status,
      ended: i,
      snapshot: structuredClone(o.roles),
      steps: [],
    }
    const step = {
      phase: 'work',
      actor: worker.id,
      status: 'done',
      subject: worker.id,
      attempt: 1,
      duration: 2000,
      offered,
      practice: { ...draft, used },
      tokens,
      model: worker.model,
      effort: worker.effort,
    }
    const audit = {
      actor: reviewer.id,
      role: reviewer.title,
      subject: worker.id,
      phase: 'review',
      attempt: 1,
      status: review,
      portable: true,
      duration: 1000,
      summary: '已核对',
    }
    if (blockedBy) audit.blockedBy = blockedBy
    if (rework)
      job.steps.push(
        { ...step },
        { ...audit, status: 'blocked', returnForCorrection: true, summary: '补查换行' },
      )
    if (rework) step.attempt = audit.attempt = 2
    job.steps.push(step)
    if (review) job.steps.push(audit)
    s.jobs.unshift(job)
    learn(s, job)
    return job
  }
  return { s, o, worker, memory, run, book: () => o.books[worker.id] }
}
test('per-role cost feedback changes the next prompt, restores evidence after rework and isolates projects', () => {
  const { run, book, worker, memory } = fixture()
  for (const i of [1, 2, 3, 4]) run({ draft: { ...practice, when:['','核对导入文件','导入数据去重','导入文档缺页','导入空白输入'][i],how:'method '+i }, tokens: 800 })
  const used = memory().methods[0].id
  run({ used, tokens: 810, draft: { economy: '只读取一次，保留字节检查' } })
  assert.equal(book().history[0].economy.baseline, 800)
  assert.equal(memory().methods.length, 2)
  assert.equal(memory().feedback[0].economy, '只读取一次，保留字节检查')
  worker.effort = 'different'
  assert.equal(memory().methods.length, 4)
  worker.effort = book().history[0].effort
  run({ used, tokens: 1700 })
  assert.equal(book().history[0].economy.strategy, 'inspect')
  assert.equal(memory().methods.length, 4)
  run({ used, tokens: 700, rework: true })
  assert.equal(book().history[0].economy.strategy, 'quality')
  assert.equal(memory().methods.length, 4)
  assert.ok(memory().feedback[0].rework)
  run({ project: 'Q', tokens: 410 })
  assert.equal(book().history[0].economy.baseline, undefined)
  run({ used })
  assert.equal(book().history[0].economy.strategy, 'observe')
})
test('an organization learns only from its own history across all templates, including custom and solo', () => {
  const custom = blueprint(
    {
      roles: [
        { title: '协调人', parent: null, duty: '统筹' },
        { title: '记录员', parent: '协调人', duty: '检查' },
      ],
    },
    [],
  )
  for (const f of [
    ...['company', 'government', 'dynasty', 'military', 'blank'].map((t) => fixture(t)),
    fixture('blank', custom),
  ]) {
    const { o, s, worker, run, memory, book } = f
    assert.equal(memory().methods.length, 0)
    run({ draft: practice })
    const id = memory().methods[0].id
    assert.equal(book().methods[0].good, 0)
    run({ used: id })
    assert.equal(book().methods[0].good, Number(!!worker.parent))
    assert.equal(memory('Q').methods.length, 0)
    run({ used: id })
    assert.equal(memory('Q').methods.length, 0)
    const other = fixture()
    other.s.jobs.push(...s.jobs)
    assert.equal(learningWindows(other.s.jobs, other.o.id).current, null)
    assert.deepEqual(examplesForReview(other.s, other.o), [])
    assert.equal(other.memory().methods.length, 0)
    assert.equal(learningWindows(s.jobs, o.id, 'Q').current, null)
  }
})
test('old and new methods coexist until two follow-up tasks pass, then a regression restores the baseline', () => {
  const { run, book, memory, s, o } = fixture()
  run({ draft: practice })
  const old = memory().methods[0].id
  run({ used: old, draft: { ...practice, how: '按字节检查并核对长度', revise: old } })
  const revision = memory().methods.find((m) => m.id !== old).id
  assert.deepEqual(new Set(memory().methods.map((m) => m.id)), new Set([old, revision]))
  assert.equal(run({ used: revision, review: null }).learning.unconfirmed, 1)
  assert.equal(run({ used: revision, rework: true }).learning.unconfirmed, 1)
  assert.equal(book().methods.find((m) => m.id === revision).good, 0)
  assert.equal(run({ used: revision }).learning.promoted, 0)
  assert.equal(memory().methods.length, 2)
  const accepted=run({used:revision})
  assert.equal(accepted.learning.promoted,1)
  assert.equal(accepted.learningRefs.find(x=>x.key==='promoted').method, revision)
  assert.deepEqual(
    memory().methods.map((m) => m.id),
    [revision],
  )
  const failure = { used: revision, review: 'blocked', status: 'blocked' }
  run(failure)
  assert.equal(memory('Q').methods.length, 0)
  const restored=run(failure)
  assert.equal(restored.learning.reverted, 1)
  assert.equal(restored.learningRefs.find(x=>x.key==='reverted').method,old)
  assert.equal(restored.learningRefs.find(x=>x.key==='reuse').grade,'failed')
  assert.ok(!JSON.stringify(guidance(s.jobs,o.id,'P')).includes(revision))
  assert.deepEqual(
    memory().methods.map((m) => m.id),
    [old],
  )
  assert.equal(learningWindows(s.jobs, o.id).current.reverted, 1)
  assert.match(JSON.stringify(guidance(s.jobs, o.id, 'P')), /复用受阻/)
  assert.equal(run({ used: revision }).learning.passed, 0)
})
test('retrieval prioritizes task fit within a fixed budget and retains a counterexample', () => {
  const { run, memory, book } = fixture()
  run({ draft: practice })
  run({ draft: { ...practice, how: ' 按字节检查  ' } })
  assert.equal(book().methods.length, 1)
  const id = book().methods[0].id
  run({ used: id, review: 'blocked', status: 'blocked' })
  for (let i = 0; i < 12; i++)
    run({ draft: { when: '更新版本' + i, how: 'a'.repeat(280), verify: 'b'.repeat(280) } })
  const m = memory()
  assert.equal(m.methods[0].id, id)
  assert.ok(m.feedback.some((f) => f.outcome === 'blocked'))
  assert.equal(m.methods.length, 1)
  assert.ok(JSON.stringify(m).length <= memoryLimit)
  for(let i=0;i<8;i++) run({draft:{when:'导入第'+i+'类',how:'a'.repeat(280),verify:'b'.repeat(280)}})
  assert.equal(memory().methods.length,5)
  assert.ok(JSON.stringify(memory()).length<=memoryLimit)
  assert.equal(run({ used: 'invented' }).learning.passed, 0)
  assert.equal(run({ used: id, status: 'canceled' }).learning, undefined)
})
test('environment and dependency blocks do not retire a working method, change its reputation or generate a new candidate', () => {
  const { run, book, memory, s, o } = fixture()
  run({ draft: { ...practice, avoid: '二进制文件' } })
  const used = memory().methods[0].id
  assert.equal(memory().methods[0].avoid, '二进制文件')
  run({ used })
  run({ used })
  for (const blockedBy of ['environment', 'dependency']) {
    const job = run({
      used,
      blockedBy,
      review: 'blocked',
      status: 'blocked',
      draft: { ...practice, how: '未验证的方法' },
    })
    assert.equal(job.learning.external, 1)
    assert.equal(job.learning.unconfirmed, 1)
    assert.equal(job.learning.failed, 0)
    assert.equal(job.learning.candidates, 0)
    assert.ok(!examplesForReview(s, o).some((x) => x.job === job.id && x.phase === 'work'))
  }
  assert.equal(book().blocked, 0)
  assert.equal(book().methods[0].bad, 0)
  assert.equal(memory('Q').methods.length, 0)
  assert.equal(memory().methods[0].id,used)
})
test('review candidates must cite a retained project, unchanged duty, role and phase', () => {
  const { s, o, run, worker } = fixture()
  const j = run({ draft: practice })
  const examples = examplesForReview(s, o)
  const plan = () => ({
    methods: [{ ...practice, source: examples[0].key, role: worker.id, phase: 'work' }],
    roster: [],
  })
  const valid = plan()
  sourceMethods(valid, examples, o)
  assert.equal(valid.methods[0].reference.job, j.id)
  assert.equal(valid.methods[0].scope, 'P')
  for (const patch of [{ source: 'none' }, { phase: 'review' }, { role: o.roles[0].id }]) {
    const bad = plan()
    Object.assign(bad.methods[0], patch)
    assert.throws(() => sourceMethods(bad, examples, o), /原任务/)
  }
  worker.duty += '变更'
  assert.deepEqual(examplesForReview(s, o), [])
})

test('every template breaks ties by comparable results only, keeping checks, failures and local boundaries intact', () => {
  const custom = blueprint(
    {
      roles: [
        { title: '主持人', parent: null, duty: '统筹' },
        { title: '数据员', parent: '主持人', duty: '核对记录' },
      ],
    },
    [],
  )
  for (const { o, worker, memory } of [
    ...['company', 'government', 'dynasty', 'military', 'blank'].map((t) => fixture(t)),
    fixture('blank', custom),
  ]) {
    const methods = ['recent', 'other'].map((id, i) => ({
      ...practice,
      id,
      how: id,
      phase: 'work',
      project: 'P',
      good: 3,
      bad: 0,
      last: 6000 - i,
    }))
    const history = methods.flatMap(({ id }, i) =>
      [1, 2, 3].map((n) => ({
        phase: 'work',
        project: 'P',
        job: id + n,
        model: worker.model,
        effort: worker.effort,
        reused: id,
        grade: 'passed',
        outcome: 'done',
        taskStatus: 'done',
        seconds: i ? 8 : 10,
        tokens: i ? 80 : 100,
      })),
    )
    o.books = { [worker.id]: { duty: worker.duty, methods, history } }
    const choice = () => memory().methods[0].id
    assert.equal(choice(), 'other')
    assert.equal(methods[0].id, 'recent')
    for (const change of [
      { effort: 'other' },
      { project: 'Q' },
      { grade: 'failed' },
      { rework: true },
      { model: 'changed' },
      { tokens: null },
      { taskStatus: 'blocked' },
    ]) {
      const row = history[3]
      history[3] = { ...row, ...change }
      assert.equal(choice(), 'recent')
      history[3] = row
    }
    for (const row of history.slice(3)) row.seconds = 12
    assert.equal(choice(), 'recent')
    for (const row of history.slice(3)) row.seconds = 8
    methods[1].verify = '不同的验收标准'
    assert.equal(choice(), 'recent')
  }
})

test('clean task answers stay in the book, while transferable guidance and negative evidence reach the next worker', () => {
  const { run, book, memory } = fixture()
  run({ tokens: 800 })
  const row = book().history[0]
  row.feedback = 'earlier passing artifact'
  row.lesson = 'verify the release manifest'
  assert.equal(memory().feedback[0].lesson, row.lesson)
  assert.equal(memory().feedback[0].feedback, undefined)
  assert.equal(row.feedback, 'earlier passing artifact')
  row.grade = 'failed'
  assert.equal(memory().feedback[0].feedback, row.feedback)
  run({ tokens: 790 })
  assert.ok(memory().feedback.some((x) => x.feedback === row.feedback))
})
