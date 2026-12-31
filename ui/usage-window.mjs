import { accountedRows, receiptAgent, turnKey } from '../plugins/codex-council/lib/task-usage.mjs'

const midnight = (d, days = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
export function usageWindow(jobs, org, project, days, now = new Date(), agent = '') {
  const buckets = Array.from({ length: days }, (_, i) => ({
    at: midnight(now, i + 1 - days),
    tokens: 0,
    input: 0,
    output: 0,
  }))
  const indices = new Map(buckets.map((b) => [b.at, b]))
  const result = {
    buckets,
    projects: new Map(),
    agents: new Map(),
    total: 0,
    missing: 0,
    partial: 0,
    unknown: 0,
    input: 0,
    cached: 0,
    output: 0,
    undivided: 0,
    count: 0,
    runs: [],
  }
  // Resolve final vs live readings before filtering by date. Never sum resume chains again.
  const records = new Map()
  for (const j of jobs) {
    if (j.org !== org) continue
    for (const [, x, pending] of accountedRows(j)) {
      const key = turnKey(j, x) || x
      const prev = records.get(key)
      if (
        !prev ||
        (!prev.x.tokens && x.tokens) ||
        (x.tokens && prev.pending && (!pending || x.tokens > prev.x.tokens))
      )
        records.set(key, { j, x, pending })
    }
  }
  const totals = new Map()
  const byRun = new Map()
  for (const { j, x, pending } of records.values()) {
    if (project && j.project !== project) continue
    const id = receiptAgent(j, x)
    const at = x.at || (x.startedAt && x.startedAt + (x.duration || 0)) || j.ended
    if (!Number.isFinite(at)) {
      if (!agent || agent === id) result.unknown++
      continue
    }
    const bucket = indices.get(midnight(new Date(at)))
    if (!bucket || at > now.getTime()) continue
    if (!result.agents.has(id)) result.agents.set(id, { tokens: 0, missing: 0 })
    const byAgent = result.agents.get(id)
    const measured = Number.isSafeInteger(x.tokens) && x.tokens > 0
    if (measured) byAgent.tokens += x.tokens
    else byAgent.missing++
    if (agent && agent !== id) continue
    if (!byRun.has(j)) byRun.set(j, new Set())
    byRun.get(j).add(id)
    if (!measured) {
      if (!totals.has(j)) totals.set(j, 0)
      result.missing++
      continue
    }
    if (pending) result.partial++
    bucket.tokens += x.tokens
    result.projects.set(j.project, (result.projects.get(j.project) || 0) + x.tokens)
    result.total += x.tokens
    result.count++
    totals.set(j, (totals.get(j) || 0) + x.tokens)
    const { input, cached, output } = x.usage || {}
    if (
      [input, cached, output].every((v) => Number.isSafeInteger(v) && v >= 0) &&
      input + output === x.tokens &&
      cached <= input
    ) {
      bucket.input += input
      bucket.output += output
      result.input += input
      result.cached += cached
      result.output += output
    } else result.undivided += x.tokens
  }
  result.runs = Array.from(totals, ([j, tokens]) => ({ j, tokens, agents: [...byRun.get(j)] })).sort(
    (a, b) => b.tokens - a.tokens,
  )
  return result
}
