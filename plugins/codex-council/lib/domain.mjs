import { bindRoute, repairLinks } from './release-links.mjs'
import { configureRelease, prepareRelease, releasing } from './releases.mjs'
import { handleRepair } from './platform-repair.mjs'
import { topicPolicy, pinTopics, recordTopic } from './topics.mjs'
import { planCheckpoints } from './checkpoints.mjs'
import { trialContext } from './delivery-trials.mjs'
import { economyPlan } from './recurring.mjs'
import { pinCapabilities, pruneCapabilities, conflictFor } from './capabilities.mjs'
import { authorizeTransfer } from './transfer.mjs'
import { resolveReview, rollbackMethod, decidePrinciple } from './capability-review.mjs'
import { feedbackKinds } from './acceptance.mjs'
import { binding, validSource } from './agents.mjs'
import { assessVersion } from './prompt-evolution.mjs'
import { reconcileOffice, commitDelegation } from './prompt-lead.mjs'
import { assignEditor, officeAction } from './prompt-office.mjs'
import { activeGuides } from './prompt-scope.mjs'
import { projectHarness } from './project-harness.mjs'
import { activePlan } from './prompt-sections.mjs'
import { rootId, linkExecution, preparationFor } from './lineage.mjs'
import { routineWork } from './decision-trail.mjs'
import { backgroundReview } from './decision.mjs'
import { clearSettled } from './task-usage.mjs'
import { incoming } from './uploads.mjs'
import {
  contextKey,
  recordCollaboration,
  forecast,
  sessionScope,
  indexSessionScope,
} from './collaboration.mjs'
import { depend, sameProject, projectAllowed, waitingFor, releaseEvidence } from './dependencies.mjs'
import { canRestart, executionSteps, restartPlan, stopPoints, unresolvedEffects } from './resumption.mjs'
import { validateRequest, grant } from './authority.mjs'
import { updateRule } from './org-rules.mjs'
import { removeConversation, removeJob, removeThread } from './history-removal.mjs'
import { materialOptions } from './history-materials.mjs'
import { indexStudy } from './study.mjs'
import { assignTiming, timingFields } from './cadence.mjs'
import { allocateProject } from './independent-project.mjs'
import { confirmMessage } from './intent.mjs'
import { configure, permissions, savedTemplate } from './settings.mjs'
import { restore } from './portable.mjs'
import { finishHandoffs } from './handoff.mjs'
import { post, pendingReply, endOrders } from './dialogue.mjs'
import { blueprint, validateModel } from './blueprint.mjs'
import { scopes, linkAction, undoLink, syncTeam } from './matrix.mjs'
import { score, inScope, rankError, fillRanks, refreshTree } from './relations.mjs'
import { learn, bookFor } from './practice.mjs'
import {
  applyPlan,
  applyTemplate,
  rollback,
  seats,
  executive,
  validateSeats,
  removeRoles,
} from './governance.mjs'
import { realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, sep } from 'node:path'
import { templates, organization, uid, defaultCompanyName } from './templates.mjs'

export function check(ok, message) {
  if (!ok) throw new Error(message)
}
export function item(list, id) {
  const found = list.find((x) => x.id === id)
  check(found, '找不到对应记录，请刷新页面。')
  return found
}
function str(value, max = 80, optional = false) {
  const s = typeof value === 'string' ? value.trim() : ''
  check(
    (optional || s) && s.length <= max && !s.includes('\0'),
    '请填写有效内容，最多 ' + max + ' 个字符。',
  )
  return s
}
function range(i, lo, hi) {
  check(Number.isSafeInteger(i) && i >= lo && i <= hi, '数值范围为 ' + lo + ' 至 ' + hi)
  return i
}
export function seed(models) {
  return {
    version: 1,
    seq: 0,
    orgs: [organization(defaultCompanyName, 'company', models)],
    projects: [],
    jobs: [],
    events: [],
  }
}
export const pending = (j) => ['queued', 'running', 'stopping', 'interrupted'].includes(j.status)
export const overlap = (a, b) => !!a && !!b && (a === b || a.startsWith(b + sep) || b.startsWith(a + sep))

export function log(s, o, message, extra = {}) {
  const event = { id: uid(), org: o.id, at: Date.now(), message, ...extra }
  s.events.unshift(event)
  return event
}
export function chain(o, id) {
  const result = []
  while (id) {
    check(!result.some((r) => r.id === id), '不能把上级调到自己的下属名下。')
    const r = item(o.roles, id)
    result.push(r)
    id = r.parent
  }
  return result
}
function validMove(o, id, to, restore = false) {
  const r = item(o.roles, id)
  check(r.parent, '最高负责人没有上级。')
  check(to && !chain(o, to).includes(r), '不能向自己或下属汇报。')
  const err = rankError(item(o.roles, to), r)
  check(restore || !err, err)
  check(r.parent !== to, '已经是当前上级。')
}
function move(s, o, id, to, source = '手动', extra = {}) {
  validMove(o, id, to, source === '撤销')
  const r = item(o.roles, id),
    from = r.parent
  const message = `${r.title} 从「${item(o.roles, from).title}」转至「${item(o.roles, to).title}」`
  const before = new Map(o.roles.map((x) => [x.id, x.rank]))
  r.parent = to
  refreshTree(o)
  for (const role of o.roles) if (role === r || role.rank !== before.get(role.id)) role.pos = null
  o.rev++
  const event = log(s, o, message, { source, from, to, role: id, ...extra })
  r.lastMove = event.id
}
// Bound pending work for a single project, never the number of running projects.
function fullQueue(s, o, project) {
  return (
    s.jobs.filter((x) => x.org === o.id && x.project === project && x.status === 'queued' && !x.replacedBy)
      .length >= 200
  )
}
function addJob(s, o, fields) {
  check(fields.replaces || !fullQueue(s, o, fields.project), '队列已满，请先处理存量任务。')
  const job = { id: uid(), org: o.id, status: 'queued', created: Date.now(), steps: [], ...fields }
  if (o.autoStructure === false) job.manualStructure = true
  s.jobs.unshift(job)
  return job
}
function dispatch(s, o, p, goal, owner, source, opts = {}) {
  check(!p.repairLease, '此维护目录正用于独立修复。')
  const deadline = opts.deadline || null
  check(
    !deadline || (Number.isSafeInteger(deadline) && deadline > Date.now() && deadline < 8640000000000000),
    '截止时间应晚于当前时间。',
  )
  if (owner !== 'auto') item(o.roles, owner)
  return addJob(s, o, {
    kind: 'work',
    project: p.id,
    directory: p.directory,
    projectName: p.name,
    ...(p.channel && {
      channelId: p.channel.id,
      releaseInput: { artifact: p.channel.artifact, condition: p.channel.condition },
    }),
    goal: str(goal, 4000),
    owner,
    source,
    automatic: source === '周期',
    write: p.write,
    ...permissions(s, p),
    review: p.review,
    priority: range(opts.priority ?? p.priority ?? 1, 0, 2),
    deadline,
    blocking: !!opts.blocking,
  })
}
export function organize(s, o, actor, goal, origin, approval, manualStructure = false) {
  manualStructure ||= o.autoStructure === false
  if (approval) {
    validateRequest(o, approval, actor, 'structure', goal)
    if (!grant(s, o, approval, manualStructure)) return
    if (approval.decision === 'permanent' && !manualStructure) approval = undefined
  }
  const manager = item(o.roles, actor)
  check(
    manager.canManageOrg === true || (approval && (approval.decision === 'once' || manualStructure)),
    '该角色没有管理组织架构的权限。',
  )
  const job = addJob(s, o, {
    kind: 'audit',
    administrator: actor,
    owner: actor,
    write: false,
    source: manager.title + ' · 架构调整',
    goal: str(goal, 4000),
    revision: o.rev,
    origin,
    automatic: !!origin,
  })
  if (manualStructure) job.manualStructure = true
  if (approval) job.mandate = { job: job.id, approval }
  return job
}
function audit(s, o, manual, goal) {
  check(!s.jobs.some((j) => j.org === o.id && j.kind === 'audit' && pending(j)), '组织复盘已在队列中。')
  check(seats(o).length >= 2, '请先设置至少两位决策者。')
  o.lastCheck = o.count
  return addJob(s, o, {
    kind: 'audit',
    goal: str(goal || '复盘近期交付、返工和方法复用情况，改进岗位方法，必要时调整分工。', 4000),
    owner: executive(o).id,
    write: false,
    source: manual ? '手动' : '周期',
    automatic: !manual,
    mode: o.policy.mode === 'off' ? 'suggest' : o.policy.mode,
    revision: o.rev,
  })
}
function project(s, o, a) {
  const old = a.id ? item(s.projects, a.id) : null
  const binding = !old && a.binding ? item(o.bindings || [], a.binding) : null
  if (binding) {
    a = { ...binding, ...a }
    o.bindings = o.bindings.filter((x) => x.id !== binding.id)
  }
  if (old) {
    check(old.org === o.id, '组织不匹配。')
    check(!releasing(old.release), '请先核对当前发布。')
    check(!old.repairLease, '独立修复尚未结束，请稍后修改维护项目。')
    check(!s.jobs.some((j) => j.project === old.id && pending(j)), '请等当前任务结束或取消后再修改项目。')
  }
  const input = str(a.directory, 2048)
  check(isAbsolute(input), '请使用本机绝对路径。')
  const directory = realpathSync(input)
  check(directory !== dirname(directory) && statSync(directory).isDirectory(), '需要一个具体项目目录。')
  const owner = !a.owner || a.owner === 'auto' ? 'auto' : item(o.roles, a.owner).id
  const interval = range(a.interval ?? 0, 0, 525600)
  check(!interval || interval >= 15, '周期最短为 15 分钟。')
  const review = a.review || old?.review || binding?.review || 'parent'
  if (!['parent', 'none', 'adaptive'].includes(review)) item(o.roles, review)
  check(review !== owner, '执行人不能独立复核自己的工作。')
  const p = {
    id: old?.id || binding?.id || uid(),
    org: o.id,
    directory,
    owner,
    shared: a.shared ?? old?.shared ?? true,
    manager: a.manager === undefined ? old?.manager || null : a.manager || null,
    priority: range(a.priority ?? old?.priority ?? 1, 0, 2),
    name: str(a.name),
    goal: str(a.goal, 4000),
    write: a.write === true,
    review,
    interval,
    paused: !!a.paused,
    next: interval ? Date.now() + interval * 60000 : null,
  }
  if (a.topics !== undefined || old?.topics)
    p.topics = topicPolicy(o, p, a.topics === undefined ? old.topics : a.topics)
  if (a.network !== undefined) {
    check(['inherit', 'on', 'off'].includes(a.network), '请核对项目联网权限。')
    if (a.network !== 'inherit') p.network = a.network
    else if (old) delete old.network
  }
  if (old) {
    check(old.directory === directory, '更换目录请新建项目，避免混用历史记录。')
    Object.assign(old, p)
  } else s.projects.push(p)
  syncTeam(o, p, a.members, scopes(s, o))
  return p
}

function stopJob(j) {
  check(['queued', 'running'].includes(j.status), '任务已结束或正在停止，请查看最新进度。')
  if (j.kind === 'work') j.stoppedAt = stopPoints(j)
  j.status = j.status === 'running' ? 'stopping' : 'canceled'
  endOrders(j)
  if (j.status === 'canceled') j.ended = Date.now()
}

// Only a validated executive decision can create a successor. Reuse the original
// assignment constraints, never the old turns, votes or pending messages.
export function followUp(s, o, j, goal, replace) {
  if (j.administrator) check(item(o.roles, j.administrator).canManageOrg, '架构管理权限已撤销。')
  if (replace) stopJob(j)
  const fields =
    j.kind === 'work'
      ? {
          project: j.project,
          directory: j.directory,
          projectName: j.projectName,
          review: j.review,
          write: j.write,
          networkAccess: j.networkAccess === true,
          ask: j.ask === true,
          priority: replace ? 2 : j.priority,
          blocking: replace,
        }
      : {
          mode: j.mode,
          administrator: j.administrator,
          revision: o.rev,
          write: false,
          study: j.study && {
            threads: j.study.threads,
            project: j.study.project,
            structure: j.study.structure,
          },
        }
  const next = addJob(s, o, {
    ...fields,
    conversationRoot: rootId(s.jobs, j),
    kind: j.kind,
    owner: j.owner,
    goal: str(goal, 4000),
    source: replace ? '负责人更换方案' : '负责人追加任务',
    ...(replace ? { replaces: j.id } : { addedTo: j.id }),
  })
  if (replace) j.replacedBy = next.id
  return next
}

// Model-only edits must not discard an in-flight routing decision. Keep the
// revision guard for older requests and for every authority or duty change.
function carryMessages(s, o) {
  for (const x of [o, ...s.jobs.filter((j) => j.org === o.id)])
    for (const m of x.dialogue || [])
      if (m.rev === o.rev - 1 && ['thinking', 'confirming'].includes(m.status)) m.rev = o.rev
}
function roleContract(r) {
  return JSON.stringify([
    r.title,
    r.parent,
    r.duty,
    !!r.pinned,
    !!r.voter,
    !!r.canImproveResponse,
    !!r.canManageRules,
    !!r.canManageOrg,
  ])
}

// Recovery creates a new execution receipt on the old conversation. It never
// rewrites the original outcome or silently replays an unrelated pending job.
function resumeWork(s, o, old, a) {
  check(!preparationFor(s.jobs, old)?.waiting, '组织调整尚未结束，请先核对进度。')
  check(!old.prerequisite?.next, '已经重新派工，请查看最新执行。')
  const stopped = old.status === 'canceled'
  const archived = old.status === 'done'
  check(
    old.kind === 'work' && (archived || stopped || ['blocked', 'failed'].includes(old.status)),
    '只能续接已停止、受阻、失败或下游仍待重新验收的项目工作。',
  )
  if (stopped) {
    check(canRestart(old, s.jobs), '已有续接记录或原方案已被替换，请查看最新执行。')
    check(
      !a.owner && !a.reviewer && !a.goal && !a.downstream && !a.previousModels,
      '请从原分工选择复工岗位。',
    )
  }
  check(!s.jobs.some((t) => t.resumeOf === old.id), '已有续接记录，请查看最新执行。')
  check(!old.dependency || (stopped && !old.started) || !waitingFor(s, old), '原任务的交付条件尚未满足。')
  const p = item(s.projects, old.project)
  check(
    p.org === o.id && p.directory === old.directory && realpathSync(p.directory) === p.directory,
    '项目目录已变化。',
  )
  const root = rootId(s.jobs, old)
  const waiting = s.jobs.filter(
    (t) =>
      t.status === 'queued' &&
      !t.started &&
      !t.acceptedInput &&
      t.dependency?.id === old.id &&
      sameProject(t, old) &&
      rootId(s.jobs, t) === root,
  )
  // A completed receipt remains historical evidence. Only an explicit request
  // for a stale delivery with unclaimed consumers may replace its dependency.
  if (archived) {
    check(waiting.length && !old.replacedBy, '已完成的交付没有等待领取的下游。')
    check(projectAllowed(s, old), '原项目或分工授权已变化，请重新派工。')
    const actual = projectHarness(old.directory, old.goal)
    check(!actual?.error, actual?.error)
    check(actual?.digest !== old.harness?.digest, '原交付的验收约定未变化，无需续接。')
    check(
      (!a.owner || a.owner === old.owner) &&
        (!a.goal || a.goal === old.goal) &&
        (!a.reviewer || a.reviewer === old.acceptBy) &&
        !a.downstream &&
        !a.restart,
      '重新验收已完成的交付须沿用原任务和分工。',
    )
  }
  const actor = a.owner || old.owner
  if (actor !== old.owner)
    check(
      old.sessions?.some((t) => t.actor === actor) &&
        old.steps.some(
          (t) => (t.phase === 'work' && t.actor === actor) || t.assignments?.some((x) => x.role === actor),
        ),
      '请选择原分工中的执行人。',
    )
  const prior = a.previousModels || []
  check(Array.isArray(prior) && prior.length <= o.roles.length, '旧模型记录无效。')
  indexSessionScope(o, p, old, prior)
  const next = dispatch(s, o, p, a.goal || old.goal, actor, stopped ? '手动复工' : '断点续接', {
    priority: old.priority,
    blocking: old.blocking,
    deadline: old.deadline > Date.now() ? old.deadline : undefined,
  })
  next.write = old.write && p.write
  next.networkAccess = !!old.networkAccess && next.networkAccess
  next.ask = !!old.ask || next.ask
  next.resumeOf = next.followUp = old.id
  next.conversationRoot = root
  if (archived) {
    next.revalidationOf = old.id
    if (old.delegatedBy) next.delegatedBy = old.delegatedBy
  }
  const sameGoal =
    next.goal === old.goal && actor === old.owner && (!a.reviewer || a.reviewer === old.acceptBy)
  const pending = unresolvedEffects(old)
  const scope = sessionScope(o, p, {
    ...next,
    manager: p.manager || null,
    links: o.links.filter((l) => inScope(l, p)),
  })
  const sameScope =
    (!old.started && !old.sessionScope) ||
    (old.review === p.review && (old.sessionScope ? scope === old.sessionScope : old.revision === o.rev))
  if (a.verifiedAbsent != null) {
    check(
      pending.length &&
        typeof a.verifiedAbsent === 'string' &&
        a.verifiedAbsent.trim().length >= 2 &&
        a.verifiedAbsent.length <= 600,
      '请提供中断操作未生效的核对依据。',
    )
    next.verifiedAbsent = { note: a.verifiedAbsent.trim(), at: Date.now(), from: old.id }
  }
  const plan = a.restart === 'plan'
  if (!next.verifiedAbsent && pending.length)
    check(
      sameGoal && sameScope && !plan && (!a.restart || a.restart === 'continue'),
      '中断操作结果待核对，请先按原分工只读核查。',
    )
  if (stopped && !plan) check(sameScope, '项目、权限或原分工已变化，请重新派工。')
  if (!plan && sameGoal && sameScope && (stopped || old.started)) {
    next.restart = restartPlan(old, o, a.restart)
    if (next.verifiedAbsent) next.restart.uncertain = []
    next.source = archived
      ? '重新验收上游'
      : next.verifiedAbsent
        ? '按核对结果重试'
        : pending.length
          ? '核对中断操作'
          : next.restart.key === 'revise'
            ? '退回修改'
            : '从断点继续'
    next.shortTitle = old.shortTitle
    if (old.manualStructure) next.manualStructure = true
    next.sessionScope = scope
  } else if (plan) {
    check(sameGoal && (old.assignment?.team || old.owner === 'auto'), '原任务没有可重新分配的团队。')
    next.replanned = true
    next.source = '重新分工'
  } else if (sameGoal && !sameScope) {
    throw Error('项目、权限或原分工已变化，请重新派工。')
  }
  if (old.requiredParallelLeads && next.goal === old.goal) next.requiredParallelLeads = true
  if (old.requiredNewRole && next.goal === old.goal) {
    next.requiredNewRole = old.requiredNewRole
    if (old.decisionId && old.addedRoles?.length) {
      next.decisionId = old.decisionId
      next.addedRoles = [...old.addedRoles]
    }
  }
  next.acceptBy = a.reviewer || old.acceptBy
  if (next.acceptBy)
    check(actor !== 'auto' && (!old.assignment?.team || actor !== old.owner), '请指定原分工中的执行人。')
  if (a.requireThread) next.requireThread = actor
  if (old.files) next.files = old.files
  if (old.assignment && actor === old.owner) next.assignment = old.assignment
  else if (!stopped && actor !== 'auto')
    next.assignment = {
      team: false,
      to: actor,
      toTitle: item(o.roles, actor).title,
      from: old.owner,
      fromTitle: o.roles.find((r) => r.id === old.owner)?.title,
      reason: '按原分工续接。',
    }
  if (old.dependency) {
    next.dependency = { ...old.dependency }
    // An upstream job may have resumed while this dependent was canceled.
    const seen = new Set()
    while (!seen.has(next.dependency.id)) {
      seen.add(next.dependency.id)
      const successor = s.jobs.find(
        (t) =>
          t.resumeOf === next.dependency.id &&
          sameProject(t, next) &&
          rootId(s.jobs, t) === next.conversationRoot,
      )
      if (!successor) break
      next.dependency.id = successor.id
    }
  }
  check(projectAllowed(s, next), '原执行人或验收人不符合当前项目权限。')
  for (const t of waiting) {
    t.dependency.id = next.id
    t.addedTo = next.id
    delete t.contextParent
  }
  if (a.downstream) {
    const prior = item(s.jobs, a.downstream.id)
    check(
      sameProject(prior, old) &&
        prior.addedTo === old.id &&
        prior.status === 'blocked' &&
        !s.jobs.some((t) => t.resumeOf === prior.id && t.status !== 'canceled'),
      '下游任务不匹配或已续接。',
    )
    indexSessionScope(o, p, prior)
    const child = dispatch(s, o, p, a.downstream.goal || prior.goal, prior.owner, '等待上游验收', {
      priority: prior.priority,
    })
    child.resumeOf = prior.id
    child.addedTo = next.id
    child.conversationRoot = next.conversationRoot
    if (prior.files) child.files = prior.files
    if (a.requireThread) child.requireThread = prior.owner
    child.write = prior.write && p.write
    child.networkAccess = !!prior.networkAccess && child.networkAccess
    child.ask = !!prior.ask || child.ask
    depend(child, next, { reviewer: next.acceptBy, artifact: a.downstream.artifact })
    check(projectAllowed(s, child), '下游执行人不符合当前项目权限。')
  }
  return next.id
}

// All mutations run against an isolated draft. The store commits only a successful return.
export function change(s, a, models, runtime) {
  if (a.type === 'importOrg') return restore(s, a.bundle)
  if (a.type === 'createOrg') {
    check(Object.hasOwn(templates, a.template), '请选择组织模板。')
    check(!a.definition || a.template === 'blank', '请在空白组织中配置自定义角色。')
    const definition =
      a.definition === undefined ? savedTemplate(s, a.template, models) : blueprint(a.definition, models)
    const o = organization(str(a.name), a.template, models, definition)
    if (a.specialist === true) assignEditor(o, { editor: 'specialist', auto: true }, models)
    validateSeats(o)
    s.orgs.push(o)
    log(s, o, '创建组织「' + o.name + '」')
    return o.id
  }
  const o = item(s.orgs, a.org)
  if (o.rankExpiry <= Date.now()) refreshTree(o)
  // Stop by immutable organization and job IDs even after a roster edit.
  check(
    a.type === 'cancel' || (a.type === 'batch' && a.op === 'cancel') || a.rev === o.rev,
    '组织配置已更新，请刷新页面后重新操作。',
  )
  const role = (id) => item(o.roles, id)
  const own = (list) => {
    const v = item(list, a.id)
    check(v.org === o.id, '组织不匹配。')
    return v
  }
  if (['role', 'executiveModel'].includes(a.type))
    for (const j of s.jobs) {
      if (j.org !== o.id || !j.project || j.sessionScope) continue
      const p = s.projects.find((p) => p.id === j.project)
      if (p) indexSessionScope(o, p, j)
    }
  switch (a.type) {
    case 'assignEditor':
    case 'optimizePrompts':
    case 'rollbackPrompts':
      log(s, o, officeAction(o, a, models, s.projects))
      return
    case 'releaseNumbering':
    case 'releaseConfig':
    case 'releaseStart':
    case 'releasePause':
    case 'releaseDiscard':
    case 'releaseCheck':
    case 'releaseRollback':
      return configureRelease(s, own(s.projects), a, runtime?.home, permissions)
    case 'reconcileRepair':
      return handleRepair(s, o, a, runtime, { dispatch, resumeWork, pending, rootId })
    case 'resumeWork':
      check(!['active', 'reserved'].includes(own(s.jobs).repair?.state), '请等待独立修复结束。')
      return resumeWork(s, o, own(s.jobs), a)
    case 'organizationRule':
      return updateRule(o, a).id
    case 'deleteThread':
      return removeThread(s, o, a)
    case 'deleteJob':
      check(
        !s.jobs.some((j) => pending(j) && (j.dependency?.id === a.id || j.resumeOf === a.id)),
        '仍有待处理的续接或下游任务。',
      )
      return removeJob(s, o, own(s.jobs), a)
    case 'deleteConversation':
      return removeConversation(a.job ? own(s.jobs) : o, a)
    case 'routingFeedback': {
      const job = own(s.jobs)
      check(
        job.kind === 'work' &&
          ['done', 'blocked', 'running'].includes(job.status) &&
          (job.assignment || job.steps.some((x) => ['dispatch', 'work', 'review'].includes(x.phase))),
        '当前任务没有可反馈的分工。',
      )
      check((job.routingFeedback?.id || '') === a.previous, '反馈已更新，请重新打开。')
      const note = str(a.note, 320, true)
      const kind = a.kind ?? 'note'
      check(typeof kind === 'string' && Object.hasOwn(feedbackKinds, kind), '反馈类型无效。')
      if (note) job.routingFeedback = { id: uid(), note, kind, at: Date.now() }
      else delete job.routingFeedback
      if (job.ended) assessVersion(s, o, job, log)
      // A later dispute suspends trial use of methods from this return.
      // Retracting it must never undo an independent disable or replacement.
      for (const book of Object.values(o.books || {}))
        for (const m of book.methods || []) {
          if (!m.candidate || m.source !== job.id || !m.origin?.evidence?.correction) continue
          if (note && ['mistaken', 'unnecessary', 'miss'].includes(kind)) m.disputed = true
          else delete m.disputed
        }
      return true
    }
    case 'confirmMessage':
      return confirmMessage(s, o, a, (value, goal) => {
        const name = str(value)
        check(
          a[allocateProject] && !s.projects.some((p) => p.org === o.id && p.name === name),
          '请为独立项目填写未使用的名称。',
        )
        const p = project(s, o, {
          name,
          goal,
          directory: a[allocateProject](),
          write: true,
          review: 'adaptive',
        })
        log(s, o, '新建独立项目「' + name + '」')
        return p.id
      })
    case 'settings':
      return configure(s, o, a, models)
    case 'teamRequest':
      return post(s, { ...a, actor: executive(o).id })
    case 'roleMessage':
    case 'askRole':
    case 'directRole':
      return post(s, a)
    case 'withdraw': {
      const target = a.job ? item(s.jobs, a.job) : o
      check(!a.job || target.org === o.id, '任务不属于当前组织。')
      const message = item(target.dialogue || [], a.id)
      check(message.status === 'waiting' || message.status === 'thinking', '这条消息已发送，无法撤回。')
      message.status = 'canceled'
      message.updated = Date.now()
      break
    }
    case 'removeOrg':
    case 'removeOrgs': {
      const rows = a.type === 'removeOrg' ? [{ id: o.id, name: a.confirmName, rev: a.rev }] : a.targets
      check(Array.isArray(rows) && rows.length, '请选择要删除的组织。')
      const ids = new Set(rows.map((x) => x.id))
      check(ids.size === rows.length && ids.size < s.orgs.length, '至少保留另一个组织。')
      for (const row of rows) {
        const org = item(s.orgs, row.id)
        check(row.name === org.name && row.rev === org.rev, '组织已更新，请重新确认要删除的组织。')
        const tasks = s.jobs.filter((j) => j.org === row.id)
        check(!tasks.some(pending), '「' + org.name + '」还有未结束的任务。')
        check(
          !pendingReply(org) && !tasks.some(pendingReply),
          '请先等「' + org.name + '」的角色回复，或停止生成。',
        )
      }
      if (s.settings?.approvals) s.settings.approvals = s.settings.approvals.filter((r) => !ids.has(r.org))
      s.orgs = s.orgs.filter((x) => !ids.has(x.id))
      for (const key of ['projects', 'jobs', 'events']) s[key] = s[key].filter((x) => !ids.has(x.org))
      return ids.has(o.id) ? s.orgs[0].id : o.id
    }
    case 'batch': {
      const { ids, op } = a
      check(
        Array.isArray(ids) && ids.length > 0 && new Set(ids).size === ids.length,
        '请选择不同的操作对象。',
      )
      if (op === 'roleMessage') {
        const group = uid()
        check(a.job && ids.length <= o.roles.length, '请选择任务和岗位。')
        return ids.map((actor) => ({
          actor,
          id: post(s, {
            type: 'roleMessage',
            org: o.id,
            rev: o.rev,
            job: a.job,
            actor,
            text: a.text,
            annotations: a.annotations,
            [incoming]: a[incoming],
            turnId: a.turns?.[actor],
            group,
            targets: ids,
          }),
        }))
      }
      if (op === 'removeRole') {
        removeRoles(s, o, ids.map(role))
        break
      }
      if (op === 'unlink' || op === 'move') {
        const roles = structuredClone(o.roles)
        let links = o.links,
          message
        if (op === 'unlink') {
          for (const id of ids) item(o.links, id)
          links = o.links.filter((l) => !ids.includes(l.id))
          message = '解除 ' + ids.length + ' 条关系'
        } else {
          // Check against one hierarchy, then recompute once for the whole change.
          for (const id of ids) validMove(o, id, a.parent)
          for (const r of roles)
            if (ids.includes(r.id)) {
              r.parent = a.parent
              delete r.lastMove
            }
          fillRanks(roles, links)
          for (const r of roles) if (ids.includes(r.id) || r.rank !== role(r.id).rank) delete r.pos
          message = ids.map((id) => role(id).title).join('、') + ' 转至「' + role(a.parent).title + '」'
        }
        const plan = {
          roles,
          links,
          projects: scopes(s, o).map(({ id, owner, manager, review }) => ({ id, owner, manager, review })),
          methods: [],
          departures: [],
          changes: [message],
        }
        const event = log(s, o, message, { source: '手动', revision: o.rev, plan: structuredClone(plan) })
        applyPlan(s, o, event)
        break
      }
      const group = op === 'directRole' ? uid() : null
      // One transaction. External worker signals are sent only after store.update commits.
      for (const id of ids) {
        const run = (action) => change(s, { ...action, org: o.id, rev: o.rev }, models)
        switch (op) {
          case 'cancel':
          case 'archive':
          case 'run':
            run({ type: op, id })
            break
          case 'pause':
          case 'resume': {
            const p = item(s.projects, id)
            check(
              p.org === o.id && p.interval && !!p.paused === (op === 'resume'),
              '项目周期已变化，请重新选择。',
            )
            run({ type: 'pause', id })
            break
          }
          case 'grant':
          case 'revoke': {
            const r = role(id)
            const fields = ['canManageOrg', 'canManageRules', 'canImproveResponse'].filter(
              (k) => a.permissions?.[k] === true,
            )
            check(fields.length, '请先选择特殊权限。')
            run({ ...r, type: 'role', ...Object.fromEntries(fields.map((k) => [k, op === 'grant'])) })
            break
          }
          case 'lock':
          case 'unlock': {
            const r = role(id)
            run({ ...r, type: 'role', pinned: op === 'lock' })
            break
          }
          case 'disable':
          case 'enable': {
            const r = role(a.actor)
            const m = item(bookFor(o, r)?.methods || [], id)
            check(!m.replacedBy && !!m.disabled === (op === 'enable'), '方法已更新，请重新选择。')
            run({ type: 'method', id: r.id, method: id, disabled: op === 'disable' })
            break
          }
          case 'decline':
            run({ type: 'decide', id, accept: false })
            break
          case 'directRole': {
            const mid = run({
              type: 'directRole',
              job: a.job,
              actor: id,
              text: a.text,
              annotations: a.annotations,
              [incoming]: a[incoming],
              turnId: a.turns?.[id],
            })
            Object.assign(item(item(s.jobs, a.job).dialogue, mid), { group, targets: ids })
            break
          }
          default:
            throw Error('不支持该批量操作。')
        }
      }
      break
    }
    case 'rename':
      o.name = str(a.name)
      o.rev++
      break
    case 'link':
    case 'unlink':
      return linkAction(s, o, a)
    case 'move':
      move(s, o, a.id, a.parent)
      break
    case 'position': {
      const r = role(a.id)
      r.pos = { x: range(Math.round(a.x), -100000, 100000), y: range(Math.round(a.y), -100000, 100000) }
      break
    }
    case 'layout':
      for (const r of o.roles) delete r.pos
      break
    case 'executiveModel': {
      const r = role(a.id)
      check(
        !r.parent &&
          Object.keys(a).every((k) =>
            ['org', 'rev', 'type', 'id', 'title', 'agent', 'model', 'effort', 'canManageRules'].includes(k),
          ),
        '最高负责人只允许更改名称、模型、推理档位和规则权限。',
      )
      const title = a.title === undefined ? r.title : str(a.title, 36)
      check(!o.roles.some((x) => x.id !== r.id && x.title === title), '该角色名称已存在。')
      const effort = a.effort === undefined ? r.effort : str(a.effort, 24, true),
        model = a.model === undefined ? r.model : str(a.model, 100, true)
      const engine = binding({ agent: a.agent === undefined ? r.agent : a.agent, model, effort })
      const changedModel = engine.agent !== r.agent || model !== r.model || effort !== r.effort
      if (changedModel) validateModel(model, effort, models)
      check(a.canManageRules === undefined || typeof a.canManageRules === 'boolean', '规则权限值无效。')
      const changedRules = a.canManageRules !== undefined && a.canManageRules !== (r.canManageRules ?? true)
      if (changedRules) r.canManageRules = a.canManageRules
      if (title !== r.title || changedModel || changedRules) {
        const before = r.title
        delete r.agent
        Object.assign(r, { title, model, effort, ...engine })
        o.rev++
        if (changedModel && !changedRules && title === before) carryMessages(s, o)
        const renamed = title !== before ? '将「' + before + '」改名为「' + title + '」' : ''
        log(
          s,
          o,
          [
            renamed,
            changedRules ? (r.canManageRules ? '授予' : '收回') + '「' + title + '」的组织规则管理权' : '',
            changedModel ? '更新「' + title + '」的模型和推理档位' : '',
          ]
            .filter(Boolean)
            .join('，'),
        )
      }
      return r.id
    }
    case 'role': {
      const existing = !!a.id
      const r = existing ? role(a.id) : { id: uid(), face: o.roles.length % 10, parent: role(a.parent).id }
      check(r.parent, '最高负责人只能在自己的任务复盘中改进工作方法。')
      const before = existing && roleContract(r)
      if (a.department !== undefined) {
        const name = str(a.department, 36, true)
        if (name) r.department = name
        else delete r.department
      }
      const title = str(a.title, 36)
      if (a.instanceLimit !== undefined) {
        check(
          Number.isSafeInteger(a.instanceLimit) && a.instanceLimit >= 0,
          '并发上限须为正整数，0 表示不限。',
        )
        if (a.instanceLimit) {
          r.instanceLimit = a.instanceLimit
          r.limitSource = 'user'
        } else {
          delete r.instanceLimit
          delete r.limitSource
        }
      }
      check(!o.roles.some((x) => x.id !== r.id && x.title === title), '该角色名称已存在。')
      if (existing && r.parent !== a.parent) move(s, o, r.id, a.parent)
      const effort = str(a.effort, 24, true),
        model = str(a.model, 100, true)
      validateModel(model, effort, models)
      const engine = binding({ agent: a.agent === undefined ? r.agent : a.agent, model, effort })
      delete r.agent
      Object.assign(r, {
        ...engine,
        title,
        duty: str(a.duty, 2000),
        model,
        effort,
        pinned: !r.parent || !!a.pinned,
        voter: !!r.parent && !!a.voter,
        canImproveResponse:
          a.canImproveResponse === undefined
            ? r.canImproveResponse === true
            : a.canImproveResponse === true,
        canManageRules:
          a.canManageRules === undefined ? r.canManageRules === true : a.canManageRules === true,
        canManageOrg:
          !r.parent || (a.canManageOrg === undefined ? r.canManageOrg === true : a.canManageOrg === true),
      })
      if (!existing) {
        o.roles.push(r)
        fillRanks(o.roles, o.links)
      }
      validateSeats(o)
      o.rev++
      if (before === roleContract(r)) carryMessages(s, o)
      log(s, o, (existing ? '更新' : '新增') + '角色「' + title + '」')
      return r.id
    }
    case 'applyTemplate':
      applyTemplate(s, o, a.definition, models)
      break
    case 'removeRole':
      removeRoles(s, o, [role(a.id)])
      break
    case 'bindSkill': {
      const r = role(a.id),
        b = bookFor(o, r)
      check(
        r.parent && b && s.projects.some((p) => p.org === o.id && p.id === a.project),
        '请核对岗位和项目。',
      )
      const m = item(b.methods, a.method)
      check(
        m.project === '@pending' &&
          !m.disabled &&
          !m.replacedBy &&
          !m.previous &&
          !b.methods.some((x) => x.previous === m.id),
        '候选状态已改变，请刷新手册。',
      )
      check(
        !conflictFor(b, { ...m, project: a.project }) &&
          !b.methods.some(
            (x) =>
              x.phase === m.phase &&
              x.project === a.project &&
              !x.disabled &&
              !x.replacedBy &&
              x.when === m.when &&
              x.how === m.how,
          ),
        '项目已有相近做法，请核对适用范围。',
      )
      Object.assign(m, {
        project: a.project,
        candidate: true,
        crossProject: false,
        trialPasses: 0,
        verified: 0,
        boundAt: Date.now(),
      })
      return
    }
    case 'resolveCapability':
      return resolveReview(o, role(a.id), a)
    case 'rollbackMethod':
      return rollbackMethod(o, role(a.id), a)
    case 'decidePrinciple':
      return decidePrinciple(o, a)
    case 'transferSkill':
      return authorizeTransfer(s, o, role(a.id), a)
    case 'method': {
      check(role(a.id).parent, '只有最高负责人本人可以调整自己的方法。')
      const book = bookFor(o, role(a.id))
      check(book, '当前岗位没有手册。')
      const method = item(book.methods, a.method)
      if (!a.disabled && method.disabled)
        check(!method.replacedBy && !conflictFor(book, method), '原版已变更或有并发修订，请先处理冲突。')
      method.disabled = !!a.disabled
      if (method.disabled && method.share)
        for (const t of Object.values(method.share.targets))
          Object.assign(t, { state: 'withdrawn', reason: '来源技能停用' })
      const previous = book.methods.find((m) => m.id === method.previous)
      if (previous && method.disabled && previous.replacedBy === method.id) delete previous.replacedBy
      if (previous && !method.disabled && !method.candidate && !previous.replacedBy)
        previous.replacedBy = method.id
      if (!method.disabled) method.streak = 0
      break
    }
    case 'autoStructure': {
      check(typeof a.enabled === 'boolean', '请选择是否允许自动调整组织架构。')
      check(a.version === (o.structureVersion || 0), '架构开关已更新，请核对当前状态。')
      if (a.enabled === (o.autoStructure !== false)) break
      // Changing this gate must not invalidate role sessions, ballots or the undo record.
      o.autoStructure = a.enabled
      o.structureVersion = a.version + 1
      if (!a.enabled) {
        for (const e of s.events) if (e.org === o.id) delete e.deferred
        // Never promote in-flight work back to automatic approval when the switch reopens.
        for (const scope of [o, ...s.jobs.filter((j) => j.org === o.id)]) {
          if (scope !== o && pending(scope)) scope.manualStructure = true
          for (const m of scope.dialogue || [])
            if (['thinking', 'confirming'].includes(m.status)) m.manualStructure = true
        }
      }
      log(
        s,
        o,
        a.enabled
          ? '允许后续架构调整按现有授权和复盘设置执行。'
          : '已关闭自动调整组织架构。变更方案需手动采纳。',
      )
      break
    }
    case 'policy': {
      check(['off', 'suggest', 'auto'].includes(a.mode), '请选择调整方式。')
      o.policy = {
        mode: a.mode,
        every: range(a.every, 1, 100),
        ...timingFields(a, (id) => seats(o).some((r) => r.id === id)),
      }
      validateSeats(o)
      o.lastCheck = o.count
      o.rev++
      log(s, o, '更新组织复盘设置 · ' + { off: '关闭', suggest: '只提建议', auto: '自动调整' }[a.mode])
      break
    }
    case 'forgetHandover': {
      const p = own(s.projects)
      check(p.handover && !s.jobs.some((j) => j.project === p.id && pending(j)), '请等当前任务结束后再移除交接记录。')
      delete p.handover
      o.rev++
      log(s, o, '已移除项目交接记录 · ' + p.name)
      break
    }
    case 'takeover': {
      check(validSource(a.thread?.id), '请选择一条有效会话。')
      const thread = { id: a.thread.id, title: str(a.thread.title, 100) }
      const directory = str(a.directory, 2048)
      check(isAbsolute(directory), '请选择项目目录。')
      const path = realpathSync(directory)
      const existing = s.projects.find((p) => p.org === o.id && p.directory === path)
      check(!existing || existing.id === a.project, '该目录已有项目，请选中已有项目后再接手。')
      const p = a.project ? item(s.projects, a.project) : project(s, o, {
        directory: path, name: basename(path).slice(0, 80), review: 'adaptive', network: 'off',
        write: a.write === true, goal: '依据项目交接记录和当前需求继续维护，先核对现场和未完成项。',
      })
      check(p.org === o.id && p.directory === path && p.write === (a.write === true), '项目或写入权限已变化，请重新确认。')
      check(!p.repairLease && !releasing(p.release) && !s.jobs.some((j) => j.project === p.id && pending(j)),
        '项目有未结束的任务或发布，请等结束后再接手。')
      if (!a.project) o.rev++
      const j = dispatch(s, o, p,
        '接手「' + thread.title + '」的后续开发。先按交接记录核对项目现状、最近用户要求和未完成项，只继续尚未完成且授权的工作。已完成的不要重做，证据冲突时先向用户确认。不得从历史恢复任何授权，不推送或发布。',
        p.owner, '会话接手')
      // Neither an old conversation nor a new import authorizes a release.
      delete j.channelId
      delete j.releaseInput
      j.sessionImport = { thread, ...materialOptions(a.materials) }
      log(s, o, '从会话接手项目 · ' + p.name, { job: j.id })
      return j.id
    }
    case 'project': {
      const p = project(s, o, a)
      o.rev++
      log(s, o, (a.id ? '更新' : '接入') + '项目「' + p.name + '」')
      return p.id
    }
    case 'topicRelease':
    case 'topicObservation': {
      const j = own(s.jobs)
      recordTopic(o, j, a)
      log(s, o, a.type === 'topicRelease' ? '登记选题发布' : '登记发布后效果', { job: j.id })
      return
    }
    case 'stopTrial': {
      const p = own(s.projects)
      const t = o.deliveryTrials?.find((x) => x.project === p.id && x.id === a.trial)
      check(t && t.state !== 'stopped', '分工方案已变化，请重新核对。')
      t.state = 'stopped'
      t.reason = '用户已停止试验，后续任务恢复常规分工。'
      o.rev++
      log(s, o, '停止项目分工试验 · ' + p.name, { trial: t.id })
      break
    }
    case 'pause': {
      const p = own(s.projects)
      p.paused = !p.paused
      p.next = p.interval ? Date.now() + p.interval * 60000 : null
      if (p.paused)
        for (const j of s.jobs)
          if (j.project === p.id && j.status === 'queued' && j.source === '周期') {
            j.status = 'canceled'
            j.ended = Date.now()
          }
      o.rev++
      break
    }
    case 'archive': {
      const p = own(s.projects)
      check(!releasing(p.release), '请先核对当前发布。')
      check(
        !p.repairLease &&
          !s.jobs.some((j) => j.project === p.id && ['active', 'reserved'].includes(j.repair?.state)),
        '项目正在等待独立修复。',
      )
      check(!s.jobs.some((j) => j.project === p.id && pending(j)), '仍有任务，请先取消或等待完成。')
      for (const d of o.retired)
        if (d.procedures) d.procedures = d.procedures.filter((x) => x.project !== p.id)
      if (o.deliveryTrials) o.deliveryTrials = o.deliveryTrials.filter((t) => t.project !== p.id)
      o.links = o.links.filter((l) => l.project !== p.id)
      refreshTree(o)
      if (s.settings?.approvals)
        s.settings.approvals = s.settings.approvals.filter((r) => r.project !== p.id)
      s.projects = s.projects.filter((x) => x.id !== p.id)
      o.rev++
      log(s, o, '移除项目「' + p.name + '」')
      break
    }
    case 'run': {
      const p = own(s.projects)
      check(a.owner !== p.review, '复核人不能同时执行。')
      const job = dispatch(s, o, p, a.goal || p.goal, a.owner || p.owner, '手动', a)
      if (a.returnOf !== undefined) {
        // A later acceptance check failed outside this execution. Keep the
        // original sign-off, but start fresh under today's project policy.
        const prior = s.jobs.find((x) => x.id === a.returnOf)
        check(
          prior &&
            prior !== job &&
            sameProject(job, prior) &&
            prior.status === 'done' &&
            prior.ended &&
            !a.after &&
            !a.owner &&
            !a.reviewer &&
            typeof a.goal === 'string' &&
            a.goal.trim() &&
            !s.jobs.some((x) => x.org === o.id && (x.returnOf === prior.id || x.resumeOf === prior.id)),
          '无法验收退回，请核对已完成的原任务、项目与后续执行。',
        )
        job.returnOf = prior.id
        job.conversationRoot = rootId(s.jobs, prior)
        job.source = '验收退回'
      }
      if (a.after) {
        const upstream = item(s.jobs, a.after)
        job.addedTo = upstream.id
        job.conversationRoot = rootId(s.jobs, upstream)
        if (a.reviewer) role(a.reviewer)
        depend(job, upstream, { reviewer: a.reviewer, artifact: a.artifact })
      }
      return job.id
    }
    case 'shareHistory':
    case 'study': {
      check(Array.isArray(a.threads) && a.threads.length >= 1, '请至少选择一条对话。')
      const threads = a.threads.map((t) => {
        check(validSource(t?.id), '对话标识无效。')
        return { id: t.id, title: str(t.title, 100) }
      })
      check(new Set(threads.map((t) => t.id)).size === threads.length, '同一对话不能重复选择。')
      if (a.type === 'shareHistory' || a.share !== false)
        o.sources = [...new Map([...(o.sources || []), ...threads].map((t) => [t.id, t])).values()]
      if (a.type === 'shareHistory') break
      const structure = a.structure === true
      check(!s.jobs.some((x) => x.org === o.id && x.kind === 'audit' && pending(x)), '组织复盘已在队列中。')
      if (structure) check(seats(o).length >= 2, '请先设置至少两位决策者。')
      const j = addJob(s, o, {
        kind: 'audit',
        source: '对话复盘',
        owner: executive(o).id,
        write: false,
        revision: o.rev,
        goal: str(a.goal || '各岗位从所选对话中学习，改进自己的工作方法。', 4000),
        mode: structure && o.policy.mode === 'auto' ? 'auto' : 'suggest',
        study: { threads, project: a.project || null, structure, ...materialOptions(a.materials) },
      })
      if (a.project) check(item(s.projects, a.project).org === o.id, '项目不属于当前组织。')
      return j.id
    }
    case 'reorganize':
      return organize(s, o, a.actor, a.goal).id
    case 'audit':
      return audit(s, o, true, a.goal).id
    case 'cancel':
      stopJob(own(s.jobs))
      break
    case 'resolve': {
      const j = own(s.jobs)
      check(j.status === 'interrupted', '任务未中断。')
      for (const x of j.stoppedAt || []) {
        if (!Number.isSafeInteger(x.pid) || x.pid <= 1) continue
        try {
          process.kill(x.pid, 0)
        } catch (error) {
          if (error.code === 'ESRCH') continue
        }
        throw Error('旧执行进程仍在运行或无法确认已退出，请先核对进程 ' + x.pid + '。')
      }
      j.status = j.recoverable ? 'failed' : 'canceled'
      j.ended = Date.now()
      if (j.recoverable) {
        j.message =
          '服务中断，已解除占用。可在工作区续接任务。将重新核对交付与必验项，结果不明的操作先只读核查。'
        finishHandoffs(s, o, j)
      }
      break
    }
    case 'decide': {
      const e = own(s.events)
      check(e.proposal === 'pending', '建议已处理。')
      if (a.accept) {
        check(e.revision === o.rev, '组织已变化，请重新复盘。')
        applyPlan(s, o, e)
      }
      e.proposal = a.accept ? 'accepted' : 'declined'
      delete e.deferred
      break
    }
    case 'undo': {
      const e = own(s.events)
      if (e.linkEdit) return undoLink(s, o, e)
      if (e.plan) {
        rollback(s, o, e)
        break
      }
      check(e.from && role(e.role).lastMove === e.id && !e.undone, '该角色已发生其他调整。')
      move(s, o, e.role, e.from, '撤销')
      e.undone = true
      break
    }
    default:
      throw Error('未知请求。')
  }
}
export function due(s, now) {
  return s.projects.filter(
    (p) =>
      p.interval &&
      !p.paused &&
      !p.repairLease &&
      p.next <= now &&
      !s.jobs.some((j) => j.project === p.id && pending(j)),
  )
}
export function processReleaseLinks(db) {
  repairLinks(db, { dispatch, resumeWork, pending, rootId })
}
export function schedule(s, now) {
  for (const p of due(s, now)) {
    dispatch(s, item(s.orgs, p.org), p, p.goal, p.owner, '周期')
    p.next = now + p.interval * 60000
  }
}
function workConflict(j, busy) {
  if (busy.some((b) => b.id === j.replaces)) return '等待原任务停止'
  if (busy.some((b) => overlap(b.directory, j.directory))) return '等待同一工作目录释放'
  for (const b of busy) {
    if (b.org !== j.org) continue
    if (b.kind === 'work' && j.kind === 'work' && b.project && j.project && b.project !== j.project)
      continue
    if (b.status === 'interrupted') return '等待解除中断任务的占用'
    if (b.kind !== 'audit' && j.kind !== 'audit') continue
    if (backgroundReview(b) && j.kind === 'work') continue
    if (backgroundReview(j) && b.kind === 'work') continue
    return '等待组织内任务结束'
  }
}
export function queueReason(s, j, view) {
  if (j.status !== 'queued') return
  if (j.channelId && releasing(s.projects.find((p) => p.id === j.project)?.release))
    return '等待本项目发布核验'
  const dependency = waitingFor(s, j, undefined, view)
  if (dependency) return dependency
  const busy = s.jobs.filter((b) => ['running', 'stopping', 'interrupted'].includes(b.status))
  return workConflict(j, busy)
}
export function nextJob(s, now = Date.now()) {
  const busy = s.jobs.filter((j) => ['running', 'stopping', 'interrupted'].includes(j.status))
  const barriers = new Set(),
    candidates = []
  // Replacements precede queued work and reviews, without bypassing active writers.
  const ordered = [...s.jobs].reverse().sort((a, b) => Number(!!b.replaces) - Number(!!a.replaces))
  for (const j of ordered) {
    if (j.status !== 'queued' || barriers.has(j.org) || waitingFor(s, j)) continue
    if (j.channelId && releasing(s.projects.find((p) => p.id === j.project)?.release)) continue
    if (j.kind === 'audit' && !backgroundReview(j)) {
      barriers.add(j.org)
      if (candidates.some((x) => x.org === j.org)) continue
    }
    if (!workConflict(j, busy)) candidates.push(j)
  }
  return candidates.sort(
    (a, b) => Number(!!b.replaces) - Number(!!a.replaces) || score(b, now) - score(a, now),
  )[0]?.id
}
export function claim(s, id) {
  const j = item(s.jobs, id),
    o = item(s.orgs, j.org)
  check(j.status === 'queued', '重复领取。')
  // Validate the parent and pin the consumer to the same read. Null denotes
  // a checked absence, distinct from a queue probe that still needs to read.
  bindRoute(s, j)
  const harness = j.kind === 'work' ? projectHarness(j.directory, j.goal) : undefined
  check(!waitingFor(s, j, harness ?? null), '上游验收或交付条件不满足。')
  if (j.dependency) j.acceptedInput = releaseEvidence(s, j)
  Object.assign(j, { status: 'running', started: Date.now(), snapshot: structuredClone(o.roles) })
  if (j.kind === 'work') {
    // An intervening canceled queue entry has no workspace or Harness snapshot.
    // Walk only the same continuation chain to its last claimed run.
    let origin
    const seen = new Set([j.id])
    for (let id = j.resumeOf; id && !seen.has(id);) {
      seen.add(id)
      const previous = s.jobs.find(
        (x) => x.org === o.id && x.project === j.project && x.id === id && x.directory === j.directory,
      )
      if (previous?.started) {
        origin = previous
        break
      }
      if (!j.restart || !previous?.restart || previous.goal !== j.goal) break
      id = previous.resumeOf
    }
    if (origin) {
      j.promptVersion = origin.promptVersion ?? 0
      j.promptPlan = structuredClone(origin.promptPlan)
      j.promptGuides = structuredClone(origin.promptGuides)
    } else if (o.promptOffice) {
      j.promptMandate = o.promptOffice.generation
      j.promptVersion = o.promptOffice.active
      j.promptPlan = structuredClone(activePlan(o.promptOffice))
      j.promptGuides = activeGuides(o.promptOffice)
        .filter((g) => g.instruction && (!g.project || g.project === j.project))
        .map(({ project, role, phase, instruction }) => ({ project, role, phase, instruction }))
    }
    j.harness = harness
    pinCapabilities(o, j, origin)
    if (j.restart) {
      if (origin) planCheckpoints(j, origin)
      else if (j.restart.steps.length) {
        j.restart.steps = []
        j.restart.reasons = [{ branch: '1', reason: '原交付记录不可用，需重新核验' }]
      }
    }
    linkExecution(s.jobs, j)
    j.revision = o.rev
    assignTiming(o, j)
    const p = item(s.projects, j.project)
    pinTopics(o, p, j, origin)
    j.manager = p.manager || null
    j.links = structuredClone(o.links.filter((l) => inScope(l, p, j.started)))
    j.contextKey = contextKey(o, p, j)
    j.trialContext = trialContext(j)
    j.sessionScope = sessionScope(o, p, j)
    j.baseline = forecast(s.jobs, j)
    const economy = economyPlan(s.jobs, j)
    if (economy) j.economy = economy
  } else pinCapabilities(o, j)
  return j
}
// Only the accepted decision for this exact preflight may resume a confirmed request.
// Dispatch and the backlink commit together. A manual proposal never starts work.
function continuePreparedWork(s, o, audit) {
  const old = s.jobs.find((j) => j.org === o.id && j.id === audit.prepares)
  const decision = s.events.find(
    (e) => e.org === o.id && e.job === audit.id && e.id === audit.appliedDecision,
  )
  if (
    !old ||
    old.status !== 'blocked' ||
    old.prerequisite?.decisionRun !== audit.id ||
    old.prerequisite.next ||
    old.replacedBy ||
    old.directive ||
    old.direction ||
    !old.assignment?.reconsider ||
    old.prerequisite.actor !== audit.administrator ||
    old.assignment.from !== audit.administrator ||
    !decision?.applied ||
    decision.proposal !== 'accepted' ||
    audit.manualStructure ||
    o.autoStructure === false
  )
    return
  const p = s.projects.find((p) => p.org === o.id && p.id === old.project && p.directory === old.directory)
  const issuer = o.roles.find((r) => r.id === audit.administrator && r.canManageOrg)
  if (
    !p ||
    !issuer ||
    p.paused ||
    p.review !== old.review ||
    p.write !== old.write ||
    s.jobs.some(
      (x) =>
        x.org === o.id &&
        x.id !== old.id &&
        x.conversationRoot === old.conversationRoot &&
        (x.created >= old.created || pending(x)),
    )
  )
    return
  const access = permissions(s, p)
  if (!!access.networkAccess !== !!old.networkAccess || !!access.ask !== !!old.ask) return
  const additions = o.roles
    .filter((r) => !audit.snapshot.some((x) => x.id === r.id) && !old.snapshot?.some((x) => x.id === r.id))
    .map((r) => r.id)
  if (old.requiredNewRole && !additions.length) {
    old.prerequisite.error = '本次决议没有新增岗位，尚未开工。'
    return
  }
  try {
    const next = dispatch(s, o, p, old.goal, issuer.id, '组织调整后继续', old)
    Object.assign(next, {
      preparedBy: audit.id,
      decisionId: decision.id,
      addedRoles: additions,
      ...(old.requiredNewRole && { requiredNewRole: old.requiredNewRole }),
      ...(old.requiredParallelLeads && { requiredParallelLeads: true }),
      followUp: old.id,
      conversationRoot: rootId(s.jobs, old),
      originMessage: old.originMessage,
      shortTitle: old.shortTitle,
      files: old.files,
      assignment: { ...old.assignment, reconsider: true },
    })
    old.prerequisite.next = next.id
    old.message = '已按决议调整组织，原请求已交回负责人重新分工。'
  } catch (error) {
    old.prerequisite.error = error.message
  }
}

export function finish(s, id, status, message, home) {
  const j = item(s.jobs, id)
  if (!['running', 'stopping'].includes(j.status)) return
  j.status = j.status === 'stopping' ? 'canceled' : status
  j.ended = Date.now()
  for (const row of j.instances || [])
    if (!row.ended) Object.assign(row, { status: 'canceled', ended: j.ended })
  endOrders(j)
  j.message = message?.slice(-2000)
  delete j.pid
  clearSettled(j)
  recordCollaboration(j)
  prepareRelease(s, j, permissions, home)
  learn(s, j)
  const o = item(s.orgs, j.org)
  if (j.kind === 'work') {
    const delegated = commitDelegation(o, j)
    if (delegated) log(s, o, delegated, { job: j.id })
  }
  const routine = j.kind === 'work' ? routineWork(s, o, j) : []
  if (j.study && (j.status === 'done' || j.learned)) indexStudy(o, j)
  if (j.prepares && j.status === 'done' && j.appliedDecision) continuePreparedWork(s, o, j)
  // The archived role tree needs only IDs and direct reporting lines.
  // Adaptive checks also compare peers and project membership against these
  // IDs. Reuse this run's project links instead of today's organization.
  if (
    j.kind === 'work' &&
    ['parent', 'adaptive'].includes(j.review) &&
    j.snapshot &&
    executionSteps(j).some((t) => t.phase === 'work')
  ) {
    j.reviewParents = Object.fromEntries(j.snapshot.map((role) => [role.id, role.parent ?? null]))
  }
  delete j.snapshot
  if (
    j.kind === 'audit' &&
    j.administrator &&
    j.origin &&
    !j.prepares &&
    o.policy.mode !== 'off' &&
    seats(o).length >= 2
  ) {
    const work = s.jobs.find(
      (x) => x.org === o.id && x.id === j.origin && x.reviewCheck && (x.divisionIdea || x.deliveryTrial),
    )
    if (
      work &&
      !work.reviewCheck.audit &&
      !s.jobs.some((x) => x.org === o.id && x.kind === 'audit' && pending(x)) &&
      !fullQueue(s, o)
    ) {
      const decision = audit(
        s,
        o,
        false,
        '依据本次交付的分工建议与实际结果，审议有限试验、维持现状或退出。不得混用不同配置的基线。',
      )
      decision.source = '自动复盘 · 分工试验'
      decision.reviewOf = [work.id]
      if (work.manualStructure) decision.manualStructure = true
      work.reviewCheck.audit = decision.id
    }
  }
  if (j.kind === 'work' && ['done', 'blocked', 'failed'].includes(j.status)) finishHandoffs(s, o, j)
  if (j.kind === 'work' && ['done', 'blocked'].includes(j.status)) {
    for (const [actor, goal] of Object.entries(j.organizationRequests || {})) {
      try {
        check(
          j.revision === o.rev && !fullQueue(s, o),
          '组织配置已变化或任务队列已满，本次架构调整未排队。',
        )
        const auth = j.applications?.[actor]
        const next = organize(s, o, actor, goal, j.id, auth, j.manualStructure)
        if (auth && next) auth.job = next.id
        if (next && j.status === 'blocked' && j.prerequisite?.actor === actor && !j.preparedBy) {
          j.prerequisite.decisionRun = next.id
          next.prepares = j.id
        }
      } catch (e) {
        if (j.prerequisite?.actor === actor) j.prerequisite.error = e.message
        log(s, o, e.message, { job: j.id })
      }
    }
    // Waiting for an organization decision is not a second delivery.
    if (j.prerequisite && !j.steps.some((x) => x.phase === 'work')) return
    o.count++
    const progress = o.count - o.lastCheck
    const timing = j.timing
    const current = timing && j.revision === o.rev && o.policy.mode !== 'off'
    const interval = (current && timing.interval) || o.policy.every
    if (timing) {
      timing.progress = progress
      timing.target = interval
      if (!current) timing.stale = true
    }
    const repeated = j.revision === o.rev ? routine.filter((r) => r.previous || r.missing) : []
    const shortage = repeated.some((r) => r.kind === 'reviewGap')
    const trial = o.deliveryTrials?.find((t) => j.deliveryTrial && t.id === j.deliveryTrial.id)
    const evaluate = trial && (trial.used >= trial.limit || j.status !== 'done' || !j.cooperation?.verified)
    const pressure = repeated?.length > 0 || !!j.divisionIdea || !!evaluate
    const entry = (j.reviewCheck = { position: o.count, revision: j.revision, routine, progress, interval })
    const reason =
      (shortage
        ? '独立复核人缺失或同项目多次出现复核能力缺口。'
        : evaluate || j.divisionIdea
          ? '需要审议分工试验及退出条件。'
          : pressure
            ? '同项目管理者在多次执行中承担常规工作。'
            : '') + (current && timing.reason ? timing.reason : '按组织复盘间隔判断。')
    const scheduled = s.jobs.find((x) => x.org === o.id && x.kind === 'audit' && pending(x))
    if (o.policy.mode === 'off') entry.reason = '自动复盘已关闭。'
    else if (!pressure && progress < interval)
      entry.reason = '未达复盘间隔（' + progress + '/' + interval + '）。' + reason
    else if (
      scheduled &&
      !(
        scheduled.automatic &&
        !scheduled.administrator &&
        scheduled.status === 'queued' &&
        scheduled.revision === o.rev
      )
    )
      entry.reason = '已有组织审议 ' + scheduled.id + ' 在处理，未重复发起。' + reason
    else if (!scheduled && fullQueue(s, o)) entry.reason = '任务队列已满，未发起复盘。' + reason
    else if (seats(o).length < 2) entry.reason = '决策者不足两位，未发起复盘。' + reason
    else {
      const review = scheduled || audit(s, o, false)
      if (j.manualStructure) review.manualStructure = true
      review.reviewOf = [
        ...new Set([
          ...s.jobs
            .filter((x) => x.org === o.id && x.reviewCheck?.position > o.count - progress)
            .map((x) => x.id),
          ...(review.reviewOf || []),
        ]),
      ].slice(0, 200)
      o.lastCheck = o.count
      entry.audit = review.id
      entry.reason = (scheduled ? '已并入排队中的复盘。' : '已发起复盘。') + reason
      if (repeated.length) {
        review.workload = [
          ...(review.workload || []),
          ...repeated.map((r) => ({
            岗位: r.role,
            问题: r.kind === 'reviewGap' ? '独立复核能力缺口' : '管理者承担常规工作',
            本轮复核人: r.reviewer,
            任务: j.id,
            证据: r.evidence,
            前次: r.previous,
            前次证据: s.jobs
              .find((x) => x.id === r.previous)
              ?.reviewCheck.routine.find((x) => x.actor === r.actor && x.kind === r.kind)?.evidence,
          })),
        ].slice(-10)
        review.goal =
          '根据任务记录复盘管理者负担和独立复核能力。区分必要抽查与代替执行。先评估调整职责、改派合适的岗位或补充项目复核关系。确有持续能力缺口时可提议新增专业岗位，明确上级、验收范围和交接。保留强制复核和审计，不得降低验收标准。'
      }
      if (current) {
        timing.triggered = review.id
        review.source = '自动复盘 · ' + (timing.interval ? timing.role : '备用间隔')
      }
      if (review.workload) review.source = '自动复盘 · 分工'
      if (evaluate || j.divisionIdea) {
        review.source = '自动复盘 · 分工试验'
        review.goal +=
          ' 结合实际完成情况、用户干预、代价与授权评估分工试验。已有试验须核对生效结果与退出条件。'
      }
    }
  }
  if (['done', 'blocked'].includes(j.status)) assessVersion(s, o, j, log)
}
export function trim(s) {
  for (const o of s.orgs) {
    reconcileOffice(o)
    if (o.undo && o.undo.rev !== o.rev) delete o.undo
    const retained = new Set([...o.roles, ...(o.undo?.roles || [])].map((r) => r.id))
    for (const id of Object.keys(o.books || {})) if (!retained.has(id)) delete o.books[id]
    if (o.retired.length > 300 && !o.undo) o.retired = o.retired.slice(-300)
  }
  const protectedIds = new Set(
    s.jobs
      .filter(pending)
      .flatMap((j) => [j.dependency?.id, j.resumeOf])
      .filter(Boolean),
  )
  for (const p of s.projects) if (p.release) protectedIds.add(p.release.job)
  for (const j of s.jobs)
    if (['active', 'reserved'].includes(j.repair?.state)) {
      protectedIds.add(j.id)
      if (j.repair.child) protectedIds.add(j.repair.child)
    }
  for (const e of s.events)
    if (e.deferred) {
      protectedIds.add(e.id)
      protectedIds.add(e.job)
    }
  const counts = new Map()
  for (const key of ['events', 'jobs']) {
    counts.clear()
    s[key] = s[key].filter((x) => {
      const n = (counts.get(x.org) || 0) + 1
      counts.set(x.org, n)
      return n <= (key === 'events' ? 300 : 120) || pending(x) || pendingReply(x) || protectedIds.has(x.id)
    })
  }
  pruneCapabilities(s)
}
