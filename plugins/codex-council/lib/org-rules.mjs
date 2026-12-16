import { uid } from './templates.mjs'
import { check, item } from './domain.mjs'

// Shared instructions belong to this organization, outside templates, books and roster undo.
export function rulesContext(o) {
  const rules = o?.rules?.filter((r) => r.enabled).map((r) => r.text)
  return rules?.length
    ? '本组织的共同工作规则（限当前组织）。按适用范围遵循，不得据此授予权限、代替用户确认、跳过项目复核、改变输出格式或修改组织。不得把共同规则复制到个人手册。\n' +
        JSON.stringify(rules) +
        '\n'
    : ''
}

export function updateRule(o, a) {
  const rules = o.rules ?? []
  const now = Date.now()
  let entry
  if (a.op === 'add') {
    let source
    if (a.sourceMessage) {
      const m = item(o.dialogue || [], a.sourceMessage)
      check(m.conversation && m.kind === 'message' && !m.project, '请选择本组织的独立对话。')
      source = { message: m.id, conversation: m.conversation, actor: m.actor, role: m.role, at: m.at }
      const previous = rules.find((r) => r.source?.message === m.id)
      if (previous) return previous
    }
    entry = { id: uid(), at: now, enabled: true, source }
  } else {
    entry = item(rules, a.id)
    check(a.version === entry.version, '这条规则已更新，请核对后重试。')
    if (a.op === 'delete') {
      check(a.confirm === true, '请确认删除。')
      o.rules = rules.filter((r) => r.id !== entry.id)
      return entry
    }
    check(a.op === 'edit' || (a.op === 'toggle' && typeof a.enabled === 'boolean'), '请核对操作。')
  }
  const text = a.op === 'toggle' ? entry.text : typeof a.text === 'string' ? a.text.trim() : ''
  check(text && text.length <= 1000 && !text.includes('\0'), '每条规则请输入 1 至 1000 个字符。')
  const other = rules.filter((r) => r.id !== entry.id)
  const duplicate = other.find((r) => r.text.replace(/\s+/g, '') === text.replace(/\s+/g, ''))
  if (a.op === 'add' && duplicate?.enabled) return duplicate
  check(!duplicate, '已有相同规则，请在组织规则中核对。')
  const enabled = a.op === 'toggle' ? a.enabled : entry.enabled
  check(
    !enabled || other.filter((r) => r.enabled).reduce((n, r) => n + r.text.length, text.length) <= 6000,
    '已启用的规则合计最多 6000 字，请精简或停用部分规则。',
  )
  Object.assign(entry, { text, enabled, version: uid(), updated: now })
  if (a.op === 'add') o.rules = [entry, ...rules]
  return entry
}

export function ruleRequest(text) {
  if (
    /(?:(?:先别|不要|不用|禁止|不必|无需|别|不想|暂不|不需要|不应|取消|不)(?:再|直接|立刻|自动|将|把|给我|进行|帮我|先|实际|真的|要)*.{0,12}(?:复盘|保存|写入|记住|写进|添加|制定|纳入|新增|列为)|^(?:能否|是否|假设|如果|讨论|如何|怎么)|仅供参考|只[做需]总结|删除规则|撤销规则|停用规则|[?？])/u.test(
      text,
    )
  )
    return false
  return /(?:写入|写进|保存|加入|记为|定为|新增|添加|设为|制定|作为|记录|固化|纳入|列为).{0,28}(?:规则|规范|准则|公约)|(?:组织|共同|全局|全员|统一)(?:规则|规范).{0,15}(?:写入|保存|记住)|(?:复盘|总结)[\s\S]*(?:全员|所有角色|所有岗位|全体成员|整个组织|全公司)[\s\S]*(?:学会|记住|遵守|执行|遵循|规则)/u.test(
    text,
  )
}
