import React, { useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Play, X } from 'lucide-react'
import { canRestart, restartChoices } from '../plugins/codex-council/lib/resumption.mjs'
import { Face, phases, IconBtn } from './common'

function RestartDialog({ job, o, act, online, close }) {
  const options = restartChoices(job, o)
  const [key, setKey] = useState('continue')
  const [busy, wait] = useState(false)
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
    wait(true)
    await act({ type: 'resumeWork', id: job.id, restart: key }, '已安排复工，可在原对话查看进度。')
    wait(false)
    close()
  }
  return (
    <dialog
      className="modal restart"
      ref={panel}
      aria-label="选择复工岗位"
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="between modalhead">
        <h2>由谁复工？</h2>
        <IconBtn title="关闭" onClick={close}>
          <X />
        </IconBtn>
      </div>
      <p className="restart-topic">
        {job.projectName} · {job.shortTitle || job.goal}
      </p>
      <div className="restart-choices">
        {options.map(({ key: id, points, deliveredBy }) => {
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
                      : '沿用原分工，核对现场后继续未完成的工作。'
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
                  {points
                    .map(
                      (p) =>
                        (role(p.actor)?.title || '岗位已移除') +
                        ' · ' +
                        (id === 'plan' ? '重新分工' : phases[p.phase]),
                    )
                    .join('，')}
                </strong>
                <small>{details}</small>
              </span>
              {id === 'continue' && <b>推荐</b>}
            </label>
          )
        })}
      </div>
      <p>
        {missing
          ? '原岗位已移除，请重新派工。'
          : '保留原对话和已写入的文件。复工会产生新的模型用量，旧审批不会重放。'}
      </p>
      <div className="actions">
        <button type="button" className="btn" onClick={close}>
          取消
        </button>
        <button className="btn primary" disabled={!online || busy || missing || !chosen} onClick={submit}>
          {busy ? '正在提交…' : '确认复工'}
        </button>
      </div>
    </dialog>
  )
}

export function Restart({ job, jobs, o, act, online }) {
  const [target, open] = useState(null)
  if (!canRestart(job, jobs)) return null
  return (
    <>
      <button type="button" className="btn restart-button" disabled={!online} onClick={() => open(job.id)}>
        <Play />
        复工
      </button>
      {target === job.id &&
        createPortal(
          <RestartDialog {...{ job, o, act, online }} close={() => open(null)} />,
          document.body,
        )}
    </>
  )
}
