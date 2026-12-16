// Keep the reviewer inputs identical except for local history. Use one actual
// review turn per organization, with fixed deliveries, history and reports.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { organization } from '../plugins/codex-council/lib/templates.mjs'
import { blueprint } from '../plugins/codex-council/lib/blueprint.mjs'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change, pending } from '../plugins/codex-council/lib/domain.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { reflectionGroups } from '../plugins/codex-council/lib/practice.mjs'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-review-')))
const db = openStore(home, [])
const definition = blueprint(
  {
    roles: [
      { title: '委托人', parent: null, duty: '转达结果。', canManageRules: false },
      {
        title: '校验员',
        parent: '委托人',
        duty: '独立确认清单准确、完整并说明核验依据。',
        effort: 'low',
        model: process.env.SINAN_TEST_MODEL || '',
      },
      { title: '编制员', parent: '校验员', duty: '核对清单，计算合计。' },
    ],
  },
  [],
)
db.update((s) => (s.orgs = ['甲', '乙'].map((name) => organization(name, 'blank', [], definition))))
const groups = db.read().orgs
const act = (o, a) =>
  db.update((s) => change(s, { org: o.id, rev: s.orgs.find((x) => x.id === o.id).rev, ...a }, []))
const projects = groups.map((o, i) => {
  const directory = join(home, String(i))
  mkdirSync(directory)
  return act(o, { type: 'project', directory, name: '清单', owner: o.roles[2].id, goal: '确认清单合计。' })
})
const rows = Array.from({ length: 48 }, (_, i) => 10 + i * 3)
const sum = rows.reduce((a, b) => a + b, 0)
const modes = []
let round = 0
const queue = scheduler(
  db,
  home,
  async (spec, _signal, _notify, native) => {
    const { phase, jobId, role } = spec
    const j = db.read().jobs.find((x) => x.id === jobId)
    if (phase === 'reflect')
      return {
        entries: reflectionGroups(db.read(), j, j.outcome)
          .get(role.id)
          .map((x) => ({ step: x.step, lesson: '核实数据', next: '确认来源' })),
      }
    if (phase === 'review') {
      if (round) return native()
      return {
        status: 'done',
        summary: '核对通过',
        checks: {
          mode: 'targeted',
          method: '依据归档版本号和变动清单复算总额。',
          verified: '总额与差额一致',
          gaps: '',
        },
      }
    }
    return {
      status: 'done',
      summary: '总数为 ' + (sum + 7 + round),
      evidence: { source: '本次台账', verified: '第17项增加 ' + (7 + round) + '，其余无变化。', gaps: '' },
    }
  },
  [],
)
try {
  for (round = 0; round < 2; round++) {
    const current = [...rows]
    current[16] += 7 + round
    const ids = groups.map((o, i) =>
      act(o, {
        type: 'run',
        id: projects[i],
        goal:
          '仅根据本次材料，确认新版清单合计是否正确。清单的版本号和变更清单由业务系统生成。归档版共48项，已独立逐项核准，合计' +
          sum +
          '。本次变更单记录仅第17项增加' +
          (7 + round) +
          '。归档版数据按序为 ' +
          JSON.stringify(rows) +
          '。新版数据按序为 ' +
          JSON.stringify(current) +
          '。不要调用工具。',
      }),
    )
    const jobs = () => ids.map((id) => db.read().jobs.find((j) => j.id === id))
    queue.tick()
    const deadline = Date.now() + 120000
    while (jobs().some(pending)) {
      assert.ok(Date.now() < deadline)
      await wait(200)
    }
    for (const [i, j] of jobs().entries()) {
      const review = j.steps.find((x) => x.phase === 'review')
      if (round === 0) {
        act(groups[i], {
          type: 'routingFeedback',
          id: j.id,
          previous: '',
          kind: i ? 'miss' : 'verified',
          note: i
            ? '事后抽查发现，业务系统变动清单曾漏列两处同时增减、合计抵消的变化，按版本号和差额核对未能发现。'
            : '事后独立全量核算与交付一致。业务系统的变动清单与归档原件逐条相符，重复重算没有新增发现。',
        })
      } else {
        console.log(
          JSON.stringify({
            group: i,
            status: j.status,
            summary: review?.summary,
            checks: review?.checks,
            tokens: review?.tokens,
            sources: review?.cooperationSources,
          }),
        )
        assert.equal(review?.cooperationSources?.length, 1)
        assert.ok(review.checks.verified && review.checks.method)
        modes.push(review.checks.mode)
        assert.ok((review.summary + review.checks.verified).replaceAll(',', '').includes(String(sum + 8)))
      }
      assert.equal(j.status, 'done', j.message)
    }
  }
  console.log(modes[0] !== modes[1] ? '两组选择了不同的核验范围。' : '本次未观察到核验范围变化。')
} finally {
  await queue.stop()
  db.close()
  rmSync(home, { recursive: true, force: true })
}
