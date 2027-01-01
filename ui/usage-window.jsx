import React, { useState, useLayoutEffect, useRef, useMemo } from 'react'
import { ChartNoAxesColumn, X } from 'lucide-react'
import { IconBtn } from './common'
import { usageWindow } from './usage-window.mjs'
import { displayTitle } from '../plugins/codex-council/lib/titles.mjs'

import { agentName } from '../plugins/codex-council/lib/agents.mjs'
const agentTitle = (id) => (id === 'unknown' ? '来源未记录' : agentName(id))
const n = (v) => v.toLocaleString('en-US')
const day = (at) => new Date(at).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
const key = (org, project) => 'sinan:daily:' + JSON.stringify([org, project])
function budget(id) {
  try {
    return Number(localStorage.getItem(id)) || 0
  } catch {
    return 0
  }
}
function Limits({ id, today, refresh, project }) {
  const [text, change] = useState(() => budget(id) || '')
  const [error, fail] = useState('')
  const limit = budget(id)
  const save = (e) => {
    e.preventDefault()
    if (text !== '' && (!Number.isSafeInteger(+text) || +text <= 0))
      return fail('请输入正整数，或留空关闭提醒。')
    try {
      if (text) localStorage.setItem(id, text)
      else localStorage.removeItem(id)
      refresh()
      fail('已保存')
    } catch {
      fail('无法保存，请检查本机存储。')
    }
  }
  return (
    <div className="usage-budget">
      <form onSubmit={save}>
        <label>
          {project ? '项目' : '组织'}每日预算
          <input
            aria-label="每日 Token 预算"
            type="number"
            placeholder="不限"
            min="1"
            step="1"
            value={text}
            onChange={(e) => {
              change(e.target.value)
              fail('')
            }}
          />
        </label>
        <button className="btn">保存预算</button>
        <small role="status">{error}</small>
      </form>
      {limit > 0 && (
        <div className="budget-readout">
          <progress max={limit} value={Math.min(today, limit)} />
          <strong>
            {today >= limit ? '已达预算' : '今日已用'} {n(today)} / {n(limit)}
          </strong>
        </div>
      )}
      <small>
        所有 Agent 合计，按本地自然日提醒。达到预算后标记用量入口，不暂停任务。留空保存即可关闭。
      </small>
    </div>
  )
}

function Bars({ w, mini = false }) {
  const [chosen, select] = useState(0)
  const peak = Math.max(1, ...w.buckets.map((b) => b.tokens)) * 1.08
  const current = w.buckets.find((b) => b.at === chosen) || w.buckets.at(-1)
  // Ported from codex-usage Chart.swift. Leave headroom and show
  // the undivided portion in gray, never as an output estimate.
  return (
    <>
      <div className="usage-bars">
        {w.buckets.map((b) => (
          <button
            key={b.at}
            onPointerEnter={() => select(b.at)}
            onFocus={() => select(b.at)}
            title={day(b.at) + ' · ' + (b.tokens ? n(b.tokens) : '无记录')}
            aria-label={day(b.at) + ' · ' + (b.tokens ? n(b.tokens) : '无记录')}
            aria-pressed={current === b}
            onClick={() => select(b.at)}
          >
            <i style={{ height: b.tokens ? (100 * b.tokens) / peak + '%' : '2px' }}>
              <b style={{ height: (100 * b.input) / Math.max(1, b.tokens) + '%' }} />
              <b style={{ height: (100 * b.output) / Math.max(1, b.tokens) + '%' }} />
            </i>
          </button>
        ))}
      </div>
      {!mini && (
        <>
          <div className="between">
            <small>{day(w.buckets[0].at)}</small>
            <b>
              {day(current.at)} · {current.tokens ? n(current.tokens) : '无记录'}
            </b>
            <small>今天</small>
          </div>
          <small>
            {current.tokens
              ? '输入 ' +
                n(current.input) +
                '　输出 ' +
                n(current.output) +
                '　未分项 ' +
                n(current.tokens - current.input - current.output)
              : '当天暂无读数'}
          </small>
        </>
      )}
    </>
  )
}
function limits(o, projects, jobs, today) {
  const configured = [{ id: '', name: '整个组织' }, ...projects]
    .map((p) => ({ id: p.id, name: p.name, limit: budget(key(o.id, p.id)) }))
    .filter((p) => p.limit)
  if (!configured.length) return []
  const w = today || usageWindow(jobs, o.id, '', 1)
  return configured
    .filter((p) => (p.id ? w.projects.get(p.id) || 0 : w.total) >= p.limit)
    .map((p) => p.name)
}
function Today({ w, o }) {
  const limit = budget(key(o.id, '')),
    used = w.buckets.at(-1).tokens
  return (
    <div className="today-budget">
      <small>组织今日用量{limit ? ' · 预算 ' + ((used * 100) / limit).toFixed(1) + '%' : ''}</small>
      <b>{used ? n(used) : '暂无记录'}</b>
      {limit > 0 && <progress value={Math.min(used, limit)} max={limit} />}
    </div>
  )
}
export function UsageSummary({ o, jobs, detail }) {
  const w = usageWindow(jobs, o.id, '', 7)
  return (
    <section className="usage-window usage-summary">
      <div>
        <small>近 7 天用量 · tokens</small>
        <b>{w.count ? n(w.total) : '—'}</b>
        <small>
          {w.runs.length} 次执行 · {w.agents.size} 个来源{w.missing > 0 ? ' · 部分记录' : ''}
        </small>
      </div>
      <Bars w={w} mini />
      <Today {...{ w, o }} />
      <button className="textlink" onClick={detail}>
        查看用量明细 →
      </button>
    </section>
  )
}
function Frame({ mode, close, children }) {
  const ref = useRef()
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    node.showModal()
    return () => node.close()
  }, [])
  if (mode === 'page')
    return (
      <main className="page usage-window usage-page">
        <div>{children}</div>
      </main>
    )
  return (
    <dialog
      className={'usage-window usage-' + mode}
      ref={ref}
      aria-label="组织用量"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>{children}</div>
    </dialog>
  )
}
export function UsageView({ jobs, o, projects, nav, close, refresh, mode, detail }) {
  const [scope, choose] = useState(''),
    [days, range] = useState(7),
    [size, more] = useState(6)
  const project = projects.some((p) => p.id === scope) ? scope : ''
  const [engine, selectEngine] = useState('')
  const dayKey = new Date().toDateString()
  const all = useMemo(() => usageWindow(jobs, o.id, project, days), [jobs, o.id, project, days, dayKey])
  const filter = all.agents.has(engine) ? engine : ''
  const w = filter ? usageWindow(jobs, o.id, project, days, new Date(), filter) : all
  const select = (id) => {
    selectEngine(id)
    more(6)
  }
  const alerts = limits(o, projects, jobs)
  const quick = mode === 'peek'
  return (
    <Frame {...{ mode, close }}>
      <div className="between">
        <h2>{quick ? '近 7 天用量' : '用量与预算'}</h2>
        {close && (
          <IconBtn title="关闭用量" onClick={close}>
            <X />
          </IconBtn>
        )}
      </div>
      {!quick && (
        <div className="usage-filter">
          <select
            value={project}
            aria-label="用量范围"
            onChange={(e) => {
              selectEngine('')
              choose(e.target.value)
              more(6)
            }}
          >
            <option value="">当前组织 · 全部项目</option>
            {projects.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {[1, 7, 30].map((d) => (
            <button
              key={d}
              onClick={() => {
                selectEngine('')
                range(d)
                more(6)
              }}
              aria-pressed={d === days}
            >
              {d === 1 ? '今天' : d + ' 天'}
            </button>
          ))}
        </div>
      )}
      {!quick && all.agents.size > 0 && (
        <div role="group" aria-label="按 Agent 筛选" className="agent-totals">
          <button aria-pressed={!filter} onClick={() => select('')}>
            全部 Agent<b>{all.count ? n(all.total) : '未上报'}</b>
          </button>
          {[...all.agents].map(([id, r]) => (
            <button key={id} aria-pressed={filter === id} onClick={() => select(filter === id ? '' : id)}>
              {agentTitle(id)}
              <b>{r.tokens ? n(r.tokens) : '未上报'}</b>
              {r.missing > 0 && r.tokens > 0 && <small>{r.missing} 轮未上报</small>}
            </button>
          ))}
        </div>
      )}
      <div className="usage-body">
        <section>
          <strong>
            {w.count ? n(w.total) : '—'}{' '}
            <small>
              tokens · 已记录 {w.count} 轮{filter ? ' · ' + agentTitle(filter) : ''}
            </small>
          </strong>
          <div className="usage-break">
            {[
              ['输入', w.input],
              ['其中缓存', w.cached],
              ['输出', w.output],
              ['未分项', w.undivided],
            ].map(([k, v]) => (
              <span key={k}>
                {k}
                <b>{k !== '未分项' && w.undivided === w.total ? '—' : n(v)}</b>
              </span>
            ))}
          </div>

          {days > 1 && <Bars w={w} />}
          {quick ? (
            <>
              <Today {...{ o, w }} />
              <div className="quick-agents">
                {[...w.agents].map(([id, r]) => (
                  <small key={id}>
                    {agentTitle(id)}
                    <b>
                      {r.tokens ? n(r.tokens) : '未上报'}
                      {r.missing > 0 && r.tokens > 0 && ' · 部分记录'}
                    </b>
                  </small>
                ))}
              </div>
              {alerts.length > 0 && <p role="status">已达预算 · {alerts.join('、')}</p>}
              <button className="textlink" onClick={detail}>
                查看用量明细 →
              </button>
            </>
          ) : (
            <>
              <p>
                仅统计本组织的任务回执，按回传日期归集。缓存已含在输入中。
                {w.partial ? '含 ' + w.partial + ' 轮临时读数。' : ''}
                {w.missing ? w.missing + ' 轮缺用量。' : ''}
                {w.unknown ? '另有 ' + w.unknown + ' 条无时间记录未计入。' : ''}
              </p>
              {alerts.length > 0 && <p role="status">已达预算 · {alerts.join('、')}</p>}
              <Limits
                id={key(o.id, project)}
                key={project}
                project={project}
                today={all.buckets.at(-1).tokens}
                refresh={refresh}
              />
            </>
          )}
        </section>
        {!quick && (
          <section>
            <h3>执行明细</h3>
            {w.runs.slice(0, size).map(({ j, tokens, agents }) => (
              <button
                className="usage-job"
                key={j.id}
                onClick={() => {
                  close?.()
                  nav('office', j.id)
                }}
              >
                <span>
                  {displayTitle(j) || j.id}
                  <small>
                    {j.projectName || '组织任务'} · {agents.map(agentTitle).join('、')} · {j.id.slice(0, 8)}
                  </small>
                </span>
                <b>{tokens ? n(tokens) : '未上报'}</b>
              </button>
            ))}
            {w.runs.length > size && (
              <button className="textlink" onClick={() => more(size + 8)}>
                查看更多
              </button>
            )}
            {!w.runs.length && <p>本时段暂无可统计的任务用量。</p>}
          </section>
        )}
      </div>
    </Frame>
  )
}
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
export function UsageEntry({ o, jobs, projects, show }) {
  const dayKey = new Date().toDateString()
  const today = useMemo(() => usageWindow(jobs, o.id, '', 1), [jobs, o.id, dayKey])
  const alerts = limits(o, projects, jobs, today)
  const limit = budget(key(o.id, ''))
  const over = limit > 0 && today.total >= limit
  const ratio = limit ? (today.total / limit) * 100 : 0
  const percent = ratio > 999 ? '>999%' : ratio > 0 && ratio < 1 ? '<1%' : Math.floor(ratio) + '%'
  const incomplete = !!(today.partial || today.missing)
  const exact = today.count ? n(today.total) + ' Token' : today.missing ? '用量未上报' : '暂无记录'
  const info = [
    '组织今日用量 · ' + exact,
    limit && '每日预算 ' + n(limit) + ' Token' + (today.count ? '，已用 ' + percent : ''),
    today.missing && today.missing + ' 轮未上报',
    today.partial && '包含实时读数',
    alerts.length && '已达预算 · ' + alerts.join('、'),
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <button
      type="button"
      className="icon usage-entry"
      onClick={show}
      aria-label="用量与预算"
      aria-description={info}
      title={info}
      data-limit={over ? 'reached' : undefined}
    >
      <ChartNoAxesColumn aria-hidden="true" />
      <span className="usage-meter" aria-hidden="true">
        <span className="usage-readout">
          <span className="usage-day">{!today.count ? '今日用量' : incomplete ? '今日已报' : '今日'}</span>
          <b>{today.count ? compact.format(today.total) : today.missing ? '未上报' : '—'}</b>
          {limit > 0 ? (
            <>
              <span className="usage-cap">/ {compact.format(limit)}</span>
              {today.count > 0 && <strong>{percent}</strong>}
            </>
          ) : (
            today.count > 0 && <span className="usage-cap">Token</span>
          )}
        </span>
        {limit > 0 && (
          <span className="usage-track">
            <span style={{ width: Math.min(100, ratio) + '%' }} />
          </span>
        )}
      </span>
      {!!alerts.length && <i />}
    </button>
  )
}
