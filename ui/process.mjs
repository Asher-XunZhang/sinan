// Old updates have no turn identifier. Associate only unambiguous intervals.
export function indexUpdates(job) {
  const extra = [...(job.publicTurns || []), ...(job.reflections || []), job.timing?.receipt].filter(
    (x) => x?.phase,
  )
  const steps = [...(job.steps || []), ...(job.live || []), ...extra]
  const groups = new Map(),
    remaining = []
  for (const update of job.updates || []) {
    const matches = steps.filter((step) => {
      if (
        (update.threadId && step.threadId && update.threadId !== step.threadId) ||
        step.instanceId !== update.instanceId ||
        update.image ||
        step.actor !== update.actor ||
        step.phase !== update.phase
      )
        return false
      if (update.turnId) return step.turnId === update.turnId
      const start =
        step.startedAt ||
        step.since ||
        (Number.isFinite(step.duration) ? step.at - step.duration : undefined)
      return start <= update.at && update.at <= (step.at ?? job.ended ?? Infinity)
    })
    if (matches.length !== 1) {
      remaining.push(update)
      continue
    }
    const step = matches[0]
    if (!groups.has(step)) groups.set(step, [])
    groups.get(step).push(update)
  }
  const processes = extra.filter((x) => x.active || x.operations || x.progress?.length || groups.has(x))
  return { groups, remaining, processes }
}
export function elapsed(ms) {
  const seconds = Math.floor(Math.max(ms, 0) / 1000)
  if (!seconds) return '不到 1 秒'
  return [
    seconds >= 3600 && Math.floor(seconds / 3600) + ' 小时',
    seconds % 3600 >= 60 && (Math.floor(seconds / 60) % 60) + ' 分钟',
    seconds % 60 > 0 && (seconds % 60) + ' 秒',
  ]
    .filter(Boolean)
    .join(' ')
}

// Step timestamps come from the service. Advance its last observation with
// monotonic time so changes to the browser wall clock cannot age a reply.
let origin
export function syncTurnClock(serverTime) {
  origin = Number.isFinite(serverTime) ? serverTime - performance.now() : undefined
}
export function turnNow() {
  return origin === undefined ? Date.now() : origin + performance.now()
}
