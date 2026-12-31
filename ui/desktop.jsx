import React, { useState, useEffect } from 'react'
import {
  ChevronRight,
  PictureInPicture2,
  Maximize2,
  Minus,
  Search,
  MessagesSquare,
  ArrowUp,
  ChevronDown,
  Users,
  ListTree,
  PanelTop,
} from 'lucide-react'
import { DeleteRecord, HistoryLabel, recordLabel } from './history'
import { MiniCompass } from './mini-compass'
import { ProjectScope } from './project-threads'
import { projectBuckets, findRecord } from './history.mjs'
import { Face, IconBtn, statuses } from './common'
import './desktop.css'
export const desktop = window.sinanDesktop

export function DesktopTools({ o, rows, count, online }) {
  useEffect(() => {
    if (!desktop) return
    desktop.report({ name: o.name, org: o.id, online, count, rows })
  }, [o, rows, count, online])
  if (!desktop) return null
  return (
    <>
      {!online && (
        <button className="textlink" onClick={() => desktop.retry()}>
          重连
        </button>
      )}
      <IconBtn title="打开悬浮窗" onClick={() => desktop.mode('float')}>
        <PictureInPicture2 />
      </IconBtn>
    </>
  )
}

export function TrayPanel() {
  const [data, set] = useState(null)
  const box = React.useRef(null)
  useEffect(() => {
    const remove = desktop.onCommand(set)
    desktop.panel('ready')
    return remove
  }, [])
  React.useLayoutEffect(() => {
    if (!data) return
    const root = box.current
    const update = () =>
      desktop.panel(root.offsetHeight + root.children[1].scrollHeight - root.children[1].clientHeight)
    update()
  }, [data])
  if (!data) return null
  return (
    <main className="tray-panel" ref={box} aria-label="司南菜单栏">
      <div className="tray-brand">
        <img src="/compass.svg" alt="" />
        <strong>司南</strong>
        <span>
          {data.name}
          {!data.online && ' · 离线'}
        </span>
      </div>
      <div className="tray-scroll">
        {['pending', 'running', 'recent'].map((section, i) => {
          const rows = data.rows.filter((row) => row.section === section)
          if (!rows.length && section !== 'recent') return null
          return (
            <section key={section} aria-label={['需要你确认', '执行中', '最近对话'][i]}>
              <h3>{['需要你确认', '执行中', '最近对话'][i]}</h3>
              {!rows.length && <p>暂无最近对话</p>}
              {rows.map((row) => (
                <button
                  key={row.key}
                  className="tray-card"
                  data-kind={section}
                  onClick={() => desktop.panel(row.key)}
                  title={row.title}
                >
                  <Face r={row} size={32} />
                  <span>
                    <strong>{row.title}</strong>
                    <small>
                      {row.role} ·{' '}
                      {section === 'pending'
                        ? row.total > 1
                          ? row.total + ' 项待确认'
                          : '待确认'
                        : section === 'running'
                          ? '执行中'
                          : statuses[row.status] ||
                            { answered: '已回复', failed: '失败', sent: '已送达' }[row.status] ||
                            '对话'}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </section>
          )
        })}
      </div>
      <div className="tray-foot">
        <button onClick={() => desktop.panel('float')}>
          <PictureInPicture2 />
          悬浮窗
        </button>
        <button className="btn primary" onClick={() => desktop.panel('main')}>
          <PanelTop />
          主窗口
        </button>
      </div>
    </main>
  )
}

function Badge({ count }) {
  return count > 0 ? (
    <span className="float-badge" aria-label={count + ' 项待决策'}>
      {count > 99 ? '99+' : count}
    </span>
  ) : null
}
export function FloatBar({
  mode,
  mini,
  count,
  role,
  tree,
  recent,
  title,
  uploads,
  writer,
  drafts,
  send,
  disabled,
  online,
}) {
  const chat = () => desktop.mode(mode === 'chat' ? 'float' : 'chat')
  const tool = (label, icon, action, active) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      className="float-round"
      onClick={action}
    >
      {icon}
    </button>
  )
  if (mode === 'mini') return <MiniCompass {...mini} {...{ desktop, count, online }} />
  return (
    <div className="float-top">
      <form className="float-compose" onSubmit={send} {...uploads.handlers}>
        <button
          className="float-role"
          type="button"
          aria-label="选择收件人"
          title={role.title}
          aria-expanded={mode === 'tree' && !recent}
          onClick={() => tree(false)}
        >
          {role.id.startsWith('@') ? <Users /> : <Face r={role} size={28} />}
          <span>{role.title}</span>
          <ChevronDown />
        </button>
        <div className="float-field">
          {uploads.chips}
          {drafts}
          {writer}
        </div>
        {uploads.button}
        <button className="float-send" type="submit" disabled={disabled} aria-label="发送" title="发送">
          <ArrowUp />
        </button>
      </form>
      <div className="float-actions">
        {tool(
          '对话树',
          <>
            <ListTree />
            <Badge count={count} />
          </>,
          () => tree(true),
          mode === 'tree' && recent,
        )}
        {tool('查看当前对话', <MessagesSquare />, chat, mode === 'chat')}
        {tool('返回主窗口', <Maximize2 />, () => desktop.mode('main'))}
        {tool('收起悬浮窗', <Minus />, () => desktop.mode('mini'))}
      </div>
      {mode === 'float' && (
        <button className="float-topic" title={title} onClick={chat}>
          <MessagesSquare />
          <span>
            {title}
            {online && mini?.running > 0 ? ' · ' + mini.running + ' 项执行中' : ''}
          </span>
          <ChevronRight />
        </button>
      )}
      {!online && (
        <button className="float-topic" onClick={() => desktop.retry()}>
          服务离线 · 重连
        </button>
      )}
    </div>
  )
}

function members(row, o) {
  const active = new Set(row.messages.map((m) => m.actor))
  for (const j of row.executions) {
    for (const entry of [...j.steps, ...(j.instances || []), ...(j.sessions || []), ...(j.live || [])])
      active.add(entry.actor)
  }
  const members = (row.job?.snapshot || o.roles).filter((r) => active.has(r.id))
  const byId = new Map(members.map((r) => [r.id, r]))
  return members.map((r) => {
    let parent = byId.get(r.parent),
      depth = 0
    while (parent && depth < 4) {
      depth++
      parent = byId.get(parent.parent)
    }
    return { ...r, depth }
  })
}
export function Recent({
  openHistory,
  rows,
  o,
  projects,
  requests,
  groupId,
  select,
  observe,
  act,
  done,
  status,
  current,
}) {
  const [query, search] = useState('')
  const [project, filter] = useState('')
  const [expanded, toggle] = useState(groupId)
  const groups = projectBuckets(rows, projects, requests)
  const selected = groups.find((g) => g.id === project)
  const browse = () => openHistory({ project: selected?.id, query })
  const targetByRow = new Map(selected?.entries.map((e) => [e.row.id, e.target?.id]))
  const matches = (selected?.entries.map((e) => e.row) || rows).filter((row) => findRecord(row, query))
  return (
    <>
      <HistoryLabel onOpen={browse} />
      <label className="desk-search">
        <Search size={16} />
        <input
          value={query}
          placeholder="搜索对话、角色或项目"
          aria-label="搜索最近对话"
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) browse()
          }}
        />
      </label>
      <ProjectScope groups={groups} selected={selected} count={rows.length} onChange={filter} />
      <section className="desk-recent" aria-label="最近对话">
        {matches.map((row) => {
          const chosen = groupId === row.id
          const id = targetByRow.get(row.id) || row.job?.id || row.id
          const list = members(row, o)
          const show = expanded === row.id && !!list.length
          return (
            <div key={row.id} ref={observe} data-value={row.id}>
              <div className="desk-item" data-selected={chosen}>
                <button
                  disabled={!list.length}
                  aria-expanded={show}
                  aria-label={(show ? '收起' : '展开') + row.title}
                  onClick={() => toggle(show ? null : row.id)}
                >
                  <ChevronRight size={14} />
                </button>
                <button
                  title={row.title}
                  aria-pressed={chosen}
                  onClick={() => {
                    toggle(row.id)
                    select(id, row.messages[0]?.actor || list[0]?.id)
                  }}
                >
                  <b>{row.title}</b>
                  <small>{recordLabel(row)}</small>
                </button>
                <DeleteRecord compact org={o.id} {...{ row, act, done }} />
              </div>
              {show &&
                list.map((r) => (
                  <button
                    className="desk-member"
                    style={{ paddingLeft: 8 + r.depth * 12 }}
                    key={r.id}
                    aria-pressed={chosen && current.id === r.id}
                    onClick={() => select(id, r.id)}
                  >
                    <Face r={r} size={24} />
                    <span title={r.title}>{r.title}</span>
                    <span className="role-indicator">{status(r.id, chosen ? undefined : row)}</span>
                  </button>
                ))}
            </div>
          )
        })}
        {!matches.length && <p>{query ? '没有匹配的对话' : '从新对话开始，或按角色查找成员。'}</p>}
      </section>
    </>
  )
}
