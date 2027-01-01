import { captionHeight } from './window-insets'
import { WorkerGroup } from './instances'
import { editorNames } from '../plugins/codex-council/lib/prompt-sections.mjs'
import { privileges } from './permissions'
import { LayerBar, Relationships, RelationEdge } from './matrix'
import { ActivityPanel, WorkBadge, workLabel } from './activity'
import { timingNames } from '../plugins/codex-council/lib/cadence.mjs'
import { AuditNow } from './audit'
import { ProjectOverview, projectOverview } from './project-threads'
import { workByRole } from './work'
import { types as relationTypes, alive, inScope } from '../plugins/codex-council/lib/relations.mjs'
import React, { useState, useEffect, useMemo, useRef } from 'react'
import {
  ReactFlow,
  Handle,
  Position,
  BaseEdge,
  getViewportForBounds,
  MarkerType,
  useNodesState,
} from '@xyflow/react'
import {
  Plus,
  MessagesSquare,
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
  Trash2,
  GitBranch,
  Activity,
} from 'lucide-react'
import { Face, level, display, kind, modeName, IconBtn } from './common'
import '@xyflow/react/style.css'

import { W, H, layout, roundedPath } from './graph-layout.mjs'
function Role({ data }) {
  const { r, compact, work, chosen, over, count, fold, toggle } = data
  const current = work?.[0]
  return (
    <article
      className={'role ' + (compact ? 'compact ' : '') + (chosen ? 'chosen ' : '') + (over ? 'over ' : '')}
      data-role={r.title}
      data-role-id={r.id}
      data-state={current?.state}
      title={work?.map((x) => [workLabel(x), x.projectName, x.task].join(' · ')).join('\n')}
    >
      {r.parent && <Handle type="target" position={compact ? Position.Left : Position.Top} />}
      {data.workers?.length ? (
        <WorkerGroup {...data} />
      ) : (
        <>
          <div className="nodeinfo">
            <Face r={r} size={43} />
            <div className="short">
              <strong title={r.title}>{r.title}</strong>
              {!compact && (
                <div className={'nodetag ' + (!r.parent ? 'top' : r.voter ? 'vote' : '')}>
                  {current ? <WorkBadge item={current} /> : kind(r) + ' · 第 ' + r.rank + ' 层'}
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
        </>
      )}
      <Handle type="source" position={Position.Bottom} />
    </article>
  )
}
const types = { role: Role }
function Branch({ id, sourceX: x, sourceY: y, targetX: tx, targetY: ty, style, data }) {
  const points = data.compact
    ? [
        [x - 118, y],
        [x - 118, ty],
        [tx, ty],
      ]
    : [
        [x, y],
        [x, data.bus],
        [tx, data.bus],
        [tx, ty],
      ]
  return <BaseEdge id={id} path={roundedPath(points)} style={style} />
}
const edgeTypes = { branch: Branch, relation: RelationEdge }
const fitOptions = { padding: '3.5%', maxZoom: 1.13 }
export default function Graph({
  scheme,
  o,
  jobs,
  pendingRequests,
  events,
  projects,
  act,
  open,
  online,
  nav,
  talk,
}) {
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
  const [menu, setMenu] = useState(null),
    [fold, setFold] = useState(new Set()),
    [query, search] = useState('')
  const [zoom, setZoom] = useState(1),
    [reset, refresh] = useState(0)
  const flow = useRef(null)
  const contextRole = menu?.rev === o.rev && o.roles.find((r) => r.id === menu.id)
  const [connecting, connect] = useState(null)
  const first =
    connecting?.org === o.id && connecting.rev === o.rev && o.roles.find((r) => r.id === connecting.id)
  useEffect(() => {
    if (!connecting) return
    if (!first) {
      connect(null)
      return
    }
    function cancel(e) {
      if (e.key === 'Escape') connect(null)
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [connecting, !!first])
  useEffect(() => {
    if (!menu) return
    const hide = (e) => {
      if (e.type === 'keydown' && e.key !== 'Escape') return
      if (e.type === 'blur' && e.target !== window) return
      if (e.type === 'pointerdown' && e.target.closest('.role-menu')) return
      setMenu(null)
    }
    const events = ['blur', 'keydown', 'resize', 'pointerdown', 'wheel']
    for (const name of events) window.addEventListener(name, hide, true)
    return () => {
      for (const name of events) window.removeEventListener(name, hide, true)
    }
  }, [menu])
  function contextMenu(e, n) {
    e.preventDefault()
    connect(null)
    setMenu({ id: n.id, rev: o.rev, x: e.clientX, y: e.clientY })
  }
  const chosen = o.roles.find((r) => r.id === selected) || o.roles[0]
  const key = JSON.stringify(o.roles)
  const workers = jobs
    .filter(
      (j) => j.org === o.id && ['running', 'stopping'].includes(j.status) && (!p || j.project === p.id),
    )
    .flatMap((job) =>
      (job.instances || []).map((worker) => ({
        worker,
        job,
        r: o.roles.find((r) => r.id === worker.actor),
      })),
    )
    .filter((x) => x.r)
  const workerIds = JSON.stringify(workers.map((x) => x.worker.id))
  const byRole = new Map()
  for (const entry of workers) {
    const id = entry.r.id
    if (!byRole.has(id)) byRole.set(id, [])
    byRole.get(id).push(entry)
  }
  const sizes = new Map(
    [...byRole].map(([id, group]) => [
      id,
      {
        width: compact ? w : group.length > 1 ? 360 : W,
        height: 48 + Math.ceil(group.length / (compact ? 1 : 2)) * 82,
      },
    ]),
  )
  // Reserve tracks for all active links. Filtering a layer must not move the tree.
  const work = workByRole(o.roles, jobs, p?.id)
  const links = (o.links || []).filter((l) => alive(l))
  const senders = new Map()
  for (const [target, items] of work) {
    const parent = o.roles.find((r) => r.id === target)?.parent
    for (const item of items) {
      const route = item.route || [],
        candidates = o.roles.filter((r) => r.title === route.at(-2))
      const from =
        item.assignedBy ||
        (route.at(-1) === o.roles.find((r) => r.id === target)?.title &&
          candidates.length === 1 &&
          candidates[0].id)
      if (!from || from === target || !o.roles.some((r) => r.id === from)) continue
      if (!senders.has(target)) senders.set(target, new Set())
      if (senders.get(target).has(from)) continue
      senders.get(target).add(from)
      if (from !== parent && !links.some((l) => l.source === from && l.target === target))
        links.push({ id: 'dispatch-' + from + '-' + target, source: from, target })
    }
  }
  const linkKey = JSON.stringify(links.map((l) => [l.id, l.source, l.target]))
  const tree = useMemo(
    () => layout(o.roles, fold, compact, sizes, links),
    [key, fold, compact, workerIds, linkKey],
  )
  const roleJob = (id) => work.get(id)?.[0]?.job || ''
  const threads = projectOverview(o, jobs, projects, pendingRequests).filter((g) => !p || g.id === p.id)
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
        position: (!workers.length && !compact && r.pos) || tree.poses.get(r.id),
        type: 'role',
        width: w,
        height: h,
        ...sizes.get(r.id),
        ariaLabel: r.title,
        data: { r, compact, count: tree.children.get(r.id)?.length || 0, toggle, fold: fold.has(r.id) },
      }))
  const [nodes, setNodes, onChange] = useNodesState(makeNodes())
  useEffect(() => setNodes(makeNodes()), [tree, reset])
  const visibleLinks = (o.links || []).filter(
    (l) => alive(l) && (!p || inScope(l, p)) && (!layer ? !!p : layer === 'all' || layer === l.kind),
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
  const activityLabel = workers.length
    ? groups.size +
      ' 岗 · ' +
      workers.filter((x) => groups.has(x.worker.actor) && !x.worker.ended).length +
      ' 实例'
    : groups.size + ' 人'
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
      : ends.has(id) || ((!layer || layer === 'all' || layer === 'parent') && matches(id))
  const chain = new Set()
  if (inspecting)
    for (let r = chosen; r && !chain.has(r.id); r = o.roles.find((x) => x.id === r.parent)) chain.add(r.id)
  const dispatchers = (inspecting && matches(chosen.id) && senders.get(chosen.id)) || new Set()
  const painted = nodes.map((n) => ({
    className: chain.has(n.id) || dispatchers.has(n.id) ? 'path-role' : selectedRole(n.id) ? '' : 'dimmed',
    ...n,
    zIndex: 5,
    ariaLabel: [n.data.r.title, ...(groups.get(n.id) || []).map(workLabel)].join(' · '),
    data: {
      ...n.data,
      chosen: inspecting && n.id === chosen.id,
      over: n.id === contextRole?.id || n.id === first?.id,
      work: byRole.has(n.id) ? undefined : groups.get(n.id),
      workers: byRole.get(n.id),
      talk,
    },
  }))
  const arranged =
    nodes.length === tree.poses.size &&
    nodes.every((n) => {
      const expected = tree.poses.get(n.id)
      return expected?.x === n.position.x && expected.y === n.position.y
    })
  const edges = o.roles
    .filter((r) => r.parent && tree.poses.has(r.id))
    .map((r) => {
      const highlight = chain.has(r.id)
      return {
        id: r.id + '-edge',
        source: r.parent,
        target: r.id,
        type: arranged ? 'branch' : 'smoothstep',
        data: { compact, bus: tree.boxes.get(r.parent)?.bus },
        reconnectable: false,
        style: {
          stroke: highlight ? '#38a590' : '#a8b8c4',
          strokeWidth: highlight ? 2.2 : 1.55,
          opacity:
            highlight || ((!layer || layer === 'all' || layer === 'parent') && matches(r.id)) ? 1 : 0.22,
        },
        pathOptions: { borderRadius: 13 },
        zIndex: 0,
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
      ariaLabel: relationTypes[line.kind].name,
      data: {
        line,
        open,
        compact,
        route: arranged ? tree.routes.get(line.id) : undefined,
        sourceHeight: tree.boxes.get(line.source)?.height,
        targetHeight: tree.boxes.get(line.target)?.height,
        shift: n * 35,
        showLabel: highlighted || !!layer || shown.length < 6,
      },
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
  function relation(from, to = '') {
    const role = (id) => o.roles.find((r) => r.id === id)
    const source = from,
      target = to
    const kind = relationTypes[layer]
      ? layer
      : target && role(source).rank === role(target).rank
        ? 'peer'
        : 'parent'
    const existing =
      target &&
      o.links.find(
        (l) =>
          l.kind === kind &&
          (l.project || '') === project &&
          ((l.source === source && l.target === target) ||
            (kind === 'peer' && l.target === source && l.source === target)),
      )
    open('link', existing || { source, target, kind, project: project || null })
  }
  for (const from of dispatchers) {
    if (from === chosen.parent || !tree.poses.has(from) || !tree.poses.has(chosen.id)) continue
    const existing = edges.find((e) => e.data?.line && e.source === from && e.target === chosen.id)
    if (existing) {
      existing.style.strokeWidth = 2.8
      continue
    }
    const id = 'dispatch-' + from + '-' + chosen.id
    const link = links.find((l) => l.source === from && l.target === chosen.id)
    const route = arranged && tree.routes.get(link?.id)
    edges.push({
      id,
      source: from,
      target: chosen.id,
      type: 'relation',
      data: {
        dispatch: true,
        compact,
        shift: 12,
        route,
        sourceHeight: tree.boxes.get(from)?.height,
        targetHeight: tree.boxes.get(chosen.id)?.height,
      },
      selectable: false,
      reconnectable: false,
      style: { stroke: '#4659c2', strokeDasharray: '5 4', strokeWidth: 2.8 },
      markerEnd: { type: MarkerType.ArrowClosed, color: '#4659c2' },
      zIndex: 4,
    })
  }
  function focusTeam(id) {
    if (!tree.children.get(id)?.length) return
    const team = new Set()
    function add(r) {
      team.add(r)
      for (const child of tree.children.get(r) || []) add(child.id)
    }
    add(id)
    setFold((old) => new Set([...old].filter((k) => !team.has(k))))
    setDept(id)
    if (compact) inspect(false)
    setTimeout(
      () =>
        flow.current?.fitView({
          ...fitOptions,
          nodes: [...team].map((id) => ({ id })),
          duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280,
        }),
      100,
    )
  }
  function select(id, center = false) {
    pick(id)
    setPanel('role')
    inspect(true)
    search('')
    if (center) {
      setFold(new Set())
      const point =
        (!compact && !workers.length && o.roles.find((r) => r.id === id).pos) ||
        layout(o.roles, new Set(), compact, sizes, links).poses.get(id)
      flow.current?.setCenter(
        point.x + (sizes.get(id)?.width || w) / 2,
        point.y + (sizes.get(id)?.height || h) / 2,
        { zoom: 1, duration: 350 },
      )
    }
  }
  const board = useRef(null),
    bounds = useRef(null)
  bounds.current = arranged ? tree.bounds : null
  function fit(immediate = false) {
    const viewport = board.current?.querySelector('.react-flow')
    const duration = immediate === true || matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280
    if (!bounds.current || !viewport?.clientWidth || !viewport.clientHeight)
      return flow.current?.fitView({ ...fitOptions, duration })
    const v = getViewportForBounds(
      bounds.current,
      viewport.clientWidth,
      viewport.clientHeight,
      0.08,
      fitOptions.maxZoom,
      fitOptions.padding,
    )
    return flow.current?.setViewport(v, { duration })
  }
  function showActivity() {
    setPanel('activity')
    inspect(true)
    setTimeout(fit, 80)
  }
  const shape = JSON.stringify(o.roles.map((r) => [r.id, r.parent]))
  useEffect(() => {
    const viewport = board.current?.querySelector('.react-flow')
    if (!viewport) return
    let frame
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => fit(true))
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(viewport)
    schedule()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [shape, compact, workerIds, linkKey])
  const auto = async () => {
    if (await act({ type: 'layout' })) {
      setFold(new Set())
      setTimeout(() => fit(true), 80)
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
  const office = o.promptOffice
  const editor = office?.editor && [office.specialist, ...o.roles].find((r) => r?.id === office.editor)
  return (
    <main className={'graph' + (online ? '' : ' offline')}>
      <section ref={board} className="board">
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
            {o.roles.length > 1 && (
              <button className="btn batch-trigger" onClick={() => open('batch', { group: 'graph' })}>
                多选
              </button>
            )}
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
          <LayerBar
            {...{
              o,
              projects,
              layer,
              setLayer,
              project,
              setProject,
              dept,
              setDept: (id) => {
                setDept(id)
                if (!id) setTimeout(fit, 80)
              },
            }}
          />
          <button
            className="btn office-entry"
            aria-label="系统提示词"
            title={editor ? editor.title + ' · 系统提示词' : '设置' + editorNames[o.template]}
            onClick={() => open('prompts')}
          >
            {editor ? <Face r={editor} size={22} /> : <BookOpen />}
            {editor && <span>{editor.title}</span>}系统提示词
          </button>
          <AuditNow {...{ o, jobs, act, nav, online }} />
        </div>
        <div className={'stage' + (first ? ' picking-role' : '')}>
          {first && (
            <div className="pick-role" role="status">
              <GitBranch size={16} />
              <span>已选「{first.title}」，请点击另一张角色卡</span>
              <button onClick={() => connect(null)}>取消</button>
            </div>
          )}
          {contextRole && (
            <div
              className="results role-menu"
              role="group"
              aria-label={contextRole.title + '的操作'}
              style={{
                left: Math.max(6, Math.min(menu.x, innerWidth - 206)),
                top: Math.max(6 + captionHeight(), Math.min(menu.y, innerHeight - 295)),
              }}
              onClick={() => setMenu(null)}
              onContextMenu={(e) => e.preventDefault()}
            >
              <strong>{contextRole.title}</strong>
              <button autoFocus onClick={() => talk(roleJob(contextRole.id), contextRole.id)}>
                <MessagesSquare />
                与角色对话
              </button>
              <button onClick={() => open('book', contextRole)}>
                <BookOpen />
                岗位手册
              </button>
              <button onClick={() => open('edit', contextRole)}>
                <Pencil />
                编辑角色
              </button>
              <button onClick={() => open('add', { parent: contextRole.id })}>
                <UserRoundPlus />
                添加下属
              </button>
              <button onClick={() => connect({ id: contextRole.id, rev: o.rev, org: o.id })}>
                <GitBranch />
                调整关系
              </button>
              {contextRole.parent && (
                <button className="danger" onClick={() => open('removeRole', contextRole)}>
                  <Trash2 />
                  删除角色
                </button>
              )}
            </div>
          )}
          <ReactFlow
            key={String(compact)}
            edgeTypes={edgeTypes}
            nodes={painted}
            edges={edges}
            nodeTypes={types}
            onNodesChange={onChange}
            onInit={(x) => (flow.current = x)}
            onNodeContextMenu={contextMenu}
            onNodeDoubleClick={(_, n) => {
              if (!first && n.data.r.parent) focusTeam(n.id)
            }}
            onNodeClick={(_, n) => {
              if (!first) return select(n.id)
              connect(null)
              if (n.id !== first.id) relation(first.id, n.id)
            }}
            onEdgeClick={(_, edge) => {
              connect(null)
              if (edge.data?.line) open('link', edge.data.line)
            }}
            onNodeDragStop={async (_, node) => {
              if (compact || !(await act({ type: 'position', id: node.id, ...node.position })))
                refresh((x) => x + 1)
            }}
            onMove={(_, v) => setZoom(v.zoom)}
            minZoom={0.08}
            maxZoom={2}
            fitView
            fitViewOptions={fitOptions}
            deleteKeyCode={null}
            nodesConnectable={false}
            elementsSelectable={false}
            zoomOnDoubleClick={false}
            onPaneClick={() => {
              connect(null)
              search('')
              if (innerWidth <= 820) inspect(false)
            }}
            forceColorMode={scheme}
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
              {online ? '工作动态 · ' + activityLabel : '离线 · 查看上次状态'}
            </button>
          ) : (
            <div className="hint">
              <MousePointer2 size={14} />
              左键移动卡片 · 右键打开角色菜单
            </div>
          )}
        </div>
      </section>
      {show && (
        <aside className="inspector" key={overview ? 'activity' : chosen.id}>
          <div className="between inspector-head">
            <div className="inspector-tabs">
              <button aria-pressed={overview} onClick={showActivity}>
                工作动态 <b>{activityLabel}</b>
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
            <>
              <ProjectOverview groups={threads} talk={talk} />
              <ActivityPanel roles={o.roles} groups={groups} select={select} online={online} />
            </>
          ) : (
            <>
              <div className="identity">
                <Face r={chosen} size={54} />
                <div>
                  <h2>{chosen.title}</h2>
                  <span>
                    {kind(chosen)} · 直属第 {chosen.rank} 层
                  </span>
                </div>
                <IconBtn title="编辑角色" onClick={() => open('edit', chosen)}>
                  <Pencil />
                </IconBtn>
              </div>
              {dispatchers.size > 0 && (
                <div className="dispatch-key">
                  本次派工 ·{' '}
                  {o.roles
                    .filter((r) => dispatchers.has(r.id))
                    .map((r) => r.title)
                    .join('、')}
                </div>
              )}
              {chosen.parent && children.length > 0 && (
                <button className="textlink" onClick={() => focusTeam(chosen.id)}>
                  聚焦团队
                </button>
              )}
              <ActivityPanel groups={groups} selected={chosen.id} online={online} talk={talk} />
              <p className="duty">{chosen.duty}</p>
              <button className="textlink" onClick={() => talk(roleJob(chosen.id), chosen.id)}>
                <MessagesSquare />
                与角色对话
              </button>
              <dl>
                <dt>模型</dt>
                <dd>{display(chosen)}</dd>
                <dt>推理档位</dt>
                <dd>{level[chosen.effort] || chosen.effort}</dd>
                <dt>直属上级</dt>
                <dd>{o.roles.find((r) => r.id === chosen.parent)?.title || '无'}</dd>
                {privileges.some(([key]) => chosen[key]) && (
                  <>
                    <dt>特殊权限</dt>
                    <dd>
                      {privileges
                        .filter(([key]) => chosen[key])
                        .map(([, name]) => name)
                        .join('、')}
                      {!chosen.parent && '（可授权）'}
                    </dd>
                  </>
                )}
              </dl>
              <button className="manual" onClick={() => open('book', chosen)}>
                <BookOpen />
                <span>
                  <b>岗位手册</b>
                  <small>
                    {book?.runs || 0} 次任务 · {book?.methods.length || 0} 项技能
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
                  : o.policy.timing
                    ? timingNames[o.policy.timing] +
                      ' · ' +
                      (o.autoStructure === false ? '手动采纳' : modeName[o.policy.mode])
                    : `每完成 ${o.policy.every} 项任务复盘一次 · ${o.autoStructure === false ? '手动采纳' : modeName[o.policy.mode]}`}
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
