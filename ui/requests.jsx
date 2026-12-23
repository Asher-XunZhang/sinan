import { mergeable } from '../plugins/codex-council/lib/request-groups.mjs'
import { fmt } from './common'
import { Picker } from './picker'
import { createPortal } from 'react-dom'
import React, { useState, useEffect } from 'react'
import { executors, teamCandidates } from '../plugins/codex-council/lib/relations.mjs'
import { Modal } from './common'
import { MessageSquareWarning, ChevronDown, Check } from 'lucide-react'
const titles = {
  business: '确认任务',
  command: '允许执行这条命令？',
  network: '允许本次网络访问？',
  permissions: '授予本轮额外权限？',
  files: '允许本次文件修改？',
  input: '需要你补充信息',
  clarify: '请选择',
}
function Card({ roles, entry: x, next, act, projects, close, inline, count, drafts, office }) {
  const [values, set] = useState(drafts.get(x.id)?.values || (x.suggestion ? [x.suggestion] : [])),
    [project, pick] = useState(drafts.get(x.id)?.project || x.projectId || ''),
    [name, rename] = useState(drafts.get(x.id)?.name ?? x.topic?.slice(0, 60) ?? ''),
    [note, changeNote] = useState(drafts.get(x.id)?.note || ''),
    [busy, wait] = useState(false)
  const selected = projects.find((p) => p.id === project)
  const [prior, remember] = useState('')
  const fresh = x.canCreate && project === 'new'
  const combine = mergeable(x, next)
  useEffect(() => {
    drafts.set(x.id, { values, project, name, note })
  }, [x.id, values, project, name, note, drafts])
  const business = x.kind === 'business'
  const clarification = x.kind === 'clarify'
  const input = business || x.kind === 'input' || clarification
  const ok =
    (!business || x.active || (fresh ? !!name.trim() : projects.some((p) => p.id === project))) &&
    !x.questions?.some((q, i) => !values[i]?.trim())
  async function submit(allow) {
    wait(true)
    await act(
      {
        type: business || clarification ? 'confirmMessage' : 'respond',
        org: x.org,
        rev: x.rev,
        job: x.job,
        id: x.id,
        allow,
        values,
        project: fresh ? undefined : project,
        newProject: fresh && allow ? name.trim() : undefined,
        editVersion: x.editVersion,
        supplement:
          business && note.trim() ? [x.supplement, note.trim()].filter(Boolean).join('\n') : undefined,
      },
      allow ? '已提交' : clarification ? '已取消' : '已拒绝',
    )
    wait(false)
  }
  const queue = count > 1 ? ' · 还有 ' + (count - 1) + ' 项待确认' : ''
  const panel = (
    <section
      className="ask-panel"
      aria-label={titles[x.kind]}
      onKeyDown={(e) => {
        if (inline && e.key === 'Escape' && !e.nativeEvent.isComposing) close?.()
      }}
    >
      {inline && !office ? (
        <div className="ask-heading">
          <small>
            {x.role} · {titles[x.kind]}
            {queue}
          </small>
          <button className="icon" aria-label="收起问题" onClick={close}>
            <ChevronDown />
          </button>
        </div>
      ) : (
        <small>
          {x.orgName} · {x.role} {x.project && ' · ' + x.project}
          {office && ' · ' + titles[x.kind]}
          {queue}
        </small>
      )}
      {(!inline || business || office) && <p>{x.goal}</p>}
      {x.reason && <strong>{x.reason}</strong>}
      {business && !x.active && (
        <p>
          拟由「{x.assignment?.toTitle || x.role}」{x.assignment?.team ? '安排团队执行' : '执行'}。
          {x.assignment?.reason}
        </p>
      )}
      {x.network && (
        <pre>
          {x.network.protocol}://{x.network.host}
        </pre>
      )}
      {x.command && <pre>{x.command}</pre>}
      {x.cwd && <p>工作目录　{x.cwd}</p>}
      {x.root && <p>请求写入的目录　{x.root}</p>}
      {x.changes?.map((c, i) => (
        <pre key={i}>
          {c.path}
          {'\n'}
          {c.diff}
        </pre>
      ))}
      {x.permissions && <pre>{JSON.stringify(x.permissions, null, 2)}</pre>}
      {x.questions?.map((q, i) => {
        const update = (v) =>
          set((old) => {
            const next = [...old]
            next[i] = v
            return next
          })
        return (
          <fieldset key={i}>
            <legend>{q.question}</legend>
            {q.options?.map((option, k) => (
              <button
                className="ask-option"
                key={option.label}
                aria-pressed={values[i] === option.label}
                onClick={() => update(option.label)}
              >
                {inline && (
                  <span className="ask-marker" aria-hidden="true">
                    {values[i] === option.label ? <Check /> : k + 1}
                  </span>
                )}
                <span>
                  {option.label}
                  {option.description && <small>{option.description}</small>}
                </span>
              </button>
            ))}
            {x.suggestion ? (
              <textarea
                aria-label={q.question}
                rows={3}
                maxLength={1000}
                value={values[i] || ''}
                onChange={(e) => update(e.target.value)}
              />
            ) : (
              <input
                aria-label={q.question}
                maxLength={business || clarification ? 1000 : 4000}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.repeat && !busy && ok)
                    submit(true)
                }}
                value={values[i] || ''}
                placeholder={q.options?.length ? '选择或填写答案' : '填写答案'}
                onChange={(e) => update(e.target.value)}
              />
            )}
          </fieldset>
        )
      })}
      {business && x.supplement && <p className="confirmation-extra">已补充 · {x.supplement}</p>}
      {combine && (
        <div className="confirmation-merge">
          <small>同一对话还有一条待确认</small>
          <p>{next.goal}</p>
          <button
            type="button"
            className="textlink"
            disabled={busy}
            onClick={async () => {
              wait(true)
              await act(
                {
                  type: 'confirmMessage',
                  org: x.org,
                  rev: x.rev,
                  id: x.id,
                  allow: true,
                  editVersion: x.editVersion,
                  merge: next.id,
                  mergeVersion: next.editVersion,
                },
                '已合并，请核对后确认',
              )
              wait(false)
            }}
          >
            作为补充合并到本任务
          </button>
        </div>
      )}
      {business && !x.active && (
        <div className="confirmation-picker">
          {(!x.canCreate && !projects.length) ||
          (x.projectId && !projects.some((p) => p.id === x.projectId))
            ? '暂无获授权的项目，请核对分工或取消。'
            : '执行项目'}
          {x.canCreate && (
            <div className="destination" role="group" aria-label="项目来源">
              <button
                type="button"
                aria-pressed={!fresh}
                onClick={() => {
                  if (fresh) pick(prior)
                }}
              >
                已有项目
              </button>
              <button
                type="button"
                aria-pressed={fresh}
                onClick={() => {
                  if (!fresh) {
                    remember(project)
                    pick('new')
                  }
                }}
              >
                新建空白项目
              </button>
            </div>
          )}
          {!fresh && (
            <Picker
              label="执行项目"
              value={project}
              onChange={pick}
              disabled={!!x.projectId}
              options={[
                ['', '选择项目'],
                ...projects.map((p) => [p.id, p.name, p.write ? '可写' : '只读']),
              ]}
            />
          )}
          {selected && (
            <small>
              {selected.directory} · {selected.write ? '可写' : '只读'} · 复核由
              {selected.review === 'adaptive'
                ? '组织按任务安排'
                : selected.review === 'parent'
                  ? '执行人的直属上级负责'
                  : selected.review === 'none'
                    ? '协作关系决定'
                    : (roles.find((r) => r.id === selected.review)?.title || '项目配置') + '负责'}
            </small>
          )}
        </div>
      )}
      {fresh && (
        <label>
          新项目名称
          <input
            aria-label="新项目名称"
            value={name}
            maxLength={80}
            onChange={(e) => rename(e.target.value)}
            placeholder="自定义项目名称"
          />
          <small>
            确认后在 ~/Sinan Projects/ 下新建独立可写目录，目录名自动生成，由组织按任务安排复核。
          </small>
        </label>
      )}
      {business && (
        <label>
          补充要求（选填）
          <textarea
            rows={2}
            maxLength={Math.max(0, 2000 - (x.supplement?.length || 0) - (x.supplement ? 1 : 0))}
            aria-label="补充要求"
            value={note}
            onChange={(e) => changeNote(e.target.value)}
            placeholder="例如，由团队自选题目，交付可运行的示例"
          />
        </label>
      )}
      {business && !x.active && !project && x.canCreate && (
        <small>还差一步，选择已有项目或新建空白项目，再确认执行。</small>
      )}
      {!input && (
        <p>
          这可能超出原有沙箱权限。{x.kind === 'permissions' ? '授权持续至本轮结束。' : '仅批准本次请求。'}
        </p>
      )}
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={() => submit(false)}>
          {business ? '取消执行' : clarification ? '取消' : '拒绝'}
        </button>
        <button type="button" className="btn primary" disabled={busy || !ok} onClick={() => submit(true)}>
          {business
            ? x.active
              ? '确认并下发'
              : fresh
                ? '新建空白项目并执行'
                : '确认并创建任务'
            : input
              ? '提交答案'
              : x.kind === 'permissions'
                ? '允许本轮'
                : '允许本次'}
        </button>
      </div>
    </section>
  )
  return inline ? (
    panel
  ) : (
    <Modal name={titles[x.kind]} close={close}>
      {panel}
    </Modal>
  )
}
export function Requests({ state, act, dock, inChat, groups, drafts, office }) {
  const [later, defer] = useState([])
  const [selected, pick] = useState(null)
  const [menu, show] = useState(false)

  const pending = groups.flatMap((g) => g.items)
  const ids = pending.map((x) => x.id).join(',')
  useEffect(() => {
    const active = new Set(ids.split(','))
    for (const id of drafts.keys()) if (!active.has(id)) drafts.delete(id)
    defer((old) => old.filter((id) => active.has(id)))
    if (!ids) {
      pick(null)
      show(false)
    }
  }, [ids, drafts])
  if (!pending.length || office) return null
  const fits = (r) => dock && dock.org === r.org && (r.job ? r.job === dock.job : dock.ids.includes(r.id))
  const local = inChat && groups.find((g) => fits(g.first))
  const chosen = groups.find((g) => g.key === selected)
  // Unanswered questions stay in the conversation and inbox when navigating elsewhere.
  const approval =
    !inChat && groups.length === 1 && !['input', 'business', 'clarify'].includes(groups[0].first.kind)
  const group = chosen || local || (approval ? groups[0] : null)
  const x = !menu && group && !later.includes(group.first.id) && group.first
  const inline = x && fits(x) && ['input', 'business', 'clarify'].includes(x.kind)
  const o = x && state.orgs.find((org) => org.id === x.org)
  function open(g) {
    show(false)
    pick(g === local ? null : g.key)
    defer((old) => old.filter((id) => id !== g.first.id))
  }
  const toggle = () => (groups.length > 1 ? show(true) : open(groups[0]))
  return (
    <>
      <button
        className="icon ask-trigger"
        title={'待确认 · ' + pending.length}
        aria-label={'待确认 · ' + pending.length}
        onClick={toggle}
      >
        <MessageSquareWarning />
        <sup>{pending.length}</sup>
      </button>
      {menu &&
        createPortal(
          <Modal name="待确认" close={() => show(false)}>
            <div className="question-groups">
              {groups.map((g) => {
                const r = g.first
                const org = state.orgs.find((t) => t.id === r.org)
                return (
                  <button key={g.key} onClick={() => open(g)}>
                    <small>
                      {org?.name} · {r.project || (r.job ? '任务' : '对话')} · {r.role} · {g.items.length}{' '}
                      项{g === local ? ' · 当前' : ''}
                    </small>
                    <strong>{(r.topic || r.goal || titles[r.kind]).slice(0, 72)}</strong>
                    <span>{r.questions?.[0]?.question || titles[r.kind]}</span>
                  </button>
                )
              })}
            </div>
          </Modal>,
          document.body,
        )}
      {local &&
        !x &&
        !menu &&
        createPortal(
          <button className="question-resume" onClick={() => open(local)}>
            <MessageSquareWarning /> 待确认 · {local.items.length} 项
          </button>,
          dock.node,
        )}
      {o &&
        createPortal(
          <QueueCard
            key={x.id}
            {...{ group, o, act, inline, drafts }}
            projects={state.projects}
            close={() => {
              defer([...later, x.id])
              pick(null)
            }}
          />,
          inline ? dock.node : document.body,
        )}
    </>
  )
}

function QueueCard({ group, o, projects, ...rest }) {
  const x = group.first
  const eligible =
    x.kind === 'business' && !x.active
      ? projects.filter(
          (p) =>
            p.org === o.id &&
            executors(o, p).some((r) => r.id === (x.assignment?.to || x.actor)) &&
            (!x.assignment?.team || teamCandidates(o, p, x.assignment.to).length),
        )
      : []
  return (
    <Card
      roles={o.roles}
      projects={eligible}
      next={group.items[1]}
      entry={{ ...x, orgName: o.name, rev: o.rev }}
      count={group.items.length}
      {...rest}
    />
  )
}

export function DecisionCount({ count }) {
  return count ? (
    <span className="decision-count" aria-label={count + ' 项待决策'}>
      {count > 99 ? '99+' : count}
    </span>
  ) : null
}

export function Inbox({ o, groups, proposals, projects, drafts, act, renderDecision, focusDecision }) {
  const [selected, select] = useState(null)
  useEffect(() => {
    if (focusDecision?.key) select(focusDecision.key)
  }, [focusDecision])
  const [postponed, delay] = useState([])
  const [newest, sort] = useState(false)
  const list = [
    ...groups,
    ...proposals.map((event) => ({ key: event.id, first: event, items: [event], event })),
  ]
  const total = list.reduce((n, x) => n + x.items.length, 0)
  const order = (g) => postponed.indexOf(g.first.id)
  list.sort((a, b) => order(a) - order(b) || (newest ? -1 : 1) * (a.first.at - b.first.at))
  const current = list.find((g) => g.key === selected) || list[0]
  // An arriving request must never replace the question being read or edited.
  useEffect(() => {
    select(current?.key ?? null)
  }, [current?.key, selected])
  if (!current) return null
  function postpone() {
    delay((prev) => [...prev.filter((x) => x !== current.first.id), current.first.id])
    select(list.find((g) => g !== current).key)
  }
  return (
    <section className="inbox entry" aria-label="待我决策">
      <div className="between">
        <h3 className="inline">
          待我决策 <DecisionCount count={total} />
        </h3>
        {list.length > 1 && (
          <div className="inline">
            <button
              className="textlink"
              onClick={() => {
                sort(!newest)
                delay([])
                select(null)
              }}
            >
              {newest ? '最新优先' : '最早优先'} ⇅
            </button>
            <button className="btn" onClick={postpone}>
              稍后处理
            </button>
          </div>
        )}
      </div>
      <div className="inbox-body">
        <div className="inbox-list" role="group" aria-label="选择处理顺序">
          {list.map((g) => {
            const x = g.first
            return (
              <button key={g.key} aria-pressed={current === g} onClick={() => select(g.key)}>
                <small>
                  {g.event ? '组织提案' : x.project || (x.job ? '任务' : '对话')} · {fmt(x.at)}{' '}
                  <DecisionCount count={g.items.length} />
                </small>
                <strong>{g.event ? x.message : x.topic || x.goal || titles[x.kind]}</strong>
                <span>{g.event ? '等待采纳' : x.role + ' · ' + titles[x.kind]}</span>
              </button>
            )
          })}
        </div>
        <div key={current.first.id} className="inbox-review">
          {current.event ? (
            renderDecision(current.event)
          ) : (
            <QueueCard group={current} inline office {...{ o, projects, act, drafts }} />
          )}
        </div>
      </div>
    </section>
  )
}
