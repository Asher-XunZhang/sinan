import { binding } from './agents.mjs'
import { timingFields } from './cadence.mjs'
import { edgesKey, types, fillRanks, relationError } from './relations.mjs'

function requireValue(ok, message) {
  if (!ok) throw Error(message)
}
function fields(value, allowed, label) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), label + '需要填写字段和值。')
  for (const key of Object.keys(value))
    requireValue(allowed.includes(key), label + '不支持字段「' + key.slice(0, 60) + '」。')
}
function text(value, max, label) {
  requireValue(
    typeof value === 'string' && value.trim() && value.length <= max && !value.includes('\0'),
    label + '应为 1 至 ' + max + ' 个字符的文本。',
  )
  return value.trim()
}
export function validateModel(model, effort, models) {
  requireValue(
    typeof model === 'string' &&
      model.length <= 100 &&
      (!model || /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(model)),
    '请填写有效的模型 ID。',
  )
  const known = models.find((m) => m.name === model)
  requireValue(
    effort === '' ||
      (known
        ? known.levels
        : ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
      ).includes(effort),
    '请选择模型支持的推理档位。',
  )
}

// Share strict parsing between the browser and the dependency-free installed service.
export function parseYaml(source, parseDocument) {
  const doc = parseDocument(source, { prettyErrors: false, stringKeys: true })
  const issue = doc.errors[0] || doc.warnings[0]
  if (issue) {
    const line = source.slice(0, issue.pos?.[0] || 0).split('\n').length
    throw Error('YAML 第 ' + line + ' 行附近格式有误。请检查缩进、冒号和重复字段。')
  }
  return doc.toJS({ maxAliasCount: 0 })
}

// Used by both the preview and the write path. Names refer only to this document.
export function blueprint(value, models) {
  fields(value, ['version', 'name', 'roles', 'links', 'policy'], '模板')
  const { version = 1, roles: rows, links = [], policy = {} } = value
  requireValue(version === 1, '模板版本 version 应为 1。')
  const name = value.name === undefined ? '' : text(value.name, 80, '组织名称')
  requireValue(Array.isArray(rows) && rows.length && rows.length <= 200, 'roles 需要列出 1 至 200 个角色。')
  const byName = new Map()
  const roles = rows.map((r, i) => {
    const label = '第 ' + (i + 1) + ' 个角色'
    fields(
      r,
      [
        'title',
        'department',
        'duty',
        'parent',
        'agent',
        'model',
        'effort',
        'face',
        'voter',
        'pinned',
        'canManageRules',
        'canManageOrg',
        'canImproveResponse',
      ],
      label,
    )
    const title = text(r.title, 36, label + '的名称')
    requireValue(!byName.has(title), '角色名称「' + title + '」重复。')
    const parent = r.parent == null ? null : text(r.parent, 36, title + '的直属上级')
    const duty = text(r.duty, 2000, title + '的职责')
    for (const flag of ['pinned', 'voter', 'canManageRules', 'canManageOrg', 'canImproveResponse'])
      requireValue(
        r[flag] === undefined || typeof r[flag] === 'boolean',
        title + ' 的 ' + flag + ' 只能是 true 或 false。',
      )
    requireValue(parent || (!r.voter && r.pinned !== false), '最高负责人必须锁定，且不参与表决。')
    requireValue(parent || r.canImproveResponse !== false, '最高负责人始终可以优化指令响应。')
    requireValue(parent || r.canManageOrg !== false, '最高负责人始终拥有架构管理权。')
    requireValue(
      r.face === undefined || (Number.isInteger(r.face) && r.face >= 0 && r.face <= 9),
      title + ' 的 face 应为 0 至 9 的整数。',
    )
    binding(r)
    validateModel(
      r.model === '@primary' || r.model === undefined ? '' : r.model,
      r.effort === undefined ? '' : r.effort,
      models,
    )
    const role = { ...r, title, parent, duty }
    if (r.department !== undefined) role.department = text(r.department, 36, title + '的部门名称')
    byName.set(title, role)
    return role
  })
  const roots = roles.filter((r) => !r.parent)
  requireValue(roots.length === 1, '需要且只能有一位最高负责人。请给其他角色填写 parent。')
  for (const role of roles) {
    const seen = new Set()
    for (let r = role; r.parent; r = byName.get(r.parent)) {
      requireValue(byName.has(r.parent), r.title + ' 的上级「' + r.parent + '」不存在。')
      requireValue(!seen.has(r), '「' + r.title + '」的汇报关系形成了循环。')
      seen.add(r)
    }
  }
  const ranked = roles.map((r) => ({ ...r, id: r.title }))
  requireValue(Array.isArray(links) && links.length <= 1000, 'links 应为列表，最多包含 1000 条关系。')
  fillRanks(ranked, links)
  const ranks = new Map(ranked.map((r) => [r.id, r]))
  fields(policy, ['mode', 'every', 'timing', 'decider'], 'policy')
  const { mode = 'off', every = 5 } = policy
  requireValue(
    ['off', 'suggest', 'auto'].includes(mode) && Number.isInteger(every) && every >= 1 && every <= 100,
    'policy.mode 应为 off、suggest 或 auto，every 应为 1 至 100 的整数。',
  )
  requireValue(
    mode === 'off' || roles.filter((r) => r.voter).length >= 2,
    '开启定期复盘需要至少两位参与表决的角色。',
  )
  const keys = new Set()
  for (const l of links) {
    fields(l, ['source', 'target', 'kind'], 'links 中的关系')
    requireValue(typeof l.kind === 'string' && Object.hasOwn(types, l.kind), '关系类型 kind 无效。')
    requireValue(
      byName.has(l.source) && byName.has(l.target) && l.source !== l.target,
      '关系两端必须是模板中的两个不同角色。',
    )
    const error = relationError(l.kind, ranks.get(l.source), ranks.get(l.target))
    requireValue(!error, error)
    const key = edgesKey(l)
    requireValue(!keys.has(key), '模板中有重复的角色关系。')
    keys.add(key)
  }
  const timing = timingFields(policy, (name) => byName.get(name)?.voter === true)
  return { name, roles, links, policy: { mode, every, ...timing } }
}
