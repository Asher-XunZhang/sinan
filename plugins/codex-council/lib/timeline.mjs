import { scheduleEvidence } from './schedule-evidence.mjs'
// Shared by the task view, review evidence and read-only decision tool.
// Never infer idle time or resource contention from gaps between receipts.
const finite = Number.isFinite
// A report receipt measures waiting time, not acceptance or complete coverage.
export function reportSeconds(job) {
  if (job.status !== 'done' || !finite(job.created)) return
  const report = job.steps?.findLast((x) => x.phase === 'report' && !x.advisory)
  if (
    report?.status !== 'done' ||
    !finite(report.at) ||
    report.at <= job.created ||
    report.at < job.started ||
    report.at > job.ended
  )
    return
  return (report.at - job.created) / 1000
}

export function intervals(job, now = Date.now()) {
  const rows = []
  const add = (x, start, end, cause, derived = false) => {
    if (!finite(start) || !finite(end) || start > end) return
    rows.push({ x, start, end, cause, wait: !!cause, derived })
  }
  const current = new Set(job.live || [])
  const ongoing = job.ended ?? (job.status === 'running' || !job.status ? now : undefined)
  for (const x of [...(job.steps || []), ...(job.stoppedWaits || []), ...current]) {
    const end = x.at ?? (current.has(x) ? ongoing : undefined)
    const derived = !finite(x.startedAt) && !finite(x.since)
    const start =
      x.startedAt ?? x.since ?? (finite(x.duration) && finite(end) ? end - x.duration : undefined)
    const waiting = x.phase === 'waiting'
    for (const [i, w] of (x.waits || []).entries())
      add(x, w.at, x.waits[i + 1]?.at ?? (waiting ? end : start), w.reason || 'unknown')
    if (!waiting || !x.waits?.length)
      add(x, start, end, waiting ? x.waitReason || 'unknown' : null, derived)
  }
  for (const x of job.dependencyWaits || []) add(x, x.at, x.end ?? ongoing, 'upstream')
  for (const x of job.instances || []) {
    for (const w of x.capacityWaits || []) add(x, w.at, w.end, 'instance')
    if (x.capacityWaitSince != null) add(x, x.capacityWaitSince, x.ended ?? ongoing, 'instance')
    if (!x.capacityWaits && x.started > x.created && x.queuedForCapacity)
      add(x, x.created, x.started, 'instance')
  }
  return rows.sort((a, b) => a.start - b.start)
}
// Union per cause. A waiter may overlap other useful work, so these are
// contention signals, not a prediction of time saved.
export function waitEvidence(job) {
  const waits = new Map()
  for (const { start, end, wait, cause } of intervals(job)) {
    if (!wait || end <= start) continue
    const row = waits.get(cause) ?? { end: start, ms: 0 }
    row.ms += Math.max(0, end - Math.max(row.end, start))
    row.end = Math.max(row.end, end)
    waits.set(cause, row)
  }
  return waits.size ? Object.fromEntries([...waits].map(([k, v]) => [k, v.ms])) : undefined
}
export const auditWindow = 40
export function auditJobs(jobs, audit) {
  const allowed = jobs.filter((x) => x.org === audit.org && x.kind === 'work')
  if (audit.timelineJobs)
    return audit.timelineJobs.map((id) => allowed.find((x) => x.id === id)).filter(Boolean)
  const cutoff = audit.started ?? audit.created
  return allowed
    .filter(
      (x) =>
        !['running', 'stopping', 'queued', 'interrupted'].includes(x.status) &&
        (!finite(cutoff) || (x.ended ?? x.created) <= cutoff),
    )
    .sort(
      (a, b) =>
        Number(!!audit.reviewOf?.includes(b.id)) - Number(!!audit.reviewOf?.includes(a.id)) ||
        (b.ended || 0) - (a.ended || 0),
    )
    .slice(0, auditWindow)
}
export function timelineSummary(job, rows = intervals(job)) {
  const times = rows.filter((r) => !r.wait && r.x.phase === 'work' && r.end > r.start)
  const ends = times.map((r) => r.end).sort((a, b) => a - b)
  let peak = 0,
    finished = 0
  for (const [i, row] of times.entries()) {
    while (ends[finished] <= row.start) finished++
    peak = Math.max(peak, i + 1 - finished)
  }
  const waits = {}
  for (const r of rows) if (r.wait) waits[r.cause] = (waits[r.cause] || 0) + (r.end - r.start)
  const last = job.steps?.findLast((x) => x.phase === 'report' && finite(x.at))
  return {
    编号: job.id,
    到汇报毫秒: last && finite(job.started) && last.at >= job.started ? last.at - job.started : undefined,
    执行峰值: peak || undefined,
    已记录等待毫秒: Object.keys(waits).length ? waits : undefined,
    时间段数: rows.length,
    含倒推时间: rows.some((r) => r.derived) || undefined,
  }
}
export function timelinePage(job, offset) {
  const rows = intervals(job)
  const items = rows.slice(offset, offset + 24).map(({ x, start, end, cause, derived }) => ({
    分支: x.branch,
    岗位: x.role,
    实例: x.instanceNumber ?? x.number,
    实例编号: x.instanceId ?? (x.capacityWaits ? x.id : undefined),
    复核对象: x.reviewOf,
    阶段: cause ? '等待' : x.phase,
    状态: x.status,
    起止毫秒: [start, end],
    耗时毫秒: end - start,
    起点倒推: derived || undefined,
    等待原因: cause || undefined,
    上游: x.upstream,
    第几次: x.attempt,
    退回: x.returnForCorrection || undefined,
  }))
  return {
    ...timelineSummary(job, rows),
    实施并行: scheduleEvidence(job),
    复核并行: scheduleEvidence(job, 'review'),
    分支时间线: items,
    下一页: offset + items.length < rows.length ? offset + items.length : null,
  }
}
export const timingGuide =
  '按任务编号调用 sinan_read_decisions，query 填 @timeline，offset 从 0 按下一页续读分支时间线。判断并行、工期或人手前核对对应分支。actor 等岗位，instance 等同岗名额，directory 等目录，capacity 等执行名额，upstream 等前置依赖。时段会重叠，不相加当工期；缺失项、间隔和旧记录未采集的等待原因均为未知。仅比较相近任务。'
