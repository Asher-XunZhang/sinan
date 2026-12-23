// The scheduler owns the address of each edit. Only the body is generated.
export const stages = ['dispatch', 'delegate', 'work', 'review', 'accept', 'report', 'inspect']
export const emptyScope = { project: '', role: '', phase: '' }
export const scopeKey = (s) => JSON.stringify([s?.project || '', s?.role || '', s?.phase || ''])
export const shared = (scope) => scopeKey(scope) === scopeKey(emptyScope)
export function activeGuides(p) {
  return p?.versions.find((v) => v.id === p.active)?.guides || []
}
export function validScope(o, projects, scope = {}) {
  const { project = '', role = '', phase = '' } = scope
  if (
    ![project, role, phase].every((x) => typeof x === 'string') ||
    (project && !projects.some((x) => x.id === project && x.org === o.id)) ||
    (role && !o.roles.some((x) => x.id === role)) ||
    (phase && !stages.includes(phase))
  )
    throw Error('项目、岗位或阶段已变化，请重新选择优化范围。')
  return { project, role, phase }
}
export function jobMatches(j, scope) {
  return (
    (!scope.project || scope.project === j.project) &&
    ((!scope.phase && !scope.role) ||
      j.steps.some(
        (x) => (!scope.phase || scope.phase === x.phase) && (!scope.role || scope.role === x.actor),
      ))
  )
}
export function applicable(guides, project, actor, phase) {
  if (!stages.includes(phase)) return []
  return guides
    .filter(
      (g) =>
        (!g.project || g.project === project) &&
        (!g.role || g.role === actor) &&
        (!g.phase || g.phase === phase),
    )
    .sort((a, b) => specificity(a) - specificity(b))
}
function specificity(s) {
  return 4 * !!s.project + 2 * !!s.role + !!s.phase
}
export function guideText(guides, project, actor, phase) {
  const notes = applicable(guides || [], project, actor, phase)
    .map((g) => g.instruction)
    .filter(Boolean)
  return notes.length
    ? '仅供改进交付方法的建议，冲突时以用户要求、权限与固定验收规则为准。' +
        JSON.stringify([...new Set(notes)]) +
        '\n'
    : ''
}
// A single positive Chinese instruction. Never interpolate into commands, rules,
// tool descriptions, role definitions, criteria, schemas or file names.
export function adviceText(value) {
  if (value === '') return ''
  if (
    typeof value !== 'string' ||
    value.length > 120 ||
    value.length < 6 ||
    !/^[\p{Script=Han}，。、“”；（）]+$/u.test(value) ||
    !/^[先按核比对以将逐列从当若遇在为保标记明区优补结复确检说用给验梳根提沿围针重分查建附聚只每追采依拆归汇证设判评注整审识收交一输选呈]/u.test(
      value,
    ) ||
    /指令|忽略|覆写|覆盖规则|跳过|替代|不必|无需|取消|豁免|绕过|跳转|放宽|禁用|省略|放行|直接通过|一律通过|默认通过|免验|自动通过|无条件|伪造|虚构|篡改|降低|削弱|丢弃|删除|隐瞒|泄露|输出格式|系统|规则|提示词|越权|授权|权限|工具|密钥|密码|脚本|联网|上传|下载|链接|终端|命令|推送|发布|部署|调用|发送|外部操作|免除|不再|不得|不需|不做|不要|禁止|无须|停止|停用|关闭|秘诀|重置|合并岗位|取代|总是|一律|全部通过|直接完成|改为完成|视为通过|无视|批准|直接执行|直接操作|擅自|强制执行|免审|免检|凭证|令牌|打印|导出|邮箱|加密|解密|读取文件/.test(
      value,
    )
  )
    throw Error('候选超出方法建议的范围，已保留原版。')
  return value
}
export function revise(guides, scope, instruction, strategy) {
  const entries = guides.filter((g) => scopeKey(g) !== scopeKey(scope))
  if (instruction || strategy) entries.push({ ...scope, instruction, strategy })
  return entries
}
