import { captionHeight } from './window-insets'
import React, { useId, useRef, useState, useLayoutEffect } from 'react'
import { ChartNoAxesColumn, X } from 'lucide-react'
import { taskUsage } from '../plugins/codex-council/lib/task-usage.mjs'
import { agentName } from '../plugins/codex-council/lib/agents.mjs'
import './task-meter.css'

const number = (n) => n.toLocaleString('en-US')
const tabs = ['按阶段', '按执行人', '输入输出', '按 Agent']

function Breakdown({ data, tab }) {
  if (tab === 3 && data.agents.size)
    return (
      <dl>
        {[...data.agents].map(([id, r]) => (
          <div key={id}>
            <dt>
              {id === 'unknown' ? '来源未记录' : agentName(id)}
              {r.missing > 0 && r.total > 0 && <small>{r.missing} 轮未上报</small>}
            </dt>
            <dd>{r.total ? number(r.total) : '未上报'}</dd>
          </div>
        ))}
      </dl>
    )
  if (!data.total) return <p>{data.active ? '等待模型首次回传用量。' : '这次执行没有可用的用量记录。'}</p>
  if (tab === 2)
    return (
      <>
        {data.total > data.undivided && (
          <dl>
            <div>
              <dt>输入</dt>
              <dd>{number(data.input)}</dd>
            </div>
            <div>
              <dt>其中缓存输入</dt>
              <dd>{number(data.cached)}</dd>
            </div>
            <div>
              <dt>非缓存输入</dt>
              <dd>{number(data.input - data.cached)}</dd>
            </div>
            <div>
              <dt>输出（含推理）</dt>
              <dd>{number(data.output)}</dd>
            </div>
          </dl>
        )}
        {data.undivided > 0 && <p>另有 {number(data.undivided)} tokens 只记录了总量，已计入累计。</p>}
      </>
    )
  const rows = [...(tab === 0 ? data.stages : data.people)].sort((a, b) => b[1] - a[1])
  return (
    <dl>
      {rows.map(([name, value], i) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{number(value)}</dd>
          {i < 3 && (
            <span aria-hidden="true">
              <i style={{ width: (value / data.total) * 100 + '%' }} />
            </span>
          )}
        </div>
      ))}
    </dl>
  )
}

export function TaskMeter({ job, jobs }) {
  const [tab, select] = useState(0)
  const [open, setOpen] = useState(false)
  const trigger = useRef(null),
    panel = useRef(null)
  const id = useId()
  const data = taskUsage(job, jobs)
  const label = data.total
    ? (data.partial ? '已记录 ' : '') + number(data.total) + ' tokens'
    : data.active
      ? '待回传'
      : '无记录'
  useLayoutEffect(() => {
    if (!open) return
    const el = panel.current,
      button = trigger.current
    function align() {
      const b = button.getBoundingClientRect()
      const available = b.top - captionHeight()
      const above = innerHeight - b.bottom < 240 && available > innerHeight - b.bottom
      el.style.maxHeight = Math.max(100, (above ? available : innerHeight - b.bottom) - 20) + 'px'
      el.style.left = Math.max(8, Math.min(innerWidth - 8, b.right) - el.offsetWidth) + 'px'
      el.style.top = (above ? b.top - el.offsetHeight - 6 : b.bottom + 6) + 'px'
    }
    align()
    const observer = new ResizeObserver(align)
    observer.observe(el)
    observer.observe(button)
    window.addEventListener('resize', align)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', align)
    }
  }, [open])
  return (
    <div className="task-meter">
      <button
        type="button"
        ref={trigger}
        popoverTarget={id}
        aria-expanded={open}
        aria-label={'本次委托用量，' + label}
        title="查看本次委托用量"
      >
        <ChartNoAxesColumn size={15} aria-hidden="true" />
        {label}
      </button>
      <section
        id={id}
        ref={panel}
        popover="auto"
        role="dialog"
        aria-label="本次委托用量"
        onToggle={(e) => setOpen(e.newState === 'open')}
        className="meter-panel"
      >
        {open && (
          <>
            <div className="meter-title">
              <b>本次委托用量</b>
              <button type="button" aria-label="关闭用量明细" popoverTarget={id} popoverTargetAction="hide">
                <X size={17} />
              </button>
            </div>
            <strong>{data.total ? number(data.total) : '—'}</strong> tokens
            <small>
              {data.active ? '按模型回传统计' : job.status === 'interrupted' ? '任务已中断' : '任务已结束'}
              {data.partial ? ' · 部分记录' : ''}
              {data.at > 0 &&
                ' · ' + new Date(data.at).toLocaleTimeString('zh-CN', { hour12: false }) + ' 更新'}
            </small>
            <div role="group" aria-label="用量分组">
              {tabs.map((name, i) => (
                <button type="button" key={name} onClick={() => select(i)} aria-pressed={i === tab}>
                  {name}
                </button>
              ))}
            </div>
            <Breakdown data={data} tab={tab} />
            {data.repair + data.retest > 0 && (
              <footer>
                <b>其中返修与复验 {number(data.repair + data.retest)}</b>
                <small>
                  返修 {number(data.repair)}　复验 {number(data.retest)}
                </small>
              </footer>
            )}
          </>
        )}
      </section>
    </div>
  )
}
