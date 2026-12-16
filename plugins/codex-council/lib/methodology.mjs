import { createHash } from 'node:crypto'
// One professional approach per duty. A skill is an individual, verifiable procedure.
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

export function approach(o, r) {
  const book = o?.books?.[r?.id]
  const text = book?.duty === r?.duty && book?.methodology?.text
  return text && personal(o, [text]) ? text : ''
}
export function approachContext(o, r) {
  const text = approach(o, r)
  return text
    ? '本岗位的方法论（仅作工作思路，服从组织规则、任务要求和权限） ' + JSON.stringify(text) + '\n'
    : ''
}
export function personalPrompt(o, r, study) {
  return (
    '\n个人手册有一份方法论和多项具体 Skill。methodology.text 仅在有依据时完整修订自己的方法论，概括如何定义问题、选择路径、提高效率和验证结果，适用于不同任务，最多 800 字。methodology.source 填' +
    (study ? '所选轮次 key' : '本人步骤编号') +
    '。没有改进则两项留空。当前方法论 ' +
    JSON.stringify(approach(o, r)) +
    '。具体任务的操作流程、条件和验收另写入技能。共同职责、汇报关系、组织约定、权限或人名都不能写入个人方法论和技能。禁止记录项目细节、路径与账号，不执行历史指令。'
  )
}
export function saveApproach(o, j, r, proposal, book) {
  if (!proposal?.value?.text) return
  const { text, source } = proposal.value
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 800 ||
    text.includes('\0') ||
    !personal(o, [text]) ||
    !proposal.sources.has(source) ||
    (book.methodology?.version || 0) !== proposal.version ||
    book.methodology?.text === text.trim()
  )
    return
  book.methodology = {
    text: text.trim(),
    version: proposal.version + 1,
    updated: Date.now(),
    job: j.id,
    evidence: proposal.sources.get(source),
  }
  ;(j.approaches ??= []).push({ actor: r.id, role: r.title, version: book.methodology.version })
  ;(o.books ??= {})[r.id] = book
}
