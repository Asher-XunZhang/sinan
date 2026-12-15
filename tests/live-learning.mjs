// Three distinct inputs; the test never supplies a method ID or answer.
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change, pending } from '../plugins/codex-council/lib/domain.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { modelCatalog } from '../plugins/codex-council/lib/templates.mjs'
const models = modelCatalog()
const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-memory-')))
const db = openStore(home, models),
  queue = scheduler(db, home)
function act(action) {
  const org = db.read().orgs[0]
  return db.update((s) => change(s, { org: org.id, rev: org.rev, ...action }, models))
}
try {
  db.update((s) => {
    for (const r of s.orgs[0].roles) {
      r.model = process.env.SINAN_TEST_MODEL || ''
      r.effort = 'low'
    }
  })
  const worker = db.read().orgs[0].roles[5]
  const project = act({
    type: 'project',
    directory: home,
    owner: worker.id,
    name: '订单复核',
    interval: 0,
    goal: '核对订单台账。任务数据在消息中，无需访问文件。',
  })
  for (const [input, answer] of [
    ['A1 已付 31，A1 已付 31，B3 取消 20，D5 已付 17', 48],
    ['C2 已付 41，Q3 已付 29，H4 取消 10，Q3 已付 29', 70],
    ['R2 已付 25，R2 已付 25，P4 取消 18，Y8 已付 37', 62],
  ]) {
    const id = act({
      type: 'run',
      id: project,
      goal:
        '只依据本条数据，按订单编号去重，仅汇总已付款，列明纳入与排除依据并做一次交叉核对。最终汇报保留合计数字。各岗位都不调用工具、不读写文件。台账为 ' +
        input,
    })
    const job = () => db.read().jobs.find((j) => j.id === id)
    queue.tick()
    const deadline = Date.now() + 240000
    while (pending(job())) {
      assert.ok(Date.now() < deadline, 'task timed out')
      await wait(400)
    }
    const j = job()
    const work = j.steps.find((x) => x.phase === 'work')
    console.log({
      status: j.status,
      answer,
      reported: j.steps.at(-1)?.summary.slice(0, 160),
      offered: work?.offered,
      used: work?.usedMethod?.id,
      learning: j.learning,
      efficiency: db.read().orgs[0].books[worker.id].history[0].economy,
      errors: j.reflections?.filter((x) => x.error).map((x) => x.error),
    })
    assert.equal(j.status, 'done', j.message)
    assert.ok(j.steps.at(-1).summary.includes(String(answer)))
    assert.ok(j.steps.some((x) => x.phase === 'review' && x.actor !== worker.id && x.status === 'done'))
    for (const step of j.steps) {
      const row = db
        .read()
        .orgs[0].books[step.actor].history.find((x) => x.job === id && x.phase === step.phase)
      assert.ok(row?.economy?.next && row.economy.tokens > 0)
      if (answer !== 48) assert.ok(row.economy.baseline > 0)
    }
    const methods = db.read().orgs[0].books[worker.id].methods
    if (answer === 48) assert.ok(methods.some((m) => m.candidate && m.phase === 'work' && m.good === 0))
    else {
      assert.ok(work.offered.includes(work.usedMethod?.id))
      assert.ok(
        methods.some(
          (m) => m.id === work.usedMethod.id && !m.candidate && m.good >= 1 && m.source !== j.id,
        ),
      )
    }
  }
  const last = db.read().jobs[0]
  assert.ok(last.learning.local > 0, 'expected a routine reflection after verified reuse')
  assert.ok(last.learning.tokens > 0)
  const id = act({
    type: 'audit',
    goal: '仅复盘近期三项订单核对。保持现有组织和职责，核对方法在后续任务中的实际采用情况。仅在有证据且现有手册遗漏了必要步骤时提炼候选方法，避免重复。',
  })
  queue.tick()
  const audit = () => db.read().jobs.find((j) => j.id === id)
  const deadline = Date.now() + 240000
  while (pending(audit())) {
    assert.ok(Date.now() < deadline, 'review timed out')
    await wait(400)
  }
  const event = db.read().events.find((e) => e.job === id)
  console.log({
    review: audit().status,
    votes: event?.votes?.map((v) => v.approve),
    effect: event?.message,
    reason: event?.reason?.slice(0, 190),
  })
  assert.equal(audit().status, 'done', audit().message)
  assert.equal(event.votes.length, 3)
  assert.ok(!event.applied)
  assert.equal(db.read().orgs[0].roles.length, 9)
} finally {
  await queue.stop()
  db.close()
  rmSync(home, { recursive: true, force: true })
}
