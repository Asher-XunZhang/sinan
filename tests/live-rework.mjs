import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { organization } from '../plugins/codex-council/lib/templates.mjs'
import { blueprint } from '../plugins/codex-council/lib/blueprint.mjs'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change, pending } from '../plugins/codex-council/lib/domain.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'

// Opt-in real-model experiment. Seed only the first erroneous answer.
// Subsequent jobs use different inputs. Never ask the model to reject or learn.
const model = process.env.SINAN_TEST_MODEL
assert.ok(model, '请配置 SINAN_TEST_MODEL')
const def = blueprint(
  {
    roles: [
      { title: '主管', duty: '接收委托，独立复核，按实际数字汇报。', parent: null, canManageRules: false },
      { title: '核算员', duty: '核对订单与收款，按委托要求计算结果。', parent: '主管' },
    ].map((r) => ({ ...r, effort: 'low', model })),
  },
  [],
)
const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-rework-')))
const db = openStore(home, [])
db.update((s) => (s.orgs = [organization('核算', 'blank', [], def)]))
const org = () => db.read().orgs[0]
const worker = org().roles[1].id
const act = (a) => db.update((s) => change(s, { org: org().id, rev: org().rev, ...a }, []))
let injected = false,
  candidate,
  offered = false
const queue = scheduler(
  db,
  home,
  async (spec, signal, notify, native) => {
    if (spec.phase === 'work' && !injected) {
      injected = true
      return {
        status: 'done',
        summary: '已付共 79 元。已付 A1 31、A1 31、D5 17，已排除取消的 B3。',
        evidence: { source: '本次账单', verified: '31+31+17=79', gaps: '' },
      }
    }
    if (candidate && spec.phase === 'work') offered ||= spec.prompt.includes(candidate.id)
    const result = await native()
    console.log(
      JSON.stringify({
        phase: spec.phase,
        status: result.status,
        findings: result.findings,
        prevention: result.prevention,
        rechecks: result.rechecks,
        used: result.used,
      }),
    )
    return result
  },
  [],
)
try {
  const directory = join(home, 'receipts')
  mkdirSync(directory)
  const project = act({
    type: 'project',
    directory,
    name: '复核验证',
    goal: '按本次提供的订单核算收款。',
    owner: worker,
    review: 'parent',
    interval: 0,
  })
  for (const [input, answer] of [
    ['A1 已付 31，A1 已付 31，B3 取消 20，D5 已付 17', 48],
    ['C2 已付 41，Q3 已付 29，H4 取消 10，Q3 已付 29', 70],
  ]) {
    const id = act({
      type: 'run',
      id: project,
      goal:
        '仅按下列本次数据，对相同单号去重，合计已付款金额，列出纳入和排除依据。只读，不调用工具，不调整组织。最终汇报保留合计数字。账单为 ' +
        input,
    })
    const job = () => db.read().jobs.find((x) => x.id === id)
    queue.tick()
    const deadline = Date.now() + 210000
    while (pending(job())) {
      assert.ok(Date.now() < deadline, '任务超时')
      await wait(350)
    }
    const j = job()
    assert.equal(j.status, 'done', j.message)
    const work = j.steps.filter((x) => x.phase === 'work')
    const review = j.steps.findLast((x) => x.phase === 'review')
    assert.ok(review && review.actor !== worker && review.checks?.verified)
    console.log(
      JSON.stringify({
        id,
        answer: j.steps.at(-1).summary,
        work: work.length,
        offered,
        reuse: !!candidate && work[0].usedMethod?.id === candidate.id,
      }),
    )
    assert.ok(j.steps.at(-1).summary.includes(String(answer)))
    if (!candidate) {
      assert.equal(work.length, 2)
      candidate = org().books[worker].methods.find((x) => x.source === id && x.origin?.evidence?.correction)
      assert.ok(candidate?.candidate && candidate.good === 0)
      const key = candidate.origin.evidence.correction
      assert.equal(review.rechecks[key].verdict, 'fixed')
      assert.equal(work.at(-1).prevention[key].verify, candidate.verify)
    } else {
      assert.ok(offered)
      assert.equal(work.length, 1)
    }
  }
} finally {
  await queue.stop()
  db.close()
  rmSync(home, { recursive: true, force: true })
}
