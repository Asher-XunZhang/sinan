import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { comparable, similar } from '../plugins/codex-council/lib/comparable.mjs'
import { projectHarness } from '../plugins/codex-council/lib/project-harness.mjs'
import { evaluateTrial } from '../plugins/codex-council/lib/trial-evaluation.mjs'
import {
  observations,
  trialContext,
  verifyAdoption,
} from '../plugins/codex-council/lib/delivery-trials.mjs'

const goal = '修复账单导出中重复订单被重复计费的问题'
const alias = '导出对账单时，订单号相同的记录只算一笔'
const extra = goal + '，并迁移全部历史账目'
const checks = { entry: '相同订单号只计费一次' }
const cases = [{ id: 'invoice-export', goals: [goal, alias] }]
function fixture(t) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-compare-')))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const configure = (comparisonCases) =>
    writeFileSync(
      join(directory, 'sinan.harness.json'),
      JSON.stringify({ version: 1, checks, comparisonCases }),
    )
  const o = { id: 'org' }
  const p = { org: o.id, id: 'p', directory, write: true, review: 'reviewer' }
  const trial = { id: 'trial', project: p.id, limit: 1, baseline: ['past'] }
  function job(id, text) {
    const j = {
      ...p,
      id,
      project: p.id,
      goal: text,
      contextKey: 'same',
      kind: 'work',
      status: 'done',
      harness: projectHarness(directory, text),
      snapshot: [{ id: 'worker' }],
      cooperation: { verified: true, rework: false, seconds: 10 },
      steps: [
        { phase: 'work', tokens: id === 'new' ? 80 : 100 },
        { phase: 'review', tokens: 25 },
      ],
      created: 1,
      started: 2,
      ended: 10003,
    }
    j.trialContext = trialContext(j)
    if (id === 'new') j.deliveryTrial = trial
    return j
  }
  function check(a, b, expected) {
    const s = { projects: [p], jobs: [a, b] }
    const matches = observations(s, o, trial).results[0].matches
    const verify = () => verifyAdoption(s, o, trial)
    if (expected) {
      assert.deepEqual(matches, ['past'])
      assert.doesNotThrow(verify)
    } else {
      assert.deepEqual(matches, [])
      assert.throws(verify, /基线/)
    }
  }
  return { configure, job, check, o, p, trial }
}

test('similar wording cannot qualify a larger job or a changed order for adoption', (t) => {
  const { job, check } = fixture(t)
  const a = job('past', goal)
  check(a, job('new', goal), true)
  check(a, job('new', extra), false)
  assert.deepEqual(similar([a], job('new', extra)), [a])
  check(a, job('new', alias), false)
  check(a, { ...job('new', goal), dialogue: [{ kind: 'order', text: '追加回填旧数据' }] }, false)
  check(a, { ...job('new', goal), files: [{ name: '历史数据.csv' }] }, false)
  assert.equal(
    comparable([job('past', '更新 1 个账户的账单导出')], job('new', '更新 100 个账户的账单导出')).length,
    0,
  )
})

test('each workload must stand on its own, regardless of count and savings elsewhere', () => {
  const row = { status: 'done', verified: true, tokens: 100, seconds: 10, rework: false }
  const baseline = [
    { ...row, job: 'a' },
    { ...row, job: 'b' },
    { ...row, job: 'c', tokens: 200 },
  ]
  const results = [
    { ...row, job: 'x', matches: ['a', 'c'], tokens: 50 },
    { ...row, job: 'y', matches: ['a', 'c'], tokens: 70 },
    { ...row, job: 'z', matches: ['b'], tokens: 90 },
  ]
  const read = () => evaluateTrial({ state: 'testing', limit: 3 }, baseline, results)
  assert.equal(read().block, undefined)
  const [first, second] = read().cases
  assert.deepEqual(first.original, { count: 2, firstPass: 2, seconds: 10, tokens: 150 })
  assert.deepEqual(first.candidate, { count: 2, firstPass: 2, seconds: 10, tokens: 60 })
  assert.equal(second.original.count, 1)
  results[2].rework = true
  assert.match(read().block, /首次通过率下降/)
  results[2].rework = false
  results[2].tokens = 101
  assert.match(read().block, /用量增加/)
  results[2].seconds = 8
  assert.equal(read().cases[1].outcome, 'tradeoff')
  baseline[2].tokens = undefined
  assert.match(read().block, /基线/)
})

test('adoption counts coordination, retries and verification once, with no fallback on missing receipts', (t) => {
  const { job, o, p, trial } = fixture(t)
  const a = job('past', goal),
    b = job('new', goal)
  const state = { projects: [p], jobs: [a, b] }
  const verify = () => verifyAdoption(state, o, trial)
  const usage = () => observations(state, o, trial).results[0].tokens
  assert.equal(usage(), 105)
  const dispatch = { phase: 'dispatch', tokens: 10, threadId: 'x', turnId: 'y' }
  b.steps.push(dispatch, { ...dispatch })
  b.meetings = [{ status: 'confirmed', lines: [{ tokens: 10 }] }]
  assert.equal(usage(), 125)
  assert.throws(verify, /均未改善/)
  b.steps.push({ phase: 'work', tokens: 20, attempt: 2 })
  assert.equal(usage(), 145)
  assert.throws(verify, /用量增加/)
  b.cooperation.tokens = 5
  delete b.steps[1].tokens
  assert.equal(usage(), undefined)
  assert.throws(verify, /不完整/)
  b.steps = []
  b.meetings = []
  assert.equal(usage(), undefined)
  assert.throws(verify, /不完整/)
})

test('declared whole-goal variants match only in the same frozen project contract', (t) => {
  const { configure, job, check } = fixture(t)
  const legacy = job('past', goal)
  configure(cases)
  const a = job('past', goal),
    b = job('new', alias)
  check(a, b, true)
  check(a, { ...b, dialogue: [{ kind: 'question', text: '进度如何？' }] }, true)
  check(a, job('new', extra), false)
  check(legacy, b, false)
  check(a, { ...b, trialContext: undefined }, false)
  configure([...cases, { id: 'refund', goals: ['退款', '退回款项'] }])
  check(a, job('new', alias), false)
  check(a, b, true)
  configure([...cases, { id: 'other', goals: ['退回款项', alias] }])
  assert.match(job('new', alias).harness.error, /验收|检查项/)
})
