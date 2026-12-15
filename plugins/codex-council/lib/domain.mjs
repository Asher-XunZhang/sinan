import { restore } from './portable.mjs'
import { scopes, linkAction, undoLink, syncTeam } from './matrix.mjs'
import { score, inScope } from './relations.mjs'
import { learn, bookFor } from './practice.mjs'
import { applyPlan, rollback, seats, executive, validateSeats } from './governance.mjs'
import { realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, sep } from 'node:path'
import { templates, organization, uid } from './templates.mjs'

export function check(ok, message) {
  if (!ok) throw new Error(message)
}
export function item(list, id) {
  const found = list.find((x) => x.id === id)
  check(found, '找不到对应记录，请刷新页面。')
  return found
}
function str(value, max = 80, optional = false) {
  const s = typeof value === 'string' ? value.trim() : ''
  check(
    (optional || s) && s.length <= max && !s.includes('\0'),
    '请填写有效内容，最多 ' + max + ' 个字符。',
  )
  return s
}
function range(i, lo, hi) {
  check(Number.isSafeInteger(i) && i >= lo && i <= hi, '数值范围为 ' + lo + ' 至 ' + hi)
  return i
}
export function seed(models) {
  return {
    version: 1,
    seq: 0,
    orgs: [organization('星河科技', 'company', models)],
    projects: [],
    jobs: [],
    events: [],
  }
}
export const pending = (j) => ['queued', 'running', 'stopping', 'interrupted'].includes(j.status)
export const overlap = (a, b) => !!a && !!b && (a === b || a.startsWith(b + sep) || b.startsWith(a + sep))

export function log(s, o, message, extra = {}) {
  const event = { id: uid(), org: o.id, at: Date.now(), message, ...extra }
  s.events.unshift(event)
  return event
}
export function chain(o, id) {
  const result = []
  while (id) {
    check(!result.some((r) => r.id === id), '不能把上级调到自己的下属名下。')
    const r = item(o.roles, id)
    result.push(r)
    id = r.parent
  }
  return result
}
function validMove(o, id, to) {
  const r = item(o.roles, id)
  check(r.parent, '最高负责人没有上级。')
  check(to && !chain(o, to).includes(r), '不能向自己或下属汇报。')
  check(r.parent !== to, '已经是当前上级。')
}
function move(s, o, id, to, source = '手动', extra = {}) {
  validMove(o, id, to)
  const r = item(o.roles, id),
    from = r.parent
  const message = `${r.title} 从「${item(o.roles, from).title}」转至「${item(o.roles, to).title}」`
  r.parent = to
  r.pos = null
  o.rev++
  const event = log(s, o, message, { source, from, to, role: id, ...extra })
  r.lastMove = event.id
}
function addJob(s, o, fields) {
  check(s.jobs.filter((j) => pending(j)).length < 200, '队列已满，请先处理存量任务。')
  const job = { id: uid(), org: o.id, status: 'queued', created: Date.now(), steps: [], ...fields }
  s.jobs.unshift(job)
  return job
}
function dispatch(s, o, p, goal, owner, source, opts = {}) {
  const deadline = opts.deadline || null
  check(
    !deadline || (Number.isSafeInteger(deadline) && deadline > Date.now() && deadline < 8640000000000000),
    '截止时间应晚于当前时间。',
  )
  if (owner !== 'auto') item(o.roles, owner)
  return addJob(s, o, {
    kind: 'work',
    project: p.id,
    directory: p.directory,
    projectName: p.name,
    goal: str(goal, 4000),
    owner,
    source,
    write: p.write,
    review: p.review,
    priority: range(opts.priority ?? p.priority ?? 1, 0, 2),
    deadline,
    blocking: !!opts.blocking,
  })
}
function audit(s, o, manual, goal) {
  check(!s.jobs.some((j) => j.org === o.id && j.kind === 'audit' && pending(j)), '组织复盘已在队列中。')
  check(seats(o).length >= 2, '请先设置至少两位决策者。')
  o.lastCheck = o.count
  return addJob(s, o, {
    kind: 'audit',
    goal: str(goal || '评估近期交付、人员配置和组织关系，必要时重组。', 4000),
    owner: executive(o).id,
    write: false,
    source: manual ? '手动' : '周期',
    mode: o.policy.mode === 'off' ? 'suggest' : o.policy.mode,
    revision: o.rev,
  })
}
function project(s, o, a) {
  const old = a.id ? item(s.projects, a.id) : null
  const binding = !old && a.binding ? item(o.bindings || [], a.binding) : null
  if (binding) {
    a = { ...binding, ...a }
    o.bindings = o.bindings.filter((x) => x.id !== binding.id)
  }
  if (old) {
    check(old.org === o.id, '组织不匹配。')
    check(!s.jobs.some((j) => j.project === old.id && pending(j)), '请等当前任务结束或取消后再修改项目。')
  }
  const input = str(a.directory, 2048)
  check(isAbsolute(input), '请使用本机绝对路径。')
  const directory = realpathSync(input)
  check(directory !== dirname(directory) && statSync(directory).isDirectory(), '需要一个具体项目目录。')
  const owner = !a.owner || a.owner === 'auto' ? 'auto' : item(o.roles, a.owner).id
  const interval = range(a.interval ?? 0, 0, 525600)
  check(!interval || interval >= 15, '周期最短为 15 分钟。')
  const review = a.review || 'parent'
  if (!['parent', 'none'].includes(review)) item(o.roles, review)
  check(review !== owner, '执行人不能独立复核自己的工作。')
  const p = {
    id: old?.id || binding?.id || uid(),
    org: o.id,
    directory,
    owner,
    shared: a.shared ?? old?.shared ?? true,
    manager: a.manager === undefined ? old?.manager || null : a.manager || null,
    priority: range(a.priority ?? old?.priority ?? 1, 0, 2),
    name: str(a.name),
    goal: str(a.goal, 4000),
    write: a.write === true,
    review,
    interval,
    paused: !!a.paused,
    next: interval ? Date.now() + interval * 60000 : null,
  }
  if (old) {
    check(old.directory === directory, '更换目录请新建项目，避免混用历史记录。')
    Object.assign(old, p)
  } else s.projects.push(p)
  syncTeam(o, p, a.members, scopes(s, o))
  return p
}

// All mutations run against an isolated draft. The store commits only a successful return.
export function change(s, a, models) {
  if (a.type === 'importOrg') return restore(s, a.bundle)
  if (a.type === 'createOrg') {
    check(Object.hasOwn(templates, a.template), '请选择组织模板。')
    const o = organization(str(a.name), a.template, models)
    s.orgs.push(o)
    log(s, o, '创建组织「' + o.name + '」')
    return o.id
  }
  const o = item(s.orgs, a.org)
  check(a.rev === o.rev, '组织配置已更新，请刷新页面后重新操作。')
  const role = (id) => item(o.roles, id)
  const own = (list) => {
    const v = item(list, a.id)
    check(v.org === o.id, '组织不匹配。')
    return v
  }
  switch (a.type) {
    case 'rename':
      o.name = str(a.name)
      o.rev++
      break
    case 'link':
    case 'unlink':
      return linkAction(s, o, a)
    case 'move':
      move(s, o, a.id, a.parent)
      break
    case 'position': {
      const r = role(a.id)
      r.pos = { x: range(Math.round(a.x), -100000, 100000), y: range(Math.round(a.y), -100000, 100000) }
      break
    }
    case 'layout':
      for (const r of o.roles) delete r.pos
      break
    case 'role': {
      const existing = !!a.id
      const r = existing ? role(a.id) : { id: uid(), face: o.roles.length % 10, parent: role(a.parent).id }
      const title = str(a.title, 36)
      check(!o.roles.some((x) => x.id !== r.id && x.title === title), '该角色名称已存在。')
      if (existing && r.parent !== a.parent) move(s, o, r.id, a.parent)
      const effort = str(a.effort, 24, true),
        model = str(a.model, 100, true)
      check(!model || /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(model), '请填写有效的模型 ID。')
      const known = models.find((m) => m.name === model)
      check(
        !effort ||
          (known
            ? known.levels
            : ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
          ).includes(effort),
        '请选择模型支持的推理档位。',
      )
      Object.assign(r, {
        title,
        duty: str(a.duty, 2000),
        model,
        effort,
        pinned: !r.parent || !!a.pinned,
        voter: !!r.parent && !!a.voter,
      })
      if (!existing) o.roles.push(r)
      validateSeats(o)
      o.rev++
      log(s, o, (existing ? '更新' : '新增') + '角色「' + title + '」')
      return r.id
    }
    case 'removeRole': {
      const r = role(a.id)
      check(r.parent && !o.roles.some((x) => x.parent === r.id), '不能移除最高负责人，请先转移下属。')
      check(
        !o.links.some((l) => l.source === r.id || l.target === r.id) &&
          !scopes(s, o).some((p) => p.owner === r.id || p.review === r.id || p.manager === r.id) &&
          !s.jobs.some((j) => pending(j) && (j.owner === r.id || j.snapshot?.some((x) => x.id === r.id))),
        '请先解除关联关系，或移交项目和在途任务。',
      )
      o.roles = o.roles.filter((x) => x.id !== r.id)
      validateSeats(o)
      o.rev++
      log(s, o, '移除角色「' + r.title + '」')
      break
    }
    case 'method': {
      const book = bookFor(o, role(a.id))
      check(book, '当前岗位没有手册。')
      const method = item(book.methods, a.method)
      method.disabled = !!a.disabled
      const previous = book.methods.find((m) => m.id === method.previous)
      if (previous && method.disabled && previous.replacedBy === method.id) delete previous.replacedBy
      if (previous && !method.disabled && !previous.replacedBy) previous.replacedBy = method.id
      if (!method.disabled) method.streak = 0
      break
    }
    case 'policy': {
      check(['off', 'suggest', 'auto'].includes(a.mode), '请选择调整方式。')
      o.policy = { mode: a.mode, every: range(a.every, 1, 100) }
      validateSeats(o)
      o.lastCheck = o.count
      o.rev++
      log(s, o, '更新组织复盘设置 · ' + { off: '关闭', suggest: '只提建议', auto: '自动调整' }[a.mode])
      break
    }
    case 'project': {
      const p = project(s, o, a)
      o.rev++
      log(s, o, (a.id ? '更新' : '接入') + '项目「' + p.name + '」')
      return p.id
    }
    case 'pause': {
      const p = own(s.projects)
      p.paused = !p.paused
      p.next = p.interval ? Date.now() + p.interval * 60000 : null
      if (p.paused)
        for (const j of s.jobs)
          if (j.project === p.id && j.status === 'queued' && j.source === '周期') {
            j.status = 'canceled'
            j.ended = Date.now()
          }
      o.rev++
      break
    }
    case 'archive': {
      const p = own(s.projects)
      check(!s.jobs.some((j) => j.project === p.id && pending(j)), '仍有任务，请先取消或等待完成。')
      o.links = o.links.filter((l) => l.project !== p.id)
      s.projects = s.projects.filter((x) => x.id !== p.id)
      o.rev++
      log(s, o, '移除项目「' + p.name + '」')
      break
    }
    case 'run': {
      const p = own(s.projects)
      check(a.owner !== p.review, '复核人不能同时执行。')
      return dispatch(s, o, p, a.goal || p.goal, a.owner || p.owner, '手动', a).id
    }
    case 'study': {
      check(
        Array.isArray(a.threads) && a.threads.length >= 1 && a.threads.length <= 4,
        '请选 1 到 4 条对话。',
      )
      const threads = a.threads.map((t) => {
        check(typeof t.id === 'string' && /^[a-f0-9-]{36}$/i.test(t.id), '对话标识无效。')
        return { id: t.id, title: str(t.title, 100) }
      })
      check(new Set(threads.map((t) => t.id)).size === threads.length, '同一对话不能重复选择。')
      const last = o.lastCheck
      const j = audit(s, o, true, a.goal || '根据已选对话审议组织分工与岗位方法。')
      o.lastCheck = last
      j.source = '对话复盘'
      j.mode = 'suggest'
      j.study = { threads, project: a.project || null }
      if (a.project) check(item(s.projects, a.project).org === o.id, '项目不属于当前组织。')
      return j.id
    }
    case 'audit':
      return audit(s, o, true, a.goal).id
    case 'cancel': {
      const j = own(s.jobs)
      check(['queued', 'running'].includes(j.status), '当前任务无法取消。')
      j.status = j.status === 'running' ? 'stopping' : 'canceled'
      if (j.status === 'canceled') j.ended = Date.now()
      break
    }
    case 'resolve': {
      const j = own(s.jobs)
      check(j.status === 'interrupted', '任务未中断。')
      j.status = 'canceled'
      j.ended = Date.now()
      break
    }
    case 'decide': {
      const e = own(s.events)
      check(e.proposal === 'pending', '建议已处理。')
      if (a.accept) {
        check(e.revision === o.rev, '组织已变化，请重新复盘。')
        applyPlan(s, o, e)
      }
      e.proposal = a.accept ? 'accepted' : 'declined'
      break
    }
    case 'undo': {
      const e = own(s.events)
      if (e.linkEdit) return undoLink(s, o, e)
      if (e.plan) {
        rollback(s, o, e)
        break
      }
      check(e.from && role(e.role).lastMove === e.id && !e.undone, '该角色已发生其他调整。')
      move(s, o, e.role, e.from, '撤销')
      e.undone = true
      break
    }
    default:
      throw Error('未知请求。')
  }
}
export function due(s, now) {
  return s.projects.filter(
    (p) =>
      p.interval && !p.paused && p.next <= now && !s.jobs.some((j) => j.project === p.id && pending(j)),
  )
}
export function schedule(s, now) {
  for (const p of due(s, now)) {
    if (s.jobs.filter(pending).length >= 200) break
    dispatch(s, item(s.orgs, p.org), p, p.goal, p.owner, '周期')
    p.next = now + p.interval * 60000
  }
}
export function nextJob(s, now = Date.now()) {
  const busy = s.jobs.filter((j) => ['running', 'stopping', 'interrupted'].includes(j.status))
  if (busy.filter((x) => x.status !== 'interrupted').length >= 2) return
  const barriers = new Set(),
    candidates = []
  for (const j of [...s.jobs].reverse()) {
    if (j.status !== 'queued' || barriers.has(j.org)) continue
    if (j.kind === 'audit') {
      barriers.add(j.org)
      if (candidates.some((x) => x.org === j.org)) continue
    }
    if (
      !busy.some(
        (b) =>
          overlap(b.directory, j.directory) ||
          (b.org === j.org && (j.kind === 'audit' || b.kind === 'audit' || b.status === 'interrupted')),
      )
    )
      candidates.push(j)
  }
  return candidates.sort((a, b) => score(b, now) - score(a, now))[0]?.id
}
export function claim(s, id) {
  const j = item(s.jobs, id),
    o = item(s.orgs, j.org)
  check(j.status === 'queued', '重复领取。')
  Object.assign(j, { status: 'running', started: Date.now(), snapshot: structuredClone(o.roles) })
  if (j.kind === 'work') {
    const p = item(s.projects, j.project)
    j.manager = p.manager || null
    j.links = structuredClone(o.links.filter((l) => inScope(l, p, j.started)))
  }
  return j
}
export function finish(s, id, status, message) {
  const j = item(s.jobs, id)
  if (!['running', 'stopping'].includes(j.status)) return
  j.status = j.status === 'stopping' ? 'canceled' : status
  j.ended = Date.now()
  j.message = message?.slice(-2000)
  delete j.pid
  learn(s, j)
  delete j.snapshot
  const o = item(s.orgs, j.org)
  if (j.kind === 'work' && ['done', 'blocked'].includes(j.status)) {
    o.count++
    if (
      o.policy.mode !== 'off' &&
      o.count - o.lastCheck >= o.policy.every &&
      !s.jobs.some((x) => x.org === o.id && x.kind === 'audit' && pending(x)) &&
      s.jobs.filter(pending).length < 200
    )
      audit(s, o, false)
  }
}
export function trim(s) {
  for (const o of s.orgs) {
    if (o.undo && o.undo.rev !== o.rev) delete o.undo
    const retained = new Set([...o.roles, ...(o.undo?.roles || [])].map((r) => r.id))
    for (const id of Object.keys(o.books || {})) if (!retained.has(id)) delete o.books[id]
    if (o.retired.length > 300 && !o.undo) o.retired = o.retired.slice(-300)
  }
  const counts = new Map()
  for (const key of ['events', 'jobs']) {
    counts.clear()
    s[key] = s[key].filter((x) => {
      const n = (counts.get(x.org) || 0) + 1
      counts.set(x.org, n)
      return n <= (key === 'events' ? 300 : 120) || pending(x)
    })
  }
}
