// Shared projection for browsing and transferring saved material. Never export
// session handles, model inputs, file contents, permissions or executable jobs.
import { displayTitle } from './titles.mjs'

export const kinds = { methodology: '方法论', method: 'Skill', history: '复盘记录', dialogue: '角色对话' }
export const fields = {
  methodology: { text: '方法论' },
  method: { when: '适用场景', how: '操作方法', avoid: '避免事项', verify: '验证方法' },
  history: { lesson: '复盘心得', next: '下次行动', feedback: '结果与反馈' },
  dialogue: { text: '对话存档' },
}
const phases = {
  dispatch: '分工',
  review: '复核',
  work: '执行',
  coordinate: '协调',
  mentor: '指导',
  peer: '协作',
  accept: '验收',
  inspect: '审计',
  report: '汇报',
  vote: '表决',
  propose: '提案',
  reviewPlan: '选择复核人',
  delegate: '委派',
  respond: '回应',
  arbitrate: '裁决',
  negotiate: '协商',
  reflect: '复盘',
}
const labels = { '@organization': '组织内', '@pending': '未绑定项目', '@archived': '已归档' }
const text = (v) => (typeof v === 'string' ? v : '')
export const shelf = (kind) => (kind === 'methodology' || kind === 'method' ? 'book' : kind)
export const stageName = (key) => (Object.hasOwn(phases, key) ? phases[key] : key)
const copyFields = (kind, x) => Object.fromEntries(Object.keys(fields[kind]).map((k) => [k, text(x[k])]))
const transcript = (messages) =>
  messages
    .flatMap((m) => {
      const label = text(m.role) || '角色'
      const notes = (m.annotations || []).map((a) =>
        ['引用 · ' + a.text, a.annotation].filter(Boolean).join('\n'),
      )
      const message = [...notes, m.text, m.attachments?.length ? '〔附件〕' : ''].filter(Boolean).join('\n')
      return [
        message && (m.kind === 'notice' ? '通知' : m.kind === 'order' ? '指令' : '我') + ' · ' + message,
        typeof m.reply === 'string' && m.reply && label + ' · ' + m.reply,
      ].filter(Boolean)
    })
    .join('\n\n')

export function materials(o, projects, jobs) {
  const rows = [],
    names = new Map(projects.filter((p) => p.org === o.id).map((p) => [p.id, p.name]))
  const scope = (id) =>
    names.get(id) || (Object.hasOwn(labels, id) ? labels[id] : id ? '历史项目' : '岗位通用')
  const used = new Map()
  function add(kind, parts, group, title, data, ref, extra = {}) {
    const key = JSON.stringify([kind, ...parts])
    const n = used.get(key) || 0
    used.set(key, n + 1)
    // Independent records may share their display name, body and timestamp.
    // Only use the material or message ID, never an Agent session handle.
    const slot =
      kind === 'method' || kind === 'dialogue'
        ? ref.record.id
        : kind === 'history'
          ? String(ref.record.at || 0) + '-' + n
          : ref.actor
    rows.push({ key: key + '#' + n, slot, kind, group, title, data: copyFields(kind, data), ...extra, ref })
  }
  for (const r of o.roles) {
    const b = o.books?.[r.id]
    if (!b) continue
    const actor = r.id
    for (const [id, holder] of [['', b], ...Object.entries(b.projects || {})]) {
      const m = holder.methodology
      if (m)
        add(
          'methodology',
          [actor, id],
          r.title,
          scope(id),
          m,
          { actor, holder, book: b, record: m },
          { at: m.updated, version: m.version, project: id },
        )
    }
    for (const m of b.methods || []) {
      add(
        'method',
        [actor, m.id],
        r.title,
        [stageName(m.phase), scope(m.project)].filter(Boolean).join(' · '),
        m,
        { actor, book: b, record: m },
        { at: m.last, version: m.version, project: m.project, phase: m.phase },
      )
    }
    for (const h of b.history || []) {
      add(
        'history',
        [actor, h.job, h.phase, h.at],
        r.title,
        [stageName(h.phase), scope(h.project)].filter(Boolean).join(' · '),
        h.savedDetails || {
          ...h,
          feedback:
            h.feedback ||
            { done: '已完成', blocked: '受阻', canceled: '已取消' }[h.outcome] ||
            '未记录反馈',
        },
        { actor, book: b, record: h },
        { at: h.at, project: h.project },
      )
    }
  }
  function chat(messages, conversation, job) {
    const first = messages[0],
      last = messages.at(-1)
    const project = job?.project || first.project
    const title = job?.goal || first.shortTitle || displayTitle(first) || '早期对话'
    const saved = first.savedTranscript
    const content =
      saved && messages.findIndex((m) => m.id === saved.last) === saved.count - 1
        ? [saved.text, transcript(messages.slice(saved.count))].filter(Boolean).join('\n\n')
        : transcript(messages)
    add(
      'dialogue',
      [job?.id, conversation],
      project ? scope(project) : '独立对话',
      title,
      { text: content || '未记录文字消息' },
      { job, conversation, messages, record: first },
      { at: last.updated || last.at, project },
    )
  }
  const groups = new Map()
  for (const m of o.dialogue || []) {
    const id = m.conversation || 'legacy'
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(m)
  }
  for (const [id, list] of groups) chat(list, id)
  for (const job of jobs) if (job.org === o.id && job.dialogue?.length) chat(job.dialogue, undefined, job)
  for (const m of o.savedMaterials || [])
    rows.push({ ...m, key: 'copy/' + m.id, copy: true, ref: { record: m } })
  return rows
}

export function editRestriction(row) {
  if (row.kind !== 'method' || row.copy) return
  const { book, record } = row.ref
  if (
    record.disputed ||
    record.disabled ||
    record.replacedBy ||
    book.methods.some((m) => m.previous === record.id)
  )
    return '有争议、已停用、已替换或正在修订的技能不能直接修改。'
}

export function materialData(row) {
  const { kind, group, title, data, at, phase } = row
  return {
    kind,
    group,
    title,
    ...(row.slot ? { slot: row.slot } : {}),
    data: copyFields(kind, data),
    at: at || 0,
    phase: phase || '',
  }
}
export function materialBundle(o, rows) {
  return { format: 'sinan.materials', version: 1, organization: o.name, items: rows.map(materialData) }
}
export const materialLimit = 16 * 1024 * 1024
const validText = (s, max) => typeof s === 'string' && s.length <= max && !s.includes('\0')
export function editedData(kind, value) {
  if (
    typeof kind !== 'string' ||
    !Object.hasOwn(fields, kind) ||
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  )
    throw Error('资料内容无效。')
  const keys = Object.keys(fields[kind])
  if (keys.some((k) => !validText(value[k], materialLimit)) || !keys.some((k) => value[k].trim()))
    throw Error('请填写有效的资料内容。')
  return copyFields(kind, value)
}
// Keep independently imported records as editable documents, never as an
// assignment, historical evidence or an automatically enabled capability.
export function previewMaterials(bundle, current) {
  if (
    bundle?.format !== 'sinan.materials' ||
    bundle.version !== 1 ||
    !Array.isArray(bundle.items) ||
    !bundle.items.length ||
    bundle.items.length > 20000
  )
    throw Error('请选择司南导出的资料 JSON 文件。')
  const known = new Set(),
    named = new Set()
  const identity = (m) =>
    JSON.stringify([
      m.kind,
      m.group,
      m.title,
      m.phase || '',
      m.slot || (m.kind === 'methodology' ? 0 : m.at || 0),
    ])
  function index(m) {
    const id = identity(m)
    const hash = JSON.stringify([id, m.data])
    const status = known.has(hash) ? 'duplicate' : named.has(id) ? 'conflict' : 'new'
    known.add(hash)
    named.add(id)
    return status
  }
  current.forEach((x) => index(materialData(x)))
  return bundle.items.map((m, i) => {
    if (
      !validText(m?.group, 512) ||
      !m.group.trim() ||
      !validText(m.title, 65536) ||
      !m.title.trim() ||
      !validText(m.phase ?? '', 40) ||
      !validText(m.slot ?? '', 512) ||
      !Number.isSafeInteger(m.at ?? 0) ||
      m.at < 0 ||
      m.at > 8640000000000000
    )
      throw Error('第 ' + (i + 1) + ' 项资料格式无效。')
    const data = editedData(m.kind, m.data)
    const row = materialData({ ...m, data })
    return { row, status: index(row) }
  })
}
export function importCounts(preview) {
  const counts = { new: 0, duplicate: 0, conflict: 0 }
  for (const p of preview) counts[p.status]++
  return counts
}
