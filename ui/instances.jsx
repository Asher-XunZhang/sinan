import React from 'react'
import { Face, statuses } from './common'
const name = (w) => '#' + String(w.number).padStart(2, '0')
export function status(w, j) {
  const x = j.live?.find((t) => t.workerId === w.id || t.instanceId === w.id)
  if (w.status === 'running' && x)
    return x.phase === 'waiting'
      ? '等待中'
      : ['review', 'accept', 'inspect'].includes(x.phase)
        ? '复核中'
        : '执行中'
  return (
    {
      queued: '等待中',
      pausing: w.interrupting ? '暂停中' : '本步后暂停',
      paused: '已暂停',
      stopping: '停止中',
      running: '衔接中',
    }[w.status] ||
    statuses[w.status] ||
    w.status
  )
}
export function WorkerGroup({ r, workers, talk }) {
  return (
    <div className="instance-group">
      <div className="instance-title">
        <Face r={r} size={24} />
        <strong>{r.title}</strong>
        <small>{workers.length} 个实例</small>
      </div>
      <div className="instance-grid">
        {workers.map(({ worker, job }) => (
          <button
            data-worker={worker.id}
            key={worker.id}
            className="nodrag"
            type="button"
            title={[job.projectName, worker.task, worker.model].filter(Boolean).join(' · ')}
            onClick={(e) => {
              e.stopPropagation()
              talk(job.id, r.id, worker.id)
            }}
          >
            <span>
              <b>{name(worker)}</b>
              <em data-status={worker.status}>{status(worker, job)}</em>
            </span>
            <strong>{worker.task}</strong>
            <small>
              {[job.projectName, worker.model || r.model || '默认模型'].filter(Boolean).join(' · ')}
            </small>
          </button>
        ))}
      </div>
    </div>
  )
}
export function InstanceBar({ items, id, pick, act, online, models }) {
  const current = items.find(({ row }) => row.id === id)
  const row = current?.row
  const activeWork = current?.job.live?.find((t) => t.instanceId === id && t.phase === 'work')
  const [waiting, set] = React.useState(false)
  async function control(operation, model) {
    set(true)
    try {
      await act({
        type: 'instanceControl',
        job: current.job.id,
        instanceId: id,
        operation,
        model,
        ...(operation === 'interrupt' && { turnId: activeWork?.turnId }),
      })
    } finally {
      set(false)
    }
  }
  if (!items.length) return null
  return (
    <div className="worker-strip">
      <div role="group" aria-label="执行实例">
        <button aria-pressed={!id} onClick={() => pick(null)}>
          岗位总览
        </button>
        {items.map(({ row, job }) => (
          <button key={row.id} title={row.task} aria-pressed={id === row.id} onClick={() => pick(row.id)}>
            {name(row)} · {status(row, job)} · {row.task.slice(0, 24)}
          </button>
        ))}
      </div>
      {row && (
        <div className="worker-context">
          <span title={row.task}>
            {row.branch} · {row.task}
          </span>
          {!row.ended && current.job.status === 'running' && row.status !== 'stopping' && (
            <>
              {models?.length > 0 && (
                <select
                  disabled={waiting || !online}
                  title="下个执行步骤生效，仅影响此实例"
                  aria-label="实例下个执行步骤使用的模型"
                  value={row.model || ''}
                  onChange={(e) => control('model', e.target.value)}
                >
                  <option value="" disabled>
                    默认模型
                  </option>
                  {models.map((m) => (
                    <option key={m.name} value={m.name}>
                      {m.name}
                    </option>
                  ))}
                </select>
              )}
              {row.status === 'pausing' && row.interrupting ? (
                <span role="status">暂停中</span>
              ) : ['paused', 'pausing'].includes(row.status) ? (
                <button disabled={waiting || !online} onClick={() => control('resume')}>
                  继续实例
                </button>
              ) : (
                <button
                  disabled={waiting || !online}
                  title={activeWork ? '中断当前实施轮次，保留工作目录，确认暂停后可继续' : undefined}
                  onClick={() => control(activeWork ? 'interrupt' : 'pause')}
                >
                  {row.status === 'queued' ? '暂停实例' : activeWork ? '立即暂停' : '本步后暂停'}
                </button>
              )}
              <button
                disabled={waiting || !online}
                className="danger"
                title="只停止此分工，其他实例继续，整体将标为受阻"
                onClick={() => control('stop')}
              >
                停止实例
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
