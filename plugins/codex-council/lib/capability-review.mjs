import { randomUUID } from 'node:crypto'
import {
  capabilityId,
  candidatesFor,
  projectBook,
  reviewFingerprint,
  conflictFor,
} from './capabilities.mjs'
import { personal } from './methodology.mjs'

function requireState(ok, message = '版本或权限已变化，请重新核对。') {
  if (!ok) throw Error(message)
}
const basis = (o, r, row) => reviewFingerprint(o, r, row.value.project, row.value.phase)
const note = (row, operation, detail = {}) => {
  row.revision++
  row.history.push({ at: Date.now(), operation, ...detail })
}
const valid = (v) => typeof v === 'string' && v.trim() && v.length <= 280 && !v.includes('\0')
export function evaluateProposals(o, j, r, answers, offered) {
  if (
    !Array.isArray(answers) ||
    !r ||
    j.outcome !== 'done' ||
    j.revision !== o.rev ||
    j.cooperation?.missed ||
    j.capabilityVersions?.[r.id] !== capabilityId(o, r)
  )
    return
  const b = o.books?.[r.id]
  for (const x of candidatesFor(o, r, j)) {
    const a = answers.find((v) => v?.id === x.id && v.revision === x.revision)
    if (
      !offered?.some((v) => v.id === x.id && v.revision === x.revision) ||
      !a ||
      !['wait', 'reject', 'adopt', 'split'].includes(a.choice) ||
      !valid(a.reason)
    )
      continue
    const t = j.steps[Number(a.step) - 1]
    const row = b.reviews.find((v) => v.id === x.id)
    if (
      !t ||
      t.actor !== r.id ||
      t.status !== 'done' ||
      t.attempt > 1 ||
      !row.origins.some((y) => !y.phase || y.phase === t.phase)
    )
      continue
    if (t.phase === 'work') {
      const reviews = j.steps.filter(
        (z) =>
          z.phase === 'review' && z.subject === r.id && z.branch === t.branch && z.attempt === t.attempt,
      )
      if (
        !reviews.length ||
        reviews.some(
          (z) =>
            z.status !== 'done' ||
            !z.actor ||
            z.actor === r.id ||
            !z.checks?.verified?.trim() ||
            z.checks.gaps?.trim(),
        )
      )
        continue
    }
    if (
      a.choice === 'split' &&
      (row.kind !== 'skill' || !valid(a.when) || !personal(o, [a.when]) || a.when === row.value.when)
    )
      continue
    row.assessment = {
      job: j.id,
      step: Number(a.step),
      actor: r.id,
      choice: a.choice,
      reason: a.reason,
      when: a.when,
      basis: basis(o, r, row),
    }
    row.requested = false
    if (a.choice !== 'wait') row.state = 'evaluated'
    note(row, 'evaluate', row.assessment)
  }
}
function restore(holder) {
  const last = holder.editions?.at(-1)
  requireState(last)
  const old = holder.methodology
  holder.editions.push(old)
  holder.methodology = { ...last, version: old.version + 1, updated: Date.now(), restored: last.version }
}
export function rollbackMethod(o, r, a) {
  const b = o.books?.[r.id]
  const holder = projectBook(b, a.project)
  requireState(
    r.parent && b?.duty === r.duty && holder?.methodology && holder.methodology.version === a.version,
  )
  restore(holder)
}
export function resolveReview(o, r, a) {
  const b = o.books?.[r.id],
    row = b?.reviews?.find((x) => x.id === a.proposal)
  requireState(r.parent && b?.duty === r.duty && row && row.revision === a.revision)
  const v = row.value
  requireState(v.phase !== 'coordinate' || r.canImproveResponse)
  if (a.operation === 'retry' || a.operation === 'reject') {
    requireState(row.state !== 'applied')
    row.state = a.operation === 'retry' ? 'pending' : 'rejected'
    row.requested = a.operation === 'retry'
    delete row.assessment
  } else if (a.operation === 'apply') {
    const choice = row.assessment
    requireState(
      row.state === 'evaluated' &&
        ['adopt', 'split'].includes(choice?.choice) &&
        choice.actor === r.id &&
        choice.basis === basis(o, r, row),
      '需先按现行版复验。',
    )
    if (row.kind === 'methodology') {
      requireState(personal(o, [v.text]))
      const h = projectBook(b, v.project, true)
      requireState(h.methodology)
      ;(h.editions ??= []).push(h.methodology)
      h.methodology = {
        text: v.text,
        version: h.methodology.version + 1,
        updated: Date.now(),
        evidence: choice,
        origin: row.origins[0],
        phases: v.phases,
        requires: v.requires,
      }
      row.published = h.methodology.version
    } else {
      const when = choice.choice === 'split' ? choice.when : v.when
      requireState(personal(o, [when, v.how, v.avoid, v.verify]) && b.methods.length < 32)
      let base = b.methods.find((x) => x.id === v.previous)
      const seen = new Set()
      while (base?.replacedBy) {
        requireState(!seen.has(base.id))
        seen.add(base.id)
        base = b.methods.find((x) => x.id === base.replacedBy)
      }
      if (v.previous)
        requireState(base && !base.disabled && base.project === v.project && base.phase === v.phase)
      const related = b.methods.filter(
        (x) =>
          !x.disabled &&
          !x.replacedBy &&
          x.project === v.project &&
          x.phase === v.phase &&
          ((base && x.previous === base.id) ||
            conflictFor({ methods: [x] }, { ...v, previous: undefined })),
      )
      if (choice.choice === 'split') base = undefined
      else base ??= related.find((x) => !x.candidate)
      const method = {
        id: randomUUID(),
        phase: v.phase,
        project: v.project,
        when,
        avoid: v.avoid,
        how: v.how,
        verify: v.verify,
        version: (base?.version || 0) + 1,
        previous: base?.id,
        candidate: true,
        origin: row.origins[0],
        last: Date.now(),
        source: choice.job,
        good: 0,
        bad: 0,
        verified: 0,
        streak: 0,
      }
      const retire =
        choice.choice === 'split' ? [] : related.filter((x) => x.candidate && x.id !== base?.id)
      const remaining = b.methods.filter((x) => !retire.includes(x))
      requireState(
        !conflictFor({ methods: remaining }, method) &&
          !remaining.some(
            (x) =>
              !x.disabled &&
              x.phase === method.phase &&
              x.project === method.project &&
              x.when === when &&
              x.how === method.how,
          ),
        '仍有冲突，请重新区分适用条件。',
      )
      row.retired = retire.map((x) => x.id)
      for (const x of retire) x.disabled = true
      b.methods.push(method)
      row.published = method.id
    }
    row.state = 'applied'
  } else if (a.operation === 'undo') {
    requireState(row.state === 'applied')
    if (row.kind === 'methodology') {
      const holder = projectBook(b, v.project)
      requireState(holder?.methodology?.version === row.published)
      restore(holder)
    } else {
      const m = b.methods.find((x) => x.id === row.published)
      requireState(m && !m.replacedBy && !m.disabled)
      m.disabled = true
      const previous = b.methods.find((x) => x.id === m.previous)
      if (previous?.replacedBy === m.id) delete previous.replacedBy
      for (const x of b.methods.filter((x) => row.retired.includes(x.id))) {
        requireState(!conflictFor(b, x))
        x.disabled = false
      }
    }
    row.state = 'reverted'
  } else throw Error('请选择复验、采纳、驳回或回退。')
  note(row, a.operation, { published: row.published })
}
export function stagePrinciple(o, j, proposal, votes, auto) {
  if (
    !proposal ||
    j.study ||
    j.administrator ||
    j.revision !== o.rev ||
    !proposal.text ||
    !personal(o, [proposal.text])
  )
    return
  const p = (o.principles ??= { editions: [], reviews: [] })
  const row = {
    ...proposal,
    id: randomUUID(),
    base: j.principleVersion ?? 0,
    job: j.id,
    votes,
    at: Date.now(),
    revision: o.rev,
    state: 'pending',
  }
  p.reviews.unshift(row)
  if (
    auto &&
    row.base === (p.current?.version || 0) &&
    !p.reviews.slice(1).some((x) => x.state === 'pending')
  )
    decidePrinciple(o, { proposal: row.id, operation: 'apply' })
}
export function decidePrinciple(o, a) {
  const p = o.principles,
    row = p?.reviews.find((x) => x.id === a.proposal)
  requireState(row)
  if (a.operation === 'reject' && row.state === 'pending') {
    row.state = 'rejected'
    return
  }
  const current = p.current?.version || 0
  let source
  if (a.operation === 'undo') {
    requireState(row.state === 'applied' && row.published === current)
    source = p.editions.find((x) => x.version === row.base)
    row.state = 'reverted'
  } else {
    requireState(
      a.operation === 'apply' &&
        row.state === 'pending' &&
        row.revision === o.rev &&
        row.base === current &&
        personal(o, [row.text]),
    )
    source = row
    row.published = current + 1
    row.state = 'applied'
  }
  p.current = {
    version: current + 1,
    text: source?.text || '',
    phases: source?.phases,
    job: row.job,
    updated: Date.now(),
    restored: source?.version,
  }
  p.editions.push(p.current)
}
