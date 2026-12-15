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
import { learningWindows, guidance } from '../plugins/codex-council/lib/learning.mjs'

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
    assert.equal(memory('Q').methods.length, Number(!!worker.parent))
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
  assert.equal(run({ used: revision }).learning.promoted, 1)
  assert.deepEqual(
    memory().methods.map((m) => m.id),
    [revision],
  )
  const failure = { used: revision, review: 'blocked', status: 'blocked' }
  run(failure)
  assert.equal(memory('Q').methods.length, 0)
  assert.equal(run(failure).learning.reverted, 1)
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
  assert.equal(m.methods.length, 5)
  assert.ok(JSON.stringify(m).length <= memoryLimit)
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
  assert.equal(memory('Q').methods.length, 1)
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
