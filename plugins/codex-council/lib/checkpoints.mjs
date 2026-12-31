// Only this module reads the workspace. The browser can offer starting points,
// but the scheduler reconstructs and checks the plan after acquiring the job.
import { checkChanges } from './branch-workspace.mjs'
import { executionSteps, unresolvedEffects, reviewsWork } from './resumption.mjs'
import { acceptanceIssues, issuesFor } from './rework.mjs'
const branchOf = (x) => x.branch || '1'
const within = (b, root) => b === root || b.startsWith(root + '.')
const affected = (set, b) => [...set].some((root) => within(b, root))
const related = (set, b) => affected(set, b) || [...set].some((root) => within(root, b))
const inputStages = new Set(['dispatch', 'delegate', 'criteria', 'reviewPlan'])
const approved = (x) =>
  x.status === 'done' && !x.returnForCorrection && !x.rejectedPlan && !x.takeover && !x.recovery

function dependencies(steps, changes) {
  const edges = []
  for (const x of steps) {
    if (x.phase !== 'dispatch' || !approved(x)) continue
    const rows = x.assignments || []
    const name = (i) => branchOf(x) + '.' + (i + 1)
    rows.forEach((row, i) =>
      rows.forEach((dep, k) => {
        if (row.needs?.includes(k + 1) || row.after?.includes(dep.role)) edges.push([name(k), name(i)])
      }),
    )
  }
  for (const x of changes) for (const dep of x.needsBranches || []) edges.push([dep, x.branch])
  return edges
}

export function planCheckpoints(job, old) {
  const plan = job.restart
  const changed = job.harness?.digest !== old.harness?.digest || !!old.harness?.error
  const verify = checkChanges(job.directory)
  const invalid = new Set()
  const repeatChecks = new Set()
  const latest = new Map()
  const reasons = new Map()
  const drop = (b, why) => {
    invalid.add(b)
    if (!reasons.has(b)) reasons.set(b, why)
  }
  const changes = plan.changes || []
  if (plan.key === 'revise')
    for (const point of plan.points) drop(branchOf(point), '已要求原执行者退回修改')
  for (const t of plan.steps) if (t.phase === 'work') latest.set(branchOf(t), t)
  for (const [b, w] of latest) {
    const after = plan.steps.slice(plan.steps.indexOf(w) + 1).filter((t) => branchOf(t) === b)
    const checks = after.filter((t) => ['review', 'inspect'].includes(t.phase) && t.subject === w.actor)
    // Instance and attempt IDs are from the source run. Validate them before
    // normalizing attempt numbers, or a late result can certify a replacement.
    if (checks.some((t) => t.phase === 'review' && !reviewsWork(t, w))) repeatChecks.add(b)
    if (!approved(w) || checks.some((t) => !approved(t))) drop(b, '上次交付或复核未通过')
    if (changed) drop(b, '项目必验条件已变化')
    if (changes.some((x) => x.branch === b && (!w.startedAt || x.at >= w.startedAt)))
      drop(b, '分工约定已更新')
    const files = w.checkpoint || (w.published?.length ? { files: w.published } : undefined)
    if (files && !verify(files)) drop(b, '交付文件已变化或无法核对')
    // Existing write receipts without a verifiable manifest can be inspected,
    // but their previous approvals must never release a dependent.
    if (!files && job.write && w.write !== false) {
      if (job.review === 'none' && !checks.length) drop(b, '缺少可核对的交付版本')
      else repeatChecks.add(b)
    }
    if (checks.some((t) => t.reviewedFiles?.length && !verify({ files: t.reviewedFiles })))
      drop(b, '已复核文件有变化')
  }
  for (const t of plan.steps) {
    if (t.correctBranch && !approved(t) && !(latest.get(t.correctBranch)?.at > t.at))
      drop(t.correctBranch, '主管已指定整改')
    if (t.phase === 'accept' && !approved(t)) repeatChecks.add(branchOf(t))
  }
  for (const x of plan.uncertain || []) drop(branchOf(x), '中断操作需要核对')
  const edges = dependencies(plan.steps, changes)
  for (let size = -1; size !== invalid.size;) {
    size = invalid.size
    for (const [from, to] of edges) if (related(invalid, from)) drop(to, '前置分支需要重验')
  }
  plan.reasons = [...reasons].map(([branch, reason]) => ({ branch, reason }))
  // Reuse only approved stages, but take outstanding obligations from the
  // whole source run. 'revise' truncates stages before the last delivery.
  plan.issues = []
  const source = executionSteps(old)
  const targets = new Map()
  for (const w of [
    ...(old.restart?.issues || []),
    ...source.filter((x) => x.phase === 'work' && !x.advisory && !x.intake),
  ])
    targets.set(JSON.stringify([w.branch, w.actor]), w)
  for (const { branch, actor, assignedBy, at } of targets.values()) {
    const issues = issuesFor(old, actor, branch, Infinity)
    // An interruption can happen between an authorized return and the
    // first work receipt carrying its counterexample.
    const pending =
      assignedBy &&
      source.findLast(
        (x) =>
          x.phase === 'accept' &&
          x.status === 'blocked' &&
          !x.advisory &&
          x.actor === assignedBy &&
          x.correctBranch === branch &&
          x.at >= at &&
          !['dependency', 'environment'].includes(x.blockedBy) &&
          x.correctable?.includes(branch),
      )
    const acceptance = acceptanceIssues(old, actor, branch, Infinity, pending?.counterexample)
    if (issues.length || acceptance.length) plan.issues.push({ branch, actor, issues, acceptance })
  }
  plan.steps = plan.steps.filter((t) => {
    if (!approved(t)) return false
    const b = branchOf(t)
    if (t.phase === 'dispatch' || t.phase === 'delegate') return true
    if (changed) return false
    if (inputStages.has(t.phase)) return !changes.some((x) => x.branch === b && x.at >= t.at)
    if (affected(invalid, b)) return false
    if (t.phase === 'accept') return !related(invalid, b) && !related(repeatChecks, b)
    const work = latest.get(b)
    if (t.phase === 'work') return t === work
    if (['review', 'inspect'].includes(t.phase))
      return (
        work &&
        !repeatChecks.has(b) &&
        t.at >= work.at &&
        (!t.attempt || t.attempt === work.attempt) &&
        t.subject === work.actor
      )
    return true
  })
  for (const t of plan.steps) {
    // The linked run keeps original attempt numbers, IDs, usage and evidence.
    if (t.attempt && ['work', 'review'].includes(t.phase)) {
      t.originalAttempt ??= t.attempt
      t.attempt = 1
    }
  }
  plan.recheck = [...repeatChecks]
}

export function checkpointIssue(job, final = false) {
  if (final && job.restart?.uncertain?.length && unresolvedEffects(job).length)
    return '中断操作尚无匹配的核对回执，未确认交付。'
  if (!job.restart?.steps?.length) return
  const verify = checkChanges(job.directory)
  const touched = new Set(job.steps.filter((t) => t.phase === 'work' && t.status === 'done').map(branchOf))
  for (const t of job.restart.steps) {
    if (touched.has(branchOf(t))) continue
    const files = t.published?.length ? t.published : t.reviewedFiles
    const record = t.checkpoint || (files?.length && { files })
    if (record && !verify(record)) return '续接后交付文件再次变化，请重新核对分支 ' + branchOf(t)
  }
}
