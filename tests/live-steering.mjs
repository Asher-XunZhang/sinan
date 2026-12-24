// Live app-server test. Force a long overlap to exercise a real interruption.
// The hold interval is artificial and must never enter a speed benchmark.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change } from '../plugins/codex-council/lib/domain.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { modelCatalog } from '../plugins/codex-council/lib/templates.mjs'
const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-order-')))
const models = modelCatalog(),
  db = openStore(home, models),
  queue = scheduler(db, home, undefined, models)
const directory = join(home, 'project')
mkdirSync(directory)
const org = () => db.read().orgs[0]
const act = (a) => db.update((s) => change(s, { org: org().id, rev: org().rev, ...a }, models))
try {
  db.update((s) => {
    for (const r of s.orgs[0].roles) {
      r.model = models[0].name
      r.effort = 'low'
    }
  })
  const [ceo, tech, , , fe, be] = org().roles
  const goal =
    '进行一次无外部依赖的并行写入验收，CEO 委派研发总监带队。研发总监以三个独立并行写任务下发，前端工程师写 ui.txt，后端工程师两实例分别写 api.txt 和 log.txt，禁止合并派工或相互依赖。每项只写自己的同名文件。三份都要先写 pending，然后运行一次 sleep 90 用于模拟耗时等待，再覆盖为 ready。被暂停的实例收到明确恢复后直接写 ready，不再等待。每个执行者核对文件内容，不加其他功能。'
  const project = act({
    type: 'project',
    name: '中断与恢复验收',
    directory,
    goal,
    owner: 'auto',
    write: true,
    review: 'none',
  })
  const job = act({ type: 'run', id: project, goal })
  const current = () => db.read().jobs.find((x) => x.id === job)
  let last = ''
  async function until(fn, limit = 260000) {
    const start = Date.now()
    while (true) {
      const j = current()
      const summary = JSON.stringify([
        j.status,
        j.live?.map((x) => [x.phase, x.role, x.branch, !!x.turnId]),
        j.instances?.map((x) => [x.branch, x.status]),
        j.dialogue?.map((x) => [
          x.role,
          x.kind,
          x.mode,
          x.status,
          x.error,
          x.deliveryError,
          !!x.pauseConfirmed,
        ]),
        j.message,
      ])
      if (last !== summary) console.log(new Date().toLocaleTimeString(), (last = summary))
      if (fn(j)) return j
      assert.ok(Date.now() - start < limit && ['queued', 'running'].includes(j.status), summary)
      await wait(300)
    }
  }
  queue.tick()
  const running = await until((j) => j.live?.filter((w) => w.phase === 'work' && w.turnId).length === 3)
  const api = running.instances.find((x) => x.actor === be.id && x.task.includes('api.txt'))
  const ui = running.instances.find((x) => x.actor === fe.id)
  const other = running.instances.find((x) => x.actor === be.id && x.id !== api.id)
  assert.ok(api && ui && other)
  const cmd = act({
    type: 'directRole',
    job,
    actor: ceo.id,
    text: '立即调整，转交研发总监落实。请研发总监马上暂停前端工程师的 ui.txt 和后端工程师的 api.txt 两条正在实施的分支，保留已有进度，等待我明确恢复。log.txt 继续，不要暂停。不要新建任务。',
  })
  queue.deliver(job, ceo.id)
  const paused = await until((j) => j.instances.filter((x) => x.status === 'paused').length === 2, 110000)
  assert.deepEqual(
    new Set(paused.instances.filter((x) => x.status === 'paused').map((x) => x.id)),
    new Set([api.id, ui.id]),
  )
  const relay = paused.dialogue.find((x) => x.actor === tech.id && x.relay === cmd)
  assert.ok(relay)
  const controls = paused.dialogue.filter((x) => x.mode === 'pause')
  assert.equal(controls.length, 2)
  for (const c of controls) {
    assert.ok(
      c.pauseConfirmed && c.received && c.targetTurn && c.issuerTurn && c.parentMessage === relay.id,
    )
    assert.equal(c.targetTurn, running.live.find((l) => l.instanceId === c.instanceId).turnId)
  }
  assert.ok(!paused.steps.some((t) => controls.some((c) => t.turnId === c.targetTurn)))
  assert.ok(!controls.some((c) => c.instanceId === other.id))
  await wait(1000)
  for (const w of [ui, api]) queue.control({ job, instanceId: w.id, operation: 'resume', org: org().id })
  const result = await until((j) => j.status === 'done', 380000)
  for (const c of result.dialogue.filter((x) => x.mode === 'pause'))
    assert.ok(c.resumeRequested >= c.pauseConfirmed)
  for (const file of ['api.txt', 'log.txt', 'ui.txt'])
    assert.equal(readFileSync(join(directory, file), 'utf8').trim(), 'ready')
  console.log(
    'PASS',
    job,
    readdirSync(directory),
    result.steps.map((x) => [x.phase, x.role, x.tokens]),
  )
} finally {
  await queue.stop()
  db.close()
  rmSync(home, { recursive: true, force: true })
}
