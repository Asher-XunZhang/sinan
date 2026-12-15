import { uid } from './templates.mjs'
import { check, item, log } from './domain.mjs'
import { alive, edgesKey, types, teamFor, relationError, refreshTree } from './relations.mjs'

export const scopes = (s, o) => [...s.projects.filter((p) => p.org === o.id), ...(o.bindings || [])]
export function validateMatrix(o, projects) {
  refreshTree(o)
  const seen = new Set()
  for (const l of o.links || []) {
    check(Object.hasOwn(types, l.kind), '关系类型无效。')
    const source = item(o.roles, l.source)
    const target = item(o.roles, l.target)
    check(l.source !== l.target, '关系两端必须是不同角色。')
    if (l.kind === 'manage') check(source.parent && target.parent, '最高负责人不能参与额外的项目管理关系。')
    const error = relationError(l.kind, source, target)
    check(!error || !alive(l), error)
    check(
      l.until == null || (Number.isSafeInteger(l.until) && l.until > 0 && l.until < 8640000000000000),
      '结束时间无效。',
    )
    const p = l.project ? item(projects, l.project) : null
    if (l.kind === 'manage') {
      check(!p?.manager || p.manager === l.source, '旧项目限制了负责人，请先切换到逐级派工。')
    }
    const key = edgesKey(l)
    check(!seen.has(key), '这条关系已存在，可点击已有连线修改。')
    seen.add(key)
  }
  for (const p of projects) {
    if (!p.manager) continue
    check(item(o.roles, p.manager).parent, 'CEO 已是默认派工人，项目负责人请选择其他角色。')
    check(
      p.manager !== p.owner && p.manager !== p.review,
      '项目负责人不可执行自己的任务或兼任指定技术复核人。',
    )
  }
}
function describe(o, projects, l) {
  return (
    types[l.kind].name +
    ' · ' +
    item(o.roles, l.source).title +
    (l.kind === 'peer' ? ' ↔ ' : ' → ') +
    item(o.roles, l.target).title +
    ' · ' +
    (l.project ? item(projects, l.project).name : '通用')
  )
}
export function linkAction(s, o, a) {
  const projects = scopes(s, o)
  const old = a.id ? item(o.links, a.id) : null
  let next
  if (a.type === 'unlink') {
    check(old, '请选择已有关系。')
    o.links = o.links.filter((l) => l.id !== old.id)
  } else {
    const issue = relationError(a.kind, item(o.roles, a.source), item(o.roles, a.target))
    check(!issue, issue)
    check(!a.until || a.until > Date.now(), '请设置未来的结束时间。')
    next = {
      id: old?.id || uid(),
      kind: a.kind,
      source: a.source,
      target: a.target,
      project: a.project || null,
      until: a.until || null,
    }
    o.links = o.links.filter((l) => l.id !== old?.id)
    o.links.push(next)
  }
  validateMatrix(o, projects)
  o.rev++
  log(s, o, (next ? (old ? '修改' : '新增') : '解除') + describe(o, projects, next || old), {
    linkEdit: true,
    before: old,
    after: next || null,
    revision: o.rev,
  })
  return next?.id
}
export function undoLink(s, o, event) {
  check(event.revision === o.rev && !event.undone, '关系已更新，请直接编辑当前关系。')
  if (event.after) o.links = o.links.filter((l) => l.id !== event.after.id)
  if (event.before) o.links.push(structuredClone(event.before))
  validateMatrix(o, scopes(s, o))
  event.undone = true
  o.rev++
  log(s, o, '撤销 · ' + event.message)
}
export function syncTeam(o, p, members, projects) {
  const scoped = (l) => l.kind === 'manage' && l.project === p.id
  o.links = o.links.filter(
    (l) => !p.manager || !scoped(l) || (p.manager === l.source && (!members || members.includes(l.target))),
  )
  if (p.manager && members) {
    check(Array.isArray(members), '请提供项目成员。')
    for (const id of new Set(members)) {
      const existing = o.links.find((l) => scoped(l) && l.target === id)
      if (existing && !alive(existing)) existing.until = null
      if (!existing) {
        const issue = relationError('manage', item(o.roles, p.manager), item(o.roles, id))
        check(!issue, issue)
        o.links.push({
          id: uid(),
          source: p.manager,
          target: id,
          kind: 'manage',
          project: p.id,
          until: null,
        })
      }
    }
  }
  validateMatrix(o, projects)
  if (p.manager) {
    const team = teamFor(o.links, p).filter((id) => id !== p.review)
    check(team.length > 0, '请为负责人分配可执行任务的成员。')
    check(p.owner === 'auto' || team.includes(p.owner), '固定执行人须属于项目团队。')
  }
}

// Explicit deltas use existing link IDs for removals and proposal-local role IDs for additions.
export function restructure(o, roles, projects, ids, transfer, ops, changes) {
  const removals = new Set()
  for (const op of ops) {
    check(op.op === 'remove' || op.op === 'add', '关系调整操作无效。')
    if (op.op !== 'remove') continue
    const old = item(o.links, op.id)
    check(
      !o.roles.some((r) => r.pinned && (r.id === old.source || r.id === old.target)),
      '关系涉及锁定角色。',
    )
    removals.add(old.id)
    changes.push('解除' + describe(o, projects, old))
  }
  const links = []
  for (const l of o.links) {
    if (removals.has(l.id)) continue
    const source = transfer(l.source),
      target = transfer(l.target)
    if (source === target) continue
    const v = { ...l, source, target }
    if (links.some((x) => edgesKey(x) === edgesKey(v))) continue
    links.push(v)
  }
  for (const op of ops.filter((op) => op.op === 'add')) {
    const source = ids.get(op.source),
      target = ids.get(op.target)
    check(!roles.some((r) => r.pinned && (r.id === source || r.id === target)), '关系涉及锁定角色。')
    const v = { id: uid(), source, target, kind: op.kind, project: op.project || null, until: null }
    check(Object.hasOwn(types, v.kind), '提案包含未知关系。')
    links.push(v)
    changes.push('新增' + describe({ roles }, projects, v))
  }
  validateMatrix({ roles, links }, projects)
  for (const p of projects)
    if (p.manager && !p.detached) {
      const team = teamFor(links, p).filter((id) => id !== p.review)
      check(team.length && (p.owner === 'auto' || team.includes(p.owner)), '决议会使项目失去可用执行人。')
    }
  return links
}
