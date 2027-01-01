import { deliveryPairs, outcomes } from './prompt-outcomes.mjs'
import { stageUsage, cooperationOutcome } from './efficiency.mjs'
import { scopeKey } from './prompt-scope.mjs'
import { renderSections } from './prompt-sections.mjs'

// Attribute offline evidence to a proposal, never to every edit inside it.
// No grades, task text, or identifiers cross the boundary to the next editor.
export function attribution(plan, candidate, checks, current) {
  const before = renderSections(plan),
    after = renderSections(candidate.plan)
  const changed = Object.keys(before).filter((k) => before[k] !== after[k])
  if ((current?.instruction || '') !== candidate.instruction) changed.push('instruction')
  if ((current?.strategy || '') !== candidate.strategy) changed.push('strategy')
  const lost = checks.rejected.filter((k) => !checks.baseline.includes(k)).length
  const fixed = checks.baseline.filter((k) => !checks.rejected.includes(k)).length
  const effect = lost ? 'regression' : fixed ? 'repair' : checks.gain ? 'cheaper' : 'unchanged'
  return {
    changed,
    fixed,
    lost,
    effect,
    isolated: changed.length === 1 && candidate.variant !== 'combined',
  }
}

function measure(set, jobs, overhead) {
  const quality = outcomes(set)
  let tokens = 0,
    elapsed = 0,
    complete = Number.isSafeInteger(overhead) && overhead >= 0,
    timed = true
  const ids = new Set(set.map((j) => j.id))
  const audits = new Set()
  for (const j of set) {
    const usage = stageUsage(j)
    if (!usage.complete || usage.total !== j.cooperation.tokens) complete = false
    tokens += usage.total
    const ms = j.ended - j.created
    if (!Number.isFinite(ms) || ms <= 0) timed = false
    else elapsed += ms
    if (j.reviewCheck?.audit) audits.add(j.reviewCheck.audit)
  }
  for (const a of jobs.values())
    if (a.kind === 'audit' && a.reviewOf?.some((id) => ids.has(id))) audits.add(a.id)
  // A multi-delivery audit belongs to the set only if all parties are present.
  for (const id of audits) {
    const a = jobs.get(id)
    if (
      !a ||
      a.kind !== 'audit' ||
      a.status !== 'done' ||
      !a.reviewOf?.length ||
      a.reviewOf.some((x) => !ids.has(x)) ||
      !set.every((j) => j.reviewCheck?.audit !== id || a.reviewOf.includes(j.id))
    ) {
      complete = false
      continue
    }
    const usage = stageUsage(a)
    if (!usage.complete) complete = false
    tokens += usage.total
  }
  return {
    ...quality,
    elapsed: timed && quality.qualified ? Math.round(elapsed / quality.qualified) : null,
    fullUnit: complete && quality.qualified ? Math.round((tokens + overhead) / quality.qualified) : null,
  }
}

export function fieldResult(jobs, org, version) {
  const local = jobs.filter((j) => j.org === org)
  const pairs = deliveryPairs(local, version).slice(0, 12)
  if (!pairs.length) return { pairs: 0, verdict: 'pending' }
  const map = new Map(local.map((j) => [j.id, j]))
  const before = measure(
    pairs.map((p) => p[0]),
    map,
    0,
  )
  const cost = version.searchCost ?? version
  const after = measure(
    pairs.map((p) => p[1]),
    map,
    cost.calls === cost.metered ? cost.tokens : null,
  )
  const trusted = pairs.filter(([a]) => cooperationOutcome(a) === 'passed')
  const corrections = trusted.filter(([, b]) => cooperationOutcome(b) === 'corrected')
  const setbacks = trusted.filter(([, b]) =>
    ['blocked', 'rework', 'corrected'].includes(cooperationOutcome(b)),
  )
  const complete = [before, after].every(
    (x) => x.assessed === pairs.length && x.fullUnit != null && x.elapsed != null,
  )
  const regression = corrections.some(([, b]) => b.routingFeedback?.kind === 'miss') || setbacks.length >= 2
  let verdict = 'pending'
  if (regression) verdict = 'regression'
  else if (
    complete &&
    pairs.length >= 2 &&
    before.qualified === pairs.length &&
    after.qualified === pairs.length &&
    !setbacks.length &&
    after.first >= before.first &&
    after.reworked <= before.reworked
  ) {
    if (after.fullUnit < before.fullUnit && after.elapsed <= before.elapsed) verdict = 'better'
    else if (
      after.fullUnit >= before.fullUnit &&
      after.elapsed >= before.elapsed &&
      after.first === before.first
    )
      verdict = 'noGain'
    else verdict = 'tradeoff'
  }
  return { pairs: pairs.length, before, after, verdict }
}

// Recheck after a real delivery, the corresponding audit or late user feedback.
// A manual reactivation is the user's choice and never automatically undone.
export function assessVersion(s, o, j, log) {
  const p = o.promptOffice
  const v = p?.versions.find((v) => v.id === p.active)
  if (
    !['work', 'audit'].includes(j.kind) ||
    !v ||
    (j.kind === 'work' && ![v.id, v.from].includes(j.promptVersion ?? 0))
  )
    return
  if (j.kind === 'audit' && !j.reviewOf?.length) return
  const field = fieldResult(s.jobs, o.id, v)
  v.field = field
  const trial = p.trials?.find((t) => t.version === v.id)
  if (trial) trial.field = field
  if (
    field.verdict !== 'regression' ||
    !p.auto ||
    v.manual ||
    p.pinnedVersion === v.id ||
    v.reverted ||
    (v.from && !p.versions.some((x) => x.id === v.from))
  )
    return
  const message =
    '同类任务出现漏检或重复退回，已恢复共享提示词 v' + v.from + '。原有任务沿用开工版本，具体原因待复核。'
  v.reverted = { at: Date.now(), job: j.id }
  p.active = v.from
  p.generation++
  p.lastCount = o.count
  delete p.run
  p.last = { at: Date.now(), message }
  log(s, o, message, { job: j.id })
}

export function policyFor(p, scope, metrics, manual, tune) {
  // Compare whole attempts, not siblings from a single search.
  const past = (p.attempts || []).filter(
    (t) => !t.canceled && t.from === p.active && scopeKey(t.scope) === scopeKey(scope),
  )
  const last = past.at(-1)
  const signature = JSON.stringify([
    metrics.repeated,
    metrics.handoffs.recurring,
    metrics.quality.missed,
    metrics.duplicateChars >= 1200,
  ])
  const repeated = last && !last.adopted && last.signature === signature && !last.manual
  const noGain = p.versions.find((v) => v.id === p.active)?.field?.verdict === 'noGain'
  const urgent = !!metrics.quality.missed
  const skip =
    !manual &&
    !urgent &&
    repeated &&
    !last.skipped &&
    (noGain || last.incomplete || (past.at(-2)?.signature === signature && !past.at(-2)?.adopted))
  const explore = tune && (manual || urgent || !(noGain || last?.incomplete))
  return {
    signature,
    skip: !!skip,
    tune: !!explore,
    limit: explore ? 8 : 5,
    compact: !manual && !urgent && !!(noGain || last?.incomplete),
  }
}

export function recordAttempt(p, scope, policy, info) {
  const entry = {
    at: Date.now(),
    from: info.from ?? p.active,
    canceled: !!info.canceled,
    scope,
    signature: policy.signature,
    skipped: policy.skip,
    manual: !!info.manual,
    calls: info.calls,
    limit: policy.limit,
    tokens: info.tokens,
    incomplete: info.calls !== info.metered,
    adopted: !!info.adopted,
  }
  p.attempts = [...(p.attempts || []).slice(-23), entry]
  const cost = (p.spent ??= { calls: 0, tokens: 0, unknown: 0 })
  cost.calls += info.calls
  cost.tokens += info.tokens || 0
  cost.unknown += info.calls - info.metered
  // Charge rejected and interrupted searches to the next activation, even
  // when the detailed history has aged out. Never invent a zero reading.
  const pending = (p.unallocated ??= { calls: 0, metered: 0, tokens: 0 })
  pending.calls += info.calls
  pending.metered += info.metered
  pending.tokens += info.tokens || 0
  if (info.adopted) {
    delete p.unallocated
    return pending
  }
}
