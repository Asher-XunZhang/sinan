import {
  TaskFacts,
  stageLabel,
  progressRole as who,
  waitReason,
  instanceQueue,
  currentInstanceWaits,
  liveSummary,
  LiveProgress,
} from './task-facts'
import { CommandChain } from './trial'
import { intervals, auditJobs } from '../plugins/codex-council/lib/timeline.mjs'
import { preparationFor } from '../plugins/codex-council/lib/lineage.mjs'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Circle, CircleAlert, CircleCheck, Clock3 } from 'lucide-react'
import { phases, statuses } from './common'
import { TaskMeter } from './task-meter'
import './progress.css'
const reason = (x) => waitReason(x.waitReason) || '等待' + (phases[x.waitingFor] || '执行')
function action(x) {
  if (x.waitingFor === 'review' || x.phase === 'review') return stageLabel(x)
  if (x.phase === 'waiting') return reason(x)
  if (x.attempt > 1 && ['work', 'review'].includes(x.phase))
    return (x.phase === 'work' ? '返工' : '复验') + ' · 第 ' + x.attempt + ' 次'
  return phases[x.phase] || '执行中'
}
const stamp = (n) => new Date(n).toLocaleTimeString('zh-CN', { hour12: false })
const date = (n) => new Date(n).toLocaleDateString('zh-CN')
const when = (n, long) => (long ? date(n) + ' ' + stamp(n) : stamp(n))
const pageSize = 24
function usePage(items, extra) {
  const [index, go] = useState(null)
  const listRef = useRef(null)
  const previous = useRef(index)
  useLayoutEffect(() => {
    // Only explicit navigation changes index. A poll can change the last page.
    if (previous.current === index) return
    previous.current = index
    const el = listRef.current
    // Measure after rendering: a short old page can limit the inner scroll.
    // Keep the command chain open and reveal the timeline in the progress area.
    const body = el.parentElement
    body.scrollTop = el.offsetTop
    body.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' })
  }, [index])
  const last = Math.max(0, Math.ceil(items.length / pageSize) - 1)
  const page = Math.min(index ?? last, last)
  const rows = items.slice(page * pageSize, (page + 1) * pageSize)
  const nav = last > 0 && (
    <nav className="time-pages" data-page={page} aria-label="时间线翻页">
      <button type="button" onClick={() => go(0)} disabled={!page}>
        最早
      </button>
      <button type="button" onClick={() => go(page - 1)} disabled={!page}>
        上一页
      </button>
      <span>
        {page + 1} / {last + 1} · {items.length} 项
      </span>
      <button
        type="button"
        onClick={() => go(page + 1 === last ? null : page + 1)}
        disabled={page === last}
      >
        下一页
      </button>
      <button type="button" onClick={() => go(null)} disabled={index === null}>
        最新
      </button>
      {extra}
    </nav>
  )
  return { rows, nav, listRef }
}
function Timeline({ job }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (!['queued', 'running'].includes(job.status)) return
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [job.status])
  const [whole, setWhole] = useState(false)
  // Only validated queue entries can run a clock. Keep closed intervals
  // and legacy history on the original instance, even during a live turn.
  const waiting = new Set(currentInstanceWaits(job, now).map((w) => w.source))
  const instances = job.instances?.map((x) =>
    x.capacityWaitSince == null || waiting.has(x) ? x : { ...x, capacityWaitSince: undefined },
  )
  const list = intervals({ ...job, instances }, now)
  const { rows, nav, listRef } = usePage(
    list,
    <button
      type="button"
      aria-pressed={whole}
      onClick={() => setWhole(!whole)}
      title="切换本页或整轮时间范围"
    >
      {whole ? '整轮尺度' : '本页尺度'}
    </button>,
  )
  const scale = whole ? list : rows
  const start = scale[0]?.start,
    end = scale.reduce((m, r) => Math.max(m, r.end), 0),
    span = Math.max(1, end - start)
  const long = list.length && date(list[0].start) !== date(list.reduce((m, r) => Math.max(m, r.end), 0))
  const show = (n) => when(n, long)
  const visible = new Set(rows.map((r) => r.x))
  return (
    <div ref={listRef} className="lane-list" aria-label="分支时间线">
      {nav}
      {list.some((r) => r.derived) && <small>部分起点按结束时间和耗时倒推，未记录的等待原因未知。</small>}
      {job.conflicts
        ?.filter((c) => c.status === 'discussing')
        .map((c) => (
          <p key={c.id}>
            {c.target} · {c.requests.map((r) => r.manager).join('、')}正在协商先后
          </p>
        ))}
      {rows.length ? (
        <>
          <div className="between">
            <small>{show(start)}</small>
            <small>{nav && !whole ? '本页时间轴' : '分支与岗位 · 同一时间轴'}</small>
            <small>{show(end)}</small>
          </div>
          {rows.map(({ x, start: a, end: b, cause, wait }, i) => (
            <div key={i} className="lane-row" data-wait={!!wait}>
              <span title={x.task}>
                {[x.branch, who(x)].filter(Boolean).join(' · ')}
                <small>
                  {wait
                    ? cause === 'upstream'
                      ? '等上游 · ' + (x.upstream || []).join('、')
                      : waitReason(cause) || '等待原因未知'
                    : action(x) + (x.status ? ' · ' + (statuses[x.status] || x.status) : '')}
                </small>
              </span>
              <div className="lane-track" title={show(a) + ' – ' + show(b) + ' · ' + (b - a) + ' ms'}>
                <i
                  style={{
                    left: (100 * (a - start)) / span + '%',
                    width: Math.max(0, (100 * (b - a)) / span) + '%',
                  }}
                />
              </div>
              <time>
                {show(a)} – {date(a) === date(b) ? stamp(b) : show(b)} ·{' '}
                {b - a < 1000 ? b - a + ' ms' : Math.round((b - a) / 1000) + ' 秒'}
              </time>
            </div>
          ))}
        </>
      ) : (
        <small>暂无可对齐的时间记录</small>
      )}
      {job.steps
        ?.filter((s) => s.phase === 'dispatch' && s.assignments?.length && (!nav || visible.has(s)))
        .map((s, i) => (
          <details key={i}>
            <summary>{s.role} · 分工记录</summary>
            {s.assignments.map((a, n) => (
              <p key={n}>
                {a.title} · {a.task}
              </p>
            ))}
          </details>
        ))}
    </div>
  )
}
// Summarize transitions, never echo the instruction or the reply.
function KeyEvents({ job, preparation }) {
  const [all, showAll] = useState(false)
  const events = []
  const add = (at, state, title, note, branch) => events.push({ at, state, title, note, branch })
  const live = ['queued', 'running'].includes(job.status)
  for (const x of job.steps || []) {
    if (x.intake || ['coordinate', 'timing'].includes(x.phase)) continue
    const returned = x.returnForCorrection
    const state =
      returned || ['blocked', 'failed', 'canceled', 'interrupted'].includes(x.status)
        ? 'problem'
        : x.status === 'done'
          ? 'done'
          : 'record'
    const label = state === 'done' && x.phase === 'dispatch' ? '提出分工' : action(x)
    add(
      x.at,
      state,
      [who(x), label].filter(Boolean).join(' · '),
      returned ? '已退回' : state === 'problem' ? statuses[x.status] : '',
      x.branch,
    )
  }
  for (const c of job.conflicts || []) {
    if (c.status === 'discussing' && live)
      add(c.started, 'wait', c.target + ' · 等待确认派工顺序', '待协调')
    else if (c.status === 'agreed') add(c.ended, 'done', c.target + ' · 已确定派工顺序')
  }
  if (live) {
    for (const w of instanceQueue(job))
      add(w.since, 'wait', who(w) + ' · 等待中', waitReason(w.waitReason) || '等待调度', w.branch)
    for (const w of job.instances || [])
      if (!w.ended && w.status === 'paused')
        add(undefined, 'wait', who(w) + ' · 已暂停', '等待恢复', w.branch)
    for (const w of job.dependencyWaits || [])
      if (!w.end) add(w.at, 'wait', w.role + ' · 等待' + w.upstream?.join('、'), '等上游', w.branch)
    for (const x of job.live || []) {
      const wait = x.phase === 'waiting'
      const title = wait && x.waitingFor === 'respond' ? '等待回应方案' : wait ? stageLabel(x) : action(x)
      add(
        x.since,
        wait ? 'wait' : 'active',
        [who(x), title].filter(Boolean).join(' · '),
        wait ? waitReason(x.waitReason) || (x.waitingFor === 'respond' ? '待协调' : '等待中') : '进行中',
        x.branch,
      )
    }
    if (!job.live?.length && job.waitingReason) add(undefined, 'wait', job.waitingReason, '等待中')
  }
  if (job.ended && preparation) add(job.ended, 'record', '已发起组织调整', preparation.label)
  else if (job.ended)
    add(job.ended, job.status === 'done' ? 'done' : 'problem', statuses[job.status] || '执行结束')
  events.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))
  const { rows, nav, listRef } = usePage(events)
  const dates = events.filter((x) => x.at)
  const long =
    dates.length > 1 &&
    date(dates.reduce((a, b) => Math.min(a, b.at), Infinity)) !==
      date(dates.reduce((a, b) => Math.max(a, b.at), 0))
  if (!events.length) return <small>{live ? '等待第一项进展' : '暂无阶段记录'}</small>
  const recent = events.filter((x, i) => i >= events.length - 5 || ['active', 'wait'].includes(x.state))
  return (
    <div ref={listRef}>
      {nav ||
        (recent.length < events.length && (
          <button type="button" className="textlink" aria-expanded={all} onClick={() => showAll(!all)}>
            {all ? '收起较早记录' : '查看较早的 ' + (events.length - recent.length) + ' 项'}
          </button>
        ))}
      <ol className="key-events" aria-label="关键时间线">
        {(nav ? rows : all ? events : recent).map(({ at, state, title, note, branch }, i) => {
          const Icon =
            state === 'problem'
              ? CircleAlert
              : state === 'done'
                ? CircleCheck
                : state === 'wait'
                  ? Clock3
                  : state === 'record'
                    ? Circle
                    : null
          const time = at ? when(at, long) : ''
          return (
            <li data-state={state} key={i}>
              {Icon ? (
                <Icon
                  aria-label={
                    { problem: '需留意', done: '已完成', wait: '等待中', record: '已记录' }[state]
                  }
                />
              ) : (
                <i aria-hidden="true" />
              )}
              <span>
                {title}
                {branch && <small> · {branch}</small>}
              </span>
              <time title={at ? new Date(at).toLocaleString('zh-CN') : undefined}>
                {note || time || '—'}
              </time>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
function ProgressDetail({ job, path, jobs }) {
  const audit = job.kind === 'audit'
  const choices = audit
    ? [job, ...auditJobs(jobs, job)]
    : path
        .flatMap((x) => {
          const prep = preparationFor(jobs, x)
          return prep ? [x, prep.audit] : [x]
        })
        .reverse()
  const [id, view] = useState(null)
  const current = choices[0]
  const selected = choices.find((x) => x.id === id) || current
  const [branches, switchView] = useState(false)
  return (
    <section className="progress-detail">
      <div className="time-options">
        {choices.length > 1 && (
          <label className="time-scope">
            <select
              aria-label={audit ? '复盘依据' : '执行轮次'}
              value={selected.id}
              onChange={(e) => view(e.target.value === current.id ? null : e.target.value)}
            >
              {choices.map((x, i) => (
                <option key={x.id} value={x.id}>
                  {audit
                    ? i
                      ? '任务 ' + i
                      : '本次复盘'
                    : x.kind === 'audit'
                      ? '组织调整'
                      : '第 ' + (path.indexOf(x) + 1) + ' 轮'}{' '}
                  · {x.created ? when(x.created, true) : ''} ·{' '}
                  {(x.shortTitle || x.goal || x.projectName || '').slice(0, 42)} · {x.id}
                </option>
              ))}
            </select>
          </label>
        )}
        {audit && selected !== job && !job.timelineJobs && (
          <small>按复盘时间回溯的历史任务，不能据此认定当时已查阅。</small>
        )}
        <div role="group" aria-label="进度视图" className="progress-view">
          <button type="button" aria-pressed={!branches} onClick={() => switchView(false)}>
            关键时间线
          </button>
          <button type="button" aria-pressed={branches} onClick={() => switchView(true)}>
            分支时间线
          </button>
        </div>
      </div>
      <div className="time-body" key={selected.id + branches}>
        <CommandChain job={selected} />
        {branches ? (
          <Timeline job={selected} />
        ) : (
          <KeyEvents job={selected} preparation={preparationFor(jobs, selected)} />
        )}
      </div>
    </section>
  )
}
export function TaskProgress({ job, org, pending, path = [job], jobs = [], showUsage = false }) {
  const [open, toggle] = useState(false)
  const prep = preparationFor(jobs, job)
  const turns = liveSummary(job)
  const live = job.live || [],
    latest = job.steps?.at(-1)
  const active = prep?.waiting || ['running', 'queued'].includes(job.status)
  const x = live.find((s) => s.phase !== 'waiting') || live[0]
  const queue = live.find((s) => s.phase === 'waiting' && s !== x)
  const upstream = job.dependencyWaits?.find((w) => !w.end)
  const dispute = job.conflicts?.find((c) => c.status === 'discussing')
  const wait = queue
    ? queue.role + ' · ' + reason(queue)
    : upstream
      ? upstream.role + ' 等上游 ' + upstream.upstream?.join('、')
      : dispute
        ? dispute.target + ' · 分工协商中'
        : null
  const text = prep?.waiting
    ? prep.label
    : job.waitingReason ||
      (job.status === 'queued'
        ? '已排队，等待执行'
        : x
          ? [x.role, action(x)].filter(Boolean).join(' · ') +
            (live.length > 1 ? ' 等 ' + live.length + ' 项' : '')
          : job.outcome
            ? '交付结论已记录，正在复盘'
            : latest?.returnForCorrection
              ? '复核已退回，等待执行人修正'
              : '正在衔接下一步')
  const next = prep?.waiting
    ? prep.detail
    : wait ||
      (x?.phase === 'criteria'
        ? '确定验收条件后执行'
        : x?.phase === 'dispatch'
          ? '下一步按分工执行'
          : x?.phase === 'review'
            ? '按复核结论处理'
            : x?.phase === 'work' && job.review && job.review !== 'none'
              ? '提交后复核'
              : x?.phase === 'waiting'
                ? '就绪后继续'
                : null)
  const actionLabel = pending ? '待你确认' : prep?.status === 'interrupted' ? '待核对' : '无需操作'
  const summary = active
    ? [text, next, actionLabel].filter(Boolean).join(' · ')
    : job.kind === 'audit'
      ? '查看复盘进度和任务时间线'
      : '查看任务进度'
  return (
    <div className="chat-progress" data-active={active} data-meter={showUsage}>
      <button
        type="button"
        aria-expanded={open}
        onClick={(event) => {
          // The sticky toggle stays in view even when the first branch has scrolled behind it.
          if (open) event.currentTarget.parentElement.scrollTop = 0
          toggle(!open)
        }}
        title={turns.length ? undefined : summary}
      >
        <span role={job.kind === 'work' ? undefined : 'status'}>
          {job.kind === 'work'
            ? open
              ? '收起进度'
              : '查看任务进度'
            : active
              ? [text, next].filter(Boolean).join(' · ')
              : summary}
        </span>
        {active && (!pending || job.kind !== 'work') && <b>{actionLabel}</b>}
        <span aria-hidden>{open ? '⌃' : '⌄'}</span>
      </button>
      {showUsage && <TaskMeter key={job.id} job={job} jobs={jobs} />}
      <LiveProgress turns={turns} />
      {job.kind === 'work' && <TaskFacts job={job} org={org} pending={pending} prep={prep} chat />}
      {open && <ProgressDetail job={job} path={path} jobs={jobs} />}
    </div>
  )
}
