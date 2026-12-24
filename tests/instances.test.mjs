import test from 'node:test'
import assert from 'node:assert/strict'
import { instancePool } from '../plugins/codex-council/lib/instances.mjs'
import { staffingEvidence, calibrate, dispatchSignals } from '../plugins/codex-council/lib/staffing.mjs'
import { intervals, timelineSummary, timelinePage } from '../plugins/codex-council/lib/timeline.mjs'
import { saveApproach } from '../plugins/codex-council/lib/methodology.mjs'
import { auditRecord, auditResponse } from '../plugins/codex-council/lib/audit-followup.mjs'
import { confirmOrder, relayOrders, controlScope } from '../plugins/codex-council/lib/handoff.mjs'
import { decideTeam } from '../plugins/codex-council/lib/team.mjs'
import { steering } from '../plugins/codex-council/lib/steering.mjs'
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

function activeTeam() {
  const x = setup(),
    { s, o, j } = x
  const [ceo, tech, , , fe, be, pm] = o.roles
  j.links = o.links.filter((l) => l.kind === 'manage')
  j.instances = [fe, be, be].map((r, i) => ({
    id: 'worker' + i,
    number: i + 1,
    actor: r.id,
    role: r.title,
    status: 'running',
    branch: '1.1.' + i,
    assignedBy: tech.id,
    route: [ceo.title, tech.title, r.title],
  }))
  j.live = j.instances.map((w) => ({ ...w, instanceId: w.id, turnId: 'turn-' + w.id, phase: 'work' }))
  j.steps.push({ actor: tech.id, phase: 'dispatch', assignments: [{ role: fe.id }, { role: be.id }] })
  const id = post(s, {
    type: 'directRole',
    org: o.id,
    job: j.id,
    actor: ceo.id,
    rev: o.rev,
    text: '请立即调整，先讨论再继续',
  })
  const source = j.dialogue[0]
  source.status = 'sending'
  const audience = confirmOrder(j, source, 'ceo', 'coordinate')
  return { ...x, id, ceo, tech, fe, be, pm, audience }
}
test('CEO sends notices to each current worker turn, includes the matrix manager and keeps relays distinct', async () => {
  const { j, s, be, fe, tech, pm, audience } = activeTeam()
  const seen = []
  const inbox = steering(
    { read: () => s, update: (fn) => fn(s) },
    j.id,
    {
      async steer(live, text) {
        seen.push([live.instanceId, live.turnId, text])
      },
    },
    '.',
    new AbortController().signal,
  )
  for (const actor of audience) inbox.deliver(actor)
  await inbox.drain()
  assert.deepEqual(
    seen.map((x) => x.slice(0, 2)),
    j.live.map((x) => [x.instanceId, x.turnId]),
  )
  assert.ok(audience.includes(pm.id))
  const m = j.dialogue.find((x) => x.actor === tech.id)
  m.status = 'sending'
  confirmOrder(j, m, 'tech', 'coordinate')
  const orders = [be, fe].map((x) => ({
    message: m.id,
    target: x.title,
    task: '保留成果，按新接口调整',
    mode: 'adjust',
    branch: '*',
  }))
  assert.deepEqual(new Set(relayOrders(s, j, tech, 'tech', orders)), new Set([fe.id, be.id]))
  assert.deepEqual(relayOrders(s, j, tech, 'tech', orders), [])
  for (const actor of [fe, be]) inbox.deliver(actor.id)
  await inbox.drain()
  assert.equal(seen.length, 6)
  assert.ok(seen.slice(3).every((x) => x[2].includes('新接口')))
})

test('no implicit pause from wording, notices, a supervisor or ambiguous branch, no control of a new turn', () => {
  const { j, s, tech, ceo, be, id } = activeTeam()
  const request = {
    message: id,
    target: tech.title,
    task: '先暂停',
    mode: 'pause',
    branch: '*',
    after: 'independent',
  }
  assert.deepEqual(relayOrders(s, j, ceo, 'ceo', [request]), [])
  const note = j.dialogue.find((m) => m.actor === tech.id)
  note.status = 'sending'
  confirmOrder(j, note, 'tech', 'coordinate')
  assert.deepEqual(
    relayOrders(s, j, tech, 'tech', [{ ...request, target: be.title, message: note.id }]),
    [],
  )
  assert.deepEqual(relayOrders(s, j, ceo, 'ceo', [{ ...request, mode: 'adjust', branch: '' }]), [tech.id])
  const forwarded = j.dialogue.find((m) => m.relay === id)
  forwarded.status = 'sending'
  confirmOrder(j, forwarded, 'manager', 'coordinate')
  const action = { ...request, message: forwarded.id, target: be.title, branch: '' }
  assert.deepEqual(relayOrders(s, j, tech, 'manager', [action]), [])
  const view = controlScope(j)
  j.live[1].turnId = 'new-turn'
  action.branch = j.instances[1].branch
  assert.deepEqual(relayOrders(s, j, tech, 'manager', [action], view), [])
  assert.match(forwarded.deliveryError, /轮次/)
  assert.equal(j.dialogue.filter((m) => m.mode === 'pause').length, 0)
  assert.deepEqual(relayOrders(s, j, tech, 'manager', [action, action]), [be.id])
  assert.deepEqual(
    j.dialogue.filter((m) => m.mode === 'pause').map((m) => m.instanceId),
    ['worker1'],
  )
})

test('a team adjustment broadcasts to every instance, pausing just the selected implementation', () => {
  const { s, j, ceo, be, o } = activeTeam()
  const action = {
    type: 'teamRequest',
    actor: ceo.id,
    org: o.id,
    rev: o.rev,
    job: j.id,
    text: '按新计划调整，先暂停接口',
  }
  const id = post(s, action)
  const view = controlScope(j)
  const result = {
    decision: 'adjust',
    order: '核对约定',
    reply: '正在安排',
    topic: '接口',
    assignments: [{ role: be.title, instruction: '保留进度', pauseBranches: [j.instances[1].branch] }],
  }
  decideTeam(s, action, id, result, undefined, view)
  const sent = j.dialogue.filter((m) => m.broadcast === id && m.instanceId)
  assert.deepEqual(sent.map((m) => m.instanceId).sort(), ['worker0', 'worker1', 'worker2'])
  assert.deepEqual(
    sent.filter((m) => m.mode === 'pause').map((x) => x.targetTurn),
    ['turn-worker1'],
  )
})
test('an unconfirmed interrupt cannot mark a worker paused or automatically retry it', async () => {
  const { s, j, r, o } = setup()
  const fleet = instancePool({ read: () => s, update: (fn) => fn(s) })
  const started = Promise.withResolvers(),
    lifetime = new AbortController()
  let runs = 0
  const job = fleet.run(j, r, { branch: '1', task: 'write' }, lifetime.signal, ({ workerId }) =>
    fleet.interruptible(workerId, lifetime.signal, async (signal) => {
      runs++
      started.resolve(workerId)
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      throw Object.assign(Error('未能确认中断'), { unconfirmedInterrupt: true })
    }),
  )
  const worker = await started.promise
  const action = { org: o.id, job: j.id, instanceId: worker, operation: 'interrupt' }
  fleet.control(action)
  assert.throws(() => fleet.control({ ...action, operation: 'resume' }), /尚未确认/)
  await assert.rejects(job, /未能确认中断/)
  assert.equal(runs, 1)
  assert.equal(j.instances[0].status, 'blocked')
})
