import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
export const uid = () => randomUUID().slice(0, 12)
export function modelCatalog() {
  for (const name of ['models_cache.json', 'models_cache.codex_work_desktop.json'])
    try {
      const data = JSON.parse(readFileSync(join(process.env.CODEX_HOME || join(homedir(), '.codex'), name)))
      const models = data.models
        .filter((m) => m.visibility === 'list')
        .map((m) => ({
          name: m.slug,
          levels: m.supported_reasoning_levels.map((l) => l.effort),
        }))
      if (models.length) return models
    } catch {}
  return []
}

// title, manager index, responsibility, avatar, optional special function
export const templates = {
  company: [
    ['首席执行官', null, '确定各项目优先级，协调跨部门资源，验收关键成果。', 0],
    ['研发总监', 0, '拆解技术目标，评审工程实现与兼容性，检查回归风险。', 1],
    ['运营总监', 0, '分析项目进度与人员负载，改进跨部门协作。', 3],
    ['产品总监', 0, '梳理用户需求，制定验收条件，协调产品和设计。', 2],
    ['前端工程师', 1, '维护界面与交互，验证不同屏幕和键盘操作。', 4],
    ['后端工程师', 1, '维护服务和数据，处理故障并补充针对性验证。', 5],
    ['项目经理', 2, '跟踪里程碑、阻塞与人员负载，提前发现交付风险。', 8],
    ['产品设计师', 3, '设计使用流程和视觉细节，检查实际使用体验。', 6],
    ['技术作家', 3, '核对使用说明与实现，维护可复现的文档和示例。', 7],
  ],
  government: [
    ['行政长官', null, '统筹各局目标、资源和公共服务质量。', 0],
    ['政务办公室', 0, '梳理需求，制定计划和验收标准。', 2],
    ['公共服务局', 0, '组织实施，跟踪各项服务的运行状态。', 1],
    ['监察局', 0, '独立复核执行依据，审查变更和风险。', 5],
    ['组织人事处', 1, '分析跨局协作和负载，调整职责归属。', 3, true],
    ['政策研究室', 1, '研究需求和可行性，维护规范及决策记录。', 7],
    ['数据中心', 2, '维护数据与服务，检查数据质量。', 6],
    ['运行保障处', 2, '定位故障，维护可用性和应急预案。', 4],
    ['审计处', 3, '核查执行结果、异常和遗留事项。', 8],
  ],
  dynasty: [
    ['天子', null, '裁决目标，协调三省，验收重大成果。', 0],
    ['中书省', 0, '拟定方案，明确分工和验收标准。', 2],
    ['尚书省', 0, '协调六部执行，核对交付和验证证据。', 1],
    ['门下省', 0, '独立审查方案，指出不可行之处并提出修订。', 8],
    ['吏部', 2, '依据各部履职和复核记录优化人事安排。', 3, true],
    ['户部', 2, '核算资源、成本与容量。', 5],
    ['礼部', 2, '维护文档、规范和对外说明。', 7],
    ['兵部', 2, '维护运行秩序，组织故障响应和恢复演练。', 6],
    ['刑部', 2, '核查质量和回归，记录例外与风险。', 4],
    ['工部', 2, '实施工程建设、修复与测试。', 9],
  ],
  blank: [['首席执行官', null, '负责项目分工与验收。', 0]],
}

export function organization(name, template, models) {
  const rows = templates[template],
    ids = rows.map(uid)
  const roles = rows.map(([title, parent, duty, face, chief], i) => {
    const manager = rows.some((r) => r[1] === i) || parent === 0
    const model = (manager || chief ? models[0] : models[1]) || models[0]
    const effort = manager ? 'high' : 'medium'
    return {
      id: ids[i],
      title,
      parent: ids[parent] ?? null,
      duty,
      face,
      pinned: parent === null,
      voter: parent === 0,
      model: model?.name || '',
      effort: !model || model.levels.includes(effort) ? effort : model.levels[0] || '',
    }
  })
  return {
    id: uid(),
    name,
    template,
    roles,
    links:
      template === 'company'
        ? [4, 5].map((i) => ({
            id: uid(),
            source: ids[6],
            target: ids[i],
            kind: 'manage',
            project: null,
            until: null,
          }))
        : [],
    rev: 1,
    count: 0,
    lastCheck: 0,
    policy: { mode: template === 'blank' ? 'off' : 'suggest', every: 5 },
    retired: [],
  }
}
