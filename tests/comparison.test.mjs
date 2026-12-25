import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { comparable, similar } from '../plugins/codex-council/lib/comparable.mjs'
import { projectHarness } from '../plugins/codex-council/lib/project-harness.mjs'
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
        { phase: 'work', tokens: 100 },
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
  return { configure, job, check }
}

test('similar wording cannot qualify a larger job or a changed order for adoption', (t) => {
  const { job, check } = fixture(t)
  const a = job('past', goal)
  check(a, job('new', goal), true)
  check(a, job('new', extra), false)
  assert.deepEqual(similar([a], job('new', extra)), [a])
  check(a, job('new', alias), false)
  check(a, { ...job('new', goal), dialogue: [{ kind: 'order', text: '追加回填旧数据' }] }, false)
  assert.equal(
    comparable([job('past', '更新 1 个账户的账单导出')], job('new', '更新 100 个账户的账单导出')).length,
    0,
  )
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
