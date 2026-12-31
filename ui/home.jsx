import React, { useState, useRef, useEffect, memo } from 'react'
import { ArrowRight, ChevronRight, Search, Radio, X, Clock3 } from 'lucide-react'
import { Face, fmt, statuses, IconBtn } from './common'
import { OfficeComposer } from './office'
import { reports } from './office-reports'
import { projectBuckets, timeline } from './history.mjs'
import { stageLabel } from './task-facts'
import { Waves, Mountain } from './scenery'
const Peaks = memo(Mountain),
  Tide = memo(Waves)
const labels = {
  decision: '待决策',
  active: '进行中',
  waiting: '等待中',
  blocked: '受阻',
  done: '已完成',
  canceled: '已取消',
}
const status = (item) => item.preparation?.label || labels[item.kind] || statuses[item.j?.status] || '对话'
const dateText = (d) => d.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
function Network({ jobs, o, talk, nav, scene }) {
  const entries = jobs
    .flatMap((j) =>
      ['running', 'stopping'].includes(j.status)
        ? (j.live || []).map((x) => ({
            j,
            x,
            r: j.snapshot?.find((r) => r.id === x.actor) || o.roles.find((r) => r.id === x.actor),
          }))
        : [],
    )
    .filter((e) => e.r)
  const [at, choose] = useState(0)
  const start = at < entries.length ? at : 0
  const shown = entries.slice(start, start + 6)
  return (
    <div className="star-stage">
      <div className="sky">
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          {scene && [21, 35, 49].map((v) => <ellipse key={v} cx="50" cy="50" rx={v * 0.9} ry={v} />)}
          {shown.map(({ x }, i) => (
            <path
              key={i}
              className={x.phase === 'waiting' ? 'standby' : ''}
              d={
                'M50,50 Q' +
                (50 + 20 * Math.sin((i * Math.PI) / 3 + 0.4)) +
                ',' +
                (50 - 20 * Math.cos((i * Math.PI) / 3 + 0.4)) +
                ' ' +
                (50 + 38 * Math.sin((i * Math.PI) / 3)) +
                ',' +
                (50 - 35 * Math.cos((i * Math.PI) / 3))
              }
            />
          ))}
        </svg>
        <button className="star-center" onClick={() => nav('graph')}>
          <Radio />
          <strong>{entries.length ? entries.length + ' 个现场步骤' : '暂无现场步骤'}</strong>
          <small>查看组织</small>
        </button>
        {shown.map(({ j, x, r }, i) => (
          <button
            className="participant"
            style={{
              left: 50 + 38 * Math.sin((i * Math.PI) / 3) + '%',
              top: 50 - 35 * Math.cos((i * Math.PI) / 3) + '%',
            }}
            key={i}
            title={r.title + ' · ' + stageLabel(x)}
            onClick={() => talk(j.id, r.id, x.instanceId)}
          >
            <Face r={r} size={36} />
            <b>
              {r.title}
              {x.instanceNumber ? ' #' + x.instanceNumber : ''}
            </b>
            <small>{stageLabel(x)}</small>
          </button>
        ))}
      </div>
      <div className="stage-list">
        <h3>实时动态</h3>
        {shown.map(({ r, j, x }, i) => (
          <button key={i} onClick={() => talk(j.id, r.id, x.instanceId)}>
            <b>
              {r.title} · {stageLabel(x)}
            </b>
            <small>{j.projectName || j.title || j.goal || '组织讨论'}</small>
          </button>
        ))}
        {!shown.length && <p>任务开始后，这里会显示各岗位正在执行或等待的步骤。</p>}
        {entries.length > 6 && (
          <button className="textlink" onClick={() => choose(start + 6 >= entries.length ? 0 : start + 6)}>
            换一组 <ChevronRight />
          </button>
        )}
      </div>
    </div>
  )
}
function Reading({ item, open }) {
  return (
    <section className="reading">
      <small>
        {item.project}　·　{fmt(item.row.at)}
      </small>
      <h2>{item.row.title}</h2>
      <span className="report-state" data-state={item.kind}>
        {status(item)}
      </span>
      <p>{item.note || '暂时没有摘要。'}</p>
      <button className="btn primary" onClick={() => open(item)}>
        打开完整汇报
        <ArrowRight />
      </button>
    </section>
  )
}
export function Home({
  summary,
  theme: t,
  o,
  jobs,
  events,
  talk,
  nav,
  online,
  projects,
  open,
  act,
  officeDrafts,
  sendKey,
  count,
  pendingRequests,
  inbox,
}) {
  const [date, setDate] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setDate(new Date()), 60000)
    return () => clearInterval(id)
  }, [])
  const [filter, filterBy] = useState(''),
    [project, scope] = useState(''),
    [query, search] = useState('')
  const [chosen, pick] = useState(null),
    [size, more] = useState(8)
  const list = useRef(),
    field = useRef()
  const groups = projectBuckets(timeline(o, jobs), projects, [
    ...pendingRequests,
    ...inbox.proposals,
  ]).filter((g) => g.id !== '@chat')
  const id = groups.some((g) => g.id === project) ? project : ''
  const scoped = groups.filter((g) => !id || g.id === id)
  const all = reports(scoped, o, events, '').filter((x) => !x.hidden)
  const items = (
    query.trim() ? reports(scoped, o, events, query.trim().toLowerCase()).filter((x) => !x.hidden) : all
  ).filter((x) => !filter || x.kind === filter)
  const active = all.filter((x) => x.kind === 'active').length
  const split = t.home === 3
  const visible = items.slice(0, size)
  const selected = visible.find((x) => x.row.id === chosen) || visible[0]
  const view = (x) => (x.j ? nav('office', x.j.id) : talk(x.row.id, x.row.chat.at(-1)?.actor))
  const focus = () => field.current?.querySelector('textarea')?.focus()
  const greetings =
    date.getHours() < 6
      ? '夜深了'
      : date.getHours() < 12
        ? '上午好'
        : date.getHours() < 18
          ? '下午好'
          : '晚上好'
  const clear = () => {
    filterBy('')
    scope('')
    search('')
  }
  function move(e, i) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const n =
      e.key === 'Home' ? 0 : e.key === 'End' ? visible.length - 1 : i + (e.key === 'ArrowDown' ? 1 : -1)
    if (!visible[n]) return
    pick(visible[n].row.id)
    list.current.querySelectorAll('.summary-row')[n].focus()
  }
  return (
    <main className="page start" data-home={t.home}>
      {t.home === 2 && t.scene && <Peaks />}
      <div className="landing">
        {t.home === 0 && (
          <section className="brief-hero">
            {t.scene && <Tide />}
            <article>
              <span>{dateText(date)}</span>
              <h1>{greetings}。</h1>
              <div>
                {count ? count + ' 项待你决定' : '暂无待决策事项'}
                {active ? '，' + (id ? '所选项目' : '') + active + ' 项任务进行中。' : '。'}
              </div>
              <button className="btn primary" onClick={count ? () => nav('office') : focus}>
                {count ? '处理待办' : '发起委托'}
                <ArrowRight />
              </button>
            </article>
          </section>
        )}
        {t.home === 1 && (
          <>
            <div className="between">
              <h1>协作现场</h1>
              <small>{online ? '服务在线' : '显示上次记录'}</small>
            </div>
            <Network {...{ o, jobs, talk, nav, scene: t.scene }} />
          </>
        )}
        {t.home === 2 && (
          <div className="garden-title">
            <span>{dateText(date)}</span>
            <h1>先从哪件事开始？</h1>
          </div>
        )}
        {split && (
          <div className="between">
            <h1>工作收件箱</h1>
            <button className="textlink" onClick={() => nav('office')}>
              <Clock3 />
              CEO 办公室{count ? ' · ' + count + ' 项待决策' : ''}
            </button>
          </div>
        )}
        {summary}
        <div className="landing-compose" ref={field}>
          <OfficeComposer drafts={officeDrafts} {...{ o, projects, open, online, act, talk, sendKey }} />
        </div>
        <section className="recents">
          <div className="recents-tools">
            <h2>任务汇报</h2>
            <select value={id} aria-label="筛选汇报项目" onChange={(e) => scope(e.target.value)}>
              <option value="">全部项目</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <div className="brief-search">
              <Search size={16} />
              <input
                value={query}
                onChange={(e) => search(e.target.value)}
                aria-label="搜索首页汇报"
                placeholder="搜索汇报"
              />
              {query && (
                <IconBtn title="清空搜索" onClick={() => search('')}>
                  <X />
                </IconBtn>
              )}
            </div>
          </div>
          <div className="brief-filters">
            {['', 'decision', 'active', 'waiting', 'blocked', 'done'].map((k) => (
              <button key={k} aria-pressed={filter === k} onClick={() => filterBy(k)}>
                {labels[k] || '全部'}
              </button>
            ))}
          </div>
          <div className="reading-list">
            <div ref={list}>
              {visible.map((x, i) => (
                <button
                  key={x.row.id}
                  className="summary-row"
                  aria-current={split && selected === x ? 'true' : undefined}
                  onKeyDown={(e) => move(e, i)}
                  onClick={() => (split ? pick(x.row.id) : view(x))}
                >
                  <span>
                    <b>{x.row.title}</b>
                    <small>
                      {x.project}
                      {x.note ? '　·　' + x.note : ''}
                    </small>
                  </span>
                  <span className="report-state" data-state={x.kind}>
                    {status(x)}
                  </span>
                  <time>{fmt(x.row.at)}</time>
                </button>
              ))}
              {!visible.length && (
                <div className="zero">
                  {query || filter || id ? (
                    <>
                      <p>没有匹配的任务。</p>
                      <button className="textlink" onClick={clear}>
                        清除筛选
                      </button>
                    </>
                  ) : (
                    <p>暂无汇报。发出委托后，可以在这里跟进任务。</p>
                  )}
                </div>
              )}
              {size < items.length && (
                <button className="textlink" onClick={() => more(size + 8)}>
                  显示更多
                </button>
              )}
            </div>
            {split && selected && <Reading item={selected} open={view} />}
          </div>
          <button className="textlink more-reports" onClick={() => nav('office')}>
            查看全部汇报
            <ArrowRight />
          </button>
        </section>
      </div>
    </main>
  )
}
