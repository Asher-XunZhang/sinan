import { sourceLabel } from './agent-picker'
import React from 'react'
import { phases } from './common'
import { Copy } from './briefs'
import { changesOrganization, decisionFacts, voteLabel } from '../plugins/codex-council/lib/decision.mjs'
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
  if (e.deferred && e.proposal === 'pending' && e.revision === o.rev) return '等待生效'
  return e.undone
    ? '已撤销'
    : e.proposal === 'pending' && o.rev !== e.revision
      ? '已过期'
      : { accepted: '已执行', pending: '待采纳', declined: '已放弃' }[e.proposal]
}
export function methodsOnly(e) {
  return !!e?.plan?.methods?.length && !changesOrganization(e.plan)
}
export function VoteResult({ e, compact = false }) {
  const facts = decisionFacts(e)
  if (!facts) return null
  const outcome = facts.organizationChanged
    ? '组织架构已调整'
    : e.undone && changesOrganization(e.plan)
      ? '组织架构已恢复'
      : '组织架构未变'
  if (compact)
    return (
      <small className="dec-outcome">
        <span>{voteLabel(facts)}</span> · <span>{outcome}</span>
      </small>
    )
  return (
    <div className="inline vote-result">
      <span className={'status ' + (facts.passed ? 'done' : 'blocked')}>{voteLabel(facts)}</span>
      <strong>{outcome}</strong>
      {!!e.calibrations?.length && (
        <details className="staffing-review">
          <summary>
            同岗等待参照 ·{' '}
            {e.undone
              ? '已撤销'
              : e.proposal === 'pending'
                ? '待采纳'
                : e.proposal === 'declined'
                  ? '未采用'
                  : '表决时通过'}
          </summary>
          {e.calibrations.map((c) => (
            <div key={c.scope}>
              <b>
                {c.projectName} · {c.role}
              </b>
              <p>
                {c.reading.jobs} 项任务，{c.reading.instances} 个实例，平均等待名额{' '}
                {Number(c.reading.seconds.toFixed(2))} 秒 · {c.reading.signal}
              </p>
              <p>
                {c.previous &&
                  '原参照 ' +
                    c.previous.minJobs +
                    ' 项、' +
                    c.previous.low +
                    '–' +
                    c.previous.high +
                    ' 秒。'}
                观察至少 {c.minJobs} 项，平均等待 ≤ {c.low} 秒时检查闲置，≥ {c.high} 秒时检查增配需求。
              </p>
              <p>{c.reason}</p>
            </div>
          ))}
        </details>
      )}
    </div>
  )
}
export function studyConclusion(j, e, o) {
  const count = e?.plan?.methods?.length || 0
  const active = ['running', 'queued'].includes(j.status)
  const decision = e && decisionState(e, o)
  const applied = decision === '已执行'
  const only = methodsOnly(e)
  return j.learned
    ? j.learned.participants +
        ' 个岗位参与学习，' +
        j.learned.added +
        ' 条方法已加入试用。' +
        (j.learned.failed ? j.learned.failed + ' 个岗位学习失败。' : '') +
        (j.study.structure ? e?.message || (active ? '正在审议组织调整。' : '组织审议未完成。') : '')
    : j.study.structure !== undefined
      ? active
        ? '各岗位正在独立学习所选对话。'
        : '本次学习未完成。'
      : only && decision === '已放弃'
        ? '未采纳这 ' + count + ' 条候选方法，岗位手册未变。'
        : only && decision === '已撤销'
          ? '已从手册移除这 ' + count + ' 条候选方法。'
          : only
            ? applied
              ? '已将 ' + count + ' 条候选方法加入手册，供后续任务试用。'
              : '提出了 ' + count + ' 条候选方法，尚未写入手册。'
            : active
              ? '决策成员将分别审议，再由 CEO 汇报。复盘只提建议，不会自动调整组织。'
              : applied
                ? '方案已采纳。具体变化见组织决议。'
                : decision === '已撤销'
                  ? '本次调整已撤销。'
                  : e?.plan
                    ? '方案涉及组织调整，未生效。'
                    : e
                      ? e.message
                      : j.status === 'done'
                        ? '暂无对应决议记录。'
                        : '复盘未完成，没有应用方案。'
}
export function StudyResult({ j, e, o, projects }) {
  const scope = j.study.project
    ? projects.find((p) => p.id === j.study.project)?.name || '原项目已移除'
    : '未绑定项目'
  const decision = e && decisionState(e, o)
  const message = studyConclusion(j, e, o)
  return (
    <div className="study-result">
      <VoteResult e={e} />
      <div className="inline">
        {decision && <b>方案{decision}</b>}
        <span>
          已选 {j.study.threads.length} 条对话{j.study.turns ? ' · 扫描 ' + j.study.turns + ' 轮' : ''}
          {j.study.parts ? (
            <>
              {' '}
              · 全文 {j.study.parts} 段 · {j.study.scannedChars?.toLocaleString()} 字符
              {j.study.coverage &&
                ' · 完整处理 ' +
                  j.study.coverage.filter((r) => !r.failed && r.parts === j.study.parts).length +
                  '/' +
                  j.study.coverage.length +
                  ' 个岗位'}
            </>
          ) : (
            <>
              {!!j.study.excerpts && ' · 选取 ' + j.study.excerpts + ' 轮'}
              {j.study.scannedChars
                ? ' · 首轮材料 ' +
                  j.study.excerptChars.toLocaleString() +
                  ' / ' +
                  j.study.scannedChars.toLocaleString() +
                  ' 字符（脱敏文字）'
                : j.study.excerpts
                  ? ' · 按相关性节选'
                  : ''}
            </>
          )}
          {j.study.materialSummary && ' · ' + j.study.materialSummary}
          {j.study.reads &&
            ' · 另展开 ' + j.study.reads.expanded + ' 轮，共 ' + j.study.reads.pages + ' 页'}
          {!!j.study.skipped && ' · ' + j.study.skipped + ' 条未完整读取'}
        </span>
        <span>{scope}</span>
        <span>只读</span>
        {j.started && j.ended && <span>用时 {Math.round((j.ended - j.started) / 1000)} 秒</span>}
      </div>
      <p>{message}</p>
      <details>
        <summary>所选会话与来源</summary>
        {j.study.coverage?.map((r) => (
          <p key={r.actor}>
            {r.role} · {r.parts} / {j.study.parts} 段{r.failed && ' · 未完成，未采纳方法'}
          </p>
        ))}
        {j.study.threads.map((t) => (
          <p key={t.id}>
            {sourceLabel(t.id)} · {t.title}{' '}
            {j.study.skippedIds?.includes(t.id) && <strong> · 未完整读取</strong>}
          </p>
        ))}
      </details>
    </div>
  )
}
