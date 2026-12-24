import { readTools } from './acp-tools.mjs'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { progressTimer } from './progress.mjs'
// The ACP channel carries untrusted agent events, never arbitrary local RPCs.
export async function acpTurn(child, spec, prompt, signal, session, start, activity, onPid) {
  const timer = progressTimer()
  const finished = new AbortController()
  const bound = AbortSignal.any([signal, timer.signal, finished.signal])
  const turnId = randomUUID()
  let id,
    text = '',
    seq = 0,
    pending,
    fatal,
    prompting = false
  const closed = new Promise((resolve) => child.once('close', resolve))
  const lines = createInterface({ input: child.stdout })
  const send = (data) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
  function fail(error) {
    fatal ??= error
    pending?.reject(fatal)
  }
  function rpc(method, params) {
    if (fatal) throw fatal
    const response = Promise.withResolvers()
    pending = { ...response, id: ++seq, method }
    send({ id: seq, method, params })
    return response.promise
  }
  function cancel() {
    if (prompting) send({ method: 'session/cancel', params: { sessionId: id } })
    fail(bound.reason)
  }
  // Only a named, one-time shell command can go through Sinan's command approval.
  // Persistent grants and unknown operations are never mapped to "allow once".
  async function permission(p) {
    const tool = p.toolCall
    const once = p.options?.find((x) => x.kind === 'allow_once')
    const command = tool?.rawInput?.command
    if (
      prompting &&
      p.sessionId === id &&
      spec.ask &&
      spec.onRequest &&
      once &&
      tool?.kind === 'execute' &&
      typeof command === 'string' &&
      command.trim()
    ) {
      const response = await spec.onRequest(
        {
          method: 'item/commandExecution/requestApproval',
          params: {
            threadId: id,
            turnId,
            command,
            cwd: spec.cwd,
            reason: 'DeepSeek Harness 请求本次执行权限',
          },
        },
        bound,
      )
      if (response.decision === 'accept' && !bound.aborted)
        return { outcome: { outcome: 'selected', optionId: once.optionId } }
    }
    return { outcome: { outcome: 'cancelled' } }
  }
  function update(u) {
    if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
      text += u.content.text
      if (text.length > 4 * 1024 * 1024) throw Error('ACP 输出过长。')
      spec.onDelta?.(u.content.text, turnId)
      timer.observe('item/agentMessage/delta', { delta: u.content.text })
    }
    if (!['tool_call', 'tool_call_update'].includes(u.sessionUpdate)) return
    const method = ['completed', 'failed'].includes(u.status) ? 'item/completed' : 'item/started'
    if (u.kind) kinds.set(u.toolCallId, u.kind)
    const kind = kinds.get(u.toolCallId)
    const type = ['edit', 'delete', 'move'].includes(kind) ? 'fileChange' : 'mcpToolCall'
    const item = { id: u.toolCallId, type, status: u.status }
    timer.observe(method, { item })
    if (u.kind === 'execute' || commands.has(u.toolCallId)) {
      const command = String(commands.get(u.toolCallId) || u.rawInput?.command || u.title || '终端')
      commands.set(u.toolCallId, command)
      Object.assign(item, {
        type: 'commandExecution',
        command,
        aggregatedOutput: u.content?.map((x) => x.content?.text || '').join('\n'),
      })
      activity?.(spec.role.title, method, { threadId: id, turnId, item })
    }
    spec.onOperation?.(item, method)
  }
  const commands = new Map(),
    kinds = new Map()
  lines.on('line', (line) => {
    if (fatal || !line.trim()) return
    try {
      const m = JSON.parse(line)
      if (m.method) {
        if (m.id !== undefined) {
          if (m.method === 'session/request_permission')
            permission(m.params)
              .then((result) => {
                if (!fatal && prompting && !bound.aborted) send({ id: m.id, result })
              })
              .catch(fail)
          else send({ id: m.id, error: { code: -32601, message: 'Unsupported method' } })
        } else if (prompting && m.method === 'session/update' && m.params.sessionId === id)
          update(m.params.update)
      } else if (pending && m.id === pending.id) {
        if (m.error || !m.result)
          fail(Error('ACP ' + pending.method + ' 失败，请检查版本、登录状态、权限和会话。'))
        else pending.resolve(m.result)
        pending = undefined
      }
    } catch (error) {
      fail(error instanceof SyntaxError ? Error('ACP 返回无效 ACP 消息。') : error)
    }
  })
  child.stderr.resume()
  const stopped = () => fail(Error('ACP 连接提前结束，请检查 ACP 配置。'))
  lines.once('close', stopped)
  child.stdin.on('error', stopped)
  child.once('error', stopped)
  bound.addEventListener('abort', cancel, { once: true })
  function kill(sig) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
    try {
      if (process.platform === 'win32') child.kill(sig)
      else process.kill(-child.pid, sig)
    } catch {}
  }
  let bridge
  const startup = setTimeout(() => fail(Error('ACP 未能及时建立会话。')), 30000)
  try {
    bound.throwIfAborted()
    if (child.pid) onPid?.(child.pid)
    const init = await rpc('initialize', { protocolVersion: 1, clientCapabilities: {} })
    const caps = init.agentCapabilities?.sessionCapabilities
    if (init.protocolVersion !== 1 || (session && !caps?.resume))
      throw Error('当前 ACP 不支持所需的 ACP 会话操作。')
    if (init.agentCapabilities?.mcpCapabilities?.http) bridge = await readTools(spec, bound)
    const setup = await rpc(session ? 'session/resume' : 'session/new', {
      cwd: spec.cwd,
      mcpServers: bridge ? [bridge.config] : [],
      ...(session ? { sessionId: session } : {}),
    })
    id = setup.sessionId ?? session
    if (typeof id !== 'string' || !id || (session && id !== session))
      throw Error('ACP 未返回预期的岗位会话。')
    clearTimeout(startup)
    bound.throwIfAborted()
    if (!bridge && (spec.access || spec.decisions))
      prompt = '本次无法使用检索工具，缺少依据时说明限制。\n' + prompt
    start?.(id, turnId, child.pid)
    bound.throwIfAborted()
    prompting = true
    const result = await rpc('session/prompt', {
      sessionId: id,
      prompt: [{ type: 'text', text: start ? '[sinan:' + turnId + ']\n' + prompt : prompt }],
    })
    prompting = false
    if (result.stopReason !== 'end_turn') throw Error('ACP 本轮没有正常完成。')
    if (caps?.close) {
      const timeout = setTimeout(() => fail(Error('ACP 未确认关闭会话。')), 5000)
      try {
        await rpc('session/close', { sessionId: id })
      } finally {
        clearTimeout(timeout)
      }
    }
    bound.throwIfAborted()
    // ACP usage_update.used is context occupancy, not billed tokens.
    return { text, threadId: id, turnId }
  } finally {
    clearTimeout(startup)
    bridge?.close()
    timer.stop()
    bound.removeEventListener('abort', cancel)
    finished.abort()
    child.stdin.end()
    const end = setTimeout(() => kill('SIGTERM'), 500)
    const force = setTimeout(() => kill('SIGKILL'), 3000)
    await closed
    clearTimeout(end)
    clearTimeout(force)
  }
}
