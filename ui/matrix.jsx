import React, { useState } from 'react'
import { BaseEdge, EdgeLabelRenderer } from '@xyflow/react'
import { GitBranch, Plus, ArrowRight, ChevronRight, SlidersHorizontal } from 'lucide-react'
import { alive, types, inScope } from '../plugins/codex-council/lib/relations.mjs'
import { ActionForm, IconBtn, Modal, fmt } from './common'

export const localDate = (n) =>
  n ? new Date(n - new Date(n).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
export const stamp = (s) => (s ? new Date(s).getTime() : null)
export function RelationshipForm({ o, projects, act, close, data }) {
  const [v, set] = useState({
    kind: 'manage',
    project: '',
    source: o.roles[0].id,
    target: '',
    until: null,
    ...data,
  })
  const [busy, wait] = useState(false)
  const field = (k, x) => set((old) => ({ ...old, [k]: x }))
  const admin = v.kind === 'parent'
  const chief = v.kind === 'manage' && !o.roles.find((r) => r.id === v.source)?.parent
  const restricted = projects.find((p) => p.id === v.project)?.manager
  const mismatch = v.kind === 'manage' && restricted && restricted !== v.source
  const select = (key, label, options) => (
    <label>
      {label}
      <select
        required={key !== 'project'}
        value={v[key] || ''}
        onChange={(e) => field(key, e.target.value)}
      >
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
  const roles = o.roles.map((r) => [r.id, r.title])
  async function save(remove) {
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
        <div className="twocol">
          {select('source', '发起角色', roles)}
          {select('target', '关联角色', [['', '选择角色'], ...roles.filter(([id]) => id !== v.source)])}
        </div>
        <div className="relation-options">
          {[
            ...Object.entries(types),
            ...(!v.id ? [['parent', { name: '直属管理', color: '#087967' }]] : []),
          ].map(([k, t]) => (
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
        <p className="relationhint">
          {admin ? '将替换关联角色原有的直属上级。' : types[v.kind].hint + ' 保留现有直属上级。'}
        </p>
        {!admin && (
          <>
            {select('project', '生效范围', [['', '通用关系'], ...projects.map((p) => [p.id, p.name])])}
            {chief && <p className="issue">CEO 默认统筹。请选择其他项目负责人。</p>}
            {!chief && mismatch && (
              <p className="issue">这个旧项目限定了负责人。请先在项目设置中切换为逐级派工。</p>
            )}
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
        <div className="actions">
          {v.id && (
            <button disabled={busy} type="button" className="danger" onClick={() => save(true)}>
              解除关系
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            取消
          </button>
          <button className="btn primary" disabled={busy || chief || !!mismatch || v.source === v.target}>
            保存
          </button>
        </div>
      </ActionForm>
    </Modal>
  )
}
export function LayerBar({ o, projects, layer, setLayer, project, setProject, dept, setDept }) {
  return (
    <div className="layers">
      <SlidersHorizontal size={15} />
      <select aria-label="关系筛选" value={layer} onChange={(e) => setLayer(e.target.value)}>
        <option value="">全部关系</option>
        <option value="parent">直属管理</option>
        {Object.entries(types).map(([k, t]) => (
          <option key={k} value={k}>
            {t.name}
          </option>
        ))}
        <option value="voter">决策席位</option>
      </select>
      <select aria-label="项目筛选" value={project} onChange={(e) => setProject(e.target.value)}>
        <option value="">全部项目</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <select aria-label="部门筛选" value={dept} onChange={(e) => setDept(e.target.value)}>
        <option value="">全部部门</option>
        {o.roles
          .filter((r) => r.parent && o.roles.some((c) => c.parent === r.id))
          .map((r) => (
            <option key={r.id} value={r.id}>
              {r.title}
            </option>
          ))}
      </select>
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
  const color = types[line.kind].color
  let path, xx, yy
  const dir = tx >= sx ? 1 : -1
  if (compact) {
    sx += 120
    tx += 272
    sy -= 32
    const outer = Math.max(sx, tx) + 12 + shift
    path = `M ${sx} ${sy} C ${outer + 12} ${sy}, ${outer + 12} ${ty}, ${tx} ${ty}`
    xx = outer
    yy = (sy + ty) / 2
  } else if (Math.abs(ty + 108 - sy) < 68) {
    ty += 108
    const outer = Math.max(sy, ty) + 32 + Math.min(55, Math.abs(sx - tx) * 0.085) + shift
    xx = (sx + tx) / 2
    yy = 0.125 * (sy + ty) + 0.75 * outer
    path = `M ${sx} ${sy} C ${sx} ${outer}, ${tx} ${outer}, ${tx} ${ty}`
  } else {
    const down = ty > sy
    if (!down) {
      sy -= 108
      ty += 108
    }
    const mid = (sy + ty) / 2 + shift
    path = `M ${sx} ${sy} C ${sx} ${mid}, ${tx} ${mid}, ${tx} ${ty}`
    xx = (sx + tx) / 2
    yy = (sy + ty) / 2 + shift * 0.75
  }
  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />
      {!compact && data.showLabel && (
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
