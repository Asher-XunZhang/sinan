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
