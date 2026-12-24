import { timeline } from './history.mjs'

// Reuse the office's ordering and conversation grouping. Pass only labels and
// routing keys to the tray, never message bodies, attachments or task payloads.
export function trayRows(o, jobs, inbox) {
  const rows = timeline(o, jobs)
  const byId = new Map(rows.flatMap((row) => row.items.map((part) => [part.id, row])))
  const seen = new Set()
  function item(section, row, id, actor, extra = {}) {
    const role =
      row?.job?.snapshot?.find((r) => r.id === actor) || o.roles.find((r) => r.id === actor) || o.roles[0]
    if (row) seen.add(row.id)
    return {
      section,
      key: JSON.stringify([section, id, role.id]),
      actor: role.id,
      face: role.face ?? 0,
      role: role.title,
      title: row?.title || '待处理事项',
      ...extra,
    }
  }
  const pending = inbox.groups.map(({ first, items, key }) => {
    const row = byId.get(first.job || first.conversation || 'legacy')
    return item('pending', row, first.id, first.actor, {
      page: 'office',
      decision: key,
      total: items.length,
    })
  })
  for (const event of inbox.proposals) {
    const row = byId.get(event.job)
    pending.push(
      item('pending', row, event.id, event.actor, {
        page: 'office',
        decision: event.id,
        title: row?.title || '组织提案',
      }),
    )
  }
  const running = [],
    recent = []
  for (const row of rows) {
    if (row.automatic || seen.has(row.id)) continue
    const job = row.job
    const last = row.messages.at(-1)
    const status = row.preparation?.status || job?.status
    const busy = status === 'running' || last?.status === 'thinking'
    if (!busy && recent.length >= 2) continue
    const actor = job?.live?.[0]?.actor || last?.actor || job?.assignment?.from || job?.steps?.at(-1)?.actor
    const id = job?.id || row.id
    const card = item(busy ? 'running' : 'recent', row, id, actor, {
      job: id,
      status: status || last?.status,
    })
    if (busy) running.push(card)
    else recent.push(card)
  }
  return [...pending, ...running, ...recent]
}
