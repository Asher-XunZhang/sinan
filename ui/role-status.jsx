import React from 'react'
import {
  CheckCheck,
  Clock3,
  CornerUpLeft,
  CornerDownRight,
  Circle,
  OctagonMinus,
  SearchCheck,
  CircleCheck,
  MessageSquareDot,
} from 'lucide-react'
import { phases } from './common'

const tones = {
  review: SearchCheck,
  waiting: Clock3,
  blocked: OctagonMinus,
  sent: CheckCheck,
  assigned: CornerDownRight,
  answered: CornerUpLeft,
  done: CircleCheck,
  pending: MessageSquareDot,
  idle: Circle,
}
function describe({ live, last, step, job, actor, participant, pending, label }) {
  if (pending) return ['pending', '待确认']
  if (live) {
    if (live.phase === 'waiting') return ['waiting', '等待' + (phases[live.waitingFor] || '执行')]
    if (['review', 'accept', 'inspect'].includes(live.phase)) return ['review', phases[live.phase]]
    return ['running', live.phase === 'work' ? '执行中' : phases[live.phase] || '执行中']
  }
  if (last?.status === 'confirming') return ['pending', '待确认']
  if (['thinking', 'sending'].includes(last?.status)) return ['running', label]
  if (['waiting', 'deferred'].includes(last?.status)) return ['waiting', label]
  if (['failed', 'missed', 'unknown'].includes(last?.status)) return ['blocked', label]
  if (
    ['blocked', 'failed', 'interrupted'].includes(job?.status) &&
    (['blocked', 'failed'].includes(step?.status) || job.owner === actor)
  )
    return ['blocked', job.status === 'failed' ? '执行失败' : '受阻']
  if (last && label) return [tones[last.status] ? last.status : 'idle', label]
  if (step?.status === 'done' && job?.status === 'done') return ['done', '已完成']
  return participant ? ['sent', '已参与'] : ['idle', job ? '未参与' : '可对话']
}
export function RoleStatus(props) {
  const [tone, label] = describe(props)
  const Icon = tones[tone]
  return (
    <span className="role-status" data-state={tone} title={label}>
      {Icon ? (
        <Icon aria-hidden="true" />
      ) : (
        <svg aria-hidden="true" viewBox="0 0 20 20" stroke="currentColor" strokeLinecap="round">
          <path d="M4 6v8" />
          <path d="M10 2v16" />
          <path d="M16 4v12" />
        </svg>
      )}
      {label}
    </span>
  )
}
