import test from 'node:test'
import assert from 'node:assert/strict'
import { instancePool } from '../plugins/codex-council/lib/instances.mjs'
import { staffingEvidence, calibrate, dispatchSignals } from '../plugins/codex-council/lib/staffing.mjs'
import { intervals, timelineSummary, timelinePage } from '../plugins/codex-council/lib/timeline.mjs'
import { saveApproach } from '../plugins/codex-council/lib/methodology.mjs'
import { auditRecord, auditResponse } from '../plugins/codex-council/lib/audit-followup.mjs'
import { post } from '../plugins/codex-council/lib/dialogue.mjs'
import { seed } from '../plugins/codex-council/lib/domain.mjs'
function setup() {
  const models = [
    { name: 'M1', levels: ['medium'] },
    { name: 'M2', levels: ['medium'] },
  ]
  const s = seed(models),
    o = s.orgs[0],
    r = o.roles[5]
  r.model = 'M1'
  r.instanceLimit = 1
  const j = {
    org: o.id,
    id: 'run',
    kind: 'work',
    status: 'running',
    snapshot: o.roles,
    steps: [],
    dialogue: [],
    contextKey: 'key',
    project: 'p',
    started: 100000,
    created: 100000,
  }
  s.projects.push({ org: o.id, name: 'project', id: 'p' })
  s.jobs.push(j)
  return { s, o, r, j, models }
}
test('instance waits exclude user pauses and controls never switch another worker or org', async () => {
  const { s, r, j, models } = setup()
  const pool = instancePool({ read: () => s, update: (fn) => fn(s) })
  const gate = Promise.withResolvers()
  const signal = new AbortController().signal
  const run = (branch, fn) => pool.run(j, r, { branch, task: branch }, signal, fn)
  const first = run('A', async () => {
    await gate.promise
    return { status: 'done' }
  })
  let count = 0
  const second = run('B', async () => {
    count++
    return { status: 'done' }
  })
  const third = run('C', async () => {
    throw Error('should never run')
  })
  const [a, b, c] = j.instances
  const act = (w, operation, org = j.org) =>
    pool.control({ instanceId: w.id, job: j.id, org, operation, model: 'M2' }, models)
  assert.throws(() => act(b, 'stop', 'other'))
  act(b, 'pause')
  act(b, 'model')
  assert.equal(b.model, 'M2')
  assert.notEqual(a.model, 'M2')
  act(c, 'stop')
  assert.equal((await third).status, 'blocked')
  gate.resolve()
  await first
  assert.equal(count, 0)
  assert.equal(b.status, 'paused')
  assert.ok(b.capacityWaits.length === 1 && b.capacityWaitSince === undefined)
  act(b, 'resume')
  await second
  assert.equal(count, 1)
  assert.equal(c.status, 'canceled')
  assert.equal(b.status, 'done')
  assert.throws(() => act(a, 'stop'))
  assert.equal(intervals(j).filter((t) => t.cause === 'instance').length, 2)
})
test('direct orders must name the live instance and its exact turn', () => {
  const { s, j, o, r } = setup()
  j.instances = ['1', '2'].map((id, i) => ({ id, actor: r.id, number: i + 1, status: 'running' }))
  j.live = j.instances.map((w) => ({ instanceId: w.id, actor: r.id, turnId: 't' + w.id, phase: 'work' }))
  const a = { type: 'directRole', org: o.id, job: j.id, actor: r.id, rev: o.rev, text: '核对字段' }
  assert.throws(() => post(s, a), /实例/)
  assert.throws(() => post(s, { ...a, instanceId: '1', turnId: 't2' }), /实例/)
  post(s, { ...a, instanceId: '1', turnId: 't1' })
  assert.equal(j.dialogue.length, 1)
  assert.equal(j.dialogue[0].instanceId, '1')
})
test('waiting reference is evidence bound, project specific, vote gated and recalibrated only on new data', () => {
  const { s, j, r, o } = setup()
  const past = {
    ...j,
    id: 'done',
    started: 10,
    ended: 50000,
    status: 'done',
    instances: [
      {
        actor: r.id,
        started: 10000,
        ended: 22000,
        status: 'done',
        capacityWaits: [{ at: 1000, end: 9000 }],
      },
    ],
  }
  past.instances.push(
    { ...past.instances[0], capacityWaits: [] },
    { ...past.instances[0], pausedByUser: true },
    { ...past.instances[0], capacityWaits: undefined },
  )
  s.jobs.push(past)
  const evidence = () => staffingEvidence(s, { org: o.id, created: 90000 })
  const rule = { group: 'G1', minJobs: 1, low: 1, high: 3, reason: '本项目交接时限' }
  const draft = calibrate(evidence(), [rule])
  assert.equal(draft[0].reading.seconds, 4)
  assert.equal(calibrate(evidence(), [{ ...rule, high: 0 }]).length, 0)
  const e = {
    org: o.id,
    votes: [{ approve: true }, { approve: true }, { approve: false }],
    calibrations: draft,
  }
  s.events.unshift(e)
  const read = () => dispatchSignals(s, j).get(r.id)?.signal
  assert.equal(read(), '检查是否需要增配')
  assert.equal(dispatchSignals(s, { ...j, project: 'other' }).size, 0)
  assert.equal(dispatchSignals(s, { ...j, contextKey: 'changed' }).size, 0)
  const revised = { ...rule, high: 8, minJobs: 2 }
  assert.equal(calibrate(evidence(), [revised]).length, 0)
  s.jobs.unshift({ ...past, id: 'new' })
  const candidate = calibrate(evidence(), [revised])
  assert.equal(candidate[0].previous.high, 3)
  const newer = { ...e, calibrations: candidate, proposal: 'pending' }
  s.events.unshift(newer)
  assert.equal(read(), '检查是否需要增配')
  newer.proposal = 'accepted'
  assert.equal(read(), '观察区间')
  newer.undone = true
  assert.equal(read(), '检查是否需要增配')
  e.votes = [{ approve: false }, { approve: true }]
  assert.equal(read(), undefined)
  assert.equal(r.instanceLimit, 1)
})
test('long timelines have exclusive end points, complete pages and no invented terminal duration', () => {
  const steps = Array.from({ length: 6000 }, (_, i) => ({
    phase: 'work',
    branch: String(i),
    startedAt: i * 1000,
    at: i * 1000 + 2000,
  }))
  const j = { steps, status: 'done', live: [{ phase: 'work', since: 9 }] }
  assert.equal(timelineSummary(j).执行峰值, 2)
  assert.equal(timelinePage(j, 5976).下一页, null)
  assert.equal(timelinePage(j, 5999).分支时间线[0].分支, '5999')
})
test('stale methodology proposals retain competing evidence without overwriting the current version', () => {
  const { j, o, r } = setup(),
    b = { methodology: { version: 2, text: '保持当前版本' } }
  saveApproach(
    o,
    j,
    r,
    {
      version: 1,
      value: { text: '先核对边界和依赖', source: 'S1' },
      sources: new Map([['S1', { step: 3 }]]),
    },
    b,
  )
  assert.equal(b.methodology.version, 2)
  assert.equal(j.methodConflicts[0].evidence.step, 3)
})
test('follow-up keeps the original vote and suppresses an unsupported change of position', () => {
  const { s, j, r } = setup()
  j.kind = 'audit'
  j.steps = [{ actor: r.id, status: 'done', phase: 'propose', summary: '原意见' }]
  s.events = [
    { org: j.org, job: 'other', message: '无关', votes: [{}] },
    { org: j.org, job: j.id, message: '原决议', votes: [{ approve: true }, { approve: true }] },
  ]
  const record = auditRecord(s, j, r.id)
  assert.equal(record.记录, '原决议')
  const result = { answer: '直接调整', position: 'changed' }
  assert.equal(auditResponse(result, record).position, 'uncertain')
  assert.equal(result.learning.kind, 'none')
  assert.equal(record.本人原意见, '原意见')
})

test('pausing a running worker frees the slot between turns and resume cannot exceed the limit', async () => {
  const { s, r, j } = setup()
  const pool = instancePool({ read: () => s, update: (fn) => fn(s) })
  const c = new AbortController(),
    first = Promise.withResolvers(),
    next = Promise.withResolvers(),
    gate = Promise.withResolvers()
  const start = pool.run(j, r, { branch: '1', task: 'a' }, c.signal, async ({ workerId }) => {
    await first.promise
    await pool.checkpoint(workerId, c.signal)
    return { status: 'done' }
  })
  const other = pool.run(j, r, { branch: '2', task: 'b' }, c.signal, async () => {
    next.resolve()
    await gate.promise
    return { status: 'done' }
  })
  const [a, b] = j.instances
  const control = (operation) => pool.control({ org: j.org, job: j.id, instanceId: a.id, operation })
  control('pause')
  first.resolve()
  await next.promise
  assert.equal(a.status, 'paused')
  control('resume')
  assert.equal(a.status, 'queued')
  assert.equal(b.status, 'running')
  gate.resolve()
  await Promise.all([start, other])
  assert.equal(a.status, 'done')
  assert.equal(b.status, 'done')
})
test('an exclusive request waits for every active sibling after the newest one finishes first', async () => {
  const { dispatchBroker } = await import('../plugins/codex-council/lib/dispatch.mjs')
  const { s, j, r, o } = setup()
  r.instanceLimit = 2
  const broker = dispatchBroker({ read: () => s })
  const gate = Promise.withResolvers(),
    events = []
  const request = (task, concurrent) =>
    broker.request({
      j,
      manager: o.roles[1],
      target: r,
      task,
      branch: task,
      reach: new Set(),
      concurrent,
      signal: new AbortController().signal,
      run: async () => {
        events.push(task)
        if (task === '1') await gate.promise
        return { status: 'done', summary: task }
      },
    })
  const a = request('1', true)
  await request('2', true)
  const next = request('3', false)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(events, ['1', '2'])
  gate.resolve()
  await Promise.all([a, next])
  assert.deepEqual(events, ['1', '2', '3'])
})
