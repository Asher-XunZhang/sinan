import { feedbackKinds } from './acceptance.mjs'
import { related } from './relations.mjs'

// An adaptive assignment cannot widen the project roster or remove a required check.
// Work from the frozen scope, never from a live directory of all organization members.
export function reviewCandidates(j, worker) {
  const links = j.links || []
  const required = related(links, worker.id, 'review')
  const auditors = related(links, worker.id, 'audit')
  const peers = related(links, worker.id, 'peer')
  const team = new Set(
    links.filter((l) => l.kind === 'manage' && l.source === j.manager).map((l) => l.target),
  )
  return j.snapshot.filter(
    (r) =>
      r.id !== worker.id &&
      r.id !== j.manager &&
      !auditors.includes(r.id) &&
      (required.includes(r.id) ||
        r.id === worker.parent ||
        (j.manager
          ? team.has(r.id)
          : (worker.parent && r.parent === worker.parent) || peers.includes(r.id))),
  )
}

export function reviewOptions(j, worker, jobs, cache = new Map()) {
  return reviewCandidates(j, worker).map((r) => {
    if (cache.has(r.id)) return cache.get(r.id)
    const peers = jobs
      .filter(
        (p) =>
          p.id !== j.id &&
          p.org === j.org &&
          p.project === j.project &&
          p.directory === j.directory &&
          ['done', 'blocked'].includes(p.status) &&
          p.contextKey === j.contextKey &&
          p.contextKey,
      )
      .filter((p) => p.steps.some((x) => x.phase === 'review' && x.actor === r.id))
      .slice(0, 6)
    const recent = peers
      .flatMap((p) => p.steps.filter((x) => x.phase === 'review' && x.actor === r.id && x.checks?.verified))
      .slice(0, 6)
    const tokens = recent.map((x) => x.tokens).filter((n) => Number.isFinite(n) && n > 0)
    const profile = {
      id: r.id,
      岗位: r.title,
      职责: r.duty?.slice(0, 100),
      忙碌: jobs.some(
        (x) =>
          x.org === j.org &&
          x.project === j.project &&
          x.status === 'running' &&
          x.live?.some((y) => y.actor === r.id),
      ),
      近期核验: recent.length,
      参与任务的反馈: peers.map((p) => feedbackKinds[p.routingFeedback?.kind]).filter(Boolean),
      退回后通过: peers.filter((p) => p.cooperation?.rework && p.status === 'done').length,
      发现需返工: recent.filter((x) => x.returnForCorrection).length,
      平均已记录tokens: tokens.length
        ? Math.round(tokens.reduce((a, b) => a + b, 0) / tokens.length)
        : undefined,
    }
    cache.set(r.id, profile)
    return profile
  })
}

// Describe each reviewer once, even for a team with many overlapping scopes.
export function dispatchRoster(options) {
  if (!options.some((r) => r.可选复核)) return JSON.stringify(options)
  const reviewers = new Map()
  const workers = options.map((r) => ({
    ...r,
    可选复核: r.可选复核.map((profile) => {
      reviewers.set(profile.id, profile)
      return profile.id
    }),
  }))
  return JSON.stringify({ 执行候选: workers, 复核资料: [...reviewers.values()] })
}

export const guidance =
  '按风险和同项目历史选择岗位，参考实际拦截、漏检、误退和复核成本。任务级反馈不能直接归责个人。每项选择一位独立复核人 reviewer（该执行人可选复核中的 id），reviewReason 写任务风险和选人依据，reviewGap 仅在现有岗位确有能力或负载缺口时写明具体依据，否则留空。若交下级继续拆分，三项留空，由实际派工人决定。不得自审、互审或选同批执行人。固定复核和审计仍须执行。按职责和既有证据优先让合适的专业岗位承担常规验收，上级提供技术指导和最终把关。优先选能达标且有较低实际用量的岗位落实明确方案，不能仅按模型名推断费用或因节省而省略验证。'

export async function selectReview(j, worker, task, meta, steps, jobs, stage) {
  const previous = steps.find(
    (x) => x.phase === 'work' && x.branch === meta.branch && x.actor === worker.id,
  )
  if (previous?.reviewPlan) return previous.reviewPlan
  const dispatch = steps.findLast(
    (x) =>
      x.phase === 'dispatch' &&
      x.actor === meta.assignedBy &&
      x.assignments?.some((a) => a.role === worker.id) &&
      (!x.branch || meta.branch?.startsWith(x.branch + '.')),
  )
  const assigned = new Set(dispatch?.assignments.map((a) => a.role))
  const pool = reviewOptions(j, worker, jobs).filter((r) => !assigned.has(r.id))
  const lead =
    j.snapshot.find((r) => r.id === (j.manager || worker.parent)) || j.snapshot.find((r) => !r.parent)
  const required = related(j.links || [], worker.id, 'review')
  const fixed = pool.find((r) => required.includes(r.id))
  const fallback = fixed || (pool.length === 1 && pool[0])
  if (!pool.length) return
  const part = dispatch?.assignments[Number(meta.branch?.split('.').at(-1)) - 1]
  let choice = part?.role === worker.id ? part : dispatch?.assignments.find((a) => a.role === worker.id)
  if (!choice?.reviewer && fallback)
    return {
      reviewer: fallback.id,
      title: fallback.岗位,
      reason: fixed ? '沿用项目必审关系。' : '当前分工中唯一符合范围的独立复核人。',
      by: lead.id,
    }
  if (!choice?.reviewer) {
    // Direct assignments bypass dispatch. Ask only when there is an actual choice.
    choice = await stage(
      lead,
      'reviewPlan',
      '只为这项交付安排复核，不执行项目操作。' +
        guidance +
        JSON.stringify({
          目标: j.goal,
          分工: task,
          执行人: worker.title,
          上级: worker.parent,
          可选复核: pool,
        }),
      { subject: worker.id, branch: meta.branch, task },
    )
  }
  if (!pool.some((r) => r.id === choice.reviewer) || !choice.reviewReason?.trim())
    throw Error('复核人不在独立候选范围内或缺少选人依据，未开始实施。')
  return {
    reviewer: choice.reviewer,
    title: pool.find((r) => r.id === choice.reviewer).岗位,
    reason: choice.reviewReason.trim().slice(0, 300),
    gap: choice.reviewGap?.trim().slice(0, 180) || undefined,
    by: dispatch?.actor || lead.id,
  }
}
