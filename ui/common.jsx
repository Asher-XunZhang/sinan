import { agentName } from '../plugins/codex-council/lib/agents.mjs'
import React from 'react'
import { X } from 'lucide-react'
export const level = {
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: 'Max',
  ultra: 'Ultra',
  persistent: '持续',
  minimal: '最低',
  '': '默认',
}
export const modeName = { off: '已关闭', suggest: '仅提建议', auto: '自动执行' }
export const phases = {
  coordinate: '指令响应',
  exploreTopic: '调查候选',
  rankTopic: '独立排序',
  decideTopic: '选题决策',
  dispatch: '拟定分工',
  rules: '组织规则复盘',
  authorization: '逐级审批',
  reflect: '岗位复盘',
  timing: '判断复盘时机',
  learn: '会话学习',
  handover: '整理交接记录',
  negotiate: '提出方案',
  respond: '回应方案',
  arbitrate: '协调裁决',
  mentor: '技术指导',
  peer: '平级协作',
  inspect: '监督审计',
  delegate: '任务委派',
  accept: '项目验收',
  work: '执行',
  criteria: '制定独立验收条件',
  review: '技术复核',
  reviewPlan: '安排复核',
  report: 'CEO 汇报',
  propose: '拟定方案',
  vote: '独立表决',
  waiting: '等待角色',
}
export function repairLabel(job) {
  if (['active', 'reserved'].includes(job?.repair?.state)) return '等待修复'
}
export const statuses = {
  done: '已完成',
  running: '进行中',
  queued: '等待中',
  failed: '执行失败',
  canceled: '已取消',
  stopping: '停止中',
  blocked: '已结束（受阻）',
  interrupted: '中断待核对',
}
export const fmt = (t) =>
  t
    ? new Date(t).toLocaleString('zh-CN', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—'
export const display = (r) => (r?.model ? r.model.replace(/^gpt-/, 'GPT-') : agentName(r?.agent))
export const kind = (r) => (!r.parent ? 'CEO' : r.voter ? '决策成员' : '执行成员')
export function IconBtn({ title, children, ...props }) {
  return (
    <button type="button" className="icon" aria-label={title} title={title} {...props}>
      {children}
    </button>
  )
}
export function Modal({ name, close, children, size = 'regular' }) {
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.currentTarget === e.target) close()
      }}
    >
      <section className="modal" data-size={size} role="dialog" aria-modal="true" aria-label={name}>
        <div className="between modalhead">
          <h2>{name}</h2>
          <IconBtn title="关闭" onClick={close}>
            <X />
          </IconBtn>
        </div>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  )
}
const colors = [
  ['#ecdfc5', '#245554', '#253742', '#ffc99f'],
  ['#dce9ff', '#436ab3', '#233c59', '#fac299'],
  ['#fce1dc', '#b04b46', '#703a36', '#ffd0aa'],
  ['#e9defb', '#7860ae', '#383047', '#f7bb90'],
  ['#d2f2eb', '#2b867b', '#734336', '#ffcb95'],
  ['#e2e4fc', '#4c5cb8', '#343554', '#eaa579'],
  ['#ffedc7', '#e19332', '#503632', '#ffcc9d'],
  ['#f5d9e5', '#b34e80', '#653145', '#ffbe9b'],
  ['#d5eefb', '#187e9e', '#2e384b', '#ffd4af'],
  ['#e2efc9', '#65813d', '#434328', '#f5b681'],
]
// Pixel portraits drawn on a 20 x 20 grid.
export function Face({ r, size = 42 }) {
  const n = r.face % 10,
    [bg, shirt, hair, skin] = colors[n]
  const long = [2, 3, 6, 7].includes(n),
    glasses = [0, 5, 8].includes(n)
  return (
    <svg
      aria-hidden="true"
      className="face"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      shapeRendering="crispEdges"
    >
      <path fill={bg} d="M0 0H20V20H0Z" />
      {long && <path fill={hair} d="M4 6H16V13H17V16H3V13H4Z" />}
      {n === 3 && <path fill={hair} d="M9 1H14V2H15V5H8V2H9Z" />}
      <path fill={shirt} d="M7 15H13V16H16V17H17V20H3V17H4V16H7Z" />
      <path fill={skin} d="M8 13H12V17H8Z" />
      <path
        fill="#fff"
        d={
          n === 0 || n === 2 || n === 8
            ? 'M6 15H8V16H9V17H11V16H12V15H14V17H13V18H12V20H8V18H7V17H6Z'
            : 'M7 15H8V16H9V17H11V16H12V15H13V17H12V18H8V17H7Z'
        }
      />
      {!n && <path fill="#c47442" d="M9 17H11V20H9Z" />}
      <path fill={skin} d="M5 6H15V10H16V12H15V13H14V14H13V15H7V14H6V13H5V12H4V10H5Z" />
      <path
        fill={hair}
        d={
          long
            ? 'M5 11H4V6H5V5H6V4H7V3H13V4H15V5H16V7H17V12H15V10H14V8H12V7H11V6H10V7H9V8H7V9H6V12H5Z'
            : n === 1 || n === 4
              ? 'M4 10V6H3V4H6V3H8V2H10V3H14V4H15V5H16V10H14V8H13V7H10V8H7V7H6V10Z'
              : 'M4 10V6H5V5H6V4H8V3H14V4H15V5H16V10H14V7H11V6H10V7H7V8H6V10Z'
        }
      />
      <path fill="#202533" d="M7 9H8V11H7ZM12 9H13V11H12Z" />
      {glasses && (
        <path
          fill="#303546"
          fillRule="evenodd"
          d="M5 9H9V10H11V9H15V12H11V11H9V12H5ZM6 10V11H8V10ZM12 10V11H14V10Z"
        />
      )}
      <path fill="#b15e4f" d="M9 13H11V14H9Z" />
      {n === 0 && <path fill={hair} d="M6 12H7V13H8V14H12V13H13V12H14V14H13V15H12V16H8V15H7V14H6Z" />}
      {n === 5 && <path fill={shirt} d="M4 6V5H5V4H6V3H8V2H12V3H14V4H15V5H16V6H17V7H4Z" />}
      {n === 6 && <path fill="#f9a735" d="M5 5H6V4H7V5H8V6H7V7H6V6H5Z" />}
      {n === 4 && (
        <path
          fill="#156957"
          d="M3 8H5V12H3ZM15 8H17V12H15ZM3 8V5H4V4H5V3H7V2H13V3H15V4H16V5H17V8H16V6H15V5H14V4H12V3H8V4H6V5H5V6H4V8Z"
        />
      )}
    </svg>
  )
}

// Sandboxed app hosts can disable native forms and browser dialogs.
export function ActionForm({ children, onSave }) {
  function submit(e) {
    e.preventDefault()
    if (e.currentTarget.reportValidity()) onSave()
  }
  return (
    <form
      onSubmit={submit}
      onClick={(e) => {
        const button = e.target.closest('button')
        if (button?.type === 'submit') submit(e)
      }}
    >
      {children}
    </form>
  )
}

export function ConfirmButton({ className, question, children, onConfirm, disabled }) {
  const [asking, setAsking] = React.useState(false)
  if (!asking || disabled)
    return (
      <button type="button" disabled={disabled} className={className} onClick={() => setAsking(true)}>
        {children}
      </button>
    )
  return (
    <span className="confirmation">
      {question}
      <button type="button" className="btn" onClick={() => setAsking(false)}>
        取消
      </button>
      <button
        type="button"
        className={className}
        onClick={() => {
          setAsking(false)
          onConfirm()
        }}
      >
        确认{children}
      </button>
    </span>
  )
}
