import { createHash } from 'node:crypto'
import { capability, projectBook, scopeOf, originOf, deferChange } from './capabilities.mjs'
export const dimensionsGuide =
  '方法论指导长期判断。按需选用问题定义、分析思路与反例、决策取舍、执行策略、风险意识、验证原则、自我改进、适用边界。写明改变判断的依据和失效情形，不逐项填表。'
const compact = (s) => s.normalize('NFKC').replace(/[\p{P}\s]/gu, '')
const fingerprint = (s) => createHash('sha256').update(compact(s)).digest('base64url')
export function changedPassages(doc, next) {
  const fragments = doc.text
    .split(/[。！？；\n]/u)
    .map(compact)
    .filter((s) => s.length >= 6 && !compact(next).includes(s))
  return [...new Set([...(doc.priorPassages || []), ...fragments.map(fingerprint)])].slice(-128)
}
export function personal(o, fields) {
  const rule = compact(o.rulebook?.text || '')
  return fields.every((value) => {
    if (!value) return true
    if (typeof value !== 'string') return false
    if (
      /组织(?:统一|共同|公共)?规则|全(?:部|体)岗位(?:应|须|必须|要|统一)|所有(?:岗位|角色|成员)(?:都)?(?:应|须|必须|要|统一)|(?:首席执行官|CEO|最高负责人).{0,20}(?:只负责|只做|不得|路由)|(?:全公司|全组织|各部门|全员)(?:均|都|统一|必须|应当)/iu.test(
        value,
      )
    )
      return false
    const clean = compact(value)
    if (
      o.rulebook?.priorPassages?.length &&
      value.split(/[。！？；\n]/u).some((s) => o.rulebook.priorPassages.includes(fingerprint(s)))
    )
      return false
    if (!rule) return true
    if (
      clean &&
      (rule === clean ||
        (clean.length >= 6 && rule.includes(clean)) ||
        (rule.length >= 6 && clean.includes(rule)))
    )
      return false
    return !value.split(/[。！；\n]/u).some((s) => compact(s).length >= 8 && rule.includes(compact(s)))
  })
}

export function approach(o, r, j) {
  const text = capability(o, r, j)?.methodology?.text
  return text && personal(o, [text]) ? text : ''
}
export function guidanceLayers(o, r, j, phase) {
  const b = capability(o, r, j)
  if (!b || j?.harness?.error) return []
  const version = j?.principleVersion ?? o.principles?.current?.version
  const common = o.principles?.editions.find((x) => x.version === version && !x.withdrawn)
  const rows = [],
    seen = new Set()
  const facts = j?.harness?.capabilities
  const add = (level, m) => {
    if (
      !m?.text ||
      seen.has(compact(m.text)) ||
      !personal(o, [m.text]) ||
      (m.phases?.length && !m.phases.includes(phase)) ||
      m.requires?.some((x) => !facts?.facts.includes(x) || facts.exclude?.includes(x))
    )
      return
    seen.add(compact(m.text))
    rows.push({ level, version: m.version, text: m.text, requires: m.requires })
  }
  add('组织', common)
  add('岗位', b.methodology)
  add('项目', b.local)
  if (phase === 'work' && !b.local?.text) {
    const shared = b.methods.find((x) => x.transfer && x.principle)
    if (shared) add('项目', { version: shared.version, text: shared.principle, requires: shared.requires })
  }
  if (facts?.roles && Object.hasOwn(facts.roles, r.title))
    add('项目职责补充', { text: facts.roles[r.title], version: j.harness.digest.slice(0, 8) })
  return rows
}
export function approachContext(o, r, j, phase = 'coordinate') {
  const layers = guidanceLayers(o, r, j, phase)
  return layers.length
    ? '方法论仅供判断，项目限定优先。服从用户、实时权限、组织规则和项目必验项，冲突时忽略相应建议。\n' +
        JSON.stringify(layers) +
        '\n'
    : ''
}
export function personalPrompt(o, r, study, j) {
  const project = scopeOf(j)
  const b = capability(o, r, j)
  return (
    '\n' +
    dimensionsGuide +
    'methodology.text 仅在有依据时完整修订' +
    (project ? '本人在当前项目的方法论，限本项目使用' : '本岗位的通用方法论') +
    '，最多 800 字。methodology.source 填' +
    (study ? '所选轮次 key' : '本人步骤编号') +
    '。没有改进则两项留空。当前方法论 ' +
    JSON.stringify((project ? b?.local : b?.methodology)?.text || '') +
    '。具体操作和验收另写入技能。不得改变职责、汇报关系、权限、组织规则。禁止记录项目名称、路径、账号和对话原文。'
  )
}
function contradicts(a, b) {
  const negative = /不应|不得|不要|不再|禁止|避免|不能|无需|不可|不允许|不必/g
  const strip = (s) => compact(s).replace(negative, '')
  return (
    strip(a) === strip(b) ||
    [
      ['串行', '并行'],
      ['拒绝', '允许'],
      ['保留', '删除'],
    ].some(
      ([x, y]) =>
        (a.includes(x) && b.includes(y) && strip(a).replace(x, '') === strip(b).replace(y, '')) ||
        (b.includes(x) && a.includes(y) && strip(b).replace(x, '') === strip(a).replace(y, '')),
    )
  )
}
export function saveApproach(o, j, r, proposal, book) {
  if (!proposal?.value?.text) return
  const { text, source } = proposal.value
  const project = scopeOf(j)
  const target = projectBook(book, project)
  const evidence = proposal.sources.get(source)
  const step = j.steps?.[Number(evidence?.step) - 1]
  const origin = originOf(j, r, step, evidence)
  const current = target?.methodology
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 800 ||
    text.includes('\0') ||
    !personal(o, [text]) ||
    !proposal.sources.has(source) ||
    (proposal.value.requires !== undefined &&
      (!Array.isArray(proposal.value.requires) ||
        proposal.value.requires.some(
          (k) => !j.harness?.capabilities?.facts.includes(k) || j.harness.capabilities.exclude?.includes(k),
        ))) ||
    current?.text === text.trim()
  )
    return
  const limits = {
    ...(project && step?.phase && { phases: [step.phase] }),
    ...(project && proposal.value.requires?.length && { requires: proposal.value.requires }),
  }
  const reversed = current?.text && contradicts(current.text, text)
  if (reversed || (current?.version || 0) !== proposal.version) {
    const candidate = deferChange(
      book,
      'methodology',
      { text: text.trim(), project, ...limits },
      origin,
      reversed ? '现行判断与新建议相反' : '方法论基线已更新',
    )
    ;(o.books ??= {})[r.id] = book
    ;(j.methodConflicts ??= []).push({
      actor: r.id,
      role: r.title,
      previous: proposal.version,
      current: current?.version || 0,
      proposal: candidate.id,
      proposed: text.trim(),
      evidence: proposal.sources.get(source),
    })
    return
  }
  const holder = projectBook(book, project, true)
  if (current) (holder.editions ??= []).push(current)
  holder.methodology = {
    origin,
    ...limits,
    text: text.trim(),
    version: proposal.version + 1,
    updated: Date.now(),
    job: j.id,
    evidence: proposal.sources.get(source),
  }
  ;(j.approaches ??= []).push({ actor: r.id, role: r.title, project, version: holder.methodology.version })
  ;(o.books ??= {})[r.id] = book
}
