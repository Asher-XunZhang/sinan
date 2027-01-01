import { popupPadding } from './window-insets'
import { repairLabel } from './common'
import React, { useMemo, useEffect, useRef, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { groupReceipt } from '../plugins/codex-council/lib/lineage.mjs'
import { History, Search, Trash2, X, ChevronLeft, ChevronRight, ChevronDown, Check } from 'lucide-react'
import { createPortal } from 'react-dom'
import { fmt, statuses } from './common'
import { request, headers } from './request'
import { ProjectScope } from './project-threads'
import { projectBuckets, findRecord } from './history.mjs'
import './history.css'

// Only the current selection and records actually seen in the list need backfilling.
export function useRecordTitles(org, rows, scope) {
  const [seen, mark] = useState(new Set())
  const [saved, save] = useState(new Map())
  const observer = useMemo(
    () =>
      new IntersectionObserver((entries) => {
        const visible = entries.filter((e) => e.isIntersecting).map((e) => e.target.dataset.value)
        if (visible.length)
          mark((prev) => (visible.every((id) => prev.has(id)) ? prev : new Set([...prev, ...visible])))
      }),
    [],
  )
  useEffect(() => () => observer.disconnect(), [observer])
  const observe = useMemo(
    () => (node) => {
      if (!node) return
      observer.observe(node)
      return () => observer.unobserve(node)
    },
    [observer],
  )
  const key = (id) => org + ':' + id
  const ids = rows
    .filter((row) => row.needsTitle && !saved.has(key(row.id)) && (scope === row.id || seen.has(row.id)))
    .slice(0, 10)
    .map((row) => row.id)
  const body = ids.length ? JSON.stringify({ org, ids }) : ''
  useEffect(() => {
    if (!body) return
    const control = new AbortController()
    const { signal } = control
    let timer,
      failures = 0,
      polls = 0
    async function load() {
      if (signal.aborted) return
      let data
      try {
        const res = await request('/api/titles', { method: 'POST', headers, body, signal })
        if (!res.ok) throw Error()
        data = await res.json()
        if (!Array.isArray(data.titles)) throw Error()
      } catch {
        // New static assets can load while an older service finishes an active task.
        // A missing endpoint is not a title result. Retry without marking these IDs done.
        if (!signal.aborted) timer = setTimeout(load, Math.min(30000, 1000 * 2 ** failures++))
        return
      }
      if (signal.aborted) return
      failures = 0
      const found = new Map(data.titles)
      if (data.pending) timer = setTimeout(load, ++polls < 65 ? 1100 : 30000)
      if (data.pending && !found.size) return
      save((prev) => {
        const next = new Map(prev)
        for (const id of ids) if (!data.pending || found.has(id)) next.set(key(id), found.get(id))
        return next
      })
    }
    timer = setTimeout(load, 160)
    return () => {
      clearTimeout(timer)
      control.abort()
    }
  }, [body])
  return {
    observe,
    records: rows.map((row) => {
      const title = row.needsTitle && saved.get(key(row.id))
      return title ? { ...row, title } : row
    }),
  }
}

export function recordLabel(row) {
  const { job, messages, at } = row
  return (
    (job
      ? (row.preparation?.label || repairLabel(job) || job.waitingReason || statuses[job.status]) +
        (row.executions.length > 1 ? ' · ' + row.executions.length + ' 次执行' : '') +
        ' · ' +
        (job.projectName || '复盘')
      : '对话 · ' + messages[0].role) +
    ' · ' +
    fmt(at)
  )
}

function clearDrafts(org, id) {
  try {
    const prefix = 'sinan:compose:' + JSON.stringify([org, id === 'legacy' ? null : id]).slice(0, -1) + ','
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(prefix)) sessionStorage.removeItem(key)
  } catch {
    /* Private browsing can disable storage. */
  }
}

export function DeleteRecord({ row, org, act, done, compact }) {
  const [asking, set] = useState(false),
    [busy, wait] = useState(false)
  const modal = useRef(null)
  const { job, messages, id, title, executions = job ? [job] : [], chat = [] } = row
  const grouped = executions.length > 1 || (job && chat.length > 0)
  const name = job ? '删除任务' : '删除对话'
  const blocked =
    row.preparation?.waiting ||
    row.items?.some((x) => x.preparation?.waiting) ||
    executions.some((j) => !['done', 'failed', 'blocked', 'canceled'].includes(j.status))
      ? '请先结束任务'
      : messages.some((m) => ['thinking', 'confirming', 'sending', 'waiting'].includes(m.status))
        ? '请先处理待确认或执行中的消息'
        : ''
  useEffect(() => {
    if (!asking) return
    const el = modal.current
    el.showModal()
    return () => el.close()
  }, [asking])
  async function remove() {
    wait(true)
    const ok = await act(
      {
        ...(row.items
          ? { type: 'deleteThread', id, receipt: asking }
          : { type: 'deleteJob', id, last: asking.last }),
        confirm: true,
      },
      job ? '任务已删除' : '对话已删除',
    )
    if (ok) {
      for (const part of row.items || [row]) clearDrafts(org, part.id)
      done?.(id)
    }
    wait(false)
    set(false)
  }
  return (
    <>
      <button
        type="button"
        className={compact ? 'icon history-trash' : 'textlink history-delete'}
        aria-label={name}
        disabled={!!blocked}
        title={blocked || name}
        onClick={() => set(row.items ? groupReceipt(row) : { last: messages.at(-1)?.id || '' })}
      >
        <Trash2 />
        {!compact && name}
      </button>
      {asking &&
        createPortal(
          <dialog
            ref={modal}
            className="record-dialog delete-dialog"
            aria-label={name}
            onCancel={() => set(false)}
          >
            <h2>{name}？</h2>
            <div className="dialog-fields">
              <strong>{title}</strong>
              <p>
                {grouped
                  ? '将删除这段会话、其中的 ' + executions.length + ' 次执行记录和所有关联的角色消息。'
                  : job
                    ? '此任务、执行记录和关联的角色对话将从司南中删除。'
                    : id === 'legacy'
                      ? '将删除早期未分组的全部独立对话。'
                      : '将删除本次独立对话中所有角色的消息，保留已创建的任务。'}
                此操作无法撤销。组织规则、岗位手册、决议、项目文件和各 Agent 的原始会话保留。
              </p>
            </div>
            <div className="actions">
              <button className="btn" onClick={() => set(false)} disabled={busy}>
                取消
              </button>
              <button className="btn destructive" disabled={!!blocked || busy} onClick={remove}>
                确认{name}
              </button>
            </div>
          </dialog>,
          document.body,
        )}
    </>
  )
}

export function HistoryLabel({ onOpen }) {
  return (
    <div className="history-label">
      <span>任务与对话</span>
      <button
        className="textlink"
        title="搜索历史任务、对话与消息正文"
        aria-haspopup="dialog"
        onClick={onOpen}
      >
        <History />
        历史检索
      </button>
    </div>
  )
}

const size = 8
export function HistoryBrowser({
  initial,
  rows,
  observe,
  scope,
  org,
  act,
  select,
  done,
  close,
  automatic,
  showAuto,
  toggleAuto,
  projects,
  requests,
}) {
  const [filter, setFilter] = useState('全部'),
    [q, setQ] = useState(initial?.query || ''),
    [page, to] = useState(1)
  const dialog = useRef(null),
    list = useRef(null),
    input = useRef(null)
  useEffect(() => {
    const el = dialog.current
    el.showModal()
    input.current.focus()
    return () => el.close()
  }, [])
  const [project, chooseProject] = useState(initial?.project || '')
  const groups = projectBuckets(rows, projects, requests)
  const selected = groups.find((g) => g.id === project)
  const scoped = new Map(selected?.entries.map((e) => [e.row.id, e]))
  const results = []
  for (const row of rows) {
    if (selected && !scoped.has(row.id)) continue
    if (filter !== '全部' && !!row.job !== (filter === '任务')) continue
    const hit = findRecord(row, q)
    if (hit) results.push({ row, hit })
  }
  const pages = Math.max(1, Math.ceil(results.length / size)),
    current = Math.min(page, pages)
  useEffect(() => {
    list.current.scrollTop = 0
    to(current)
  }, [current, filter, q, project])
  function open({ row, hit }) {
    close()
    select(hit.scope || scoped.get(row.id)?.target?.id || row.id, hit.actor, hit.entry)
  }
  return createPortal(
    <dialog
      className="record-dialog history-browser"
      ref={dialog}
      aria-label="历史检索"
      onCancel={close}
      onMouseDown={(e) => {
        if (e.target === dialog.current) {
          const b = e.target.getBoundingClientRect()
          if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
            close()
        }
      }}
    >
      <div className="between">
        <h2>历史检索</h2>
        <button className="icon" aria-label="关闭" onClick={close}>
          <X />
        </button>
      </div>
      <div className="history-query">
        <Search />
        <input
          type="search"
          ref={input}
          aria-label="搜索任务与对话"
          placeholder="搜索任务、项目、角色或消息"
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            to(1)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && results.length) open(results[0])
            if (e.key === 'Escape' && q) {
              e.preventDefault()
              setQ('')
              to(1)
            }
          }}
        />
      </div>
      <ProjectScope
        groups={groups}
        selected={selected}
        count={rows.length}
        container={dialog}
        onChange={(id) => {
          chooseProject(id)
          to(1)
        }}
      />
      <div className="between history-controls">
        <div role="group" aria-label="筛选记录">
          {['全部', '任务', '对话'].map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              onClick={() => {
                setFilter(f)
                to(1)
              }}
            >
              {f}
            </button>
          ))}
        </div>
        {automatic ? (
          <label className="inline">
            <input
              type="checkbox"
              checked={showAuto}
              onChange={(e) => {
                toggleAuto(e.target.checked)
                to(1)
              }}
            />
            显示自动会话（{automatic}）
          </label>
        ) : (
          <span>最近活跃优先</span>
        )}
      </div>
      <div className="history-results" ref={list}>
        {!results.length && <p>{q ? '没有找到匹配记录，试试其他关键词。' : '暂无记录'}</p>}
        {results.slice((current - 1) * size, current * size).map(({ row, hit }) => (
          <div
            key={row.id}
            className={'history-result' + (scope === row.id ? ' selected' : '')}
            data-id={row.id}
            ref={row.needsTitle ? observe : undefined}
            data-value={row.id}
          >
            <button
              className="history-open"
              aria-current={scope === row.id || undefined}
              onClick={() => open({ row, hit })}
            >
              <span>{row.title}</span>
              {hit.clip && (
                <small>
                  {hit.role && hit.role + ' · '}
                  {hit.clip}
                </small>
              )}
              <small>{recordLabel(row)}</small>
            </button>
            <DeleteRecord key={row.messages.at(-1)?.id} {...{ row, act, org, done }} compact />
          </div>
        ))}
      </div>
      <div className="between history-footer">
        <span role="status">共 {results.length} 条</span>
        <div>
          <button
            className="icon"
            aria-label="上一页"
            disabled={current === 1}
            onClick={() => to(current - 1)}
          >
            <ChevronLeft />
          </button>
          <form
            key={current}
            onSubmit={(e) => {
              e.preventDefault()
              to(Math.max(1, Math.min(pages, Number(e.currentTarget.elements.page.value) || 1)))
            }}
          >
            <input
              name="page"
              aria-label="跳转页码"
              type="number"
              min="1"
              max={pages}
              defaultValue={current}
            />{' '}
            / {pages}
          </form>
          <button
            className="icon"
            aria-label="下一页"
            disabled={current === pages}
            onClick={() => to(current + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}

// A popup of sibling buttons keeps deletion independent from selection.
export function HistoryPicker({ rows, selected, select, observe, act, org, done, scope }) {
  const [open, show] = useState(false)
  const list = useRef(null)
  function navigate(e) {
    const delta = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!delta) return
    const buttons = [...list.current.querySelectorAll('.history-open')]
    const current = e.target.closest('.history-result')?.querySelector('.history-open')
    const index = buttons.indexOf(current)
    buttons[(index + delta + buttons.length) % buttons.length]?.focus()
    e.preventDefault()
  }
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && document.querySelector('dialog.delete-dialog[open]')) return
        show(next)
      }}
    >
      <Popover.Trigger
        type="button"
        className="picker"
        aria-label="当前任务"
        data-value={selected?.id || scope}
        title={selected?.title || '新对话'}
        disabled={!rows.length}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            show(true)
          }
        }}
      >
        <span>{selected?.title || '新对话'}</span>
        <ChevronDown />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="picker-layer" sideOffset={5} align="start" collisionPadding={popupPadding()}>
          <Popover.Popup className="picker-popup wide" aria-label="切换会话">
            <div ref={list} className="picker-list history-menu" onKeyDown={navigate}>
              {rows.map((row) => {
                const current = row.id === selected?.id
                return (
                  <div
                    key={row.id}
                    className={'history-result' + (current ? ' selected' : '')}
                    data-id={row.id}
                  >
                    <button
                      className="history-open picker-item"
                      type="button"
                      ref={row.needsTitle ? observe : undefined}
                      data-value={row.id}
                      aria-current={current || undefined}
                      onClick={() => {
                        select(row.id)
                        show(false)
                      }}
                    >
                      <span className="picker-mark">{current && <Check />}</span>
                      <span className="picker-caption">
                        <span className="picker-label">{row.title}</span>
                        <small>{recordLabel(row)}</small>
                      </span>
                    </button>
                    <DeleteRecord {...{ row, act, org, done }} compact />
                  </div>
                )
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
