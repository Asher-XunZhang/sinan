// Trials choose among existing paths; they never create project membership or grant access.
import { scheduleEvidence } from './schedule-evidence.mjs'
import { reportSeconds, waitEvidence } from './timeline.mjs'
import { topicStats, topicSummary } from './topics.mjs'
import { taskUsage } from './task-usage.mjs'
import { evaluateTrial } from './trial-evaluation.mjs'
import { projectHarness } from './project-harness.mjs'
import { comparable, stableScope } from './comparable.mjs'
import { teamCandidates } from './relations.mjs'
import { uid } from './templates.mjs'
import { createHash } from 'node:crypto'
import { contextKey, intakeJob } from './collaboration.mjs'
import { inScope } from './relations.mjs'
const requireValue = (ok, msg) => {
  if (!ok) throw Error(msg)
}
const string = (s, n = 300) => typeof s === 'string' && s.trim() && s.length <= n && !s.includes('\0')
export function trialContext(j) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        j.contextKey,
        j.harness?.digest,
        j.snapshot.map((r) => [r.id, r.instanceLimit ?? 0]),
      ]),
    )
    .digest('hex')
}
function fingerprint(o, p) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        contextKey(o, p, {
          networkAccess: p.networkAccess,
          ask: p.ask,
          review: p.review,
          manager: p.manager ?? null,
          write: p.write,
          links: o.links.filter((l) => inScope(l, p)),
        }),
        o.roles.map((r) => [r.id, r.instanceLimit ?? 0]),
      ]),
    )
    .digest('hex')
}
export function currentTrial(o, p) {
  const t = o.deliveryTrials?.find((x) => x.project === p?.id)
  if (
    !t ||
    !p ||
    p.org !== o.id ||
    p.manager ||
    p.owner !== 'auto' ||
    p.paused ||
    !['testing', 'adopted'].includes(t.state) ||
    (t.state === 'testing' && t.used >= t.limit) ||
    t.scope !== fingerprint(o, p) ||
    (t.mode === 'topic'
      ? !p.topics?.raters.includes(t.lead) || !o.roles.some((r) => r.id === t.lead && r.voter && r.parent)
      : t.mode === 'direct'
        ? !o.roles.some((r) => r.id === t.lead && r.parent && r.id !== p.review)
        : !teamCandidates(o, p, t.lead).length)
  )
    return
  return t
}
// Estimate the last-finishing chain from recorded branch receipts, not a hypothetical speedup.
function timing(j) {
  const steps = (j.steps || []).filter((s) => s.branch && s.at && !s.advisory)
  const end = new Map()
  for (const s of steps) {
    let branch = s.branch
    while (branch) {
      end.set(branch, Math.max(end.get(branch) || 0, s.at))
      branch = branch.includes('.') ? branch.slice(0, branch.lastIndexOf('.')) : ''
    }
  }
  const last = (rows) => rows.filter((k) => end.has(k)).sort((a, b) => end.get(b) - end.get(a))[0]
  const chain = new Set()
  function visit(branch) {
    if (!branch || chain.has(branch)) return
    chain.add(branch)
    const dep = j.dependencyWaits?.find((w) => w.branch === branch && w.end)
    visit(last(dep?.upstreamBranches || []))
    visit(
      last(
        [...end.keys()].filter(
          (k) => k.startsWith(branch + '.') && !k.slice(branch.length + 1).includes('.'),
        ),
      ),
    )
  }
  visit('1')
  const intervals = []
  for (const step of steps)
    if (chain.has(step.branch) && step.waits?.length && step.startedAt)
      intervals.push([step.waits[0].at, step.startedAt])
  for (const w of j.instances || [])
    if (chain.has(w.branch)) for (const q of w.capacityWaits || []) if (q.end) intervals.push([q.at, q.end])
  let until = 0,
    wait = 0
  for (const [start, finish] of intervals.sort((a, b) => a[0] - b[0])) {
    wait += Math.max(0, finish - Math.max(start, until))
    until = Math.max(finish, until)
  }
  return { lastBranches: [...chain], chainWaitMs: chain.size && j.trialContext ? wait : undefined }
}
export function metrics(j, jobs = []) {
  const usage = taskUsage(j, jobs)
  const c = j.cooperation,
    step = j.steps?.findLast((x) => x.phase === 'report')
  const orders = (j.dialogue || []).filter(
    (m) => m.kind === 'order' && !m.relay && !m.issuer && !m.notice && !m.parentMessage,
  )
  return {
    ...timing(j),
    job: j.id,
    status: j.status,
    lead: j.assignment?.to || j.owner,
    recordedOrders: new Set(orders.map((m) => m.group || m.id)).size,
    elapsedSeconds: j.ended > j.created ? (j.ended - j.created) / 1000 : undefined,
    seconds: step?.at > j.started ? (step.at - j.started) / 1000 : c?.seconds,
    tokens: usage.partial || usage.active ? undefined : usage.total || undefined,
    calls: usage.count,
    rework: c?.rework,
    verified: c?.verified,
    reviewGaps: (!c?.verified && j.steps?.some((r) => r.phase === 'review' && r.checks?.gaps)) || undefined,
    missed: c?.missed,
    dispatchConflicts: j.conflicts?.length || 0,
    longestDependencyMs: Math.max(
      0,
      ...(j.dependencyWaits || []).filter((w) => w.end).map((w) => w.end - w.at),
    ),
    context: j.trialContext,
    waitMs: j.instances?.reduce(
      (n, w) => n + (w.capacityWaits || []).reduce((a, b) => a + Math.max(0, (b.end ?? b.at) - b.at), 0),
      0,
    ),
    feedback: j.routingFeedback?.kind,
    ...(j.topicDecision?.selected && { impact: topicStats(j) }),
    review: j.review,
    write: j.write,
  }
}
const eligible = (o, p, j) =>
  j.org === o.id &&
  j.kind === 'work' &&
  j.project === p.id &&
  j.directory === p.directory &&
  j.review === p.review &&
  j.write === p.write
// Only bounded, project-matched observations. Current candidates express
// today's authority, never grant it and never retroactively infer it.
export function schedulingReview(s, o, jobs) {
  const projects = new Map(),
    rows = []
  for (const j of jobs) {
    if (!j.ended || !['done', 'blocked'].includes(j.status)) continue
    const p = s.projects.find((x) => x.id === j.project && x.org === o.id)
    if (!p || !eligible(o, p, j)) continue
    const work = (j.steps || []).filter((x) => x.phase === 'work' && !x.advisory)
    if (!work.length) continue
    const dispatched = [...new Set(work.map((x) => x.assignedBy).filter(Boolean))]
    const contributors = [...new Set(work.map((x) => x.actor).filter(Boolean))]
    const reviews = j.steps.filter((x) => x.phase === 'review' && !x.advisory)
    const reviewers = [...new Set(reviews.map((x) => x.actor).filter(Boolean))]
    const m = metrics(j, s.jobs)
    // A completed review can pass every required check and still identify
    // untested conditions. Only cite gaps from the delivered attempts.
    const gaps = reviews
      .filter((r) => {
        if (m.verified !== false || !r.checks?.gaps) return false
        const final = work.findLast((x) => x.branch === r.branch)
        return final && final.actor === r.subject && final.attempt === r.attempt && r.actor !== final.actor
      })
      .map((r) => r.checks.gaps.slice(0, 160))
    rows.push({
      任务: j.id,
      项目: p.id,
      结果: j.status,
      调度: dispatched,
      待验证分工建议: j.divisionIdea,
      选题与回访: topicSummary(j),
      最终接管: j.steps.filter((x) => x.takeover).map((x) => [x.actor, x.status, x.confirmed]),
      协调整改: j.steps.filter((x) => x.recovery).map((x) => [x.branch, x.recovery, x.retry]),
      基线配置: j.trialContext,
      变更岗位: j.addedRoles,
      试验: (j.topicTrial || j.deliveryTrial)?.id,
      实施: contributors,
      复核: reviewers,
      兼任调度与复核: dispatched.filter((x) => reviewers.includes(x)),
      复核次数: reviews.length,
      复核并发上限: reviewers.map((id) => [
        id,
        j.snapshot?.find((r) => r.id === id)?.instanceLimit ??
          j.instances?.find((w) => w.actor === id)?.limit,
      ]),
      实施并行毫秒: scheduleEvidence(j)?.execution?.parallelMs,
      复核并行毫秒: scheduleEvidence(j, 'review')?.execution?.parallelMs,
      各原因等待并集毫秒: waitEvidence(j),
      提交到汇报秒: reportSeconds(j),
      开工到汇报秒: m.seconds,
      已记录指令: m.recordedOrders,
      返工: m.rework,
      已验证: m.verified,
      复核缺口: gaps.length ? [...new Set(gaps)].slice(0, 3) : undefined,
      委托用量: m.tokens,
      反馈: m.feedback,
    })
    if (!projects.has(p.id))
      projects.set(p.id, {
        项目: p.id,
        当前自动分工: p.owner === 'auto' && !p.manager && !p.paused,
        可调度范围: o.roles
          .filter((r) => r.parent && r.id !== p.review)
          .flatMap((r) => {
            const team = teamCandidates(o, p, r.id)
            return team.length ? [[r.id, team.map((x) => x.id)]] : []
          }),
      })
    if (rows.length === 6) break
  }
  return rows.length ? { 授权: [...projects.values()], 实际分工: rows } : undefined
}
function trialMatches(baseline, j) {
  if (!j.trialContext) return []
  return comparable(baseline, j).filter((b) => b.trialContext === j.trialContext)
}
export function observations(s, o, t) {
  const p = s.projects.find((p) => p.org === o.id && p.id === t.project)
  if (!p) return { baseline: [], results: [] }
  const jobs = s.jobs.filter((j) => eligible(o, p, j) && j.ended)
  const baseline = jobs.filter((j) => t.baseline.includes(j.id))
  return {
    baseline: baseline.map((j) => metrics(j, s.jobs)),
    results: jobs
      .filter((j) => (j.topicTrial || j.deliveryTrial)?.id === t.id)
      .map((j) => ({
        ...metrics(j, s.jobs),
        matches: trialMatches(baseline, j).map((b) => b.id),
      })),
  }
}
export function compareGroup(rows) {
  const graded = rows.filter((r) => typeof r.rework === 'boolean' && ['done', 'blocked'].includes(r.status))
  const reviewed = rows.filter((x) => x.verified)
  return {
    measured: graded.length,
    firstPass: graded.filter((x) => x.status === 'done' && x.verified && !x.rework).length,
    reworked: graded.filter((r) => r.rework).length,
    reviewed: reviewed.length,
    reportedMisses: reviewed.filter((r) => r.feedback === 'miss').length,
    reportedDuplicates: rows.filter((r) => r.feedback === 'duplicate').length,
  }
}
// Never keep spending the trial allowance after a hard failure. A missing
// comparison pauses adoption, not the collection of otherwise safe samples.
export function stopReason(results) {
  if (
    results.some(
      (r) =>
        r.status !== 'done' ||
        !r.verified ||
        r.reviewGaps ||
        r.missed ||
        r.impact?.state === 'regressed' ||
        ['miss', 'route', 'duplicate', 'mistaken', 'unnecessary'].includes(r.feedback),
    )
  )
    return '试验发现未完成交付、验证缺口或负面反馈，暂停后续试用。'
}
export function trialEvidence(s, o) {
  return (o.deliveryTrials || []).map((t) => {
    const p = s.projects.find((x) => x.id === t.project && x.org === o.id)
    const { baseline, results } = observations(s, o, t)
    const matched = new Set(results.flatMap((x) => x.matches))
    const paired = baseline.filter((b) => matched.has(b.job))
    const assessment = evaluateTrial(t, baseline, results)
    const suspended =
      t.state === 'adopted' ? assessment.block : t.state === 'testing' && stopReason(results)
    return {
      ...t,
      active: !!currentTrial(o, p) && !suspended,
      evaluation: assessment.cases,
      suspended: suspended || undefined,
      adoptionBlock:
        t.state === 'testing'
          ? !p || t.scope !== fingerprint(o, p)
            ? '配置或授权已变化'
            : assessment.block
          : undefined,
      comparison: [compareGroup(paired), compareGroup(results.filter((x) => x.matches.length))],
      baselineMetrics: paired,
      excludedBaselines: baseline.length - paired.length,
      results,
    }
  })
}
export function verifyAdoption(s, o, trial) {
  const { baseline, results } = observations(s, o, trial)
  const issue = evaluateTrial({ ...trial, state: 'testing' }, baseline, results).block
  requireValue(!issue, issue)
  return createHash('sha256')
    .update(JSON.stringify([baseline, results]))
    .digest('hex')
}
export function checkTrialCommit(s, o, trial) {
  if (!trial) return
  const current = o.deliveryTrials?.find((t) => t.project === trial.project)
  const p = s.projects.find((p) => p.id === trial.project && p.org === o.id)
  if (trial.state !== 'stopped')
    requireValue(p && trial.scope === fingerprint(o, p), '试验授权或配置已变化，请重新评估。')
  if (trial.state === 'adopted')
    requireValue(
      current?.id === trial.id && trial.evidence === verifyAdoption(s, o, trial),
      '试验结果已变化，请重新审议。',
    )
  if (trial.state === 'stopped' && current?.id === trial.id) trial.used = current.used
}
export const trialGuide =
  '仅在项目已启用自主选题、有同类基线且不同首选显著影响用户时才可提出 mode=topic，lead 限基线中独立提出不同首选的现有决策岗。限该类别分歧时试行选题权，guide 留空，signers 为空，不改变交付权；区分已交付、已发布和观察到用户收益，无后续证据不得推广。' +
  '先评估调度复盘的待验证建议与相反证据。比较责任分离、合并、授权与维持现状，授权不足时只在审议范围内单独提出有边界的项目授权变化。优先选择一个可推翻、可撤回的替代方案，记录可比基线和退出条件，无可靠依据时保留现状。先核对强制条件、独立验收、漏检和返工。首次通过不能证明没有缺陷。质量相当时优先缩短用户等待、减少纠偏，再看每次合格交付的总成本。尊重项目预算和时限，按同类任务的整体表现判断，不要求每轮更省。' +
  'evaluation 按用例比较原分工和本次分工的首次通过数、每次交付平均 Token 和秒数。gain 仅表示样本改善，tradeoff 有得有失，须结合既定标准解释取舍。suspended 表示已暂停套用，请复查或停止。' +
  '只用 matches 里对应的原分工比较收益。文字相似只能参考经验，目标不同且未绑定同一验收用例、临时追加工作或配置改变时不计成绩。' +
  '区分专业判断、项目调度与实际派工。根据职责而非头衔评估由不同岗位主持、技术指导、专业签收和调度的收益。检查接口约定、复核等待、交接、成本和实际并行。遇到重复派工或排队，可优先小范围试验不同分工，不要只考虑增减员。trials 默认 []。adoptionBlock 非空时无法采纳，结合原因选择保持观察或停止，不能绕过未覆盖的验收。reviewGaps 表示已有复核但记录了未覆盖项。在未绑定负责人且 owner=auto 的项目，如有具体依据可提一个项目分工试验。start 时 project 填项目 id，mode=direct 表示 lead 岗位单实例交付，mode=team 表示 lead 是已有下属或获派工授权的协调岗位 id，guide 可选只读指导人 id（无需则空串），signers 是需单独签收的专业岗位 id 数组，不含协调人。优先比较最少必要协作，包括单实例加独立复核、复用成熟指导、回收无收益的实例。Agent 内部探索不增加岗位或独立复核资格。团队调度者须能调度所需人员。试验本身不授予派工权，不改变固定指派。纳入工作之前定义假设 hypothesis、验收比较标准 criteria、撤回条件 rollback、限量 limit。baseline 填同项目可比任务 id 列表，暂无填 []。结合试验数据、同类任务难度、质量、等待和单次交付总成本重新审议，证据充分才 adopt，恶化可 stop，二者复用原 id 填 trial，无需变更不填。只改试验时 keep=false，roster 原样返回。若试验先要扩大授权或改变职责、模型及名额，请先单独审议调整，积累新配置基线。分工试验不得改写组织硬规则，若不兼容，先由规则维护人处理。调度复盘的提交到汇报秒包含排队，不等同于已验收。elapsedSeconds 包含排队和岗位复盘，seconds 为开工到汇报。chainWaitMs 仅估算最后完成的分支链上可观测的排队，已合并重叠区间。recordedOrders 仅含任务内留存的用户指令，不等同纠偏或人工耗时。reportedDuplicates、reportedMisses 仅为收到反馈的任务数，未反馈不证明未发生。缺失数据不得按零计算。使用 longestDependencyMs 查看单个分支最长前置等待，waitMs 是实例排队总量，两者不可相加。missed 是遗漏指令数，feedback=miss 指复核漏检。核对 missed、rework、dispatchConflicts，不能将冲突计作已证实的重复派工。'
export function prepareTrial(s, o, plan, roles, links, ids, changes) {
  if (!plan.trials?.length) return
  requireValue(Array.isArray(plan.trials) && plan.trials.length === 1, '每次审议一个项目试验。')
  const [a] = plan.trials,
    p = s.projects.find((x) => x.org === o.id && x.id === a.project)
  requireValue(p && !p.manager && p.owner === 'auto', '试验项目无效或已有固定分工。')
  const old = o.deliveryTrials?.find((t) => t.project === p.id),
    scope = fingerprint({ ...o, roles, links }, p)
  if (a.action === 'stop' || a.action === 'adopt') {
    requireValue(old && old.id === a.trial && old.state !== 'stopped', '试验已变化。')
    let evidence
    if (a.action === 'adopt') {
      requireValue(old.scope === scope && old.state === 'testing', '试验配置已变化，请重新评估。')
      evidence = verifyAdoption(s, o, old)
    }
    changes.push((a.action === 'stop' ? '停止' : '采纳') + '分工试验 · ' + p.name)
    return { ...old, evidence, state: a.action === 'stop' ? 'stopped' : 'adopted', reason: plan.reason }
  }
  // Replaying an identical proposal, including after expiry, must not
  // replenish the allowance or erase the evidence for the original trial.
  if (
    a.action === 'start' &&
    old?.state === 'testing' &&
    old.scope === scope &&
    old.mode === (a.mode ?? 'team') &&
    old.lead === ids.get(a.lead) &&
    old.guide === (a.guide ? ids.get(a.guide) : null) &&
    JSON.stringify(old.signers) === JSON.stringify((a.signers || []).map((x) => ids.get(x))) &&
    JSON.stringify(old.baseline) === JSON.stringify(a.baseline || []) &&
    ['limit', 'hypothesis', 'criteria', 'rollback'].every((k) => old[k] === a[k])
  )
    return
  requireValue(
    a.action === 'start' && (!old || old.state === 'stopped'),
    '项目已有分工试验。到期或暂停也须先评估并单独停止，再发起新试验。',
  )
  requireValue(scope === fingerprint(o, p), '请先单独调整组织或授权并核实生效，再试验分工。')
  const mode = a.mode ?? 'team'
  requireValue(['team', 'direct', 'topic'].includes(mode), '试验模式无效。')
  const lead = ids.get(a.lead),
    guide = a.guide ? ids.get(a.guide) : null,
    signers = a.signers?.map((x) => ids.get(x)) || []
  const person = (id) => roles.some((r) => r.id === id && r.parent) && id !== p.review
  requireValue(
    person(lead) &&
      (mode !== 'team' || teamCandidates({ ...o, roles, links }, p, lead).length) &&
      (!a.guide || (person(guide) && guide !== lead)) &&
      signers.length <= 4 &&
      signers.every((id) => person(id) && id !== lead) &&
      new Set(signers).size === signers.length,
    '试验中的调度、指导或专业签收岗位无效。',
  )
  requireValue(
    Number.isInteger(a.limit) &&
      a.limit > 0 &&
      a.limit <= 20 &&
      [a.hypothesis, a.criteria, a.rollback].every((v) => string(v)),
    '试验缺少限量、依据或回退说明。',
  )
  const baseline = [...new Set(a.baseline || [])]
  requireValue(
    baseline.length <= 20 &&
      baseline.every((id) =>
        s.jobs.some(
          (j) => eligible(o, p, j) && j.id === id && j.ended && ['done', 'blocked'].includes(j.status),
        ),
      ),
    '试验基线不属于当前项目或执行范围。',
  )
  let category
  if (mode === 'topic') {
    requireValue(
      p.topics &&
        lead !== p.topics.decider &&
        p.topics.raters.includes(lead) &&
        roles.some((r) => r.id === lead && r.voter) &&
        !guide &&
        !signers.length &&
        baseline.length,
      '试行选题需要已有的独立排序人和可比基线，不能同时变更交付分工。',
    )
    for (const id of baseline) {
      const b = s.jobs.find((x) => x.id === id)
      const d = b.topicDecision
      const primary = d?.ratings.find((x) => x.actor === p.topics.decider)
      const other = d?.ratings.find((x) => x.actor === lead)
      category ??= d?.selected?.category
      requireValue(
        category &&
          b.status === 'done' &&
          stableScope(b) &&
          d?.material &&
          d.decider === p.topics.decider &&
          d.selected?.category === category &&
          d.candidates.every((x) => x.category === category) &&
          primary &&
          other &&
          primary.order[0] !== other.order[0] &&
          b.cooperation?.verified &&
          !b.topicTrial &&
          !b.deliveryTrial,
        '基线缺少同类任务中影响用户的真实选题分歧。',
      )
    }
  } else if (p.topics)
    requireValue(
      baseline.length && (!p.topics.lead || p.topics.lead === lead),
      '自主选题需提供分工基线并遵守项目指定的交付负责人。',
    )
  changes.push(
    '试行项目分工 · ' +
      p.name +
      ' · ' +
      roles.find((r) => r.id === lead).title +
      (mode === 'topic'
        ? '试行选题 · ' + category + ' · '
        : mode === 'direct'
          ? '单实例交付 · '
          : '调度 · ') +
      a.limit +
      ' 次',
  )
  return {
    id: uid(),
    project: p.id,
    scope,
    mode,
    ...(category && { category }),
    state: 'testing',
    used: 0,
    limit: a.limit,
    lead,
    guide,
    signers,
    baseline,
    hypothesis: a.hypothesis,
    criteria: a.criteria,
    rollback: a.rollback,
  }
}
// The same eligibility check applies to intake hints and actual dispatch.
export function applicableTrial(s, o, p, job) {
  const t = currentTrial(o, p)
  if (!t || t.mode === 'topic' || !stableScope(job)) return
  const { baseline: control, results } = observations(s, o, t)
  if (stopReason(results)) return
  if (t.state === 'adopted') {
    const baseline = control
    if (evaluateTrial(t, baseline, results).block) return
  }
  let j = job
  if (!j.contextKey) {
    j = {
      ...intakeJob(s, o, p, job.goal),
      harness: projectHarness(p.directory, job.goal),
      snapshot: o.roles,
    }
    j.trialContext = trialContext(j)
  }
  if (!stableScope(j)) return
  if (!t.baseline.length) return !j.topicPolicy && j.goal === p.goal ? t : undefined
  const baseline = s.jobs.filter((x) => t.baseline.includes(x.id) && eligible(o, p, x) && x.ended)
  if (trialMatches(baseline, j).length) return t
}

// Reserve atomically with the actual start. Failed and interrupted attempts count toward the cap.
export function startTrial(s, j) {
  const o = s.orgs.find((x) => x.id === j.org),
    p = s.projects.find((x) => x.id === j.project),
    t = applicableTrial(s, o, p, j)
  if (!t || j.resumeOf || j.restart || j.deliveryTrial || !eligible(o, p, j) || j.review === t.lead) return
  const team = t.mode !== 'direct'
  if (
    j.assignment
      ? j.assignment.team !== team ||
        j.assignment.from !== o.roles.find((x) => !x.parent)?.id ||
        j.assignment.to !== t.lead
      : j.owner !== 'auto'
  )
    return
  const lead = o.roles.find((x) => x.id === t.lead)
  if (!j.assignment) {
    const root = o.roles.find((r) => !r.parent)
    j.assignment = {
      team,
      from: root.id,
      fromTitle: root.title,
      to: lead.id,
      toTitle: lead.title,
      reason: t.hypothesis,
    }
    j.owner = lead.id
  }
  t.used++
  j.deliveryTrial = structuredClone(t)
}

// Reserve a different decision maker only for the disputed class approved
// by the organization. The ordinary delivery assignment remains unchanged.
export function reserveTopicTrial(s, j, category, ratings) {
  const o = s.orgs.find((x) => x.id === j.org)
  const p = s.projects.find((x) => x.id === j.project && x.org === j.org)
  const t = currentTrial(o, p)
  if (
    t?.mode !== 'topic' ||
    !category ||
    t.category !== category ||
    !stableScope(j) ||
    j.topicTrial ||
    j.deliveryTrial ||
    !eligible(o, p, j)
  )
    return
  const other = ratings.find((x) => x.actor === t.lead)
  const first = ratings.find((x) => x.actor === p.topics.decider)
  if (!other || !first || other.order[0] === first.order[0]) return
  const { baseline, results } = observations(s, o, t)
  if (stopReason(results) || (t.state === 'adopted' && evaluateTrial(t, baseline, results).block)) return
  const control = s.jobs.filter((x) => t.baseline.includes(x.id) && eligible(o, p, x) && x.ended)
  if (!trialMatches(control, { ...j, topicDecision: { selected: { category } } }).length) return
  t.used++
  j.topicTrial = structuredClone(t)
  return t.lead
}
