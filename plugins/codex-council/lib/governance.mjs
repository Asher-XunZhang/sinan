import { prepareTrial, checkTrialCommit } from './delivery-trials.mjs'
import { stagePrinciple } from './capability-review.mjs'
import { binding } from './agents.mjs'
import { mayOrganize } from './authority.mjs'
import { personal } from './methodology.mjs'
import { archiveChoices, archiveRole, inherit } from './continuity.mjs'
import { custodyIssue, recipients } from './takeover.mjs'
import { bookFor, focus, samePractice } from './practice.mjs'
import { backgroundReview, changesOrganization, decisionFacts, tally } from './decision.mjs'
import { restructure, scopes, validateMatrix } from './matrix.mjs'
import { fillRanks, rankError, edgesKey, types } from './relations.mjs'
import { uid, organization } from './templates.mjs'
import { templateLinks } from './portable.mjs'
import { blueprint } from './blueprint.mjs'
import { check, item, chain, log, pending } from './domain.mjs'

export const executive = (o) => o.roles.find((x) => !x.parent)
export const seats = (o) => o.roles.filter((x) => x.voter && x.parent)
export function available(o, s) {
  return !s.jobs.some((j) => j.org === o.id && j.kind === 'work' && pending(j) && j.status !== 'queued')
}
export function validateSeats(o) {
  check(o.policy.mode === 'off' || seats(o).length >= 2, '需要至少两位独立决策者。')
}
function text(value, max) {
  check(typeof value === 'string' && value.trim() && value.length <= max, '岗位或交接说明缺失或过长。')
  return value.trim()
}
function mapping(s, o) {
  return scopes(s, o).map(({ id, name, owner, review, manager, shared, detached }) => ({
    id,
    name,
    owner,
    review,
    manager,
    shared,
    detached,
  }))
}
export function prepare(s, o, plan, models, administrator, mandateJob) {
  if (administrator)
    check(
      mandateJob
        ? mandateJob.administrator === administrator && mayOrganize(o, mandateJob)
        : item(o.roles, administrator).canManageOrg === true,
      '架构管理权限已撤销。',
    )
  const ceo = executive(o)
  const changes = [],
    departures = []
  const proposed = [structuredClone(ceo)]
  const roster = plan.roster
  check(Array.isArray(roster) && roster.length < 200, '提案人数不符合要求。')
  const before = new Map(o.roles.map((r) => [r.id, r]))
  const ids = new Map([[ceo.id, ceo.id]])
  for (const r of roster) {
    check(!ids.has(r.id), '提案中角色重复。')
    if (before.has(r.id)) ids.set(r.id, r.id)
    else {
      check(/^new-[A-Za-z0-9_-]{1,30}$/.test(r.id), '新增角色编号无效。')
      ids.set(r.id, uid())
    }
  }
  for (const r of roster) {
    const old = before.get(r.id),
      id = ids.get(r.id),
      parent = ids.get(r.parent)
    check(parent && parent !== id, '提案中上级无效。')
    if (!administrator && old && old.parent !== parent && before.has(parent)) {
      const issue = rankError(before.get(parent), old)
      check(!issue, issue)
    }
    const title = text(r.title, 36),
      duty = text(r.duty, 2000)
    const next = {
      ...(old?.department && { department: old.department }),
      ...binding({ agent: old?.agent, model: r.model, effort: r.effort }),
      id,
      parent,
      title,
      duty,
      model: r.model,
      effort: r.effort,
      voter: !!r.voter,
    }
    // Existing manual limits survive roster edits via ...old. A proposal
    // can vary assignments, but cannot grant itself a different user limit.
    if (administrator === ceo.id && r.canImproveResponse !== undefined) {
      check(typeof r.canImproveResponse === 'boolean', '指令响应权限值无效。')
      if (r.canImproveResponse !== !!old?.canImproveResponse) {
        next.canImproveResponse = r.canImproveResponse
        changes.push((r.canImproveResponse ? '授权优化指令响应 · ' : '收回响应优化权限 · ') + title)
      }
    }
    if (administrator === ceo.id && r.canManageOrg !== undefined) {
      check(typeof r.canManageOrg === 'boolean', '架构管理权限值无效。')
      if (r.canManageOrg !== !!old?.canManageOrg) {
        next.canManageOrg = r.canManageOrg
        changes.push((r.canManageOrg ? '授权管理架构 · ' : '撤销架构权限 · ') + title)
      }
    }
    if (!old || old.model !== r.model || old.effort !== r.effort) {
      const model = models.find((x) => x.name === r.model)
      check(
        (!r.model || model) && (!r.effort || model?.levels.includes(r.effort)),
        '提案指定了不可用的模型或档位。',
      )
    }
    const modified =
      !old ||
      Object.keys(next).some(
        (k) => k !== 'canManageOrg' && k !== 'canImproveResponse' && next[k] !== old[k],
      )
    if (modified) {
      check(!old?.pinned, '不能更改锁定的角色。')
      if (old && old.parent !== parent)
        changes.push(
          title +
            ' 改向「' +
            (parent === ceo.id ? ceo.title : roster.find((r) => ids.get(r.id) === parent).title.trim()) +
            '」汇报',
        )
      else if (!old) changes.push('新增 ' + title)
      else if (old.title !== title) changes.push('调整 ' + old.title + ' → ' + title)
      else {
        const fields = {
          duty: '职责',
          model: '模型',
          effort: '推理档位',
          voter: '表决资格',
        }
        changes.push(
          '调整「' +
            title +
            '」的' +
            Object.keys(fields)
              .filter((k) => Object.hasOwn(next, k) && old[k] !== next[k])
              .map((k) => fields[k])
              .join('、'),
        )
      }
    }
    proposed.push({
      ...old,
      ...next,
      face: old?.face ?? proposed.length % 10,
      pos: modified ? null : old.pos,
    })
  }
  check(new Set(proposed.map((x) => x.title)).size === proposed.length, '同岗位请用编号区分角色。')
  const temp = { ...o, roles: proposed }
  if (administrator) validateSeats(temp)
  else check(seats(temp).length >= 2, '需要保留至少两位独立决策者。')
  for (const r of proposed) chain(temp, r.id)
  fillRanks(proposed)
  for (const r of o.roles)
    if (!ids.has(r.id)) {
      check(!r.pinned, '不能撤掉锁定的角色。')
      const hand = item(plan.handoffs, r.id)
      const successor = item(proposed, ids.get(hand.to))
      const projects = s.projects
        .filter(
          (p) =>
            p.org === o.id &&
            (p.owner === r.id ||
              p.manager === r.id ||
              o.links.some(
                (l) => (!l.project || l.project === p.id) && (l.source === r.id || l.target === r.id),
              ) ||
              p.review === r.id ||
              s.jobs.some((j) => j.project === p.id && j.steps.some((st) => st.actor === r.id))),
        )
        .map((p) => p.id)
      departures.push({
        ...r,
        projects,
        to: successor.id,
        successor: successor.title,
        note: text(hand.note, 1500),
        at: Date.now(),
      })
      changes.push('交接 ' + r.title + ' → ' + successor.title)
    }
  check(departures.length === plan.handoffs.length, '交接名单与离岗名单不一致。')
  const transfer = (id) => departures.find((x) => x.id === id)?.to || id
  const projects = mapping(s, o).map((x) => ({
    ...x,
    owner: transfer(x.owner),
    review: transfer(x.review),
    manager: transfer(x.manager),
  }))
  for (const p of projects) check(p.owner !== p.review, '交接后执行人和复核人冲突。')
  const links = restructure(o, proposed, projects, ids, transfer, plan.relations || [], changes)
  const trial = prepareTrial(s, o, plan, proposed, links, ids, changes)
  const methods = inherit(s, o, mandateJob, plan, ids)
  for (const m of methods)
    changes.push(item(proposed, m.actor).title + ' · 试用撤岗归档方法「' + m.when + '」')
  for (const m of plan.methods || []) {
    if (!personal(o, [m.when, m.how, m.avoid, m.verify])) continue
    const r = item(proposed, ids.get(m.role))
    check(r.parent, '最高负责人的方法只能由本人复盘修订。')
    check(m.phase !== 'coordinate', '指令响应方法只能由获授权岗位自行复盘改进。')
    check(Object.hasOwn(focus, m.phase) && m.reference?.turn, '方法缺少适用阶段或出处。')
    const draft = {
      id: uid(),
      actor: r.id,
      phase: m.phase,
      project: m.scope,
      when: text(m.when, 280),
      avoid: m.avoid?.trim() ? text(m.avoid, 280) : undefined,
      how: text(m.how, 280),
      verify: text(m.verify, 280),
      reference: m.reference,
    }
    const existing = [...(bookFor(o, r)?.methods || []), ...methods.filter((x) => x.actor === r.id)]
    if (existing.some((c) => c.project === draft.project && samePractice(c, draft))) continue
    check(existing.length < 32, '岗位手册已满，请先整理已有方法。')
    methods.push(draft)
    changes.push(r.title + ' · 候选方法「' + draft.when + '」')
  }
  return { changes, roles: proposed, departures, projects, links, methods, ...(trial && { trial }) }
}
// A template has names, not permanent identifiers. Preserve existing identities and
// require explicit role-menu operations for renames and departures.
export function applyTemplate(s, o, value, models) {
  const data = blueprint(value, models)
  const proposed = organization(data.name || o.name, 'blank', models, data)
  const before = new Map(o.roles.map((r) => [r.title, r]))
  const root = executive(o)
  check(executive(proposed).title === root.title, '不能替换最高负责人。可以将模板另存为新组织。')
  const ids = new Map(proposed.roles.map((r) => [r.id, before.get(r.title)?.id || r.id]))
  const retained = new Set(ids.values())
  for (const r of o.roles)
    check(retained.has(r.id), '找不到「' + r.title + '」。请在角色菜单中改名或删除，或另存为新组织。')
  const changes = []
  const roles = proposed.roles.map((row) => {
    const old = before.get(row.title)
    const next = { ...row, id: ids.get(row.id), parent: ids.get(row.parent) ?? null }
    if (!old) {
      changes.push('新增 ' + row.title)
      return next
    }
    if (old.department && !next.department) next.department = old.department
    if (old.limitSource === 'user')
      Object.assign(next, { instanceLimit: old.instanceLimit, limitSource: 'user' })
    if (data.roles.find((r) => r.title === row.title)?.canManageRules === undefined)
      next.canManageRules = old.canManageRules ?? !old.parent
    if ((old.canManageRules ?? !old.parent) !== next.canManageRules) {
      check(old.parent, '请在编辑最高负责人时更改规则权限。')
      changes.push('更新规则权限 · ' + row.title)
    }
    const modified = [
      'department',
      'parent',
      'duty',
      'face',
      'pinned',
      'voter',
      'agent',
      'model',
      'effort',
      'canManageOrg',
      'canImproveResponse',
    ].some((k) => (old[k] ?? false) !== (next[k] ?? false))
    check(!modified || old.parent, '最高负责人只能在自己的任务复盘中改进工作方法。')
    if (modified) changes.push('修改 ' + row.title)
    if (old.parent !== next.parent) {
      const parent = o.roles.find((r) => r.id === next.parent)
      if (parent) {
        const issue = rankError(parent, old)
        check(!issue, issue)
      }
    }
    const result = { ...old, ...next }
    if (!next.agent) delete result.agent
    if (old.parent !== next.parent || old.rank !== next.rank) {
      delete result.pos
      delete result.lastMove
    }
    return result
  })
  const visible = new Map(templateLinks(o).map((l) => [edgesKey(l), l]))
  const links = o.links.filter((l) => !visible.has(edgesKey(l)))
  for (const row of proposed.links) {
    const link = { ...row, source: ids.get(row.source), target: ids.get(row.target) }
    const key = edgesKey(link)
    if (visible.has(key)) {
      links.push(visible.get(key))
      visible.delete(key)
    } else {
      if (link.kind === 'manage') {
        const source = o.roles.find((r) => r.id === link.source),
          target = o.roles.find((r) => r.id === link.target)
        if (source && target) {
          const issue = rankError(source, target)
          check(!issue, issue)
        }
      }
      links.push(link)
      changes.push('新增' + types[row.kind].name + '关系')
    }
  }
  for (const l of visible.values()) changes.push('解除' + types[l.kind].name + '关系')
  const policy = proposed.policy
  if (policy.decider) policy.decider = ids.get(policy.decider)
  const policyChanged = ['mode', 'every', 'timing', 'decider'].some((k) => o.policy[k] !== policy[k])
  if (policyChanged) changes.push('更新复盘设置')
  if (proposed.name !== o.name) changes.push('组织改名为「' + proposed.name + '」')
  check(changes.length, '组织设置没有变化。')
  const plan = { roles, links, projects: mapping(s, o), methods: [], departures: [], changes }
  const event = log(s, o, changes.join(' · '), { source: '手动编辑 YAML', revision: o.rev, plan })
  applyPlan(s, o, event)
  o.undo.settings = { name: o.name, policy: o.policy, lastCheck: o.lastCheck }
  o.name = proposed.name
  o.policy = policy
  if (policyChanged) o.lastCheck = o.count
}

export function removeRoles(s, o, targets) {
  const projects = mapping(s, o)
  const ids = new Set(targets.map((r) => r.id))
  for (const r of targets) {
    check(r.parent, '不能删除最高负责人。')
    const assigned = projects.find((p) => [p.owner, p.manager, p.review].includes(r.id))
    check(!assigned, '请先在「' + assigned?.name + '」中移交该角色的项目分工。')
    check(
      !s.jobs.some(
        (j) =>
          j.org === o.id &&
          pending(j) &&
          (j.owner === r.id || j.administrator === r.id || j.snapshot?.some((x) => x.id === r.id)),
      ),
      '该角色仍参与未结束的任务，请先完成或停止任务。',
    )
    check(
      ![o, ...s.jobs.filter((j) => j.org === o.id)].some((j) =>
        j.dialogue?.some((m) => m.actor === r.id && m.status === 'thinking'),
      ),
      '请等待角色回复，或停止生成。',
    )
  }
  const roles = structuredClone(o.roles.filter((r) => !ids.has(r.id)))
  const moved = []
  for (const r of roles) {
    if (!ids.has(r.parent)) continue
    while (ids.has(r.parent)) r.parent = item(o.roles, r.parent).parent
    delete r.lastMove
    delete r.pos
    moved.push(r.title + ' → ' + item(roles, r.parent).title)
  }
  const links = o.links.filter((l) => !ids.has(l.source) && !ids.has(l.target))
  validateSeats({ ...o, roles })
  const message =
    '删除角色「' +
    targets.map((r) => r.title).join('、') +
    '」' +
    (moved.length ? '，下属转交给保留的上级（' + moved.join('、') + '）' : '') +
    (o.links.length > links.length ? '，解除 ' + (o.links.length - links.length) + ' 条关联关系' : '')
  const event = log(s, o, message, {
    revision: o.rev,
    source: '手动',
    plan: { roles, projects, links, changes: [message], methods: [], departures: [] },
  })
  applyPlan(s, o, event)
}
function enact(s, o, plan) {
  check(available(o, s), '请在运行中的项目任务结束后再重组。')
  // A historical vote must not alias the live roster when the next UI edit is committed.
  const root = executive(o)
  check(plan.roles.find((r) => !r.parent)?.id === root.id, '不能替换最高负责人。')
  const existing = new Map(o.roles.map((r) => [r.id, r]))
  o.roles = structuredClone(plan.roles)
  for (const role of o.roles) {
    // Neither an old pending proposal nor rollback may create an implicit cap.
    const source = existing.get(role.id) ?? role
    if (source.limitSource === 'user')
      Object.assign(role, { instanceLimit: source.instanceLimit, limitSource: 'user' })
    else {
      delete role.limitSource
      delete role.instanceLimit
    }
  }
  o.roles[o.roles.findIndex((r) => r.id === root.id)] = root
  fillRanks(o.roles)
  o.links = structuredClone(plan.links || [])
  for (const d of structuredClone(plan.departures)) {
    const procedures = archiveRole(o, d)
    if (procedures.length) d.procedures = procedures
    o.retired.push(d)
  }
  const projects = scopes(s, o)
  for (const p of projects) Object.assign(p, item(plan.projects, p.id))
  validateMatrix(o, projects)
  for (const j of s.jobs.filter((j) => j.org === o.id && j.status === 'queued' && j.kind === 'work')) {
    const p = item(projects, j.project)
    j.owner = plan.departures.find((x) => x.id === j.owner)?.to || j.owner
    if (!o.roles.some((r) => r.id === j.owner) || j.owner === p.review) j.owner = p.owner
    j.review = p.review
  }
  o.rev++
}
export function applyPlan(s, o, event) {
  check(o.rev === event.revision, '组织已变化，请重新复盘。')
  const undo = {
    event: event.id,
    rev: o.rev + 1,
    roles: o.roles,
    links: o.links,
    retired: o.retired.length,
    projects: mapping(s, o),
  }
  const audit = s.jobs.find((x) => x.org === o.id && x.id === event.job)
  const origins = new Set([audit?.origin, ...(audit?.reviewOf || [])].filter(Boolean))
  for (const origin of s.jobs) {
    if (origin.org !== o.id || origin.kind !== 'work' || !origins.has(origin.id)) continue
    if (event.plan.departures.some((x) => origin.addedRoles?.includes(x.id)) && recipients(origin).size) {
      check(
        origin.status === 'done' && !custodyIssue(s, origin),
        '最终交付或接管版本未确认，保留本次新增岗位。',
      )
    }
  }
  // A manual vote may be applied after feedback, a project move, or a
  // changed handoff. Revalidate the source at commit as well as proposal.
  for (const method of event.plan.methods || []) {
    if (!method.inherited) continue
    const { author, method: source, version } = method.inherited
    check(
      !o.roles.some((r) => r.id === method.actor) &&
        archiveChoices(s, o, audit).some(
          (x) =>
            x.author === author &&
            x.id === source &&
            x.version === version &&
            x.proof.job === method.reference.job &&
            ['project', 'phase', 'when', 'how', 'avoid', 'verify'].every((k) => x[k] === method[k]),
        ),
      '归档方法的来源或适用范围已变化，未执行岗位调整。',
    )
  }
  checkTrialCommit(s, o, event.plan.trial)
  if (event.plan.trial) undo.deliveryTrials = structuredClone(o.deliveryTrials || [])
  enact(s, o, event.plan)
  if (event.plan.trial) {
    const trial = structuredClone(event.plan.trial)
    trial.decision = event.id
    o.deliveryTrials = [...(o.deliveryTrials || []).filter((t) => t.project !== trial.project), trial]
  }
  undo.methods = []
  for (const m of event.plan.methods || []) {
    if (!personal(o, [m.when, m.how, m.avoid, m.verify])) continue
    const r = item(o.roles, m.actor)
    check(r.parent, '最高负责人的方法只能由本人复盘修订。')
    o.books ??= {}
    const b = (o.books[r.id] = bookFor(o, r) || {
      duty: r.duty,
      methods: [],
      runs: 0,
      blocked: 0,
      seconds: 0,
      history: [],
    })
    check(b.methods.length < 32, '岗位手册已满，请重新复盘。')
    b.methods.unshift({
      ...structuredClone(m),
      good: 0,
      bad: 0,
      verified: 0,
      streak: 0,
      version: 1,
      last: Date.now(),
      candidate: true,
    })
    undo.methods.push(m.id)
  }
  o.undo = undo
  event.proposal = 'accepted'
  event.applied = Date.now()
}
export function rollback(s, o, event) {
  const u = o.undo
  check(u && u.event === event.id && o.rev === u.rev, '配置已变动，无法覆盖后续编辑。')
  enact(s, o, { roles: u.roles, links: u.links, projects: u.projects, departures: [] })
  for (const b of Object.values(o.books || {}))
    b.methods = b.methods.filter((m) => !u.methods?.includes(m.id))
  o.retired.length = u.retired
  if (u.deliveryTrials)
    o.deliveryTrials = u.deliveryTrials.map((t) => ({
      ...t,
      used: Math.max(t.used, ...(o.deliveryTrials || []).filter((x) => x.id === t.id).map((x) => x.used)),
    }))
  if (u.settings) Object.assign(o, u.settings)
  delete o.undo
  event.undone = true
  log(
    s,
    o,
    changesOrganization(event.plan) ? '已撤销组织决议，恢复此前的分工。' : '已撤销候选方法，组织架构未变。',
  )
}
export function ballotFor(j) {
  const votes = j.steps.filter((x) => x.phase === 'vote' || x.phase === 'propose')
  const voters = seats({ roles: j.snapshot })
  check(
    votes.length === voters.length &&
      voters.every((r) => votes.some((v) => v.actor === r.id && typeof v.approve === 'boolean')),
    '表决记录与决策席位不符。',
  )
  return votes.map(({ role, approve, summary }) => ({ role, approve, summary }))
}
export function assess(s, j, plan, models) {
  const o = item(s.orgs, j.org)
  const manual = o.autoStructure === false || j.manualStructure
  if (j.administrator) {
    const manager = item(o.roles, j.administrator)
    check(
      !j.study && j.owner === manager.id && mayOrganize(o, j) && o.rev === j.revision,
      '组织或权限已变化，未执行调整。',
    )
    const meta = {
      job: j.id,
      reason: plan.reason,
      source: manager.title + ' · 授权调整',
      origin: j.origin,
      administrator: manager.id,
    }
    const prepared = plan.keep ? null : prepare(s, o, plan, models, manager.id, j)
    if (!prepared?.changes.length) return log(s, o, '维持现有分工', meta)
    const event = log(s, o, prepared.changes.join(' · '), { ...meta, revision: o.rev, plan: prepared })
    if (manual) event.proposal = 'pending'
    else applyPlan(s, o, event)
    return event
  }
  const votes = ballotFor(j)
  const extra = {
    job: j.id,
    reviewOf: j.reviewOf,
    reason: plan.reason,
    source: j.study ? '对话复盘' : '集体决策',
    citations: plan.citations,
    votes: votes.map((v) => ({ title: v.role, approve: v.approve, summary: v.summary })),
  }
  if (o.rev !== j.revision) return log(s, o, '配置已变化，未调整。', extra)
  if (!tally(votes).passed) return log(s, o, '未获得过半支持，维持现有分工。', extra)
  if (plan.principle && !j.study) {
    stagePrinciple(
      o,
      j,
      plan.principle,
      extra.votes,
      !manual && j.mode === 'auto' && o.policy.mode === 'auto',
    )
    extra.principle = plan.principle
  }
  // A passed calibration informs future decisions. If there is also a
  // roster edit, it follows the same adoption and undo state as the edit.
  if (plan.calibrations?.length && !j.study) extra.calibrations = structuredClone(plan.calibrations)
  if (plan.keep) return log(s, o, '维持现有分工', extra)
  const prepared = prepare(s, o, plan, models)
  if (!prepared.changes.length) return log(s, o, '维持现有分工', extra)
  const event = log(s, o, prepared.changes.join(' · '), {
    ...extra,
    revision: o.rev,
    proposal: 'pending',
    plan: prepared,
  })
  if (!manual && j.mode === 'auto' && o.policy.mode === 'auto') {
    if (backgroundReview(j) && !available(o, s)) event.deferred = true
    else applyPlan(s, o, event)
  }
  return event
}

// Run before granting new work, also on service restart. Applying a plan is
// its own transaction so validation failures cannot undo a project delivery.
export function flushDecisions(store) {
  for (const event of store.read().events || []) {
    if (!event.deferred) continue
    const s = store.read()
    const o = s.orgs.find((x) => x.id === event.org)
    const j = s.jobs.find((x) => x.org === event.org && x.id === event.job)
    const eligible =
      o &&
      backgroundReview(j) &&
      j.status === 'done' &&
      j.mode === 'auto' &&
      !j.manualStructure &&
      o.autoStructure !== false &&
      o.policy.mode === 'auto' &&
      o.rev === j.revision &&
      o.rev === event.revision &&
      event.proposal === 'pending' &&
      decisionFacts(event)?.passed
    // A queued, authorized staffing request may be the project's preflight.
    // Changing rev here would invalidate that request before it could start.
    if (
      eligible &&
      (!available(o, s) || s.jobs.some((x) => x.org === o.id && x.kind === 'audit' && pending(x)))
    )
      continue
    try {
      store.update((d) => {
        const e = item(d.events, event.id)
        if (eligible) applyPlan(d, item(d.orgs, e.org), e)
        delete e.deferred
      })
    } catch (error) {
      store.update((d) => {
        const e = item(d.events, event.id)
        delete e.deferred
        e.applyError = error.message
      })
    }
  }
}
