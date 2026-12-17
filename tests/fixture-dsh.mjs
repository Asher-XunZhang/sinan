import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { zstdCompressSync } from 'node:zlib'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const patch = JSON.parse(readFileSync(process.argv[process.argv.indexOf('--patch') + 1]))
const policy = patch.find((p) => p.id === 'sandbox-policy').config
assert.equal(policy.workspaceRoot, process.cwd())
assert.equal(policy.mode, process.env.DSH_PERMISSION_MODE)
assert.equal(process.env.COUNCIL_CODEX, undefined)
assert.ok(patch.find((x) => x.id === 'tool-subagent' && x.disabled))
const emit = (data) => console.log(JSON.stringify({ jsonrpc: '2.0', ...data }))
const reply = (id, result) => emit({ id, result })
let sessionId, turn
function send(text) {
  const chunk = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
  emit({ method: 'session/update', params: { sessionId: 'wrong', update: chunk } })
  emit({ method: 'session/update', params: { sessionId, update: chunk } })
  reply(turn, { stopReason: 'end_turn' })
}
function value(s) {
  if (s.enum) return s.enum[0]
  if (s.anyOf) return value(s.anyOf[0])
  if (s.type === 'array') return []
  if (s.type === 'object') return Object.fromEntries(s.required.map((k) => [k, value(s.properties[k])]))
  return s.type === 'string' ? '' : s.type === 'boolean' ? false : 0
}
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line)
  if (method === 'initialize')
    reply(id, { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {}, close: {} } } })
  if (method === 'session/new' || method === 'session/resume') {
    sessionId = params.sessionId || randomUUID()
    reply(id, { sessionId })
  }
  if (method === 'session/prompt') {
    turn = id
    assert.equal(params.sessionId, sessionId)
    const prompt = params.prompt[0].text
    if (process.env.DSH_HOME?.endsWith('test-dsh')) {
      const dir = join(process.env.DSH_HOME, 'sessions', 'fixture', sessionId)
      mkdirSync(dir, { recursive: true })
      const events = [
        { type: 'session', version: 4, id: sessionId },
        { type: 'turn/start', time: Date.now(), data: { turn: 1 } },
        { type: 'user/message', data: { content: [{ type: 'text', text: prompt }] } },
      ]
      writeFileSync(
        join(dir, 'session.v4.jsonl.zstd'),
        zstdCompressSync(events.map((e) => JSON.stringify(e)).join('\n')),
      )
    }
    if (prompt.includes('WAIT_FOR_CANCEL')) continue
    if (prompt.includes('BAD_RESULT')) send('{"answer":"ok","other":"bad"}')
    else if (prompt.includes('ASK_PERMISSION')) {
      emit({
        method: 'session/request_permission',
        id: 20,
        params: {
          sessionId,
          toolCall: { kind: 'execute', rawInput: { command: 'pwd' } },
          options: [
            { kind: 'allow_always', optionId: 'bad' },
            { kind: 'allow_once', optionId: 'once' },
          ],
        },
      })
    } else {
      const obj = value(JSON.parse(prompt.split('\n').at(-1)))
      if ('route' in obj)
        Object.assign(obj, { route: 'answer', shortTitle: '核对连接', learning: { kind: 'none' } })
      if ('answer' in obj) obj.answer = '已通过 dsh 收到这条消息'
      send(JSON.stringify(obj))
    }
  }
  if (!method && id === 20)
    send(JSON.stringify({ answer: result.outcome.optionId || result.outcome.outcome }))
  if (method === 'session/cancel') writeFileSync('cancel-received', sessionId)
  if (method === 'session/close') reply(id, {})
}
