import { dimensions } from './acceptance.mjs'
import { lostOrders, returnedDelivery } from './collaboration.mjs'
import { redact } from './redact.mjs'
import { jobMatches, stages, emptyScope } from './prompt-scope.mjs'

const external = (t) => ['environment', 'dependency'].includes(t.blockedBy)
function excluded(j) {
  return (
    j.routingFeedback?.kind === 'environment' ||
    lostOrders(j).length ||
    j.cooperation?.missed ||
    j.steps.some((x) => x.status === 'blocked' && external(x))
  )
}
const criteriaKeys = Object.keys(dimensions)
const match = (r, w) =>
  w.phase === 'work' && w.actor === r.subject && w.branch === r.branch && w.attempt === r.attempt
const failed = (r) => criteriaKeys.filter((k) => r.coverage?.[k]?.status === 'fail')
const qualified = (j) => j.cooperation?.verified || j.routingFeedback?.kind === 'verified'
const corrective = ['miss', 'mistaken', 'route', 'duplicate', 'caught']

// Attribute a signal to a concrete boundary, not necessarily to the person
// who reported it. Only opaque facts and labels leave the local scheduler.
export function evidence(jobs) {
  const traces = []
  const quality = { assessed: 0, oneShot: 0, missed: 0, reviewed: 0, mistaken: 0, excluded: 0 }
  for (const [i, j] of jobs.entries()) {
    if (excluded(j)) {
      quality.excluded++
      continue
    }
    const feedback = j.routingFeedback?.kind
    const feedbackIssue = corrective.includes(feedback)
    const checked = j.steps.some((x) => x.phase === 'review' && !external(x))
    if (checked) quality.reviewed++
    if (feedback === 'miss') quality.missed++
    if (feedback === 'mistaken') quality.mistaken++
    if (qualified(j) || feedbackIssue || j.status === 'blocked') {
      quality.assessed++
      if (
        j.status === 'done' &&
        qualified(j) &&
        !['miss', 'route', 'mistaken'].includes(feedback) &&
        !j.resumeOf &&
        !j.followUp
      )
        quality.oneShot++
    }
    if (feedbackIssue)
      traces.push({
        sample: i + 1,
        phase: feedback === 'route' ? 'dispatch' : feedback === 'caught' ? 'work' : 'review',
        signal: feedback,
        source: '用户反馈',
      })
    for (const [index, t] of j.steps.entries()) {
      if (t.phase === 'review' && returnedDelivery(j, t)) {
        const work = j.steps.slice(0, index).findLast((x) => match(t, x))
        if (!work) continue
        const after = j.steps.slice(index + 1)
        const fix = after.find(
          (x) =>
            x.phase === 'work' &&
            x.actor === t.subject &&
            x.branch === t.branch &&
            x.attempt === t.attempt + 1,
        )
        const verified =
          fix?.status === 'done' &&
          after
            .slice(after.indexOf(fix) + 1)
            .some(
              (x) =>
                x.phase === 'review' &&
                x.actor === t.actor &&
                match(x, fix) &&
                x.status === 'done' &&
                !x.returnForCorrection &&
                x.checks?.verified,
            )
        const missing = !work.evidence?.source || !work.evidence?.verified
        const gaps = failed(t)
        traces.push({
          sample: i + 1,
          phase: feedback === 'mistaken' ? 'review' : 'work',
          signal:
            feedback === 'mistaken'
              ? '疑似误退'
              : gaps.length
                ? '验收失败'
                : missing
                  ? '交接缺证'
                  : '原因待核对',
          gaps,
          missing,
          corrected: !!fix,
          verified: !!verified,
        })
      } else if (t.status === 'blocked' && stages.includes(t.phase) && !external(t)) {
        traces.push({ sample: i + 1, phase: t.phase, signal: '未通过', gaps: failed(t) })
      }
    }
  }
  return { quality, traces: traces.slice(0, 9) }
}

export function suggestedScope(jobs, o, projects) {
  const groups = new Map()
  for (const j of jobs) {
    if (excluded(j) || !projects.some((p) => p.id === j.project && p.org === o.id)) continue
    const row = evidence([j]).traces[0]
    if (!row) continue
    const stage = row.phase
    const rejected = j.steps.find((t) => returnedDelivery(j, t))
    const actor =
      stage === 'work' && rejected ? rejected.subject : j.steps.find((x) => x.phase === stage)?.actor
    const key = JSON.stringify([j.project, j.contextKey, stage, actor])
    const group = groups.get(key) || {
      count: 0,
      scope: { project: j.project, role: o.roles.some((r) => r.id === actor) ? actor : '', phase: stage },
    }
    group.count++
    groups.set(key, group)
  }
  const best = [...groups.values()].sort((a, b) => b.count - a.count)[0]
  if (best?.count >= 2) return best.scope
  const projectsWithIssues = [...new Set([...groups.values()].map((g) => g.scope.project))]
  return projectsWithIssues.length === 1 ? { ...emptyScope, project: projectsWithIssues[0] } : emptyScope
}

const excerpt = (t, n) => redact(String(t || '')).slice(0, n)
// Replay the state just before the original review. Never expose the later
// verdict, proposed fix, reference answer, project path or session handle.
export function replayCases(jobs, scope, withText = false) {
  const rows = []
  for (const j of jobs) {
    if (rows.length >= 6) break
    if (
      excluded(j) ||
      !jobMatches(j, scope) ||
      ['mistaken', 'miss', 'unnecessary', 'duplicate'].includes(j.routingFeedback?.kind)
    )
      continue
    for (const [i, r] of j.steps.entries()) {
      if (
        r.phase !== 'review' ||
        r.actor === r.subject ||
        !r.subject ||
        !r.actor ||
        !r.branch ||
        !Number.isInteger(r.attempt)
      )
        continue
      if (
        scope.role &&
        !scope.phase &&
        ![r.actor, r.subject].includes(scope.role) &&
        !j.steps.some((t) => t.actor === scope.role && t.phase !== 'work' && t.phase !== 'review')
      )
        continue
      if (
        scope.role &&
        ['review', 'work'].includes(scope.phase) &&
        scope.role !== (scope.phase === 'review' ? r.actor : r.subject)
      )
        continue
      const w = j.steps.slice(0, i).findLast((t) => match(r, t))
      if (!w || w.status !== 'done') continue
      const defects = failed(r)
      const positive =
        r.status === 'done' &&
        !r.returnForCorrection &&
        r.checks?.verified &&
        r.checks.method &&
        !r.checks.gaps &&
        !defects.length
      if (!positive && !(returnedDelivery(j, r) && defects.length)) continue
      const checks = criteriaKeys.flatMap((k) =>
        ['pass', 'fail', 'unknown'].includes(r.coverage?.[k]?.status) ? [[k, r.coverage[k].status]] : [],
      )
      if (positive && checks.some(([, s]) => s === 'unknown')) continue
      if (!checks.length && !withText) continue
      const facts = { 执行依据: !!w.evidence?.verified, 实测项: checks }
      if (withText) {
        facts.需求 = excerpt(j.goal, 420)
        facts.交付 = excerpt(w.summary, 480)
        facts.验证 = excerpt(w.evidence?.verified, 230)
        const plan = j.steps
          .slice(0, i)
          .findLast((t) => t.phase === 'criteria' && t.subject === r.subject && t.branch === r.branch)
        if (plan?.criteria)
          facts.核验依据 = checks.map(([k]) => [
            k,
            excerpt(plan.criteria[k]?.test, 180),
            excerpt(r.coverage[k].evidence, 180),
          ])
      }
      rows.push(['回放' + (rows.length + 1), facts, positive ? ['通过', '退回'] : ['退回', '通过']])
      if (rows.length >= 6) break
    }
  }
  return rows
}
