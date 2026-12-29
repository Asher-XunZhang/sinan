import { executionSteps } from './resumption.mjs'

const parent = (b) => b?.split('.').slice(0, -1).join('.')
function plan(j, branch) {
  return executionSteps(j).findLast(
    (x) =>
      x.phase === 'dispatch' &&
      !x.rejectedPlan &&
      x.status === 'done' &&
      (x.branch || '1') === parent(branch) &&
      x.assignments?.length,
  )
}
// Changes add prerequisites, never remove acceptance constraints or grant
// access. Check the transitive closure including previous amendments.
export function amendment(j, worker, issuer, request) {
  const needs = request.needsBranches ?? []
  const contract = request.contract?.trim() || ''
  if (!needs.length && !contract) return {}
  const b = worker?.branch,
    decision = b && plan(j, b)
  if (
    !decision ||
    decision.actor !== issuer ||
    request.mode !== 'adjust' ||
    !Array.isArray(needs) ||
    contract.length > 600 ||
    needs.length > 32
  )
    throw Error('调整须由该分支派工人提交，公开约定最多 600 字。')
  const rows = decision.assignments
  const names = rows.map((_, i) => parent(b) + '.' + (i + 1))
  const seen = new Set()
  const visit = (x, path) => {
    if (path.has(x) || !names.includes(x)) throw Error('新的前置依赖不存在或造成循环。')
    if (seen.has(x)) return
    const a = rows[names.indexOf(x)]
    const dependencies = new Set([
      ...(a.needs || []).map((i) => names[i - 1]),
      ...names.filter((_, i) => a.after?.includes(rows[i].role)),
      ...[...(j.restart?.changes || []).map((x) => ({ ...x, mode: 'adjust' })), ...(j.dialogue || [])]
        .filter((m) => m.mode === 'adjust' && m.branch === x && !['failed', 'canceled'].includes(m.status))
        .flatMap((m) => m.needsBranches || []),
      ...(x === b ? needs : []),
    ])
    for (const dep of dependencies) visit(dep, new Set([...path, x]))
    seen.add(x)
  }
  visit(b, new Set())
  return { contract, needsBranches: [...new Set(needs)] }
}
function changes(j) {
  return [
    ...(j.restart?.changes || []),
    ...(j.dialogue || []).filter(
      (x) =>
        x.branch &&
        x.issuer &&
        x.mode === 'adjust' &&
        x.status === 'sent' &&
        (x.contract || x.needsBranches?.length),
    ),
  ]
}
export function amendedNeeds(j, branch) {
  return [
    ...new Set(
      changes(j)
        .filter((x) => x.branch === branch)
        .flatMap((x) => x.needsBranches || []),
    ),
  ]
}
export function amendments(j, branch) {
  const rows = changes(j)
    .filter((x) => parent(x.branch) === parent(branch))
    .slice(-12)
    .map((x) => [x.branch, x.contract, x.needsBranches])
  return rows.length
    ? '\n派工人更新的公开接口及新增前置分支，按顺序核对。旧分工不一致处按新版，在原授权和必验范围内执行，不代做其他分支。' +
        JSON.stringify(rows)
    : ''
}
