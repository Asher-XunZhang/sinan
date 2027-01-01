import { preparationFor } from './lineage.mjs'

// A receipt belongs to the run that paid for it. Restart evidence, advisory
// copies and local bookkeeping are not new calls.
export function* receiptRows(j) {
  for (const x of j.steps || []) if (!x.advisory) yield [x.phase, x]
  for (const a of Object.values(j.applications || {}))
    for (const x of a.steps || []) if (!x.automatic) yield ['authorization', x]
  for (const x of j.routing || []) yield ['routing', x]
  if (j.timing?.receipt) yield ['timing', j.timing.receipt]
  for (const x of j.reflections || []) if (!x.local) yield ['reflect', x]
  for (const m of j.meetings || []) for (const x of m.lines || []) yield ['meeting', x]
}

// A role can switch adapters after a run. Only use the receipt, session or
// frozen assignment. Older bindings omit the default Codex identifier.
export function receiptAgent(j, x) {
  if (x.agent) return x.agent
  const session =
    x.threadId &&
    j.sessions?.find(
      (s) => s.threadId === x.threadId && (!x.turnId || !s.turnIds?.length || s.turnIds.includes(x.turnId)),
    )
  const owner = session || (x.actor && j.snapshot?.find((r) => r.id === x.actor))
  if (owner) return owner.agent || 'codex'
  if (x.model || x.tokens) return 'codex' // only Codex had metered legacy receipts
  return 'unknown'
}
export const turnKey = (j, x) =>
  x.threadId && x.turnId && JSON.stringify([receiptAgent(j, x), x.threadId, x.turnId])
const measured = (n) => Number.isSafeInteger(n) && n > 0
const active = (j) => ['queued', 'running', 'stopping'].includes(j.status)

// The live meter and per-stage learning data share the same turn identity.
// A final receipt supersedes a cumulative reading. An interrupted reading
// remains visible but is never counted as a complete training sample.
export function* accountedRows(j, seen = new Set()) {
  function* row(phase, x, pending) {
    const id = turnKey(j, x)
    if (id && seen.has(id)) return
    if (id && measured(x.tokens)) seen.add(id)
    yield [phase, x, pending]
  }
  for (const [phase, x] of receiptRows(j)) yield* row(phase, x, false)
  for (const x of j.pendingUsage || []) yield* row(x.phase, x, true)
}

export function clearSettled(j) {
  if (!j.pendingUsage?.length) return
  const paid = new Set()
  for (const [, x] of receiptRows(j)) if (measured(x.tokens)) paid.add(turnKey(j, x))
  j.pendingUsage = j.pendingUsage.filter((x) => !paid.has(turnKey(j, x)))
  if (!j.pendingUsage.length) delete j.pendingUsage
}

// Per-turn readings are cumulative; replace them rather than adding packets.
// Persist the last confirmed reading even if the provider is interrupted.
export function meterFor(store, job, role, phase, meta = {}) {
  const { id, org } = job
  const current = (s) => s.jobs.find((j) => j.id === id && j.org === org && active(j))
  return ({ threadId, turnId, tokens, usage }) => {
    if (!threadId || !turnId || !measured(tokens)) return
    const j = current(store.read())
    const agent = role.agent || 'codex'
    const matches = (x) => x.threadId === threadId && x.turnId === turnId && receiptAgent(j, x) === agent
    if (!j || j.pendingUsage?.some((x) => matches(x) && x.tokens >= tokens)) return
    store.update((s) => {
      const task = current(s)
      if (!task) return
      clearSettled(task)
      const row = {
        threadId,
        turnId,
        phase,
        tokens,
        usage,
        at: Date.now(),
        agent,
        actor: role.id,
        role: role.title,
        instanceNumber: meta.instanceNumber,
        instanceId: meta.instanceId,
        attempt: meta.attempt,
      }
      const rows = (task.pendingUsage ??= [])
      const live = rows.find(matches)
      if (live) Object.assign(live, row)
      else rows.push(row)
    })
  }
}

const phases = {
  exploreTopic: '选题与决策',
  rankTopic: '选题与决策',
  decideTopic: '选题与决策',
  work: '开发与测试',
  review: '独立复核',
  criteria: '制定验收条件',
  dispatch: '分工与讨论',
  meeting: '分工与讨论',
  accept: '验收与汇报',
  report: '验收与汇报',
  reflect: '岗位复盘',
  rules: '岗位复盘',
  timing: '复盘时机',
  propose: '拟定方案',
  vote: '表决',
  learn: '岗位学习',
  handover: '整理交接记录',
  authorization: '逐级审批',
  routing: '协调分工',
  inspect: '检查',
  reviewPlan: '复核分工',
}

export function taskUsage(job, jobs = []) {
  const stages = new Map(),
    people = new Map(),
    agents = new Map(),
    calls = new Set(),
    runs = new Set()
  const result = {
    total: 0,
    input: 0,
    cached: 0,
    output: 0,
    undivided: 0,
    repair: 0,
    retest: 0,
    at: 0,
    count: 0,
    partial: false,
    active: active(job),
    stages,
    people,
    agents,
  }
  const add = (map, label, n) => map.set(label, (map.get(label) || 0) + n)
  function include(j, label) {
    if (runs.has(j.id)) return
    runs.add(j.id)
    result.active ||= active(j)
    if (
      j.learned?.failed ||
      j.meetings?.some((m) => !['confirmed', 'resolved', 'discussing'].includes(m.status))
    )
      result.partial = true
    function record(phase, x, live = false) {
      const n = x.tokens
      const id = receiptAgent(j, x)
      if (!agents.has(id)) agents.set(id, { total: 0, missing: 0 })
      const byAgent = agents.get(id)
      if (measured(n)) byAgent.total += n
      else byAgent.missing++
      if (!measured(n)) {
        result.partial = true
        return
      }
      if (live && !active(j)) result.partial = true
      result.total += n
      result.count++
      result.at = Math.max(result.at, x.at || (x.startedAt || 0) + (x.duration || 0) || j.ended || 0)
      add(stages, label || phases[phase] || '其他', n)
      const number =
        x.instanceNumber || (x.instanceId && j.instances?.find((w) => w.id === x.instanceId)?.number)
      const name = x.role || (phase === 'timing' && j.timing?.role) || '未记录执行人'
      add(people, name + (number ? ' #' + String(number).padStart(2, '0') : ''), n)
      if (x.attempt > 1 && phase === 'work') result.repair += n
      if (x.attempt > 1 && phase === 'review') result.retest += n
      const { input, cached, output } = x.usage || {}
      if (
        [input, cached, output].every((v) => Number.isSafeInteger(v) && v >= 0) &&
        cached <= input &&
        input + output === n
      ) {
        result.input += input
        result.cached += cached
        result.output += output
      } else result.undivided += n
    }
    for (const [phase, x, pending] of accountedRows(j, calls)) record(phase, x, pending)
  }
  // Only explicit resume edges and reciprocal preflight decisions are part of
  // the same commission. A new message or periodic review has its own meter.
  let j = job
  while (j && !runs.has(j.id)) {
    const gate = preparationFor(jobs, j)
    include(j, gate ? '开工核对' : undefined)
    if (gate && !j.prerequisite.next) include(gate.audit, '组织调整')
    if (j.kind !== 'work' || (!j.resumeOf && !j.preparedBy)) break
    const parent = jobs.find(
      (x) =>
        x.id === (j.resumeOf || j.followUp) &&
        x.kind === 'work' &&
        x.org === j.org &&
        j.project &&
        x.project === j.project &&
        j.directory &&
        x.directory === j.directory &&
        (!j.conversationRoot || !x.conversationRoot || j.conversationRoot === x.conversationRoot),
    )
    if (!parent || runs.has(parent.id)) {
      result.partial = true
      break
    }
    if (!j.resumeOf) {
      const audit = preparationFor(jobs, parent)?.audit
      if (
        !audit ||
        audit.id !== j.preparedBy ||
        parent.prerequisite.next !== j.id ||
        !j.decisionId ||
        audit.appliedDecision !== j.decisionId ||
        audit.status !== 'done'
      ) {
        result.partial = true
        break
      }
      include(audit, '组织调整')
    }
    j = parent
  }
  return result
}
