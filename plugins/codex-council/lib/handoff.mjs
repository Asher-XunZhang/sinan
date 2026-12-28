import { amendment } from './branch-contract.mjs'
import { depend, artifactPath } from './dependencies.mjs'
import { incoming } from './uploads.mjs'
import { annotated, needsConfirmation } from './annotations.mjs'
import { uid } from './templates.mjs'
import { item, followUp } from './domain.mjs'
import { post, routed, removableMessage } from './dialogue.mjs'
import { inScope, teamFor } from './relations.mjs'

function manages(j, manager, role, action = 'manage') {
  return (
    role.parent === manager ||
    j.links?.some(
      (l) =>
        !l.suspended &&
        (l.kind === 'manage' || (l.kind === 'delegate' && action === 'delegate')) &&
        l.source === manager &&
        l.target === role.id &&
        (!l.until || l.until > Date.now()) &&
        (!l.project || l.project === j.project),
    )
  )
}
export function reports(j, manager) {
  return j.snapshot.filter(
    (r) =>
      r.parent &&
      r.id !== j.review &&
      r.id !== j.manager &&
      manages(j, manager, r, 'delegate') &&
      (!j.manager || j.links.some((l) => l.kind === 'manage' && l.target === r.id)),
  )
}

// Resolve each recipient before queuing anything. Waiting slots have no turn yet,
// but the instance ID is already stable and must not be replaced by a role ID.
export function workers(j, actor) {
  return (j.instances || []).filter((w) => w.actor === actor && !w.ended && w.status !== 'stopping')
}
export function addresses(j, actor) {
  const rows = workers(j, actor)
  return rows.length ? rows.map((w) => ({ instanceId: w.id, instanceNumber: w.number })) : [{}]
}
function under(j, w, role) {
  if (w.actor === role.id || w.assignedBy === role.id) return true
  const path = w.route || j.live?.find((x) => x.instanceId === w.id || x.workerId === w.id)?.route
  return path?.includes(role.title)
}
function noticeRecipients(j, source, target, r, participants) {
  const rows = workers(j, r.id)
  const up = manages(j, r.id, target)
  const direct = participants.has(r.id) && manages(j, target.id, r)
  if (rows.length) return rows.filter((w) => up || direct || under(j, w, target))
  const branch = j.live?.some(
    (x) => x.actor === r.id && x.route?.includes(target.title) && x.route.at(-1) === r.title,
  )
  const manager = j.instances?.some(
    (w) =>
      !w.ended &&
      under(j, w, target) &&
      (!source.instanceId || source.instanceId === w.id) &&
      manages(j, r.id, item(j.snapshot, w.actor)),
  )
  return up || direct || branch || manager ? [null] : []
}

// Only a confirmed, directly addressed user instruction can trigger a notice.
// Notices and handoffs never fan out recursively.
export function confirmOrder(j, m, turnId, phase) {
  if (j.status !== 'running' || m.status !== 'sending') return []
  Object.assign(m, { status: 'sent', turnId, phase, received: Date.now() })
  if (m.kind !== 'order' || m.broadcast || m.relay || j.kind !== 'work' || j.outcome) return []
  const recipients = new Set(m.targets || [m.actor])
  const participants = new Set([j.owner, j.manager, j.review, ...(j.live || []).map((x) => x.actor)])
  for (const w of j.instances || []) if (!w.ended) participants.add(w.actor)
  for (const step of j.steps) {
    participants.add(step.actor)
    for (const x of step.assignments || []) participants.add(x.role)
  }
  const target = item(j.snapshot, m.actor)
  const source = m.group || m.id
  const informed = []
  for (const r of j.snapshot) {
    if (recipients.has(r.id)) continue
    for (const w of noticeRecipients(j, m, target, r, participants)) {
      if (j.dialogue.some((x) => x.notice === source && x.actor === r.id && x.instanceId === w?.id))
        continue
      if (j.dialogue.length >= 300) {
        const index = removableMessage(j, m)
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
        ...(w && { instanceId: w.id, instanceNumber: w.number }),
        kind: 'notice',
        notice: source,
        at: Date.now(),
        status: 'waiting',
        text: '用户向「' + names + '」下达指令：' + annotated(m),
      })
      if (!informed.includes(r.id)) informed.push(r.id)
    }
  }
  return informed
}

// Bind the model's choices to the exact workers and turns it saw. A later
// dispatch may reuse a branch label, but must not inherit a previous pause.
export function controlScope(j) {
  return (j.instances || [])
    .filter((w) => w.kind !== 'review' && !w.ended && !['stopping', 'pausing', 'paused'].includes(w.status))
    .flatMap((w) => {
      const live = j.live?.find((x) => x.instanceId === w.id || x.workerId === w.id)
      if (live && (live.waitingFor || live.phase) !== 'work') return []
      return [
        {
          id: w.id,
          actor: w.actor,
          role: w.role,
          branch: w.branch,
          turn: live?.turnId,
          status: w.status,
          task: w.task?.slice(0, 160),
        },
      ]
    })
}
export function selectWorkers(j, view, actor, branch, mode) {
  const original = view.filter((w) => w.actor === actor)
  if (!branch && (mode === 'pause' || original.length > 1))
    throw Error('请指定要控制的实施分支，全部分支须明确选择 *。')
  const chosen = original.filter((w) => !branch || branch === '*' || branch === w.branch)
  const live = controlScope(j)
  if (
    !chosen.length ||
    (branch !== '*' && chosen.length !== 1) ||
    chosen.some(
      (w) =>
        !live.some((x) => x.id === w.id && x.actor === actor && x.branch === w.branch && x.turn === w.turn),
    )
  )
    throw Error('实施分支或轮次已变化，请核对当前实例。')
  return chosen.map((x) => item(j.instances, x.id))
}
export const handoffGuide =
  '由你结合本轮编号指令、依赖和在办工作，判断哪些分支需要改变。无关工作继续，普通知会不触发暂停。需要主管自行协调下属时用 adjust 转交主管，branch 留空。调整执行中的做法用 adjust，需要立即停下实施时用 pause 并在 task 写明原因和恢复条件。委派授权只允许追加任务，暂停和调整须有管理权且为该分支实际派工人。只能暂停明确指派给你管理的实施分支，不会递归暂停主管下属。target 填授权下属名称，branch 填具体分支编号，仅当该岗全部在办实施均受影响时填 *。同岗多分支可分别安排。pause 仅能依据本轮指令或主管转交，须明确恢复才会继续，不要声称已经停下。pause 和 adjust 填 after=independent，artifact 留空。若改变协作接口或构建条件，在实际执行分支的 adjust 上用 contract 写给同层共享的接口差异（不含私有对话、数据、凭据），needsBranches 填新增的同层前置分支号。核对尚未执行的消费方和后续验收，不要沿用已失效的约定。无变化一律留空串和空数组。'
export function relayOrders(s, j, role, turnId, requests, view = controlScope(j)) {
  const actors = new Set()
  if (!Array.isArray(requests) || !turnId || j.kind !== 'work' || j.status !== 'running' || j.outcome)
    return []
  const o = item(s.orgs, j.org)
  for (const request of requests.slice(0, 8)) {
    const source = j.dialogue?.find(
      (x) =>
        x.id === request?.message &&
        x.actor === role.id &&
        x.status === 'sent' &&
        x.turnId === turnId &&
        !x.broadcast &&
        (!x.relay || x.mode === 'adjust') &&
        ['order', 'notice'].includes(x.kind),
    )
    if (!source) continue
    const target = reports(j, role.id).find((r) => r.title === request.target)
    const ref = source.relay || source.notice || source.group || source.id
    const { mode, branch, task, after, artifact } = request
    const deferred = mode === 'delegate' && ['success', 'artifact'].includes(after)
    if (
      !target ||
      !manages(j, role.id, target, mode) ||
      typeof task !== 'string' ||
      !task.trim() ||
      task.length > 2000 ||
      !['adjust', 'delegate', 'pause'].includes(mode) ||
      (source.relay && mode === 'delegate') ||
      (source.kind === 'notice' && mode === 'pause') ||
      (after === 'artifact' && !artifactPath(artifact)) ||
      (mode !== 'pause' && needsConfirmation(task))
    ) {
      source.deliveryError = '转交范围或要求无效，请核对授权及确认条件。'
      continue
    }
    const current = o.roles.find((x) => x.id === target.id)
    const project = s.projects.find((p) => p.id === j.project && p.org === o.id)
    if (
      !current ||
      !o.roles.some((x) => x.id === role.id) ||
      !manages(
        { project: j.project, links: (o.links || []).filter((l) => project && inScope(l, project)) },
        role.id,
        current,
        mode,
      )
    ) {
      source.deliveryError = '管理关系已变化，未执行转交。'
      continue
    }
    let recipients = [null]
    try {
      if (
        !deferred &&
        (mode === 'pause' ||
          branch ||
          workers(j, target.id).length ||
          view.some((x) => x.actor === target.id))
      ) {
        if (mode === 'delegate') throw Error('此岗位已有实施实例，请明确调整现有分工。')
        recipients = selectWorkers(j, view, target.id, branch, mode)
        if (recipients.some((w) => w.assignedBy && w.assignedBy !== role.id))
          throw Error('该分支由其他岗位派工，请转交实际派工人处理。')
      }
    } catch (e) {
      source.deliveryError = e.message
      continue
    }
    for (const worker of recipients) {
      const actor = worker?.actor || target.id
      if (
        j.dialogue.some(
          (x) =>
            x.actor === actor &&
            (x.id === ref ||
              x.group === ref ||
              (x.relay === ref && x.instanceId === worker?.id && (mode !== 'pause' || x.mode === 'pause'))),
        )
      )
        continue
      try {
        const delta = amendment(j, worker, role.id, request)
        const mid = post(s, {
          type: 'directRole',
          org: o.id,
          rev: o.rev,
          job: j.id,
          actor,
          text: task,
          instanceId: worker?.id,
          [routed]: { mode, source },
          [incoming]: source.files,
        })
        Object.assign(item(j.dialogue, mid), {
          ...delta,
          relay: ref,
          parentMessage: source.id,
          issuerTurn: turnId,
          issuer: role.id,
          chief: role.title,
          mode,
          after,
          ...(worker && { branch: worker.branch, targetTurn: view.find((x) => x.id === worker.id)?.turn }),
          ...(deferred
            ? { status: 'deferred', artifact: after === 'artifact' ? artifact : undefined }
            : {}),
        })
        if (!deferred) actors.add(actor)
      } catch (error) {
        source.deliveryError = '转交未完成。' + String(error.message).slice(0, 150)
      }
    }
  }
  return [...actors]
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
      !manages(
        { project: j.project, links: o.links.filter((l) => inScope(l, project)) },
        m.issuer,
        r,
        'delegate',
      ) ||
      (project.manager && !teamFor(o.links, project).includes(r.id))
    ) {
      m.error = '分工已变化，未追加任务。'
      continue
    }
    try {
      const next = followUp(s, o, j, m.text, false)
      next.owner = r.id
      next.delegatedBy = m.issuer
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
