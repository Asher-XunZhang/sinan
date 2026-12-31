import React from 'react'
import { statuses } from './common'

const verdict = {
  gain: '本组样本有改善',
  rework: '首次通过率下降',
  tradeoff: '有得有失，需按试验标准权衡',
  worse: '耗时或用量增加',
  unchanged: '未见改善',
}
const amount = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 3 })
function Outcome({ row, number }) {
  const { original: a, candidate: b } = row
  return (
    <section>
      <strong>
        用例 {number} · {verdict[row.outcome]}
      </strong>
      <p>
        首次通过 {a.firstPass}/{a.count} → {b.firstPass}/{b.count}
        <br />
        平均用量 {amount(a.tokens)} → {amount(b.tokens)} Token
        <br />
        平均耗时 {amount(a.seconds)} → {amount(b.seconds)} 秒
      </p>
      <small>原分工 → 本次分工 · 对照任务 {row.sample}</small>
    </section>
  )
}

function Measurements({ title, items = [], stats }) {
  return (
    <section>
      <strong>
        {title} · {items.length} 次
      </strong>
      {!!stats?.measured && (
        <p>
          首次通过独立复核 {stats.firstPass}/{stats.measured} · 返工 {stats.reworked}/{stats.measured} ·
          反馈重复派工 {stats.reportedDuplicates} 项
          {stats.reviewed ? ' · 反馈漏检 ' + stats.reportedMisses + '/' + stats.reviewed : ''}
        </p>
      )}
      {items.map((x) => (
        <p key={x.job}>
          <small>
            {x.job} · {statuses[x.status] || x.status}
          </small>
          <br />
          {x.seconds ? '开工至汇报 ' + Math.round(x.seconds) + ' 秒' : '用时待核对'} ·{' '}
          {x.tokens ? x.tokens.toLocaleString() + ' tokens' : '用量不完整'} ·{' '}
          {x.verified ? '独立复核通过' : x.reviewGaps ? '有复核，仍有未覆盖项' : '缺少独立复核证据'}
          {x.elapsedSeconds ? ' · 全程 ' + Math.round(x.elapsedSeconds) + ' 秒' : ''}
          {x.recordedOrders ? ' · 用户指令 ' + x.recordedOrders + ' 条' : ''}
          {x.chainWaitMs > 0 ? ' · 最后完成链路排队约 ' + Math.round(x.chainWaitMs / 1000) + ' 秒' : ''}
          {x.rework ? ' · 有返工' : ''}
          {x.waitMs > 0 ? ' · 累计等名额 ' + Math.round(x.waitMs / 1000) + ' 秒' : ''}
          {x.longestDependencyMs > 0
            ? ' · 最长前置等待 ' + Math.round(x.longestDependencyMs / 1000) + ' 秒'
            : ''}
          {x.matches && !x.matches.length ? ' · 暂无可比基线，未计入对照统计' : ''}
          {x.dispatchConflicts ? ' · ' + x.dispatchConflicts + ' 次协调冲突' : ''}
        </p>
      ))}
    </section>
  )
}
export function Trial({ trial: t, roles, stop }) {
  if (!t) return null
  const name = (id) => roles.find((x) => x.id === id)?.title || '原岗位'
  const expired = t.state === 'testing' && t.used >= t.limit
  const state =
    t.state === 'stopped'
      ? '已停止'
      : !stop
        ? '决议内容'
        : expired
          ? '已达上限，待评估'
          : t.suspended
            ? '已暂停套用'
            : !t.active
              ? '当前配置不适用'
              : t.state === 'adopted'
                ? '已采纳'
                : '试行中'
  return (
    <details className="trial">
      <summary>
        分工试验 · {state} · {name(t.lead)}
        {t.mode === 'topic' ? '试行选题 · ' + t.category : t.mode === 'direct' ? '单实例交付' : '调度'}
        {t.state === 'testing' ? ' · ' + t.used + ' / ' + t.limit : ''}
      </summary>
      <p>{t.hypothesis}</p>
      <small>指导与专业签收会增加只读模型调用，具体用量以任务记录为准。</small>
      {t.guide && <p>只读指导 · {name(t.guide)}</p>}
      {!!t.signers?.length && <p>专业签收 · {t.signers.map(name).join('、')}</p>}
      <p>评价依据 · {t.criteria}</p>
      <p>撤回条件 · {t.rollback}</p>
      {t.reason && <p>{t.reason}</p>}
      {t.adoptionBlock && <p>暂缓采纳 · {t.adoptionBlock}</p>}
      {t.suspended && <p>新任务按常规分工。{t.suspended}</p>}
      {stop && (
        <>
          {t.evaluation?.map((row, i) => (
            <Outcome key={row.sample} row={row} number={i + 1} />
          ))}
          {!!t.excludedBaselines && (
            <small>有 {t.excludedBaselines} 项历史任务未匹配本次试验，未计入对照统计。</small>
          )}
          <Measurements title="原分工" items={t.baselineMetrics} stats={t.comparison?.[0]} />
          <Measurements title="本次分工" items={t.results} stats={t.comparison?.[1]} />
          <small>仅统计已记录的指令、用量和问题反馈。未反馈不代表没有问题。重叠等待不可相加。</small>
          {t.state !== 'stopped' && (
            <>
              <small>停止后，新任务按原有设置分工，已开始的任务继续执行。</small>
              <div>
                <button type="button" className="btn" onClick={() => stop(t.id)}>
                  停止试验
                </button>
              </div>
            </>
          )}
        </>
      )}
    </details>
  )
}

export function CommandChain({ job: j }) {
  const rows = new Map()
  for (const w of [...(j.steps || []), ...(j.live || []), ...(j.instances || [])]) {
    if (
      !w.branch ||
      w.route?.length < 2 ||
      !Array.isArray(w.route) ||
      !['dispatch', 'work', 'waiting', undefined].includes(w.phase)
    )
      continue
    const worker = j.instances?.find((x) => x.id === w.instanceId || x.id === w.id)
    const k = w.branch + '-' + w.actor
    if (!rows.has(k) || worker) rows.set(k, { ...w, number: worker?.number })
  }
  const signers = j.steps?.filter((x) => x.professional) || []
  if (!rows.size && !signers.length && !j.deliveryPlan) return null
  return (
    <details className="trial">
      <summary>
        实际指挥链 · {rows.size} 个分支{j.deliveryTrial ? ' · 分工试验' : ''}
      </summary>
      {j.deliveryPlan && <p>共同决策 · {j.deliveryPlan.decision}</p>}
      {[...rows.values()]
        .sort((a, b) => a.branch.localeCompare(b.branch, undefined, { numeric: true }))
        .map((w) => (
          <p key={w.branch + w.actor}>
            {w.branch}　{w.route.join(' → ')}
            {w.number ? ' #' + String(w.number).padStart(2, '0') : ''}
          </p>
        ))}
      {signers.map((x, i) => (
        <p key={i}>
          专业签收 · {x.role} · {statuses[x.status] || x.status}
        </p>
      ))}
    </details>
  )
}
