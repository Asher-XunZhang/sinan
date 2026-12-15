// Exercise the real app-server protocol without touching the user's organization.
import assert from 'node:assert/strict'
import { realpathSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { questions } from '../plugins/codex-council/lib/dialogue.mjs'
import { change } from '../plugins/codex-council/lib/domain.mjs'
import { modelCatalog } from '../plugins/codex-council/lib/templates.mjs'
const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-reply-')))
const models = modelCatalog()
const db = openStore(home, models),
  office = questions(db, home)
try {
  db.update((s) => {
    s.orgs[0].roles[0].model = process.env.SINAN_TEST_MODEL || ''
    s.orgs[0].roles[0].effort = 'low'
  })
  const o = db.read().orgs[0]
  const a = {
    type: 'roleMessage',
    actor: o.roles[0].id,
    org: o.id,
    rev: o.rev,
    text: '你认为要不要合并前端工程师与后端工程师两个岗位？只讨论，不要执行。请用约 180 字说明判断依据和两种情况下的取舍。',
  }
  const frames = []
  const id = db.update((s) => change(s, a, models))
  const off = office.listen(o.id, (x) => {
    if (x.id === id && x.text) frames.push(x.text)
  })
  await office.ask(a, id)
  off()
  const m = db.read().orgs[0].dialogue[0]
  console.log({
    status: m.status,
    route: m.route,
    fragments: frames.length,
    first: frames[0]?.length,
    total: m.reply?.length,
    error: m.error,
  })
  assert.equal(m.route, 'answer')
  assert.equal(db.read().jobs.length, 0)
  assert.ok(frames.some((x) => x.length < m.reply.length && m.reply.startsWith(x)))
  assert.equal(frames.at(-1).trim(), m.reply)
} finally {
  await office.stop()
  db.close()
  rmSync(home, { recursive: true, force: true, maxRetries: 4 })
}
