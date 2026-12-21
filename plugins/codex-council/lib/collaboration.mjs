import { createHash } from 'node:crypto'
import { requiredChecks } from './harness.mjs'
import { stageUsage, cooperationOutcome as outcome } from './efficiency.mjs'
import { inScope } from './relations.mjs'
import { permissions } from './settings.mjs'

const hash = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const short = (s, n = 120) => (typeof s === 'string' ? s.trim().slice(0, n) : '')

// Titles, screen placement and template names have no bearing on competence.
// Compare the effective graph, privileges and model settings at claim time.
export function contextKey(o, p, j, session = false) {
  return hash([
    p.goal,
    p.owner,
    p.directory,
    j.review,
    j.manager,
    !!j.write,
    !!j.networkAccess,
    !!j.ask,
    o.rulebook?.enabled ? o.rulebook.version : null,
    (j.snapshot || o.roles).map((r) => [
      r.id,
      r.duty,
      r.parent,
      session ? null : r.model,
      session ? null : r.effort,
      ...(!session && r.agent ? [r.agent] : []),
      session ? !!r.canManageOrg : r.canManageOrg,
      session ? !!r.canManageRules : r.canManageRules,
      session ? !!r.canImproveResponse : r.canImproveResponse,
    ]),
    j.links.map((l) => [l.source, l.target, l.kind]).sort(),
  ])
}

// Learning compares model performance. A conversation instead follows the role's authority.
export function sessionScope(o, p, j) {
  return contextKey(o, p, j, true)
}

// Upgrade an archive only when its old hash can be reconstructed exactly. Hints
// can describe model settings, never reporting lines, active rights or duties.
export function indexSessionScope(o, p, j, models = []) {
  if (
    j.sessionScope ||
    !j.contextKey ||
    j.org !== o.id ||
    j.project !== p.id ||
    j.directory !== p.directory
  )
    return
  const snapshot = o.roles.map((r) => {
    const m = models.find((t) => t.id === r.id)
    if (!m) return r
    const old = { ...r, model: m.model, effort: m.effort }
    if (m.legacyDefaults) for (const k of ['canManageOrg', 'canImproveResponse']) if (!r[k]) delete old[k]
    return old
  })
  if (contextKey(o, p, { ...j, snapshot }) !== j.contextKey) return
  j.sessionScope = sessionScope(o, p, { ...j, snapshot })
  for (const t of j.sessions || []) {
    const role = snapshot.find((r) => r.id === t.actor)
    if (role && !t.config) t.config = [role.model, role.effort]
  }
}

export function intakeJob(s, o, p, goal) {
  const j = {
    org: o.id,
    project: p.id,
    goal,
    review: p.review,
    manager: p.manager || null,
    write: p.write,
    ...permissions(s, p),
    links: o.links.filter((l) => inScope(l, p)),
  }
  return { ...j, contextKey: contextKey(o, p, j) }
}

function terms(goal) {
  const tokens =
    goal
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{Script=Han}]+|[a-z][a-z_\d-]*|[\p{L}\p{M}]+/gu) || []
  return new Set(
    tokens.flatMap((t) =>
      /\p{Script=Han}/u.test(t) && t.length > 1
        ? Array.from({ length: t.length - 1 }, (_, i) => t.slice(i, i + 2))
        : [t],
    ),
  )
}

export function comparable(jobs, j) {
  if (!j.contextKey) return []
  const goal = terms(j.goal)
  return jobs
    .filter((x) => {
      if (
        x.id === j.id ||
        x.org !== j.org ||
        x.project !== j.project ||
        !x.cooperation ||
        x.contextKey !== j.contextKey ||
        !['done', 'blocked'].includes(x.status)
      )
        return false
      if (x.goal === j.goal) return true
      const t = terms(x.goal)
      const intersection = [...t].filter((k) => goal.has(k)).length
      return (
        intersection >= 3 &&
        (2 * intersection) / (goal.size + t.size) >= 0.6 &&
        Math.max(x.goal.length, j.goal.length) <= 2 * Math.min(x.goal.length, j.goal.length)
      )
    })
    .sort(
      (a, b) =>
        Math.max(b.ended, b.routingFeedback?.at || 0) - Math.max(a.ended, a.routingFeedback?.at || 0),
    )
    .slice(0, 24)
}

export function lostOrders(j) {
  return (j.dialogue || []).filter(
    (m) =>
      ['order', 'notice'].includes(m.kind) &&
      (['unknown', 'missed', 'waiting', 'sending'].includes(m.status) ||
        m.notificationLimit ||
        (m.status === 'sent' && m.error) ||
        (m.relay && m.phase === 'coordinate' && !m.execution)),
  )
}

// A rejection can be good independent checking. Pair it with the actual
// delivery, not the organization's current reporting line.
export function returnedDelivery(job, review) {
  return (
    review.phase === 'review' &&
    review.status === 'blocked' &&
    review.returnForCorrection &&
    review.blockedBy === 'delivery' &&
    review.actor &&
    review.subject &&
    review.actor !== review.subject &&
    review.branch &&
    Number.isInteger(review.attempt) &&
    job.steps.some(
      (w) =>
        w.phase === 'work' &&
        w.status === 'done' &&
        w.actor === review.subject &&
        w.branch === review.branch &&
        w.attempt === review.attempt,
    )
  )
}

export function recordCollaboration(j) {
  if (j.kind !== 'work' || !j.contextKey || !['done', 'blocked'].includes(j.status)) return
  const steps = j.steps
  const final = new Map()
  for (const w of steps) if (w.phase === 'work') final.set(w.branch, w)
  const delivered = [...final.values()].map((w) => {
    const review = steps.filter(
      (r) =>
        r.phase === 'review' &&
        r.subject === w.actor &&
        r.branch === w.branch &&
        r.attempt === w.attempt &&
        r.actor !== w.actor,
    )
    return {
      branch: w.branch,
      owner: w.accountable || w.actor,
      worker: w.actor,
      ...(w.reviewPlan && { reviewPlan: w.reviewPlan }),
      review: review.map((r) => r.actor),
      modes: review.map((r) => r.checks?.mode || ''),
      joint: review.some((r) => r.acceptedTogether),
      independent:
        review.length > 0 &&
        review.every(
          (r) =>
            r.status === 'done' &&
            !r.returnForCorrection &&
            r.checks?.verified &&
            r.checks?.method &&
            !r.checks.gaps,
        ),
      providers: steps
        .filter((r) => r.branch === w.branch && ['peer', 'mentor', 'inspect'].includes(r.phase))
        .map((r) => r.actor),
    }
  })
  const missed = lostOrders(j).length
  const checks = steps.filter((x) => x.phase === 'review')
  const findings = checks.filter(
    (x) => x.returnForCorrection && x.status === 'blocked' && x.blockedBy === 'delivery',
  )
  const reviewReturns = new Set(
    findings
      .filter((r) =>
        steps.some(
          (x) =>
            x.phase === 'work' &&
            x.actor === r.subject &&
            x.branch === r.branch &&
            x.attempt === r.attempt + 1,
        ),
      )
      .map((r) => JSON.stringify([r.branch, r.attempt])),
  ).size
  const external = steps.some(
    (x) => x.status === 'blocked' && ['environment', 'dependency'].includes(x.blockedBy),
  )
  const rework = steps.some((x) => x.phase === 'work' && x.attempt > 1)
  const { total, complete } = stageUsage(j)
  const receipts = (j.dialogue || []).filter((m) => m.kind === 'order' && m.received >= m.at)
  const latest = steps.findLast((x) => x.phase === 'report')
  const trace = steps
    .filter((x) => ['dispatch', 'delegate'].includes(x.phase))
    .sort((a, b) => (a.branch || '').localeCompare(b.branch || ''))
    .map((x) => [
      x.actor,
      x.intake
        ? [j.assignment?.to, !!j.assignment?.team]
        : x.assignments?.map((a) => [a.role, a.after]) || x.delegateTo,
    ])
  j.cooperation = {
    delivered,
    reporter: latest?.actor,
    missed,
    external,
    rework,
    reviewReturns,
    coordination: steps.filter((x) => ['delegate', 'dispatch'].includes(x.phase)).length,
    maxAckMs: receipts.length ? Math.max(...receipts.map((m) => m.received - m.at)) : undefined,
    plan: hash([
      trace,
      delivered
        .toSorted((a, b) => (a.branch || '').localeCompare(b.branch || ''))
        .map((d) => [d.owner, d.worker, d.review, d.modes, d.joint, d.providers]),
    ]),
    verified: delivered.length > 0 && delivered.every((d) => d.independent),
    seconds: j.ended > j.started ? (j.ended - j.started) / 1000 : undefined,
    tokens: complete ? total : undefined,
  }
}

const median = (items, key) => items.map((x) => x.cooperation[key]).sort((a, b) => a - b)[1]
// The most recent adverse observation suspends an alternative. Two later
// independent jobs can re-establish it. Never rank an untried route by cost.
export function alternatives(samples) {
  const groups = new Map()
  for (const x of samples) {
    const key = x.cooperation.plan
    if (!groups.has(key)) groups.set(key, [])
    if (outcome(x) !== 'unknown') groups.get(key).push(x)
  }
  const choices = []
  for (const rows of groups.values()) {
    const i = rows.findIndex((x) => outcome(x) !== 'passed')
    const wins = rows.slice(0, i < 0 ? rows.length : i)
    if (wins.length < 2) continue
    const last = wins.slice(0, 3)
    const measured =
      last.length === 3 && last.every((x) => x.cooperation.tokens > 0 && x.cooperation.seconds > 0)
    choices.push({
      job: wins[0],
      count: wins.length,
      tokens: measured ? median(last, 'tokens') : null,
      seconds: measured ? median(last, 'seconds') : null,
    })
  }
  if (choices.length > 1 && choices.every((x) => x.tokens && x.seconds)) {
    const best = choices.find(
      (x) =>
        choices.every((y) => x.tokens <= y.tokens && x.seconds <= y.seconds) &&
        choices.some((y) => x.tokens < y.tokens || x.seconds < y.seconds),
    )
    if (best) return [{ ...best, efficient: true }, ...choices.filter((x) => x !== best)]
  }
  return choices
}

export function advice(s, o, j, role, phase, subject) {
  const checking = phase === 'review'
  if (phase === 'work') {
    const recent = comparable(s.jobs, j)
    const last = recent.find(
      (x) => x.routingFeedback && x.cooperation.delivered.some((d) => d.worker === role.id),
    )
    // Use a categorical reminder only. Do not inject old task details into a
    // fresh conversation, or keep reminding a worker after a clean delivery.
    const previous = recent.find((x) => x.cooperation.delivered.some((d) => d.worker === role.id))
    const returned =
      previous &&
      !previous.cooperation.missed &&
      !previous.cooperation.external &&
      previous.steps.some((r) => r.subject === role.id && returnedDelivery(previous, r))
    if (last || returned)
      return {
        sources: [...new Set([last?.id, returned && previous.id].filter(Boolean))],
        data: {
          ...(last && {
            上次反馈: short(last.routingFeedback.note, 240),
            反馈类型: last.routingFeedback.kind,
          }),
          ...(returned && { 同类交付曾退回: true }),
        },
      }
    return
  }
  const relevant = (x, y) =>
    y.actor === role.id &&
    y.phase === phase &&
    (!checking || y.subject === subject || x.routingFeedback || y.returnForCorrection)
  const rows = comparable(s.jobs, j).filter((x) => x.steps.some((y) => relevant(x, y)))
  if (!rows.length) return
  const names = new Map(o.roles.map((r) => [r.id, r.title]))
  const describe = (x) => {
    if (checking) {
      const r =
        x.steps.findLast((y) => relevant(x, y) && y.subject === subject) ||
        x.steps.findLast((y) => relevant(x, y))
      return {
        执行: names.get(r.subject),
        范围: r.checks?.mode,
        核验方法: short(r.checks?.method),
        合并验收: !!r.acceptedTogether,
        改进: short(r.practice?.next),
      }
    }
    return x.cooperation.delivered.slice(0, 4).map((d) => ({
      负责: names.get(d.owner),
      执行: names.get(d.worker),
      复核: d.review.map((id) => names.get(id)),
      合并验收: d.joint,
    }))
  }
  const best = alternatives(
    checking
      ? rows.filter((x) =>
          x.steps.some((r) => r.phase === 'review' && r.actor === role.id && r.subject === subject),
        )
      : rows,
  )[0]
  const correction = rows.find((x) => x.routingFeedback || ['rework', 'blocked'].includes(outcome(x)))
  const last = correction || rows[0]
  const returned = last.steps.find(
    (r) =>
      r.phase === 'review' &&
      r.returnForCorrection &&
      r.blockedBy === 'delivery' &&
      (!checking || r.actor === role.id),
  )
  const data = {
    参考: best && { 样本: best.count, 分工或核验: describe(best.job), 耗时和用量均不劣: best.efficient },
    观察: {
      反馈类型: last.routingFeedback?.kind,
      结果: outcome(last),
      复核发现并退回: returned && short(returned.checks?.gaps || returned.summary),
      做法: describe(last),
      未送达: last.cooperation.missed || undefined,
      外部受阻: last.cooperation.external || undefined,
      用户反馈: short(last.routingFeedback?.note, 240) || undefined,
    },
  }
  return { sources: [...new Set([best?.job.id, last.id].filter(Boolean))], data }
}

export function mayCombine(jobs, j, actor, reviewer) {
  if (!reviewer.parent || j.manager || j.dialogue?.length || j.conflicts?.length || j.routingFeedback)
    return false
  const { reviews, auditors } = requiredChecks(j, actor)
  if (reviews.length !== 1 || reviews[0] !== reviewer.id || auditors.length) return false
  const last = comparable(jobs, j).find((x) =>
    x.cooperation.delivered.some(
      (d) => d.owner === reviewer.id && d.worker === actor.id && d.review.includes(reviewer.id),
    ),
  )
  return (
    !!last?.cooperation.verified &&
    outcome(last) === 'passed' &&
    last.cooperation.delivered.length === 1 &&
    last.steps.some((x) => x.actor === reviewer.id && (x.phase === 'accept' || x.acceptedTogether))
  )
}

export function evidence(value, fields) {
  if (!value || typeof value !== 'object') return
  return Object.fromEntries(fields.map((k) => [k, short(value[k], 320)]))
}

// Freeze the comparison before the first answer. No labels, answers or feedback
// from the job under test can enter its own forecast.
export function forecast(jobs, j) {
  const past = comparable(jobs, j)
  if (!past.length) return
  const best = alternatives(past)[0]
  return {
    sources: past.map((x) => x.id),
    plan: best?.job.cooperation.plan,
    wins: best?.count,
    efficient: best?.efficient,
  }
}
