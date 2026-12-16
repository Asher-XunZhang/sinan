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
