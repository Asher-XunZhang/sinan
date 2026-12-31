// This module is also bundled into the UI. Keep it independent of filesystem access.
import { sameScope } from './comparable.mjs'
export const dimensions = {
  entry: '真实业务入口',
  integration: '跨模块与下游',
  compatibility: '旧版与已有行为',
  recovery: '异常与恢复',
  interaction: '多条件组合',
}
export const feedbackKinds = {
  note: '补充建议',
  route: '分工需要调整',
  caught: '有效拦截',
  mistaken: '误退',
  duplicate: '重复核验',
  miss: '复核有遗漏',
  environment: '环境受阻',
  verified: '已核实交付正确',
  unnecessary: '复核重复或误退（旧记录）',
}
export function reviewDepth(j, task, jobs, write) {
  const previous = jobs.find(
    (h) =>
      j.contextKey &&
      h.contextKey === j.contextKey &&
      h.org === j.org &&
      h.project === j.project &&
      h.directory === j.directory &&
      h.id !== j.id &&
      sameScope(h, j) &&
      ['blocked', 'done'].includes(h.status),
  )
  const issue =
    ['miss', 'mistaken'].includes(previous?.routingFeedback?.kind) || previous?.cooperation?.rework
  const complex =
    /迁移|跨(?:模块|服务|项目|阶段|版本|[\s]*pp)|兼容|并发|幂等|恢复|回滚|上线|发布|生产环境|权限|数据隔离|migration|backward.compat|failover|rollout|production/i.test(
      [j.goal, task].join(' '),
    )
  return {
    full: !!(write || complex || issue),
    reason:
      [write && '写入交付', complex && '跨边界或高影响操作', issue && '近期有返工或纠错']
        .filter(Boolean)
        .join('、') || '常规核验',
  }
}
const trim = (v) => (typeof v === 'string' ? v.trim().slice(0, 450) : '')
export function readCriteria(value) {
  const criteria = {}
  for (const key of Object.keys(dimensions)) {
    const raw = value?.[key]
    if (!trim(raw?.test) || typeof raw.required !== 'boolean' || (key === 'entry' && !raw.required))
      throw Error('缺少独立验收条件 · ' + dimensions[key])
    criteria[key] = { required: raw.required, test: trim(raw.test) }
  }
  return criteria
}
export function verifyCoverage(plan, value) {
  const coverage = {},
    failures = []
  for (const [key, label] of Object.entries(dimensions)) {
    const finding = value?.[key]
    const evidence = trim(finding?.evidence)
    const status =
      evidence && ['pass', 'fail', 'na', 'unknown'].includes(finding?.status) ? finding.status : 'unknown'
    coverage[key] = { status, evidence }
    if (status !== 'pass' && (plan[key].required || status !== 'na'))
      failures.push(label + ' · ' + (evidence || '缺少实测依据'))
  }
  return { coverage, failures }
}
export function reviewOutcome(step, steps) {
  if (['environment', 'dependency'].includes(step.blockedBy))
    return step.blockedBy === 'environment' ? '环境受阻' : '等待依赖'
  if (step.returnForCorrection) {
    const later = steps.find(
      (x) =>
        x.phase === 'review' &&
        x.actor === step.actor &&
        x.subject === step.subject &&
        x.branch === step.branch &&
        x.attempt === step.attempt + 1,
    )
    if (later?.status === 'done' && !later.returnForCorrection) return '退回后通过'
    return '已要求修正'
  }
  return step.status === 'blocked' ? '未放行' : '已核验'
}
