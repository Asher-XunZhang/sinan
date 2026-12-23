// Two isolated, read-only jobs. This is an opt-in model test, never run by npm test.
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change, pending } from '../plugins/codex-council/lib/domain.mjs'
import { scheduler } from '../plugins/codex-council/lib/runner.mjs'
import { modelCatalog } from '../plugins/codex-council/lib/templates.mjs'
const root = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-knowledge-')))
const models = modelCatalog(),
  db = openStore(root, models)
const org = () => db.read().orgs[0]
const act = (a) => db.update((s) => change(s, { org: org().id, rev: org().rev, ...a }, models))
const records = []
const orgText = '优先满足交付时限，同时保留独立验收。'
const roleText = '核对写入范围与接口依赖，再决定能否并行。'
const projects = [
  '互不相交的输出目录分别交付，可并行，编号 Lake。',
  '同一份迁移脚本需要独占写入，应串行，编号 Hill。',
]
const ids = []
const q = scheduler(
  db,
  root,
  async (spec, signal, notify, native) => {
    const i = ids.indexOf(spec.jobId)
    const result = await native()
    const record = {
      i,
      phase: spec.phase,
      org: spec.prompt.includes(orgText),
      role: spec.prompt.includes(roleText),
      lake: spec.prompt.includes('编号 Lake'),
      hill: spec.prompt.includes('编号 Hill'),
      tokens: result.tokens,
      summary: spec.phase === 'work' ? result.summary : undefined,
    }
    records.push(record)
    console.log(JSON.stringify(record))
    return result
  },
  models,
)
try {
  const owner = org().roles[5].id
  for (const [i, name] of ['样例甲', '样例乙'].entries()) {
    const directory = join(root, String(i))
    mkdirSync(directory)
    const id = act({
      type: 'project',
      name,
      owner,
      goal: '两个独立开发功能的写入安排。',
      directory,
      interval: 0,
      write: false,
      review: 'parent',
    })
    db.update((s) => {
      const o = s.orgs[0],
        r = o.roles[5]
      for (const x of o.roles) {
        x.model = process.env.SINAN_TEST_MODEL || ''
        x.effort = process.env.SINAN_TEST_EFFORT || 'low'
      }
      o.principles = {
        current: { version: 1, text: orgText },
        editions: [{ version: 1, text: orgText }],
        reviews: [],
      }
      const b = ((o.books ??= {})[owner] ??= {
        runs: 0,
        blocked: 0,
        seconds: 0,
        duty: r.duty,
        history: [],
        methods: [],
        methodology: { version: 3, text: roleText },
        projects: {},
      })
      b.projects[id] = { methodology: { version: 2, text: projects[i], phases: ['work'] } }
    })
    ids.push(
      act({
        type: 'run',
        id,
        goal: '已知两个功能接口已定，按实施岗位掌握的项目限定决定两项写入如何排期。执行者在结论开头明确写并行或串行及项目中记录的编号，以供复核，说明理由和一项验收标准。仅分析，不读写文件，不调用工具。其他岗位按交付内容核验。',
      }),
    )
  }
  q.tick()
  const deadline = Date.now() + 300000
  while (db.read().jobs.some(pending)) {
    assert.ok(Date.now() < deadline, 'timeout')
    await wait(400)
  }
  console.log(
    JSON.stringify({
      status: db.read().jobs.map((x) => [x.status, x.message?.slice(0, 180)]),
      calls: records.length,
      metered: records.filter((x) => x.tokens > 0).length,
      tokens: records.reduce((a, x) => a + (x.tokens || 0), 0),
    }),
  )
  for (const i of [0, 1]) {
    const x = records.find((x) => x.i === i && x.phase === 'work')
    assert.ok(x?.org && x.role && x.lake === (i === 0) && x.hill === (i === 1))
    assert.match(x.summary, i === 0 ? /并行/ : /串行/)
    assert.match(x.summary, i === 0 ? /Lake/ : /Hill/)
  }
  assert.ok(db.read().jobs.every((j) => j.status === 'done'))
} finally {
  await q.stop()
  db.close()
  rmSync(root, { recursive: true, force: true })
}
