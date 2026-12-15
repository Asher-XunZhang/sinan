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
  q = scheduler(db, home, async (spec, signal, notify, native) => {
    if (spec.phase !== 'dispatch') return native()
    const [ceo, tech, , product, fe] = db.read().orgs[0].roles
    const choices = spec.role.id === ceo.id ? [tech, product] : [fe]
    return {
      reason: '模拟两个团队同时提出同一项需求',
      assignments: choices.map((r) => ({
        role: r.id,
        task: '只读核实 service.txt 中的服务状态，汇报原文。',
        write: false,
        after: [],
      })),
    }
  })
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
  const [, , , product, fe] = db.read().orgs[0].roles
  act({ type: 'link', kind: 'manage', source: product.id, target: fe.id })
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
    goal: '研发和产品都需要前端工程师核对 service.txt 的服务状态。请协调好分工，核实一次即可，报告原文。',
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
      console.log(JSON.stringify(j.conflicts))
      assert.equal(j.status, 'done')
      assert.equal(j.conflicts.length, 1)
      assert.equal(j.conflicts[0].method, 'merge')
      assert.equal(
        j.conflicts[0].opinions.filter((x) => ['negotiate', 'respond'].includes(x.phase)).length,
        2,
      )
      assert.ok(j.steps.at(-1).summary.includes('READY'))
      assert.equal(j.steps[0].phase, 'dispatch')
      assert.equal(j.steps.at(-1).phase, 'report')
      assert.ok(j.steps.filter((x) => x.phase === 'work' && x.route.length >= 3).length === 1)
      assert.equal(j.steps.filter((x) => x.phase === 'accept').length, 2)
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
