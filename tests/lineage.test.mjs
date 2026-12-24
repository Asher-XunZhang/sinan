import test from 'node:test'
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import {
  linkExecution,
  branch,
  rootId,
  roleTrail,
  previousSession,
} from '../plugins/codex-council/lib/lineage.mjs'
import { executionTurns } from '../plugins/codex-council/lib/history.mjs'
import { taskSessions } from '../plugins/codex-council/lib/sessions.mjs'

function fixture() {
  const base = {
    kind: 'work',
    org: 'o',
    project: 'p',
    directory: realpathSync('.'),
    contextKey: 'valid',
    status: 'done',
  }
  const dialogue = [
    { id: 'start', actor: 'two', sequence: 1, conversation: 'A', text: 'private', status: 'answered' },
    {
      id: 'request',
      actor: 'one',
      conversation: 'A',
      sequence: 2,
      next: 'first',
      route: 'assign',
      status: 'answered',
      text: 'inspect',
    },
  ]
  const session = {
    root: 'A',
    actor: 'two',
    threadId: 'tf',
    turnIds: ['t1', 't2'],
    turns: 2,
    status: 'archived',
    sources: [],
  }
  const first = {
    ...base,
    conversationRoot: 'A',
    id: 'first',
    goal: 'inspect',
    originMessage: 'request',
    sessions: [session],
    steps: [
      { actor: 'two', summary: 'role two result' },
      { actor: 'one', summary: 'confidential' },
    ],
  }
  const middle = {
    ...base,
    conversationRoot: 'A',
    id: 'middle',
    goal: 'review',
    followUp: 'first',
    steps: [{ actor: 'one', summary: 'other' }],
  }
  const last = {
    ...base,
    conversationRoot: 'A',
    id: 'last',
    goal: 'implement',
    followUp: 'middle',
    status: 'running',
    steps: [],
  }
  const unrelated = {
    ...base,
    id: 'other',
    goal: 'inspect',
    conversationRoot: 'B',
    steps: [{ actor: 'two', summary: 'unrelated' }],
  }
  const state = { orgs: [{ id: 'o', dialogue }], jobs: [unrelated, last, middle, first] }
  return { state, dialogue, first, middle, last, unrelated, session }
}
test('all roles see the same path from chat, first execution or most recent continuation', () => {
  const { state, dialogue, first, middle, last, unrelated, session } = fixture()
  for (const start of [undefined, first, middle, last])
    assert.deepEqual(branch(state.jobs, start, dialogue, 'o'), [first, middle, last])
  assert.equal(rootId(state.jobs, last), 'A')
  assert.equal(previousSession(state, last, 'two').session, session)
  assert.equal(previousSession(state, last, 'one'), undefined)
  const trail = JSON.stringify(roleTrail(state, last, 'two'))
  assert.match(trail, /role two result/)
  assert.match(trail, /private/)
  assert.doesNotMatch(trail, /confidential|unrelated/)
  assert.equal(roleTrail(state, unrelated, 'two'), undefined)
  assert.equal(previousSession(state, unrelated, 'two'), undefined)
  for (const change of [
    { org: 'other' },
    { project: 'other' },
    { directory: '/other' },
    { conversationRoot: 'B' },
  ]) {
    const wrong = { ...last, ...change }
    assert.equal(roleTrail(state, wrong, 'two'), undefined)
    assert.equal(previousSession(state, wrong, 'two'), undefined)
  }
})
test('unknown turn ownership, revoked sources or changed permissions prevent native reuse', () => {
  for (const invalidate of [
    ({ session }) => delete session.turnIds,
    ({ session }) => (session.sources = ['revoked']),
    ({ session }) => (session.root = 'B'),
    ({ last }) => (last.contextKey = 'new'),
    ({ session }) => (session.status = 'interrupted'),
    ({ state, session }) =>
      state.jobs.unshift({ id: 'fork', sessions: [{ ...session, resumedFrom: 'first' }] }),
  ]) {
    const data = fixture()
    invalidate(data)
    assert.equal(previousSession(data.state, data.last, 'two'), undefined)
    assert.match(JSON.stringify(roleTrail(data.state, data.last, 'two')), /role two result/)
  }
})
test('archived role resumes only at the recorded tip and each execution reads only its own turns', async () => {
  for (const mode of ['resume', 'changed', 'failure']) {
    const { state, last, session } = fixture()
    const calls = []
    const server = {
      async rpc(method) {
        calls.push(method)
        if (method === 'thread/turns/list')
          return { data: [{ id: mode === 'changed' ? 'other' : 't2', status: 'completed' }] }
        if (method === 'thread/resume' && mode === 'failure') throw Error('unsupported')
        return { thread: { id: method === 'thread/start' ? 'fresh' : 'tf' } }
      },
      async turn(p, signal, start) {
        assert.equal(p.sandboxPolicy.type, 'readOnly')
        if (mode === 'resume') assert.doesNotMatch(p.input[0].text, /role two result/)
        else assert.match(p.input[0].text, /role two result/)
        start('t3')
        return {}
      },
      async close() {},
    }
    let saved
    const signal = new AbortController().signal
    const pool = taskSessions(
      last,
      last.directory,
      (r) => (saved = r),
      () => server,
      signal,
      undefined,
      undefined,
      (actor) => ({
        root: 'A',
        sources: [],
        previous: previousSession(state, last, actor),
        trail: roleTrail(state, last, actor),
      }),
    )
    try {
      await pool.run({ role: { id: 'two' }, prompt: 'implement', cwd: last.directory }, signal)
    } finally {
      await pool.close()
    }
    assert.equal(saved.threadId, mode === 'resume' ? 'tf' : 'fresh')
    assert.equal(saved.continuity, mode === 'resume' ? 'resume' : 'summary')
    assert.equal(calls.includes('thread/resume'), mode !== 'changed')
    if (mode === 'failure') assert.equal(calls.filter((x) => x === 'thread/archive').length, 2)
    const rpc = async (_, p) =>
      p.cursor ? { data: [{ id: 't2' }, { id: 't1' }] } : { data: [{ id: 't3' }], nextCursor: 'older' }
    for (const record of [session, saved]) {
      const page = await executionTurns(rpc, record)
      assert.deepEqual(
        page.data.map((x) => x.id),
        record.turnIds.toReversed(),
      )
      assert.equal(page.nextCursor, null)
    }
  }
})

test('queued handoffs share role state in execution order even when the same manager issued both', () => {
  const { state, first, middle, last } = fixture()
  delete last.followUp
  last.addedTo = first.id
  linkExecution(state.jobs, last)
  assert.equal(last.addedTo, first.id)
  assert.equal(last.contextParent, middle.id)
  assert.equal(previousSession(state, last, 'two').source, first.id)
  assert.deepEqual(branch(state.jobs, first, [], 'o'), [first, middle, last])
})

test('elapsed time follows real turn progress, ignores duplicates, stops once and respects a hard limit', async (t) => {
  const { progressTimer } = await import('../plugins/codex-council/lib/progress.mjs')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const idle = 30 * 60000
  const tick = () => t.mock.timers.tick(idle - 1)
  const timer = progressTimer()
  tick()
  const event = { item: { id: '1', type: 'commandExecution' } }
  timer.observe('item/completed', event)
  tick()
  assert.equal(timer.signal.aborted, false)
  timer.observe('item/completed', event)
  timer.observe('thread/tokenUsage/updated', {})
  timer.observe('item/agentMessage/delta', { delta: ' ' })
  t.mock.timers.tick(1)
  assert.equal(timer.signal.reason.code, 'TURN_IDLE')
  const cap = progressTimer({ idle, limit: 2 * idle })
  tick()
  cap.observe('item/agentMessage/delta', { delta: 'working' })
  tick()
  cap.observe('item/commandExecution/outputDelta', { delta: 'more work' })
  t.mock.timers.tick(2)
  assert.equal(cap.signal.reason.code, 'TURN_LIMIT')
  const cancelled = progressTimer()
  cancelled.stop()
  t.mock.timers.tick(99 * idle)
  assert.equal(cancelled.signal.aborted, false)
})

test('a confirmed interrupted tip resumes with a single model notice; strict recovery rejects a changed tip', async () => {
  for (const mode of ['archived', 'unlocked', 'stale']) {
    const stale = mode === 'stale'
    const { state, first, last, session } = fixture()
    first.status = 'blocked'
    if (mode === 'unlocked') {
      first.status = 'failed'
      first.recoverable = true
      session.status = 'interrupted'
      assert.equal(previousSession(state, last, 'two'), undefined)
    }
    first.sessionScope = last.sessionScope = 'same'
    last.contextKey = 'different models'
    last.resumeOf = first.id
    session.config = ['old', 'high']
    const turns = []
    const server = {
      async rpc(method) {
        assert.notEqual(method, 'thread/start')
        if (mode === 'unlocked') assert.notEqual(method, 'thread/unarchive')
        if (method === 'thread/turns/list')
          return { data: [{ id: stale ? 'unexpected' : 't2', status: 'interrupted' }] }
        return { thread: { id: 'tf' } }
      },
      async turn(p, signal, start) {
        turns.push(p)
        start('t' + (turns.length + 2))
        return {}
      },
      async close() {},
    }
    const signal = new AbortController().signal
    const pool = taskSessions(
      last,
      last.directory,
      () => {},
      () => server,
      signal,
      undefined,
      undefined,
      (actor) => ({ root: 'A', sources: [], strict: true, previous: previousSession(state, last, actor) }),
    )
    const run = () =>
      pool.run(
        { role: { id: 'two', model: 'new', effort: 'medium' }, prompt: 'continue', cwd: last.directory },
        signal,
      )
    try {
      if (stale) {
        await assert.rejects(run, /其他轮次/)
        continue
      }
      await run()
      await run()
      assert.equal(turns[0].threadId, 'tf')
      assert.match(turns[0].input[0].text, /岗位知会.*new/)
      assert.doesNotMatch(turns[1].input[0].text, /岗位知会/)
    } finally {
      await pool.close()
    }
  }
})

test('Codex → dsh → Codex resumes only this role and brings the intervening evidence', async () => {
  const { state, first, middle, last, session } = fixture()
  for (const job of [first, middle, last]) job.sessionScope = 'same-rights'
  middle.snapshot = [{ id: 'two', agent: 'dsh' }]
  middle.contextKey = 'dsh'
  middle.sessions = [{ ...session, agent: 'dsh', threadId: 'deep', turns: 1, turnIds: ['d1'] }]
  middle.steps.push({
    phase: 'work',
    status: 'blocked',
    actor: 'two',
    summary: 'migrated in dsh',
    evidence: { source: 'abc123', verified: '12 tests', gaps: 'pending GPU' },
  })
  middle.dialogue = [
    { actor: 'one', text: 'private-one', status: 'answered' },
    { actor: 'two', text: 'hold deployment', status: 'answered' },
  ]
  assert.equal(previousSession(state, middle, 'two'), undefined)
  assert.match(JSON.stringify(roleTrail(state, middle, 'two')), /role two result/)
  const handoff = previousSession(state, last, 'two')
  assert.equal(handoff.source, first.id)
  let received
  const server = {
    async rpc(method, params) {
      assert.notEqual(method, 'thread/start')
      assert.equal(params.threadId, 'tf')
      if (method === 'thread/turns/list') return { data: [{ id: 't2', status: 'completed' }] }
      return { thread: { id: 'tf' } }
    },
    async turn(p, _, start) {
      received = p.input[0].text
      start('t3')
      return {}
    },
    async close() {},
  }
  const signal = AbortSignal.timeout(4000)
  const pool = taskSessions(
    last,
    last.directory,
    undefined,
    () => server,
    signal,
    undefined,
    undefined,
    (actor) => ({
      root: 'A',
      sources: [],
      previous: handoff,
      trail: roleTrail(state, last, actor),
      messages: roleTrail(state, last, actor, handoff.source),
    }),
  )
  try {
    await pool.run({ role: { id: 'two' }, prompt: 'continue', cwd: last.directory }, signal)
  } finally {
    await pool.close()
  }
  for (const fragment of ['migrated in dsh', 'abc123', '12 tests', 'pending GPU', 'hold deployment'])
    assert.ok(received.includes(fragment))
  assert.doesNotMatch(received, /private-one|unrelated|role two result|confidential/)
  assert.equal(previousSession(state, { ...last, requireThread: 'two' }, 'two'), undefined)
  middle.sessions[0].sources = ['revoked']
  assert.equal(previousSession(state, last, 'two'), undefined)
  middle.sessions[0].sources = []
  middle.sessionScope = 'other'
  assert.equal(previousSession(state, last, 'two'), undefined)
})

test('only a matching organization prerequisite changes project status, without changing the execution receipt', async () => {
  const { preparationFor } = await import('../plugins/codex-council/lib/lineage.mjs')
  const { timeline, projectBuckets } = await import('../ui/history.mjs')
  const { trayRows } = await import('../ui/tray.mjs')
  const o = { id: 'o', roles: [{ id: 'ceo', title: '负责人' }] }
  const work = {
    id: 'first',
    org: 'o',
    project: 'p',
    status: 'blocked',
    kind: 'work',
    goal: '演示',
    steps: [],
    prerequisite: { actor: 'ceo', decisionRun: 'audit' },
  }
  const audit = {
    id: 'audit',
    org: 'o',
    kind: 'audit',
    status: 'queued',
    origin: work.id,
    prepares: work.id,
    administrator: 'ceo',
    goal: '增岗',
  }
  for (const change of [
    { org: 'other' },
    { origin: 'other' },
    { prepares: 'other' },
    { administrator: 'other' },
    { kind: 'work' },
    { id: 'other' },
  ])
    assert.equal(preparationFor([work, { ...audit, ...change }], work), undefined)
  assert.equal(preparationFor([work], work), undefined)
  const jobs = [work, audit]
  for (const [status, state, canStop] of [
    ['queued', 'waiting', true],
    ['running', 'active', true],
    ['stopping', 'active', false],
    ['interrupted', 'blocked', false],
    ['canceled', 'idle', false],
    ['failed', 'blocked', false],
    ['done', 'blocked', false],
  ]) {
    audit.status = status
    const rows = timeline(o, jobs)
    const group = projectBuckets(rows).find((x) => x.id === 'p')
    assert.equal(group.entries[0].state, state, status)
    assert.equal(group.entries[0].preparation.stoppable, canStop, status)
    assert.equal(group.entries[0].target, work)
    assert.equal(work.status, 'blocked')
    if (status === 'running')
      assert.deepEqual(
        trayRows(o, jobs, { groups: [], proposals: [] }).map((r) => [r.job, r.section]),
        [['first', 'running']],
      )
  }
})
