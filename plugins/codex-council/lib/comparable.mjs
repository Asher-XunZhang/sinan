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

export function comparable(jobs, j) {
  if (!j.contextKey) return []
  const goal = terms(j.goal)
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
