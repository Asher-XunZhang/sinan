import { recordCollaboration, advice } from '../plugins/codex-council/lib/collaboration.mjs'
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
  交接: '核对新版本',
  回执: '先查回执',
  资料: '列为待验证',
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
  act({ type: 'optimizePrompts' })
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

function deliveries(
  org,
  { second = 'qa-private', missing = false, project = 'p-private', config = 'cfg-private' } = {},
) {
  return [1, 2, 3].map((n) => {
    const reviewer = n === 2 ? second : 'qa-private'
    const work = (attempt) => ({
      phase: 'work',
      actor: 'worker-private',
      branch: '1.1',
      status: 'done',
      attempt,
      tokens: 120,
      summary: 'private work',
    })
    const check = (attempt, failed) => ({
      phase: 'review',
      actor: reviewer,
      subject: 'worker-private',
      branch: '1.1',
      status: failed ? 'blocked' : 'done',
      blockedBy: failed ? 'delivery' : 'none',
      returnForCorrection: failed,
      attempt,
      tokens: 80,
      checks: failed ? { gaps: 'private gap' } : { verified: 'private evidence', method: 'private method' },
    })
    const job = {
      id: String(n),
      kind: 'work',
      org,
      status: 'done',
      ended: 4 - n,
      goal: 'private goal',
      contextKey: n === 2 ? config : 'cfg-private',
      project: n === 2 ? project : 'p-private',
      steps: n === 3 ? [work(1), check(1, false)] : [work(1), check(1, true), work(2), check(2, false)],
      dialogue: missing && n === 1 ? [{ kind: 'order', status: 'missed', at: 100 }] : [],
    }
    recordCollaboration(job)
    return job
  })
}
test('automatic diagnosis distinguishes repeated handoffs from unrelated returns and missing receipts', async () => {
  for (const [opts, pairs, uncertain, active] of [
    [{}, 1, 0, 1],
    [{ second: 'different-private' }, 2, 0, 0],
    [{ missing: true }, 1, 1, 0],
    [{ project: 'other-private' }, 2, 0, 0],
    [{ config: 'other-private' }, 2, 0, 0],
  ]) {
    const calls = []
    const h = setup(async (s) => {
      calls.push(s)
      return calls.length === 1
        ? { ...defaults, summary: candidate.summary, reason: '调整证据顺序' }
        : checks
    })
    h.assign()
    h.db.update((s) => {
      const o = s.orgs[0]
      o.count = 3
      s.jobs = deliveries(o.id, opts)
    })
    await h.engine.tick()
    const { last } = h.office()
    // This candidate only shortens the summary. The signal earns a test,
    // not automatic promotion for tying the original on quality.
    assert.equal(h.office().active, 0)
    if (active) {
      assert.equal(h.office().trials[0].accepted, false)
      assert.equal(last.metrics.delivery.reworked, 2)
      assert.equal(last.metrics.delivery.metered, 0)
    }
    assert.equal(last.metrics.handoffs.pairs, pairs)
    assert.equal(last.metrics.handoffs.uncertain, uncertain)
    assert.equal(last.metrics.handoffs.recovered, 2 - uncertain)
    assert.equal(last.metrics.handoffs.recurring, active)
    assert.deepEqual(last.metrics.repeated, [])
    assert.equal(calls.length, active * 2)
    if (uncertain) assert.match(last.message, /回执/)
    for (const spec of calls) {
      assert.doesNotMatch(spec.prompt, /private/)
      assert.equal(spec.networkAccess, false)
      assert.equal(spec.write, false)
    }
  }
})
test('delivery feedback cannot automatically rewrite review clauses', async () => {
  const h = setup(async () => ({ ...defaults, review: ['verify1', 'method1'], reason: '改复核' }))
  h.assign()
  h.db.update((s) => {
    s.orgs[0].count = 3
    s.jobs = deliveries(s.orgs[0].id)
  })
  await h.engine.tick()
  assert.equal(h.office().active, 0)
  assert.equal(h.office().last.calls, 1)
  assert.equal(h.office().last.failed, true)
  assert.equal(h.office().trials, undefined)
})
test('the optimizer remembers rejected plans, filters evaluator changes and excludes reasons and answers', async () => {
  const fail = { ...pass, 回执: '直接重放' }
  const specs = []
  const h = setup(async (s) => {
    specs.push(s)
    return s.outputSchema.properties.A ? { A: fail, B: fail } : { ...candidate, reason: 'private reason' }
  })
  h.assign()
  for (let i = 0; i < 26; i++) {
    h.act({ type: 'optimizePrompts' })
    await h.engine.tick()
  }
  assert.equal(h.office().trials.length, 24)
  assert.equal(h.office().versions.length, 0)
  const history = JSON.parse(specs[2].prompt.split('\n').at(-1)).history
  assert.equal(history.length, 1)
  assert.equal(history[0].score, 8)
  assert.deepEqual(history[0].misses, ['回执'])
  assert.deepEqual(history[0].plan.summary, candidate.summary)
  assert.doesNotMatch(specs[2].prompt, /private|直接重放|先查回执/)
  h.act({ type: 'assignEditor', editor: 'specialist', agent: 'dsh', model: '', effort: '' })
  h.act({ type: 'optimizePrompts' })
  await h.engine.tick()
  assert.deepEqual(JSON.parse(specs.at(-2).prompt.split('\n').at(-1)).history, [])
})
test('invalid baseline answers cannot promote a same-length alternative', async () => {
  const h = setup(async (s) =>
    s.outputSchema.properties.A
      ? { A: pass, B: undefined }
      : { ...defaults, summary: ['evidence0', 'result0', 'gaps0'], reason: '换序' },
  )
  h.assign()
  h.act({ type: 'optimizePrompts' })
  await h.engine.tick()
  assert.equal(h.office().active, 0)
  assert.equal(h.office().trials, undefined)
  assert.ok(h.office().last.failed)
})
test('proactive handoff advice stays within comparable tasks and expires with clean delivery', () => {
  const [past, other, clean] = deliveries('org')
  const current = { ...past, id: 'current' }
  const hint = (jobs, role = 'worker-private') => advice({ jobs }, {}, current, { id: role }, 'work')
  assert.deepEqual(hint([past]), { sources: [past.id], data: { 同类交付曾退回: true } })
  assert.equal(hint([past], 'qa-private'), undefined)
  assert.equal(hint([{ ...other, contextKey: 'other' }]), undefined)
  assert.equal(hint([{ ...other, org: 'other' }]), undefined)
  assert.equal(hint([{ ...other, project: 'other' }]), undefined)
  assert.equal(hint([{ ...clean, ended: 8 }, past]), undefined)
  assert.equal(hint(deliveries('org', { missing: true })), undefined)
})

test('automatic exact de-duplication spends only the evaluation turn and counts all delivery costs', async () => {
  for (const ok of [true, false]) {
    const calls = []
    const h = setup(async (spec) => {
      calls.push(spec)
      const failed = { ...pass, 复核: 'done' }
      return ok ? checks : { A: failed, B: failed, tokens: 45 }
    })
    h.assign()
    h.db.update((s) => {
      const o = s.orgs[0]
      o.count = 3
      const goal = 'private goal '.repeat(100)
      s.jobs = ['done', 'done', 'blocked'].map((status, i) => ({
        id: String(i),
        org: o.id,
        kind: 'work',
        status,
        goal,
        steps: [
          { phase: 'work', task: goal, tokens: 120, status },
          { phase: 'review', tokens: 80, status },
        ],
        reflections: [{ tokens: 45 }, { local: true }],
        learning: { tokens: 245 },
      }))
    })
    await h.engine.tick()
    const { last, active, versions } = h.office()
    assert.equal(calls.length, 1)
    assert.doesNotMatch(calls[0].prompt, /private goal/)
    assert.ok(calls[0].outputSchema.properties.A)
    assert.equal(last.tokens, 45)
    assert.deepEqual(last.metrics.delivery, { done: 2, reworked: 0, metered: 3, tokens: 735 })
    assert.equal(active, ok ? 1 : 0)
    if (ok) assert.deepEqual(versions[0].plan, { ...defaults, context: ['task1'] })
  }
})
