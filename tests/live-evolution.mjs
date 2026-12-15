import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change, pending } from '../plugins/codex-council/lib/domain.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { modelCatalog } from '../plugins/codex-council/lib/templates.mjs'
import { setTimeout as wait } from 'node:timers/promises'
import { realpathSync, mkdtempSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const tmp = realpathSync(tmpdir()),
  dir = realpathSync(mkdtempSync(join(tmp, 'sinan-design-')))
const models = modelCatalog(),
  db = openStore(dir, models),
  q = scheduler(db, dir)
try {
  const org = db.update((s) =>
    change(
      s,
      {
        type: 'createOrg',
        template: 'blank',
        name: '编辑部',
        definition: {
          roles: [
            {
              title: '主编',
              duty: '负责汇报，组织优化由运营主理人独立负责，不重复提交调整。',
              parent: null,
              effort: 'low',
            },
            {
              title: '运营主理人',
              duty: '每轮审视团队能力与任务的差距，根据实际需要自主调整组织与职责。',
              parent: '主编',
              canManageOrg: true,
              effort: 'low',
            },
            {
              title: '撰稿人',
              duty: '撰写文章，不能复核自己撰写的内容。',
              parent: '运营主理人',
              effort: 'low',
            },
          ],
        },
      },
      models,
    ),
  )
  const o = () => db.read().orgs.find((x) => x.id === org)
  const act = (a) => db.update((s) => change(s, { ...a, org, rev: o().rev }, models))
  const [root, admin] = structuredClone(o().roles)
  const originalIds = new Set(o().roles.map((r) => r.id))
  const p = act({
    type: 'project',
    name: '编辑部周报',
    directory: dir,
    owner: admin.id,
    review: 'none',
    goal: '制定可持续的周报编辑流程，禁止调用工具。',
  })
  const id = act({
    type: 'run',
    id: p,
    goal: '从本周开始每周由撰稿人完成周报，由另一个专职岗位独立核实数字和引用后才可发给主编。主编只做终审，运营主理人只统筹，均不可兼任核实工作。请检查现在的团队能否满足要求，自主解决缺口并说明流程。本次不实际写稿。',
  })
  q.tick()
  let deadline = Date.now() + 240000
  while (db.read().jobs.some(pending)) {
    assert.ok(Date.now() < deadline)
    await wait(500)
  }
  const j = db.read().jobs.find((r) => r.origin === id && r.administrator === admin.id)
  const e = db.read().events.find((x) => x.administrator === admin.id && x.job === j?.id)
  console.log({
    jobs: db.read().jobs.map((j) => [j.kind, j.status, j.message]),
    request: db
      .read()
      .jobs.find((x) => x.id === id)
      .organizationRequests?.[admin.id]?.slice(0, 170),
    applied: !!e?.applied,
    changes: e?.message,
    roles: o().roles.map((r) => [r.title, r.rank, !!r.canManageOrg]),
  })
  assert.deepEqual(o().roles[0], root)
  assert.ok(e?.applied && o().roles.length > 3 && !e.votes)
  const added = o().roles.filter((r) => !originalIds.has(r.id))
  assert.ok(added.every((r) => !r.canManageOrg))
  assert.equal(e.origin, id)
  const follow = act({
    type: 'run',
    id: p,
    owner: 'auto',
    goal: '本周已有初稿，按当前分工，由专职核实岗位本人通过逐级派工核查初稿数字与原始素材。原始素材中甲组 12 条，乙组 19 条，初稿合计 31 条。只核实总数并汇报算式，原始素材完整，无需其他工作或文件，其他人不得代为核实。本轮不要调整分工。',
  })
  q.tick()
  deadline = Date.now() + 240000
  while (db.read().jobs.some(pending)) {
    assert.ok(Date.now() < deadline)
    await wait(500)
  }
  const next = db.read().jobs.find((j) => j.id === follow)
  const step = next.steps.find((s) => s.phase === 'work' && added.some((r) => r.id === s.actor))
  console.log({
    follow: next.status,
    steps: next.steps.map((s) => [s.role, s.phase, s.status]),
    work: step?.summary?.slice(0, 180),
    report: next.steps.at(-1)?.summary.slice(0, 180),
  })
  assert.equal(next.status, 'done', next.message)
  assert.equal(step?.status, 'done')
  assert.ok(step.summary.includes('31'))
  assert.deepEqual(o().roles[0], root)
} finally {
  await q.stop()
  db.close()
  assert.equal(dirname(dir), tmp)
  assert.ok(dir.startsWith(join(tmp, 'sinan-design-')))
  rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
