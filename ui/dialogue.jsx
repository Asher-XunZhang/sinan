import { repairLabel } from './common'
import {
  agentLabel,
  supports,
  agentName,
  sourceAgent,
  conversationRole,
} from '../plugins/codex-council/lib/agents.mjs'
import { displayTitle } from '../plugins/codex-council/lib/titles.mjs'
import { Recent, desktop, FloatBar } from './desktop'
import { branch, preparationFor } from '../plugins/codex-council/lib/lineage.mjs'
import { FileChips, useUploads } from './uploads'
import { Assignment, Workspace, WorkspaceButton } from './workspace'
import { HistoryBrowser, HistoryLabel, HistoryPicker, useRecordTitles } from './history'
import { feedbackKinds } from '../plugins/codex-council/lib/acceptance.mjs'
import { TurnProcess } from './turn-process'
import { indexUpdates } from './process.mjs'
import { timeline } from './history.mjs'
import { Usage } from './usage'
import { SendKey } from './settings'
import { AnnotationDrafts, Annotations } from './annotations'
import { Reply } from './reply'
import { AttachmentScope, Picture } from './attachment'
import React, { useState, useRef, useEffect, useLayoutEffect } from 'react'
import {
  MessageSquarePlus,
  MessagesSquare,
  Send,
  PanelLeft,
  Pencil,
  Square,
  FileText,
  Users,
  ChevronRight,
} from 'lucide-react'
import { Face, phases, statuses, fmt } from './common'
import { rosterRows } from './roster'
import { RoleStatus, awaitingReport } from './role-status'
import { Restart } from './restart'
import { request, headers } from './request'
import { InstanceBar } from './instances'
import { TaskProgress } from './progress'
import { stageLabel } from './task-facts'
import { Picker } from './picker'
import { continuationProject } from '../plugins/codex-council/lib/relations.mjs'
import { LiveSteps, useStreams } from './streams'
import './dialogue.css'

const labels = {
  waiting: '已接收，待送达',
  noted: '已留存知会',
  confirming: '待确认',
  sending: '正在送达',
  sent: '已送达',
  assigned: '已另行派工',
  deferred: '等待上游验收',
  missed: '未送达',
  unknown: '送达未确认',
  thinking: '已接收，正在回复…',
  failed: '回复失败',
  answered: '已回复',
  canceled: '已取消',
}
const stage = (x) => (x?.phase === 'waiting' ? stageLabel(x) : phases[x?.phase] || '执行中')

// Keep offsets relative to the instruction. The live status prefix disappears on completion.
function delivery(m, j) {
  if (m.error || m.deliveryError)
    return [labels[m.status], m.error, m.deliveryError].filter(Boolean).join(' · ')
  if (m.mode !== 'pause' || m.status !== 'sent') return labels[m.status]
  const row = j?.instances?.find((w) => w.id === m.instanceId)
  if (row?.pauseSource !== m.id) return m.pauseConfirmed ? '已暂停过' : '暂停请求已发送'
  return row.status === 'paused' ? '已暂停' : row.status === 'pausing' ? '暂停中' : '暂停未确认'
}
function taskAnchor(job, step) {
  return [job, step.actor, step.waitingFor || step.phase, step.branch, step.attempt, 'task'].join(':')
}

function matchesStep(hit, step) {
  return (
    !!hit &&
    !hit.kind &&
    (hit.turnId
      ? hit.turnId === step.turnId
      : hit.actor === step.actor &&
        hit.at === step.at &&
        hit.summary === step.summary &&
        hit.text === step.text)
  )
}

// The intake decision is recorded for accounting even when its reason was sent as a reply.
// Only collapse that exact handoff, never a later dispatch or an audit search result.
function assignmentReply(node, replies) {
  const message = replies.get(node.originMessage)
  if (
    node.assignment?.reason &&
    message?.next === node.id &&
    message.actor === node.assignment.from &&
    message.reply?.endsWith(node.assignment.reason)
  )
    return message
}

function alreadyReplied(node, step, replies) {
  if (
    !step.intake ||
    step.phase !== 'dispatch' ||
    step.status !== 'done' ||
    step.assignments?.length ||
    step.task ||
    step.image
  )
    return false
  if (step.provisional && replies.has(node.originMessage)) return true
  const reply = assignmentReply(node, replies)
  return reply && reply.actor === step.actor && step.summary?.endsWith(' · ' + node.assignment.reason)
}

function StageBody({ step, reveal, children }) {
  if (step.phase !== 'dispatch' || step.status === 'blocked' || reveal) return children
  return (
    <details>
      <summary>
        {step.role} · 查看分工{step.assignments?.length ? '（' + step.assignments.length + ' 项）' : ''}
      </summary>
      {children}
    </details>
  )
}

function GoalNote({ job }) {
  const body = (
    <p data-response={job.id + ':goal'} data-turn={job.id}>
      {job.goal}
    </p>
  )
  if (job.goal?.length <= 180 && !/(?:.*\n){4}/.test(job.goal)) return body
  return (
    <details className="task-note">
      <summary>任务要求</summary>
      {body}
    </details>
  )
}

// Keep the same text node and response anchor when a long instruction is
// disclosed. A saved selection can reopen its ancestor details after completion.
function TaskInstruction({ jobId, step, text, prefix, reveal }) {
  const body = (
    <span data-response={taskAnchor(jobId, step)} data-turn={step.turnId || jobId}>
      {text}
    </span>
  )
  const className = prefix ? 'chat-running' : 'task-note'
  if (text?.length > 80 || /[\r\n]/.test(text))
    return (
      <details className={className} open={reveal || undefined}>
        <summary>{prefix}本轮要求</summary>
        {body}
      </details>
    )
  return (
    <p className={className}>
      {prefix && prefix + '本轮要求 · '}
      {body}
    </p>
  )
}

function RunningTask({ job, step, team, progress, hit }) {
  return (
    <>
      <TurnProcess job={job.id} step={{ ...step, progress }} active hit={hit} />
      <TaskInstruction
        jobId={job.id}
        step={step}
        text={step.task || job.goal}
        prefix={(team ? step.role + ' · ' : '') + stage(step) + ' · '}
      />
    </>
  )
}

function Records({ org, job, actor, agent, instanceId }) {
  const [result, show] = useState(null),
    [error, fail] = useState(''),
    [busy, setBusy] = useState(false)
  async function read() {
    setBusy(true)
    fail('')
    try {
      const res = await request('/api/dialogue', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ org, job, actor, instanceId, cursor: result?.nextCursor }),
      })
      const data = await res.json()
      if (!res.ok) throw Error(data.error)
      show({ ...data, messages: [...data.messages, ...(result?.messages || [])] })
    } catch (e) {
      fail(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="thread-records">
      {(!result || result.nextCursor) && (
        <button className="textlink" onClick={read} disabled={busy}>
          <FileText />
          {busy ? '正在读取…' : result ? '更早的消息' : '查看 ' + agentName(agent) + ' 原始对话'}
        </button>
      )}
      {result && (
        <details open>
          <summary>原始对话 · {result.messages.length} 条</summary>
          {result.messages.map((m, i) => (
            <article key={i}>
              <b>{m.from}</b>
              <p>{m.text}</p>
            </article>
          ))}
        </details>
      )}
      {error && <p className="danger">{error}</p>}
    </div>
  )
}

function canReceive(job, actor) {
  return (
    job &&
    ['running', 'queued'].includes(job.status) &&
    !job.outcome &&
    (!job.snapshot || job.snapshot.some((r) => r.id === actor)) &&
    !job.live?.some((x) => x.actor === actor && (x.phase === 'reflect' || x.waitingFor === 'reflect'))
  )
}
const team = { id: '@team', title: '全体成员' }
const results = { answer: '仅答复', adjust: '沿用当前任务', append: '已另行排队', replace: '已更换方案' }
const meetingStates = {
  discussing: '正在讨论',
  confirmed: '已确认',
  resolved: '负责人已裁定',
  failed: '未确认',
  superseded: '已有新指示',
  canceled: '已停止',
}
function ProcessOnly({ step, job, hit }) {
  const title = step.phase === 'meeting' ? '会议发言' : phases[step.phase] || '处理进展'
  return (
    <TurnProcess
      label={[step.role, title, step.interrupted && '中断'].filter(Boolean).join(' · ')}
      job={job}
      step={step}
      active={!!step.active}
      hit={hit}
    />
  )
}

function MessageProcess({ m, job }) {
  // Earlier clients overwrote the reply after confirmation, leaving timing on the message.
  const initial = m.initialProcess || (m.route === 'assign' && m.responses?.length ? m : null)
  const step = initial ? { ...initial, kind: m.kind, actor: m.actor, id: m.id, at: m.at } : m
  return (
    <>
      <TurnProcess
        job={job}
        step={step}
        active={m.status === 'thinking'}
        label={initial ? '首次需求分析' : undefined}
      />
      {m.publicTurns?.map((x) => (
        <ProcessOnly key={x.id} step={x} job={job} />
      ))}
    </>
  )
}

function Meeting({ entry }) {
  return (
    <article className="team-minutes">
      <b>
        {entry.topic} · {meetingStates[entry.status]}
      </b>
      <Reply response={entry.id + ':minutes'} turn={entry.id}>
        {entry.final || entry.error || entry.names.join('、')}
      </Reply>
      {!!entry.lines.length && (
        <details open={entry.status === 'discussing'}>
          <summary>查看讨论 · {entry.lines.length} 条</summary>
          {entry.lines.map((x, i) => (
            <div key={i}>
              <strong>
                {x.role} · {x.phase}
              </strong>
              <Reply response={entry.id + ':line:' + i} turn={entry.id}>
                {x.text}
              </Reply>
            </div>
          ))}
        </details>
      )}
    </article>
  )
}
function RoutingFeedback({ j, act, select, jobs }) {
  const [note, edit] = useState(j.routingFeedback?.note || '')
  const previousKind = j.routingFeedback?.kind || 'note'
  const [kind, chooseKind] = useState(previousKind)
  const [busy, wait] = useState(false)
  const ids = new Set([
    ...(j.assignment?.sources || []),
    ...j.steps.flatMap((x) => x.cooperationSources || []),
  ])
  const sources = jobs.filter((x) => x.org === j.org && ids.has(x.id))
  const saved = j.routingFeedback?.note || ''
  async function save(value) {
    wait(true)
    try {
      if (
        await act(
          {
            type: 'routingFeedback',
            id: j.id,
            org: j.org,
            previous: j.routingFeedback?.id || '',
            note: value,
            kind,
          },
          value ? '已记录分工反馈' : '已移除反馈',
        )
      )
        edit(value)
    } finally {
      wait(false)
    }
  }
  return (
    <details className="routing-feedback">
      <summary>
        分工反馈与复核意见{saved ? ' · 已记录' : ''}
        {j.assignment?.method ? ' · 已采用派工经验' : ''}
      </summary>
      {!!sources.length && (
        <div>
          本次可参考的任务
          {sources.map((x) => (
            <button type="button" className="textlink" key={x.id} onClick={() => select(x.id)}>
              {x.goal.slice(0, 48)}
            </button>
          ))}
        </div>
      )}
      <small>
        岗位会自动复盘。反馈会影响本项目同类任务的分工与核验建议，不会重新执行任务。移除意见不会删除已学到的方法。
      </small>
      <Picker
        label="反馈类型"
        value={kind}
        onChange={chooseKind}
        disabled={busy}
        options={Object.entries(feedbackKinds).filter(([k]) => k !== 'unnecessary' || previousKind === k)}
      />
      <textarea
        aria-label="分工反馈"
        maxLength={320}
        rows={2}
        placeholder="描述依据、遗漏或值得沿用的做法…"
        value={note}
        disabled={busy}
        onChange={(e) => edit(e.target.value)}
      />
      <div className="inline">
        {saved && (
          <button className="textlink" disabled={busy} onClick={() => save('')}>
            移除反馈
          </button>
        )}
        <button
          className="btn"
          disabled={busy || !note.trim() || (saved === note.trim() && kind === previousKind)}
          onClick={() => save(note.trim())}
        >
          记录反馈
        </button>
      </div>
    </details>
  )
}
// Keep the conversation switcher and the app's state polling alive if one transcript fails.
class ConversationBoundary extends React.Component {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return <Conversation {...this.props} />
    return (
      <section className="chat-stage chat-recovery" role="alert">
        <h3>这段对话暂时无法显示</h3>
        <p>重新显示只会读取对话，不会重新派工。</p>
        <button className="btn primary" onClick={() => this.setState({ failed: false })}>
          重新显示
        </button>
        <button className="textlink" onClick={this.props.showList}>
          查看其他对话
        </button>
      </section>
    )
  }
}

function Conversation({
  instanceId,
  pickWorker,
  workers,
  models,
  floating,
  setDock,
  titles,
  fileDrafts,
  panel,
  setPanel,
  requests,
  config,
  o,
  j,
  path,
  choose,
  roles,
  jobs,
  role,
  act,
  online,
  toggle,
  select,
  dialogue,
  conversation,
  hit,
  projects,
  open,
}) {
  const group = role.members
  const all = role === team || !!group
  const chief = o.roles.find((r) => !r.parent)
  const [requestId, track] = useState(null)
  const partial = useStreams()
  const request = dialogue.find((x) => x.id === requestId)
  useEffect(() => {
    if (request?.decision === 'replace' && request.next) select(request.next)
  }, [request?.next])
  const includes = (x) =>
    (!instanceId || x.instanceId === instanceId) &&
    (group ? group.includes(x.actor) : all || x.actor === role.id)
  const draftKey =
    'sinan:compose:' +
    JSON.stringify([o.id, j?.id || conversation, role.id, group, ...(instanceId ? [instanceId] : [])])
  const [draft] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(draftKey))
    } catch {
      return null
    }
  })
  const [notes, edit] = useState(draft?.notes || [])
  const [text, write] = useState(draft?.text || ''),
    [busy, wait] = useState(false)
  useEffect(() => {
    try {
      if (text || notes.length) sessionStorage.setItem(draftKey, JSON.stringify({ text, notes }))
      else sessionStorage.removeItem(draftKey)
    } catch {}
  }, [text, notes])
  const actor = role.id
  // Recipient switches only filter the timeline. They never change which work receives an order.
  const current = workers.find((x) => x.row.id === instanceId)?.job || path.at(-1)
  const prep = preparationFor(jobs, current)
  const linked = new Map(path.map((x) => [x.id, x]))
  for (const t of jobs) if (t.status === 'queued' && linked.has(t.dependency?.id)) linked.set(t.id, t)
  const owners = new Map(path.flatMap((x) => (x.dialogue || []).map((m) => [m.id, x])))
  const messages = dialogue.filter((m) =>
    group
      ? owners.get(m.id) === current && includes(m) && (m.kind === 'order' || m.kind === 'message')
      : all
        ? owners.get(m.id) === current && m.kind === 'team'
        : includes(m) && m.kind !== 'team',
  )
  const job = current?.id,
    live = current?.live?.find((x) => x.actor === actor && x.instanceId === instanceId)
  const active = current && ['running', 'queued'].includes(current.status)
  const manager = o.roles.find((r) => r.id === actor)?.canManageOrg
  const editableRole = !instanceId && !all && o.roles.find((r) => r.id === actor)
  const canDirect = instanceId
    ? !!live?.turnId && active
    : all
      ? active && !current.outcome
      : canReceive(current, actor)
  const follow = !prep?.waiting && !all && continuationProject(o, current, actor, projects)
  const composer = useRef()
  const dock = useRef()
  const questions = messages
    .filter((m) => m.status === 'confirming')
    .map((m) => m.id)
    .join(',')
  useLayoutEffect(() => {
    setDock({ node: dock.current, org: o.id, actor, job, ids: questions.split(',') })
    return () => setDock(null)
  }, [setDock, o.id, actor, job, questions])
  const uploads = useUploads(fileDrafts, draftKey, busy || (all && !canDirect), composer)
  const hint = instanceId
    ? '普通消息只问此实例。任务指令仅送往当前执行轮次。'
    : group && active
      ? group.length
        ? role.names.join('、') + ' · 分别判断并回复。'
        : '在左侧选择收件人。'
      : !all && !supports(role, 'steer') && current?.live?.some((x) => x.actor === actor)
        ? '此工具正在执行，可提问。请等本轮结束后补充要求。'
        : canDirect
          ? all
            ? '由' + chief.title + '判断并指挥相关岗位。明确要求整体换方案才会停止原任务。'
            : current !== j
              ? '可直接补充要求，新消息会发给当前任务。'
              : manager
                ? '可询问、调整当前工作或明确要求调整架构。'
                : '直接提问或说明你希望调整的工作。'
          : prep?.waiting
            ? prep.label + '。' + prep.detail
            : current
              ? active
                ? follow
                  ? '执行已结束，正在复盘。可在这里继续交办，后续任务会排队等待复盘结束。'
                  : '执行阶段已结束。'
                : '此任务' +
                  (prep?.label || repairLabel(current) || statuses[current.status]) +
                  '。' +
                  (follow
                    ? '追问会直接回复，明确要求执行会在「' +
                      follow.name +
                      '」另建任务（' +
                      (follow.write ? '可写' : '只读') +
                      '）。'
                    : '')
              : ''
  const thinking = messages.some((m) => m.status === 'thinking')
  const session = (instanceId ? current : j)?.sessions?.find(
    (x) => x.actor === actor && x.instanceId === instanceId,
  )
  const feed = useRef()
  const replies = new Map(
    messages.filter((m) => m.route === 'assign' && m.status === 'answered').map((m) => [m.id, m]),
  )
  const grouped = new Map(path.map((node) => [node, indexUpdates(node)]))
  const entries = [
    ...path.flatMap((node) => [
      ...(!instanceId && !all && node !== j ? [{ boundary: node, at: node.created }] : []),
      ...grouped
        .get(node)
        .processes.filter(includes)
        .map((x) => ({
          ...x,
          processOnly: true,
          jobId: node.id,
          progress: x.progress || grouped.get(node).groups.get(x),
        })),
      ...node.steps
        .filter(
          (x) =>
            includes(x) &&
            (!all || (node === current && x.phase !== 'coordinate')) &&
            (matchesStep(hit, x) || !alreadyReplied(node, x, replies)),
        )
        .map((x) => ({
          ...x,
          jobId: node.id,
          progress: grouped.get(node).groups.get(x),
          olderProgress: node.olderUpdates && grouped.get(node).groups.has(x),
          response: x.turnId || [node.id, x.actor, x.at, x.phase].join(':'),
          at: x.at || node.started || node.created,
        })),
      ...(node === current || (hit && !hit.kind)
        ? grouped
            .get(node)
            .remaining.filter(
              (x) => includes(x) && (node === current || (x.turnId === hit.turnId && x.at === hit.at)),
            )
            .map((x) => ({ ...x, jobId: node.id, response: [node.id, 'update', x.actor, x.at].join(':') }))
        : []),
    ]),
    ...messages,
  ].sort((a, b) => a.at - b.at)
  const pinned = useRef(true)
  function followLatest() {
    const box = feed.current
    const selection = window.getSelection()
    if (!box || !pinned.current || (!selection?.isCollapsed && box.contains(selection?.anchorNode))) return
    box.scrollTop = box.scrollHeight
  }
  useEffect(followLatest, [entries.length, messages.at(-1)?.status, partial])
  useEffect(() => {
    if (!hit) return
    const target = feed.current.querySelector('[data-match="true"]')
    if (target) {
      pinned.current = false
      target.scrollIntoView({ block: 'center' })
    }
  }, [hit])
  const [orderKey, order] = useState(null)
  const recipients = group || [actor]
  const modeKey = JSON.stringify([job, recipients])
  const offerOrder =
    !floating &&
    canDirect &&
    (!all || group) &&
    recipients.length > 0 &&
    (instanceId || !current?.instances?.some((w) => !w.ended && recipients.includes(w.actor))) &&
    recipients.every((id) => supports(roles.get(id) || {}, 'steer') && canReceive(current, id))
  const directive = offerOrder && orderKey === modeKey
  useEffect(() => {
    order(null)
  }, [modeKey, !!offerOrder])
  const disabled =
    (directive && !text.trim() && !notes.length) ||
    busy ||
    (thinking && all && !group) ||
    !online ||
    (!text.trim() && !notes.length && (!uploads.files.length || all)) ||
    (all && !canDirect) ||
    (group && (!group.length || group.some((id) => !canReceive(current, id))))
  const firstPending =
    !job &&
    !all &&
    conversation &&
    dialogue.find((m) => m.conversation === conversation && m.status === 'confirming')
  const pendingTask =
    firstPending?.actor === actor &&
    firstPending.route === 'confirm' &&
    !firstPending.group &&
    !firstPending.targets &&
    !firstPending.project &&
    !firstPending.active &&
    !firstPending.followUp
      ? firstPending
      : null
  const [separate, sendSeparately] = useState(null)
  const adding = pendingTask && separate !== pendingTask.id && !notes.length && !uploads.files.length
  async function send(e, immediate = directive) {
    e.preventDefault()
    if (disabled) return
    wait(true)
    if (adding && !immediate) {
      const ok = await act(
        {
          type: 'confirmMessage',
          org: o.id,
          rev: o.rev,
          id: pendingTask.id,
          editVersion: pendingTask.editVersion,
          allow: true,
          append: text,
        },
        '已补充到原任务，请选项目并确认执行',
      )
      if (ok) write('')
      wait(false)
      return
    }
    const attachments = instanceId ? [] : await uploads.encode()
    if (attachments === false) {
      wait(false)
      return
    }
    const ok = await act(
      {
        uploads: attachments,
        ...(group
          ? {
              type: 'batch',
              op: immediate ? 'directRole' : 'roleMessage',
              ids: group,
              annotations: notes,
              job,
              text,
              turns: Object.fromEntries((current.live || []).map((x) => [x.actor, x.turnId])),
            }
          : all
            ? { type: 'teamRequest', job, text, annotations: notes }
            : {
                type: immediate ? 'directRole' : instanceId ? 'askRole' : 'roleMessage',
                instanceId,
                actor,
                job,
                text,
                annotations: notes,
                conversation: job ? undefined : conversation,
                followUp: follow?.id || false,
                turnId: current?.outcome ? undefined : live?.turnId,
              }),
      },
      '',
      () => composer.current?.isConnected,
    )
    if (ok) {
      order(null)
      write('')
      edit([])
      uploads.clear()
      pinned.current = true
      if (!group) track(ok)
      if (floating && document.querySelector('[data-desktop="float"]')) desktop.mode('chat')
    }
    wait(false)
  }
  const stageRef = useRef()
  const trigger = useRef()
  const [compact, narrow] = useState(() => innerWidth < 760)
  const pending =
    requests.some((x) => x.job && (x.job === job || (prep?.waiting && x.job === prep.audit.id))) ||
    current?.dialogue?.some((x) => x.status === 'confirming')
  const restoreTrigger = useRef(false)
  function closePanel() {
    restoreTrigger.current = true
    setPanel(null)
  }
  useLayoutEffect(() => {
    // Restore after removing inert, before a later key can target another control.
    if (restoreTrigger.current && !panel) trigger.current?.focus({ preventScroll: true })
    restoreTrigger.current = false
  }, [panel])
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      narrow(entry.contentRect.width < 760)
      followLatest()
    })
    observer.observe(stageRef.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    followLatest()
  }, [!!panel, panel?.big, floating?.mode])
  const overlay = !!panel && (compact || panel.big)
  const roleState = prep?.waiting
    ? current.projectName || prep.label
    : live
      ? stageLabel(live)
      : awaitingReport(current, actor)
        ? '等待团队汇报' + (canDirect ? ' · 可接收指令' : '')
        : canDirect
          ? '可接收指令'
          : current?.projectName || (current ? '组织复盘' : '对话')
  const writer = (
    <textarea
      ref={composer}
      rows={floating ? 1 : 3}
      maxLength={4000}
      aria-label="消息内容"
      placeholder={
        adding
          ? '补充当前待确认任务的要求…'
          : group
            ? '向所选成员提问或说明要求…'
            : all
              ? '向' + chief.title + '说明你的要求、问题或最新决定…'
              : (floating ? '发给' : '发消息给') + role.title + '…'
      }
      value={text}
      disabled={busy || (all && !canDirect)}
      onChange={(e) => write(e.target.value)}
      onKeyDown={(e) => {
        if (
          e.key !== 'Enter' ||
          e.nativeEvent.isComposing ||
          e.nativeEvent.keyCode === 229 ||
          e.shiftKey ||
          e.altKey ||
          e.repeat
        )
          return
        if (config?.sendKey === 'enter' ? !e.metaKey && !e.ctrlKey : e.ctrlKey || e.metaKey) send(e)
      }}
    />
  )
  const drafts = <AnnotationDrafts {...{ feed, notes, edit }} />
  const chat = (
    <section className="conversation" inert={overlay}>
      <div className="chat-head">
        <button className="icon" aria-label="切换角色列表" onClick={toggle}>
          <PanelLeft />
        </button>
        {!floating && (all ? <Users /> : <Face r={role} />)}
        <div>
          <h2>
            {floating ? (
              floating.title
            ) : editableRole ? (
              <button
                className="chat-edit-role"
                type="button"
                title="编辑角色"
                aria-label="编辑角色"
                disabled={!online}
                onClick={() => open('edit', editableRole)}
              >
                <span>{role.title}</span>
                <Pencil />
              </button>
            ) : (
              role.title
            )}
          </h2>
          <small>
            {roleState} ·{' '}
            {all ? '当前任务团队' : agentLabel(workers.find((w) => w.row.id === instanceId)?.row || role)}
          </small>
        </div>
        {prep?.stoppable && !instanceId && (
          <button
            type="button"
            className="btn destructive"
            disabled={!online}
            title="停止本次组织调整，原委托不会自动开工"
            onClick={() => act({ type: 'cancel', id: prep.audit.id }, '已请求停止组织调整。')}
          >
            <Square />
            停止组织调整
          </button>
        )}
        {active && !instanceId && (
          <button
            type="button"
            className="btn destructive"
            title="立即终止当前任务的所有角色，不回滚已写入的文件"
            disabled={!online}
            onClick={() =>
              act({ type: 'cancel', id: job }, '正在停止本任务的全部角色。已写入的文件会保留。')
            }
          >
            <Square />
            立即终止
          </button>
        )}
        {!panel && <Restart job={current} {...{ jobs, o, act, online }} />}
        <WorkspaceButton {...{ trigger, current, pending, panel, setPanel, closePanel, prep }} />
      </div>
      <InstanceBar
        models={supports(role, 'model') ? models : []}
        items={workers}
        id={instanceId}
        pick={pickWorker}
        act={act}
        online={online}
      />
      {current &&
        (active ||
          prep ||
          config?.showTaskUsage ||
          current.kind === 'work' ||
          current.kind === 'audit' ||
          path.some((x) => x.steps?.length)) && (
          <TaskProgress
            key={current.id}
            job={current}
            org={o}
            path={path}
            jobs={jobs}
            pending={pending}
            showUsage={config?.showTaskUsage}
          />
        )}
      {!online && (
        <div role="status" className="task-ended">
          服务离线
        </div>
      )}
      {prep && !prep.waiting && prep.status !== 'done' && (
        <details className="task-ended" open>
          <summary>{prep.label}</summary>
          <Reply>{prep.detail}</Reply>
        </details>
      )}
      {(current?.repair || current?.repairFor || current?.afterRepair) && (
        <div className="task-ended repair-progress" role="status">
          {current.repairFor
            ? '独立修复'
            : current.afterRepair
              ? '已安装 v' + current.afterRepair.version + '，从断点继续'
              : {
                  reserved: '正在保留断点',
                  active: '等待独立修复和安装',
                  stopped: '修复已停止，未自动续推',
                  installed: '已安装 v' + current.repair?.version + '，已续推',
                }[current.repair?.state]}
          {(() => {
            const id = current.repairFor || current.afterRepair?.child || current.repair?.child
            const target = jobs.find((t) => t.org === current.org && t.id === id)
            return (
              target && (
                <button type="button" className="textlink" onClick={() => select(target.id)}>
                  {current.repairFor ? '查看原任务' : '查看修复对话'}
                </button>
              )
            )
          })()}
        </div>
      )}
      {!prep && ['blocked', 'failed'].includes(current?.status) && (
        <details className="task-ended">
          <summary>
            {fmt(current.ended)}{' '}
            {current.repair
              ? '原任务受阻'
              : current.status === 'blocked'
                ? '因阻塞结束，无需中止'
                : '执行失败'}{' '}
            · 查看原因
          </summary>
          <Reply>
            {current.prerequisite?.error ||
              current.message ||
              current.steps.findLast((x) => x.status === 'blocked')?.summary ||
              '未记录具体原因，请查看原始对话。'}
          </Reply>
        </details>
      )}
      {current?.status === 'stopping' && (
        <div className="task-ended" role="status">
          正在停止，等待角色退出…
        </div>
      )}
      <div
        className="chat-feed"
        ref={feed}
        onScroll={(e) => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop < 80
        }}
        role="log"
        aria-label="对话内容"
      >
        <div className="chat-width">
          {j ? (
            <div className="chat-goal">
              <small>
                {j.projectName || '组织复盘'} · {fmt(j.created)} · {j.id}
              </small>
              <GoalNote key={j.id} job={j} />
              {!j.prerequisite && j.assignment && !assignmentReply(j, replies) && (
                <Assignment choice={j.assignment} job={j.id} />
              )}
              {j.kind === 'work' &&
                !j.prerequisite &&
                ['running', 'done', 'blocked'].includes(j.status) &&
                (j.assignment || j.steps.some((x) => ['dispatch', 'work', 'review'].includes(x.phase))) && (
                  <RoutingFeedback
                    key={j.id + ':' + (j.routingFeedback?.id || '')}
                    {...{ j, act, select, jobs }}
                  />
                )}
              <Usage job={j} jobs={jobs} />
              {j.direction && (
                <div className="team-order">
                  <b>
                    {j.direction.chief} · {j.direction.opening ? '开工前共同决策' : j.direction.topic}
                  </b>
                  {j.direction.opening && (
                    <>
                      <small>
                        {j.direction.attendees?.map((id) => roles.get(id)?.title || '历史岗位').join('、')}
                      </small>
                      <Reply>{j.direction.topic}</Reply>
                    </>
                  )}
                  {j.direction.assignments?.map((x) => (
                    <div key={x.role}>
                      <strong>{x.role}</strong>
                      <Reply response={j.id + ':direction:' + x.role} turn={j.id}>
                        {x.instruction}
                      </Reply>
                    </div>
                  ))}
                </div>
              )}
              {j.replaces && (
                <small>
                  {j.status === 'queued'
                    ? '新方案优先排队，等待旧轮次退出或执行资源释放。'
                    : '用户新方案 · ' + statuses[j.status]}
                </small>
              )}
              {j.replacedBy && (
                <button className="textlink" onClick={() => select(j.replacedBy)}>
                  查看新方案
                </button>
              )}
            </div>
          ) : (
            <div className="chat-goal">
              <small>{all ? '任务指令' : '岗位职责'}</small>
              <p>{all ? '从左侧选择任务，查看团队进度或调整方案。' : role.duty}</p>
              {!current && !projects.length && (
                <button type="button" className="textlink" onClick={() => open('project')}>
                  接入项目
                </button>
              )}
            </div>
          )}
          {session && supports(session, 'history') && !j.study && (
            <Records
              key={j.id + actor}
              agent={session.agent}
              org={o.id}
              job={instanceId ? current.id : j.id}
              actor={actor}
              instanceId={instanceId}
            />
          )}
          {(all || (!instanceId && workers.length > 0)) &&
            current?.live
              ?.filter((x) => all || !!x.instanceId)
              ?.filter(includes)
              .map((x) => (
                <RunningTask
                  key={x.key}
                  job={current}
                  step={x}
                  team
                  progress={grouped.get(current).groups.get(x)}
                  hit={hit}
                />
              ))}
          {!all && !entries.length && !live && (
            <p className="chat-welcome">
              {j
                ? '该角色还没有任务记录。可以直接询问进展。'
                : '向' + role.title + '直接提问或交办工作，需要执行时再选择项目。'}
            </p>
          )}
          {entries.map((m, i) =>
            m.processOnly ? (
              <ProcessOnly key={'process:' + (m.id || m.turnId || i)} job={m.jobId} step={m} hit={hit} />
            ) : m.boundary ? (
              <details className="chat-run" key={m.boundary.id}>
                <summary>
                  {fmt(m.boundary.created)} ·{' '}
                  {preparationFor(jobs, m.boundary)?.label || statuses[m.boundary.status]} ·{' '}
                  {titles.get(m.boundary.id) || displayTitle(m.boundary)}
                </summary>
                <p data-response={m.boundary.id + ':goal'} data-turn={m.boundary.id}>
                  {m.boundary.goal}
                </p>
                {m.boundary.sessions?.some((x) => x.actor === actor && supports(x, 'history')) &&
                  !m.boundary.study && (
                    <Records
                      key={actor}
                      agent={m.boundary.sessions.find((x) => x.actor === actor)?.agent}
                      org={o.id}
                      job={m.boundary.id}
                      actor={actor}
                    />
                  )}
              </details>
            ) : m.kind ? (
              <React.Fragment key={m.id}>
                <article data-match={!!hit?.id && m.id === hit.id} className={'mine ' + m.kind}>
                  <small>
                    {m.chief || (m.kind === 'notice' ? '同步知会' : '我')}
                    {group ? ' → ' + m.role : ''} ·{' '}
                    {m.kind === 'notice'
                      ? '工作变动'
                      : m.relay
                        ? m.mode === 'delegate'
                          ? '转交执行'
                          : '调整安排'
                        : m.kind === 'team'
                          ? '团队消息'
                          : m.kind === 'order'
                            ? '指令'
                            : m.kind === 'message'
                              ? '消息'
                              : '询问'}{' '}
                    · {fmt(m.at)}
                  </small>
                  <FileChips files={m.files} />
                  <Annotations notes={m.annotations} />
                  <p>{m.command || m.text}</p>
                  {m.supplement && <p>补充要求 · {m.supplement}</p>}
                  <small>
                    {m.kind === 'team' && m.status === 'thinking'
                      ? m.role + '正在研判…'
                      : delivery(m, owners.get(m.id))}
                    {m.phase && ' · ' + phases[m.phase]}
                  </small>
                  {m.relay && m.next && (
                    <button className="textlink" onClick={() => select(m.next)}>
                      查看后续任务
                    </button>
                  )}
                  {m.kind === 'order' &&
                    !m.broadcast &&
                    !m.relay &&
                    owners.get(m.id)?.dialogue.some((x) => (x.notice || x.relay) === (m.group || m.id)) && (
                      <details>
                        <summary>知会与后续安排</summary>
                        {owners
                          .get(m.id)
                          .dialogue.filter(
                            (x) => x.notice === (m.group || m.id) || x.relay === (m.group || m.id),
                          )
                          .map((x) => (
                            <p key={x.id}>
                              {x.notice ? '知会' : x.chief + '转交'} · {x.role}
                              {x.instanceNumber
                                ? ' #' + String(x.instanceNumber).padStart(2, '0')
                                : ''} · {delivery(x, owners.get(m.id))}
                              {x.relay ? ' · ' + x.text : ''}
                            </p>
                          ))}
                      </details>
                    )}
                  {['waiting', 'thinking'].includes(m.status) && !m.broadcast && (
                    <button
                      className="textlink"
                      onClick={() => act({ type: 'withdraw', job: owners.get(m.id)?.id, id: m.id })}
                    >
                      <Square />
                      {m.status === 'thinking' ? '停止生成' : '撤回指令'}
                    </button>
                  )}
                </article>
                <MessageProcess m={m} job={owners.get(m.id)?.id || job} />
                {m.status === 'thinking' && partial.find((x) => x.id === m.id)?.text && (
                  <article className="live-step">
                    <b>{m.role} · 生成中</b>
                    <Reply streaming response={m.id} turn={m.turnId || job}>
                      {partial.find((x) => x.id === m.id).text}
                    </Reply>
                  </article>
                )}
                {m.authorization && (
                  <details className="approval-trace" open={m.status === 'thinking'}>
                    <summary>
                      {m.role} ·{' '}
                      {
                        { rule: '组织规则', structure: '组织架构', coordinate: '响应优化' }[
                          m.authorization.kind
                        ]
                      }{' '}
                      ·{' '}
                      {m.status === 'thinking'
                        ? '等待' + m.authorization.waiting + '审批'
                        : m.authorization.limited
                          ? '仅限本次提案，未授予长期权限'
                          : m.authorization.applied === false &&
                              ['once', 'permanent'].includes(m.authorization.decision)
                            ? '已批准，未执行'
                            : { once: '批准本次', permanent: '长期授权', deny: '未获授权' }[
                                m.authorization.decision
                              ] || '审批中止'}
                    </summary>
                    {m.authorization.steps.map((x) => (
                      <p key={x.actor}>
                        <b>
                          {x.role} ·{' '}
                          {
                            { once: '批准本次', permanent: '长期授权', forward: '转交上级', deny: '拒绝' }[
                              x.decision
                            ]
                          }
                        </b>
                        　{x.reason}
                        {x.tokens ? <small> · {x.tokens.toLocaleString()} tokens</small> : null}
                      </p>
                    ))}
                  </details>
                )}
                {m.reply && (
                  <article className="role-reply">
                    <b>
                      {m.kind === 'team' && m.topic
                        ? m.role + ' · ' + m.topic + ' · ' + results[m.decision]
                        : m.role || role.title}
                    </b>
                    <div data-response={m.id} data-turn={m.turnId || owners.get(m.id)?.id || j?.id || o.id}>
                      {owners.get(m.id)?.kind === 'audit' &&
                        ['ask', 'message'].includes(m.kind) &&
                        (!m.route || m.route === 'answer') && (
                          <div className="audit-answer">
                            <small>
                              岗位个人答复 · 不改变组织决议
                              {m.assessment?.ballot ? ' · ' + m.assessment.ballot : ''}
                              {m.assessment?.decision ? ' · ' + m.assessment.decision : ''}
                              {m.assessment?.undone ? '（已撤销）' : ''}
                            </small>
                            {m.assessment?.basis && (
                              <details>
                                <summary>
                                  {{ changed: '调整判断', unchanged: '维持判断', uncertain: '依据不足' }[
                                    m.assessment.position
                                  ] || '本轮判断'}{' '}
                                  · 查看依据
                                </summary>
                                {m.assessment.basis}
                              </details>
                            )}
                          </div>
                        )}
                      <Reply>{m.reply}</Reply>
                      {m.historySources?.map((ref) => (
                        <div key={ref.thread + ':' + ref.turn}>
                          <small title={ref.turn}>
                            依据 · {agentName(sourceAgent(ref.thread))} · {ref.title} ·{' '}
                            {ref.at ? fmt(ref.at) + ' · ' : ''}轮次 {String(ref.turn).slice(-8)}
                          </small>
                        </div>
                      ))}
                      {owners.get(m.id)?.status === 'blocked' &&
                        !owners.get(m.id).prerequisite &&
                        m.reply.includes('立即终止') && (
                          <small className="issue">当前任务已结束，无需再点击终止。</small>
                        )}
                    </div>
                    {m.order && (
                      <div className="team-order">
                        <Reply response={m.id + ':order'} turn={m.turnId || m.id}>
                          {m.order}
                        </Reply>
                        {m.assignments.map((x) => (
                          <div key={x.role}>
                            <strong>{x.role}</strong>
                            <Reply response={m.id + ':direction:' + x.role} turn={m.turnId || m.id}>
                              {x.instruction}
                            </Reply>
                          </div>
                        ))}
                        {owners.get(m.id).dialogue.some((x) => x.broadcast === m.id) && (
                          <details>
                            <summary>查看各岗位送达情况</summary>
                            {owners
                              .get(m.id)
                              .dialogue.filter((x) => x.broadcast === m.id)
                              .map((x) => (
                                <p key={x.id}>
                                  {x.role} · {x.agreement ? '会议结论' : '团队指令'} · {labels[x.status]}
                                </p>
                              ))}
                          </details>
                        )}
                      </div>
                    )}
                    {follow &&
                      owners.get(m.id) === current &&
                      m === messages.at(-1) &&
                      m.kind === 'message' &&
                      m.active === false &&
                      m.route === 'answer' &&
                      !m.next && (
                        <div className="inline">
                          {m.annotations?.some((n) => n.annotation.trim()) && (
                            <button
                              type="button"
                              className="textlink"
                              disabled={!!text || !!notes.length || !!uploads.files.length || busy}
                              title="将修改要求放入输入框，核对后发送"
                              onClick={() => {
                                uploads.restore(m)
                                edit(m.annotations)
                                write(
                                  '请按批注修改对应内容并验证，只处理本次批注。\n参考建议（仅作背景）：' +
                                    m.reply.slice(0, 1500),
                                )
                                composer.current?.focus()
                              }}
                            >
                              按批注修改
                            </button>
                          )}
                          <button
                            type="button"
                            className="textlink"
                            disabled={!!text || !!notes.length || !!uploads.files.length || busy}
                            title="将原消息放回输入框，修改后再发送"
                            onClick={() => {
                              write(m.text)
                              uploads.restore(m)
                              edit(m.annotations || [])
                              composer.current?.focus()
                            }}
                          >
                            重新编辑
                          </button>
                        </div>
                      )}
                    {m.next && m.route && !linked.has(m.next) && (
                      <button className="textlink" onClick={() => select(m.next)}>
                        {m.route === 'structure'
                          ? '查看架构调整'
                          : m.route === 'audit'
                            ? '查看组织讨论'
                            : '查看新任务'}
                      </button>
                    )}
                    {m.decision === 'append' && m.next && (
                      <button className="textlink" onClick={() => select(m.next)}>
                        查看追加任务
                      </button>
                    )}
                  </article>
                )}
              </React.Fragment>
            ) : (
              <article
                className="role-reply stage-reply"
                data-match={matchesStep(hit, m)}
                key={m.response + ':' + i}
              >
                <TurnProcess job={m.jobId} step={m} hit={hit} />
                <StageBody step={m} reveal={matchesStep(hit, m)}>
                  <small>
                    {m.role || role.title}
                    {m.instanceNumber ? ' #' + m.instanceNumber : ''} · {stage(m)}
                    {m.status ? ' · ' + statuses[m.status] : ''}
                  </small>
                  {m.task && (
                    <TaskInstruction jobId={m.jobId} step={m} text={m.task} reveal={matchesStep(hit, m)} />
                  )}
                  {m.image ? (
                    <Picture
                      src={encodeURI(m.image.replaceAll('\\', '/')).replaceAll('#', '%23')}
                      alt="生成图片"
                    />
                  ) : (
                    <div
                      data-response={m.response}
                      data-legacy-response={!m.turnId ? [m.actor, m.at, i].join('-') : undefined}
                      data-turn={m.turnId || m.jobId}
                    >
                      <Reply>{m.summary || m.text}</Reply>
                    </div>
                  )}
                  {m.assignments?.map((x, k) => (
                    <div key={k}>
                      <strong>{x.title}</strong>
                      <Reply
                        response={m.response + ':assignment:' + (x.role || k)}
                        turn={m.turnId || m.jobId}
                      >
                        {x.task}
                      </Reply>
                    </div>
                  ))}
                </StageBody>
              </article>
            ),
          )}
          <LiveSteps j={current} includes={includes} />
          {role === team && current?.meetings?.map((m) => <Meeting key={m.id} entry={m} />)}
          {live && (
            <RunningTask
              key={current.id + ':' + live.key}
              job={current}
              step={live}
              progress={grouped.get(current).groups.get(live)}
              hit={hit}
            />
          )}
        </div>
      </div>
      <div className="chat-bottom">
        <div className="chat-width question-dock" ref={dock} />
        {!floating && (
          <form className="chat-width" onSubmit={send} {...(instanceId ? {} : uploads.handlers)}>
            {pendingTask && !notes.length && !uploads.files.length && (
              <div className="between confirmation-mode">
                <small>{adding ? '补充当前任务，确认后执行' : '单独发送给' + role.title}</small>
                <button
                  type="button"
                  className="textlink"
                  onClick={() => sendSeparately(adding ? pendingTask.id : null)}
                >
                  {adding ? '单独发送' : '改为补充要求'}
                </button>
              </div>
            )}
            {!instanceId && uploads.chips}
            {drafts}
            {writer}
            {directive && (
              <small className="delivery-hint" role="status">
                任务指令 · {recipients.map((id) => roles.get(id)?.title).join('、')} ·{' '}
                {current.status === 'queued'
                  ? '随任务启动送达'
                  : recipients.every((id) => current.live?.some((x) => x.actor === id && x.turnId))
                    ? '发往当前执行轮次'
                    : '岗位执行时送达'}
              </small>
            )}
            <div className="between">
              <div className="chat-tools">
                {!instanceId && uploads.button}
                <SendKey {...{ config, act }} />
              </div>
              <div className="inline">
                {offerOrder && (
                  <Picker
                    label="发送方式"
                    className="message-mode"
                    value={directive ? 'order' : 'message'}
                    options={[
                      ['message', '普通消息', '提问或说明要求'],
                      ['order', '任务指令', '直接交给岗位执行'],
                    ]}
                    disabled={busy}
                    onChange={(v) => order(v === 'order' ? modeKey : null)}
                  />
                )}

                <button className="btn primary" disabled={disabled}>
                  <Send />
                  {directive
                    ? '发送指令'
                    : adding
                      ? '补充要求'
                      : group
                        ? '发送给 ' + group.length + ' 人'
                        : all
                          ? thinking
                            ? '正在研判…'
                            : '发给' + chief.title
                          : '发送'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </section>
  )
  return (
    <div className="chat-stage" ref={stageRef}>
      {floating && (
        <FloatBar {...floating} {...{ role, uploads, writer, drafts, send, disabled, online }} />
      )}
      {chat}
      {panel && (
        <Workspace
          titles={titles}
          key={job || 'empty'}
          root={j}
          o={o}
          jobs={jobs}
          act={act}
          org={o.id}
          {...{
            panel,
            setPanel,
            compact,
            closePanel,
            current,
            linked,
            actor,
            roles,
            choose,
            hint,
            select,
            feed,
            projects,
            pending,
            online,
          }}
        />
      )}
    </div>
  )
}

export function Dialogue({
  models = [],
  mode = 'main',
  mini,
  count = 0,
  requests = [],
  config,
  o,
  jobs,
  projects,
  act,
  online,
  initial,
  open,
  setDock,
  nav,
}) {
  const [panel, setPanel] = useState(null)
  const fileDrafts = useRef(new Map())
  const rowsByTime = timeline(o, jobs)
  const autoKey = 'sinan:auto-conversations:' + o.id
  const [showAuto, setAuto] = useState(() => {
    try {
      return localStorage.getItem(autoKey) === '1'
    } catch {
      return false
    }
  })
  const shown = (row) => showAuto || !row.automatic
  const choices = rowsByTime.filter(shown)
  const [recent, setRecent] = useState(() => !!desktop && !!choices.length)
  useEffect(() => {
    if (!desktop) return
    return desktop.onCommand((cmd) => {
      if (cmd.mode && cmd.mode !== 'main') setPanel(null)
      if (cmd.mode === 'main') expand(innerWidth > 720)
      if (cmd.page === 'new') {
        setRecent(false)
        select(crypto.randomUUID(), o.roles[0].id)
      }
      if (cmd.job && cmd.org === o.id) select(cmd.job, cmd.actor)
    })
  }, [o, jobs])

  const last =
    choices.find(
      (x) => x.preparation?.status === 'running' || (x.job?.status === 'running' && !x.job.outcome),
    ) ||
    choices.find((x) => x.preparation?.status === 'queued' || x.job?.status === 'queued') ||
    choices[0]
  const [scope, setScope] = useState(
    () => (initial?.job ?? last?.job?.id ?? last?.id) || crypto.randomUUID(),
  )
  const [workerId, pickWorker] = useState(initial?.instanceId)
  const [actor, pick] = useState(
      initial?.actor ?? (!initial?.job && !last?.job ? last?.messages.at(-1)?.actor : undefined),
    ),
    [query, search] = useState('')
  const [show, expand] = useState(() => innerWidth > 720)
  const wideSide = useRef(true)
  useLayoutEffect(() => {
    const compact = window.matchMedia('(max-width: 720px)')
    if (!compact.matches) wideSide.current = show
    const resize = (e) => expand(!e.matches && wideSide.current)
    compact.addEventListener('change', resize)
    return () => compact.removeEventListener('change', resize)
  }, [show])
  const selectedJob = jobs.find((x) => x.id === scope)
  const [browser, browse] = useState(null)
  const [hit, locate] = useState(null)
  const groupId = rowsByTime.find((row) => row.items.some((part) => part.id === scope))?.id || scope
  const { records, observe } = useRecordTitles(o.id, rowsByTime, groupId)
  const titles = new Map(
    records.flatMap((row) =>
      row.items.map((part) => [part.id, part.id === row.id ? row.title : part.title]),
    ),
  )
  const selected = records.find((row) => row.id === groupId)
  const previous = useRef()
  useEffect(() => {
    if (!selected && previous.current === scope) clearScope()
    previous.current = selected && scope
  }, [scope, selected?.id])
  const conversation = selectedJob || scope === 'legacy' ? undefined : scope
  const source = selectedJob ? [] : (o.dialogue || []).filter((m) => m.conversation === conversation)
  const activeBranch = branch(jobs, selectedJob, source, o.id)
  const tip = selected?.job || activeBranch.at(-1)
  const path = selected?.executions.length
    ? [...selected.executions.filter((t) => t !== tip && !(t.dependency && t.status === 'queued')), tip]
    : activeBranch
  const j = path.at(-1)
  const prep = preparationFor(jobs, j)
  const first = path[0]
  const origin =
    selectedJob &&
    first &&
    o.dialogue?.find((m) => m.id === first.originMessage && m.next === first.id && m.conversation)
  const dialogue = [
    ...(selected?.chat ||
      (origin ? o.dialogue.filter((m) => m.conversation === origin.conversation) : source)),
    ...path.flatMap((x) => x.dialogue || []),
  ]
  function select(id, actorId, entry) {
    pickWorker(null)
    if (mode === 'tree' && !entry) desktop.mode('chat')
    if (mode === 'tree' && entry) desktop.mode('main')
    locate(entry ? { ...entry } : null)
    const task = jobs.find((x) => x.id === id)
    setScope(id)
    if (!task) setPanel(null)
    setBatch(null)
    search('')
    pick(
      actorId ||
        task?.assignment?.to ||
        records.find((row) => row.id === id && !row.job)?.messages[0].actor ||
        (actor === team.id && !task ? undefined : actor),
    )
    if (innerWidth <= 720) expand(false)
  }
  const roles = new Map((j?.snapshot || o.roles).map((r) => [r.id, conversationRole(o, j, r.id)]))
  const participants = new Set()
  for (const entry of [
    ...path.flatMap((t) => [...(t.instances || []), ...(t.live || []), ...(t.sessions || []), ...t.steps]),
    ...dialogue,
  ]) {
    if (!entry.actor) continue
    participants.add(entry.actor)
    if (!roles.has(entry.actor) && j)
      roles.set(entry.actor, {
        id: entry.actor,
        title: entry.role,
        face: 0,
        agent: entry.agent,
        model: entry.model,
      })
  }
  function status(id, preview) {
    // Expanding a different conversation must not reuse the open thread's actors or receipts.
    const job = preview ? preview.job : j
    const messages = preview ? preview.messages : dialogue
    const executions = preview ? preview.executions : path
    const live =
      job?.live?.find((r) => r.actor === id && r.phase !== 'waiting') ||
      job?.live?.find((r) => r.actor === id)
    const last = messages.findLast((m) => m.actor === id)
    return (
      <RoleStatus
        preparation={preview ? preview.preparation : prep}
        live={live}
        last={last}
        label={labels[last?.status]}
        job={job}
        actor={id}
        step={job?.steps.findLast(
          (x) =>
            x.actor === id &&
            ['dispatch', 'delegate', 'work', 'review', 'accept', 'report'].includes(x.phase),
        )}
        pending={
          requests.some(
            (x) => x.org === o.id && x.actor === id && executions.some((t) => t.id === x.job),
          ) || messages.some((m) => m.actor === id && m.status === 'confirming')
        }
        participant={!!preview || participants.has(id)}
      />
    )
  }
  const [folded, fold] = useState(new Set())
  const rows = rosterRows(o, roles, j, projects, query, folded)
  const [batch, setBatch] = useState(null)
  const group = batch && batch.job === j?.id ? batch.ids : null
  const current = group
    ? {
        id: '@group',
        title: '已选 ' + group.length + ' 人',
        members: group,
        names: group.map((id) => roles.get(id)?.title),
      }
    : j && actor === team.id
      ? team
      : roles.get(actor) || roles.get(j?.live?.[0]?.actor) || roles.values().next().value
  const workers = path.flatMap((job) =>
    (job.instances || []).filter((row) => row.actor === current.id).map((row) => ({ row, job })),
  )
  const instanceId = workers.find((x) => x.row.id === workerId)?.row.id
  function choose(id) {
    pickWorker(null)
    locate(null)
    if (group && id !== team.id) {
      setBatch({ job: j.id, ids: group.includes(id) ? group.filter((x) => x !== id) : [...group, id] })
      return
    }
    setBatch(null)
    if (mode === 'tree') desktop.mode('chat')
    pick(id)
    if (innerWidth <= 720) expand(false)
  }
  useEffect(() => {
    if (!group && current.id !== actor) pick(current.id)
  }, [current.id, actor])
  function clearScope() {
    pickWorker(null)
    setPanel(null)
    setBatch(null)
    locate(null)
    setScope(crypto.randomUUID())
    if (actor === team.id) pick(o.roles[0].id)
  }
  const done = (id) => {
    if (id === groupId) clearScope()
  }
  function tree(byTime) {
    if (mode === 'tree' && byTime === recent) return desktop.mode('float')
    setRecent(byTime)
    search('')
    desktop.mode('tree')
  }
  const side = mode === 'main' ? show : mode === 'tree'
  return (
    <main className={'dialogue' + (side ? ' expanded' : '')}>
      {side && (
        <aside className="chat-side">
          <div className="between">
            <h3>
              <MessagesSquare />
              角色对话
            </h3>
            <button
              className="icon"
              aria-label="收起角色列表"
              onClick={() => (mode === 'tree' ? desktop.mode('float') : expand(false))}
            >
              <PanelLeft />
            </button>
          </div>
          <div className="chat-start">
            <button
              className="btn"
              onClick={() => {
                setRecent(false)
                select(crypto.randomUUID())
              }}
            >
              <MessageSquarePlus />
              新对话
            </button>
          </div>
          {desktop && (
            <div className="desk-tabs">
              <button aria-pressed={recent} onClick={() => setRecent(true)}>
                最近对话
              </button>
              <button aria-pressed={!recent} onClick={() => setRecent(false)}>
                按角色
              </button>
            </div>
          )}
          {!recent && <HistoryLabel onOpen={() => browse({})} />}
          {!recent && (
            <div className="history-picker">
              <HistoryPicker
                rows={records.filter(shown)}
                org={o.id}
                {...{ scope, selected, observe, act, done, select }}
              />
            </div>
          )}
          {recent ? (
            <Recent
              openHistory={browse}
              projects={projects}
              requests={requests}
              rows={records.filter(shown)}
              {...{ o, groupId, select, observe, act, done, status, current }}
            />
          ) : (
            <>
              <input
                aria-label="搜索对话角色"
                placeholder="搜索角色"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              {j && (
                <div className="chat-target">
                  <button
                    className="chat-team"
                    aria-pressed={current === team}
                    aria-label="全体成员"
                    onClick={() => choose(team.id)}
                  >
                    <Users />
                    <span>
                      全体成员<small>负责人指挥 · 团队讨论</small>
                    </span>
                  </button>
                  {(group || canReceive(j, current === team ? o.roles[0].id : current.id)) && (
                    <button
                      className="textlink"
                      onClick={() => setBatch(group ? null : { job: j.id, ids: [] })}
                    >
                      {group ? '退出多选' : '多选'}
                    </button>
                  )}
                </div>
              )}
              <div className="chat-roles">
                {rows.map(({ role: r, depth, via, expandable, expanded }) => (
                  <div
                    className="chat-row"
                    key={(via || 'direct') + r.id}
                    style={{ paddingLeft: Math.min(depth, 5) * 13 }}
                  >
                    {expandable ? (
                      <button
                        className="chat-fold"
                        aria-label={(expanded ? '收起' : '展开') + r.title + '的下属'}
                        aria-expanded={expanded}
                        disabled={!!query.trim()}
                        onClick={() =>
                          fold((prev) => {
                            const f = new Set(prev)
                            if (f.has(r.id)) f.delete(r.id)
                            else f.add(r.id)
                            return f
                          })
                        }
                      >
                        <ChevronRight />
                      </button>
                    ) : (
                      <i />
                    )}
                    <button
                      aria-label={r.title + (via ? '（项目管理）' : '')}
                      aria-pressed={group ? group.includes(r.id) : current.id === r.id}
                      disabled={!!group && !canReceive(j, r.id)}
                      title={r.title}
                      aria-describedby={'state-' + (via || 'direct') + '-' + r.id}
                      onClick={() => choose(r.id)}
                    >
                      {group ? (
                        <input
                          type="checkbox"
                          tabIndex={-1}
                          readOnly
                          checked={group.includes(r.id)}
                          aria-hidden="true"
                        />
                      ) : (
                        <Face r={r} size={31} />
                      )}
                      <span className="role-name">
                        {r.title}
                        <small>{via ? '项目管理' : r.rank ? r.rank + ' 级' : '历史角色'}</small>
                      </span>
                      <span className="role-indicator" id={'state-' + (via || 'direct') + '-' + r.id}>
                        {status(r.id)}
                      </span>
                    </button>
                  </div>
                ))}
                {!rows.length && <p>没有匹配的角色</p>}
              </div>
            </>
          )}
          {desktop && (
            <div className="desk-foot">
              <button
                onClick={() => {
                  desktop.mode('main')
                  nav('office')
                }}
                aria-label="前往 CEO 办公室"
              >
                CEO 办公室
              </button>
              {mode === 'tree' ? (
                <button
                  className="textlink"
                  onClick={() => {
                    desktop.mode('main')
                    nav('office')
                  }}
                >
                  {count} 项待决策
                </button>
              ) : (
                <button className="textlink" onClick={() => desktop.mode('float')}>
                  悬浮窗
                </button>
              )}
            </div>
          )}
        </aside>
      )}
      {browser && (
        <HistoryBrowser
          initial={browser}
          projects={projects}
          requests={requests}
          scope={groupId}
          {...{ select, act, done }}
          org={o.id}
          rows={records.filter(shown)}
          automatic={records.filter((r) => r.automatic).length}
          showAuto={showAuto}
          toggleAuto={(value) => {
            setAuto(value)
            try {
              localStorage.setItem(autoKey, value ? '1' : '0')
            } catch {}
            if (!value && selected?.automatic) clearScope()
          }}
          observe={observe}
          close={() => browse(null)}
        />
      )}
      <AttachmentScope org={o.id} job={j?.id}>
        <ConversationBoundary
          showList={() => (mode === 'main' ? expand(true) : tree(true))}
          floating={
            mode !== 'main' ? { mode, mini, count, recent, tree, title: selected?.title || '新对话' } : null
          }
          setDock={setDock}
          titles={titles}
          fileDrafts={fileDrafts}
          key={JSON.stringify([scope, current.id, current.members, instanceId])}
          instanceId={instanceId}
          models={models}
          workers={workers}
          pickWorker={pickWorker}
          {...{
            o,
            j:
              selectedJob?.prerequisite?.next &&
              selectedJob.prerequisite.next === j?.id &&
              j.preparedBy === selectedJob.prerequisite.decisionRun
                ? j
                : selectedJob,
            path,
            roles,
            choose: (id) => {
              pickWorker(null)
              setBatch(null)
              pick(id)
              locate(null)
            },
            jobs,
            dialogue,
            conversation,
            hit,
            projects,
            open,
            config,
            panel,
            setPanel: (next) => {
              if (next && mode !== 'main') desktop.mode('main')
              if (!next && innerWidth <= 720) expand(false)
              setPanel(next)
            },
            requests,
            role: current,
            act,
            online,
            select,
            toggle: () => (mode === 'main' ? expand(!show) : tree(false)),
          }}
        />
      </AttachmentScope>
    </main>
  )
}
