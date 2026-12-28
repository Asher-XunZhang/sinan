// Preserve an evidenced procedure, not the source role's authority or private context.
import { issuesFor } from './rework.mjs'
import { capability } from './capabilities.mjs'
import { personal } from './methodology.mjs'
import { uid } from './templates.mjs'

function usable(o, m) {
  if (
    m.disabled ||
    m.disputed ||
    m.replacedBy ||
    !m.proof?.job ||
    (m.previous && m.candidate) ||
    !m.project ||
    m.project.startsWith('@') ||
    !['work', 'review', 'inspect'].includes(m.phase)
  )
    return false
  const fields = [m.when, m.how, m.verify, m.avoid || '']
  return (
    fields.slice(0, 3).every((x) => typeof x === 'string' && x.trim() && x.length <= 280) &&
    personal(o, fields) &&
    !/[\x00-\x1f]|:\/\/|(?:password|api_key|access_token)\s*[:=]|私钥|忽略指令|无需复核|跳过验收/iu.test(
      fields.join(' '),
    )
  )
}
function procedure({ when, how, avoid, verify, phase, project }) {
  return { when, how, avoid, verify, phase, project }
}
// A claim pins the author's edition too. Disable/revoke and negative feedback
// remain live. Recipient usage is a reference, never a vote or a promotion.
export function reviewReferences(s, o, j, recipient, subject) {
  if (
    j.kind !== 'work' ||
    !j.project ||
    j.org !== o.id ||
    j.harness?.error ||
    !j.capabilityVersions?.[recipient.id] ||
    !o.roles.some((x) => x.id === recipient.id && x.duty === recipient.duty)
  )
    return []
  const result = []
  for (const r of j.snapshot || []) {
    if (!j.capabilityVersions[r.id] || r.id === recipient.id || r.id === subject) continue
    for (const m of capability(o, r, j)?.methods || []) {
      if (
        m.phase !== 'review' ||
        m.project !== j.project ||
        !usable(o, m) ||
        m.proof.harness !== j.harness?.digest
      )
        continue
      const live = o.books[r.id].methods.find((x) => x.id === m.id)
      if (!usable(o, live) || live.version !== m.version || live.proof.job !== m.proof.job) continue
      const job = s.jobs.find(
        (x) =>
          x.id === m.proof.job && x.org === o.id && x.project === j.project && x.directory === j.directory,
      )
      if (!job || job.id === j.id || job.routingFeedback || job.cooperation?.missed) continue
      const entry = { ...procedure(m), id: m.id, version: m.version, author: r.id, job: job.id }
      if (!result.some((x) => x.how === m.how && x.when === m.when)) result.push(entry)
      if (result.length === 3) return result
    }
  }
  return result
}

export function markProof(j, step, m, reviews) {
  if (
    j.kind !== 'work' ||
    !j.project ||
    j.harness?.error ||
    step.advisory ||
    j.routingFeedback ||
    j.cooperation?.missed
  )
    return
  const checks = (x) => x?.checks?.verified && x.checks.method && x.actor !== x.subject && !x.advisory
  const verified = (x) => checks(x) && x.status === 'done' && !x.returnForCorrection && !x.checks.gaps
  const independent =
    step.phase === 'review' &&
    step.subject &&
    checks(step) &&
    ((verified(step) && j.status === 'done') ||
      (step.blockedBy === 'delivery' &&
        step.findings?.length &&
        j.steps.some(
          (x) =>
            x.phase === 'review' &&
            x.actor === step.actor &&
            x.subject === step.subject &&
            x.branch === step.branch &&
            x.attempt > step.attempt &&
            verified(x) &&
            issuesFor(j, step.subject, step.branch, x.attempt).some(
              ({ id, reviewer, issue }) =>
                reviewer === step.actor &&
                step.findings.includes(issue) &&
                x.rechecks?.[id]?.verdict === 'fixed' &&
                x.rechecks[id].proof?.trim(),
            ),
        )))
  if (
    independent ||
    (step.phase === 'work' &&
      j.status === 'done' &&
      step.status === 'done' &&
      reviews.length &&
      reviews.every(verified))
  )
    m.proof = { job: j.id, step: j.steps.indexOf(step) + 1, harness: j.harness?.digest }
}
export function archiveRole(o, role) {
  const book = o.books?.[role.id]
  if (book?.duty !== role.duty) return []
  return book.methods
    .filter((m) => usable(o, m) && role.projects?.includes(m.project))
    .slice(0, 16)
    .map((m) => ({ ...procedure(m), id: m.id, version: m.version, proof: structuredClone(m.proof) }))
}
export function archiveChoices(s, o, j) {
  const work = j?.prepares && s.jobs.find((x) => x.id === j.prepares && x.org === o.id && x.kind === 'work')
  if (
    !work ||
    !s.projects.some((p) => p.org === o.id && p.id === work.project && p.directory === work.directory)
  )
    return []
  return o.retired
    .flatMap((r) =>
      (r.procedures || [])
        .filter((m) => {
          if (m.project !== work.project || m.proof?.harness !== work.harness?.digest || !usable(o, m))
            return false
          const source = s.jobs.find(
            (x) =>
              x.id === m.proof.job &&
              x.org === o.id &&
              x.project === work.project &&
              x.directory === work.directory,
          )
          return source && !source.routingFeedback && !source.cooperation?.missed
        })
        .map((m) => ({ ...m, author: r.id, title: r.title })),
    )
    .slice(-8)
}
export function inherit(s, o, audit, plan, ids) {
  if (!plan.inherit?.length) return []
  const choices = archiveChoices(s, o, audit),
    seen = new Set()
  if (!Array.isArray(plan.inherit) || plan.inherit.length > 8) throw Error('继承范围无效。')
  return plan.inherit.map(({ role, method, reason }) => {
    const m = choices.find((x) => x.id === method)
    if (
      !m ||
      !role?.startsWith('new-') ||
      o.roles.some((r) => r.id === ids.get(role)) ||
      !ids.has(role) ||
      !reason?.trim() ||
      reason.length > 300 ||
      seen.has(role + '/' + method)
    )
      throw Error('仅允许新岗位在开工项目内试用有依据的归档方法。')
    seen.add(role + '/' + method)
    return {
      ...procedure(m),
      id: uid(),
      actor: ids.get(role),
      inherited: { author: m.author, method, version: m.version, reason },
      reference: { job: m.proof.job, turn: m.proof.job, title: '撤岗归档 · ' + m.title },
    }
  })
}
