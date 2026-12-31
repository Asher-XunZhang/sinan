function terms(goal) {
  const tokens =
    goal
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{Script=Han}]+|[a-z][a-z_\d-]*|[\p{L}\p{M}]+/gu) || []
  return new Set(
    tokens.flatMap((t) =>
      /\p{Script=Han}/u.test(t) && t.length > 1
        ? Array.from({ length: t.length - 1 }, (_, i) => t.slice(i, i + 2))
        : [t],
    ),
  )
}

// A later order may change the scope without changing the original goal.
export function stableScope(j) {
  return (
    !!j.goal &&
    !j.harness?.error &&
    !j.directive &&
    !j.resumeOf &&
    !j.restart &&
    !j.addedTo &&
    !j.replaces &&
    !j.files?.length &&
    !(j.direction && !j.direction.opening) &&
    !j.dialogue?.some((m) => m.kind === 'order' && !m.relay && !m.issuer && !m.notice && !m.parentMessage)
  )
}

export function sameScope(x, j) {
  if (!stableScope(x) || !stableScope(j) || x.harness?.digest !== j.harness?.digest) return false
  if (j.topicPolicy || x.topicPolicy || j.topicDecision || x.topicDecision) {
    if (
      !j.topicDecision?.selected ||
      j.topicDecision.selected.category !== x.topicDecision?.selected?.category
    )
      return false
  }
  return (
    x.goal === j.goal ||
    !!(
      j.harness?.digest &&
      j.harness.comparisonCase &&
      x.harness?.comparisonCase === j.harness.comparisonCase
    )
  )
}

// Similarity can retrieve a past lesson. Only the stricter path may rank a
// plan, relax a review, start an experiment or count a baseline.
export const comparable = (jobs, j) => history(jobs, j, false)
export const similar = (jobs, j) => history(jobs, j, true)
function history(jobs, j, recall) {
  if (!j.contextKey) return []
  const goal = recall && terms(j.goal)
  return jobs
    .filter((x) => {
      if (
        x.id === j.id ||
        x.org !== j.org ||
        x.project !== j.project ||
        !x.cooperation ||
        x.contextKey !== j.contextKey ||
        !['done', 'blocked'].includes(x.status)
      )
        return false
      if (sameScope(x, j)) return true
      if (!recall) return false
      if (x.goal === j.goal) return true
      const t = terms(x.goal)
      const intersection = [...t].filter((k) => goal.has(k)).length
      return (
        intersection >= 3 &&
        (2 * intersection) / (goal.size + t.size) >= 0.6 &&
        Math.max(x.goal.length, j.goal.length) <= 2 * Math.min(x.goal.length, j.goal.length)
      )
    })
    .sort(
      (a, b) =>
        Math.max(b.ended, b.routingFeedback?.at || 0) - Math.max(a.ended, a.routingFeedback?.at || 0),
    )
    .slice(0, 24)
}
