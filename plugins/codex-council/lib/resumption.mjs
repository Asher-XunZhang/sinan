// Completed receipts are evidence, never new calls, usage, learning samples or approvals.
const stages = new Set([
  'dispatch',
  'delegate',
  'mentor',
  'peer',
  'work',
  'reviewPlan',
  'criteria',
  'review',
  'inspect',
  'accept',
])
export function executionSteps(j) {
  return j.restart?.steps?.length ? [...j.restart.steps, ...j.steps] : j.steps
}

export function canRestart(j, jobs) {
  return (
    j?.kind === 'work' &&
    j.status === 'canceled' &&
    !j.replacedBy &&
    !jobs.some(
      (t) => t.org === j.org && (t.resumeOf === j.id || t.followUp === j.id || t.replaces === j.id),
    )
  )
}

// Persist only the interrupted responsibilities. RPCs, process IDs and approval
// handles belong to the old turn, even after another stop during recovery.
export function stopPoints(j) {
  return (j.live || [])
    .map(({ actor, phase, waitingFor, branch, attempt }) => ({
      actor,
      phase: phase === 'waiting' ? waitingFor : phase,
      branch,
      attempt,
    }))
    .filter((t) => stages.has(t.phase) || t.phase === 'report')
}

function receipts(j) {
  return executionSteps(j).filter((t) => !t.intake && !t.advisory && stages.has(t.phase))
}

// Choices are derived again on submit. A user selects a starting point, never
// a new owner or a grant of write access to the interrupted reviewer.
export function restartChoices(j, o) {
  const steps = receipts(j)
  const work = steps.findLast((x) => x.phase === 'work' && x.status === 'done')
  const leader = j.owner === 'auto' ? j.manager || o.roles.find((r) => !r.parent)?.id : j.owner
  const start = {
    actor: leader,
    phase: j.assignment?.team || j.owner === 'auto' ? 'dispatch' : 'work',
  }
  const stopped = j.outcome
    ? [{ actor: o.roles.find((r) => !r.parent)?.id, phase: 'report' }]
    : j.stoppedAt?.length
      ? j.stoppedAt
      : j.actor && (stages.has(j.phase) || j.phase === 'report')
        ? [{ actor: j.actor, phase: j.phase }]
        : []
  const points = stopped.length
    ? stopped
    : j.restart?.points?.length && !j.steps.length
      ? j.restart.points
      : [start]
  const delivery =
    points.length === 1 &&
    steps.findLast(
      (t) =>
        t.phase === 'work' && t.status === 'done' && (!points[0].branch || t.branch === points[0].branch),
    )
  const options = [{ key: 'continue', points, deliveredBy: delivery?.actor, count: steps.length }]
  // A single delivery can be sent back to its author without discarding a
  // sibling's work. Multi-branch plans instead resume all outstanding branches.
  if (
    work &&
    new Set(steps.filter((t) => t.phase === 'work').map((t) => t.branch)).size === 1 &&
    !points.some((x) => x.phase === 'work' && x.actor === work.actor)
  ) {
    options.push({
      key: 'revise',
      points: [{ actor: work.actor, phase: 'work', branch: work.branch, attempt: work.attempt }],
      count: steps.indexOf(work),
    })
  }
  if (start.phase === 'dispatch' && steps.some((x) => x.phase === 'dispatch' && x.actor === leader))
    options.push({ key: 'plan', points: [start], count: 0 })
  return options
}

export function restartPlan(old, org, key = 'continue') {
  const selected = restartChoices(old, org).find((x) => x.key === key)
  if (!selected || selected.points.some((p) => !org.roles.some((r) => r.id === p.actor)))
    throw Error('原分工已变化，请重新核对复工岗位。')
  const steps = receipts(old)
    .slice(0, selected.count)
    .map((t) => ({
      actor: t.actor,
      role: t.role,
      phase: t.phase,
      branch: t.branch,
      subject: t.subject,
      attempt: t.attempt,
      task: t.task,
      status: t.status,
      instanceId: t.instanceId,
      startedAt: t.startedAt,
      assignedBy: t.assignedBy,
      at: t.at,
      advisory: t.advisory,
      summary: t.summary,
      assignments: t.assignments,
      rejectedPlan: t.rejectedPlan,
      takeover: t.takeover,
      correctBranch: t.correctBranch,
      counterexample: t.counterexample,
      acceptIssue: t.acceptIssue,
      confirmed: t.confirmed,
      waitingFor: t.waitingFor,
      verification: t.verification,
      recovery: t.recovery,
      retry: t.retry,
      scratch: t.scratch,
      upstream: t.upstream,
      reviewedFiles: t.reviewedFiles,
      delegateTo: t.delegateTo,
      evidence: t.evidence,
      checks: t.checks,
      selection: t.selection,
      reviewPlan: t.reviewPlan,
      independent: t.independent,
      criteria: t.criteria,
      baseline: t.baseline,
      coverage: t.coverage,
      findings: t.findings,
      prevention: t.prevention,
      rechecks: t.rechecks,
      carry: t.carry,
      depth: t.depth,
      blockedBy: t.blockedBy,
      returnForCorrection: t.returnForCorrection,
      acceptedTogether: t.acceptedTogether,
    }))
  return { key, points: selected.points, steps }
}

// The normal hierarchy still validates assignments, permissions and dependencies.
// During traversal consume a saved result only for the exact same stage.
export function continueStages(j, stage) {
  const remaining = [...j.restart.steps]
  return async (role, phase, prompt, meta = {}) => {
    const index = remaining.findIndex(
      (t) =>
        t.phase === phase &&
        !t.takeover &&
        !t.rejectedPlan &&
        !!t.recovery === !!meta.recovery &&
        t.actor === role.id &&
        t.branch === meta.branch &&
        t.subject === meta.subject &&
        t.attempt === meta.attempt,
    )
    if (index < 0) return stage(role, phase, prompt, meta)
    const [t] = remaining.splice(index, 1)
    if (t.task !== meta.task) throw Error('原分工已变化，未重复执行。')
    if (phase === 'dispatch') return { assignments: structuredClone(t.assignments) }
    if (phase === 'delegate') return { role: t.delegateTo }
    if (phase === 'reviewPlan') return t.selection
    return t
  }
}
