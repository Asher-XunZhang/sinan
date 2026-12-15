// Shared by UI and runner. Direction is always provider -> recipient, except symmetric peer links.
export const types = {
  manage: { name: '项目管理', color: '#356cda', hint: '收到上级任务后，可跨部门向该成员下发工作并验收。' },
  delegate: {
    name: '任务委派',
    color: '#9a57cd',
    hint: '允许在指定范围内向该岗位委派，不得回派给当前任务的上级。',
  },
  mentor: { name: '技术指导', color: '#a56519', hint: '执行前只读提供技术建议和检查方法。' },
  peer: { name: '平级协作', color: '#178799', hint: '任一方执行时，另一方给出协作建议，双方不互相派工。' },
  review: { name: '技术复核', color: '#7260c9', hint: '在项目原有复核之外独立核验交付和可复用方法。' },
  audit: { name: '监督审计', color: '#ce5362', hint: '交付后只读检查风险和证据，可阻止通过。' },
}
export const alive = (l, now = Date.now()) => !l.until || l.until > now
export const inScope = (l, p, now = Date.now()) =>
  alive(l, now) &&
  (!l.project || l.project === p.id) &&
  (l.kind !== 'manage' || ((!p.manager || l.source === p.manager) && (l.project || p.shared !== false)))
export function teamFor(links, p, now = Date.now()) {
  return [...new Set(links.filter((l) => l.kind === 'manage' && inScope(l, p, now)).map((l) => l.target))]
}
export function related(links, actor, kind) {
  const result = new Set()
  for (const l of links)
    if (l.kind === kind) {
      if (l.target === actor) result.add(l.source)
      if (l.source === actor && kind === 'peer') result.add(l.target)
    }
  return [...result]
}
export function edgesKey(l) {
  const pair = [l.source, l.target]
  if (l.kind === 'peer') pair.sort()
  return JSON.stringify([l.kind, l.project || null, ...pair])
}
export const priorityNames = ['低', '普通', '高']
export function score(j, now = Date.now()) {
  // Bounded urgency boost. Unbounded waiting time keeps older commitments moving.
  const left = j.deadline ? (j.deadline - now) / 60000 : Infinity
  return (
    30 * (j.priority ?? 1) +
    (j.blocking ? 25 : 0) +
    (left <= 0 ? 55 : left <= 60 ? 40 : left <= 1440 ? 15 : 0) +
    Math.max(0, now - j.created) / 60000
  )
}
