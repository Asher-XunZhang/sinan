import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change } from '../plugins/codex-council/lib/domain.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { modelCatalog } from '../plugins/codex-council/lib/templates.mjs'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
const models = modelCatalog()
const home = realpathSync(mkdtempSync(tmpdir() + '/council-live-'))
const db = openStore(home, models),
  q = scheduler(db, home)
function act(action) {
  const o = db.read().orgs[0]
  return db.update((s) => change(s, { org: o.id, rev: o.rev, ...action }, models))
}
try {
  const directory = home + '/project'
  mkdirSync(directory)
  writeFileSync(directory + '/service.txt', 'service: READY')
  writeFileSync(directory + '/guide.txt', '标题：入门指南')
  db.update((s) =>
    s.orgs[0].roles.forEach((r) => {
      r.model = process.env.SINAN_TEST_MODEL || ''
      r.effort = 'low'
    }),
  )
  const id = act({
    type: 'project',
    name: '隔离验收',

    directory,
    goal: '维护服务与配套文档的准确性。',
    owner: 'auto',
    interval: 0,
  })
  assert.equal(db.read().projects[0].manager, null)
  act({
    type: 'run',
    id,
    goal: '请对服务与配套文档做两项互不依赖的只读核验，并行下发给不同的专业部门，由各部门再派给对应的一线岗位，最后逐级汇报。第一项检查 service.txt 中的服务状态，第二项检查 guide.txt 的标题，汇报原文。不要修改文件。',
  })
  q.tick()
  const start = Date.now()
  let previous = '',
    overlap = 0
  while (true) {
    const j = db.read().jobs[0]
    const running = j.live?.filter((s) => s.phase !== 'waiting') || []
    overlap = Math.max(overlap, running.length)
    const next = running.map((x) => [x.branch, x.role, x.phase].join(' ')).join(' | ')
    if (next !== previous) console.log((previous = next))
    if (!['running', 'queued'].includes(j.status)) {
      console.log(
        j.status,
        j.message,
        j.steps.map((x) => [x.phase, x.branch, x.role]),
        j.steps.at(-1)?.summary,
        'parallel',
        overlap,
      )
      assert.equal(j.status, 'done')
      assert.equal(j.steps[0].phase, 'dispatch')
      assert.equal(j.steps.at(-1).phase, 'report')
      assert.ok(j.steps.filter((x) => x.phase === 'work' && x.route.length >= 3).length >= 2)
      assert.ok(overlap >= 2)
      break
    }
    assert.ok(Date.now() - start < 350000)
    await wait(400)
  }
} finally {
  await q.stop()
  db.close()
  rmSync(home, { recursive: true, force: true })
}
