import React from 'react'
import {
  stageUsage,
  tokenBreakdown,
  cooperationOutcome,
  followThrough,
} from '../plugins/codex-council/lib/efficiency.mjs'
import { dimensions, reviewOutcome, feedbackKinds } from '../plugins/codex-council/lib/acceptance.mjs'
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

const scopes = { full: '全面复核', targeted: '针对性复核', other: '独立复核' }
function Cooperation({ job, jobs }) {
  const c = job.cooperation
  const b = job.baseline
  const names = new Map(job.steps.map((x) => [x.actor, x.role]))
  const past = jobs.filter(
    (x) => x.org === job.org && x.project === job.project && x.cooperation && b?.sources.includes(x.id),
  )
  const trials = followThrough([...past, job])
  const count = (fn) => past.filter(fn).length
  const reused = job.steps.reduce((n, x) => n + (x.contextReuse?.chars || 0), 0)
  const metered = job.steps.filter((x) => !x.advisory && x.usage)
  const sum = (k) => number(metered.reduce((n, x) => n + x.usage[k], 0))
  const corrected = (x) =>
    ['route', 'miss', 'unnecessary', 'duplicate', 'mistaken'].includes(x.routingFeedback?.kind)
  return (
    <details className="local-usage cooperation">
      <summary>
        协作记录 · {c.delivered.length} 项交付{c.delivered.some((d) => d.joint) ? ' · 同轮验收' : ''}
      </summary>
      {job.routingFeedback && <div>任务反馈 · {feedbackKinds[job.routingFeedback.kind]}</div>}
      {c.delivered.map((d) => (
        <section key={d.branch}>
          <b>
            {names.get(d.owner)}负责 · {names.get(d.worker)}执行
          </b>
          {d.reviewPlan && (
            <div>
              组织安排 · {names.get(d.reviewPlan.reviewer) || d.reviewPlan.title} · {d.reviewPlan.reason}
              {d.reviewPlan.gap && ' · 能力缺口 ' + d.reviewPlan.gap}
            </div>
          )}
          <div>
            {d.review.length
              ? '独立复核 · ' + d.review.map((id) => names.get(id)).join('、')
              : '无独立复核记录'}
            {d.providers.length ? ' · 其他参与者 ' + d.providers.map((id) => names.get(id)).join('、') : ''}
          </div>
          {job.steps
            .filter((x) => x.phase === 'criteria' && x.branch === d.branch)
            .map((x, i) => (
              <details key={i}>
                <summary>
                  事前独立验收 · {x.role}
                  {x.tokens ? ' · ' + number(x.tokens) + ' tokens' : ''}
                </summary>
                {Object.entries(x.criteria || {}).map(([k, v]) => (
                  <div key={k}>
                    {dimensions[k]} · {v.required ? '必验' : '不适用'} · {v.test}
                  </div>
                ))}
              </details>
            ))}
          {job.steps
            .filter((x) => x.branch === d.branch && x.phase === 'work' && x.evidence)
            .map((x, i) => (
              <div key={i}>
                <b>{x.attempt > 1 ? '返工后交付' : '交付证据'}</b> {x.evidence.source}
                {x.evidence.verified && <div>已核实 · {x.evidence.verified}</div>}
                {x.evidence.gaps && <div>未覆盖 · {x.evidence.gaps}</div>}
              </div>
            ))}
          {job.steps
            .filter((x) => x.branch === d.branch && x.phase === 'review' && (x.checks || x.coverage))
            .map((x, i) => (
              <div key={i}>
                <b>
                  {scopes[x.checks?.mode] || '核验'} · {x.role}· {reviewOutcome(x, job.steps)}
                  {x.tokens ? ' · ' + number(x.tokens) + ' tokens' : ''}
                </b>{' '}
                {x.checks?.method || '缺少复核方法'}
                {x.coverage && (
                  <details>
                    <summary>逐项验收依据 · {x.depth?.reason}</summary>
                    {Object.entries(x.coverage).map(([k, v]) => (
                      <div key={k}>
                        {dimensions[k]} ·{' '}
                        {{ pass: '通过', fail: '未通过', unknown: '未验证', na: '不适用' }[v.status]} ·{' '}
                        {v.evidence}
                      </div>
                    ))}
                  </details>
                )}
                {x.checks?.verified && <div>依据 · {x.checks.verified}</div>}
                {x.checks?.gaps && <div>未覆盖 · {x.checks.gaps}</div>}
                {x.acceptedTogether && <div>同轮验收 · {x.acceptedTogether}</div>}
              </div>
            ))}
        </section>
      ))}
      <section>
        {c.reporter && <div>{names.get(c.reporter)}汇报</div>}
        <div>
          派工与转交 {c.coordination} 次 · 复核退回后返工 {c.reviewReturns} 次
          {c.maxAckMs != null ? ' · 指令最慢送达 ' + number(c.maxAckMs) + ' 毫秒' : ''}
        </div>
        {!!c.missed && <div>{c.missed} 条指令或知会未确认落实，暂不评价协作效果。</div>}
        {c.external && <div>有环境或外部依赖阻碍，暂不评价协作效果。</div>}
        {past.length ? (
          <>
            <div>
              此前 {past.length} 项相近任务中，
              {count((x) => x.cooperation.verified && cooperationOutcome(x) === 'passed')}{' '}
              项一次交付并通过独立复核，{count(corrected)} 项收到纠正。
            </div>
            {trials.tested > 0 && (
              <div>
                含本次在内，共 {trials.tested} 项沿用派工前已有的参考方案。一次通过 {trials.passed}{' '}
                项，有返工、纠正或受阻 {trials.issues} 项，待核实 {trials.unknown} 项。
              </div>
            )}
            {b.plan && (
              <div>
                派工前的参考方案有 {b.wins} 项通过记录。本次
                {b.plan === c.plan ? '采用相同分工与复核方式' : '采用了其他安排'}。
              </div>
            )}
          </>
        ) : (
          <div>暂无可对照的同类任务。</div>
        )}
        {reused > 0 && <div>同一会话少发送 {number(reused)} 个背景字符，未折算为 token。</div>}
        {!!metered.length && (
          <div>
            有明细的 {metered.length} 个执行阶段共输入 {sum('input')} tokens，其中缓存 {sum('cached')}
            ，非缓存 {number(metered.reduce((n, x) => n + x.usage.input - x.usage.cached, 0))}。
          </div>
        )}
      </section>
      <small>仅对照本组织同项目、职责和权限匹配的记录。复核通过不代表零遗漏。</small>
    </details>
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
  if (!total && !recent && !t && !job.cooperation) return null
  return (
    <>
      {job.cooperation && <Cooperation job={job} jobs={jobs} />}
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
