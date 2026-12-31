// A release number is a human-facing label. The artifact digest is still
// authoritative for deployment and rollback.
export const parts = [
  ['patch', '修订号'],
  ['minor', '次版本号'],
  ['major', '主版本号'],
]
const positions = ['major', 'minor', 'patch']
function parse(number) {
  if (typeof number !== 'string' || number.length > 50 || !/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(number))
    throw Error('版本号请用三段数字，例如 1.2.3。')
  const v = number.split('.').map(Number)
  if (!v.every(Number.isSafeInteger)) throw Error('版本号超出可用范围。')
  return v
}
export function nextNumber(base, { part = 'patch', step = 1 } = {}) {
  const v = parse(base)
  const i = positions.indexOf(part)
  if (i < 0 || !Number.isSafeInteger(step) || step < 1 || !Number.isSafeInteger(v[i] + step))
    throw Error('请选择递增位置，步长须为有效的正整数。')
  v[i] += step
  return v.map((a, k) => (k > i ? 0 : a)).join('.')
}
export function versionBase(p, managed = p.managedRelease) {
  if (managed) return managed.previous
  return p.numbering?.base || p.lastNumber || '0.0.0'
}
export function numberingFor(p, managed = p.managedRelease) {
  return p.numbering || { part: managed ? 'patch' : 'off', step: 1 }
}
export function ruleFor(p, managed, rule) {
  const { part, step, base } = rule || {}
  if (!managed && part === 'off') return { part: 'off', step: 1, base: versionBase(p) }
  if (!parts.some(([value]) => value === part) || !Number.isSafeInteger(step))
    throw Error('请核对版本递增规则。')
  if (managed && base !== managed.previous) throw Error('已安装版本发生变化，请刷新。')
  const last = p.lastNumber
  if (last && !managed) {
    const previous = parse(last)
    const diff = parse(base)
      .map((a, i) => a - previous[i])
      .find(Boolean)
    if (diff < 0) throw Error('基准不能低于上次已分配的版本。')
  }
  nextNumber(base, { part, step })
  return { part, step, base }
}
