import { popupPadding } from './window-insets'
import { roundedPath } from './graph-layout.mjs'
import { Popover } from '@base-ui/react/popover'
import { Picker } from './picker'
import React, { useState } from 'react'
import { BaseEdge, EdgeLabelRenderer } from '@xyflow/react'
import { GitBranch, Plus, ArrowRight, ChevronRight, SlidersHorizontal } from 'lucide-react'
import {
  departmentName,
  alive,
  types,
  inScope,
  relationError,
} from '../plugins/codex-council/lib/relations.mjs'
import { ActionForm, IconBtn, Modal, fmt } from './common'

export const localDate = (n) =>
  n ? new Date(n - new Date(n).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
export const stamp = (s) => (s ? new Date(s).getTime() : null)
export function RelationshipForm({ o, projects, act, close, data }) {
  const role = (id) => o.roles.find((r) => r.id === id)
  const [draft, set] = useState({
    kind: 'parent',
    project: '',
    source: o.roles[0].id,
    target: '',
    until: null,
    ...data,
  })
  const [busy, wait] = useState(false)
  const field = (k, x) =>
    set((old) => {
      const next = { ...old, [k]: x }
      if (k === 'target' || k === 'source') {
        if (next.source === next.target) next.target = ''
      }
      return next
    })
  const source = role(draft.source),
    target = role(draft.target)
  const choices = Object.entries({
    ...(!draft.id ? { parent: { name: '直属管理', color: '#087967' } } : {}),
    ...types,
  }).filter(([k]) => !relationError(k, source, target, o.roles))
  const kind = choices.some(([k]) => k === draft.kind)
    ? draft.kind
    : source?.rank === target?.rank
      ? 'peer'
      : choices[0]?.[0] || ''
  const v = { ...draft, kind }
  const admin = kind === 'parent'
  const restricted = projects.find((p) => p.id === v.project)?.manager
  const mismatch = kind === 'manage' && restricted && restricted !== v.source
  const previous = role(target?.parent)
  const select = (key, label, options) => (
    <label>
      {label}
      <Picker
        label={label}
        required={key !== 'project'}
        value={v[key] || ''}
        onChange={(id) => field(key, id)}
        options={options}
      />
    </label>
  )
  const roles = o.roles.map((r) => [r.id, r.title + ' · 直属第 ' + r.rank + ' 层'])
  async function save(remove) {
    if (!remove && !kind) return
    wait(true)
    const res = await act(
      remove
        ? { type: 'unlink', id: v.id }
        : admin
          ? { type: 'move', parent: v.source, id: v.target }
          : { ...v, type: 'link' },
      remove ? '已解除关系' : '关系已保存',
    )
    if (res) close()
    else wait(false)
  }
  return (
    <Modal name={v.id ? '编辑关系' : '新增关系'} close={close}>
      <ActionForm onSave={() => save(false)}>
        <div className="dialog-fields">
          <div className="twocol">
            {select('source', '发起角色', roles)}
            {select('target', '关联角色', [['', '选择角色'], ...roles.filter(([id]) => id !== v.source)])}
          </div>
          <div className="relation-options">
            {choices.map(([k, t]) => (
              <button
                key={k}
                type="button"
                className={v.kind === k ? 'selected' : ''}
                style={{ '--line-color': t.color }}
                onClick={() => field('kind', k)}
              >
                <i />
                {t.name}
              </button>
            ))}
          </div>
          {data.suspended && (
            <p className="danger">原关系已暂停。{data.suspended}保存后将改为当前选择的关系。</p>
          )}
          <p className="relationhint">
            {!kind
              ? '当前两位角色不能建立此方向的关系，可更换角色或解除原关系。'
              : admin
                ? target
                  ? '「' +
                    target.title +
                    '」的直属上级将由「' +
                    previous?.title +
                    '」改为「' +
                    source.title +
                    '」。'
                  : '每个角色只能有一位直属上级，由发起角色管理关联角色。'
                : (target
                    ? (kind === 'peer'
                        ? source.title + ' ↔ ' + target.title
                        : source.title + ' → ' + target.title) + '。'
                    : '') +
                  types[kind].hint +
                  ' 保留现有直属上级。'}
          </p>
          {target && source.rank === target.rank && <p>两位角色同层。项目授权不改变直属层级。</p>}
          {!admin && (
            <>
              {select('project', '生效范围', [['', '通用关系'], ...projects.map((p) => [p.id, p.name])])}
              {mismatch && <p className="issue">这个旧项目限定了负责人。请先在项目设置中切换为逐级派工。</p>}
              <label>
                有效期至（留空表示长期）
                <input
                  type="datetime-local"
                  value={localDate(v.until)}
                  onChange={(e) => field('until', stamp(e.target.value))}
                />
              </label>
            </>
          )}
        </div>
        <div className="actions">
          {v.id && (
            <button disabled={busy} type="button" className="danger" onClick={() => save(true)}>
              解除关系
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn primary"
            disabled={busy || !kind || !!mismatch || !target || v.source === v.target}
          >
            保存
          </button>
        </div>
      </ActionForm>
    </Modal>
  )
}
export function LayerBar({ o, projects, layer, setLayer, project, setProject, dept, setDept }) {
  const relationships = [
    ['', project ? '项目授权' : '直属层级'],
    ['all', '全部关系'],
    ['parent', '直属管理'],
    ...Object.entries(types).map(([k, t]) => [k, t.name]),
    ['voter', '决策席位'],
  ]
  const heads = o.roles.filter((r) => r.parent && o.roles.some((c) => c.parent === r.id))
  const departments = [
    ['', '全部部门'],
    ...heads.map((r) => {
      const name = departmentName(r)
      const duplicate = heads.some((x) => x !== r && departmentName(x) === name)
      return [r.id, duplicate ? name + '（' + r.title + '）' : name]
    }),
  ]
  const filters = [
    [layer, setLayer, relationships, '关系'],
    [dept, setDept, departments, '部门'],
  ]
  const active = filters.filter(([id]) => id)
  return (
    <div className="layers">
      <Picker
        label="项目筛选"
        value={project}
        onChange={setProject}
        options={[['', '全部项目'], ...projects.map((p) => [p.id, p.name])]}
        wide
      />
      <Popover.Root>
        <Popover.Trigger className="filter-toggle">
          <SlidersHorizontal size={15} />
          筛选{active.length > 0 && <b>{active.length}</b>}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={7} className="layer-anchor" collisionPadding={popupPadding(5)}>
            <Popover.Popup className="layer-panel">
              <Popover.Title className="between">
                组织筛选
                <button
                  className="textlink"
                  disabled={!active.length}
                  onClick={() => {
                    setDept('')
                    setLayer('')
                  }}
                >
                  重置
                </button>
              </Popover.Title>
              {filters.map(([id, set, opts, label]) => (
                <label key={label}>
                  {label}
                  <Picker label={label + '筛选'} value={id} options={opts} onChange={set} />
                </label>
              ))}
              <Popover.Close className="btn primary">完成</Popover.Close>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {active.map(([id, set, opts, label]) => (
        <button
          key={label}
          className="layer-chip"
          aria-label={'移除' + label + '筛选'}
          onClick={() => set('')}
        >
          {opts.find((x) => x[0] === id)?.[1]} ×
        </button>
      ))}
    </div>
  )
}
export function Relationships({ o, chosen, open, projects }) {
  const links = (o.links || []).filter((l) => [l.source, l.target].includes(chosen.id))
  return (
    <>
      <div className="divider" />
      <div className="between">
        <h3>
          协作关系 <em>{links.length}</em>
        </h3>
        <IconBtn
          title="添加协作关系"
          onClick={() => open('link', { source: chosen.id, kind: chosen.parent ? 'manage' : 'mentor' })}
        >
          <Plus />
        </IconBtn>
      </div>
      {!links.length && <p className="subtle">可跨部门添加项目、指导或审核关系。</p>}
      {links.map((l) => {
        const other = o.roles.find((r) => r.id === (l.source === chosen.id ? l.target : l.source))
        return (
          <button key={l.id} className="relRow" onClick={() => open('link', l)}>
            <span style={{ color: types[l.kind].color }}>{types[l.kind].name}</span>
            <span>{l.kind === 'peer' ? '↔' : l.source === chosen.id ? '→' : '←'}</span>
            <span>
              {other?.title}
              <small>
                {projects.find((p) => p.id === l.project)?.name || '通用'}
                {l.suspended && ' · 已暂停，' + l.suspended}
                {l.until ? ' · ' + (alive(l) ? fmt(l.until) + ' 到期' : '已过期') : ''}
              </small>
            </span>
            <ChevronRight />
          </button>
        )
      })}
    </>
  )
}
export function RelationEdge({
  id,
  sourceX: sx,
  sourceY: sy,
  targetX: tx,
  targetY: ty,
  markerEnd,
  data,
  style,
}) {
  const { line, shift, compact, open } = data
  const color = data.dispatch ? '#4659c2' : types[line.kind].color
  let path, xx, yy
  const dir = tx >= sx ? 1 : -1
  const { route, sourceHeight = 108, targetHeight = 108 } = data
  if (route) {
    path = roundedPath(route.points)
    xx = route.label?.x
    yy = route.label?.y
  } else if (compact) {
    sx += 120
    tx += 272
    sy -= 32
    const outer = Math.max(sx, tx) + 12 + shift
    path = `M ${sx} ${sy} C ${outer + 12} ${sy}, ${outer + 12} ${ty}, ${tx} ${ty}`
    xx = outer
    yy = (sy + ty) / 2
  } else if (Math.abs(ty - (sy - sourceHeight)) < 68) {
    ty += targetHeight
    const outer = Math.max(sy, ty) + 32 + Math.min(55, Math.abs(sx - tx) * 0.085) + shift
    xx = (sx + tx) / 2
    yy = 0.125 * (sy + ty) + 0.75 * outer
    path = `M ${sx} ${sy} C ${sx} ${outer}, ${tx} ${outer}, ${tx} ${ty}`
  } else {
    const down = ty > sy
    if (!down) {
      sy -= sourceHeight
      ty += targetHeight
    }
    const mid = (sy + ty) / 2 + shift
    path = `M ${sx} ${sy} C ${sx} ${mid}, ${tx} ${mid}, ${tx} ${ty}`
    xx = (sx + tx) / 2
    yy = (sy + ty) / 2 + shift * 0.75
  }
  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />
      {!compact && data.showLabel && xx != null && (
        <EdgeLabelRenderer>
          <button
            className="lineLabel nodrag nopan"
            style={{ color, transform: `translate(-50%,-50%) translate(${xx}px,${yy}px)` }}
            onClick={() => open('link', line)}
          >
            {types[line.kind].name}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
