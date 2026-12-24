import { lstatSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { rootId } from './lineage.mjs'
import { executors, inScope } from './relations.mjs'
import { permissions } from './settings.mjs'
import { requiredChecks } from './harness.mjs'
import { reviewCandidates } from './review-routing.mjs'
import { executionSteps } from './resumption.mjs'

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
  const last = steps.findLastIndex((x) => x.phase === 'work')
  if (last < 0 || steps[last].status !== 'done') return
  const check = steps
    .slice(last + 1)
    .findLast((x) => x.actor === actor && ['accept', 'review'].includes(x.phase))
  if (!check || check.status !== 'done' || check.returnForCorrection || !check.summary?.trim()) return
  if (
    check.phase === 'review' &&
    (check.subject !== steps[last].actor ||
      check.branch !== steps[last].branch ||
      check.attempt !== steps[last].attempt ||
      !check.checks?.verified ||
      !check.checks?.method)
  )
    return
  return check
}

// Checked both when choosing and claiming. An unrelated follow-up cannot satisfy this edge.
export function waitingFor(s, j) {
  const gate = j.dependency
  if (!gate) return
  const parent = s.jobs.find((t) => t.id === gate.id)
  if (!sameProject(j, parent) || rootId(s.jobs, parent) !== rootId(s.jobs, j))
    return '找不到原对话的上游任务'
  if (parent.status !== 'done') return '等待上游验收通过'
  if (gate.reviewer && !approvedStep(parent, gate.reviewer)) return '等待指定验收人通过'
  if (!projectAllowed(s, j)) return '项目或授权已变更，请取消后重新安排'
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

export function releaseEvidence(s, j) {
  const parent = s.jobs.find((t) => t.id === j.dependency.id)
  const records = executionSteps(parent).filter(
    (t) => ['work', 'accept', 'review'].includes(t.phase) && t.status === 'done',
  )
  return {
    id: parent.id,
    artifact: j.dependency.artifact,
    records: records.slice(-5).map((t) => ({
      role: t.role,
      phase: t.phase,
      summary: t.summary?.slice(0, 1400),
      evidence: t.evidence,
      checks: t.checks,
    })),
  }
}
