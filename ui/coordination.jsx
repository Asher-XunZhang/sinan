import React from 'react'
import { phases } from './common'
import { Copy } from './briefs'
const labels = {
  agreed: '已达成一致',
  arbitrated: '上级已裁决',
  blocked: '暂未派工',
  discussing: '正在协商',
  canceled: '协商已取消',
  interrupted: '协商中断',
}
export function Coordination({ cases = [] }) {
  return cases.map((c) => (
    <section key={c.id} className="coordination">
      <div className="between">
        <b>{c.target}的分工</b>
        <span>{labels[c.status]}</span>
      </div>
      <p>
        {c.judge && c.status === 'arbitrated' ? c.judge + '决定，' : ''}
        {c.resolution ||
          c.requests.map((r) => r.manager).join('、') + '同时需要这个岗位，正在商量由谁派工。'}
      </p>
      <details>
        <summary>查看各方的安排和理由</summary>
        {c.requests.map((r) => (
          <p key={r.ref}>
            <b>
              {r.ref}　{r.manager}
            </b>{' '}
            · {r.via} · {r.project}　<Copy>{r.task}</Copy>
          </p>
        ))}
        {c.opinions.map((v, i) => (
          <div key={i} className="opinion">
            <b>
              {v.role} · {phases[v.phase]}
            </b>
            {v.plan !== c.resolution && <p>{v.plan}</p>}
            <p>
              <Copy>{v.reason}</Copy>
            </p>
          </div>
        ))}
      </details>
    </section>
  ))
}
export function decisionState(e, o) {
  return e.undone
    ? '已撤销'
    : e.proposal === 'pending' && o.rev !== e.revision
      ? '已过期'
      : { accepted: '已执行', pending: '待采纳', declined: '已放弃' }[e.proposal]
}
export function methodsOnly(e) {
  const n = e?.plan?.methods?.length
  return !!n && n === e.plan.changes?.length
}
export function StudyResult({ j, e, o, projects }) {
  const count = e?.plan?.methods?.length || 0
  const scope = j.study.project
    ? projects.find((p) => p.id === j.study.project)?.name || '原项目已移除'
    : '未绑定项目'
  const active = ['running', 'queued'].includes(j.status)
  const decision = e && decisionState(e, o)
  const applied = decision === '已执行'
  const votes = e?.votes
  const only = methodsOnly(e)
  const message =
    only && decision === '已放弃'
      ? '未采纳这 ' + count + ' 条候选方法，岗位手册和组织架构都没有变。'
      : only && decision === '已撤销'
        ? '已从手册移除这 ' + count + ' 条候选方法，组织架构未变。'
        : only
          ? (applied
              ? '已将 ' + count + ' 条候选方法加入手册，供后续任务试用。'
              : '提出了 ' + count + ' 条候选方法，尚未写入手册。') + '组织架构未变。'
          : active
            ? '决策成员将分别审议，再由 CEO 汇报。复盘只提建议，不会自动调整组织。'
            : applied
              ? '方案已采纳。具体变化见组织决议。'
              : decision === '已撤销'
                ? '本次调整已撤销。'
                : e?.plan
                  ? '方案涉及组织调整，未生效。'
                  : e
                    ? '本次复盘未调整组织。'
                    : j.status === 'done'
                      ? '暂无对应决议记录。'
                      : '复盘未完成，没有应用方案。'
  return (
    <div className="study-result">
      <div className="inline">
        {decision && <b>方案{decision}</b>}
        {votes?.length > 0 && (
          <span>
            {votes.length} 人表决，{votes.filter((x) => x.approve).length} 人赞成
          </span>
        )}
        <span>
          已选 {j.study.threads.length} 条对话{j.study.turns ? ' · 读取 ' + j.study.turns + ' 轮' : ''}
        </span>
        <span>{scope}</span>
        <span>只读</span>
        {j.started && j.ended && <span>用时 {Math.round((j.ended - j.started) / 1000)} 秒</span>}
      </div>
      <p>{message}</p>
    </div>
  )
}
