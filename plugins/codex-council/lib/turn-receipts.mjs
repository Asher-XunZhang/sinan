import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import { executors } from './relations.mjs'
import { projectAllowed } from './dependencies.mjs'
import { intakeJob, sessionScope } from './collaboration.mjs'
import { executionSteps } from './resumption.mjs'
import { currentContractIssue } from './project-harness.mjs'
import { freshProject, reviewIssue } from './branch-workspace.mjs'
import { fingerprint } from './action-receipts.mjs'

// Defaults apply at dispatch. Project overrides, membership, write access and
// review relationships are still checked against the current project.
export function activeProjectAllowed(state, job, ...actors) {
  const settings = { ...state.settings, network: job.networkAccess, ask: job.ask }
  if (!projectAllowed({ ...state, settings }, job)) return false
  if (!actors.length) return true
  const org = state.orgs.find((o) => o.id === job.org)
  const project = state.projects.find((p) => p.id === job.project && p.org === job.org)
  const eligible = new Set(executors(org, project).map((r) => r.id))
  return actors.every((actor) => eligible.has(actor))
}

// An automatic job can have several producers. Only the last delivery per
// branch participates in sign-off, not superseded attempts or advisory work.
function deliveriesAllowed(state, job) {
  // A rejected work result has no delivery step, only a failure record.
  if (job.failures?.some((x) => x.code === 'EXECUTOR_REVOKED')) return false
  const latest = new Map()
  for (const step of executionSteps(job))
    if (step.phase === 'work' && !step.advisory) latest.set(step.branch, step)
  const actors = [...latest.values()].filter((step) => step.status === 'done').map((step) => step.actor)
  return !actors.length || activeProjectAllowed(state, job, ...actors)
}

// The scheduler owns retry policy. At the per-call boundary, bind the same
// immutable stage snapshot to both invocations, and reject a superseded turn
// before its result can become a step, a sign-off or a learning sample.
function decision(job, stage) {
  const steps = executionSteps(job)
  const work = steps.findLast((x) => x.phase === 'work' && !x.advisory && x.branch === stage.branch)
  if (!work || work.status !== 'done' || work.actor === stage.actor || work.attempt !== stage.attempt)
    return
  const criteria = steps.filter(
    (x) => x.phase === 'criteria' && x.branch === stage.branch && x.subject === work.actor,
  )
  return {
    org: job.org,
    job: job.id,
    branch: stage.branch,
    attempt: stage.attempt,
    subject: work.actor,
    reviewer: stage.actor,
    instanceId: stage.instanceId,
    workerId: stage.workerId,
    delivery: fingerprint(work),
    criteria: fingerprint([criteria, job.harness, job.goal, job.review, job.acceptBy]),
  }
}

function unsafe(operations) {
  return (
    operations &&
    (operations.total > operations.rows.length ||
      operations.rows.some(
        (row) => ['command', 'files', 'tool'].includes(row.kind) && row.status !== 'done',
      ))
  )
}

// The runner reuses the execution callback for one idle continuation only.
// Keep the interrupted call linked until its durable recovery row is created.
const interrupted = new WeakMap()
export function turnReceipt(store, original, role, phase, instanceId, run) {
  const task = (s) => s.jobs.find((x) => x.id === original.id && x.org === original.org)
  const current = task(store.read())
  const same = (x) => x.phase === phase && x.actor === role.id && x.instanceId === instanceId
  const stage = current.live?.find(same)
  const live = (job) => job?.live?.find((x) => same(x) && x.key === stage?.key)
  const working = phase === 'work' && original.kind === 'work'
  const review = phase === 'review' && original.kind === 'work'
  const signOff = original.kind === 'work' && ['accept', 'report'].includes(phase)
  const identity = review && stage && decision(original, stage)
  // runStage retains its initial job object. Only a recovery appended after
  // that snapshot can describe this invocation, never an earlier rework.
  const index = current.recoveries?.findLastIndex(
    (r, i) => i >= (original.recoveries?.length ?? 0) && same(r) && r.branch === stage?.branch,
  )
  const retry = review && current.recoveries?.[index]
  const callId = randomUUID()

  // A running job retains the assigned reviewer across roster edits. Only
  // native continuation needs the full original session scope.
  function verify(job, row, continuing = false) {
    const s = store.read()
    const org = s.orgs.find((o) => o.id === original.org)
    const project = s.projects.find((p) => p.id === job?.project && p.org === original.org)
    if (
      !row ||
      !identity ||
      job.status !== 'running' ||
      job.outcome ||
      !org ||
      !project ||
      !activeProjectAllowed(s, job, identity.subject) ||
      (continuing && !projectAllowed(s, job)) ||
      !org.roles.some((x) => x.id === role.id) ||
      (continuing &&
        original.sessionScope &&
        sessionScope(org, project, intakeJob(s, org, project, '')) !== original.sessionScope)
    )
      throw Error('项目或权限已变化，复核结果待核实。')
    if (!isDeepStrictEqual(decision(job, row), identity))
      throw Error('交付版本或验收条件已变化，复核结果待核实。')
  }
  function verifyWorker(job) {
    if (!job || !activeProjectAllowed(store.read(), job, role.id))
      throw Object.assign(Error('项目或执行人授权已变化，工作结果待核实。'), { code: 'EXECUTOR_REVOKED' })
  }
  if (working) {
    verifyWorker(current)
    // A claimed consumer may still have waited for dispatch or a worker slot.
    if (current.dependency && currentContractIssue(current))
      throw Error('项目验收约定已变化，不能使用原上游交付。')
  }
  if (review) verify(current, stage, !!retry)
  if (retry) {
    if (retry.retryCallId) throw Error('本次复核已续接。')
    const prior = interrupted.get(run)
    interrupted.delete(run)
    if (
      !prior ||
      prior.key !== stage.key ||
      prior.turnId !== retry.turnId ||
      !isDeepStrictEqual(prior.identity, identity)
    )
      throw Error('原复核轮次已变化。')
    store.update((s) =>
      Object.assign(task(s).recoveries[index], identity, {
        callId: prior.callId,
        threadId: prior.threadId,
        retryCallId: callId,
        retryStarted: Date.now(),
      }),
    )
  }
  function validateTurn(job, row, receipt) {
    if (
      !row?.turnId ||
      !row.threadId ||
      row.turnId !== receipt.turnId ||
      row.threadId !== receipt.threadId ||
      !job.sessions?.some(
        (x) =>
          x.actor === role.id &&
          x.instanceId === instanceId &&
          x.threadId === row.threadId &&
          x.turnIds?.at(-1) === row.turnId,
      )
    )
      throw Error('复核轮次不匹配，结果待核实。')
  }
  return {
    callId,
    stage,
    live: () => {
      const job = task(store.read())
      return job?.status === 'running' ? live(job) : undefined
    },
    failed(error) {
      if (error.code !== 'TURN_IDLE' || !error.confirmed || error.waiting) return
      if (error.confirmed !== true) throw Error('原轮次未确认中断，未自动续接。')
      const job = task(store.read()),
        row = live(job)
      if (unsafe(row?.operations) || error.unconfirmedInterrupt || error.unknownSideEffects)
        throw Error('原轮次存在未核实的操作结果，未自动续接。')
      if (working) verifyWorker(job)
      if (!review || retry) return
      verify(job, row, true)
      validateTurn(job, row, error)
      if (currentContractIssue(job)) throw Error('项目验收约定已变化，未自动续接。')
      const work = executionSteps(job).findLast(
        (x) => x.phase === 'work' && !x.advisory && x.branch === stage.branch,
      )
      if (work.published?.length) {
        const project = freshProject(job, store.home, true)
        const issue = reviewIssue(project, [
          { phase: 'review', status: 'done', reviewedFiles: work.published },
        ])
        if (issue) throw Error(issue)
      }
      interrupted.set(run, { callId, key: stage.key, identity, threadId: row.threadId, turnId: row.turnId })
    },
    received(result) {
      if (working) verifyWorker(task(store.read()))
      if (signOff && result?.status === 'done') {
        const state = store.read()
        const current = task(state)
        const issue =
          !current || !deliveriesAllowed(state, current)
            ? '项目或执行人授权已变化，不能签收原交付。'
            : currentContractIssue(current)
        if (issue) {
          // Keep usage attributable to the call, discard its stale decision.
          const { threadId, turnId, round, tokens, usage, contextReuse } = result
          return {
            threadId,
            turnId,
            round,
            tokens,
            usage,
            contextReuse,
            status: 'blocked',
            blockedBy: 'dependency',
            summary: issue,
          }
        }
      }
      if (!review) return
      const job = task(store.read()),
        row = live(job)
      verify(job, row, !!retry)
      // A new contract can appear even when the original job had no harness.
      if (currentContractIssue(job)) throw Error('项目验收约定已变化，复核结果待核实。')
      if (retry || row.turnId || result?.turnId) validateTurn(job, row, result)
      if (!retry) return
      if (result.turnId === retry.turnId || result.threadId !== job.recoveries[index].threadId)
        throw Error('原复核轮次已中断，旧结果未生效。')
      store.update((s) => {
        const saved = task(s).recoveries[index]
        if (saved.retryCallId !== callId || saved.retryTurnId) throw Error('复核回执已失效。')
        saved.retryTurnId = result.turnId
      })
    },
  }
}
