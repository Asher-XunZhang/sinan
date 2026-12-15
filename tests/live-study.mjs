import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change } from '../plugins/codex-council/lib/domain.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { modelCatalog } from '../plugins/codex-council/lib/templates.mjs'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
const home = realpathSync(mkdtempSync(tmpdir() + '/council-vote-'))
const models = modelCatalog(),
  db = openStore(home, models),
  q = scheduler(db, home, undefined, models, async () => [
    {
      thread: '00000000-0000-0000-0000-000000000001',
      title: '测试对话',
      turn: '1',
      key: 'T1',
      text: '用户 请核对接口响应中的空字段。回复 只检查了正常返回。',
    },
    {
      thread: '00000000-0000-0000-0000-000000000001',
      title: '测试对话',
      turn: '2',
      key: 'T2',
      text: '用户 上次漏测了空字段，必须把字段缺失、显式 null、空字符串三个用例分开。回复 后端工程师逐项补上三个用例，均已运行通过。',
    },
    {
      thread: '00000000-0000-0000-0000-000000000001',
      title: '测试对话',
      turn: '3',
      key: 'T3',
      text: '用户 这次覆盖完整，请后端工程师今后复用这套核对步骤。',
    },
  ])
try {
  db.update((s) => {
    const o = s.orgs[0]
    o.roles.forEach((r) => {
      r.model = process.env.SINAN_TEST_MODEL || ''
      r.effort = 'low'
    })
    o.policy.mode = 'auto'
    change(
      s,
      {
        type: 'study',
        threads: [{ id: '00000000-0000-0000-0000-000000000001', title: '测试对话' }],
        org: o.id,
        rev: o.rev,
        goal: '根据选中对话给后端工程师提炼一条有证据的执行方法，不变更岗位。',
      },
      models,
    )
  })
  q.tick()
  const start = Date.now()
  while (true) {
    const j = db.read().jobs[0]
    if (!['running', 'queued'].includes(j.status)) {
      console.log(
        j.status,
        j.message?.slice(-500),
        j.steps.map((x) => [x.phase, x.role, x.approve, x.summary.slice(0, 110)]),
        db.read().events[0]?.message,
        db.read().orgs[0].roles.length,
      )
      const e = db.read().events[0]
      console.log('proposal', e.proposal, e.plan?.methods, e.citations)
      if (j.status !== 'done' || e.proposal !== 'pending' || !e.plan?.methods.length) process.exitCode = 1
      break
    }
    if (Date.now() - start > 300000) throw Error('timeout')
    await wait(1000)
  }
} finally {
  await q.stop()
  db.close()
  rmSync(home, { recursive: true, force: true })
}
