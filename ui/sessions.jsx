import { agentName } from '../plugins/codex-council/lib/agents.mjs'
import React from 'react'
import { phases } from './common'
const states = {
  open: '进行中',
  closed: '已关闭',
  archived: '已归档',
  archive_failed: '归档失败',
  interrupted: '会话中断',
}

export function Sessions({ j, talk }) {
  if (!j.sessions?.length) return null
  const notes = (j.reflections || []).filter((x) => !x.rulesOnly)
  const finished = notes.filter((x) => x.status === 'done').length
  const failed = notes.filter((x) => x.status === 'failed').length
  const archiveErrors = j.sessions.filter((x) => x.status === 'archive_failed')
  const canceled = ['canceled', 'stopping', 'interrupted', 'failed'].includes(j.status)
  return (
    <details className="session-list">
      <summary>
        角色会话 · {j.sessions.length} 个
        {j.study
          ? ' · 临时会话'
          : canceled
            ? ' · 未更新手册'
            : j.reflectionCount
              ? ' · 已复盘 ' + finished + '/' + j.reflectionCount
              : ' · 完成后复盘'}
        {!!failed && <span className="issue">　{failed} 人复盘失败</span>}
        {!!archiveErrors.length && <span className="issue">　有会话未归档</span>}
      </summary>
      {j.sessions.map((s) => {
        const turns = j.steps.filter((x) => x.actor === s.actor && x.threadId === s.threadId)
        const note = notes.find((x) => x.actor === s.actor)
        return (
          <div key={s.actor + ':' + s.threadId} className="session-row">
            <div className="between">
              <b>{s.role}</b>
              <button className="textlink" onClick={() => talk(j.id, s.actor)}>
                进入对话
              </button>
              <small>
                {agentName(s.agent)} · {s.turns} 轮 · {states[s.status]}
                {s.continuity === 'resume'
                  ? ' · 已续接'
                  : s.continuity === 'summary'
                    ? ' · 已接收岗位摘要'
                    : ''}
              </small>
            </div>
            <p>
              {[
                ...turns.map((x) =>
                  x.attempt > 1 ? (x.phase === 'work' ? '返工' : '再次复核') : phases[x.phase],
                ),
                ...(j.timing?.receipt && j.timing.actor === s.actor ? [phases.timing] : []),
                ...(note
                  ? [
                      note.status === 'failed'
                        ? '复盘失败'
                        : note.status === 'canceled'
                          ? '复盘取消'
                          : note.local
                            ? '按验收结果记录'
                            : '岗位复盘',
                    ]
                  : []),
              ].join(' → ')}
            </p>
            <small>
              会话编号　<code>{s.threadId}</code>
            </small>
            {(note?.error || s.error) && (
              <p className="issue">{[note?.error, s.error].filter(Boolean).join(' · ')}</p>
            )}
          </div>
        )
      })}
    </details>
  )
}
