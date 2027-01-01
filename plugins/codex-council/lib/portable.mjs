import { reconcileOffice } from './prompt-lead.mjs'
import { materials, materialBundle, materialLimit } from './materials.mjs'
import { binding } from './agents.mjs'
import { approach, personal } from './methodology.mjs'
import { portablePolicy, timingFields } from './cadence.mjs'
import { homedir } from 'node:os'
import { mkdir, writeFile, readFile, realpath, stat } from 'node:fs/promises'
import { join, isAbsolute } from 'node:path'
import { uid, templates, currentOrgName, uniqueOrgName } from './templates.mjs'
import { loadTree, fillRanks, relationError } from './relations.mjs'
import { blueprint, parseYaml } from './blueprint.mjs'
import { stringify, parseDocument } from '../vendor/yaml.mjs'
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
  const roles = o.roles.map(
    ({
      id,
      title,
      department,
      parent,
      duty,
      face,
      pinned,
      voter,
      canManageRules,
      canManageOrg,
      canImproveResponse,
      agent,
      model,
      effort,
      pos,
    }) => {
      const book = bookFor(o, { id, duty })
      const allowed = (book?.methods || []).filter((m) => personal(o, [m.when, m.how, m.verify, m.avoid]))
      const methods = allowed.map((m) => ({
        id: m.id,
        phase: m.phase,
        when: m.when,
        avoid: m.avoid,
        trialPasses: m.trialPasses,
        how: m.how,
        verify: m.verify,
        good: m.good,
        bad: m.bad,
        verified: m.verified,
        streak: m.streak,
        disabled: !!m.disabled,
        candidate: !!m.candidate,
        crossProject: false,
        last: m.last,
        version: m.version || 1,
        previous: allowed.some((n) => n.id === m.previous) ? m.previous : undefined,
        replacedBy: allowed.some((n) => n.id === m.replacedBy) ? m.replacedBy : undefined,
        project:
          ['@organization', '@pending'].includes(m.project) || projects.some((p) => p.id === m.project)
            ? m.project
            : '@archived',
      }))
      return {
        id,
        title,
        ...(department && { department }),
        parent,
        duty,
        face,
        pinned,
        voter,
        canManageRules,
        canManageOrg,
        canImproveResponse,
        ...(agent ? { agent } : {}),
        model,
        effort,
        pos,
        methods,
        methodology: approach(o, { id, duty }) || undefined,
      }
    },
  )
  return {
    format,
    version: 1,
    created: new Date().toISOString(),
    name: o.name,
    template: o.template,
    policy: portablePolicy(o),
    ...(o.autoStructure === false ? { autoStructure: false } : {}),
    roles,
    projects,
    links: o.links,
  }
}

// A reusable template only includes permanent, organization-wide relationships.
// Removing a project manager may also change which pairs are peers.
export function templateFor(o) {
  const roles = o.roles.map(
    ({
      id,
      title,
      department,
      parent,
      duty,
      face,
      pinned,
      voter,
      canManageRules,
      canManageOrg,
      canImproveResponse,
      agent,
      model,
      effort,
    }) => ({
      id,
      title,
      ...(department && { department }),
      parent,
      duty,
      face,
      pinned,
      voter,
      canImproveResponse: !parent || !!canImproveResponse,
      canManageRules: canManageRules ?? !parent,
      canManageOrg: !parent || !!canManageOrg,
      ...(agent ? { agent } : {}),
      model,
      effort,
    }),
  )
  const byId = new Map(roles.map((r) => [r.id, r]))
  const valid = templateLinks(o)
  const data = {
    version: 1,
    name: o.name,
    roles: roles.map(({ id, rank, parent, ...r }) => ({
      title: r.title,
      parent: byId.get(parent)?.title ?? null,
      ...r,
    })),
    policy: portablePolicy(o, 'title'),
    links: valid.map((l) => ({
      kind: l.kind,
      source: byId.get(l.source).title,
      target: byId.get(l.target).title,
    })),
  }
  blueprint(data, [])
  return data
}

export function templateLinks(o) {
  const roles = o.roles.map(({ id, parent }) => ({ id, parent }))
  const byId = new Map(roles.map((r) => [r.id, r]))
  const general = o.links.filter((l) => !l.project && !l.until && !l.suspended)
  fillRanks(roles, general)
  return general.filter((l) => !relationError(l.kind, byId.get(l.source), byId.get(l.target)))
}

export function yamlText(data) {
  const full = data.format === format
  const hint = full
    ? '# 司南组织包。请在组织菜单中导入，项目目录需重新绑定。\n'
    : '# parent 填直属上级的角色名称。只有最高负责人填 null。\n# 层级由直属和项目管理关系自动计算。\n'
  const contents = hint + stringify(data, { lineWidth: 0, aliasDuplicateObjects: false })
  check(
    Buffer.byteLength(contents) <= (full ? 16 : 2) * 1024 * 1024,
    full ? '组织包过大。' : '模板超过 2 MB，请改用组织包。',
  )
  return contents
}

// Preview never creates a directory or writes a file.
export async function previewYaml(s, { org, template, output = 'template' }) {
  if (template !== undefined) {
    check(['company', 'government', 'dynasty', 'military'].includes(template), '请选择内置的组织示例。')
    return (
      s.settings?.templates?.[template] ??
      readFile(new URL('../templates/' + template + '.yaml', import.meta.url), 'utf8')
    )
  }
  check(['template', 'yaml'].includes(output), '请选择 YAML 格式。')
  return yamlText(output === 'template' ? templateFor(item(s.orgs, org)) : pack(s, org))
}

export async function destination(directory) {
  if (directory === undefined || directory === '') {
    const dir = join(homedir(), 'Downloads')
    await mkdir(dir, { recursive: true })
    return dir
  }
  check(
    typeof directory === 'string' &&
      directory.length <= 4096 &&
      isAbsolute(directory) &&
      !directory.includes('\0'),
    '请填写完整的导出目录路径。',
  )
  const dir = await realpath(directory)
  check((await stat(dir)).isDirectory(), '请选择文件夹作为导出目录。')
  return dir
}

export async function savePackage(
  s,
  { org, template, output = template ? 'template' : 'json', directory, source, keys },
  models,
) {
  check(['template', 'yaml', 'json', 'materials'].includes(output), '请选择组织模板或组织包。')
  const o = item(s.orgs, org)
  let name = o.name,
    contents
  if (output === 'materials') {
    check(
      template === undefined &&
        source === undefined &&
        Array.isArray(keys) &&
        keys.length &&
        keys.length <= 20000,
      '请选择 1 至 20000 条资料。',
    )
    const all = new Map(materials(o, s.projects, s.jobs).map((r) => [r.key, r]))
    check(
      new Set(keys).size === keys.length && keys.every((k) => all.has(k)),
      '导出范围有变化，请重新选择。',
    )
    contents = JSON.stringify(
      materialBundle(
        o,
        keys.map((k) => all.get(k)),
      ),
    )
    check(Buffer.byteLength(contents) <= materialLimit, '超过 16 MB，请按分类或搜索结果分批导出。')
  } else if (source !== undefined) {
    check(
      typeof source === 'string' && output !== 'json' && template === undefined,
      '请选择要导出的 YAML 内容。',
    )
    check(Buffer.byteLength(source) <= (output === 'template' ? 2 : 16) * 1024 * 1024, 'YAML 文件过大。')
    const value = parseYaml(source, parseDocument)
    if (output === 'template') name = blueprint(value, models).name || '组织模板'
    else {
      // Validate an edited package in isolation. No identifiers or records in s are changed.
      check(JSON.stringify(value).length <= 16 * 1024 * 1024, '组织包过大。')
      restore({ orgs: [], projects: [], jobs: [], events: [] }, value)
      name = value.name
    }
    contents = source
  } else if (output === 'json') {
    check(template === undefined, '示例仅支持 YAML 格式。')
    contents = JSON.stringify(pack(s, org))
    check(Buffer.byteLength(contents) <= 16 * 1024 * 1024, '组织包过大。')
  } else {
    check(template === undefined || output === 'template', '示例仅支持模板格式。')
    contents = await previewYaml(s, { org, template, output })
  }
  const safeName = Array.from(name.replace(/[\\/:*?"<>|\p{C}]/gu, '_'))
    .slice(0, 40)
    .join('')
  const stem = template ? 'sinan-' + template : '司南-' + safeName
  const extension = {
    template: '.yaml',
    yaml: '.sinan.yaml',
    json: '.sinan.json',
    materials: '.materials.json',
  }[output]
  try {
    const dir = await destination(directory)
    const file = join(dir, stem + '-' + uid() + extension)
    await writeFile(file, contents, { flag: 'wx', mode: 0o600 })
    return file
  } catch (error) {
    if (['EACCES', 'EPERM', 'EROFS'].includes(error.code))
      throw Error('无法写入此目录，请选择有写入权限的文件夹。')
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) throw Error('导出目录不存在，请选择已有文件夹。')
    throw error
  }
}
export function restore(s, b) {
  check(b?.format === format && b.version === 1, '请选择司南导出的 YAML 或 JSON 组织包，当前支持格式 1。')
  const role = idsFor(b.roles, 200),
    project = idsFor(b.projects, 10000),
    link = idsFor(b.links, 50000)
  check(
    Object.hasOwn(templates, b.template) && ['off', 'auto', 'suggest'].includes(b.policy?.mode),
    '组织模板或决策设置无效。',
  )
  const o = {
    id: uid(),
    name: uniqueOrgName(s.orgs, currentOrgName(b.template, string(b.name))),
    template: b.template,
    rev: 1,
    count: 0,
    lastCheck: 0,
    retired: [],
    books: {},
    policy: { mode: b.policy.mode, every: count(b.policy.every, 100) },
    ...(b.autoStructure === false ? { autoStructure: false } : {}),
  }
  check(o.policy.every > 0, '复盘周期无效。')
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
        avoid: m.avoid ? string(m.avoid, 280) : undefined,
        trialPasses: m.trialPasses == null ? undefined : count(m.trialPasses, 2),
        how: string(m.how, 280),
        verify: string(m.verify, 280),
        good: count(m.good),
        bad: count(m.bad),
        verified,
        streak: count(m.streak),
        last: count(m.last),
        disabled: !!m.disabled,
        candidate: !!m.candidate,
        crossProject: false,
        legacyShare: m.crossProject === true,
        version: count(m.version),
        previous: m.previous ? method(m.previous) : undefined,
        replacedBy: m.replacedBy ? method(m.replacedBy) : undefined,
      }
    })
    const methodology = r.methodology
      ? { text: string(r.methodology, 800), version: 1, updated: Date.now() }
      : undefined
    if (methods.length || methodology)
      o.books[id] = { duty, methods, methodology, runs: 0, seconds: 0, blocked: 0, history: [] }
    return {
      id,
      parent,
      title: string(r.title, 36),
      ...(r.department && { department: string(r.department, 36) }),
      duty,
      pos,
      face: count(r.face, 9),
      ...binding(r),
      model,
      effort,
      pinned: !parent || !!r.pinned,
      voter: !!parent && !!r.voter,
      canImproveResponse: !parent || r.canImproveResponse === true,
      canManageRules: r.canManageRules === undefined ? !parent : r.canManageRules === true,
      canManageOrg: r.canManageOrg === true,
    }
  })
  check(
    o.roles.filter((r) => !r.parent).length === 1 &&
      new Set(o.roles.map((r) => r.title)).size === o.roles.length,
    '需要唯一最高负责人和互不重复的岗位名称。',
  )
  for (const r of o.roles) chain(o, r.id)
  const timing = timingFields(b.policy, (id) =>
    o.roles.some((r) => r.id === role(id) && r.voter && r.parent),
  )
  if (timing.decider) timing.decider = role(timing.decider)
  Object.assign(o.policy, timing)
  validateSeats(o)
  o.bindings = b.projects.map((p) => {
    const owner = p.owner === 'auto' ? 'auto' : role(p.owner)
    const review = ['none', 'parent', 'adaptive'].includes(p.review) ? p.review : role(p.review)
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
    ...(l.kind === 'manage' && l.suspended ? { suspended: string(l.suspended, 280) } : {}),
  }))
  loadTree(o)
  validateMatrix(o, o.bindings)
  reconcileOffice(o)
  s.orgs.push(o)
  log(s, o, '导入组织「' + o.name + '」 · ' + o.roles.length + ' 个角色')
  return o.id
}
