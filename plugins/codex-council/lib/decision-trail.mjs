import { timelinePage, auditJobs, timelineSummary } from './timeline.mjs'
import { changesOrganization, decisionFacts, voteLabel } from './decision.mjs'
import { rootId } from './lineage.mjs'

const reviewStatus = {
  queued: '等待复盘',
  running: '复盘中',
  done: '复盘已结束',
  blocked: '复盘受阻',
  failed: '复盘失败',
  interrupted: '复盘中断',
  canceled: '复盘已取消',
  stopping: '正在停止复盘',
}

// The same manager may rerun a check or return a delivery in one job.
// Count distinct completed executions, never the number of steps or commands.
export function routineWork(s, o, j) {
  const found = new Map()
  for (const step of j.steps) {
    if (!step.routine || !['work', 'review'].includes(step.phase)) continue
    if (
      !j.snapshot?.some((r) => r.parent === step.actor) &&
      !j.links?.some((l) => l.kind === 'manage' && l.source === step.actor)
    )
      continue
    if (!(step.phase === 'work' ? step.evidence : step.checks)?.verified) continue
    found.set(step.actor, { actor: step.actor, role: step.role, evidence: step.routine })
  }
  if (j.review === 'adaptive') {
    for (const gap of j.reviewShortages || [])
      found.set('gap:' + gap.actor, { ...gap, kind: 'reviewGap', missing: true })
    for (const task of j.steps) {
      if (
        task.phase !== 'work' ||
        !task.reviewPlan?.gap ||
        !j.steps.some(
          (check) =>
            check.phase === 'review' &&
            check.actor === task.reviewPlan.reviewer &&
            check.branch === task.branch &&
            check.subject === task.actor &&
            check.attempt === task.attempt &&
            check.checks?.verified,
        )
      )
        continue
      found.set('gap:' + task.actor, {
        kind: 'reviewGap',
        actor: task.actor,
        role: task.role,
        evidence: task.reviewPlan.gap,
        reviewer: task.reviewPlan.reviewer,
      })
    }
  }
  const prior = s.jobs.filter(
    (x) =>
      x.org === o.id &&
      x.project === j.project &&
      x.directory === j.directory &&
      x.id !== j.id &&
      x.reviewCheck?.position > o.lastCheck &&
      x.reviewCheck.revision === j.revision,
  )
  return [...found.values()].map((x) => {
    const previous = prior.find((job) =>
      job.reviewCheck.routine?.some((r) => r.actor === x.actor && r.kind === x.kind),
    )
    return previous ? { ...x, previous: previous.id } : x
  })
}

export function reviewReason(job) {
  if (job.reviewCheck) return job.reviewCheck.reason
  const t = job.timing
  if (t?.triggered) return '已发起复盘。' + (t.reason || '')
  if (['queued', 'running', 'interrupted', 'stopping'].includes(job.status))
    return '任务尚未结束，结算时判断是否发起复盘。'
  if (['failed', 'canceled'].includes(job.status)) return '任务失败或取消，未计入复盘间隔。'
  if (t?.progress < t?.target)
    return '未达复盘间隔（' + t.progress + '/' + t.target + '）。' + (t.reason || '')
  return '没有保留本次触发判断，无法确定当时原因。'
}

// Only explicit identities establish a connection. Never infer one from the
// project name, similar titles, adjacent timestamps or the most recent ballot.
export function decisionTrail(s, o, job) {
  const jobs = s.jobs.filter((x) => x.org === o.id)
  const events = s.events.filter((e) => e.org === o.id)
  if (!job || job.org !== o.id) return { work: [], audits: [], events: job ? [] : events }
  const root = rootId(jobs, job)
  const work = jobs.filter(
    (j) =>
      j.kind === 'work' &&
      j.project === job.project &&
      j.directory === job.directory &&
      rootId(jobs, j) === root,
  )
  const ids = new Set(work.map((j) => j.id))
  const links = new Set(work.flatMap((j) => [j.timing?.triggered, j.reviewCheck?.audit]).filter(Boolean))
  if (job.kind === 'audit') links.add(job.id)
  const audits = jobs.filter(
    (j) =>
      j.kind === 'audit' && (links.has(j.id) || ids.has(j.origin) || j.reviewOf?.some((id) => ids.has(id))),
  )
  for (const audit of audits) links.add(audit.id)
  return {
    work,
    audits,
    events: events.filter(
      (e) =>
        ids.has(e.job) || ids.has(e.origin) || links.has(e.job) || e.reviewOf?.some((id) => ids.has(id)),
    ),
  }
}

export function reviewProgress(audit) {
  return reviewStatus[audit.status] || audit.status
}

function publicDecision(e, o) {
  const facts = decisionFacts(e)
  return {
    编号: e.id,
    时间: Number.isFinite(e.at) ? new Date(e.at).toISOString() : undefined,
    来源: e.source,
    任务: e.job,
    关联任务: e.reviewOf || (e.origin ? [e.origin] : undefined),
    决议: e.message?.slice(0, 200),
    理由: e.reason?.slice(0, 260),
    表决: facts && voteLabel(facts),
    票决: e.votes?.slice(0, 12).map((v) => [v.title, v.approve, v.summary?.slice(0, 85)]),
    提案: e.undone
      ? '已撤销'
      : e.proposal === 'pending' && e.revision !== o.rev
        ? '已过期'
        : { pending: '待采纳', accepted: '已执行', declined: '已放弃' }[e.proposal],
    已改变架构:
      facts?.organizationChanged ??
      (e.plan ? e.proposal === 'accepted' && !e.undone && changesOrganization(e.plan) : undefined),
  }
}

export function decisionContext(s, o, job) {
  const { work, audits, events } = decisionTrail(s, o, job)
  const trace = job && {
    当前任务: job.id,
    判断: [job, ...work.filter((x) => x.id !== job.id)]
      .filter((x) => x.kind === 'work')
      .slice(0, 3)
      .map((x) => [x.id, reviewReason(x), x.reviewCheck?.routine?.map((r) => [r.role, r.evidence])]),
    复盘: audits.slice(0, 3).map((a) => ({
      编号: a.id,
      进度: reviewProgress(a),
      原因: a.message?.slice(0, 160),
      提案: a.steps.find((x) => x.phase === 'propose')?.summary?.slice(0, 180),
      已投票: a.steps.filter((x) => x.phase === 'vote').map((x) => x.role),
    })),
    关联决议: events.slice(0, 3).map((e) => publicDecision(e, o)),
  }
  return {
    规则: '只读记录。引用编号。复盘、表决通过和架构生效是不同阶段。缺少关联不能证明没有讨论，禁止把其他任务的决议归到本任务。',
    自动复盘: o.policy,
    允许按原有权限自动调整架构: o.autoStructure !== false,
    已累计: o.count - o.lastCheck,
    本会话: trace,
  }
}

// The conversation fixes the organization. Models can page public decisions,
// never arbitrary state, project files, other conversations or proposal payloads.
export function decisionAccess(store, org, auditScope, auditId) {
  const tool = {
    type: 'function',
    name: 'sinan_read_decisions',
    description:
      '只读本组织的决议、投票与复盘依据。job 填准确任务编号，查全组织时留空。query 填关键词或留空。offset 从 0 开始。query 为 @timeline 时按 job 分页读取分支时间线。',
    inputSchema: {
      type: 'object',
      properties: {
        job: { type: 'string' },
        query: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
      },
      required: ['job', 'query', 'offset'],
      additionalProperties: false,
    },
  }
  return {
    tool,
    call({ tool: name, arguments: args }, signal) {
      signal.throwIfAborted()
      const state = store.read(),
        o = state.orgs.find((x) => x.id === org)
      const result = (data, success = true) => ({
        success,
        contentItems: [{ type: 'inputText', text: JSON.stringify(data) }],
      })
      const { job: id, query, offset } = args || {}
      if (
        !o ||
        name !== tool.name ||
        typeof id !== 'string' ||
        typeof query !== 'string' ||
        query.length > 120 ||
        !Number.isSafeInteger(offset) ||
        offset < 0
      )
        return result('请核对检索参数。', false)
      const job = id && state.jobs.find((j) => j.id === id && j.org === org)
      if (id && !job) return result('本组织找不到该任务。', false)
      if (query.trim() === '@timeline') {
        if (job?.kind === 'audit' && (!auditScope || job.id === auditId)) {
          const list = auditJobs(state.jobs, job).filter((x) => !auditScope || auditScope.includes(x.id))
          return result({
            可查任务: list.slice(offset, offset + 10).map((x) => timelineSummary(x)),
            下一页: offset + 10 < list.length ? offset + 10 : null,
          })
        }
        if (job?.kind !== 'work' || (auditScope && !auditScope.includes(id)))
          return result('该任务不在可查范围。', false)
        return result(timelinePage(job, offset))
      }
      const keyword = query.trim().toLowerCase()
      const events = decisionTrail(state, o, job)
        .events.map((e) => publicDecision(e, o))
        .filter((e) => !keyword || JSON.stringify(e).toLowerCase().includes(keyword))
      const items = events.slice(offset, offset + 5)
      return result({
        任务: job ? decisionContext(state, o, job).本会话 : undefined,
        记录: items,
        下一页: offset + items.length < events.length ? offset + items.length : null,
      })
    },
  }
}
