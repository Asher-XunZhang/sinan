// Comparisons are local to one role, project, model, effort and phase. A token
// change is a signal to investigate, never evidence that the work was correct.
const measured = (n) => Number.isSafeInteger(n) && n > 0
export function tokenReview(book, j, step, status) {
  const samples = []
  const seen = new Set([j.id])
  for (const x of book?.history || []) {
    if (
      x.project !== (j.project || '@organization') ||
      x.phase !== step.phase ||
      x.model !== step.model ||
      x.effort !== step.effort ||
      !x.economy ||
      seen.has(x.job)
    )
      continue
    seen.add(x.job)
    if (
      x.taskStatus === 'done' &&
      !x.rework &&
      x.economy.strategy !== 'quality' &&
      x.outcome === 'done' &&
      x.grade !== 'failed' &&
      measured(x.tokens)
    )
      samples.push(x.tokens)
    if (samples.length === 5) break
  }
  const tokens = measured(step.tokens) ? step.tokens : undefined
  const ordered = samples.sort((a, b) => a - b)
  const middle = Math.floor(ordered.length / 2)
  const baseline = ordered.length
    ? Math.round((ordered[middle] + ordered[ordered.length - 1 - middle]) / 2)
    : undefined
  const issue =
    status !== 'done' ||
    step.status !== 'done' ||
    j.steps.some((x) => x.attempt === 2 || x.status === 'blocked')
  const strategy = issue
    ? 'quality'
    : !tokens || !baseline
      ? 'observe'
      : tokens > baseline * 1.15
        ? 'inspect'
        : 'reuse'
  return { tokens, baseline, samples: ordered.length, strategy }
}
export const actions = {
  quality: '先处理返工或受阻原因，保留完整检查。',
  observe: '记录本次做法，核对有无重复读取和重复汇报。',
  inspect: '用量上升，核对任务难度，找出能省去的重复操作。',
  reuse: '沿用有效检查，复用已有证据，省去重复说明。',
}
// Keep the evidence on its own branch. Never feed another reviewer a verdict
// before they have independently examined the work.
export function nextAction(j, phase, meta) {
  if (j.kind !== 'work' || !['work', 'accept', 'report', 'dispatch'].includes(phase)) return ''
  const scope = j.steps.filter(
    (x) => !meta.branch || x.branch === meta.branch || x.branch?.startsWith(meta.branch + '.'),
  )
  if (phase === 'work' && meta.attempt === 2) {
    const failed = scope.filter(
      (x) => x.phase === 'review' && x.status === 'blocked' && x.subject === meta.subject,
    )
    return '本轮有 ' + failed.length + ' 条退回意见。按意见逐条补证，检查修正是否影响已通过项。'
  }
  if (scope.some((x) => x.status === 'blocked')) {
    if (phase === 'accept' || phase === 'report')
      return '核对退回项是否已有后续复核通过的证据，分开记录已修正和仍受阻的部分。'
    return '先核对有无阻塞依赖，避免重复尝试同一失败路径。'
  }
  if (
    scope.some((x) => x.phase === 'review' && x.status === 'done') &&
    (phase === 'report' || phase === 'accept')
  )
    return '已有独立复核。引用已核验的结论，重点核对交付间的依赖、目标和遗漏，保留验收依据。'
  if (
    scope.some((x) => x.phase === 'work' && x.status === 'done') &&
    (phase === 'dispatch' || phase === 'work')
  )
    return '沿用已提供的有效交付，核对接口和变化，只补未完成部分。'
  return ''
}

// Stage totals include the cost of reflecting. Do not mix incomplete measurements
// into a comparison or expose evidence from another project.
export function tokenBreakdown(jobs, org) {
  const group = jobs
    .filter(
      (j) =>
        j.org === org &&
        j.kind === 'work' &&
        ['done', 'blocked'].includes(j.status) &&
        measured(j.learning?.tokens),
    )
    .sort((a, b) => b.ended - a.ended)
    .slice(0, 6)
  if (!group.length) return
  const totals = {}
  const add = (phase, n) => {
    if (measured(n)) totals[phase] = (totals[phase] || 0) + n
  }
  for (const j of group) {
    for (const x of j.steps) if (!x.advisory) add(x.phase, x.tokens)
    for (const x of j.routing || []) add('routing', x.tokens)
    for (const x of j.reflections || []) add('reflect', x.tokens)
    for (const m of j.meetings || []) for (const x of m.lines) add('meeting', x.tokens)
  }
  return { 任务数: group.length, 阶段用量: totals }
}
