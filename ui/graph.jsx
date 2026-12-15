import { LayerBar, Relationships, RelationEdge } from './matrix'
import { ActivityPanel, WorkBadge, workLabel } from './activity'
import { AuditNow } from './audit'
import { workByRole } from './work'
import { types as relationTypes, alive, inScope } from '../plugins/codex-council/lib/relations.mjs'
import React, { useState, useEffect, useMemo, useRef } from 'react'
import { ReactFlow, Handle, Position, BaseEdge, MarkerType, useNodesState } from '@xyflow/react'
import {
  Plus,
  Minus,
  Maximize,
  Network,
  Search,
  UsersRound,
  Settings2,
  Pencil,
  UserRoundPlus,
  ChevronRight,
  PanelRightOpen,
  PanelRightClose,
  BookOpen,
  Undo2,
  LockKeyhole,
  MousePointer2,
  GitBranch,
  Activity,
} from 'lucide-react'
import { Face, level, display, kind, modeName, IconBtn } from './common'
import '@xyflow/react/style.css'

const W = 198,
  H = 108
function layout(roles, fold, compact) {
  const children = new Map()
  for (const r of roles) {
    if (!children.has(r.parent)) children.set(r.parent, [])
    children.get(r.parent).push(r)
  }
  const layers = [[roles.find((r) => !r.parent)]]
  while (true) {
    const row = layers.at(-1).flatMap((r) => (fold.has(r.id) ? [] : children.get(r.id) || []))
    if (!row.length) break
    layers.push(row)
  }
  const poses = new Map()
  layers.forEach((row, i) => {
    const space = Math.max(W + 28, Math.min(360, ((layers[i + 1]?.length || 0) * (W + 28)) / row.length))
    row.forEach((r, n) => poses.set(r.id, { x: (n - (row.length - 1) / 2) * space, y: i * 208 }))
  })
  if (compact) {
    let index = 0
    function walk(r, depth) {
      poses.set(r.id, { x: depth * 36, y: index++ * 81 })
      if (!fold.has(r.id)) for (const child of children.get(r.id) || []) walk(child, depth + 1)
    }
    walk(layers[0][0], 0)
  }
  return { layers, poses, children }
}
function Role({ data }) {
  const { r, compact, work, chosen, over, count, fold, toggle } = data
  const current = work?.[0]
  return (
    <article
      className={'role ' + (compact ? 'compact ' : '') + (chosen ? 'chosen ' : '') + (over ? 'over ' : '')}
      data-role={r.title}
      data-state={current?.state}
      title={work?.map((x) => [workLabel(x), x.projectName, x.task].join(' · ')).join('\n')}
    >
      {r.parent && <Handle type="target" position={compact ? Position.Left : Position.Top} />}
      <div className="nodeinfo">
        <Face r={r} size={43} />
        <div className="short">
          <strong title={r.title}>{r.title}</strong>
          {!compact && (
            <div className={'nodetag ' + (!r.parent ? 'top' : r.voter ? 'vote' : '')}>
              {current ? <WorkBadge item={current} /> : kind(r)}
              {r.pinned && r.parent && <LockKeyhole size={11} />}
            </div>
          )}
        </div>
        {count > 0 && (
          <button
            type="button"
            className="fold nodrag"
            title={fold ? '展开下属' : '收起下属'}
            onClick={(e) => {
              e.stopPropagation()
              toggle(r.id)
            }}
          >
            {count}
            <ChevronRight size={11} style={{ transform: fold ? '' : 'rotate(90deg)' }} />
          </button>
        )}
      </div>
      {current ? (
        <div className="work-preview">
          {compact && <WorkBadge item={current} />}
          <span>{current.task}</span>
          {work.length > 1 && <b>+{work.length - 1}</b>}
        </div>
      ) : (
        <div className="model">
          <span>{display(r)}</span>
          <span className="effort">
            <b>
              <i />
              <i />
              <i />
            </b>
            {level[r.effort] || r.effort}
          </span>
        </div>
      )}
      <Handle type="source" position={Position.Bottom} />
    </article>
  )
}
const types = { role: Role }
function Branch({ id, sourceX: x, sourceY: y, targetX: tx, targetY: ty, style }) {
  return (
    <BaseEdge
      id={id}
      path={
        'M ' + x + ' ' + y + ' V ' + (ty - 8) + ' Q ' + x + ' ' + ty + ' ' + (x + 8) + ' ' + ty + ' H ' + tx
      }
      style={style}
    />
  )
}
const edgeTypes = { branch: Branch, relation: RelationEdge }
const fitOptions = { padding: '3.5%', maxZoom: 1.13 }
export default function Graph({ o, jobs, events, projects, act, open, online, nav }) {
  const [layer, setLayer] = useState(''),
    [dept, setDept] = useState(''),
    [project, setProject] = useState('')
  projects = [...projects, ...(o.bindings || []).map((x) => ({ ...x, name: x.name + '（待绑定）' }))]
  const p = projects.find((x) => x.id === project)
  const [compact, resize] = useState(innerWidth <= 580)
  useEffect(() => {
    function adapt() {
      resize(innerWidth <= 580)
      if (innerWidth <= 820) inspect(false)
    }
    window.addEventListener('resize', adapt)
    return () => window.removeEventListener('resize', adapt)
  }, [])
  const w = compact ? 272 : W,
    h = compact ? 64 : H
  const [selected, pick] = useState(o.roles[0].id),
    [panel, setPanel] = useState(null),
    [show, inspect] = useState(() => innerWidth > 820)
  const [over, setOver] = useState(null),
    [fold, setFold] = useState(new Set()),
    [query, search] = useState('')
  const [zoom, setZoom] = useState(1),
    [reset, refresh] = useState(0)
  const flow = useRef(null)
  const chosen = o.roles.find((r) => r.id === selected) || o.roles[0]
  const key = JSON.stringify(o.roles)
  const tree = useMemo(() => layout(o.roles, fold, compact), [key, fold, compact])
  const work = workByRole(o.roles, jobs, p?.id)
  const toggle = (id) =>
    setFold((old) => {
      const n = new Set(old)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const makeNodes = () =>
    o.roles
      .filter((r) => tree.poses.has(r.id))
      .map((r) => ({
        id: r.id,
        position: (!compact && r.pos) || tree.poses.get(r.id),
        type: 'role',
        width: w,
        height: h,
        ariaLabel: r.title,
        data: { r, compact, count: tree.children.get(r.id)?.length || 0, toggle, fold: fold.has(r.id) },
      }))
  const [nodes, setNodes, onChange] = useNodesState(makeNodes())
  useEffect(() => setNodes(makeNodes()), [tree, reset])
  const visibleLinks = (o.links || []).filter(
    (l) => alive(l) && (!p || inScope(l, p)) && (!layer || layer === l.kind),
  )
  const focus = new Set()
  if (p) {
    for (const id of work.keys()) focus.add(id)
    for (const id of [p.owner, p.manager, p.review]) focus.add(id)
    for (const l of visibleLinks)
      if (l.project || l.kind === 'manage') {
        focus.add(l.source)
        focus.add(l.target)
      }
    for (const j of jobs) if (j.project === p.id) for (const s of j.steps) focus.add(s.actor)
    for (const id of [...focus]) {
      const r = o.roles.find((x) => x.id === id)
      if (r?.parent) focus.add(r.parent)
    }
  }
  const deptIds = new Set()
  function include(id) {
    deptIds.add(id)
    for (const child of tree.children.get(id) || []) include(child.id)
  }
  if (dept && o.roles.some((r) => r.id === dept)) include(dept)
  const matches = (id) => (!deptIds.size || deptIds.has(id)) && (!p || focus.has(id))
  const groups = deptIds.size ? new Map([...work].filter(([id]) => matches(id))) : work
  const overview =
    panel === 'activity' || (panel === null && jobs.some((j) => ['running', 'stopping'].includes(j.status)))
  const inspecting = show && !overview
  const shown = visibleLinks.filter(
    (l) => tree.poses.has(l.source) && tree.poses.has(l.target) && (matches(l.source) || matches(l.target)),
  )
  const ends = new Set(shown.flatMap((l) => [l.source, l.target]))
  const selectedRole = (id) =>
    layer === 'voter'
      ? o.roles.some((r) => r.id === id && r.voter)
      : ends.has(id) || ((!layer || layer === 'parent') && matches(id))
  const painted = nodes.map((n) => ({
    className: selectedRole(n.id) ? '' : 'dimmed',
    ...n,
    ariaLabel: [n.data.r.title, ...(groups.get(n.id) || []).map(workLabel)].join(' · '),
    data: {
      ...n.data,
      chosen: inspecting && n.id === chosen.id,
      over: n.id === over,
      work: groups.get(n.id),
    },
  }))
  const edges = o.roles
    .filter((r) => r.parent && tree.poses.has(r.id))
    .map((r) => {
      const highlight = inspecting && (r.parent === chosen.id || r.id === chosen.id)
      return {
        id: r.id + '-edge',
        source: r.parent,
        target: r.id,
        type: compact ? 'branch' : 'smoothstep',
        reconnectable: 'source',
        style: {
          stroke: highlight ? '#38a590' : '#a8b8c4',
          strokeWidth: highlight ? 2.2 : 1.55,
          opacity: (!layer || layer === 'parent') && matches(r.id) ? 1 : 0.22,
        },
        pathOptions: { borderRadius: 13 },
        zIndex: highlight ? 1 : 0,
      }
    })
  const offsets = new Map()
  for (const line of shown) {
    const key = [line.source, line.target].sort().join('-')
    const n = offsets.get(key) || 0
    offsets.set(key, n + 1)
    const color = relationTypes[line.kind].color
    const highlighted = inspecting && [line.source, line.target].includes(chosen.id)
    edges.push({
      id: 'relation-' + line.id,
      source: line.source,
      target: line.target,
      type: 'relation',
      reconnectable: false,
      data: { line, open, compact, shift: n * 35, showLabel: highlighted || !!layer || shown.length < 6 },
      style: {
        stroke: color,
        strokeWidth: highlighted ? 2.6 : 2,
        strokeDasharray: '6 5',
        opacity: highlighted || !!layer ? 1 : 0.82,
      },
      markerEnd:
        line.kind === 'peer' ? undefined : { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
      zIndex: highlighted ? 3 : 2,
    })
  }
  function relation(source, target = '') {
    const kind = relationTypes[layer]
      ? layer
      : source === o.roles.find((r) => !r.parent)?.id
        ? 'mentor'
        : 'manage'
    const current =
      target &&
      o.links.find(
        (l) =>
          l.source === source && l.target === target && l.kind === kind && (l.project || '') === project,
      )
    open('link', current || { source, target, kind, project: project || null })
  }
  function select(id, center = false) {
    pick(id)
    setPanel('role')
    inspect(true)
    search('')
    if (center) {
      setFold(new Set())
      const point =
        (!compact && o.roles.find((r) => r.id === id).pos) ||
        layout(o.roles, new Set(), compact).poses.get(id)
      flow.current?.setCenter(point.x + w / 2, point.y + h / 2, { zoom: 1, duration: 350 })
    }
  }
  function target(node) {
    const center = { x: node.position.x + w / 2, y: node.position.y + h / 2 }
    return nodes.find(
      (n) =>
        n.id !== node.id &&
        Math.abs(n.position.x + w / 2 - center.x) < w * 0.48 &&
        Math.abs(n.position.y + h / 2 - center.y) < h * 0.53,
    )?.id
  }
  async function link({ source, target }) {
    if (!source || !target) return
    const ok = await act({ type: 'move', id: target, parent: source }, '已更改汇报关系')
    if (ok) {
      pick(target)
      setPanel('role')
      setFold((prev) => {
        const n = new Set(prev)
        n.delete(source)
        return n
      })
    }
    refresh((x) => x + 1)
  }
  const fit = () => flow.current?.fitView({ ...fitOptions, duration: 300 })
  function showActivity() {
    setPanel('activity')
    inspect(true)
    setTimeout(fit, 80)
  }
  const shape = JSON.stringify(o.roles.map((r) => [r.id, r.parent]))
  useEffect(() => {
    const t = setTimeout(fit, 90)
    return () => clearTimeout(t)
  }, [shape, compact])
  const auto = async () => {
    if (await act({ type: 'layout' })) {
      setFold(new Set())
      setTimeout(fit, 80)
    }
  }
  const undo = events.find(
    (e) =>
      !e.undone &&
      ((e.linkEdit && e.revision === o.rev) || (e.from && o.roles.some((r) => r.lastMove === e.id))),
  )
  const voters = o.roles.filter((r) => r.voter)
  const book = o.books?.[chosen.id]?.duty === chosen.duty ? o.books[chosen.id] : null
  const children = tree.children.get(chosen.id) || []
  return (
    <main className={'graph' + (online ? '' : ' offline')}>
      <section className="board">
        <div className="tools between">
          <div className="group">
            <div className="finder">
              <Search size={16} />
              <input
                aria-label="搜索角色"
                placeholder={`搜索 ${o.roles.length} 个角色`}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              {query && (
                <div className="results">
                  {o.roles
                    .filter((r) => r.title.includes(query))
                    .map((r) => (
                      <button key={r.id} onClick={() => select(r.id, true)}>
                        <Face r={r} size={26} />
                        {r.title}
                      </button>
                    ))}
                  {!o.roles.some((r) => r.title.includes(query)) && <p>未找到角色</p>}
                </div>
              )}
            </div>
            <button className="btn" onClick={compact ? fit : auto}>
              <Network />
              {compact ? '适应窗口' : '整理布局'}
            </button>
            <IconBtn
              title="撤销最近一次改线"
              disabled={!undo}
              onClick={() => act({ type: 'undo', id: undo.id }, '已撤销')}
            >
              <Undo2 />
            </IconBtn>
          </div>
          <div className="group">
            <button className="btn linkbtn" onClick={() => relation(chosen.id)}>
              <GitBranch />
              新增关系
            </button>
            <button className="btn" onClick={() => open('add', { parent: chosen.id })}>
              <UserRoundPlus />
              新增角色
            </button>
            {!show && (
              <IconBtn title="角色详情" onClick={() => select(chosen.id)}>
                <PanelRightOpen />
              </IconBtn>
            )}
          </div>
        </div>
        <div className="between graph-actions">
          <LayerBar {...{ o, projects, layer, setLayer, project, setProject, dept, setDept }} />
          <AuditNow {...{ o, jobs, act, nav, online }} />
        </div>
        <div className="stage">
          <ReactFlow
            key={String(compact)}
            edgeTypes={edgeTypes}
            nodes={painted}
            edges={edges}
            nodeTypes={types}
            onNodesChange={onChange}
            onInit={(x) => (flow.current = x)}
            onNodeClick={(_, n) => select(n.id)}
            onConnect={({ source, target }) => {
              if (layer === 'parent') link({ source, target })
              else relation(source, target)
            }}
            onEdgeClick={(_, edge) => {
              if (edge.data?.line) open('link', edge.data.line)
            }}
            onReconnect={(_, connection) => link(connection)}
            onNodeDrag={(_, node) => setOver(target(node))}
            onNodeDragStop={async (_, node) => {
              setOver(null)
              const parent = target(node)
              if (
                parent &&
                (relationTypes[layer] ||
                  (!layer && o.links.some((l) => l.kind === 'manage' && l.source === parent && alive(l))))
              ) {
                relation(parent, node.id)
                refresh((x) => x + 1)
              } else if (parent) await link({ source: parent, target: node.id })
              else if (compact || !(await act({ type: 'position', id: node.id, ...node.position })))
                refresh((x) => x + 1)
            }}
            onMove={(_, v) => setZoom(v.zoom)}
            minZoom={0.08}
            maxZoom={2}
            fitView
            fitViewOptions={fitOptions}
            deleteKeyCode={null}
            nodesConnectable
            elementsSelectable={false}
            zoomOnDoubleClick={false}
            onPaneClick={() => {
              search('')
              if (innerWidth <= 820) inspect(false)
            }}
            colorMode="light"
          ></ReactFlow>
        </div>
        <div className="foot between">
          <div className="zooms">
            <IconBtn title="缩小" onClick={() => flow.current.zoomOut()}>
              <Minus />
            </IconBtn>
            <button onClick={() => flow.current.zoomTo(1)}>{Math.round(zoom * 100)}%</button>
            <IconBtn title="放大" onClick={() => flow.current.zoomIn()}>
              <Plus />
            </IconBtn>
            <IconBtn title="适应窗口" onClick={fit}>
              <Maximize />
            </IconBtn>
          </div>
          {!show && (groups.size > 0 || !online) ? (
            <button className="btn activity-toggle" onClick={showActivity}>
              <Activity />
              {online ? '工作动态 · ' + groups.size + ' 人' : '离线 · 查看上次状态'}
            </button>
          ) : (
            <div className="hint">
              <MousePointer2 size={14} />
              {relationTypes[layer]
                ? '拖到关系发起人卡片上，或从发起人拉线'
                : '拖卡调整上级 · 拖到项目负责人可设协作'}
            </div>
          )}
        </div>
      </section>
      {show && (
        <aside className="inspector" key={overview ? 'activity' : chosen.id}>
          <div className="between inspector-head">
            <div className="inspector-tabs">
              <button aria-pressed={overview} onClick={showActivity}>
                工作动态 <b>{groups.size} 人</b>
              </button>
              <button aria-pressed={!overview} onClick={() => setPanel('role')}>
                角色详情
              </button>
            </div>
            <IconBtn
              title="收起详情"
              onClick={() => {
                inspect(false)
                setTimeout(fit, 80)
              }}
            >
              <PanelRightClose />
            </IconBtn>
          </div>
          {!online && <p className="offline-notice">连接已断开，显示上次同步的状态。</p>}
          {overview ? (
            <ActivityPanel roles={o.roles} groups={groups} select={select} online={online} />
          ) : (
            <>
              <div className="identity">
                <Face r={chosen} size={54} />
                <div>
                  <h2>{chosen.title}</h2>
                  <span>{kind(chosen)}</span>
                </div>
                <IconBtn title="编辑角色" onClick={() => open('edit', chosen)}>
                  <Pencil />
                </IconBtn>
              </div>
              <ActivityPanel groups={groups} selected={chosen.id} online={online} />
              <p className="duty">{chosen.duty}</p>
              <dl>
                <dt>模型</dt>
                <dd>{display(chosen)}</dd>
                <dt>推理档位</dt>
                <dd>{level[chosen.effort] || chosen.effort}</dd>
                <dt>直属上级</dt>
                <dd>{o.roles.find((r) => r.id === chosen.parent)?.title || '用户'}</dd>
              </dl>
              <button className="manual" onClick={() => open('book', chosen)}>
                <BookOpen />
                <span>
                  <b>岗位手册</b>
                  <small>
                    {book?.runs || 0} 次任务 · {book?.methods.length || 0} 条方法
                  </small>
                </span>
                <ChevronRight />
              </button>
              <Relationships {...{ o, chosen, open, projects }} />
              <div className="divider" />
              <div className="between">
                <h3>
                  直属下级 <em>{children.length}</em>
                </h3>
                <IconBtn title="添加下属" onClick={() => open('add', { parent: chosen.id })}>
                  <Plus />
                </IconBtn>
              </div>
              {children.length ? (
                children.map((r) => (
                  <button key={r.id} className="child" onClick={() => select(r.id, true)}>
                    <Face r={r} size={30} />
                    {r.title}
                    <ChevronRight />
                  </button>
                ))
              ) : (
                <p className="subtle">暂时没有下级</p>
              )}
              <div className="divider" />
              <div className="between">
                <h3>组织决策</h3>
                <IconBtn title="决策设置" onClick={() => open('policy')}>
                  <Settings2 />
                </IconBtn>
              </div>
              <div className="councilrow">
                <div className="faces">
                  {voters.slice(0, 5).map((r) => (
                    <Face key={r.id} r={r} size={29} />
                  ))}
                </div>
                {voters.length} 位决策者
              </div>
              <p className="subtle">
                {o.policy.mode === 'off'
                  ? '按需召开决策会议'
                  : `每完成 ${o.policy.every} 项任务复盘一次 · ${modeName[o.policy.mode]}`}
              </p>
              <button className="btn full" onClick={() => open('send', { kind: 'audit' })}>
                <UsersRound />
                发起组织讨论
              </button>
            </>
          )}
        </aside>
      )}
    </main>
  )
}
