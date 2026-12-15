import React from 'react'
import './permissions.css'

export const privileges = [
  ['canManageOrg', '管理组织架构', '增减岗位、合并或调整层级'],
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
      <fieldset className="role-options" disabled={root}>
        <legend>
          {name}
          {shared && <small>{root ? '最高负责人默认拥有，可授权' : '可多选'}</small>}
        </legend>
        <div>
          {rows.map(([field, label, hint]) => (
            <label key={field}>
              <input
                type="checkbox"
                aria-label={label}
                checked={root || !!role[field]}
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
