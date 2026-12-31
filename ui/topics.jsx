import React, { useState } from 'react'
import { Picker } from './picker'
import { taskUsage } from '../plugins/codex-council/lib/task-usage.mjs'
import { topicStats } from '../plugins/codex-council/lib/topics.mjs'
import './topics.css'

export function TopicSettings({ project, roles, onChange }) {
  const value = project.topics
  const voters = roles.filter((x) => x.parent && x.voter).map((r) => [r.id, r.title])
  const available =
    project.owner === 'auto' && !project.manager && project.review !== 'none' && !!voters.length
  if (!available && !value) return null
  const update = (k, v) => onChange({ ...value, [k]: v })
  const pick = (key, label, multiple, options = voters) => (
    <label>
      {label}
      <Picker
        label={label}
        value={value[key]}
        options={options}
        onChange={(v) => update(key, v)}
        multiple={multiple}
      />
      {multiple && value[key].length > 1 && (
        <small>
          {options
            .filter(([k]) => value[key].includes(k))
            .map(([, v]) => v)
            .join('、')}
        </small>
      )}
    </label>
  )
  return (
    <div className="topic-settings">
      <label className="check">
        <input
          type="checkbox"
          checked={!!value}
          onChange={(e) =>
            onChange(e.target.checked ? { proposers: [], raters: [], decider: '', lead: '' } : null)
          }
        />
        自主选题
      </label>
      {value &&
        (available ? (
          <>
            <p>
              用于周期维护和按项目原目标启动的任务。每个参与岗位在调查、排序时各增加一次只读调用。首选不同时由决策人再核对一次。
            </p>
            <div className="twocol">
              {pick('proposers', '提出候选', true)}
              {pick('decider', '选题决策', false)}
              {pick('raters', '独立排序', true)}
              {pick('lead', '交付负责人', false, [
                ['', '按现有授权派工'],
                ...roles.filter((r) => r.parent && r.id !== project.review).map((r) => [r.id, r.title]),
              ])}
            </div>
            <p>
              决策人也参与排序。只有一项候选时由决策人核实。证据不足可暂缓，交付仍按上方技术复核设置独立验证。
            </p>
          </>
        ) : (
          <p role="alert">请恢复组织派工、独立复核和决策席位，或关闭自主选题。</p>
        ))}
    </div>
  )
}

const counts = { recurrence: '问题复发', corrections: '人工纠偏', escapes: '验收漏检' }
function FollowUp({ job, act }) {
  const [busy, setBusy] = useState(false)
  const release = job.topicRelease
  async function save(e) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const observations = Object.fromEntries(
      Object.keys(counts).map((k) => [k, data.get(k) ? Number(data.get(k)) : null]),
    )
    setBusy(true)
    try {
      if (
        await act(
          {
            type: release ? 'topicObservation' : 'topicRelease',
            id: job.id,
            version: release?.version || data.get('version'),
            evidence: data.get('evidence'),
            ...(release && {
              ...observations,
              samples: data.get('samples') ? Number(data.get('samples')) : null,
            }),
          },
          release ? '已记录发布后观察。' : '已登记发布版本。',
        )
      )
        form.reset()
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {release && (
        <p>
          已登记 {release.version} · {release.evidence}
        </p>
      )}
      {job.topicObservations?.map((x, i) => (
        <p key={i}>
          {x.evidence} · 同类任务 {x.samples ?? '未知'} ·{' '}
          {Object.entries(counts)
            .map(([k, v]) => v + ' ' + (x[k] ?? '未知'))
            .join(' · ')}
        </p>
      ))}
      <details>
        <summary>{release ? '记录发布后观察' : '登记已发布版本'}</summary>
        <form onSubmit={save} key={release?.at || 'new'}>
          {release ? (
            <>
              <p>只记录本次新增样本。未核实的次数留空，有复发、纠偏或漏检将停止关联分工试验。</p>
              <div className="topic-counts">
                <label>
                  同类任务数
                  <input type="number" min="1" name="samples" placeholder="未知" />
                </label>
                {Object.entries(counts).map(([k, v]) => (
                  <label key={k}>
                    {v}
                    <input type="number" min="0" name={k} placeholder="未知" />
                  </label>
                ))}
              </div>
            </>
          ) : (
            <label>
              发布版本
              <input name="version" maxLength={120} required />
            </label>
          )}
          <label>
            {release ? '观察范围与依据' : '发布依据'}
            <textarea name="evidence" required rows={2} maxLength={600} />
          </label>
          <button className="btn" disabled={busy} type="submit">
            保存记录
          </button>
        </form>
      </details>
    </>
  )
}
export function TopicHistory({ project, jobs, act }) {
  const rows = jobs
    .filter((j) => j.org === project.org && j.project === project.id && j.topicDecision)
    .sort((a, b) => b.created - a.created)
  const [id, select] = useState('')
  const j = rows.find((x) => x.id === id) || rows[0]
  if (!j) return null
  const role = (id) =>
    j.steps.find((x) => x.actor === id)?.role || j.snapshot?.find((r) => r.id === id)?.title || id
  const d = j.topicDecision
  const usage = taskUsage(j, jobs)
  const impact = topicStats(j)
  return (
    <details className="topic-history">
      <summary>选题记录 · {rows.length} 轮</summary>
      {rows.length > 1 && (
        <Picker
          label="查看选题轮次"
          options={rows.map((x) => [
            x.id,
            new Date(x.created).toLocaleDateString() +
              ' · ' +
              (x.topicDecision.selected?.problem || '暂缓') +
              ' · ' +
              x.id,
          ])}
          value={j.id}
          onChange={select}
        />
      )}
      <h3>{d.selected?.problem || '本轮暂不实施'}</h3>
      <p>
        {role(d.decider)}
        {d.changed ? '改选' : '决定'} · {d.reason}
      </p>
      {d.selected && <p>效果判据 · {d.selected.verify}</p>}
      <small>
        {j.id} · {j.ended > j.created ? Math.round((j.ended - j.created) / 1000) + ' 秒' : '尚未结束'} ·{' '}
        {usage.total && !usage.partial && !usage.active
          ? usage.total.toLocaleString() + ' tokens'
          : '用量待核对'}
      </small>
      <details>
        <summary>候选与独立排序</summary>
        {d.proposals?.map((x) => (
          <p key={x.actor}>
            {role(x.actor)} · {x.reason}
          </p>
        ))}
        {d.candidates.map((x) => (
          <p key={x.id}>
            <b>
              {x.id} · {x.problem}
            </b>
            （{x.authors.map(role).join('、')}）<br />
            {x.impact} · {x.evidence}
            <br />
            验证 · {x.verify}
          </p>
        ))}
        {d.ratings.map((x) => (
          <p key={x.actor}>
            {role(x.actor)} · {x.order.join(' → ') || '暂缓'}
            <br />
            {x.reason}
          </p>
        ))}
      </details>
      {d.selected && j.status === 'done' && (
        <>
          <p>
            {!j.topicRelease
              ? '待确认发布'
              : impact.state === 'regressed'
                ? '已记录复发、纠偏或漏检，需核查'
                : impact.state === 'observed'
                  ? '已观察 ' + impact.samples + ' 项同类任务'
                  : '用户收益待验证'}
          </p>
          <FollowUp key={j.id} job={j} act={act} />
        </>
      )}
    </details>
  )
}
