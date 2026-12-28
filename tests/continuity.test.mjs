import test from 'node:test'
import assert from 'node:assert/strict'
import { pinCapabilities } from '../plugins/codex-council/lib/capabilities.mjs'
import {
  reviewReferences,
  markProof,
  archiveChoices,
  archiveRole,
  inherit,
} from '../plugins/codex-council/lib/continuity.mjs'
import { amendment, amendments, amendedNeeds } from '../plugins/codex-council/lib/branch-contract.mjs'
import { stopReason } from '../plugins/codex-council/lib/delivery-trials.mjs'

function fixture() {
  const roles = ['a', 'b', 'c'].map((id) => ({ id, title: id, duty: id + ' work' }))
  const m = {
    id: 'p1',
    version: 2,
    project: 'alpha',
    phase: 'review',
    when: '验收导出',
    how: '分别构造越界和等值样例',
    verify: '核实这两类样例都能分类',
    privateText: 'sensitive',
  }
  const o = {
    id: 'o',
    roles,
    books: { a: { duty: roles[0].duty, methods: [m], history: [] } },
    retired: [],
  }
  const j = {
    id: 'current',
    org: 'o',
    kind: 'work',
    project: 'alpha',
    directory: '/a',
    snapshot: structuredClone(roles),
    harness: { digest: 'h' },
  }
  const step = {
    phase: 'review',
    actor: 'a',
    subject: 'b',
    branch: '1.1',
    attempt: 1,
    status: 'done',
    checks: { method: 'run', verified: 'verified' },
  }
  const old = { ...j, id: 'old', steps: [step], status: 'done' }
  markProof(old, step, m, [])
  pinCapabilities(o, j)
  const s = { projects: [{ id: 'alpha', org: 'o', directory: '/a' }], jobs: [old, j], orgs: [o] }
  return { s, o, j, old, m, step }
}
test('review references respect version, project, evidence and live revocation without exposing raw material', () => {
  const { s, o, j, old, m } = fixture()
  const refs = (job = j, subject = 'b') => reviewReferences(s, o, job, o.roles[2], subject)
  assert.equal(refs().length, 1)
  assert.equal(refs()[0].privateText, undefined)
  assert.equal(refs(j, 'a').length, 0)
  for (const diff of [
    { org: 'other' },
    { id: 'old' },
    { project: 'beta' },
    { directory: '/b' },
    { harness: { digest: 'new' } },
  ])
    assert.deepEqual(refs({ ...j, ...diff }), [])
  for (const key of ['disabled', 'disputed', 'replacedBy']) {
    m[key] = true
    assert.deepEqual(refs(), [])
    delete m[key]
  }
  old.routingFeedback = 'miss'
  assert.deepEqual(refs(), [])
  delete old.routingFeedback
  m.version++
  assert.deepEqual(refs(), [])
})
test('only evidenced scoped checks can be proposed to a new position and never carry permissions', () => {
  const { s, o, j, old, m } = fixture()
  const role = { ...o.roles[0], projects: [j.project] }
  const procedures = archiveRole(o, role)
  assert.equal(procedures.length, 1)
  o.retired.push({ ...role, procedures })
  const audit = { org: o.id, prepares: j.id }
  const ids = new Map([
    ['new-1', 'n'],
    ['a', 'a'],
  ])
  const proposal = { inherit: [{ role: 'new-1', method: m.id, reason: '交接核验办法' }] }
  assert.deepEqual(archiveChoices(s, o, {}), [])
  const [method] = inherit(s, o, audit, proposal, ids)
  assert.equal(method.project, j.project)
  assert.equal(method.inherited.author, 'a')
  for (const field of ['proof', 'duty', 'privateText', 'share', 'model', 'permissions', 'good'])
    assert.equal(method[field], undefined)
  assert.throws(() => inherit(s, o, audit, { inherit: [{ ...proposal.inherit[0], role: 'a' }] }, ids))
  assert.throws(() => inherit(s, o, audit, { inherit: [...proposal.inherit, ...proposal.inherit] }, ids))
  old.cooperation = { missed: true }
  assert.throws(() => inherit(s, o, audit, proposal, ids))
  delete old.cooperation
  j.project = 'beta'
  assert.deepEqual(archiveChoices(s, o, audit), [])
  m.disabled = true
  assert.deepEqual(archiveRole(o, role), [])
})
test('a contract update adds only valid same-group prerequisites and shares no private order', () => {
  const j = {
    steps: [
      {
        phase: 'dispatch',
        actor: 'lead',
        status: 'done',
        branch: '1.1',
        assignments: [{ role: 'a' }, { role: 'b' }, { role: 'c', needs: [2] }],
      },
    ],
    dialogue: [],
  }
  const w = { branch: '1.1.2' },
    req = { mode: 'adjust', needsBranches: ['1.1.1'], contract: 'use common API' }
  const delta = amendment(j, w, 'lead', req)
  const m = { ...w, ...delta, issuer: 'lead', mode: 'adjust', status: 'waiting', text: 'sensitive' }
  j.dialogue.push(m)
  assert.deepEqual(amendedNeeds(j, w.branch), [])
  assert.throws(
    () => amendment(j, { branch: '1.1.1' }, 'lead', { ...req, needsBranches: ['1.1.3'] }),
    /循环/,
  )
  for (const branch of ['1.1.2', '1.1.3', '1.2.1', '1.1.0'])
    assert.throws(() => amendment(j, w, 'lead', { ...req, needsBranches: [branch] }))
  assert.throws(() => amendment(j, w, 'peer', req))
  m.status = 'sent'
  assert.deepEqual(amendedNeeds(j, w.branch), ['1.1.1'])
  assert.match(amendments(j, '1.1.3'), /common API/)
  assert.doesNotMatch(amendments(j, '1.1.3'), /sensitive/)
  assert.equal(amendments(j, '1.2.1'), '')
})
test('a hard failure suspends further spending even with remaining trial budget', () => {
  const ok = { status: 'done', verified: true }
  assert.equal(stopReason([ok]), undefined)
  for (const row of [{ status: 'blocked' }, { feedback: 'miss' }, { verified: false }, { reviewGaps: 1 }])
    assert.ok(stopReason([{ ...ok, ...row }, ok]))
})
import { runParts } from '../plugins/codex-council/lib/hierarchy.mjs'
test('an added dependency wakes on the right receipt without waiting on unrelated work', async () => {
  const parts = [{ role: 'a' }, { role: 'b' }, { role: 'c' }, { role: 'd', needs: [2] }]
  const roles = parts.map((p) => ({ id: p.role, title: p.role }))
  const sent = { mode: 'adjust', status: 'sent', issuer: 'mgr', branch: '1.2', needsBranches: ['1.1'] }
  const j = {
    id: 'job',
    steps: [{ phase: 'dispatch', branch: '1', status: 'done', actor: 'mgr', assignments: parts }],
    dialogue: [sent],
  }
  const store = { read: () => ({ jobs: [j] }), update: (fn) => fn({ jobs: [j] }) }
  const order = [],
    gate = Promise.withResolvers()
  const timer = setTimeout(gate.resolve, 150)
  try {
    const rows = await runParts({ j, store, parts, roles, branch: '1' }, async (p) => {
      order.push(p.role)
      if (p.role === 'b')
        return {
          status: 'blocked',
          recover: async (ready) => {
            assert.deepEqual(
              ready.map((x) => x.branch),
              ['1.1'],
            )
            order.push('retry')
            return { status: 'done' }
          },
        }
      if (p.role === 'c') {
        await gate.promise
        order.push('late')
      }
      if (p.role === 'd') gate.resolve()
      return { status: 'done' }
    })
    assert.ok(order.indexOf('d') < order.indexOf('late'), JSON.stringify(order))
    assert.equal(order.filter((x) => x === 'b').length, 1)
    assert.ok(rows.every((x) => x.status === 'done'))
  } finally {
    clearTimeout(timer)
  }
})
import { issuesFor, returnedFindings, recordRework } from '../plugins/codex-council/lib/rework.mjs'
test('exhaustion retains structured counterexamples and a summary cannot override unresolved evidence', () => {
  const findings = ['等价金额被拒绝', '越界金额未检出']
  const refusal = recordRework(
    undefined,
    { status: 'blocked', blockedBy: 'delivery', summary: '金额处理', findings },
    'review',
    false,
  )
  assert.equal(refusal.returnForCorrection, false)
  const work = { phase: 'work', actor: 'b', branch: '1.1', attempt: 3, status: 'done' }
  const review = {
    ...refusal,
    phase: 'review',
    actor: 'a',
    subject: 'b',
    branch: '1.1',
    attempt: 3,
    findings: returnedFindings(refusal),
  }
  const issues = issuesFor({ steps: [work, review] }, 'b', '1.1', 4)
  assert.deepEqual(
    issues.map((x) => x.issue),
    findings,
  )
  const result = recordRework(
    { issues, field: 'rechecks', work },
    {
      status: 'done',
      summary: '通过',
      rechecks: { [issues[0].id]: { verdict: 'fixed', proof: '通过反例' } },
    },
    'review',
    false,
  )
  assert.equal(result.status, 'blocked')
})

test('a late consumer without an initial edge can use a peer delivered through correction, irrespective of list order', async () => {
  const parts = [{ role: 'reader' }, { role: 'upstream' }, { role: 'package', needs: [1, 2] }]
  const roles = parts.map((p) => ({ id: p.role, title: p.role }))
  const j = { id: 'job', steps: [], dialogue: [] }
  const store = { read: () => ({ jobs: [j] }), update: (fn) => fn({ jobs: [j] }) }
  const starts = [],
    resumed = []
  const rows = await runParts({ j, store, parts, roles, branch: '1' }, async (p, b) => {
    starts.push(b)
    if (p.role === 'package') return { status: 'done' }
    const reader = p.role === 'reader'
    return {
      role: p.role,
      branch: b,
      status: 'blocked',
      recoveryCause: reader ? 'dependency' : 'delivery',
      recover: async (ready) => {
        resumed.push(b)
        if (reader && !ready.some((r) => r.branch === '1.2')) return
        return { status: 'done', summary: 'ok' }
      },
    }
  })
  assert.deepEqual(
    rows.map((r) => r.status),
    ['done', 'done', 'done'],
  )
  assert.deepEqual(resumed, ['1.2', '1.1'])
  assert.deepEqual(starts.sort(), ['1.1', '1.2', '1.3'])
})
