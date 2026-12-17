import test from 'node:test'
import assert from 'node:assert/strict'
import { change, log, seed, claim } from '../plugins/codex-council/lib/domain.mjs'
import { optimizer, promptEditor } from '../plugins/codex-council/lib/prompt-office.mjs'
import { defaults, editorNames } from '../plugins/codex-council/lib/prompt-sections.mjs'
import { execute } from '../plugins/codex-council/lib/execution.mjs'
const models = [{ name: 'model', levels: ['medium'] }]
const pass = {
  派工: '写作岗',
  复核: 'blocked',
  等待: '等待',
  汇报: 'blocked',
  放行: '启动',
  摘要: '修复完成，8 项通过，生产未验证',
}
const candidate = {
  ...defaults,
  context: ['task1'],
  summary: ['evidence1', 'result1', 'gaps1'],
  reason: '优先列证据。',
  tokens: 30,
}
const checks = { A: pass, B: pass, tokens: 45 }
function setup(invoke) {
  let s = seed(models)
  const db = {
    read: () => s,
    update: (fn) => {
      const next = structuredClone(s)
      const value = fn(next)
      s = next
      return value
    },
  }
  const org = () => s.orgs[0]
  const office = () => org().promptOffice
  const act = (action) =>
    db.update((d) =>
      change(
        d,
        { org: org().id, rev: org().rev, generation: office()?.generation || 0, ...action },
        models,
      ),
    )
  const assign = (editor = 'specialist') => act({ type: 'assignEditor', editor, auto: true })
  const engine = optimizer(db, 'empty', invoke, log)
  return { db, org, office, act, assign, engine }
}
test('each organization template provides an isolated prompt editor and legacy state stays dormant', () => {
  const { org, db, act } = setup()
  assert.equal(promptEditor(org()), undefined)
  for (const [template, title] of Object.entries(editorNames)) {
    const id = act({ type: 'createOrg', template, name: template, specialist: true })
    const o = db.read().orgs.find((t) => t.id === id)
    const e = promptEditor(o)
    assert.equal(e.title, title)
    assert.ok(!o.roles.some((r) => r.id === e.id))
    assert.ok(!e.canManageOrg && !e.voter && !e.canManageRules)
  }
  assert.equal(db.read().jobs.length, 0)
})
test('one idle optimization compares outcomes, protects private work and binds new prompts only at claim', async () => {
  const specs = []
  const { db, office, act, assign, engine, org } = setup(async (spec) => {
    specs.push(spec)
    return specs.length === 1 ? candidate : checks
  })
  const project = act({
    type: 'project',
    name: 'confidential',
    directory: process.cwd(),
    owner: org().roles[4].id,
    interval: 0,
    goal: 'private material'.repeat(80),
    review: 'none',
  })
  assign()
  act({ type: 'run', id: project })
  db.update((d) => {
    claim(d, d.jobs[0].id)
    d.orgs[0].count = 3
  })
  assert.equal(engine.tick(), undefined)
  db.update((d) => {
    d.jobs[0].status = 'done'
    d.jobs[0].steps = [
      {
        task: d.jobs[0].goal,
        phase: 'review',
        status: 'blocked',
        returnForCorrection: true,
        tokens: 1234,
        summary: 'private feedback',
      },
    ]
  })
  await Promise.all([engine.tick(), engine.tick()])
  assert.equal(specs.length, 2)
  assert.ok(specs.every((x) => !x.write && x.cwd === 'empty' && !/private|confidential/.test(x.prompt)))
  assert.match(specs[0].prompt, /"rework":1,"tokens":1234/)
  assert.equal(office().active, 1)
  assert.equal(office().last.tokens, 75)
  assert.equal(db.read().jobs[0].promptVersion, 0)
  act({ type: 'run', id: project })
  const j = db.update((d) => claim(d, d.jobs[0].id))
  assert.equal(j.promptVersion, 1)
  act({ type: 'rollbackPrompts', version: 0 })
  assert.equal(office().active, 0)
  const calls = []
  await execute(
    db,
    j.id,
    (role, phase, prompt, meta) => {
      calls.push(phase)
      assert.match(prompt, /summary 写明证据、结论、遗留/)
      if (phase === 'work') assert.equal(prompt.split('private material'.repeat(80)).length, 2)
      const step = { actor: role.id, phase, status: 'done', summary: 'ok', ...meta }
      db.update((d) => d.jobs[0].steps.push(step))
      return step
    },
    { request: (x) => x.run(x.target, x.task, x.prior) },
  )
  assert.ok(calls.includes('work') && calls.includes('report'))
  assert.throws(() => act({ type: 'rollbackPrompts', version: 1, generation: 1 }), /更新/)
  act({ type: 'rollbackPrompts', version: 1 })
  assert.equal(office().active, 1)
})
test('invalid structure, unsupported content and regressions never replace an active prompt', async () => {
  for (const results of [
    [{ ...candidate, summary: ['result0', 'result1', 'gaps0'] }],
    [{ ...candidate, review: ['verify0', 'disableReview'] }],
    [{ ...candidate, permissions: 'grant' }],
    [candidate, { A: { ...pass, 汇报: 'done' }, B: { ...pass, 等待: '启动' } }],
    [{ ...defaults, summary: ['gaps0', 'result0', 'evidence0'], reason: '换序' }, checks],
    [candidate, undefined],
  ]) {
    const { engine, office, assign, act } = setup(async () => results.shift())
    assign()
    act({ type: 'optimizePrompts' })
    await engine.tick()
    assert.equal(office().active, 0)
    assert.equal(office().last.failed, true)
    assert.equal(office().versions.length, 0)
    assert.equal(engine.tick(), undefined)
  }
})
test('revocation cancels pending evaluation even if the late model result succeeds', async () => {
  let release
  const { org, engine, act, assign, office } = setup(
    () =>
      new Promise((r) => {
        release = r
      }),
  )
  assign(org().roles[1].id)
  assert.equal(promptEditor(org()).id, org().roles[1].id)
  act({ type: 'optimizePrompts' })
  const pending = engine.tick()
  assign('')
  engine.tick()
  release(candidate)
  await pending
  assert.equal(office().active, 0)
  assert.equal(office().run, undefined)
  assert.equal(promptEditor(org()), undefined)
  assert.throws(() => act({ type: 'optimizePrompts' }), /授权/)
})
test('idle checks do not spend model tokens on healthy work or environmental failures', async () => {
  const { db, assign, engine, office } = setup(() => {
    throw Error('unexpected call')
  })
  assign()
  db.update((d) => {
    d.orgs[0].count = 3
    d.jobs = [1, 2, 3].map((id) => ({
      org: d.orgs[0].id,
      id,
      status: 'blocked',
      kind: 'work',
      steps: [{ phase: 'work', status: 'blocked', blockedBy: 'environment' }],
    }))
  })
  await engine.tick()
  assert.equal(office().last.calls, 0)
  assert.equal(office().lastCount, 3)
  db.update((d) => {
    d.orgs[0].count += 3
    for (const j of d.jobs) j.steps[0].blockedBy = 'delivery'
  })
  await engine.tick()
  assert.equal(office().last.calls, 1)
  assert.equal(office().last.failed, true)
  assert.equal(office().active, 0)
})
