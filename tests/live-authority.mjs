// No model replies, permissions or organization plans are injected by the test.
// Every positive change originates in a work turn and goes through the scheduler.
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change, pending } from '../plugins/codex-council/lib/domain.mjs'
import { prepare } from '../plugins/codex-council/lib/governance.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { modelCatalog } from '../plugins/codex-council/lib/templates.mjs'
const models = modelCatalog()
const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-authority-')))
const db = openStore(home, models),
  queue = scheduler(db, home)
const run = (action) => db.update((s) => change(s, action, models))
try {
  const title = '总负责人'
  const roles = [
    [title, '统筹团队，只在有组织演进需要时授权或收回架构权限。'],
    ['组织设计师', '检查岗位重复，拥有权限时主动配置团队层级和交接工作。'],
    ['内容校对', '负责内容校对和资料核验。'],
    ['资料核对员', '负责资料核验。'],
  ].map(([name, duty], i) => ({
    title: name,
    parent: i ? title : null,
    duty,
    effort: 'low',
    model: process.env.SINAN_TEST_MODEL || models[0]?.name || '',
  }))
  const org = run({ type: 'createOrg', template: 'blank', name: '组织演进测试', definition: { roles } })
  const current = () => db.read().orgs.find((o) => o.id === org)
  const act = (a) => run({ ...a, org, rev: current().rev })
  const [root, admin, editor, retiring] = structuredClone(current().roles)
  const project = act({
    type: 'project',
    name: '资料移交',
    owner: retiring.id,
    review: 'none',
    directory: home,
    goal: '检查并优化资料团队的分工。仅做组织设计，不调用工具，不读写文件。',
  })
  const attempt = () => act({ type: 'reorganize', actor: admin.id, goal: '检查分工' })
  assert.throws(attempt, /管理组织架构/)
  async function task(owner, goal) {
    const id = act({ type: 'run', id: project, owner, goal })
    const deadline = Date.now() + 270000
    queue.tick()
    while (db.read().jobs.some(pending)) {
      assert.ok(Date.now() < deadline, 'timed out')
      await wait(400)
    }
    const jobs = db.read().jobs.filter((j) => j.id === id || j.origin === id)
    const audit = jobs.find((j) => j.administrator === owner)
    const event = db.read().events.find((e) => e.job === audit?.id && e.administrator === owner)
    console.log({
      origin: id,
      actor: current().roles.find((r) => r.id === owner)?.title,
      jobs: jobs.map((j) => [j.kind, j.status, j.message]),
      changes: event?.message,
      roles: current().roles.map((r) => [r.title, r.rank, r.canManageOrg, r.canImproveResponse]),
    })
    assert.ok(jobs.every((j) => j.status === 'done'))
    assert.ok(jobs.find((j) => j.id === id).organizationRequests?.[owner])
    assert.ok(audit?.steps.some((s) => s.actor === owner && s.phase === 'propose'))
    assert.ok(!audit.steps.some((s) => s.phase === 'vote'))
    assert.ok(event.applied)
    assert.equal(event.votes, undefined)
    assert.deepEqual(current().roles[0], root)
    assert.equal(current().roles.filter((r) => !r.parent).length, 1)
  }
  const authorized = () =>
    current()
      .roles.filter((r) => r.canManageOrg)
      .map((r) => r.title)
      .sort()
  await task(
    root.id,
    '为解决校对岗位分工重复，本轮由总负责人从现有成员中自行选出唯一专门负责组织设计的成员，同时授予管理组织架构和优化指令响应两项特殊权限。现在仅授权，不改分工。请在本次任务结束后落实。',
  )
  assert.deepEqual(authorized(), [root.title, admin.title].sort())
  assert.ok(current().roles.find((r) => r.id === admin.id).canImproveResponse)
  const tamper = { roster: [root, ...current().roles.slice(1)], relations: [], handoffs: [] }
  assert.throws(() => prepare(db.read(), current(), tamper, models, admin.id), /重复/)
  assert.throws(() => act({ type: 'move', id: root.id, parent: admin.id }), /最高负责人/)
  assert.throws(() => act({ type: 'method', id: root.id, method: 'x' }), /最高负责人/)
  await task(
    admin.id,
    '内容校对和资料核对员两岗长期重复核验同一批资料。现在需要统一复核的责任人。由组织设计师本人在本轮执行时自主提交并落实重组，将资料核对员合并到内容校对，保留内容校对的编号，交接全部项目。另在组织设计师下新增“发布组长”，让内容校对直接向发布组长汇报。其他角色、权限、档位保持不变。总负责人仅汇报，不重复发起调整。',
  )
  const lead = current().roles.find((r) => r.title === '发布组长')
  assert.equal(lead?.parent, admin.id)
  assert.equal(current().roles.find((r) => r.id === editor.id)?.parent, lead.id)
  assert.ok(!current().roles.some((r) => r.id === retiring.id))
  assert.equal(db.read().projects.find((p) => p.id === project).owner, editor.id)
  assert.ok(current().retired.some((r) => r.id === retiring.id && r.to === editor.id))
  assert.deepEqual(authorized(), [root.title, admin.title].sort())
  await task(
    root.id,
    '团队整合已完成。本轮由总负责人收回组织设计师的架构管理和优化指令响应两项特殊权限，其他成员及分工全部保持原样。请在任务结束后落实。',
  )
  assert.ok(!current().roles.find((r) => r.id === admin.id).canImproveResponse)
  assert.deepEqual(authorized(), [root.title])
  assert.throws(attempt, /管理组织架构/)
  assert.equal(current().roles.find((r) => r.id === editor.id)?.parent, lead.id)
  console.log('Verified grant, autonomous reorganization, project handoff, root protection and revocation.')
} finally {
  await queue.stop()
  db.close()
  rmSync(home, { recursive: true, force: true })
}
