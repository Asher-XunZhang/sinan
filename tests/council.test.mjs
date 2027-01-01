import test from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  change,
  claim,
  nextJob,
  queueReason,
  finish,
  schedule,
  chain,
  pending,
} from '../plugins/codex-council/lib/domain.mjs'
import { recoveryDecision } from '../plugins/codex-council/lib/rework.mjs'
import { attachment } from '../plugins/codex-council/lib/attachment.mjs'
import { pathToFileURL } from 'node:url'
import { symlinkSync, readdirSync } from 'node:fs'
import { turnParams } from '../plugins/codex-council/lib/sessions.mjs'
import { applyRoleReply, intakeMemory, roleRequest } from '../plugins/codex-council/lib/intent.mjs'
import { partialField, streamsFor } from '../plugins/codex-council/lib/replies.mjs'
import { decideTeam } from '../plugins/codex-council/lib/team.mjs'
import { confer } from '../plugins/codex-council/lib/meeting.mjs'
import { arbitrate } from '../plugins/codex-council/lib/arbitration.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { assess, flushDecisions, prepare, seats } from '../plugins/codex-council/lib/governance.mjs'
import { decisionFacts } from '../plugins/codex-council/lib/decision.mjs'
import { preparationFor } from '../plugins/codex-council/lib/lineage.mjs'
import { timeline, projectBuckets } from '../ui/history.mjs'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { parse } from 'yaml'
import { blueprint } from '../plugins/codex-council/lib/blueprint.mjs'
import { example, organization } from '../plugins/codex-council/lib/templates.mjs'
import { fillRanks, refreshTree, loadTree } from '../plugins/codex-council/lib/relations.mjs'
import { confirmOrder, relayOrders } from '../plugins/codex-council/lib/handoff.mjs'
import { recall, reflectionGroups, responseMemory } from '../plugins/codex-council/lib/practice.mjs'
const models = [
  { name: 'model-a', levels: ['medium', 'high'] },
  { name: 'model-b', levels: ['medium'] },
]
const done = { status: 'done', summary: 'checked' }
test('project sources reach review independently and enter the role book only as a trial', async (t) => {
  const h = harness(t)
  const url = 'https://example.org/spec'
  const note = { url, scope: 'v2 §3', finding: '按新字段核对结果' }
  const p = h.project({ network: 'on', review: 'parent', write: true })
  let reviewer, reflection
  h.start(
    async (spec) => {
      if (spec.phase === 'work')
        return {
          ...done,
          research: [note, { ...note, url: url + '?utm_source=repeat' }],
          evidence: { source: 'fixture', verified: '两次本地对照', gaps: '' },
        }
      if (spec.phase === 'review') reviewer = spec.prompt
      return done
    },
    undefined,
    async (spec, steps) => ({
      entries: steps.map((x) => {
        if (x.phase === 'work') reflection = spec.prompt
        return {
          step: x.step,
          lesson: 'checked',
          next: 'repeat',
          ...(x.参考资料 ? { when: '校验版本', how: '先核对字段定义', verify: '重放正反例' } : {}),
        }
      }),
    }),
  )
  h.enqueue(p)
  await h.drain()
  const j = h.state().jobs[0]
  assert.equal(j.status, 'done', j.message)
  const worker = j.steps.find((x) => x.phase === 'work')
  assert.deepEqual(worker.research, [note])
  assert.ok(reviewer.includes(url))
  assert.ok(!reviewer.includes(note.finding))
  assert.ok(reflection.includes(note.finding) && reflection.includes('两次本地对照'))
  const [candidate] = h.org().books[worker.actor].methods
  assert.equal(candidate.good, 0)
  assert.equal(candidate.candidate, true)
  assert.equal(candidate.project, p)
  assert.deepEqual(candidate.origin.evidence.references, [{ url, scope: note.scope }])
})

test('unverified external findings cannot become skills through the ordinary reflection fallback', async (t) => {
  const h = harness(t)
  const p = h.project({ network: 'on', review: 'parent', write: true })
  h.start(
    async ({ phase }) =>
      phase === 'work'
        ? {
            ...done,
            research: [{ url: 'https://example.org/v3', scope: 'v3', finding: '建议迁移' }],
            evidence: { source: 'v3', verified: '只核对了说明', gaps: '没有实际迁移' },
          }
        : done,
    undefined,
    async (spec, steps) => ({
      entries: steps.map((x) => ({
        step: x.step,
        lesson: '文档有待核实',
        next: '复查',
        ...(x.phase === 'work' ? { when: '升级', how: '按新版迁移', verify: '比较数据' } : {}),
      })),
    }),
  )
  h.enqueue(p)
  await h.drain()
  const j = h.state().jobs[0]
  const step = j.steps.find((x) => x.phase === 'work')
  assert.ok(step.research?.length)
  assert.equal(h.org().books[step.actor].methods.length, 0)
})

for (const mode of ['omitted', 'included']) {
  test('verified literal crosses the feed boundary: ' + mode, async (t) => {
    const h = harness(t)
    const p = h.project({ goal: '最终汇报原样保留核对值', write: true, review: 'parent' })
    let request = ''
    const first = 'a'.repeat(64)
    h.start(async ({ phase, prompt }) => {
      if (phase === 'work') return { ...done, summary: 'w'.repeat(5960) + first }
      if (phase === 'review') return { ...done, carry: first }
      if (phase === 'report') {
        request = prompt
        return { ...done, summary: mode === 'included' ? first : 'missing' }
      }
      return done
    })
    h.enqueue(p)
    await h.drain()
    const j = h.state().jobs[0]
    assert.equal(j.steps.find((x) => x.phase === 'review').carry, first)
    assert.ok(request.includes(JSON.stringify([first])))
    assert.equal(j.status, mode === 'included' ? 'done' : 'blocked', j.message)
  })
}

function harness(t, inspectCriteria) {
  const dir = realpathSync(mkdtempSync(tmpdir() + '/sinan-test-'))
  let db = openStore(dir, models),
    q
  t.after(async () => {
    if (q) await q.stop()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const state = () => db.read(),
    org = () => state().orgs[0],
    update = (fn) => db.update(fn)
  const act = (a) => update((s) => change(s, { org: org().id, rev: org().rev, ...a }, models))
  const project = (opts = {}) =>
    act({
      type: 'project',
      name: 'sample',
      owner: org().roles[4].id,
      directory: dir,
      interval: 0,
      goal: 'check',
      ...opts,
    })
  const enqueue = (id) => act({ type: 'run', id })
  const start = (run, history, reflect, discussion) =>
    (q = scheduler(
      db,
      dir,
      async (spec, signal, notify) => {
        if (spec.phase === 'criteria') {
          inspectCriteria?.(spec)
          assert.equal(spec.write, false)
          assert.equal(spec.networkAccess, false)
          assert.notEqual(spec.cwd, dir)
          return {
            criteria: Object.fromEntries(
              Object.keys(spec.outputSchema.properties.criteria.properties).map((key) => [
                key,
                { required: true, test: '验证 ' + key },
              ]),
            ),
          }
        }
        if (spec.phase === 'review' && spec.outputSchema.properties.coverage) {
          const result = await run(spec, signal)
          return {
            checks: { mode: 'full', method: '独立验证', verified: result.summary, gaps: '' },
            coverage: Object.fromEntries(
              Object.keys(spec.outputSchema.properties.coverage.properties).map((key) => [
                key,
                { status: 'pass', evidence: key + ' 复现' },
              ]),
            ),
            ...result,
          }
        }
        if (spec.phase !== 'reflect') return run(spec, signal, notify)
        const j = state().jobs.find((j) => j.id === spec.jobId)
        const steps = reflectionGroups(state(), j, j.outcome).get(spec.role.id)
        if (reflect) return reflect(spec, steps, signal)
        return { entries: steps.map((x) => ({ step: x.step, lesson: 'evidence', next: 'check' })) }
      },
      models,
      history,
      discussion,
    ))
  const drain = async () => {
    q.tick()
    for (let i = 0; i < 200 && state().jobs.some(pending); i++) await sleep(5)
    assert.ok(state().jobs.every((x) => !pending(x)))
    assert.ok(
      !state().jobs.some((x) => x.status === 'failed'),
      state().jobs.find((x) => x.status === 'failed')?.message,
    )
  }
  return {
    dir,
    state,
    org,
    act,
    project,
    enqueue,
    start,
    update,
    drain,
    reset: () => {
      db.close()
      db = openStore(dir, models)
    },
  }
}
test('old company default and copies migrate once without merging records or renaming custom organizations', (t) => {
  const h = harness(t),
    old = '\u661f\u6cb3\u79d1\u6280',
    org = h.org()
  const add = (name) => h.act({ type: 'createOrg', template: 'company', name })
  add(old + ' · 副本 2')
  add(old + '分部')
  add('Agent公司')
  h.update((s) => {
    s.orgs[0].name = old
    delete s.companyNameMigrated
  })
  h.reset()
  assert.equal(h.org().id, org.id)
  assert.deepEqual(h.org().roles, org.roles)
  assert.equal(h.org().name, 'Agent公司 · 副本 2')
  assert.equal(h.state().orgs[1].name, 'Agent公司 · 副本 3')
  assert.equal(h.state().orgs[2].name, old + '分部')
  assert.equal(h.state().orgs[3].name, 'Agent公司')
  h.act({ type: 'rename', name: old })
  h.reset()
  assert.equal(h.org().name, old)
  const bundle = pack(h.state(), org.id)
  const id = h.act({ type: 'importOrg', bundle })
  assert.equal(h.state().orgs.find((x) => x.id === id).name, 'Agent公司 · 副本 2')
})
test('the user can edit the executive title, model and effort without rewriting active assignments', (t) => {
  const h = harness(t),
    root = h.org().roles[0]
  assert.equal(h.org().name, 'Agent公司')
  const job = h.enqueue(h.project())
  h.update((s) => claim(s, job))
  const config = {
    type: 'executiveModel',
    id: root.id,
    title: '  总负责人  ',
    model: 'model-b',
    effort: 'medium',
  }
  for (const extra of [
    { duty: 'new' },
    { parent: 'new' },
    { canManageOrg: false },
    { title: '   ' },
    { title: h.org().roles[1].title },
    { title: '名'.repeat(37) },
    { pinned: false },
    { voter: true },
    { id: h.org().roles[1].id },
    { effort: 'high' },
  ])
    assert.throws(() => h.act({ ...config, ...extra }))
  const rev = h.org().rev
  h.act(config)
  assert.equal(h.org().rev, rev + 1)
  const renamed = { ...root, title: '总负责人', model: 'model-b', effort: 'medium' }
  assert.deepEqual(h.org().roles[0], renamed)
  const { title, ...legacy } = config
  h.act(legacy)
  assert.deepEqual(h.org().roles[0], renamed)
  assert.equal(h.org().rev, rev + 1)
  assert.deepEqual(h.state().jobs[0].snapshot[0], root)
  assert.throws(() => h.act({ ...config, rev }), /刷新/)
})
test('attachments resolve under their job, keep paths and never overwrite an existing file', async (t) => {
  const h = harness(t),
    other = harness(t),
    org = h.org().id,
    job = h.enqueue(h.project())
  const get = (href, params = {}) => attachment(h.state(), { org, job, href, ...params })
  const name = '交付 说明.md',
    path = join(h.dir, name)
  writeFileSync(path, '## 内容')
  for (const href of [path, pathToFileURL(path).href, encodeURI(name) + '#L1', name + ':2:5']) {
    assert.equal((await get(href)).text, '## 内容')
  }
  await assert.rejects(get(name, { imageOnly: true }), /图片/)
  await assert.rejects(
    get(name, { org: h.act({ type: 'createOrg', name: '另一个', template: 'company' }) }),
    /当前组织/,
  )
  const dest = other.dir
  const { saved } = await get(name, { directory: dest })
  assert.equal(readFileSync(saved, 'utf8'), '## 内容')
  await assert.rejects(get(name, { directory: dest }), /同名/)
  symlinkSync(dest, join(h.dir, 'elsewhere'), 'junction')
  await assert.rejects(get('elsewhere/' + name), /可见目录/)
  await assert.rejects(get('../' + name), /可见目录/)
  await assert.rejects(get(saved), /当前项目/)
  await assert.rejects(get('.env'), /可见目录/)
  writeFileSync(join(h.dir, '包.zip'), Buffer.from([0, 1, 2]))
  assert.ok((await get('包.zip')).notice)
})
test('receiver checks intent, evidence, capabilities and withdrawal before creating a job', (t) => {
  const h = harness(t),
    [root, member] = h.org().roles
  function send(actor, text) {
    const a = { type: 'roleMessage', actor, org: h.org().id, text }
    const id = h.act(a)
    return {
      id,
      reply: (evidence = text) =>
        h.update((s) => applyRoleReply(s, a, id, { route: 'structure', evidence })),
    }
  }
  send(root.id, '要不要合并两岗？').reply()
  assert.equal(h.org().dialogue[0].route, 'answer')
  assert.throws(() => send(member.id, '新增岗位').reply(), /不可用/)
  const explicit = send(root.id, '请新增一个岗位')
  assert.throws(() => explicit.reply('新增'), /未确认/)
  h.act({ type: 'withdraw', id: explicit.id })
  explicit.reply()
  assert.equal(h.state().jobs.length, 0)
  const { next } = send(root.id, '现在新增一个测试岗位').reply()
  assert.equal(h.state().jobs[0].id, next)
  assert.equal(h.state().jobs[0].administrator, root.id)
})
test('a stale or stopped turn cannot act on a delayed reply', (t) => {
  const h = harness(t),
    job = h.enqueue(h.project()),
    actor = h.org().roles[4].id
  h.update((s) => {
    claim(s, job).live = [{ actor, turnId: 'a', phase: 'work' }]
  })
  const a = { type: 'roleMessage', actor, job, org: h.org().id, text: '先检查文档' }
  const send = () => {
    const id = h.act(a)
    return {
      id,
      reply: () => h.update((s) => applyRoleReply(s, a, id, { route: 'direct', evidence: a.text })),
    }
  }
  const stale = send()
  h.update((s) => {
    s.jobs[0].live[0].turnId = 'b'
  })
  assert.throws(() => stale.reply(), /轮次/)
  h.act({ type: 'withdraw', job, id: stale.id })
  assert.equal(send().reply().direct, true)
  const pending = send()
  h.act({ type: 'cancel', id: job })
  pending.reply()
  assert.deepEqual(
    h.state().jobs[0].dialogue.map((m) => m.status),
    ['canceled', 'missed', 'canceled'],
  )
})
test('live text handles split escapes and isolates streams from other organizations and internal fields', () => {
  const raw = '{"route":"answer","answer":"你好\\n\\ud83d\\ude00","evidence":"private"}'
  for (let i = 1; i <= raw.length; i++) {
    const str = partialField(raw.slice(0, i), 'answer')
    assert.ok('你好\n😀'.startsWith(str) && !str.endsWith('\ud83d'))
  }
  const streams = streamsFor({}),
    frames = []
  const stop = streams.listen('a', (f) => frames.push(f))
  for (const [org, id] of [
    ['a', 'x'],
    ['b', 'y'],
  ]) {
    const stream = streams.start({ type: 'roleMessage', org }, id)
    stream.delta(raw.slice(0, 31), '1')
    stream.delta(raw.slice(31), '1')
    stream.end()
  }
  const action = streams.start({ type: 'roleMessage', org: 'a' }, 'z')
  action.delta('{"route":"structure","answer":"not approved"}')
  action.end()
  const team = streams.start({ type: 'teamRequest', org: 'a' }, 't')
  team.delta('{"reply":"好的","order":"先复核","topic":"hidden"}')
  team.end()
  stop()
  assert.deepEqual(
    frames.filter((f) => !f.done).map((f) => [f.id, f.text]),
    [
      ['x', '你好'],
      ['x', '你好\n😀'],
      ['t', '好的\n先复核'],
    ],
  )
  const snapshots = []
  streams.listen('a', (x) => snapshots.push(x))()
  assert.equal(snapshots.length, 0)
})
test('deletion is scoped, revision checked, durable and never removes project files', (t) => {
  const h = harness(t),
    old = h.org()
  const remove = { type: 'removeOrg', confirmName: old.name }
  assert.throws(() => h.act(remove), /另一个组织/)
  const other = h.act({ type: 'createOrg', template: 'military', name: '留存' })
  const project = h.project(),
    job = h.enqueue(project)
  const path = join(h.dir, 'user-file.md')
  writeFileSync(path, 'keep')
  for (const status of ['queued', 'running', 'stopping', 'interrupted']) {
    h.update((s) => (s.jobs[0].status = status))
    assert.throws(() => h.act(remove), /任务/)
  }
  h.act({ type: 'resolve', id: job })
  assert.throws(() => h.act({ ...remove, confirmName: '留存' }), /确认/)
  assert.throws(() => h.act({ ...remove, rev: 0 }), /更新/)
  const retained = h.state().orgs[1]
  assert.equal(h.act(remove), other)
  h.reset()
  assert.deepEqual(h.org(), retained)
  assert.equal(h.state().orgs.length, 1)
  for (const key of ['jobs', 'projects', 'events']) assert.ok(h.state()[key].every((x) => x.org === other))
  assert.equal(readFileSync(path, 'utf8'), 'keep')
})
test('template examples reproduce the hierarchy and settings of each built-in', () => {
  for (const id of ['company', 'government', 'dynasty', 'military']) {
    const data = parse(readFileSync('plugins/codex-council/templates/' + id + '.yaml', 'utf8'))
    assert.deepEqual(data, example(id))
    const custom = organization('preview', 'blank', models, blueprint(data, models))
    const native = organization('preview', id, models)
    function normalized(o) {
      const title = (id) => o.roles.find((r) => r.id === id)?.title
      return [
        o.roles.map(({ id, parent, ...rest }) => ({ ...rest, parent: title(parent) })),
        o.links.map((l) => [l.kind, title(l.source), title(l.target)]),
        o.policy,
      ]
    }
    assert.deepEqual(normalized(custom), normalized(native))
  }
})
test('a delivered report can appoint a prompt maintainer but cannot grant structural authority', async (t) => {
  const h = harness(t)
  const [chief, , , , worker] = h.org().roles
  const project = h.project()
  let decisions = 0
  h.start(async ({ phase, role, outputSchema }) => {
    if (phase !== 'report') {
      assert.equal(outputSchema.properties.promptEditor, undefined)
      return done
    }
    decisions++
    assert.equal(role.id, chief.id)
    assert.ok(outputSchema.properties.promptEditor.enum.includes(worker.id))
    return { ...done, promptEditor: worker.id, editorReason: '已识别同类交接缺口。' }
  })
  const id = h.enqueue(project)
  await h.drain()
  const o = h.org()
  assert.equal(decisions, 1)
  assert.equal(o.promptOffice.editor, worker.id)
  assert.equal(o.promptOffice.delegation.job, id)
  assert.ok(!o.roles.find((r) => r.id === worker.id).canManageOrg)
})

test('the executive alone delegates structural authority during work and can revoke it', async (t) => {
  const h = harness(t),
    [root, head, , other, worker] = h.org().roles
  assert.ok(root.canManageOrg)
  const manage = { type: 'reorganize', actor: head.id, goal: '重新分工' }
  assert.throws(() => h.act(manage), /管理组织架构/)
  assert.throws(() => h.act({ type: 'role', ...root, duty: 'replace', canManageOrg: false }), /最高负责人/)
  assert.throws(() => h.act({ type: 'method', id: root.id, method: 'x' }), /最高负责人/)
  assert.throws(
    () => h.act({ type: 'link', source: head.id, target: root.id, kind: 'mentor' }),
    /最高负责人/,
  )
  const project = h.project()
  let grant = true
  h.start(async ({ phase, role, outputSchema }) => {
    if (phase === 'report') {
      assert.equal(role.id, root.id)
      assert.ok(outputSchema.properties.organizationGoal)
      return { ...done, organizationGoal: '调整研发总监权限' }
    }
    if (phase === 'propose') {
      const top = role.id === root.id
      assert.equal(!!outputSchema.properties.roster.items.properties.canManageOrg, top)
      assert.equal(!!outputSchema.properties.roster.items.properties.canImproveResponse, top)
      const roster = h
        .org()
        .roles.slice(1)
        .map((r) => ({ ...r, ...(r.id === head.id ? { canManageOrg: grant } : {}) }))
      if (!top) {
        Object.assign(
          roster.find((r) => r.id === other.id),
          { canManageOrg: true, canImproveResponse: true },
        )
        roster.find((r) => r.id === worker.id).parent = other.id
        roster.push({ ...worker, id: 'new-extra', title: '文档校验', parent: head.id })
      }
      return { keep: false, reason: '任务迭代', roster, relations: [], handoffs: [] }
    }
    assert.notEqual(phase, 'vote')
    return done
  })
  h.enqueue(project)
  await h.drain()
  assert.ok(h.org().roles.find((r) => r.id === head.id).canManageOrg)
  const event = h.state().events[0]
  assert.equal(event.administrator, root.id)
  assert.equal(event.votes, undefined)
  assert.equal(event.proposal, 'accepted')
  h.act(manage)
  await h.drain()
  assert.ok(h.org().roles.some((r) => r.title === '文档校验'))
  assert.equal(h.org().roles.find((r) => r.id === worker.id).parent, other.id)
  assert.ok(!h.org().roles.find((r) => r.id === other.id).canManageOrg)
  assert.ok(!h.org().roles.find((r) => r.id === other.id).canImproveResponse)
  assert.deepEqual(h.org().roles[0], root)
  h.act({ type: 'undo', id: h.state().events[0].id })
  assert.equal(h.org().roles.length, 9)
  grant = false
  h.act({ ...manage, actor: root.id })
  await h.drain()
  assert.throws(() => h.act(manage), /管理组织架构/)
})
test('an authorized merge hands off the project and a protected role cannot be overwritten', async (t) => {
  const h = harness(t),
    [root, lead, , , , successor] = h.org().roles
  const old = h.org().roles[4]
  h.act({ type: 'role', ...lead, canManageOrg: true })
  const project = h.project()
  const roster = h.org().roles.filter((r) => r.parent && r.id !== old.id)
  const plan = {
    keep: false,
    reason: '合并',
    roster,
    handoffs: [{ id: old.id, to: successor.id, note: '交接测试' }],
    relations: [],
  }
  assert.throws(() => prepare(h.state(), h.org(), { ...plan, roster: [root, ...roster] }, models, lead.id))
  assert.throws(
    () => prepare(h.state(), h.org(), { ...plan, methods: [{ role: root.id }] }, models, lead.id),
    /最高负责人/,
  )
  h.start(async () => plan)
  h.act({ type: 'reorganize', actor: lead.id, goal: '合并岗位' })
  await h.drain()
  assert.equal(h.org().roles.length, 8)
  assert.equal(h.state().projects.find((p) => p.id === project).owner, successor.id)
  h.act({ type: 'undo', id: h.state().events[0].id })
  assert.equal(h.state().projects[0].owner, old.id)
})
test('rank and root checks apply to imported drafts, manual changes, matrix links and review proposals', (t) => {
  const h = harness(t),
    o = h.org()
  const [chief, a, b, , worker] = o.roles
  const create = (definition) =>
    h.act({ type: 'createOrg', template: 'blank', name: 'invalid', definition })
  const data = example('company')
  data.roles[2].rank = 1
  assert.throws(() => create(data), /rank/)
  delete data.roles[2].rank
  data.roles[2].parent = data.roles[2].title
  assert.throws(() => create(data), /循环/)
  assert.throws(() => create({ ...example('blank'), directory: 'bad' }), /不支持/)
  assert.throws(() => h.act({ type: 'link', kind: 'manage', source: worker.id, target: chief.id }), /最高/)
  assert.throws(() => h.act({ type: 'link', kind: 'peer', source: a.id, target: worker.id }), /同级/)
  const proposal = structuredClone(slate(o))
  proposal.roster.find((r) => r.id === b.id).parent = a.id
  assert.equal(prepare(h.state(), o, proposal, models).roles.find((x) => x.id === b.id).rank, 3)
  assert.deepEqual(h.org(), o)
  h.act({ type: 'move', parent: chief.id, id: worker.id })
  assert.equal(h.org().roles[4].rank, 2)
  assert.equal(h.org().roles[4].parent, chief.id)
  h.act({ type: 'move', parent: a.id, id: b.id })
  assert.equal(h.org().roles.find((r) => r.id === b.id).rank, 3)
  assert.throws(() => h.act({ type: 'move', parent: b.id, id: a.id }), /下属/)
})
test('project management never changes reporting depth, including descendants and expiry', (t) => {
  const h = harness(t),
    o = h.org()
  const [root, lead, , , engineer, , pm] = o.roles
  assert.equal(engineer.parent, lead.id)
  assert.equal(lead.rank, 2)
  assert.equal(pm.rank, 3)
  assert.equal(engineer.rank, 3)
  const child = h.act({ type: 'role', parent: engineer.id, title: '实习生', duty: '学习' })
  const active = structuredClone(h.org())
  assert.equal(active.roles.find((r) => r.id === child).rank, 4)
  active.roles.reverse()
  const edge = active.links.find((l) => l.target === engineer.id)
  edge.until = 200
  active.links.push({ kind: 'mentor', source: child, target: root.id })
  refreshTree(active, 199)
  assert.equal(active.roles.find((r) => r.id === child).rank, 4)
  refreshTree(active, 200)
  assert.equal(active.roles.find((r) => r.id === child).rank, 4)
  const cycle = { kind: 'manage', source: child, target: lead.id }
  active.links.push(cycle)
  assert.throws(() => fillRanks(active.roles, active.links), /循环/)
  loadTree(active)
  assert.ok(cycle.suspended)
  h.act({ type: 'unlink', id: edge.id })
  assert.equal(h.org().roles.find((r) => r.id === child).rank, 4)
  h.act({ type: 'undo', id: h.state().events[0].id })
  assert.equal(h.org().roles.find((r) => r.id === child).rank, 4)
})
test('YAML edits retain stable identities and scoped links, guard the root and support undo', (t) => {
  const h = harness(t)
  const p = h.project()
  const [, lead, , , eng] = h.org().roles
  h.act({ type: 'link', project: p, kind: 'mentor', source: lead.id, target: eng.id })
  const base = h.org()
  const value = templateFor(base)
  const apply = (definition) => h.act({ type: 'applyTemplate', definition })
  const root = structuredClone(value)
  root.roles[0].duty = '替换负责人职责'
  assert.throws(() => apply(root), /最高负责人/)
  const renamed = structuredClone(value)
  renamed.roles.at(-1).title = '陌生人'
  assert.throws(() => apply(renamed), /角色菜单/)
  assert.deepEqual(h.org(), base)
  value.roles[1].duty = '核对进度'
  value.name = '新组织名称'
  value.roles.push({ title: '专员', parent: lead.title, duty: '统计反馈' })
  value.policy.every = 8
  apply(value)
  h.reset()
  assert.equal(h.org().roles[1].id, lead.id)
  assert.equal(h.org().roles.at(-1).parent, lead.id)
  assert.equal(h.org().roles[1].duty, '核对进度')
  assert.equal(h.org().policy.every, 8)
  assert.equal(h.org().name, value.name)
  assert.ok(h.org().links.some((l) => l.kind === 'mentor' && l.project === p && l.target === eng.id))
  assert.equal(h.state().projects[0].owner, eng.id)
  assert.throws(() => h.act({ type: 'applyTemplate', definition: value, rev: base.rev }), /已更新/)
  h.act({ type: 'undo', id: h.org().undo.event })
  assert.equal(h.org().name, base.name)
  assert.deepEqual(h.org().roles, base.roles)
  assert.deepEqual(h.org().links, base.links)
  assert.deepEqual(h.org().policy, base.policy)
})
test('a confirmed order notifies relevant managers once and a scoped handoff can create one follow-up', (t) => {
  const h = harness(t),
    [, head, ops, , fe, be, pm] = h.org().roles
  const job = h.enqueue(h.project({ review: 'none' }))
  h.update((s) => claim(s, job))
  const id = h.act({ type: 'directRole', job, actor: fe.id, text: '核实接口和页面' })
  h.update((s) => {
    const j = s.jobs[0],
      m = j.dialogue.find((x) => x.id === id)
    m.status = 'sending'
    assert.deepEqual(new Set(confirmOrder(j, m, 'A', 'work')), new Set([head.id, pm.id]))
    assert.deepEqual(confirmOrder(j, m, 'A', 'work'), [])
    const notice = j.dialogue.find((x) => x.actor === head.id)
    notice.status = 'sending'
    assert.deepEqual(confirmOrder(j, notice, 'B', 'review'), [])
    const request = { message: notice.id, target: be.title, mode: 'delegate', task: '核实接口' }
    assert.deepEqual(relayOrders(s, j, head, 'wrong', [request]), [])
    assert.deepEqual(
      relayOrders(s, j, head, 'B', [
        { ...request, target: ops.title },
        { ...request, target: fe.title },
      ]),
      [],
    )
    assert.deepEqual(relayOrders(s, j, head, 'B', [request, request]), [be.id])
    finish(s, job, 'done')
  })
  const [next, prior] = h.state().jobs
  assert.equal(next.owner, be.id)
  assert.equal(next.project, prior.project)
  assert.equal(next.write, prior.write)
  assert.equal(next.review, prior.review)
  assert.equal(next.goal, '核实接口')
  assert.equal(prior.dialogue.find((x) => x.relay === id).next, next.id)
})
test('batch notifications are deduplicated and ending a task never relays an adjustment as a new task', (t) => {
  const h = harness(t),
    [, head, , , fe, be, pm] = h.org().roles
  const job = h.enqueue(h.project())
  h.update((s) => claim(s, job))
  h.act({ type: 'batch', op: 'directRole', ids: [fe.id, be.id], job, text: '核实依赖' })
  h.update((s) => {
    const j = s.jobs[0]
    for (const m of j.dialogue.slice()) {
      m.status = 'sending'
      confirmOrder(j, m, 'A', 'work')
    }
    assert.deepEqual(
      j.dialogue.filter((x) => x.notice).map((x) => x.actor),
      [head.id, pm.id],
    )
    finish(s, job, 'done')
  })
  assert.equal(h.state().jobs.length, 1)
})
test('an authorized response method requires another delivery, and disappears from suggestions on revocation', (t) => {
  const h = harness(t),
    [chief, tech, ops] = h.org().roles
  const access = (op) =>
    h.act({ type: 'batch', op, ids: [tech.id, ops.id], permissions: { canImproveResponse: true } })
  access('grant')
  assert.ok(h.org().roles[1].canImproveResponse && !h.org().roles[1].canManageOrg)
  const project = h.project({ owner: tech.id, review: 'none' })
  const text = '核对接口再交接'
  function run(method) {
    const job = h.enqueue(project)
    h.update((s) => claim(s, job))
    const request = { type: 'teamRequest', org: h.org().id, job, text }
    const id = h.act(request)
    h.update((s) => {
      const j = s.jobs[0],
        memory = responseMemory(s.orgs[0], j, text)
      decideTeam(
        s,
        request,
        id,
        {
          decision: 'adjust',
          topic: text,
          order: text,
          reply: '安排核对',
          assignments: [],
          used: method,
          tokens: 123,
        },
        memory,
      )
      assert.deepEqual(
        j.steps.map((x) => x.actor),
        [chief.id, tech.id],
      )
      if (!method) j.steps[1].practice = { when: '需要核对接口', how: '由接手方确认', verify: '接口一致' }
      j.steps.push({
        phase: 'work',
        actor: tech.id,
        role: tech.title,
        at: Date.now() + 1,
        duration: 1,
        summary: '核对通过',
        status: 'done',
        tokens: 456,
        offered: [],
      })
      finish(s, job, 'done')
    })
    return h.state().jobs[0]
  }
  const one = run()
  assert.equal(one.learning.tokens, 579)
  assert.equal(responseMemory(h.org(), one, text).methods.length, 0)
  const [candidate] = responseMemory(h.org(), { project }, text).methods
  assert.ok(candidate.candidate && !candidate.good && candidate.actor === tech.id)
  const two = run(candidate.id)
  assert.equal(two.learning.passed, 1)
  assert.equal(h.org().books[tech.id].methods[0].good, 1)
  access('revoke')
  assert.equal(responseMemory(h.org(), two, text).methods.length, 0)
  assert.ok(h.org().roles[0].canImproveResponse)
})
function decision(h, job, decision, text, extra = {}) {
  const request = { type: 'teamRequest', job, text, org: h.org().id }
  const id = h.act(request)
  return h.update((s) =>
    decideTeam(s, request, id, {
      topic: '核对',
      reply: '核对范围',
      decision,
      order: text,
      evidence: text,
      assignments: [],
      ...extra,
    }),
  )
}
test('an executive distinguishes a question, a running adjustment and a separate task, and ignores stale replies', (t) => {
  const h = harness(t),
    job = h.enqueue(h.project()),
    org = h.org().id
  h.update((s) => claim(s, job))
  decision(h, job, 'answer', '是否换方案？')
  assert.equal(h.state().jobs[0].directive, undefined)
  const current = decision(h, job, 'adjust', '同时核实版本')
  assert.ok(current.actors.includes(h.org().roles[4].id))
  assert.equal(h.state().jobs[0].directive.text, '同时核实版本')
  assert.equal(h.state().jobs[0].directive.attendees.length, 0)
  const added = decision(h, job, 'append', '追加文档检查')
  assert.equal(h.state().jobs[0].addedTo, job)
  assert.equal(h.state().jobs[0].id, added.next)
  assert.equal(h.state().jobs[1].status, 'running')
  assert.equal(nextJob(h.state()), undefined)
  const req = { org, job, type: 'teamRequest', text: '只是问问' }
  const id = h.act(req)
  const reply = {
    decision: 'replace',
    order: '放弃旧方案',
    evidence: '整体替换',
    topic: '改派',
    assignments: [],
    reply: '改派',
  }
  assert.throws(() => h.update((s) => decideTeam(s, req, id, reply)), /原话/)
  assert.equal(h.state().jobs[1].status, 'running')
  h.act({ type: 'cancel', id: job })
  assert.equal(
    h.update((s) => decideTeam(s, req, id, reply)),
    undefined,
  )
  assert.equal(h.state().jobs.length, 2)
})
test('conflicting engineers consult across departments before escalating one direct level at a time', async (t) => {
  const h = harness(t),
    roster = h.org().roles,
    [root, tech, ops, , fe, be, , designer] = roster
  const job = h.enqueue(h.project())
  h.update((s) => claim(s, job))
  const [actor, partner] = [fe, be]
  decision(h, job, 'adjust', '两位工程师确认交接', {
    coordination: true,
    assignments: [actor, partner].map((r) => ({ role: r.title, instruction: '确认交接' })),
  })
  const direction = h.state().jobs[0].directive
  const signals = []
  const pool = () => ({
    async close() {},
    async run({ role, prompt, write, outputSchema }) {
      assert.equal(write, false)
      if (outputSchema.properties.choice) {
        signals.push(role.id)
        if (role.id === tech.id && signals.length === 1) {
          const ref = JSON.parse(prompt.split('可选操作 ')[1].split('\n')[0]).find((x) =>
            x.text.includes(designer.title),
          )
          return { choice: ref.id, statement: '请核对依赖' }
        }
        assert.ok(prompt.includes('外部依赖不明'))
        return { choice: role.id === tech.id ? 'UP' : 'DECIDE', statement: '先确认版本再交付' }
      }
      if (role.id === designer.id) {
        assert.match(prompt, /请核对依赖/)
        return { statement: '外部依赖不明', conflict: false }
      }
      return { statement: role.title + '核对', conflict: role.id === fe.id, counterpart: be.title }
    },
  })
  await confer(
    { read: h.state, update: h.update },
    job,
    h.dir,
    direction,
    new AbortController().signal,
    () => {},
    pool,
  )
  const result = h.state().jobs[0].meetings[0]
  assert.equal(result.status, 'resolved', result.error)
  assert.deepEqual(signals, [tech.id, tech.id, root.id])
  assert.match(result.final, /首席执行官裁定/)
  assert.ok(result.lines.some((x) => x.phase === '上报'))
  const pair = [fe, be].map((r) => ({ roles: roster, id: r.id }))
  let attempts = 0
  const resolved = await arbitrate(
    pair,
    async (role, menu) => {
      assert.equal(role.id, tech.id)
      assert.ok(!menu.some((x) => x.role === root))
      return attempts++ ? { id: 'DECIDE' } : menu.find((x) => x.role === ops)
    },
    async (advisor) => assert.equal(advisor.id, ops.id),
  )
  assert.equal(resolved.judge.id, tech.id)
  await assert.rejects(
    arbitrate(pair, async () => ({ id: 'UP' })),
    /用户决定/,
  )
})
test('a plan switch takes priority, never overlaps the old job, and cannot leak a prior order', (t) => {
  const h = harness(t)
  const p = h.project(),
    id = h.enqueue(p)
  const actor = h.org().roles[4].id
  h.update((s) => claim(s, id))
  h.act({ type: 'directRole', job: id, actor, text: '临时安排' })
  h.act({ type: 'audit', goal: '其他工作' })
  const other = h.act({ type: 'createOrg', name: '独立', template: 'blank' })
  const request = { type: 'teamRequest', job: id, text: '整体替换方案' }
  assert.throws(() => h.act({ ...request, org: other, rev: 1 }), /组织/)
  assert.throws(() => h.act({ type: 'replacePlan', id, goal: '绕过负责人' }), /未知/)
  assert.throws(() => h.act({ ...request, text: ' ' }))
  assert.equal(h.state().jobs.at(-1).status, 'running')
  const { next } = decision(h, id, 'replace', request.text, { owner: h.org().roles[2].id, write: true })
  assert.throws(() => h.act(request))
  assert.equal(nextJob(h.state()), undefined)
  const old = h.state().jobs.at(-1)
  assert.equal(old.status, 'stopping')
  assert.equal(old.dialogue[0].status, 'missed')
  h.update((s) => finish(s, id, 'done'))
  assert.equal(nextJob(h.state()), next)
  const replacement = h.state().jobs[0]
  assert.equal(replacement.write, false)
  assert.equal(replacement.owner, actor)
  assert.equal(replacement.goal, request.text)
  assert.equal(replacement.dialogue, undefined)
  assert.equal(h.org().count, 0)
  h.reset()
  assert.equal(nextJob(h.state()), next)
  h.act({ type: 'cancel', id: next, rev: 0 })
  assert.equal(h.state().jobs[0].status, 'canceled')
})
test('switching plans aborts all parallel roles and excludes late results from the new task', async (t) => {
  const h = harness(t)
  const p = h.project({ owner: 'auto' })
  const old = h.enqueue(p)
  const [, a, b] = h.org().roles
  const waiting = [],
    delivered = []
  let release
  const ready = new Promise((resolve) => {
    release = resolve
  })
  const q = scheduler(
    { read: h.state, update: h.update },
    h.dir,
    async (spec, signal) => {
      if (spec.jobId === old) {
        if (spec.phase === 'dispatch' && !spec.role.parent)
          return { ...done, assignments: [a, b].map((r) => ({ role: r.id, task: '并行核验', after: [] })) }
        return new Promise((resolve) => {
          waiting.push(spec.role.id)
          signal.addEventListener(
            'abort',
            () => {
              delivered.push(spec.role.id)
              resolve({ ...done, summary: '旧计划迟到' })
            },
            { once: true },
          )
          if (waiting.length === 2) release()
        })
      }
      assert.ok(delivered.length === 2)
      if (spec.phase === 'reflect') return { entries: [] }
      assert.ok(spec.prompt.includes('优先核对交付日期'))
      return spec.phase === 'dispatch'
        ? { ...done, assignments: spec.role.parent ? [] : [{ role: a.id, task: '核对日期', after: [] }] }
        : done
    },
    models,
  )
  try {
    q.tick()
    await Promise.race([
      ready,
      sleep(1500).then(() => {
        throw Error('No parallel workers')
      }),
    ])
    const { next } = decision(h, old, 'replace', '优先核对交付日期')
    q.cancel(old)
    q.tick()
    for (let i = 0; i < 250 && h.state().jobs.some(pending); i++) await sleep(8)
    const [current, prior] = h.state().jobs
    assert.equal(current.id, next)
    assert.equal(current.status, 'done', current.message)
    assert.equal(prior.status, 'canceled')
    assert.ok(prior.ended <= current.started)
    assert.equal(JSON.stringify(h.state()).includes('旧计划迟到'), false)
    assert.deepEqual(new Set(delivered), new Set([a.id, b.id]))
  } finally {
    await q.stop()
  }
})
test('project batches roll back on a bad target and organization deletion never partially applies', (t) => {
  const h = harness(t)
  const directory = join(h.dir, 'other')
  mkdirSync(directory)
  const ids = [h.project({ interval: 60 }), h.project({ interval: 60, directory, name: 'another' })]
  const batch = (op, targets = ids) => h.act({ type: 'batch', op, ids: targets })
  assert.throws(() => batch('pause', [ids[0], 'missing']))
  assert.ok(h.state().projects.every((p) => !p.paused))
  batch('pause')
  assert.ok(h.state().projects.every((p) => p.paused))
  batch('resume')
  assert.ok(h.state().projects.every((p) => !p.paused))
  batch('run')
  assert.equal(h.state().jobs.length, 2)
  assert.throws(() => batch('archive'), /任务/)
  h.act({ type: 'createOrg', name: '乙', template: 'blank' })
  const keep = h.act({ type: 'createOrg', name: '丙', template: 'blank' })
  const targets = () =>
    h
      .state()
      .orgs.slice(0, 2)
      .reverse()
      .map(({ id, name, rev }) => ({ id, name, rev }))
  const remove = (rows) => h.act({ type: 'removeOrgs', targets: rows })
  const stale = targets()
  assert.throws(() => remove(stale), /未结束/)
  const jobs = h.state().jobs.map((j) => j.id)
  assert.throws(() => batch('cancel', [jobs[0], 'missing']))
  assert.ok(h.state().jobs.every((j) => j.status === 'queued'))
  batch('cancel', jobs)
  assert.ok(h.state().jobs.every((j) => j.status === 'canceled'))
  batch('archive')
  assert.equal(h.state().projects.length, 0)
  assert.throws(() => remove(stale), /更新/)
  assert.throws(() => remove(h.state().orgs), /保留/)
  assert.equal(h.state().orgs.length, 3)
  assert.equal(remove(targets()), keep)
  h.reset()
  assert.deepEqual(
    h.state().orgs.map((o) => o.id),
    [keep],
  )
})
test('a batch of hierarchy edits has a single undo and promotes past every removed ancestor', (t) => {
  const h = harness(t)
  const root = h.org().roles[0].id
  const add = (title, parent) => h.act({ type: 'role', parent, title, duty: title, model: '', effort: '' })
  const a = add('A', root),
    b = add('B', a),
    c = add('C', b)
  const batch = (op, ids, parent) => h.act({ type: 'batch', op, ids, parent })
  const parent = (id) => h.org().roles.find((r) => r.id === id).parent
  const undo = () => h.act({ type: 'undo', id: h.org().undo.event })
  assert.throws(() => batch('removeRole', [a, root]), /最高负责人/)
  assert.throws(() => batch('move', [c, a], b))
  assert.equal(parent(c), b)
  batch('move', [b, c], root)
  assert.deepEqual([parent(b), parent(c)], [root, root])
  undo()
  assert.deepEqual([parent(b), parent(c)], [a, b])
  batch('removeRole', [a, b])
  assert.equal(parent(c), root)
  undo()
  assert.deepEqual([parent(b), parent(c)], [a, b])
  const links = h.org().links.map((l) => l.id)
  batch('unlink', links)
  assert.equal(h.org().links.length, 0)
  undo()
  assert.deepEqual(
    h.org().links.map((l) => l.id),
    links,
  )
})
test('batch handbook and proposal actions reject stale entries without consuming the rest', (t) => {
  const h = harness(t),
    r = h.org().roles[4]
  const ids = ['first', 'second']
  h.update((s) => {
    s.orgs[0].books = { [r.id]: { duty: r.duty, methods: ids.map((id) => ({ id, when: id })) } }
    s.events.push(...ids.map((id) => ({ id, org: h.org().id, proposal: 'pending' })))
  })
  const batch = (op) => h.act({ type: 'batch', op, ids, actor: r.id })
  batch('disable')
  assert.ok(h.org().books[r.id].methods.every((m) => m.disabled))
  h.act({ type: 'method', id: r.id, method: ids[1], disabled: false })
  assert.throws(() => batch('enable'), /更新/)
  assert.ok(h.org().books[r.id].methods[0].disabled)
  h.act({ type: 'method', id: r.id, method: ids[1], disabled: true })
  batch('enable')
  assert.ok(h.org().books[r.id].methods.every((m) => !m.disabled))
  batch('decline')
  assert.ok(
    h
      .state()
      .events.filter((e) => ids.includes(e.id))
      .every((e) => e.proposal === 'declined'),
  )
  assert.throws(() => batch('decline'), /处理/)
})
test('instructions cannot cross organizations or turns, stale messages never count as delivered', (t) => {
  const h = harness(t),
    j = h.enqueue(h.project()),
    actor = h.org().roles[4].id
  const a = { type: 'directRole', actor, job: j, text: '先检查' }
  const other = h.act({ type: 'createOrg', template: 'blank', name: '别组' })
  assert.throws(() => h.act({ ...a, org: other, rev: 1 }), /任务不属于/)
  assert.throws(() => h.act({ ...a, turnId: 'old' }), /已经结束/)
  const id = h.act(a)
  h.act({ type: 'withdraw', job: j, id })
  h.act(a)
  h.act({ type: 'cancel', id: j })
  assert.deepEqual(
    h.state().jobs[0].dialogue.map((x) => x.status),
    ['canceled', 'missed'],
  )
  assert.throws(() => h.act(a), /排队/)
  h.act({ ...a, type: 'askRole' })
  h.reset()
  assert.equal(h.state().jobs[0].dialogue.at(-1).status, 'failed')
})
test('reparenting is durable and acyclic, previous revision cannot overwrite it', (t) => {
  const h = harness(t),
    [ceo, manager, other, , worker] = h.org().roles
  assert.throws(() => h.act({ type: 'move', id: manager.id, parent: worker.id }))
  assert.throws(() => h.act({ type: 'move', id: ceo.id, parent: worker.id }))
  h.act({ type: 'move', id: worker.id, parent: other.id })
  assert.throws(() => h.act({ type: 'move', rev: 1, id: worker.id, parent: manager.id }))
  h.reset()
  assert.equal(chain(h.org(), worker.id)[1].id, other.id)
  h.act({ type: 'undo', id: h.state().events[0].id })
  assert.equal(chain(h.org(), worker.id)[1].id, manager.id)
})
test('scheduled work coalesces, overlapping paths wait, crash blocks replay until resolved', (t) => {
  const h = harness(t)
  mkdirSync(h.dir + '/nested')
  const p = h.project({ interval: 60 }),
    nested = h.project({ directory: h.dir + '/nested' })
  h.update((s) => {
    schedule(s, Date.now() + 7200000)
    schedule(s, Date.now() + 15000000)
  })
  assert.equal(h.state().jobs.length, 1)
  const first = nextJob(h.state())
  h.update((s) => claim(s, first))
  const second = h.enqueue(nested)
  assert.equal(nextJob(h.state()), undefined)
  h.reset()
  assert.equal(h.state().jobs[1].status, 'interrupted')
  assert.equal(nextJob(h.state()), undefined)
  h.act({ type: 'resolve', id: first })
  assert.equal(nextJob(h.state()), second)
  h.act({ type: 'pause', id: p })
  h.update((s) => schedule(s, Date.now() + 15000000))
  assert.equal(h.state().jobs.length, 2)
})
test('post-delivery return groups a clean corrective run without borrowing the signed receipt', async (t) => {
  const { timeline } = await import('../ui/history.mjs')
  const h = harness(t)
  const p = h.project()
  const first = h.enqueue(p)
  const back = { type: 'run', id: p, goal: 'reproduce the failed check', returnOf: first }
  assert.throws(() => h.act(back), /退回/)
  h.update((s) => {
    const j = claim(s, first)
    j.steps = [{ actor: j.owner, phase: 'work', status: 'done', summary: 'original' }]
    j.ended = Date.now()
    j.status = j.outcome = 'done'
  })
  const other = h.project({ name: 'different' })
  assert.throws(() => h.act({ ...back, id: other }), /退回/)
  assert.throws(() => h.act({ ...back, after: first }), /退回/)
  const id = h.act(back)
  assert.throws(() => h.act(back), /退回/)
  h.reset()
  const rows = timeline(h.org(), h.state().jobs)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].job.id, id)
  assert.equal(rows[0].executions[0].status, 'done')
  assert.equal(rows[0].executions[0].steps[0].summary, 'original')
  assert.equal(rows[0].executions.length, 2)
  h.update((s) => claim(s, id))
  const j = h.state().jobs.find((j) => j.id === id)
  assert.equal(j.returnOf, first)
  assert.equal(j.conversationRoot, first)
  assert.equal(j.restart, undefined)
  assert.equal(j.resumeOf, undefined)
  assert.equal(j.steps.length, 0)
  assert.equal(j.source, '验收退回')
  assert.equal(timeline(h.org(), h.state().jobs)[0].job.status, 'running')
})
test('a stop in progress remains canceled after unlock, until explicitly resumed', (t) => {
  const h = harness(t)
  const id = h.enqueue(h.project())
  h.update((s) => claim(s, id))
  h.reset()
  assert.throws(() => h.act({ type: 'resumeWork', id }), /只能续接/)
  h.act({ type: 'resolve', id })
  assert.equal(nextJob(h.state()), undefined)
  const next = h.act({ type: 'resumeWork', id })
  h.update((s) => claim(s, next))
  h.act({ type: 'cancel', id: next })
  h.reset()
  h.act({ type: 'resolve', id: next })
  assert.equal(h.state().jobs[0].status, 'canceled')
  assert.equal(nextJob(h.state()), undefined)
  assert.throws(() => h.act({ type: 'resumeWork', id }), /已有/)
  assert.equal(h.act({ type: 'resumeWork', id: next }), nextJob(h.state()))
})
test('real scheduler keeps reviewer snapshot, learns from review, retires bad methods and isolates peers', async (t) => {
  const h = harness(t),
    [, old, newManager, , worker, peer] = h.org().roles
  const id = h.project({ write: true }),
    events = []
  let pass = 0,
    fail = false,
    method
  h.start(
    async (spec) => {
      if (spec.phase === 'propose') return { keep: true, reason: 'stable', roster: [], handoffs: [] }
      if (spec.phase === 'vote') return { approve: true, reason: 'stable' }
      events.push([spec.phase, spec.role.id, spec.write])
      if (spec.phase === 'work') {
        pass++
        if (pass === 1) {
          h.act({ type: 'move', id: worker.id, parent: newManager.id })
          return done
        }
        if (pass <= 5) assert.ok(spec.prompt.includes('check a boundary'))
        if (pass === 6) assert.ok(!spec.prompt.includes('check a boundary'))
        if (pass === 5) assert.ok(spec.prompt.includes('failed independently'))
        return { ...done, used: method, tokens: 1200 }
      }
      if (spec.phase === 'review')
        return fail ? { status: 'blocked', summary: 'failed independently' } : { ...done, portable: true }
      return done
    },
    undefined,
    async (spec, steps) => ({
      entries: steps.map((x) => ({
        step: x.step,
        lesson: 'reviewed',
        next: 'try again',
        ...(x.phase === 'work' && pass === 1
          ? { when: 'same task', how: 'check a boundary', verify: 'compare output' }
          : {}),
      })),
    }),
  )
  h.enqueue(id)
  await h.drain()
  assert.deepEqual(events.slice(0, 2), [
    ['work', worker.id, true],
    ['review', old.id, false],
  ])
  const book = () => h.org().books[worker.id]
  method = book().methods[0].id
  assert.equal(book().methods[0].good, 0)
  assert.equal(book().methods[0].candidate, true)
  assert.equal(recall(h.org(), worker, { project: 'other' }, 'work').methods.length, 0)
  h.enqueue(id)
  await h.drain()
  assert.equal(events[4][1], newManager.id)
  assert.equal(book().methods[0].verified, 1)
  assert.equal(book().methods[0].candidate, false)
  h.enqueue(id)
  await h.drain()
  assert.equal(recall(h.org(), worker, { project: 'other' }, 'work').methods.length, 0)
  assert.equal(book().methods[0].verified, 2)
  assert.ok(h.state().jobs[0].reflections.some((x) => x.actor === worker.id && x.local))
  assert.ok(!h.state().jobs[1].reflections.some((x) => x.local))
  assert.equal(recall(h.org(), peer, { project: id }, 'work').methods.length, 0)
  assert.equal(recall(h.org(), worker, { project: id }, 'review').methods.length, 0)
  fail = true
  for (let i = 0; i < 2; i++) {
    h.enqueue(id)
    await h.drain()
  }
  assert.equal(book().methods[0].disabled, true)
  assert.ok(!h.state().jobs[0].reflections.some((x) => x.local))
  h.enqueue(id)
  await h.drain()
  assert.equal(h.state().events[0].message, '维持现有分工')
  assert.equal(book().runs, 6)
  assert.equal(book().methods[0].bad, 2)
})
test('deleting a manager promotes all direct children, clears incident links and can be undone', (t) => {
  const h = harness(t),
    o = h.org(),
    [root, lead, , other, member] = o.roles
  assert.throws(() => h.act({ type: 'removeRole', id: root.id }), /最高负责人/)
  h.act({ type: 'link', source: lead.id, target: other.id, kind: 'peer' })
  const before = h.org()
  h.act({ type: 'removeRole', id: lead.id })
  const next = h.org()
  assert.equal(next.roles.length, o.roles.length - 1)
  assert.equal(next.links.length, o.links.length)
  assert(!next.roles.some((r) => r.parent === lead.id))
  for (const r of o.roles.filter((r) => r.parent === lead.id))
    assert.equal(next.roles.find((x) => x.id === r.id).parent, root.id)
  assert.equal(next.roles.find((r) => r.id === member.id).rank, 2)
  h.act({ type: 'undo', id: next.undo.event })
  assert.deepEqual(h.org().roles, before.roles)
  assert.deepEqual(h.org().links, before.links)
  h.project()
  assert.throws(() => h.act({ type: 'removeRole', id: member.id }), /移交/)
  assert.deepEqual(h.org().roles, before.roles)
})
function slate(o) {
  const removed = o.roles[4]
  const roster = o.roles.slice(1).filter((r) => r.id !== removed.id)
  for (const n of [1, 2]) roster.push({ ...removed, id: 'new-' + n, title: '界面开发 ' + n })
  return {
    reason: 'review queue',
    keep: false,
    roster,
    handoffs: [{ id: removed.id, to: 'new-1', note: 'handoff pending checklist' }],
  }
}
test('ordinary review can improve work without changing the roster and the next task tries the method without an adoption step', async (t) => {
  const h = harness(t),
    worker = h.org().roles[4],
    p = h.project()
  let adopted,
    seen = false
  h.start(async ({ role, phase, outputSchema, prompt }) => {
    if (phase === 'propose') {
      assert.ok(outputSchema.properties.methods)
      const facts = JSON.parse(prompt.split('决策资料为 ').at(-1).split('\n')[0])
      const ref = facts.samples.find((x) => x.role === worker.id && x.phase === 'work')
      assert.equal(facts.组织复盘.最近一组.tasks, 1)
      assert.ok(ref)
      return {
        keep: false,
        reason: '补齐验收范围',
        roster: [],
        relations: [],
        handoffs: [],
        methods: [
          {
            role: worker.id,
            phase: 'work',
            source: ref.key,
            when: '核对清单',
            avoid: '字段定义不明',
            how: '正反核对',
            verify: '两种结果一致',
          },
        ],
      }
    }
    if (phase === 'vote') assert.fail('A method does not need a vote')
    if (phase === 'work' && adopted) {
      assert.equal(role.id, worker.id)
      assert.match(prompt, /正反核对/)
      assert.match(prompt, /字段定义不明/)
      seen = true
      return { ...done, used: adopted }
    }
    return done
  })
  const first = h.enqueue(p)
  await h.drain()
  h.act({ type: 'audit' })
  await h.drain()
  const event = h.state().events[0]
  assert.equal(event.proposal, undefined)
  assert.equal(event.learned[0].reference.job, first)
  assert.equal(event.votes, undefined)
  assert.equal(h.state().jobs[0].status, 'done')
  assert.deepEqual(
    h.state().jobs[0].steps.map((step) => step.phase),
    ['propose'],
  )
  const method = h.org().books[worker.id].methods[0]
  assert.ok(method.candidate)
  adopted = method.id
  h.enqueue(p)
  await h.drain()
  assert.ok(seen)
  assert.equal(h.org().books[worker.id].methods[0].good, 1)
  assert.equal(h.state().jobs[0].learning.promoted, 1)
})
test('the CEO and role reflections receive the actual vote even when there is nothing to execute', async (t) => {
  const h = harness(t)
  h.act({ type: 'policy', mode: 'auto', every: 3 })
  const { rev, roles, links } = h.org()
  let keep = true,
    support = true
  const reports = [],
    reflections = []
  h.start(
    async ({ phase, prompt }) => {
      if (phase === 'propose')
        return { keep, reason: 'stable', roster: keep ? [] : roles.slice(1), handoffs: [] }
      if (phase === 'vote') return { approve: support, reason: 'vote' }
      if (phase === 'report') reports.push(prompt)
      return done
    },
    undefined,
    async (_, steps) => {
      reflections.push(steps[0].feedback)
      return { entries: steps.map(({ step }) => ({ step, lesson: 'evidence', next: 'check' })) }
    },
  )
  for (const [maintain, agree] of [
    [true, true],
    [false, true],
    [true, false],
  ]) {
    keep = maintain
    support = agree
    h.act({ type: 'audit' })
    await h.drain()
    const e = h.state().events[0]
    const result = { votesFor: agree ? 3 : 1, totalVotes: 3, passed: agree, organizationChanged: false }
    assert.deepEqual(decisionFacts(e), result)
    assert.equal(e.proposal, undefined)
    const prompt = reports.at(-1)
    const record = JSON.parse(prompt.split('\n本次审议记录\n').at(-1))
    for (const [key, value] of Object.entries({ ...result, proposesOrganizationChange: false }))
      assert.equal(record[key], value, key)
    const label = agree ? '表决通过（3/3 票赞成）' : '表决未通过（1/3 票赞成）'
    assert.ok(prompt.includes(label))
    assert.equal(reflections.length, 4)
    assert.ok(reflections.splice(0).every((feedback) => feedback.includes(label)))
    assert.equal(h.org().rev, rev)
    assert.deepEqual(h.org().roles, roles)
    assert.deepEqual(h.org().links, links)
  }
})
test('a 2/3 majority survives a declined, superseded or manually executed proposal', async (t) => {
  const h = harness(t)
  const before = h.org()
  const edge = before.links[0]
  let stale = false
  h.start(async ({ phase, role }) => {
    if (phase === 'propose')
      return {
        keep: false,
        reason: 'unnecessary link',
        roster: before.roles.slice(1),
        handoffs: [],
        relations: [{ op: 'remove', id: edge.id }],
      }
    if (phase === 'vote') return { approve: role.id !== before.roles[3].id, reason: 'review' }
    if (phase === 'report' && stale) h.act({ type: 'rename', name: 'new' })
    return done
  })
  for (const outcome of ['declined', 'superseded', 'accepted']) {
    stale = outcome === 'superseded'
    const job = h.act({ type: 'audit' })
    await h.drain()
    const event = () => h.state().events.find((e) => e.job === job)
    const result = { votesFor: 2, totalVotes: 3, passed: true, organizationChanged: false }
    assert.deepEqual(decisionFacts(event()), result)
    if (stale) assert.equal(event().proposal, undefined)
    else h.act({ type: 'decide', id: event().id, accept: outcome === 'accepted' })
    const changed = outcome === 'accepted'
    assert.deepEqual(decisionFacts(event()), { ...result, organizationChanged: changed })
    assert.equal(
      h.org().links.some((l) => l.id === edge.id),
      !changed,
    )
  }
})
test('periodic review and a later project run together, only the accepted roster waits for idle', async (t) => {
  const h = harness(t)
  const project = h.project()
  h.act({ type: 'policy', mode: 'auto', every: 20 })
  const audit = h.act({ type: 'audit' })
  h.update((s) => Object.assign(s.jobs[0], { automatic: true, source: '周期' }))
  const hold = Promise.withResolvers(),
    proposal = Promise.withResolvers()
  const q = h.start(async ({ phase }, signal) => {
    if (phase === 'propose') {
      await proposal.promise
      return slate(h.org())
    }
    if (phase === 'vote') return { approve: true, reason: 'yes' }
    if (phase === 'work') {
      signal.addEventListener('abort', () => hold.resolve(), { once: true })
      await hold.promise
    }
    return done
  })
  try {
    q.tick()
    const work = h.enqueue(project)
    assert.equal(queueReason(h.state(), h.state().jobs[0]), undefined)
    q.tick()
    assert.deepEqual(
      h.state().jobs.map((x) => x.status),
      ['running', 'running'],
    )
    proposal.resolve()
    for (let i = 0; i < 200 && pending(h.state().jobs.find((x) => x.id === audit)); i++) await sleep(5)
    const event = h.state().events.find((x) => x.job === audit)
    assert.equal(event?.deferred, true, JSON.stringify(h.state().jobs.map((j) => [j.status, j.message])))
    assert.equal(h.org().roles.length, 9)
    assert.equal(h.state().jobs.find((x) => x.id === work).status, 'running')
    hold.resolve()
    await h.drain()
    q.tick()
    assert.equal(h.state().events.find((x) => x.id === event.id).proposal, 'accepted')
    assert.equal(h.org().roles.length, 10)
    assert.equal(h.state().jobs.find((x) => x.id === work).status, 'done')
  } finally {
    hold.resolve()
    proposal.resolve()
  }
})
test('queued periodic reviews do not fence work, but administrative and interrupted jobs still do', (t) => {
  const h = harness(t),
    project = h.project()
  const audit = h.act({ type: 'audit' })
  const work = h.enqueue(project)
  const s = structuredClone(h.state())
  const a = s.jobs.find((x) => x.id === audit),
    w = s.jobs.find((x) => x.id === work)
  Object.assign(a, { automatic: true, status: 'running' })
  assert.equal(nextJob(s), work)
  a.administrator = a.owner
  assert.equal(nextJob(s), undefined)
  delete a.administrator
  a.status = 'interrupted'
  assert.equal(nextJob(s), undefined)
  a.status = 'queued'
  w.status = 'running'
  assert.equal(nextJob(s), audit)
  a.automatic = false
  assert.equal(nextJob(s), undefined)
})
test('restarting retains a deferred vote, but revocation, a new revision or failed validation prevent application', async (t) => {
  for (const mode of ['resume', 'revoke', 'stale', 'invalid']) {
    await t.test(mode, async (t) => {
      const h = harness(t)
      const p = h.project()
      h.act({ type: 'policy', mode: 'auto', every: 10 })
      const review = h.act({ type: 'audit' }),
        work = h.enqueue(p)
      const plan = slate(h.org())
      h.update((s) => {
        const j = claim(s, review)
        j.automatic = true
        claim(s, work)
        j.steps = seats(s.orgs[0]).map((r, i) => ({
          actor: r.id,
          role: r.title,
          phase: i ? 'vote' : 'propose',
          approve: true,
          summary: 'agree',
        }))
        const e = assess(s, j, plan, models)
        assert.ok(e.deferred)
        if (mode === 'invalid') e.plan.projects = []
        finish(s, review, 'done')
      })
      h.reset()
      const q = h.start(async () => assert.fail('must not replay model calls'))
      q.tick()
      const event = () => h.state().events.find((x) => x.job === review && x.plan)
      assert.equal(event().deferred, true)
      if (mode === 'revoke') {
        h.act({ type: 'autoStructure', enabled: false, version: 0 })
        h.act({ type: 'autoStructure', enabled: true, version: 1 })
      }
      if (mode === 'stale') h.update((s) => s.orgs[0].rev++)
      h.act({ type: 'resolve', id: work })
      if (mode === 'resume') {
        const waiting = h.act({ type: 'audit' })
        const snapshot = structuredClone(h.state())
        flushDecisions({
          read: () => snapshot,
          update: () => assert.fail('queued review must keep its revision'),
        })
        h.act({ type: 'cancel', id: waiting })
      }
      q.tick()
      q.tick()
      assert.equal(event().deferred, undefined)
      assert.equal(event().proposal, mode === 'resume' ? 'accepted' : 'pending')
      assert.equal(h.org().roles.length, mode === 'resume' ? 10 : 9)
      if (mode === 'invalid') assert.ok(event().applyError)
    })
  }
})
test('periodic collective decision hires two, hands off the project, rollback restores queued owner', async (t) => {
  const h = harness(t)
  const owner = h.org().roles[4].id
  const project = h.project()
  h.act({ type: 'policy', mode: 'auto', every: 1 })
  let votes = 0
  h.start(async (spec) => {
    if (spec.phase === 'propose') return slate(h.org())
    if (spec.phase === 'vote') {
      votes++
      return { approve: true, reason: 'yes' }
    }
    return done
  })
  h.enqueue(project)
  await h.drain()
  const e = h.state().events[0]
  assert.equal(e.proposal, 'accepted')
  const report = h
    .state()
    .jobs.find((j) => j.id === e.job)
    .steps.find((x) => x.phase === 'report')
  assert.equal(report.ballot.passed, true)
  assert.equal(report.ballot.proposesOrganizationChange, true)
  assert.equal(report.ballot.organizationChanged, false)
  assert.equal(decisionFacts(e).organizationChanged, true)
  assert.equal(votes, 2)
  assert.equal(h.org().roles.length, 10)
  assert.notEqual(h.state().projects[0].owner, owner)
  assert.equal(h.org().retired[0].id, owner)
  const second = h.enqueue(project)
  assert.equal(h.state().jobs[0].owner, h.state().projects[0].owner)
  h.act({ type: 'undo', id: e.id })
  const restored = decisionFacts(h.state().events.find((x) => x.id === e.id))
  assert.equal(restored.passed, true)
  assert.equal(restored.organizationChanged, false)
  assert.equal(h.state().jobs[0].owner, owner)
  h.act({ type: 'cancel', id: second })
  assert.equal(h.state().projects[0].owner, owner)
  assert.equal(h.org().roles.length, 9)
})
test('no majority, incomplete handoff, cycle, or stale approval can mutate the roster', async (t) => {
  const h = harness(t)
  const o = h.org()
  let support = false
  const p = slate(o)
  assert.throws(() => prepare(h.state(), o, { ...p, handoffs: [] }, models))
  const invalid = structuredClone(p)
  invalid.roster[0].parent = 'new-1'
  assert.throws(() => prepare(h.state(), o, invalid, models))
  h.start(async (spec) =>
    spec.phase === 'propose' ? p : spec.phase === 'vote' ? { approve: support, reason: 'vote' } : done,
  )
  h.act({ type: 'audit' })
  await h.drain()
  assert.equal(h.state().events[0].proposal, undefined)
  assert.equal(decisionFacts(h.state().events[0]).passed, false)
  support = true
  h.act({ type: 'audit' })
  await h.drain()
  const e = h.state().events[0]
  assert.equal(e.proposal, 'pending')
  assert.equal(decisionFacts(e).passed, true)
  assert.equal(decisionFacts(e).organizationChanged, false)
  h.act({ type: 'rename', name: 'new' })
  assert.throws(() => h.act({ type: 'decide', id: e.id, accept: true }))
  assert.equal(h.org().roles.length, 9)
})
test('cancellation does not count as practice while the same role works in two isolated projects', async (t) => {
  const h = harness(t)
  mkdirSync(h.dir + '/a')
  mkdirSync(h.dir + '/b')
  const a = h.project({ directory: h.dir + '/a' }),
    b = h.project({ directory: h.dir + '/b' })
  let live = 0,
    max = 0
  const q = h.start(async (spec, signal) => {
    live++
    max = Math.max(live, max)
    try {
      await sleep(10, null, { signal })
      return done
    } finally {
      live--
    }
  })
  const id = h.enqueue(a)
  h.enqueue(b)
  q.tick()
  for (let i = 0; i < 100 && max < 2; i++) await sleep(2)
  h.act({ type: 'cancel', id })
  q.cancel(id)
  await h.drain()
  assert.equal(max, 2)
  assert.equal(h.state().jobs[1].status, 'canceled')
  assert.equal(h.org().count, 1)
  assert.equal(h.org().books[h.org().roles[4].id].runs, 1)
})
test('every turn resets the sandbox, role model and workspace for its own thread', () => {
  const spec = {
    role: { model: 'm', effort: 'high' },
    cwd: '/project',
    write: true,
    outputSchema: { type: 'object' },
  }
  const a = turnParams('one', spec)
  assert.equal(a.model, 'm')
  assert.equal(a.effort, 'high')
  assert.deepEqual(a.sandboxPolicy.writableRoots, ['/project'])
  assert.equal(a.sandboxPolicy.type, 'workspaceWrite')
  const b = turnParams('one', { ...spec, cwd: '/review', write: false })
  assert.equal(b.threadId, a.threadId)
  assert.deepEqual(b.runtimeWorkspaceRoots, ['/review'])
  assert.equal(b.sandboxPolicy.type, 'readOnly')
  assert.equal(b.approvalPolicy, 'never')
  assert.equal(b.outputSchema, spec.outputSchema)
})
test('successor receives the handoff and no personal methods; later edits leave the decision intact', async (t) => {
  const h = harness(t),
    original = h.org().roles[4].id
  const project = h.project()
  h.act({ type: 'policy', mode: 'auto', every: 2 })
  let delivered = false
  h.start(
    async (spec) => {
      if (spec.phase === 'propose') return slate(h.org())
      if (spec.phase === 'vote') return { approve: true, reason: 'yes' }
      if (spec.phase === 'work' && spec.role.id === original) return done
      if (spec.phase === 'work') {
        delivered = spec.prompt.includes('handoff pending checklist')
        assert.ok(!spec.prompt.includes('private-method'))
      }
      return done
    },
    undefined,
    async (spec, steps) => ({
      entries: steps.map((x) => ({
        step: x.step,
        lesson: 'experience',
        next: 'next',
        ...(x.phase === 'work' && spec.role.id === original
          ? { when: 'specific', how: 'private-method', verify: 'sample' }
          : {}),
      })),
    }),
  )
  h.enqueue(project)
  await h.drain()
  h.act({ type: 'audit' })
  await h.drain()
  const renamed = h.org().roles.find((x) => x.title === '界面开发 1')
  h.enqueue(project)
  await h.drain()
  assert.ok(delivered)
  h.act({ type: 'role', ...renamed, title: '新角色' })
  const event = h.state().events.find((e) => e.plan)
  assert.equal(event.plan.roles.find((r) => r.id === renamed.id).title, '界面开发 1')
})

import { pack, templateFor, yamlText } from '../plugins/codex-council/lib/portable.mjs'
test('YAML templates keep names and authority without broadening scoped or temporary links', (t) => {
  const h = harness(t)
  const p = h.project()
  const o = h.org()
  const [, lead, , , eng, be, pm] = o.roles
  o.name = 'true'
  lead.canManageOrg = true
  eng.title = 'null'
  eng.duty = '核实: #12\n- 核对 "A" 和 B\n---\n&noalias'
  o.links.push(
    ...[{ project: p }, { until: Date.now() + 50000 }, { suspended: 'old' }].map((v, i) => ({
      id: 'omit' + i,
      kind: ['mentor', 'review', 'audit'][i],
      source: pm.id,
      target: be.id,
      ...v,
    })),
  )
  const saved = structuredClone(o)
  const data = parse(yamlText(templateFor(o)), { maxAliasCount: 0, stringKeys: true })
  assert.deepEqual(o, saved)
  assert.equal(data.links.length, 2)
  assert.equal(data.roles[1].canManageOrg, true)
  assert.ok(!JSON.stringify(data).includes(p))
  const copy = organization(data.name, 'blank', models, blueprint(data, models))
  assert.equal(copy.name, o.name)
  assert.equal(copy.roles[4].duty, eng.duty)
  assert.deepEqual(
    copy.roles.map((r) => r.rank),
    o.roles.map((r) => r.rank),
  )
  assert.deepEqual(templateFor(copy), data)
  const bundle = pack(h.state(), o.id)
  bundle.links.push({
    id: 'old',
    kind: 'manage',
    source: lead.id,
    target: be.id,
    suspended: '旧管理线待核对',
  })
  const imported = parse(yamlText(bundle), { maxAliasCount: 0, stringKeys: true })
  assert.deepEqual(imported, JSON.parse(JSON.stringify(bundle)))
  h.act({ type: 'importOrg', bundle: imported })
  assert.equal(h.state().orgs.at(-1).bindings.length, 1)
  assert.equal(h.state().orgs.at(-1).links.at(-1).suspended, '旧管理线待核对')
})
import { teamFor } from '../plugins/codex-council/lib/relations.mjs'
test('two managers share one engineer; revoked scope stops waiting work and leaves the other project intact', async (t) => {
  const h = harness(t),
    [ceo, lead, other, , eng, be, pm] = h.org().roles
  const a = h.project({ manager: pm.id })
  const b = h.project({ manager: other.id, shared: false, members: [eng.id] })
  const scope = h.org().links.find((l) => l.project === b)
  assert.deepEqual(teamFor(h.org().links, h.state().projects[1]), [eng.id])
  assert.deepEqual(new Set(teamFor(h.org().links, h.state().projects[0])), new Set([eng.id, be.id]))
  assert.throws(() => h.project({ manager: other.id, shared: false, members: [be.id] }))
  assert.throws(() => h.act({ type: 'link', kind: 'manage', source: other.id, target: be.id, project: a }))
  assert.throws(() => h.act({ type: 'link', kind: 'peer', source: eng.id, target: eng.id }))
  h.act({ type: 'link', kind: 'mentor', source: pm.id, target: eng.id, project: b })
  const events = []
  h.start(async ({ phase, role }) => {
    events.push([phase, role.id])
    if (phase === 'mentor') h.act({ type: 'unlink', id: scope.id })
    return done
  })
  h.enqueue(b)
  await h.drain()
  assert.deepEqual(events, [
    ['mentor', pm.id],
    ['accept', other.id],
    ['report', ceo.id],
  ])
  assert.equal(h.state().jobs[0].status, 'blocked')
  assert.equal(h.state().jobs[0].cooperation.delivered.length, 0)
  h.enqueue(b)
  await h.drain()
  assert.equal(h.state().jobs[0].status, 'blocked')
  assert.equal(h.state().jobs[0].steps.length, 1)
  h.enqueue(a)
  await h.drain()
  assert.equal(h.state().jobs[0].status, 'done')
  assert.equal(h.org().roles[4].parent, lead.id)
  assert.equal(h.state().jobs[0].steps.find((x) => x.phase === 'accept').actor, pm.id)
})
test('a single delegation, review deduplication, independent audit veto and feedback', async (t) => {
  const h = harness(t),
    [, lead, security, qa, eng, be, pm, design] = h.org().roles
  const p = h.project({ manager: pm.id, write: true })
  for (const [kind, source, target] of [
    ['delegate', eng, be],

    ['peer', eng, be],
    ['review', lead, be],
    ['review', qa, be],
    ['audit', security, be],
  ])
    h.act({ type: 'link', project: p, source: source.id, target: target.id, kind })
  assert.throws(
    () => h.act({ type: 'link', project: p, source: be.id, target: eng.id, kind: 'delegate' }),
    /循环/,
  )
  const phases = []
  h.start(async ({ phase, role, write }) => {
    phases.push(phase)
    if (write) assert.equal(role.id, be.id)
    if (phase === 'delegate') return { role: be.id, reason: 'specialist' }
    if (phase === 'inspect') return { status: 'blocked', summary: 'missing evidence' }
    return done
  })
  h.enqueue(p)
  await h.drain()
  assert.deepEqual(phases, ['delegate', 'peer', 'work', 'review', 'review', 'inspect', 'accept', 'report'])
  assert.equal(h.state().jobs[0].status, 'blocked')
  assert.match(h.org().books[be.id].history[0].feedback, /missing evidence/)
  assert.equal(h.org().books[be.id].blocked, 1)
})
test('ordering respects deadlines, blocking work, aging and expired links', (t) => {
  const h = harness(t),
    p = h.project({ priority: 0 }),
    now = Date.now()
  const old = h.enqueue(p)
  const important = h.act({ type: 'run', id: p, priority: 2 })
  assert.equal(nextJob(h.state()), important)
  const urgent = h.act({ type: 'run', id: p, priority: 0, deadline: now + 600000, blocking: true })
  assert.equal(nextJob(h.state()), urgent)
  h.update((s) => {
    s.jobs.find((j) => j.id === old).created -= 7200000
  })
  assert.equal(nextJob(h.state()), old)
  const link = { ...h.org().links[0], until: now + 1 }
  assert.deepEqual(teamFor([link], { manager: link.source }, now), [link.target])
  assert.deepEqual(teamFor([link], { manager: link.source }, now + 1), [])
})
test('a vote can hand off a scoped membership and add a reporting link; rollback restores both', async (t) => {
  const h = harness(t),
    [, , mentor, , worker, , pm] = h.org().roles
  const project = h.project({ manager: pm.id, shared: false, members: [worker.id] })
  const before = h.org().links
  h.act({ type: 'policy', mode: 'auto', every: 1 })
  h.start(async ({ phase }) => {
    if (phase === 'propose')
      return {
        ...slate(h.org()),
        relations: [{ op: 'add', source: mentor.id, target: 'new-1', kind: 'mentor', project }],
      }
    if (phase === 'vote') return { approve: true, reason: 'coverage' }
    return done
  })
  h.act({ type: 'audit' })
  await h.drain()
  const assigned = h.state().projects[0].owner
  assert.notEqual(assigned, worker.id)
  assert.deepEqual(
    h
      .org()
      .links.filter((l) => l.project === project)
      .map((l) => l.target),
    [assigned, assigned],
  )
  h.act({ type: 'undo', id: h.state().events[0].id })
  assert.deepEqual(h.org().links, before)
  assert.equal(h.state().projects[0].owner, worker.id)
})
test('all phases recall their own improvements, portable methods and scopes survive migration without live data', async (t) => {
  const h = harness(t),
    [ceo, , , , worker, , manager] = h.org().roles
  const project = h.project({
    manager: manager.id,
    owner: 'auto',
    shared: false,
    members: [worker.id],
    write: true,
    interval: 60,
    goal: 'confidential-project-goal',
  })
  let cycle = 1
  h.start(
    async ({ role, phase, prompt }) => {
      if (cycle > 1) assert.ok(prompt.includes('try-' + phase))
      const previous = h.org().books?.[role.id]?.methods.find((c) => c.phase === phase && !c.replacedBy)
      return {
        ...done,
        used: previous?.id || '',
        portable: true,
        assignments: [{ role: worker.id, task: 'test' }],
      }
    },
    undefined,
    async (spec, steps) => ({
      entries: steps.map((x) => ({
        step: x.step,
        lesson: 'private-lesson',
        next: 'try-' + x.phase,
        revise: cycle === 2 ? x.used : '',
        when: 'condition',
        how: x.phase + '-' + cycle,
        verify: 'proof',
      })),
    }),
  )
  for (; cycle <= 2; cycle++) {
    h.enqueue(project)
    await h.drain()
  }
  assert.equal(h.org().books[ceo.id].history[0].lesson, 'private-lesson')
  assert.ok(
    !recall(h.org(), ceo, { project: 'another' }, 'report').methods.length &&
      recall(h.org(), ceo, { project }, 'report').methods.some((x) => x.how === 'report-2'),
  )
  assert.deepEqual(
    recall(h.org(), manager, { project }, 'dispatch').methods.map((c) => c.how),
    ['dispatch-2', 'dispatch-1'],
  )
  const source = pack(h.state(), h.org().id)
  const bundle = parse(yamlText(source), { stringKeys: true, maxAliasCount: 0 })
  assert.deepEqual(bundle, JSON.parse(JSON.stringify(source)))
  for (const token of [
    h.dir,
    'confidential-project-goal',
    'private-lesson',
    '"write"',
    '"interval"',
    '"history"',
  ])
    assert.ok(!JSON.stringify(bundle).includes(token))
  const other = harness(t)
  const bad = structuredClone(bundle)
  bad.roles[1].parent = bad.roles[4].id
  assert.throws(() => other.act({ type: 'importOrg', bundle: bad }))
  assert.equal(other.state().orgs.length, 1)
  const id = other.act({ type: 'importOrg', bundle })
  const o = other.state().orgs.find((x) => x.id === id),
    w = o.roles[4],
    b = o.bindings[0]
  assert.notEqual(id, h.org().id)
  assert.notEqual(w.id, worker.id)
  assert.equal(other.state().projects.length, 0)
  assert.equal(other.state().jobs.length, 0)
  assert.equal(recall(o, w, { project: 'other' }, 'work').methods.length, 0)
  const pid = other.act({
    type: 'project',
    org: id,
    rev: o.rev,
    binding: b.id,
    directory: other.dir,
    goal: 'local',
    interval: 0,
  })
  assert.equal(pid, b.id)
  assert.deepEqual(
    recall(o, w, { project: pid }, 'work').methods.map((c) => c.how),
    ['work-2', 'work-1'],
  )
  assert.equal(other.state().projects[0].write, false)
  assert.deepEqual(teamFor(o.links, other.state().projects[0]), [w.id])
  other.reset()
  assert.equal(other.state().orgs[1].bindings.length, 0)
  assert.equal(other.state().orgs[1].books[w.id].methods.length, 2)
})

import { extract } from '../plugins/codex-council/lib/history.mjs'
test('top down dispatch uses matrix authority automatically; parallel siblings only see their own feedback', async (t) => {
  const h = harness(t)
  const [ceo, tech, ops, product, fe, be, pm, design] = h.org().roles
  const p = h.project({ owner: 'auto' })
  let concurrent = 0,
    peak = 0
  const route = new Map(
    [
      [ceo, [ops, product]],
      [ops, [pm]],
      [pm, [be, fe]],
      [product, [design]],
    ].map(([r, targets]) => [r.id, targets]),
  )
  h.start(async ({ role, phase }) => {
    if (phase === 'dispatch')
      return {
        assignments: route
          .get(role.id)
          .map((r) => ({ role: r.id, task: r.title, after: [], write: false })),
      }
    if (phase === 'work') {
      peak = Math.max(peak, ++concurrent)
      await sleep(20)
      concurrent--
    }
    return { ...done, summary: role.title + '-' + phase }
  })
  h.enqueue(p)
  await h.drain()
  const job = h.state().jobs[0]
  assert.equal(job.status, 'done')
  assert.ok(peak >= 2)
  assert.deepEqual(job.steps.find((x) => x.actor === be.id && x.phase === 'work').route, [
    ceo.title,
    ops.title,
    pm.title,
    be.title,
  ])
  assert.equal(job.steps.find((x) => x.subject === be.id && x.phase === 'review').actor, tech.id)
  const feedback = h.org().books[be.id].history[0].feedback
  assert.ok(feedback.includes(pm.title) && !feedback.includes(product.title))
  assert.equal(job.steps.at(-1).actor, ceo.id)
  assert.deepEqual(job.live, [])
})
test('sibling dependencies cannot cycle or bypass the chain; one blocker skips only dependent work', async (t) => {
  const h = harness(t),
    [ceo, tech, ops, product, fe] = h.org().roles
  const p = h.project({ owner: 'auto', review: 'none' })
  let invalid = 0
  h.start(async ({ role, phase }) => {
    if (phase === 'dispatch') {
      if (role.id !== ceo.id) return { assignments: [] }
      return {
        assignments:
          invalid === 2
            ? [{ role: fe.id, task: 'skip' }]
            : [
                { role: tech.id, task: 'service', after: invalid ? [ops.id] : [] },
                { role: ops.id, task: 'schedule', after: [tech.id] },
                { role: product.id, task: 'guide', after: [] },
              ],
      }
    }
    if (phase === 'work' && role.id === tech.id) return { status: 'blocked', summary: 'bad service' }
    return done
  })
  for (; invalid < 3; invalid++) {
    h.enqueue(p)
    await h.drain()
    const j = h.state().jobs[0]
    assert.equal(j.status, 'blocked')
    assert.deepEqual(
      j.steps.filter((x) => x.phase === 'work').map((x) => x.actor),
      invalid ? [] : [tech.id, product.id],
    )
    assert.equal(j.steps.at(-1).phase, 'report')
  }
})
test('workspace writes are exclusive and accepted prerequisites reach their dependent branch', async (t) => {
  const h = harness(t),
    [ceo, tech, ops, product] = h.org().roles
  const p = h.project({ owner: 'auto', review: 'none', write: true })
  let writers = 0,
    peak = 0,
    seen = false,
    waiting
  h.start(async ({ role, phase, write, prompt }) => {
    if (phase === 'dispatch')
      return {
        assignments:
          role.id !== ceo.id
            ? []
            : [tech, ops, product].map((r) => ({
                role: r.id,
                task: r.title,
                write: true,
                after: r === product ? [tech.id] : [],
              })),
      }
    if (phase === 'work') {
      assert.ok(write)
      if (role.id === product.id) seen = prompt.includes('upstream-proof')
      peak = Math.max(peak, ++writers)
      await sleep(10)
      const job = h.state().jobs[0]
      const queued = job.live.find((x) => x.phase === 'waiting')
      if (queued) waiting ??= { ...queued, offset: job.steps.length }
      writers--
      return { ...done, summary: 'upstream-proof' }
    }
    return done
  })
  h.enqueue(p)
  await h.drain()
  assert.equal(peak, 1)
  assert.ok(seen)
  const job = h.state().jobs[0]
  const next = job.steps
    .slice(waiting.offset)
    .find((x) => x.actor === waiting.actor && x.branch === waiting.branch)
  assert.equal(waiting.waitingFor, next.phase)
  assert.ok(waiting.since >= job.started)
  assert.deepEqual(job.live, [])
})

const sourceHistory = { id: '00000000-0000-0000-0000-000000000019', title: '项目交接测试' }
const oldTurn = { thread: sourceHistory.id, turn: 'old', key: 'T1', text: '已完成导航，偏好键盘操作。' }
const pastSummary = {
  progress: '导航改动待核实', next: '完成搜索框', preferences: '优先键盘操作', constraints: '不改变导航',
  verification: '未验收', goal: '改进搜索体验', decision: 'continue',
}

test('conversation handover passes project context to current and future work without broad history access', async (t) => {
  const h = harness(t)
  const project = h.project({write: true})
  const action = { type: 'takeover', project, directory: h.dir, thread: sourceHistory, write:true }
  const calls = []
  h.start(async (spec) => {
    calls.push(spec)
    if (spec.phase === 'handover') return {...pastSummary, tokens: 331}
    return done
  }, async ({threads,complete}) => {
    assert.equal(complete, true)
    assert.deepEqual(threads, [sourceHistory])
    return [oldTurn]
  })
  assert.throws(() => h.act({...action,write:false}), /权限/)
  const id = h.act(action)
  assert.throws(() => h.act(action), /未结束/)
  await h.drain()
  const brief = h.state().projects[0].handover
  assert.equal(brief.id, id)
  assert.equal(brief.brief.preferences, pastSummary.preferences)
  assert.equal(h.org().sources?.length || 0,0)
  assert.equal(calls[0].phase,'handover')
  assert.equal(calls[0].write,false)
  assert.equal(calls[0].networkAccess,false)
  assert.notEqual(calls[0].cwd,h.dir)
  assert.match(calls[0].prompt,/已完成导航/)
  assert.match(calls.find(c=>c.phase==='work').prompt,/优先键盘操作/)
  assert.equal(h.state().jobs[0].steps[0].tokens,331)
  calls.length=0
  h.enqueue(project)
  await h.drain()
  assert.equal(calls.some(c=>c.phase==='handover'),false)
  assert.match(calls.find(c=>c.phase==='work').prompt,/优先键盘操作/)
  h.act({type:'forgetHandover',id:project})
  assert.equal(h.state().projects[0].handover,undefined)
})

test('conversation handover honours a late pause and never runs development from an incomplete import', async (t)=>{
  const h=harness(t)
  const calls=[]
  h.start(async spec=>{
    calls.push(spec)
    return {...pastSummary,decision:spec.prompt.includes('先暂停')?'pause':'continue'}
  },async()=>[{...oldTurn,text:'甲'.repeat(38000)+'先暂停'}])
  const id=h.act({type:'takeover',directory:h.dir,thread:sourceHistory})
  await h.drain()
  assert.deepEqual(calls.map(x=>x.phase),['handover','handover'])
  assert.match(calls[1].prompt,/优先键盘操作/)
  const j=h.state().jobs.find(j=>j.id===id)
  assert.equal(j.status,'blocked')
  assert.equal(j.write,false)
  assert.equal(j.sessionImport.decision,'pause')
  assert.equal(h.state().projects[0].handover.brief.decision,'pause')
})

test('full conversation review delivers ordered supplements and visible replies to each role before adopting methods', async (t)=>{
  const h=harness(t)
  const worker=h.org().roles.at(-1), other=h.org().roles[2]
  const prompts=new Map()
  h.start(async spec=>{
    const id=spec.role.id
    const list=prompts.get(id)||[]
    list.push(spec.prompt)
    prompts.set(id,list)
    if(id===other.id && list.length===2)throw Error('测试中断')
    const m={phase:'work',when:'校验导航',how:'逐项核对键盘操作',verify:'确认焦点可见',source:'T60'}
    return {summary:'键盘优先',methods:id===worker.id||id===other.id?[m]:[{...m,source:'D1'}]}
  },async()=>{
    const rows=[oldTurn]
    rows.full=Array.from({length:60},(_,i)=>({...oldTurn,key:'T'+(i+1),turn:'source-'+(i+1),
      text:'x'.repeat(1100)+(i===59?'用户 中途改用键盘\n进度 已调整焦点\n回复 已完成':'')}))
    rows.scanned=60
    return rows
  })
  h.act({type:'study',threads:[sourceHistory],share:false})
  await h.drain()
  assert.equal(prompts.size,h.org().roles.length)
  for(const list of prompts.values()){
    assert.equal(list.length,2)
    assert.match(list[1],/中途改用键盘.*已调整焦点.*已完成/)
  }
  const j=h.state().jobs[0]
  assert.equal(j.learned.failed,1)
  assert.equal(j.learned.added,1)
  assert.equal(j.study.coverage.find(c=>c.actor===other.id).parts,1)
  assert.equal(h.org().books[worker.id].methods[0].reference.turn,'source-60')
  assert.equal(h.org().books[worker.id].methods[0].candidate,true)
})

test('all roles independently learn from selected evidence, even if a separate reorganization fails', async (t) => {
  assert.equal(
    extract({
      status: 'completed',
      items: [
        { type: 'commandExecution', aggregatedOutput: 'never' },
        { type: 'agentMessage', text: 'ignored' },
      ],
    }),
    undefined,
  )
  const input = extract({
    status: 'completed',
    items: [
      { type: 'userMessage', content: [{ type: 'text', text: 'cover missing fields API_KEY=secret123' }] },
      { type: 'commandExecution', aggregatedOutput: 'never' },
      { type: 'agentMessage', phase: 'commentary', text: 'never' },
      { type: 'agentMessage', phase: 'final_answer', text: 'covered three cases' },
    ],
  })
  assert.ok(input.includes('three cases') && !input.includes('secret123') && !input.includes('never'))
  const h = harness(t),
    worker = h.org().roles[5],
    thread = { id: '00000000-0000-0000-0000-000000000001', title: 'test' }
  h.act({ type: 'policy', mode: 'auto', every: 3 })
  const actors = new Set()
  let proposal = false
  const method = {
    phase: 'work',
    when: 'optional field',
    how: 'three cases',
    verify: 'different results',
    source: 'T1',
  }
  h.start(
    async (spec) => {
      if (spec.phase === 'learn') {
        actors.add(spec.role.id)
        assert.equal(spec.write, false)
        assert.ok(!spec.outputSchema.properties.roster)
        const own = spec.role.id === worker.id
        return {
          summary: 'tested',
          methodology: {
            text: '先核实已知的边界条件，再检查哪些反例足以改变原结论。',
            source: own ? 'T1' : 'D999',
          },
          methods: [
            ...(own ? [method] : []),
            ...(!spec.role.parent ? [{ ...method, phase: 'report' }] : []),
            { ...method, role: 'other' },
            { ...method, source: 'T99' },
          ],
        }
      }
      if (spec.phase === 'propose') {
        proposal = true
        assert.ok(!spec.outputSchema.properties.methods)
        return { ...slate(h.org()), evidence: ['T1'] }
      }
      if (spec.phase === 'vote') return { approve: false, reason: 'do not reorganize' }
      return done
    },
    async ({ threads }) => {
      assert.deepEqual(threads, [thread])
      return [{ ...thread, thread: thread.id, turn: 'case-one', key: 'T1', text: input }]
    },
  )
  const request = { type: 'study', threads: [thread], share: false }
  h.act({ ...request, structure: true })
  await h.drain()
  assert.equal(actors.size, h.org().roles.length)
  assert.ok(proposal)
  assert.equal(decisionFacts(h.state().events[0]).passed, false)
  const event = h.state().events.find((e) => e.learned)
  assert.equal(event.learned.length, 2)
  assert.equal(event.learned[0].reference.turn, 'case-one')
  assert.deepEqual(
    h.state().jobs[0].approaches.map((x) => x.actor),
    [worker.id],
  )
  assert.deepEqual(h.org().books[worker.id].projects['@pending'].methodology.evidence, {
    thread: thread.id,
    turn: 'case-one',
  })
  assert.ok(!JSON.stringify(h.state()).includes('cover missing fields'))
  assert.equal(h.org().roles.length, 9)
  assert.equal(h.org().sources?.length || 0, 0)
  assert.deepEqual(recall(h.org(), worker, { project: 'new-project' }, 'work').methods, [])
  const methods = () => h.org().books[worker.id].methods.filter((x) => x.project === '@pending')
  assert.ok(methods()[0].candidate)
  assert.equal(methods()[0].good, 0)
  assert.equal(h.org().links.length, 2)
  assert.ok(!JSON.stringify(pack(h.state(), h.org().id)).includes(thread.id))
  proposal = false
  h.act(request)
  await h.drain()
  assert.equal(proposal, false)
  assert.equal(h.state().jobs[0].learned.added, 0)
  assert.equal(methods().length, 1)
  assert.equal(h.org().studyHistory[0].count, 2)
  assert.equal(h.org().studyHistory.length, 1)
  method.revise = methods()[0].id
  method.how = 'check three cases independently'
  h.act(request)
  await h.drain()
  assert.equal(methods().length, 2)
  const newer = h.org().books[worker.id].methods.find((x) => x.version === 2)
  assert.ok(newer.candidate)
  assert.equal(newer.previous, method.revise)
  assert.equal(h.org().studyHistory[0].count, 3)
  h.reset()
  assert.equal(h.org().studyHistory[0].count, 3)
})

function split(...targets) {
  return {
    assignments: targets.map((x) => ({
      role: x.id,
      task: x.task || x.title,
      write: x.write || false,
      after: [],
    })),
  }
}
// The same worker owns two different branches. Capture real steps while the
// role tree exists, then let the runner call finish(..., 'failed') and reload.
for (const review of ['parent', 'adaptive'])
  test('failed archive keeps sibling review: ' + review, async (t) => {
    const h = harness(t)
    const [chief, lead, , , tester, worker] = h.org().roles
    const verifier = review === 'parent' ? lead : tester
    const directory = join(h.dir, 'archive')
    mkdirSync(directory)
    const id = h.enqueue(h.project({ owner: 'auto', directory, write: true, review }))
    const job = () => h.state().jobs.find((j) => j.id === id)
    const failure = Error('第二条分支读取账单失败')
    let before,
      reviewing,
      runs = 0
    const q = h.start(async ({ phase, role, cwd }) => {
      if (phase === 'dispatch') {
        if (role.id === chief.id) return split({ ...lead, write: true })
        return {
          assignments: ['导出编号', '读取账单'].map((task, index) => ({
            role: worker.id,
            task,
            write: true,
            parallel: true,
            after: [],
            needs: index ? [1] : [],
            ...(review === 'adaptive' && { reviewer: tester.id, reviewReason: '核对编号', reviewGap: '' }),
          })),
        }
      }
      if (phase === 'work') {
        if (++runs === 2) throw failure
        writeFileSync(join(cwd, 'order.txt'), 'order-17')
        return { ...done, evidence: { source: 'order.txt', verified: 'order-17', gaps: '' } }
      }
      if (phase === 'review') {
        reviewing = structuredClone(job())
        return {
          ...done,
          checks: {
            mode: 'targeted',
            method: '读取导出编号',
            verified: readFileSync(join(cwd, 'order.txt'), 'utf8'),
            gaps: '',
          },
        }
      }
      if (phase === 'report') {
        // runParts collects individual errors. Propagate this one to the
        // execution boundary to exercise failed rather than blocked archival.
        before = structuredClone(job())
        throw failure
      }
      return done
    })
    q.tick()
    for (let i = 0; i < 500 && !job().ended; i++) await sleep(5)
    assert.equal(job().status, 'failed', job().message)
    assert.equal(job().message, failure.message)
    assert.equal(runs, 2)
    assert.equal(before.status, 'running')
    assert.equal(before.snapshot.find((r) => r.id === worker.id).parent, lead.id)
    assert.ok(before.failures.some((s) => s.phase === 'work' && s.reason === failure.message))
    const work = before.steps.find((x) => x.phase === 'work')
    const check = before.steps.find((x) => x.phase === 'review')
    const waiting = reviewing.dependencyWaits.find((w) => !w.end)
    assert.deepEqual(waiting.upstreamBranches, [work.branch])
    assert.notEqual(waiting.branch, work.branch)
    assert.ok(before.dependencyWaits.find((w) => w.branch === waiting.branch).end)
    assert.ok(
      reviewing.live.some(
        (s) => s.phase === 'review' && s.actor === verifier.id && s.branch === work.branch,
      ),
    )
    assert.deepEqual(
      [work.status, work.actor, work.via, work.assignedBy, work.attempt],
      ['done', worker.id, '直属', lead.id, 1],
    )
    if (review === 'adaptive') {
      assert.equal(work.reviewPlan.reviewer, tester.id)
      assert.equal(work.reviewPlan.reason, '核对编号')
    }
    assert.ok(work.instanceId && check.instanceId && check.instanceId !== work.instanceId)
    assert.deepEqual(
      [check.status, check.actor, check.subject, check.branch, check.attempt, check.reviewOf],
      ['done', verifier.id, worker.id, work.branch, work.attempt, work.instanceId],
    )
    assert.equal(check.checks.verified, 'order-17')
    assert.equal(check.checks.method, '读取导出编号')
    assert.equal(check.checks.gaps, '')
    assert.equal(work.evidence.source, 'order.txt')
    assert.equal(work.published[0].path, 'order.txt')
    assert.ok(work.published[0].digest)
    assert.deepEqual(check.reviewedFiles, work.published)
    assert.equal(check.coverage.entry.status, 'pass')
    const branchFacts = (j) =>
      JSON.parse(
        JSON.stringify({
          steps: j.steps.filter((s) => s.branch === work.branch),
          instances: j.instances.filter((i) => i.branch === work.branch),
          waits: j.dependencyWaits,
        }),
      )
    function verifyArchive() {
      assert.equal(job().status, 'failed')
      assert.ok(!job().snapshot)
      assert.equal(job().reviewParents[worker.id], lead.id)
      assert.deepEqual(branchFacts(job()), branchFacts(before))
      assert.ok(!job().steps.some((s) => s.branch === waiting.branch && s.phase === 'review'))
    }
    verifyArchive()
    await q.stop()
    h.reset()
    verifyArchive()
  })

test('adaptive reviews let the lead choose the verifier, fix twice with feedback and sign off separately', async (t) => {
  const h = harness(t)
  const [chief, lead, , , tester, worker] = h.org().roles
  h.update((s) => {
    const qa = s.orgs[0].roles.find((r) => r.id === tester.id)
    qa.title = '测试工程师'
    qa.duty = '独立复核交付及回归测试'
  })
  const p = h.project({ owner: 'auto', review: 'adaptive', write: true })
  const id = h.enqueue(p)
  let runs = 0,
    checks = 0
  h.start(async ({ role, phase, write, outputSchema, prompt }) => {
    if (phase === 'dispatch') {
      assert.ok(outputSchema.properties.assignments.items.required.includes('reviewer'))
      if (role.id === chief.id) return split({ ...lead, write: true })
      assert.match(prompt, /测试工程师/)
      return {
        assignments: [
          {
            role: worker.id,
            task: '按技术方案实现',
            write: true,
            after: [],
            reviewer: tester.id,
            reviewReason: '独立回归',
            reviewGap: '',
          },
        ],
      }
    }
    if (phase === 'work') {
      assert.equal(role.id, worker.id)
      assert.equal(write, true)
      if (runs) assert.ok(prompt.includes('问题' + runs))
      return {
        ...done,
        summary: '版本' + ++runs,
        evidence: { source: 'v' + runs, verified: '本地提交', gaps: '' },
      }
    }
    assert.equal(write, false)
    if (phase === 'review') {
      assert.equal(role.id, tester.id)
      const needs = ++checks < 3
      return {
        status: needs ? 'blocked' : 'done',
        summary: '问题' + checks,
        blockedBy: needs ? 'delivery' : 'none',
        returnForCorrection: needs,
        checks: { mode: 'targeted', method: '回归', verified: '版本' + checks, gaps: '' },
      }
    }
    assert.notEqual(phase, 'reviewPlan')
    return done
  })
  await h.drain()
  const job = h.state().jobs.find((x) => x.id === id)
  assert.equal(job.status, 'done', job.message + JSON.stringify(job.steps.map((x) => [x.phase, x.summary])))
  assert.equal(runs, 3)
  assert.equal(checks, 3)
  assert.equal(job.cooperation.delivered[0].reviewPlan.reason, '独立回归')
  assert.equal(job.cooperation.reviewReturns, 2)
  assert.equal(job.steps.find((x) => x.phase === 'accept').actor, lead.id)
  assert.equal(job.steps.find((x) => x.phase === 'report').actor, chief.id)
})
test('direct sign-off receives the current review and work tails after rework, not a sliced history', async (t) => {
  const h = harness(t)
  const [chief, lead, , , tester, worker] = h.org().roles
  const p = h.project({ owner: 'auto', review: 'adaptive', write: true })
  const id = h.enqueue(p)
  const digest = '0123456789abcdef'.repeat(4)
  let attempts = 0,
    received,
    reported
  h.start(async ({ role, phase, prompt }) => {
    if (phase === 'dispatch') {
      if (role.id === chief.id) return split({ ...lead, write: true })
      return {
        assignments: [
          {
            role: worker.id,
            task: '实施',
            write: true,
            after: [],
            reviewer: tester.id,
            reviewReason: '独立回归',
            reviewGap: '',
          },
        ],
      }
    }
    if (phase === 'work') {
      attempts++
      return {
        ...done,
        summary: attempts === 1 ? '旧交付'.repeat(700) : '实现'.repeat(1340) + '交付末尾' + digest,
        evidence: { source: 'artifact', verified: '本机确认', gaps: '' },
      }
    }
    if (phase === 'review') {
      const repair = attempts === 1
      return {
        status: repair ? 'blocked' : 'done',
        summary: repair ? '旧版缺陷，补充核验' : '验收'.repeat(3150) + '复核末尾' + digest,
        blockedBy: repair ? 'delivery' : 'none',
        returnForCorrection: repair,
        checks: { mode: 'targeted', method: '复验', verified: '复验检查', gaps: '' },
      }
    }
    if (phase === 'accept') {
      received = prompt
      return { ...done, summary: '主管'.repeat(1200) + '签收末尾' + digest }
    }
    if (phase === 'report') reported = prompt
    return done
  })
  await h.drain()
  const job = h.state().jobs.find((x) => x.id === id)
  assert.equal(job.status, 'done', job.message)
  assert.equal(attempts, 2)
  assert.ok(received?.includes('复核末尾' + digest), 'review tail missing')
  assert.ok(received.includes('交付末尾' + digest), 'work tail missing')
  assert.ok(!received.includes('旧交付'.repeat(50)), 'superseded delivery in sign-off')
  assert.ok(reported?.includes('签收末尾' + digest), 'supervisor tail missing')
  assert.ok(!reported.includes('复核末尾' + digest), 'raw leaf review leaked up a second level')
  const accept = job.steps.find((x) => x.phase === 'accept')
  const refs = accept.deliveries[0].receiptRefs
  assert.deepEqual(
    refs.map((r) => [r.phase, r.attempt, r.actor]),
    [
      ['work', 2, worker.id],
      ['review', 2, tester.id],
    ],
  )
  h.reset()
  const restored = h.state().jobs.find((x) => x.id === id)
  const { receiptAccess } = await import('../plugins/codex-council/lib/delivery-records.mjs')
  const access = receiptAccess({ tool: { name: 'test', description: '' } }, { read: h.state }, job, lead.id)
  const get = (query, offset = 0, job = id) =>
    access.call({ tool: 'test', arguments: { query, offset, job } }, new AbortController().signal)
  const read = (result) => JSON.parse(result.contentItems[0].text)
  assert.equal(read(get('@receipts')).items.length, 2)
  const query = '@receipt ' + refs[1].digest
  assert.equal(get(query, 0, 'other').success, false)
  const first = read(get(query))
  assert(first.next > 0)
  let raw = first.text
  let next = first.next
  while (next) {
    const more = read(get(query, next))
    raw += more.text
    next = more.next
  }
  assert.ok(JSON.parse(raw).summary.endsWith('复核末尾' + digest))
  for (const r of refs) {
    assert.equal(r.job, id)
    assert.equal(r.branch, '1.1.1')
    assert.equal(restored.steps[r.slot].actor, r.actor)
    const step = restored.steps[r.slot]
    assert.ok((step.summary + (step.receiptTail || '')).endsWith(digest))
  }
  h.update((s) => {
    delete s.jobs.find((x) => x.id === id).steps.find((x) => x.phase === 'accept').deliveries[0].receiptRefs
  })
  assert.equal(get(query).success, true)
  h.update((s) => (s.projects.find((x) => x.id === p).write = false))
  assert.equal(get(query).success, false)
})
test('repeated verification gaps can staff a new reviewer by ballot for the next execution', async (t) => {
  const h = harness(t)
  const [, lead, , , , worker] = h.org().roles
  h.act({ type: 'policy', mode: 'auto', every: 12 })
  const p = h.project({ owner: worker.id, review: 'adaptive' })
  const hired = () => h.org().roles.find((r) => r.title === '质量专员')
  h.start(async ({ phase, prompt }) => {
    if (phase === 'reviewPlan') {
      if (hired()) assert.match(prompt, /质量专员/)
      return {
        reviewer: hired()?.id || lead.id,
        reviewReason: '验收覆盖',
        reviewGap: hired() ? '' : '日常回归需要独立岗位',
      }
    }
    if (phase === 'review')
      return { ...done, checks: { mode: 'full', method: '回归', verified: '日志', gaps: '' } }
    if (phase === 'propose') {
      assert.match(prompt, /日常回归需要独立岗位/)
      return {
        keep: false,
        reason: '补足回归能力',
        roster: [
          ...h.org().roles.slice(1),
          { ...worker, id: 'new-verifier', title: '质量专员', duty: '负责独立验证', parent: lead.id },
        ],
        relations: [],
        handoffs: [],
      }
    }
    if (phase === 'vote') return { approve: true, reason: '通过' }
    return done
  })
  h.enqueue(p)
  await h.drain()
  assert.ok(!hired())
  h.enqueue(p)
  await h.drain()
  assert.ok(hired())
  const id = h.enqueue(p)
  await h.drain()
  const job = h.state().jobs.find((j) => j.id === id)
  assert.equal(job.status, 'done')
  assert.equal(job.steps.find((x) => x.phase === 'review').actor, hired().id)
})
test('adaptive direct assignment rejects self-review before writing and keeps mandatory reviewers', async (t) => {
  const h = harness(t)
  const [, lead, , , tester, worker] = h.org().roles
  const p = h.project({ owner: worker.id, review: 'adaptive', write: true })
  const id = h.enqueue(p)
  let bad = true,
    writes = 0
  h.start(async ({ phase, role, write }) => {
    if (write) writes++
    if (phase === 'reviewPlan') {
      assert.equal(role.id, lead.id)
      return { reviewer: bad ? worker.id : tester.id, reviewReason: '技术适配', reviewGap: '' }
    }
    if (phase === 'review')
      return { ...done, checks: { mode: 'full', verified: '核验', method: '验证', gaps: '' } }
    return done
  })
  await h.drain()
  assert.equal(h.state().jobs.find((x) => x.id === id).status, 'blocked')
  assert.equal(writes, 0)
  bad = false
  const good = h.enqueue(p)
  await h.drain()
  const job = h.state().jobs.find((x) => x.id === good)
  assert.equal(job.status, 'done', job.message)
  assert.equal(job.steps.find((x) => x.phase === 'review').actor, tester.id)
  h.act({ type: 'link', source: lead.id, target: worker.id, kind: 'review' })
  const required = h.enqueue(p)
  await h.drain()
  assert.ok(
    h
      .state()
      .jobs.find((x) => x.id === required)
      .steps.some((x) => x.phase === 'review' && x.actor === lead.id),
  )
})
test('three managers across uneven branches negotiate a single lead before any work and all receive the result', async (t) => {
  const h = harness(t),
    [ceo, tech, ops, product, fe, , pm] = h.org().roles
  h.act({ type: 'link', source: product.id, target: fe.id, kind: 'delegate' })
  const p = h.project({ owner: 'auto' })
  const decisions = [],
    accept = []
  const route = new Map([
    [ceo.id, [tech, ops, product]],
    [ops.id, [pm]],
  ])
  h.start(async ({ phase, role, prompt, write }) => {
    if (phase === 'dispatch') {
      if (role.id === pm.id) await sleep(15)
      return split(...(route.get(role.id) || [fe]))
    }
    if (phase === 'negotiate' || phase === 'respond') {
      assert.equal(write, false)
      if (phase === 'respond') assert.match(prompt, /采用第三方的安排/)
      decisions.push(role.title)
      return { choice: 'M3', reason: '采用第三方的安排' }
    }
    if (phase === 'accept') accept.push([role.id, prompt.includes('single proof')])
    if (phase === 'work') return { ...done, summary: 'single proof' }
    return done
  })
  h.enqueue(p)
  await h.drain()
  const job = h.state().jobs[0]
  assert.equal(job.status, 'done')
  assert.deepEqual(decisions, [tech.title, pm.title, product.title])
  assert.equal(job.conflicts[0].status, 'agreed')
  const workers = job.steps.filter((x) => x.phase === 'work')
  assert.equal(workers.length, 1)
  assert.equal(workers[0].assignedBy, product.id)
  assert.equal(workers[0].via, '授权委派')
  assert.equal(job.steps.find((x) => x.phase === 'review').actor, tech.id)
  for (const lead of [tech, pm, product]) assert.ok(accept.some(([id, proof]) => id === lead.id && proof))
  assert.ok(
    h.org().books[pm.id].history.some((x) => x.phase === 'respond' && x.feedback.includes('统一派给')),
  )
})
test('only a common superior can settle conflicting proposals; a redirect keeps the original limits', async (t) => {
  const h = harness(t),
    [ceo, tech, , , fe, be, pm] = h.org().roles
  h.act({ type: 'move', id: pm.id, parent: ceo.id })
  const p = h.project({ owner: 'auto', write: true })
  h.start(async ({ phase, role, prompt }) => {
    if (phase === 'dispatch')
      return role.id === ceo.id
        ? split({ ...tech, write: true }, { ...pm, write: true })
        : split({ ...fe, task: role.title, write: role.id === tech.id })
    if (phase === 'negotiate') return { choice: 'Q1', reason: '先修复' }
    if (phase === 'respond') return { choice: 'R2-1', reason: '改派即可' }
    if (phase === 'arbitrate') {
      assert.equal(role.id, ceo.id)
      assert.match(prompt, /先修复/)
      assert.match(prompt, /改派即可/)
      assert.ok(!prompt.includes('"M1"'))
      return { choice: 'R2-1', reason: '两人可分别完成' }
    }
    return done
  })
  h.enqueue(p)
  await h.drain()
  const job = h.state().jobs[0]
  assert.equal(job.status, 'done')
  assert.equal(job.conflicts[0].status, 'arbitrated')
  assert.equal(job.conflicts[0].judge, ceo.title)
  const work = job.steps.filter((x) => x.phase === 'work')
  assert.equal(work.length, 2)
  assert.equal(work.find((x) => x.actor === fe.id).write, true)
  const redirect = work.find((x) => x.actor === be.id)
  assert.equal(redirect.write, false)
  assert.equal(redirect.assignedBy, pm.id)
})
test('same worker on two projects never negotiates, merges or passes work products between projects', async (t) => {
  const h = harness(t),
    [, , ops, , fe, , pm] = h.org().roles
  for (const dir of ['one', 'two']) mkdirSync(h.dir + '/' + dir)
  const one = h.project({ name: 'project1', goal: 'red-only', manager: pm.id, directory: h.dir + '/one' })
  const two = h.project({
    name: 'project2',
    goal: 'blue-only',
    manager: ops.id,
    shared: false,
    members: [fe.id],
    directory: h.dir + '/two',
  })
  const executions = [],
    hold = Promise.withResolvers()
  h.update((s) => {
    s.orgs[0].roles.find((x) => x.id === fe.id).instanceLimit = 1
  })
  const q = h.start(async ({ phase, prompt, cwd, role }) => {
    if (phase === 'negotiate' || phase === 'respond') throw Error('unexpected cross-project negotiation')
    if (phase === 'work') {
      assert.equal(role.id, fe.id)
      assert.doesNotMatch(prompt, cwd.endsWith('one') ? /blue-only/ : /red-only/)
      executions.push(cwd)
      await hold.promise
    }
    return done
  })
  h.enqueue(one)
  h.enqueue(two)
  q.tick()
  try {
    for (let i = 0; i < 100 && executions.length !== 2; i++) await sleep(5)
    assert.deepEqual(executions.sort(), [join(h.dir, 'one'), join(h.dir, 'two')])
  } finally {
    hold.resolve()
    await h.drain()
  }
  assert.ok(h.state().jobs.every((x) => x.status === 'done' && !x.conflicts?.length))
})
test('an invalid choice blocks only disputed branches; cancellation leaves no live or pending negotiations', async (t) => {
  const h = harness(t),
    [ceo, tech, , product, fe, be] = h.org().roles
  h.act({ type: 'link', source: product.id, target: fe.id, kind: 'manage' })
  const project = h.project({ owner: 'auto' })
  let cancel = false
  const q = h.start(async ({ phase, role }, signal) => {
    if (phase === 'dispatch')
      return role.id === ceo.id ? split(tech, product) : role.id === tech.id ? split(fe, be) : split(fe)
    if (phase === 'negotiate') {
      if (cancel) await sleep(1000, undefined, { signal })
      return { choice: 'R1-99', reason: 'unauthorized' }
    }
    return done
  })
  h.enqueue(project)
  await h.drain()
  const j = h.state().jobs[0]
  assert.equal(j.status, 'blocked')
  assert.equal(j.conflicts[0].status, 'blocked')
  assert.deepEqual(
    j.steps.filter((x) => x.phase === 'work').map((x) => x.actor),
    [be.id],
  )
  cancel = true
  const id = h.enqueue(project)
  q.tick()
  for (let i = 0; i < 90 && !h.state().jobs[0].live?.some((x) => x.phase === 'negotiate'); i++)
    await sleep(5)
  h.act({ type: 'cancel', id })
  q.cancel(id)
  await h.drain()
  const stopped = h.state().jobs[0]
  assert.equal(stopped.status, 'canceled')
  assert.equal(stopped.conflicts[0].status, 'canceled')
  assert.deepEqual(stopped.live, [])
})

test('task-scoped role context supports one correction, keeps feedback, and resets for a different project', async (t) => {
  const h = harness(t)
  mkdirSync(h.dir + '/elsewhere')
  const a = h.project({ write: true }),
    b = h.project({ directory: h.dir + '/elsewhere' })
  const attempts = []
  let reviews = 0,
    otherPrompt
  h.start(async ({ phase, write, prompt, cwd }) => {
    if (cwd === join(h.dir, 'elsewhere') && phase === 'work') {
      otherPrompt = prompt
      return done
    }
    if (phase === 'work') {
      attempts.push({ write, prompt, current: h.state().jobs[0].live.find((x) => x.phase === 'work') })
      return { ...done, summary: attempts.length === 1 ? 'initial-proof' : 'corrected-proof' }
    }
    if (phase === 'review' && !reviews++)
      return { status: 'blocked', returnForCorrection: true, summary: 'add-specific-case' }
    return done
  })
  h.enqueue(a)
  await h.drain()
  const j = h.state().jobs[0]
  assert.equal(j.status, 'done')
  assert.equal(attempts.length, 2)
  assert.deepEqual(
    attempts.map(({ current }) => current.attempt),
    [1, 2],
  )
  assert.ok(attempts.every(({ current }) => current.since >= j.started && current.since <= j.ended))
  assert.ok(attempts.every((x) => x.write))
  assert.match(attempts[1].prompt, /initial-proof/)
  assert.match(attempts[1].prompt, /add-specific-case/)
  assert.match(attempts[1].prompt, /1 条退回意见/)
  assert.doesNotMatch(attempts[0].prompt, /退回意见/)
  assert.deepEqual(
    j.reflections.find((x) => x.actor === j.steps.find((s) => s.phase === 'work').actor).steps,
    ['4'],
  )
  assert.equal(h.org().books[h.org().roles[4].id].history[0].outcome, 'done')
  h.enqueue(b)
  await h.drain()
  assert.doesNotMatch(otherPrompt, /initial-proof|add-specific-case|corrected-proof/)
})
test('two reviewers return three issues together, only confirmed repairs reach the next job', async (t) => {
  const h = harness(t)
  const [, lead, other, , worker] = h.org().roles
  const project = h.project({ write: true, goal:'核对账单' })
  h.act({ type: 'link', project, source: other.id, target: worker.id, kind: 'review' })
  const found = ['零余额显示空白', '分页多出一行', '小数被测试夹具截断']
  const notes = [
    {
      kind: 'defect',
      when: '有效零值被当成空值',
      how: '显式比较缺省值',
      verify: '对比零与空值',
      proof: '零余额已显示',
    },
    {
      kind: 'evidence',
      when: '分页边界',
      how: '对照原始总行数',
      verify: '拼接两页后去重计数',
      proof: '两页计数一致',
    },
    { kind: 'disputed', when: '', how: '', verify: '', proof: '实际返回未丢失精度' },
  ]
  const working = [],
    checking = [],
    reflections = []
  let next = false
  h.start(
    async (s) => {
      const props = s.outputSchema.properties
      if (s.phase === 'work') {
        working.push(s)
        if (!props.prevention) return done
        return {
          ...done,
          prevention: Object.fromEntries(props.prevention.required.map((id, i) => [id, notes[i]])),
        }
      }
      if (s.phase === 'review' && !next) {
        if (!props.rechecks)
          return {
            status: 'blocked',
            blockedBy: 'delivery',
            summary: '待核对',
            returnForCorrection: true,
            findings: s.role.id === lead.id ? found.slice(0, 2) : found.slice(2),
          }
        checking.push(s)
        return {
          ...done,
          rechecks: Object.fromEntries(
            props.rechecks.required.map((id) => [
              id,
              { verdict: s.role.id === lead.id ? 'fixed' : 'mistaken', proof: '已独立重放反例与正确样本' },
            ]),
          ),
        }
      }
      return done
    },
    undefined,
    async (s, rows) => {
      if (s.role.id === worker.id && !next) {
        reflections.push(rows[0])
        throw Error('模拟返工后的岗位复盘离线')
      }
      return { entries: rows.map((x) => ({ step: x.step, lesson: '记下结果', next: '下次核验' })) }
    },
  )
  const id = h.enqueue(project)
  await h.drain()
  const job = h.state().jobs.find((x) => x.id === id)
  assert.equal(job.status, 'done', job.message)
  assert.equal(working.length, 2)
  assert.equal(working[0].outputSchema.properties.prevention, undefined)
  for (const issue of found) assert.ok(working[1].prompt.includes(issue))
  assert.equal(working[1].outputSchema.properties.prevention.required.length, 3)
  assert.deepEqual(
    checking.map((s) => s.outputSchema.properties.rechecks.required.length),
    [2, 1],
  )
  assert.ok(checking[0].prompt.includes(notes[0].proof))
  assert.ok(!checking[0].prompt.includes(notes[2].proof))
  assert.deepEqual(
    reflections[0].correction.map((x) => x.recheck.verdict),
    ['fixed', 'fixed', 'mistaken'],
  )
  const book = h.org().books[worker.id]
  assert.deepEqual(
    book.methods.map((m) => m.how).sort(),
    notes
      .slice(0, 2)
      .map((x) => x.how)
      .sort(),
  )
  assert.ok(book.methods.every((m) => m.candidate && m.good === 0 && m.origin.evidence.correction))
  const active = () => recall(h.org(), worker, { project, goal: '核对账单' }, 'work').methods
  h.act({ type: 'routingFeedback', id, previous: '', kind: 'mistaken', note: '重新核对本次退回' })
  assert.equal(active().length, 0)
  h.act({
    type: 'routingFeedback',
    id,
    previous: h.state().jobs.find((x) => x.id === id).routingFeedback.id,
    note: '',
  })
  assert.equal(active().length, 2)
  next = true
  h.enqueue(project)
  await h.drain()
  for (const note of notes.slice(0, 2)) assert.ok(working[2].prompt.includes(note.verify))
  assert.equal(working[2].outputSchema.properties.prevention, undefined)
})
for (const write of [false, true])
  test(
    'fresh findings continue past old limits, retaining all reviewed issues: write=' + write,
    async (t) => {
      const h = harness(t)
      const p = h.project({ write })
      let reviews = 0
      h.start(async ({ phase, outputSchema }) => {
        if (phase !== 'review') return done
        const ids = outputSchema.properties.rechecks?.required || []
        assert.equal(ids.length, reviews)
        const rechecks = Object.fromEntries(
          ids.map((id) => [id, { verdict: 'fixed', proof: 'replayed ' + id }]),
        )
        if (++reviews === 7) return { ...done, rechecks }
        return {
          status: 'blocked',
          blockedBy: 'delivery',
          summary: 'new defect',
          returnForCorrection: true,
          findings: ['distinct failing case ' + reviews],
          rechecks,
        }
      })
      const id = h.enqueue(p)
      await h.drain()
      h.reset()
      const job = h.state().jobs.find((x) => x.id === id)
      assert.equal(reviews, 7)
      assert.equal(job.status, 'done', job.message)
      assert.deepEqual(
        job.steps.filter((x) => x.phase === 'work').map((x) => x.attempt),
        [1, 2, 3, 4, 5, 6, 7],
      )
      assert.equal(job.steps.filter((x) => x.phase === 'criteria').length, write ? 1 : 0)
      assert.equal(job.steps.filter((x) => x.phase === 'mentor').length, 0)
    },
  )
for (const outcome of ['revoked', 'repeated', 'resume'])
  test('long rework respects ' + outcome, async (t) => {
    const h = harness(t)
    const project = h.project({ write: true })
    const id = h.enqueue(project)
    let work = 0,
      inspections = 0
    const q = h.start(async ({ phase, outputSchema }, signal) => {
      if (phase === 'work') work++
      if (phase !== 'review') return done
      inspections++
      const rechecks = Object.fromEntries(
        (outputSchema.properties.rechecks?.required || []).map((id) => [
          id,
          { verdict: 'fixed', proof: 'replayed' },
        ]),
      )
      if (inspections === 4) {
        if (outcome === 'revoked') h.update((s) => (s.projects.find((p) => p.id === project).write = false))
        if (outcome === 'resume') await sleep(30000, null, { signal })
      }
      if (inspections > 4) return { ...done, rechecks }
      return {
        status: 'blocked',
        summary: 'review ' + inspections,
        blockedBy: 'delivery',
        returnForCorrection: true,
        findings: [outcome === 'repeated' && inspections === 4 ? '  case   2  ' : 'case ' + inspections],
        rechecks,
      }
    })
    if (outcome === 'resume') {
      q.tick()
      for (let i = 0; i < 200 && inspections < 4; i++) await sleep(5)
      assert.equal(inspections, 4)
      h.act({ type: 'cancel', id })
      q.cancel(id)
      await h.drain()
      assert.equal(h.state().jobs[0].status, 'canceled')
      h.act({ type: 'resumeWork', id, restart: 'continue' })
    }
    await h.drain()
    assert.equal(work, 4)
    assert.equal(inspections, outcome === 'resume' ? 5 : 4)
    assert.equal(h.state().jobs[0].status, outcome === 'resume' ? 'done' : 'blocked')
  })
test('a fresh finding overrides a passing summary even after the earlier issue was fixed', async (t) => {
  const h = harness(t)
  const project = h.project({ write: true })
  let reviews = 0
  const requests = []
  h.start(async ({ phase, outputSchema }) => {
    if (phase === 'work' && outputSchema.properties.prevention) {
      const ids = outputSchema.properties.prevention.required
      requests.push(ids)
      return {
        ...done,
        prevention: Object.fromEntries(ids.map((id) => [id, { kind: 'disputed', proof: '请核对' }])),
      }
    }
    if (phase !== 'review') return done
    const ids = outputSchema.properties.rechecks?.required || []
    const findings = [['首项遗漏'], ['第二项遗漏'], []][reviews++]
    return {
      ...done,
      findings,
      rechecks: Object.fromEntries(ids.map((id) => [id, { verdict: 'fixed', proof: '已重放' }])),
    }
  })
  const id = h.enqueue(project)
  await h.drain()
  const j = h.state().jobs.find((x) => x.id === id)
  assert.deepEqual(requests, [['R1_1'], ['R1_1', 'R2_2']])
  assert.equal(j.status, 'done', j.message)
  assert.equal(h.org().books[h.org().roles[4].id].methods.length, 0)
})
for (const issue of ['unknown', 'unresolved', 'no proof']) {
  test('a passing summary cannot close a returned item with ' + issue, async (t) => {
    const h = harness(t)
    const project = h.project({ write: true })
    let reviews = 0
    const retries = []
    h.start(async (s) => {
      if (s.phase === 'work' && s.outputSchema.properties.prevention) {
        retries.push(s.outputSchema.properties.prevention.required)
        return {
          ...done,
          prevention: {
            R1_1: { kind: 'defect', when: '闰年', how: '检查月份天数', verify: '二月底', proof: '已修正' },
          },
        }
      }
      if (s.phase !== 'review') return done
      if (!reviews++)
        return {
          status: 'blocked',
          returnForCorrection: true,
          summary: '闰日错误',
          findings: ['闰年多一天'],
        }
      return {
        ...done,
        findings: [],
        rechecks: {
          R1_1: {
            verdict: issue === 'no proof' ? 'fixed' : issue,
            proof: issue === 'no proof' ? '' : '未确认',
          },
        },
      }
    })
    const id = h.enqueue(project)
    await h.drain()
    const job = h.state().jobs.find((x) => x.id === id)
    assert.equal(job.status, 'blocked')
    assert.equal(retries.length, issue === 'unresolved' ? 2 : 1)
    assert.ok(retries.every((keys) => keys.length === 1 && keys[0] === 'R1_1'))
    assert.equal(h.org().books[h.org().roles[4].id].methods.length, 0)
  })
}
import { presenter, safeCopy } from '../plugins/codex-council/lib/presentation.mjs'
test('screen copy uses only existing agent text, caches locally and never edits evidence or the exported organization', async (t) => {
  const h = harness(t)
  const p = h.project()
  const raw = '本次核查共检查了 3 项，其中 2 项还没有通过。'
  h.start(async () => ({ ...done, summary: raw }))
  h.enqueue(p)
  await h.drain()
  const baseline = structuredClone(h.state()),
    bundle = pack(baseline, h.org().id)
  let calls = 0
  const run = async (spec) => {
    calls++
    assert.match(spec.prompt, /humanizer-zh/)
    assert.doesNotMatch(spec.prompt, /arbitrary-input/)
    assert.equal(spec.write, false)
    return { copies: [{ index: '0', text: '查了 3 项，2 项未通过。', lead: '' }] }
  }
  const cache = () => presenter({ read: h.state }, h.dir, run)
  const opts = { org: h.org().id, texts: [raw, 'arbitrary-input'] }
  const a = cache()
  assert.deepEqual(a.lookup(opts).copies, [null, 'arbitrary-input'])
  await a.stop()
  const b = cache()
  try {
    assert.equal(b.lookup(opts).copies[0].text, '查了 3 项，2 项未通过。')
    assert.equal(calls, 1)
    assert.equal(safeCopy(raw, '查了 3 项，0 项未通过。'), raw)
    assert.deepEqual(h.state(), baseline)
    assert.deepEqual({ ...pack(h.state(), h.org().id), created: bundle.created }, bundle)
  } finally {
    await b.stop()
  }
})

test('canceling a project with a running worker cannot abort its peer on another project', async (t) => {
  const h = harness(t),
    [, , ops, , fe, , pm] = h.org().roles
  for (const dir of ['first', 'second']) mkdirSync(h.dir + '/' + dir)
  const first = h.project({ manager: pm.id, directory: h.dir + '/first', priority: 2 })
  const second = h.project({
    manager: ops.id,
    shared: false,
    members: [fe.id],
    directory: h.dir + '/second',
    priority: 0,
  })
  const calls = [],
    hold = Promise.withResolvers()
  const q = h.start(async ({ phase, cwd }, signal) => {
    if (phase === 'negotiate') throw Error('unrelated owners')
    if (phase === 'work') {
      calls.push(cwd)
      await hold.promise
      signal.throwIfAborted()
    }
    return done
  })
  const a = h.enqueue(first),
    b = h.enqueue(second)
  q.tick()
  try {
    for (let i = 0; i < 100 && calls.length !== 2; i++) await sleep(5)
    assert.deepEqual(calls.sort(), [join(h.dir, 'first'), join(h.dir, 'second')])
    h.act({ type: 'cancel', id: b })
    q.cancel(b)
  } finally {
    hold.resolve()
    await h.drain()
  }
  assert.equal(h.state().jobs.find((j) => j.id === b).status, 'canceled')
  assert.equal(h.state().jobs.find((j) => j.id === a).status, 'done')
  assert.ok(h.state().jobs.every((j) => !j.conflicts?.length && !j.live?.length))
})

test('reflect only after the report, once per role; invalid notes cannot modify another role or block delivery', async (t) => {
  const h = harness(t),
    worker = h.org().roles[4]
  const id = h.project({ write: true })
  const log = []
  h.start(
    async () => done,
    undefined,
    async (spec, steps) => {
      log.push({
        actor: spec.role.id,
        phase: h.state().jobs[0].steps.at(-1).phase,
        write: spec.write,
        books: h.org().books,
      })
      const foreign = spec.role.id === worker.id
      return {
        entries: steps.map((x) => ({
          step: foreign ? '999' : x.step,
          lesson: 'observed',
          next: 'verify again',
          when: 'taking a task',
          how: 'read the brief',
          verify: 'restate the goal',
        })),
      }
    },
  )
  h.enqueue(id)
  await h.drain()
  const j = h.state().jobs[0]
  assert.equal(j.status, 'done')
  const actors = new Set(j.steps.map((x) => x.actor))
  assert.equal(log.length, actors.size)
  assert.deepEqual(new Set(log.map((x) => x.actor)), actors)
  assert.ok(log.every((x) => x.phase === 'report' && !x.write && !x.books))
  assert.deepEqual(
    j.reflections.filter((x) => x.status === 'failed').map((x) => x.actor),
    [worker.id],
  )
  assert.equal(h.org().books[worker.id].methods.length, 0)
  assert.ok(
    j.steps.every((x) =>
      x.actor === worker.id || x.phase === 'criteria' ? !x.practice : x.practice?.lesson === 'observed',
    ),
  )
})
test('cancellation during reflection discards all notes, including finished ones', async (t) => {
  const h = harness(t)
  const p = h.project()
  const waiting = Promise.withResolvers()
  const q = h.start(
    async () => done,
    undefined,
    async (spec, steps, signal) => {
      if (spec.role.id === h.org().roles[0].id) {
        waiting.resolve()
        await sleep(3000, null, { signal })
      }
      return { entries: steps.map((x) => ({ step: x.step, lesson: 'observed', next: 'verify again' })) }
    },
  )
  const id = h.enqueue(p)
  q.tick()
  await waiting.promise
  for (let i = 0; i < 50 && !h.state().jobs[0].reflections.length; i++) await sleep(5)
  assert.ok(h.state().jobs[0].reflections.some((x) => x.status === 'done'))
  h.act({ type: 'cancel', id })
  q.cancel(id)
  await h.drain()
  const j = h.state().jobs[0]
  assert.equal(j.status, 'canceled')
  assert.ok(j.steps.every((x) => !x.practice))
  assert.equal(h.org().books, undefined)
})
test('threads belong to one role and one job and expose failures to archive', async (t) => {
  const { taskSessions } = await import('../plugins/codex-council/lib/sessions.mjs')
  const h = harness(t),
    log = [],
    started = []
  let closed = 0
  const pool = (id, study = false) =>
    taskSessions(
      { id, study },
      h.dir,
      (s) => log.push(s),
      () => ({
        ready: Promise.resolve(),
        async rpc(method, params) {
          if (method === 'thread/start') return { thread: { id: 't' + started.push(params.ephemeral) } }
          if (method === 'thread/archive' && params.threadId === 't2') throw Error('archive unavailable')
        },
        async turn({ threadId }, signal, start) {
          start('turn')
          return { threadId }
        },
        async close() {
          closed++
        },
      }),
    )
  const signal = new AbortController().signal
  const [a, b] = h.org().roles.map((role) => ({ role, cwd: h.dir, prompt: 'test' }))
  const first = pool('one'),
    second = pool('two'),
    study = pool('three', true)
  assert.equal((await first.run(a, signal)).threadId, 't1')
  assert.equal((await first.run(b, signal)).threadId, 't2')
  assert.deepEqual(await first.run(a, signal), { threadId: 't1', round: 2 })
  await first.close()
  await first.close()
  await assert.rejects(first.run(a, signal), /关闭/)
  assert.equal((await second.run(a, signal)).threadId, 't3')
  await second.close()
  assert.equal((await study.run(a, signal)).threadId, 't4')
  await study.close()
  assert.deepEqual(started, [false, false, false, true])
  assert.equal(closed, 3)
  assert.deepEqual(
    log
      .filter((x) => x.status !== 'open')
      .map((x) => x.status)
      .sort(),
    ['archive_failed', 'archived', 'archived', 'closed'],
  )
  assert.match(log.find((x) => x.status === 'archive_failed').error, /archive unavailable/)
})
test('adaptive timing reuses the report or role reflection and isolates rotation from adoption authority', async (t) => {
  for (const mode of ['chief', 'rotation', 'named', 'absent', 'fixed', 'off', 'invalid']) {
    const h = harness(t)
    const [chief, head, ops] = h.org().roles
    const p = h.project({ owner: head.id, review: 'none' })
    const decisions = []
    let reflections = 0
    const timing =
      mode === 'absent' ? 'named' : mode === 'invalid' ? 'chief' : mode === 'off' ? 'rotation' : mode
    h.act({
      type: 'policy',
      mode: mode === 'off' ? 'off' : 'suggest',
      timing,
      decider: mode === 'absent' ? ops.id : head.id,
      every: 5,
    })
    function output(spec) {
      if (!spec.outputSchema.properties.reviewTiming) return {}
      decisions.push([spec.role.id, spec.phase])
      return {
        reviewTiming: {
          interval: mode === 'invalid' ? 0 : mode === 'rotation' ? 9 : 1,
          reason: '跨岗反复返工',
        },
      }
    }
    h.start(
      async (spec) => {
        if (spec.phase === 'propose') {
          assert.doesNotMatch(spec.prompt, /近期任务用量|阶段用量|meanTokens|12345678/)
          return { ...slate(h.org()) }
        }
        if (spec.phase === 'vote') return { approve: true, reason: 'ok' }
        return { ...done, tokens: 12345678, ...output(spec) }
      },
      undefined,
      async (spec, steps) => {
        reflections++
        assert.doesNotMatch(spec.prompt, /12345678/)
        return {
          entries: steps.map((x) => ({ step: x.step, lesson: 'evidence', next: 'check' })),
          tokens: 20,
          ...output(spec),
        }
      },
    )
    const job = h.enqueue(p)
    await h.drain()
    const first = h.state().jobs.find((j) => j.id === job)
    assert.ok(reflections > 0)
    assert.ok(first.learning.tokens > 0, mode)
    if (['fixed', 'off'].includes(mode)) assert.deepEqual(decisions, [])
    else if (mode === 'rotation') {
      h.enqueue(p)
      await h.drain()
      assert.deepEqual(decisions, [
        [head.id, 'reflect'],
        [ops.id, 'timing'],
      ])
      assert.equal(h.state().jobs[0].timing.receipt.tokens, 12345678)
    } else {
      assert.deepEqual(decisions, [mode === 'named' ? [head.id, 'reflect'] : [chief.id, 'report']])
      if (mode === 'invalid') assert.equal(first.timing.target, 5)
      else {
        assert.equal(h.state().jobs[0].id, first.timing.triggered)
        assert.equal(h.state().events[0].proposal, 'pending')
        assert.equal(h.org().roles.length, 9)
      }
    }
  }
})
test('named timing round trips without retaining role ids in templates or dangling ids after import', (t) => {
  const h = harness(t),
    voter = h.org().roles[1]
  const policy = { type: 'policy', mode: 'suggest', every: 8, timing: 'named' }
  assert.throws(() => h.act({ ...policy, decider: h.org().roles[0].id }), /决策成员/)
  h.act({ ...policy, decider: voter.id })
  const yaml = templateFor(h.org())
  assert.equal(yaml.policy.decider, voter.title)
  const copy = h.act({ type: 'importOrg', bundle: pack(h.state(), h.org().id) })
  const other = h.state().orgs.find((o) => o.id === copy)
  assert.notEqual(other.policy.decider, voter.id)
  assert.equal(other.roles.find((r) => r.id === other.policy.decider).title, voter.title)
  yaml.policy.timing = 'rotation'
  delete yaml.policy.decider
  h.act({ type: 'applyTemplate', definition: yaml })
  assert.equal(h.org().policy.timing, 'rotation')
})

test('conversation dispatch learns from the observed path and can try a different team without role rules', async (t) => {
  const h = harness(t)
  const [chief, lead, , , , worker] = h.org().roles
  const project = h.project({ owner: 'auto', review: 'parent' })
  const goal = '检查两条分支的工程实现和仓库证据'
  const sample = {
    when: '核对工程实现',
    how: '由部门分派核验并独立复核，再向上汇报',
    verify: '分开记录执行、复核与汇报',
    avoid: '只需直接答疑时',
  }
  const reflect = []
  h.start(
    async ({ phase, role, write }) => {
      if (phase === 'dispatch') {
        assert.equal(role.id, lead.id)
        return split(worker)
      }
      assert.equal(write, false)
      return done
    },
    undefined,
    async ({ role, prompt }, steps) => {
      if (role.id === chief.id) reflect.push(prompt)
      return {
        entries: steps.map((x) => ({
          step: x.step,
          lesson: '证据',
          next: '按职责拆分',
          ...(role.id === chief.id && x.phase === 'dispatch' && !x.used ? sample : {}),
        })),
      }
    },
  )
  const next = async (round) => {
    const a = { type: 'roleMessage', org: h.org().id, actor: chief.id, project, text: goal }
    const id = h.act(a),
      m = h.org().dialogue.at(-1)
    const memory = intakeMemory(h.state(), h.org(), m)
    const request = roleRequest(h.state(), h.org(), null, m, {}, memory)
    const prior = memory.methods.find((x) => x.how === sample.how)
    if (round === 1) assert.equal(prior, undefined)
    if (round === 2) {
      assert.ok(prior.candidate)
      assert.match(request.prompt, /关注交付环节重复核验/)
      assert.equal(memory.traces[0].source, h.state().jobs[0].id)
      assert.equal(memory.traces[0].steps.find((x) => x[1] === 'review')[0], chief.title)
    }
    const out = {
      route: 'assign',
      assignee: lead.id,
      reason: '按角色职责',
      evidence: goal,
      delivery: prior ? 'team' : 'direct',
      used: prior?.id || 'invalid',
    }
    h.update((s) => applyRoleReply(s, a, id, out, memory))
    await h.drain()
    const j = h.state().jobs[0]
    assert.equal(j.status, 'done', j.message)
    assert.equal(j.assignment.team, round === 2)
    assert.equal(j.steps[0].usedMethod?.id, prior?.id)
    return j
  }
  const first = await next(1)
  assert.equal(first.steps.find((x) => x.phase === 'work').actor, lead.id)
  assert.equal(first.steps.find((x) => x.phase === 'review').actor, chief.id)
  assert.match(reflect[0], /实际分工/)
  assert.match(reflect[0], /派工复盘/)
  const method = () => h.org().books[chief.id].methods.find((x) => x.how === sample.how)
  assert.equal(method().project, project)
  assert.equal(method().good, 0)
  h.act({ type: 'routingFeedback', id: first.id, previous: '', note: '关注交付环节重复核验' })
  const second = await next(2)
  assert.deepEqual(
    second.steps.filter((x) => !x.intake).map((x) => [x.actor, x.phase]),
    [
      [lead.id, 'dispatch'],
      [worker.id, 'work'],
      [lead.id, 'review'],
      [lead.id, 'accept'],
      [chief.id, 'report'],
    ],
  )
  assert.equal(method().good, 1)
  assert.equal(method().candidate, false)
  const copy = { actor: chief.id, project: 'another-project', text: goal, rev: h.org().rev }
  assert.doesNotMatch(JSON.stringify(intakeMemory(h.state(), h.org(), copy)), /重复核验|由部门分派核验/)
  const feedback = h.state().jobs[1].routingFeedback
  assert.throws(
    () => h.act({ type: 'routingFeedback', id: first.id, previous: '', note: '旧页面' }),
    /已更新/,
  )
  h.act({ type: 'routingFeedback', id: first.id, previous: feedback.id, note: '' })
  assert.equal(h.state().jobs[1].routingFeedback, undefined)
})

test('a selected team may not silently fall back to personal execution or broaden project membership', async (t) => {
  const h = harness(t)
  const [chief, lead, , , , worker] = h.org().roles
  const project = h.project({ owner: 'auto' })
  function assign(target, delivery = 'team') {
    const a = {
      type: 'roleMessage',
      org: h.org().id,
      actor: worker.id,
      project,
      text: '请按部门分工核对代码',
    }
    const id = h.act(a)
    const out = { route: 'assign', delivery, assignee: target.id, reason: '按职责核查', evidence: a.text }
    return h.update((s) => applyRoleReply(s, a, id, out))
  }
  assert.throws(() => assign(worker), /没有可派工/)
  let n = 0
  h.start(async ({ phase }) => (phase === 'dispatch' ? split(...(n++ ? [chief] : [])) : done))
  for (let i = 0; i < 2; i++) {
    assign(lead)
    await h.drain()
    const j = h.state().jobs[0]
    assert.equal(j.status, 'blocked')
    assert.ok(!j.steps.some((x) => x.phase === 'work'))
  }
  h.act({
    ...h.state().projects[0],
    type: 'project',
    manager: h.org().roles[2].id,
    members: [h.org().roles[6].id],
    review: 'none',
    shared: false,
  })
  assert.throws(() => assign(h.org().roles[6]), /没有可派工/)
})

test('one elected rule maintainer shares a document, individual approaches evolve independently and stale writes are ignored', async (t) => {
  const h = harness(t),
    [chief, tech, ops, , worker] = h.org().roles
  h.act({ type: 'executiveModel', id: chief.id, canManageRules: false })
  for (const r of [tech, ops, worker]) h.act({ type: 'role', ...r, canManageRules: true })
  const thread = { id: '00000000-0000-0000-0000-000000000001', title: 'demo' }
  const study = { type: 'study', threads: [thread] }
  let round = 0
  const rule = '跨组交付需标注版本和验收人。'
  const writers = []
  h.start(
    async (spec) => {
      if (spec.phase !== 'learn') throw Error('unexpected ' + spec.phase)
      const permitted = !!spec.outputSchema.properties.ruleReview
      if (permitted) writers.push(spec.role.id)
      const method = {
        phase: 'work',
        source: 'T1',
        when: '核对数据',
        how: '选相反样本各一项',
        verify: '对比边界值',
      }
      if (round === 3 && permitted)
        h.act({
          type: 'organizationRule',
          op: 'edit',
          text: '用户正在手动编辑',
          version: h.org().rulebook.version,
          id: h.org().rulebook.id,
        })
      return {
        summary: 'checked',
        methods: spec.role.id === worker.id ? [method, { ...method, how: rule }] : [],
        methodology: {
          text: spec.role.id === worker.id ? '先判断影响范围，再核对关键路径，修订 ' + round : rule,
          source: 'T1',
        },
        ruleReview: {
          action: ['append', 'keep', 'revise', 'append'][round],
          reason: 'evidence',
          before: round === 2 ? '版本' : '',
          text: round === 2 ? '分支版本' : rule,
          source: 'T1',
        },
      }
    },
    async () => [{ ...thread, thread: thread.id, turn: 'turn-1', key: 'T1', text: 'evidence' }],
  )
  for (; round < 4; round++) {
    h.act(study)
    await h.drain()
    assert.equal(h.org().lastRuleReview.status, ['append', 'keep', 'revise', 'skipped'][round])
    if (round === 0) {
      assert.equal(h.org().rulebook.text, rule)
      assert.equal(h.org().books[worker.id].methods.length, 1)
      assert.ok(!h.org().books[tech.id]?.methodology)
      assert.equal(h.org().rulebook.source.evidence.turn, 'turn-1')
      assert.throws(
        () =>
          h.act({ type: 'organizationRule', op: 'add', version: h.org().rulebook.version, text: '多一份' }),
        /已有/,
      )
    }
    if (round === 2) assert.match(h.org().rulebook.text, /分支版本/)
  }
  assert.deepEqual(writers, Array(4).fill(tech.id))
  assert.equal(h.org().rulebook.text, '用户正在手动编辑')
  assert.equal(h.org().books[worker.id].projects['@pending'].methodology.version, 4)
  assert.equal(h.org().books[worker.id].methodology, undefined)
  assert.equal(h.org().books[worker.id].methods.length, 1)
  const { pack } = await import('../plugins/codex-council/lib/portable.mjs')
  const pkg = pack(h.state(), h.org().id)
  assert.ok(!JSON.stringify(pkg).includes('用户正在手动编辑'))
  assert.ok(!JSON.stringify(pkg).includes('关键路径'))
})
test('old disabled rule text stays inactive during migration and existing permissions survive a restart', (t) => {
  const h = harness(t)
  h.update((s) => {
    const o = s.orgs[0]
    o.roles[0].canManageRules = false
    o.rules = ['甲', '已停用', '乙'].map((text, i) => ({
      text,
      id: 'rule-' + i,
      enabled: i !== 1,
      version: 'v1',
    }))
  })
  h.reset()
  assert.equal(h.org().rulebook.text, '甲\n\n乙')
  assert.equal(h.org().rulebook.pausedText, '已停用')
  assert.equal(h.org().roles[0].canManageRules, false)
  assert.ok(!h.org().rules)
})
test('non-participating maintainer gets only one isolated read-only rules assessment, no extra reflection', async (t) => {
  const h = harness(t),
    [chief, , ops] = h.org().roles
  h.act({ type: 'executiveModel', id: chief.id, canManageRules: false })
  h.act({ type: 'role', ...ops, canManageRules: true })
  const receipts = []
  h.start(async (spec) => {
    if (spec.phase !== 'rules') return done
    receipts.push([
      spec.role.id,
      spec.write,
      spec.networkAccess,
      !!spec.outputSchema.properties.methodology,
    ])
    return {
      ruleReview: {
        action: 'append',
        reason: 'handoff',
        source: '1',
        before: '',
        text: '更新交付时记录验收证据。',
      },
      tokens: 5,
    }
  })
  h.enqueue(h.project())
  await h.drain()
  assert.equal(receipts.length, 1)
  assert.equal(receipts[0][0], ops.id)
  assert.ok(!receipts[0].slice(1).some(Boolean))
  assert.equal(h.org().lastRuleReview.status, 'append', h.org().lastRuleReview.reason)
  assert.ok(h.state().jobs[0].reflections.some((r) => r.rulesOnly && r.tokens === 5))
})
test('an executor can seek a one-use mandate at task end without obtaining a lasting roster permission', async (t) => {
  const h = harness(t),
    [chief, , , , worker] = h.org().roles
  const approvals = []
  h.start(async (spec) => {
    if (spec.phase === 'work') return { ...done, organizationGoal: '调整部门交接分工' }
    if (spec.phase === 'authorization') {
      approvals.push(spec.role.id)
      return { decision: 'once', reason: '一次核对', tokens: 6 }
    }
    if (spec.phase === 'propose')
      return { keep: true, reason: '足够', roster: [], relations: [], handoffs: [] }
    return done
  })
  h.enqueue(h.project())
  await h.drain()
  assert.deepEqual(approvals, [chief.id])
  const audit = h.state().jobs.find((j) => j.mandate)
  assert.equal(audit?.administrator, worker.id)
  assert.equal(audit.status, 'done', audit.message)
  assert.ok(!h.org().roles.find((x) => x.id === worker.id).canManageOrg)
})

test('cooperation follows each template and imported role graph, not titles or the position of a role', async (t) => {
  const custom = blueprint(
    {
      roles: [
        { title: '茶盏', duty: '核算', parent: '木架' },
        { title: '沙漏', duty: '接洽', parent: null },
        { title: '木架', duty: '分配核算', parent: '沙漏' },
      ],
    },
    models,
  )
  for (const type of ['company', 'government', 'military', 'dynasty', 'blank', 'custom']) {
    const h = harness(t)
    const o = organization(
      '样本',
      type === 'custom' ? 'blank' : type,
      models,
      type === 'custom' ? custom : undefined,
    )
    o.policy.mode = 'off'
    h.update((s) => {
      s.orgs = [o]
    })
    const root = o.roles.find((r) => !r.parent)
    const lead = o.roles.find((r) => r.parent === root.id && o.roles.some((x) => x.parent === r.id))
    const worker = lead ? o.roles.find((r) => r.parent === lead.id) : root
    const id = h.act({ type: 'project', directory: h.dir, name: 'A', goal: '核对原始数据与摘要' })
    const questions = []
    let lateCorrection
    h.start(async ({ phase, role, outputSchema, prompt }) => {
      if (phase === 'dispatch')
        return {
          assignments: [
            { role: role.id === root.id ? lead.id : worker.id, task: '核对原件', after: [], write: false },
          ],
          reason: '能力匹配',
        }
      if (phase === 'work')
        return { ...done, evidence: { verified: '核对过', source: '本轮原件', gaps: '' } }
      if (phase === 'review') {
        questions.push([!!outputSchema.properties.acceptance, prompt])
        if (lateCorrection)
          h.act({
            type: 'routingFeedback',
            id: lateCorrection,
            previous: '',
            note: '复核进行时才发现前次漏项',
            kind: 'miss',
          })
        return {
          ...done,
          checks: { mode: 'targeted', method: '对照原件', verified: '独立验证', gaps: '' },
          acceptance: '验收完成',
        }
      }
      return done
    })
    const next = async () => {
      h.enqueue(id)
      await h.drain()
      const job = h.state().jobs[0]
      assert.equal(job.status, 'done', type + ' ' + job.message)
      assert.equal(job.cooperation.delivered[0].worker, worker.id)
      assert.equal(job.cooperation.delivered[0].owner, lead?.id || root.id)
      assert.equal(job.cooperation.reporter, root.id)
      return job
    }
    const first = await next()
    const second = await next()
    assert.deepEqual(second.baseline.sources, [first.id])
    if (!lead) {
      assert.equal(second.cooperation.verified, false)
      assert.equal(questions.length, 0)
      assert.equal((await next()).baseline.plan, undefined)
      continue
    }
    assert.equal(first.cooperation.delivered[0].joint, false)
    assert.equal(second.cooperation.delivered[0].joint, true)
    assert.equal(second.steps.filter((x) => x.phase === 'accept').length, 0)
    assert.equal(second.steps.filter((x) => x.phase === 'review').length, 1)
    h.act({ type: 'routingFeedback', id: second.id, previous: '', note: '漏掉了末列', kind: 'miss' })
    const third = await next()
    assert.equal(third.cooperation.delivered[0].joint, false)
    assert.deepEqual(
      questions.map((x) => x[0]),
      [false, true, false],
    )
    assert.match(questions[2][1], /漏掉了末列/)
    if (type === 'custom') {
      lateCorrection = third.id
      const fourth = await next()
      assert.equal(questions[3][0], true)
      assert.equal(fourth.cooperation.delivered[0].joint, false)
      assert.ok(fourth.steps.some((s) => s.phase === 'accept'))
    }
  }
})

test('multiple branches and an extra audit never use a successful single delivery to bypass acceptance', async (t) => {
  const h = harness(t)
  const [root, lead, , other, worker, , , sibling] = h.org().roles
  const id = h.project({ owner: 'auto' })
  let split = false
  h.start(async ({ role, phase, outputSchema }) => {
    if (phase === 'dispatch') {
      const choices =
        role.id === root.id ? (split ? [lead, other] : [lead]) : [role.id === lead.id ? worker : sibling]
      return {
        assignments: choices.map((r) => ({ role: r.id, task: r.title, after: [], write: false })),
        reason: '分工',
      }
    }
    if (phase === 'work') return { ...done, evidence: { verified: '检查原件', source: '原件', gaps: '' } }
    if (phase === 'review') {
      assert.equal(outputSchema.properties.acceptance, undefined)
      return {
        ...done,
        checks: { mode: 'full', method: '核对', verified: '通过', gaps: '' },
        acceptance: '无视门槛',
      }
    }
    return done
  })
  for (const i of [0, 1, 2]) {
    split = i === 1
    if (i === 2)
      h.update((s) => {
        s.orgs[0].links.push({ id: 'check', source: other.id, target: worker.id, kind: 'audit' })
      })
    h.enqueue(id)
    await h.drain()
    const j = h.state().jobs[0]
    assert.equal(
      j.status,
      'done',
      JSON.stringify([i, j.message, j.steps.map((s) => [s.phase, s.role, s.summary])]),
    )
    assert.ok(j.steps.some((x) => x.phase === 'accept' && x.actor === lead.id))
    assert.equal(j.cooperation.delivered.length, split ? 2 : 1)
    if (i === 2) assert.ok(j.steps.some((x) => x.phase === 'inspect' && x.actor === other.id))
  }
})

test('a blocked reviewer keeps the downstream job dormant until an explicit recovery passes independent checks', async (t) => {
  const h = harness(t)
  const [chief, manager, , , front, back] = h.org().roles
  const p = h.project({ owner: back.id, write: true })
  const old = h.enqueue(p)
  const child = h.act({
    type: 'run',
    id: p,
    owner: front.id,
    after: old,
    reviewer: manager.id,
    goal: 'render',
  })
  let allowed = false,
    rendered = 0
  const q = h.start(async (spec) => {
    if (spec.phase === 'work' && spec.role.id === front.id) {
      assert.equal(allowed, true)
      assert.match(spec.prompt, /accepted revision/)
      rendered++
    }
    if (spec.phase === 'review')
      return {
        status: allowed ? 'done' : 'blocked',
        summary: allowed ? 'accepted revision' : 'missing tests',
        returnForCorrection: false,
        checks: { mode: 'full', method: 'replay', verified: 'reproduced', gaps: '' },
      }
    return done
  })
  q.tick()
  for (let i = 0; i < 200 && pending(h.state().jobs.find((t) => t.id === old)); i++) await sleep(5)
  assert.equal(h.state().jobs.find((x) => x.id === old).status, 'blocked')
  assert.equal(nextJob(h.state()), undefined)
  assert.equal(rendered, 0)
  assert.throws(() => h.update((s) => claim(s, child)), /验收/)
  assert.throws(() => h.act({ type: 'resumeWork', id: old, reviewer: chief.id }), /权限/)
  allowed = true
  const next = h.act({ type: 'resumeWork', id: old, reviewer: manager.id })
  assert.throws(() => h.act({ type: 'resumeWork', id: old }), /已有/)
  await h.drain()
  const job = h.state().jobs.find((x) => x.id === child)
  assert.equal(job.acceptedInput.id, next)
  assert.equal(job.status, 'done')
  assert.equal(rendered, 1)
  assert.ok(job.started >= h.state().jobs.find((x) => x.id === next).ended)
})

// Extract complete upstream objects from the actual executor input. The
// surrounding prose, field label, JSON key order and whitespace may vary.
function upstreamPackets(prompt) {
  const packets = []
  const starts = []
  // Skip quoted strings, including escaped JSON in notes and examples.
  for (const { 0: token, index } of prompt.matchAll(/"(?:\\.|[^"\\])*"|[{}]/gu)) {
    if (token === '{') starts.push(index)
    if (token !== '}' || !starts.length) continue
    const object = prompt.slice(starts.pop(), index + 1)
    try {
      const value = JSON.parse(object)
      if (Array.isArray(value.records)) packets.push(value)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
    }
  }
  return packets
}

// Run with node --test --test-name-pattern='delivery contract' tests/council.test.mjs.
// A and B share one dependency edge. C is a completed, independent assignment.
for (const route of ['auto', 'assigned', 'hierarchy'])
  for (const phase of ['accept', 'report', 'claim'])
    for (const scenario of ['new', 'valid'])
      test('delivery contract: ' + route + ' ' + phase + ' ' + scenario, async (t) => {
        const h = harness(t)
        const [chief, reviewer, , , producer, consumer, manager] = h.org().roles
        const owner = route === 'assigned' ? producer.id : 'auto'
        const project = h.project(
          route === 'hierarchy'
            ? { owner }
            : {
                manager: manager.id,
                owner,
                shared: false,
                members: [producer.id, consumer.id],
              },
        )
        const path = join(h.dir, 'sinan.harness.json')
        const entry = '核对导出文件的订单编号'
        const requireEntry = () => writeFileSync(path, JSON.stringify({ version: 1, checks: { entry } }))
        const late = phase === 'claim'
        const valid = scenario === 'valid'
        const artifact = late ? 'receipt.txt' : undefined
        const run = (goal, options) => h.act({ type: 'run', id: project, goal, ...options })
        const c = run('独立对账', { owner: consumer.id })
        const a = run('导出订单')
        const b = run('读取订单', { owner: consumer.id, after: a, reviewer: reviewer.id, artifact })
        const job = (id) => h.state().jobs.find((j) => j.id === id)
        const count = new Map()
        const started = (id) => count.get(id) ?? 0
        const consumed = []
        const sent = []
        let injected = 0
        const invoke = async ({ phase: stage, jobId, role, prompt }) => {
          if (jobId === b && (stage === 'work' || stage === 'review'))
            sent.push({ stage, actor: role.id, prompt })
          const version = jobId === a ? 'v1' : jobId === b ? 'B' : jobId === c ? 'C' : 'v2'
          if (stage === 'dispatch') return split(role.id === chief.id ? reviewer : producer)
          if (stage === 'work') {
            count.set(jobId, started(jobId) + 1)
            if (jobId === b) consumed.push(input(job(b).acceptedInput))
            return { ...done, summary: version, evidence: { source: version, verified: '导出 ' + version } }
          }
          if (stage === 'review')
            return {
              ...done,
              summary: '复核 ' + version,
              checks: { mode: 'full', method: '复算', verified: '核准 ' + version, gaps: '' },
            }
          if (!late && stage === phase && jobId === a) {
            injected++
            if (valid) return { status: 'blocked', blockedBy: 'dependency', summary: '等待补齐订单' }
            requireEntry()
          }
          // Writing identical bytes during a valid sign-off must not invalidate it.
          if (job(jobId).resumeOf === a && phase === stage) requireEntry()
          return done
        }
        async function settle(id) {
          for (let i = 0; i < 500 && !job(id).ended; i++) await sleep(5)
          assert.ok(job(id).ended, JSON.stringify([job(id).status, job(id).failures]))
        }
        let q = h.start(invoke)
        async function restart() {
          await q.stop()
          h.reset()
          q = h.start(invoke)
          q.tick()
          if (job(b).started) await settle(b)
        }
        function input(accepted) {
          return {
            id: accepted?.id,
            work: accepted?.records
              .filter((s) => s.phase === 'work')
              .map((s) => [s.evidence.source, s.evidence.verified]),
            review: accepted?.records
              .filter((s) => s.phase === 'review')
              .map((s) => [s.checks.method, s.checks.verified]),
          }
        }
        function verifySent(id, version) {
          assert.deepEqual(
            sent.map(({ stage, actor }) => [stage, actor]),
            [
              ['work', consumer.id],
              ['review', reviewer.id],
            ],
          )
          for (const { stage, prompt } of sent) {
            const packets = upstreamPackets(prompt)
            assert.equal(packets.length, 1, stage)
            const [packet] = packets
            assert.equal(packet.id, id, stage)
            assert.equal(packet.artifact, artifact, stage)
            const records = (phase) => packet.records.filter((r) => r.phase === phase)
            assert.deepEqual(
              records('work'),
              [
                {
                  role: producer.title,
                  phase: 'work',
                  summary: version,
                  evidence: { source: version, verified: '导出 ' + version, gaps: '' },
                },
              ],
              stage,
            )
            assert.deepEqual(
              records('review'),
              [
                {
                  role: reviewer.title,
                  phase: 'review',
                  summary: '复核 ' + version,
                  checks: { mode: 'full', method: '复算', verified: '核准 ' + version, gaps: '' },
                },
              ],
              stage,
            )
          }
        }
        const snapshot = () => ({
          a: job(a).status,
          b: job(b).status,
          bStarts: started(b),
          cStarts: started(c),
          staleSignOff: !late && job(a).steps.some((s) => s.phase === phase && s.status === 'done'),
          ...input(job(b).acceptedInput),
        })
        q.tick()
        await settle(c)
        await settle(a)
        assert.equal(job(c).status, 'done', job(c).message)
        assert.equal(job(a).owner, owner)
        assert.deepEqual(
          job(a)
            .steps.filter((s) => s.phase === 'dispatch')
            .map((s) => s.actor),
          { auto: [manager.id], assigned: [], hierarchy: [chief.id, reviewer.id] }[route],
        )
        assert.equal(started(a), 1)
        assert.equal(job(a).steps.find((s) => s.phase === 'work').evidence.source, 'v1')
        assert.equal(job(a).steps.find((s) => s.phase === 'review').checks.verified, '核准 v1')
        assert.equal(injected, late ? 0 : 1)
        if (late) {
          assert.equal(job(a).status, 'done', job(a).message)
          assert.equal(job(b).status, 'queued')
          if (!valid) requireEntry()
          writeFileSync(join(h.dir, artifact), 'v1')
        }
        const eligible = late && valid
        const pendingState = structuredClone(h.state())
        q.tick()
        if (job(b).started) await settle(b)
        const first = snapshot()
        await restart()
        const expected = {
          a: late ? 'done' : 'blocked',
          b: eligible ? 'done' : 'queued',
          bStarts: Number(eligible),
          cStarts: 1,
          staleSignOff: false,
          id: eligible ? a : undefined,
          work: eligible ? [['v1', '导出 v1']] : undefined,
          review: eligible ? [['复算', '核准 v1']] : undefined,
        }
        assert.deepEqual([first, snapshot()], [expected, expected])
        assert.equal(nextJob(pendingState), eligible ? b : undefined)
        if (eligible) {
          assert.equal(claim(pendingState, b).acceptedInput.id, a)
          assert.deepEqual(consumed, [input(job(b).acceptedInput)])
          verifySent(a, 'v1')
        } else {
          assert.deepEqual(sent, [])
          assert.ok(!job(b).started && !job(b).acceptedInput)
          for (const state of [pendingState, structuredClone(h.state())]) {
            const child = state.jobs.find((j) => j.id === b)
            assert.ok(queueReason(state, child))
            assert.throws(() => claim(state, b))
            assert.equal(child.status, 'queued')
            assert.ok(!child.acceptedInput)
          }
        }
        if (late && valid) return
        if (late) {
          const view = {}
          assert.ok(queueReason(h.state(), job(b), view))
          assert.equal(view.recheckUpstream, a)
          assert.throws(() => h.act({ type: 'resumeWork', id: a, restart: 'plan' }), /沿用原任务/)
        }
        if (valid) requireEntry()
        const next = h.act({ type: 'resumeWork', id: a })
        assert.equal(job(b).dependency.id, next)
        q.tick()
        await settle(next)
        assert.equal(job(next).status, 'done', job(next).message)
        await settle(b)
        const verify = () => {
          const resumed = job(next)
          assert.equal(resumed.harness.checks.entry, entry)
          const check = resumed.steps.find((s) => s.phase === 'criteria').criteria.entry
          assert.ok(check.required && check.test.includes(entry))
          assert.equal(resumed.steps.find((s) => s.phase === 'review').coverage.entry.status, 'pass')
          assert.equal(job(b).status, 'done', job(b).message)
          assert.ok(job(b).started >= resumed.ended)
          assert.deepEqual(input(job(b).acceptedInput), {
            id: next,
            work: [['v2', '导出 v2']],
            review: [['复算', '核准 v2']],
          })
          assert.deepEqual(consumed, [input(job(b).acceptedInput)])
          verifySent(next, 'v2')
          assert.deepEqual([a, next, b, c].map(started), [1, 1, 1, 1])
          assert.equal(job(a).steps.find((s) => s.phase === 'work').evidence.source, 'v1')
          assert.equal(job(a).steps.find((s) => s.phase === 'review').checks.verified, '核准 v1')
        }
        verify()
        await restart()
        verify()
      })

test('a file gate is checked again at claim and rejects empty files, deleted files and symlinks', (t) => {
  const h = harness(t),
    p = h.project(),
    id = h.enqueue(p)
  h.update((s) => claim(s, id))
  h.update((s) => finish(s, id, 'done'))
  const attach = (artifact) => h.act({ type: 'run', id: p, after: id, artifact })
  assert.throws(() => attach('../other'))
  const folder = join(h.dir, 'deliverable')
  mkdirSync(folder)
  const child = attach('deliverable/data.txt'),
    path = join(folder, 'data.txt')
  assert.equal(nextJob(h.state()), undefined)
  writeFileSync(path, '')
  assert.equal(nextJob(h.state()), undefined)
  writeFileSync(path, 'verified')
  assert.equal(nextJob(h.state()), child)
  rmSync(path)
  try {
    symlinkSync(join(h.dir, 'council.sqlite'), path)
  } catch (e) {
    if (process.platform !== 'win32' || e.code !== 'EPERM') throw e
    // File symlinks require an extra Windows privilege. A junction must
    // also fail the gate even when its target is a nonempty regular file.
    const other = join(h.dir, 'other')
    mkdirSync(other)
    writeFileSync(join(other, 'data.txt'), 'substituted')
    rmSync(folder, { recursive: true })
    symlinkSync(other, folder, 'junction')
  }
  assert.throws(() => h.update((s) => claim(s, child)), /交付/)
  h.act({ type: 'cancel', id: child })
  assert.equal(nextJob(h.state()), undefined)
})

test('one confirmed idle turn retries in context, fails closed on the next interruption and preserves cause', async (t) => {
  const h = harness(t),
    id = h.enqueue(h.project())
  let n = 0
  h.start(async (spec) => {
    if (spec.phase !== 'work') return done
    n++
    if (n === 2) assert.match(spec.prompt, /禁止重放/)
    h.update((s) => {
      s.jobs.find((x) => x.id === id).sessions = [
        { actor: spec.role.id, threadId: 't', turnIds: ['turn' + n] },
      ]
    })
    throw Object.assign(Error('idle timeout'), {
      code: 'TURN_IDLE',
      threadId: 't',
      confirmed: true,
      turnId: 'turn' + n,
    })
  })
  await h.drain()
  const j = h.state().jobs.find((x) => x.id === id)
  assert.equal(n, 2)
  assert.equal(j.status, 'blocked')
  assert.match(j.message, /idle timeout/)
  assert.equal(j.recoveries.length, 1)
  assert.equal(j.failures[0].code, 'TURN_IDLE')
})

for (const outcome of ['blocked', 'failed', 'crash'])
  test('a downstream delegation waits through ' + outcome + ' and recovery', (t) => {
    const h = harness(t),
      [, head, , , fe, be] = h.org().roles
    const id = h.enqueue(h.project({ owner: be.id }))
    h.update((s) => claim(s, id))
    const mid = h.act({ type: 'directRole', job: id, actor: head.id, text: '验收通过后再交给前端' })
    h.update((s) => {
      const j = s.jobs[0],
        m = j.dialogue.find((x) => x.id === mid)
      m.status = 'sending'
      confirmOrder(j, m, 'dispatch', 'coordinate')
      j.live = [{ actor: fe.id, turnId: 'unrelated' }]
      const order = {
        message: m.id,
        mode: 'delegate',
        after: 'success',
        target: fe.title,
        task: '制作页面',
      }
      assert.deepEqual(relayOrders(s, j, head, 'dispatch', [order, order]), [])
      assert.equal(j.dialogue.find((x) => x.relay === mid).status, 'deferred')
      if (outcome !== 'crash') finish(s, id, outcome)
    })
    if (outcome === 'crash') {
      h.reset()
      h.act({ type: 'resolve', id })
    }
    assert.equal(h.state().jobs.length, 2)
    assert.equal(h.state().jobs[0].dependency.id, id)
    assert.equal(nextJob(h.state()), undefined)
    const next = h.act({ type: 'resumeWork', id })
    assert.equal(nextJob(h.state()), next)
    assert.equal(h.state().jobs.find((t) => t.dependency)?.dependency.id, next)
  })

test('model revisions preserve pending decisions, but authority changes still invalidate them', (t) => {
  const h = harness(t),
    [ceo, , , , fe] = h.org().roles
  const id = h.act({
    type: 'roleMessage',
    actor: fe.id,
    text: '查看变更',
    conversation: crypto.randomUUID(),
  })
  const receipt = () => h.org().dialogue.find((m) => m.id === id)
  h.act({ type: 'executiveModel', id: ceo.id, model: 'model-b', effort: 'medium' })
  assert.equal(receipt().rev, h.org().rev)
  h.act({ ...fe, type: 'role', model: 'model-b', effort: 'medium' })
  assert.equal(receipt().rev, h.org().rev)
  h.act({ type: 'executiveModel', id: ceo.id, canManageRules: false })
  assert.notEqual(receipt().rev, h.org().rev)
})

for (const restart of ['continue', 'revise', 'plan'])
  test('manual stop during team review: ' + restart, async (t) => {
    const h = harness(t),
      [ceo, lead, , , worker] = h.org().roles
    const id = h.enqueue(h.project({ owner: lead.id, write: true, review: 'parent' }))
    h.update((s) => {
      s.jobs[0].assignment = { from: ceo.id, to: lead.id, team: true }
    })
    let block = true
    const calls = []
    const q = h.start(async (spec, signal) => {
      const { phase, role, write, prompt } = spec
      calls.push([role.id, phase, write])
      if (phase === 'dispatch')
        return {
          assignments: [{ role: worker.id, task: 'finish feature', write: true, after: [] }],
          reason: 'engineering',
        }
      if (phase === 'work')
        return { ...done, summary: 'commit W', evidence: { verified: 'test', source: 'files', gaps: '' } }
      if (phase === 'review') {
        assert.match(prompt, /commit W/)
        if (block) await sleep(30000, null, { signal })
        return {
          ...done,
          checks: { method: 'verified', verified: 'pass', gaps: '', mode: 'full' },
          returnForCorrection: false,
        }
      }
      return done
    })
    q.tick()
    for (let i = 0; i < 200 && calls.at(-1)?.[1] !== 'review'; i++) await sleep(5)
    assert.equal(calls.at(-1)?.[1], 'review', JSON.stringify(h.state().jobs[0].message))
    h.act({ type: 'cancel', id })
    assert.throws(() => h.act({ type: 'resumeWork', id }), /只能续接/)
    q.cancel(id)
    await h.drain()
    assert.equal(h.state().jobs[0].status, 'canceled')
    assert.equal(h.state().jobs[0].stoppedAt[0].actor, lead.id)
    assert.equal(h.state().jobs[0].stoppedAt[0].phase, 'review')
    assert.throws(() => h.act({ type: 'resumeWork', id, restart: 'unknown' }), /岗位/)
    assert.throws(() => h.act({ type: 'resumeWork', id, owner: ceo.id }), /岗位/)
    block = false
    calls.length = 0
    let next = h.act({ type: 'resumeWork', id, restart })
    if (restart === 'continue') {
      h.act({ type: 'cancel', id: next })
      next = h.act({ type: 'resumeWork', id: next })
    }
    assert.throws(() => h.act({ type: 'resumeWork', id }), /已有/)
    await h.drain()
    const [j, source] = h.state().jobs
    assert.equal(j.id, next)
    assert.equal(source.status, 'canceled')
    assert.equal(j.status, 'done', j.message)
    assert.equal(j.conversationRoot, id)
    assert.equal(j.owner, lead.id)
    assert.deepEqual(
      calls[0],
      restart === 'continue'
        ? [lead.id, 'review', false]
        : restart === 'revise'
          ? [worker.id, 'work', true]
          : [lead.id, 'dispatch', false],
    )
    assert.equal(calls.filter((x) => x[1] === 'work').length, restart === 'continue' ? 0 : 1)
    assert.equal(calls.filter((x) => x[1] === 'review').length, 1)
    assert.equal(calls.at(-1)[1], 'report')
    assert.equal(h.org().count, 1)
  })

test('project study follows the live network grant without a separate research turn', async (t) => {
  for (const enabled of [false, true]) {
    const h = harness(t)
    const specs = []
    h.start(async (spec) => {
      specs.push(spec)
      return done
    })
    h.enqueue(h.project({ network: enabled ? 'on' : 'off' }))
    await h.drain()
    const work = specs.filter((s) => s.phase === 'work')
    assert.equal(work.length, 1)
    assert.equal(work[0].networkAccess, enabled)
    assert.match(work[0].prompt, enabled ? /按需查权威原文/ : /仅用本地授权资料/)
    assert.doesNotMatch(work[0].prompt, enabled ? /仅用本地授权资料/ : /按需查权威原文/)
    for (const spec of specs) {
      const assigned = ['work', 'inspect', 'dispatch', 'delegate', 'review'].includes(spec.phase)
      assert.equal(spec.prompt.includes('开工前按本岗位职责'), assigned)
      assert.equal(spec.prompt.includes('按需查权威原文'), assigned && enabled)
      assert.equal(!!spec.outputSchema.properties.research, assigned && enabled)
    }
    assert.equal(specs.some((s) => s.phase === 'research'), false)
  }
})

for (const scenario of ['recover', 'same missing coverage', 'environment', 'routine', 'new lesson']) {
  test('independent acceptance before edits and after every correction: ' + scenario, async (t) => {
    const h = harness(t)
    const p = h.project({ write: true })
    let n = 0
    h.start(async (spec) => {
      if (spec.phase === 'work') {
        assert.equal(h.state().jobs[0].steps[0].phase, 'criteria')
        assert.doesNotMatch(spec.prompt, /验证 integration/)
        return { ...done, evidence: { source: 'snapshot', verified: 'unit ok', gaps: '' } }
      }
      if (spec.phase === 'review') {
        n++
        assert.match(spec.prompt, /验证 integration/)
        if (scenario === 'environment')
          return { ...done, blockedBy: 'environment', coverage: {}, returnForCorrection: true }
        if (scenario === 'same missing coverage' || (scenario === 'recover' && n === 1))
          return {
            ...done,
            coverage: {
              entry: { status: 'pass', evidence: 'unit passes' },
              integration: { status: 'na', evidence: 'skipped' },
            },
          }
        return { ...done, lessonSignal: scenario === 'new lesson' ? 'new failure mode' : '' }
      }
      return done
    })
    h.enqueue(p)
    await h.drain()
    const j = h.state().jobs[0]
    assert.equal(j.steps.filter((x) => x.phase === 'criteria').length, 1)
    assert.equal(n, ['same missing coverage', 'recover'].includes(scenario) ? 2 : 1)
    assert.equal(j.status, ['same missing coverage', 'environment'].includes(scenario) ? 'blocked' : 'done')
    assert.equal(j.steps.filter((x) => x.phase === 'work').length, n)
    if (scenario === 'routine') assert.ok(j.reflections.length && j.reflections.every((x) => x.local))
    else assert.ok(j.reflections.some((x) => !x.local))
  })
}

test('parallel poll: two managers resolve backend order alongside an isolated frontend writer', async (t) => {
  const h = harness(t),
    [ceo, tech, ops, , fe, be, pm] = h.org().roles
  const directory = join(h.dir, 'poll')
  mkdirSync(directory)
  const p = h.project({ directory, owner: 'auto', review: 'adaptive', write: true })
  const routes = new Map([
    [ceo.id, [tech, ops]],
    [tech.id, [fe, be]],
    [ops.id, [pm]],
    [pm.id, [be]],
  ])
  const front = Promise.withResolvers(),
    api = Promise.withResolvers()
  const seen = [],
    dirs = [],
    integrations = []
  let writing = false,
    backendBusy = false
  h.start(async ({ phase, role, write, cwd }) => {
    if (phase === 'dispatch')
      return split(
        ...(routes.get(role.id) || []).map((r) => ({
          ...r,
          task: role.title + '-' + r.title,
          write: true,
        })),
      )
    if (phase === 'reviewPlan') return { reviewer: tech.id, reviewReason: '复核接口' }
    if (phase === 'negotiate' || phase === 'respond') {
      if (phase === 'negotiate') await Promise.race([front.promise, sleep(250)])
      else seen.push(['respond', writing, write, cwd !== directory])
      return { choice: 'Q1', reason: '接口优先，回放随后。' }
    }
    if (phase === 'review') {
      assert.equal(write, false)
      assert.equal(cwd, directory)
      integrations.push(readdirSync(cwd).sort())
    }
    if (phase === 'work') {
      dirs.push(cwd)
      if (role.id === fe.id) {
        writing = true
        writeFileSync(join(cwd, 'client.html'), 'frontend')
        front.resolve()
        await Promise.race([api.promise, sleep(350)])
        writing = false
      } else {
        assert.equal(role.id, be.id)
        assert.equal(backendBusy, false)
        backendBusy = true
        if (dirs.length === 2) {
          seen.push(['api', writing, write, cwd !== dirs[0]])
          writeFileSync(join(cwd, 'api.js'), 'api')
          api.resolve()
        } else {
          assert.equal(readFileSync(join(cwd, 'api.js'), 'utf8'), 'api')
          writeFileSync(join(cwd, 'timeline.json'), '[]')
        }
        backendBusy = false
      }
    }
    return done
  })
  h.enqueue(p)
  await h.drain()
  const job = h.state().jobs[0]
  assert.deepEqual(seen, [
    ['respond', true, false, true],
    ['api', true, true, true],
  ])
  assert.equal(job.status, 'done')
  assert.equal(job.conflicts[0].status, 'agreed')
  assert.equal(new Set(dirs).size, 3)
  assert.deepEqual(integrations[0], ['api.js', 'client.html'])
  assert.deepEqual(integrations.at(-1), ['api.js', 'client.html', 'timeline.json'])
  assert.deepEqual(
    job.steps
      .filter((x) => x.phase === 'work')
      .flatMap((x) => x.published.map((f) => f.path))
      .sort(),
    ['api.js', 'client.html', 'timeline.json'],
  )
  for (const path of dirs) assert.throws(() => realpathSync(path), { code: 'ENOENT' })
  assert.equal(readFileSync(join(directory, 'client.html'), 'utf8'), 'frontend')
  assert.equal(readFileSync(join(directory, 'timeline.json'), 'utf8'), '[]')
})

for (const scenario of ['conflict', 'partial', 'after', 'cancel', 'revocation']) {
  test('parallel poll: ' + scenario, async (t) => {
    const h = harness(t),
      [chief, a, b] = h.org().roles
    const directory = join(h.dir, 'poll')
    mkdirSync(directory)
    const p = h.project({ directory, owner: 'auto', review: 'none', write: true })
    const id = h.enqueue(p),
      started = Promise.withResolvers(),
      go = Promise.withResolvers()
    const workers = []
    const q = h.start(async ({ phase, role, cwd }, signal) => {
      if (phase === 'dispatch') {
        if (role.id !== chief.id) return split()
        const parts = split({ ...a, write: true }, { ...b, write: true })
        if (['after', 'partial'].includes(scenario)) parts.assignments[1].after = [a.id]
        return parts
      }
      if (phase !== 'work') return done
      workers.push(cwd)
      if (scenario === 'after' && role.id === b.id) {
        assert.equal(cwd, directory)
        assert.equal(readFileSync(join(cwd, 'api.txt'), 'utf8'), a.id)
      }
      if (scenario === 'conflict' && role.id === b.id) writeFileSync(join(cwd, 'a.txt'), 'extra')
      writeFileSync(join(cwd, 'api.txt'), role.id)
      if (scenario === 'partial') return { status: 'blocked', summary: '缺联调', blockedBy: 'dependency' }
      if (scenario === 'cancel' || scenario === 'revocation') {
        if (workers.length === 2) started.resolve()
        await Promise.race([go.promise, sleep(500, null, { signal })])
      }
      return done
    })
    if (scenario === 'cancel' || scenario === 'revocation') {
      q.tick()
      await Promise.race([started.promise, sleep(400)])
      if (scenario === 'cancel') {
        h.act({ type: 'cancel', id })
        q.cancel(id)
      } else
        h.update((s) => {
          s.projects[0].write = false
        })
      go.resolve()
    }
    await h.drain()
    await q.stop()
    const job = h.state().jobs[0]
    assert.equal(workers.length, scenario === 'partial' ? 1 : 2)
    for (const cwd of workers)
      if (cwd !== directory) assert.throws(() => realpathSync(cwd), { code: 'ENOENT' })
    if (scenario === 'cancel' || scenario === 'revocation') {
      assert.deepEqual(readdirSync(directory), [])
      assert.equal(job.status, scenario === 'cancel' ? 'canceled' : 'blocked')
    } else {
      assert.deepEqual(readdirSync(directory), ['api.txt'])
      assert.equal(readFileSync(join(directory, 'api.txt'), 'utf8'), scenario === 'after' ? b.id : a.id)
      assert.equal(job.status, scenario === 'after' ? 'done' : 'blocked')
      const step = job.steps.findLast((x) => x.phase === 'work')
      if (scenario === 'conflict') assert.match(step.summary, /冲突.*api.txt/)
      if (scenario === 'partial') assert.equal(step.blockedBy, 'dependency')
    }
  })
}

for (const ceiling of [undefined, 2])
  test(
    'same-role instances isolate independent work, gate all siblings before integration and retain a single role, ceiling ' +
      (ceiling ?? 'unset'),
    async (t) => {
      const h = harness(t)
      const [ceo, tech, , , fe, be] = h.org().roles
      if (ceiling)
        h.update((s) => {
          s.orgs[0].roles.find((x) => x.id === be.id).instanceLimit = ceiling
        })
      const directory = join(h.dir, 'replicas')
      mkdirSync(directory)
      const p = h.project({ directory, owner: 'auto', review: 'none', write: true })
      const features = ['投票', '回放', '导出', '查询', '对比', '通知']
      const starts = [],
        integrated = []
      const ready = Promise.withResolvers()
      let writing = 0,
        peak = 0
      h.start(async (spec) => {
        const { phase, role, cwd, instanceId, instanceNumber } = spec
        if (phase === 'dispatch') {
          if (role.id === ceo.id) return split({ ...tech, write: true })
          return {
            assignments: [
              ...features.map((task) => ({
                role: be.id,
                task,
                write: true,
                parallel: true,
                after: [],
              })),
              { role: fe.id, task: '联调', parallel: false, write: false, after: [be.id] },
            ],
          }
        }
        if (phase === 'work' && role.id === be.id) {
          starts.push({ cwd, instanceId, instanceNumber })
          peak = Math.max(peak, ++writing)
          if (writing === (ceiling ?? features.length)) ready.resolve()
          await Promise.race([ready.promise, sleep(160)])
          writeFileSync(join(cwd, instanceNumber + '.txt'), String(instanceNumber))
          writing--
        } else if (phase === 'work') integrated.push(...readdirSync(cwd))
        return done
      })
      h.enqueue(p)
      await h.drain()
      const j = h.state().jobs[0]
      assert.equal(j.status, 'done', JSON.stringify(j.steps.map((x) => [x.phase, x.summary?.slice(-140)])))
      assert.equal(peak, ceiling ?? features.length)
      assert.equal(new Set(starts.map((x) => x.cwd)).size, features.length)
      assert.equal(new Set(starts.map((x) => x.instanceId)).size, features.length)
      assert.equal(j.instances.length, features.length)
      assert.ok(j.instances.every((w) => w.actor === be.id && w.ended && w.status === 'done'))
      assert.deepEqual(
        integrated.sort(),
        features.map((_, i) => i + 1 + '.txt'),
      )
      assert.equal(h.org().roles.filter((x) => x.id === be.id).length, 1)
      assert.equal(j.steps.filter((x) => x.instanceId).length, features.length)
      for (const x of starts) assert.throws(() => realpathSync(x.cwd), { code: 'ENOENT' })
    },
  )
test('an organization audit gives voters and proposer the same timing evidence and does not predetermine staffing', async (t) => {
  const h = harness(t),
    p = h.project()
  const prompts = []
  h.start(async (spec) => {
    if (['vote', 'propose'].includes(spec.phase)) {
      const response = spec.decisions.call(
        { tool: 'sinan_read_decisions', arguments: { job: work, offset: 0, query: '@timeline' } },
        new AbortController().signal,
      )
      prompts.push({
        phase: spec.phase,
        prompt: spec.prompt,
        page: JSON.parse(response.contentItems[0].text),
      })
      return spec.phase === 'propose'
        ? { keep: true, reason: '暂不能判断' }
        : { approve: true, reason: '证据有限' }
    }
    return done
  })
  const work = h.enqueue(p)
  await h.drain()
  const id = h.act({ type: 'audit' })
  await h.drain()
  assert.deepEqual(h.state().jobs.find((j) => j.id === id).timelineJobs, [work])
  assert.equal(prompts.length, 3)
  for (const x of prompts) {
    assert.ok(x.page.分支时间线.some((row) => row.阶段 === 'work'))
    assert.match(x.prompt, /相同标准/)
    assert.doesNotMatch(x.prompt, /暂不精简|精简风险/)
  }
})

test('a staffing reference is voted on, reused in dispatch and revised only with new evidence', async (t) => {
  const h = harness(t)
  const [ceo, tech, , , , be] = h.org().roles
  const p = h.project({ owner: 'auto', review: 'none' })
  let proposals = 0,
    votes = 0
  const candidates = []
  h.start(async (spec) => {
    if (spec.phase === 'dispatch') {
      if (spec.role.id === ceo.id) return split(tech)
      candidates.push(spec.prompt)
      return {
        assignments: ['接口', '回放'].map((task) => ({
          role: be.id,
          task,
          write: false,
          parallel: true,
          after: [],
        })),
      }
    }
    if (spec.phase === 'propose') {
      proposals++
      assert.ok(spec.outputSchema.required.includes('calibrations'))
      return {
        keep: true,
        reason: '观察',
        calibrations: [
          { group: 'G1', minJobs: 2, low: 1, high: proposals === 1 ? 10 : 20, reason: '交接等待变化' },
        ],
      }
    }
    if (spec.phase === 'vote') {
      votes++
      assert.match(spec.prompt, /交接等待变化/)
      return { approve: true, reason: '核验' }
    }
    return done
  })
  const run = async () => {
    h.enqueue(p)
    await h.drain()
  }
  const audit = async () => {
    const id = h.act({ type: 'audit' })
    await h.drain()
    return h.state().events.find((e) => e.job === id)
  }
  await run()
  const e = await audit()
  assert.equal(e.calibrations[0].high, 10)
  assert.equal(e.calibrations[0].reading.signal, '样本不足')
  await run()
  assert.match(candidates[1], /同岗等待参照/)
  const next = await audit()
  assert.equal(next.calibrations[0].previous.high, 10)
  assert.equal(next.calibrations[0].high, 20)
  assert.equal(votes, 4)
  assert.equal(h.org().roles.find((x) => x.id === be.id).instanceLimit, undefined)
})

test(
  'CEO passes the adjustment to the manager who interrupts only affected turns, protects snapshots and resumes only on explicit controls',
  { timeout: 6000 },
  async (t) => {
    const h = harness(t)
    const [ceo, tech, , , fe, be] = h.org().roles
    const directory = join(h.dir, 'teams')
    mkdirSync(directory)
    const p = h.project({ directory, owner: 'auto', review: 'none', write: true })
    const turns = new Map(),
      aborted = [],
      resumed = [],
      unrelated = Promise.withResolvers()
    let command
    const q = h.start(async (spec, signal, notify) => {
      const { phase, role, cwd, instanceId } = spec
      if (phase === 'dispatch') {
        if (role.id === ceo.id) return split({ ...tech, write: true })
        return {
          assignments: [fe, be, be].map((r, i) => ({
            role: r.id,
            task: '独立功能' + i,
            write: true,
            parallel: true,
            after: [],
          })),
        }
      }
      if (phase === 'coordinate') {
        const turnId = 'steer-' + role.id
        notify({ turnId })
        if (role.id === ceo.id)
          return {
            turnId,
            receipt: '请主管判断实施影响',
            handoffs: [
              {
                message: command,
                target: tech.title,
                mode: 'adjust',
                branch: '',
                after: 'independent',
                task: '选择受影响的分支先暂停实施，保留现状。',
              },
            ],
          }
        assert.equal(role.id, tech.id)
        const task = h.state().jobs[0]
        const mid = task.dialogue.find((m) => m.actor === tech.id && m.relay === command).id
        const handoffs = [fe, be].map((target) => {
          const branch = task.instances.find((w) => w.actor === target.id).branch
          assert.ok(spec.prompt.includes(branch))
          return {
            message: mid,
            target: target.title,
            mode: 'pause',
            branch,
            after: 'independent',
            task: '保留已有代码，三方确认后再继续。',
          }
        })
        return { turnId, receipt: '仅暂停受影响的两条分支', handoffs }
      }
      if (phase === 'work') {
        assert.ok(instanceId)
        notify({ turnId: instanceId + '-' + turns.has(instanceId) })
        if (!turns.has(instanceId)) {
          turns.set(instanceId, cwd)
          writeFileSync(join(cwd, instanceId + '.txt'), 'partial')
          if (h.state().jobs[0].instances.find((w) => w.id === instanceId).task === '独立功能2') {
            await unrelated.promise
            signal.throwIfAborted()
            writeFileSync(join(cwd, instanceId + '.txt'), 'complete')
            return done
          }
          await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
          aborted.push(instanceId)
          // A late success must not cross the pause fence.
          return { ...done, summary: 'late completion' }
        }
        assert.match(spec.prompt, /上轮因暂停/)
        assert.equal(cwd, turns.get(instanceId))
        assert.deepEqual(readdirSync(cwd), [instanceId + '.txt'])
        resumed.push(instanceId)
        writeFileSync(join(cwd, instanceId + '.txt'), 'complete')
      }
      return done
    })
    const job = h.enqueue(p)
    const wait = async (fn) => {
      for (let i = 0; i < 300; i++) {
        if (fn()) return
        await sleep(4)
      }
      const j = h.state().jobs[0]
      assert.fail(
        JSON.stringify([
          j.status,
          j.message,
          j.instances?.map((x) => x.status),
          j.dialogue?.map((m) => [m.kind, m.mode, m.status, m.error, m.deliveryError]),
        ]),
      )
    }
    q.tick()
    await wait(() => turns.size === 3)
    command = h.act({ type: 'directRole', job, actor: ceo.id, text: '调整，先停实施，等讨论' })
    q.deliver(job, ceo.id)
    await wait(() => h.state().jobs[0].instances?.filter((w) => w.status === 'paused').length === 2)
    const j = h.state().jobs[0]
    assert.equal(new Set(aborted).size, 2)
    assert.equal(j.live.length, 1)
    assert.equal(j.live[0].task, '独立功能2')
    assert.equal(
      j.dialogue.filter((m) => m.mode === 'pause' && m.status === 'sent' && m.pauseConfirmed).length,
      2,
    )
    assert.equal(j.steps.filter((x) => x.phase === 'work').length, 0)
    assert.deepEqual(readdirSync(directory), [])
    unrelated.resolve()
    for (const w of j.instances.filter((w) => w.status === 'paused'))
      q.control({ job, instanceId: w.id, operation: 'resume', org: j.org })
    await h.drain()
    assert.equal(new Set(resumed).size, 2)
    const messages = h.state().jobs[0].dialogue
    const manager = messages.find((m) => m.relay === command && m.actor === tech.id)
    for (const paused of messages.filter((m) => m.mode === 'pause')) {
      assert.equal(paused.parentMessage, manager.id)
      assert.equal(paused.issuerTurn, manager.turnId)
      assert.ok(paused.targetTurn && paused.branch)
      assert.ok(paused.resumeRequested >= paused.pauseConfirmed)
    }
    assert.equal(h.state().jobs[0].status, 'done')
    assert.equal(readdirSync(directory).length, 3)
    assert.ok(h.state().jobs[0].steps.every((x) => x.summary !== 'late completion'))
  },
)

test('clarification reopens the original decision, holds execution for selected departments and records the new owner', async (t) => {
  const h = harness(t)
  const [chief, tech, ops, product, fe] = h.org().roles
  const project = h.project({ owner: 'auto', review: 'none' })
  const original = { type: 'roleMessage', actor: chief.id, org: h.org().id, text: '请团队做一个小项目' }
  const id = h.act(original)
  h.update((s) =>
    applyRoleReply(s, original, id, {
      route: 'confirm',
      answer: '请确认',
      questions: ['目标？'],
      delivery: 'team',
      assignee: tech.id,
      reason: '初步按软件功能理解',
    }),
  )
  h.act({
    type: 'confirmMessage',
    id,
    values: ['团队自选题目'],
    supplement: '保留协作证据',
    project,
    allow: true,
  })
  let statements = 0,
    reconsidered = 0,
    worked = 0
  const consult = [tech.id, product.id, ops.id]
  const discuss = (...args) =>
    confer(...args, () => ({
      close: async () => {},
      run: async (spec) => {
        assert.equal(spec.write, false)
        statements++
        return { statement: spec.role.title + '同意选题甲', conflict: false }
      },
    }))
  h.start(
    async (spec) => {
      if (spec.outputSchema.properties.consult) {
        reconsidered++
        assert.equal(spec.write, false)
        assert.match(spec.prompt, /团队自选题目/)
        assert.match(spec.prompt, /保留协作证据/)
        return {
          assignee: chief.id,
          delivery: 'team',
          consult,
          topic: '选题与验收',
          reason: '需要多部门共同选题',
        }
      }
      if (spec.phase === 'dispatch') {
        assert.equal(statements, 6)
        assert.match(spec.prompt, /同意选题甲/)
        return spec.role.id === chief.id ? { ...split(tech), reason: '同意选题甲' } : split(fe)
      }
      if (spec.phase === 'work') worked++
      return done
    },
    undefined,
    undefined,
    discuss,
  )
  await h.drain()
  const j = h.state().jobs[0]
  assert.equal(j.status, 'done', j.message)
  assert.equal(j.owner, chief.id)
  assert.equal(j.meetings[0].status, 'confirmed')
  assert.equal(j.assignment.reconsider, undefined)
  assert.equal(j.originMessage, id)
  assert.equal(h.org().dialogue.find((m) => m.id === id).assignment.to, chief.id)
  assert.equal(reconsidered, 1)
  assert.equal(worked, 1)
})

test('failed opening discussion cannot start implementation and ordinary assignment needs no second decision', async (t) => {
  const h = harness(t)
  const [chief, tech, ops] = h.org().roles
  const project = h.project({ owner: 'auto', review: 'none' })
  const original = { type: 'roleMessage', actor: chief.id, org: h.org().id, project, text: '请协同验收' }
  const id = h.act(original)
  h.update((s) =>
    applyRoleReply(s, original, id, {
      route: 'assign',
      evidence: original.text,
      delivery: 'team',
      assignee: tech.id,
      reason: '共同确定',
      consult: [tech.id, ops.id],
      topic: '交付条件',
    }),
  )
  let ran = 0
  const discuss = (...args) =>
    confer(...args, () => ({
      close: async () => {},
      run: async () => {
        throw Error('未能取得意见')
      },
    }))
  h.start(
    async (spec) => {
      if (spec.phase !== 'reflect') ran++
      return done
    },
    undefined,
    undefined,
    discuss,
  )
  await h.drain()
  const j = h.state().jobs[0]
  assert.equal(j.status, 'blocked')
  assert.match(j.message, /未能取得意见/)
  assert.equal(ran, 0)
})

test('only an applied prerequisite can start implementation, preserving root and forking independent writers after accepted inputs', async (t) => {
  for (const manual of [true, false]) {
    const blind = [],
      reviews = []
    const h = harness(t, (spec) => blind.push(spec.prompt))
    const [ceo, tech, , , fe] = h.org().roles
    if (manual)
      h.update((s) => {
        s.orgs[0].autoStructure = false
      })
    const directory = join(h.dir, 'implementation')
    mkdirSync(directory)
    const project = h.project({ directory, owner: 'auto', write: true, review: 'adaptive' })
    const action = {
      type: 'roleMessage',
      actor: ceo.id,
      org: h.org().id,
      conversation: '12345678-1234-1234-1234-123456789abc',
      text: '请完成小项目并展示岗位协作',
    }
    const id = h.act(action)
    h.update((s) =>
      applyRoleReply(s, action, id, {
        route: 'confirm',
        questions: ['是否增员？'],
        answer: '请确认',
        delivery: 'team',
        assignee: tech.id,
        reason: '初步拟定',
      }),
    )
    const first = h.act({
      type: 'confirmMessage',
      id,
      allow: true,
      values: ['在组织内实际增设一个新岗位并同时派两项独立任务'],
      project,
    }).next
    const ready = Promise.withResolvers()
    const workers = []
    let planning = 0,
      proposals = 0
    let observed
    h.start(async (spec) => {
      if (spec.outputSchema.properties.beforeWork) {
        planning++
        if (planning === 1) assert.match(spec.prompt, /当前名册中的岗位均已存在/)
        else assert.match(spec.prompt, /新增岗位并发上限/)
        return {
          assignee: tech.id,
          delivery: 'team',
          reason: '交给技术团队',
          consult: [],
          topic: '',
          beforeWork: planning === 1,
          newRoleConcurrency: planning === 1 ? 2 : 0,
          blocked: planning === 1 ? '待增员' : '',
          organizationGoal: planning === 1 ? '增加验收员' : '',
        }
      }
      if (spec.phase === 'propose') {
        const { jobs } = h.state()
        const parent = jobs.find((x) => x.id === first)
        assert.equal(parent.prerequisite.newRoleConcurrency, 2)
        assert.match(spec.prompt, /同时处理至少 2 项独立工作/)
        if (++proposals === 1)
          return {
            keep: false,
            reason: '先给一个名额',
            roster: [...h.org().roles.slice(1), { ...fe, id: 'new-qa', title: '验收员', instanceLimit: 1 }],
            handoffs: [],
          }
        assert.match(spec.prompt, /前一份提案/)
        const row = timeline(h.org(), jobs).find((x) => x.job === parent)
        const preparation = preparationFor(jobs, parent)
        assert.equal(preparation.status, 'running')
        assert.equal(row.preparation.audit.id, spec.jobId)
        assert.equal(projectBuckets([row])[0].active, 1)
        assert.throws(() => h.act({ type: 'resumeWork', id: first }), /组织调整/)
        assert.throws(() => h.act({ type: 'deleteJob', id: first, confirm: true, last: '' }), /组织调整/)
        const msg = h.act({ ...action, conversation: undefined, job: first, text: '停止任务' })
        observed = h
          .state()
          .jobs.find((x) => x.id === first)
          .dialogue.find((x) => x.id === msg).reply
        return {
          keep: false,
          reason: '按要求补足能力',
          roster: [
            ...h.org().roles.slice(1),
            { ...fe, id: 'new-qa', title: '验收员', duty: '检查实际项目的用户入口', instanceLimit: 2 },
          ],
          handoffs: [],
        }
      }
      if (spec.phase === 'dispatch') {
        const qa = h.org().roles.find((r) => r.title === '验收员')
        return {
          assignments: [
            { role: fe.id, task: '准备基准', write: true, parallel: true, after: [] },
            ...['场景一', '场景二'].map((task) => ({
              role: qa.id,
              task,
              write: true,
              parallel: true,
              after: [fe.id],
            })),
          ],
        }
      }
      if (spec.phase === 'reviewPlan') return { reviewer: tech.id, reviewReason: '复核分支' }
      if (spec.phase === 'review') reviews.push(spec.prompt)
      if (spec.phase === 'work') {
        if (spec.role.id === fe.id) writeFileSync(join(spec.cwd, 'input.txt'), 'ready')
        else {
          assert.equal(readFileSync(join(spec.cwd, 'input.txt'), 'utf8'), 'ready')
          workers.push(spec.cwd)
          if (workers.length === 2) ready.resolve()
          await Promise.race([ready.promise, sleep(150)])
          writeFileSync(join(spec.cwd, spec.instanceNumber + '.txt'), 'checked')
        }
      }
      return done
    })
    await h.drain()
    const { jobs, events } = h.state()
    const origin = jobs.find((j) => j.id === first)
    const decision = jobs.find((j) => j.origin === first)
    assert.equal(origin.status, 'blocked')
    assert.equal(proposals, 2)
    assert.match(observed, /停止组织调整/)
    assert.ok(decision)
    if (manual) {
      assert.equal(events.find((e) => e.job === decision.id).proposal, 'pending')
      assert.equal(preparationFor(jobs, origin).status, 'blocked')
      assert.equal(origin.prerequisite.next, undefined)
      assert.equal(planning, 1)
      assert.deepEqual(readdirSync(directory), [])
      continue
    }
    assert.equal(planning, 2)
    const next = jobs.find((j) => j.preparedBy === decision.id)
    assert.equal(origin.prerequisite.next, next.id)
    assert.throws(() => h.act({ type: 'resumeWork', id: first }), /已.*派工/)
    assert.equal(timeline(h.org(), jobs).find((r) => r.id === action.conversation).job.id, next.id)
    assert.equal(next.followUp, origin.id)
    assert.equal(next.conversationRoot, action.conversation)
    assert.equal(next.originMessage, id)
    assert.equal(next.status, 'done', next.message)
    assert.equal(next.requiredNewRole, 2)
    assert.equal(next.addedRoles.length, 1)
    const pair = next.instances.filter((x) => x.actor === next.addedRoles[0])
    assert.equal(pair.length, 2)
    assert.ok(pair.every((x) => x.limit === 0))
    assert.equal(h.org().roles.find((x) => x.id === next.addedRoles[0]).instanceLimit, undefined)
    assert.ok(Math.max(...pair.map((x) => x.started)) < Math.min(...pair.map((x) => x.ended)))
    assert.equal(blind.length, 3)
    assert.equal(reviews.length, 3)
    const initial = next.steps.find((s) => s.phase === 'work')
    for (const prompt of blind) {
      assert.match(prompt, /本次只验收当前分支/)
      assert.ok(!prompt.includes(initial.instanceId) && !prompt.includes(next.decisionId))
    }
    for (const prompt of reviews) {
      assert.ok(prompt.includes(next.decisionId) && prompt.includes(initial.instanceId))
      assert.match(prompt, /本分支合入路径/)
    }
    assert.equal(next.instances.filter((x) => x.actor === next.addedRoles[0]).length, 2)
    assert.equal(new Set(workers).size, 2)
    assert.ok(!workers.includes(directory))
    assert.deepEqual(readdirSync(directory).sort(), ['1.txt', '2.txt', 'input.txt'])
    h.reset()
    assert.equal(h.state().jobs.filter((j) => j.preparedBy === decision.id).length, 1)
  }
})

test('organization reviews persist every public operation and commentary in its original turn across restart', async (t) => {
  const h = harness(t)
  const id = h.act({ type: 'audit' })
  let captured
  h.start(async (spec, signal, notify) => {
    if (spec.phase !== 'propose') return spec.phase === 'vote' ? { approve: true, reason: 'agree' } : done
    const ref = { threadId: 'ephemeral-thread', turnId: 'audit-01' }
    notify(ref)
    for (let n = 0; n < 28; n++) {
      const op = {
        id: 'o' + n,
        type: n === 27 ? 'commandExecution' : 'dynamicToolCall',
        tool: n < 24 ? 'sinan_read_decisions' : 'sinan_search_history',
        arguments: { secret: 'sensitive' },
        command: 'do-not-persist',
      }
      spec.onOperation(op, 'item/started')
      if (n === 0)
        captured = h
          .state()
          .jobs.find((x) => x.id === id)
          .live.find((x) => x.turnId === ref.turnId).operations
      spec.onOperation({ ...op, status: 'completed', success: true }, 'item/completed')
      spec.onOperation({ ...op, status: 'completed' }, 'item/completed')
    }
    spec.onUpdate('核对组织决议', undefined, 'c1')
    spec.onUpdate('核对组织决议', undefined, 'c1')
    spec.onUpdate('检查历史结论', undefined, 'c2')
    return { ...ref, keep: true, reason: 'stable', roster: [], handoffs: [] }
  })
  await h.drain()
  assert.equal(captured.rows[0].status, 'running')
  h.reset()
  const job = h.state().jobs.find((x) => x.id === id)
  assert.equal(job.updates.length, 2)
  assert.ok(job.updates.every((x) => x.threadId === 'ephemeral-thread' && x.turnId === 'audit-01'))
  const ops = job.steps.find((x) => x.turnId === 'audit-01').operations
  assert.equal(ops.total, 28)
  assert.deepEqual(
    ops.rows.map((x) => x.kind),
    [...Array(24).fill('decisions'), ...Array(3).fill('history'), 'command'],
  )
  assert.ok(ops.rows.every((x) => x.status === 'done'))
  assert.doesNotMatch(JSON.stringify(ops), /sensitive|do-not-persist/)
})
import {
  applicableTrial,
  currentTrial,
  trialEvidence,
  startTrial,
} from '../plugins/codex-council/lib/delivery-trials.mjs'
import { validate, dependencies } from '../plugins/codex-council/lib/hierarchy.mjs'
import { teamCandidates } from '../plugins/codex-council/lib/relations.mjs'
test('project authority has a direction and lifetime independent of direct depth', (t) => {
  const h = harness(t),
    [, , , , a, b, pm] = h.org().roles
  const x = h.project({ owner: 'auto' }),
    y = h.project({ owner: 'auto' })
  const edge = (p, source, target, kind = 'manage') =>
    h.act({
      type: 'link',
      project: p,
      source: source.id,
      target: target.id,
      kind,
      until: Date.now() + 30000,
    })
  edge(x, a, b)
  edge(y, b, a, 'delegate')
  assert.throws(() => edge(x, b, a, 'delegate'), /循环/)
  const candidates = (p, r, at) =>
    teamCandidates(
      h.org(),
      h.state().projects.find((j) => j.id === p),
      r.id,
      at,
    ).map((x) => x.id)
  assert.deepEqual(candidates(x, a), [b.id])
  assert.deepEqual(candidates(y, a), [])
  assert.deepEqual(candidates(x, a, Date.now() + 31000), [])
  h.reset()
  assert.equal(h.org().roles.find((x) => x.id === b.id).rank, 3)
  assert.deepEqual(candidates(y, b), [a.id])
  assert.equal(h.org().roles.find((x) => x.id === pm.id).rank, 3)
  const legacy = structuredClone(h.org())
  legacy.links.push({ kind: 'delegate', source: b.id, target: a.id, project: x })
  loadTree(legacy)
  assert.match(legacy.links.at(-1).suspended, /循环/)
})
test('same-role dependency waits only for the chosen item, never accepts self-dependencies', () => {
  const p = [1, 2, 3, 4, 5].map((i) => ({ role: 'a', task: String(i), needs: i === 5 ? [2] : [] }))
  const allow = [{ id: 'a' }]
  assert.equal(validate(p, allow), undefined)
  assert.deepEqual(dependencies(p, p[4]), [p[1]])
  for (const bad of [0, 2, 5, 6, 1.5]) {
    p[1].needs = [bad]
    assert.match(validate(p, allow), /依赖/)
  }
})
test('a same-level coordinator can dispatch five real branches; one handoff does not serialize unrelated work', async (t) => {
  const h = harness(t),
    [, , ops, product, fe, be, pm, design, writer] = h.org().roles
  const p = h.project({ owner: 'auto', review: 'none' })
  for (const r of [design, writer])
    h.act({ type: 'link', project: p, kind: 'manage', source: pm.id, target: r.id })
  const active = new Set(),
    doneSet = new Set()
  let peak = 0,
    observed
  const roles = [fe, be, fe, design, writer]
  h.start(async (spec) => {
    if (spec.phase === 'dispatch') {
      if (spec.role.id !== pm.id) return split(ops)
      return {
        assignments: roles.map((r, i) => ({
          role: r.id,
          parallel: true,
          task: 'piece-' + i,
          write: false,
          needs: i === 4 ? [1] : [],
        })),
      }
    }
    if (spec.phase === 'work') {
      const k = Number(
        spec.prompt.match(/具体工作":"piece-(\d)/)?.[1] ?? spec.prompt.match(/piece-(\d)/)?.[1],
      )
      active.add(k)
      peak = Math.max(peak, active.size)
      if (k === 4) observed = doneSet.has(0) && !doneSet.has(2)
      await sleep(k === 2 ? 125 : 10)
      active.delete(k)
      doneSet.add(k)
    }
    return done
  })
  const id = h.enqueue(p)
  h.update((s) => {
    s.jobs[0].owner = pm.id
    s.jobs[0].assignment = { team: true, to: pm.id, from: s.orgs[0].roles[0].id }
  })
  await h.drain()
  const j = h.state().jobs.find((x) => x.id === id)
  assert.equal(j.status, 'done', j.message)
  assert.equal(j.steps.filter((x) => x.phase === 'work').length, 5)
  assert.ok(peak >= 2)
  assert.equal(observed, true)
  assert.deepEqual(j.dependencyWaits[0].upstreamBranches, ['1.1.1'])
})
function proposedTrial(o, p, extra = {}) {
  const [, , ops, product, , , pm] = o.roles
  return {
    keep: false,
    reason: '检验实际交付等待',
    roster: o.roles.filter((r) => r.parent),
    relations: [],
    handoffs: [],
    trials: [
      {
        action: 'start',
        project: p,
        lead: pm.id,
        guide: ops.id,
        signers: [product.id],
        baseline: [],
        hypothesis: '移交调度可以减少等待',
        criteria: '同等质量，整体周期下降',
        rollback: '有漏验就停止',
        limit: 1,
        ...extra,
      },
    ],
  }
}
test('voted trial is scoped, bounded, separately signed, reusable after restart and reversible', async (t) => {
  const h = harness(t),
    [chief, , ops, product, fe, , pm] = h.org().roles
  const p = h.project({ owner: 'auto', review: 'none' })
  h.act({ type: 'policy', mode: 'auto', every: 30 })
  let seen = false
  h.start(async (spec) => {
    if (spec.phase === 'propose') {
      assert.ok(spec.outputSchema.required.includes('trials'))
      return proposedTrial(h.org(), p)
    }
    if (spec.phase === 'vote') return { approve: true, reason: '仅试行一次' }
    if (spec.phase === 'dispatch') {
      if (spec.role.id === pm.id) seen = spec.prompt.includes('共用接口')
      return split(spec.role.id === pm.id ? fe : ops)
    }
    if (spec.phase === 'mentor') return { ...done, summary: '共用接口' }
    if (spec.phase === 'accept' && spec.role.id === product.id)
      return { status: 'blocked', summary: '专业签收未通过' }
    return done
  })
  h.act({ type: 'audit' })
  await h.drain()
  const event = h.state().events.find((e) => e.plan?.trial)
  assert.equal(event?.proposal, 'accepted', JSON.stringify(h.state().events[0]))
  const trial = h.org().deliveryTrials[0]
  assert.ok(currentTrial(h.org(), h.state().projects[0]))
  const explicit = h.act({ type: 'run', id: p, owner: fe.id })
  await h.drain()
  assert.equal(h.state().jobs.find((j) => j.id === explicit).deliveryTrial, undefined)
  const id = h.enqueue(p)
  await h.drain()
  const j = h.state().jobs.find((x) => x.id === id)
  assert.equal(j.deliveryTrial?.id, trial.id)
  assert.equal(j.owner, pm.id)
  assert.equal(seen, true)
  assert.equal(j.steps.filter((x) => x.phase === 'mentor').length, 1)
  assert.deepEqual(
    j.steps.filter((x) => x.professional).map((x) => x.actor),
    [product.id],
  )
  assert.equal(j.status, 'blocked')
  assert.equal(trialEvidence(h.state(), h.org())[0].results.length, 1)
  assert.throws(
    () =>
      prepare(h.state(), h.org(), proposedTrial(h.org(), p, { action: 'adopt', trial: trial.id }), models),
    /基线/,
  )
  h.reset()
  assert.equal(h.org().deliveryTrials[0].used, 1)
  assert.equal(currentTrial(h.org(), h.state().projects[0]), undefined)
  h.act({ type: 'undo', id: event.id })
  assert.deepEqual(h.org().deliveryTrials, [])
  assert.equal(h.state().jobs.find((x) => x.id === id).deliveryTrial.id, trial.id)
})
import { applyPlan } from '../plugins/codex-council/lib/governance.mjs'
function finishTrialSample(s, j) {
  const [, reviewer, , , worker] = s.orgs[0].roles
  const common = { branch: '1', attempt: 1, status: 'done', at: Date.now(), summary: 'checked' }
  j.started = common.at - 1000
  j.steps.push(
    { ...common, actor: worker.id, phase: 'work', tokens: j.deliveryTrial ? 60 : 80 },
    {
      ...common,
      actor: reviewer.id,
      subject: worker.id,
      phase: 'review',
      tokens: 20,
      checks: { verified: true, method: '重放验收用例' },
    },
  )
  finish(s, j.id, 'done')
  assert.equal(j.cooperation.verified, true)
}
test('trial dispatch and comparison use the same frozen scope across restart and later orders', (t) => {
  const h = harness(t)
  const goal = '修复账单导出中重复订单被重复计费的问题'
  const alias = '导出对账单时，订单号相同的记录只算一笔'
  const broader = goal + '，并迁移全部历史账目'
  const contract = join(h.dir, 'sinan.harness.json')
  const configure = (entry) =>
    writeFileSync(
      contract,
      JSON.stringify({
        version: 1,
        checks: { entry },
        comparisonCases: [{ id: 'billing', goals: [goal, alias] }],
      }),
    )
  configure('同一编号只计一次')
  // Even the project default must match the trial's actual baseline.
  const p = h.project({ owner: 'auto', review: 'adaptive', goal: broader })
  function complete(text) {
    const id = h.act({ type: 'run', id: p, goal: text })
    h.update((s) => {
      const j = claim(s, id)
      startTrial(s, j)
      finishTrialSample(s, j)
    })
    return h.state().jobs.find((j) => j.id === id)
  }
  const baseline = [complete(goal).id, complete('完全不同的交付').id]
  const o = h.org()
  const plan = prepare(h.state(), o, proposedTrial(o, p, { baseline }), models)
  h.update((s) => applyPlan(s, s.orgs[0], { id: 'decision', org: o.id, revision: o.rev, plan }))
  const hint = (goal) => applicableTrial(h.state(), h.org(), h.state().projects[0], { goal })
  assert.ok(hint(alias))
  assert.equal(hint(broader), undefined)
  assert.equal(complete(broader).deliveryTrial, undefined)
  configure('必须核对更改过的汇率')
  assert.equal(hint(alias), undefined)
  assert.equal(complete(alias).deliveryTrial, undefined)
  assert.equal(h.org().deliveryTrials[0].used, 0)
  configure('同一编号只计一次')
  const job = complete(alias)
  assert.equal(job.deliveryTrial.id, h.org().deliveryTrials[0].id)
  h.reset()
  const evidence = () => trialEvidence(h.state(), h.org())[0]
  assert.equal(evidence().adoptionBlock, undefined)
  assert.deepEqual(evidence().results[0].matches, [baseline[0]])
  assert.equal(evidence().excludedBaselines, 1)
  assert.equal(evidence().comparison[0].measured, 1)
  assert.equal(evidence().evaluation[0].original.tokens, 100)
  assert.equal(evidence().evaluation[0].candidate.tokens, 80)
  h.update((s) => {
    s.jobs.find((j) => j.id === baseline[0]).routingFeedback = { kind: 'miss' }
  })
  assert.match(evidence().adoptionBlock, /基线/)
  h.update((s) => {
    delete s.jobs.find((j) => j.id === baseline[0]).routingFeedback
    s.jobs.find((j) => j.id === job.id).dialogue = [{ id: 'order', kind: 'order', text: '追加历史迁移' }]
  })
  assert.match(evidence().adoptionBlock, /基线/)
  assert.equal(evidence().comparison[1].measured, 0)
})
test('scope changes, missing evidence and late negative feedback prevent adopting stale trials', (t) => {
  const h = harness(t),
    [, , , , , , pm] = h.org().roles
  const p = h.project({ owner: 'auto', review: 'adaptive' })
  const complete = () => {
    const id = h.enqueue(p)
    h.update((s) => {
      const j = claim(s, id)
      startTrial(s, j)
      finishTrialSample(s, j)
    })
    return id
  }
  const baseline = complete()
  function plan(extra) {
    const o = h.org()
    return {
      id: 'decision',
      org: o.id,
      revision: o.rev,
      plan: prepare(h.state(), o, proposedTrial(o, p, extra), models),
    }
  }
  const start = plan({ baseline: [baseline] })
  h.update((s) => applyPlan(s, s.orgs[0], start))
  const t0 = h.org().deliveryTrials[0]
  const other = structuredClone(h.org())
  other.roles.find((r) => r.id === pm.id).instanceLimit = 1
  assert.equal(currentTrial(other, h.state().projects[0]), undefined)
  other.roles = h.org().roles
  other.links = []
  assert.equal(currentTrial(other, h.state().projects[0]), undefined)
  const result = complete()
  const event = plan({ action: 'adopt', trial: t0.id })
  h.update((s) => {
    s.jobs.find((x) => x.id === result).routingFeedback = { kind: 'miss' }
  })
  assert.throws(() => h.update((s) => applyPlan(s, s.orgs[0], event)), /独立验证|试验结果/)
  h.update((s) => {
    delete s.jobs.find((x) => x.id === result).routingFeedback
  })
  h.update((s) => applyPlan(s, s.orgs[0], event))
  assert.equal(h.org().deliveryTrials[0].state, 'adopted')
  const after = complete()
  assert.equal(h.state().jobs.find((j) => j.id === after).deliveryTrial.id, t0.id)
  h.update((s) => {
    s.jobs.find((x) => x.id === after).routingFeedback = { kind: 'miss' }
  })
  assert.match(trialEvidence(h.state(), h.org())[0].suspended, /负面反馈/)
  const next = complete()
  assert.equal(h.state().jobs.find((j) => j.id === next).deliveryTrial, undefined)
  h.act({ type: 'stopTrial', id: p, trial: t0.id })
  assert.equal(currentTrial(h.org(), h.state().projects[0]), undefined)
  assert.throws(() => h.act({ type: 'stopTrial', id: p, trial: t0.id }), /已变化/)
})
test('management over a role cannot interrupt another coordinator’s active worker', (t) => {
  const h = harness(t),
    [, head, , , fe, , pm] = h.org().roles
  const job = h.enqueue(h.project({ owner: 'auto', review: 'none' }))
  h.update((s) => {
    const j = claim(s, job)
    j.instances = [
      {
        id: 'w',
        actor: fe.id,
        role: fe.title,
        assignedBy: pm.id,
        branch: '1.1',
        status: 'running',
        number: 1,
      },
    ]
    j.live = [{ instanceId: 'w', phase: 'work', turnId: 'T', actor: fe.id, branch: '1.1' }]
    j.dialogue = [{ id: 'o', actor: head.id, status: 'sent', kind: 'order', turnId: 'Z' }]
    const pause = { message: 'o', mode: 'pause', target: fe.title, branch: '1.1', task: '等新方案' }
    assert.deepEqual(relayOrders(s, j, head, 'Z', [pause]), [])
    assert.match(j.dialogue[0].deliveryError, /实际派工人/)
    j.dialogue[0].actor = pm.id
    assert.deepEqual(relayOrders(s, j, pm, 'Z', [pause]), [fe.id])
    assert.equal(j.dialogue.at(-1).targetTurn, 'T')
  })
})

test('a bounded single-executor trial never delegates the work, retains independent review and expires', async (t) => {
  const h = harness(t),
    [, head, , , fe] = h.org().roles
  const p = h.project({ owner: 'auto', review: 'parent' })
  h.act({ type: 'policy', mode: 'auto', every: 30 })
  h.start(async (spec) => {
    if (spec.phase === 'propose')
      return proposedTrial(h.org(), p, { mode: 'direct', lead: fe.id, guide: '', signers: [] })
    if (spec.phase === 'vote') return { approve: true, reason: '试行' }
    return done
  })
  h.act({ type: 'audit' })
  await h.drain()
  const id = h.enqueue(p)
  await h.drain()
  const j = h.state().jobs.find((x) => x.id === id)
  assert.equal(j.deliveryTrial?.mode, 'direct')
  assert.equal(j.status, 'done', j.message)
  assert.deepEqual(
    j.steps.filter((x) => x.phase === 'work').map((x) => x.actor),
    [fe.id],
  )
  assert.ok(j.steps.some((x) => x.phase === 'review' && x.actor === head.id))
  assert.equal(j.instances.length, 1)
  assert.equal(currentTrial(h.org(), h.state().projects[0]), undefined)
})
test('project scheduler dispatches independent replicas, awaits only the selected item and preserves membership', async (t) => {
  const h = harness(t),
    [, , , , fe, be, pm] = h.org().roles
  const p = h.project({ owner: 'auto', manager: pm.id, review: 'none' })
  const started = []
  let mark, unlock
  const begun = new Promise((r) => (mark = r)),
    gate = new Promise((r) => (unlock = r))
  h.start(async (spec) => {
    if (spec.phase === 'dispatch')
      return {
        reason: '试验',
        assignments: [fe, fe, be].map((r, i) => ({
          role: r.id,
          task: '独立项' + i,
          parallel: true,
          needs: i === 2 ? [1] : [],
        })),
      }
    if (spec.phase === 'work') {
      started.push(spec.role.id)
      if (spec.role.id === be.id) mark()
      else if (started.length === 2) await gate
    }
    return done
  })
  h.enqueue(p)
  const drained = h.drain()
  try {
    await Promise.race([begun, drained])
  } finally {
    unlock()
  }
  await drained
  const j = h.state().jobs[0]
  assert.ok(started.includes(be.id))
  assert.equal(j.status, 'done', j.message)
  assert.deepEqual(j.dependencyWaits[0].upstreamBranches, ['1.1'])
  assert.equal(j.instances.filter((x) => x.actor === fe.id).length, 2)
  assert.ok(j.instances.every((x) => x.assignedBy === pm.id))
})

test('handoffs preserve complete reproduction commands or explicitly request missing evidence', async () => {
  const { evidence } = await import('../plugins/codex-council/lib/collaboration.mjs')
  const command = 'node -e ' + JSON.stringify('console.log("复核")'.repeat(45))
  assert.equal(evidence({ verified: command }, ['verified']).verified, command)
  const large = evidence({ verified: command.repeat(12), gaps: '未实测' }, ['verified', 'gaps'])
  assert.deepEqual(large.omitted, ['verified'])
  assert.equal(large.verified, undefined)
  assert.match(large.gaps, /未实测.*超过单项长度/)
})
test('experiment observations distinguish overlapped waits, feedback, and measured outcomes', async () => {
  const { metrics, compareGroup } = await import('../plugins/codex-council/lib/delivery-trials.mjs')
  const j = {
    trialContext: 'same',
    status: 'done',
    cooperation: { rework: true, verified: true },
    steps: [
      { branch: '1.1', phase: 'work', at: 80, startedAt: 40, waits: [{ at: 12 }] },
      { branch: '1.2', phase: 'work', at: 50, startedAt: 35, waits: [{ at: 1 }] },
      { branch: '1.3', phase: 'work', at: 105, startedAt: 90, waits: [{ at: 80 }] },
    ],
    instances: [{ branch: '1.1', capacityWaits: [{ at: 5, end: 13 }] }],
    dependencyWaits: [{ branch: '1.3', at: 1, end: 80, upstreamBranches: ['1.1'] }],
    dialogue: [
      { id: 'a', kind: 'order' },
      { id: 'b', kind: 'order', issuer: 'manager' },
    ],
    routingFeedback: { kind: 'miss' },
  }
  const row = metrics(j)
  assert.equal(row.chainWaitMs, 45)
  assert.equal(row.recordedOrders, 1)
  assert.equal(row.tokens, undefined)
  assert.equal(row.longestDependencyMs, 79)
  assert.equal(metrics({ ...j, trialContext: undefined }).chainWaitMs, undefined)
  assert.deepEqual(compareGroup([row, {}]), {
    measured: 1,
    firstPass: 0,
    reworked: 1,
    reviewed: 1,
    reportedMisses: 1,
    reportedDuplicates: 0,
  })
})
for (const scenario of ['overlap', 'quota', 'changed', 'after-review']) {
  test('review replicas retain independent snapshots and enforce role quota: ' + scenario, async (t) => {
    const h = harness(t)
    const [chief, lead, , , tester, worker] = h.org().roles
    const directory = join(h.dir, 'parallel-review')
    mkdirSync(directory)
    const limit = scenario === 'quota' ? 1 : 2
    h.update((s) => {
      s.orgs[0].roles.find((r) => r.id === tester.id).instanceLimit = limit
    })
    const p = h.project({ owner: 'auto', directory, write: true, review: 'adaptive' })
    const started = Promise.withResolvers(),
      both = Promise.withResolvers()
    let count = 0,
      peak = 0,
      overlap = false
    const reviews = []
    h.start(async ({ phase, role, cwd, instanceId, instanceNumber, write, prompt }) => {
      if (phase === 'dispatch') {
        if (role.id === chief.id) return split({ ...lead, write: true })
        return {
          assignments: ['part-a', 'part-b'].map((task) => ({
            role: worker.id,
            task,
            write: true,
            parallel: true,
            after: [],
            reviewer: tester.id,
            reviewReason: '独立回归',
            reviewGap: '',
          })),
        }
      }
      if (phase === 'work') {
        if (instanceNumber === 2) {
          await Promise.race([started.promise, sleep(300)])
          overlap = count > 0
        }
        writeFileSync(join(cwd, instanceNumber + '.txt'), 'delivered')
      }
      if (phase === 'review') {
        assert.equal(role.id, tester.id)
        assert.equal(write, false)
        const files = readdirSync(cwd)
        reviews.push({ instanceId, cwd, files, prompt })
        peak = Math.max(peak, ++count)
        started.resolve()
        if (count === 2) both.resolve()
        if (reviews.length === 1) {
          await Promise.race([both.promise, sleep(240)])
          assert.deepEqual(readdirSync(cwd), files)
          if (scenario === 'changed') writeFileSync(join(directory, '1.txt'), 'external')
        }
        count--
      }
      if (phase === 'report' && scenario === 'after-review')
        writeFileSync(join(directory, '1.txt'), 'external')
      return done
    })
    h.enqueue(p)
    await h.drain()
    const j = h.state().jobs[0],
      stale = ['changed', 'after-review'].includes(scenario)
    assert.equal(
      j.status,
      stale ? 'blocked' : 'done',
      JSON.stringify([j.message, j.steps.map((x) => [x.phase, x.status, x.summary?.slice(0, 80)])]),
    )
    assert.equal(overlap, true)
    assert.equal(peak, limit)
    assert.deepEqual(
      reviews.map((r) => r.files),
      [['1.txt'], ['1.txt', '2.txt']],
    )
    assert.equal(new Set(reviews.map((r) => r.instanceId)).size, 2)
    for (const r of reviews) {
      const w = j.instances.find((w) => w.id === r.instanceId)
      assert.equal(w.kind, 'review')
      assert.ok(
        j.instances.some((s) => s.id === w.reviewOf && s.actor === worker.id && s.branch === w.branch),
      )
      const step = j.steps.find((x) => x.instanceId === r.instanceId)
      assert.equal(step.reviewOf, w.reviewOf)
      assert.equal(step.reviewedFiles.length, 1)
      assert.ok(r.prompt.includes(w.reviewOf))
      assert.notEqual(r.cwd, directory)
      assert.throws(() => readdirSync(r.cwd), { code: 'ENOENT' })
    }
    if (stale) {
      assert.equal(readFileSync(join(directory, '1.txt'), 'utf8'), 'external')
      assert.match(j.message, /复核版本已变化/)
    }
    h.reset()
    assert.deepEqual(h.state().jobs[0].instances, JSON.parse(JSON.stringify(j.instances)))
  })
}

test('changing authority during a snapshot review prevents sign-off and releases both leases', async (t) => {
  const h = harness(t),
    directory = join(h.dir, 'review-revoke')
  const [chief, lead, , , tester, worker] = h.org().roles
  mkdirSync(directory)
  const p = h.project({ owner: 'auto', directory, write: true, review: 'adaptive' })
  let snapshot
  h.start(async ({ phase, role, cwd }) => {
    if (phase === 'dispatch') {
      if (role.id === chief.id) return split({ ...lead, write: true })
      return {
        assignments: [
          {
            role: worker.id,
            task: 'sample',
            parallel: true,
            write: true,
            after: [],
            reviewer: tester.id,
            reviewReason: '独立核验',
            reviewGap: '',
          },
        ],
      }
    }
    if (phase === 'work') writeFileSync(join(cwd, 'p.txt'), 'result')
    if (phase === 'review') {
      snapshot = cwd
      h.update((s) => {
        s.projects[0].write = false
      })
    }
    return done
  })
  h.enqueue(p)
  await h.drain()
  const j = h.state().jobs[0]
  assert.ok(snapshot && snapshot !== directory)
  assert.equal(j.status, 'blocked')
  assert.match(j.message, /权限已变化/)
  assert.equal(j.instances.length, 2)
  assert.ok(j.instances.every((x) => x.ended))
  assert.equal(
    j.steps.some((x) => x.phase === 'review' && x.status === 'done'),
    false,
  )
  assert.throws(() => readdirSync(snapshot), { code: 'ENOENT' })
})

test('an organization can choose to retain its structure after inspecting actual dispatch and alternatives', async (t) => {
  const h = harness(t),
    [chief, lead, , , worker] = h.org().roles
  const p = h.project({ owner: 'auto', review: 'none' })
  h.act({ type: 'policy', mode: 'auto', every: 30 })
  const evidence = []
  h.start(async (spec) => {
    if (spec.phase === 'dispatch') return split(spec.role.id === chief.id ? lead : worker)
    if (['propose', 'vote'].includes(spec.phase)) {
      evidence.push([spec.phase, spec.prompt])
      if (spec.phase === 'propose')
        return { keep: true, reason: '未确认瓶颈，保留现状', trials: [], roster: [], handoffs: [] }
      return { approve: true, reason: '可比样本不足' }
    }
    return done
  })
  const id = h.enqueue(p)
  await h.drain()
  h.act({ type: 'audit' })
  await h.drain()
  assert.equal(evidence.filter(([phase]) => phase === 'propose').length, 1)
  assert.ok(evidence.some(([phase]) => phase === 'vote'))
  for (const [phase, prompt] of evidence) {
    assert.ok(prompt.includes('"实际分工":[{"任务":"' + id + '"'), phase)
    assert.ok(prompt.includes('"调度":["' + lead.id + '"]'), phase)
    if (phase === 'propose') assert.match(prompt, /比较维持和一项替代分工/)
  }
  assert.equal(h.org().deliveryTrials?.length || 0, 0)
})

test('a corrected review stays in history but cannot replace the final unresolved reason', async (t) => {
  const h = harness(t)
  const [chief, lead, , , tester, worker] = h.org().roles
  const p = h.project({ owner: 'auto', review: 'adaptive' })
  let reviews = 0
  h.start(async ({ phase, role }) => {
    if (phase === 'dispatch') {
      if (role.id === chief.id) return split(lead)
      return {
        assignments: [
          {
            role: worker.id,
            task: '文档',
            parallel: true,
            write: false,
            after: [],
            reviewer: tester.id,
            reviewReason: '核对说明',
            reviewGap: '',
          },
        ],
      }
    }
    if (phase === 'review' && ++reviews === 1)
      return {
        status: 'blocked',
        summary: '需要补齐说明',
        blockedBy: 'delivery',
        returnForCorrection: true,
      }
    if (phase === 'report') return { status: 'blocked', summary: '仍缺实际增岗依据' }
    return done
  })
  h.enqueue(p)
  await h.drain()
  const j = h.state().jobs[0]
  assert.equal(j.status, 'blocked')
  assert.deepEqual(
    j.steps.filter((s) => s.phase === 'review').map((s) => s.status),
    ['blocked', 'done'],
  )
  assert.match(j.message, /仍缺实际增岗依据/)
  assert.doesNotMatch(j.message, /需要补齐说明/)
})

test('intake retains a six-instance requirement and checks actual simultaneous branches', async (t) => {
  const h = harness(t)
  const [ceo, tech] = h.org().roles
  const project = h.project({ owner: 'auto' })
  const action = { type: 'roleMessage', actor: ceo.id, org: h.org().id, text: '新增岗位并同时派出六个实例' }
  const id = h.act(action)
  h.update((s) =>
    applyRoleReply(s, action, id, {
      route: 'confirm',
      questions: [],
      answer: '确认项目',
      delivery: 'team',
      assignee: tech.id,
      reason: '团队交付',
      requiresNewRole: true,
      newRoleConcurrency: 6,
    }),
  )
  const run = h.act({ type: 'confirmMessage', id, allow: true, project, values: [] }).next
  const { requiredNewRole } = h.state().jobs.find((j) => j.id === run)
  assert.equal(requiredNewRole, 6)
  const { newRoleIssue } = await import('../plugins/codex-council/lib/schedule-evidence.mjs')
  const job = {
    requiredNewRole,
    decisionId: 'accepted',
    addedRoles: ['new'],
    steps: Array.from({ length: 6 }, (_, i) => ({
      phase: 'work',
      actor: 'new',
      instanceId: 'i' + i,
      branch: '1.' + i,
      startedAt: i + 1,
      at: 10,
      status: 'done',
    })),
  }
  assert.equal(newRoleIssue(job), undefined)
  job.steps[5].startedAt = 10
  job.steps[5].at = 20
  assert.match(newRoleIssue(job), /至少 6 个实例/)
})

test('a required new role cannot be satisfied by dispatching the existing roster', async (t) => {
  const h = harness(t)
  const [ceo, tech] = h.org().roles
  const project = h.project({ owner: 'auto', write: true })
  const action = {
    type: 'roleMessage',
    actor: ceo.id,
    org: h.org().id,
    text: '在本次委托中真实增设岗位并完成一个小项目',
  }
  const id = h.act(action)
  h.update((s) =>
    applyRoleReply(s, action, id, {
      route: 'confirm',
      questions: [],
      answer: '确认项目',
      delivery: 'team',
      assignee: tech.id,
      reason: '拟由团队交付',
      requiresNewRole: true,
      newRoleConcurrency: 2,
    }),
  )
  const run = h.act({ type: 'confirmMessage', id, allow: true, project, values: [] }).next
  let openings = 0,
    writes = 0
  h.start(async (spec) => {
    if (spec.outputSchema.properties.beforeWork) {
      openings++
      return {
        assignee: tech.id,
        delivery: 'team',
        reason: '复用旧岗位',
        beforeWork: false,
        roleRequirement: 'withdrawn',
        newRoleConcurrency: 0,
        organizationGoal: '',
        blocked: '',
      }
    }
    if (spec.phase === 'work') writes++
    return done
  })
  await h.drain()
  const job = h.state().jobs.find((j) => j.id === run)
  assert.equal(job.requiredNewRole, 2)
  assert.equal(job.status, 'blocked', job.message)
  assert.match(job.message, /新增岗位/)
  assert.equal(openings, 1)
  assert.equal(writes, 0)
})

test('new-role evidence belongs to the approved role and successful work, not capacity or reviewers', async () => {
  const { newRoleIssue } = await import('../plugins/codex-council/lib/schedule-evidence.mjs')
  const work = {
    phase: 'work',
    actor: 'new',
    instanceId: 'w1',
    branch: '1',
    startedAt: 10,
    at: 30,
    status: 'done',
  }
  const second = { ...work, instanceId: 'w2', branch: '2', startedAt: 20, at: 40 }
  const job = { requiredNewRole: 2, decisionId: 'decision', addedRoles: ['new'], steps: [work, second] }
  assert.equal(newRoleIssue(job), undefined)
  assert.equal(newRoleIssue({ ...job, requiredNewRole: undefined, steps: [] }), undefined)
  assert.match(newRoleIssue({ ...job, decisionId: undefined }), /新增岗位/)
  for (const change of [
    { phase: 'review' },
    { actor: 'old' },
    { status: 'blocked' },
    { advisory: true },
    { instanceId: 'w1' },
    { branch: '1' },
    { startedAt: 30 },
    { startedAt: undefined },
  ])
    assert.match(newRoleIssue({ ...job, steps: [work, { ...second, ...change }] }), /新增岗位/)
  const three = { ...second, branch: '3', instanceId: 'w3', startedAt: 30, at: 50 }
  assert.match(newRoleIssue({ ...job, requiredNewRole: 3, steps: [work, second, three] }), /新增岗位/)
  assert.equal(
    newRoleIssue({ ...job, requiredNewRole: 3, steps: [work, second, { ...three, startedAt: 29 }] }),
    undefined,
  )
})

test('a successful report cannot count idle new roles or a single instance as parallel work', async (t) => {
  const h = harness(t)
  const project = h.project()
  const id = h.enqueue(project)
  h.update((s) => {
    const job = s.jobs.find((j) => j.id === id)
    job.requiredNewRole = 2
    job.decisionId = 'applied'
    job.addedRoles = [s.orgs[0].roles[4].id]
  })
  h.start(async () => done)
  await h.drain()
  const job = h.state().jobs.find((j) => j.id === id)
  assert.equal(job.status, 'blocked')
  const report = job.steps.findLast((x) => x.phase === 'report')
  assert.equal(report.status, 'blocked')
  assert.match(report.summary, /2 个实例/)
  assert.match(job.message, /2 个实例/)
})

test('the user can withdraw a staffing requirement at confirmation and keep a single executor', async (t) => {
  const h = harness(t)
  const ceo = h.org().roles[0],
    worker = h.org().roles[4]
  const project = h.project({ owner: 'auto' })
  const action = { type: 'roleMessage', actor: ceo.id, org: h.org().id, text: '新增一个岗位后完成核验' }
  const id = h.act(action)
  h.update((s) =>
    applyRoleReply(s, action, id, {
      route: 'confirm',
      questions: [],
      answer: '确认项目',
      delivery: 'direct',
      assignee: worker.id,
      reason: '核对人员',
      requiresNewRole: true,
    }),
  )
  const run = h.act({
    type: 'confirmMessage',
    id,
    allow: true,
    project,
    values: [],
    supplement: '取消新增岗位，改用原有成员',
  }).next
  h.start(async (spec) => {
    if (!spec.outputSchema.properties.beforeWork) return done
    assert.match(spec.prompt, /取消新增岗位/)
    return {
      assignee: worker.id,
      delivery: 'direct',
      reason: '按补充要求沿用现有成员',
      beforeWork: false,
      roleRequirement: 'withdrawn',
      organizationGoal: '',
      newRoleConcurrency: 0,
      blocked: '',
    }
  })
  await h.drain()
  const job = h.state().jobs.find((j) => j.id === run)
  assert.equal(job.requiredNewRole, undefined)
  assert.equal(job.status, 'done', job.message)
  assert.equal(job.steps.filter((x) => x.phase === 'work').length, 1)
})

test('explicit parallel chains replan a single lead before any writes and verify real overlap', async (t) => {
  const h = harness(t)
  const [chief, tech, , product, fe, , , designer] = h.org().roles
  const project = h.project({ owner: 'auto', review: 'none' })
  const action = { type: 'roleMessage', actor: chief.id, org: h.org().id, text: '请不同负责人并行派工' }
  const id = h.act(action)
  h.update((s) =>
    applyRoleReply(s, action, id, {
      route: 'confirm',
      questions: [],
      answer: '确认项目',
      assignee: chief.id,
      delivery: 'team',
      reason: '需要跨组并行',
      requiresParallelLeads: true,
    }),
  )
  const run = h.act({ type: 'confirmMessage', id, allow: true, project, values: [] }).next
  let plans = 0,
    workers = 0
  const ready = Promise.withResolvers()
  const discuss = (...args) =>
    confer(...args, () => ({
      close: async () => {},
      run: async () => ({ statement: '同意', conflict: false }),
    }))
  h.start(
    async (spec) => {
      if (spec.outputSchema.properties.beforeWork)
        return {
          assignee: chief.id,
          delivery: 'team',
          reason: '分开实施',
          parallelLeads: 'required',
          consult: [tech.id, product.id],
          topic: '确定范围',
        }
      if (spec.phase === 'dispatch') {
        if (spec.role.id === chief.id) {
          assert.equal(workers, 0)
          if (++plans === 1)
            return { ...split({ ...tech, task: 'obsolete-entry.js' }), reason: '只派一个团队' }
          assert.match(spec.prompt, /只覆盖一条实施指挥链/)
          return {
            ...split(
              { ...tech, task: '页面引用 index.html' },
              { ...product, task: '提供 sample-data.js 和约定的 #status-filter' },
            ),
            reason: '分别交付页面和设计规范',
          }
        }
        if (spec.role.id === tech.id) assert.match(spec.prompt, /sample-data\.js/)
        if (spec.role.id === product.id) assert.match(spec.prompt, /index\.html/)
        return split(spec.role.id === tech.id ? fe : designer)
      }
      if (spec.phase === 'work') {
        if (spec.role.id === fe.id) assert.match(spec.prompt, /#status-filter/)
        if (spec.role.id === designer.id) assert.match(spec.prompt, /index\.html/)
        assert.ok(!spec.prompt.includes('obsolete-entry.js'))
        if (++workers === 2) ready.resolve()
        await Promise.race([ready.promise, sleep(150)])
        await sleep(8)
      }
      return done
    },
    undefined,
    undefined,
    discuss,
  )
  await h.drain()
  const j = h.state().jobs.find((x) => x.id === run)
  assert.equal(j.status, 'done', j.message)
  assert.equal(j.requiredParallelLeads, true)
  assert.equal(plans, 2)
  assert.equal(workers, 2)
  assert.equal(j.steps.filter((x) => x.rejectedPlan).length, 1)
})

test('parallel commands need overlapping successful work from different leads and survive a restart', async () => {
  const { collaborationIssue } = await import('../plugins/codex-council/lib/schedule-evidence.mjs')
  const first = {
    assignedBy: 'lead-a',
    actor: 'a',
    phase: 'work',
    branch: '1.1',
    startedAt: 100,
    at: 120,
    status: 'done',
  }
  const next = { ...first, assignedBy: 'lead-b', actor: 'b', branch: '2.1', startedAt: 110, at: 130 }
  const job = { requiredParallelLeads: true, restart: { steps: [first] }, steps: [next] }
  assert.equal(collaborationIssue(job), undefined)
  for (const changes of [
    { assignedBy: 'lead-a' },
    { assignedBy: undefined },
    { phase: 'review' },
    { phase: 'accept' },
    { advisory: true },
    { startedAt: 120 },
    { status: 'blocked' },
  ])
    assert.match(collaborationIssue({ ...job, steps: [{ ...next, ...changes }] }), /不同派工人/)
  assert.equal(collaborationIssue({ steps: [first] }), undefined)
})

test('an independent reviewer can compare the explicitly requested test before edits without Git', async (t) => {
  const { writeFileSync } = await import('node:fs')
  const h = harness(t)
  const directory = join(h.dir, 'sample')
  mkdirSync(join(directory, 'tests'), { recursive: true })
  const file = join(directory, 'tests/test_one.py')
  writeFileSync(file, 'originalBeforeChanges')
  writeFileSync(join(directory, 'tests/test_unrelated.py'), 'unrelatedContents')
  const project = h.project({ directory, write: true, goal: '修复 tests/test_one.py，保留测试覆盖' })
  h.enqueue(project)
  let review = ''
  h.start(async (spec) => {
    if (spec.phase === 'work') writeFileSync(file, 'replacementText')
    if (spec.phase === 'review') review = spec.prompt
    return done
  })
  await h.drain()
  assert.equal(h.state().jobs[0].status, 'done', h.state().jobs[0].message)
  assert.ok(review.includes('originalBeforeChanges'))
  assert.ok(review.includes('"changed":["tests/test_one.py"]'))
  assert.ok(!review.includes('unrelatedContents'))
  assert.ok(!JSON.stringify(h.state().jobs).includes('originalBeforeChanges'))
})

test('review baseline excludes traversal, absolute paths, links and oversized text', async (t) => {
  const { writeFileSync, symlinkSync, linkSync } = await import('node:fs')
  const { testNames, acceptanceSource } = await import('../plugins/codex-council/lib/acceptance-source.mjs')
  const h = harness(t)
  const root = join(h.dir, 'files')
  mkdirSync(root)
  writeFileSync(join(h.dir, 'test_secret.py'), 'private')
  symlinkSync(h.dir, join(root, 'tests'), 'junction')
  linkSync(join(h.dir, 'test_secret.py'), join(root, 'test_link.py'))
  writeFileSync(join(root, 'test_big.py'), 'a'.repeat(262145))
  assert.deepEqual(
    testNames('../tests/test_one.py /test_other.py X:/tests/test_path.py .tmp/test_dir.py'),
    [],
  )
  const goal = 'tests/test_secret.py, test_link.py, test_big.py'
  assert.deepEqual(acceptanceSource(root, goal).baseline, {})
})

test('handoff context stays in public assignments on the current path', async () => {
  const { handoffContext } = await import('../plugins/codex-council/lib/schedule-evidence.mjs')
  const dispatch = (branch, task) => ({
    phase: 'dispatch',
    status: 'done',
    branch,
    summary: 'private summary',
    assignments: [{ task: 'own' }, { task, metadata: 'private metadata' }],
  })
  const job = {
    assignment: { team: true },
    steps: [
      dispatch('1', 'root-file'),
      dispatch('1.1', 'local-file'),
      dispatch('1.2', 'other subtree'),
      { ...dispatch('1', 'old plan'), rejectedPlan: 'invalid' },
    ],
  }
  const context = handoffContext(job, '1.1.1')
  assert.match(context, /root-file/)
  assert.match(context, /local-file/)
  assert.doesNotMatch(context, /other subtree|old plan|private|own/)
  assert.equal(handoffContext(job, '1'), '')
  assert.equal(handoffContext({ ...job, assignment: undefined }, '1.1.1'), '')
  job.steps.push({ ...dispatch('1', 'blocked'), status: 'blocked' })
  assert.equal(handoffContext(job, '1.1'), '')
})

test('new parallel assignments in a resumed team work from the same existing project without sharing writes', async (t) => {
  const h = harness(t)
  const [ceo, tech, , , fe, be] = h.org().roles
  const directory = join(h.dir, 'repair')
  mkdirSync(directory)
  for (const id of [fe.id, be.id]) writeFileSync(join(directory, id), 'before')
  const project = h.project({ directory, owner: tech.id, write: true, review: 'none' })
  const id = h.enqueue(project)
  h.update((s) => {
    const job = s.jobs.find((j) => j.id === id)
    job.status = 'blocked'
    job.ended = Date.now()
    job.assignment = { team: true, from: ceo.id, to: tech.id, reason: '修正两个交付物' }
  })
  const next = h.act({ type: 'resumeWork', id, goal: '分别修正测试和界面' })
  const ready = Promise.withResolvers()
  const active = new Set()
  let peak = 0
  h.start(async (spec) => {
    if (spec.phase === 'dispatch')
      return { assignments: [fe, be].map((r) => ({ role: r.id, task: r.id, write: true, parallel: true })) }
    if (spec.phase === 'work') {
      assert.ok(spec.instanceId)
      active.add(spec.cwd)
      peak = Math.max(active.size, peak)
      if (active.size === 2) ready.resolve()
      await Promise.race([ready.promise, sleep(120)])
      assert.notEqual(spec.cwd, directory)
      assert.equal(readFileSync(join(spec.cwd, spec.role.id), 'utf8'), 'before')
      writeFileSync(join(spec.cwd, spec.role.id), 'after')
      active.delete(spec.cwd)
    }
    return done
  })
  await h.drain()
  const job = h.state().jobs.find((j) => j.id === next)
  assert.equal(job.status, 'done', job.message)
  assert.equal(peak, 2)
  for (const role of [fe, be]) assert.equal(readFileSync(join(directory, role.id), 'utf8'), 'after')
})

test('parallel late defects keep integration waiting until both corrected versions pass', async (t) => {
  const h = harness(t),
    [ceo, lead, , , left, right] = h.org().roles
  const directory = join(h.dir, 'parallel-rework')
  mkdirSync(directory)
  const p = h.project({ owner: 'auto', review: 'parent', directory, write: true })
  const batches = { left: [6, 3, 2, 0], right: [9, 5, 3, 0] }
  const rounds = { left: 0, right: 0 }
  let joins = 0
  h.start(async ({ phase, role, prompt, outputSchema, cwd }) => {
    if (phase === 'dispatch')
      return role.id === ceo.id
        ? split({ ...lead, write: true })
        : {
            assignments: [
              { role: left.id, task: 'left', parallel: true, write: true, after: [] },
              { role: right.id, task: 'right', parallel: true, write: true, after: [] },
              { role: left.id, task: 'join', parallel: true, write: false, needs: [1, 2], after: [] },
            ],
          }
    if (!['review', 'work'].includes(phase)) return done
    const task = prompt.match(/"具体工作":"(left|right|join)"/)?.[1]
    if (task === 'join') {
      if (phase === 'work') {
        joins++
        assert.deepEqual(rounds, { left: 4, right: 4 })
        for (const key of Object.keys(rounds)) assert.equal(readFileSync(join(cwd, key), 'utf8'), '4')
      }
      return done
    }
    if (phase === 'work') {
      writeFileSync(join(cwd, task), String(rounds[task] + 1))
      return done
    }
    assert.equal(role.id, lead.id)
    const round = rounds[task]++
    const count = batches[task][round]
    const ids = outputSchema.properties.rechecks?.required || []
    assert.equal(
      ids.length,
      batches[task].slice(0, round).reduce((a, b) => a + b, 0),
    )
    const rechecks = Object.fromEntries(
      ids.map((id) => [id, { verdict: 'fixed', proof: task + ' reverified ' + id }]),
    )
    return count
      ? {
          status: 'blocked',
          blockedBy: 'delivery',
          returnForCorrection: true,
          summary: 'new findings',
          findings: Array.from({ length: count }, (_, i) => task + ' case ' + round + '-' + i),
          rechecks,
        }
      : { ...done, rechecks }
  })
  const id = h.enqueue(p)
  await h.drain()
  const j = h.state().jobs.find((x) => x.id === id)
  assert.equal(j.status, 'done', j.message)
  assert.equal(joins, 1)
  assert.equal(j.steps.filter((t) => t.recovery).length, 0)
})
test('an internal dependency can recover after its peer passes and wake only skipped descendants', async (t) => {
  const h = harness(t),
    [ceo, lead, , , consumer, producer] = h.org().roles
  const directory = join(h.dir, 'project')
  mkdirSync(directory)
  const p = h.project({ owner: 'auto', review: 'parent', directory, write: true })
  const counts = { producer: 0, consumer: 0, join: 0, review: 0, mentor: 0, takeover: 0 }
  let ready = false
  h.start(async (spec) => {
    const { phase, role, prompt } = spec
    if (phase === 'dispatch')
      return role.id === ceo.id
        ? split(lead)
        : {
            assignments: [
              { role: producer.id, task: 'upstream', parallel: true, write: true, needs: [], after: [] },
              {
                role: consumer.id,
                task: 'consumer',
                parallel: true,
                write: true,
                needs: [],
                after: [],
                takeover: 'check delivery',
              },
              { role: producer.id, task: 'join', parallel: true, write: false, needs: [1, 2], after: [] },
            ],
          }
    if (phase === 'work' && role.id === producer.id) {
      if (prompt.includes('"具体工作":"join"')) counts.join++
      else {
        counts.producer++
        await sleep(12)
        writeFileSync(join(spec.cwd, 'api'), 'ready')
      }
    }
    if (phase === 'work' && role.id === consumer.id) {
      if (++counts.consumer === 1)
        return { status: 'blocked', blockedBy: 'dependency', summary: '接口未合入' }
      ready = readFileSync(join(spec.cwd, 'api'), 'utf8') === 'ready' && prompt.includes('改读已验接口')
    }
    if (phase === 'mentor' && spec.outputSchema.properties.retry) {
      counts.mentor++
      return { status: 'blocked', retry: true, upstream: '1.1.1', scratch: false, summary: '改读已验接口' }
    }
    if (phase === 'review') counts.review++
    if (phase === 'accept' && spec.outputSchema.properties.confirmed) {
      counts.takeover++
      return { ...done, confirmed: counts.join === 1, verification: 'checked api' }
    }
    return done
  })
  const id = h.enqueue(p)
  await h.drain()
  const job = () => h.state().jobs.find((j) => j.id === id)
  assert.equal(
    job().status,
    'done',
    JSON.stringify(job().steps.map((x) => [x.phase, x.branch, x.status, x.summary?.slice(0, 75)])),
  )
  assert.deepEqual(counts, { producer: 1, consumer: 2, join: 1, review: 3, mentor: 1, takeover: 1 })
  assert.equal(ready, true)
  const { custodyIssue } = await import('../plugins/codex-council/lib/takeover.mjs')
  h.reset()
  assert.equal(custodyIssue(h.state(), job()), undefined)
  writeFileSync(join(directory, 'api'), 'changed')
  assert.match(custodyIssue(h.state(), job()), /接管/)
  for (const link of [{ origin: id }, { reviewOf: [id] }]) {
    const s = structuredClone(h.state()),
      o = s.orgs[0]
    s.jobs.find((x) => x.id === id).addedRoles = [producer.id]
    s.jobs.push({ org: o.id, id: 'proposal', kind: 'audit', ...link })
    assert.throws(
      () =>
        applyPlan(s, o, { job: 'proposal', revision: o.rev, plan: { departures: [{ id: producer.id }] } }),
      /接管/,
    )
  }
})

for (const fix of [
  'first remedy',
  'repeated remedy',
  'new remedy',
  'decline',
  'no decision',
  'legacy verdict',
])
  test(
    'reviewer escalation requires a distinct supervisor remedy and another independent review: ' + fix,
    async (t) => {
      const h = harness(t),
        [ceo, lead, , , tester, worker] = h.org().roles
      const p = h.project({ owner: 'auto', review: 'adaptive' })
      let reviews = 0,
        remedies = 0,
        packet
      h.start(async ({ phase, role, outputSchema, prompt }) => {
        if (phase === 'dispatch')
          return role.id === ceo.id
            ? split(lead)
            : {
                assignments: [
                  {
                    role: worker.id,
                    task: '核对边界',
                    parallel: true,
                    write: false,
                    after: [],
                    reviewer: tester.id,
                    reviewReason: '核对接口',
                    reviewGap: '',
                  },
                ],
              }
        if (phase === 'review') {
          reviews++
          const rechecks = Object.fromEntries(
            Object.keys(outputSchema.properties.rechecks?.properties || {}).map((key) => [
              key,
              { verdict: 'fixed', proof: '数字与同值边界均已重验' },
            ]),
          )
          if (reviews <= 3 || (reviews === 4 && ['new remedy', 'repeated remedy'].includes(fix)))
            return {
              status: 'blocked',
              blockedBy: 'delivery',
              returnForCorrection: reviews < 3,
              rechecks,
              summary: '精度问题，需修正',
              findings: ['比较失败样例-' + reviews],
            }
          return {
            ...done,
            rechecks,
            checks: { mode: 'full', method: '精确比较', verified: '两组反例通过', gaps: '' },
          }
        }
        if (phase === 'mentor' && outputSchema.properties.retry) {
          assert.equal(outputSchema.properties.status, undefined)
          packet = prompt
          remedies++
          return {
            // A supervisor may correctly see the delivery as blocked while approving a fix.
            ...(fix === 'legacy verdict' ? { status: 'blocked' } : {}),
            ...(fix === 'no decision' ? {} : { retry: fix !== 'decline' }),
            summary:
              remedies > 1 && fix === 'new remedy'
                ? '按输入精度分类，重放跨精度样本'
                : '按原文作精确比较并验证等值样本',
            upstream: '',
            scratch: false,
          }
        }
        return done
      })
      const id = h.enqueue(p)
      await h.drain()
      const j = h.state().jobs.find((x) => x.id === id)
      if (fix === 'decline' || fix === 'no decision') {
        assert.equal(reviews, 3)
        assert.equal(j.status, 'blocked')
        assert.equal(j.steps.findLast((x) => x.recovery).retry, false)
        return
      }
      assert.equal(
        reviews,
        fix === 'new remedy' ? 5 : 4,
        JSON.stringify(j.steps.map((x) => [x.phase, x.status, x.attempt, x.blockedBy])),
      )
      assert.equal(remedies, ['first remedy', 'legacy verdict'].includes(fix) ? 1 : 2)
      for (const i of [1, 2, 3])
        assert.ok(packet.includes('比较失败样例-' + i), 'missing earlier finding ' + i)
      assert.equal(j.status, fix === 'repeated remedy' ? 'blocked' : 'done', j.message)
      assert.deepEqual(
        j.steps.filter((x) => x.phase === 'review').map((x) => x.actor),
        Array(reviews).fill(tester.id),
      )
      assert.equal(j.steps.filter((x) => x.recovery && x.retry).length, fix === 'new remedy' ? 2 : 1)
      if (fix === 'repeated remedy')
        assert.match(j.steps.findLast((x) => x.recovery).summary, /没有新的整改方案/)
    },
  )

for (const mode of ['copy', 'tamper', 'readonly', 'declined'])
  test(
    'only a disposable build under the original grant may recover an environment gap ' + mode,
    async (t) => {
      const h = harness(t),
        [ceo, lead, , , worker] = h.org().roles
      const directory = join(h.dir, 'project')
      mkdirSync(directory)
      writeFileSync(join(directory, 'input'), 'original')
      const p = h.project({ owner: 'auto', review: 'parent', directory, write: mode !== 'readonly' })
      let rounds = 0,
        copy,
        asked = 0
      h.start(async (spec) => {
        const { phase, role, outputSchema } = spec
        if (phase === 'dispatch')
          return role.id === ceo.id
            ? { assignments: [{ role: lead.id, write: mode !== 'readonly', task: '验证构建', after: [] }] }
            : {
                assignments: [
                  { role: worker.id, task: '只读检查', write: false, parallel: true, after: [] },
                ],
              }
        if (phase === 'work') {
          if (++rounds === 1)
            return { status: 'blocked', blockedBy: 'environment', summary: '需生成构建文件' }
          copy = spec.cwd
          assert.notEqual(copy, directory)
          assert.equal(spec.write, true)
          assert.equal(spec.ask, false)
          assert.equal(spec.networkAccess, false)
          assert.equal(readFileSync(join(copy, 'input'), 'utf8'), 'original')
          writeFileSync(join(copy, mode === 'tamper' ? 'input' : 'output'), 'build')
        }
        if (phase === 'mentor' && outputSchema.properties.retry) {
          asked++
          return { ...done, retry: mode !== 'declined', summary: '副本构建', scratch: true, upstream: '' }
        }
        return done
      })
      const id = h.enqueue(p)
      await h.drain()
      const j = h.state().jobs.find((x) => x.id === id)
      assert.equal(j.status, mode === 'copy' ? 'done' : 'blocked', j.message)
      assert.equal(rounds, mode === 'readonly' || mode === 'declined' ? 1 : 2)
      assert.equal(asked, mode === 'readonly' ? 0 : 1)
      assert.deepEqual(readdirSync(directory), ['input'])
      assert.equal(readFileSync(join(directory, 'input'), 'utf8'), 'original')
      if (copy) assert.throws(() => readdirSync(copy), /ENOENT/)
    },
  )

test('reopening a temporary position can inherit a verified method only as a scoped trial, rechecking feedback at adoption', async (t) => {
  const h = harness(t),
    project = h.project({ owner: 'auto' })
  const [chief, lead, , , worker, author] = h.org().roles
  const seed = h.enqueue(project)
  const s = h.state(),
    o = s.orgs[0],
    j = s.jobs.find((x) => x.id === seed)
  const root = o.roles[0]
  root.canManageOrg = true
  const proof = { job: seed, step: 1 }
  const procedure = {
    id: 'proc',
    phase: 'work',
    project,
    version: 3,
    proof,
    when: '多种输出',
    how: '逐一读取',
    verify: '对照基准',
  }
  j.status = 'done'
  j.ended = Date.now()
  j.steps = [{ actor: author.id, phase: 'work', attempt: 1, status: 'done', branch: '1.1' }]
  o.books ??= {}
  o.books[author.id] = {
    duty: author.duty,
    methods: [{ ...procedure, privateText: 'private', permissions: ['grant'] }],
    history: [],
  }
  const retired = prepare(
    s,
    o,
    {
      roster: o.roles.filter((r) => r.parent && r.id !== author.id),
      handoffs: [{ id: author.id, to: worker.id, note: '接收职责' }],
      relations: [],
    },
    models,
    chief.id,
  )
  applyPlan(s, o, { id: 'retire', revision: o.rev, plan: retired })
  assert.equal(o.retired.at(-1).procedures[0].id, 'proc')
  assert.equal(o.retired.at(-1).procedures[0].privateText, undefined)
  const work = { ...j, id: 'next', status: 'blocked', steps: [] }
  const audit = {
    id: 'audit',
    org: o.id,
    kind: 'audit',
    administrator: chief.id,
    owner: chief.id,
    prepares: work.id,
    status: 'done',
  }
  s.jobs.unshift(audit, work)
  const added = {
    id: 'new-worker',
    title: '样例校验',
    parent: lead.id,
    duty: '校验',
    voter: false,
    model: 'model-a',
    effort: 'high',
  }
  const plan = prepare(
    s,
    o,
    {
      roster: [...o.roles.filter((r) => r.parent), added],
      inherit: [{ role: added.id, method: 'proc', reason: '复用验证' }],
      handoffs: [],
      relations: [],
    },
    models,
    chief.id,
    audit,
  )
  const event = { id: 'proposal', job: audit.id, revision: o.rev, plan }
  j.routingFeedback = { kind: 'miss' }
  assert.throws(() => applyPlan(s, o, event), /归档/)
  assert.ok(!o.roles.some((r) => r.title === added.title))
  delete j.routingFeedback
  applyPlan(s, o, event)
  const id = o.roles.find((r) => r.title === added.title).id
  assert.notEqual(id, author.id)
  const inherited = o.books[id].methods[0]
  assert.equal(inherited.candidate, true)
  assert.equal(inherited.inherited.method, 'proc')
  assert.equal(inherited.project, project)
  assert.equal(inherited.verified, 0)
  assert.equal(inherited.permissions, undefined)
  assert.equal(inherited.proof, undefined)
})

test('only the user sets or clears a per-project role ceiling, existing choices survive organization reviews', async (t) => {
  const h = harness(t)
  const worker = () => h.org().roles[4]
  const update = (instanceLimit) => h.act({ ...worker(), type: 'role', instanceLimit })
  const project = h.project()
  assert.equal(worker().instanceLimit, undefined)
  for (const n of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => update(n), /上限/)
  update(7)
  const id = h.enqueue(project)
  h.update((s) => {
    s.jobs.find((x) => x.id === id).addedRoles = [worker().id]
  })
  let asked = false
  h.start(async ({ phase, outputSchema, prompt }) => {
    if (phase === 'report') return { ...done, organizationGoal: '按交接情况核对本次临时岗位' }
    if (phase !== 'propose') return done
    asked = true
    assert.match(prompt, /不.*撤岗/)
    assert.ok(!outputSchema.properties.roster.items.properties.instanceLimit)
    const roster = h
      .org()
      .roles.slice(1)
      .map((x) => ({ ...x, instanceLimit: 1 }))
    return { keep: false, roster, relations: [], handoffs: [], reason: '核对岗位交接' }
  })
  await h.drain()
  assert.ok(asked)
  h.reset()
  assert.equal(worker().instanceLimit, 7)
  update(0)
  assert.equal(worker().instanceLimit, undefined)
})

for (const limit of [2, 1]) {
  test(
    'an unrelated project review cannot strand the only ready manager after upstream acceptance, quota ' +
      limit,
    async (t) => {
      const h = harness(t)
      const [ceo, tech, , product, fe, be, , , writer] = h.org().roles
      h.update((s) => {
        s.orgs[0].roles[1].instanceLimit = limit
      })
      const make = (name) => {
        const directory = join(h.dir, name)
        mkdirSync(directory)
        return h.project({ directory, owner: 'auto', review: 'parent', name, goal: name })
      }
      const one = make('independent-a'),
        two = make('independent-b')
      const hold = Promise.withResolvers()
      let reviewing = false,
        entered = false,
        b
      const a = h.enqueue(one)
      const get = (id) => h.state().jobs.find((j) => j.id === id)
      const q = h.start(async ({ jobId, role, phase, prompt }) => {
        if (phase === 'dispatch') {
          if (role.id === ceo.id) {
            if (jobId === a) return split(tech)
            const result = split(product, tech)
            result.assignments[1].after = [product.id]
            return result
          }
          if (role.id === product.id) return split(writer)
          if (role.id === tech.id && jobId === b) {
            assert.doesNotMatch(prompt, /independent-a/)
            entered = true
          }
          return split(jobId === a ? fe : be)
        }
        if (jobId === a && phase === 'review' && role.id === tech.id) {
          reviewing = true
          await hold.promise
        }
        return done
      })
      try {
        q.tick()
        for (let i = 0; i < 160 && !reviewing; i++) await sleep(5)
        assert.ok(reviewing, get(a).message)
        b = h.enqueue(two)
        q.tick()
        const waiting = () => get(b).live?.find((x) => x.waitReason === 'actor' && x.actor === tech.id)
        for (let i = 0; i < 160 && !entered && !waiting(); i++) await sleep(5)
        assert.ok(
          get(b).steps.some((x) => x.phase === 'accept' && x.actor === product.id && x.status === 'done'),
          get(b).message,
        )
        assert.equal(entered, true)
      } finally {
        hold.resolve()
        await h.drain()
      }
      assert.equal(get(a).status, 'done')
      assert.equal(get(b).status, 'done')
    },
  )
}

test('independent project sessions do not share the former two-job or four-stage ceiling', async (t) => {
  const h = harness(t),
    started = [],
    hold = Promise.withResolvers()
  h.update((s) => {
    s.orgs[0].roles[4].instanceLimit = 1
  })
  const q = h.start(async ({ phase, cwd }) => {
    if (phase === 'propose') return { keep: true, reason: '保留', roster: [], handoffs: [] }
    if (phase === 'vote') return { approve: true, reason: '授权不变' }
    if (phase === 'work') {
      started.push(cwd)
      await hold.promise
    }
    return done
  })
  const dirs = Array.from({ length: 6 }, (_, i) => join(h.dir, 'root-' + i))
  for (const directory of dirs) {
    mkdirSync(directory)
    h.enqueue(h.project({ directory }))
  }
  const nested = join(dirs[0], 'nested')
  mkdirSync(nested)
  const blocked = h.enqueue(h.project({ directory: nested }))
  q.tick()
  try {
    for (let i = 0; i < 100 && started.length < 6; i++) await sleep(5)
    assert.deepEqual(started.sort(), dirs)
    assert.equal(
      queueReason(
        h.state(),
        h.state().jobs.find((x) => x.id === blocked),
      ),
      '等待同一工作目录释放',
    )
  } finally {
    hold.resolve()
    await h.drain()
  }
  assert.equal(started.at(-1), nested)
  assert.ok(h.state().jobs.every((x) => x.status === 'done'))
})

test('legacy organization limits are historical only, pending plans cannot reinstate them, explicit choices persist', (t) => {
  const h = harness(t)
  h.update((s) => {
    const o = s.orgs[0]
    for (const [index, r] of o.roles.entries()) r.instanceLimit = 1 + (index % 4)
    s.events.push({
      id: 'legacy-settings',
      org: o.id,
      revision: o.rev,
      proposal: 'pending',
      plan: { roles: structuredClone(o.roles), links: o.links, departures: [], methods: [], projects: [] },
    })
  })
  h.reset()
  assert.ok(h.org().roles.every((x) => x.instanceLimit === undefined))
  h.update((s) =>
    applyPlan(
      s,
      s.orgs[0],
      s.events.find((e) => e.id === 'legacy-settings'),
    ),
  )
  assert.ok(h.org().roles.every((x) => x.instanceLimit === undefined))
  assert.equal(h.state().events.find((e) => e.id === 'legacy-settings').plan.roles[1].instanceLimit, 2)
  const role = () => h.org().roles[4]
  h.act({ type: 'role', ...role(), instanceLimit: 2 })
  h.reset()
  assert.equal(role().instanceLimit, 2)
  h.act({ type: 'role', ...role(), instanceLimit: 0 })
  h.reset()
  assert.equal(role().instanceLimit, undefined)
})

for (const cycle of [false, true])
  test(
    'final recipients receive reviewed versions and resume only on missing proof, cycle=' + cycle,
    async (t) => {
      const h = harness(t),
        [ceo, lead, , , first, second] = h.org().roles
      const directory = join(h.dir, 'handover')
      mkdirSync(directory)
      const p = h.project({ owner: 'auto', review: 'parent', directory, write: true })
      const calls = []
      h.start(async (spec) => {
        const { phase, role, prompt } = spec
        if (phase === 'dispatch')
          return role.id === ceo.id
            ? split({ ...lead, write: true })
            : {
                assignments: [first, second].map((r) => ({
                  role: r.id,
                  task: r.id,
                  parallel: true,
                  write: true,
                  needs: [],
                  after: [],
                  takeover: 'confirm ' + r.id,
                })),
              }
        if (phase === 'work') writeFileSync(join(spec.cwd, role.id), 'abc')
        if (phase === 'accept' && spec.outputSchema.properties.confirmed) {
          calls.push([
            role.id,
            prompt.includes('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'),
          ])
          if (cycle || (role.id === first.id && !prompt.includes('second-verified')))
            return {
              status: 'blocked',
              summary: 'need peer proof',
              confirmed: false,
              verification: '',
              waitingFor: [role.id === first.id ? second.id : first.id],
            }
          return {
            ...done,
            confirmed: true,
            verification: role.id === first.id ? 'first-verified' : 'second-verified',
            waitingFor: [],
          }
        }
        return done
      })
      const id = h.enqueue(p)
      await h.drain()
      const j = h.state().jobs.find((j) => j.id === id)
      assert.deepEqual(
        calls,
        (cycle ? [first, second] : [first, second, first]).map((r) => [r.id, true]),
        j.message,
      )
      assert.equal(j.status, cycle ? 'blocked' : 'done', j.message)
    },
  )
test('reviewer availability only reflects the current project in the same organization', async () => {
  const { reviewOptions } = await import('../plugins/codex-council/lib/review-routing.mjs')
  const worker = { id: 'worker', parent: 'manager' }
  const j = { id: 'j', project: 'p', org: 'o', snapshot: [worker, { id: 'manager' }] }
  const busy = (project, org) =>
    reviewOptions(j, worker, [{ project, org, status: 'running', live: [{ actor: 'manager' }] }])[0].忙碌
  assert.equal(busy('q', 'o'), false)
  assert.equal(busy('p', 'other'), false)
  assert.equal(busy('p', 'o'), true)
})

test('review sees a zero-file publication separately from a missing comparison and only its own hashes', async (t) => {
  const h = harness(t),
    [ceo, lead, , , a, b] = h.org().roles
  const directory = join(h.dir, 'versions')
  mkdirSync(directory)
  writeFileSync(join(directory, 'first.txt'), 'abc')
  writeFileSync(join(directory, 'unchanged.txt'), 'private')
  const p = h.project({ owner: 'auto', directory, write: true, review: 'parent' })
  const inputs = []
  h.start(async (spec) => {
    const { role, phase, prompt } = spec
    if (phase === 'dispatch')
      return role.id === ceo.id
        ? split({ ...lead, write: true })
        : {
            assignments: [a, b].map((r) => ({
              role: r.id,
              task: r.id,
              parallel: true,
              write: true,
              after: [],
              needs: [],
            })),
          }
    if (phase === 'work' && role.id === a.id) writeFileSync(join(spec.cwd, 'first.txt'), 'def')
    if (phase === 'review') inputs.push(prompt)
    return done
  })
  const id = h.enqueue(p)
  await h.drain()
  const j = h.state().jobs.find((x) => x.id === id)
  assert.equal(j.status, 'done', j.message)
  assert.equal(inputs.length, 2)
  assert.equal(inputs.filter((x) => x.includes('"本次合入文件数":0')).length, 1)
  assert.equal(
    inputs.filter(
      (x) =>
        x.includes('"本次合入文件数":1') &&
        x.includes('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad') &&
        x.includes('cb8379ac2098aa165029e3938a51da0bcecfc008fd6795f401178647f96c5b34'),
    ).length,
    1,
  )
  assert.equal(
    inputs.some((x) => x.includes('unchanged.txt')),
    false,
  )
})

for (const mode of [
  'correct',
  'missing-proof',
  'outside',
  'dependent',
  'stale',
  'unknown',
  'another',
  'duplicate',
]) {
  test('lead acceptance can return one reviewed leaf in its original scope: ' + mode, async (t) => {
    const h = harness(t),
      [ceo, lead, , , a, b] = h.org().roles
    const directory = join(h.dir, 'late')
    mkdirSync(directory)
    const p = h.project({ owner: 'auto', directory, write: true, review: 'parent' })
    let accept = 0,
      writes = 0,
      reviews = 0,
      peer = 0
    h.start(async (spec) => {
      const { phase, role, prompt, outputSchema } = spec
      if (phase === 'dispatch')
        return role.id === ceo.id
          ? split({ ...lead, write: true })
          : {
              assignments: [a, b].map((r) => ({
                role: r.id,
                task: r.id,
                parallel: true,
                write: true,
                after: [],
                needs: mode === 'dependent' && r === b ? [1] : [],
              })),
            }
      if (phase === 'work' && role.id === a.id) {
        ++writes
        writeFileSync(join(spec.cwd, 'data'), writes === 1 ? 'old' : writes === 2 ? 'new' : 'newest')
        if (writes === 3 && mode === 'another')
          assert.deepEqual(outputSchema.properties.prevention.required, ['A1', 'A2'])
        if (writes === 2) {
          if (mode === 'outside') writeFileSync(join(spec.cwd, 'other'), 'bad')
          return { ...done, prevention: { A1: { kind: 'defect', proof: 'verified new' } } }
        }
      }
      if (phase === 'work' && role.id === b.id) {
        peer++
        writeFileSync(join(spec.cwd, 'other'), 'keep')
      }
      if (phase === 'review' && prompt.includes(a.id) && prompt.includes('late regression')) {
        reviews++
        if (mode !== 'missing-proof')
          return {
            ...done,
            rechecks: Object.fromEntries(
              outputSchema.properties.rechecks.required.map((id) => [
                id,
                { verdict: 'fixed', proof: 'verified new' },
              ]),
            ),
          }
      }
      if (
        phase === 'accept' &&
        role.id === lead.id &&
        (++accept === 1 || (accept === 2 && ['another', 'duplicate'].includes(mode)))
      ) {
        if (mode === 'stale') writeFileSync(join(directory, 'data'), 'external')
        return {
          status: 'blocked',
          summary: 'new defect',
          correctBranch: mode === 'unknown' ? '1.9' : '1.1.1',
          counterexample:
            accept === 2 && mode === 'another'
              ? 'late regression expected newest got new'
              : 'late regression expected new got old',
        }
      }
      return done
    })
    const id = h.enqueue(p)
    await h.drain()
    const j = h.state().jobs.find((x) => x.id === id)
    assert.equal(j.status, ['correct', 'another'].includes(mode) ? 'done' : 'blocked', j.message)
    assert.equal(peer, 1)
    assert.equal(writes, ['dependent', 'unknown', 'stale'].includes(mode) ? 1 : mode === 'another' ? 3 : 2)
    assert.equal(
      reviews,
      ['correct', 'missing-proof', 'duplicate'].includes(mode) ? 1 : mode === 'another' ? 2 : 0,
    )
    assert.equal(readFileSync(join(directory, 'other'), 'utf8'), 'keep')
    assert.equal(
      readFileSync(join(directory, 'data'), 'utf8'),
      mode === 'stale'
        ? 'external'
        : ['correct', 'missing-proof', 'duplicate'].includes(mode)
          ? 'new'
          : mode === 'another'
            ? 'newest'
            : 'old',
    )
    if (mode === 'correct') assert.equal(accept, 2)
    if (mode === 'another') assert.equal(accept, 3)
    if (mode === 'missing-proof') {
      // An interrupted correction must not let the same unverified delivery through.
      h.act({ type: 'resumeWork', id })
      await h.drain()
      const resumed = h.state().jobs[0]
      assert.equal(resumed.status, 'blocked', resumed.message)
      assert.equal(peer, 1)
      assert.equal(reviews, 2)
      assert.ok(resumed.steps.some((x) => x.phase === 'review' && x.rechecks?.A1?.verdict === 'unknown'))
    }
  })
}

test('revise and continue carry the original reviewer findings even without a reusable delivery', async (t) => {
  const h = harness(t)
  const [lead, reviewer, , , worker] = h.org().roles
  const { restartPlan } = await import('../plugins/codex-council/lib/resumption.mjs')
  const { planCheckpoints } = await import('../plugins/codex-council/lib/checkpoints.mjs')
  const { prepareRework, recordRework } = await import('../plugins/codex-council/lib/rework.mjs')
  const w = { ...done, phase: 'work', actor: worker.id, branch: '1.1', attempt: 1, at: 1 }
  const r = {
    ...w,
    phase: 'review',
    subject: worker.id,
    actor: reviewer.id,
    at: 2,
    status: 'blocked',
    findings: ['decimal comparison'],
    returnForCorrection: true,
  }
  const old = {
    id: 'original',
    owner: lead.id,
    stoppedAt: [{ actor: reviewer.id, phase: 'review' }],
    steps: [w, r],
  }
  for (const key of ['revise', 'continue']) {
    const resume = (prev, mode) => {
      const restart = restartPlan(prev, h.org(), mode)
      planCheckpoints({ restart, directory: h.dir }, prev)
      return { ...old, restart, steps: [] }
    }
    const first = resume(old, key)
    const next = resume(first, 'continue')
    for (const j of [first, next]) {
      const spec = {
        phase: 'review',
        role: reviewer,
        prompt: '',
        outputSchema: { properties: {}, required: [] },
      }
      const plan = prepareRework(j, spec, { ...w, subject: worker.id }, (x) => x)
      assert.match(spec.prompt, /decimal comparison/)
      assert.deepEqual(
        plan.issues.map((x) => x.id),
        ['R1_1'],
      )
      assert.equal(recordRework(plan, done, 'review', true).status, 'blocked')
      const proof = { ...done, rechecks: { R1_1: { verdict: 'fixed', proof: 'replayed values' } } }
      assert.equal(recordRework(plan, proof, 'review', true).status, 'done')
    }
  }
  const { deliveryIssue } = await import('../plugins/codex-council/lib/harness.mjs')
  const assigned = { ...w, assignedBy: lead.id }
  const decision = {
    phase: 'accept',
    actor: lead.id,
    status: 'blocked',
    at: 3,
    branch: '1',
    correctBranch: w.branch,
    correctable: [w.branch],
    counterexample: 'expected cents',
  }
  const interrupted = { ...old, steps: [assigned, decision] }
  const restartA = restartPlan(interrupted, h.org())
  const final = {
    directory: h.dir,
    restart: restartA,
    kind: 'work',
    review: reviewer.id,
    snapshot: h.org().roles,
    steps: [
      assigned,
      { ...r, ...done, returnForCorrection: false, findings: [] },
      { ...done, phase: 'report', actor: lead.id },
    ],
  }
  planCheckpoints(final, interrupted)
  assert.deepEqual(restartA.issues[0].acceptance, [{ id: 'A1', issue: 'expected cents' }])
  assert.match(deliveryIssue(final), /A1/)
  final.steps[1].rechecks = { A1: { verdict: 'fixed', proof: 'checked values' } }
  assert.equal(deliveryIssue(final), undefined)
  const later = { ...old, steps: [w, { ...w, attempt: 2, at: 3 }] }
  const restart = restartPlan(later, h.org(), 'revise')
  planCheckpoints({ restart, directory: h.dir }, later)
  assert.equal(
    restart.steps.some((x) => x.phase === 'work'),
    false,
  )
})

for (const mode of ['blocked', 'changed', 'harness', 'redispatch', 'amended', 'queued twice']) {
  test('checkpoint dependency recovery: ' + mode, async (t) => {
    const h = harness(t)
    const [ceo, lead, , , first, second] = h.org().roles
    const directory = join(h.dir, 'isolated')
    mkdirSync(directory)
    const project = h.project({ owner: lead.id, directory, write: true, review: 'parent' })
    const id = h.enqueue(project)
    h.update((s) => {
      s.jobs[0].assignment = { team: true, from: ceo.id, to: lead.id }
    })
    const work = [],
      reviews = []
    let original = true
    const parts = [
      { role: first.id, task: 'independent screen', write: true, after: [] },
      { role: second.id, task: 'API service', write: true, after: [] },
      {
        role: first.id,
        task: 'combined exercise',
        write: true,
        after: [],
        needs: mode === 'amended' ? [] : [2],
      },
    ]
    const current = () => h.state().jobs[0]
    h.start(async (spec) => {
      const { phase, prompt } = spec
      if (phase === 'dispatch') return { assignments: parts, reason: 'team' }
      const task =
        current().live.find(
          (x) => x.phase === phase && x.actor === spec.role.id && x.instanceId === spec.instanceId,
        )?.task || ''
      const i = parts.findIndex((p) => task.endsWith(p.task))
      if (phase === 'work') {
        work.push(i)
        if (i < 0) throw Error(task)
        writeFileSync(join(spec.cwd, 'out' + i), original ? 'initial' : 'fixed')
        return { ...done, evidence: { verified: 'read', source: 'files', gaps: '' } }
      }
      if (phase === 'review') {
        reviews.push(i)
        if (original && mode === 'blocked' && i === 1)
          return {
            status: 'blocked',
            summary: 'contract mismatch',
            returnForCorrection: false,
            blockedBy: 'environment',
          }
        return {
          ...done,
          checks: { mode: 'full', method: 'test', verified: 'replay', gaps: '' },
          returnForCorrection: false,
        }
      }
      if (phase === 'report' && original) return { status: 'blocked', summary: 'need final confirmation' }
      return done
    })
    await h.drain()
    assert.equal(current().status, 'blocked', current().message)
    assert.deepEqual([...work].sort(), mode === 'blocked' ? [0, 1] : [0, 1, 2])
    if (mode === 'amended')
      h.update((s) => {
        s.jobs[0].dialogue = [
          {
            actor: first.id,
            issuer: lead.id,
            status: 'sent',
            mode: 'adjust',
            branch: '1.1.3',
            needsBranches: ['1.1.2'],
            contract: 'use new signature',
            at: Date.now(),
          },
        ]
      })
    if (mode === 'changed' || mode === 'amended') writeFileSync(join(directory, 'out1'), 'new version')
    if (mode === 'harness')
      writeFileSync(
        join(directory, 'sinan.harness.json'),
        JSON.stringify({ version: 1, checks: { entry: '验证 entry' } }),
      )
    original = false
    work.length = reviews.length = 0
    const resumed = h.act({ type: 'resumeWork', id, ...(mode === 'redispatch' ? { restart: 'plan' } : {}) })
    if (mode === 'queued twice') {
      h.act({ type: 'cancel', id: resumed })
      writeFileSync(join(directory, 'out1'), 'changed while queued')
      h.act({ type: 'resumeWork', id: resumed })
    }
    await h.drain()
    const j = current()
    const details = () =>
      JSON.stringify([
        work,
        reviews,
        j.message,
        j.restart?.reasons,
        j.steps.map((t) => [t.phase, t.branch, t.status, t.summary?.slice(0, 80)]),
      ])
    assert.equal(j.status, 'done', details())
    assert.equal(j.steps.filter((t) => t.phase === 'dispatch').length, mode === 'redispatch' ? 1 : 0)
    const expected = ['redispatch', 'harness'].includes(mode) ? [0, 1, 2] : [1, 2]
    assert.deepEqual([...work].sort(), expected, details())
    assert.deepEqual([...reviews].sort(), expected, details())
    assert.ok(work.indexOf(1) < work.indexOf(2))
    assert.equal(j.steps.filter((t) => t.phase === 'report').length, 1)
    assert.equal(h.state().jobs.find((x) => x.id === id).status, 'blocked')
    assert.equal(j.conversationRoot, id)
  })
}

for (const mode of [
  'review',
  'isolated review',
  'changed during review',
  'pending',
  'confirmed',
  'absent',
]) {
  test('checkpoint after process restart: ' + mode, async (t) => {
    const review = mode.includes('review')
    const resumedInstance = review && mode !== 'review'
    const h = harness(t)
    const directory = join(h.dir, 'project')
    mkdirSync(directory)
    const file = join(directory, 'input.txt')
    const published = [
      {
        path: 'input.txt',
        before: null,
        digest: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      },
    ]
    if (resumedInstance) writeFileSync(file, 'abc')
    const [ceo, lead, , , worker] = h.org().roles
    const id = h.enqueue(h.project({ owner: worker.id, write: true, directory, review: 'parent' }))
    h.update((s) => {
      const j = claim(s, id)
      if (review)
        j.steps.push({
          actor: worker.id,
          branch: '1.1',
          phase: 'work',
          status: 'done',
          subject: worker.id,
          attempt: 1,
          task: j.goal,
          at: Date.now(),
          summary: 'prior success',
          ...(resumedInstance && {
            instanceId: 'orig',
            workerId: 'orig',
            instanceNumber: 3,
            workerNumber: 3,
            isolated: true,
            published,
          }),
        })
      j.live = [
        {
          actor: review ? lead.id : worker.id,
          phase: review ? 'review' : 'work',
          turnId: 'old',
          attempt: 1,
          task: j.goal,
          operations: { total: 1, rows: [{ kind: 'command', status: 'running' }] },
        },
      ]
    })
    h.reset()
    const current = () => h.state().jobs[0]
    assert.equal(current().status, 'interrupted')
    assert.equal(current().stoppedAt.length, 1)
    h.act({ type: 'resolve', id })
    const calls = []
    const q = h.start(async (spec) => {
      if (spec.phase === 'work') {
        calls.push(spec.write)
        if (mode === 'confirmed') spec.onOperation({ type: 'commandExecution', id: 'read', exitCode: 0 })
        return {
          ...done,
          observation: 'verified remote revision',
          evidence: { verified: 'read ref', source: 'remote', gaps: '' },
        }
      }
      if (spec.phase === 'review' && resumedInstance) {
        assert.equal(spec.write, false)
        assert.match(spec.prompt, /input.txt/)
        if (mode === 'changed during review') writeFileSync(file, 'changed')
      }
      if (spec.phase === 'review')
        return { ...done, checks: { mode: 'full', method: 'test', verified: 'passed', gaps: '' } }
      return done
    })
    if (!review) assert.throws(() => h.act({ type: 'resumeWork', id, restart: 'plan' }), /待核对/)
    h.act({
      type: 'resumeWork',
      id,
      ...(mode === 'absent' ? { verifiedAbsent: 'remote ref never updated' } : {}),
    })
    q.tick()
    for (let i = 0; i < 200 && pending(current()); i++) await sleep(5)
    let j = current()
    assert.equal(
      j.status,
      mode === 'pending' ? 'blocked' : mode === 'changed during review' ? 'failed' : 'done',
      j.message,
    )
    assert.deepEqual(calls, review ? [] : [mode === 'absent'])
    if (resumedInstance) {
      const r = j.steps.find((x) => x.phase === 'review')
      assert.equal(r.reviewOf, 'orig')
      assert.equal(r.workerId, undefined)
      assert.equal(j.restart.steps.find((x) => x.phase === 'work').instanceNumber, 3)
      if (mode === 'changed during review') return assert.equal(r.status, 'blocked')
      assert.deepEqual(r.reviewedFiles, published)
    }
    if (mode === 'pending') {
      h.act({ type: 'resumeWork', id: j.id })
      q.tick()
      for (let i = 0; i < 200 && pending(current()); i++) await sleep(5)
      assert.equal(current().status, 'blocked')
      assert.deepEqual(calls, [false, false])
    } else assert.ok(j.steps.some((x) => x.phase === 'review' && x.status === 'done'))
  })
}

test('a checkpoint never exchanges professional sign-off, handover and supervisor acceptance', async () => {
  const { restartPlan, continueStages } = await import('../plugins/codex-council/lib/resumption.mjs')
  const role = { id: 'lead' }
  const record = { phase: 'accept', actor: role.id, branch: '1', status: 'done', task: 'delivery' }
  const restart = restartPlan(
    {
      id: 'original',
      owner: role.id,
      status: 'canceled',
      steps: [
        { ...record, professional: true, summary: 'scope checked' },
        { ...record, summary: 'ready to deliver' },
      ],
    },
    { roles: [role] },
  )
  let calls = 0
  const stage = continueStages({ restart: JSON.parse(JSON.stringify(restart)) }, () => {
    calls++
    return { summary: 'new confirmation' }
  })
  const read = async (meta) => (await stage(role, 'accept', '', { ...record, ...meta })).summary
  assert.equal(await read({ takeover: { version: 'v2' } }), 'new confirmation')
  assert.equal(await read({}), 'ready to deliver')
  assert.equal(await read({ professional: true }), 'scope checked')
  assert.equal(calls, 1)
})

test('a delayed review for a superseded instance cannot certify the same branch on resume', async (t) => {
  const { planCheckpoints } = await import('../plugins/codex-council/lib/checkpoints.mjs')
  const { restartPlan } = await import('../plugins/codex-council/lib/resumption.mjs')
  const h = harness(t)
  const [lead, worker, reviewer] = h.org().roles
  const common = { status: 'done', branch: '1.1', attempt: 1 }
  const work = { ...common, phase: 'work', actor: worker.id, instanceId: 'new', workerId: 'new', at: 10 }
  for (const id of ['old', 'new']) {
    const review = {
      ...common,
      phase: 'review',
      actor: reviewer.id,
      subject: worker.id,
      workerId: id,
      reviewOf: id,
      instanceId: 'reviewer',
      at: 11,
    }
    const old = { id: 'prev', owner: lead.id, status: 'canceled', steps: [work, review] }
    const restart = restartPlan(old, h.org())
    planCheckpoints({ restart, directory: h.dir }, old)
    assert.deepEqual(
      restart.steps.map((x) => x.phase),
      id === 'old' ? ['work'] : ['work', 'review'],
    )
    assert.deepEqual(restart.recheck, id === 'old' ? ['1.1'] : [])
  }
})

for (const scenario of [
  'omit',
  'repeat',
  'add reference',
  'new input',
  'new approach',
  'resume same',
  'resume omit',
  'resume new approach',
  'resume twice',
]) {
  test(
    'recovery compares the delivered inputs, not the optional upstream label: ' + scenario,
    async (t) => {
      const h = harness(t)
      const [chief, lead, , , tester, worker] = h.org().roles
      const p = h.project({ owner: 'auto', review: 'adaptive' })
      let attempts = 0,
        reviews = 0,
        downstream = 0,
        upstream = 0,
        mentors = 0
      const checks = { mode: 'full', method: '复算', verified: '已复核结果', gaps: '' }
      const fresh = scenario === 'new input' || scenario.endsWith('new approach')
      const resume = scenario.startsWith('resume')
      let interrupt = false,
        resumed = false
      const q = h.start(async ({ phase, role, prompt, outputSchema }, signal) => {
        if (phase === 'dispatch')
          return role.id === chief.id
            ? split(lead)
            : {
                assignments: ['prepare-source', 'compare-value', 'combine-results'].map((task, i) => ({
                  role: worker.id,
                  task,
                  parallel: true,
                  write: false,
                  after: [],
                  needs: i === 2 ? [1, 2] : i === 1 && scenario !== 'new input' ? [1] : [],
                  reviewer: tester.id,
                  reviewReason: '独立核验',
                  reviewGap: '',
                })),
              }
        if (phase === 'work') {
          if (prompt.includes('"具体工作":"prepare-source"')) upstream++
          else if (prompt.includes('"具体工作":"combine-results"')) downstream++
          else attempts++
        }
        if (
          phase === 'review' &&
          prompt.includes('compare-value') &&
          !prompt.includes('"具体工作":"combine-results"')
        ) {
          if (resume && reviews === 1 && !resumed) {
            interrupt = true
            await sleep(30000, null, { signal })
          }
          const rechecks = Object.fromEntries(
            Object.keys(outputSchema.properties.rechecks?.properties || {}).map((k) => [
              k,
              { verdict: 'fixed', proof: '逐项复测' },
            ]),
          )
          if (++reviews <= 2)
            return {
              status: 'blocked',
              blockedBy: 'delivery',
              returnForCorrection: false,
              findings: ['小数低位仍丢失'],
              rechecks,
              summary: '精度不符',
            }
          return { ...done, rechecks, checks }
        }
        if (phase === 'mentor' && outputSchema.properties.retry) {
          mentors++
          const select = scenario === 'repeat' || (scenario.endsWith('omit') ? mentors === 1 : mentors > 1)
          return {
            retry: true,
            scratch: false,
            upstream: select ? '1.1.1' : '',
            summary:
              scenario.endsWith('new approach') && mentors > 1 ? '改作整数缩放' : '按已验编号逐位复算小数',
          }
        }
        if (phase === 'review') return { ...done, checks }
        return done
      })
      let id = h.enqueue(p)
      if (resume) {
        q.tick()
        for (let i = 0; i < 200 && !interrupt; i++) await sleep(5)
        assert.equal(interrupt, true)
        h.act({ type: 'cancel', id })
        q.cancel(id)
        await h.drain()
        resumed = true
        id = h.act({ type: 'resumeWork', id, restart: 'continue' })
        if (scenario === 'resume twice') {
          h.act({ type: 'cancel', id })
          id = h.act({ type: 'resumeWork', id, restart: 'continue' })
        }
      }
      await h.drain()
      const j = h.state().jobs.find((x) => x.id === id)
      assert.deepEqual(
        [upstream, attempts, reviews, mentors, downstream, j.status],
        fresh ? [1, 3, 3, 2, 1, 'done'] : [1, 2, 2, 2, 0, 'blocked'],
        JSON.stringify(j.steps.map((x) => [x.phase, x.branch, x.status, x.summary.slice(0, 12)])),
      )
    },
  )
}

test('recovery compares delivery versions across a restart, ignoring unrelated deliveries', async (t) => {
  const { restartPlan } = await import('../plugins/codex-council/lib/resumption.mjs')
  const { planCheckpoints } = await import('../plugins/codex-council/lib/checkpoints.mjs')
  const h = harness(t)
  const meta = { branch: '1.2', subject: 'reader', attempt: 2, recovery: 'delivery', recoveryBase: ['1.1'] }
  const result = { upstream: '', summary: '复算金额' }
  const delivery = { branch: '1.1', actor: 'author', phase: 'work', status: 'done', attempt: 3, at: 10 }
  const { inputs } = recoveryDecision({ id: 'old', steps: [delivery] }, meta, result)
  const previous = {
    ...meta,
    ...result,
    phase: 'mentor',
    attempt: 1,
    retry: true,
    status: 'done',
    recoveryInputs: inputs,
  }
  const old = { id: 'old', owner: h.org().roles[0].id, steps: [delivery, previous] }
  assert.equal(restartPlan(old, h.org()).tried.length, 0)
  old.steps.push({
    branch: '1.2',
    actor: 'reader',
    phase: 'work',
    status: 'done',
    attempt: 2,
    at: 11,
    recovered: true,
  })
  const restart = restartPlan(old, h.org())
  planCheckpoints({ restart, directory: h.dir }, old)
  assert.equal(
    restart.steps.some((x) => x.phase === 'mentor'),
    false,
  )
  const j = {
    id: 'new',
    restart,
    steps: [{ ...delivery, branch: '1.3', at: 11 }],
  }
  assert.equal(recoveryDecision(j, meta, result).repeated, true)
  j.steps.push({ ...delivery, at: 12 })
  assert.equal(recoveryDecision(j, meta, result).repeated, false)
})

test('a separate repair waits for the installed build, survives reopen and resumes exactly once', async (t) => {
  const h = harness(t)
  const source = h.project({ review: 'parent', write: true })
  const path = join(h.dir, 'service')
  mkdirSync(path)
  const target = h.project({ directory: path, review: 'adaptive', interval: 480, write: true })
  const m = join(h.dir, 'maintenance')
  mkdirSync(m)
  const save = (n, v) => writeFileSync(join(m, n + '.json'), JSON.stringify(v))
  const org = h.org().id
  save('repair-route', { org, project: target, directory: path, since: Date.now() })
  const id = h.enqueue(source)
  const fault = {
    part: '证据留存',
    fault: '无法读取',
    replay: '无法读取原始失败回执',
    expected: '缺失的反例可回放',
  }
  let schema
  const active = h.start(async (spec) => {
    if (spec.phase === 'work')
      return {
        status: 'blocked',
        summary: '无法读取回执',
        blockedBy: 'environment',
        reason: '无法读取回执',
      }
    if (spec.phase === 'report') {
      schema = spec.outputSchema.properties.platformFault
      return { status: 'blocked', summary: '受阻', platformFault: fault }
    }
    return done
  })
  await h.drain()
  await active.stop()
  const get = () => h.state().jobs.find((x) => x.id === id)
  assert.equal(get().status, 'blocked')
  assert.ok(schema)
  assert.ok(get().platformFault?.key, JSON.stringify(get().steps.map((x) => [x.phase, x.status])))
  const version = '9.0.1',
    commit = 'b'.repeat(40),
    digest = 'c'.repeat(64)
  function command(action, extra = {}, runtime = version) {
    const ticket = action + Date.now()
    save('repair-order', {
      org,
      ticket,
      source: id,
      key: get().platformFault.key,
      action,
      pid: process.pid,
      ...extra,
    })
    return h.update((s) =>
      change(s, { type: 'reconcileRepair', org, rev: h.org().rev, ticket }, models, {
        home: h.dir,
        version: runtime,
      }),
    )
  }
  assert.throws(() => h.act({ type: 'reconcileRepair', ticket: 'fake' }), /有效指令/)
  command('reserve')
  assert.throws(() => h.enqueue(target), /独立修复/)
  assert.throws(() => h.act({ type: 'resumeWork', id }), /修复/)
  const child = command('start', { goal: '验证回放' })
  const check = h.state().jobs.find((j) => j.id === child)
  assert.equal(check.repairFor, id)
  assert.equal(check.conversationRoot, undefined)
  assert.equal(check.project, target)
  assert.throws(() => command('start', { goal: '重复' }))
  function end(job, status) {
    h.update((s) => {
      claim(s, job)
      const j = s.jobs.find((x) => x.id === job)
      j.outcome = status
      finish(s, job, status, 'test')
    })
  }
  end(child, 'blocked')
  const retry = command('retry', { child, goal: '依据退回反例继续重验' })
  assert.equal(h.state().jobs[0].conversationRoot, child)
  end(retry, 'done')
  const key = { child: retry, version, commit }
  assert.throws(() => command('installed', key), /未核实/)
  const base = 'runs/' + retry + '/'
  mkdirSync(join(m, base), { recursive: true })
  save(base + 'installed', { version, at: Date.now() / 1000, pid: 123 })
  save(base + 'signed', { job: retry, digest })
  const goalHash = createHash('sha256')
    .update(h.state().jobs.find((x) => x.id === retry).goal)
    .digest('hex')
  save(base + 'receipt', { job: retry, version, commit, digest, goalHash })
  assert.throws(() => command('installed', key), /未核实/)
  save(base + 'complete', { job: retry, version, commit })
  h.reset()
  assert.throws(() => command('installed', key, '9.0.0'), /未核实/)
  assert.throws(() => command('installed', { ...key, commit: 'c'.repeat(40) }), /未核实/)
  h.act({ type: 'pause', id: source })
  assert.throws(() => command('installed', key), /暂停/)
  h.act({ type: 'pause', id: source })
  const next = command('installed', key)
  assert.equal(get().repair.next, next)
  const resumed = h.state().jobs[0]
  assert.equal(resumed.resumeOf, id)
  assert.equal(resumed.goal, get().goal)
  assert.equal(resumed.conversationRoot, id)
  assert.equal(resumed.afterRepair.child, retry)
  assert.equal(resumed.restart.key, 'continue')
  assert.throws(() => command('installed', key))
  assert.equal(h.state().jobs.filter((x) => x.resumeOf === id).length, 1)
})

test('numbering accepts a project rule only for the current installed base and idle controller', async (t) => {
  const { nextNumber } = await import('../plugins/codex-council/lib/numbering.mjs')
  assert.equal(nextNumber('23.4.9', { part: 'major', step: 2 }), '25.0.0')
  assert.equal(nextNumber('0.11.5'), '0.11.6')
  for (const base of ['01.0.0', '1.2', 'v1.2.3', '1.0.9007199254740991'])
    assert.throws(() => nextNumber(base))
  const h = harness(t)
  const id = h.project({ review: 'parent', write: true })
  const project = () => h.state().projects.find((x) => x.id === id)
  const dir = join(h.dir, 'maintenance')
  mkdirSync(dir, { recursive: true })
  const org = h.org().id
  writeFileSync(
    join(dir, 'repair-route.json'),
    JSON.stringify({ org, project: id, directory: project().directory }),
  )
  const base = '0.12.0'
  const stage = (stage) => writeFileSync(join(dir, 'cycle.json'), JSON.stringify({ stage, previous: base }))
  const apply = (step, extra = {}) =>
    h.update((s) =>
      change(
        s,
        {
          id,
          org,
          rev: h.org().rev,
          type: 'releaseNumbering',
          managed: true,
          baseline: base,
          rule: { base, part: 'patch', step, ...extra },
        },
        models,
        { home: h.dir },
      ),
    )
  stage('watch')
  assert.throws(() => apply(2), /空闲/)
  stage('idle')
  for (const x of [0, -1, 1.1, '5', null, Number.MAX_VALUE]) assert.throws(() => apply(x))
  assert.throws(() => apply(1, { base: '0.11.5' }), /已安装版本/)
  assert.throws(() => apply(1, { part: 'off' }))
  apply(2)
  h.reset()
  assert.equal(nextNumber(base, project().numbering), '0.12.2')
  assert.throws(() => apply(1), /刷新/)
})
test('a signed work artifact goes through the native release worker and survives reopen', async (t) => {
  const h = harness(t)
  const id = h.project({ review: 'parent', write: true })
  const org = h.org()
  const runtime = { home: h.dir }
  const act = (a) =>
    h.update((s) => change(s, { id, org: org.id, rev: h.org().rev, ...a }, models, runtime))
  const config = {
    kind: 'website',
    target: 'local',
    artifact: 'index.html',
    condition: '首页版本一致',
    rollback: true,
  }
  act({ type: 'releaseConfig', config })
  const assign = {
    type: 'releaseNumbering',
    managed: false,
    baseline: '0.0.0',
    rule: { base: '0.11.7', part: 'minor', step: 2 },
  }
  act(assign)
  assert.throws(() => act(assign), /刷新/)
  const active = h.start(async (spec) => {
    if (spec.phase === 'work') writeFileSync(join(spec.cwd, 'index.html'), 'site')
    return done
  })
  h.enqueue(id)
  await h.drain()
  await active.stop()
  const project = () => h.state().projects.find((x) => x.id === id)
  const r = project().release
  assert.equal(
    r?.state,
    'ready',
    JSON.stringify([r, h.state().jobs[0].steps.map((x) => [x.phase, x.status, x.artifactDigest])]),
  )
  assert.equal(r.releaseNumber, '0.13.0')
  const lower = { ...assign, previous: project().numbering.id, baseline: '0.13.0' }
  assert.throws(() => act(lower), /空闲/)
  act({ type: 'releaseStart', release: r.id, previous: project().channel.id })
  const { releaseController } = await import('../plugins/codex-council/lib/releases.mjs')
  const worker = releaseController({ read: h.state, update: h.update }, h.dir, () => ({}))
  writeFileSync(join(h.dir, 'index.html'), 'different')
  await Promise.all(worker.tick())
  h.reset()
  for (let i = 0; i < 3; i++) await Promise.all(worker.tick())
  assert.equal(project().release.state, 'live')
  assert.equal(project().liveRelease.releaseNumber, '0.13.0')
  assert.throws(() => act(lower), /基准/)
  act({ ...lower, rule: { part: 'off' } })
  assert.equal(project().lastNumber, '0.13.0')
  assert.equal(
    readFileSync(join(h.dir, 'delivery', 'local', org.id, id, 'website', r.version), 'utf8'),
    'site',
  )
  assert.throws(() => act({ type: 'releaseStart', release: r.id, previous: project().channel.id }))
  await worker.stop()
})

for (const kind of ['service', 'desktop', 'package', 'website']) {
  test(
    'project delivery protocol: ' + kind + ' receipts, rollback, restart and exact grants',
    async (t) => {
      const h = harness(t)
      h.update((s) => {
        s.orgs[0].policy.mode = 'off'
      })
      const path = join(h.dir, 'app')
      mkdirSync(path)
      const id = h.project({ directory: path, review: 'parent', write: true, network: 'on' })
      const org = h.org().id
      const { releaseController } = await import('../plugins/codex-council/lib/releases.mjs')
      const { permissions } = await import('../plugins/codex-council/lib/settings.mjs')
      const { createServer } = await import('node:http')
      const calls = []
      let behavior = 'normal'
      const sink = createServer(async (req, res) => {
        const parts = []
        for await (const data of req) parts.push(data)
        const info = JSON.parse(Buffer.concat(parts))
        calls.push([info, req.headers.authorization])
        const { operation, version, action, stage, prior } = info
        if (behavior === 'lost' && action === 'publish') {
          res.destroy()
          return
        }
        const observed = stage === 'restored' ? prior : version
        res.end(
          JSON.stringify({
            status:
              (behavior === 'reject' && action === 'verify') || (behavior === 'bad' && action === 'health')
                ? 'failed'
                : 'ok',
            observed,
            releaseNumber: info.releaseNumber,
            evidence: 'probe',
            operation,
            version: behavior === 'mismatch' ? 'a'.repeat(64) : version,
          }),
        )
      })
      await new Promise((resolve) => sink.listen(0, '127.0.0.1', resolve))
      t.after(() => sink.close())
      const target = join(h.dir, 'delivery', 'targets')
      mkdirSync(target, { recursive: true })
      const config = {
        kind,
        target: 'stage',
        artifact: 'release.json',
        condition: 'check installation',
        auto: true,
        rollback: true,
      }
      const profile = {
        ...config,
        url: 'http://127.0.0.1:' + sink.address().port,
        project: id,
        org,
        directory: path,
        token: 'fixture-secret',
      }
      const file = join(target, 'stage.json')
      const act = (a) =>
        h.update((s) => change(s, { id, org, rev: h.org().rev, ...a }, models, { home: h.dir }))
      writeFileSync(file, JSON.stringify({ ...profile, project: 'other' }))
      assert.throws(() => act({ type: 'releaseConfig', config }))
      writeFileSync(file, JSON.stringify(profile))
      act({ type: 'releaseConfig', config })
      if (kind === 'package')
        act({
          type: 'releaseNumbering',
          managed: false,
          baseline: '0.0.0',
          rule: { base: '1.2.3', part: 'patch', step: 2 },
        })
      const current = () => h.state().projects.find((p) => p.id === id)
      const record = () => current().release
      const control = (type) => act({ type, previous: current().channel.id, release: record().id })
      const corrections = []
      const worker = releaseController(
        { read: h.state, update: h.update },
        h.dir,
        permissions,
        (d, p, j, r) => {
          corrections.push(r.id)
          return 'next'
        },
      )
      t.after(() => worker.stop())
      const step = async () => {
        const runs = worker.tick()
        assert.equal(worker.tick().length, 0)
        await Promise.all(runs)
      }
      let data
      h.start(async (spec) => {
        if (spec.phase === 'work') writeFileSync(join(spec.cwd, 'release.json'), data)
        return done
      })
      async function start(body) {
        data = body
        h.enqueue(id)
        await h.drain()
        assert.equal(record()?.state, 'queued', JSON.stringify(record()))
        assert.equal(record().version, createHash('sha256').update(body).digest('hex'))
      }
      await start('v1')
      await step()
      assert.equal(record().stage, 'publish')
      behavior = 'lost'
      await step()
      assert.equal(record().state, 'unknown')
      assert.equal(calls.length, 2)
      control('releaseCheck')
      await step()
      assert.equal(calls[2][0].action, 'status')
      assert.equal(calls[2][0].operation, calls[1][0].operation)
      assert.equal(calls[2][0].content, undefined)
      behavior = 'normal'
      control('releasePause')
      await step()
      assert.equal(calls.length, 3)
      control('releasePause')
      await step()
      assert.equal(record().stage, 'health')
      assert.notEqual(record().state, 'live')
      await step()
      assert.equal(record().state, 'live')
      assert.equal(calls.filter(([v]) => v.action === 'publish').length, 1)
      assert.ok(calls.every(([v, token]) => v.kind === kind && token === 'Bearer fixture-secret'))
      assert.equal(Buffer.from(calls[0][0].content, 'base64').toString(), 'v1')
      assert.ok(!JSON.stringify(h.state()).includes('fixture-secret'))
      const v1 = record().version
      assert.ok(calls.every(([x]) => x.releaseNumber === (kind === 'package' ? '1.2.5' : undefined)))
      await start('v2')
      behavior = 'bad'
      for (let i = 0; i < 6; i++) await step()
      assert.equal(record().state, 'restored')
      assert.equal(current().liveRelease.version, v1)
      assert.equal(calls.at(-1)[0].action, 'restored')
      await step()
      assert.equal(corrections.length, 1)
      if (kind === 'package') {
        assert.equal(current().liveRelease.releaseNumber, '1.2.5')
        assert.equal(calls.at(-1)[0].priorNumber, '1.2.5')
        assert.equal(calls.at(-1)[0].releaseNumber, '1.2.7')
      }
      await start('v3')
      if (kind === 'package') assert.equal(record().releaseNumber, '1.2.9')
      behavior = 'mismatch'
      await step()
      assert.equal(record().state, 'unknown')
      control('releaseDiscard')
      behavior = 'reject'
      await start('v4')
      await step()
      await step()
      assert.equal(corrections.length, 2)
      assert.equal(record().state, 'failed')
      const count = calls.length
      await start('v5')
      writeFileSync(file, JSON.stringify({ ...profile, token: 'replacement' }))
      await step()
      assert.equal(record().state, 'unknown')
      assert.equal(calls.length, count)
    },
  )
}

test('an authorized upstream repair stays separate and resumes once after the matching health receipt', async (t) => {
  const h = harness(t)
  const { processReleaseLinks } = await import('../plugins/codex-council/lib/domain.mjs')
  const db = { read: h.state, update: h.update }
  for (const n of ['source', 'upstream']) mkdirSync(join(h.dir, n))
  const source = h.project({
    directory: join(h.dir, 'source'),
    goal: 'private-source-issue',
    review: 'parent',
    write: true,
  })
  const target = h.project({
    directory: join(h.dir, 'upstream'),
    review: 'parent',
    write: true,
    network: 'on',
  })
  h.update((s) => {
    s.orgs[0].policy.mode = 'off'
    s.projects.find((x) => x.id === target).channel = {
      id: 'auth1',
      auto: true,
      kind: 'website',
      target: 'stage',
      artifact: 'release.json',
      source,
      condition: '上线可用',
      grant: 'hash',
    }
  })
  const id = h.enqueue(source)
  const origin = () => h.state().jobs.find((x) => x.id === id)
  const worker = h.start(async (spec) => {
    if (spec.jobId === id) {
      if (spec.phase === 'work')
        return {
          status: 'blocked',
          summary: 'private error',
          blockedBy: 'environment',
          reason: 'private exception',
        }
      if (spec.phase === 'report')
        return { status: 'blocked', summary: '受阻', upstreamIssue: '部署未生效' }
    } else if (spec.phase === 'work') writeFileSync(join(spec.cwd, 'release.json'), 'sample')
    return done
  })
  await h.drain()
  assert.equal(origin().upstreamIssue, '部署未生效')
  const tick = () => processReleaseLinks(db)
  tick()
  tick()
  const sub = h.state().jobs.find((x) => x.id === origin().repair?.child)
  assert.equal(sub?.project, target)
  assert.equal(sub.repairFor, id)
  assert.equal(sub.goal.includes('private'), false)
  await h.drain()
  await worker.stop()
  const release = (s) => s.projects.find((x) => x.id === target).release
  assert.equal(release(h.state())?.state, 'queued')
  tick()
  assert.equal(origin().repair.next, undefined)
  h.update((s) => {
    const r = release(s)
    r.state = 'live'
    s.projects.find((x) => x.id === target).liveRelease = { version: r.version }
    r.events = [{ stage: 'health', observed: r.version, status: 'ok' }]
  })
  h.reset()
  tick()
  tick()
  const resumes = h.state().jobs.filter((x) => x.resumeOf === id)
  assert.equal(resumes.length, 1, JSON.stringify(origin().repair))
  assert.equal(resumes[0].afterRepair.child, sub.id)
  assert.equal(resumes[0].restart.key, 'continue')
})
