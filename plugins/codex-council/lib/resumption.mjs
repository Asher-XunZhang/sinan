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

export function reviewsWork(review, work) {
  // Older and resumed steps may lack a worker ID. When present, it refers
  // to the producer, not the reviewer's own instance.
  const worker = work.instanceId ?? work.workerId
  return (
    (!work.instanceId || !work.workerId || work.instanceId === work.workerId) &&
    work.actor &&
    review.actor &&
    review.actor !== work.actor &&
    review.subject === work.actor &&
    review.branch === work.branch &&
    review.attempt === work.attempt &&
    (!review.reviewOf || review.reviewOf === worker) &&
    (!review.workerId || review.workerId === worker)
  )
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

// Retain a PID only to check the interrupted process at unlock. Never signal
// that PID or inherit the old RPC, process or approval handle in a new run.
export function stopPoints(j, unexpected = false) {
  return (j.live || [])
    .map(
      ({
        actor,
        phase,
        waitingFor,
        branch,
        attempt,
        operations,
        pid,
        turnId,
        mayWrite,
        task,
        granted,
      }) => ({
        ...(phase === 'work' &&
          (granted ||
            (mayWrite !== false &&
              (operations?.rows?.some((r) => ['command', 'files', 'tool'].includes(r.kind)) ||
                operations?.total > operations?.rows?.length ||
                (unexpected && turnId && !operations)))) && {
            uncertain: true,
            task,
            effects: operations?.effects,
          }),
        ...(phase !== 'waiting' && Number.isSafeInteger(pid) && pid > 1 && { pid }),
        actor,
        phase: phase === 'waiting' ? waitingFor : phase,
        branch,
        attempt,
      }),
    )
    .filter((t) => stages.has(t.phase) || t.phase === 'report')
}

// Store no RPC handle, provider options, arguments, grants or command text.
export function unresolvedEffects(j) {
  const effects = new Map()
  for (const x of [...(j.restart?.uncertain || []), ...(j.stoppedAt || [])]) {
    if (!x.uncertain) continue
    if (
      j.steps.some(
        (t) =>
          t.phase === 'work' &&
          (x.branch ? t.branch === x.branch : !x.task || t.task === x.task) &&
          t.actor === x.actor &&
          t.reconcile &&
          t.status === 'done' &&
          t.observation &&
          !j.stoppedAt?.includes(x),
      )
    )
      continue
    const { actor, branch, task } = x
    const id = JSON.stringify([actor, branch])
    const prior = effects.get(id)
    effects.set(id, {
      actor,
      branch,
      task,
      uncertain: true,
      effects: [...new Set([...(prior?.effects || []), ...(x.effects || [])])],
    })
  }
  return [...effects.values()]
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
  const stopped =
    j.outcome && j.status === 'canceled'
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
  if (start.phase === 'dispatch') options.push({ key: 'plan', points: [start], count: 0 })
  return options
}

// Keep evidence separate from reusable stages. A decision interrupted before
// the repair ran is not an attempt, and must never become a replayable grant.
export function triedRemedies(job) {
  const tried = [...(job.restart?.tried || [])]
  const pending = new Map()
  for (const step of job.steps) {
    if (step.advisory || !step.branch) continue
    if (step.phase === 'mentor' && step.recovery && step.retry && step.status === 'done') {
      pending.set(step.branch, step)
      continue
    }
    if (step.phase !== 'work') continue
    const decision = pending.get(step.branch)
    pending.delete(step.branch)
    if (
      !decision ||
      step.actor !== decision.subject ||
      step.attempt !== decision.attempt + 1 ||
      !step.recovered
    )
      continue
    const { branch, subject, scratch, summary, upstream, recoveryInputs } = decision
    tried.push({ branch, subject, scratch, summary, upstream, recoveryInputs })
  }
  return tried
}

export function restartPlan(old, org, key = 'continue') {
  const selected = restartChoices(old, org).find((x) => x.key === key)
  if (!selected || selected.points.some((p) => !org.roles.some((r) => r.id === p.actor)))
    throw Error('原分工已变化，请重新核对复工岗位。')
  const steps = receipts(old)
    .slice(0, selected.count)
    .map((t) => ({
      actor: t.actor,
      checkpoint: t.checkpoint,
      reconcile: t.reconcile,
      observation: t.observation,
      remoteChecks: t.remoteChecks,
      write: t.write,
      published: t.published,
      isolated: t.isolated,
      reviewOf: t.reviewOf,
      workerId: t.workerId,
      workerNumber: t.workerNumber,
      instanceNumber: t.instanceNumber,
      accountable: t.accountable,
      correctable: t.correctable,
      originalAttempt: t.originalAttempt,
      sourceJob: t.sourceJob || old.id,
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
      receiptTail: t.receiptTail,
      assignments: t.assignments,
      rejectedPlan: t.rejectedPlan,
      takeover: t.takeover,
      professional: t.professional,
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
      recoveryInputs: t.recoveryInputs,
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
  const changes = [
    ...(old.restart?.changes || []),
    ...(old.dialogue || [])
      .filter(
        (x) =>
          x.mode === 'adjust' &&
          x.status === 'sent' &&
          x.issuer &&
          x.branch &&
          (x.contract || x.needsBranches?.length),
      )
      .map(({ issuer, branch, contract, needsBranches, at, sentAt }) => ({
        issuer,
        branch,
        contract,
        needsBranches,
        at: sentAt || at || old.ended,
      })),
  ]
  return {
    key,
    points: selected.points.map(({ phase, actor, branch, attempt }) => ({ phase, actor, branch, attempt })),
    steps,
    uncertain: unresolvedEffects(old),
    tried: key === 'continue' ? triedRemedies(old) : [],
    changes,
  }
}

// The normal hierarchy still validates assignments, permissions and dependencies.
// During traversal consume a saved result only for the exact same stage.
export function continueStages(j, stage, validate) {
  const remaining = [...j.restart.steps]
  return async (role, phase, prompt, meta = {}) => {
    validate?.()
    const uncertain = j.restart.uncertain?.find((x) =>
      x.branch ? x.branch === meta.branch : x.actor === role.id,
    )
    if (phase === 'work' && uncertain) {
      if (uncertain.actor !== role.id || (uncertain.task && uncertain.task !== meta.task))
        throw Error('中断操作与原分工不匹配，未重试。')
      return stage(
        role,
        phase,
        '这是对上次中断操作的只读核查。不得执行原指令、写入、重发请求或另行授权。核对旧进程、文件和操作回执。推送、发布等必须只读查目标远端的实际提交号、版本或外部回执，不能以本地记录代替。推送用 git ls-remote，发布用 gh release view <版本> --json tagName,isDraft，observation 中保留查到的完整提交号和版本。只有确认全部交付已生效，才填 done 并在 observation 写可复验的目标、版本及查询结果。缺少证据或仅部分完成填 blocked，说明缺什么。以下仅是待核对的原工作。' +
          JSON.stringify({ 任务: j.goal, 分支: meta.branch, 工作: meta.task || uncertain.task }),
        { ...meta, reconcile: true, remoteChecks: uncertain.effects || [], write: false },
      )
    }
    const index = remaining.findIndex(
      (t) =>
        t.phase === phase &&
        !meta.takeover &&
        !t.takeover &&
        !!t.professional === !!meta.professional &&
        !t.rejectedPlan &&
        !!t.recovery === !!meta.recovery &&
        t.actor === role.id &&
        t.branch === meta.branch &&
        t.subject === meta.subject &&
        t.attempt === meta.attempt,
    )
    if (index < 0) return stage(role, phase, prompt, meta)
    const [t] = remaining.splice(index, 1)
    if (t.task !== meta.task && !(t.reviewOf && phase === 'review' && t.task === '独立复核 · ' + meta.task))
      throw Error('原分工已变化，未重复执行。')
    if (phase === 'dispatch') {
      const assignments = structuredClone(t.assignments)
      const parent = meta.branch || '1'
      // Merge previously validated edges into this traversal, before dispatch,
      // rather than starting from the stale plan and waiting for a failure.
      for (const [i, part] of (assignments || []).entries()) {
        const inputs = (j.restart.changes || [])
          .filter((x) => x.branch === parent + '.' + (i + 1))
          .flatMap((x) => x.needsBranches || [])
        if (!inputs.length) continue
        const indexes = inputs.map((b) => assignments.findIndex((_, k) => b === parent + '.' + (k + 1)) + 1)
        if (indexes.includes(0)) throw Error('调整后的前置分支已变化，请重新分工。')
        part.needs = [...new Set([...(part.needs || []), ...indexes])]
      }
      return { assignments }
    }
    if (phase === 'delegate') return { role: t.delegateTo }
    if (phase === 'reviewPlan') return t.selection
    return t
  }
}
