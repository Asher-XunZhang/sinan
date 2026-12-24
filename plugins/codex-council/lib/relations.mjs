// Shared by UI and runner. Direction is always provider -> recipient, except symmetric peer links.
// The manager ID identifies a subtree. Its human-facing name is independent of that ID.
export function departmentName({ department, title }) {
  if (department) return department
  if (title === '参谋长') return '参谋部'
  const name = title.replace(/(部长|处长|局长|科长|组长|主任|经理|总监|主管|负责人)$/u, (suffix) =>
    ['部长', '处长', '局长', '科长', '组长'].includes(suffix) ? suffix[0] : '',
  )
  if (!name) return title + '团队'
  if (/(中心|办公室|工作室|事业群|团队|小组|部|处|局|科|组|省|院|室|委员会)$/u.test(name)) return name
  return name + (name === title ? '团队' : '部')
}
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
export const alive = (l, now = Date.now()) => !l.suspended && (!l.until || l.until > now)
// The caller chooses direction. Neither visual depth nor roster order grants authority.

export function rankError(source, target) {
  if (!target?.parent) return '最高负责人不能由其他角色管理。'
  if (source.id === target.id) return '不能向自己汇报。'
  return ''
}
export function wouldCycle(roles, source, target) {
  const byId = new Map(roles.map((r) => [r.id, r.parent]))
  for (let i = 0; source && i <= roles.length; i++, source = byId.get(source))
    if (source === target) return true
  return false
}
export function relationError(kind, source, target, roles) {
  if (!source || !target) return ''
  if (source.id === target.id) return '关系两端必须是不同角色。'
  if (!target.parent) return '最高负责人不能作为被管理或被调整的一方。'
  if (kind === 'manage' && !source.parent) return '最高负责人默认统筹，请选择其他项目负责人。'
  if (kind === 'parent' && target.parent === source.id) return '已经是当前上级。'
  if (roles && ['parent', 'manage', 'delegate'].includes(kind) && wouldCycle(roles, source.id, target.id))
    return '不能向自己的上级回派，关系将形成循环。'
  if (kind === 'peer' && source.rank !== target.rank) return '平级协作只适用于同级角色。'
  return ''
}

// An authority graph is checked per scope. A path in another project cannot close a cycle here.
function traverse(roles, edges, depth) {
  const next = new Map(roles.map((r) => [r.id, new Set()])),
    degree = new Map(roles.map((r) => [r.id, 0]))
  const root = roles.find((r) => r.parent === null)
  if (!root || roles.filter((r) => r.parent === null).length !== 1 || next.size !== roles.length)
    throw Error('需要唯一的最高负责人和互不重复的角色。')
  for (const { source, target } of edges) {
    if (!next.has(source) || !next.has(target)) throw Error('管理关系引用了不存在的角色。')
    if (target === root.id) throw Error('最高负责人不能由其他角色管理。')
    if (next.get(source).has(target)) continue
    next.get(source).add(target)
    degree.set(target, degree.get(target) + 1)
  }
  const queue = [root.id],
    levels = new Map([[root.id, 1]])
  for (let i = 0; i < queue.length; i++)
    for (const id of next.get(queue[i])) {
      degree.set(id, degree.get(id) - 1)
      if (!degree.get(id)) {
        queue.push(id)
        levels.set(id, levels.get(queue[i]) + 1)
      }
    }
  if (queue.length !== roles.length) throw Error('直属或项目派工关系形成了循环。')
  if (depth) for (const r of roles) r.rank = levels.get(r.id)
}
const commandEdge = (l) => ['manage', 'delegate'].includes(l.kind)
export function fillRanks(roles, links = [], now = Date.now()) {
  const tree = roles.filter((r) => r.parent !== null).map((r) => ({ source: r.parent, target: r.id }))
  traverse(roles, tree, true)
  const scoped = new Map(),
    common = []
  for (const l of links)
    if (l && commandEdge(l) && alive(l, now)) {
      if (!l.project) common.push(l)
      else {
        if (!scoped.has(l.project)) scoped.set(l.project, [])
        scoped.get(l.project).push(l)
      }
    }
  if (common.length) traverse(roles, [...tree, ...common])
  for (const edges of scoped.values()) traverse(roles, [...tree, ...common, ...edges])
}
export function refreshTree(o, now = Date.now()) {
  fillRanks(o.roles, o.links, now)
  delete o.rankExpiry
  for (const r of o.roles) r.canManageRules ??= !r.parent
  Object.assign(
    o.roles.find((r) => !r.parent),
    { canManageOrg: true, canImproveResponse: true },
  )
  const byId = new Map(o.roles.map((r) => [r.id, r]))
  for (const l of o.links) {
    if (commandEdge(l)) continue
    const error = relationError(l.kind, byId.get(l.source), byId.get(l.target))
    if (error) l.suspended = error
    else delete l.suspended
  }
}
// Preserve the original IDs and historical snapshots. Never silently enable a previously suspended grant.
export function loadTree(o) {
  fillRanks(o.roles)
  const accepted = []
  for (const l of o.links) {
    if (!commandEdge(l) || !alive(l)) continue
    try {
      const from = o.roles.find((r) => r.id === l.source),
        to = o.roles.find((r) => r.id === l.target)
      const issue = relationError(l.kind, from, to, o.roles)
      if (issue) {
        l.suspended = issue
        continue
      }
      fillRanks(o.roles, [...accepted, l])
      accepted.push(l)
    } catch {
      l.suspended = '旧派工关系存在循环或岗位失效，请重新设置。'
    }
  }
  refreshTree(o)
}
export const inScope = (l, p, now = Date.now()) =>
  alive(l, now) &&
  (!l.project || l.project === p.id) &&
  (l.kind !== 'manage' || ((!p.manager || l.source === p.manager) && (l.project || p.shared !== false)))
export function teamFor(links, p, now = Date.now()) {
  return [...new Set(links.filter((l) => l.kind === 'manage' && inScope(l, p, now)).map((l) => l.target))]
}
// A new project task is assigned on the user's behalf. Existing work keeps its own delegation rules.
export function executors(o, p, now = Date.now()) {
  if (!p || p.org !== o.id) return []
  const members = p.manager && new Set(teamFor(o.links, p, now))
  return o.roles.filter(
    (r) =>
      r.id !== p.review &&
      (!members ||
        (members.has(r.id) &&
          p.manager !== r.id &&
          !(p.review === 'parent' && r.parent === p.manager) &&
          !o.links.some(
            (l) => l.kind === 'review' && l.source === p.manager && l.target === r.id && inScope(l, p, now),
          ))),
  )
}
// The original project is a destination, never an authorization snapshot.
export function continuationProject(o, j, actor, projects) {
  if (
    j?.kind !== 'work' ||
    j.org !== o.id ||
    (!['done', 'blocked', 'failed', 'canceled'].includes(j.status) &&
      !(j.status === 'running' && ['done', 'blocked'].includes(j.outcome))) ||
    !o.roles.some((r) => r.id === actor)
  )
    return
  const project = projects.find((p) => p.id === j.project && p.directory === j.directory)
  if (executors(o, project).length) return project
}

// An explicitly managed project already has its own scheduler. Never widen
// its member list through the conversation intake.
export function teamCandidates(o, p, lead, now = Date.now()) {
  if (!p || p.manager || p.org !== o.id) return []
  const edges = o.links.filter(
    (l) => l.source === lead && ['manage', 'delegate'].includes(l.kind) && inScope(l, p, now),
  )
  return o.roles.filter(
    (r) =>
      r.parent &&
      r.id !== lead &&
      r.id !== p.review &&
      (r.parent === lead || edges.some((l) => l.target === r.id)),
  )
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

// A missing flag is the pre-permission format. The chief can explicitly delegate away this right.
export const mayEditRules = (role) => !!role && (role.canManageRules ?? !role.parent) === true
export function ruleEditor(o) {
  return o.roles.find((r) => !r.parent && mayEditRules(r)) || o.roles.find(mayEditRules)
}
