import { check, pending } from './domain.mjs'
import { uid } from './templates.mjs'
import { personal } from './methodology.mjs'
import { conflictFor } from './capabilities.mjs'
import { removeConversation } from './history-removal.mjs'
import {
  materials,
  editedData,
  editRestriction,
  materialData,
  previewMaterials,
  importCounts,
  materialLimit,
} from './materials.mjs'

function importCopies(o, a, rows) {
  check(Buffer.byteLength(JSON.stringify(a.bundle ?? null)) <= materialLimit, '资料文件不能超过 16 MB。')
  const preview = previewMaterials(a.bundle, rows)
  const counts = importCounts(preview)
  check(
    Object.keys(counts).every((k) => counts[k] === a.counts?.[k]),
    '导入范围已变化，请重新预览。',
  )
  const copies = preview.filter((p) => p.status === 'new' || (a.keep === true && p.status === 'conflict'))
  check(copies.length, '没有可导入的新资料。')
  const dest = (o.savedMaterials ??= [])
  for (const p of copies) dest.push({ ...p.row, id: uid() })
}

function revise(o, row, data) {
  const { record, holder, book } = row.ref
  if (row.kind === 'history') {
    record.savedDetails = data
    return
  }
  check(personal(o, Object.values(data)), '请只填写岗位方法，不要写入组织规则。')
  if (row.kind === 'methodology') {
    check(data.text.length <= 800, '方法论最多 800 字。')
    ;(holder.editions ??= []).push(record)
    holder.methodology = {
      text: data.text.trim(),
      version: (record.version || 0) + 1,
      updated: Date.now(),
      phases: record.phases,
      requires: record.requires,
      origin: { manual: true },
    }
    return
  }
  check(
    [data.when, data.how, data.verify].every((s) => s.trim()) &&
      Object.values(data).every((s) => s.length <= 280),
    '请填写适用场景、操作方法和验证方法，每项最多 280 字。',
  )
  const restriction = editRestriction(row)
  check(!restriction, restriction)
  const next = {
    ...data,
    id: record.id,
    project: record.project,
    phase: record.phase,
    previous: record.previous,
    requires: record.requires,
    version: (record.version || 1) + 1,
    origin: { manual: true },
    candidate: true,
    good: 0,
    bad: 0,
    verified: 0,
    streak: 0,
    last: Date.now(),
  }
  const problem = conflictFor(book, next)
  check(!problem, problem)
  // A manual edit cannot inherit a previous validation or an active transfer.
  next.id = uid()
  book.methods[book.methods.indexOf(record)] = next
}

export function changeMaterial(s, o, a) {
  const rows = materials(o, s.projects, s.jobs)
  if (a.op === 'import') return importCopies(o, a, rows)
  const remove = a.op === 'delete'
  check(remove ? a.confirm === true : a.op === 'edit', '请确认资料操作。')
  const entries = remove && a.entries !== undefined ? a.entries : [a]
  check(Array.isArray(entries) && entries.length > 0 && entries.length <= 20000, '请选择要操作的资料。')
  const byKey = new Map(rows.map((r) => [r.key, r]))
  const active = s.jobs.some((j) => j.org === o.id && pending(j))
  // Resolve and verify every target before changing any row, including
  // duplicate legacy records whose ordinal may change after one removal.
  const chosen = entries.map((entry) => {
    const row = byKey.get(entry?.key)
    check(
      row &&
        entry.version === row.version &&
        JSON.stringify(entry.before) === JSON.stringify(materialData(row)),
      '资料已变化，请重新选择。',
    )
    byKey.delete(entry.key)
    if (!row.copy) {
      if (row.kind === 'dialogue') {
        const { job, messages } = row.ref
        check(
          !pending(job || o) &&
            !messages.some((m) => ['thinking', 'sending', 'waiting', 'confirming'].includes(m.status)),
          '所选对话仍在处理中，请等对话结束或取消选择。',
        )
      } else check(!active, '请等当前组织的任务结束后再改动岗位资料。')
    }
    return row
  })
  for (const row of chosen) applyChange(o, row, remove, a)
}
function applyChange(o, row, remove, a) {
  const { book, holder, job, conversation, messages, record } = row.ref
  const data = remove ? null : editedData(row.kind, a.data)
  if (!remove) check(JSON.stringify(data) !== JSON.stringify(row.data), '内容未变更。')
  if (row.copy) {
    if (remove) o.savedMaterials.splice(o.savedMaterials.indexOf(record), 1)
    else record.data = data
    return
  }
  if (row.kind === 'dialogue') {
    const last = messages.at(-1).id
    if (remove) removeConversation(job || o, { job: job?.id, conversation, confirm: true, last })
    else {
      record.savedTranscript = { text: data.text, count: messages.length, last }
    }
    return
  }
  if (!remove) revise(o, row, data)
  else if (row.kind === 'history') book.history.splice(book.history.indexOf(record), 1)
  else if (row.kind === 'methodology') delete holder.methodology
  else {
    book.methods.splice(book.methods.indexOf(record), 1)
    for (const m of book.methods) {
      if (m.previous === record.id) delete m.previous
      if (m.replacedBy === record.id) delete m.replacedBy
    }
  }
  if (o.undo?.books) delete o.undo
}
