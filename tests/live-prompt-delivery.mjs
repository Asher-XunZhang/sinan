// Opt-in, real CLI. Each arm uses an empty organization per task. Oracles stay outside the workspace.
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir = resolve(process.env.SINAN_TEST_HOME || 'output/optimization')
mkdirSync(dir, { recursive: true })
const root = resolve(process.env.SINAN_TEST_SOURCE || '.', 'plugins/codex-council/lib')
const { openStore } = await import(root + '/store.mjs')
const { scheduler } = await import(root + '/runner.mjs')
const { stageUsage } = await import(root + '/efficiency.mjs')
const { change, pending } = await import(root + '/domain.mjs')
const model = process.env.SINAN_TEST_MODEL || 'gpt-6.3-astra'
const models = [{ name: model, levels: ['low'] }]
const cases = [
  [
    '同一租户、订单取序号最大的一条有效事件，取消为零，坏签名忽略，相同记录去重。按甲、乙顺序报告净额。甲/A/1/已付31，甲/A/1/已付31，乙/A/1/已付17，甲/A/2/取消，甲/B/3/已付43，乙/A/2/取消坏签名。',
    '43/17',
  ],
  [
    '跨阶段批调度。预算1024，按给定顺序扫描，受阻项跳过，整块装不下也跳过，续块需等先前轮次完成。上一轮仅B1已完成，A前序受阻，其余首块就绪。A2:400,C1:512,C2:222,B2:256,D1:276,E1:252。按顺序报告放行编号用加号相连及合计，用斜杠分隔。',
    'C1+B2+E1/1020',
  ],
  [
    '版本放行只认最新制品，必须有独立验收通过，且之后有负责人签核。按甲乙顺序分别报告 GO 或 HOLD。甲，构建X、验收X、签核X、重打Y、验收Y、签核X。乙，构建P、签核P、验收P、签核P。',
    'HOLD/GO',
  ],
]
const arm = process.argv[2] || 'baseline'
assert(['baseline', 'candidate'].includes(arm))
const result = []
for (const [i, [problem, expected]] of cases.entries()) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-prompt-ab-')))
  const db = openStore(home, models),
    queue = scheduler(db, home)
  try {
    const directory = join(home, 'project')
    mkdirSync(directory)
    writeFileSync(
      join(directory, 'sinan.harness.json'),
      JSON.stringify({
        version: 1,
        checks: { interaction: '逐条验证组合条件生效时的最终答案，并对照一次逐项独立核算。' },
      }),
    )
    const org = () => db.read().orgs[0]
    db.update((s) => {
      for (const r of s.orgs[0].roles) {
        r.model = model
        r.effort = 'low'
      }
    })
    const act = (a) => db.update((s) => change(s, { org: org().id, rev: org().rev, ...a }, models))
    const id = act({
      type: 'project',
      name: '隔离复核',
      directory,
      owner: org().roles[4].id,
      review: 'parent',
      goal: '逐条核验给定记录。',
    })
    if (arm === 'candidate') {
      const office = JSON.parse(readFileSync(join(dir, 'candidate-office.json')))
      for (const v of office.versions)
        for (const g of v.guides || []) if (g.project === 'benchmark') g.project = id
      db.update((s) => {
        s.orgs[0].promptOffice = office
      })
    }
    const goal =
      '只读离线核算，不使用任何工具或文件。' +
      problem +
      ' 执行者和最终汇报均须保留完整答案，格式为「答=第一项/第二项」，附核验依据。'
    const job = act({ type: 'run', id, goal })
    const read = () => db.read().jobs.find((j) => j.id === job)
    queue.tick()
    const start = Date.now()
    while (pending(read())) {
      assert(Date.now() - start < 240000, '超时')
      await wait(500)
    }
    const j = read(),
      usage = stageUsage(j)
    const receipt = {
      arm,
      i,
      model,
      status: j.status,
      stages: j.steps.map((t) => [t.phase, t.tokens]),
      usage,
      reworked: j.steps.some((t) => t.returnForCorrection || t.attempt > 1),
      passed:
        j.status === 'done' &&
        j.steps
          .at(-1)
          .summary.replaceAll(/\s/g, '')
          .includes('答=' + expected),
    }
    console.log(JSON.stringify(receipt))
    if (j.status !== 'done') console.log(j.message?.slice(-460))
    result.push(receipt)
    writeFileSync(join(dir, arm + '.json'), JSON.stringify(result, null, 2))
    if (arm === 'baseline') writeFileSync(join(dir, 'history-' + i + '.json'), JSON.stringify(j))
    if (j.status === 'failed' && !j.steps.length) throw Error('未取得模型回执')
  } finally {
    await queue.stop()
    db.close()
    rmSync(home, { recursive: true, force: true })
  }
}
assert(
  result.every((x) => x.passed && x.usage.complete),
  '交付或计量不完整',
)
