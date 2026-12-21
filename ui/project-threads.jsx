import React from 'react'
import { Folder, ChevronRight } from 'lucide-react'
import { fmt, phases, statuses } from './common'
import { projectBuckets, timeline } from './history.mjs'
import './project-threads.css'

const labels = { decision: '待决策', active: '执行中', waiting: '排队', blocked: '受阻' }
export function summaryOf(group) {
  return [
    group.entries.length + ' 组',
    ...Object.keys(labels)
      .filter((k) => group[k])
      .map((k) => group[k] + ' ' + labels[k]),
  ].join(' · ')
}

export function ProjectThreads({ group, talk }) {
  if (!group) return null
  return (
    <details className="project-threads">
      <summary>
        <Folder size={15} />
        <strong>{group.name}</strong>
        <small>{summaryOf(group)}</small>
        <ChevronRight size={15} />
      </summary>
      <div>
        {group.entries.map(({ row, state, target }) => {
          const live = target?.live?.[0]
          const status =
            state === 'decision'
              ? labels.decision
              : target?.waitingReason ||
                (['stopping', 'interrupted', 'failed'].includes(target?.status)
                  ? statuses[target.status]
                  : labels[state]) ||
                statuses[target?.status] ||
                '对话'
          return (
            <button
              key={row.id}
              type="button"
              onClick={() =>
                talk(
                  target?.id || row.id,
                  live?.actor || (!target ? row.messages.at(-1)?.actor : undefined),
                )
              }
            >
              <span>
                {row.title}
                <small>
                  {[
                    live?.role,
                    phases[live?.phase],
                    row.executions.length > 1 && row.executions.length + ' 次执行',
                    fmt(row.at),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
              <span className="thread-state" data-state={state}>
                {status}
              </span>
              <ChevronRight size={14} />
            </button>
          )
        })}
      </div>
    </details>
  )
}

export function ProjectOverview({ groups, talk }) {
  if (!groups.length) return null
  return (
    <section className="project-overview" aria-label="项目会话">
      <h3>项目会话</h3>
      {groups.map((g) => (
        <ProjectThreads key={g.id} group={g} talk={talk} />
      ))}
    </section>
  )
}

export function projectOverview(o, jobs, projects, requests) {
  const rows = timeline(o, jobs).filter((r) => !r.automatic)
  return projectBuckets(rows, projects, requests).filter((g) => !g.id.startsWith('@'))
}

export function ProjectScope({ groups, value, onChange }) {
  if (groups.length < 2 && !value) return null
  return (
    <div role="navigation" className="project-scope" aria-label="按项目查看会话">
      <button aria-pressed={!value} onClick={() => onChange('')}>
        全部项目
      </button>
      {groups.map((g) => (
        <button key={g.id} aria-pressed={value === g.id} onClick={() => onChange(g.id)}>
          <strong>{g.name}</strong>
          <small>{summaryOf(g)}</small>
        </button>
      ))}
    </div>
  )
}
