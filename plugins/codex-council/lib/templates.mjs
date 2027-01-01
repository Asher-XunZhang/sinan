import { defaultOffice } from './prompt-lead.mjs'
import { binding, supports } from './agents.mjs'
import { randomUUID } from 'node:crypto'
import { fillRanks } from './relations.mjs'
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
export const defaultCompanyName = 'Agent公司'

// Old company defaults and their automatically numbered copies only.
export function currentOrgName(template, name) {
  return template === 'company'
    ? name.replace(/^\u661f\u6cb3\u79d1\u6280(?=(?: · 副本 \d+)*$)/u, defaultCompanyName)
    : name
}

export function uniqueOrgName(orgs, name) {
  let candidate = name
  for (let i = 2; orgs.some((o) => o.name === candidate); i++)
    candidate = (name.replace(/(?: · 副本 \d+)+$/, '') || name).slice(0, 66) + ' · 副本 ' + i
  return candidate
}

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
  military: [
    ['指挥官', null, '确定工作目标和优先级，统筹各部门，验收成果。', 0],
    ['参谋长', 0, '制定工作计划，协调部门分工，跟踪任务进展。', 1],
    ['训练处长', 0, '安排日常培训，检查课程质量和学习成效。', 2],
    ['后勤处长', 0, '统筹物资、场地和人员保障，核对资源使用情况。', 3],
    ['计划参谋', 1, '细化日程，记录任务依赖和交付风险。', 4],
    ['文书', 1, '整理会议纪要、工作记录和归档材料。', 7],
    ['教官', 2, '编写培训材料，组织学习并收集反馈。', 5],
    ['考评员', 2, '核对考评标准，分析培训结果并提出改进建议。', 8],
    ['保障员', 3, '登记日常物资需求，协调配送和设施维护。', 6],
  ],
  blank: [['首席执行官', null, '负责项目分工与验收。', 0]],
}

export function example(template) {
  const rows = templates[template]
  return {
    version: 1,
    name: {
      company: defaultCompanyName,
      government: '城市服务中心',
      dynasty: '长安',
      military: '联合指挥部',
      blank: '新组织',
    }[template],
    roles: rows.map(([title, parent, duty, face, chief]) => ({
      title,
      parent: rows[parent]?.[0] ?? null,
      duty,
      face,
      ...(parent === 0 ? { voter: true } : {}),
      ...(parent === null ? { canManageOrg: true, canImproveResponse: true } : {}),
      ...(chief ? { model: '@primary' } : {}),
    })),
    policy: { mode: template === 'blank' ? 'off' : 'suggest', every: 5 },
    links:
      template === 'company'
        ? [4, 5].map((i) => ({ kind: 'manage', source: rows[6][0], target: rows[i][0] }))
        : [],
  }
}

export function organization(name, template, models, definition = example(template)) {
  const { roles: rows, links, policy } = definition
  const ids = new Map(rows.map((r) => [r.title, uid()]))
  const roles = rows.map((r, i) => {
    const manager = rows.some((x) => x.parent === r.title || (x.title === r.parent && !x.parent))
    const defaultModel = (manager || r.model === '@primary' ? models[0] : models[1]) || models[0]
    const model = !supports(r, 'model')
      ? ''
      : r.model === undefined || r.model === '@primary'
        ? defaultModel?.name || ''
        : r.model
    const known = models.find((m) => m.name === model)
    const preference = manager ? 'high' : 'medium'
    return {
      id: ids.get(r.title),
      title: r.title,
      ...(r.department && { department: r.department }),
      parent: ids.get(r.parent) ?? null,
      duty: r.duty,
      face: r.face ?? i % 10,
      pinned: !r.parent || !!r.pinned,
      voter: !!r.parent && !!r.voter,
      canImproveResponse: !r.parent || r.canImproveResponse === true,
      canManageRules: r.canManageRules ?? !r.parent,
      canManageOrg: !r.parent || r.canManageOrg === true,
      ...binding(r),
      model,
      effort: !supports(r, 'model')
        ? ''
        : (r.effort ?? (!known || known.levels.includes(preference) ? preference : known.levels[0] || '')),
    }
  })
  const mapped = links.map((l) => ({
    id: uid(),
    kind: l.kind,
    source: ids.get(l.source),
    target: ids.get(l.target),
    project: null,
    until: null,
  }))
  fillRanks(roles, mapped)
  return {
    id: uid(),
    name,
    template,
    roles,
    links: mapped,
    rev: 1,
    count: 0,
    lastCheck: 0,
    promptOffice: defaultOffice(roles),
    policy: policy.timing === 'named' ? { ...policy, decider: ids.get(policy.decider) } : { ...policy },
    retired: [],
  }
}
