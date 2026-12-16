import React from 'react'
import { stageUsage, tokenBreakdown } from '../plugins/codex-council/lib/efficiency.mjs'
import { phases } from './common'
import './usage.css'

const labels = { ...phases, routing: '指令分流', meeting: '团队讨论' }
const number = (value) => value.toLocaleString('zh-CN')

function Stages({ title, stages }) {
  const entries = Object.entries(stages)
  const sum = entries.reduce((n, [, value]) => n + value, 0)
  return (
    <section>
      <b>
        {title} · {number(sum)} tokens
      </b>
      <dl>
        {entries.map(([phase, value]) => (
          <div key={phase}>
            <dt>{labels[phase] || phase}</dt>
            <dd>{number(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

// Render directly from the board. Never send these rows through the model-backed brief editor.
export function Usage({ job, jobs }) {
  if (!['done', 'blocked'].includes(job.status)) return null
  const work = job.kind === 'work'
  const label = work ? '本次任务' : job.study ? '本次复盘' : '本次组织讨论'
  const { stages, total, complete } = stageUsage(job)
  const recent = !work && tokenBreakdown(jobs, job.org, job.started || job.created)
  const t = job.timing
  if (!total && !recent && !t) return null
  return (
    <>
      {t && (
        <details className="local-usage">
          <summary>
            组织复盘 ·{' '}
            {t.stale
              ? '设置已变化'
              : t.triggered
                ? '已发起'
                : t.target > t.progress
                  ? '预计再完成 ' + (t.target - t.progress) + ' 项'
                  : '已到复盘间隔'}
          </summary>
          <div>
            {t.role}
            {t.substitute && '（代判）'} · 本轮第 {t.progress} 项
            {t.stale
              ? '，原判断未采用。'
              : t.interval
                ? '，建议满 ' + t.target + ' 项时复盘。'
                : '，未取得有效判断，沿用备用间隔。'}
          </div>
          {t.reason && <div>{t.reason}</div>}
        </details>
      )}
      {(total > 0 || recent) && (
        <details className="local-usage">
          <summary>
            用量明细 · {label}
            {total ? (complete ? ' ' : ' 已记录 ') + number(total) + ' tokens' : '用量缺失'}
          </summary>
          <div className="usage-columns">
            {total > 0 && <Stages title={label + (complete ? '' : '（部分记录）')} stages={stages} />}
            {recent && <Stages title={'此前 ' + recent.任务数 + ' 项项目任务'} stages={recent.阶段用量} />}
          </div>
          <small>
            本机统计，展开不调用模型。{!complete && '本次记录不完整，缺失用量未计入。'}
            {recent && '此前任务仅统计同组织在本次开始前结束、用量完整的最近 6 项，与本次用量分开计算。'}
          </small>
        </details>
      )}
    </>
  )
}
