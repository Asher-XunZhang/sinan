// Run against an isolated real Codex app server, never the user's organization.
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change, pending } from '../plugins/codex-council/lib/domain.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { questions } from '../plugins/codex-council/lib/dialogue.mjs'
import { modelCatalog } from '../plugins/codex-council/lib/templates.mjs'
import { realpathSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
const tmp = realpathSync(tmpdir()),
  dir = realpathSync(mkdtempSync(join(tmp, 'sinan-switch-')))
const models = modelCatalog(),
  db = openStore(dir, models),
  q = scheduler(db, dir)
const office = questions(db, realpathSync(join(dir, 'review')), undefined, q)
const job = (id) => db.read().jobs.find((x) => x.id === id)
function act(action) {
  const o = db.read().orgs[0]
  const result = db.update((s) => change(s, { org: o.id, rev: o.rev, ...action }, models))
  if (action.type === 'teamRequest') office.ask({ ...action, org: o.id }, result)
  if (action.type === 'cancel') q.cancel(action.id)
  q.tick()
  return result
}
async function until(id, condition, ms = 180000) {
  const end = Date.now() + ms
  while (!condition(job(id))) {
    if (!pending(job(id)) || Date.now() > end)
      throw Error(
        JSON.stringify({
          status: job(id).status,
          message: job(id).message,
          steps: job(id).steps.map((x) => [x.role, x.status, x.summary]),
          meeting: job(id).meetings?.at(-1),
        }),
      )
    await wait(75)
  }
  return job(id)
}
try {
  const directory = join(dir, 'check')
  mkdirSync(directory)
  const value = randomUUID().slice(0, 8)
  writeFileSync(join(directory, 'result.txt'), value)
  db.update((s) => {
    for (const role of s.orgs[0].roles) {
      role.model = process.env.SINAN_TEST_MODEL || ''
      role.effort = 'low'
    }
  })
  const project = act({
    type: 'project',
    directory,
    interval: 0,
    goal: '核对记录',
    name: '临时验收',
    owner: db.read().orgs[0].roles[4].id,
    review: 'none',
  })
  const start = async () => {
    const id = act({
      type: 'run',
      id: project,
      goal: '仅为中断测试，先用只读命令等待 25 秒，再列出目录下的文件名，说明每个文件的用途，不修改文件。',
    })
    await until(id, (j) => j.live?.some((t) => t.turnId))
    return id
  }
  const first = await start()
  const now = Date.now()
  const request = act({
    type: 'teamRequest',
    job: first,
    text: '明确终止当前旧方案，不再等待，整体换成新方案。请研发总监与前端工程师在团队会议中确认交接，确认后仅由前端工程师立即只读核对 result.txt 的原文，在 summary 中给出完整内容。',
  })
  await until(first, (j) => j.dialogue.find((x) => x.id === request).status !== 'thinking', 50000)
  const decision = job(first).dialogue.find((x) => x.id === request)
  assert.equal(decision.decision, 'replace', decision.error || decision.reply)
  const replacement = decision.next
  const resolved = job(replacement).created
  console.log('CEO decided', { elapsed: resolved - now, topic: decision.topic })
  await until(first, (j) => j.status === 'canceled', 30000)
  const next = await until(replacement, (j) => j.status === 'done')
  const meeting = next.meetings?.[0]
  assert.ok(meeting && ['confirmed', 'resolved'].includes(meeting.status), meeting?.error)
  assert.ok(meeting.lines.filter((x) => x.phase === '回应').length >= 2)
  console.log('Meeting verified', {
    status: meeting.status,
    roles: meeting.names,
    lines: meeting.lines.length,
  })
  assert.ok(next.started >= job(first).ended)
  const leader = db.read().orgs[0].roles.find((r) => !r.parent)
  assert.ok(
    db
      .read()
      .orgs[0].books[leader.id].history.some(
        (x) => x.phase === 'coordinate' && x.job === next.id && x.next,
      ),
    'Missing response reflection',
  )
  assert.ok(next.steps.some((s) => s.phase === 'work' && s.summary.includes(value)))
  assert.ok(!job(first).learning)
  console.log('Turn interrupted and new goal verified', {
    stopMs: job(first).ended - resolved,
    takeoverMs: next.started - resolved,
    phases: next.steps.map((x) => x.phase),
  })
  const last = await start()
  const stopped = Date.now()
  act({ type: 'cancel', id: last })
  await until(last, (j) => j.status === 'canceled', 30000)
  assert.ok(db.read().jobs.every((j) => !pending(j)))
  console.log('Emergency stop verified', { stopMs: job(last).ended - stopped })
} finally {
  await office.stop()
  await q.stop()
  db.close()
  assert.equal(dirname(realpathSync(dir)), tmp)
  rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
