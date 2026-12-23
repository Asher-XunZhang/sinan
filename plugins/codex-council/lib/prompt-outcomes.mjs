import { comparable } from './comparable.mjs'
import { stageUsage, cooperationOutcome } from './efficiency.mjs'
import { jobMatches } from './prompt-scope.mjs'

// Match within the effective organization, permissions, model and project.
// A baseline delivery is never counted twice even if many goals resemble it.
export function deliveryPairs(jobs, version) {
  if (!version || version.from == null) return []
  const cohort = jobs.filter(
    (j) =>
      j.kind === 'work' &&
      j.cooperation &&
      j.contextKey &&
      j.goal &&
      ['done', 'blocked'].includes(j.status) &&
      jobMatches(j, version.scope || {}),
  )
  const pool = cohort.filter((j) => (j.promptVersion ?? 0) === version.from && j.ended <= version.at)
  const pairs = []
  for (const j of cohort
    .filter((j) => j.promptVersion === version.id && j.ended >= version.at)
    .sort((a, b) => b.ended - a.ended)) {
    const matches = comparable(pool, j)
    const old = matches.find((x) => x.goal === j.goal) || matches[0]
    if (!old) continue
    pool.splice(pool.indexOf(old), 1)
    pairs.push([old, j])
  }
  return pairs
}
export function outcomes(jobs) {
  let cost = 0,
    qualified = 0,
    first = 0,
    misses = 0,
    reworked = 0,
    assessed = 0,
    complete = !!jobs.length
  for (const j of jobs) {
    const c = j.cooperation
    const usage = stageUsage(j)
    if (!usage.complete || usage.total !== c.tokens) complete = false
    cost += usage.total
    const outcome = cooperationOutcome(j)
    const rework = c.rework || j.steps.some((x) => x.returnForCorrection)
    if (rework) reworked++
    if (j.routingFeedback?.kind === 'miss') misses++
    if (outcome !== 'unknown') assessed++
    const valid =
      j.status === 'done' &&
      !c.missed &&
      !c.external &&
      j.routingFeedback?.kind !== 'miss' &&
      j.routingFeedback?.kind !== 'environment' &&
      (c.verified || j.routingFeedback?.kind === 'verified')
    if (valid) qualified++
    if (valid && outcome === 'passed' && !rework && !j.resumeOf && !j.followUp) first++
  }
  return {
    qualified,
    assessed,
    first,
    misses,
    reworked,
    unit: complete && qualified ? Math.round(cost / qualified) : null,
  }
}
