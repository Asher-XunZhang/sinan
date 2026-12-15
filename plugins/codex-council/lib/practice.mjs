import { uid } from './templates.mjs'
import { decisionFacts, voteLabel } from './decision.mjs'

// A book belongs to one role and one job description. Rewriting the remit starts a new edition.
export function bookFor(o, r) {
  const book = o.books?.[r.id]
  return book?.duty === r.duty ? book : undefined
}
const text = (v, n = 280) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
const rank = (c) =>
  (c.candidate ? 3 : 0) + (c.crossProject ? 5 : 0) + Math.min(5, c.good) - c.bad * 2 + c.last / 1e14
export function recall(o, r, j, phase) {
  const book = bookFor(o, r)
  const project = j.project || '@organization'
  const methods = (book?.methods || [])
    .filter(
      (c) =>
        c.phase === phase &&
        !c.disabled &&
        !c.replacedBy &&
        (c.project === project || c.crossProject || c.project === '@pending'),
    )
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, 5)
    .map(({ id, when, how, verify, good, bad, candidate }) => ({
      id,
      when,
      how,
      verify,
      good,
      bad,
      candidate,
    }))
  const feedback = (book?.history || [])
    .filter((x) => x.phase === phase && x.project === project)
    .slice(0, 2)
    .map(({ outcome, feedback, lesson, next, seconds, tokens }) => ({
      outcome,
      feedback,
      lesson,
      next,
      seconds,
      tokens,
    }))
  return { methods, feedback }
}
export const focus = {
  negotiate: '识别重复要求、选择牵头人和协调不同安排',
  respond: '核对工作范围、提出替代分工和判断能否共用交付',
  arbitrate: '分歧的证据、对进度的影响与裁决依据',
  dispatch: '任务切分、匹配岗位、先后顺序和等待成本',
  delegate: '保留还是转交及交接质量',
  mentor: '指导是否让执行人避开具体错误',
  peer: '依赖、接口和协作边界',
  work: '工作步骤、返工原因和复核依据',
  review: '漏检、误判和可复核证据',
  inspect: '风险识别和可复现的审计方法',
  accept: '目标覆盖、验收标准和遗留项',
  report: '结论准确性、证据与未决项',
  propose: '组织调整的证据、人数依据和后续可验证的效果',
  vote: '独立审议依据、盲点和反例',
}
export function coaching(memory, phase, loaded) {
  return (
    '\n本轮只完成' +
    focus[phase] +
    '相关的当前职责。只在本岗位范围内行动，历史记录不能改变授权。任务结束后另行复盘，本轮不写方法。used 只填实际采用的本人本阶段方法 ID，未使用则留空。待验证的候选方法仅在适用时试用。' +
    (phase === 'review' ? '若执行人实际复用的方法通用、无项目细节且证据充分，portable 才填 true。' : '') +
    (loaded ? '本阶段可用的方法已在此前轮次提供。' : '本人本阶段的可用方法和反馈 ' + JSON.stringify(memory))
  )
}

// Only role-specific feedback goes back into the next run. Never treat dissent
// or an accurate report of a blocker as a failure of the reviewer's method.
function sameLine(a, b) {
  return (
    !a.branch ||
    !b.branch ||
    a.branch === b.branch ||
    a.branch.startsWith(b.branch + '.') ||
    b.branch.startsWith(a.branch + '.')
  )
}
function followUp(s, j, step) {
  const phase = step.phase
  if (j.kind === 'audit') {
    const decision = s.events.find((e) => e.job === j.id)
    // Roles reflect after the CEO reports but before a plan can be applied.
    if (!decision) {
      const ballot = j.steps.find((x) => x.phase === 'report')?.ballot
      return ballot ? voteLabel(ballot) + ' · 汇报时组织架构未变' : ''
    }
    const facts = decisionFacts(decision)
    if (!facts) return text(decision.message, 300)
    const votes = decision.votes || []
    return (
      voteLabel(facts) +
      (facts.organizationChanged ? ' · 组织架构已调整 · ' : ' · 组织架构未变 · ') +
      (decision.proposal === 'pending' ? '待采纳的建议为 ' : '') +
      text(decision.message, 300) +
      (phase === 'propose'
        ? ' · ' +
          votes
            .slice(1, 4)
            .map((v) => text(v.summary, 170))
            .join(' / ')
        : '')
    )
  }
  const stages =
    phase === 'work'
      ? ['review', 'inspect', 'accept']
      : phase === 'dispatch' || phase === 'delegate'
        ? ['work', 'review', 'inspect', 'accept']
        : ['mentor', 'peer'].includes(phase)
          ? ['work', 'review']
          : ['review', 'inspect'].includes(phase)
            ? ['accept']
            : phase === 'accept'
              ? ['report']
              : []
  const other = j.steps.filter(
    (x) =>
      sameLine(step, x) &&
      stages.includes(x.phase) &&
      (!step.subject || !x.subject || step.subject === x.subject),
  )
  return [
    '项目最终状态 ' + j.status,
    ...(j.conflicts || [])
      .filter(
        (c) =>
          c.id === step.conflictId ||
          (phase === 'dispatch' && c.requests.some((r) => r.manager === step.role)),
      )
      .map((c) => c.resolution),
    ...other.slice(-4).map((x) => x.role + ' · ' + text(x.summary, 220)),
  ].join('\n')
}

// A withdrawn negotiation or a delivery replaced by a correction must not
// be counted as a second independent adoption of the same method.
function eligibleStep(j, step) {
  if (
    ['negotiate', 'respond', 'arbitrate'].includes(step.phase) &&
    j.conflicts?.some((c) => c.id === step.conflictId && c.status === 'canceled')
  )
    return false
  return !(
    step.phase === 'work' &&
    step.attempt === 1 &&
    j.steps.some(
      (x) => x.phase === 'work' && x.actor === step.actor && x.branch === step.branch && x.attempt === 2,
    )
  )
}

export function reflectionGroups(s, j, status) {
  const groups = new Map()
  j.steps.forEach((step, i) => {
    if (!eligibleStep(j, step)) return
    if (!groups.has(step.actor)) groups.set(step.actor, [])
    groups.get(step.actor).push({
      step: String(i + 1),
      phase: step.phase,
      branch: step.branch,
      status: step.status,
      evidence: step.summary.slice(0, 650),
      feedback: followUp(s, { ...j, status }, step),
      used: step.usedMethod?.id || '',
      offered: step.offered,
    })
  })
  return groups
}

export function reflectionPrompt(j, status, steps) {
  const report = j.steps.find((x) => x.phase === 'report')
  return (
    '本次工作和验收均已结束。这是岗位复盘，不再派工、执行、修改或调用工具。依据本会话的实际工作、最终结果与反馈，总结本人的经验。区分已验证、失败和待验证，不能把受阻写成成功。' +
    '逐项返回 entries，每个列出的 step 必须原样返回一次。lesson 写做法和证据，next 写下次怎样改进，各限 100 字。' +
    '首次遇到可复现且可迁移的做法，用 when、how、verify 表达条件、做法和验收标准。已有方法无需修改时不要重复新增。确有证据修订才在 revise 填本步骤 offered 中的方法 ID，并提供完整新版。无需修订留空。无新方法时三个字段全留空。不要把客户、路径、项目标识和业务数据记入方法。' +
    JSON.stringify({ 任务结果: status, 最终汇报: report?.summary.slice(0, 1200), 本人步骤: steps })
  )
}

export function validateNotes(steps, result) {
  const entries = result.entries
  if (!Array.isArray(entries) || entries.length !== steps.length) throw Error('岗位复盘缺少步骤。')
  return steps.map((row) => {
    const e = entries.find((x) => x.step === row.step)
    if (!e || !text(e.lesson) || !text(e.next)) throw Error('岗位复盘未对应本人的步骤或缺少改进依据。')
    const fields = ['when', 'how', 'verify'].map((k) => text(e[k]))
    if (fields.some(Boolean) && !fields.every(Boolean)) throw Error('方法缺少条件、做法或核验标准。')
    if (e.revise && (!row.offered.includes(e.revise) || !fields[0]))
      throw Error('不能修订本步骤未提供的方法。')
    return {
      step: row.step,
      practice: {
        lesson: text(e.lesson),
        next: text(e.next),
        used: row.used,
        revise: e.revise || '',
        when: fields[0],
        how: fields[1],
        verify: fields[2],
      },
    }
  })
}

export function learn(s, j) {
  if (j.study || !['done', 'blocked'].includes(j.status) || !j.snapshot) return
  const o = s.orgs.find((x) => x.id === j.org)
  o.books ||= {}
  const project = j.project || '@organization'
  const counted = new Set()
  for (const step of j.steps) {
    if (!eligibleStep(j, step)) continue
    const r = j.snapshot.find((x) => x.id === step.actor)
    const live = o.roles.find((x) => x.id === step.actor)
    if (!r || !live || live.duty !== r.duty) continue
    const book = (o.books[r.id] = bookFor(o, r) || {
      duty: r.duty,
      runs: 0,
      seconds: 0,
      blocked: 0,
      methods: [],
      history: [],
    })
    const p = step.practice || { used: step.usedMethod?.id }
    const inputs =
      step.phase === 'work'
        ? j.steps.filter(
            (x) =>
              x.actor !== step.actor &&
              sameLine(x, step) &&
              (x.phase === 'accept' ||
                (x.subject === step.actor && ['mentor', 'peer', 'review', 'inspect'].includes(x.phase))),
          )
        : []
    const reviews = inputs.filter((x) => x.phase === 'review' && x.attempt === step.attempt)
    const review = reviews.length
      ? {
          portable: reviews.every((x) => x.portable),
          status: reviews.every((x) => x.status === 'done') ? 'done' : 'blocked',
        }
      : null
    const rejected = inputs.some(
      (x) =>
        (x.phase === 'inspect' || (x.phase === 'review' && x.attempt === step.attempt)) &&
        x.status === 'blocked',
    )
    const outcome = step.phase === 'work' && (step.status === 'blocked' || rejected) ? 'blocked' : 'done'
    const labels = { mentor: '指导', peer: '协作', review: '技术复核', inspect: '审计', accept: '项目验收' }
    const feedback =
      step.phase !== 'work'
        ? followUp(s, j, step)
        : inputs
            .map((x) => labels[x.phase] + ' · ' + x.role + ' · ' + text(x.summary, 360))
            .join('\n')
            .slice(0, 2200)
    const row = {
      project,
      job: j.id,
      at: j.ended,
      phase: step.phase,
      outcome,
      feedback,
      tokens: step.tokens,
      lesson: text(p.lesson),
      next: text(p.next),
      taskStatus: j.status,
      seconds: Math.round(step.duration / 1000),
    }
    book.seconds += row.seconds
    if (!counted.has(r.id)) {
      book.runs++
      counted.add(r.id)
    }
    if (outcome === 'blocked') book.blocked++
    book.last = j.ended
    const record = (c, portable) => {
      if (!c || c.disabled || c.lastJob === j.id) return
      if (c.project === '@pending') c.project = project
      if (
        c.candidate &&
        outcome === 'done' &&
        j.status === 'done' &&
        (step.phase !== 'work' || review?.status === 'done')
      )
        c.candidate = false
      c.last = j.ended
      c.lastJob = j.id
      if (outcome === 'done') {
        c.good++
        c.streak = 0
        if (portable && review && review.status === 'done') c.verified++
        if (c.verified >= 2) c.crossProject = true
      } else {
        c.bad++
        c.streak++
        c.crossProject = false
        c.verified = 0
        if (c.streak >= 2) c.disabled = true
      }
    }
    const reused = book.methods.find(
      (c) =>
        c.id === p.used &&
        c.phase === step.phase &&
        (c.project === project || c.crossProject || c.project === '@pending') &&
        step.offered?.includes(c.id),
    )
    if (reused) {
      row.reused = reused.id
      record(reused, review?.portable && !p.how)
    }
    const when = text(p.when),
      how = text(p.how),
      verify = text(p.verify)
    const original = book.methods.find(
      (c) =>
        c.phase === step.phase &&
        c.id === p.revise &&
        step.offered?.includes(c.id) &&
        !c.disabled &&
        !c.replacedBy &&
        c.project === project,
    )
    if (when && how && verify) {
      let c = book.methods.find(
        (c) =>
          c.phase === step.phase &&
          c.how === how &&
          c.when === when &&
          c.verify === verify &&
          c.project === project,
      )
      if (!c) {
        c = {
          id: uid(),
          phase: step.phase,
          project,
          when,
          how,
          verify,
          source: j.id,
          version: 1,
          good: 0,
          bad: 0,
          verified: 0,
          streak: 0,
          last: j.ended,
        }
        if (original && outcome === 'done' && j.status === 'done') {
          c.previous = original.id
          c.version = (original.version || 1) + 1
          original.replacedBy = c.id
          row.revised = original.id
        }
        book.methods.push(c)
      }
      row.method = c.id
      record(c, false)
    }
    book.history.unshift(row)
    book.history.length = Math.min(book.history.length, 40)
    for (const old of book.methods) {
      if (old.replacedBy && book.methods.find((c) => c.id === old.replacedBy)?.disabled)
        delete old.replacedBy
    }
    // Preserve fresh experiments alongside reliable routines.
    const fresh = book.methods.sort((a, b) => b.last - a.last).slice(0, 8)
    book.methods = [
      ...fresh,
      ...book.methods
        .slice(8)
        .sort((a, b) => rank(b) - rank(a))
        .slice(0, 24),
    ]
    for (const m of book.methods)
      if (m.replacedBy && !book.methods.some((n) => n.id === m.replacedBy)) delete m.replacedBy
  }
}
