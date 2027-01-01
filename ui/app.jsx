import { protectActivations } from './activation.mjs'
import { ProjectRelease } from './releases'
import { TopicHistory } from './topics'
import { Trial } from './trial'
import { sourceLabel } from './agent-picker'
import { desktop, DesktopTools, TrayPanel } from './desktop'
import { trayRows } from './tray.mjs'
import { AgentCatalog } from './agent-picker'
import { Prompts } from './prompts'
import { OfficeComposer } from './office'
import { ruleOutcome } from './permissions'
import { ProjectBrowser, ProjectThreads, projectOverview, summaryOf } from './project-threads'
import { timeline, projectBuckets, projectRecovery } from './history.mjs'
import { OfficeReports } from './office-reports'
import { DeleteRecord } from './history'
import { Restart } from './restart'
import { Picker } from './picker'
import { Usage } from './usage'
import { Requests, Inbox, DecisionCount } from './requests'
import { requestGroups } from '../plugins/codex-council/lib/request-groups.mjs'
import { DecisionBrowser } from './decision-browser'
import { preparationFor } from '../plugins/codex-council/lib/lineage.mjs'
import { LearningSummary } from './learning-records'
import { Sessions } from './sessions'
import { OrganizationList } from './batch'
import { readTemplate, readYaml } from './yaml'
import { Dialogue } from './dialogue'
import { Assignment } from './workspace'
import { TaskFacts, stageLabel } from './task-facts'
import { AuditNow } from './audit'
import { Briefs, Copy } from './briefs'
import { Coordination, StudyResult, VoteResult, decisionState, methodsOnly } from './coordination'
import { request, headers, readJSON } from './request'
import { Operations, useOperations, tracked, PendingNotice } from './operations'
import { ConfirmButton } from './common'
import { Reply } from './reply'
import { AttachmentScope } from './attachment'
import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Network,
  MessagesSquare,
  Download,
  Upload,
  FolderKanban,
  ChevronDown,
  Plus,
  Settings,
  Settings2,
  Pencil,
  BriefcaseBusiness,
  Scale,
  FolderOpen,
  Play,
  Pause,
  Clock3,
  History,
  Undo2,
  ArrowUpRight,
} from 'lucide-react'
import { priorityNames, teamFor } from '../plugins/codex-council/lib/relations.mjs'
import Graph from './graph'
import { Forms } from './forms'
import { Face, phases, statuses, fmt, level, IconBtn, modeName } from './common'
import { Streams, LiveSteps } from './streams'
import { syncTurnClock } from './process.mjs'
import { useAppearance } from './appearance'
import { Home } from './home'
import { UsageEntry, UsageView, UsageSummary } from './usage-window'
import { House, ChartNoAxesColumn } from 'lucide-react'
import './style.css'
import './appearance.css'
const tabs = [
  ['home', '首页', House],
  ['graph', '组织架构', Network],
  ['office', 'CEO 办公室', BriefcaseBusiness],
  ['chat', '角色对话', MessagesSquare],
  ['projects', '项目', FolderKanban],
  ['events', '组织决议', Scale],
]
function Job({ j, controls, pendingRequests, jobs, open, act, events, nav, o, projects, talk, online }) {
  const prep = preparationFor(jobs, j)
  const report = j.steps.find((x) => x.phase === 'report')
  const decision = events.find((e) => e.job === j.id)
  const canReplay = j.study && !['running', 'queued', 'stopping'].includes(j.status)
  return (
    <article className="entry">
      <div className="between">
        <div className="inline">
          <span className={'status ' + (prep?.status || j.status)}>
            {prep?.label || statuses[j.status]}
          </span>
          {j.projectName || '组织讨论'} · {j.source}
        </div>
        <time>{fmt(j.created)}</time>
      </div>
      <h3>
        {j.study && j.goal === '根据已选对话审议组织分工与岗位方法。'
          ? '团队分工和工作方法有哪些可以改进？'
          : j.goal}
      </h3>
      {j.kind === 'work' && (
        <TaskFacts
          job={j}
          org={o}
          prep={prep}
          pending={
            pendingRequests.some((x) => x.job === j.id) ||
            j.dialogue?.some((x) => x.status === 'confirming')
          }
        />
      )}
      {controls}
      {j.assignment && <Assignment choice={j.assignment} />}
      {j.study ? <StudyResult {...{ j, e: decision, o, projects }} /> : <VoteResult e={decision} />}
      {j.administrator && decision && <p>{decision.undone ? '组织调整已撤销' : decision.message}</p>}
      {j.kind === 'work' && (
        <small>
          {priorityNames[j.priority ?? 1]}优先级 {j.blocking ? ' · 阻塞其他工作' : ''}
          {j.deadline ? ' · 截止 ' + fmt(j.deadline) : ''}
        </small>
      )}
      {report && decision?.votes && !report.ballot ? (
        <details className="report">
          <summary>查看当时的 CEO 汇报</summary>
          <Reply>{report.summary}</Reply>
        </details>
      ) : (
        report && (
          <div className="report">
            <b>{j.kind === 'audit' ? 'CEO 汇报（表决时）' : 'CEO 汇报'}</b>
            <Copy block>{report.summary}</Copy>
          </div>
        )
      )}
      <LiveSteps j={j} />
      <Coordination cases={j.conflicts} />
      <Usage job={j} jobs={jobs} />
      {j.kind === 'work' &&
        events
          .filter((e) => e.origin === j.id && e.administrator)
          .map((e) => (
            <div className="learning" key={e.id}>
              <b>
                {e.source} · {e.undone ? '已撤销' : e.applied ? '已执行' : '未变更'}
              </b>
              <p>{e.message}</p>
              <button className="textlink" onClick={() => nav('events')}>
                查看组织决议
                <ArrowUpRight />
              </button>
            </div>
          ))}
      {Object.values(j.applications || {}).map((a) => (
        <details key={a.id}>
          <summary>架构调整 · {a.job ? '已排队' : a.decision === 'deny' ? '未获批准' : '未执行'}</summary>
          <p>{a.subject}</p>
          {a.steps.map((x) => (
            <p key={x.actor}>
              {x.role} ·{' '}
              {{ once: '批准本次', permanent: '长期授权', forward: '转交上级', deny: '拒绝' }[x.decision]}　
              {x.reason}
            </p>
          ))}
        </details>
      ))}
      {j.applicationFailures?.map((x, i) => (
        <p className="issue" key={i}>
          审批未完成 · {x}
        </p>
      ))}
      {j.ruleReview && (
        <p className="subtle">
          组织规则 · {j.ruleReview.role} · {ruleOutcome(j.ruleReview)}　{j.ruleReview.reason}
        </p>
      )}
      {!!j.methodConflicts?.length && (
        <details>
          <summary>岗位方法有版本冲突 · {j.methodConflicts.length} 项保留原版本</summary>
          {j.methodConflicts.map((x, i) => (
            <div key={i}>
              <b>
                {x.role} · 提案基于第 {x.previous} 版，提交时已是第 {x.current} 版
              </b>
              <p>{x.proposed}</p>
              {x.evidence?.step && <small>依据 · 步骤 {x.evidence.step}</small>}
            </div>
          ))}
        </details>
      )}
      {!!j.approaches?.length && (
        <p className="subtle">已更新岗位方法论 · {j.approaches.map((x) => x.role).join('、')}</p>
      )}
      {j.kind === 'work' && j.learning && (
        <details className="job-learning">
          <summary>
            岗位复盘 · 新增 {j.learning.candidates} 条候选 · {j.learning.promoted} 条通过试用
          </summary>
          <p>
            复用结果按每个方法每项任务计一次。通过 {j.learning.passed} 次，受阻 {j.learning.failed}{' '}
            次，证据不足 {j.learning.unconfirmed} 次。恢复旧版 {j.learning.reverted} 条。
            {j.learning.local > 0 && '已按验收记录更新手册，省去 ' + j.learning.local + ' 次岗位复盘调用。'}
            {j.learning.external > 0 &&
              '有 ' + j.learning.external + ' 个执行步骤受环境或外部依赖影响，未判定方法失效。'}
          </p>
        </details>
      )}
      {(canReplay || j.learned || decision) && (
        <div className="job-actions" role="group" aria-label="复盘与决议">
          {canReplay && (
            <button className="textlink" onClick={() => open('study', { previous: j })}>
              <History />
              重新复盘
            </button>
          )}
          {j.learned && (
            <button className="textlink" onClick={() => nav('events')}>
              查看岗位学习记录
              <ArrowUpRight />
            </button>
          )}
          {decision && (
            <button className="textlink" onClick={() => nav('events')}>
              {j.study
                ? '查看组织决议'
                : decision.undone
                  ? '决议已撤销'
                  : decision.proposal === 'accepted'
                    ? methodsOnly(decision)
                      ? '候选方法已加入手册'
                      : '组织调整已生效'
                    : decisionState(decision, o) === '等待生效'
                      ? '组织调整待项目结束后生效'
                      : decisionState(decision, o) === '待采纳'
                        ? '待采纳的组织方案'
                        : '查看决议'}{' '}
              <ArrowUpRight />
            </button>
          )}
        </div>
      )}
      {prep ? (
        <p>{prep.detail}</p>
      ) : (
        j.message && <p className="issue">{j.prerequisite?.error || j.message}</p>
      )}
      {prep?.stoppable && (
        <button
          className="btn"
          disabled={!online}
          onClick={() => act({ type: 'cancel', id: prep.audit.id })}
        >
          停止组织调整
        </button>
      )}
      {['running', 'queued'].includes(j.status) && (
        <div className="between">
          <div className="live-tasks">
            {j.live?.length ? (
              j.live.map((x) => (
                <div key={x.key} title={x.task}>
                  <span>{stageLabel(x)}</span>
                  {x.route?.length ? x.route.join(' → ') : x.role}
                  {x.route && x.route.at(-1) !== x.role ? ' · ' + x.role : ''}
                </div>
              ))
            ) : (
              <span>
                {j.status === 'queued'
                  ? j.waitingReason || '等待调度'
                  : j.reflectionCount
                    ? '正在归档会话'
                    : j.study
                      ? '读取选中对话'
                      : '正在协调'}
              </span>
            )}
          </div>
          <button className="btn" disabled={!online} onClick={() => act({ type: 'cancel', id: j.id })}>
            立即终止
          </button>
        </div>
      )}
      {j.status === 'interrupted' && (
        <ConfirmButton
          className="btn"
          question={'已核对旧进程 ' + (j.pid || '') + ' 和目录，可以继续派工？'}
          onConfirm={() => act({ type: 'resolve', id: j.id })}
        >
          解除占用
        </ConfirmButton>
      )}
      <Sessions j={j} talk={talk} />
      <div className="job-actions">
        <Restart job={j} {...{ jobs, o, act, online }} />
        <button
          className="textlink"
          onClick={() => talk(j.id, j.live?.[0]?.actor || j.sessions?.[0]?.actor)}
        >
          查看角色对话
        </button>
        <DeleteRecord
          key={j.id + ':' + j.dialogue?.at(-1)?.id}
          act={act}
          org={o.id}
          row={{ job: j, title: j.goal, id: j.id, messages: j.dialogue || [], preparation: prep }}
        />
      </div>
      {!!j.steps.length && (
        <details>
          <summary>内部协作 · {j.steps.length} 个步骤</summary>
          {j.steps.map((x, i) => (
            <div className="step" key={i}>
              <b>
                {x.attempt > 1 ? (x.phase === 'work' ? '返工' : '再次复核') : phases[x.phase]} · {x.role}{' '}
                {typeof x.approve === 'boolean' ? (x.approve ? '✓ 赞成' : '反对') : ''}
              </b>
              <small>
                {x.model || '默认模型'} / {level[x.effort]} · {(x.duration / 1000).toFixed(1)} 秒
                {x.tokens ? ' · ' + x.tokens.toLocaleString() + ' tokens' : ''}
              </small>
              {x.threadId && (
                <small title={x.threadId}>
                  会话 {x.threadId.slice(-8)} · 第 {x.round} 轮
                </small>
              )}
              {!!x.contextSteps?.length && <small>接续本任务第 {x.contextSteps.join('、')} 步的记录</small>}
              {!!x.route?.length && (
                <small className="route">
                  {x.branch}　{x.route.join(' → ')}
                  {x.via && x.via !== '直属' ? ' · ' + x.via : ''}
                </small>
              )}
              {x.assignments?.map((a) => (
                <p key={a.role} className="assigned">
                  <b>{a.title || a.role}</b>　<Copy>{a.task}</Copy>
                  {a.dependencies?.length ? ' · 等待 ' + a.dependencies.join('、') : ''}
                </p>
              ))}
              {x.deliveries
                ?.filter((d) => d.status === 'blocked')
                .map((d, n) => (
                  <p key={n} className="issue">
                    {d.role} · <Copy>{d.summary}</Copy>
                  </p>
                ))}
              <Copy block>{x.summary}</Copy>
            </div>
          ))}
        </details>
      )}
    </article>
  )
}
function Decision({ e, o, act, projects = [], jobs = [] }) {
  const state = decisionState(e, o)
  const only = methodsOnly(e)
  const undo =
    !e.undone &&
    ((e.linkEdit && e.revision === o.rev) ||
      (e.from && o.roles.some((r) => r.lastMove === e.id)) ||
      (o.undo?.event === e.id && o.undo.rev === o.rev))
  return (
    <article className="entry">
      <div className="between">
        <div className="inline">
          {e.source || '手动'}{' '}
          {state && <span className="status">{state === '已执行' ? '已生效' : state}</span>}
        </div>
        <time>{fmt(e.at)}</time>
      </div>
      <h3>{only ? '建议试用 ' + e.plan.methods.length + ' 条岗位方法' : e.message}</h3>
      <VoteResult e={e} />
      {e.plan?.trial && <Trial trial={e.plan.trial} roles={e.plan.roles} />}
      {e.plan && (
        <div className="decision-scope">
          {e.plan.departures?.map((d) => (
            <p key={d.id}>
              <strong>
                {d.title} → {d.successor}
              </strong>{' '}
              · {d.note}
              {d.projects?.length > 0 && (
                <small>
                  涉及项目 ·{' '}
                  {d.projects.map((id) => projects.find((p) => p.id === id)?.name || '历史项目').join('、')}
                </small>
              )}
            </p>
          ))}
          {e.plan.changes
            ?.filter((c) => !c.startsWith('交接 '))
            .slice(0, 3)
            .map((c, i) => (
              <p key={i}>{c}</p>
            ))}
          <small>
            {state === '已执行'
              ? (e.applied ? fmt(e.applied) + ' 生效' : '已生效') + ' · 后续任务按新配置执行'
              : state === '等待生效'
                ? '待运行中的项目结束后，重新核对组织版本和授权再生效'
                : state === '待采纳'
                  ? '采纳后用于后续任务'
                  : state === '已撤销'
                    ? '调整已撤销'
                    : '本提案未生效'}
            {e.applyError && ' · 自动调整未生效，' + e.applyError}
            {e.job && ' · 来源任务 ' + (jobs.find((j) => j.id === e.job)?.goal?.slice(0, 46) || e.job)}
          </small>
        </div>
      )}
      {e.learned || e.reason || e.citations?.length || e.plan || e.votes?.length ? (
        <details className="decision-evidence">
          <summary>
            {e.learned
              ? '查看 ' + e.participants.length + ' 个岗位的学习结果'
              : e.administrator
                ? '查看调整和交接'
                : e.votes?.length
                  ? '查看提案、表决和依据'
                  : '查看提案与依据'}
          </summary>
          {e.plan?.changes?.length > 3 && e.plan.changes.map((c, i) => <p key={i}>{c}</p>)}
          {e.learned && (
            <>
              {e.participants.map((r, i) => (
                <p key={i}>
                  {r.role} · {r.failed ? '学习失败' : r.added ? r.added + ' 条加入试用' : '无新增方法'}
                  {r.skipped ? ' · 已跳过 ' + r.skipped + ' 条重复、无效或超出容量的方法' : ''}
                </p>
              ))}
              {e.learned.map((m, i) => (
                <div className="learning" key={m.id || i}>
                  <b>
                    {m.role} · {phases[m.phase]} · {m.previous ? '修订' : '新增'} · 第 {m.version} 版
                  </b>
                  <p>适用情况　{m.when}</p>
                  {m.avoid && <p>不适用　{m.avoid}</p>}
                  <p>做法　{m.how}</p>
                  <p>怎么验证　{m.verify}</p>
                  <small title={m.reference.turn}>
                    依据 · {sourceLabel(m.reference.thread)} · {m.reference.title} ·{' '}
                    {String(m.reference.turn).slice(-8)}
                  </small>
                </div>
              ))}
            </>
          )}
          {e.reason && <Copy block>{e.reason}</Copy>}
          {e.citations?.map((c) => (
            <small key={c.thread + ':' + c.turn} className="route" title={c.turn}>
              依据 · {sourceLabel(c.thread)} · {c.title} · {String(c.turn).slice(-8)}
            </small>
          ))}
          {e.plan?.methods?.map((m, i) => (
            <div className="learning" key={m.id || i}>
              <b>
                {e.plan.roles?.find((x) => x.id === m.actor)?.title || m.role || '原岗位'} ·{' '}
                {phases[m.phase]} · 待验证
              </b>
              <p>
                <b>适用情况</b>　<Copy>{m.when}</Copy>
              </p>
              {m.avoid && (
                <p>
                  <b>不适用</b>　<Copy>{m.avoid}</Copy>
                </p>
              )}
              <p>
                <b>做法</b>　<Copy>{m.how}</Copy>
              </p>
              <p>
                <b>怎么验证</b>　<Copy>{m.verify}</Copy>
              </p>
              {m.reference && (
                <small title={m.reference.turn}>
                  {sourceLabel(m.reference.thread)} · 来自「{m.reference.title}」 ·{' '}
                  {String(m.reference.turn).slice(-8)}
                </small>
              )}
            </div>
          ))}
          {(e.votes || (e.administrator && e.plan)) && (
            <>
              {e.votes?.map((v, i) => (
                <div key={i}>
                  <b>
                    {v.title} · {v.approve ? '赞成' : '反对'}
                  </b>
                  <Copy block>{v.summary}</Copy>
                </div>
              ))}
              {e.plan?.departures?.map((x) => (
                <p key={x.id}>
                  <b>
                    {x.title} → {x.successor}
                  </b>
                  <br />
                  <Copy>{x.note}</Copy>
                </p>
              ))}
              {e.plan?.roles?.map((x) => (
                <p key={x.id}>
                  <b>{x.title}</b> · {e.plan.roles.find((r) => r.id === x.parent)?.title || '用户'} ·{' '}
                  {x.model} / {level[x.effort]}
                  {x.voter ? ' · 决策成员' : ''}
                  {x.canManageRules ? ' · 可管理规则' : ''}
                  {x.canManageOrg ? ' · 可管理架构' : ''}
                  {x.canImproveResponse ? ' · 可优化指令响应' : ''}
                  <br />
                  {x.duty}
                </p>
              ))}
            </>
          )}
        </details>
      ) : null}
      {state === '待采纳' && (
        <div className="group">
          <button
            className="btn primary"
            onClick={() => act({ type: 'decide', id: e.id, accept: true }, '决议已生效')}
          >
            采纳方案
          </button>
          <button className="btn" onClick={() => act({ type: 'decide', id: e.id, accept: false })}>
            放弃
          </button>
        </div>
      )}
      {undo && (
        <button className="btn" onClick={() => act({ type: 'undo', id: e.id }, '调整已撤销')}>
          <Undo2 />
          撤销调整
        </button>
      )}
    </article>
  )
}
function Pages({
  taskLink,
  pendingRequests,
  inbox,
  officeDrafts,
  sendKey,
  network,
  tab,
  nav,
  o,
  projects,
  jobs,
  events,
  open,
  act,
  online,
  talk,
}) {
  const office = tab === 'office',
    decisions = tab === 'events'
  const [initial, clearInitial] = useState(taskLink)
  const [selectedProjects, choose] = useState([])
  const projectGroups = decisions
    ? []
    : office
      ? projectBuckets(timeline(o, jobs), projects, [...pendingRequests, ...inbox.proposals]).filter(
          (g) => g.id !== '@chat',
        )
      : projectOverview(o, jobs, projects, pendingRequests)
  const scopes = new Map(projects.map((p) => [p.id, [p.id, p.name]]))
  for (const g of projectGroups) scopes.set(g.id, [g.id, g.name, summaryOf(g)])
  const filter = selectedProjects.filter((id) => scopes.has(id))
  const list = office
    ? jobs.filter(
        (j) => !filter.length || filter.includes(j.project || j.study?.project || '@organization'),
      )
    : decisions
      ? events
      : projects
  return (
    <main className="page">
      <section
        className={
          'content ' + (!office && !decisions ? 'project-page' : office ? 'office-page' : 'dec-page')
        }
      >
        <div className="between title">
          <h1>{tabs.find((t) => t[0] === tab)[1]}</h1>
          {(office
            ? list.some((j) => ['queued', 'running'].includes(j.status))
            : decisions
              ? events.some((e) => e.proposal === 'pending')
              : list.length > 0) && (
            <button
              className="btn batch-trigger"
              onClick={() =>
                open('batch', {
                  group: office ? 'office' : decisions ? 'events' : 'projects',
                  projectIds: filter,
                })
              }
            >
              多选
            </button>
          )}
          {office ? (
            <Picker
              multiple
              label="筛选项目"
              value={filter.length ? filter : ['']}
              onChange={(ids) => {
                clearInitial(null)
                choose(filter.length && ids.includes('') ? [] : ids.filter(Boolean))
              }}
              options={[['', '全部项目'], ...scopes.values()]}
              placeholder="全部项目"
            />
          ) : decisions ? (
            <div className="group decisions-actions">
              <button className="btn" onClick={() => open('study')}>
                <History />
                从对话复盘
              </button>
              <button className="btn" onClick={() => open('policy')}>
                <Settings2 />
                {o.autoStructure === false ? '复盘设置' : modeName[o.policy.mode]}
              </button>
            </div>
          ) : (
            <div className="group">
              <button className="btn" onClick={() => open('takeover')}>
                <History />
                从会话接手
              </button>
              <button className="btn" onClick={() => open('project')}>
                <Plus />
                接入项目
              </button>
            </div>
          )}
        </div>
        {office && inbox && (
          <Inbox
            {...{ o, projects, act }}
            {...inbox}
            renderDecision={(e) => (
              <AttachmentScope org={o.id} job={e.job}>
                <Decision {...{ e, o, act, projects, jobs }} />
              </AttachmentScope>
            )}
          />
        )}
        {office && (
          <OfficeComposer
            key={o.id}
            drafts={officeDrafts}
            {...{ o, projects, open, online, act, talk, sendKey }}
          />
        )}
        {office && (
          <>
            <OfficeReports
              key={JSON.stringify(filter)}
              groups={projectGroups.filter((g) => !filter.length || filter.includes(g.id))}
              {...{ o, events, talk }}
              initial={initial}
            >
              {(j, controls) => (
                <AttachmentScope key={j.id} org={o.id} job={j.id}>
                  <Job
                    {...{
                      j,
                      controls,
                      pendingRequests,
                      jobs,
                      open,
                      act,
                      events,
                      nav,
                      o,
                      projects,
                      talk,
                      online,
                    }}
                  />
                </AttachmentScope>
              )}
            </OfficeReports>
            <LearningSummary key={o.id} jobs={list} o={o} talk={talk} filtered={filter.length > 0} />
          </>
        )}
        {decisions && (
          <div className="between intro decision-intro">
            <div>
              <h3>{o.roles.filter((r) => r.voter).length} 位决策者</h3>
              <p>
                {o.autoStructure === false
                  ? '架构变更需你采纳。复盘、表决和岗位学习照常进行。'
                  : '授权角色可直接调整架构。集体方案须至少两票赞成且过半，' +
                    (o.policy.mode === 'auto' ? '通过后自动执行。' : '通过后由你采纳。')}
              </p>
            </div>
            <div className="between decision-tools">
              <button className="btn" onClick={() => open('send', { kind: 'audit' })}>
                发起讨论
              </button>
              <AuditNow {...{ o, jobs, act, nav, online }} />
            </div>
          </div>
        )}
        {!office && !list.length && (!decisions || !jobs.some((j) => j.kind === 'work')) && (
          <div className="empty">
            {decisions ? <History /> : <FolderOpen />}
            <h2>{decisions ? '暂无调整记录' : '接入第一个项目'}</h2>
            <p>
              {decisions
                ? '组织提案、表决和人员调整会保留在这里。'
                : projects.length
                  ? '可以让 CEO 安排一次维护，或发起组织讨论。'
                  : '选择本机目录、维护目标和执行周期。'}
            </p>
            {!decisions && (
              <button className="btn primary" onClick={() => open('project')}>
                接入项目
              </button>
            )}
          </div>
        )}
        {decisions && (!!events.length || jobs.some((j) => j.kind === 'work')) && (
          <DecisionBrowser {...{ events, jobs, o }}>
            {(p) => (
              <AttachmentScope key={p.id} org={o.id} job={p.job}>
                <Decision e={p} {...{ act, o, projects, jobs }} />
              </AttachmentScope>
            )}
          </DecisionBrowser>
        )}
        {!decisions && !office && (
          <ProjectBrowser key={o.id} projects={projects} groups={projectGroups}>
            {(p) => (
              <article key={p.id} className="entry project">
                <div className="between">
                  <h2>{p.name}</h2>
                  <IconBtn title="项目设置" onClick={() => open('project', p)}>
                    <Settings2 />
                  </IconBtn>
                </div>
                <small>{p.directory}</small>
                <div>
                  <small>
                    技术复核 ·{' '}
                    {p.review === 'adaptive'
                      ? '由组织按任务安排'
                      : p.review === 'parent'
                        ? '执行人的直属上级'
                        : p.review === 'none'
                          ? '仅按关系复核'
                          : o.roles.find((r) => r.id === p.review)?.title}
                  </small>
                </div>
                <p>{p.goal}</p>
                {p.handover && (
                  <details className="project-handover">
                    <summary>交接记录 · {p.handover.thread.title} · {p.handover.turns} 轮</summary>
                    <small>整理于 {fmt(p.handover.at)} · 原会话快照，后续进展以项目和新任务为准</small>
                    {p.handover.materialSummary && <small>{p.handover.materialSummary}</small>}
                    {Object.entries({
                      goal: '目标', progress: '当时进度', next: '待办', preferences: '开发偏好',
                      constraints: '项目约束', verification: '验证情况',
                    }).map(([key, label]) => (
                      <p key={key}><b>{label}</b>　{p.handover.brief[key] || '未提及'}</p>
                    ))}
                    <ConfirmButton className="danger" question="后续任务不再附带此记录，已有任务和原会话保留。确定移除？"
                      onConfirm={() => act({ type: 'forgetHandover', id: p.id })}>
                      移除交接记录
                    </ConfirmButton>
                  </details>
                )}
                <ProjectRelease project={p} projects={projects} act={act} />
                <TopicHistory project={p} jobs={jobs} act={act} />
                <Trial
                  trial={o.deliveryTrials?.find((t) => t.project === p.id)}
                  roles={o.roles}
                  stop={(trial) => act({ type: 'stopTrial', id: p.id, trial }, '新任务已恢复常规分工。')}
                />
                <ProjectThreads expanded group={projectGroups.find((g) => g.id === p.id)} talk={talk} />
                {jobs
                  .filter((j) => j.project === p.id && ['queued', 'running', 'stopping'].includes(j.status))
                  .map((j) => (
                    <div className="between project-stop" key={j.id}>
                      <span>
                        {statuses[j.status]} · {j.goal.slice(0, 60)}
                      </span>
                      <button
                        className="btn destructive"
                        disabled={!online || j.status === 'stopping'}
                        onClick={() =>
                          act({ type: 'cancel', id: j.id }, '已请求停止该任务，保留已写入的文件。')
                        }
                      >
                        {j.status === 'stopping' ? '停止中…' : '立即终止'}
                      </button>
                    </div>
                  ))}
                <Restart job={projectRecovery(jobs, p)} {...{ jobs, o, act, online }} />
                <div className="inline">
                  <Clock3 />
                  {!p.interval ? '手动' : p.paused ? '周期已暂停' : '下次 ' + fmt(p.next)} ·{' '}
                  {p.manager
                    ? o.roles.find((r) => r.id === p.manager)?.title +
                      ' 负责 · ' +
                      teamFor(o.links, p).length +
                      ' 位成员'
                    : o.roles.find((r) => r.id === p.owner)?.title || 'CEO 逐级派工'}{' '}
                  · {priorityNames[p.priority ?? 1]}优先级 · {p.write ? '允许写入' : '只读'} ·{' '}
                  {p.network === 'on' || (!p.network && network) ? '可联网' : '离线'}
                </div>
                <div className="group">
                  <button className="btn" onClick={() => open('send', { id: p.id, goal: p.goal })}>
                    <Play />
                    从头运行
                  </button>
                  {!!p.interval && (
                    <button className="btn" onClick={() => act({ type: 'pause', id: p.id })}>
                      {p.paused ? <Play /> : <Pause />}
                      {p.paused ? '恢复周期' : '暂停周期'}
                    </button>
                  )}
                  <ConfirmButton
                    className="danger"
                    question="移除项目及维护计划？目录和历史记录会保留。"
                    onConfirm={() => act({ type: 'archive', id: p.id })}
                  >
                    移除
                  </ConfirmButton>
                </div>
              </article>
            )}
          </ProjectBrowser>
        )}
      </section>
    </main>
  )
}
function App() {
  const inflight = useRef(new Set())
  const appearance = useAppearance()
  const [usage, overlay] = useState('')
  const [, tick] = useState(0)
  const refreshBudget = () => tick((v) => v + 1)
  useEffect(() => {
    const timer = setInterval(refreshBudget, 60000)
    return () => clearInterval(timer)
  }, [])
  const [mode, setMode] = useState('main')
  const [edge, setEdge] = useState(null)
  const [focusDecision, setDecision] = useState(null)

  const officeDrafts = useRef(new Map())
  const drafts = useRef(new Map()).current
  const [conversation, focusChat] = useState(null)
  const [dock, setDock] = useState(null)
  const [state, set] = useState(null),
    [tab, setTab] = useState(() => {
      const requested = new URLSearchParams(window.location.search).get('tab')
      return tabs.some(([key]) => key === requested) ? requested : window.sinanRequest ? 'graph' : 'home'
    }),
    [orgId, pick] = useState(() => {
      try {
        return localStorage.getItem('org')
      } catch {
        return null
      }
    })
  const [menu, expand] = useState(false),
    [dialog, modal] = useState(null),
    [toast, flash] = useState(''),
    [online, connected] = useState(null)
  const [taskLink, setTaskLink] = useState(null)
  function nav(page, job = null) {
    overlay('')
    setTaskLink(page === 'office' ? job : null)
    setTab(page)
  }
  const picker = useRef()
  const timer = useRef()
  // The embedded bridge parses this header into a required numeric seq,
  // including the initial read. Web can omit it until the first response.
  const etag = useRef(window.sinanRequest ? '"-1"' : null)
  function notify(msg) {
    flash(msg)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => flash(''), 4200)
  }
  const latest = useRef()
  const reading = useRef()
  const page = useRef()
  page.current = { tab, orgId, dialog, mode }
  const operations = useOperations({ accept, latest, load, notify, drafts })
  function accept(s, tag) {
    if (
      !Number.isSafeInteger(s?.seq) ||
      s.seq < 0 ||
      !s.orgs?.length ||
      ![s.orgs, s.jobs, s.events, s.projects].every(Array.isArray)
    )
      throw Error('状态记录不完整')
    if (s.seq < latest.current?.seq) return false
    // A POST has no validator for GET /state. Keep the accepted one at the
    // same revision. Older bridges expose only the sequence number.
    if (tag || s.seq !== latest.current?.seq) etag.current = tag || '"' + s.seq + '"'
    latest.current = s
    syncTurnClock(s.serverTime)
    set(s)
    modal((d) => (d && !s.orgs.some((x) => x.id === d.org) ? null : d))
    return true
  }
  function load() {
    if (reading.current) return reading.current
    reading.current = (async () => {
      try {
        const res = await readJSON('/api/state', {
          headers: etag.current ? { ...headers, 'If-None-Match': etag.current } : headers,
        })
        if (res.status === 304 && latest.current) {
          connected(true)
        } else {
          if (!res.ok) throw Error()
          if (accept(res.body, res.etag)) connected(true)
        }
        return latest.current
      } catch {
        connected(false)
      } finally {
        reading.current = null
      }
    })()
    return reading.current
  }
  async function retry() {
    if (!latest.current) connected(null)
    try {
      await desktop?.retry()
      await load()
    } catch {
      connected(false)
    }
  }
  useEffect(() => {
    load()
    const interval = setInterval(load, ['chat', 'office', 'home', 'usage'].includes(tab) ? 900 : 3600)
    function keys(e) {
      if (document.querySelector('dialog[open],.shade') && e.key !== 'Escape') return
      const digit = e.code?.match(/^Digit([1-6])$/)?.[1] || e.key
      if ((e.metaKey || e.ctrlKey) && e.altKey && /^[1-6]$/.test(digit) && page.current.mode === 'main') {
        e.preventDefault()
        nav(tabs[Number(digit) - 1][0])
      }
      if (e.key === 'Escape') {
        modal(null)
        expand(false)
      }
    }
    document.addEventListener('keydown', keys)
    return () => {
      clearInterval(interval)
      document.removeEventListener('keydown', keys)
    }
  }, [tab])
  useEffect(
    () =>
      desktop?.onCommand((cmd) => {
        if ('edge' in cmd) setEdge(cmd.edge)
        if (cmd.mode) {
          setMode(cmd.mode)
          if (cmd.mode !== 'main') nav('chat')
        }
        if (!state) return
        if (cmd.page || cmd.job) modal(null)
        if (cmd.page === 'settings') open('settings')
        if (cmd.page === 'office' && (!cmd.org || cmd.org === o.id)) {
          setDecision(cmd.decision ? { key: cmd.decision } : null)
          nav('office')
        }
        if (cmd.page === 'new') talk(crypto.randomUUID(), o.roles[0].id)
        if (cmd.job && cmd.org === o.id) talk(cmd.job, cmd.actor)
      }),
    [state, orgId],
  )
  useEffect(() => {
    if (mode !== 'main' && dialog) desktop.mode('main')
  }, [mode, dialog])
  useEffect(() => {
    if (!desktop || mode === 'main') return
    let pass = false
    function move(e) {
      const ignore = e.target.matches('html, body, #root, .shell')
      if (ignore === pass) return
      pass = ignore
      desktop.passThrough(pass)
    }
    function escape(e) {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !document.querySelector('[role="dialog"],[role="listbox"]')
      )
        desktop.mode(mode === 'float' ? 'mini' : 'float')
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('keydown', escape)
      if (pass) desktop.passThrough(false)
    }
  }, [mode])
  if (!state)
    return (
      <div className="empty" role="status">
        {online === false ? (
          <>
            无法连接司南{' '}
            <button className="btn" onClick={retry}>
              重新连接
            </button>
          </>
        ) : (
          '正在连接司南…'
        )}
      </div>
    )
  const o = state.orgs.find((x) => x.id === orgId) || state.orgs[0]
  const filter = (rows) => rows.filter((x) => x.org === o.id)
  const projects = filter(state.projects),
    jobs = filter(state.jobs),
    events = filter(state.events)
  const groups = requestGroups(state)
  const inbox = {
    focusDecision,
    groups: groups.filter((g) => g.first.org === o.id),
    proposals: events.filter((e) => decisionState(e, o) === '待采纳'),
    drafts,
  }
  const count = inbox.groups.reduce((n, g) => n + g.items.length, inbox.proposals.length)
  const rows = desktop ? trayRows(o, jobs, inbox) : []
  function selectOrg(id) {
    focusChat(null)
    pick(id)
    try {
      localStorage.setItem('org', id)
    } catch {}
    nav('graph')
    expand(false)
  }
  function open(type, data = {}) {
    expand(false)
    modal({ type, data, org: o.id, rev: o.rev })
  }
  async function act(action, msg, active = () => true) {
    const key = JSON.stringify([dialog?.org ?? o.id, action])
    const pending = inflight.current
    if (pending.has(key)) return false
    pending.add(key)
    try {
      return await submitAction(action, msg, active)
    } finally {
      pending.delete(key)
    }
  }
  async function submitAction(action, msg, active) {
    const body = { org: dialog?.org ?? o.id, rev: dialog?.rev ?? o.rev, ...action }
    const visible = () =>
      page.current.tab === tab && page.current.orgId === orgId && page.current.dialog === dialog && active()
    if (tracked(action)) return operations.run(body, msg, visible)
    try {
      const response = await request('/api/action', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const result = await response.json()
      if (!response.ok) throw Error(result.error)
      accept(result.state)
      if (action.type === 'settings' && action.section === 'permissions') {
        const org = dialog?.org ?? o.id
        const rev = result.state.orgs.find((r) => r.id === org).rev
        modal((d) => (d?.type === 'settings' && d.org === org ? { ...d, rev } : d))
        return { rev, revision: result.state.settings.revision }
      }
      if (msg) notify(msg)
      return result.result ?? true
    } catch (e) {
      notify(e.message)
      load()
      return false
    }
  }
  async function transfer(file) {
    expand(false)
    try {
      if (file.size > 16 * 1024 * 1024) throw Error('组织包过大。')
      if (/\.ya?ml$/i.test(file.name)) {
        const value = readYaml(await file.text())
        if (value?.format !== 'sinan.organization') {
          if (file.size > 2 * 1024 * 1024) throw Error('请使用不超过 2 MB 的 YAML 模板。')
          return open('create', { initial: readTemplate(value, state.models) })
        }
        return await importBundle(JSON.stringify(value))
      }
      const body = await file.text()
      try {
        JSON.parse(body)
      } catch {
        throw Error('请选择有效的 YAML 模板或司南组织包。')
      }
      await importBundle(body)
    } catch (e) {
      notify(e.message)
    }
  }
  async function importBundle(body) {
    const res = await request('/api/import', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body,
    })
    const data = await res.json()
    if (!res.ok) throw Error(data.error)
    accept(data.state)
    selectOrg(data.result)
    modal(null)
    const org = data.state.orgs.find((x) => x.id === data.result)
    notify('已导入「' + org.name + '」' + (org.bindings?.length ? '，请在接入项目时绑定目录。' : ''))
  }
  function talk(job, actor, instanceId) {
    focusChat({ org: o.id, job, actor, instanceId })
    nav('chat')
  }
  const usageProps = { jobs, o, projects, nav, refresh: refreshBudget }
  const detail = () => (appearance.t.usagePage ? nav('usage') : overlay('detail'))
  const entries =
    appearance.t.usagePage || tab === 'usage' ? [...tabs, ['usage', '用量与预算', ChartNoAxesColumn]] : tabs
  const props = {
    pendingRequests: inbox.groups.flatMap((g) => g.items),
    network: state.settings?.network,
    o,
    jobs,
    projects,
    events,
    open,
    act,
    notify,
    nav,
    tab,
    online,
    talk,
  }
  return (
    <AgentCatalog.Provider value={state.agents}>
      <div
        className="shell"
        data-nav={mode === 'main' ? appearance.t.nav : undefined}
        data-mac={desktop?.mac || undefined}
        data-desktop={desktop ? mode : undefined}
        onClick={() => expand(false)}
      >
        <Operations.Provider value={operations}>
          {appearance.editor}
          {usage && (
            <UsageView
              key={o.id + usage}
              {...usageProps}
              mode={usage}
              detail={detail}
              close={() => overlay('')}
            />
          )}
          <header>
            <div className="left">
              <img src={window.sinanLogo || '/compass.svg'} alt="" />
              <strong>司南</strong>
              <i />
              <div className="menu" onClick={(e) => e.stopPropagation()}>
                <button className="orgname" onClick={() => expand(!menu)}>
                  <span>{o.name}</span>
                  <ChevronDown />
                </button>
                <input
                  type="file"
                  hidden
                  ref={picker}
                  aria-label="导入组织文件"
                  accept=".yaml,.yml,.json,application/json"
                  onChange={(e) => {
                    const file = e.target.files[0]
                    e.target.value = ''
                    if (file) transfer(file)
                  }}
                />
                {menu && (
                  <div className="results">
                    <OrganizationList {...{ o, orgs: state.orgs, open, selectOrg }} />
                    <button onClick={() => open('rename')}>
                      <Pencil />
                      修改名称
                    </button>
                    <button onClick={() => open('create')}>
                      <Plus />
                      新建组织
                    </button>
                    <button onClick={() => open('export', { importBundle })}>
                      <Download />
                      组织 YAML 与导出
                    </button>
                    <button
                      onClick={() => {
                        expand(false)
                        picker.current.click()
                      }}
                    >
                      <Upload />
                      导入 YAML 或 JSON
                    </button>
                  </div>
                )}
              </div>
            </div>
            <nav>
              {entries.map(([key, t, Icon]) => (
                <button
                  key={key}
                  className={tab === key ? 'on' : ''}
                  aria-label={t}
                  title={
                    key === 'usage'
                      ? t
                      : t +
                        '  ·  ' +
                        (desktop?.mac ? '⌘⌥' : 'Ctrl+Alt+') +
                        (tabs.findIndex((x) => x[0] === key) + 1)
                  }
                  aria-current={tab === key ? 'page' : undefined}
                  aria-description={key === 'office' && count ? count + ' 项待决策' : undefined}
                  onClick={() => {
                    if (key === 'chat' && tab !== key) focusChat(null)
                    nav(key)
                  }}
                >
                  <Icon />
                  <span className="nav-name">{t}</span>
                  {key === 'office' && <DecisionCount count={count} />}
                  {key === 'events' &&
                    events.some((e) => e.proposal === 'pending' && e.revision === o.rev) && <b />}
                </button>
              ))}
            </nav>
            <div className="right">
              <span className={'connection ' + (online ? '' : 'bad')}>
                <i />
                {online ? '服务在线' : '离线'}
              </span>
              {['main', 'chat'].includes(mode) && (
                <Requests
                  state={state}
                  act={act}
                  dock={tab === 'chat' ? dock : null}
                  inChat={tab === 'chat'}
                  groups={groups}
                  drafts={drafts}
                  office={tab === 'office'}
                />
              )}
              <UsageEntry {...usageProps} show={() => (appearance.t.quick ? overlay('peek') : detail())} />
              {appearance.button}
              <DesktopTools {...{ o, rows, count, online }} />
              <IconBtn title="司南设置" onClick={() => open('settings')}>
                <Settings />
              </IconBtn>
            </div>
          </header>
          {!online && (
            <div role="status" className="pending-notice">
              更新暂停，保留上次记录。
              <button className="textlink" onClick={retry}>
                重新连接
              </button>
            </div>
          )}
          {operations.pending
            .filter((x) => x.org === o.id && !x.opening)
            .map((op) => (
              <PendingNotice key={op.operationId} op={op} />
            ))}
          <Streams
            org={o}
            jobs={jobs}
            seq={state.seq}
            enabled={
              online &&
              ['chat', 'office', 'events', 'projects'].includes(tab) &&
              (jobs.some((x) => x.status === 'running') ||
                [o, ...jobs].some((x) => x.dialogue?.some((m) => m.status === 'thinking')))
            }
          >
            <Briefs org={o.id} key={o.id}>
              {tab === 'usage' ? (
                <UsageView mode="page" {...usageProps} key={o.id} />
              ) : tab === 'home' ? (
                <Home
                  key={o.id}
                  summary={appearance.t.summary && <UsageSummary {...usageProps} detail={detail} />}
                  {...props}
                  theme={appearance.t}
                  {...{ count, officeDrafts, inbox }}
                  sendKey={state.settings?.sendKey}
                />
              ) : tab === 'graph' ? (
                <Graph scheme={appearance.scheme} key={o.id} {...props} />
              ) : tab === 'chat' ? (
                <Dialogue
                  models={state.models}
                  mode={mode}
                  mini={{
                    edge,
                    running: rows.filter((row) => row.section === 'running').length,
                    topic: rows.find((r) => r.section === 'pending' || r.section === 'running')?.title,
                  }}
                  count={count}
                  setDock={setDock}
                  requests={state.requests}
                  config={state.settings}
                  key={o.id}
                  {...props}
                  initial={conversation?.org === o.id ? conversation : null}
                />
              ) : (
                <Pages
                  taskLink={taskLink}
                  key={o.id + tab + (taskLink || '')}
                  inbox={inbox}
                  {...props}
                  officeDrafts={officeDrafts}
                  sendKey={state.settings?.sendKey}
                />
              )}
              {dialog?.type === 'prompts' ? (
                <Prompts
                  key={o.id}
                  jobs={jobs}
                  o={o}
                  projects={projects}
                  models={state.models}
                  act={act}
                  close={() => modal(null)}
                />
              ) : (
                dialog && (
                  <Forms
                    key={dialog.type}
                    {...props}
                    dialog={dialog}
                    models={state.models}
                    state={state}
                    navigate={nav}
                    selectOrg={selectOrg}
                    close={() => modal(null)}
                  />
                )
              )}
            </Briefs>
          </Streams>
        </Operations.Provider>
        {toast && (
          <div className="toast" role="status">
            {toast}
          </div>
        )}
      </div>
    </AgentCatalog.Provider>
  )
}
protectActivations(document)
createRoot(document.getElementById('root')).render(desktop?.panel ? <TrayPanel /> : <App />)
