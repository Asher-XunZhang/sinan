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
  reset(p, o)
}

function reset(p, o) {
  p.generation++
  p.lastCount = o.count
  delete p.run
}
export function officeAction(o, a, models) {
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
    renderSections(activePlan(p))
    reset(p, o)
    const message = '已恢复共享提示词 v' + p.active + '，从下次任务开始生效。'
    p.last = { at: Date.now(), message }
    return message
  }
  if (!promptEditor(o) || p.run) throw Error('请先授权，或等待本次优化完成。')
  p.run = { state: 'queued', manual: true }
  p.generation++
  return '已安排「' + promptEditor(o).title + '」优化共享提示词。'
}

function sample(s, o) {
  const jobs = s.jobs
    .filter(
      (j) =>
        j.org === o.id &&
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
    version: o.promptOffice.active,
    jobs: jobs.length,
    phases,
    duplicateChars,
    repeated,
    handoffs,
    delivery,
  }
}

function request(o, cwd, metrics, limited) {
  const properties = {}
  const options = {}
  for (const [key, { clauses }] of Object.entries(sections)) {
    options[key] = Object.fromEntries(
      Object.entries(clauses).flatMap(([id, texts]) => texts.map((t, i) => [id + i, t])),
    )
    properties[key] = { type: 'array', items: { type: 'string', enum: Object.keys(options[key]) } }
  }
  properties.reason = { type: 'string' }
  const version = o.promptOffice.versions.find((v) => v.id === o.promptOffice.active)
  const previous = version && {
    baseline: version.metrics,
    plan: version.from === 0 ? defaults : o.promptOffice.versions.find((v) => v.id === version.from)?.plan,
  }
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
      (limited
        ? '本轮只能调整 summary，' +
          (metrics.duplicateChars >= 1200 ? '也可合并重复目标 context，' : '') +
          '其余段落和顺序必须保持原样。'
        : '') +
      '你负责优化司南各岗位共享的系统提示词，无需访问任何工具。先看 handoffs，区分交付缺口、交接遗漏和复核失误。退回可能是正确拦截，不能据此削弱独立复核。uncertain 表示送达存疑，已排除。recurring 表示同一配置、执行人和复核人跨任务重复退回，优先改进摘要的交付依据。对照 history 的短语组合、模拟成绩和未通过项，保留互补优点，避免重复失败。目标是降低每项合格交付的实际总 token，计入返工、复盘和优化调用。delivery 为本组完整计量的任务合计，done 为完成数，reworked 为返工任务数。不同任务难度、漏记或样本不足时不推断节省。保留独立核验和必要交接。仅措辞变短不算改进。模拟题同分时只允许新增同轮重复目标合并能力。每组按输出顺序选取短语编号；每个词根只选 0 或 1 一种，每个词根都要保留。summary 用顿号连接，其余直接拼接。每组不得变长。duplicateChars 为相同目标可能重复的字符数，有重复时优先用 task1。没有改进时原样保留。reason 用简体中文简述依据及取舍，限 160 字。tokens 为整阶段实测总量，可能仅覆盖部分调用，不能据此声称已节省 token。\n' +
      JSON.stringify({
        options,
        current: activePlan(o.promptOffice),
        metrics,
        previous,
        history: history(o.promptOffice, promptEditor(o)),
      }),
  }
}

function evaluate(p, answer, limited, metrics) {
  const { reason, tokens, ...plan } = answer
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 200)
    throw Error('缺少有效的优化依据。')
  const before = renderSections(activePlan(p)),
    after = renderSections(plan)
  for (const key of Object.keys(sections)) {
    if (after[key].length > before[key].length) throw Error('优化后有段落变长。')
    if (
      limited &&
      key !== 'summary' &&
      !(key === 'context' && metrics.duplicateChars >= 1200) &&
      after[key] !== before[key]
    )
      throw Error('交付退回只能优化摘要及大量重复的目标，不能改动其他段落。')
  }
  return {
    plan,
    reason: reason.trim(),
    before: promptSize(before),
    after: promptSize(after),
    changed: JSON.stringify(before) !== JSON.stringify(after),
  }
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
      editor = promptEditor(o),
      metrics = sample(s, o)
    // Keep healthy windows local. A single blocked job, a known environment
    // failure or a high token total alone is not a prompt regression.
    const note = diagnosis(metrics)
    if (
      !p.run?.manual &&
      !metrics.repeated.length &&
      !metrics.handoffs.recurring &&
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
    const spec = request(o, cwd, metrics, limited)
    const id = uid(),
      controller = new AbortController()
    const matches = (s) => {
      const org = s.orgs.find((t) => t.id === o.id)
      const now = org && promptEditor(org)
      return (
        org?.promptOffice?.run?.id === id &&
        org.promptOffice.active === p.active &&
        now?.id === editor.id &&
        now.agent === editor.agent &&
        now.model === editor.model &&
        now.effort === editor.effort
      )
    }
    db.update((s) => {
      const q = s.orgs.find((t) => t.id === o.id).promptOffice
      q.lastCount = o.count
      q.run = { id, state: 'running', manual: !!p.run?.manual }
    })
    async function run() {
      let candidate, error, checks
      let calls = 0,
        tokens = 0,
        metered = 0
      async function call(input) {
        controller.signal.throwIfAborted()
        if (!matches(db.read())) throw Error('权限变化。')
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
          metrics.duplicateChars >= 1200
        const answer = mergeOnly
          ? {
              ...activePlan(p),
              context: ['task1'],
              reason: '仅合并同一轮逐字相同的目标与分工，保留一份原文。',
            }
          : await call(spec)
        try {
          candidate = evaluate(p, answer, limited, metrics)
        } catch (e) {
          error = e.message
        }
        if (candidate?.changed) {
          checks = await comparePrompts(spec, activePlan(p), candidate, call)
          if (!checks) error = '模拟测试答复不完整，未采用候选。'
          else if (!checks.pass)
            error = checks.rejected.length
              ? '未通过模拟测试（' + checks.rejected.join('、') + '）。'
              : '模拟题同分，未新增重复目标合并能力。'
        }
      } catch {
        error = '模型调用未完成，请检查登录和模型设置后重试。'
      }
      const current = db.read().orgs.find((t) => t.id === o.id)
      if (current?.promptOffice?.run?.id !== id) return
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
          from: q.active,
          manual: q.run.manual,
          checks,
          calls,
          metered,
          tokens: metered ? tokens : undefined,
        }
        if (checks && !controller.signal.aborted && matches(s)) trackTrial(q, editor, candidate, checks)
        let message
        if (error) message = '提示词未更新。' + error
        else if (!candidate.changed) message = '校验完成，保留当前提示词。'
        else {
          q.active = (q.versions.at(-1)?.id || 0) + 1
          q.versions.push({ ...info, id: q.active, ...candidate })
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
