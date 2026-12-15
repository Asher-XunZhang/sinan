import React, { useState, useRef, useEffect } from 'react'
import { MessagesSquare, Send, PanelLeft, Square, FileText } from 'lucide-react'
import { Face, phases, statuses, fmt, ConfirmButton } from './common'
import { request, headers } from './request'
import './dialogue.css'

const labels = {
  waiting: '等待该角色执行',
  sending: '正在送达',
  sent: '已送达',
  missed: '未送达',
  unknown: '送达未确认',
  thinking: '正在回复…',
  failed: '回复失败',
  answered: '已回复',
  canceled: '已取消',
}
const stage = (x) =>
  x?.phase === 'waiting' ? '等待' + (phases[x.waitingFor] || '执行') : phases[x?.phase] || '执行中'

function Records({ org, job, actor }) {
  const [result, show] = useState(null),
    [error, fail] = useState(''),
    [busy, setBusy] = useState(false)
  async function read() {
    setBusy(true)
    fail('')
    try {
      const res = await request('/api/dialogue', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ org, job, actor, cursor: result?.nextCursor }),
      })
      const data = await res.json()
      if (!res.ok) throw Error(data.error)
      show({ ...data, messages: [...data.messages, ...(result?.messages || [])] })
    } catch (e) {
      fail(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="thread-records">
      {(!result || result.nextCursor) && (
        <button className="textlink" onClick={read} disabled={busy}>
          <FileText />
          {busy ? '正在读取…' : result ? '更早的消息' : '查看 Codex 原始对话'}
        </button>
      )}
      {result && (
        <details open>
          <summary>原始对话 · {result.messages.length} 条</summary>
          {result.messages.map((m, i) => (
            <article key={i}>
              <b>{m.from}</b>
              <p>{m.text}</p>
            </article>
          ))}
        </details>
      )}
      {error && <p className="danger">{error}</p>}
    </div>
  )
}

function Conversation({ o, j, role, act, online, toggle, select }) {
  const [text, write] = useState(''),
    [mode, choose] = useState('ask'),
    [busy, wait] = useState(false)
  const actor = role.id,
    job = j?.id,
    live = j?.live?.find((x) => x.actor === actor)
  const active = j && ['running', 'queued'].includes(j.status)
  const order = mode === 'order',
    structure = mode === 'structure'
  const manager = o.roles.find((r) => r.id === actor)?.canManageOrg
  const canDirect =
    active && live?.phase !== 'reflect' && (!j.snapshot || j.snapshot.some((r) => r.id === actor))
  const messages = ((j || o).dialogue || []).filter((m) => m.actor === actor)
  const thinking = messages.some((m) => m.status === 'thinking')
  const session = j?.sessions?.find((x) => x.actor === actor)
  const feed = useRef()
  const entries = [
    ...(j?.steps || [])
      .filter((x) => x.actor === actor)
      .map((x) => ({ ...x, at: x.at || j.started || j.created })),
    ...(j?.updates || []).filter((x) => x.actor === actor),
    ...messages,
  ].sort((a, b) => a.at - b.at)
  useEffect(() => {
    const box = feed.current
    box.scrollTop = box.scrollHeight
  }, [entries.length, messages.at(-1)?.status])
  useEffect(() => {
    if (!text && ((order && !canDirect) || (structure && !manager))) choose('ask')
  }, [canDirect, manager, mode, text])
  const disabled = busy || !online || !text.trim() || (structure ? !manager : order ? !canDirect : thinking)
  async function send(e) {
    e.preventDefault()
    if (disabled) return
    wait(true)
    const ok = structure
      ? await act({ type: 'reorganize', actor, goal: text }, '已提交架构调整，校验通过后直接执行。')
      : await act({
          type: order ? 'directRole' : 'askRole',
          job,
          actor,
          text,
          turnId: order ? live?.turnId : undefined,
        })
    if (ok) write('')
    if (ok && structure) select(ok)
    wait(false)
  }
  return (
    <section className="conversation">
      <div className="chat-head">
        <button className="icon" aria-label="切换角色列表" onClick={toggle}>
          <PanelLeft />
        </button>
        <Face r={role} />
        <div>
          <h2>{role.title}</h2>
          <small>
            {live ? stage(live) : j ? statuses[j.status] : '独立对话'} · {role.model || 'Codex 默认'}
          </small>
        </div>
        {active && (
          <ConfirmButton
            className="btn destructive"
            question="结束整个任务？"
            onConfirm={() => act({ type: 'cancel', id: job }, '已请求停止任务')}
          >
            停止任务
          </ConfirmButton>
        )}
      </div>
      <div className="chat-feed" ref={feed} role="log" aria-label="对话内容">
        <div className="chat-width">
          {j ? (
            <div className="chat-goal">
              <small>
                {j.projectName || '组织复盘'} · {fmt(j.created)} · {j.id}
              </small>
              <p>{j.goal}</p>
            </div>
          ) : (
            <div className="chat-goal">
              <small>岗位职责</small>
              <p>{role.duty}</p>
            </div>
          )}
          {session && !j.study && <Records org={o.id} job={job} actor={actor} />}
          {!entries.length && !live && (
            <p className="chat-welcome">
              {j
                ? '该角色还没有任务记录。可以直接询问进展。'
                : '可以向' + role.title + '提问。要查看任务进展或下达指令，请先在左侧选择任务。'}
            </p>
          )}
          {entries.map((m, i) =>
            m.kind ? (
              <React.Fragment key={m.id}>
                <article className={'mine ' + m.kind}>
                  <small>
                    我 · {m.kind === 'order' ? '指令' : '询问'} · {fmt(m.at)}
                  </small>
                  <p>{m.text}</p>
                  <small>
                    {labels[m.status]}
                    {m.phase && ' · ' + phases[m.phase]}
                    {m.error && ' · ' + m.error}
                  </small>
                  {['waiting', 'thinking'].includes(m.status) && (
                    <button className="textlink" onClick={() => act({ type: 'withdraw', job, id: m.id })}>
                      <Square />
                      {m.status === 'thinking' ? '停止生成' : '撤回指令'}
                    </button>
                  )}
                </article>
                {m.reply && (
                  <article>
                    <b>{role.title}</b>
                    <p>{m.reply}</p>
                  </article>
                )}
              </React.Fragment>
            ) : (
              <article key={i}>
                <small>
                  {m.role || role.title} · {stage(m)}
                  {m.status ? ' · ' + statuses[m.status] : ''}
                </small>
                {m.task && <p className="task-note">{m.task}</p>}
                <p>{m.summary || m.text}</p>
                {m.assignments?.map((x, k) => (
                  <p key={k}>
                    {x.title}　{x.task}
                  </p>
                ))}
              </article>
            ),
          )}
          {live && (
            <p className="chat-running">
              {stage(live)} · {live.task || j.goal}
            </p>
          )}
        </div>
      </div>
      <div className="chat-bottom">
        <form className="chat-width" onSubmit={send}>
          <div className="chat-mode">
            <button type="button" aria-pressed={mode === 'ask'} onClick={() => choose('ask')}>
              询问
            </button>
            {(active || order) && (
              <button
                type="button"
                aria-pressed={order}
                disabled={!canDirect}
                onClick={() => choose('order')}
              >
                下达指令
              </button>
            )}
            {manager && (
              <button type="button" aria-pressed={structure} onClick={() => choose('structure')}>
                调整架构
              </button>
            )}
            <small>
              {!online
                ? '服务离线'
                : structure
                  ? '对整个组织生效，校验通过后直接执行'
                  : order
                    ? !canDirect
                      ? '当前阶段已结束，无法下达指令'
                      : live?.turnId
                        ? '直接送入当前执行轮次'
                        : '等该角色下一轮执行。若未再参与，指令不会送达。'
                    : '根据现有记录回答，保留当前安排'}
            </small>
          </div>
          <textarea
            rows={3}
            maxLength={4000}
            aria-label="消息内容"
            placeholder={
              structure
                ? '说明要调整的岗位、汇报关系或授权…'
                : order
                  ? '告诉' + role.title + '接下来怎么做…'
                  : '向' + role.title + '提问…'
            }
            value={text}
            disabled={busy}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey)) send(e)
            }}
          />
          <div className="between">
            <small>Ctrl / ⌘ + Enter 发送</small>
            <button className="btn primary" disabled={disabled}>
              <Send />
              {structure ? '提交架构调整' : order ? '发送指令' : '发送询问'}
            </button>
          </div>
        </form>
      </div>
    </section>
  )
}

export function Dialogue({ o, jobs, act, online, initial }) {
  const [scope, select] = useState(
    initial?.job ?? jobs.find((x) => x.status === 'running')?.id ?? jobs[0]?.id ?? '',
  )
  const [actor, pick] = useState(initial?.actor),
    [query, search] = useState('')
  const [show, expand] = useState(() => innerWidth > 720)
  const j = jobs.find((x) => x.id === scope)
  const roles = new Map((j?.snapshot || o.roles).map((r) => [r.id, r]))
  const participants = new Set()
  for (const entry of [
    ...(j?.live || []),
    ...(j?.sessions || []),
    ...(j?.steps || []),
    ...((j || o).dialogue || []),
  ]) {
    if (!entry.actor) continue
    participants.add(entry.actor)
    if (!roles.has(entry.actor) && j)
      roles.set(entry.actor, { id: entry.actor, title: entry.role, face: 0, model: entry.model })
  }
  function status(id) {
    const live = j?.live?.find((r) => r.actor === id)
    const last = (j || o).dialogue?.findLast((m) => m.actor === id)
    return live
      ? stage(live)
      : last
        ? labels[last.status]
        : participants.has(id)
          ? '已参与'
          : j
            ? '未参与'
            : '可对话'
  }
  const ordered = [...roles.values()].sort(
    (a, b) => Number(participants.has(b.id)) - Number(participants.has(a.id)),
  )
  const current = roles.get(actor) || ordered[0]
  useEffect(() => {
    if (current.id !== actor) pick(current.id)
  }, [current.id, actor])
  return (
    <main className={'dialogue' + (show ? ' expanded' : '')}>
      {show && (
        <aside className="chat-side">
          <div className="between">
            <h3>
              <MessagesSquare />
              角色对话
            </h3>
            <button className="icon" aria-label="收起角色列表" onClick={() => expand(false)}>
              <PanelLeft />
            </button>
          </div>
          <label>
            当前任务
            <select
              aria-label="当前任务"
              value={j?.id || ''}
              onChange={(e) => {
                select(e.target.value)
                pick(null)
                search('')
              }}
            >
              <option value="">不关联任务</option>
              {jobs.map((x) => (
                <option key={x.id} value={x.id}>
                  {statuses[x.status]} · {x.projectName || '复盘'} · {x.goal.slice(0, 60)} ·{' '}
                  {fmt(x.created)}
                </option>
              ))}
            </select>
          </label>
          <input
            aria-label="搜索对话角色"
            placeholder="搜索角色"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <div className="chat-roles">
            {ordered
              .filter((r) => r.title.includes(query.trim()))
              .map((r) => (
                <button
                  key={r.id}
                  aria-label={r.title}
                  aria-pressed={current.id === r.id}
                  onClick={() => {
                    pick(r.id)
                    if (innerWidth <= 720) expand(false)
                  }}
                >
                  <Face r={r} size={35} />
                  <span>
                    {r.title}
                    <small>{status(r.id)}</small>
                  </span>
                </button>
              ))}
            {!ordered.some((r) => r.title.includes(query.trim())) && <p>没有匹配的角色</p>}
          </div>
        </aside>
      )}
      <Conversation
        key={(j?.id || '') + current.id}
        {...{ o, j, role: current, act, online, select, toggle: () => expand(!show) }}
      />
    </main>
  )
}
