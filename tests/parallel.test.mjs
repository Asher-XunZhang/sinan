import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  linkSync,
} from 'node:fs'
import { slots } from '../plugins/codex-council/lib/slots.mjs'

test('independent review session can share a role within its capacity, never bypasses quota', async () => {
  for (const limit of [1, 2]) {
    const take = slots(4)
    const signal = AbortSignal.timeout(2000)
    const release = await take('review', 'ceo', false, signal, 'audit', undefined, 'ceo', limit)
    let reason
    const project = take(
      'project',
      'ceo',
      false,
      signal,
      'control',
      (r) => {
        reason = r
      },
      'ceo',
      limit,
    )
    assert.equal(reason, limit === 1 ? 'actor' : undefined)
    release()
    ;(await project)()
  }
})
import { freshProject, forkWorkspace } from '../plugins/codex-council/lib/branch-workspace.mjs'

test('negotiation respects capacity, FIFO for the same actor and cancel; integration waits for writers', async () => {
  const acquire = slots(2),
    control = new AbortController(),
    signal = control.signal,
    started = []
  const reasons = new Set()
  const start = (actor, mode, write = false, s = signal) =>
    acquire('job', actor, write, s, mode, (r) => reasons.add(r)).then((release) => {
      started.push(actor)
      return release
    })
  const a = await start('a', 'branch', true)
  const review = start('review', 'project')
  const c = new AbortController()
  const same = start('a', 'control', false, c.signal)
  const pm = await start('pm', 'control')
  const b = start('b', 'branch', true)
  c.abort()
  await assert.rejects(same, { name: 'AbortError' })
  assert.deepEqual(started, ['a', 'pm'])
  pm()
  const finishB = await b
  const next = start('later', 'branch', true)
  finishB()
  await Promise.resolve()
  assert.deepEqual(started, ['a', 'pm', 'b'])
  a()
  ;(await review)()
  ;(await next)()
  assert.deepEqual(started, ['a', 'pm', 'b', 'review', 'later'])
  assert.deepEqual(reasons, new Set(['directory', 'actor', 'capacity']))
})

test('private publication never follows links, edits a baseline, or overwrites a concurrent edit', (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'poll-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const directory = join(home, 'poll')
  mkdirSync(directory)
  const job = { kind: 'work', write: true, directory }
  assert.equal(freshProject({ ...job, write: false }, home), undefined)
  assert.equal(freshProject({ ...job, resumeOf: 'old' }, home), undefined)
  const continuation = { ...job, followUp: 'preflight' }
  assert.equal(freshProject(continuation, home, true), undefined)
  const prepared = { ...continuation, preparedBy: 'audit', decisionId: 'decision' }
  assert.ok(freshProject(prepared, home, true))
  const project = freshProject(job, home)
  writeFileSync(join(directory, 'base'), 'original')
  assert.equal(freshProject(prepared, home, true), undefined)
  const repair = { ...job, resumeOf: 'old', followUp: 'old', assignment: { team: true } }
  assert.ok(freshProject(repair, home, true))
  assert.equal(freshProject(repair, home), undefined)
  assert.equal(freshProject({ ...repair, requireThread: 'owner' }, home, true), undefined)
  assert.equal(freshProject({ ...repair, restart: {} }, home, true), undefined)
  assert.equal(freshProject({ ...repair, followUp: 'other' }, home, true), undefined)
  assert.equal(freshProject({ ...repair, assignment: { team: false } }, home, true), undefined)
  assert.equal(freshProject(job, home), undefined)
  const fork = forkWorkspace(project, home)
  writeFileSync(join(fork.cwd, 'new'), 'extra')
  writeFileSync(join(fork.cwd, 'base'), 'changed')
  assert.throws(fork.publish, /冲突/)
  writeFileSync(join(fork.cwd, 'base'), 'original')
  writeFileSync(join(directory, 'base'), 'user')
  assert.throws(fork.publish, /冲突/)
  assert.deepEqual(readdirSync(directory), ['base'])
  assert.equal(readFileSync(join(directory, 'base'), 'utf8'), 'user')
  linkSync(join(directory, 'base'), join(fork.cwd, 'link'))
  assert.throws(fork.publish, /链接/)
  assert.equal(forkWorkspace(project, home), null)
  fork.dispose()
  if (process.platform !== 'win32') {
    symlinkSync(home, join(directory, 'escape'))
    assert.equal(forkWorkspace(project, home), null)
  }
})

test('private edits merge disjoint paths and reject the whole stale submission without touching git', (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'merge-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const directory = join(home, 'work')
  mkdirSync(directory)
  mkdirSync(join(directory, '.git'))
  for (const f of ['first', 'second', '.git/config']) writeFileSync(join(directory, f), 'original')
  const project = freshProject({ kind: 'work', write: true, directory }, home, true)
  const forks = [1, 2, 3].map(() => forkWorkspace(project, home))
  for (const x of forks) assert.deepEqual(readdirSync(x.cwd).sort(), ['first', 'second'])
  const [a, b, c] = forks
  writeFileSync(join(a.cwd, 'first'), 'A')
  writeFileSync(join(b.cwd, 'second'), 'B')
  writeFileSync(join(c.cwd, 'first'), 'conflicting')
  writeFileSync(join(c.cwd, 'aaa'), 'must not publish')
  a.publish()
  b.publish()
  assert.throws(c.publish, /冲突/)
  assert.deepEqual(readdirSync(directory).sort(), ['.git', 'first', 'second'])
  assert.deepEqual(
    ['first', 'second', '.git/config'].map((f) => readFileSync(join(directory, f), 'utf8')),
    ['A', 'B', 'original'],
  )
  for (const x of forks) x.dispose()
})

test('blind criteria can start during a same-role review, but cannot exceed role limits or unblock project writers', async () => {
  const take = slots(4),
    signal = AbortSignal.timeout(2000)
  const releaseReview = await take('job', 'test', false, signal, 'project', undefined, 'test', 2)
  const first = await take('job', 'criteria/worker1', false, signal, 'criteria', undefined, 'test', 2)
  const waits = []
  const second = take('job', 'criteria/worker2', false, signal, 'criteria', (r) => waits.push(r), 'test', 2)
  let writing = false
  const writer = take('job', 'writer', true, signal).then((release) => {
    writing = true
    return release
  })
  assert.deepEqual(waits.slice(0, 1), ['actor'])
  first()
  const end = await second
  assert.equal(writing, false)
  releaseReview()
  ;(await writer)()
  end()
})

import { scheduleEvidence, receiptContext } from '../plugins/codex-council/lib/schedule-evidence.mjs'
import { schedulingReview } from '../plugins/codex-council/lib/delivery-trials.mjs'
import { timelinePage } from '../plugins/codex-council/lib/timeline.mjs'

test('interval receipts exclude lifetime, advisory and unknown intervals, separate successful overlap and role identity', () => {
  const work = (id, from, to, extra = {}) => ({
    phase: 'work',
    status: 'done',
    actor: 'a',
    role: 'same title',
    assignedBy: 'A',
    instanceId: id,
    branch: id,
    startedAt: from,
    at: to,
    ...extra,
  })
  const j = {
    steps: [
      work('1', 100, 140),
      work('2', 110, 120, { status: 'blocked' }),
      work('3', 115, 130, { actor: 'b', assignedBy: 'B' }),
      work('4', 140, 150),
      work('5', 90, 180, { advisory: true }),
      work('6', undefined, 180),
      work('7', 181, 180),
      work('8', 120, 160, { phase: 'review', reviewOf: '2' }),
      work('9', 121, 143, { phase: 'review', reviewOf: '1' }),
    ],
    instances: [{ id: 'unused', created: 30, ended: 500 }],
  }
  const page = timelinePage(j, 0),
    data = page.实施并行
  assert.equal(data.execution.peak, 3)
  assert.equal(data.execution.parallelMs, 20)
  assert.equal(data.execution.multiLeadMs, 15)
  assert.equal(data.execution.sameRole.length, 1)
  assert.equal(data.execution.sameRole[0].ms, 10)
  assert.equal(data.blocked, 1)
  assert.equal(data.unknown, 2)
  assert.equal(data.success.parallelMs, 15)
  assert.equal(data.success.pairCount, 0)
  assert.equal(page.复核并行.execution.parallelMs, 22)
  assert.equal(page.分支时间线.find((r) => r.实例编号 === '8').复核对象, '2')
  assert.deepEqual(scheduleEvidence({ steps: [{ phase: 'work' }] }), { measured: 0, unknown: 1 })
  const report = receiptContext(j, 'report', {})
  assert.ok(report.includes('"multiLeadMs":15'))
  assert.ok(!report.includes('unused'))
})

test('organization receives bounded project-matched waits and actual dispatch distinct from current authority', () => {
  const o = {
    id: 'org',
    roles: [
      { id: 'chief' },
      { id: 'lead', parent: 'chief' },
      { id: 'dev', parent: 'lead' },
      { id: 'other', parent: 'chief' },
    ],
    links: [{ kind: 'delegate', source: 'other', target: 'dev', project: 'elsewhere' }],
  }
  const p = { org: o.id, id: 'p', owner: 'auto', directory: '/x', review: 'adaptive', write: true }
  const j = {
    ...p,
    id: 'j',
    kind: 'work',
    project: p.id,
    started: 1,
    ended: 200,
    status: 'done',
    steps: [
      {
        actor: 'dev',
        phase: 'work',
        assignedBy: 'lead',
        startedAt: 80,
        at: 120,
        status: 'done',
        waits: [{ reason: 'directory', at: 50 }],
      },
      {
        actor: 'dev',
        phase: 'work',
        assignedBy: 'lead',
        startedAt: 100,
        at: 125,
        status: 'done',
        waits: [{ reason: 'directory', at: 60 }],
      },
      { actor: 'lead', phase: 'review', startedAt: 130, at: 160, status: 'done' },
    ],
  }
  const s = {
    projects: [p],
    jobs: [j, { ...j, id: 'wrong-org', org: 'other' }, { ...j, id: 'old', directory: '/old' }],
  }
  const result = schedulingReview(s, o, s.jobs)
  assert.deepEqual(result.授权[0].可调度范围, [['lead', ['dev']]])
  assert.equal(result.实际分工.length, 1)
  const row = result.实际分工[0]
  assert.deepEqual(row.兼任调度与复核, ['lead'])
  assert.equal(row.各原因等待并集毫秒.directory, 50)
  assert.equal(row.实施并行毫秒, 20)
  assert.equal(row.委托用量, undefined)
  assert.equal(schedulingReview(s, o, s.jobs.slice(1)), undefined)
  assert.equal(row.复核缺口, undefined)

  // A stale review of a superseded attempt cannot explain the current gap.
  j.cooperation = { verified: false }
  j.steps[0].attempt = 1
  j.steps[1].attempt = 2
  const review = { ...j.steps[2], subject: 'dev', attempt: 2, checks: { gaps: '未检查打印' } }
  j.steps.push(
    { ...review, attempt: 1, checks: { gaps: '旧版缺口' } },
    { ...review, subject: 'other', checks: { gaps: '无关任务' } },
    review,
  )
  assert.deepEqual(schedulingReview(s, o, [j]).实际分工[0].复核缺口, ['未检查打印'])
})

test('a review fork can run beside private writers but cannot bypass an integrated writer', async () => {
  const take = slots(4),
    signal = AbortSignal.timeout(1500)
  const publish = await take('j', 'a', true, signal, 'branch')
  const read = await take('j', 'b', false, signal, 'snapshot')
  let blocked
  const write = take('j', 'c', true, signal, 'project', (r) => {
    blocked = r
  })
  assert.equal(blocked, 'directory')
  publish()
  blocked = undefined
  const second = take('j', 'd', false, signal, 'snapshot', (r) => {
    blocked = r
  })
  assert.equal(blocked, 'directory')
  read()
  ;(await write)()
  ;(await second)()
})

test('unlimited stages still bound overtaking of a queued integrated reader', async () => {
  const take = slots()
  const signal = AbortSignal.timeout(2000)
  const release = await take('j', 'first', true, signal, 'branch')
  const read = take('j', 'review', false, signal)
  for (let n = 0; n < 3; n++) {
    const finish = await take('j', 'branch-' + n, true, signal, 'branch')
    finish()
  }
  let reason
  const last = take('j', 'last', true, signal, 'branch', (r) => {
    reason = r
  })
  assert.equal(reason, 'directory')
  release()
  ;(await read)()
  ;(await last)()
})
