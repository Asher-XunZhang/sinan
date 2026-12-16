import { Picker } from './picker'
import { createPortal } from 'react-dom'
import React, { useState } from 'react'
import { executors, teamCandidates } from '../plugins/codex-council/lib/relations.mjs'
import { Modal } from './common'
import { MessageSquareWarning } from 'lucide-react'
const titles = {
  business: '确认任务',
  command: '允许执行这条命令？',
  network: '允许本次网络访问？',
  permissions: '授予本轮额外权限？',
  files: '允许本次文件修改？',
  input: '需要你补充信息',
}
function Card({ entry: x, act, projects, close }) {
  const [values, set] = useState(x.suggestion ? [x.suggestion] : []),
    [project, pick] = useState(x.projectId || ''),
    [busy, wait] = useState(false)
  const business = x.kind === 'business'
  const input = business || x.kind === 'input'
  const ok =
    (!business || x.active || projects.some((p) => p.id === project)) &&
    !x.questions?.some((q, i) => !values[i]?.trim())
  async function submit(allow) {
    wait(true)
    await act(
      {
        type: business ? 'confirmMessage' : 'respond',
        org: x.org,
        rev: x.rev,
        job: x.job,
        id: x.id,
        allow,
        values,
        project,
      },
      allow ? '已提交' : '已拒绝',
    )
    wait(false)
  }
  return (
    <Modal name={titles[x.kind]} close={close}>
      <section className="ask-panel">
        <small>
          {x.orgName} · {x.role} {x.project && ' · ' + x.project}
        </small>
        <p>{x.goal}</p>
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
              {q.options?.map((option) => (
                <button
                  className="ask-option"
                  key={option.label}
                  aria-pressed={values[i] === option.label}
                  onClick={() => update(option.label)}
                >
                  {option.label}
                  <small>{option.description}</small>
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
                  maxLength={business ? 1000 : 4000}
                  value={values[i] || ''}
                  placeholder={q.options?.length ? '选择或填写答案' : '填写答案'}
                  onChange={(e) => update(e.target.value)}
                />
              )}
            </fieldset>
          )
        })}
        {business && !x.active && (
          <label>
            {!projects.length || (x.projectId && !projects.some((p) => p.id === x.projectId))
              ? '暂无获授权的项目，请核对分工或取消。'
              : '执行项目'}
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
          </label>
        )}
        {!input && (
          <p>
            这可能超出原有沙箱权限。{x.kind === 'permissions' ? '授权持续至本轮结束。' : '仅批准本次请求。'}
          </p>
        )}
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={() => submit(false)}>
            {business ? '取消执行' : '拒绝'}
          </button>
          <button type="button" className="btn primary" disabled={busy || !ok} onClick={() => submit(true)}>
            {business
              ? x.active
                ? '确认并下发'
                : '确认并创建任务'
              : input
                ? '提交答案'
                : x.kind === 'permissions'
                  ? '允许本轮'
                  : '允许本次'}
          </button>
        </div>
      </section>
    </Modal>
  )
}
export function Requests({ state, act }) {
  const [later, defer] = useState([])
  const pending = [...(state.requests || [])]
  for (const scope of [...state.orgs, ...state.jobs]) {
    for (const m of scope.dialogue || [])
      if (m.status === 'confirming') {
        pending.push({
          kind: 'business',
          id: m.id,
          org: scope.org || scope.id,
          job: scope.org ? scope.id : undefined,
          role: m.role,
          actor: m.actor,
          assignment: m.assignment,
          active: m.active,
          goal: [
            m.text,
            ...(m.annotations || []).map((x) => '「' + x.text.slice(0, 180) + '」 ' + x.annotation),
          ].join('\n'),
          suggestion: m.suggestion,
          reason: m.suggestion ? undefined : m.reply,
          questions: m.questions.map((question) => ({ question })),
          projectId: m.project,
        })
      }
  }
  if (!pending.length) return null
  const x = pending.find((r) => !later.includes(r.id))
  const o = x && state.orgs.find((org) => org.id === x.org)
  return (
    <>
      <button
        className="icon ask-trigger"
        title={'待确认 · ' + pending.length}
        aria-label={'待确认 · ' + pending.length}
        onClick={() => defer([])}
      >
        <MessageSquareWarning />
        <sup>{pending.length}</sup>
      </button>
      {o &&
        createPortal(
          <Card
            key={x.id}
            projects={
              x.kind === 'business' && !x.active
                ? state.projects.filter(
                    (p) =>
                      executors(o, p).some((r) => r.id === (x.assignment?.to || x.actor)) &&
                      (!x.assignment?.team || teamCandidates(o, p, x.assignment.to).length),
                  )
                : []
            }
            entry={{ ...x, orgName: o.name, rev: o.rev }}
            act={act}
            close={() => defer([...later, x.id])}
          />,
          document.body,
        )}
    </>
  )
}
