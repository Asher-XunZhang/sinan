import { needsCorrection } from './releases.mjs'
// A target may pre-authorize help for one source project. Only an agreed
// symptom code crosses this edge. No messages, paths, credentials or sessions.
const reasons = ['接口不兼容', '依赖版本缺失', '部署未生效', '交付物不可用']
export function bindRoute(s, j) {
  if (j.repairFor || j.afterRepair || j.kind !== 'work') return
  const p = s.projects.find((x) => x.org === j.org && x.channel?.source === j.project)
  if (p && !p.paused) j.route = { project: p.id, channel: p.channel.id }
}
export function askUpstream(spec, j) {
  if (!j.route || !j.steps.some((x) => x.status === 'blocked' && !x.advisory)) return
  spec.outputSchema.properties.upstreamIssue = { type: 'string', enum: ['', ...reasons] }
  spec.outputSchema.required.push('upstreamIssue')
  spec.prompt +=
    '\n本项目已关联一个获准修复的上游项目。仅当最终仍受阻，且复现结果已确认是该上游项目交付问题，才选择 upstreamIssue 申请修复。原因未定、司南自身故障、业务分歧、缺权限或外部服务问题填空。不得重复申请。'
}
export function recordUpstream(j, r) {
  if (j.route && reasons.includes(r) && !j.platformFault) j.upstreamIssue = r
}

function valid(s, parent, target, rootId) {
  const source = s.projects.find((p) => p.id === parent.project && p.org === parent.org)
  return (
    source &&
    !source.paused &&
    source.directory === parent.directory &&
    !parent.repairFor &&
    target &&
    target.org === source.org &&
    target.channel?.id === parent.route?.channel &&
    target.channel?.source === parent.project &&
    target.channel.auto &&
    target.channel.target !== 'local' &&
    !target.paused &&
    target.write &&
    !target.repairLease &&
    !parent.replacedBy &&
    !parent.prerequisite &&
    parent.status === 'blocked' &&
    parent.steps.findLast((x) => x.phase === 'report')?.status === 'blocked' &&
    !parent.steps.some((x) => x.status === 'canceled') &&
    !s.jobs.some(
      (x) =>
        x.org === source.org &&
        x.id !== parent.id &&
        rootId(s.jobs, x) === rootId(s.jobs, parent) &&
        (x.created > parent.created || x.resumeOf === parent.id || x.repair?.target === target.id),
    )
  )
}
export function repairLinks(db, ops) {
  const { rootId, dispatch, resumeWork, pending } = ops
  for (const j of db.read().jobs) {
    if (!j.upstreamIssue || j.status !== 'blocked' || (j.repair && j.repair.state !== 'active')) continue
    const s = db.read(),
      p = s.projects.find((t) => t.id === j.route?.project)
    const child = j.repair && s.jobs.find((x) => x.id === j.repair.child && x.repairFor === j.id)
    const r = p?.release
    if (
      child &&
      (pending(child) ||
        (child.status === 'done' &&
          r?.job === child.id &&
          (['queued', 'sending', 'waiting', 'paused', 'unknown', 'ready'].includes(r.state) ||
            needsCorrection(r))))
    )
      continue
    const allowed = valid(s, j, p, rootId)
    if (!child && (j.repair || !allowed || s.jobs.some((t) => t.project === p.id && pending(t)))) continue
    try {
      db.update((d) => {
        const job = d.jobs.find((x) => x.id === j.id)
        const target = d.projects.find((x) => x.id === job.route.project)
        const org = d.orgs.find((x) => x.id === job.org)
        if (!job.repair) {
          const repair = dispatch(d, org, target, target.goal, target.owner, '上游修复')
          repair.repairFor = job.id
          repair.repairReason = job.upstreamIssue
          repair.shortTitle = '修复依赖 · ' + job.upstreamIssue
          job.repair = { target: target.id, child: repair.id, state: 'active' }
          return
        }
        if (
          !allowed ||
          child.status !== 'done' ||
          r?.state !== 'live' ||
          r.job !== child.id ||
          p.liveRelease?.version !== r.version ||
          !r.events.some((e) => e.stage === 'health' && e.observed === r.version && e.status === 'ok')
        ) {
          job.repair.state = 'stopped'
          return
        }
        const id = resumeWork(d, org, job, { restart: 'continue' })
        const next = d.jobs.find((x) => x.id === id)
        if (!next?.restart) throw Error('断点无效')
        next.afterRepair = { child: child.id, version: r.version.slice(0, 12), upstream: true }
        Object.assign(job.repair, { state: 'installed', next: id, version: next.afterRepair.version })
      })
    } catch {
      db.update((d) => {
        const job = d.jobs.find((x) => x.id === j.id)
        job.repair = { ...job.repair, state: 'stopped', target: j.route.project }
      })
    }
  }
}
