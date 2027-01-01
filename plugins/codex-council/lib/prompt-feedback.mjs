// Collapse the evidence before it crosses the maintenance boundary. Project,
// configuration and actor IDs are local grouping keys, never model inputs.
import { lostOrders, returnedDelivery } from './collaboration.mjs'
import { agentOf } from './agents.mjs'
import { scopeKey } from './prompt-scope.mjs'
import { renderSections } from './prompt-sections.mjs'

export function observations(jobs) {
  const pairs = new Map()
  const excluded = new Set()
  const handoffs = { returns: 0, pairs: 0, recurring: 0, recovered: 0, uncertain: 0, unconfirmed: 0 }
  for (const job of jobs) {
    if (lostOrders(job).length || job.cooperation?.missed) {
      handoffs.uncertain++
      excluded.add(job)
      continue
    }
    const work = job.steps.filter((x) => x.phase === 'work')
    for (const r of job.steps) {
      if (
        r.phase !== 'review' ||
        !r.returnForCorrection ||
        ['environment', 'dependency'].includes(r.blockedBy)
      )
        continue
      const matches = (w) => w.actor === r.subject && w.branch === r.branch
      if (!job.contextKey || !job.project || !returnedDelivery(job, r)) {
        handoffs.unconfirmed++
        continue
      }
      const key = JSON.stringify([job.project, job.contextKey, r.subject, r.actor])
      if (!pairs.has(key)) pairs.set(key, new Set())
      pairs.get(key).add(job.id)
      handoffs.returns++
      if (
        work.some((w) => matches(w) && w.attempt > r.attempt && w.status === 'done') &&
        job.cooperation?.delivered?.some(
          (d) =>
            d.branch === r.branch && d.worker === r.subject && d.review?.includes(r.actor) && d.independent,
        )
      )
        handoffs.recovered++
    }
  }
  handoffs.pairs = pairs.size
  handoffs.recurring = [...pairs.values()].filter((ids) => ids.size >= 2).length
  return { handoffs, excluded }
}

export function diagnosis({ handoffs: h }) {
  const notes = []
  if (h.uncertain) notes.push(h.uncertain + ' 项执行有指令未确认送达，先核对回执，已排除这些样本。')
  if (h.returns)
    notes.push(
      h.returns +
        ' 次交付退回涉及 ' +
        h.pairs +
        ' 组执行与复核岗位，' +
        h.recovered +
        ' 次返工后通过复核。' +
        (h.recurring ? '同一组反复退回，优先核对交付证据。' : '未发现同一组反复退回。'),
    )
  if (h.unconfirmed) notes.push('有退回缺少配对依据，未据此调整复核要求。')
  return notes.join('')
}

// A hypothesis is not a verdict. Keep the test key, project text and
// model-generated explanations out of subsequent optimization requests.
const suite = 3
function trialsFor(office, editor) {
  return (office.trials || []).filter(
    (t) =>
      t.suite === suite &&
      t.agent === agentOf(editor) &&
      t.model === editor.model &&
      t.effort === editor.effort,
  )
}
export function trackTrial(office, editor, candidate, checks, adopted) {
  const trial = {
    at: Date.now(),
    suite,
    ...(adopted && { version: (office.versions.at(-1)?.id || 0) + 1 }),
    attribution: candidate.attribution,
    variant: candidate.variant,
    agent: agentOf(editor),
    model: editor.model,
    effort: editor.effort,
    from: office.active,
    plan: candidate.plan,
    chars: candidate.after,
    total: checks.total,
    score: checks.total - checks.rejected.length,
    baseline: checks.total - checks.baseline.length,
    misses: checks.rejected,
    accepted: adopted,
    scope: candidate.scope,
    instruction: candidate.instruction,
    strategy: candidate.strategy,
    baseUsage: checks.baseUsage,
    candidateUsage: checks.candidateUsage,
    replays: checks.replays,
    regressions: checks.regressions,
    replayRequired: checks.replayRequired,
    gain: checks.gain,
    deduplicate: checks.deduplicate,
  }
  office.trials = [...(office.trials || []).slice(-23), trial]
}
export function history(office, editor, scope) {
  const distinct = new Map()
  for (const t of trialsFor(office, editor).toReversed()) {
    if (scopeKey(t.scope) !== scopeKey(scope)) continue
    const key = JSON.stringify([renderSections(t.plan), t.instruction, t.strategy])
    if (!distinct.has(key)) distinct.set(key, t)
  }
  const ranked = [...distinct.values()].sort((a, b) => b.score / b.total - a.score / a.total)
  const miss = [...distinct.values()].find((t) => !t.accepted)
  return [...new Set([miss, ...ranked].filter(Boolean))]
    .slice(0, 4)
    .reverse()
    .map(
      ({
        from,
        plan,
        score,
        total,
        baseline,
        misses,
        accepted,
        instruction,
        strategy,
        attribution,
        field,
        variant,
        replays,
        candidateUsage,
        baseUsage,
      }) => ({
        instruction,
        strategy,
        replays,
        attribution,
        field,
        variant,
        measured:
          candidateUsage?.metered === candidateUsage?.calls && baseUsage?.metered === baseUsage?.calls
            ? [baseUsage?.tokens, candidateUsage?.tokens]
            : undefined,
        from,
        plan,
        score,
        total,
        baseline,
        misses,
        accepted,
      }),
    )
}
