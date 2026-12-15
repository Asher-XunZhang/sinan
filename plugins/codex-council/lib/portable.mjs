import { homedir } from 'node:os'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { uid, templates } from './templates.mjs'
import { chain, check, item, log } from './domain.mjs'
import { validateSeats } from './governance.mjs'
import { validateMatrix, scopes } from './matrix.mjs'
import { bookFor, focus } from './practice.mjs'

const format = 'sinan.organization'
const string = (v, max = 80, empty = false) => {
  check(
    typeof v === 'string' && v.length <= max && (empty || v.trim()) && !v.includes('\0'),
    '组织包中的文字字段无效。',
  )
  return v
}
const count = (n, max = Number.MAX_SAFE_INTEGER) => {
  check(Number.isSafeInteger(n) && n >= 0 && n <= max, '组织包中的数值无效。')
  return n
}
function idsFor(rows, max) {
  check(Array.isArray(rows) && rows.length <= max, '组织包的列表格式或数量无效。')
  const ids = new Map()
  for (const r of rows) {
    const id = string(r.id)
    check(/^[a-z0-9_-]+$/i.test(id) && !ids.has(id), '组织包中的编号重复或无效。')
    ids.set(id, uid())
  }
  return (id) => {
    check(ids.has(id), '组织包引用了不存在的角色、方法或项目。')
    return ids.get(id)
  }
}

// Project scopes survive migration. A path or a schedule must never travel with them.
export function pack(s, id) {
  const o = item(s.orgs, id)
  const projects = scopes(s, o).map(({ id, name, owner, review, manager, shared, priority }) => ({
    id,
    name,
    owner,
    review,
    manager,
    shared,
    priority,
  }))
  const roles = o.roles.map(({ id, title, parent, duty, face, pinned, voter, model, effort, pos }) => {
    const book = bookFor(o, { id, duty })
    const methods = (book?.methods || []).map((m) => ({
      id: m.id,
      phase: m.phase,
      when: m.when,
      how: m.how,
      verify: m.verify,
      good: m.good,
      bad: m.bad,
      verified: m.verified,
      streak: m.streak,
      disabled: !!m.disabled,
      candidate: !!m.candidate,
      crossProject: !!m.crossProject,
      last: m.last,
      version: m.version || 1,
      previous: book.methods.some((n) => n.id === m.previous) ? m.previous : undefined,
      replacedBy: m.replacedBy,
      project:
        ['@organization', '@pending'].includes(m.project) || projects.some((p) => p.id === m.project)
          ? m.project
          : '@archived',
    }))
    return { id, title, parent, duty, face, pinned, voter, model, effort, pos, methods }
  })
  return {
    format,
    version: 1,
    created: new Date().toISOString(),
    name: o.name,
    template: o.template,
    policy: o.policy,
    roles,
    projects,
    links: o.links,
  }
}

export async function savePackage(s, id) {
  const bundle = pack(s, id)
  const dir = join(homedir(), 'Downloads')
  await mkdir(dir, { recursive: true })
  const name = Array.from(bundle.name.replace(/[\\/:*?"<>|\p{C}]/gu, '_'))
    .slice(0, 40)
    .join('')
  const file = join(dir, '司南-' + name + '-' + uid() + '.sinan.json')
  const json = JSON.stringify(bundle)
  check(json.length <= 16 * 1024 * 1024, '组织包过大。')
  await writeFile(file, json, { flag: 'wx', mode: 0o600 })
  return file
}

export function restore(s, b) {
  check(b?.format === format && b.version === 1, '请选择司南导出的 .sinan.json 文件，当前支持格式 1。')
  const role = idsFor(b.roles, 200),
    project = idsFor(b.projects, 10000),
    link = idsFor(b.links, 50000)
  check(
    Object.hasOwn(templates, b.template) && ['off', 'auto', 'suggest'].includes(b.policy?.mode),
    '组织模板或决策设置无效。',
  )
  const name = string(b.name)
  const o = {
    id: uid(),
    name,
    template: b.template,
    rev: 1,
    count: 0,
    lastCheck: 0,
    retired: [],
    books: {},
    policy: { mode: b.policy.mode, every: count(b.policy.every, 100) },
  }
  check(o.policy.every > 0, '复盘周期无效。')
  for (let i = 2; s.orgs.some((x) => x.name === o.name); i++) o.name = name.slice(0, 66) + ' · 副本 ' + i
  o.roles = b.roles.map((r) => {
    const id = role(r.id),
      parent = r.parent == null ? null : role(r.parent),
      duty = string(r.duty, 2000)
    const model = string(r.model, 100, true),
      effort = string(r.effort, 24, true)
    check(/^[a-zA-Z0-9._:/-]*$/.test(model) && /^[a-zA-Z0-9_-]*$/.test(effort), '模型或档位无效。')
    const pos = r.pos ? { x: r.pos.x, y: r.pos.y } : null
    check(
      !pos || [pos.x, pos.y].every((n) => Number.isInteger(n) && Math.abs(n) <= 100000),
      '布局坐标无效。',
    )
    const method = idsFor(r.methods, 32)
    const methods = r.methods.map((m) => {
      check(Object.hasOwn(focus, m.phase), '岗位阶段无效。')
      const scope = ['@organization', '@pending', '@archived'].includes(m.project)
        ? m.project
        : project(m.project)
      const verified = count(m.verified)
      return {
        id: method(m.id),
        project: scope,
        phase: m.phase,
        when: string(m.when, 280),
        how: string(m.how, 280),
        verify: string(m.verify, 280),
        good: count(m.good),
        bad: count(m.bad),
        verified,
        streak: count(m.streak),
        last: count(m.last),
        disabled: !!m.disabled,
        candidate: !!m.candidate,
        crossProject: m.crossProject === true && verified >= 2 && m.phase === 'work',
        version: count(m.version),
        previous: m.previous ? method(m.previous) : undefined,
        replacedBy: m.replacedBy ? method(m.replacedBy) : undefined,
      }
    })
    if (methods.length) o.books[id] = { duty, methods, runs: 0, seconds: 0, blocked: 0, history: [] }
    return {
      id,
      parent,
      title: string(r.title, 36),
      duty,
      pos,
      face: count(r.face, 9),
      model,
      effort,
      pinned: !parent || !!r.pinned,
      voter: !!parent && !!r.voter,
    }
  })
  check(
    o.roles.filter((r) => !r.parent).length === 1 &&
      new Set(o.roles.map((r) => r.title)).size === o.roles.length,
    '需要唯一最高负责人和互不重复的岗位名称。',
  )
  for (const r of o.roles) chain(o, r.id)
  validateSeats(o)
  o.bindings = b.projects.map((p) => {
    const owner = p.owner === 'auto' ? 'auto' : role(p.owner)
    const review = ['none', 'parent'].includes(p.review) ? p.review : role(p.review)
    check(review !== owner, '项目复核人和执行人不能相同。')
    return {
      id: project(p.id),
      name: string(p.name),
      owner,
      review,
      manager: p.manager ? role(p.manager) : null,
      shared: p.shared !== false,
      priority: count(p.priority ?? 1, 2),
      detached: true,
    }
  })
  o.links = b.links.map((l) => ({
    id: link(l.id),
    kind: string(l.kind),
    source: role(l.source),
    target: role(l.target),
    project: l.project ? project(l.project) : null,
    until: l.until ?? null,
  }))
  validateMatrix(o, o.bindings)
  s.orgs.push(o)
  log(s, o, '导入组织「' + o.name + '」 · ' + o.roles.length + ' 个角色')
  return o.id
}
