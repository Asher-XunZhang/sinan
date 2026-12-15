import React, { useState } from 'react'
import { ArrowUpRight, RotateCcw } from 'lucide-react'
import { statuses } from './common'

export function AuditNow({ o, jobs, act, nav, online }) {
  const [busy, setBusy] = useState(false)
  const current = jobs.find(
    (j) => j.kind === 'audit' && ['queued', 'running', 'stopping', 'interrupted'].includes(j.status),
  )
  const ready = o.roles.filter((r) => r.parent && r.voter).length >= 2
  async function start() {
    if (busy) return
    setBusy(true)
    try {
      await act({ type: 'audit' }, '已提交组织复盘，可在 CEO 办公室查看进度。')
    } finally {
      setBusy(false)
    }
  }
  const mode = o.policy.mode === 'auto' ? '通过后自动执行' : '仅提建议'
  return (
    <div className="audit-now">
      <span id="audit-hint" aria-live="polite">
        {!online
          ? '服务未连接'
          : current
            ? (current.study ? '对话复盘' : '组织复盘') + ' · ' + statuses[current.status]
            : ready
              ? '全组织 · ' + mode
              : '请先设置至少两位决策者'}
      </span>
      {current ? (
        <button className="btn" aria-describedby="audit-hint" onClick={() => nav('office')}>
          查看任务
          <ArrowUpRight />
        </button>
      ) : (
        <button
          className="btn"
          aria-describedby="audit-hint"
          disabled={busy || !ready || !online}
          onClick={start}
        >
          <RotateCcw />
          {busy ? '提交中…' : '立即复盘'}
        </button>
      )}
    </div>
  )
}
