import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change, claim, seed } from '../plugins/codex-council/lib/domain.mjs'
import { approachContext, saveApproach, guidanceLayers } from '../plugins/codex-council/lib/methodology.mjs'
import { pinCapabilities, candidatesFor } from '../plugins/codex-council/lib/capabilities.mjs'
import { evaluateProposals } from '../plugins/codex-council/lib/capability-review.mjs'
import { recall, learn } from '../plugins/codex-council/lib/practice.mjs'
import { projectHarness } from '../plugins/codex-council/lib/project-harness.mjs'
import { distill } from '../plugins/codex-council/lib/transfer.mjs'
import { instancePool } from '../plugins/codex-council/lib/instances.mjs'
import { assess } from '../plugins/codex-council/lib/governance.mjs'
import { pack } from '../plugins/codex-council/lib/portable.mjs'

const models = [{ name: 'test', levels: ['medium'] }]
const root = (t, close) => {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-editions-')))
  t.after(() => {
    close?.()
    rmSync(path, { recursive: true, force: true })
  })
  return path
}
function setup(s = seed(models)) {
  const o = s.orgs[0],
    r = o.roles[5],
    reviewer = o.roles[1]
  const skill = {
    id: 's1',
    project: 'A',
    phase: 'work',
    when: '提交账单',
    how: '仅本地编号 alpha',
    verify: '核对快照',
    good: 3,
    bad: 0,
    verified: 2,
    streak: 0,
    last: 1,
    version: 1,
    crossProject: true,
  }
  const b = ((o.books ??= {})[r.id] = {
    duty: r.duty,
    methodology: { text: '先检查依赖', version: 3 },
    methods: [skill],
    runs: 0,
    blocked: 0,
    seconds: 0,
    history: [],
    projects: {
      A: { methodology: { text: '仅限甲方', version: 2, phases: ['work'] } },
      B: { methodology: { text: '只读乙方', version: 1, phases: ['work'] } },
    },
  })
  const task = (id, project = 'A', harness) => {
    const j = {
      org: o.id,
      id,
      kind: 'work',
      snapshot: structuredClone(o.roles),
      revision: o.rev,
      project,
      steps: [],
      status: 'done',
      ended: Date.now(),
      outcome: 'done',
      harness,
    }
    pinCapabilities(o, j)
    return j
  }
  const delivery = (j, practice = {}, status = 'done', branch = 'one') => {
    const m = recall(o, r, j, 'work').methods.find((x) => x.id === skill.id)
    j.steps.push(
      {
        actor: r.id,
        phase: 'work',
        status: 'done',
        attempt: 1,
        branch,
        instanceId: branch,
        offered: m ? [m.id] : [],
        usedMethod: practice.used ? m : undefined,
        practice,
        duration: 100,
        summary: '业务核对',
      },
      {
        phase: 'review',
        actor: reviewer.id,
        subject: r.id,
        status,
        attempt: 1,
        branch,
        checks: { verified: '独立重放', gaps: '' },
        portable: true,
        transferPolicy: { minimum: 1, reason: '按风险和复核成本选择' },
        summary: '通过',
        duration: 100,
      },
    )
  }
  const act = (a) => change(s, { type: 'resolveCapability', org: o.id, id: r.id, rev: o.rev, ...a }, models)
  return { s, o, r, b, skill, task, delivery, act }
}
test('claims, late replicas and SQLite recovery keep role v3 and local v2, new claims use v4', async (t) => {
  let db
  const path = root(t, () => db?.close())
  db = openStore(path, models)
  const { id, actor, project } = db.update((s) => {
    const { o, r, b } = setup(s)
    const act = (a) => change(s, { org: o.id, rev: o.rev, ...a }, models)
    const project = act({
      type: 'project',
      directory: path,
      owner: r.id,
      goal: '提交账单并检查新经验',
      name: '甲方',
      interval: 0,
    })
    b.methods[0].project = project
    b.projects[project] = b.projects.A
    const id = act({ type: 'run', id: project })
    claim(s, id)
    b.methodology = { text: '改用新版', version: 4 }
    b.projects[project].methodology = { text: '已换项目版', version: 3 }
    b.methods.push({ ...b.methods[0], id: 's2', when: '新经验' })
    return { id, actor: r.id, project }
  })
  const before = db.read().jobs[0]
  const pool = instancePool(db)
  await pool.run(
    before,
    before.snapshot.find((x) => x.id === actor),
    { branch: 'two', task: '后加入' },
    new AbortController().signal,
    async () => ({ status: 'done' }),
  )
  assert.equal(db.read().jobs[0].instances[0].capabilityVersion, before.capabilityVersions[actor])
  db.close()
  db = openStore(path, models)
  db.update((s) => {
    const o = s.orgs[0],
      r = o.roles[5],
      old = s.jobs[0]
    assert.equal(old.status, 'interrupted')
    assert.equal(o.books[actor].methods[0].crossProject, false)
    const act = (a) => change(s, { org: o.id, rev: o.rev, ...a }, models)
    const resume = act({ type: 'run', id: project })
    s.jobs[0].resumeOf = id
    const a = claim(s, resume)
    assert.equal(a.learningTask, id)
    assert.deepEqual(
      guidanceLayers(o, r, a, 'work').map((x) => x.version),
      [3, 2],
    )
    assert.deepEqual(
      recall(o, r, a, 'work').methods.map((x) => x.id),
      ['s1'],
    )
    const another = act({ type: 'run', id: project })
    const fresh = claim(s, another)
    assert.deepEqual(
      guidanceLayers(o, r, fresh, 'work').map((x) => x.version),
      [4, 3],
    )
    assert.equal(recall(o, r, fresh, 'work').methods.length, 2)
    o.books[actor].methods[0].disabled = true
    assert.equal(recall(o, r, a, 'work').methods.length, 0)
    r.duty = '新的职责'
    assert.equal(approachContext(o, r, a, 'work'), '')
    assert.equal(approachContext(o, a.snapshot[5], a, 'work'), '')
  })
})
test('three scopes, actual organizational vote, withdrawal and privacy across projects', () => {
  const { s, o, r, b, task, act } = setup()
  const prior = task('first')
  const voters = o.roles.filter((x) => x.parent && x.voter)
  const j = {
    ...task('audit'),
    kind: 'audit',
    mode: 'auto',
    steps: voters.map((v, i) => ({
      actor: v.id,
      phase: i ? 'vote' : 'propose',
      role: v.title,
      summary: '已核对',
      approve: true,
    })),
  }
  const proposal = {
    text: '优先完整交付',
    sources: ['x', 'y'],
    counterexample: '无依赖',
    verified: '两次',
    phases: ['work', 'review'],
  }
  o.policy.mode = 'auto'
  assess(s, j, { keep: true, principle: proposal, reason: '交接风险' }, models)
  const a = task('a'),
    other = task('b', 'B')
  assert.deepEqual(
    guidanceLayers(o, r, prior, 'work').map((x) => x.level),
    ['岗位', '项目'],
  )
  assert.deepEqual(
    guidanceLayers(o, r, a, 'work').map((x) => x.level),
    ['组织', '岗位', '项目'],
  )
  assert.deepEqual(
    guidanceLayers(o, r, a, 'review').map((x) => x.level),
    ['组织', '岗位'],
  )
  assert.deepEqual(
    guidanceLayers(o, o.roles[4], a, 'work').map((x) => x.level),
    ['组织'],
  )
  assert.doesNotMatch(approachContext(o, r, other, 'work'), /仅限甲方/)
  assert.match(approachContext(o, r, other, 'work'), /只读乙方/)
  assert.equal(approachContext(o, r, { ...other, org: 'wrong' }, 'work'), '')
  assert.equal(recall(o, r, other, 'work').methods.length, 0)
  b.methods.push({ ...b.methods[0], id: 'pending', project: '@pending' })
  assert.equal(recall(o, r, task('b2', 'B'), 'work').methods.length, 0)
  act({ type: 'decidePrinciple', operation: 'undo', proposal: o.principles.reviews[0].id })
  assert.doesNotMatch(approachContext(o, r, task('new'), 'work'), /优先完整交付/)
})
test('stale edit preserved, failed or self review cannot approve, valid replay can apply and roll back', () => {
  const { o, r, b, task, delivery, act } = setup()
  const x = task('x'),
    y = task('y')
  const submit = (j, text) => {
    delivery(j)
    saveApproach(
      o,
      j,
      r,
      { version: 2, value: { text, source: '1' }, sources: new Map([['1', { step: 1 }]]) },
      b,
    )
  }
  submit(x, '先验证主路径')
  submit(y, '先验证异常路径')
  const row = b.reviews[0]
  assert.equal(b.projects.A.methodology.text, '先验证主路径')
  const replay = task('replay')
  delivery(replay)
  const offered = candidatesFor(o, r, replay)
  const answer = [
    { id: row.id, revision: row.revision, choice: 'adopt', reason: '独立重放发现遗漏', step: '1' },
  ]
  const resolve = (operation, revision = row.revision) => act({ proposal: row.id, revision, operation })
  assert.throws(() => resolve('apply'))
  replay.steps[1].status = 'blocked'
  evaluateProposals(o, replay, r, answer, offered)
  assert.equal(row.state, 'pending')
  replay.steps[1].status = 'done'
  evaluateProposals(o, replay, r, answer, offered)
  assert.equal(row.state, 'evaluated')
  assert.throws(() => resolve('apply', 1))
  resolve('apply')
  assert.equal(b.projects.A.methodology.text, '先验证异常路径')
  resolve('undo')
  assert.equal(b.projects.A.methodology.text, '先验证主路径')
  assert.equal(b.projects.A.methodology.version, 5)
  resolve('retry')
  resolve('reject')
  assert.equal(row.state, 'rejected')
})
test('sibling edits merge distinct procedures, retain conflicting suggestions and score once per task', () => {
  const { o, r, b, task, s, delivery } = setup()
  const first = task('one'),
    second = task('two')
  const p = { when: '提交账单', how: '先写入', verify: '行数', revise: 's1' }
  delivery(first, p)
  delivery(second, { ...p, how: '禁止写入' })
  delivery(second, { ...p, how: '禁止写入' }, 'done', 'second')
  delivery(second, { when: '发布文档', how: '清点页码', verify: '目录一致' }, 'done', 'third')
  learn(s, first)
  learn(s, second)
  assert.equal(b.methods.filter((x) => x.previous === 's1').length, 1)
  assert.ok(b.methods.some((m) => m.when === '发布文档'))
  assert.equal(b.reviews.length, 1)
  assert.deepEqual(
    b.reviews[0].origins.map((x) => x.instance),
    ['one', 'second'],
  )
  assert.ok(b.reviews[0].origins.every((x) => x.base === first.capabilityVersions[r.id]))
  const next = task('next')
  delivery(next, { used: 's1' })
  delivery(next, { used: 's1' }, 'done', 'two')
  learn(s, next)
  const resumed = task('resume')
  resumed.learningTask = next.id
  delivery(resumed, { used: 's1' })
  learn(s, resumed)
  assert.equal(b.methods.find((m) => m.id === 's1').good, 4)
  assert.equal(recall(o, r, task('unrelated', 'B'), 'work').methods.length, 0)
})

test('only distilled content reaches an explicitly selected matching trial. A failed transfer does not disable the source', (t) => {
  const { o, s, b, r, skill, act, task, delivery } = setup()
  const base = root(t)
  const contract = (name, facts, exclude = []) => {
    const file = join(base, name, 'sinan.harness.json')
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        checks: { interaction: '要求独立核验' },
        capabilities: { facts, trials: true, exclude },
      }),
    )
    return projectHarness(join(base, name))
  }
  for (const id of ['A', 'B', 'C']) {
    const directory = join(base, id)
    mkdirSync(directory)
    s.projects.push({ org: o.id, id, name: '组织专属代号' + id, directory, write: true })
  }
  const facts = ['db:sqlite', 'env:local']
  const ha = contract('A', facts),
    hb = contract('B', facts)
  contract('C', ['db:mysql'])
  const clean = {
    principle: '优先确认事务边界',
    when: '事务失败',
    how: '检查回滚',
    avoid: '只读副本',
    verify: '断言余额不变',
    requires: ['db:sqlite'],
    excludes: ['db:mysql'],
    write: false,
  }
  const original = task('source', 'A', ha)
  assert.equal(distill(original, { ...clean, how: '组织专属代号A' }, s.projects), undefined)
  assert.equal(distill(original, { ...clean, how: '/tmp/private' }, s.projects), undefined)
  delivery(original, { used: skill.id, transfer: distill(original, clean, []) })
  learn(s, original)
  assert.ok(skill.share?.source.review.length)
  const target = (id, op = 'trial') =>
    act({
      type: 'transferSkill',
      target: id,
      operation: op,
      method: skill.id,
      share: skill.share.id,
      grant: skill.share.targets[id]?.grant || '',
    })
  const read = (j) => recall(o, r, j, 'work').methods
  assert.equal(read(task('before', 'B', hb)).length, 0)
  assert.throws(() => target('C'), /适用条件/)
  target('B')
  delete b.projects.B
  const trial = task('test', 'B', hb)
  assert.match(approachContext(o, r, trial, 'work'), /优先确认事务边界/)
  assert.equal(read(trial)[0].candidate, true)
  assert.doesNotMatch(JSON.stringify(read(trial)), /alpha|专属代号|original|source|甲方/)
  assert.equal(read(task('unknown', 'B')).length, 0)
  const mismatch = task('denied', 'B', contract('B', facts, ['db:sqlite']))
  assert.equal(read(mismatch).length, 0)
  assert.ok(mismatch.capabilityOmissions.length)
  contract('B', facts)
  const unproven = task('unproven', 'B', hb)
  delivery(unproven, { used: skill.id })
  unproven.steps[1].checks.verified = ''
  learn(s, unproven)
  assert.equal(skill.share.targets.B.passes.length, 0)
  delivery(trial, { used: skill.id })
  delivery(trial, { used: skill.id }, 'done', 'second')
  learn(s, trial)
  assert.equal(skill.share.targets.B.passes.length, 1)
  assert.equal(read(trial)[0].candidate, true)
  const enabled = task('good', 'B', hb)
  assert.equal(read(enabled)[0].candidate, false)
  assert.equal(read(enabled)[0].how, clean.how)
  target('B', 'withdraw')
  assert.equal(read(enabled).length, 0)
  target('B')
  assert.equal(read(enabled).length, 0)
  const failed = task('failed', 'B', hb)
  delivery(failed, { used: skill.id }, 'blocked')
  learn(s, failed)
  assert.equal(skill.share.targets.B.state, 'withdrawn')
  assert.equal(read(task('next', 'A', ha))[0].how, '仅本地编号 alpha')
  assert.equal(skill.bad, 0)
  assert.doesNotMatch(JSON.stringify(pack(s, o.id)), /独立重放|仅限甲方|只读乙方|db:sqlite|拒绝迁移/)
})

test('an unassigned draft requires an explicit project and does not move after binding', () => {
  const { o, r, b, s, task, act } = setup()
  s.projects.push({ org: o.id, id: 'B', name: 'B' })
  b.methods.push({ ...b.methods[0], id: 'draft', project: '@pending', candidate: true })
  const old = task('old', 'B')
  const bind = (project) => act({ type: 'bindSkill', method: 'draft', project })
  assert.throws(() => bind('other'))
  bind('B')
  assert.throws(() => bind('B'))
  assert.equal(recall(o, r, old, 'work').methods.length, 0)
  const fresh = recall(o, r, task('fresh', 'B'), 'work').methods
  assert.equal(fresh.length, 1)
  assert.equal(fresh[0].candidate, true)
  assert.equal(fresh[0].id, 'draft')
})
test('replaying a competing skill revision retires just its sibling, undo restores that trial', () => {
  const { s, o, r, b, task, delivery, act } = setup()
  const x = task('one'),
    y = task('two')
  const p = { when: '提交账单', how: '先写入', verify: '行数', revise: 's1' }
  delivery(x, p)
  delivery(y, { ...p, how: '禁止写入' })
  learn(s, x)
  learn(s, y)
  const replay = task('valid')
  delivery(replay)
  const offered = candidatesFor(o, r, replay)
  const row = b.reviews[0]
  evaluateProposals(
    o,
    replay,
    r,
    [{ id: row.id, revision: row.revision, step: '1', choice: 'adopt', reason: '独立复验' }],
    offered,
  )
  const run = (operation) => act({ proposal: row.id, revision: row.revision, operation })
  const trials = () => b.methods.filter((x) => !x.disabled && x.previous === 's1').map((x) => x.how)
  run('apply')
  assert.deepEqual(trials(), ['禁止写入'])
  run('undo')
  assert.deepEqual(trials(), ['先写入'])
})
