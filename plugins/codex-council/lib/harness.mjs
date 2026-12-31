import { contractIssue, currentContractIssue } from './project-harness.mjs'
import { verifyCoverage, readCriteria } from './acceptance.mjs'
import { related } from './relations.mjs'
import { reviewCandidates } from './review-routing.mjs'
import { executionSteps, reviewsWork } from './resumption.mjs'

// Shared by every organization. Role editing, imports, and learned methods
// cannot override the execution policy or the checklist frozen at claim.
export const mandate =
  '交付质量优先。核实用户目标，保留必要复核，主动纠错，从同类任务中学习，减少用户操心和纠偏。质量相当时结合预算、时限、风险和实际收益权衡速度与成本，优先让用户更快拿到可信成果，提速收益有限时降低每次合格交付的总成本。不得以节省为由降低验收标准、扩大权限或忽略用户新指令。'
export function requiredChecks(j, actor, plan) {
  const primary =
    j.review === 'parent'
      ? actor.parent
      : j.review === 'none'
        ? null
        : j.review === 'adaptive'
          ? plan?.reviewer
          : j.review
  return {
    reviews: [
      ...new Set(
        [
          primary,
          j.review === 'adaptive' && j.acceptBy,
          ...related(j.links || [], actor.id, 'review'),
        ].filter(Boolean),
      ),
    ],
    auditors: related(j.links || [], actor.id, 'audit'),
  }
}

// Confirm the actual execution record, not a manager's summary. An earlier
// approval never covers a subsequent correction or a sibling delivery.
export function deliveryIssue(j) {
  if (j.kind !== 'work') return
  const issue = currentContractIssue(j)
  if (issue) return issue
  const final = new Map()
  const steps = executionSteps(j)
  for (const [index, x] of steps.entries()) {
    if (x.phase === 'work' && !x.advisory) final.set(JSON.stringify([x.actor, x.branch]), index)
  }
  if (!final.size) return '没有可核验的执行记录。'
  const report = steps.findLast(
    (x) => x.phase === 'report' && x.actor === j.snapshot.find((r) => !r.parent)?.id,
  )
  for (const index of final.values()) {
    const work = steps[index]
    const role = j.snapshot.find((r) => r.id === work.actor)
    if (!role || work.status !== 'done' || !work.summary?.trim()) return '执行结果缺失或尚未完成。'
    const { reviews, auditors } = requiredChecks(j, role, work.reviewPlan)
    const returned = j.restart?.issues?.find((x) => x.actor === work.actor && x.branch === work.branch)
    if (returned && (!reviews.length || returned.issues.some((x) => !reviews.includes(x.reviewer))))
      return role.title + '的退回记录缺少原独立复核人。'
    if (
      j.review === 'adaptive' &&
      (!work.reviewPlan?.reason ||
        !reviewCandidates(j, role).some((r) => r.id === work.reviewPlan.reviewer))
    )
      return role.title + '的最终交付缺少有效的独立复核安排。'
    const criteria = steps
      .slice(0, index)
      .find(
        (x) =>
          x.phase === 'criteria' &&
          x.status === 'done' &&
          x.subject === work.actor &&
          x.branch === work.branch &&
          x.actor === reviews[0],
      )
    if (j.harness) {
      if (!reviews.length || !work.independent) return '项目必验项缺少独立复核。'
      const issue = contractIssue(j, criteria?.criteria)
      if (issue) return issue
    }
    if (work.independent) {
      try {
        readCriteria(criteria?.criteria)
      } catch {
        return role.title + '缺少事前独立验收条件。'
      }
    }
    for (const [phase, required, label] of [
      ['review', reviews, '技术复核'],
      ['inspect', auditors, '监督审计'],
    ]) {
      for (const actor of required) {
        const entry = steps
          .slice(index + 1)
          .findLast(
            (x) =>
              x.phase === phase &&
              !x.advisory &&
              x.actor === actor &&
              x.subject === work.actor &&
              x.branch === work.branch &&
              (phase !== 'review' || x.attempt === work.attempt),
          )
        if (phase === 'review' && returned) {
          const expected = [
            ...(returned.acceptance || []),
            ...returned.issues.filter((x) => x.reviewer === actor && !x.legacy),
          ]
          for (const { id } of expected) {
            const check = entry?.rechecks?.[id]
            if (!['fixed', 'mistaken'].includes(check?.verdict) || !check.proof?.trim())
              return role.title + '缺少退回项 ' + id + ' 的独立复验证据。'
          }
        }
        if (entry?.carry && !report?.summary?.includes(entry.carry)) return '最终汇报遗漏已复核的指定结果。'
        if (
          actor === work.actor ||
          (phase === 'review' && entry && !reviewsWork(entry, work)) ||
          (work.independent &&
            phase === 'review' &&
            (!entry?.checks || verifyCoverage(criteria.criteria, entry.coverage).failures.length > 0)) ||
          entry?.status !== 'done' ||
          !entry.summary?.trim() ||
          (j.review === 'adaptive' && phase === 'review' && !entry.checks) ||
          (entry.checks && (!entry.checks.method || !entry.checks.verified)) ||
          entry.returnForCorrection
        )
          return role.title + '的最终交付缺少有效的' + label + '记录。'
      }
    }
  }
  if (
    j.manager &&
    !steps.some(
      (x) => x.phase === 'accept' && x.actor === j.manager && x.status === 'done' && x.summary?.trim(),
    )
  )
    return '缺少项目负责人的验收记录。'
  if (
    !j.steps.some(
      (x) =>
        x.phase === 'report' &&
        x.actor === j.snapshot.find((r) => !r.parent)?.id &&
        x.status === 'done' &&
        x.summary?.trim(),
    )
  )
    return '缺少最高负责人的最终汇报。'
}
