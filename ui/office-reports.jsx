import React, { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, MessageSquare, Search, X } from 'lucide-react'
import { displayTitle, titleSource } from '../plugins/codex-council/lib/titles.mjs'
import { decisionFacts, voteLabel } from '../plugins/codex-council/lib/decision.mjs'
import { IconBtn, fmt, statuses } from './common'
import { studyConclusion, decisionState } from './coordination'
import { stageLabel, taskSummary, LiveProgress } from './task-facts'
import { findRecord } from './history.mjs'
import { Picker } from './picker'
import './office-reports.css'

const size = 12
const labels = {
  decision: '待决策',
  active: '进行中',
  waiting: '等待中',
  blocked: '受阻',
  done: '已完成',
  canceled: '已取消',
  chat: '对话',
}

function preview(j, e, o) {
  if (j.status === 'queued') return j.waitingReason || '等待调度'
  if (j.status === 'running')
    return (
      j.live
        ?.map((x) => [x.branch && '分支 ' + x.branch, x.role, stageLabel(x)].filter(Boolean).join(' · '))
        .join('，') || (j.reflectionCount ? '正在归档会话' : j.study ? '读取选中对话' : '正在协调')
    )
  if (j.message) return j.message
  const facts = decisionFacts(e)
  if (j.study || facts)
    return [
      facts && voteLabel(facts),
      e && decisionState(e, o),
      j.study ? studyConclusion(j, e, o) : e.message,
    ]
      .filter(Boolean)
      .join(' · ')
  return j.steps?.findLast((x) => x.phase === 'report')?.summary || j.assignment?.toTitle || j.source
}

// Rank conversation groups, never mutate their chronological execution history.
export function reports(groups, o, events, query) {
  const decisions = new Map()
  for (const e of events) if (!decisions.has(e.job)) decisions.set(e.job, e)
  const rows = new Map()
  for (const g of groups) {
    for (const { row, state, target: j, preparation } of g.entries) {
      const kind = state !== 'idle' ? state : preparation?.status || j?.status || 'chat'
      const hidden = row.automatic && kind !== 'decision'
      const text =
        preparation?.detail || (j ? preview(j, decisions.get(j.id), o) : row.chat.at(-1)?.reply) || ''
      // Use the opening paragraph, without requesting a model-generated brief for each row.
      const note = String(text)
        .trim()
        .slice(0, 300)
        .replace(/^#{1,6} .{1,24}\n+/, '')
        .split(/\n\s*\n/)[0]
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[*#`>]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
      const project = (g.id === '@organization' ? j?.projectName : '') || g.name
      const match =
        !query || [project, note, j?.source, row.title].some((s) => s?.toLowerCase().includes(query))
          ? {}
          : findRecord(row, query)
      if (!match) continue
      const hit = match.scope && row.executions.find((x) => x.id === match.scope)
      const rank = { decision: 0, active: 1, waiting: 2 }[kind] ?? 3
      const existing = rows.get(row.id)
      if (
        existing &&
        (existing.rank < rank || (existing.rank === rank && existing.j?.created >= j?.created))
      )
        continue
      rows.set(row.id, {
        row,
        kind,
        rank,
        hidden,
        preparation,
        groupId: g.id,
        project,
        j,
        hit,
        note: match.clip || note,
      })
    }
  }
  return [...rows.values()].sort((a, b) => a.rank - b.rank || b.row.at - a.row.at)
}

export function OfficeReports({ groups, events, o, talk, initial, children }) {
  const [grouped, groupByProject] = useState(false)
  const [query, search] = useState('')
  const [filter, setFilter] = useState('')
  const [automatic, showAuto] = useState(() =>
    groups.some((g) => g.entries.some((x) => x.row.automatic && x.target?.id === initial)),
  )
  const [page, setPage] = useState(0)
  const [selected, select] = useState(initial)
  const panel = useRef(null)
  const lastControl = useRef(null)
  const anchor = useRef(null)
  const scroll = useRef(0)
  const term = query.trim().toLowerCase()
  const all = reports(groups, o, events, term)
  const hidden = all.filter((r) => r.hidden).length
  const visible = automatic ? all : all.filter((r) => !r.hidden)
  const counts = new Map()
  for (const r of visible) counts.set(r.kind, (counts.get(r.kind) || 0) + 1)
  const matched = filter ? visible.filter((r) => r.kind === filter) : visible
  const buckets = Map.groupBy(matched, (r) => r.groupId)
  const results = grouped ? [...buckets.values()].flat() : matched
  const pages = Math.max(1, Math.ceil(results.length / size))
  const current = Math.min(page, pages - 1)
  // Stay on the exact execution while its status or rank changes in the background.
  const opened =
    selected &&
    groups.flatMap((g) => g.entries).find((x) => x.row.executions.some((j) => j.id === selected))?.row
  const index = opened ? results.findIndex((x) => x.row === opened) : -1
  const executions = opened?.executions
  const job = executions?.find((j) => j.id === selected)
  const move = (item) => {
    if (!item.j) return talk(item.row.id, item.row.chat.at(-1)?.actor)
    if (!job) scroll.current = panel.current.closest('.page')?.scrollTop || 0
    anchor.current = item.row.id
    select((item.hit || item.j).id)
  }
  const close = () => {
    if (index >= 0) setPage(Math.floor(index / size))
    select(null)
  }
  const turn = (i) => {
    anchor.current = results[i * size]?.row.id
    setPage(i)
  }
  useLayoutEffect(() => {
    if (selected && !job) {
      select(null)
      return
    }
    if (job) {
      const back = panel.current.querySelector('.report-back')
      back.focus({ preventScroll: true })
      panel.current.scrollIntoView({ block: 'start' })
    } else if (anchor.current) {
      const button = [...panel.current.querySelectorAll('.report-open')].find(
        (b) => b.dataset.id === anchor.current,
      )
      anchor.current = null
      const el = button || panel.current.querySelector('input')
      const page = panel.current.closest('.page')
      if (page && button) page.scrollTop = scroll.current
      el.focus({ preventScroll: true })
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [selected, job ? null : current])
  useLayoutEffect(() => {
    // A status change can remove the focused control (for example, Stop).
    // Keep Escape available without stealing focus from another section.
    if (
      job &&
      lastControl.current &&
      !lastControl.current.isConnected &&
      document.activeElement === document.body
    )
      panel.current.querySelector('.report-back').focus({ preventScroll: true })
  }, [job])
  const neighbor = (delta) => {
    if (index < 0) return
    for (let i = index + delta; results[i]; i += delta) if (results[i].j) return results[i]
  }
  const prev = neighbor(-1),
    next = neighbor(1)
  if (job)
    return (
      <section
        className="report-detail"
        ref={panel}
        aria-label="任务详情"
        onFocusCapture={(e) => {
          lastControl.current = e.target
        }}
        onKeyDown={(e) => {
          if (
            e.key === 'Escape' &&
            !e.defaultPrevented &&
            !e.target.closest('input,textarea,[role=combobox],.picker-popup,[role=dialog]')
          ) {
            e.preventDefault()
            e.stopPropagation()
            close()
          }
        }}
      >
        <div className="report-tools">
          <button type="button" className="textlink report-back" onClick={close}>
            <ArrowLeft />
            返回列表
          </button>
        </div>
        {children(
          job,
          (executions.length > 1 || prev || next) && (
            <div className="report-tools facts-nav">
              {executions.length > 1 && (
                <Picker
                  label="执行记录"
                  value={job.id}
                  onChange={select}
                  options={executions
                    .map((j, i) => [
                      j.id,
                      '第 ' +
                        (i + 1) +
                        ' 次 · ' +
                        (opened.items.find((x) => x.job === j)?.preparation?.label || statuses[j.status]),
                      fmt(j.created) + ' · ' + displayTitle(j),
                    ])
                    .reverse()}
                />
              )}
              <div className="report-turn">
                <IconBtn title="上一项" disabled={!prev} onClick={() => move(prev)}>
                  <ChevronLeft />
                </IconBtn>
                <IconBtn title="下一项" disabled={!next} onClick={() => move(next)}>
                  <ChevronRight />
                </IconBtn>
              </div>
            </div>
          ),
        )}
      </section>
    )
  return (
    <section ref={panel} className="office-reports" aria-label="任务汇报">
      <div className="report-head">
        <h2>任务汇报</h2>
        <button
          type="button"
          className="textlink"
          aria-pressed={grouped}
          onClick={() => {
            groupByProject(!grouped)
            setPage(0)
          }}
        >
          {grouped ? '按状态排列' : '按项目分组'}
        </button>
        {(hidden > 0 || automatic) && (
          <label>
            <input
              type="checkbox"
              checked={automatic}
              onChange={(e) => {
                showAuto(e.target.checked)
                setPage(0)
              }}
            />
            显示自动记录（{hidden}）
          </label>
        )}
        <div className="report-search">
          <Search aria-hidden="true" />
          <input
            aria-label="搜索任务汇报"
            placeholder="搜索任务、项目或汇报"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              setPage(0)
            }}
          />
          {query && (
            <IconBtn
              title="清除搜索"
              onClick={(e) => {
                e.currentTarget.previousElementSibling.focus()
                search('')
                setPage(0)
              }}
            >
              <X />
            </IconBtn>
          )}
        </div>
      </div>
      <div className="report-filters" role="group" aria-label="按状态筛选">
        {Object.entries({ '': '全部', ...labels }).map(([key, name]) => {
          const count = key ? counts.get(key) || 0 : visible.length
          return !key || count || filter === key ? (
            <button
              key={key}
              aria-pressed={filter === key}
              onClick={() => {
                setFilter(key)
                setPage(0)
              }}
            >
              {name} <span>{count}</span>
            </button>
          ) : null
        })}
      </div>
      {results.slice(current * size, (current + 1) * size).map((item, i) => {
        const { row, j, kind, project, note } = item
        const original = row.items.find((x) => x.id === row.id) || row.items[0]
        const title = row.needsTitle
          ? titleSource(original.job || original.messages[0]).slice(0, 120)
          : row.title
        const facts = j?.kind === 'work' && taskSummary(j, kind === 'decision', item.preparation, o)
        const status = facts
          ? facts.phase
          : kind === 'decision'
            ? labels.decision
            : item.preparation
              ? item.preparation.label
              : j?.status === 'stopping' || j?.status === 'interrupted' || j?.status === 'failed'
                ? statuses[j.status]
                : labels[kind]
        const details = [
          facts?.primary?.branch && '分支 ' + facts.primary.branch,
          j?.study && '对话复盘',
          row.automatic && '自动',
          row.executions.length > 1 && row.executions.length + ' 次执行',
        ]
          .filter(Boolean)
          .join(' · ')
        const chat = () =>
          talk(j?.id || row.id, j?.live?.[0]?.actor || (!j ? row.chat.at(-1)?.actor : undefined))
        return (
          <React.Fragment key={row.id}>
            {grouped && (i === 0 || results[current * size + i - 1].groupId !== item.groupId) && (
              <h3 className="report-heading">
                {project} · {buckets.get(item.groupId).length} 组
              </h3>
            )}
            <div className="report-item">
              <button
                className="report-open"
                data-id={row.id}
                aria-label={(j ? '查看汇报 · ' : '打开对话 · ') + title + ' · ' + status + ' · ' + project}
                aria-describedby={'report-note-' + row.id}
                onClick={() => move(item)}
              >
                <span className="report-state" data-state={kind}>
                  {status}
                </span>
                <span className="report-topic" title={title}>
                  {title}
                </span>
                <span className="report-project" title={project}>
                  {project}
                </span>
                <time>{fmt(row.at)}</time>
                <span id={'report-note-' + row.id} className="report-note">
                  {facts && (
                    <span className="report-facts">
                      <span>当前岗位 {facts.owner}</span>
                      <span>依赖事项 {facts.dependency}</span>
                      <span>交付依据 {facts.basis}</span>
                    </span>
                  )}
                  {facts && !item.preparation && <LiveProgress turns={facts.turns} summary />}
                  {[
                    details,
                    facts &&
                    ((facts.primary && j.live?.length) || facts.turns.length) &&
                    !term &&
                    !item.preparation
                      ? ''
                      : note,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
              <IconBtn title={'打开角色对话 · ' + title} onClick={chat}>
                <MessageSquare />
              </IconBtn>
            </div>
          </React.Fragment>
        )
      })}
      {!results.length && (
        <div className="report-none">
          {query || filter ? (
            <>
              没有符合条件的记录。{' '}
              <button
                className="textlink"
                onClick={() => {
                  search('')
                  setFilter('')
                  setPage(0)
                }}
              >
                清除筛选
              </button>
            </>
          ) : hidden ? (
            '暂无手动发起的任务'
          ) : (
            '暂无任务汇报'
          )}
        </div>
      )}
      {pages > 1 && (
        <div className="report-bottom">
          <span>
            第 {current * size + 1}–{Math.min(results.length, (current + 1) * size)} 项，共 {results.length}{' '}
            项
          </span>
          <div className="report-turn">
            <IconBtn title="上一页" disabled={!current} onClick={() => turn(current - 1)}>
              <ChevronLeft />
            </IconBtn>
            <span aria-live="polite">
              {current + 1} / {pages}
            </span>
            <IconBtn title="下一页" disabled={current + 1 === pages} onClick={() => turn(current + 1)}>
              <ChevronRight />
            </IconBtn>
          </div>
        </div>
      )}
    </section>
  )
}
