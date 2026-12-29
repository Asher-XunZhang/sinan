import React, { createContext, useContext, useRef, useState } from 'react'
import { rootId } from '../plugins/codex-council/lib/lineage.mjs'
import { headers, readJSON } from './request'

const types = new Set([
  'roleMessage',
  'askRole',
  'directRole',
  'teamRequest',
  'cancel',
  'resolve',
  'withdraw',
  'respond',
  'confirmMessage',
  'resumeWork',
  'instanceControl',
])
export const tracked = (a) => types.has(a.type) || (a.type === 'batch' && types.has(a.op))
const fields = [
  'operationId',
  'org',
  'type',
  'rev',
  'id',
  'job',
  'actor',
  'instanceId',
  'turnId',
  'threadId',
  'conversation',
  'editVersion',
]
const storageKey = 'sinan:pending-actions:1'
const answeredKey = 'sinan:answered-requests:1'
function answeredRequests() {
  try {
    const keys = JSON.parse(localStorage.getItem(answeredKey))
    if (Array.isArray(keys)) return new Set(keys)
  } catch {}
  return new Set()
}
function rememberAnswers(keys) {
  try {
    if (keys.size) localStorage.setItem(answeredKey, JSON.stringify([...keys]))
    else localStorage.removeItem(answeredKey)
  } catch {}
}
// The pending ledger stores identities only. Answers are scoped to the
// exact request and can be discarded independently of the receipt.
export function requestKey(x) {
  const confirmation = x.type === 'confirmMessage' || ['business', 'clarify'].includes(x.kind)
  return (
    'sinan:answer:1:' +
    JSON.stringify([
      x.org,
      x.job,
      x.id,
      x.editVersion,
      ...(confirmation ? ['confirmMessage'] : ['respond', x.actor, x.instanceId, x.threadId, x.turnId]),
    ])
  )
}
export const Operations = createContext({ pending: [] })
export const usePending = () => useContext(Operations)
function restore() {
  try {
    const list = JSON.parse(localStorage.getItem(storageKey))
    if (Array.isArray(list)) return list.filter((x) => x?.operationId && tracked(x))
  } catch {}
  return []
}

function identify(a) {
  const opening = a.type === 'roleMessage' && !!a.schedule
  const target = a.id ?? a.job ?? a.conversation ?? a.actor ?? a.org
  const key = ['respond', 'confirmMessage'].includes(a.type)
    ? requestKey(a)
    : JSON.stringify([
        a.org,
        a.type,
        opening ? a.actor : target,
        a.actor,
        a.instanceId,
        a.ids,
        opening,
        a.editVersion,
        a.turnId,
      ])
  const op = { key, opening, target }
  for (const field of fields) if (a[field] != null) op[field] = a[field]
  return op
}

function match(op, r, state) {
  return (
    r &&
    r.target === op.target &&
    Number.isSafeInteger(r.seq) &&
    r.seq >= 0 &&
    r.seq <= state.seq &&
    fields.every((k) => op[k] === undefined || op[k] === r[k])
  )
}

// Check the latest snapshot, including when the HTTP response lost the race
// with polling. A missing receipt isn't a rejection (the ledger is bounded).
export function outcome(op, state, direct) {
  const org = state?.orgs.find((x) => x.id === op.org)
  if (!org) return
  const saved = state.actionReceipts?.find((x) => x.operationId === op.operationId)
  const receipt = saved || direct?.receipt
  if (receipt && !match(op, receipt, state)) return
  if (receipt?.status === 'rejected') return { error: receipt.error || '操作未受理，请核对后重试。' }
  if (receipt && receipt.status !== 'accepted') return
  if (
    receipt &&
    typeof receipt.result === 'string' &&
    direct?.result != null &&
    direct.result !== receipt.result
  )
    return
  const result = receipt?.result ?? direct?.result
  const jobs = state.jobs.filter((j) => j.org === op.org)
  const job = jobs.find((j) => j.id === (op.job || op.id))
  if (op.opening) {
    const row = [...(org.dialogue || []), ...(state.requests || []).filter((x) => x.org === op.org)].find(
      (x) =>
        x.conversation === op.conversation &&
        (!x.actor || x.actor === op.actor) &&
        (!result || x.id === result),
    )
    if (row) return { result: row.id }
    return
  }
  if (op.type === 'resumeWork') {
    const next = jobs.filter((x) => x.resumeOf === op.id)
    if (direct && typeof result !== 'string') return
    if (
      job &&
      next.length === 1 &&
      (!result || result === next[0].id) &&
      next[0].project === job.project &&
      next[0].directory === job.directory &&
      rootId(jobs, next[0]) === rootId(jobs, job)
    )
      return { result: next[0].id }
    return
  }
  if ((op.job || ['cancel', 'resolve'].includes(op.type)) && !job) return
  if (op.type === 'cancel' && !['stopping', 'canceled'].includes(job.status)) return
  if (!receipt && !direct) return
  if (op.type === 'respond' && !receipt) {
    const target = state.requests?.find((x) => x.org === op.org && x.id === op.id)
    if (target && requestKey(target) !== requestKey(op)) return
  }
  if (op.type === 'confirmMessage') {
    const entry = (job || org).dialogue?.find((x) => x.id === op.id)
    if (!entry || (entry.status === 'confirming' && entry.editVersion === op.editVersion)) return
  }
  if (
    ['askRole', 'roleMessage', 'directRole', 'teamRequest'].includes(op.type) &&
    !(job || org).dialogue?.some(
      (m) =>
        m.id === result &&
        (!op.actor || m.actor === op.actor) &&
        (!op.conversation || m.conversation === op.conversation),
    )
  )
    return
  return { result: result ?? true }
}

export function useOperations({ accept, latest, load, notify, drafts }) {
  const [pending, setPending] = useState(restore)
  const records = useRef(pending)
  const busy = useRef(new Set())
  const done = useRef(new Set())
  const answered = useRef(null)
  if (!answered.current) answered.current = answeredRequests()
  // A result-only response can precede the snapshot removing the question.
  // Keep only its identity across a reload while that question is still shown.
  function reconcile(active) {
    const keys = answered.current
    const count = keys.size
    for (const key of keys) if (!active.has(key)) keys.delete(key)
    if (keys.size !== count) rememberAnswers(keys)
  }
  function save(next) {
    records.current = next
    setPending(next)
    try {
      if (next.length) localStorage.setItem(storageKey, JSON.stringify(next))
      else localStorage.removeItem(storageKey)
    } catch {}
  }
  function finish(op, answer, message) {
    if (!answer || !records.current.includes(op)) return false
    save(records.current.filter((x) => x !== op))
    done.current.add(op.operationId)
    if (answer.error) {
      notify(answer.error)
      return false
    }
    if (['respond', 'confirmMessage'].includes(op.type)) {
      const key = requestKey(op)
      answered.current.add(key)
      rememberAnswers(answered.current)
      drafts.delete(key)
      try {
        localStorage.removeItem(key)
      } catch {}
    }
    if (message) notify(message)
    return answer.result
  }
  async function check(op, visible) {
    if (!records.current.includes(op) || busy.current.has(op.key)) return false
    busy.current.add(op.key)
    try {
      const state = await load()
      if (!visible()) return false
      const answer = outcome(op, state)
      if (!answer) notify('操作结果待核实，未重新发送。')
      return finish(op, answer, op.opening ? '' : '已核对原操作。')
    } finally {
      busy.current.delete(op.key)
    }
  }
  async function run(action, message, visible) {
    const body = {
      ...action,
      operationId: action.operationId || (action.schedule && action.conversation) || crypto.randomUUID(),
    }
    const op = identify(body)
    if (
      done.current.has(op.operationId) ||
      answered.current.has(op.key) ||
      records.current.some((x) => x.key === op.key || x.operationId === op.operationId)
    )
      return false
    busy.current.add(op.key)
    // Only the operation that won admission can persist the submitted
    // answer. A second entry point may still hold an older render.
    if (drafts.has(op.key) && Array.isArray(body.values)) {
      const submitted = { ...drafts.get(op.key), values: body.values }
      drafts.set(op.key, submitted)
      try {
        localStorage.setItem(op.key, JSON.stringify(submitted))
      } catch {}
    }
    save([...records.current, op])
    try {
      const response = await readJSON(
        '/api/action',
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        60000,
      )
      const data = response.body
      // The envelope may carry a newer snapshot even when the write failed.
      // A late snapshot cannot by itself confirm an earlier operation.
      const fresh = data?.state != null && accept(data.state)
      if (data?.receipt && !match(op, data.receipt, latest.current)) return false
      if (!response.ok) {
        if (data?.receipt?.status === 'rejected')
          return finish(op, { error: data.error || data.receipt.error || '操作未受理。' })
        if (response.status === 400 && data?.error && !data.receipt) {
          if (!fresh) load()
          return finish(op, { error: data.error })
        }
        return false
      }
      const resultOnly = data?.state == null && (data?.receipt || data?.result != null)
      const answer = outcome(op, latest.current, fresh || resultOnly ? data : undefined)
      if (resultOnly) load()
      const current = visible()
      if (!answer || (!current && op.opening)) return false
      if (!current) {
        finish(op, answer)
        return false
      }
      return finish(op, answer, message)
    } catch {
      // Leave the original identity pending. Only a read can resolve it.
      return false
    } finally {
      busy.current.delete(op.key)
      if (records.current.includes(op)) setPending([...records.current])
    }
  }
  return { pending, run, check, busy: busy.current, answered: answered.current, reconcile }
}

export function PendingNotice({ op, onSuccess }) {
  const { busy, check } = usePending()
  const [reading, set] = useState(false)
  const button = useRef()
  if (busy.has(op.key) && !reading) return <span role="status">正在提交…</span>
  return (
    <div className="pending-notice">
      <span role="status">操作结果待核实{!op.opening && ' · ' + op.target}</span>
      <button
        type="button"
        ref={button}
        className="textlink"
        disabled={reading}
        onClick={async () => {
          set(true)
          const result = await check(op, () => button.current?.isConnected)
          if (result) onSuccess?.(result)
          set(false)
        }}
      >
        {reading ? '正在检查…' : '检查结果'}
      </button>
    </div>
  )
}
