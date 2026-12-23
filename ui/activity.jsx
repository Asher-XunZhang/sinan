import React, { useEffect, useState } from 'react'
import { ChevronRight, Clock3, Activity } from 'lucide-react'
import { Face, phases, statuses } from './common'

export function workLabel(item) {
  if (item.state === 'stopping') return statuses.stopping
  if (item.phase === 'waiting') return '等待中'
  if (item.attempt > 1) return item.phase === 'work' ? '返工中' : '再次复核'
  return item.phase === 'work' ? '执行中' : phases[item.phase] || statuses.running
}

export function WorkBadge({ item, showNext }) {
  const next = showNext && item.state === 'waiting' && phases[item.waitingFor]
  return (
    <span className="work-badge" data-state={item.state} title={next ? '等待' + next : workLabel(item)}>
      {workLabel(item)}
    </span>
  )
}

function elapsed(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600))
  return parts.map((n) => String(n).padStart(2, '0')).join(':')
}

function WorkItems({ items, detail, now, talk }) {
  return items.map((item) => (
    <div className="work-item" key={item.key}>
      <div className="work-meta">
        <WorkBadge item={item} showNext />
        <span className="work-project">
          {item.instanceNumber ? '#' + String(item.instanceNumber).padStart(2, '0') + ' · ' : ''}
          {item.projectName}
        </span>
        {now && item.since && item.state !== 'stopping' && (
          <time title={item.state === 'waiting' ? '已排队' : '本阶段用时'}>
            <Clock3 />
            {elapsed(now - item.since)}
          </time>
        )}
      </div>
      <p>{item.task}</p>
      {talk && (
        <button className="textlink" onClick={() => talk(item.job, item.actor, item.instanceId)}>
          打开本组对话
        </button>
      )}
      {detail && !!item.route?.length && <small>派工路径　{item.route.join(' → ')}</small>}
    </div>
  ))
}

export function ActivityPanel({ roles, groups, select, online, selected, talk }) {
  const [now, setNow] = useState(Date.now)
  const items = selected ? groups.get(selected) : [...groups.values()].flat()
  const timed = online && items?.some((x) => x.since && x.state !== 'stopping')
  useEffect(() => {
    if (!timed) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [timed])
  if (selected && !items) return null
  if (selected)
    return (
      <div className="role-work">
        <WorkItems items={items} talk={talk} detail now={online && now} />
      </div>
    )
  if (!items.length)
    return (
      <div className="empty">
        <Activity />
        <p>暂无进行中或等待中的工作。</p>
      </div>
    )
  return (
    <div className="activity-list">
      <div className="work-counts" aria-live="polite">
        {['running', 'waiting', 'stopping'].map((state) => {
          const count = items.filter((x) => x.state === state).length
          return count ? (
            <span className="work-badge" data-state={state} key={state}>
              {count} 项{state === 'waiting' ? '等待中' : statuses[state]}
            </span>
          ) : null
        })}
      </div>
      {[...groups].map(([id, work]) => {
        const role = roles.find((r) => r.id === id)
        return (
          <button
            key={id}
            className="work-role"
            onClick={() => select(id, true)}
            aria-label={'查看' + role.title + '的工作详情，' + work.map(workLabel).join('、')}
          >
            <div className="work-heading">
              <Face r={role} />
              <strong>{role.title}</strong>
              <ChevronRight />
            </div>
            <WorkItems items={work} now={online && now} />
          </button>
        )
      })}
    </div>
  )
}
