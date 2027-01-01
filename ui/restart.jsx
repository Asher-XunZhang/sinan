import React, { useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Play, X } from 'lucide-react'
import { canRestart, restartChoices, unresolvedEffects } from '../plugins/codex-council/lib/resumption.mjs'
import { usePending, PendingNotice } from './operations'
import { preparationFor } from '../plugins/codex-council/lib/lineage.mjs'
import { Face, phases, IconBtn } from './common'

const labels = { continue: '从断点继续', plan: '重新分工', revise: '退回修改' }
function RestartDialog({ job, o, act, online, close, initial, recheck }) {
  const options = restartChoices(job, o)
  const [key, setKey] = useState(initial)
  const [busy, wait] = useState(false)
  const [unconfirmed, warn] = useState(false)
  const { pending: operations } = usePending()
  const op = operations.find((x) => x.org === job.org && x.type === 'resumeWork' && x.id === job.id)
  const [verify, setVerify] = useState(false)
  const [note, edit] = useState('')
  const pending = unresolvedEffects(job)
  const needsCheck = pending.length > 0 && !verify
  const panel = useRef()
  React.useLayoutEffect(() => {
    const node = panel.current
    node.showModal()
    return () => node.close()
  }, [])
  const role = (id) => o.roles.find((r) => r.id === id)
  const chosen = options.find((x) => x.key === key)
  const missing = chosen?.points.some((p) => !role(p.actor))
  const submit = async () => {
    if (busy || op) return
    wait(true)
    warn(false)
    try {
      const created = await act(
        {
          type: 'resumeWork',
          id: job.id,
          ...(!recheck && { restart: key }),
          ...(verify && { verifiedAbsent: note }),
        },
        '已安排新一轮执行，可在原对话查看进度。',
      )
      if (created) close()
      else warn(true)
    } finally {
      wait(false)
    }
  }
  return (
    <dialog
      className="modal restart"
      ref={panel}
      aria-labelledby={'resume-title-' + job.id}
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="between modalhead">
        <h2 id={'resume-title-' + job.id}>
          {recheck ? '重新验收上游' : needsCheck ? '核对中断操作' : labels[key]}
        </h2>
        <IconBtn title="关闭" onClick={close}>
          <X />
        </IconBtn>
      </div>
      <div className="dialog-fields">
        <p className="restart-topic">
          {job.projectName} · {job.shortTitle || job.goal}
        </p>
        <div className="restart-choices">
          {options
            .filter((x) => (!needsCheck && !recheck) || x.key === 'continue')
            .map(({ key: id, points, deliveredBy }) => {
              const person = role(points[0].actor)
              const phase = points[0].phase
              const details =
                id === 'plan'
                  ? '重新安排团队，可能再次交办已有工作。'
                  : id === 'revise'
                    ? '回到执行环节修正交付，之后按原要求复核。'
                    : points.length > 1
                      ? '继续并行处理尚未完成的分工。'
                      : phase === 'review' && deliveredBy
                        ? (role(deliveredBy)?.title || '原执行人') +
                          '已交付，继续只读复核。需要返工时再交回执行人。'
                        : !job.started
                          ? '从原分工开始，保留上游等待条件。'
                          : '保留仍有效的成果，重做失败和受影响的分支。'
              return (
                <label key={id} className="restart-choice">
                  <input
                    type="radio"
                    name="restart"
                    value={id}
                    checked={key === id}
                    onChange={() => setKey(id)}
                  />
                  {person && <Face r={person} size={32} />}
                  <span>
                    <strong>
                      {recheck ? '重新验收上游' : needsCheck ? '只读核对' : labels[id]} ·{' '}
                      {points
                        .map(
                          (p) =>
                            (role(p.actor)?.title || '岗位已移除') +
                            ' · ' +
                            (phases[p.phase] || '核对原分工'),
                        )
                        .join('，')}
                    </strong>
                    <small>
                      {recheck
                        ? '项目验收条件已改变。按新条件复验原任务，通过后下游才可领取新交付。'
                        : needsCheck
                          ? '先核对结果，不重试中断的操作。'
                          : details}
                    </small>
                  </span>
                  {id === 'continue' && <b>推荐</b>}
                </label>
              )
            })}
        </div>
        {!!pending.length && (
          <div className="restart-effects">
            <strong>待核对的操作</strong>
            <p>
              {pending
                .map((x) => (role(x.actor)?.title || '原岗位') + ' · ' + (x.branch || '本次交付'))
                .join('，')}
              。默认只读核对文件、进程和外部回执。无法确认时暂停该分支，其他独立工作可继续。
            </p>
            <label>
              <input
                type="checkbox"
                checked={verify}
                onChange={(e) => {
                  setVerify(e.target.checked)
                  setKey('continue')
                }}
              />{' '}
              已逐项核实以上操作均未生效，允许按原权限重试
            </label>
            {verify && (
              <textarea
                maxLength={600}
                value={note}
                onChange={(e) => edit(e.target.value)}
                aria-label="未生效的核对依据"
                placeholder="填写核对过的目标、版本及查验结果，勿填密钥"
              />
            )}
          </div>
        )}
        <p>
          {missing
            ? '原岗位已移除，请改选「重新分工」或在项目页从头运行。'
            : '在原对话下新增一次执行，保留已有文件。只计算新增用量，按当前权限执行。'}
        </p>
        {op ? (
          <PendingNotice op={op} onSuccess={close} />
        ) : (
          unconfirmed && <p role="alert">未能确认续接，已保留填写的内容。请核对当前任务状态。</p>
        )}
      </div>
      <div className="actions">
        <button type="button" className="btn" onClick={close}>
          取消
        </button>
        <button
          className="btn primary"
          disabled={!online || busy || !!op || missing || !chosen || (verify && note.trim().length < 2)}
          onClick={submit}
        >
          {busy
            ? '正在提交…'
            : recheck
              ? '确认重新验收上游'
              : needsCheck
                ? '开始只读核对'
                : verify
                  ? '按核对结果重试'
                  : key === 'plan'
                    ? '确认重新分工'
                    : key === 'revise'
                      ? '确认退回修改'
                      : '确认从断点继续'}
        </button>
      </div>
    </dialog>
  )
}

export function Restart({ job: current, jobs, o, act, online }) {
  const waiting =
    current?.status === 'done'
      ? jobs.find(
          (x) =>
            x.org === current.org &&
            x.project === current.project &&
            x.recheckUpstream === current.id &&
            x.status === 'queued',
        )
      : current
  const recheck =
    waiting?.status === 'queued' &&
    waiting.recheckUpstream &&
    waiting.recheckUpstream === waiting.dependency?.id
  const job = recheck
    ? jobs.find(
        (x) =>
          x.id === waiting.recheckUpstream &&
          x.org === waiting.org &&
          x.project === waiting.project &&
          x.status === 'done',
      )
    : current
  const [target, open] = useState(null)
  const { pending } = usePending()
  if (
    !job ||
    job.kind !== 'work' ||
    ['reserved', 'active'].includes(job.repair?.state) ||
    job.replacedBy ||
    job.prerequisite?.next ||
    preparationFor(jobs, job)?.waiting
  )
    return null
  if (
    !recheck &&
    !canRestart(job, jobs) &&
    (!['blocked', 'failed'].includes(job.status) ||
      jobs.some((x) => x.org === job.org && x.resumeOf === job.id))
  )
    return null
  const busy = pending.some((x) => x.org === job.org && x.type === 'resumeWork' && x.id === job.id)
  const verify = unresolvedEffects(job).length > 0
  const team = job.assignment?.team || job.owner === 'auto'
  return (
    <>
      <span className="restart-buttons">
        <button
          type="button"
          className="btn restart-button"
          disabled={!online || busy}
          title={
            recheck
              ? '按新条件重新验收旧交付'
              : verify
                ? '先只读核对上次操作的结果'
                : '沿用原分工和有效交付，只重做失败或失效的部分'
          }
          onClick={() => open({ id: job.id, key: 'continue' })}
        >
          <Play />
          {recheck ? '重新验收上游' : verify ? '核对中断操作' : labels.continue}
        </button>
        {!recheck && !verify && team && (
          <button
            type="button"
            className="btn"
            disabled={!online || busy}
            title="保留文件，让负责人重新安排工作，部分步骤可能重做"
            onClick={() => open({ id: job.id, key: 'plan' })}
          >
            {labels.plan}
          </button>
        )}
      </span>
      {target?.id === job.id &&
        createPortal(
          <RestartDialog
            {...{ job, o, act, recheck }}
            online={online && !busy}
            initial={target.key}
            close={() => open(null)}
          />,
          document.body,
        )}
    </>
  )
}
