import React, { useState, useRef, useEffect } from 'react'
import { Search, ChevronLeft, ChevronRight, ArrowLeft } from 'lucide-react'
import { Picker } from './picker'
import { fmt } from './common'
import { decisionState, methodsOnly, VoteResult } from './coordination'
import { displayTitle } from '../plugins/codex-council/lib/titles.mjs'
import {
  decisionTrail,
  reviewReason,
  reviewProgress,
} from '../plugins/codex-council/lib/decision-trail.mjs'
import { rootId } from '../plugins/codex-council/lib/lineage.mjs'
import './decision-browser.css'

const categories = ['全部', '组织架构', '岗位学习', '项目调整', '讨论与表决', '其他记录']
const pageSize = 10
function category(e) {
  if (e.learned || methodsOnly(e) || (e.source === '任务复盘' && !e.plan)) return '岗位学习'
  if (e.trial || e.project || /^(接入|更新|新建独立|移除|暂停|恢复|停止)项目/.test(e.message))
    return '项目调整'
  if (
    e.linkEdit ||
    e.from ||
    e.administrator ||
    e.plan?.changes?.length ||
    /^(新增|删除|调整|移动|修改|更新)(角色|岗位|管理|直属|关系|「)/.test(e.message)
  )
    return '组织架构'
  if (e.votes?.length || e.plan || e.source === '集体决策') return '讨论与表决'
  return '其他记录'
}
function status(e, o) {
  const label = decisionState(e, o)
  return label === '已执行' ? '已生效' : label || '已记录'
}
function match(e, job, text) {
  if (!text) return true
  const parts = [
    e.id,
    e.message,
    e.source,
    e.reason,
    job?.projectName,
    job?.shortTitle,
    job?.goal,
    ...(e.plan?.changes || []),
  ]
  for (const r of [
    ...(e.votes || []),
    ...(e.learned || []),
    ...(e.participants || []),
    ...(e.plan?.methods || []),
    ...(e.plan?.roles || []),
  ])
    parts.push(r.title, r.role, r.summary, r.how, r.when, r.verify)
  return parts.some((v) => typeof v === 'string' && v.toLowerCase().includes(text))
}
export function DecisionBrowser({ events, jobs, o, children }) {
  const [task, setTask] = useState(''),
    [filter, setFilter] = useState(''),
    [query, search] = useState(''),
    [cat, choose] = useState(categories[0])
  const [page, setPage] = useState(0),
    [id, pick] = useState(null)
  const ref = useRef(null)
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 760px)').matches)
  useEffect(() => {
    const media = matchMedia('(max-width: 760px)')
    const update = () => setCompact(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const roots = new Map(),
    byId = new Map(jobs.map((j) => [j.id, j]))
  for (const j of jobs)
    if (j.kind === 'work') {
      const key = rootId(jobs, j)
      if (!roots.has(key)) roots.set(key, j)
    }
  const trail = roots.has(task) ? decisionTrail({ jobs, events }, o, roots.get(task)) : null
  const all = trail?.events || events,
    text = query.trim().toLowerCase()
  const states = [...new Set(events.map((e) => status(e, o)))]
  const hits = all.filter((e) => match(e, byId.get(e.job), text))
  const scope = hits.filter((e) => !filter || status(e, o) === filter)
  const list = cat === '全部' ? scope : scope.filter((e) => category(e) === cat)
  const last = Math.max(0, Math.ceil(list.length / pageSize) - 1)
  const pinned = list.findIndex((e) => e.id === id)
  const index = pinned >= 0 ? Math.floor(pinned / pageSize) : Math.min(last, page)
  const rows = list.slice(index * pageSize, index * pageSize + pageSize)
  const selected = pinned >= 0 ? list[pinned] : rows[0]
  const waiting = hits.filter(
    (e) => status(e, o) === '待采纳' && (cat === '全部' || category(e) === cat),
  ).length
  const reset = (n = 0) => {
    pick(null)
    setPage(n)
  }
  const change = (setter) => (v) => {
    setter(v)
    reset()
  }
  function clear() {
    setTask('')
    search('')
    choose('全部')
    setFilter('')
    reset()
  }
  return (
    <div className="dec-browser">
      <div className="dec-tools">
        <label>
          <Search size={16} />
          <input
            type="search"
            placeholder="搜索决议、岗位或依据"
            aria-label="搜索组织决议"
            value={query}
            onChange={(e) => change(search)(e.target.value)}
          />
        </label>
        {!!roots.size && (
          <Picker
            label="按任务查看决议"
            value={trail ? task : ''}
            onChange={change(setTask)}
            options={[
              ['', '全部任务'],
              ...[...roots].map(([key, j]) => [
                key,
                displayTitle(j),
                [j.projectName, fmt(j.created)].filter(Boolean).join(' · '),
              ]),
            ]}
          />
        )}
        <Picker
          label="决议状态"
          value={filter}
          onChange={change(setFilter)}
          options={[
            ['', '全部状态'],
            ...[...new Set([...states, filter].filter(Boolean))].map((x) => [x, x]),
          ]}
        />
        {waiting > 0 && (
          <button
            type="button"
            className="btn dec-todo"
            aria-pressed={filter === '待采纳'}
            onClick={() => change(setFilter)(filter === '待采纳' ? '' : '待采纳')}
          >
            待我处理 · {waiting}
          </button>
        )}
      </div>
      {trail && (
        <div className="dec-trail">
          {trail.work.map((j) => (
            <p key={j.id}>
              <small>
                {fmt(j.created)} · {j.id}
              </small>{' '}
              {reviewReason(j)}
            </p>
          ))}
          {trail.audits.map((a) => (
            <p key={a.id}>
              <b>{reviewProgress(a)}</b> · {a.source} · {a.id}
            </p>
          ))}
        </div>
      )}
      <div role="group" aria-label="决议分类" className="dec-cats">
        {categories.map((c) => {
          const count = c === '全部' ? scope.length : scope.filter((e) => category(e) === c).length
          return (
            (count > 0 || cat === c || c === '全部') && (
              <button key={c} aria-pressed={cat === c} onClick={() => change(choose)(c)}>
                {c} <span>{count}</span>
              </button>
            )
          )
        })}
        {(task || query || filter || cat !== '全部') && (
          <button className="dec-clear" onClick={clear}>
            清除筛选
          </button>
        )}
      </div>
      {selected ? (
        <div className="dec-grid" data-detail={pinned >= 0}>
          <div className="dec-index">
            {rows.map((e) => (
              <button
                className="dec-row"
                key={e.id}
                aria-pressed={selected === e}
                ref={selected === e ? ref : null}
                onClick={() => {
                  pick(e.id)
                  if (compact)
                    requestAnimationFrame(() =>
                      ref.current?.closest('.dec-grid')?.querySelector('.dec-back')?.focus(),
                    )
                }}
              >
                <span>
                  <b>
                    {methodsOnly(e)
                      ? '建议试用 ' + e.plan.methods.length + ' 条岗位方法'
                      : e.message || '组织记录'}
                  </b>
                  <small>
                    {fmt(e.at)} · {e.source || '手动'}
                  </small>
                  {compact && pinned < 0 && <VoteResult e={e} compact />}
                </span>
                <span data-state={status(e, o)}>{status(e, o)}</span>
              </button>
            ))}
            <div className="dec-pager">
              <small>
                共 {list.length} 条　{index + 1} / {last + 1}
              </small>
              <button disabled={index === 0} aria-label="上一页决议" onClick={() => reset(index - 1)}>
                <ChevronLeft size={16} />
              </button>
              <button disabled={index === last} aria-label="下一页决议" onClick={() => reset(index + 1)}>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
          <div className="dec-body" key={selected.id}>
            <button
              className="textlink dec-back"
              onClick={() => {
                reset(index)
                requestAnimationFrame(() => ref.current?.focus())
              }}
            >
              <ArrowLeft size={16} />
              返回决议列表
            </button>
            {(!compact || pinned >= 0) && children(selected)}
          </div>
        </div>
      ) : (
        <div className="empty">
          {!all.length && trail ? '此任务暂无关联决议。' : '没有匹配的决议。'}
          <button className="textlink" onClick={clear}>
            清除筛选
          </button>
        </div>
      )}
    </div>
  )
}
