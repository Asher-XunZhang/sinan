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
  const [saving, save] = useState(false)
  const enabled = o.autoStructure !== false
  const mode = enabled && o.policy.mode === 'auto' ? '表决通过后自动执行' : '提案需你采纳'
  async function toggle() {
    if (saving || !online) return
    save(true)
    try {
      await act(
        { type: 'autoStructure', enabled: !enabled, version: o.structureVersion || 0 },
        enabled
          ? '已关闭。包括在途调整，架构方案均需你采纳。'
          : '已开启。后续调整按原有授权和复盘设置执行，待采纳方案保留。',
      )
    } finally {
      save(false)
    }
  }
  return (
    <div className="audit-now">
      <button
        type="button"
        role="switch"
        aria-label="允许自动调整架构"
        aria-checked={enabled}
        disabled={saving || !online}
        onClick={toggle}
        className="structure-toggle"
        title="仅对当前组织生效。关闭后，授权角色和集体审议的架构变更都需要你在 CEO 办公室采纳。复盘和岗位学习继续。"
      >
        <span aria-hidden="true" />
        自动调整架构
      </button>
      <span id="audit-hint" aria-live="polite">
        {!online
          ? '服务未连接'
          : current
            ? (current.study ? '对话复盘' : '组织复盘') + ' · ' + statuses[current.status]
            : ready
              ? mode
              : '请先设置至少两位决策者'}
      </span>
      {current ? (
        <button className="btn" aria-describedby="audit-hint" onClick={() => nav('office', current.id)}>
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
