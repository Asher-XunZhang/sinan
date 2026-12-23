// Each timer belongs to one turn. A new event cannot revive an expired turn.
export function progressTimer({ idle = 30 * 60000, limit = 3 * 3600000 } = {}) {
  const controller = new AbortController()
  let stopped = false,
    timer
  function expire(code, message) {
    stop()
    controller.abort(Object.assign(new Error(message), { code }))
  }
  const ceiling = setTimeout(() => expire('TURN_LIMIT', '达到单轮总时限，已请求停止。'), limit)
  function progress() {
    if (stopped) return
    clearTimeout(timer)
    timer = setTimeout(
      () => expire('TURN_IDLE', '本轮连续 ' + Math.ceil(idle / 60000) + ' 分钟没有新进展，已请求停止。'),
      idle,
    )
  }
  function stop() {
    stopped = true
    clearTimeout(timer)
    clearTimeout(ceiling)
  }
  const seen = new Set()
  function observe(method, p) {
    const item = p.item
    if (
      (method === 'item/agentMessage/delta' ||
        method === 'item/commandExecution/outputDelta' ||
        method === 'item/fileChange/outputDelta') &&
      p.delta?.trim()
    )
      return progress()
    if (method !== 'item/completed' && method !== 'item.completed') return
    if (!item?.id || ['reasoning', 'userMessage', 'user_message'].includes(item.type) || seen.has(item.id))
      return
    seen.add(item.id)
    if (seen.size > 1024) seen.delete(seen.values().next().value)
    progress()
  }
  progress()
  return { signal: controller.signal, observe, stop }
}

// Only a fixed operation category, outcome and time can enter the conversation.
// Never retain command lines, arguments, output, tool payloads or model internals.
export function operationLog(publish) {
  const seen = new Set()
  let rows = [],
    total = 0,
    last = 0
  function snapshot() {
    return total ? { total, rows: rows.map((x) => ({ ...x })) } : undefined
  }
  function record(item, at = Date.now()) {
    const kind =
      item?.type === 'commandExecution'
        ? 'command'
        : item?.type === 'fileChange'
          ? 'files'
          : item?.type === 'webSearch'
            ? 'search'
            : item?.type === 'mcpToolCall'
              ? 'tool'
              : null
    if (!kind || !item.id || seen.has(item.id)) return
    seen.add(item.id)
    if (seen.size > 512) seen.delete(seen.values().next().value)
    const failed =
      ['declined', 'failed', 'denied', 'cancelled', 'canceled'].includes(item.status) ||
      (Number.isInteger(item.exitCode) && item.exitCode !== 0)
    const status = failed ? 'error' : item.status === 'completed' || item.exitCode === 0 ? 'done' : 'ended'
    total++
    const prev = rows.at(-1)
    if (prev && prev.kind === kind && prev.status === status && at - prev.at < 10000) {
      prev.count++
      prev.at = at
    } else rows = [...rows, { kind, status, at, count: 1 }].slice(-24)
    if (total === 1 || at - last >= 3000) {
      last = at
      publish(snapshot())
    }
  }
  return { record, snapshot }
}
