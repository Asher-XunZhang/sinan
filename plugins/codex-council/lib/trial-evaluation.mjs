// Grade each workload separately. An easy case must never cancel a regression
// on a different case. Reusing an earlier observation does not add a sample.
function aggregate(rows) {
  const mean = (field) => rows.reduce((sum, x) => sum + x[field], 0) / rows.length
  return {
    count: rows.length,
    firstPass: rows.filter((x) => !x.rework).length,
    tokens: mean('tokens'),
    seconds: mean('seconds'),
  }
}

function assessCase(before, after) {
  const original = aggregate(before)
  const candidate = aggregate(after)
  const quality = candidate.firstPass * original.count - original.firstPass * candidate.count
  const tokens = original.tokens - candidate.tokens
  const seconds = original.seconds - candidate.seconds
  const gained = quality > 0 || tokens > 0 || seconds > 0
  const lost = tokens < 0 || seconds < 0
  const outcome =
    quality < 0 ? 'rework' : gained ? (lost ? 'tradeoff' : 'gain') : lost ? 'worse' : 'unchanged'
  return { sample: after[0].job, original, candidate, outcome }
}

const disputed = (x) =>
  x.missed || ['miss', 'route', 'duplicate', 'mistaken', 'unnecessary'].includes(x.feedback)
const complete = (x) =>
  x.status === 'done' &&
  Number.isSafeInteger(x.tokens) &&
  x.tokens > 0 &&
  Number.isFinite(x.seconds) &&
  x.seconds > 0 &&
  typeof x.rework === 'boolean'

export function evaluateTrial(trial, baseline, results) {
  const groups = new Map()
  for (const x of results) {
    if (x.status !== 'done') return { block: '试验任务未完成，不能与基线比较。' }
    if (!x.verified || x.reviewGaps)
      return {
        block: x.reviewGaps ? '独立验证记录仍有未覆盖项，暂不采纳。' : '缺少完整独立验证，暂不采纳。',
      }
    if (x.impact && x.impact.state !== 'observed')
      return { block: '缺少发布后用户效果的完整证据，或已有负面观察。' }
    if (disputed(x)) return { block: '出现遗漏指令或负面反馈，需重新独立验证。' }
    if (!complete(x)) return { block: '试验用量、耗时或返工记录不完整，不能与基线比较。' }
    const key = JSON.stringify(x.matches)
    if (!groups.has(key)) {
      const before = baseline.filter((b) => x.matches.includes(b.job))
      if (
        !before.length ||
        before.some(
          (b) =>
            !complete(b) ||
            (b.impact && b.impact.state !== 'observed') ||
            !b.verified ||
            b.reviewGaps ||
            disputed(b),
        )
      )
        return { block: '缺少可靠的同配置可比基线，请核对任务范围、验收用例、用量和独立复核记录。' }
      groups.set(key, { before, after: [] })
    }
    groups.get(key).after.push(x)
  }
  const cases = [...groups.values()].map(({ before, after }) => assessCase(before, after))
  const has = (outcome) => cases.some((c) => c.outcome === outcome)
  let block
  if (has('rework')) block = '有同类任务的首次通过率下降，不能用节省的时间或 Token 抵消返工。'
  else if (has('worse')) block = '有同类任务的耗时或用量增加，其他指标也没有改善。'
  else if (results.length < trial.limit || (trial.state === 'testing' && results.length !== trial.limit))
    block = '试验仍缺少已结束的样本，无法核对完整基线。'
  else if (!has('gain') && !has('tradeoff')) block = '首次通过率、Token 用量和耗时均未改善，暂不采纳。'
  return { cases, block }
}
