import React, { useState } from 'react'
import { ChevronDown, ArrowUpRight } from 'lucide-react'
import { phases, fmt, statuses } from './common'
import { displayTitle } from '../plugins/codex-council/lib/titles.mjs'
import { learningGroups, learningWindows, contribution } from '../plugins/codex-council/lib/learning.mjs'
import './learning-records.css'

const metrics = [
  ['done', '完成任务'],
  ['firstPass', '无需返工就完成'],
  ['meanTokens', '平均每项 tokens'],
  ['metered', '用量记录完整的任务'],
  ['local', '省去的岗位复盘调用'],
  ['rework', '发生返工'],
  ['external', '环境或依赖受阻'],
  ['reuse', '复用方法的任务'],
  ['candidates', '新增候选方法'],
  ['promoted', '通过试用的方法'],
  ['reverted', '恢复旧版的方法'],
]
const grades = { passed: '复用通过', failed: '复用失败', unconfirmed: '效果待核实' }
const name = (o, j, id) =>
  j.steps.find((x) => x.actor === id)?.role || o.roles.find((r) => r.id === id)?.title || '历史岗位'
function skillRows(o, j, k) {
  let refs = j.learningRefs?.filter((x) => x.key === k) ?? []
  const project = j.project || '@organization'
  // Old jobs have no transition log. Only source IDs and recorded scores
  // prove a link. Never infer a promotion from the latest method status.
  if (!j.learningRefs && ['candidates', 'reuse', 'promoted'].includes(k)) {
    for (const [actor, book] of Object.entries(o.books || {})) {
      if (k === 'candidates')
        for (const m of book.methods || []) {
          if (m.source === j.id && m.project === project)
            refs.push({ actor, method: m.id, version: m.version, phase: m.phase })
        }
      else
        for (const h of book.history || []) {
          if (
            h.job === j.id &&
            h.project === project &&
            h.reused &&
            h.grade &&
            !refs.some((x) => x.method === h.reused && x.actor === actor)
          )
            refs.push({ actor, method: h.reused, phase: h.phase, grade: h.grade })
        }
    }
  }
  // In old runs, a promotion can only come from a successfully scored
  // candidate in that run. Show names only when the set is uniquely determined.
  const usedAtRun = (x) =>
    j.steps.find(
      (s) =>
        s.actor === x.actor &&
        s.usedMethod?.id === x.method &&
        (!x.version || x.version === s.usedMethod.version),
    )?.usedMethod
  if (k === 'promoted' && !j.learningRefs) {
    const passed = refs.filter((x) => x.grade === 'passed')
    if (
      passed.length !== j.learning.passed ||
      passed.some((x) => typeof usedAtRun(x)?.candidate !== 'boolean')
    )
      return []
    refs = passed.filter((x) => usedAtRun(x).candidate && !usedAtRun(x).transfer)
    if (refs.length !== j.learning.promoted) return []
  }
  return refs.map((x) => {
    const m = o.books?.[x.actor]?.methods?.find(
      (v) => v.id === x.method && (!x.version || x.version === v.version) && v.project === project,
    )
    const used = (k === 'reuse' || k === 'promoted') && usedAtRun(x)
    const visible = used || m
    const version = x.version || used?.version
    return [
      [name(o, j, x.actor), phases[x.phase], version && '第 ' + version + ' 版', grades[x.grade]]
        .filter(Boolean)
        .join(' · '),
      k === 'promoted' && !j.learningRefs && '根据当次候选版本和通过记录核对',
      visible?.how || '未保留当时的方法正文',
      visible?.when && '适用情况　' + visible.when,
      visible?.verify && '核验　' + visible.verify,
    ]
  })
}
function evidence(o, j, k) {
  if (k === 'metered') return [['用量记录完整', j.learning.tokens.toLocaleString() + ' tokens']]
  if (k === 'local')
    return (j.reflections || [])
      .filter((x) => x.local)
      .map((x) => [x.role || name(o, j, x.actor), '采用本地复盘，省去一次模型调用'])
  if (k === 'rework' || k === 'external') {
    const records = j.steps.filter((x) =>
      k === 'rework'
        ? x.phase === 'work' && x.attempt > 1
        : x.status === 'blocked' && ['dependency', 'environment'].includes(x.blockedBy),
    )
    return records.map((x) => {
      const before =
        k === 'rework' &&
        j.steps
          .slice(0, j.steps.indexOf(x))
          .findLast(
            (v) =>
              v.status === 'blocked' &&
              v.branch === x.branch &&
              v.attempt === x.attempt - 1 &&
              (v.phase === 'work'
                ? v.actor === x.actor
                : ['review', 'inspect'].includes(v.phase) && v.subject === x.actor),
          )
      return [
        [
          x.branch,
          x.role,
          phases[x.phase],
          k === 'rework'
            ? '第 ' + x.attempt + ' 次实施'
            : x.blockedBy === 'dependency'
              ? '依赖受阻'
              : '环境受阻',
        ]
          .filter(Boolean)
          .join(' · '),
        before?.summary && '上轮未通过　' + before.summary,
        x.summary,
      ]
    })
  }
  if (k === 'firstPass' || k === 'done') {
    const result =
      j.steps.findLast((x) => x.phase === 'report') ||
      j.steps.findLast((x) => x.phase === 'work' && x.status === 'done')
    return result ? [[result.role || '交付记录', result.summary]] : []
  }
  return skillRows(o, j, k)
}
function TaskDetail({ o, j, metric: k, talk }) {
  const rows = evidence(o, j, k)
  const expected =
    k === 'reuse'
      ? ['passed', 'unconfirmed', 'failed'].reduce((n, key) => n + (j.learning[key] || 0), 0)
      : j.learning[k] || 1
  const count = ['candidates', 'promoted', 'reverted', 'reuse', 'local'].includes(k)
  return (
    <div className="sample-task">
      <div>
        <strong>{displayTitle(j)}</strong>
        <button type="button" className="link" onClick={() => talk(j.id, j.owner)}>
          查看任务 <ArrowUpRight size={14} />
        </button>
      </div>
      <small>
        {[
          j.projectName,
          j.ended && fmt(j.ended),
          statuses[j.status],
          count && expected + (k === 'local' ? ' 次' : ' 条'),
          j.id,
        ]
          .filter(Boolean)
          .join(' · ')}
      </small>
      {rows.map(([label, ...body], i) => (
        <details key={i} open={rows.length === 1}>
          <summary>{label}</summary>
          {body.filter(Boolean).map((s, i) => (
            <p key={i}>{s}</p>
          ))}
        </details>
      ))}
      {(!rows.length || (count && rows.length < expected)) && (
        <p>
          {count ? '共 ' + expected + ' 项，能核对 ' + rows.length + ' 项。' : ''}原记录未保留
          {rows.length ? '其余' : ''}明细，可查看任务核对。
        </p>
      )}
    </div>
  )
}
export function LearningSummary({ o, jobs, filtered, talk }) {
  const [selected, pick] = useState(null)
  const { current, previous } = learningWindows(jobs, o.id)
  if (!current) return null
  const groups = learningGroups(jobs, o.id)
  const labels = ['最近一组', '上一组']
  const width = previous ? 3 : 2
  return (
    <details className="learning-summary">
      <summary>
        {filtered ? '项目' : '组织'}学习记录 · 最近 {current.tasks} 项任务中，{current.reuse} 项复用方法，
        {current.rework} 项返工
      </summary>
      <table>
        <thead>
          <tr>
            <th>每组 {current.tasks} 项</th>
            <th>最近一组</th>
            {previous && <th>上一组</th>}
          </tr>
        </thead>
        <tbody>
          {metrics.map(([k, title]) => {
            const group = selected?.key === k ? selected.group : null
            const show = group != null && groups[group].map((j) => j.id).join() === selected.ids
            return (
              <React.Fragment key={k}>
                <tr>
                  <th scope="row">{title}</th>
                  {[current, previous].map((w, i) => {
                    if (!w) return null
                    const value = w[k]?.toLocaleString() ?? '—'
                    const active = show && group === i
                    return (
                      <td key={i}>
                        {w[k] > 0 && k !== 'meanTokens' ? (
                          <button
                            type="button"
                            aria-expanded={active}
                            aria-label={labels[i] + ' · ' + title + ' ' + value}
                            onClick={() =>
                              pick(
                                active
                                  ? null
                                  : { group: i, key: k, ids: groups[i].map((j) => j.id).join() },
                              )
                            }
                          >
                            {value}
                            <ChevronDown size={13} />
                          </button>
                        ) : (
                          <span>{value}</span>
                        )}
                      </td>
                    )
                  })}
                </tr>
                {show && (
                  <tr>
                    <td className="sample-detail" colSpan={width}>
                      <div className="sample-list" role="region" aria-label={labels[group] + ' · ' + title}>
                        <div>
                          <strong>
                            {labels[group]} · {title}
                          </strong>
                          <button type="button" className="link" onClick={() => pick(null)}>
                            收起
                          </button>
                        </div>
                        {groups[group]
                          .filter((j) => contribution(j, k) > 0)
                          .map((j) => (
                            <TaskDetail key={j.id} {...{ o, j, talk }} metric={k} />
                          ))}
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            )
          })}
        </tbody>
      </table>
      <p>
        按结束时间分组，每组最多 6
        项，只统计有复盘记录的已完成或受阻任务。用量包含任务执行、团队指挥、会议和岗位复盘，仅对记录完整的任务取平均。两组任务的工作量可能不同。评估分工调整的效果，请查看项目里的分工试验。
      </p>
    </details>
  )
}
