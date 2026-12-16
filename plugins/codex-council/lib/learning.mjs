// Both the dashboard and the next dispatch use the same completed work sample.
// Only counts leave a project. No prompts, role feedback or deliverables here.
export function learningWindows(jobs, org, project) {
  const recent = jobs
    .filter(
      (j) =>
        j.org === org &&
        j.kind === 'work' &&
        j.learning &&
        ['done', 'blocked'].includes(j.status) &&
        (!project || j.project === project),
    )
    .sort((a, b) => b.ended - a.ended)
    .slice(0, 12)
  const size = Math.min(6, Math.floor(recent.length / 2) || 1)
  function summarize(items) {
    if (!items.length) return null
    const total = (key) => items.reduce((n, j) => n + (j.learning[key] || 0), 0)
    const count = (key) => items.filter((j) => j.learning[key] > 0).length
    const metered = items.filter((j) => Number.isSafeInteger(j.learning.tokens) && j.learning.tokens > 0)
    return {
      tasks: items.length,
      firstPass: items.filter(
        (j) =>
          j.status === 'done' &&
          !j.learning.rework &&
          j.steps.some((x) => x.phase === 'work' && x.status === 'done') &&
          !j.steps.some((x) => x.phase === 'work' && x.attempt === 2),
      ).length,
      metered: metered.length,
      meanTokens: metered.length ? Math.round(total('tokens') / metered.length) : null,
      done: items.filter((j) => j.status === 'done').length,
      rework: count('rework'),
      external: count('external'),
      reuse: items.filter((j) => j.learning.passed + j.learning.unconfirmed + j.learning.failed > 0).length,
      local: total('local'),
      candidates: total('candidates'),
      promoted: total('promoted'),
      passed: total('passed'),
      unconfirmed: total('unconfirmed'),
      failed: total('failed'),
      reverted: total('reverted'),
    }
  }
  return { current: summarize(recent.slice(0, size)), previous: summarize(recent.slice(size, 2 * size)) }
}
export function guidance(jobs, org, project) {
  const { current, previous } = learningWindows(jobs, org, project)
  if (!current) return
  const suggestions = []
  if (current.rework) suggestions.push('有过返工，先写明可检查的验收条件，在首次交付前逐项自查。')
  if (
    previous &&
    current.metered === current.tasks &&
    previous.metered === previous.tasks &&
    current.meanTokens > previous.meanTokens &&
    current.firstPass <= previous.firstPass
  )
    suggestions.push('每项用量上升，一次完成数未增加。对照相近任务，合并重复分工和汇报，保留必要复核。')
  if (current.external)
    suggestions.push('运行环境或外部依赖曾阻碍执行，先核对可用性，不能据此给岗位或方法降分。')
  if (current.done < current.tasks)
    suggestions.push('有受阻记录，先核对前置条件和分工依赖，缺少依据时明确说明。')
  if (current.failed || current.reverted)
    suggestions.push('有方法复用受阻，本轮核对适用条件，优先选择同类任务中已通过验证的做法。')
  // Keep numerical usage on the dashboard. Agents get the local comparison above.
  const quality = ({ meanTokens, metered, ...metrics }) => metrics
  return {
    最近一组: quality(current),
    上一组: previous ? quality(previous) : undefined,
    建议: suggestions,
    说明: '每组按任务完成时间统计。复用次数不代表效果，任务难度可能不同。',
  }
}
