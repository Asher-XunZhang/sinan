import { attribution, policyFor, recordAttempt } from './prompt-evolution.mjs'
import { evidence, replayCases, suggestedScope } from './prompt-evidence.mjs'
import {
  activeGuides,
  adviceText,
  applicable,
  emptyScope,
  jobMatches,
  revise,
  scopeKey,
  shared,
  validScope,
} from './prompt-scope.mjs'
import { stageUsage } from './efficiency.mjs'
import { binding, supports } from './agents.mjs'
import { observations, diagnosis, history, trackTrial } from './prompt-feedback.mjs'
import { comparePrompts } from './prompt-checks.mjs'
import { uid } from './templates.mjs'
import { validateModel } from './blueprint.mjs'
import {
  activePlan,
  defaults,
  editorDuty,
  editorNames,
  interval,
  promptSize,
  renderSections,
  sections,
} from './prompt-sections.mjs'

// This appointment is outside the business reporting tree. It never creates
// a project executor, a voter or another recipient of user messages.
export function promptEditor(o) {
  const p = o.promptOffice
  if (!p?.editor) return
  return p.editor === p.specialist?.id ? p.specialist : o.roles.find((r) => r.id === p.editor)
}

export function assignEditor(o, a, models) {
  const p = (o.promptOffice ??= { generation: 0, active: 0, versions: [] })
  if (a.editor === 'specialist') {
    const model = a.model ?? (!supports(a, 'model') ? '' : (models[0]?.name ?? ''))
    const effort =
      a.effort ?? (models.find((m) => m.name === model)?.levels.includes('medium') ? 'medium' : '')
    validateModel(model, effort, models)
    const title = (typeof a.title === 'string' ? a.title : editorNames[o.template]).trim()
    if (!title || title.length > 32 || o.roles.some((r) => r.title === title))
      throw Error('请为独立岗位填写不重复的名称，最多 32 个字符。')
    p.specialist = {
      id: p.specialist?.id || uid(),
      title,
      duty: editorDuty,
      ...binding({ agent: a.agent, model, effort }),
      model,
      effort,
      face: 7,
    }
    p.editor = p.specialist.id
  } else {
    if (a.editor !== '' && !o.roles.some((r) => r.id === a.editor)) throw Error('所选提示词维护人不存在。')
    p.editor = a.editor
  }
  p.auto = !!p.editor && a.auto === true
  p.delegable = p.auto && a.delegable === true && o.roles.some((r) => r.id === p.editor && !r.parent)
  delete p.delegation
  reset(p, o)
}

function reset(p, o) {
  p.generation++
  p.lastCount = o.count
  delete p.run
}
export function officeAction(o, a, models, projects = []) {
  let p = o.promptOffice
  if (a.generation !== (p?.generation ?? 0)) throw Error('提示词或权限有更新，请核对当前版本。')
  if (a.type === 'assignEditor') {
    assignEditor(o, a, models)
    const editor = promptEditor(o)
    return editor
      ? '授权「' +
          editor.title +
          '」优化共享提示词' +
          (o.promptOffice.auto ? '，已开启自动优化。' : '，仅按需优化。')
      : '已撤销提示词优化权限。'
  }
  if (!p) throw Error('尚未配置提示词。')
  if (a.type === 'rollbackPrompts') {
    if (a.version === p.active || (a.version !== 0 && !p.versions.some((v) => v.id === a.version)))
      throw Error('请选择其他有效版本。')
    p.active = a.version
    p.pinnedVersion = a.version
    renderSections(activePlan(p))
    reset(p, o)
    const message = '已恢复共享提示词 v' + p.active + '，从下次任务开始生效。'
    p.last = { at: Date.now(), message }
    return message
  }
  if (!promptEditor(o) || p.run) throw Error('请先授权，或等待本次优化完成。')
  const scope = validScope(o, projects, a.scope)
  if (a.excerpts && !scope.project) throw Error('回放交付片段必须指定项目。')
  p.run = { state: 'queued', manual: true, scope, excerpts: a.excerpts === true, tune: a.tune === true }
  p.generation++
  return '已安排「' + promptEditor(o).title + '」优化共享提示词。'
}

function sample(s, o, scope) {
  const jobs = s.jobs
    .filter(
      (j) =>
        j.org === o.id &&
        jobMatches(j, scope) &&
        j.kind === 'work' &&
        (j.promptVersion ?? 0) === o.promptOffice.active &&
        ['done', 'blocked'].includes(j.status),
    )
    .sort((a, b) => (b.ended || 0) - (a.ended || 0))
    .slice(0, interval)
  const { handoffs, excluded } = observations(jobs)
  // Count the entire sampled window, even when a missing receipt excludes
  // a job from diagnosis. A failed delivery still consumed its recorded turns.
  const delivery = { done: 0, reworked: 0, metered: 0, tokens: 0 }
  for (const j of jobs) {
    if (j.status === 'done') delivery.done++
    if (j.steps.some((x) => x.returnForCorrection || (x.phase === 'work' && x.attempt > 1)))
      delivery.reworked++
    const usage = stageUsage(j)
    if (usage.complete && j.learning?.tokens === usage.total) {
      delivery.metered++
      delivery.tokens += usage.total
    }
  }
  const phases = {}
  let duplicateChars = 0
  const affected = new Map()
  for (const j of jobs) {
    if (excluded.has(j)) continue
    for (const step of j.steps) {
      if (!['dispatch', 'work', 'review', 'accept', 'report', 'inspect'].includes(step.phase)) continue
      if (
        step.task &&
        step.task === j.goal &&
        step.task.length > 12 &&
        !step.intake &&
        !['environment', 'dependency'].includes(step.blockedBy) &&
        j.promptPlan?.context[0] !== 'task1'
      )
        duplicateChars += step.task.length
      if (
        !(step.phase === 'review' && step.returnForCorrection) &&
        (step.returnForCorrection || step.status === 'blocked') &&
        !['environment', 'dependency'].includes(step.blockedBy)
      ) {
        if (!affected.has(step.phase)) affected.set(step.phase, new Set())
        affected.get(step.phase).add(j.id)
      }
      const stat = (phases[step.phase] ??= { calls: 0, blocked: 0, rework: 0, tokens: 0, metered: 0 })
      stat.calls++
      if (step.status === 'blocked') stat.blocked++
      if (step.returnForCorrection) stat.rework++
      if (Number.isSafeInteger(step.tokens) && step.tokens > 0) {
        stat.metered++
        stat.tokens += step.tokens
      }
    }
  }
  const repeated = [...affected].filter(([, ids]) => ids.size >= 2).map(([phase]) => phase)
  return {
    jobs,
    metrics: {
      ...evidence(jobs),
      version: o.promptOffice.active,
      jobs: jobs.length,
      phases,
      duplicateChars,
      repeated,
      handoffs,
      delivery,
    },
  }
}

function request(o, cwd, metrics, limited, scope, strategy, tune, split = false) {
  const p = o.promptOffice
  const properties = {},
    options = {}
  const general = shared(scope)
  const current = activePlan(p)
  for (const [key, { clauses }] of Object.entries(sections)) {
    options[key] = Object.fromEntries(
      Object.entries(clauses).flatMap(([id, texts]) => texts.map((t, i) => [id + i, t])),
    )
    if (general)
      properties[key] = { type: 'array', items: { type: 'string', enum: Object.keys(options[key]) } }
  }
  properties.instruction = { type: 'string' }
  if (split) properties.localInstruction = { type: 'string' }
  if (tune) properties.strategy = { type: 'string' }
  properties.reason = { type: 'string' }
  const prior = p.versions.find((v) => v.id === p.active)
  const target = { project: !!scope.project, role: !!scope.role, phase: scope.phase }
  const notes = applicable(activeGuides(p), scope.project, scope.role, scope.phase || 'work')
    .map((g) => g.instruction)
    .filter(Boolean)
  return {
    phase: 'optimize',
    role: promptEditor(o),
    write: false,
    networkAccess: false,
    cwd,
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      properties,
      required: Object.keys(properties),
    },
    prompt:
      '你负责优化司南各岗位的交付方法。禁止调用工具。只优化 target 的范围。先看 traces 中的失败维度、交接、后续修复与独立验证，再核对 handoffs 与用户反馈。区分派工、交付、交接与复核问题，退回可能是正确拦截，存疑和环境受阻不归责。以一次委托的完整交付率和漏检为先，兼顾误退、返工和实际总用量，包含复盘及本轮优化。对照 history 保留互补优点，避免重复失败。不同样本、漏记和短文本都不能证明节省。' +
      (general
        ? '每组短语每个词根只选一个编号，可重排但每组不得变长。同轮逐字重复优先用 task1。'
        : '已有短语只读。') +
      (limited ? '本轮只能改善交接摘要，说明需保留的证据。其余段落保持原样。' : '') +
      'instruction 自主撰写一条具体的中文方法建议，可重组信息、设计反例或改进交接。没有改进保留原文。' +
      (split
        ? 'instruction 只写能跨场景复用的做法，localInstruction 只写当前工作范围的补充检查。各自独立有效，合计不超过一百二十字，不重复，缺少依据留空。两条都只在当前范围试验。'
        : '') +
      '对每项改动分别核对实测依据、相反结果和适用边界。离线通过仅代表候选，field 为后续交付对照。多项同时改变或单次记录不能证明单项收益。落选方案中经验证的局部改进仍可保留。' +
      (tune
        ? 'strategy 另写一条给下一位优化者的分析方法，用于尝试不同归因或候选生成方式，不能复述本次方案。'
        : '') +
      '方法建议只用中文汉字和中文标点，限一百二十字，正向表达。从先、按、对照、核对等动作开始。只谈证据、质量、分工、交接或验证，不写具体人名、项目、编号、工具、权限、规则、口令、否定指令和操作命令。reason 用简体中文简述依据及取舍，限一百六十字。固定约束始终有效。\n' +
      JSON.stringify({
        target,
        options,
        current,
        notes,
        instruction: activeGuides(p).find((g) => scopeKey(g) === scopeKey(scope))?.instruction || '',
        strategy,
        metrics,
        previous:
          prior && scopeKey(prior.scope) === scopeKey(scope)
            ? {
                baseline: prior.metrics,
                field: prior.field,
                plan: prior.from === 0 ? defaults : p.versions.find((v) => v.id === prior.from)?.plan,
              }
            : undefined,
        history: history(p, promptEditor(o), scope),
      }),
  }
}
function evaluate(p, answer, limited, metrics, scope, strategy) {
  const {
    reason,
    tokens,
    threadId,
    turnId,
    instruction = '',
    strategy: next,
    localInstruction,
    ...selected
  } = answer
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 200)
    throw Error('缺少有效的优化依据。')
  const base = activePlan(p)
  if (!shared(scope) && Object.keys(selected).length) throw Error('不能在局部优化中改写组织提示词。')
  const plan = shared(scope) ? selected : base
  const before = renderSections(base),
    after = renderSections(plan)
  for (const key of Object.keys(sections)) {
    if (after[key].length > before[key].length) throw Error('优化后有段落变长。')
    if (
      limited &&
      key !== 'summary' &&
      !(key === 'context' && metrics.duplicateChars >= 1200) &&
      after[key] !== before[key]
    )
      throw Error('交付退回只能优化摘要及大量重复的目标。')
  }
  const current = activeGuides(p)
  const old = current.find((g) => scopeKey(g) === scopeKey(scope))?.instruction || ''
  adviceText(instruction)
  if (instruction !== old && limited && !/摘要|依据|核验|证据|遗留/.test(instruction))
    throw Error('交接问题只能优化摘要依据。')
  const guides = revise(current, scope, instruction, strategy)
  const exact =
    base.context[0] === 'task0' &&
    plan.context[0] === 'task1' &&
    old === instruction &&
    Object.keys(sections).every((key) => key === 'context' || before[key] === after[key])
  return {
    plan,
    scope,
    guides,
    instruction,
    strategy,
    exact,
    novel: old !== instruction,
    reason: reason.trim(),
    before: promptSize(before) + old.length,
    after: promptSize(after) + instruction.length,
    changed: JSON.stringify(before) !== JSON.stringify(after) || old !== instruction,
  }
}
function variant(plan, guides, scope) {
  const notes = applicable(guides, scope.project, scope.role, scope.phase || 'work')
    .map((g) => g.instruction)
    .filter(Boolean)
  return { plan, notes }
}
function verdict(check) {
  if (check.replayRequired) return '没有可核验的历史回放，保留原版。'
  if (check.rejected.length) return '未通过评测（' + check.rejected.join('、') + '）。'
  return '未取得质量提升或连续两次可计量的用量改善，保留原版。'
}

export function optimizer(db, cwd, invoke, log) {
  let active,
    closing = false
  function tick() {
    if (closing) return
    const s = db.read()
    if (active) {
      if (!active.matches(s)) active.controller.abort()
      return active.promise
    }
    if (
      s.jobs.some((j) => ['running', 'stopping'].includes(j.status)) ||
      [...s.orgs, ...s.jobs].some((t) => t.dialogue?.some((m) => m.status === 'thinking'))
    )
      return
    const o = s.orgs.find((o) => {
      const p = o.promptOffice
      return (
        promptEditor(o) &&
        (p.run?.state === 'queued' || (p.auto && !p.run && o.count - p.lastCount >= interval))
      )
    })
    if (!o) return
    const p = o.promptOffice,
      editor = promptEditor(o)
    const initial = sample(s, o, emptyScope)
    const scope =
      p.run?.scope ||
      (initial.metrics.handoffs.recurring ||
      initial.metrics.repeated.length ||
      initial.metrics.quality.missed
        ? suggestedScope(initial.jobs, o, s.projects)
        : emptyScope)
    try {
      validScope(o, s.projects, scope)
    } catch (e) {
      db.update((d) => {
        const q = d.orgs.find((x) => x.id === o.id).promptOffice
        reset(q, o)
        q.last = { at: Date.now(), failed: true, message: e.message }
      })
      return
    }
    const { metrics } = shared(scope) ? initial : sample(s, o, scope)
    const sourceJobs = s.jobs
      .filter(
        (j) =>
          j.org === o.id &&
          j.kind === 'work' &&
          ['done', 'blocked'].includes(j.status) &&
          jobMatches(j, scope),
      )
      .sort((a, b) => (b.ended || 0) - (a.ended || 0))
      .slice(0, 24)
    const replays = replayCases(sourceJobs, scope, p.run?.excerpts)
    const identity = sourceJobs.map((j) => [j.id, j.routingFeedback?.id])
    const guides = activeGuides(p)
    const current = guides.find((g) => scopeKey(g) === scopeKey(scope))
    const strategy = current?.strategy || ''
    const proposedTune = p.run?.manual
      ? p.run.tune
      : !!replays.length && history(p, editor, scope).filter((h) => !h.accepted).length >= 2
    // Keep healthy windows local. A single blocked job, a known environment
    // failure or a high token total alone is not a prompt regression.
    const note = diagnosis(metrics)
    if (
      !p.run?.manual &&
      !metrics.repeated.length &&
      !metrics.handoffs.recurring &&
      !metrics.quality.missed &&
      metrics.duplicateChars < 1200
    ) {
      db.update((s) => {
        const q = s.orgs.find((t) => t.id === o.id).promptOffice
        q.lastCount = o.count
        q.last = {
          at: Date.now(),
          metrics,
          calls: 0,
          message: (note || '本轮未发现重复受阻或大量目标重复。') + '未调用模型。',
        }
      })
      return
    }
    const limited = !p.run?.manual && metrics.handoffs.recurring > 0 && !metrics.repeated.length
    const policy = policyFor(p, scope, metrics, p.run?.manual, proposedTune)
    if (policy.skip) {
      db.update((d) => {
        const q = d.orgs.find((t) => t.id === o.id).promptOffice
        q.lastCount = o.count
        recordAttempt(q, scope, policy, { calls: 0, metered: 0 })
        q.last = {
          at: Date.now(),
          calls: 0,
          metrics,
          message: '相同问题的近期试验未取得可验证收益。本轮保留原版，下一次重新检查。',
        }
      })
      return
    }
    const tune = policy.tune
    const split =
      !p.run?.manual && !tune && !limited && !policy.compact && !!scope.project && !!replays.length
    const spec = request(o, cwd, metrics, limited, scope, strategy, tune, split)
    const id = uid(),
      controller = new AbortController()
    const matches = (s) => {
      const org = s.orgs.find((t) => t.id === o.id)
      const now = org && promptEditor(org)
      return (
        org?.promptOffice?.run?.id === id &&
        org.promptOffice.active === p.active &&
        org.rev === o.rev &&
        identity.every(([job, feedback]) =>
          s.jobs.some((j) => j.org === o.id && j.id === job && j.routingFeedback?.id === feedback),
        ) &&
        now?.id === editor.id &&
        now.agent === editor.agent &&
        now.model === editor.model &&
        now.effort === editor.effort
      )
    }
    db.update((s) => {
      const q = s.orgs.find((t) => t.id === o.id).promptOffice
      q.lastCount = o.count
      q.run = { id, state: 'running', manual: !!p.run?.manual, scope }
    })
    async function run() {
      let candidate, error, checks
      const attempts = []
      let calls = 0,
        tokens = 0,
        metered = 0
      async function call(input) {
        controller.signal.throwIfAborted()
        if (!matches(db.read())) throw Error('权限变化。')
        if (calls >= policy.limit) throw Error('已用完本轮试验额度。')
        calls++
        const response = await invoke(input, controller.signal, () => {})
        if (Number.isSafeInteger(response.tokens) && response.tokens > 0) {
          tokens += response.tokens
          metered++
        }
        return response
      }
      try {
        // If repetition is the only signal the exact transform is known.
        // Still require the independent, randomized regression check.
        const mergeOnly =
          !p.run?.manual &&
          !metrics.repeated.length &&
          !metrics.handoffs.recurring &&
          !metrics.quality.missed &&
          shared(scope) &&
          metrics.duplicateChars >= 1200
        const answer = mergeOnly
          ? {
              ...activePlan(p),
              context: ['task1'],
              instruction: current?.instruction || '',
              reason: '仅合并同一轮逐字相同的目标与分工，保留一份原文。',
            }
          : await call(spec)
        try {
          candidate = evaluate(p, answer, limited, metrics, scope, strategy)
          const proposals = [candidate]
          if (split && answer.localInstruction && answer.localInstruction !== candidate.instruction) {
            candidate.variant = 'general'
            const local = evaluate(
              p,
              { ...answer, instruction: answer.localInstruction },
              limited,
              metrics,
              scope,
              strategy,
            )
            local.variant = 'project'
            proposals.push(local)
            const combined = [candidate.instruction, local.instruction]
              .filter(Boolean)
              .join('。')
              .replaceAll('。。', '。')
            if (
              candidate.changed &&
              local.changed &&
              candidate.instruction &&
              combined.length <= 120 &&
              combined !== local.instruction
            ) {
              const variant = evaluate(
                p,
                { ...answer, instruction: combined },
                limited,
                metrics,
                scope,
                strategy,
              )
              proposals.push({ ...variant, variant: 'combined' })
            }
          }
          if (tune && answer.strategy && answer.strategy !== strategy && replays.length) {
            const learned = adviceText(answer.strategy)
            const alternate = await call(request(o, cwd, metrics, limited, scope, learned, false))
            const challenger = evaluate(p, alternate, limited, metrics, scope, learned)
            if (
              challenger.changed &&
              (challenger.instruction !== candidate.instruction ||
                JSON.stringify(renderSections(challenger.plan)) !==
                  JSON.stringify(renderSections(candidate.plan)))
            )
              proposals.push(challenger)
          }
          const changed = proposals.filter((x) => x.changed)
          if (changed.length) {
            const scores = await comparePrompts(
              spec,
              variant(activePlan(p), guides, scope),
              changed.map((x) => ({
                ...variant(x.plan, x.guides, scope),
                exact: x.exact,
                novel: x.novel || x.strategy !== strategy,
              })),
              call,
              replays,
              policy.limit - calls,
            )
            for (const [i, c] of changed.entries()) {
              c.attribution = attribution(activePlan(p), c, scores[i], current)
              attempts.push({ candidate: c, checks: scores[i] })
            }
            // Only an independently superior downstream proposal may replace
            // the strategy that generated it. A tie keeps the incumbent.
            const passing = attempts.filter(
              (x) =>
                x.checks.pass &&
                !p.versions.some(
                  (v) =>
                    v.reverted &&
                    scopeKey(v.scope) === scopeKey(scope) &&
                    v.instruction === x.candidate.instruction &&
                    JSON.stringify(renderSections(v.plan)) ===
                      JSON.stringify(renderSections(x.candidate.plan)),
                ),
            )
            // Keep the incumbent generation strategy on a tie. For competing
            // scoped methods prefer replicated savings, then a single edit.
            if (split)
              passing.sort(
                (a, b) =>
                  Number(b.checks.gain) - Number(a.checks.gain) ||
                  (a.checks.gain ? a.checks.candidateUsage.tokens - b.checks.candidateUsage.tokens : 0) ||
                  Number(a.candidate.variant === 'combined') - Number(b.candidate.variant === 'combined') ||
                  a.candidate.after - b.candidate.after,
              )
            const chosen = passing[0] || attempts[0]
            if (!passing.length && chosen.checks.pass) error = '同一方案已有实际交付回归，保留当前版本。'
            candidate = chosen.candidate
            checks = chosen.checks
            if (!checks.pass) error = verdict(checks)
          }
        } catch (e) {
          error = e.message
        }
      } catch {
        error = '模型调用未完成，请检查登录和模型设置后重试。'
      }
      const activeOrg = db.read().orgs.find((t) => t.id === o.id)
      if (activeOrg?.promptOffice?.run?.id !== id) {
        // Revocation invalidates the decision, not the bill.
        if (calls && activeOrg?.promptOffice)
          db.update((s) => {
            const office = s.orgs.find((x) => x.id === o.id)?.promptOffice
            if (office)
              recordAttempt(office, scope, policy, {
                from: p.active,
                calls,
                metered,
                tokens,
                manual: p.run?.manual,
                canceled: true,
              })
          })
        return
      }
      if (!matches(db.read()) || controller.signal.aborted) error = '维护人或服务已变化，已丢弃本次结果。'
      db.update((s) => {
        const org = s.orgs.find((t) => t.id === o.id),
          q = org.promptOffice
        const info = {
          at: Date.now(),
          editor: editor.title,
          ...binding(editor),
          model: editor.model,
          metrics,
          scope,
          tune,
          excerpts: !!p.run?.excerpts,
          replays: replays.length,
          from: q.active,
          manual: q.run.manual,
          checks,
          calls,
          metered,
          tokens: metered ? tokens : undefined,
        }
        if (!controller.signal.aborted && matches(s))
          for (const t of attempts)
            trackTrial(q, editor, t.candidate, t.checks, !error && candidate === t.candidate)
        const searchCost = recordAttempt(q, scope, policy, {
          ...info,
          adopted: !error && candidate?.changed,
        })
        let message
        if (error) message = '提示词未更新。' + error
        else if (!candidate.changed) message = '校验完成，保留当前提示词。'
        else {
          q.active = (q.versions.at(-1)?.id || 0) + 1
          delete q.pinnedVersion
          q.versions.push({ ...info, searchCost, id: q.active, ...candidate })
          message = '已校验并启用提示词 v' + q.active + '。'
        }
        q.last = { ...info, message: message + note, reason: candidate?.reason, failed: !!error }
        delete q.run
        q.generation++
        log(s, org, '「' + editor.title + '」' + q.last.message)
      })
    }
    active = {
      matches,
      controller,
      promise: run().finally(() => {
        active = undefined
      }),
    }
    return active.promise
  }
  return {
    tick,
    stop() {
      closing = true
      active?.controller.abort()
      return active?.promise
    },
  }
}
