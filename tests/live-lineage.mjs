import { taskSessions } from '../plugins/codex-council/lib/sessions.mjs'
import { previousSession, rootId, roleTrail } from '../plugins/codex-council/lib/lineage.mjs'
import { withServer, executionTurns } from '../plugins/codex-council/lib/history.mjs'
import { realpathSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const root = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-qa-')))
const s = { orgs: [{ id: 'org' }], jobs: [] }
const signal = AbortSignal.timeout(160000)
const secrets = new Map()
const roles = ['统筹', '校验']
try {
  for (const [id, followUp] of [['A1'], ['A2', 'A1'], ['B1'], ['B2', 'B1']]) {
    const job = {
      id,
      org: 'org',
      kind: 'work',
      directory: root,
      project: 'p',
      status: 'running',
      contextKey: 'same-test',
      steps: [],
      sessions: [],
      followUp,
    }
    s.jobs.unshift(job)
    const pool = taskSessions(
      job,
      root,
      (r) => {
        job.sessions = job.sessions.filter((x) => x.actor !== r.actor).concat(r)
      },
      undefined,
      signal,
      undefined,
      undefined,
      (actor) => ({
        root: rootId(s.jobs, job),
        sources: [],
        previous: previousSession(s, job, actor),
        trail: roleTrail(s, job, actor),
      }),
    )
    try {
      const checks = await Promise.allSettled(
        roles.map(async (actor) => {
          const key = id[0] + actor
          const code = secrets.get(key) || crypto.randomUUID().slice(0, 8)
          secrets.set(key, code)
          const out = await pool.run(
            {
              role: {
                id: actor,
                title: '验收' + actor,
                model: process.env.SINAN_TEST_MODEL || undefined,
                effort: 'low',
              },
              cwd: root,
              write: false,
              prompt:
                '这是独立验收，不调用工具，不读写文件。输出 JSON。' +
                (followUp
                  ? 'answer 仅填上一次给你的校验码，没有则填 none。'
                  : 'answer 仅填本次之前的对话是否给过你校验码，给过填 yes，没给过填 none。本次校验码为 ' +
                    code +
                    '，请记住它。'),
              outputSchema: {
                type: 'object',
                properties: { answer: { type: 'string' } },
                required: ['answer'],
                additionalProperties: false,
              },
            },
            signal,
          )
          const record = job.sessions.find((x) => x.actor === actor)
          console.log(id, actor, record.continuity, out.answer === (followUp ? code : 'none'))
          assert.equal(out.answer, followUp ? code : 'none')
        }),
      )
      for (const x of checks) if (x.status === 'rejected') throw x.reason
    } finally {
      await pool.close(signal)
    }
    job.status = 'done'
  }
  assert.equal(new Set(s.jobs.flatMap((j) => j.sessions.map((t) => t.threadId))).size, 4)
  await withServer(async (rpc) => {
    for (const session of s.jobs.flatMap((j) => j.sessions)) {
      const turns = await executionTurns(rpc, session)
      assert.deepEqual(
        turns.data.map((x) => x.id),
        session.turnIds,
      )
    }
  })
  console.log('4 distinct threads, 8 separate turn histories OK')
} finally {
  rmSync(root, { recursive: true, force: true })
}
