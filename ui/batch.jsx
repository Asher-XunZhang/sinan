import { wouldCycle } from '../plugins/codex-council/lib/relations.mjs'
import { Picker } from './picker'
import React, { useState } from 'react'
import { Trash2, Check, Download } from 'lucide-react'
import { RoleOptions } from './permissions'
import { Modal, statuses } from './common'
import { types } from '../plugins/codex-council/lib/relations.mjs'
import './batch.css'

function toggle(values, id) {
  return values.includes(id) ? values.filter((x) => x !== id) : [...values, id]
}

export function OrganizationList({ o, orgs, open, selectOrg }) {
  const [selected, set] = useState(null)
  const targets = orgs.filter((r) => selected?.includes(r.id))
  return (
    <>
      <div className="org-batch">
        <small>组织 · {orgs.length}</small>
        {orgs.length > 1 && (
          <button onClick={() => set(selected ? null : [])}>{selected ? '完成' : '多选'}</button>
        )}
      </div>
      {orgs.map((r) => (
        <div key={r.id} className="org-row">
          {selected ? (
            <label className="check">
              <input
                type="checkbox"
                checked={selected.includes(r.id)}
                onChange={() => set(toggle(selected, r.id))}
              />
              {r.name}
            </label>
          ) : (
            <button onClick={() => selectOrg(r.id)}>
              <span>{r.name}</span>
              {r.id === o.id && <Check />}
            </button>
          )}
          {!selected && (
            <button
              className="remove-one"
              title={'删除「' + r.name + '」'}
              aria-label={'删除组织「' + r.name + '」'}
              onClick={() => open('removeOrgs', { targets: [r] })}
            >
              <Trash2 />
            </button>
          )}
        </div>
      ))}
      {selected && (
        <div className="org-batch">
          <label className="check">
            <input
              type="checkbox"
              checked={targets.length === orgs.length}
              onChange={(e) => set(e.target.checked ? orgs.map((x) => x.id) : [])}
            />
            全选
          </label>
          <button disabled={!targets.length} onClick={() => open('export', { targets })}>
            <Download />
            导出
          </button>
          <button
            className="remove-one"
            disabled={!targets.length}
            onClick={() => open('removeOrgs', { targets })}
          >
            删除 ({targets.length})
          </button>
        </div>
      )}
    </>
  )
}

export function DeleteOrganizations({ state, o, targets, act, selectOrg, close }) {
  const [busy, wait] = useState(false)
  const ids = targets.map((x) => x.id)
  const affected = (rows) => rows.filter((x) => ids.includes(x.org))
  const jobs = affected(state.jobs)
  const blocked =
    targets.length >= state.orgs.length
      ? '至少要保留一个组织。请先新建或导入另一个组织。'
      : targets.some((t) => !state.orgs.some((r) => r.id === t.id && r.rev === t.rev))
        ? '组织已更新，请重新选择。'
        : jobs.some((j) => ['queued', 'running', 'stopping', 'interrupted'].includes(j.status))
          ? '所选组织还有未结束的任务，请先在 CEO 办公室处理。'
          : [...state.orgs.filter((x) => ids.includes(x.id)), ...jobs].some((x) =>
                x.dialogue?.some((m) => m.status === 'thinking'),
              )
            ? '请等待角色回复，或停止生成。'
            : ''
  async function remove() {
    wait(true)
    const result = await act(
      { type: 'removeOrgs', targets: targets.map(({ id, name, rev }) => ({ id, name, rev })) },
      '已删除 ' + ids.length + ' 个组织',
    )
    if (result) {
      if (result !== o.id) selectOrg(result)
      close()
    } else wait(false)
  }
  return (
    <Modal size="small" name={'删除 ' + ids.length + ' 个组织'} close={close}>
      <div className="journal">
        <div className="dialog-fields">
          <strong>
            {targets.map((t) => '「' + t.name + '」' + (t.id === o.id ? '（当前）' : '')).join('、')}
          </strong>
          {blocked ? (
            <p role="alert">{blocked}</p>
          ) : (
            <p>
              将永久删除 {targets.reduce((n, t) => n + t.roles.length, 0)} 个角色及手册、
              {affected(state.projects).length} 个项目配置、{jobs.length} 条任务、
              {affected(state.events).length} 条事件和组织对话。项目文件和导出文件保留，删除后无法撤销。
            </p>
          )}
        </div>
        <div className="actions">
          <button className="btn" autoFocus onClick={close}>
            {blocked ? '知道了' : '取消'}
          </button>
          {!blocked && (
            <button className="btn destructive" disabled={busy} onClick={remove}>
              确认删除
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}

export function Batch({ o, projects, jobs, events, act, close, data }) {
  const name = (id) => o.roles.find((r) => r.id === id)?.title
  const roles = o.roles.filter((r) => r.parent)
  const methods = o.books?.[data.actor]?.methods.filter((m) => !m.replacedBy) || []
  const options = {
    graph: [
      ['move', '更换直属上级', roles],
      ['grant', '授予特殊权限', roles],
      [
        'revoke',
        '收回特殊权限',
        roles.filter((r) => r.canManageOrg || r.canManageRules || r.canImproveResponse),
      ],
      ['lock', '锁定角色', roles.filter((r) => !r.pinned)],
      ['unlock', '解锁角色', roles.filter((r) => r.pinned)],
      ['removeRole', '删除角色', roles, '下属将转交给最近一位保留的上级。所选角色的关联关系会一起解除。'],
      [
        'unlink',
        '解除关系',
        o.links.map((l) => ({
          ...l,
          title:
            name(l.source) +
            ' → ' +
            name(l.target) +
            ' · ' +
            types[l.kind].name +
            ' · ' +
            (l.project ? projects.find((p) => p.id === l.project)?.name || '待绑定项目' : '通用'),
        })),
        '只解除选中的协作关系，保留直属关系。',
      ],
    ],
    projects: [
      ['run', '从头运行', projects, '按各项目原有目标另建任务，保留文件，不沿用旧任务的通过结论。'],
      ['pause', '暂停周期', projects.filter((p) => p.interval && !p.paused)],
      ['resume', '恢复周期', projects.filter((p) => p.interval && p.paused)],
      ['archive', '移除项目', projects, '项目文件和历史任务保留，维护计划会移除。'],
    ],
    office: [
      [
        'cancel',
        '终止任务',
        jobs
          .filter(
            (j) =>
              (!data.projectIds?.length ||
                data.projectIds.includes(j.project || j.study?.project || '@organization')) &&
              ['running', 'queued'].includes(j.status),
          )
          .map((j) => ({
            ...j,
            title: statuses[j.status] + ' · ' + (j.projectName || '组织复盘') + ' · ' + j.goal,
          })),
        '将终止所选任务的所有角色。已写入的文件不会回滚。',
      ],
    ],
    events: [
      ['decline', '放弃建议', events.filter((e) => e.proposal === 'pending'), '已执行的调整不受影响。'],
    ],
    book: [
      ['disable', '停用方法', methods.filter((m) => !m.disabled)],
      ['enable', '恢复方法', methods.filter((m) => m.disabled)],
    ],
  }[data.group].filter((x) => x[2].length)
  const [permissions, update] = useState({})
  const [op, choose] = useState(options[0]?.[0])
  const [selected, set] = useState([]),
    [parent, to] = useState(''),
    [busy, wait] = useState(false)
  const [, label, rows, hint] = options.find((x) => x[0] === op) || [null, '操作', []]
  const access = op === 'grant' || op === 'revoke'
  const manager = o.roles.find((r) => r.id === parent)
  const list =
    op === 'move'
      ? rows.filter((r) => manager && !wouldCycle(o.roles, manager.id, r.id) && r.parent !== manager.id)
      : rows
  const all = list.length > 0 && list.every((x) => selected.includes(x.id))
  const stale = selected.some((id) => !list.some((x) => x.id === id))
  async function submit() {
    wait(true)
    if (
      await act(
        { type: 'batch', op, ids: selected, parent, actor: data.actor, permissions },
        label + ' · 已处理 ' + selected.length + ' 项',
      )
    )
      close()
    else wait(false)
  }
  return (
    <Modal name="批量操作" close={close}>
      <div className="batch">
        <div className="dialog-fields">
          <label>
            操作
            <Picker
              label="操作"
              value={op || ''}
              onChange={(v) => {
                choose(v)
                update({})
                set([])
              }}
              options={options.map(([key, title]) => [key, title])}
            />
          </label>
          {access && (
            <RoleOptions
              onlyPermissions
              role={permissions}
              update={(field, value) => update({ ...permissions, [field]: value })}
            />
          )}
          {op === 'move' && (
            <label>
              新直属上级
              <Picker
                label="新直属上级"
                value={parent}
                onChange={(id) => {
                  to(id)
                  set([])
                }}
                options={[['', '选择上级'], ...o.roles.map((r) => [r.id, r.title])]}
              />
            </label>
          )}
          {list.length ? (
            <>
              <label className="check">
                <input type="checkbox" checked={all} onChange={() => set(all ? [] : list.map((r) => r.id))} />
                全选 · 已选 {selected.length} / {list.length}
              </label>
              <div className="batch-list">
                {list.map((r) => (
                  <label key={r.id} className="check">
                    <input
                      type="checkbox"
                      checked={selected.includes(r.id)}
                      onChange={() => set(toggle(selected, r.id))}
                    />
                    {r.title || r.name || r.message || r.when}
                    {r.parent ? ' · 上级 ' + name(r.parent) : ''}
                  </label>
                ))}
              </div>
            </>
          ) : (
            <p>{op === 'move' && !parent ? '先选择新上级。' : '当前没有符合条件的对象。'}</p>
          )}
          {hint && <p>{hint}</p>}
          {stale && <p role="alert">列表已更新，请重新选择。</p>}
        </div>
        <div className="actions">
          <button className="btn" onClick={close}>
            取消
          </button>
          <button
            className={'btn ' + (hint && op !== 'run' ? 'destructive' : 'primary')}
            disabled={
              !selected.length || stale || busy || (access && !Object.values(permissions).some(Boolean))
            }
            onClick={submit}
          >
            确认{label}
          </button>
        </div>
      </div>
    </Modal>
  )
}
