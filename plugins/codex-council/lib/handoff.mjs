import { depend, artifactPath } from './dependencies.mjs'
import { incoming } from './uploads.mjs'
import { annotated } from './annotations.mjs'
import { uid } from './templates.mjs'
import { item, followUp } from './domain.mjs'
import { post } from './dialogue.mjs'
import { inScope, teamFor } from './relations.mjs'

function manages(j, manager, role) {
  return (
    role.parent === manager ||
    j.links?.some((l) => l.kind === 'manage' && l.source === manager && l.target === role.id)
  )
}
export function reports(j, manager) {
  return j.snapshot.filter(
    (r) =>
      r.parent &&
      r.id !== j.review &&
      r.id !== j.manager &&
      manages(j, manager, r) &&
      (!j.manager || j.links.some((l) => l.kind === 'manage' && l.target === r.id)),
  )
}

// Only a confirmed, directly addressed user instruction can trigger a notice.
// Notices and handoffs never fan out recursively.
export function confirmOrder(j, m, turnId, phase) {
  if (j.status !== 'running' || m.status !== 'sending') return []
  Object.assign(m, { status: 'sent', turnId, phase, received: Date.now() })
  if (m.kind !== 'order' || m.broadcast || m.relay || j.kind !== 'work' || j.outcome) return []
  const recipients = new Set(m.targets || [m.actor])
  const participants = new Set([j.owner, j.manager, j.review, ...(j.live || []).map((x) => x.actor)])
  for (const step of j.steps) {
    participants.add(step.actor)
    for (const x of step.assignments || []) participants.add(x.role)
  }
  const target = item(j.snapshot, m.actor)
  const source = m.group || m.id
  const informed = []
  for (const r of j.snapshot) {
    if (recipients.has(r.id) || j.dialogue.some((x) => x.notice === source && x.actor === r.id)) continue
    const up = manages(j, r.id, target),
      down = participants.has(r.id) && manages(j, target.id, r)
    // A validated task path may contain intermediate managers who are
    // waiting for their children. Inform the running branch at the same ACK.
    const branch = j.live?.some(
      (x) => x.actor === r.id && x.route?.includes(target.title) && x.route.at(-1) === r.title,
    )
    if (!up && !down && !branch) continue
    if (j.dialogue.length >= 300) {
      const index = j.dialogue.findIndex(
        (x) =>
          x !== m &&
          !['thinking', 'waiting', 'sending', 'confirming'].includes(x.status) &&
          x.group !== source,
      )
      if (index === -1) {
        m.notificationLimit = true
        break
      }
      j.dialogue.splice(index, 1)
    }
    const names = j.snapshot
      .filter((x) => recipients.has(x.id))
      .map((x) => x.title)
      .join('、')
    j.dialogue.push({
      id: uid(),
      actor: r.id,
      role: r.title,
      kind: 'notice',
      notice: source,
      at: Date.now(),
      status: 'waiting',
      text: '用户向「' + names + '」下达指令：' + annotated(m),
    })
    informed.push(r.id)
  }
  return informed
}

// The model can choose only an existing authorized report. At most one
// handoff per instruction and target, even across managers or retries.
export function relayOrders(s, j, role, turnId, requests) {
  const actors = []
  if (!Array.isArray(requests) || !turnId || j.kind !== 'work' || j.status !== 'running' || j.outcome)
    return actors
  const o = item(s.orgs, j.org)
  for (const request of requests.slice(0, 4)) {
    const source = j.dialogue?.find(
      (x) =>
        x.id === request?.message &&
        x.actor === role.id &&
        x.status === 'sent' &&
        x.turnId === turnId &&
        !x.broadcast &&
        !x.relay &&
        ['order', 'notice'].includes(x.kind),
    )
    if (!source) continue
    const target = reports(j, role.id).find((r) => r.title === request.target)
    const ref = source.notice || source.group || source.id
    if (
      !target ||
      j.dialogue.some((x) => x.actor === target.id && (x.relay === ref || x.id === ref || x.group === ref))
    )
      continue
    if (
      typeof request.task !== 'string' ||
      !request.task.trim() ||
      request.task.length > 2000 ||
      !['adjust', 'delegate'].includes(request.mode)
    )
      continue
    const deferred = request.mode === 'delegate' && ['success', 'artifact'].includes(request.after)
    if (request.after === 'artifact' && !artifactPath(request.artifact)) continue
    const mid = post(s, {
      type: 'directRole',
      org: o.id,
      rev: o.rev,
      job: j.id,
      actor: target.id,
      text: request.task,
      [incoming]: source.files,
    })
    Object.assign(item(j.dialogue, mid), {
      relay: ref,
      issuer: role.id,
      chief: role.title,
      mode: request.mode,
      after: request.after,
      ...(deferred
        ? { status: 'deferred', artifact: request.after === 'artifact' ? request.artifact : undefined }
        : {}),
    })
    if (!deferred) actors.push(target.id)
  }
  return actors
}
export function finishHandoffs(s, o, j) {
  for (const m of j.dialogue || []) {
    if (
      !m.relay ||
      (j.status === 'failed' && m.status !== 'deferred') ||
      m.mode !== 'delegate' ||
      !(
        m.status === 'deferred' ||
        m.status === 'missed' ||
        (m.phase === 'coordinate' && m.status === 'sent' && !m.execution)
      )
    )
      continue
    const project = s.projects.find((p) => p.id === j.project && p.org === o.id)
    const r = o.roles.find((x) => x.id === m.actor)
    if (
      !project ||
      !r ||
      r.id === project.review ||
      r.id === project.manager ||
      !manages({ links: o.links.filter((l) => inScope(l, project)) }, m.issuer, r) ||
      (project.manager && !teamFor(o.links, project).includes(r.id))
    ) {
      m.error = '分工已变化，未追加任务。'
      continue
    }
    try {
      const next = followUp(s, o, j, m.text, false)
      next.owner = r.id
      if (m.after !== 'independent') depend(next, j, { issuer: m.issuer, artifact: m.artifact })
      if (m.files) next.files = m.files
      next.source = m.chief + '转交'
      m.next = next.id
      m.status = 'assigned'
      delete m.error
    } catch (error) {
      m.error = error.message
    }
  }
}
