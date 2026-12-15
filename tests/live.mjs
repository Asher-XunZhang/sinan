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
  writeFileSync(directory + '/sample.txt', 'sinan-5927')
  db.update((s) =>
    s.orgs[0].roles.forEach((r) => {
      r.model = process.env.SINAN_TEST_MODEL || ''
      r.effort = 'low'
    }),
  )
  const id = act({
    type: 'project',
    name: '隔离验收',
    manager: db.read().orgs[0].roles[6].id,
    directory,
    goal: '只读核对 sample.txt 内容。',
    owner: 'auto',
    interval: 0,
  })
  const seen = new Set()
  for (const pass of [1, 2]) {
    act({
      type: 'run',
      id,
      goal: '请派一位后端工程师读取 sample.txt，按 UTF-8 逐字节核对内容和换行并汇报原文，不需推测历史编码。不要修改。',
    })
    q.tick()
    const start = Date.now()
    let previous = ''
    while (true) {
      const j = db.read().jobs[0]
      const state = [j.status, j.phase, j.current].join(' ')
      if (previous !== state) console.log((previous = state))
      if (!['running', 'queued'].includes(j.status)) {
        console.log(
          j.steps.map((x) => [x.phase, x.role, x.summary.slice(0, 300)]),
          j.message?.slice(-650),
        )
        console.log(
          'archival',
          j.sessions?.map((s) => [s.role, s.turns, s.status]),
          'reflection errors',
          j.reflections?.filter((r) => r.error),
        )
        assert.equal(j.status, 'done')
        assert.ok(j.reflections.every((x) => x.status === 'done'))
        assert.equal(j.sessions.length, new Set(j.steps.map((x) => x.actor)).size)
        for (const t of j.sessions) {
          assert.ok(!seen.has(t.threadId))
          seen.add(t.threadId)
          assert.equal(t.status, 'archived')
          const turns = [...j.steps, ...j.reflections].filter((x) => x.actor === t.actor)
          assert.ok(turns.every((x, i) => x.threadId === t.threadId && x.round === i + 1))
          assert.equal(new Set(turns.map((x) => x.turnId)).size, turns.length)
          assert.equal(t.turns, turns.length)
        }
        assert.deepEqual(
          j.steps.map((x) => x.phase),
          ['dispatch', 'work', 'review', 'accept', 'report'],
        )
        assert.equal(j.steps[0].actor, j.manager)
        assert.equal(j.steps[3].actor, j.manager)
        assert.equal(j.steps[2].role, '研发总监')
        assert.ok(j.steps[1].tokens > 0)
        assert.ok(j.steps.at(-1).summary.includes('sinan-5927'))
        assert.ok(j.steps.every((step) => step.practice.lesson && step.practice.next))
        console.log(
          'role reflections',
          j.steps.map((step) => [step.phase, step.practice.used, !!step.practice.how]),
        )
        const work = j.steps.find((st) => st.phase === 'work')
        const book = db.read().orgs[0].books[work.actor]
        console.log(
          'practice',
          work.practice,
          work.offered,
          book?.methods.map((m) => [m.id, m.good, m.verified, m.crossProject]),
        )
        if (pass === 2)
          assert.ok(work.offered.includes(work.practice.used), 'previous practice was not reused')
        break
      }
      assert.ok(Date.now() - start < 300000, 'live execution timeout')
      await wait(800)
    }
  }
} finally {
  await q.stop()
  db.close()
  rmSync(home, { recursive: true, force: true })
}
