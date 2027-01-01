import { repairLabel } from './common'
import { stageLabel } from './task-facts'
import React, { useState, useRef, useEffect, useLayoutEffect } from 'react'
import {
  PanelRight,
  PanelRightClose,
  ListChecks,
  SquareTerminal,
  FolderOpen,
  Folder,
  FileText,
  Maximize2,
  Minimize2,
  CircleCheck,
  CircleDashed,
  CircleAlert,
  ChevronRight,
  ArrowLeft,
  RefreshCw,
  ArrowUpRight,
} from 'lucide-react'
import { phases, statuses, fmt, IconBtn } from './common'
import { request, headers } from './request'
import { Picker } from './picker'
import { Restart } from './restart'
import { AttachmentScope } from './attachment'
import { Reply } from './reply'
import './workspace.css'
import { preparationFor } from '../plugins/codex-council/lib/lineage.mjs'

export function Assignment({ choice, job }) {
  return (
    <p className="assignment" data-response={job && job + ':assignment'} data-turn={job}>
      <strong>
        {choice.from === choice.to
          ? choice.toTitle + (choice.team ? ' · 安排团队' : ' · 自行执行')
          : choice.fromTitle + ' → ' + choice.toTitle}
      </strong>{' '}
      {choice.team && choice.from !== choice.to ? '安排团队 · ' : ''}
      {choice.reason}
    </p>
  )
}
const views = [
  ['task', '任务', ListChecks],
  ['files', '文件', FolderOpen],
  ['terminal', '终端', SquareTerminal],
]

function status(job, pending, prep) {
  if (!job) return '工作区'
  if (pending) return '待确认'
  if (prep) return prep.label
  if (repairLabel(job)) return repairLabel(job)
  if (job.status === 'queued') return ['已排队', job.waitingReason].filter(Boolean).join(' · ')
  if (job.status === 'running' && job.outcome) return '复盘中'
  if (job.status === 'running' && job.live?.length === 1) {
    const phase = job.live[0].phase
    if (phase === 'waiting') return stageLabel(job.live[0])
    return (
      {
        work: '执行中',
        handover: '整理交接记录',
        criteria: '制定验收条件',
        review: '复核中',
        accept: '验收中',
        report: '汇报中',
        reflect: '复盘中',
        dispatch: '分工中',
      }[phase] || statuses.running
    )
  }
  return statuses[job.status] || job.status
}

export function WorkspaceButton({ trigger, current, pending, panel, setPanel, closePanel, prep }) {
  const label = panel ? '切换工作区' : '展开工作区'
  return (
    <button
      type="button"
      ref={trigger}
      className="workspace-button"
      aria-label={label}
      aria-expanded={!!panel}
      title={[label, current?.projectName, current?.goal].filter(Boolean).join(' · ')}
      onClick={() => (panel ? closePanel() : setPanel({ tab: 'task', big: false }))}
    >
      <span data-status={pending ? 'pending' : prep?.status || current?.status}>
        {status(current, pending, prep)}
      </span>
      <PanelRight />
    </button>
  )
}

function Step({ step, live }) {
  const Icon = live ? CircleDashed : step.status === 'done' ? CircleCheck : CircleAlert
  const label = live ? stageLabel(step) : phases[step.phase] || step.phase
  const detail = live ? step.task : step.summary
  const title = (
    <>
      <b>{label}</b>
      <small>
        {step.role} · {fmt(live ? step.since : step.at)} ·{' '}
        {live ? '进行中' : statuses[step.status] || step.status}
      </small>
    </>
  )
  return (
    <li data-status={live ? 'live' : step.status}>
      <Icon aria-hidden="true" />
      {detail ? (
        <details>
          <summary>{title}</summary>
          <Reply>{detail}</Reply>
        </details>
      ) : (
        <div>{title}</div>
      )}
    </li>
  )
}

function RoleTree({ linked, actor, roles, choose, treeOpen, expandTree }) {
  const parents = new Map(),
    members = new Map()
  const add = (id, parent) => {
    if (!roles.has(id)) return
    if (!members.has(id)) members.set(id, [])
    if (parent && parent !== id && roles.has(parent)) {
      if (!members.has(parent)) members.set(parent, [])
      parents.set(id, parent)
    }
  }
  for (const j of linked.values()) {
    if (j.assignment) add(j.assignment.to, j.assignment.from)
    for (const step of j.steps) {
      add(step.actor)
      for (const task of step.assignments || []) add(task.role, step.actor)
    }
    for (const row of j.dialogue || []) if (row.relay) add(row.actor, row.issuer)
    for (const session of j.sessions || []) add(session.actor)
    for (const live of j.live || []) add(live.actor)
    for (const id of members.keys()) {
      const session = j.sessions?.find((s) => s.actor === id)
      if (
        session ||
        j.dialogue?.some((m) => m.actor === id && m.relay) ||
        j.steps.some((s) => s.actor === id) ||
        j.live?.some((s) => s.actor === id) ||
        [j.assignment?.from, j.assignment?.to].includes(id)
      )
        members.get(id).push(session?.continuity)
    }
  }
  if (!members.size) return null
  const children = new Map()
  for (const id of members.keys()) {
    const parent = parents.get(id) || roles.get(id).parent
    const key = members.has(parent) ? parent : null
    if (!children.has(key)) children.set(key, [])
    children.get(key).push(id)
  }
  const seen = new Set()
  function row(id) {
    if (seen.has(id)) return null
    seen.add(id)
    const turns = members.get(id)
    const title = roles.get(id).title
    const child = (children.get(id) || []).map(row).filter(Boolean)
    const content = (
      <button
        type="button"
        aria-label={title}
        aria-pressed={actor === id}
        onClick={(e) => {
          e.preventDefault()
          choose(id)
        }}
      >
        <b>{title}</b>
        <small>
          {turns.at(-1) === 'resume' ? '已接续 · ' : turns.at(-1) === 'summary' ? '沿用摘要 · ' : ''}
          {turns.length} 次执行
        </small>
      </button>
    )
    return (
      <li key={id}>
        {child.length ? (
          <details open>
            <summary>{content}</summary>
            <ul>{child}</ul>
          </details>
        ) : (
          content
        )}
      </li>
    )
  }
  return (
    <details
      className="ws-tree"
      open={treeOpen}
      onToggle={(e) => {
        if (e.currentTarget.open !== treeOpen) expandTree(e.currentTarget.open)
      }}
    >
      <summary>角色会话 · {members.size} 个岗位</summary>
      <ul>
        {(children.get(null) || []).map(row)}
        {[...members.keys()].filter((id) => !seen.has(id)).map(row)}
      </ul>
    </details>
  )
}
function Task({
  jobs,
  o,
  online,
  act,
  titles,
  org,
  current,
  root,
  linked,
  pending,
  select,
  feed,
  closePanel,
  hint,
  show,
  inspect,
  roles,
  actor,
  choose,
  treeOpen,
  expandTree,
}) {
  if (!current) return <p className="ws-empty">当前对话还没有任务。交办工作后，可在这里跟进任务。</p>
  const earlier = [...linked.values()].reverse().filter((j) => j !== current)
  const prep = preparationFor(jobs, current)
  const report = current.steps.findLast((x) => x.phase === 'report')?.summary
  return (
    <div className="ws-task">
      <div className="ws-row">
        <strong data-status={pending ? 'pending' : prep?.status || current.status}>
          {status(current, pending, prep)}
        </strong>
        <small title={current.id}>
          {current.projectName || '组织复盘'} · {current.id.slice(0, 8)}
        </small>
      </div>
      <h3>{titles.get(current.id) || current.goal}</h3>
      {titles.get(current.id) && titles.get(current.id) !== current.goal && (
        <details>
          <summary>完整任务要求</summary>
          <p>{current.goal}</p>
        </details>
      )}
      <div className="ws-row ws-actions">
        <button
          className="textlink"
          onClick={() => {
            closePanel()
            if (root === current) feed.current.scrollTo(0, 0)
            else select(current.id)
          }}
        >
          {root === current ? '回到任务开头' : '查看执行记录'}
          <ArrowUpRight />
        </button>
        {(current.project || current.study?.project) && (
          <button className="textlink" onClick={() => show('files')}>
            <FolderOpen />
            项目文件
          </button>
        )}
        <button className="textlink" onClick={() => show('terminal')}>
          <SquareTerminal />
          命令输出
        </button>
      </div>
      {current.recoveries?.map((x) => (
        <p className="ws-note" key={x.turnId}>
          {x.role} · {x.reason} 已在原会话续接一次。
        </p>
      ))}
      {current.resumeOf && (
        <p className="ws-note">
          {((current.replanned || current.restart) && current.source) || '续接执行'} · 原执行{' '}
          {current.resumeOf}
        </p>
      )}
      <Restart job={current} {...{ jobs, o, act, online }} />
      {current.dependency && (
        <p className="ws-note">
          {current.acceptedInput ? '已收到上游验收记录' : current.waitingReason || '关联上游'} ·{' '}
          {current.dependency.id}
          {current.dependency.reviewer && ' · ' + roles.get(current.dependency.reviewer)?.title}
          {current.dependency.artifact && ' · ' + current.dependency.artifact}
          {current.status === 'queued' && (
            <button
              className="textlink"
              onClick={() => act({ type: 'cancel', id: current.id }, '已取消等待')}
            >
              取消等待
            </button>
          )}
        </p>
      )}
      {earlier
        .filter((t) => t.dependency?.id === current.id && t.status === 'queued')
        .map((t) => (
          <p key={t.id} className="ws-note">
            <button className="textlink" onClick={() => inspect(t.id)}>
              {roles.get(t.owner)?.title} · {t.waitingReason || '等待执行'}
            </button>
          </p>
        ))}
      {prep && (
        <div className="ws-note">
          <p>{prep.detail}</p>
          <button
            className="textlink"
            onClick={() => {
              closePanel()
              select(prep.audit.id, prep.audit.administrator)
            }}
          >
            查看组织调整记录
          </button>
        </div>
      )}
      {current.restart && (
        <details className="ws-note">
          <summary>续接依据 · 沿用 {current.restart.steps.length} 条记录</summary>
          {current.restart.reasons?.map((x) => (
            <p key={x.branch}>
              {x.branch} · {x.reason}
            </p>
          ))}
          {current.restart.recheck?.map((b) => (
            <p key={b}>{b} · 重新核验交付</p>
          ))}
          {current.verifiedAbsent && <p>重试依据 · {current.verifiedAbsent.note}</p>}
        </details>
      )}
      {!prep && current.assignment && <Assignment choice={current.assignment} />}
      <RoleTree {...{ linked, actor, roles, choose, treeOpen, expandTree }} />
      <AttachmentScope org={org} job={current.id}>
        {!prep && (current.message || report) && (
          <details className="ws-report" open={current.status === 'blocked'}>
            <summary>{current.status === 'blocked' ? '阻塞原因' : '查看结果'}</summary>
            <Reply>{current.prerequisite?.error || current.message || report}</Reply>
          </details>
        )}
        <ol className="ws-steps" aria-label="执行进度">
          {(current.live || []).map((x) => (
            <Step key={x.key} step={x} live />
          ))}
          {current.steps.map((x, i) => <Step key={i} step={x} />).reverse()}
        </ol>
      </AttachmentScope>
      {current.status === 'queued' && !current.waitingReason && <p>正在排队，开始执行后会显示进度。</p>}
      {hint && <p className="ws-note">{hint}</p>}
      {!!earlier.length && (
        <details className="ws-earlier">
          <summary>本次对话的其他任务 · {earlier.length}</summary>
          {earlier.map((j) => (
            <button
              key={j.id}
              onClick={() => {
                inspect(j.id)
              }}
            >
              <span>
                <small>
                  {fmt(j.created)} · {status(j, false, preparationFor(jobs, j))}
                </small>
                {titles.get(j.id) || j.goal}
              </span>
              <ChevronRight />
            </button>
          ))}
        </details>
      )}
    </div>
  )
}

// Bind each response and refresh timer to its exact request, including the selected job and path.
function useRead(args, refresh) {
  const key = args && JSON.stringify(args)
  const [result, set] = useState(null)
  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    const { signal } = controller
    let timer, since
    async function read() {
      try {
        const res = await request('/api/workspace', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...JSON.parse(key), since }),
          signal,
        })
        const data = await res.json()
        if (signal.aborted) return
        if (!res.ok) throw Error(data.error)
        if (!data.unchanged) {
          set({ key, refresh, data })
          since = data.revision
        }
        if (data.live) timer = setTimeout(read, 1100)
      } catch (e) {
        if (!signal.aborted) set({ key, refresh, error: e.message })
      }
    }
    read()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [key, refresh])
  return result?.key === key && result.refresh === refresh ? result : {}
}

function Result({ result, retry, children }) {
  if (result.error)
    return (
      <div role="alert" className="ws-empty">
        <p>{result.error}</p>
        <button className="textlink" onClick={retry}>
          重试
        </button>
      </div>
    )
  if (!result.data)
    return (
      <p role="status" className="ws-empty">
        正在读取…
      </p>
    )
  return children(result.data)
}

function Preview({ file }) {
  if (file.notice) return <p className="ws-note">{file.notice.replace(/可另存.*/, '暂不支持预览。')}</p>
  if (file.type?.startsWith('image/'))
    return <img className="ws-image" src={'data:' + file.type + ';base64,' + file.base64} alt={file.name} />
  if (typeof file.text !== 'string') return <p className="ws-note">该格式暂不支持在工作区预览。</p>
  return (
    <>
      <small>
        {file.size.toLocaleString()} 字节{file.truncated ? ' · 仅预览前 128 KB' : ''}
      </small>
      <pre className="ws-preview">{file.text || '空文件'}</pre>
    </>
  )
}

function Files({ org, job, projects, refresh, retry, changesOnly, chooseMode, activity }) {
  const [chosen, choose] = useState('')
  const [folder, go] = useState('')
  const [offset, page] = useState(0)
  const [file, preview] = useState('')
  const projectId = job ? job.project || job.study?.project : chosen
  const project = projects.find((p) => p.id === projectId)
  const result = useRead(
    project && (file || !changesOnly)
      ? {
          org,
          job: job?.id,
          project: project.id,
          view: file ? 'file' : 'folder',
          path: file || folder,
          offset,
        }
      : null,
    refresh,
  )
  function changeDir(next) {
    go(next)
    page(0)
    preview('')
  }
  const parent = folder.split('/').slice(0, -1).join('/')
  return (
    <>
      <div className="ws-row">
        {!job && projects.length > 0 ? (
          <Picker
            label="浏览项目"
            value={chosen}
            placeholder="选择项目"
            options={projects.map((p) => [p.id, p.name])}
            onChange={(id) => {
              choose(id)
              changeDir('')
            }}
          />
        ) : (
          <strong>{project?.name || '项目文件'}</strong>
        )}
        {project && (
          <IconBtn title="刷新文件" onClick={retry}>
            <RefreshCw />
          </IconBtn>
        )}
      </div>
      {!project ? (
        <p className="ws-empty">
          {job
            ? '当前任务没有可访问的项目。'
            : projects.length
              ? '请选择要浏览的项目。'
              : '当前组织还没有接入项目。'}
        </p>
      ) : (
        <>
          {job?.project && (
            <div className="ws-row ws-mode">
              <button
                aria-pressed={!changesOnly}
                onClick={() => {
                  chooseMode(false)
                  preview('')
                }}
              >
                项目目录
              </button>
              <button
                aria-pressed={changesOnly}
                onClick={() => {
                  chooseMode(true)
                  preview('')
                }}
              >
                任务变更
              </button>
            </div>
          )}
          {(file || (!changesOnly && folder)) && (
            <div className="ws-path ws-row">
              <IconBtn
                title={file ? '返回列表' : '上一级目录'}
                onClick={() => (file ? preview('') : changeDir(parent))}
              >
                <ArrowLeft />
              </IconBtn>
              <span>{file || folder}</span>
            </div>
          )}
          <Result result={changesOnly && !file ? activity : result} retry={retry}>
            {(data) =>
              file ? (
                <Preview file={data} />
              ) : changesOnly ? (
                <>
                  <p className="ws-note">仅列出 Agent 提供的补丁。打开文件查看磁盘上的当前内容。</p>
                  <HistoryNotice data={data} />
                  {!data.changes.length && <p className="ws-empty">未记录文件变更。</p>}
                  {data.changes.map((x) => (
                    <button
                      className="ws-entry"
                      key={x.path}
                      disabled={x.kind === 'delete'}
                      onClick={() => preview(x.path)}
                    >
                      <FileText />
                      <span>
                        {x.path}
                        <small>{x.role}</small>
                      </span>
                      <small>{{ add: '新增', delete: '删除', update: '修改' }[x.kind] || '变更'}</small>
                    </button>
                  ))}
                </>
              ) : (
                <>
                  {data.rows.map((x) => {
                    const path = [folder, x.name].filter(Boolean).join('/')
                    return (
                      <button
                        className="ws-entry"
                        key={x.name}
                        onClick={() => (x.folder ? changeDir(path) : preview(path))}
                      >
                        {x.folder ? <Folder /> : <FileText />}
                        <span>{x.name}</span>
                        {x.folder && <ChevronRight />}
                      </button>
                    )
                  })}
                  {!data.rows.length && <p className="ws-empty">该目录没有可显示的文件。</p>}
                  {(offset > 0 || data.total > 100) && (
                    <div className="ws-row ws-paging">
                      <button disabled={!offset} onClick={() => page(offset - 100)}>
                        上一页
                      </button>
                      <small>共 {data.total} 项</small>
                      <button disabled={offset + 100 >= data.total} onClick={() => page(offset + 100)}>
                        下一页
                      </button>
                    </div>
                  )}
                </>
              )
            }
          </Result>
        </>
      )}
    </>
  )
}

function HistoryNotice({ data }) {
  return (
    <>
      {!!data.missing?.length && <p role="alert">部分会话读取失败 · {data.missing.join('、')}</p>}
      {!!data.liveOnly?.length && (
        <p className="ws-note">以下岗位的 Agent 仅提供执行中的命令记录 · {data.liveOnly.join('、')}</p>
      )}
      {data.limited && <p className="ws-note">仅显示最近的记录，部分较早的内容已省略。</p>}
    </>
  )
}

function Terminal({ job, activity, retry }) {
  const [choice, choose] = useState('')
  if (!job) return <p className="ws-empty">选择有执行记录的任务后，在这里查看角色的命令和输出。</p>
  return (
    <>
      <div className="ws-row">
        <strong>{job.projectName || '组织复盘'} · 只读输出</strong>
        <IconBtn title="刷新终端" onClick={retry}>
          <RefreshCw />
        </IconBtn>
      </div>
      <Result result={activity} retry={retry}>
        {(data) => {
          const commands = data.commands
          const selected = commands.find((x) => x.id === choice)
          const cmd = selected || commands[0]
          const statuses = {
            completed: '已完成',
            inProgress: data.live ? '执行中' : '未记录结果',
            failed: '失败',
            declined: '已拒绝',
          }
          return (
            <>
              <HistoryNotice data={data} />
              {!cmd ? (
                <p className="ws-empty">
                  {job.study && !data.live
                    ? '临时会话结束后不保留终端记录。'
                    : data.live
                      ? '暂未执行命令，收到输出后会自动显示。'
                      : '该任务暂无可读取的命令。'}
                </p>
              ) : (
                <>
                  <Picker
                    label="查看命令"
                    value={selected?.id || ''}
                    onChange={choose}
                    wide
                    options={[
                      ['', '跟随最新命令 · ' + commands.length + ' 条'],
                      ...commands.map((x) => [
                        x.id,
                        x.role + ' · ' + fmt(x.at) + ' · ' + (statuses[x.status] || '未知'),
                        x.command.slice(0, 120),
                      ]),
                    ]}
                  />
                  <div className="ws-console">
                    <div className="ws-row">
                      <b>{cmd.role}</b>
                      <small>{fmt(cmd.at)}</small>
                    </div>
                    <small>{cmd.cwd}</small>
                    <pre>
                      <b>$ </b>
                      {cmd.command}
                    </pre>
                    <pre>
                      {cmd.output || (cmd.status === 'inProgress' && data.live ? '等待输出…' : '无输出')}
                      {cmd.truncated ? '\n… 输出过长，已截断' : ''}
                    </pre>
                    <div
                      className="ws-exit"
                      data-failed={cmd.status === 'failed' || cmd.status === 'declined'}
                    >
                      {[
                        statuses[cmd.status] || '未知',
                        Number.isInteger(cmd.exitCode) ? '退出码 ' + cmd.exitCode : null,
                        Number.isFinite(cmd.duration) ? cmd.duration + ' ms' : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                </>
              )}
            </>
          )
        }}
      </Result>
    </>
  )
}

export function Workspace({
  org,
  current: latest,
  projects,
  panel,
  setPanel,
  closePanel,
  compact,
  online,
  ...props
}) {
  const [inspected, inspect] = useState(null)
  const current = props.linked.get(inspected) || latest
  const [refresh, bump] = useState(0)
  const [changesOnly, chooseMode] = useState(false)
  const tabs = useRef()
  const { tab, big } = panel
  const retry = () => bump((x) => x + 1)
  const show = (tab) => setPanel({ ...panel, tab })
  const active = tab === 'terminal' || (tab === 'files' && changesOnly)
  const activity = useRead(
    active && current && online ? { org, job: current.id, view: 'activity' } : null,
    refresh + ':' + current?.status,
  )
  useLayoutEffect(() => {
    const focus = document.activeElement
    if (focus?.closest('.chat-bottom')) return
    tabs.current.querySelector('[aria-selected=true]').focus()
  }, [tab])
  return (
    <aside
      className={'workspace' + (compact || big ? ' ws-overlay' : '')}
      aria-label="工作区"
      onKeyDown={(e) => {
        if (
          e.key === 'Escape' &&
          !e.defaultPrevented &&
          !e.target.closest('[aria-expanded=true]') &&
          e.currentTarget.contains(e.target)
        ) {
          e.stopPropagation()
          closePanel()
        }
      }}
    >
      <div className="ws-head">
        <div
          role="tablist"
          aria-label="工作区视图"
          ref={tabs}
          onKeyDown={(e) => {
            const i = views.findIndex(([id]) => id === tab)
            const next = { ArrowLeft: (i + 2) % 3, ArrowRight: (i + 1) % 3, Home: 0, End: 2 }[e.key]
            if (next !== undefined) {
              e.preventDefault()
              show(views[next][0])
            }
          }}
        >
          {views.map(([id, label, Icon]) => (
            <button
              type="button"
              role="tab"
              id={'ws-' + id}
              key={id}
              aria-controls="ws-body"
              tabIndex={tab === id ? 0 : -1}
              aria-selected={tab === id}
              onClick={() => show(id)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
        {!compact && (
          <IconBtn
            title={big ? '恢复工作区大小' : '放大工作区'}
            onClick={() => setPanel({ ...panel, big: !big })}
          >
            {big ? <Minimize2 /> : <Maximize2 />}
          </IconBtn>
        )}
        <IconBtn title="收起工作区" onClick={closePanel}>
          <PanelRightClose />
        </IconBtn>
      </div>
      <div
        className="ws-body"
        key={tab + current?.id}
        role="tabpanel"
        tabIndex={0}
        id="ws-body"
        aria-labelledby={'ws-' + tab}
      >
        {!online && <p role="status">服务离线，数据暂未更新。</p>}
        {current !== latest && (
          <div className="ws-note">
            正在查看历史执行 · {fmt(current.created)}
            <br />
            <button className="textlink" onClick={() => inspect(null)}>
              返回当前执行
            </button>
          </div>
        )}
        {tab === 'task' ? (
          <Task
            online={online}
            {...{ org, current, closePanel, show, inspect, ...props }}
            treeOpen={!!panel.treeOpen}
            expandTree={(treeOpen) => setPanel({ ...panel, treeOpen })}
            pending={current === latest && props.pending}
            hint={current === latest ? props.hint : null}
            choose={(id) => {
              props.choose(id)
              if (compact) closePanel()
            }}
          />
        ) : (
          online &&
          (tab === 'files' ? (
            <Files
              job={current}
              {...{ org, projects, refresh, retry, changesOnly, chooseMode, activity }}
            />
          ) : (
            <Terminal job={current} {...{ activity, retry }} />
          ))
        )}
      </div>
    </aside>
  )
}
