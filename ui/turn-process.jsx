import React, { useState, useEffect, useRef, useLayoutEffect } from 'react'
import { ChevronRight } from 'lucide-react'
import { elapsed, turnNow } from './process.mjs'
import { useStreams } from './streams'

const labels = {
  command: '运行命令',
  files: '修改文件',
  search: '检索网页',
  tool: '调用工具',
  decisions: '查询组织决议',
  history: '检索历史会话',
}
const time = (at) => new Date(at).toLocaleTimeString('zh-CN', { hour12: false })
function Clock({ since }) {
  const [now, setNow] = useState(turnNow)
  useEffect(() => {
    const id = setInterval(() => setNow(turnNow()), 1000)
    return () => clearInterval(id)
  }, [])
  return <>已用时 {elapsed(now - since)}</>
}
// Append only the new text so an active DOM Range is not invalidated by the next chunk.
function ProgressText({ row, step, job }) {
  const root = useRef(null)
  const item = row.progressItem || row.item
  const response = item
    ? ['progress', step.kind ? step.id : job, step.actor, step.kind ? '' : step.turnId, item].join(':')
    : [step.kind ? step.id : job, 'update', step.actor, row.at].join(':')
  useLayoutEffect(() => {
    const el = root.current
    if (row.body.startsWith(el.textContent)) {
      const suffix = row.body.slice(el.textContent.length)
      if (suffix) el.append(document.createTextNode(suffix))
    } else el.textContent = row.body
  }, [row.body])
  return (
    <div
      className="progress-text"
      ref={root}
      data-response={response}
      data-turn={step.kind ? step.responseTurn?.turnId || step.id : step.turnId || step.id || job}
    />
  )
}

export function TurnProcess({ step, job, active = false, hit, label }) {
  const streams = useStreams()
  const panel = useRef(null)
  const follow = useRef(true)
  const draft =
    active &&
    streams.findLast(
      (x) =>
        x.progress &&
        (step.kind
          ? x.parent === step.id
          : step.id && step.auxiliary
            ? x.parent === step.id
            : x.job === job &&
              x.phase === step.phase &&
              x.actor === step.actor &&
              x.instanceId === step.instanceId &&
              (!x.branch || x.branch === step.branch) &&
              (!x.key || x.key === step.key) &&
              (!x.attempt || x.attempt === step.attempt) &&
              (!x.turnId || x.turnId === step.turnId)),
    )
  const updates = step.progress || []
  const rows = updates.map((x) => ({
    ...x,
    body: x.text,
    matched: !!hit && hit.at === x.at && hit.actor === x.actor && hit.text === x.text,
  }))
  if (draft && !updates.some((x) => x.progressItem === draft.item))
    rows.push({ ...draft, body: draft.text, streaming: true })
  const operations = step.operations
  let limited = step.olderProgress
  if (operations) {
    if (operations.total > operations.rows.reduce((n, x) => n + x.count, 0)) limited = true
    for (const op of operations.rows)
      rows.push({
        at: op.at,
        action: true,
        seq: op.seq,
        body: (labels[op.kind] || '调用工具') + (op.count > 1 ? ' × ' + op.count : ''),
        result:
          { done: '已完成', error: '未成功', ended: '已结束', running: active ? '进行中' : '未收到结果' }[
            op.status
          ] || '已结束',
      })
  }
  const proof = step.checks || step.evidence
  if (proof)
    for (const [title, text] of [
      ['核验方式', proof.method],
      ['依据', proof.source],
      ['已核对', proof.verified],
      ['待核实', proof.gaps],
    ])
      if (typeof text === 'string' && text.trim() && text !== step.summary)
        rows.push({ at: step.at, action: true, body: title + ' · ' + text })
  rows.sort((a, b) => a.at - b.at)
  const match = rows.some((x) => x.matched)
  useEffect(() => {
    if (match && panel.current) panel.current.open = true
  }, [match, hit])
  useLayoutEffect(() => {
    const box = panel.current?.querySelector('.process-events')
    if (box && active && follow.current && window.getSelection()?.isCollapsed && panel.current.open)
      box.scrollTop = box.scrollHeight
  }, [draft?.text, updates.length, operations?.total, active])
  const ms = step.kind ? step.responseTime : step.duration
  const since = step.kind ? step.at : step.since
  const hasTime = Number.isFinite(ms) && ms > 0
  const timing =
    active && since && !(step.kind && Number.isFinite(ms)) ? (
      <Clock key={since} since={since} />
    ) : hasTime ? (
      '用时 ' + elapsed(ms)
    ) : null
  const title = (
    <>
      {label && label + ' · '}
      {timing || '查看过程'}
    </>
  )
  if (!rows.length) {
    if (!timing || step.intake || (!active && ms < 1000)) return null
    return <div className="process-duration">{title}</div>
  }
  return (
    <details className="turn-process" ref={panel} open={active || match}>
      <summary className="process-trigger">
        {title}
        <ChevronRight aria-hidden="true" />
      </summary>
      <div
        className="process-events"
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30
        }}
      >
        {limited && <small>较早的记录已省略</small>}
        {rows.map((x) => (
          <div
            key={
              x.progressItem || x.item || (x.seq ? 'op-' + x.seq : x.action ? x.at + ':' + x.body : x.at)
            }
            data-match={!!x.matched}
          >
            <small>
              <time>{time(x.at)}</time> ·{' '}
              {x.action ? '操作与依据' : x.streaming ? '进展更新中' : '阶段进展'}
              {x.truncated ? ' · 已节选' : ''}
            </small>
            {x.action ? (
              <div
                data-response={
                  x.seq
                    ? [
                        'op',
                        step.kind ? step.id : job,
                        step.actor,
                        step.kind ? '' : step.turnId || step.id,
                        x.seq,
                      ].join(':')
                    : ['action', job, step.id || step.actor, step.turnId, x.at, x.body.slice(0, 4)].join(
                        ':',
                      )
                }
                data-turn={step.kind ? step.responseTurn?.turnId || step.id : step.turnId || step.id || job}
              >
                {x.body}
                {x.result && <> · {x.result}</>}
              </div>
            ) : (
              <ProgressText row={x} step={step} job={job} />
            )}
          </div>
        ))}
      </div>
    </details>
  )
}
