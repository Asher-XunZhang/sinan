// Run after live-prompt-delivery.mjs baseline. Use only its isolated benchmark transcripts.
import { readFileSync, writeFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { seed, change, log } from '../plugins/codex-council/lib/domain.mjs'
import { optimizer } from '../plugins/codex-council/lib/prompt-office.mjs'
import { invoke } from '../plugins/codex-council/lib/runner.mjs'
const dir = resolve(process.env.SINAN_TEST_HOME || 'output/optimization')
const model = process.env.SINAN_TEST_MODEL || 'gpt-6.3-astra'
const models = [{ name: model, levels: ['low'] }]
let state = seed(models)
const db = {
  read: () => state,
  update(fn) {
    const next = structuredClone(state)
    fn(next)
    state = next
  },
}
const org = state.orgs[0]
const key = 'benchmark'
state.projects = [{ id: key, org: org.id }]
state.jobs = [0, 1, 2].map((i) => ({
  ...JSON.parse(readFileSync(join(dir, 'history-' + i + '.json'))),
  org: org.id,
  project: key,
}))
const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-replay-')))
try {
  for (const action of [
    { type: 'assignEditor', editor: 'specialist', model, effort: 'low' },
    { type: 'optimizePrompts', tune: true, scope: { project: key }, excerpts: true },
  ]) {
    change(
      state,
      { ...action, org: org.id, rev: org.rev, generation: org.promptOffice?.generation || 0 },
      models,
    )
  }
  const engine = optimizer(
    db,
    home,
    async (...args) => {
      const answer = await invoke(...args)
      console.log(
        args[0].outputSchema.properties.answers ? 'blind evaluation' : 'generation',
        answer.tokens,
      )
      return answer
    },
    log,
  )
  await engine.tick()
  const p = state.orgs[0].promptOffice
  writeFileSync(join(dir, 'search.json'), JSON.stringify(p, null, 2))
  console.log(p.last.message, p.last.reason)
  assert(!p.run)
  assert(p.last.calls >= 1 && p.last.calls === p.last.metered)
  assert(p.last.replays >= 1)
  assert(!p.last.failed || p.trials?.length, '未能完成候选评测')
  // Use only the accepted version. A rejected candidate never reaches production or this arm.
  writeFileSync(join(dir, 'candidate-office.json'), JSON.stringify(p, null, 2))
} finally {
  rmSync(home, { recursive: true, force: true })
}
