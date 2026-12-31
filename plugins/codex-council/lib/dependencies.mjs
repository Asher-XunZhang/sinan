import { lstatSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { rootId } from './lineage.mjs'
import { executors, inScope } from './relations.mjs'
import { permissions } from './settings.mjs'
import { requiredChecks } from './harness.mjs'
import { currentContractIssue, projectHarness } from './project-harness.mjs'
import { reviewCandidates } from './review-routing.mjs'
import { executionSteps, reviewsWork } from './resumption.mjs'

function ensure(ok, message) {
  if (!ok) throw Error(message)
}
export function artifactPath(value) {
  return (
    typeof value === 'string' &&
    value.length <= 512 &&
    value.split('/').every((x) => x && !x.startsWith('.') && !/[\\:\x00-\x1f]/.test(x))
  )
}

export function sameProject(a, b) {
  return (
    a?.kind === 'work' &&
    b?.kind === 'work' &&
    a.org === b.org &&
    a.project === b.project &&
    a.directory === b.directory
  )
}

export function depend(j, upstream, { reviewer, artifact, issuer } = {}) {
  ensure(sameProject(j, upstream) && j.id !== upstream.id, '只能等待当前项目的上游交付。')
  ensure(!artifact || artifactPath(artifact), '交付物必须是项目内可见文件的相对路径。')
  j.dependency = { id: upstream.id, reviewer, artifact, issuer }
}

export function projectAllowed(s, j) {
  const p = s.projects.find((p) => p.id === j.project && p.org === j.org)
  const o = s.orgs.find((o) => o.id === j.org)
  if (!p || !o || j.directory !== p.directory || p.review !== j.review || (j.write && !p.write))
    return false
  const now = permissions(s, p)
  if ((j.networkAccess && !now.networkAccess) || (!j.ask && now.ask)) return false
  if (j.owner !== 'auto' && !executors(o, p).some((r) => r.id === j.owner)) return false
  const issuer = j.delegatedBy ?? j.dependency?.issuer
  if (
    issuer &&
    !o.roles.some(
      (r) =>
        r.id === j.owner &&
        (r.parent === issuer ||
          o.links.some(
            (l) =>
              l.source === issuer &&
              l.target === r.id &&
              ['manage', 'delegate'].includes(l.kind) &&
              inScope(l, p),
          )),
    )
  )
    return false
  if (j.acceptBy) {
    const actor = o.roles.find((r) => r.id === j.owner)
    if (
      !actor ||
      actor.id === j.acceptBy ||
      !(p.review === 'adaptive'
        ? reviewCandidates(
            { snapshot: o.roles, manager: p.manager, links: o.links.filter((l) => inScope(l, p)) },
            actor,
          ).some((r) => r.id === j.acceptBy)
        : requiredChecks(
            { review: p.review, links: o.links.filter((l) => inScope(l, p)) },
            actor,
          ).reviews.includes(j.acceptBy))
    )
      return false
  }
  return true
}

export function approvedStep(j, actor) {
  const steps = executionSteps(j)
  const last = steps.findLastIndex((x) => x.phase === 'work' && !x.advisory)
  if (last < 0 || steps[last].status !== 'done') return
  const check = steps
    .slice(last + 1)
    .findLast((x) => !x.advisory && x.actor === actor && ['accept', 'review'].includes(x.phase))
  if (!check || check.status !== 'done' || check.returnForCorrection || !check.summary?.trim()) return
  if (
    check.phase === 'review' &&
    (!reviewsWork(check, steps[last]) || !check.checks?.verified || !check.checks?.method)
  )
    return
  return check
}

// Checked both when choosing and claiming. An unrelated follow-up cannot satisfy this edge.
export function waitingFor(s, j, harness, view) {
  const gate = j.dependency
  if (!gate) return
  const parent = s.jobs.find((t) => t.id === gate.id)
  if (!sameProject(j, parent) || rootId(s.jobs, parent) !== rootId(s.jobs, j))
    return '找不到原对话的上游任务'
  if (parent.status !== 'done') return '等待上游验收通过'
  if (parent.topicDecision && !parent.topicDecision.selected) return '上游本轮暂缓选题，尚无可交接的成果'
  if (gate.reviewer && !approvedStep(parent, gate.reviewer)) return '等待指定验收人通过'
  if (!projectAllowed(s, j)) return '项目或授权已变更，请取消后重新安排'
  const actual = harness === undefined ? projectHarness(parent.directory, parent.goal) : harness
  const issue = currentContractIssue(parent, actual ?? null)
  if (issue) {
    if (
      view &&
      !actual?.error &&
      !parent.replacedBy &&
      actual?.digest !== parent.harness?.digest &&
      !j.started &&
      !j.acceptedInput &&
      projectAllowed(s, parent) &&
      !s.jobs.some((x) => x.resumeOf === parent.id)
    )
      view.recheckUpstream = parent.id
    return issue
  }
  if (gate.artifact) {
    const path = resolve(j.directory, gate.artifact)
    try {
      if (
        !artifactPath(gate.artifact) ||
        realpathSync(path) !== path ||
        !lstatSync(path).isFile() ||
        !lstatSync(path).size
      )
        throw Error()
    } catch {
      return '等待交付文件 ' + gate.artifact
    }
  }
}

// A completed work turn can subsequently be returned. Rebuild each delivery
// from the ordered receipts, including retained steps from a manual restart.
function deliveryRecords(parent) {
  const deliveries = new Map()
  const approvals = new Map()
  for (const step of executionSteps(parent)) {
    if (step.advisory) continue
    const { phase, actor, branch } = step
    if (phase === 'work') {
      // Unbranched legacy jobs can have distinct producers.
      deliveries.set(branch ?? actor, { work: step, reviews: new Map() })
      for (const [key, approval] of approvals)
        if (!approval.branch || branch === approval.branch || branch?.startsWith(approval.branch + '.'))
          approvals.delete(key)
    } else if (phase === 'review') {
      const delivery = deliveries.get(branch ?? step.subject)
      if (delivery && reviewsWork(step, delivery.work)) delivery.reviews.set(actor, step)
    } else if (phase === 'accept') {
      approvals.set(JSON.stringify([branch, actor, !!step.takeover, !!step.professional]), step)
    }
  }
  const passed = (step) => step.status === 'done' && !step.returnForCorrection
  const records = []
  for (const { work, reviews } of deliveries.values()) {
    if (!passed(work)) continue
    records.push(work)
    for (const review of reviews.values()) if (passed(review)) records.push(review)
  }
  for (const approval of approvals.values()) if (passed(approval)) records.push(approval)
  return records
}

export function releaseEvidence(s, j) {
  const parent = s.jobs.find((t) => t.id === j.dependency.id)
  const records = deliveryRecords(parent)
  // Share the former five-summary budget without dropping a delivery or
  // clipping its structured evidence, which is bounded at receipt time.
  const summarySize = records.reduce((size, t) => size + Math.min(1400, t.summary?.length ?? 0), 0)
  const summaryLimit = summarySize > 7000 ? Math.floor(7000 / records.length) : 1400
  return {
    id: parent.id,
    artifact: j.dependency.artifact,
    records: records.map((t) => ({
      role: t.role,
      phase: t.phase,
      summary: t.summary?.slice(0, summaryLimit),
      evidence: t.evidence,
      checks: t.checks,
    })),
  }
}
