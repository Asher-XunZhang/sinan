import { studyRoles } from '../plugins/codex-council/lib/study.mjs'
import { currentDshTip } from '../plugins/codex-council/lib/dsh-history.mjs'
import {
  listThreads,
  readHistory,
  roleHistory,
  historyAccess,
} from '../plugins/codex-council/lib/history.mjs'
// Real installed CLI with an isolated profile and a loopback model endpoint.
import assert from 'node:assert/strict'
import { dshTurn } from '../plugins/codex-council/lib/dsh.mjs'
import { createServer } from 'node:http'
import { mkdtempSync, realpathSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-acp-test-')))
let action,
  body,
  requests = []
const server = createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  if (!req.url.endsWith('/messages')) return res.end('{"data":[]}')
  body = JSON.parse(Buffer.concat(chunks))
  requests.push(body)
  const tool = action
  action = null
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const usage = {
    input_tokens: 11,
    output_tokens: 6,
    cache_read_input_tokens: 5,
    cache_creation_input_tokens: 2,
  }
  const historyTool = tool === 'history' && body.tools.find((t) => t.name.includes('sinan_search_history'))
  const start = tool
    ? { type: 'tool_use', id: 'fixture' + requests.length, name: historyTool?.name || 'write', input: {} }
    : { type: 'text', text: '' }
  const delta = tool
    ? {
        type: 'input_json_delta',
        partial_json: JSON.stringify(
          historyTool
            ? { query: 'marker-76135 交付标准', offset: 0 }
            : { file_path: join(home, tool), content: 'fixture' },
        ),
      }
    : { type: 'text_delta', text: '{"answer":"OK"}' }
  for (const event of [
    {
      type: 'message_start',
      message: {
        id: 'msg' + requests.length,
        type: 'message',
        role: 'assistant',
        content: [],
        model: 'deepseek-v4-flash',
        stop_reason: null,
        usage,
      },
    },
    { type: 'content_block_start', index: 0, content_block: start },
    { type: 'content_block_delta', index: 0, delta },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null },
      usage,
    },
    { type: 'message_stop' },
  ])
    res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
  res.end()
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
for (const k of Object.keys(process.env))
  if (/^(DSH_|DEEPSEEK_|ANTHROPIC_|COUNCIL_DSH)/.test(k)) delete process.env[k]
Object.assign(process.env, {
  COUNCIL_CODEX: resolve('tests/role-cli.mjs'),
  COUNCIL_HOME: home,
  HOME: home,
  DSH_HOME: home + '/dsh',
  DEEPSEEK_BASE_URL: 'http://127.0.0.1:' + server.address().port + '/anthropic',
  DEEPSEEK_API_KEY: 'fixture',
})
try {
  const spec = {
    phase: 'work',
    role: { title: '测试岗' },
    cwd: home,
    prompt: 'marker-76135',
    outputSchema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] },
  }
  const run = (opts = {}, session) => dshTurn({ ...spec, ...opts }, AbortSignal.timeout(20000), { session })
  const first = await dshTurn(spec, AbortSignal.timeout(20000), { start() {} })
  assert.equal(first.answer, 'OK')
  assert.equal(first.tokens, 24)
  assert.deepEqual(first.usage, { input: 18, cached: 5, output: 6 })
  const stored = { threadId: first.threadId, turnIds: [first.turnId] }
  assert.equal(await currentDshTip(stored), true)
  const second = await run({ prompt: 'second' }, first.threadId)
  assert.equal(second.threadId, first.threadId)
  assert.equal(second.tokens, 24)
  assert.equal(await currentDshTip(stored), false)
  assert.match(JSON.stringify(body.messages), /marker-76135/)
  const list = await listThreads({ agent: 'dsh' })
  assert.equal(list.threads.length, 1)
  assert.equal(list.threads[0].id, 'dsh:' + first.threadId)
  const hits = await readHistory({ threads: list.threads, query: 'marker-76135' })
  assert.equal(hits.scanned, 2)
  assert.equal(hits.length, 1)
  assert.equal(hits[0].turn, first.turnId)
  assert.doesNotMatch(hits[0].text, /system\/message|sinan:|tool_use/)
  const job = {
    id: 'one',
    org: 'org',
    steps: [],
    sessions: [
      {
        actor: 'engineer',
        agent: 'dsh',
        role: '工程师',
        threadId: first.threadId,
        turnIds: [first.turnId],
      },
    ],
  }
  const page = await roleHistory(
    { orgs: [{ id: 'org', roles: [] }], jobs: [job] },
    { org: 'org', job: 'one', actor: 'engineer' },
  )
  assert.equal(page.messages.length, 2)
  assert.match(page.messages[0].text, /marker-76135/)
  assert.doesNotMatch(page.messages[0].text, /second/)
  // Deliberately reuse the native id across different agents.
  const both = [{ id: first.threadId, title: 'Codex 标准' }, ...list.threads]
  const mixed = await readHistory({ threads: both })
  assert.equal(mixed.scanned, 3)
  assert.deepEqual(new Set(mixed.map((r) => r.agent)), new Set(['codex', 'dsh']))
  assert.ok(mixed.some((r) => r.thread === first.threadId && r.text.includes('交付标准')))
  const org = { id: 'o', rev: 1 },
    actorInputs = new Map()
  await studyRoles(
    { read: () => ({ orgs: [org] }) },
    {
      org: 'o',
      revision: 1,
      goal: '复盘',
      study: { threads: both },
      snapshot: [
        { id: 'a', agent: 'codex' },
        { id: 'b', agent: 'dsh' },
      ],
    },
    async (role, phase, prompt) => {
      actorInputs.set(role.agent, prompt.split('对话节选 ').at(-1))
      return { methods: [] }
    },
    mixed,
    new Map(),
    AbortSignal.timeout(3000),
  )
  assert.equal(actorInputs.size, 2)
  assert.equal(actorInputs.get('codex'), actorInputs.get('dsh'))
  assert.equal(JSON.parse(actorInputs.get('dsh')).length, 3)
  const partial = await readHistory({ threads: both }, undefined, async () => {
    throw Error('offline')
  })
  assert.deepEqual(partial.skipped, [first.threadId])
  assert.equal(partial.scanned, 2)
  const access = historyAccess(null, 'org', { threads: both })
  const chapters = await readHistory({ threads: both, studyText: true })
  access.attach(chapters)
  const source = chapters.find((x) => x.agent === 'dsh' && x.text.includes('marker-76135'))
  const full = await access.call({
    tool: access.tool.name,
    arguments: { query: '@read ' + source.key, offset: 0 },
  })
  assert.ok(full.success)
  assert.match(full.contentItems[0].text, /marker-76135/)
  action = 'history'
  await run({ prompt: 'read-only material', access })
  assert.ok(access.references.size, 'MCP search must actually be called')
  assert.match(JSON.stringify(body.messages), /marker-76135/)
  assert.match(JSON.stringify(body.messages), /核对交付标准/)
  assert.deepEqual(
    new Set([...access.references.values()].map((x) => x.thread)),
    new Set(both.map((x) => x.id)),
  )
  console.log(
    'MCP',
    body.tools.map((t) => t.name).filter((t) => t.includes('sinan')),
  )
  assert.ok(body.tools.some((t) => t.name.includes('sinan_search_history')))
  const third = await run({ phase: 'optimize', prompt: 'isolated' })
  assert.notEqual(first.threadId, third.threadId)
  assert.doesNotMatch(JSON.stringify(body.messages), /marker-76135/)
  assert.ok(
    !body.tools?.some((t) => ['bash', 'write', 'read', 'web_search', 'skill', 'edit'].includes(t.name)),
  )
  action = 'denied.txt'
  await run()
  assert.equal(existsSync(join(home, 'denied.txt')), false)
  action = 'approved.txt'
  const multi = await run({ write: true })
  assert.equal(multi.tokens, 48)
  assert.equal(readFileSync(join(home, 'approved.txt'), 'utf8'), 'fixture')
  console.log(
    'dsh ACP passed: resume, isolation, maintenance, read-only denial and project write. Local requests:',
    requests.length,
  )
} finally {
  server.close()
  rmSync(home, { recursive: true, force: true })
}
