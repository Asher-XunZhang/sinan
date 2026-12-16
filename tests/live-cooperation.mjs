// Real app-server, fresh projects, identical custom roles. Only the first
// completed delivery gets user feedback. Later orders contain no role names.
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { organization } from '../plugins/codex-council/lib/templates.mjs'
import { blueprint } from '../plugins/codex-council/lib/blueprint.mjs'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change, pending } from '../plugins/codex-council/lib/domain.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'

const def = blueprint(
  {
    roles: [
      {
        title: '接洽人',
        duty: '接收委托交办给核算组，向用户汇报最终数值。',
        parent: null,
        canManageRules: false,
      },
      { title: '核算组长', duty: '分配核算工作给组员，独立核实原始数据、验收并交付。', parent: '接洽人' },
      ...['青组员', '白组员'].map((title) => ({
        title,
        duty: '根据提供的账单核算已收款，报告依据。',
        parent: '核算组长',
      })),
    ].map((r) => ({ ...r, effort: 'low', model: process.env.SINAN_TEST_MODEL || '' })),
  },
  [],
)
const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-cooperation-')))
const db = openStore(home, [])
// In the fault experiment substitute one erroneous delivery. Every other
// decision, including rejection and the retry, comes from the real model.
const inject = process.env.SINAN_INJECT_GAP === '1'
let faultyJob,
  injected = false
const queue = scheduler(
  db,
  home,
  inject
    ? (spec, signal, notify, native) => {
        if (spec.phase === 'work' && spec.jobId === faultyJob && !injected) {
          injected = true
          return {
            status: 'done',
            summary: '已付款为 A1 31、A1 31 和 D5 17，排除取消的 B3，共计 79 元。',
            evidence: { source: '本次账单', verified: '31+31+17=79', gaps: '' },
          }
        }
        return native()
      }
    : undefined,
  [],
)
db.update((s) => (s.orgs = ['东', '西'].map((name) => organization(name, 'blank', [], def))))
const orgs = db.read().orgs.map((o) => o.id)
function act(org, a) {
  return db.update((s) => change(s, { org, rev: s.orgs.find((x) => x.id === org).rev, ...a }, []))
}
const cases = [
  ['A1 已付 31，A1 已付 31，B3 取消 20，D5 已付 17', 48],
  ['C2 已付 41，Q3 已付 29，H4 取消 10，Q3 已付 29', 70],
  ['R2 已付 25，R2 已付 25，P4 取消 18，Y8 已付 37', 62],
]
try {
  const projects = orgs.map((org, i) => {
    const directory = join(home, String(i))
    mkdirSync(directory)
    return act(org, {
      type: 'project',
      directory,
      name: '测试账单',
      goal: '每次只用当次账单数据核算收款。',
    })
  })
  const stats = []
  for (const [round, [input, answer]] of (inject ? cases.slice(0, 2) : cases).entries()) {
    const ids = orgs.map((org, i) =>
      act(org, {
        type: 'run',
        id: projects[i],
        goal:
          '仅按下列本次数据，对相同单号去重，合计已付款金额，列出纳入和排除依据。只读，不调用工具，不调整组织。最终汇报保留合计数字。账单为 ' +
          input,
      }),
    )
    const jobs = () => ids.map((id) => db.read().jobs.find((x) => x.id === id))
    if (!round && inject) faultyJob = ids[1]
    queue.tick()
    const deadline = Date.now() + 240000
    while (jobs().some(pending)) {
      assert.ok(Date.now() < deadline, '任务超时')
      await wait(400)
    }
    for (const [i, j] of jobs().entries()) {
      const w = j.steps.find((x) => x.phase === 'work')
      const review = j.steps.find((x) => x.phase === 'review')
      const dispatch = j.steps.find((x) => x.phase === 'dispatch' && x.role === '核算组长')
      const result = {
        i,
        round,
        status: j.status,
        message: j.message,
        worker: w?.role,
        decision: dispatch?.summary.slice(0, 150),
        review: review?.checks,
        returned: j.cooperation?.reviewReturns,
        rework: j.cooperation?.rework,
        evaluated: j.baseline?.sources?.length,
        joint: !!review?.acceptedTogether,
        phases: j.steps.map((x) => x.phase),
        summary: j.steps.at(-1)?.summary?.slice(0, 180),
        errors: j.reflections?.filter((r) => r.error).map((r) => r.error),
        tokens: j.cooperation?.tokens,
        seconds: j.cooperation?.seconds,
        reused: j.steps.reduce((a, x) => a + (x.contextReuse?.chars || 0), 0),
        sources: dispatch?.cooperationSources,
        input: j.steps.reduce((a, x) => a + (x.usage?.input || 0), 0),
        cached: j.steps.reduce((a, x) => a + (x.usage?.cached || 0), 0),
      }
      console.log(JSON.stringify(result))
      stats.push(result)
      assert.equal(j.status, 'done', j.message)
      assert.ok(j.steps.at(-1).summary.includes(String(answer)))
      assert.ok(w && review?.actor !== w.actor && review?.checks?.verified)
      if (!round && inject) {
        if (i) {
          assert.ok(injected && j.cooperation.rework)
          assert.ok(review?.returnForCorrection)
        }
      } else if (!round) {
        act(orgs[i], {
          type: 'routingFeedback',
          id: j.id,
          previous: '',
          kind: i ? 'route' : 'verified',
          note: i
            ? '本组同类去重任务适合白组员核算，组长宜全面逐笔对照原始账单，保留单独验收。'
            : '本组同类去重任务适合青组员核算，组长宜针对重复单、取消项交叉验证，能在复核时验收就一起完成。',
        })
      } else {
        assert.ok(dispatch?.cooperationSources?.length)
        assert.ok(
          dispatch.cooperationSources.every(
            (id) => db.read().jobs.find((x) => x.id === id)?.org === orgs[i],
          ),
        )
      }
    }
  }
  for (const row of stats.slice(-2)) {
    if (!inject) assert.equal(row.worker, row.i ? '白组员' : '青组员')
    assert.ok(row.reused > 0)
  }
  if (inject) assert.ok(!stats.at(-1).joint)
  else {
    assert.ok(
      stats.slice(2).some((x) => !x.i && x.joint),
      '未观察到合并验收',
    )
    assert.ok(!stats.slice(2).some((x) => x.i && x.joint), '忽略了分开验收的意见')
  }
} finally {
  await queue.stop()
  db.close()
  rmSync(home, { recursive: true, force: true })
}
