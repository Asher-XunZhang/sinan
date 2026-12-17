// Only these style clauses can enter an execution prompt. The model returns
// clause IDs, never instructions, schema fragments or template substitutions.
export const sections = {
  context: {
    name: '任务上下文',
    clauses: { task: ['在总目标和分工中分别保留原文。', '同一轮相同目标只写一次。'] },
  },
  summary: {
    name: '执行与复核摘要',
    clauses: {
      result: ['结果', '结论'],
      evidence: ['核验依据', '证据'],
      gaps: ['遗留问题', '遗留'],
    },
  },
  dispatch: {
    name: '团队分工',
    clauses: {
      criteria: ['先把目标转成可核验的交付标准，优先一次完成。', '先定可核验标准，争取一次交付。'],
      focus: ['一个岗位能完成就不拆分。', '单人可交付就不拆分。'],
      split: [
        '确需分工时按能力、负荷、成本和依赖拆为最多四项，每项只设一位责任人。',
        '按能力、负荷、成本和依赖拆分，最多四项，各设一位责任人。',
      ],
    },
  },
  review: {
    name: '技术复核',
    clauses: {
      verify: ['核实证据，判断方法是否通用。', '核实证据及方法适用范围。'],
      method: [
        '若有复用方法，先对照其 verify 检查实际产物，说明通过或失败的具体依据。',
        '复用时按 verify 核对产物，列明通过或失败的依据。',
      ],
    },
  },
  report: {
    name: '逐级验收与汇报',
    clauses: {
      facts: ['核对实际交付和未解决项。', '核对交付及遗留。'],
      next: ['summary 简述证据和下一步。', 'summary 列证据及下一步。'],
    },
  },
}

export const defaults = Object.fromEntries(
  Object.entries(sections).map(([key, { clauses }]) => [key, Object.keys(clauses).map((id) => id + '0')]),
)
export function renderSections(plan = defaults) {
  if (!plan || typeof plan !== 'object' || Object.keys(plan).length !== Object.keys(sections).length)
    throw Error('提示词段落不完整。')
  const text = {}
  for (const [key, { clauses }] of Object.entries(sections)) {
    const missing = new Set(Object.keys(clauses))
    const order = plan[key]
    if (!Array.isArray(order) || order.length !== missing.size) throw Error('提示词缺少必要内容。')
    const parts = order.map((code) => {
      if (typeof code !== 'string' || !/^[a-z]+[01]$/.test(code) || !missing.delete(code.slice(0, -1)))
        throw Error('提示词含重复或未授权的内容。')
      return clauses[code.slice(0, -1)][Number(code.at(-1))]
    })
    text[key] = key === 'summary' ? 'summary 写明' + parts.join('、') + '，' : parts.join('')
  }
  return text
}
export function promptSize(text) {
  return Object.values(text).join('').length
}
export function activePlan(office) {
  if (!office?.active) return defaults
  return office.versions.find((v) => v.id === office.active).plan
}
export const interval = 3

export const editorNames = {
  company: '效能经理',
  government: '效能办',
  dynasty: '翰林学士',
  military: '效能参谋',
  blank: '效能经理',
}
export const editorDuty = '优化各岗位共用的系统提示词，减少重复并保留必要信息。'
