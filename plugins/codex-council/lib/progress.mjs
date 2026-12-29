import { trackRemote, remoteConfirmed } from './remote-evidence.mjs'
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

// Keep only safe labels and local ordinals. An item ID may be reused in a later turn.
// Never send arguments, command lines, returned content or internal reasoning to chat.
function operationKind(item) {
  switch (item?.type) {
    case 'commandExecution':
      return 'command'
    case 'fileChange':
      return 'files'
    case 'webSearch':
      return 'search'
    case 'mcpToolCall':
      return 'tool'
    case 'dynamicToolCall':
      if (item.tool === 'sinan_read_decisions') return 'decisions'
      if (item.tool === 'sinan_search_history') return 'history'
      return 'tool'
  }
}
export function operationLog(publish, prior, cwd) {
  const effects = new Set(prior),
    observed = prior ? new Map() : undefined
  const items = new Map()
  const rows = []
  function snapshot() {
    return items.size
      ? {
          total: items.size,
          ...(effects.size && { effects: [...effects] }),
          rows: rows.map((x) => ({ ...x })),
        }
      : undefined
  }
  function record(item, method = 'item/completed', at = Date.now()) {
    const kind = operationKind(item)
    if (!kind || !item.id || !['item/started', 'item/completed'].includes(method)) return
    const start = method === 'item/started'
    let row = items.get(item.id)
    if (row && (start || row.status !== 'running')) return
    if (kind === 'command') {
      trackRemote(effects, item, !start, observed, cwd, !!row)
      if (effects.size > 64) {
        effects.clear()
        effects.add('unknown')
      }
    }
    if (!row) {
      row = { seq: items.size + 1, kind, at, count: 1, status: 'running' }
      rows.push(row)
      items.set(item.id, row)
      if (rows.length > 512) rows.shift()
    }
    if (!start) {
      const failed =
        item.success === false ||
        ['declined', 'failed', 'denied', 'cancelled', 'canceled', 'interrupted'].includes(item.status) ||
        (Number.isInteger(item.exitCode) && item.exitCode !== 0)
      row.status = failed
        ? 'error'
        : item.status === 'completed' || item.exitCode === 0 || item.success === true
          ? 'done'
          : 'ended'
      row.endedAt = at
    }
    publish(snapshot())
  }
  return { record, snapshot, confirmed: (observation) => remoteConfirmed(effects, observed, observation) }
}

export function addProgress(row, text, progressItem) {
  if (typeof text !== 'string' || !text.trim()) return
  const entries = (row.progress ??= [])
  if (progressItem && entries.some((x) => x.progressItem === progressItem)) return
  if (entries.length >= 100) {
    row.olderProgress = true
    entries.shift()
  }
  entries.push({ at: Date.now(), text: text.slice(0, 2000), truncated: text.length > 2000, progressItem })
}

// An interrupted run has no normal step receipt. Keep its public data, never its
// permissions or PID. Retrying the stage starts with an empty operation log.
export function preserveTurn(job, stage, at = Date.now()) {
  if (!stage?.turnId || (!stage.operations && !job.updates?.some((x) => x.turnId === stage.turnId))) return
  const { threadId, turnId, actor, role, instanceId, instanceNumber, phase, since, operations } = stage
  if (
    [...(job.steps || []), ...(job.publicTurns || [])].some(
      (x) =>
        x.turnId === turnId && x.threadId === threadId && x.actor === actor && x.instanceId === instanceId,
    )
  )
    return
  ;(job.publicTurns ??= []).push({
    threadId,
    turnId,
    actor,
    role,
    instanceId,
    instanceNumber,
    phase,
    startedAt: since,
    at,
    operations,
    interrupted: true,
  })
}
