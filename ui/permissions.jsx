import React from 'react'
import './permissions.css'

export const privileges = [
  ['canManageOrg', '管理组织架构', '增减岗位、合并或调整层级'],
  ['canManageRules', '管理组织规则', '维护本组织共享的工作规则'],
  ['canImproveResponse', '优化指令响应', '复盘交接，改进协作方式'],
]
const settings = [
  ['voter', '参与表决', '在组织决议中投一票'],
  ['pinned', '锁定角色', '防止自动调整或撤换'],
]
export function RoleOptions({ role, update, onlyPermissions = false }) {
  const root = !onlyPermissions && role.parent === null
  function group(name, rows, shared = false) {
    return (
      <fieldset className="role-options">
        <legend>
          {name}
          {shared && <small>{root ? '可单独收回规则管理权' : '可多选'}</small>}
        </legend>
        <div>
          {rows.map(([field, label, hint]) => (
            <label key={field}>
              <input
                type="checkbox"
                aria-label={label}
                disabled={root && field !== 'canManageRules'}
                checked={(root && field !== 'canManageRules') || (role[field] ?? root)}
                onChange={(e) => update(field, e.target.checked)}
              />
              <span>
                {label}
                <small>{hint}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    )
  }
  return (
    <>
      {!root && !onlyPermissions && group('岗位设置', settings)}
      {group('特殊权限', privileges, true)}
    </>
  )
}
export function ruleOutcome(review) {
  return { keep: '无需修改', revise: '已修订', append: '已补充', skipped: '未写入' }[review.status]
}
