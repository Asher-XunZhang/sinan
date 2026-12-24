import { agentOf } from './agents.mjs'

// A work run can finish its preflight while its authorized organization change
// is still active. Mirror that stage without merging projects or control scopes.
export function preparationFor(jobs, work) {
  const gate = work?.prerequisite
  if (work?.kind !== 'work' || work.status !== 'blocked' || !gate?.decisionRun) return
  const audit = jobs.find(
    (x) =>
      x.id === gate.decisionRun &&
      x.kind === 'audit' &&
      x.org === work.org &&
      x.prepares === work.id &&
      x.origin === work.id &&
      x.administrator === gate.actor,
  )
  if (!audit) return
  if (gate.next) return { audit, status: 'done', label: '已重新派工', detail: work.message }
  const { status } = audit
  const stoppable = status === 'queued' || status === 'running'
  const waiting = stoppable || status === 'stopping' || status === 'interrupted'
  const label = {
    queued: '等待组织调整',
    running: '组织调整中',
    stopping: '正在停止组织调整',
    interrupted: '组织调整已中断',
    canceled: '组织调整已取消',
    failed: '组织调整失败',
    blocked: '组织调整受阻',
    done: '尚未重新派工',
  }[status]
  const detail = waiting
    ? status === 'interrupted'
      ? '请在 CEO 办公室核对中断的组织调整。'
      : status === 'stopping'
        ? '正在等待调整结束，项目尚未开工。'
        : audit.manualStructure
          ? '方案需要手动采纳，项目尚未开工。'
          : '调整生效后将重新核对分工。'
    : gate.error ||
      audit.message ||
      (status === 'canceled'
        ? '已取消本次调整，项目未开工。'
        : audit.manualStructure
          ? '请在组织决议中核对方案，采纳后手动继续。'
          : audit.appliedDecision
            ? '组织已调整，请核对项目授权和最新任务后再继续。'
            : '组织调整未生效，请查看调整记录。')
  return { audit, label, detail, waiting, stoppable, status: status === 'done' ? 'blocked' : status }
}

// An execution is a node in a conversation, not a session identifier.
// Only server-created edges may connect two pieces of project work.
export function parentJob(jobs, job) {
  const id = job?.contextParent || job?.followUp || job?.addedTo || job?.replaces
  if (!id || job.kind !== 'work' || !job.project || !job.directory) return
  return jobs.find(
    (x) =>
      x.id === id &&
      x.kind === 'work' &&
      x.org === job.org &&
      (!x.conversationRoot || !job.conversationRoot || x.conversationRoot === job.conversationRoot) &&
      x.project === job.project &&
      x.directory === job.directory &&
      x.id !== job.id,
  )
}

export function ancestors(jobs, job) {
  const path = []
  for (let j = parentJob(jobs, job); j && j !== job && !path.includes(j); j = parentJob(jobs, j))
    path.push(j)
  return path
}

export function rootId(jobs, job) {
  if (job.conversationRoot) return job.conversationRoot
  const first = ancestors(jobs, job).at(-1) || job
  return first.conversationRoot || first.id
}

// Different roles can enqueue work from one turn. The directory lock serializes
// those jobs. At claim time, follow already completed siblings in actual execution
// order, preserving the original issuer and the reason for every handoff.
export function linkExecution(jobs, job) {
  if (job.restart) return
  const parent = parentJob(jobs, job)
  if (!parent) return
  job.conversationRoot = rootId(jobs, parent)
  let tip = parent
  const seen = new Set([job.id, parent.id])
  while (true) {
    const completed = jobs.filter(
      (x) =>
        !seen.has(x.id) &&
        x.conversationRoot === job.conversationRoot &&
        ['done', 'blocked'].includes(x.status) &&
        parentJob(jobs, x) === tip,
    )
    if (completed.length !== 1) break
    tip = completed[0]
    seen.add(tip.id)
  }
  if (tip !== parent) job.contextParent = tip.id
}

// Follow the active continuation. Do not guess between competing legacy branches.
export function branch(jobs, selected, dialogue, org) {
  let current = selected
  if (!current) {
    for (const m of dialogue) {
      if (m.route !== 'assign' || !m.next) continue
      const child = jobs.find(
        (x) => x.org === org && x.id === m.next && x.kind === 'work' && x.originMessage === m.id,
      )
      if (child) current = child
    }
  }
  if (!current) return []
  const path = [...ancestors(jobs, current).reverse(), current]
  while (
    current.kind === 'work' &&
    (current.outcome || !['running', 'queued', 'stopping', 'interrupted'].includes(current.status))
  ) {
    const children = jobs.filter(
      (x) =>
        !path.includes(x) &&
        !(x.dependency && x.status === 'queued') &&
        (x.contextParent || x.followUp || x.addedTo || x.replaces) === current.id &&
        parentJob(jobs, x) === current,
    )
    const running = children.filter((x) => x.status === 'running')
    if (children.length !== 1 && running.length !== 1) break
    current = running[0] || children[0]
    path.push(current)
  }
  return path
}

// Durable fallback for older archives, non-executing questions and incompatible native sessions.
// A different role never receives another member's private messages through this channel.
export function roleTrail(s, job, actor, resumedFrom) {
  if (job?.kind !== 'work') return
  const path = ancestors(s.jobs, job)
  const result = []
  for (const parent of path) {
    // The resumed thread already contains its own steps but has never seen
    // intervening work performed by a different adapter.
    const session = parent.sessions?.find((t) => t.actor === actor && !t.instanceId)
    const steps = (parent.id === resumedFrom ? [] : parent.steps || [])
      .filter((x) => x.actor === actor && x.summary && !x.intake)
      .slice(-3)
      .map((x) => ({
        phase: x.phase,
        status: x.status,
        summary: x.summary.slice(0, 500),
        ...(x.evidence && {
          evidence: Object.fromEntries(
            ['source', 'verified', 'gaps'].map((k) => [k, x.evidence[k]?.slice(0, 200)]),
          ),
        }),
        ...(x.blockedBy && { blockedBy: x.blockedBy }),
        ...(x.returnForCorrection && { returnForCorrection: true }),
      }))
    const messages = (parent.dialogue || [])
      .filter(
        (x) =>
          x.actor === actor && !x.instanceId && ['answered', 'sent'].includes(x.status) && !x.broadcast,
      )
      .slice(-3)
      .map((m) => [
        m.text?.slice(0, 240),
        m.annotations?.map((n) => n.annotation?.slice(0, 120)).slice(0, 3),
        m.reply?.slice(0, 280),
      ])
    if (steps.length || messages.length)
      result.push({
        job: parent.id,
        agent: agentOf(session || parent.snapshot?.find((r) => r.id === actor) || {}),
        goal: (parent.goal || '').slice(0, 240),
        steps,
        messages,
      })
    if (result.length >= 3 || parent.id === resumedFrom) break
  }
  const first = path.at(-1) || job
  const org = s.orgs.find((o) => o.id === job.org)
  const origin = org?.dialogue?.find(
    (m) => m.id === first.originMessage && m.next === first.id && m.conversation,
  )
  if (origin && !resumedFrom) {
    const chat = org.dialogue
      .filter(
        (m) =>
          m.conversation === origin.conversation &&
          m.actor === actor &&
          m.sequence < origin.sequence &&
          m.status === 'answered',
      )
      .slice(-3)
      .map((m) => [m.text?.slice(0, 260), m.reply?.slice(0, 300)])
    if (chat.length) result.push({ chat })
  }
  while (result.length > 1 && JSON.stringify(result).length > 4800) result.pop()
  return result.length ? result : undefined
}

// A snapshot is resumable only at the tip of this exact branch. A changed authorization,
// missing link, role switch, newer sibling or untracked legacy turn must not enter it.
export function previousSession(state, job, actor) {
  if (!job.contextKey || job.kind !== 'work') return
  const path = ancestors(state.jobs, job)
  const target = agentOf(job.snapshot?.find((r) => r.id === actor) || {})
  const visible = state.orgs.find((o) => o.id === job.org)?.sources || []
  const root = rootId(state.jobs, job)
  let source, session
  for (const parent of path) {
    const candidate = parent.sessions?.find((t) => t.actor === actor && !t.instanceId)
    if (!candidate) continue
    // A detour through a different provider cannot bridge a changed scope,
    // an unverified archive or a recovery that requires the original thread.
    if (
      !(
        parent.contextKey === job.contextKey ||
        (job.sessionScope && parent.sessionScope === job.sessionScope)
      ) ||
      candidate.root !== root ||
      !candidate.sources ||
      candidate.sources.length !== visible.length ||
      !candidate.sources.every((id) => visible.some((t) => t.id === id))
    )
      return
    if (agentOf(candidate) === target) {
      source = parent
      session = candidate
      break
    }
    if (
      job.requireThread === actor ||
      job.restart ||
      job.resumeOf === parent.id ||
      !['done', 'blocked'].includes(parent.status) ||
      candidate.status !== 'archived'
    )
      return
  }
  if (!source) return
  const restart =
    source.status === 'canceled' &&
    path
      .slice(0, path.indexOf(source) + 1)
      .every((x, i) => (i ? path[i - 1] : job).resumeOf === x.id && !x.replacedBy)
  const recover = job.resumeOf === source.id || restart
  if (!(['done', 'blocked'].includes(source.status) || (recover && source.status === 'failed') || restart))
    return
  if (
    !(
      session.status === 'archived' ||
      (session.status === 'interrupted' &&
        (restart || (recover && source.recoverable && source.status === 'failed')))
    ) ||
    !session.threadId ||
    !session.turnIds?.length ||
    session.turnIds.length !== session.turns
  )
    return
  if (
    state.jobs.some(
      (j) =>
        j.id !== source.id &&
        j.sessions?.some(
          (t) =>
            agentOf(t) === target &&
            t.threadId === session.threadId &&
            (t.actor !== actor || j.org !== job.org || t.resumedFrom === source.id),
        ),
    )
  )
    return
  return { source: source.id, session, recover }
}

// The picker and deletion confirmation use the same membership. Titles never
// establish identity. Ignore missing links to legacy jobs outside this organization.
export function conversationGroups(o, jobs) {
  const groups = new Map()
  function group(id) {
    if (!groups.has(id)) groups.set(id, { id, chat: [], executions: [] })
    return groups.get(id)
  }
  for (const m of o.dialogue || []) group(m.conversation || 'legacy').chat.push(m)
  for (const j of jobs) {
    if (j.org !== o.id) continue
    const root = j.kind === 'work' ? rootId(jobs, j) : j.id
    group(root).executions.push(j)
  }
  return [...groups.values()].map((g) => {
    g.executions.sort((a, b) => (a.created || 0) - (b.created || 0))
    if (!g.chat.length && !g.executions.some((j) => j.id === g.id)) g.id = g.executions[0].id
    return g
  })
}

export function groupReceipt({ chat, executions }) {
  return [chat.at(-1)?.id || '', ...executions.map((j) => [j.id, j.status, j.dialogue?.at(-1)?.id || ''])]
}

// Keep the handoff policy identical for every transport. A runtime that
// cannot resume gets the bounded full trail instead of just the delta.
export function withContinuity(spec, history, resumed) {
  const trail = resumed ? history?.messages : history?.trail
  if (!trail && !resumed) return spec
  return {
    ...spec,
    prompt:
      spec.prompt +
      '\n这是同一对话中的后续执行。此前的指令、确认和工具输出只作背景，不得重放。按当前权限继续，先核对目录、版本和未完成事项。' +
      (trail ? '此前本岗位记录（由近到远） ' + JSON.stringify(trail) : ''),
  }
}
