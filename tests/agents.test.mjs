import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { zstdCompressSync } from 'node:zlib'
import { readHistory } from '../plugins/codex-council/lib/history.mjs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { agentOf } from '../plugins/codex-council/lib/agents.mjs'
import { change, seed } from '../plugins/codex-council/lib/domain.mjs'
import { pack, restore, templateFor } from '../plugins/codex-council/lib/portable.mjs'
import { blueprint } from '../plugins/codex-council/lib/blueprint.mjs'
import { taskSessions } from '../plugins/codex-council/lib/sessions.mjs'
import { previousSession } from '../plugins/codex-council/lib/lineage.mjs'
import { contextKey, sessionScope } from '../plugins/codex-council/lib/collaboration.mjs'
import { dshTurn } from '../plugins/codex-council/lib/dsh.mjs'

process.env.COUNCIL_DSH = resolve('tests/fixture-dsh.mjs')
function setup(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-fixture-')))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = join(cwd, 'test-dsh')
  t.after(() => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  })
  const role = { id: 'r', title: '工程师', agent: 'dsh' }
  const spec = {
    role,
    cwd,
    phase: 'work',
    prompt: 'test',
    outputSchema: { type: 'object', required: ['answer'], properties: { answer: { type: 'string' } } },
  }
  return { spec, role, cwd, signal: AbortSignal.timeout(10000) }
}

test('dsh full review keeps visible replies to attachments, interleaved corrections and interrupted turns', async (t) => {
  const { signal } = setup(t)
  const id = 'abcdef01-2222-3333-4444-555555555555'
  const path = join(process.env.DSH_HOME, 'sessions', 'local', id)
  mkdirSync(path, { recursive: true })
  const events = [{ type: 'session', version: 4, id }]
  const add = (type, data) => events.push({ type, data, time: Date.now() })
  const user = (text) => add('user/message', { content: [text ? { type: 'text', text } : { type: 'image' }] })
  const reply = (turn, text) => add('assistant/message', {
    turn, message: { role: 'assistant', content: [{ type: 'text', text }] },
  })
  add('turn/start', { turn: 1 })
  user()
  reply(1, '图中底栏被遮挡')
  add('turn/end', { turn: 1, reason: { kind: 'completed' } })
  add('turn/start', { turn: 2 })
  user('替换布局')
  reply(2, '检查布局')
  user('保留原布局')
  reply(2, '只修底栏')
  add('turn/end', { turn: 2, reason: { kind: 'completed' } })
  const read = () => {
    writeFileSync(join(path, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(
      events.map((e) => JSON.stringify(e)).join('\n'),
    )))
    return readHistory({ threads: [{ id: 'dsh:' + id }], complete: true, studyText: true }, signal)
  }
  const rows = await read()
  assert.deepEqual(rows.full.map((r) => r.text), [
    '回复 图中底栏被遮挡',
    '用户 替换布局\n进度 检查布局\n用户 保留原布局\n回复 只修底栏',
  ])
  add('turn/start', { turn: 3 })
  user('暂停开发')
  add('turn/start', { turn: 4 })
  user('先看问题')
  add('turn/end', { turn: 4, reason: { kind: 'completed' } })
  await assert.rejects(read, /未结束/)
})

test('legacy roles stay on Codex; tool choices round trip; importing an arbitrary executable fails', () => {
  const s = seed([]),
    o = s.orgs[0]
  const chief = o.roles[0]
  const edit = (agent, model = '') =>
    change(s, { org: o.id, rev: o.rev, type: 'executiveModel', id: chief.id, agent, model, effort: '' }, [])
  const keys = () => [contextKey(o, {}, { links: [] }), sessionScope(o, {}, { links: [] })]
  edit('codex')
  const before = keys()
  assert.equal(agentOf(chief), 'codex')
  assert.throws(() => edit('dsh', 'model'))
  assert.throws(() => edit('/tmp/command'))
  edit('dsh')
  assert.notEqual(keys()[0], before[0])
  assert.equal(keys()[1], before[1])
  const data = templateFor(o)
  assert.equal(blueprint(data, []).roles[0].agent, 'dsh')
  data.roles[0].agent = '/bin/sh'
  assert.throws(() => blueprint(data, []))
  const b = pack(s, o.id)
  const id = restore(s, b)
  assert.equal(s.orgs.find((x) => x.id === id).roles[0].agent, 'dsh')
  edit('codex')
  assert.deepEqual(keys(), before)
  assert.equal(Object.hasOwn(chief, 'agent'), false)
})
test('roles share scheduling, not native handles; an engine change cannot resume another engine', async (t) => {
  const { spec, role, cwd, signal } = setup(t)
  const logged = new Map()
  const state = { orgs: [{ id: 'org' }], jobs: [] }
  const first = {
    id: 'first',
    org: 'org',
    project: 'p',
    directory: cwd,
    kind: 'work',
    status: 'done',
    contextKey: 'key',
    snapshot: [role],
  }
  const next = { ...first, id: 'second', followUp: 'first' }
  state.jobs = [next, first]
  const fakeCodex = {
    ready: Promise.resolve(),
    rpc: async (method) => (method === 'thread/start' ? { thread: { id: 'native' } } : {}),
    turn: async (params, _, start) => {
      start('native-turn')
      return { answer: 'native', threadId: params.threadId }
    },
    close: async () => {},
  }
  const pool = (job) =>
    taskSessions(
      job,
      cwd,
      (s) => logged.set(s.actor, s),
      () => fakeCodex,
      signal,
      undefined,
      undefined,
      (actor) => ({ root: 'first', sources: [], previous: previousSession(state, job, actor) }),
    )
  const p = pool(first)
  const a = await p.run(spec, signal)
  const b = await p.run({ ...spec, role: { id: 'chief', title: 'CEO' } }, signal)
  const c = await p.run(spec, signal)
  await p.close()
  assert.equal(a.threadId, c.threadId)
  assert.equal(c.round, 2)
  assert.equal(b.answer, 'native')
  assert.notEqual(a.threadId, b.threadId)
  first.sessions = [...logged.values()]
  assert.equal(previousSession(state, next, role.id).session.threadId, a.threadId)
  const follow = pool(next)
  const result = await follow.run(spec, signal)
  await follow.close()
  assert.equal(result.threadId, a.threadId)
  assert.equal(logged.get('r').continuity, 'resume')
  next.snapshot = [{ id: 'r' }]
  assert.equal(previousSession(state, next, 'r'), undefined)
  next.snapshot = [{ id: 'chief', agent: 'dsh' }]
  assert.equal(previousSession(state, next, 'chief'), undefined)
})
test('ACP only accepts permitted one-time approvals and closed schemas, and cancellation reaches its own session', async (t) => {
  const { spec, cwd, signal } = setup(t)
  const permission = {
    ...spec,
    prompt: 'ASK_PERMISSION',
    onRequest: (m) => {
      assert.equal(m.params.command, 'pwd')
      return { decision: 'accept' }
    },
  }
  assert.equal((await dshTurn(permission, signal)).answer, 'cancelled')
  assert.equal((await dshTurn({ ...permission, ask: true }, signal)).answer, 'once')
  await assert.rejects(dshTurn({ ...spec, prompt: 'BAD_RESULT' }, signal), /JSON/)
  const controller = new AbortController()
  let session
  await assert.rejects(
    dshTurn({ ...spec, prompt: 'WAIT_FOR_CANCEL' }, AbortSignal.any([signal, controller.signal]), {
      start: (id) => {
        session = id
        setTimeout(() => controller.abort(), 40)
      },
    }),
    { name: 'AbortError' },
  )
  assert.equal(readFileSync(join(cwd, 'cancel-received'), 'utf8'), session)
})

test('account providers are isolated, failed sign-in preserves the old credential and sign-out blocks fallback', async (t) => {
  const { cwd } = setup(t)
  const old = process.env.COUNCIL_HOME
  process.env.COUNCIL_HOME = cwd
  t.after(() => {
    if (old === undefined) delete process.env.COUNCIL_HOME
    else process.env.COUNCIL_HOME = old
  })
  const { accounts } = await import('../plugins/codex-council/lib/account.mjs')
  const { dshEnv, dshAccount } = await import('../plugins/codex-council/lib/dsh-account.mjs')
  const calls = []
  const service = accounts((fn) =>
    fn((method) => {
      calls.push(method)
      return { account: null }
    }),
  )
  await assert.rejects(service.handle({ agent: 'unknown', op: 'logout' }))
  const key = 'my-credential-for-test'
  const result = await dshAccount({ op: 'login', key }, async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/models')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, 'Bearer ' + key)
    return Response.json({ data: [] })
  })
  assert.equal(result.connected, true)
  assert.equal(JSON.stringify(result).includes(key), false)
  assert.equal(readFileSync(join(cwd, 'dsh-access'), 'utf8'), 'key')
  await assert.rejects(
    dshAccount({ op: 'login', key: 'bad-credential' }, async () => new Response(null, { status: 401 })),
  )
  assert.equal(dshEnv().DEEPSEEK_API_KEY, key)
  await service.handle({ agent: 'dsh', op: 'logout' })
  assert.throws(() => dshEnv(), /未连接/)
  await service.handle({ agent: 'dsh', op: 'local' })
  assert.equal((await service.handle({ agent: 'dsh', op: 'read' })).mode, 'local')
  assert.deepEqual(calls, [])
  await service.handle({ op: 'logout' })
  assert.deepEqual(calls, ['account/logout', 'account/read'])
})

test('all advertised agents have session adapters; a finished role only adopts new model settings', async () => {
  const { agents, conversationRole, validSource } = await import('../plugins/codex-council/lib/agents.mjs')
  const { runtime } = await import('../plugins/codex-council/lib/agent-runtime.mjs')
  for (const descriptor of agents) {
    const adapter = runtime({ agent: descriptor.id })
    for (const method of ['create', 'maintenance', 'list', 'read', 'account'])
      assert.equal(typeof adapter[method], 'function')
  }
  assert.throws(() => runtime({ agent: '__proto__' }))
  assert.equal(validSource('dsh:../../secret'), false)
  assert.equal(validSource('arbitrary:00000000-0000-4000-a000-000000000000'), false)
  const old = { id: 'r', model: 'old', canManageOrg: false }
  const org = { roles: [{ id: 'r', agent: 'dsh', canManageOrg: true }] }
  const job = { snapshot: [old], status: 'running' }
  assert.equal(conversationRole(org, job, 'r'), old)
  job.status = 'done'
  const next = conversationRole(org, job, 'r')
  assert.equal(next.agent, 'dsh')
  assert.equal(next.canManageOrg, false)
  assert.equal(old.model, 'old')
})
