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
  q = scheduler(db, home)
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
        type: 'audit',
        org: o.id,
        rev: o.rev,
        goal: '这是一个新建的开源文档团队，暂时没有任务历史。根据确定的新项目需求，在产品总监下设两名负责不同文档库的校对员，保留已有角色和职责。请各位独立评估是否赞成这项扩编。',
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
      if (j.status !== 'done') process.exitCode = 1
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
