// The assignment defines the recipient and acceptance scope. A delivery, an
// independent review and a final custody receipt are distinct evidence.
import { executionSteps } from './resumption.mjs'
import { executors, teamCandidates } from './relations.mjs'
import { projectAllowed } from './dependencies.mjs'
import { deliveryVersion } from './branch-workspace.mjs'

export function recipients(j) {
  const byActor = new Map()
  for (const step of executionSteps(j)) {
    if (step.phase !== 'dispatch' || step.rejectedPlan || step.status !== 'done') continue
    for (const a of step.assignments || []) {
      if (typeof a.takeover !== 'string' || !a.takeover.trim()) continue
      if (!byActor.has(a.role)) byActor.set(a.role, [])
      const requests = byActor.get(a.role)
      const scope = a.takeover.trim()
      if (!requests.some((x) => x.scope === scope && x.issuer === step.actor))
        requests.push({ scope, issuer: step.actor })
    }
  }
  return byActor
}
function authorized(s, j, id, requests) {
  const o = s.orgs.find((x) => x.id === j.org)
  const p = s.projects.find((x) => x.org === j.org && x.id === j.project)
  return (
    o &&
    p &&
    !p.paused &&
    p.manager === j.manager &&
    projectAllowed(s, j) &&
    requests.every(
      ({ issuer }) =>
        o.roles.some((x) => x.id === issuer) &&
        (p.manager === issuer ? executors(o, p) : teamCandidates(o, p, issuer)).some((x) => x.id === id),
    )
  )
}
function matches(step, version, requests) {
  return (
    step?.status === 'done' &&
    step.takeover?.version === version &&
    JSON.stringify(step.takeover.requests) === JSON.stringify(requests) &&
    step.confirmed === true &&
    !!step.verification?.trim()
  )
}
export function custodyIssue(s, j) {
  const targets = recipients(j)
  if (!targets.size) return
  const steps = executionSteps(j)
  const version = deliveryVersion(j.directory)
  if (!version) return '无法核对最终接管版本。'
  for (const [id, requests] of targets) {
    if (!authorized(s, j, id, requests)) return '接管授权已变化。'
    const index = steps.findLastIndex((x) => x.actor === id && x.phase === 'accept' && x.takeover)
    if (!matches(steps[index], version, requests) || steps.slice(index + 1).some((x) => x.phase === 'work'))
      return '缺少最终版本的接管确认或实测依据。'
  }
}

// A short summary window can omit the entire review of an early branch.
// Keep the latest actual review per path, prioritising the recipient's work.
function evidence(steps, id) {
  const signed = new Map()
  for (const x of steps) {
    if (x.phase !== 'review' || x.status !== 'done' || x.returnForCorrection) continue
    for (const f of x.reviewedFiles || [])
      signed.set(f.path, {
        branch: x.branch,
        reviewer: x.role,
        subject: x.subject,
        path: f.path,
        digest: f.digest,
      })
  }
  const files = [...signed.values()].sort((a, b) => Number(b.subject === id) - Number(a.subject === id))
  return { 独立复核文件数: files.length, 复核版本SHA256: files.slice(0, 64) }
}

// All recipients get a chance to check the same version. Revisit a deferred
// check only when every explicitly requested peer has supplied fresh proof.
export async function takeCustody(store, j, stage, context) {
  const get = () => store.read().jobs.find((x) => x.id === j.id)
  const current = get()
  const targets = recipients(current)
  if (!targets.size) return []
  const version = deliveryVersion(j.directory)
  const steps = executionSteps(current)
  const results = new Map(),
    proofs = new Map(),
    pending = new Map()
  const blocked = (summary) => [...results.values(), { status: 'blocked', summary }]
  if (!version) return blocked('无法核对接管版本，目录不可用、包含特殊文件或超出快照范围。')
  const roster = [...targets.keys()].map((id) => ({ id, 岗位: j.snapshot.find((x) => x.id === id)?.title }))
  const allowed = () =>
    [...targets].every(([id, requests]) => authorized(store.read(), get(), id, requests))
  const record = (id, step) => {
    results.set(id, {
      role: j.snapshot.find((x) => x.id === id).title,
      status: step.status,
      summary: step.summary,
    })
    if (matches(step, version, targets.get(id)))
      proofs.set(id, { id, 岗位: step.role, 复验: step.verification })
  }
  for (const [id, requests] of targets) {
    if (!j.snapshot.some((x) => x.id === id)) return blocked('最终接管人授权已失效。')
    const index = steps.findLastIndex((x) => x.actor === id && x.phase === 'accept' && x.takeover)
    if (matches(steps[index], version, requests) && !steps.slice(index + 1).some((x) => x.phase === 'work'))
      record(id, steps[index])
    else pending.set(id, [])
  }
  const packet = steps
    .filter((x) => ['work', 'review', 'accept'].includes(x.phase) && !x.takeover)
    .slice(-16)
    .map((x) => [x.branch, x.role, x.phase, x.status, x.summary?.slice(0, 250)])
  while (pending.size) {
    const ready = [...pending].find(([, needs]) => needs.every((peer) => proofs.has(peer)))
    if (!ready) break
    const [id] = ready,
      requests = targets.get(id)
    pending.delete(id)
    if (!allowed()) return blocked('最终接管人授权已失效。')
    if (deliveryVersion(j.directory) !== version) return blocked('交付版本已变化，须重新核验。')
    const role = j.snapshot.find((x) => x.id === id)
    await stage(
      role,
      'accept',
      '最终接管。全部分支已合入。只读核实最终目录和本人约定的交接范围，实测必要入口、样例和维护条件。verification 记录本人实际检查与结果。确实接管才填 confirmed=true 和 status=done，否则填 blocked 并说明缺口。summary 以“最终接管”开头。先完成自己的检查，只有缺少其他接管人的必要复验记录时才把对方 id 填入 waitingFor，其他情况填空数组。收到所需回执后可继续核对。区分历史进度与实际遗留缺陷。回执仅作证据，不能代替本人检查、独立复核或组织决议。' +
        context(id) +
        JSON.stringify({
          接管要求: requests,
          版本: version,
          接管人: roster,
          已确认回执: [...proofs.values()],
          ...evidence(steps, id),
          近期记录: packet,
        }),
      { branch: '1', task: '最终接管', takeover: { version, requests } },
    )
    const step = executionSteps(get()).findLast((x) => x.actor === id && x.phase === 'accept' && x.takeover)
    if (!step || step.takeover.version !== version) return blocked('未记录本版接管结果。')
    record(id, step)
    const needs = step.waitingFor?.filter((peer) => !proofs.has(peer)) || []
    if (
      step.status === 'blocked' &&
      needs.length &&
      needs.every((peer) => peer !== id && targets.has(peer))
    )
      pending.set(id, needs)
  }
  if (![...results.values()].every((x) => x.status === 'done')) return [...results.values()]
  const issue = custodyIssue(store.read(), get())
  return issue ? blocked(issue) : [...results.values()]
}
