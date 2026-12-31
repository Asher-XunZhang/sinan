import { repairLabel } from './common'
import React from 'react'
import { Picker } from './picker'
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

export function ProjectThreads({ group, talk, expanded = false }) {
  if (!group) return null
  return (
    <details className="project-threads" open={expanded || undefined}>
      <summary>
        <Folder size={15} />
        <strong>{group.name}</strong>
        <small>{summaryOf(group)}</small>
        <ChevronRight size={15} />
      </summary>
      <div>
        {group.entries.map(({ row, state, target, preparation }) => {
          const live = preparation?.waiting ? preparation.audit.live?.[0] : target?.live?.[0]
          const status =
            state === 'decision'
              ? labels.decision
              : preparation?.label ||
                repairLabel(target) ||
                target?.waitingReason ||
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
                    live?.role ||
                      target?.assignment?.toTitle ||
                      target?.steps?.findLast((s) => s.phase === 'work')?.role ||
                      row.chat.at(-1)?.role,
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

export function ProjectScope({ groups, selected, count, onChange, container }) {
  if (groups.length < 2 && !selected) return null
  const total = count + ' 组'
  const summary = selected ? summaryOf(selected) : total
  return (
    <div className="project-scope">
      <div className="scope-picker">
        <Folder size={15} aria-hidden="true" />
        <Picker
          label="按项目查看会话"
          value={selected?.id || ''}
          container={container}
          options={[['', '全部项目', total], ...groups.map((g) => [g.id, g.name, summaryOf(g)])]}
          onChange={onChange}
        />
      </div>
      <small title={summary}>{summary}</small>
    </div>
  )
}

export function ProjectBrowser({ projects, groups, children }) {
  const [q, search] = React.useState('')
  const [choice, pick] = React.useState(null)
  const offsets = React.useRef(new Map())
  const pane = React.useRef(null)
  const byId = new Map(groups.map((g) => [g.id, g]))
  const rank = (g) => (g?.decision ? 0 : g?.blocked ? 1 : 2)
  const rows = projects
    .map((p) => {
      const g = byId.get(p.id)
      return { p, g, at: Math.max(p.created || 0, ...(g?.entries.map((e) => e.row.at || 0) || [])) }
    })
    .filter(({ p, g }) =>
      [
        p.name,
        p.directory,
        p.goal,
        ...(g?.entries.flatMap(({ row }) => [
          row.title,
          ...(row.items || []).filter((x) => x.job?.project === p.id).flatMap((x) => [x.title, x.job.goal]),
        ]) || []),
      ].some((t) => t?.toLowerCase().includes(q.trim().toLowerCase())),
    )
    .sort((a, b) => rank(a.g) - rank(b.g) || b.at - a.at)
  const id = rows.find(({ p }) => p.id === choice)?.p.id || rows[0]?.p.id
  React.useLayoutEffect(() => {
    if (pane.current) pane.current.scrollTop = offsets.current.get(id) || 0
  }, [id])
  React.useEffect(() => {
    if (id && !choice) pick(id)
  }, [id, choice])
  if (!projects.length) return null
  return (
    <div className="projects-browser">
      <div className="project-index">
        <input
          type="search"
          aria-label="搜索项目"
          placeholder="搜索项目、目录或任务"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <div className="project-options" role="group" aria-label="项目列表">
          {rows.map(({ p, g, at }) => (
            <button key={p.id} aria-pressed={p.id === id} onClick={() => pick(p.id)}>
              <strong>{p.name}</strong>
              <small>{g ? summaryOf(g) : '暂无会话'}</small>
              {!!at && <small>{fmt(at)}</small>}
            </button>
          ))}
          {!rows.length && (
            <p>
              没有匹配的项目。
              <button className="textlink" onClick={() => search('')}>
                清除搜索
              </button>
            </p>
          )}
        </div>
      </div>
      {id && (
        <div
          ref={pane}
          className="project-detail"
          onScroll={(e) => offsets.current.set(id, e.currentTarget.scrollTop)}
        >
          {children(projects.find((p) => p.id === id))}
        </div>
      )}
    </div>
  )
}
