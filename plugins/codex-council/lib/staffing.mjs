import { tally } from './decision.mjs'
import { auditJobs, auditWindow } from './timeline.mjs'

// Keep a decision reference separate from permissions and concurrency limits.
// The approved ballot is the source of truth, including rejection and rollback.
export function activeCriteria(state, org) {
  const active = new Map()
  for (const event of state.events || []) {
    if (
      event.org !== org ||
      !event.calibrations?.length ||
      event.undone ||
      (event.proposal && event.proposal !== 'accepted') ||
      !event.votes ||
      !tally(event.votes).passed
    )
      continue
    for (const row of event.calibrations) if (!active.has(row.scope)) active.set(row.scope, row)
  }
  return active
}
const key = (job, actor) => JSON.stringify([job.project, actor, job.contextKey])
function reading(rows, rule) {
  const jobs = rows.length,
    n = rows.reduce((acc, x) => acc + x.count, 0)
  const seconds = n ? rows.reduce((acc, x) => acc + x.waitMs, 0) / n / 1000 : null
  return {
    jobs,
    instances: n,
    seconds,
    signal: !rule
      ? '尚无基准'
      : jobs < rule.minJobs
        ? '样本不足'
        : seconds >= rule.high
          ? '检查是否需要增配'
          : seconds <= rule.low
            ? '检查是否存在闲置'
            : '观察区间',
  }
}
function groups(jobs) {
  const result = new Map()
  for (const job of jobs) {
    if (!job.project || !job.contextKey || !['done', 'blocked'].includes(job.status)) continue
    const actors = new Map()
    for (const x of job.instances || []) {
      if (x.kind === 'review') continue // separate review contention from implementation capacity
      if (
        !['done', 'blocked'].includes(x.status) ||
        !x.started ||
        !x.ended ||
        x.pausedByUser ||
        !Array.isArray(x.capacityWaits) ||
        x.capacityWaits.some((w) => !Number.isFinite(w.end - w.at) || w.end < w.at)
      )
        continue
      const row = actors.get(x.actor) || {
        id: job.id,
        count: 0,
        waitMs: 0,
        limit: x.limit,
        endToEndMs: job.ended >= job.started ? job.ended - job.started : undefined,
        blocked: job.status === 'blocked',
        rework: job.steps?.some((t) => t.actor === x.actor && t.attempt > 1),
      }
      row.count++
      row.waitMs += x.capacityWaits.reduce((sum, w) => sum + w.end - w.at, 0)
      actors.set(x.actor, row)
    }
    for (const [actor, row] of actors) {
      const scope = key(job, actor)
      if (!result.has(scope)) result.set(scope, { scope, actor, project: job.project, rows: [] })
      result.get(scope).rows.push(row)
    }
  }
  for (const group of result.values()) group.rows.sort((a, b) => a.id.localeCompare(b.id))
  return result
}
export function staffingEvidence(state, audit) {
  const o = state.orgs.find((x) => x.id === audit.org)
  const prior = activeCriteria(state, audit.org)
  return [...groups(auditJobs(state.jobs, audit)).values()]
    .flatMap((group) => {
      const role = o.roles.find((r) => r.id === group.actor)
      const p = state.projects.find((p) => p.id === group.project && p.org === o.id)
      if (!p || !role) return []
      const last = prior.get(group.scope)
      const previous = last && {
        low: last.low,
        high: last.high,
        minJobs: last.minJobs,
        reason: last.reason,
      }
      const sample = group.rows
      const fresh = last ? sample.filter((x) => !last.sources.includes(x.id)) : sample
      return [
        {
          ...group,
          role: role.title,
          projectName: p.name,
          previous,
          reading: reading(sample, previous),
          newJobs: fresh.length,
        },
      ]
    })
    .map((x, i) => ({ ...x, group: 'G' + (i + 1) }))
}

export function calibrate(evidence, proposed) {
  const selected = new Map()
  if (!Array.isArray(proposed)) return []
  for (const data of proposed) {
    if (!data) continue
    const { group, low, high, minJobs, reason } = data
    const entry = evidence.find((x) => x.group === group)
    if (
      !entry ||
      !entry.newJobs ||
      selected.has(group) ||
      !Number.isSafeInteger(minJobs) ||
      minJobs < 1 ||
      minJobs > auditWindow ||
      !Number.isFinite(low) ||
      !Number.isFinite(high) ||
      low < 0 ||
      high <= low ||
      typeof reason !== 'string' ||
      !reason.trim() ||
      reason.length > 600
    )
      continue
    const old = entry.previous
    if (old && old.minJobs === minJobs && old.low === low && old.high === high) continue
    const { scope, actor, project, role, projectName, rows } = entry
    selected.set(group, {
      scope,
      actor,
      project,
      role,
      projectName,
      low,
      high,
      minJobs,
      reason: reason.trim(),
      previous: old,
      sources: rows.map((x) => x.id),
      reading: reading(rows, data),
    })
  }
  return [...selected.values()]
}
export function dispatchSignals(state, j) {
  if (!j.contextKey) return new Map()
  const active = activeCriteria(state, j.org)
  if (!active.size) return new Map()
  const samples = groups(auditJobs(state.jobs, { org: j.org, created: j.started ?? j.created }))
  const result = new Map()
  for (const r of j.snapshot) {
    const scope = key(j, r.id),
      rule = active.get(scope)
    if (!rule) continue
    const { minJobs, low, high } = rule
    result.set(r.id, { minJobs, low, high, ...reading(samples.get(scope)?.rows || [], rule) })
  }
  return result
}

export const staffingGuide =
  '样本来自本次最多 ' +
  auditWindow +
  ' 项历史任务。endToEndMs 含复盘等附加阶段，判断实际交付请核对到汇报时间。同岗名额等待按项目、岗位和执行配置分组，rows 每项为一项任务，waitMs 是独立实例等同岗名额的累计毫秒，count 是实例数。剔除暂停或计时不全的实例。请结合时间线核查同类性、返工、交付时长、并发额度变化和反例。由决策成员自主选择 minJobs（观察所需任务数）以及每个实例平均等待秒数 low 和 high（0≤low<high），二者之间维持观察。不能以低等待断定闲置，也不能以高等待断定缺人。依据不充分或没有新任务保留原标准。调整时说明依据、代价与何时撤回。该标准只提示检查，不能直接提额或增减员。'
