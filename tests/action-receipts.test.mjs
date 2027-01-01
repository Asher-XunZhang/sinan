import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change, claim, finish } from '../plugins/codex-council/lib/domain.mjs'
import { modelCatalog } from '../plugins/codex-council/lib/templates.mjs'
import { streamsFor } from '../plugins/codex-council/lib/replies.mjs'
import { executors } from '../plugins/codex-council/lib/relations.mjs'
import { requestBroker } from '../plugins/codex-council/lib/requests.mjs'
import { identifyAction } from '../plugins/codex-council/lib/action-receipts.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-receipt-')))
  const cleanup = new AsyncDisposableStack()
  t.after(() => cleanup.disposeAsync())
  cleanup.defer(() => rmSync(home, { recursive: true, force: true }))
  const models = modelCatalog()
  const db = openStore(home, models)
  const org = db.read().orgs[0]
  const scope = { org: org.id, rev: org.rev }
  const act = (a) => db.update((s) => change(s, { ...scope, ...a }, models))
  const project = act({
    type: 'project',
    name: '检查',
    directory: home,
    owner: org.roles[4].id,
    goal: '核对账单',
  })
  scope.rev = db.read().orgs[0].rev
  return { home, db, scope, models, org, act, project, cleanup }
}

// Bind to an isolated SQLite store and the repository's deterministic app-server.
async function service(cleanup, home, cli = fileURLToPath(new URL('role-cli.mjs', import.meta.url))) {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  const url = 'http://127.0.0.1:' + port
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../plugins/codex-council/council.mjs', import.meta.url)), 'serve'],
    {
      env: {
        ...process.env,
        COUNCIL_PORT: String(port),
        COUNCIL_HOME: home,
        COUNCIL_CODEX: cli,
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  )
  const closed = once(child, 'exit')
  async function stop() {
    if (child.exitCode == null && child.signalCode == null) child.kill()
    await closed
  }
  cleanup.defer(stop)
  const ready = await Promise.race([once(child.stdout, 'data'), closed])
  assert.equal(String(ready[0]).trim(), url)
  const request = (path, body, headers) =>
    fetch(url + '/api/' + path, {
      headers: { 'x-council': '1', ...headers },
      signal: AbortSignal.timeout(5000),
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    })
  async function post(a, status = 200) {
    const r = await request('action', a)
    const data = await r.json()
    assert.equal(r.status, status, data.error)
    return data
  }
  async function state() {
    return (await request('state')).json()
  }
  return { stop, post, state, request }
}

test('office submission commits once, including concurrent replay, lost reply and restart', async (t) => {
  const { home, scope, org, db, cleanup } = fixture(t)
  db.close()
  const api = await service(cleanup, home)
  const first = {
    ...scope,
    type: 'roleMessage',
    actor: org.roles[0].id,
    conversation: randomUUID(),
    text: '回执选项测试',
    schedule: { blocking: false },
  }
  const [a, b] = await Promise.all([
    api.post(first),
    api.post(Object.fromEntries(Object.entries(first).reverse())),
  ])
  assert.equal(a.result, b.result)
  assert.equal((await api.state()).orgs[0].dialogue.length, 1)
  const conflict = await api.post({ ...first, text: '另一项任务' }, 409)
  assert.equal(conflict.code, 'ACTION_CONFLICT')
  await api.stop()
  const reopened = await service(cleanup, home)
  const loaded = await reopened.state()
  assert.equal(loaded.actionReceipts.find((x) => x.conversation === first.conversation).result, a.result)
  const replay = await reopened.post(first)
  assert.equal(replay.result, a.result)
  assert.equal(replay.receipt.replayed, true)
  assert.equal(replay.state.seq, loaded.seq)
  const follow = { ...first, operationId: randomUUID(), followUp: false }
  delete follow.schedule
  const next = await reopened.post(follow)
  assert.notEqual(next.result, a.result)
  assert.equal(next.state.orgs[0].dialogue.length, 2)
})

test('operation identity checks target, revision and payload independently of state seq', async (t) => {
  const { home, scope, db, cleanup } = fixture(t)
  db.close()
  const api = await service(cleanup, home)
  const action = { ...scope, type: 'rename', operationId: randomUUID(), name: '交付前核对' }
  const a = await api.post(action)
  for (const patch of [
    { rev: scope.rev + 1 },
    { type: 'cancel', id: 'wrong' },
    { org: 'wrong' },
    { name: '另一个请求' },
  ]) {
    const r = await api.post({ ...action, ...patch }, 409)
    assert.equal(r.code, 'ACTION_CONFLICT')
  }
  const b = await api.post(action)
  assert.equal(a.result, b.result)
  assert.equal(a.state.seq, b.state.seq)
  const s = await api.request('state')
  assert.equal(s.headers.get('etag'), '"' + b.state.seq + '"')
  assert.equal(
    (await api.request('state', undefined, { 'If-None-Match': s.headers.get('etag') })).status,
    304,
  )
  assert.deepEqual(await (await api.request('replies', { org: scope.org })).json(), {
    frames: [],
    seq: b.state.seq,
  })
})

for (const busy of [false, true])
  test('first resume snapshot and restart: ' + (busy ? 'queued' : 'running'), async (t) => {
    const { home, db, scope, act, project, cleanup } = fixture(t)
    const old = act({ type: 'run', id: project })
    db.update((s) => {
      const job = claim(s, old)
      job.steps.push({
        phase: 'work',
        actor: job.owner,
        branch: '1',
        attempt: 1,
        status: 'done',
        summary: 'A',
        evidence: { source: 'v1', verified: 'A完成' },
      })
      finish(s, old, 'failed', 'B 执行失败')
    })
    if (busy) {
      const lock = act({ type: 'run', id: project })
      db.update((s) => claim(s, lock))
    }
    db.close()
    const api = await service(cleanup, home)
    const action = { ...scope, type: 'resumeWork', id: old, operationId: randomUUID() }
    const { state, result } = await api.post(action)
    const next = state.jobs.find((j) => j.id === result)
    assert.equal(next.resumeOf, old)
    assert.equal(next.conversationRoot, old)
    assert.equal(next.status, busy ? 'queued' : 'running')
    if (busy) assert.equal(next.waitingReason, '等待同一工作目录释放')
    assert.equal((await api.post(action)).result, result)
    const refused = await api.post({ ...action, operationId: randomUUID() }, 400)
    assert.equal(refused.error, '已有续接记录，请查看最新执行。')
    const cancel = { ...scope, type: 'cancel', id: result, operationId: randomUUID() }
    const stopped = await api.post(cancel)
    assert.equal(stopped.state.jobs.find((j) => j.id === result).status, busy ? 'canceled' : 'stopping')
    await api.stop()
    const reopened = await service(cleanup, home)
    const loaded = await reopened.state()
    assert.equal(loaded.jobs.filter((j) => j.resumeOf === old).length, 1)
    const original = loaded.jobs.find((j) => j.id === old)
    assert.equal(original.status, 'failed')
    assert.equal(original.message, 'B 执行失败')
    assert.equal(original.steps[0].evidence.verified, 'A完成')
    assert.equal(loaded.actionReceipts.find((x) => x.operationId === action.operationId).result, result)
    assert.equal((await reopened.post(cancel)).receipt.replayed, true)
  })

for (const scenario of [
  'confirmed',
  'unknown tool',
  'changed delivery',
  'changed criteria',
  'changed contract',
  'changed during retry',
  'wrong turn',
  'revoked',
  'unconfirmed',
  'waiting',
  'second timeout',
  'stale result',
  'canceled',
]) {
  test('review interruption through scheduler: ' + scenario, async (t) => {
    const { db, home, act, project, models, cleanup } = fixture(t)
    const id = act({ type: 'run', id: project })
    const job = (s) => s.jobs.find((j) => j.id === id)
    let calls = 0
    const q = scheduler(
      db,
      home,
      async (spec, signal, notify) => {
        if (spec.phase === 'criteria')
          return {
            criteria: Object.fromEntries(
              Object.keys(spec.outputSchema.properties.criteria.properties).map((k) => [
                k,
                { test: '验收 ' + k, required: true },
              ]),
            ),
          }
        if (spec.phase === 'reflect') return { entries: [] }
        if (spec.phase !== 'review')
          return { status: 'done', summary: '成品 v1', evidence: { source: 'v1', verified: '已检查' } }
        const n = ++calls
        const threadId = 'thread',
          turnId = 'turn' + n
        db.update((s) => {
          job(s).sessions = [
            { actor: spec.role.id, threadId, turnIds: n === 1 ? [turnId] : ['turn1', turnId] },
          ]
        })
        notify({ threadId, turnId: scenario === 'wrong turn' ? 'other' : turnId })
        spec.onUsage({ threadId, turnId, tokens: 11 })
        spec.onUsage({ threadId, turnId, tokens: 11 })
        if (n === 1) {
          if (scenario === 'unknown tool')
            spec.onOperation({ id: 'tool1', type: 'mcpToolCall' }, 'item/started')
          if (scenario === 'changed delivery')
            db.update((s) => (job(s).steps.find((x) => x.phase === 'work').evidence.source = 'v2'))
          if (scenario === 'changed criteria')
            db.update((s) =>
              job(s).steps.push({
                phase: 'criteria',
                branch: job(s).live[0].branch,
                subject: job(s).owner,
                criteria: { entry: { test: '新条件' } },
              }),
            )
          if (scenario === 'changed contract')
            writeFileSync(
              join(home, 'sinan.harness.json'),
              JSON.stringify({ version: 1, checks: { entry: '必须从入口验证' } }),
            )
          if (scenario === 'revoked') db.update((s) => (s.projects[0].review = 'none'))
          if (scenario === 'canceled') {
            act({ type: 'cancel', id })
            q.cancel(id)
          }
        }
        if (n === 2 && scenario === 'changed during retry')
          db.update((s) => (job(s).steps.find((x) => x.phase === 'work').evidence.source = 'v2'))
        if (n === 1 || scenario === 'second timeout')
          throw Object.assign(Error('idle timeout'), {
            code: 'TURN_IDLE',
            threadId,
            turnId,
            confirmed: scenario !== 'unconfirmed',
            waiting: scenario === 'waiting',
          })
        return {
          status: scenario === 'stale result' ? 'done' : 'blocked',
          summary: '第二轮结论',
          returnForCorrection: false,
          checks: { mode: 'targeted', method: '复算', verified: '复测', gaps: '' },
          threadId,
          turnId: scenario === 'stale result' ? 'turn1' : turnId,
          tokens: 11,
        }
      },
      models,
    )
    cleanup.defer(async () => {
      await q.stop()
      db.close()
    })
    q.tick()
    for (let i = 0; i < 500 && !job(db.read()).ended; i++) await sleep(5)
    const j = job(db.read())
    assert.ok(j.ended, j.message)
    const retried = ['confirmed', 'second timeout', 'stale result', 'changed during retry'].includes(
      scenario,
    )
    assert.equal(calls, retried ? 2 : 1, j.message)
    assert.equal(j.recoveries?.length ?? 0, retried ? 1 : 0)
    const decisions = j.steps.filter((x) => x.phase === 'review')
    assert.equal(decisions.length, scenario === 'confirmed' ? 1 : 0)
    const reason = {
      'changed criteria': '交付版本或验收条件已变化，复核结果待核实。',
      'changed delivery': '交付版本或验收条件已变化，复核结果待核实。',
      'changed during retry': '交付版本或验收条件已变化，复核结果待核实。',
      'changed contract': '项目验收约定已变化，未自动续接。',
      'unknown tool': '原轮次存在未核实的操作结果，未自动续接。',
      'stale result': '复核轮次不匹配，结果待核实。',
      'wrong turn': '复核轮次不匹配，结果待核实。',
      revoked: '项目或权限已变化，复核结果待核实。',
      'second timeout': 'idle timeout',
      unconfirmed: 'idle timeout',
      waiting: 'idle timeout',
    }[scenario]
    if (reason) assert.equal(j.failures.find((x) => x.phase === 'review')?.reason, reason)
    assert.equal(j.status, scenario === 'canceled' ? 'canceled' : 'blocked')
    if (scenario === 'confirmed') {
      assert.equal(decisions[0].turnId, 'turn2')
      assert.equal(decisions[0].status, 'blocked')
      assert.equal(j.recoveries[0].turnId, 'turn1')
      assert.equal(j.recoveries[0].retryTurnId, 'turn2')
      assert.equal(j.recoveries[0].subject, j.owner)
      assert.deepEqual(
        j.pendingUsage.map((x) => [x.turnId, x.tokens]),
        [['turn1', 11]],
      )
    }
  })
}

test('downstream waits through failed and in-progress recovery, consumes the signed delivery once', async (t) => {
  const { db, home, act, project, models, org, cleanup } = fixture(t)
  const old = act({ type: 'run', id: project })
  const reviewer = org.roles[1].id
  const child = act({
    type: 'run',
    id: project,
    owner: org.roles[5].id,
    after: old,
    reviewer,
    goal: '下游',
  })
  const job = (id) => db.read().jobs.find((x) => x.id === id)
  const gate = Promise.withResolvers()
  let started = 0
  async function until(check) {
    for (let i = 0; i < 500 && !check(); i++) await sleep(5)
    assert.ok(check())
  }
  const q = scheduler(
    db,
    home,
    async (spec) => {
      if (spec.phase === 'reflect') return { entries: [] }
      if (spec.phase === 'work' && spec.jobId === child) started++
      if (spec.phase === 'review' && spec.jobId !== child) {
        if (spec.jobId !== old) await gate.promise
        const pass = spec.jobId !== old
        return {
          status: pass ? 'done' : 'blocked',
          summary: pass ? '签收 v2' : '缺依据 v1',
          checks: { mode: 'full', method: '复算', verified: pass ? '正确 v2' : '缺依据 v1', gaps: '' },
        }
      }
      return {
        status: 'done',
        summary: '核算',
        evidence: { source: spec.jobId === old ? 'v1' : 'v2', verified: '导出结果' },
      }
    },
    models,
  )
  cleanup.defer(async () => {
    gate.resolve()
    await q.stop()
    db.close()
  })
  q.tick()
  await until(() => job(old).ended)
  assert.equal(job(old).status, 'blocked')
  assert.equal(job(child).status, 'queued')
  assert.equal(started, 0)
  const next = act({ type: 'resumeWork', id: old, reviewer })
  q.tick()
  await until(() => job(next).live?.some((x) => x.phase === 'review'))
  assert.equal(job(child).dependency.id, next)
  assert.equal(job(child).status, 'queued')
  assert.equal(started, 0)
  assert.throws(() => db.update((s) => claim(s, child)), { message: '上游验收或交付条件不满足。' })
  gate.resolve()
  await until(() => job(child).ended)
  assert.equal(started, 1)
  assert.equal(job(child).status, 'done', job(child).message)
  assert.equal(job(child).acceptedInput.id, next)
  assert.equal(
    job(child).acceptedInput.records.find((x) => x.phase === 'review').checks.verified,
    '正确 v2',
  )
  assert.equal(job(old).steps.find((x) => x.phase === 'work').evidence.source, 'v1')
})

test('a rejected mutation leaves no action row and legacy conversation replies remain usable', async (t) => {
  const { db, home, org, scope, cleanup } = fixture(t)
  const conversation = randomUUID()
  db.update(
    (s) =>
      (s.orgs[0].dialogue = [
        {
          id: 'old',
          actor: org.roles[0].id,
          conversation,
          text: '旧记录',
          status: 'answered',
          kind: 'message',
          at: 1,
        },
      ]),
  )
  db.close()
  const api = await service(cleanup, home)
  const a = { ...scope, type: 'roleMessage', actor: org.roles[0].id, conversation, text: '回执选项测试' }
  await api.post({ ...a, schedule: {} }, 409)
  const follow = { ...a, followUp: false }
  const invalid = { ...follow, operationId: randomUUID(), text: '' }
  const rejected = await api.post(invalid, 400)
  assert.equal(rejected.error, '请填写 1 至 4000 个字符。')
  assert.deepEqual((await api.state()).actionReceipts, [])
  const fresh = await api.post(follow)
  assert.equal(fresh.state.orgs[0].dialogue.length, 2)
  const independent = await api.post({ ...follow, operationId: invalid.operationId })
  assert.equal(independent.state.orgs[0].dialogue.length, 3)
  assert.notEqual(fresh.result, independent.result)
})

test('replaying a confirmed choice does not trigger a second question or leak answers into receipts', async (t) => {
  const { db, home, scope, org, cleanup } = fixture(t)
  db.close()
  const api = await service(cleanup, home)
  const conversation = randomUUID()
  const first = await api.post({
    ...scope,
    type: 'roleMessage',
    conversation,
    actor: org.roles[0].id,
    text: '回执选项测试',
    operationId: randomUUID(),
    schedule: {},
  })
  let original
  for (let i = 0; i < 100; i++) {
    original = (await api.state()).orgs[0].dialogue.find((x) => x.id === first.result)
    if (original.status === 'confirming') break
    await sleep(10)
  }
  assert.equal(original.status, 'confirming', original.error)
  const confirm = {
    ...scope,
    type: 'confirmMessage',
    id: first.result,
    allow: true,
    values: ['测试回答'],
    operationId: randomUUID(),
  }
  const wrong = await api.post({ ...confirm, editVersion: 17 }, 400)
  assert.equal(wrong.error, '待确认内容已更新，请核对后重试。')
  const ack = await api.post(confirm)
  assert.deepEqual(
    [ack.receipt.actor, ack.receipt.conversation, ack.receipt.threadId, ack.receipt.turnId],
    [original.actor, original.conversation, original.responseTurn.threadId, original.responseTurn.turnId],
  )
  const replay = await api.post(confirm)
  assert.equal(replay.result.id, ack.result.id)
  assert.equal(replay.state.orgs[0].dialogue.filter((x) => x.responseTo === first.result).length, 1)
  assert.ok(!JSON.stringify(replay.state.actionReceipts).includes('测试回答'))
  assert.equal((await api.post({ ...confirm, allow: false }, 409)).code, 'ACTION_CONFLICT')
})

// Speak the real app-server stdio protocol. Only the provider and the first
// idle interval are replaced. Complete both turns twice in either order.
async function replayProvider(oldFirst) {
  const { createInterface } = await import('node:readline')
  const send = (x) => console.log(JSON.stringify(x))
  const threadId = 'review-thread'
  let calls = 0
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line)
    if (id === undefined) continue
    function complete(turn, status, items = []) {
      send({ method: 'turn/completed', params: { threadId, turn: { id: turn, status, items } } })
    }
    if (method === 'thread/start') send({ id, result: { thread: { id: threadId } } })
    else if (method === 'turn/start') {
      const turnId = 'turn' + ++calls
      send({ id, result: { turn: { id: turnId } } })
      if (calls !== 2) continue
      for (const turn of oldFirst ? [1, 1, 2, 2] : [2, 2, 1, 1]) {
        const text = JSON.stringify({
          summary: turn === 1 ? '旧版误放行' : '当前退回',
          status: turn === 1 ? 'done' : 'blocked',
          returnForCorrection: false,
          checks: { mode: 'full', method: '复算', verified: '实测', gaps: '' },
        })
        send({
          method: 'item/agentMessage/delta',
          params: { threadId, turnId: 'turn' + turn, itemId: 'item' + turn, delta: text },
        })
        complete('turn' + turn, 'completed', [{ type: 'agentMessage', phase: 'final_answer', text }])
      }
    } else {
      send({ id, result: {} })
      if (method === 'turn/interrupt') complete(params.turnId, 'interrupted')
    }
  }
}
for (const oldFirst of [true, false])
  test('app-server duplicate review events, old arrives ' + (oldFirst ? 'first' : 'last'), async (t) => {
    const { home, db, act, project, scope, models, cleanup } = fixture(t)
    const path = join(home, 'replay.mjs')
    writeFileSync(path, 'await (' + replayProvider.toString() + ')(' + oldFirst + ')')
    const prior = process.env.COUNCIL_CODEX
    process.env.COUNCIL_CODEX = path
    const timer = globalThis.setTimeout
    let armed = true
    t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
      if (armed && ms === 30 * 60000) {
        armed = false
        return timer(fn, 25, ...args)
      }
      return timer(fn, ms, ...args)
    })
    const id = act({ type: 'run', id: project })
    const frames = []
    const release = streamsFor(db).listen(scope.org, (x) => frames.push(x))
    const q = scheduler(
      db,
      home,
      async (spec, signal, notify, native) => {
        if (spec.phase === 'review') return native()
        if (spec.phase === 'reflect') return { entries: [] }
        return { status: 'done', summary: '完成' }
      },
      models,
    )
    cleanup.defer(async () => {
      if (prior === undefined) delete process.env.COUNCIL_CODEX
      else process.env.COUNCIL_CODEX = prior
      release()
      await q.stop()
      db.close()
    })
    q.tick()
    const job = () => db.read().jobs.find((x) => x.id === id)
    for (let i = 0; i < 500 && !job().ended; i++) await sleep(10)
    const j = job()
    assert.equal(j.status, 'blocked', j.message)
    assert.deepEqual(j.sessions[0].turnIds, ['turn1', 'turn2'])
    const [retry] = j.recoveries
    assert.notEqual(retry.callId, retry.retryCallId)
    assert.deepEqual(
      frames.filter((x) => x.phase === 'review' && x.done).map((x) => x.id),
      ['stage-' + retry.callId, 'stage-' + retry.retryCallId],
    )
    const reviews = j.steps.filter((x) => x.phase === 'review')
    assert.deepEqual(
      reviews.map((x) => [x.status, x.turnId, x.summary]),
      [['blocked', 'turn2', '当前退回']],
    )
    const texts = frames.filter((f) => f.phase === 'review' && !f.done)
    assert.deepEqual(
      texts.map((f) => [f.job, f.actor, f.branch, f.attempt, f.threadId, f.turnId, f.text]),
      [[id, reviews[0].actor, reviews[0].branch, 1, 'review-thread', 'turn2', '当前退回']],
    )
    assert.ok(frames.some((f) => f.done && f.id === texts[0].id))
    const leftover = []
    streamsFor(db).listen(scope.org, (x) => leftover.push(x))()
    assert.deepEqual(leftover, [])
  })

test('native answer validates first, interrupted settlement stays unknown after restart', async (t) => {
  const { db, scope, home, act, project, cleanup } = fixture(t)
  const job = act({ type: 'run', id: project })
  const threadId = 't',
    turnId = 'current'
  const actor = db.update((s) => {
    const j = claim(s, job)
    j.live = [{ phase: 'work', actor: j.owner, threadId, turnId }]
    return j.owner
  })
  const broker = requestBroker(db)
  const pending = broker.request(
    job,
    actor,
    {
      method: 'item/tool/requestUserInput',
      params: { threadId, turnId, questions: [{ id: 'choice', question: '选择哪项？' }] },
    },
    new AbortController().signal,
  )
  const answer = {
    ...scope,
    job,
    id: broker.list()[0].id,
    operationId: randomUUID(),
    type: 'respond',
    turnId,
    allow: true,
    values: ['保留原版'],
  }
  const op = identifyAction(db, answer)
  const reserve = (target) => {
    Object.assign(op.identity, target)
    db.update(() => {}, { ...op, status: 'unknown' })
  }
  assert.throws(() => broker.answer({ ...answer, turnId: 'stale' }, reserve), {
    message: '任务或执行轮次已变化，请核对当前请求。',
  })
  assert.throws(() => broker.answer({ ...answer, values: [] }, reserve), { message: '请回答所有问题。' })
  assert.equal(db.actionReceipts().length, 0)
  broker.answer(answer, reserve)
  assert.deepEqual((await pending).answers.choice.answers, ['保留原版'])
  db.close()
  const api = await service(cleanup, home)
  const old = await api.state()
  const receipt = old.actionReceipts[0]
  assert.deepEqual(
    [receipt.actor, receipt.threadId, receipt.turnId, receipt.status],
    [actor, threadId, turnId, 'unknown'],
  )
  const replay = await api.post(answer, 409)
  assert.equal(replay.code, 'ACTION_UNKNOWN')
  assert.equal((await api.state()).seq, old.seq)
  assert.equal(old.jobs[0].status, 'interrupted')
})

test('SQLite rolls back a duplicate receipt and its state change in the same transaction', (t) => {
  const { db, scope, cleanup } = fixture(t)
  cleanup.defer(() => db.close())
  const action = { ...scope, type: 'rename', name: '新组织', operationId: randomUUID() }
  const op = identifyAction(db, action)
  db.update((s) => change(s, action), op)
  const seq = db.read().seq
  assert.throws(
    () =>
      db.update((s) => {
        s.orgs[0].name = '未提交'
      }, op),
    (e) =>
      e.code === 'ERR_SQLITE_ERROR' &&
      e.message.includes('UNIQUE constraint failed: action_receipts.operation'),
  )
  assert.equal(db.read().seq, seq)
  assert.equal(db.read().orgs[0].name, '新组织')
  assert.equal(db.actionReceipts().length, 1)
})

test('HTTP streaming and desktop polling share one pending message, withdrawal closes both', async (t) => {
  const { db, home, org, scope, cleanup } = fixture(t)
  db.close()
  writeFileSync(join(home, 'qa-turn-stream-check'), '')
  const api = await service(cleanup, home)
  const response = await api.request('replies', { org: scope.org, stream: true })
  assert.equal(response.headers.get('content-type'), 'application/x-ndjson; charset=utf-8')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  cleanup.defer(() => reader.cancel())
  let pending = ''
  async function frame() {
    while (!pending.includes('\n')) {
      const part = await reader.read()
      assert.equal(part.done, false)
      pending += part.value
    }
    const split = pending.indexOf('\n')
    const item = JSON.parse(pending.slice(0, split))
    pending = pending.slice(split + 1)
    return item
  }
  const { result } = await api.post({
    ...scope,
    type: 'roleMessage',
    conversation: randomUUID(),
    actor: org.roles[0].id,
    text: '进展如何？',
    schedule: {},
    operationId: randomUUID(),
  })
  const first = await frame()
  assert.deepEqual(
    [first.org, first.actor, first.parent, first.item, first.text],
    [scope.org, org.roles[0].id, result, 'announced', '正在核对项目目录'],
  )
  const poll = async () => (await api.request('replies', { org: scope.org })).json()
  const state = await api.state()
  assert.equal(first.turnId, state.orgs[0].dialogue[0].responseTurn.turnId)
  assert.deepEqual(await poll(), { frames: [first], seq: state.seq })
  const canceled = await api.post({ ...scope, type: 'withdraw', id: result, operationId: randomUUID() })
  assert.equal(canceled.state.orgs[0].dialogue[0].status, 'canceled')
  const end = await frame()
  assert.deepEqual([end.id, end.done], [first.id, true])
  const closed = await frame()
  assert.deepEqual([closed.id, closed.done], [result, true])
  assert.deepEqual((await poll()).frames, [])
})

// Run the HTTP service with a deterministic stdio peer. Only a real answer to
// the outstanding RPC can produce an entry in the delivery log.
async function approvalProvider(worker, log, hold) {
  const { createInterface } = await import('node:readline')
  const { appendFileSync, readFileSync, writeFileSync, existsSync } = await import('node:fs')
  async function gate(phase) {
    if (hold !== phase || existsSync(log + '.release')) return
    writeFileSync(log + '.waiting', phase)
    while (!existsSync(log + '.release')) await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const { randomUUID } = await import('node:crypto')
  const send = (value) => console.log(JSON.stringify(value))
  let work
  const complete = (threadId, turnId, result) =>
    send({
      method: 'turn/completed',
      params: {
        threadId,
        turn: {
          id: turnId,
          status: 'completed',
          items: [{ type: 'agentMessage', phase: 'final_answer', text: JSON.stringify(result) }],
        },
      },
    })
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params: p, result } = JSON.parse(line)
    if (id === undefined) continue
    if (!method && id === 'approval') {
      appendFileSync(log, JSON.stringify(result) + '\n')
      await gate('work')
      complete(work.threadId, work.turnId, {
        status: 'done',
        summary: '审批收到',
        evidence: { source: 'A-work', verified: '原件已核对' },
      })
    } else if (method === 'thread/start') send({ id, result: { thread: { id: randomUUID() } } })
    else if (method === 'thread/turns/list')
      send({
        id,
        result: { data: [{ id: readFileSync(log + '-' + p.threadId, 'utf8'), status: 'interrupted' }] },
      })
    else if (method === 'thread/resume') send({ id, result: { thread: { id: p.threadId } } })
    else if (method === 'turn/start') {
      const turnId = randomUUID()
      writeFileSync(log + '-' + p.threadId, turnId)
      send({ id, result: { turn: { id: turnId } } })
      const fields = p.outputSchema.properties
      if (fields.evidence?.type === 'object') {
        if (p.input[0].text.includes('下游验证')) {
          appendFileSync(log + '.child', '1')
          complete(p.threadId, turnId, { status: 'done', summary: '下游完成' })
          continue
        }
        work = { threadId: p.threadId, turnId }
        send({
          id: 'approval',
          method: 'item/commandExecution/requestApproval',
          params: { ...work, command: 'echo sample' },
        })
      } else {
        if (p.input[0].text.includes('你负责项目验收')) await gate('accept')
        else if (p.input[0].text.includes('你是唯一对接用户的角色')) await gate('report')
        else if (fields.checks) await gate('review')
        complete(p.threadId, turnId, {
          status: 'done',
          summary: '有效结果',
          entries: [],
          checks: { mode: 'full', method: '回放', verified: '审批有效', gaps: '' },
          ...(fields.assignments && {
            assignments: [
              { role: worker, task: '核对账单', parallel: true, write: false, needs: [], after: [] },
            ],
          }),
        })
      }
    } else if (method === 'turn/interrupt') {
      send({ id, result: {} })
      send({
        method: 'turn/completed',
        params: { threadId: p.threadId, turn: { id: p.turnId, status: 'interrupted' } },
      })
    } else send({ id, result: {} })
  }
}

async function waitForState(api, read) {
  let state
  for (let i = 0; i < 250; i++) {
    state = await api.state()
    const value = read(state)
    if (value) return value
    await sleep(10)
  }
  assert.fail(
    JSON.stringify(state.jobs.map(({ status, message, failures }) => ({ status, message, failures }))),
  )
}

async function approvalService(t, parallel = false, { fault, hold, probe } = {}) {
  const { home, db, scope, org, project, act, cleanup } = fixture(t)
  const actor = org.roles[4].id
  act({
    type: 'project',
    id: project,
    name: '检查',
    directory: home,
    goal: '核对账单',
    manager: org.roles[6].id,
    owner: parallel ? 'auto' : actor,
    shared: false,
    members: hold ? [actor, org.roles[5].id] : [actor],
  })
  scope.rev = db.read().orgs[0].rev
  const permissions = {
    ...scope,
    type: 'settings',
    section: 'permissions',
    network: true,
    ask: true,
    projects: [],
    revision: 0,
  }
  act(permissions)
  const link = db
    .read()
    .orgs[0].links.find((l) => l.project === project && l.kind === 'manage' && l.target === actor)
  assert.ok(link)
  db.close()
  // The service holds an exclusive lock while active. Set up the fault
  // on this isolated database before the service opens it.
  if (fault || probe) {
    const sqlite = new DatabaseSync(join(home, 'council.sqlite'))
    try {
      if (probe) sqlite.exec(probe)
      if (fault)
        sqlite.exec(
          fault === 'reserve'
            ? "CREATE TRIGGER fail_reservation BEFORE INSERT ON action_receipts WHEN NEW.operation='probe-fault' AND NOT EXISTS (SELECT 1 FROM action_receipts WHERE operation='barrier') BEGIN SELECT RAISE(ABORT, 'reserve failure'); END"
            : "CREATE TRIGGER fail_settlement BEFORE UPDATE ON action_receipts WHEN json_extract(NEW.data,'$.type')='instanceControl' BEGIN SELECT RAISE(ABORT, 'simulated settlement failure'); END",
        )
    } finally {
      sqlite.close()
    }
  }
  const log = join(home, 'delivered')
  const path = join(home, 'approval.mjs')
  writeFileSync(log, '')
  writeFileSync(
    path,
    'await (' +
      approvalProvider.toString() +
      ')(' +
      JSON.stringify(actor) +
      ',' +
      JSON.stringify(log) +
      ',' +
      JSON.stringify(hold || '') +
      ')',
  )
  const api = await service(cleanup, home, path)
  const release = () => writeFileSync(log + '.release', '')
  if (hold) cleanup.defer(release)
  const { result: job } = await api.post({ ...scope, type: 'run', id: project })
  async function answerFor(job) {
    const { id, actor, threadId, turnId, instanceId } = await waitForState(api, (s) =>
      s.requests.find((x) => x.job === job && x.kind === 'command'),
    )
    return {
      ...scope,
      job,
      id,
      actor,
      threadId,
      turnId,
      instanceId,
      type: 'respond',
      operationId: randomUUID(),
      allow: true,
    }
  }
  const answer = await answerFor(job)
  const deliveries = () =>
    readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((x) => JSON.parse(x).decision)
  return {
    api,
    answer,
    answerFor,
    scope,
    job,
    link,
    permissions,
    deliveries,
    home,
    cleanup,
    path,
    project,
    log,
    release,
    org,
  }
}

for (const mode of [
  'unchanged',
  'revoke',
  'revoke automatic',
  'project off',
  'defaults',
  'legacy',
  'restart',
  'instance',
])
  test('pending approval HTTP: ' + mode, async (t) => {
    const {
      api,
      answer,
      answerFor,
      scope,
      job,
      link,
      permissions,
      deliveries,
      home,
      cleanup,
      path,
      project,
    } = await approvalService(t, mode === 'instance' || mode === 'revoke automatic')
    let valid = answer
    if (mode.startsWith('revoke') || mode === 'project off') {
      const { state } = await api.post(
        mode === 'project off'
          ? { ...permissions, revision: 1, projects: [{ id: project, mode: 'off' }] }
          : { ...scope, type: 'unlink', id: link.id },
      )
      const response = await api.request('action', { ...answer, rev: state.orgs[0].rev })
      const data = await response.json()
      assert.deepEqual([response.status, data.error], [400, '项目或权限已变化，未发送回答。'])
      const after = await api.state()
      assert.equal(after.seq, state.seq)
      assert.ok(after.requests.some((x) => x.id === answer.id))
      assert.ok(!after.actionReceipts.some((x) => x.operationId === answer.operationId))
      await api.post({ ...scope, rev: state.orgs[0].rev, type: 'cancel', id: job })
      await waitForState(api, (s) => s.jobs.find((j) => j.id === job && j.status === 'canceled'))
      assert.deepEqual(deliveries(), [])
      return
    }
    if (mode === 'defaults') await api.post({ ...permissions, revision: 1, network: false })
    if (mode === 'legacy') delete valid.rev
    if (mode === 'restart') {
      await api.post({ ...scope, type: 'cancel', id: job })
      await waitForState(api, (s) => s.jobs.find((x) => x.id === job && x.status === 'canceled'))
      const { result } = await api.post({ ...scope, type: 'resumeWork', id: job })
      valid = await answerFor(result)
      assert.notEqual(answer.turnId, valid.turnId)
      assert.notEqual(answer.id, valid.id)
      const invalid = { ...valid, allow: false, rev: valid.rev - 1 }
      const stale = await api.post(invalid, 400)
      assert.equal(stale.error, '组织配置已更新，请刷新页面后重新操作。')
      assert.deepEqual(deliveries(), [])
      assert.ok((await api.state()).requests.some((x) => x.id === valid.id))
    }
    let control
    if (mode === 'instance') {
      assert.ok(answer.instanceId)
      control = {
        ...scope,
        type: 'instanceControl',
        instanceId: answer.instanceId,
        job,
        operation: 'resume',
        operationId: randomUUID(),
      }
      const before = await api.state()
      const refused = await api.request('action', control)
      const failure = await refused.json()
      const state = await api.state()
      assert.deepEqual(
        [refused.status, failure.error, state.seq, state.actionReceipts],
        [400, '实例状态已变化，请刷新后重试。', before.seq, before.actionReceipts],
      )
      await api.post({ ...control, operation: 'pause', operationId: randomUUID() })
      const resumed = await api.post(control)
      assert.equal(resumed.receipt.status, 'accepted')
      assert.equal((await api.post(control)).receipt.replayed, true)
    }
    const response = await api.post(valid)
    assert.equal(response.receipt.status, 'accepted')
    assert.equal(response.receipt.rev, scope.rev)
    assert.equal(
      (await api.post({ ...valid, rev: scope.rev - 1, allow: false }, 409)).code,
      'ACTION_CONFLICT',
    )
    const ended = await waitForState(api, (s) => s.jobs.find((x) => x.id === valid.job && x.ended))
    assert.equal(ended.status, 'done', ended.message)
    assert.deepEqual(deliveries(), ['accept'])
    assert.ok(ended.steps.some((x) => x.phase === 'review' && x.checks.verified === '审批有效'))
    if (control) {
      await api.stop()
      const reopened = await service(cleanup, home, path)
      const replay = await reopened.post(control)
      assert.equal(replay.receipt.replayed, true)
      assert.equal(replay.receipt.status, 'accepted')
      assert.ok(!replay.state.actionReceipts.some((r) => r.status === 'unknown'))
    }
  })

test('a committed instance change survives interrupted settlement without resending', async (t) => {
  const { api, home, cleanup, path, answer, scope, job } = await approvalService(t, true, {
    fault: 'settle',
  })
  const control = {
    ...scope,
    type: 'instanceControl',
    instanceId: answer.instanceId,
    job,
    operation: 'pause',
    operationId: randomUUID(),
  }
  const failed = await api.post(control, 409)
  assert.equal(failed.code, 'ACTION_UNKNOWN')
  assert.equal(failed.error, 'simulated settlement failure 请检查原操作结果。')
  const s = await api.state()
  const row = s.jobs.find((x) => x.id === job).instances.find((x) => x.id === answer.instanceId)
  assert.equal(row.status, 'pausing')
  assert.equal(s.actionReceipts.find((r) => r.operationId === control.operationId).status, 'unknown')
  assert.equal((await api.post(control, 409)).code, 'ACTION_UNKNOWN')
  await api.post({ ...scope, type: 'cancel', id: job })
  await api.stop()
  const reopened = await service(cleanup, home, path)
  const seq = (await reopened.state()).seq
  assert.equal((await reopened.post(control, 409)).code, 'ACTION_UNKNOWN')
  assert.equal((await reopened.state()).seq, seq)
})

test('revocation before native request registration cannot create a pending approval', (t) => {
  const { db, act, project, cleanup } = fixture(t)
  cleanup.defer(() => db.close())
  const job = act({ type: 'run', id: project })
  const actor = db.update((s) => {
    const j = claim(s, job)
    j.live = [{ actor: j.owner, phase: 'work', interactive: true, threadId: 't', turnId: 'r' }]
    j.ask = true
    j.networkAccess = true
    s.projects[0].network = 'off'
    return j.owner
  })
  const broker = requestBroker(db)
  const seq = db.read().seq
  assert.throws(
    () =>
      broker.request(
        job,
        actor,
        {
          method: 'item/commandExecution/requestApproval',
          params: { threadId: 't', turnId: 'r', command: 'echo sample' },
        },
        new AbortController().signal,
      ),
    { message: '项目或权限已变化，未受理请求。' },
  )
  assert.deepEqual(broker.list(), [])
  assert.equal(db.read().seq, seq)
})

for (const field of ['actor', 'conversation', 'turnId', 'threadId', 'instanceId'])
  test('confirm identity before reservation: ' + field, async (t) => {
    const { db, home, scope, org, cleanup } = fixture(t)
    db.close()
    const api = await service(cleanup, home)
    async function ask() {
      const conversation = randomUUID()
      const { result } = await api.post({
        ...scope,
        type: 'roleMessage',
        conversation,
        actor: org.roles[0].id,
        text: '回执选项测试',
        operationId: randomUUID(),
        schedule: {},
      })
      return waitForState(api, (s) =>
        s.orgs[0].dialogue.find((m) => m.id === result && m.status === 'confirming'),
      )
    }
    const first = await ask(),
      second = await ask()
    const identity = { actor: first.actor, conversation: first.conversation, ...first.responseTurn }
    assert.ok(identity.turnId && identity.threadId)
    const correct = {
      ...scope,
      ...identity,
      type: 'confirmMessage',
      id: first.id,
      allow: true,
      values: ['测试回答'],
      operationId: randomUUID(),
    }
    const wrong = {
      ...correct,
      [field]:
        { actor: org.roles[1].id, conversation: second.conversation, ...second.responseTurn }[field] ??
        randomUUID(),
    }
    assert.notEqual(wrong[field], correct[field])
    const before = await api.state()
    const rejected = await api.post(wrong, 400)
    assert.equal(rejected.error, '待确认请求的身份已变化，请核对当前请求。')
    const after = await api.state()
    assert.equal(after.seq, before.seq)
    assert.ok(!after.actionReceipts.some((r) => r.operationId === correct.operationId))
    assert.equal(after.orgs[0].dialogue.filter((m) => m.status === 'confirming').length, 2)
    const accepted = await api.post(correct)
    for (const [key, value] of Object.entries(identity)) assert.equal(accepted.receipt[key], value)
    assert.equal(accepted.state.orgs[0].dialogue.filter((m) => m.responseTo === first.id).length, 1)
    assert.equal((await api.post(wrong, 409)).code, 'ACTION_CONFLICT')
  })

for (const mode of ['new', 'changed', 'removed', 'invalid', 'same', 'first review'])
  test('review contract at receipt: ' + mode, async (t) => {
    const { db, home, act, project, models, org, cleanup } = fixture(t)
    const path = join(home, 'sinan.harness.json')
    const contract = (entry) => writeFileSync(path, JSON.stringify({ version: 1, checks: { entry } }))
    const retry = mode !== 'first review'
    if (retry && mode !== 'new') contract('核对原入口')
    const parent = act({ type: 'run', id: project, goal: '核对兼容性' })
    const child = act({
      type: 'run',
      id: project,
      owner: org.roles[5].id,
      after: parent,
      reviewer: org.roles[1].id,
      goal: '下游',
    })
    const job = (id, s = db.read()) => s.jobs.find((j) => j.id === id)
    let calls = 0,
      started = 0
    const q = scheduler(
      db,
      home,
      async (spec, signal, notify) => {
        const fields = spec.outputSchema.properties
        if (spec.phase === 'criteria')
          return {
            criteria: Object.fromEntries(
              Object.keys(fields.criteria.properties).map((k) => [
                k,
                { test: '验收 ' + k, required: true },
              ]),
            ),
          }
        if (spec.phase === 'reflect') return { entries: [] }
        if (spec.phase === 'work' && spec.jobId === child) started++
        if (spec.phase !== 'review')
          return { status: 'done', summary: '成品', evidence: { source: '成品', verified: '检查' } }
        const decision = {
          status: 'done',
          summary: '核对通过',
          checks: { mode: 'full', method: '复算', verified: '原条件', gaps: '' },
          coverage: Object.fromEntries(
            Object.keys(fields.coverage?.properties || {}).map((k) => [
              k,
              { status: 'pass', evidence: k + ' 复现' },
            ]),
          ),
        }
        if (spec.jobId === child) return decision
        const threadId = 'review',
          turnId = 'turn' + ++calls
        db.update((s) => {
          job(parent, s).sessions = [
            { actor: spec.role.id, threadId, turnIds: calls === 1 ? [turnId] : ['turn1', turnId] },
          ]
        })
        notify({ threadId, turnId })
        if (retry && calls === 1)
          throw Object.assign(Error('idle timeout'), {
            code: 'TURN_IDLE',
            threadId,
            turnId,
            confirmed: true,
          })
        if (mode === 'invalid') writeFileSync(path, '{')
        else if (mode === 'removed') rmSync(path)
        else contract(mode === 'same' ? '核对原入口' : '核对新增独立入口')
        return { ...decision, threadId, turnId }
      },
      models,
    )
    cleanup.defer(async () => {
      await q.stop()
      db.close()
    })
    q.tick()
    for (
      let i = 0;
      i < 500 && (!job(parent).ended || (job(parent).status === 'done' && !job(child).ended));
      i++
    )
      await sleep(5)
    const a = job(parent),
      b = job(child)
    assert.equal(calls, retry ? 2 : 1, a.message)
    assert.equal(a.recoveries?.length ?? 0, retry ? 1 : 0)
    const ok = mode === 'same'
    assert.deepEqual(
      [a.status, b.status, started, a.steps.filter((x) => x.phase === 'review').length],
      ok ? ['done', 'done', 1, 1] : ['blocked', 'queued', 0, 0],
      a.message,
    )
    if (ok)
      assert.equal(b.acceptedInput.records.find((x) => x.phase === 'review').checks.verified, '原条件')
    else {
      assert.equal(
        a.failures.find((x) => x.phase === 'review')?.reason,
        '项目验收约定已变化，复核结果待核实。',
      )
      assert.ok(!a.recoveries?.[0]?.retryTurnId)
      assert.ok(!b.acceptedInput)
    }
  })

for (const parallel of [true, false])
  for (const stage of ['work', 'review', 'accept', 'report', 'unchanged', 'renamed']) {
    test('authorization after approval: ' + (parallel ? 'auto ' : 'assigned ') + stage, async (t) => {
      const valid = stage === 'unchanged' || stage === 'renamed'
      const hold = valid ? 'work' : stage
      const { api, scope, org, project, job, link, answer, release, deliveries, log, cleanup, home, path } =
        await approvalService(t, parallel, { hold })
      const { result: child } = await api.post({
        ...scope,
        type: 'run',
        id: project,
        after: job,
        owner: org.roles[5].id,
        reviewer: org.roles[6].id,
        goal: '下游验证',
      })
      const lookup = (s, id) => s.jobs.find((j) => j.id === id)
      const active = (s) =>
        executors(
          s.orgs[0],
          s.projects.find((p) => p.id === project),
        ).some((r) => r.id === answer.actor)
      const { state } = await api.post(answer)
      assert.ok(active(state))
      assert.equal(lookup(state, child).status, 'queued')
      const held = await waitForState(
        api,
        (s) => lookup(s, job).live?.some((l) => l.phase === hold) && existsSync(log + '.waiting') && s,
      )
      assert.deepEqual(deliveries(), ['accept'])
      assert.equal(lookup(held, job).owner, parallel ? 'auto' : answer.actor)
      if (stage === 'renamed') {
        const renamed = await api.post({ ...scope, type: 'rename', name: '名称调整' })
        assert.equal(renamed.state.orgs[0].rev, scope.rev + 1)
        assert.ok(active(renamed.state))
      }
      if (!valid) {
        const removed = await api.post({ ...scope, type: 'unlink', id: link.id })
        assert.equal(active(removed.state), false)
      }
      release()
      const finished = await waitForState(
        api,
        (s) => lookup(s, job).ended && (lookup(s, job).status !== 'done' || lookup(s, child).ended) && s,
      )
      function verify(s) {
        const a = lookup(s, job),
          b = lookup(s, child)
        assert.deepEqual(
          [a.status, b.status, !!b.acceptedInput],
          valid ? ['done', 'done', true] : ['blocked', 'queued', false],
          JSON.stringify([a.message, a.failures, b.message, b.waitingReason]),
        )
        if (valid) {
          assert.equal(b.acceptedInput.records.find((x) => x.phase === 'work').evidence.source, 'A-work')
          assert.equal(
            b.acceptedInput.records.find((x) => x.phase === 'review').checks.verified,
            '审批有效',
          )
          assert.equal(readFileSync(log + '.child', 'utf8'), '1')
        } else {
          if (hold === 'work' || hold === 'review') {
            assert.equal(
              a.failures.find((x) => x.phase === hold)?.reason,
              hold === 'work'
                ? '项目或执行人授权已变化，工作结果待核实。'
                : '项目或权限已变化，复核结果待核实。',
            )
          } else {
            const blocked = a.steps.find((x) => x.phase === hold)
            assert.deepEqual(
              [blocked.status, blocked.blockedBy, blocked.summary],
              ['blocked', 'dependency', '项目或执行人授权已变化，不能签收原交付。'],
            )
          }
          assert.ok(!a.steps.some((x) => x.phase === hold && x.status === 'done'))
          if (hold !== 'report')
            assert.ok(!a.steps.some((x) => x.phase === 'accept' && x.status === 'done'))
          assert.throws(() => readFileSync(log + '.child'), { code: 'ENOENT' })
        }
      }
      verify(finished)
      await api.stop()
      const reopened = await service(cleanup, home, path)
      verify(await reopened.state())
    })
  }

for (const operation of ['pause', 'resume', 'interrupt'])
  test('failed first reservation: ' + operation, async (t) => {
    const { api, scope, job, answer, deliveries } = await approvalService(t, true, { fault: 'reserve' })
    const control = {
      ...scope,
      type: 'instanceControl',
      instanceId: answer.instanceId,
      job,
      operation,
      operationId: 'probe-fault',
    }
    const pause = { ...control, operation: 'pause', operationId: randomUUID() }
    if (operation === 'resume') await api.post(pause)
    const row = (s) => s.jobs.find((j) => j.id === job).instances.find((i) => i.id === answer.instanceId)
    const before = await api.state()
    const error = await api.post(control, 400)
    assert.deepEqual(error, { error: 'reserve failure' })
    const failed = await api.state()
    assert.deepEqual(
      [failed.seq, failed.actionReceipts, row(failed)],
      [before.seq, before.actionReceipts, row(before)],
    )
    await api.post({
      ...scope,
      type: 'settings',
      section: 'taskUsage',
      revision: 1,
      enabled: true,
      operationId: 'barrier',
    })
    const retried = await api.post(control)
    assert.equal(retried.receipt.status, 'accepted')
    assert.equal(row(retried.state).status, operation === 'resume' ? 'running' : 'pausing')
    assert.equal((await api.post(control)).receipt.replayed, true)
    if (operation === 'interrupt') {
      await waitForState(api, (s) => row(s).status === 'paused')
      assert.deepEqual(deliveries(), [])
      await api.post({ ...scope, type: 'cancel', id: job })
      return
    }
    if (operation === 'pause')
      await api.post({ ...control, operation: 'resume', operationId: randomUUID() })
    await api.post(answer)
    const done = await waitForState(api, (s) => s.jobs.find((j) => j.id === job && j.ended))
    assert.equal(done.status, 'done', done.message)
    assert.deepEqual(deliveries(), ['accept'])
  })

// On the service's exclusive connection, abort *only* a matching transition
// with a pending reservation. The audit table counts committed effects, not POSTs.
function controlProbe(fault) {
  const transition = `NEW.kind='jobs' AND NEW.field='instances'
    AND coalesce(json_extract(OLD.data,'$.pausedByUser'),0)
        <> coalesce(json_extract(NEW.data,'$.pausedByUser'),0)`
  const audit = `CREATE TABLE effects (instance TEXT, status TEXT);
    CREATE TRIGGER count_controls AFTER UPDATE ON parts WHEN ${transition}
    BEGIN INSERT INTO effects VALUES(json_extract(NEW.data,'$.id'), json_extract(NEW.data,'$.status')); END;`
  if (fault === 'settle')
    return (
      audit +
      `CREATE TRIGGER fail_ack BEFORE UPDATE ON action_receipts
      WHEN NEW.operation='probe-fault' AND json_extract(NEW.data,'$.status')='accepted'
      BEGIN SELECT RAISE(ABORT, 'ack failure'); END;`
    )
  return (
    audit +
    `CREATE TRIGGER fail_state BEFORE UPDATE ON parts WHEN ${transition}
    AND EXISTS (SELECT 1 FROM action_receipts WHERE operation='probe-fault'
      AND json_extract(data,'$.status')='unknown' AND json_extract(data,'$.job')=NEW.owner
      AND json_extract(data,'$.instanceId')=json_extract(NEW.data,'$.id'))
    AND NOT EXISTS (SELECT 1 FROM action_receipts WHERE operation='barrier')
    BEGIN SELECT RAISE(ABORT, 'instance write failure'); END;`
  )
}

// node --test --test-name-pattern='instance transaction|failed first reservation' tests/action-receipts.test.mjs
for (const [operation, start] of [
  ['pause', 'running'],
  ['resume', 'pausing'],
  ['resume', 'paused'],
])
  for (const [fault, restartFirst] of [
    ['state'],
    ['settle'],
    ['clear'],
    ['state', true],
    ['settle', true],
    ['clear', true],
  ]) {
    const timing = restartFirst ? ' restart before retry' : ''
    test(`instance transaction: ${operation} from ${start} ${fault}${timing}`, async (t) => {
      const confirmed = start === 'paused'
      const { api, home, path, cleanup, job, scope, answer, deliveries, log, release } =
        await approvalService(t, true, {
          probe: controlProbe(fault),
          hold: confirmed ? 'review' : undefined,
        })
      const { instanceId, actor, threadId, turnId } = answer
      const control = {
        ...scope,
        type: 'instanceControl',
        job,
        instanceId,
        actor,
        operation,
        ...(!confirmed && { threadId, turnId }),
        operationId: 'probe-fault',
      }
      const resume = operation === 'resume'
      const row = (s) => s.jobs.find((j) => j.id === job).instances.find((i) => i.id === instanceId)
      const durable = async (server = api) => {
        const trace = await (await server.request('trace/' + job)).json()
        return trace.instances.find((i) => i.id === instanceId).status
      }
      const receipts = (s) => s.actionReceipts.filter((r) => r.operationId === control.operationId)
      function verifyDisk(expectedEffects, receipt) {
        const sqlite = new DatabaseSync(join(home, 'council.sqlite'), { readOnly: true })
        try {
          const effects = sqlite
            .prepare('SELECT status FROM effects WHERE instance=? ORDER BY rowid')
            .all(instanceId)
          assert.deepEqual(
            effects.map((x) => x.status),
            expectedEffects,
          )
          const record = sqlite
            .prepare('SELECT data FROM action_receipts WHERE operation=?')
            .get(control.operationId)
          assert.deepEqual(record && JSON.parse(record.data), receipt)
        } finally {
          sqlite.close()
        }
      }
      const clear = () =>
        api.post({
          ...scope,
          type: 'settings',
          section: 'taskUsage',
          revision: 1,
          enabled: true,
          operationId: 'barrier',
        })
      if (resume) await api.post({ ...control, operation: 'pause', operationId: randomUUID() })
      if (confirmed) {
        await api.post(answer)
        await waitForState(api, (s) => row(s).status === 'paused')
      }
      if (fault === 'clear') await clear()
      const before = await api.state()
      const target = resume ? 'running' : 'pausing'
      const expectedAnswers = confirmed ? ['accept'] : []
      assert.deepEqual([row(before).status, await durable()], [start, start])
      const unchanged = async () => {
        const s = await api.state()
        assert.deepEqual(
          [s.seq, s.actionReceipts, row(s), await durable(), deliveries()],
          [before.seq, before.actionReceipts, row(before), start, expectedAnswers],
        )
        assert.equal(
          s.requests.some((r) => r.id === answer.id),
          !confirmed,
        )
      }
      const opposite = { ...control, operation: resume ? 'pause' : 'resume' }
      const invalidErrors = []
      for (const invalid of [opposite, { ...control, turnId: randomUUID() }]) {
        const rejected = await api.post(invalid, 400)
        assert.ok(rejected.error && !rejected.receipt && !rejected.code)
        invalidErrors.push(rejected.error)
        await unchanged()
      }
      // A graceful stop cancels this execution. An uncommitted command
      // cannot bind to a dead worker. Committed IDs must still replay their
      // own outcomes, even though the very same command with a new ID cannot.
      async function restartBeforeRetry(receipt) {
        const committed = fault !== 'state'
        assert.equal(!!receipt, committed)
        const effects = resume ? ['pausing'] : []
        if (committed) effects.push(confirmed ? 'queued' : target)
        const prior = await api.state()
        assert.equal(row(prior).status, committed ? target : start)
        assert.ok(!row(prior).ended)
        await api.stop()
        verifyDisk(effects, receipt)
        // child.kill() forcibly terminates the service on Windows. Its SIGTERM
        // handler only cancels the job on platforms that deliver the signal.
        const interrupted = process.platform === 'win32'
        const status = interrupted ? 'interrupted' : 'canceled'
        let terminal
        for (let pass = 0; pass < 2; pass++) {
          const server = await service(cleanup, home, path)
          const loaded = await server.state()
          const restored = loaded.jobs.find((j) => j.id === job)
          assert.equal(restored.status, status)
          if (interrupted) assert.ok(!restored.ended && restored.recoverable)
          else assert.ok(restored.ended)
          assert.ok(row(loaded).ended)
          assert.deepEqual([row(loaded).status, await durable(server)], [status, status])
          assert.equal(row(loaded).pausedByUser, row(prior).pausedByUser)
          assert.deepEqual(receipts(loaded), committed ? [receipt] : [])
          assert.ok(!loaded.requests.some((r) => r.job === job))
          terminal ??= row(loaded)
          assert.deepEqual(row(loaded), terminal)
          const retry = await server.post(control, { state: 400, settle: 409, clear: 200 }[fault])
          const fresh = await server.post({ ...control, operationId: randomUUID() }, 400)
          assert.ok(fresh.error && !fresh.code && !fresh.receipt)
          assert.ok(!invalidErrors.includes(fresh.error))
          if (!committed) assert.deepEqual(retry, fresh)
          else {
            assert.deepEqual(retry.receipt, { ...receipt, replayed: true })
            assert.equal(retry.code, fault === 'settle' ? 'ACTION_UNKNOWN' : undefined)
            assert.equal((await server.post(opposite, 409)).code, 'ACTION_CONFLICT')
          }
          const after = await server.state()
          assert.deepEqual(
            [after.seq, after.actionReceipts, row(after), await durable(server), deliveries()],
            [loaded.seq, loaded.actionReceipts, terminal, status, expectedAnswers],
          )
          await server.stop()
          verifyDisk(effects, receipt)
        }
      }
      if (fault === 'state') {
        const failed = await api.post(control, 400)
        assert.deepEqual(failed, { error: 'instance write failure' })
        await unchanged()
        await clear()
        if (restartFirst) return restartBeforeRetry()
      }
      const unknown = fault === 'settle'
      const status = unknown ? 'unknown' : 'accepted'
      const result = await api.post(control, unknown ? 409 : 200)
      if (unknown) {
        assert.equal(result.code, 'ACTION_UNKNOWN')
        assert.match(result.error, /ack failure/)
      }
      if (confirmed) await waitForState(api, () => existsSync(log + '.waiting'))
      const applied = await api.state()
      assert.deepEqual(receipts(applied), [result.receipt])
      assert.deepEqual(
        [
          result.receipt.status,
          result.receipt.instanceId,
          row(applied).status,
          row(applied).pausedByUser,
          await durable(),
        ],
        [status, instanceId, target, !resume, target],
      )
      if (restartFirst) return restartBeforeRetry(result.receipt)
      async function replay(server) {
        const prior = await server.state()
        for (const conflict of [opposite, { ...control, instanceId: randomUUID() }])
          assert.equal((await server.post(conflict, 409)).code, 'ACTION_CONFLICT')
        const duplicate = await server.post(
          Object.fromEntries(Object.entries(control).reverse()),
          unknown ? 409 : 200,
        )
        if (unknown) assert.equal(duplicate.code, 'ACTION_UNKNOWN')
        assert.deepEqual(duplicate.receipt, { ...result.receipt, replayed: true })
        const after = await server.state()
        assert.deepEqual(
          [after.seq, row(after), receipts(after)],
          [prior.seq, row(prior), [result.receipt]],
        )
      }
      await replay(api)
      assert.deepEqual(deliveries(), expectedAnswers)
      if (confirmed) release()
      else await api.post(answer)
      if (!resume) {
        await waitForState(api, (s) => row(s).status === 'paused')
        await api.post({
          ...scope,
          type: 'instanceControl',
          job,
          instanceId,
          operation: 'resume',
          operationId: randomUUID(),
        })
      }
      const done = await waitForState(api, (s) => s.jobs.find((j) => j.id === job && j.ended))
      assert.equal(done.status, 'done', done.message)
      assert.equal(done.steps.filter((x) => x.phase === 'work').length, 1)
      assert.deepEqual(deliveries(), ['accept'])
      await api.stop()
      verifyDisk(['pausing', start === 'pausing' ? 'running' : 'queued'], result.receipt)
      const restarted = await service(cleanup, home, path)
      const loaded = await restarted.state()
      assert.deepEqual(
        row(loaded),
        done.instances.find((i) => i.id === instanceId),
      )
      assert.equal(row(loaded).status, 'done')
      await replay(restarted)
      assert.deepEqual(deliveries(), ['accept'])
    })
  }

test('withdraw identity: only the matching message and turn can be withdrawn', async (t) => {
  const { db, home, org, scope, cleanup } = fixture(t)
  db.close()
  writeFileSync(join(home, 'qa-turn-stream-check'), '')
  const api = await service(cleanup, home)
  const ask = async (actor) => {
    const { result } = await api.post({
      ...scope,
      type: 'roleMessage',
      conversation: randomUUID(),
      actor,
      text: '进展如何？',
      operationId: randomUUID(),
    })
    return waitForState(api, (s) =>
      s.orgs[0].dialogue.find((m) => m.id === result && m.status === 'thinking' && m.responseTurn?.turnId),
    )
  }
  const first = await ask(org.roles[0].id),
    other = await ask(org.roles[1].id)
  const identity = (m) => ({ actor: m.actor, conversation: m.conversation, ...m.responseTurn })
  const correct = {
    ...scope,
    type: 'withdraw',
    id: first.id,
    operationId: randomUUID(),
    ...identity(first),
  }
  const variants = ['actor', 'turnId', 'threadId', 'conversation', 'instanceId', 'editVersion'].map(
    (key) => {
      const wrong = { ...correct, [key]: identity(other)[key] ?? 1 }
      assert.notEqual(wrong[key], correct[key])
      return wrong
    },
  )
  const before = await api.state()
  for (const wrong of variants) {
    const rejected = await api.post(wrong, 400)
    assert.equal(rejected.error, '待撤回消息的身份已变化，请核对当前消息。')
    const after = await api.state()
    assert.equal(after.orgs[0].dialogue.find((m) => m.id === first.id).status, 'thinking')
    assert.equal(after.seq, before.seq)
    assert.deepEqual(after.actionReceipts, before.actionReceipts)
  }
  const accepted = await api.post(correct)
  for (const [k, v] of Object.entries(identity(first))) assert.equal(accepted.receipt[k], v)
  assert.equal(accepted.state.orgs[0].dialogue.find((m) => m.id === first.id).status, 'canceled')
  assert.equal(accepted.state.orgs[0].dialogue.find((m) => m.id === other.id).status, 'thinking')
  for (const wrong of variants) assert.equal((await api.post(wrong, 409)).code, 'ACTION_CONFLICT')
  assert.equal((await api.post(correct)).receipt.replayed, true)
  const legacy = await api.post({ ...scope, type: 'withdraw', id: other.id, operationId: randomUUID() })
  for (const [k, v] of Object.entries(identity(other))) assert.equal(legacy.receipt[k], v)
  assert.equal(legacy.state.orgs[0].dialogue.find((m) => m.id === other.id).status, 'canceled')
})

test('remembered project approvals survive restart but do not replay after revocation', async (t) => {
  const { api, cleanup, home, scope, path, job, answer, project, deliveries } = await approvalService(t)
  const first = (await api.state()).requests.find((x) => x.id === answer.id)
  assert.match(first.rememberScope, /命令/)
  const persistent = { ...answer, remember: true }
  const ack = await api.post(persistent)
  assert.equal(ack.receipt.status, 'accepted')
  assert.equal((await api.post(persistent)).receipt.replayed, true)
  await waitForState(api, (s) => s.jobs.find((x) => x.id === job && x.ended))
  const config = (await api.state()).settings
  assert.equal(config.approvals.length, 1)
  assert.ok(!JSON.stringify(config.approvals).includes('echo sample'))
  await api.stop()
  const next = await service(cleanup, home, path)
  const run = async () => (await next.post({ ...scope, type: 'run', id: project })).result
  const id = await run()
  const done = await waitForState(next, (s) => s.jobs.find((x) => x.id === id && x.ended))
  assert.equal(done.status, 'done')
  const saved = (await next.state()).settings
  assert.equal(saved.approvals[0].uses, 1)
  assert.deepEqual(deliveries(), ['accept', 'accept'])
  const revoke = {
    ...scope,
    type: 'settings',
    section: 'revokeApproval',
    revision: saved.revision,
    id: saved.approvals[0].id,
    project,
  }
  await next.post({ ...revoke, project: 'other' }, 400)
  await next.post(revoke)
  const again = await run()
  const reask = await waitForState(next, (s) => s.requests.find((x) => x.job === again))
  const reject = {
    ...scope,
    type: 'respond',
    id: reask.id,
    job: again,
    allow: false,
    operationId: randomUUID(),
  }
  await next.post({ ...reject, remember: true }, 400)
  await next.post(reject)
  await waitForState(next, (s) => s.jobs.find((x) => x.id === again && x.ended))
  assert.deepEqual(deliveries(), ['accept', 'accept', 'decline'])
  assert.deepEqual((await next.state()).settings.approvals, [])
})

test('approval scope binds project, permission set, agent, command and paths, never a business answer', async (t) => {
  const { db, act, org, scope, project, home, cleanup } = fixture(t)
  cleanup.defer(() => db.close())
  const actor = org.roles[4].id
  act({
    type: 'settings',
    section: 'permissions',
    revision: 0,
    ask: true,
    network: true,
    projects: [{ id: project, mode: 'inherit', write: true }],
  })
  scope.rev = db.read().orgs[0].rev
  const job = act({ type: 'run', id: project })
  const live = {
    actor,
    role: '执行',
    phase: 'work',
    interactive: true,
    allowWrite: true,
    threadId: 't',
    turnId: 'b',
  }
  db.update((s) => {
    const j = claim(s, job)
    j.live = [live]
  })
  const broker = requestBroker(db)
  const input = (name, p, changes) =>
    broker.request(
      job,
      actor,
      { method: 'item/' + name, params: { threadId: 't', turnId: 'b', ...p } },
      new AbortController().signal,
      changes,
    )
  const decide = async (name, params, changes, mode = 'remember') => {
    const promise = input(name, params, changes)
    const [q] = broker.list()
    if (mode === 'reuse') assert.equal(q, undefined)
    else {
      assert.ok(q)
      if (mode === 'remember') assert.ok(q.rememberScope)
      broker.answer({ org: org.id, job, id: q.id, allow: mode !== 'reject', remember: mode === 'remember' })
    }
    return promise
  }
  const cmd = 'commandExecution/requestApproval',
    net = { networkApprovalContext: { host: 'one.example', protocol: 'https' } },
    command = { command: 'echo sample', cwd: home }
  await decide(cmd, command)
  assert.equal((await decide(cmd, command, undefined, 'reuse')).decision, 'accept')
  await decide(cmd, { ...command, command: 'echo sample && echo other' }, undefined, 'reject')
  await decide(cmd, { ...command, cwd: join(home, '..') }, undefined, 'reject')
  await decide(cmd, net)
  await decide(cmd, net, undefined, 'reuse')
  await decide(
    cmd,
    { networkApprovalContext: { ...net.networkApprovalContext, protocol: 'http' } },
    undefined,
    'reject',
  )
  const file = 'fileChange/requestApproval',
    change = { path: 'one.txt', kind: { type: 'add' }, diff: 'sensitive' }
  await decide(file, {}, [change])
  await decide(file, {}, [{ ...change, diff: 'other' }], 'reuse')
  await decide(file, {}, [{ ...change, path: 'two.txt' }], 'reject')
  const grant = 'permissions/requestApproval',
    request = { permissions: { network: { enabled: true } } }
  await decide(grant, request)
  assert.deepEqual(await decide(grant, request, undefined, 'reuse'), { ...request, scope: 'turn' })
  await decide(
    grant,
    { permissions: { ...request.permissions, fileSystem: { write: [home] } } },
    undefined,
    'reject',
  )
  const question = input('tool/requestUserInput', { questions: [{ id: 't', question: '是否启用' }] })
  const [q] = broker.list()
  assert.equal(q.rememberScope, undefined)
  const user = { org: org.id, job, id: q.id, allow: true, values: ['是'] }
  assert.throws(() => broker.answer({ ...user, remember: true }))
  broker.answer(user)
  await question
  const rules = db.read().settings.approvals
  assert.equal(rules.length, 4)
  assert.ok(!JSON.stringify(rules).includes('sensitive'))
  db.update((s) => {
    s.settings.ask = false
  })
  await decide(cmd, command, undefined, 'reject')
  db.update((s) => {
    s.settings.ask = true
    s.jobs[0].live[0].allowWrite = false
  })
  await decide(cmd, command, undefined, 'reject')
  db.update((s) => {
    s.jobs[0].live[0].allowWrite = true
    s.jobs[0].snapshot.find((r) => r.id === actor).agent = 'dsh'
  })
  await decide(cmd, command, undefined, 'reject')
  db.update((s) => {
    delete s.jobs[0].snapshot.find((r) => r.id === actor).agent
    s.jobs[0].project = 'p2'
    s.projects[0].id = 'p2'
  })
  await decide(cmd, command, undefined, 'reject')
})

test('parallel grants check each live turn and never silently broaden a command', async (t) => {
  const { db, act, org, scope, project, cleanup } = fixture(t)
  cleanup.defer(() => db.close())
  const actor = org.roles[4].id
  act({ type: 'settings', section: 'permissions', revision: 0, ask: true, network: true, projects: [] })
  const job = act({ type: 'run', id: project })
  db.update((s) => {
    const j = claim(s, job)
    j.live = ['one', 'two', 'three'].map((n) => ({
      actor,
      role: '执行',
      phase: 'work',
      interactive: true,
      threadId: n,
      turnId: n,
      instanceId: n,
    }))
  })
  const broker = requestBroker(db)
  const ask = (n, opts = {}) =>
    broker.request(
      job,
      actor,
      {
        method: 'item/commandExecution/requestApproval',
        params: { command: 'echo sample', threadId: n, turnId: n, ...opts },
      },
      new AbortController().signal,
    )
  const one = ask('one'),
    two = ask('two'),
    extra = ask('three', { additionalPermissions: { network: { enabled: true } } })
  const [first, , third] = broker.list()
  assert.equal(third.rememberScope, undefined)
  const approval = { ...scope, job, id: first.id, allow: true, remember: true }
  assert.throws(
    () =>
      broker.answer(approval, () => {
        throw Error('reservation failed')
      }),
    /reservation failed/,
  )
  assert.equal(db.read().settings.approvals, undefined)
  assert.equal(broker.list().length, 3)
  broker.answer(approval)
  assert.deepEqual(await Promise.all([one, two]), [{ decision: 'accept' }, { decision: 'accept' }])
  assert.equal(db.read().settings.approvals[0].uses, 1)
  assert.deepEqual(
    broker.list().map((x) => x.id),
    [third.id],
  )
  broker.answer({ ...scope, job, id: third.id, allow: false })
  assert.deepEqual(await extra, { decision: 'decline' })
})

test('lost commit acknowledgement keeps instance reservation and state together before signaling', (t) => {
  const { home, db, scope, project, act, models } = fixture(t)
  const job = act({ type: 'run', id: project })
  const instanceId = randomUUID()
  db.update((s) => {
    s.jobs[0].instances = [{ id: instanceId, status: 'running' }]
  })
  const action = {
    ...scope,
    type: 'instanceControl',
    operation: 'pause',
    instanceId,
    job,
    operationId: randomUUID(),
  }
  const op = identifyAction(db, action)
  op.status = 'unknown'
  const exec = DatabaseSync.prototype.exec
  let triggered = 0,
    signals = 0
  const injection = t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    const result = exec.call(this, sql)
    if (sql === 'COMMIT') {
      triggered++
      throw Error('lost acknowledgement after commit')
    }
    return result
  })
  try {
    assert.throws(
      () =>
        db.controlInstance(op, () => {
          db.update((s) => {
            s.jobs[0].instances[0].status = 'pausing'
          })
          assert.equal(db.read().jobs[0].instances[0].status, 'pausing')
          signals++
        }),
      /lost acknowledgement/,
    )
    assert.equal(identifyAction(db, action).replay.status, 'unknown')
    assert.equal(triggered, 1)
    assert.equal(signals, 1)
  } finally {
    injection.mock.restore()
    db.close()
  }
  const next = openStore(home, models)
  try {
    assert.equal(identifyAction(next, action).replay.status, 'unknown')
    assert.equal(next.read().jobs[0].instances[0].status, 'pausing')
  } finally {
    next.close()
  }
})

test('the idle queue notices a changed contract and only offers revalidation for unclaimed work', async (t) => {
  const { home, db, scope, org, project, act, cleanup } = fixture(t)
  const a = act({ type: 'run', id: project })
  db.update((s) => claim(s, a))
  db.update((s) => finish(s, a, 'done'))
  const b = act({
    type: 'run',
    id: project,
    after: a,
    goal: 'consume',
    owner: org.roles[5].id,
    artifact: 'not-ready.txt',
  })
  db.close()
  const api = await service(cleanup, home)
  const first = await api.request('state')
  const initial = await first.json()
  const previous = first.headers.get('etag')
  const child = (s) => s.jobs.find((x) => x.id === b)
  assert.equal(child(initial).recheckUpstream, undefined)
  assert.match(child(initial).waitingReason, /等待交付文件/)
  const probe = () => api.request('state', undefined, { 'If-None-Match': previous })
  assert.equal((await probe()).status, 304)
  writeFileSync(
    join(home, 'sinan.harness.json'),
    JSON.stringify({ version: 1, checks: { entry: 'confirm source' } }),
  )
  const response = await probe()
  assert.equal(response.status, 200)
  const current = await response.json()
  assert.equal(current.seq, initial.seq)
  assert.equal(child(current).recheckUpstream, a)
  assert.equal(child(current).status, 'queued')
  const action = { ...scope, type: 'resumeWork', id: a, operationId: randomUUID() }
  const start = await api.post(action)
  assert.equal(child(start.state).dependency.id, start.result)
  assert.equal(child(start.state).recheckUpstream, undefined)
  assert.equal((await api.post(action)).result, start.result)
})
