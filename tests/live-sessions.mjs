import { taskSessions } from '../plugins/codex-council/lib/sessions.mjs'
import { mkdtempSync, realpathSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const root = realpathSync(mkdtempSync(tmpdir() + '/sinan-thread-'))
const project = root + '/project'
mkdirSync(project)
const a = { id: 'manager', title: '协调员', model: process.env.SINAN_TEST_MODEL || '', effort: 'low' }
const b = { ...a, id: 'reviewer', title: '核查员' }
const token = randomUUID().slice(0, 8)
const threads = new Map()
const group = () =>
  taskSessions({ id: '验收-' + randomUUID().slice(0, 8) }, root, (s) => {
    threads.set(s.threadId, s)
    console.log(s.role, s.threadId, s.status, s.turns, s.error || '')
  })
const first = group(),
  second = group()
const ctl = new AbortController()
const max = setTimeout(() => ctl.abort(), 150000)
const ask = (pool, role, prompt, write = false) =>
  pool.run(
    {
      role,
      prompt: '不要调用工具、读文件或修改文件。' + prompt,
      write,
      cwd: write ? project : root,
      outputSchema: {
        type: 'object',
        properties: { answer: { type: 'string' } },
        additionalProperties: false,
        required: ['answer'],
      },
    },
    ctl.signal,
  )
const query = '本会话里我上次给你的随机标记是什么？answer 只填标记，没有提供过就填 NONE。'
try {
  const [x, y] = await Promise.all([
    ask(first, a, '请在当前会话中记住随机标记 ' + token + '。只回复 OK。', true),
    ask(first, b, query),
  ])
  const z = await ask(first, a, query)
  console.log('recall', z.answer === token, 'isolated', y.answer === 'NONE', x.tokens, z.tokens)
  assert.equal(x.threadId, z.threadId)
  assert.notEqual(x.turnId, z.turnId)
  assert.notEqual(x.threadId, y.threadId)
  assert.equal(z.answer, token)
  assert.equal(y.answer, 'NONE')
  assert.ok(z.tokens > 0)
  await first.close()
  const next = await ask(second, a, query)
  assert.notEqual(x.threadId, next.threadId)
  assert.equal(next.answer, 'NONE')
} finally {
  clearTimeout(max)
  await Promise.all([first.close(), second.close()])
  rmSync(root, { recursive: true, force: true })
}
assert.equal(threads.size, 3)
assert.ok([...threads.values()].every((x) => x.status === 'archived'))
console.log('native session continuity, actor and task isolation, archive passed')
