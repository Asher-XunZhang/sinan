import { repairLabel } from './common'
import React, { useId, useState } from 'react'
import { ChevronDown, CircleAlert, CircleCheck, Clock3, ListChecks } from 'lucide-react'
import { dimensions, readCriteria, verifyCoverage } from '../plugins/codex-council/lib/acceptance.mjs'
import { executionSteps } from '../plugins/codex-council/lib/resumption.mjs'
import { related } from '../plugins/codex-council/lib/relations.mjs'
import { reviewCandidates } from '../plugins/codex-council/lib/review-routing.mjs'
import { displayTitle } from '../plugins/codex-council/lib/titles.mjs'
import { fmt, phases, statuses } from './common'
import './task-facts.css'

const unknown = '待核实'
export function stageLabel(x) {
  if (x.phase === 'waiting')
    return x.waitingFor === 'review' ? '等待复核' : '等待' + (phases[x.waitingFor] || '调度')
  if (x.phase === 'review') return '复核中'
  if (x.phase === 'work') return x.attempt > 1 ? '返工中' : '执行中'
  return phases[x.phase] || '进行中'
}
export const progressRole = (x) =>
  [x.role, x.instanceNumber || x.number ? '#' + (x.instanceNumber || x.number) : '']
    .filter(Boolean)
    .join(' ')
const waitTargets = {
  __proto__: null,
  instance: '同岗名额',
  actor: '岗位空闲',
  directory: '项目目录释放',
  capacity: '执行名额',
}
export function waitReason(code, prefix = '等') {
  const target = waitTargets[code]
  return target && prefix + target
}
function liveLabel(x) {
  if (x.phase !== 'waiting') return stageLabel(x)
  const cause = waitReason(x.waitReason)
  if (cause && x.waitingFor === 'work') return cause
  return stageLabel(x) + '（' + (cause || '原因待核实') + '）'
}
function liveTask(turn) {
  if (typeof turn.task !== 'string') return ''
  if (!['work', 'review'].includes(turn.phase) && turn.waitReason !== 'instance') return ''
  const task = turn.task.trim().replace(/\s+/gu, ' ')
  const chars = Array.from(task)
  return chars.length > 36 ? chars.slice(0, 36).join('') + '…' : task
}

// The pool can queue an instance before the runner creates its first live turn.
// Keep these display records separate from the turns used to verify delivery.
export function instanceQueue(job, now = Date.now()) {
  const seen = new Set(job.live?.map((x) => x.instanceId))
  const queue = []
  for (const x of job.instances || []) {
    if (x.ended != null || x.status !== 'queued' || (x.id && seen.has(x.id))) continue
    if (x.id) seen.add(x.id)
    const since = x.capacityWaitSince
    const capacity =
      job.status === 'running' &&
      job.ended == null &&
      Number.isFinite(since) &&
      since > 0 &&
      since >= (x.created ?? 0) &&
      since <= now &&
      !x.capacityWaits?.some((w) => Number.isFinite(w.end) && w.end > since && w.at <= w.end)
    queue.push({
      source: x,
      instanceId: x.id,
      instanceNumber: x.number,
      role: x.role,
      branch: x.branch,
      task: x.task,
      phase: 'waiting',
      waitingFor: x.reviewOf || x.kind === 'review' ? 'review' : 'work',
      since: capacity ? since : x.created,
      waitReason: capacity ? 'instance' : undefined,
    })
  }
  return queue
}

export function currentInstanceWaits(job, now) {
  return job.status === 'running' ? instanceQueue(job, now).filter((x) => x.waitReason) : []
}
export function liveSummary(job, waits = currentInstanceWaits(job)) {
  if (job.kind !== 'work' || job.status !== 'running') return []
  const turns = [...(job.live || []), ...waits].map((turn) => ({ turn, task: liveTask(turn) }))
  return turns.some(({ turn, task }) => turn.phase === 'waiting' || task) ? turns : []
}
export function LiveProgress({ turns, summary = false }) {
  if (!turns.length) return null
  return (
    <span className="progress-live" role={summary ? undefined : 'status'}>
      {turns.map(({ turn, task }, i) => (
        <span key={turn.key ?? turn.instanceId ?? i}>
          <span>
            {turn.branch && turn.branch + ' '}
            {progressRole(turn) || '岗位待核实'}
          </span>
          {' · '}
          <strong>{liveLabel(turn)}</strong>
          {task && (
            <>
              {' '}
              · <span title={turn.task}>{task}</span>
            </>
          )}
        </span>
      ))}
    </span>
  )
}
const who = (x) =>
  (x?.role || unknown) +
  (x?.instanceNumber ? ' #' + x.instanceNumber : x?.instanceId ? ' · ' + x.instanceId : '')
const label = (x) => (x.returnForCorrection ? '已退回' : statuses[x.status] || unknown)
const issueReason = (x) => x.error || x.reason || x.summary || '原因待核实'
const coverage = { pass: '通过', fail: '未通过', unknown: '未验证', na: '不适用' }
const has = (s) => typeof s === 'string' && !!s.trim()

// finish drops the snapshot. Routine reviews can have neither criteria
// nor a rollup, and the dispatcher need not be the worker's supervisor.
function reviewRoles(job, org) {
  if (job.snapshot) return job.snapshot
  if (job.reviewParents) return Object.entries(job.reviewParents).map(([id, parent]) => ({ id, parent }))
  if (
    ((job.status === 'failed' && job.review === 'parent') ||
      (job.review === 'adaptive' && ['failed', 'done', 'blocked'].includes(job.status))) &&
    has(job.org) &&
    org?.id === job.org &&
    Number.isSafeInteger(job.revision) &&
    job.revision > 0 &&
    org.rev === job.revision &&
    Array.isArray(org.roles)
  )
    return org.roles
}

// Mirror the review portion of requiredChecks. The server harness also
// reads the filesystem, so use only its browser-safe routing dependencies.
function reviewers(job, work, criteria, roles) {
  const worker = roles?.find((x) => x.id === work.actor)
  const failed = !job.snapshot && job.status === 'failed'
  const archived = failed || (!job.snapshot && ['done', 'blocked'].includes(job.status))
  const records = archived && job.cooperation?.delivered?.filter((d) => d.branch === work.branch)
  const record = records?.length === 1 && records[0].worker === work.actor ? records[0] : null
  const archivedParent =
    (record || failed) &&
    job.review === 'parent' &&
    ((work.via === '直属' && work.assignedBy) ||
      (failed && work.independent && criteria?.actor) ||
      (record?.joint &&
        job.steps.find(
          (x) =>
            x.phase === 'review' &&
            x.acceptedTogether &&
            record.review?.includes(x.actor) &&
            matchesReview(work, x),
        )?.actor) ||
      (job.status === 'done' && job.cooperation.reporter && record.review?.[0]))
  const plan = work.reviewPlan ?? record?.reviewPlan
  const adaptive = job.review === 'adaptive'
  const parent = roles ? worker?.parent : archivedParent
  const primary = adaptive
    ? plan?.reviewer
    : job.review === 'parent'
      ? parent
      : job.review === 'none'
        ? null
        : job.review
  // Recover only the roster. The manager and scoped links were frozen
  // at claim and can differ from the organization's current links.
  const eligible =
    !adaptive ||
    (has(primary) &&
      (!record?.reviewPlan || record.reviewPlan.reviewer === primary) &&
      (roles
        ? worker &&
          reviewCandidates({ snapshot: roles, manager: job.manager, links: job.links }, worker).some(
            (x) => x.id === primary,
          )
        : record?.independent &&
          primary !== job.manager &&
          !related(job.links || [], work.actor, 'audit').includes(primary)))
  const required = new Set(
    [
      eligible && primary,
      adaptive && job.acceptBy,
      ...related(job.links || [], work.actor, 'review'),
    ].filter(Boolean),
  )
  const valid =
    eligible &&
    (job.review !== 'parent' || (has(primary) && (!archivedParent || archivedParent === primary))) &&
    (!adaptive || has(plan?.reason)) &&
    (!archived ||
      (!job.cooperation && (failed || job.review !== 'parent')) ||
      (record?.independent && [...required].every((id) => record.review?.includes(id))))
  return { required, valid, record }
}

// A review instance owns its own session. reviewOf/workerId identify the delivery.
function matchesReview(work, review) {
  if (
    work.advisory ||
    review.advisory ||
    !work.actor ||
    !review.actor ||
    work.actor === review.actor ||
    work.actor !== review.subject ||
    !work.branch ||
    review.branch !== work.branch ||
    !work.attempt ||
    work.attempt !== review.attempt ||
    work.status !== 'done' ||
    (work.at && review.at && review.at < work.at)
  )
    return false
  const worker = work.instanceId ?? work.workerId
  if ((review.reviewOf ?? review.workerId) !== worker || (review.workerId && review.workerId !== worker))
    return false
  if (work.subject && work.subject !== work.actor) return false
  if (work.instanceId && work.workerId && work.workerId !== work.instanceId) return false
  if (work.instanceNumber != null && work.workerNumber != null && work.instanceNumber !== work.workerNumber)
    return false
  const number = work.instanceNumber ?? work.workerNumber
  if (review.workerNumber != null && number != null && review.workerNumber !== number) return false
  return sameFiles(work.published, review.reviewedFiles)
}

function sameFiles(files = [], checked = []) {
  if (!Array.isArray(files) || !Array.isArray(checked)) return false
  if (!files.length && !checked.length) return true
  const byPath = new Map(checked.map((x) => [x.path, x]))
  return (
    files.length === checked.length &&
    byPath.size === files.length &&
    new Set(files.map((x) => x.path)).size === files.length &&
    files.every((x) => {
      const file = byPath.get(x.path)
      return x.path && x.digest && file?.digest === x.digest && file.mode === x.mode
    })
  )
}

const workerId = (work) => work.workerId ?? work.instanceId

// A supervisor may reopen a delivery with a new instance. The decision
// belongs to the previous attempt, not to every later turn of this role.
function repairDecision(job, prior, instance, next) {
  const start = instance?.created ?? instance?.started
  if (
    !prior.branch ||
    !Number.isInteger(prior.attempt) ||
    !prior.assignedBy ||
    !workerId(prior) ||
    (prior.instanceId && prior.instanceId !== workerId(prior)) ||
    !instance?.id ||
    instance.id === workerId(prior) ||
    instance.actor !== prior.actor ||
    instance.assignedBy !== prior.assignedBy ||
    instance.branch !== prior.branch ||
    instance.reviewOf ||
    instance.kind === 'review' ||
    start > instance.ended ||
    start > next?.at ||
    (instance.attempt && instance.attempt !== prior.attempt + 1)
  )
    return
  const decisions = job.steps.slice(job.steps.indexOf(prior) + 1, next && job.steps.indexOf(next))
  return decisions.findLast((x) => {
    if (x.advisory || x.actor !== prior.assignedBy || !(prior.at <= x.at && x.at <= start)) return false
    if (x.phase === 'mentor')
      return (
        x.branch === prior.branch &&
        x.subject === prior.actor &&
        x.attempt === prior.attempt &&
        x.status === 'done' &&
        x.retry === true &&
        has(x.summary)
      )
    if (
      x.phase !== 'accept' ||
      x.status !== 'blocked' ||
      x.correctBranch !== prior.branch ||
      x.branch !== prior.branch.slice(0, prior.branch.lastIndexOf('.')) ||
      !has(x.counterexample) ||
      ['environment', 'dependency'].includes(x.blockedBy) ||
      (x.correctable && !x.correctable.includes(prior.branch))
    )
      return false
    const targets = x.deliveries?.filter((d) => d.branch === prior.branch)
    return (
      targets?.length === 1 &&
      targets[0].status === 'done' &&
      targets[0].instance === (prior.instanceNumber ?? prior.workerNumber)
    )
  })
}

function criteriaFor(job, work, steps, instances) {
  const earlier = steps.slice(0, steps.indexOf(work))
  const plan = earlier.findLast((p) => p.phase === 'criteria' && p.subject === work.actor)
  if (plan?.status !== 'done' || (plan.at && work.at && plan.at > work.at)) return null
  // Only the plan is inherited. Verify each change of worker instance
  // back to its origin, including multiple corrections in one branch.
  let current = work
  for (let i = earlier.length - 1; i >= 0 && earlier[i] !== plan; i--) {
    const previous = earlier[i]
    if (previous.phase !== 'work' || previous.actor !== work.actor || previous.attempt >= current.attempt)
      continue
    if (workerId(previous) !== workerId(current)) {
      if (!plan.workerId || previous.attempt + 1 !== current.attempt) return null
      const instance = instances.find((i) => i.id === workerId(current))
      const decision = repairDecision(job, previous, instance, current)
      if (
        !decision ||
        !current.recovered ||
        (current.instanceNumber != null && current.instanceNumber !== instance.number) ||
        current.assignedBy !== previous.assignedBy ||
        (decision.phase === 'accept' && current.acceptIssue !== decision.counterexample.trim())
      )
        return null
    }
    current = previous
  }
  return !plan.workerId || plan.workerId === workerId(current) ? plan : null
}

// Steps can agree with each other yet point to a sibling's instance.
// Older jobs and non-isolated reviews may have no instance record.
function matchesInstance(step, instance, number) {
  return (
    instance.actor === step.actor &&
    instance.branch === step.branch &&
    (number == null || instance.number == null || number === instance.number) &&
    (!step.assignedBy || !instance.assignedBy || step.assignedBy === instance.assignedBy)
  )
}

function proofFor(job, { branch, active, steps, stops, instances }, latest, roles, byId) {
  // A stop point can be the only remaining record of a new attempt.
  // A late step for an older attempt must not change the selected version.
  const points = [...active, ...stops]
  const observed = Math.max(0, ...[...steps, ...points].map((x) => x.attempt || 0))
  const work = steps.findLast((x) => x.phase === 'work' && (x.attempt || 0) === observed)
  const scoped = instances.filter(
    (i) =>
      i.attempt &&
      i.actor &&
      branch &&
      (points.some((x) => x.actor === i.actor && (!x.instanceId || x.instanceId === i.id)) ||
        (i.reviewOf
          ? i.reviewOf === (work?.workerId ?? work?.instanceId)
          : !work || i.actor === work.actor)),
  )
  // The new instance may fail before a work step is written. In that
  // case the previous delivery and its reviews are history already.
  const replacement = work && repairDecision(job, work, latest)
  const attempt = Math.max(replacement ? observed + 1 : observed, ...scoped.map((i) => i.attempt))
  const current =
    work &&
    (work.attempt || 0) === attempt &&
    !active.some(
      (x) =>
        x.phase === 'work' ||
        x.waitingFor === 'work' ||
        (x.workerId && x.workerId !== (work.workerId ?? work.instanceId)) ||
        ((x.waitingFor || x.phase) === 'review' && (x.attempt !== work.attempt || x.actor === work.actor)),
    )
  const producer = current && byId.get(workerId(work))
  const delivery =
    current &&
    work.actor &&
    has(work.evidence?.source) &&
    (!work.subject || work.subject === work.actor) &&
    (producer
      ? !producer.reviewOf &&
        producer.kind !== 'review' &&
        matchesInstance(work, producer, work.instanceNumber ?? work.workerNumber)
      : !latest) &&
    (!roles || roles.some((r) => r.id === work.actor))
      ? work
      : null
  const criteria = delivery && criteriaFor(job, work, steps, instances)
  const reviews = new Map()
  const { required, valid, record } = delivery
    ? reviewers(job, delivery, criteria, roles)
    : { required: new Set() }
  if (delivery)
    for (const r of steps.slice(steps.lastIndexOf(work) + 1)) {
      if (r.phase !== 'review' || !required.has(r.actor) || !matchesReview(work, r)) continue
      if (roles && !roles.some((role) => role.id === r.actor)) continue
      // A correction can reuse the worker but has its own review instance.
      const reviewer = byId.get(r.instanceId)
      const worker = workerId(work)
      if (reviewer) {
        if (
          !matchesInstance(r, reviewer, r.instanceNumber) ||
          reviewer.reviewOf !== worker ||
          reviewer.attempt !== r.attempt
        )
          continue
      } else if (
        worker &&
        instances.some((i) => i.reviewOf === worker && (r.reviewOf || i.actor === r.actor))
      )
        continue
      if (
        job.recoveries?.some(
          (t) =>
            (t.turnId && t.turnId === r.turnId) ||
            (t.retryCallId &&
              t.branch === branch &&
              t.attempt === attempt &&
              t.reviewer === r.actor &&
              (!t.retryTurnId ||
                t.retryTurnId !== r.turnId ||
                t.subject !== work.actor ||
                t.instanceId !== r.instanceId)),
        )
      )
        continue
      reviews.set(r.actor, r)
    }
  const checks = [...reviews.values()]
  const missing = [...required].filter((id) => !reviews.has(id))
  const plan = criteria && criteria.actor === [...required][0] ? criteria.criteria : undefined
  const rejected = checks.some(
    (r) =>
      r.returnForCorrection ||
      r.status === 'blocked' ||
      Object.values(r.coverage || {}).some((v) => v.status === 'fail'),
  )
  const complete =
    valid &&
    checks.length &&
    !missing.length &&
    checks.every((r) => {
      if (work.independent || r.independent) {
        try {
          if (verifyCoverage(readCriteria(plan), r.coverage).failures.length) return false
        } catch {
          return false
        }
      }
      return (
        r.status === 'done' &&
        has(r.summary) &&
        has(r.checks?.method) &&
        has(r.checks?.verified) &&
        !r.checks.gaps &&
        Object.entries(plan || {}).every(
          ([key, v]) => !v.required || r.coverage?.[key]?.status === 'pass',
        ) &&
        Object.values(r.coverage || {}).every((v) => ['pass', 'na'].includes(v.status) && has(v.evidence))
      )
    })
  const reviewed = !!complete && !rejected && !active.some((x) => (x.waitingFor || x.phase) === 'review')
  const review = rejected ? '复核未放行' : !reviewed ? '复核待核实' : '有复核依据'
  return {
    branch,
    replacement,
    rejected,
    work: current ? work : null,
    attempt,
    delivery,
    checks,
    missing: missing.map((id) => roles?.find((x) => x.id === id)?.title || id),
    reviewed,
    joint: reviewed && (!record || record.joint) && checks.some((x) => has(x.acceptedTogether)),
    pendingReview: !reviewed && (required.size > 0 || ['adaptive', 'parent'].includes(job.review)),
    steps,
    summary: delivery ? '有交付依据 · ' + review + (work.evidence.gaps ? ' · 有缺口' : '') : unknown,
  }
}

// A thrown turn can end the delivery instance without writing a work step.
// Job-level errors have no branch and can refer to another instance of the
// same role. Only the latest delivery in this branch can supply its reason.
function blockedInstance(proof, instance) {
  const { work, branch, attempt, steps } = proof
  const criteria = steps.findLast((x) => x.phase === 'criteria')
  if (
    !branch ||
    !instance?.ended ||
    !instance.actor ||
    !instance.id ||
    instance.status !== 'blocked' ||
    !has(instance.reason) ||
    (instance.attempt && instance.attempt !== attempt) ||
    (!proof.replacement && !work && criteria?.workerId && criteria.workerId !== instance.id) ||
    (criteria?.subject && criteria.subject !== instance.actor) ||
    (criteria?.at && criteria.at > instance.ended) ||
    (work &&
      (work.actor !== instance.actor ||
        (work.workerId ?? work.instanceId) !== instance.id ||
        work.at > instance.ended))
  )
    return null
  return { ...instance, instanceNumber: instance.number, instanceId: instance.id }
}

function taskFacts(job, org, capacity) {
  const roles = reviewRoles(job, org)
  const running = job.status === 'running'
  const groups = new Map()
  function group(x) {
    const key = x.branch || ''
    if (!groups.has(key))
      groups.set(key, {
        branch: key,
        active: [],
        capacity: [],
        steps: [],
        waits: [],
        stops: [],
        instances: [],
      })
    return groups.get(key)
  }
  if (running) for (const x of job.live || []) group(x).active.push(x)
  for (const x of capacity) group(x).capacity.push(x)
  for (const w of job.dependencyWaits || [])
    if (!w.end && (running || job.status === 'blocked')) group(w).waits.push(w)
  for (const x of job.steps || [])
    if (!x.advisory && ['work', 'criteria', 'review'].includes(x.phase)) group(x).steps.push(x)
  if (['stopping', 'canceled', 'interrupted'].includes(job.status))
    for (const x of job.stoppedAt || job.live || []) group(x).stops.push(x)
  const byId = new Map()
  for (const x of job.instances || []) {
    group(x).instances.push(x)
    if (x.id) byId.set(x.id, x)
  }
  const rows = []
  for (const row of groups.values()) {
    const { branch, active, steps, waits, stops, instances } = row
    const latest = instances
      .filter((i) => !i.reviewOf && i.kind !== 'review')
      .toSorted((a, b) => (a.created ?? a.started ?? 0) - (b.created ?? b.started ?? 0))
      .at(-1)
    const proof = proofFor(job, row, latest, roles, byId)
    const open = waits.filter(
      (w) =>
        (!w.attempt || !proof.attempt || w.attempt === proof.attempt) &&
        (!w.instanceId || active.some((x) => x.instanceId === w.instanceId || x.workerId === w.instanceId)),
    )
    const failed = steps.findLast((x) => (x.attempt || 0) === proof.attempt && x.status === 'failed')
    const blocked = !active.length && !failed && blockedInstance(proof, latest)
    const confirmed = (x) =>
      steps.some(
        (t) =>
          t.actor === x.actor &&
          t.attempt === x.attempt &&
          t.phase === (x.waitingFor || x.phase) &&
          t.status === 'canceled' &&
          (!x.instanceId || x.instanceId === t.instanceId),
      ) ||
      instances.some(
        (i) =>
          i.ended &&
          i.status === 'canceled' &&
          i.actor === x.actor &&
          (!i.attempt || i.attempt === x.attempt) &&
          (x.instanceId
            ? x.instanceId === i.id
            : instances.filter((y) => y.actor === x.actor).length === 1),
      )
    const stopped = stops.length
      ? stops.every((x) => (!x.attempt || x.attempt === proof.attempt) && confirmed(x))
      : !active.length &&
        (proof.work?.status === 'canceled' ||
          instances.some(
            (x) =>
              x.ended &&
              x.status === 'canceled' &&
              (!x.attempt || !proof.attempt || x.attempt === proof.attempt) &&
              (!proof.work?.at || x.ended >= proof.work.at),
          ))
    const ending = stops.length || stopped || (job.status === 'canceled' && instances.some((x) => !x.ended))
    let stage = '结果待核实'
    if (ending) {
      if (stopped) stage = '已停止'
      else if (job.status === 'stopping') stage = '停止中'
    } else if (active.length) stage = active.map(stageLabel).join('、')
    else if (row.capacity.length) stage = row.capacity.map(liveLabel).join('、')
    else if (failed) stage = '执行失败'
    else if (blocked) stage = '执行受阻'
    else if (open.length && running) stage = '等待上游'
    else if (proof.rejected) stage = '复核未放行'
    else if (proof.work?.status === 'done' && proof.pendingReview) stage = '复核待核实'
    else if (proof.work) stage = label(proof.work)
    else if (running && instances.some((x) => !x.ended && x.status === 'queued')) stage = '等待调度'
    const dependency =
      open.flatMap((w) => w.upstream || []).join('、') ||
      (job.status === 'queued' && job.dependency?.id) ||
      unknown
    const issue =
      failed ||
      blocked ||
      (proof.work?.status === 'blocked' && proof.work) ||
      proof.checks.find((x) => x.status === 'blocked' || x.returnForCorrection)
    rows.push({
      ...proof,
      stage,
      active,
      waiting: [...active.filter((x) => x.phase === 'waiting'), ...row.capacity],
      open,
      dependency,
      issue,
      ending,
      owner: (active.length ? active : row.capacity).map(who).join('、') || unknown,
    })
  }
  return rows
}

function Source({ text }) {
  return text.split(/(https?:\/\/[^\s<>]+)/g).map((s, i) =>
    i % 2 ? (
      <a href={s} target="_blank" rel="noopener noreferrer" key={i}>
        {s}
      </a>
    ) : (
      s
    ),
  )
}

// A parent can sign several explicitly listed deliveries. An unscoped
// project report remains visible but cannot prove a branch was signed.
function currentReceipt(job, row, receipt, signers) {
  const { work, branch, attempt } = row
  if (
    !work ||
    !branch ||
    !receipt.actor ||
    !receipt.status ||
    (receipt.professional && !signers.has(receipt.actor)) ||
    (job.snapshot && !job.snapshot.some((r) => r.id === receipt.actor)) ||
    job.steps.indexOf(receipt) <= job.steps.indexOf(work) ||
    (receipt.at && work.at && receipt.at < work.at) ||
    row.active.some((x) => ['work', 'review'].includes(x.waitingFor || x.phase))
  )
    return false
  const listed = receipt.deliveries?.filter((d) => d.branch === branch) || []
  const direct = receipt.branch === branch
  if (listed.length > 1 || (!listed.length && (!direct || receipt.deliveries?.some((d) => d.branch))))
    return false
  const worker = work.workerId ?? work.instanceId
  const role = work.role || job.snapshot?.find((x) => x.id === work.actor)?.title
  const number = work.instanceNumber ?? work.workerNumber
  const target = listed[0]
  if (
    target &&
    ((target.role != null && target.role !== role) ||
      (target.actor != null && target.actor !== work.actor) ||
      (target.instance != null && target.instance !== number) ||
      (target.instanceNumber != null && target.instanceNumber !== number) ||
      (receipt.professional &&
        (!has(target.role) || target.instance !== number || target.status !== 'done')))
  )
    return false
  return [receipt, ...listed].every(
    (x) =>
      (x.attempt == null || x.attempt === attempt) &&
      (!x.subject || x.subject === work.actor) &&
      (!x.workerId || x.workerId === worker) &&
      (!x.reviewOf || x.reviewOf === worker) &&
      (x === receipt || !x.instanceId || x.instanceId === worker) &&
      (x === receipt || !x.status || x.status === 'done') &&
      (!x.reviewedFiles || sameFiles(work.published, x.reviewedFiles)) &&
      (!x.published || sameFiles(work.published, x.published)),
  )
}

function ReviewRecord({ entry: r }) {
  return (
    <section>
      <b>
        复核 · {who(r)} · {label(r)}
      </b>
      <div>{r.summary}</div>
      {Object.entries(r.coverage || {}).map(([key, v]) => (
        <div key={key}>
          {dimensions[key] || key} · {has(v.evidence) ? coverage[v.status] || unknown : unknown} ·{' '}
          {v.evidence || unknown}
        </div>
      ))}
      <div>
        {{ full: '全面复核', targeted: '针对性复核', other: '独立复核' }[r.checks?.mode] || '核验方式'} ·{' '}
        {r.checks?.method || unknown}
      </div>
      <div>已核对 · {r.checks?.verified || unknown}</div>
      {r.reviewedFiles?.map((file, i) => (
        <div key={i}>
          复核版本 · {file.path} · {file.digest || unknown}
        </div>
      ))}
      {r.checks?.gaps && <div>未覆盖 · {r.checks.gaps}</div>}
      {r.acceptedTogether && <div>同轮签收 · {r.acceptedTogether}</div>}
    </section>
  )
}

function Evidence({ row, receipts, signers }) {
  const { work, delivery, checks, steps, branch, attempt } = row
  const past = Map.groupBy(
    steps.filter((x) => x !== work && !checks.includes(x)),
    (x) => x.attempt,
  )
  const accepted = receipts.filter((x) => x.phase === 'accept' && !!x.professional === !!signers.size)
  const complete = [...signers].every((id) => accepted.some((x) => x.actor === id))
  const signed =
    work?.status === 'done' &&
    !row.rejected &&
    ((!signers.size && row.joint) ||
      (complete &&
        accepted.length &&
        accepted.every((x) => x.status === 'done' && !x.returnForCorrection && has(x.summary))))
  return (
    <section>
      <b>
        {branch ? '分支 ' + branch : '执行记录'}
        {attempt ? ' · 第 ' + attempt + ' 次' : ''} · {row.stage}
      </b>
      <div>{row.summary}</div>
      {row.issue && (
        <div>
          {who(row.issue)} · {issueReason(row.issue)}
        </div>
      )}
      {work && (
        <div>
          交付 · {who(work)} · {work.summary}
        </div>
      )}
      {work && !delivery && <div>当前来源待核实。{work.evidence?.gaps}</div>}
      {delivery && (
        <>
          {delivery.evidence.gaps && <div>未覆盖 · {delivery.evidence.gaps}</div>}
          <div>已核对 · {delivery.evidence.verified || unknown}</div>
          <div>
            来源 · <Source text={delivery.evidence.source} />
          </div>
          {delivery.published?.map((f) => (
            <div key={f.path}>
              {f.path} · {f.digest}
            </div>
          ))}
        </>
      )}
      {row.missing.map((name, i) => (
        <div key={i}>复核待核实 · {name}</div>
      ))}
      {checks.map((r) => (
        <ReviewRecord key={r.actor} entry={r} />
      ))}
      <div>
        {signers.size > 0 && '专业'}
        {signed ? '签收记录 · ' + (accepted.map(who).join('、') || '同轮签收') : '签收待核实'}
      </div>
      {[...past].map(([n, entries]) => (
        <details key={n ?? 'criteria'}>
          <summary>
            分支 {branch || unknown} · {n ? '第 ' + n + ' 次' : '验收条件'} · 其他记录（不计入当前依据）
          </summary>
          {entries.map((x, i) =>
            x.phase === 'review' ? (
              <ReviewRecord key={i} entry={x} />
            ) : (
              <div key={i}>
                {who(x)} · {phases[x.phase]} · {label(x)} · {x.summary}
                {Object.values(x.criteria || {}).map((v, k) => (
                  <div key={k}>
                    {v.required ? '必验' : '不适用'} · {v.test}
                  </div>
                ))}
                {x.evidence?.source && (
                  <div>
                    来源 · <Source text={x.evidence.source} />
                  </div>
                )}
                {x.evidence?.verified && <div>已核对 · {x.evidence.verified}</div>}
                {x.evidence?.gaps && <div>未覆盖 · {x.evidence.gaps}</div>}
                {x.published?.map((f) => (
                  <div key={f.path}>
                    {f.path} · {f.digest}
                  </div>
                ))}
              </div>
            ),
          )}
        </details>
      ))}
    </section>
  )
}

function Disclosure({ label, Icon, children }) {
  const [open, toggle] = useState(false)
  const id = useId()
  return (
    <>
      <button type="button" aria-controls={id} aria-expanded={open} onClick={() => toggle(!open)}>
        <Icon aria-hidden />
        {label}
        <ChevronDown aria-hidden />
      </button>
      <div className="facts-panel" id={id} hidden={!open}>
        {open && children}
      </div>
    </>
  )
}

export function taskSummary(job, pending, prep, org) {
  const evidence = job.started && job.restart?.steps?.length ? { ...job, steps: executionSteps(job) } : job
  const capacity = currentInstanceWaits(job)
  const rows = taskFacts(evidence, org, capacity)
  const running = job.status === 'running'
  const current = rows.filter((r) => r.active.length || r.open.length || r.waiting.length)
  // Waiting on an upstream branch does not add another active participant.
  // Keep the same owner as the sole turn moves from its queue into execution.
  const live = running ? job.live || [] : []
  const only = live.length === 1 && live[0]
  const primary =
    running && current.length === 1
      ? current[0]
      : only && has(only.actor) && has(only.role)
        ? current.find((r) => r.active.includes(only))
        : null
  const status =
    prep?.label ||
    repairLabel(job) ||
    (job.status === 'queued' ? '已排队' : statuses[job.status]) ||
    unknown
  const phase = running && pending ? '待你确认' : primary?.stage || status
  const single = primary || (rows.length === 1 && rows[0])
  // The owner describes the live turn. Open dependencies can belong to other branches.
  const waits = current.flatMap((r) => r.open)
  const waitingOn = waits.map((w) => {
    const sources = (w.upstream || []).map((title, i) =>
      w.upstreamBranches?.[i] ? title + '（' + w.upstreamBranches[i] + '）' : title,
    )
    return (w.branch ? w.branch + ' ' : '') + '等待 ' + (sources.join('、') || unknown)
  })
  // Keep the individual instance labels in the branch list.
  const parallelRoles =
    live.length > 1
      ? [...new Set(live.map((x) => (has(x.actor) && has(x.role) ? x.role : unknown)))].join('、')
      : ''
  return {
    rows,
    evidence,
    turns: liveSummary(job, capacity),
    running,
    current,
    primary,
    status,
    phase,
    single,
    owner: primary?.owner || parallelRoles || unknown,
    dependency:
      waitingOn.join('；') ||
      (job.status === 'queued' && job.dependency?.id) ||
      (running && job.dependencyWaits?.length ? '暂无上游等待' : unknown),
    basis: single?.summary || (rows.length ? '按分支查看' : unknown),
  }
}

function TaskTopic({ job }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  if (!has(job.goal)) {
    const title = displayTitle(job, '')
    return title ? <strong>{title}</strong> : null
  }
  return (
    <div className="facts-topic">
      <strong>{displayTitle(job)}</strong>
      <button
        type="button"
        className="textlink"
        popoverTarget={id}
        aria-haspopup="dialog"
        aria-controls={id}
        aria-expanded={open}
      >
        查看原文
      </button>
      <section
        id={id}
        className="facts-original"
        popover="auto"
        role={open ? 'dialog' : undefined}
        aria-label="任务原文"
        onToggle={(event) => setOpen(event.newState === 'open')}
      >
        {open && (
          <>
            <div className="between">
              <strong>任务原文</strong>
              <button
                type="button"
                className="textlink"
                popoverTarget={id}
                popoverTargetAction="hide"
                autoFocus
              >
                收起原文
              </button>
            </div>
            <p tabIndex={0}>{job.goal}</p>
          </>
        )}
      </section>
    </div>
  )
}

export function TaskFacts({ job, pending, prep, chat, org }) {
  const {
    rows,
    turns,
    evidence: combined,
    running,
    current,
    primary,
    status,
    phase,
    single,
    owner,
    dependency,
    basis,
  } = taskSummary(job, pending, prep, org)
  const blocked =
    pending ||
    prep ||
    ['queued', 'failed', 'blocked', 'interrupted', 'stopping'].includes(job.status) ||
    rows.some((r) => r.issue || r.open.length || r.waiting.length)
  const time = Math.max(
    job.created || 0,
    job.ended || 0,
    job.steps?.at(-1)?.at || 0,
    ...(job.live || []).map((x) => x.since || 0),
    ...turns.filter(({ turn }) => turn.waitReason === 'instance').map(({ turn }) => turn.since || 0),
    ...(job.dependencyWaits || []).map((x) => x.end || x.at || 0),
  )
  const receipts = combined.steps.filter((x) => ['accept', 'report'].includes(x.phase) && !x.advisory)
  const attention =
    (!prep?.waiting && ['failed', 'blocked', 'interrupted'].includes(job.status)) || !!pending
  const StatusIcon = attention ? CircleAlert : job.status === 'done' ? CircleCheck : Clock3
  const signers = new Set([...(job.assignment?.signers || []), ...(job.deliveryTrial?.signers || [])])
  const currentReceipts = new Map(
    rows.map((row) => [row, receipts.filter((x) => currentReceipt(combined, row, x, signers))]),
  )
  return (
    <div className="task-facts" data-attention={attention}>
      <div className="facts-line">
        <b role="status" aria-live="polite">
          <StatusIcon aria-hidden />
          {phase}
        </b>
        {chat && <TaskTopic job={job} />}
        {primary && rows.length > 1 && (
          <span>
            分支 {primary.branch || unknown} · 任务{status}
          </span>
        )}
        <span>
          当前岗位 <strong>{owner}</strong>
        </span>
        <span>
          依赖事项 <strong>{dependency}</strong>
        </span>
        <span>
          交付依据 <strong>{basis}</strong>
        </span>
        <time>更新于 {fmt(time)}</time>
      </div>
      {!chat && <LiveProgress turns={turns} />}
      {job.status === 'queued' && <div>{job.waitingReason || '等待调度'}</div>}
      {job.acceptedInput?.id && job.acceptedInput.id === job.dependency?.id && (
        <div>
          已收到上游验收记录 · {job.acceptedInput.id} {job.acceptedInput.artifact}
        </div>
      )}
      {running && !current.length && (job.outcome || job.steps.at(-1)?.returnForCorrection) && (
        <div>{job.outcome ? '交付结论已记录，正在复盘' : '复核已退回，等待执行人修正'}</div>
      )}
      {(rows.length > 1 || single?.ending || single?.issue) && (
        <div className="facts-branches">
          {rows.map((r) => (
            <div key={r.branch}>
              分支 {r.branch || unknown} · {r.stage} · {r.owner} · 依赖 {r.dependency} · {r.summary}
              {r.issue && (
                <div>
                  {who(r.issue)} · {issueReason(r.issue)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="facts-actions">
        {blocked && (
          <Disclosure label="查看阻塞" Icon={CircleAlert}>
            {pending && <div>待你确认，请查看待决策事项。</div>}
            {prep && <div>{prep.detail}</div>}
            {job.status === 'queued' && (
              <div>
                {job.waitingReason || '等待调度'} {job.dependency?.id} {job.dependency?.artifact}
              </div>
            )}
            {job.status === 'stopping' && <div>等待退出回执，已写入的文件会保留。</div>}
            {!prep && ['blocked', 'failed', 'interrupted'].includes(job.status) && (
              <div>{job.prerequisite?.error || job.message || '阻塞原因待核实'}</div>
            )}
            {job.failures?.map((x, i) => (
              <div key={i}>
                {who(x)} · {x.reason || unknown}
              </div>
            ))}
            {rows.map((r) => (
              <React.Fragment key={r.branch}>
                {r.waiting.map((x, i) => (
                  <div key={i}>
                    分支 {r.branch || unknown} · {who(x)} · {stageLabel(x)} ·{' '}
                    {waitReason(x.waitReason, '等待') || '具体原因待核实'}
                  </div>
                ))}
                {r.open.map((w, i) => (
                  <div key={i}>
                    分支 {r.branch || unknown} · {w.role || unknown} · {fmt(w.at)} 起等待{' '}
                    {w.upstream?.join('、') || unknown}{' '}
                    {w.upstreamBranches?.length ? '（分支 ' + w.upstreamBranches.join('、') + '）' : ''}
                  </div>
                ))}
                {r.issue && (
                  <div>
                    分支 {r.branch || unknown} · {who(r.issue)} · {label(r.issue)} · {issueReason(r.issue)}
                  </div>
                )}
              </React.Fragment>
            ))}
          </Disclosure>
        )}
        <Disclosure label="查看依据" Icon={ListChecks}>
          <div>
            执行轮次 · {job.id}
            {job.resumeOf && ' · 续接自 ' + job.resumeOf}
          </div>
          {job.steps?.map((step, i) =>
            step.research?.map(({ url, scope, finding }) => (
              <div key={i + url}>
                岗位参考 · {who(step)} · {scope} · <Source text={url} />
                <div>{finding}</div>
              </div>
            )),
          )}
          {!rows.length && <div>交付依据待核实</div>}
          {job.acceptedInput?.id &&
            job.acceptedInput.id === job.dependency?.id &&
            job.acceptedInput.records?.map((x, i) => (
              <div key={i}>
                上游记录 · {who(x)} · {phases[x.phase]} · {x.summary}{' '}
                {x.evidence?.source || x.checks?.verified}
              </div>
            ))}
          {rows.map((row) => (
            <Evidence key={row.branch} row={row} receipts={currentReceipts.get(row)} signers={signers} />
          ))}
          {receipts.map((x, i) => (
            <section key={i}>
              <b>
                {x.phase === 'report' ? '汇报记录' : x.professional ? '专业签收' : '验收记录'} · {who(x)} ·{' '}
                {rows.some((r) => currentReceipts.get(r).includes(x))
                  ? label(x)
                  : !x.branch && !x.deliveries?.length
                    ? '任务级记录 · ' + label(x)
                    : '历史记录，当前版本待核实'}
              </b>
              <div>
                {x.branch && '分支 ' + x.branch + ' · '}
                {x.attempt && '第 ' + x.attempt + ' 次 · '}
                {x.summary}
              </div>
              {x.deliveries?.map((d, k) => (
                <div key={k}>
                  {d.branch} {d.role}
                  {d.instance != null && ' #' + d.instance} · {label(d)} · {d.summary}
                </div>
              ))}
            </section>
          ))}
          {job.dependencyWaits
            ?.filter((x) => x.end)
            .map((x, i) => (
              <div key={i}>
                历史等待 · 分支 {x.branch} · {x.upstream?.join('、')} · {fmt(x.at)} 至 {fmt(x.end)}
              </div>
            ))}
        </Disclosure>
      </div>
    </div>
  )
}
