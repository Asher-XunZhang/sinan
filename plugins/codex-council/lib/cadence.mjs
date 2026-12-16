// Timing is independent of the authority to adopt a proposal.
export const timingNames = {
  fixed: '固定间隔',
  chief: '最高负责人判断',
  rotation: '决策者轮值判断',
  named: '指定决策者判断',
}

export function timingFields({ timing = 'fixed', decider }, eligible) {
  if (typeof timing !== 'string' || !Object.hasOwn(timingNames, timing))
    throw Error('请选择有效的复盘时机。')
  if (timing === 'fixed') return {}
  if (timing !== 'named') return { timing }
  if (!eligible(decider)) throw Error('请选择当前有表决权的决策成员。')
  return { timing, decider }
}

export function portablePolicy(o, key = 'id') {
  const { mode, every, timing, decider } = o.policy
  if (timing !== 'named') return { mode, every, ...(timing ? { timing } : {}) }
  const r = o.roles.find((x) => x.id === decider && x.parent && x.voter)
  return r ? { mode, every, timing, decider: r[key] } : { mode, every, timing: 'chief' }
}

// Reserve the rotation seat at claim time, so concurrent projects take different turns.
export function assignTiming(o, j) {
  const { mode, timing, decider } = o.policy
  if (mode === 'off' || !timing || timing === 'fixed') return
  const voters = j.snapshot.filter((r) => r.parent && r.voter)
  let actor = j.snapshot.find((r) => !r.parent)
  if (timing === 'rotation' && voters.length) {
    o.timingCursor ??= 0
    actor = voters[o.timingCursor++ % voters.length]
  } else if (timing === 'named') actor = voters.find((r) => r.id === decider) || actor
  j.timing = { timing, actor: actor.id, role: actor.title }
}

export function timingPrompt(o, j, phase) {
  const n = o.count - o.lastCheck + 1
  const context =
    phase === 'report'
      ? ''
      : JSON.stringify({
          目标: j.goal.slice(0, 500),
          结果: j.outcome,
          汇报: j.steps.findLast((x) => x.phase === 'report')?.summary.slice(0, 900),
        })
  return (
    '\n根据本次任务内容和交付证据判断组织复盘时机。含本项已累计 ' +
    n +
    ' 项。reviewTiming.interval 填本轮累计多少项应复盘（1 至 100 的整数，填 1 可立即触发）。' +
    '反复返工、跨岗冲突或有可迁移的新方法时可提前，单纯外部故障或例行任务可延后。reason 简述依据，不改变岗位或执行权限。' +
    context
  )
}

export function timingResult(value) {
  if (
    !Number.isInteger(value?.interval) ||
    value.interval < 1 ||
    value.interval > 100 ||
    typeof value.reason !== 'string' ||
    !value.reason.trim() ||
    value.reason.includes('\0')
  )
    return
  return { interval: value.interval, reason: value.reason.trim().slice(0, 200) }
}
