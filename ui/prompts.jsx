import { deliveryPairs, outcomes } from '../plugins/codex-council/lib/prompt-outcomes.mjs'
import { dimensions } from '../plugins/codex-council/lib/acceptance.mjs'
import { emptyScope, stages, scopeKey } from '../plugins/codex-council/lib/prompt-scope.mjs'
import { supports, agentName } from '../plugins/codex-council/lib/agents.mjs'
import { AgentPicker } from './agent-picker'
import React, { useState } from 'react'
import { Settings2, RotateCcw, Sparkles } from 'lucide-react'
import { Modal, Face, fmt, level, phases } from './common'
import { Picker, ModelInput } from './picker'
import {
  editorNames,
  editorDuty,
  interval,
  renderSections,
  sections,
} from '../plugins/codex-council/lib/prompt-sections.mjs'

function label(scope, projects, roles) {
  const { project, role, phase } = scope || {}
  return (
    [
      project && (projects.find((t) => t.id === project)?.name || '历史项目'),
      role && (roles.find((t) => t.id === role)?.title || '历史岗位'),
      phases[phase],
    ]
      .filter(Boolean)
      .join(' · ') || '整个组织'
  )
}
function measured(usage) {
  return usage && usage.calls === usage.metered ? usage.tokens.toLocaleString() + ' tokens' : '用量不完整'
}
function Metrics({ record }) {
  const { checks, metrics, tokens, calls, metered } = record
  if (!metrics) return null
  const { delivery } = metrics
  const complete = delivery?.metered === metrics.jobs && (!calls || (calls === metered && tokens > 0))
  return (
    <>
      {calls > 0 && (
        <p>
          {metrics.jobs} 次执行 · 优化调用 {calls} 次 ·{' '}
          {tokens ? tokens.toLocaleString() + ' tokens' + (metered < calls ? '（部分）' : '') : '用量未知'}
        </p>
      )}
      {checks && (
        <p>
          通过 {checks.total - checks.rejected.length}/{checks.total} 项 · 原版通过{' '}
          {checks.total - checks.baseline.length} 项
          {checks.baseUsage && (
            <>
              <br />
              历史回放 {checks.replays} 项 · 回归 {checks.regressions} 项<br />
              原版 {measured(checks.baseUsage)} · 候选 {measured(checks.candidateUsage)}（各{' '}
              {checks.baseUsage.calls} 轮）
            </>
          )}
        </p>
      )}
      {metrics.jobs > 0 && (
        <details>
          <summary>查看 v{metrics.version} 的执行依据</summary>
          <p>
            本组 {metrics.jobs} 次执行。
            {delivery && (
              <>
                完成 {delivery.done} 项，返工 {delivery.reworked} 项。
                {complete && delivery.done
                  ? '计入受阻任务、岗位复盘和本轮优化，平均每项完成用量 ' +
                    Math.round((delivery.tokens + (tokens || 0)) / delivery.done).toLocaleString() +
                    ' tokens。'
                  : '缺少完整计量或已完成的任务，未计算平均用量。'}
              </>
            )}
          </p>
          {metrics.quality && (
            <p>
              可判定 {metrics.quality.assessed} 项，一次委托完成 {metrics.quality.oneShot} 项。
              {metrics.quality.reviewed} 项有复核记录，用户反馈漏检 {metrics.quality.missed} 项、误退{' '}
              {metrics.quality.mistaken} 项。排除送达存疑、环境或依赖受阻 {metrics.quality.excluded} 项。
            </p>
          )}
          {metrics.traces?.map((t, i) => (
            <p key={i}>
              样本 {t.sample} · {phases[t.phase]} · {t.signal}
              {t.gaps?.map((k) => ' · ' + dimensions[k])}
              {t.corrected ? (t.verified ? ' · 修正后通过' : ' · 已返工') : ''}
            </p>
          ))}
          {Object.entries(metrics.phases).map(([key, x]) => (
            <p key={key}>
              {phases[key]} · {x.calls} 次 · 受阻 {x.blocked} 次 · 退回 {x.rework} 次 ·{' '}
              {x.metered
                ? x.tokens.toLocaleString() + ' tokens（' + x.metered + '/' + x.calls + ' 次）'
                : '用量未知'}
            </p>
          ))}
          <p>不同批次的任务难度可能不同。请同时核对验收结果、返工和总用量。</p>
        </details>
      )}
    </>
  )
}

function Editor({ o, p, models, save, busy, cancel }) {
  const who = p.specialist
  const [editor, select] = useState(o.roles.some((r) => r.id === p.editor) ? p.editor : 'specialist')
  const [title, rename] = useState(who?.title || editorNames[o.template])
  const [agent, setAgent] = useState(who?.agent)
  const [model, choose] = useState(who?.model ?? models[0]?.name ?? '')
  const levels = models.find((m) => m.name === model)?.levels || Object.keys(level).filter(Boolean)
  const [effort, setLevel] = useState(who?.effort ?? (levels.includes('medium') ? 'medium' : ''))
  const [auto, toggle] = useState(p.editor ? p.auto : true)
  const [delegable, delegate] = useState(p.delegable ?? true)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save({ type: 'assignEditor', agent, editor, auto, delegable, title, model, effort })
      }}
    >
      <div className="dialog-fields">
        <label>
          授权岗位
          <Picker
            label="授权岗位"
            value={editor}
            onChange={select}
            options={[
              ['specialist', '独立岗位 · ' + (who?.title || editorNames[o.template])],
              ...o.roles.map((r) => [r.id, r.title]),
            ]}
          />
        </label>
        {editor === 'specialist' ? (
          <>
            <label>
              岗位名称
              <input required maxLength={32} value={title} onChange={(e) => rename(e.target.value)} />
            </label>
            <AgentPicker
              agent={agent}
              onChange={(patch) => {
                setAgent(patch.agent)
                choose('')
                setLevel('')
              }}
            />
            {supports({ agent }, 'model') && (
              <div className="twocol">
                <label>
                  模型 ID
                  <ModelInput
                    placeholder={agentName(agent) + ' 默认'}
                    models={models}
                    value={model}
                    onChange={(v) => {
                      choose(v)
                      setLevel('')
                    }}
                  />
                </label>
                <label>
                  推理档位
                  <Picker
                    label="推理档位"
                    value={effort}
                    onChange={setLevel}
                    options={['', ...levels].map((v) => [v, level[v] || v])}
                  />
                </label>
              </div>
            )}
            <p>独立岗位不参与派工、对话和表决。{editorDuty}</p>
          </>
        ) : (
          <p>使用该角色的模型，单独运行优化。原有业务职责和授权保持不变。</p>
        )}
        <label className="check">
          <input type="checkbox" checked={auto} onChange={(e) => toggle(e.target.checked)} />每 {interval}{' '}
          次项目执行后自动检查
        </label>
        {auto && o.roles.some((r) => !r.parent && r.id === editor) && (
          <label className="check">
            <input type="checkbox" checked={delegable} onChange={(e) => delegate(e.target.checked)} />
            允许最高负责人在交付后转交或收回提示词维护权
          </label>
        )}
        <p>
          自动检查使用匿名阶段记录和验收结果，不发送任务原文。发现重复问题、漏检或大量重复目标时才调用模型。每轮最多
          8 次，含分开计量的对照评测。通过后用于新任务，可回滚。
        </p>
      </div>
      <div className="actions">
        <button className="btn" type="button" onClick={cancel}>
          取消
        </button>
        <button className="btn primary" disabled={busy}>
          {!who && editor === 'specialist' ? '添加并授权' : '保存授权'}
        </button>
      </div>
    </form>
  )
}
function Versions({ p, save, busy, describe }) {
  const [id, select] = useState(p.active || p.versions.at(-1)?.id || 0)
  const versions = [{ id: 0, editor: '内置版本' }, ...p.versions]
  const version = (i) => versions.find((v) => v.id === i)
  const v = version(id)
  const from = id === p.active ? (v.from ?? 0) : p.active
  const before = renderSections(version(from).plan),
    after = renderSections(v.plan)
  return (
    <div className="prompt-history">
      <h3>提示词版本</h3>
      <Picker
        label="提示词版本"
        value={String(id)}
        onChange={(x) => select(Number(x))}
        options={[...versions]
          .reverse()
          .map((v) => [
            v.id,
            'v' +
              v.id +
              ' · ' +
              v.editor +
              (v.at ? ' · ' + fmt(v.at) : '') +
              (v.id === p.active ? ' · 当前使用' : ''),
          ])}
      />
      {v.scope && <strong>{describe(v.scope)}</strong>}
      {v.reason && <p>{v.reason}</p>}
      {[
        ...new Map(
          [...(version(from).guides || []), ...(v.guides || [])].map((g) => [scopeKey(g), g]),
        ).values(),
      ].map((g) => {
        const prev = version(from).guides?.find((x) => scopeKey(g) === scopeKey(x))
        const next = v.guides?.find((x) => scopeKey(g) === scopeKey(x))
        return (
          <details
            key={scopeKey(g)}
            open={prev?.instruction !== next?.instruction || prev?.strategy !== next?.strategy}
          >
            <summary>{describe(g)} · 方法与优化策略</summary>
            {prev && (
              <p className="original">
                v{from}　{prev.instruction || '沿用默认方法'}
                <br />
                优化策略 · {prev.strategy || '内置'}
              </p>
            )}
            <p>
              v{id}　{next?.instruction || '沿用默认方法'}
              <br />
              优化策略 · {next?.strategy || '内置'}
            </p>
          </details>
        )
      })}
      {v.at && <Metrics record={v} />}
      {Object.entries(sections).map(([key, { name }]) => (
        <details key={key} open={before[key] !== after[key]}>
          <summary>
            {name} · {after[key].length} 字
            {before[key] !== after[key] ? '（v' + from + ' 为 ' + before[key].length + ' 字）' : ''}
          </summary>
          {before[key] !== after[key] && (
            <p className="original">
              v{from}　{before[key]}
            </p>
          )}
          <p>
            v{id}　{after[key]}
          </p>
        </details>
      ))}
      {id !== p.active && (
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => save({ type: 'rollbackPrompts', version: id })}
        >
          <RotateCcw />
          恢复到 v{id}
        </button>
      )}
    </div>
  )
}
function FieldEvidence({ field }) {
  if (!field?.pairs) return null
  const labels = {
    pending: '还需更多完整记录',
    regression: '发现漏检或重复退回，请复核原因',
    better: '质量未下降，平均用量减少且耗时未增加',
    tradeoff: '速度、成本或质量各有变化',
    noGain: '尚未看到收益',
  }
  const compare = (key, scale = 1) =>
    [field.before, field.after]
      .map((s) => (s[key] == null ? '未知' : Math.round(s[key] / scale).toLocaleString()))
      .join(' → ')
  return (
    <small>
      最近 {field.pairs} 对同类任务 · {labels[field.verdict]}
      <br />
      每件合格交付的平均耗时（秒） {compare('elapsed', 1000)} · 含关联复盘及试验的 Token{' '}
      {compare('fullUnit')}
    </small>
  )
}
function Outcome({ p, jobs }) {
  const version = p.versions.find((v) => v.id === p.active)
  const pairs = React.useMemo(() => deliveryPairs(jobs, version), [jobs, version])
  const sides = [0, 1].map((i) => outcomes(pairs.map((x) => x[i])))
  const confirmed = p.last?.at === version?.at && !!version
  const enough = pairs.length > 0 && sides.every((s) => s.unit && s.assessed)
  return (
    <section className="outcome">
      <strong>
        {p.run ? '正在等待优化结果' : p.last?.failed ? '候选未生效' : confirmed ? '候选已生效' : '当前使用'}{' '}
        · v{p.active}
        {!enough ? ' · 实际收益待验证' : ' · ' + pairs.length + ' 对同类任务'}
      </strong>
      <p>{confirmed ? version.reason || p.last.message : p.last?.message || '尚无候选评测记录。'}</p>
      <FieldEvidence field={version?.field} />
      {p.last?.checks && (
        <small>
          离线评测 · 基线通过 {p.last.checks.total - p.last.checks.baseline.length}/{p.last.checks.total}{' '}
          项，候选通过 {p.last.checks.total - p.last.checks.rejected.length}/{p.last.checks.total} 项
        </small>
      )}
      <details>
        <summary>实际交付对照 · {pairs.length} 对</summary>
        {!pairs.length ? (
          <p>尚无同项目、同配置且目标相近的新旧版本任务可配对。</p>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>指标</th>
                  <th>基线 v{version.from}</th>
                  <th>当前 v{p.active}</th>
                </tr>
              </thead>
              <tbody>
                {[
                  [
                    '首次合格率',
                    (s) =>
                      s.assessed
                        ? Math.round((s.first / s.assessed) * 100) +
                          '%（' +
                          s.first +
                          '/' +
                          s.assessed +
                          '）'
                        : '待核实',
                  ],
                  ['用户反馈漏检', (s) => s.misses + ' 项'],
                  ['发生返工', (s) => s.reworked + ' 项'],
                  ['合格交付', (s) => s.qualified + ' 项'],
                  ['每件合格交付总 token', (s) => s.unit?.toLocaleString() || '无法计算'],
                ].map(([k, f]) => (
                  <tr key={k}>
                    <th>{k}</th>
                    {sides.map((s, i) => (
                      <td key={i}>{f(s)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <small>
              首次合格率按可判定任务计算。每件成本用整组任务各阶段用量（含受阻、返工和复盘）除以复核或用户确认合格的件数。记录不全或无合格交付时不估算。优化调用单列。漏检仅统计已反馈的问题。
            </small>
            {pairs.map(([a, b]) => (
              <p key={b.id}>
                {b.projectName} · {a.goal.slice(0, 56)} → {b.goal.slice(0, 56)}
              </p>
            ))}
          </>
        )}
      </details>
    </section>
  )
}
export function Prompts({ o, projects, models, act, close, jobs = [] }) {
  const [scope, setScope] = useState(emptyScope)
  const [tune, setTune] = useState(false)
  const [excerpts, setExcerpts] = useState(false)
  const describe = (s) => label(s, projects, o.roles)
  const p = o.promptOffice || { active: 0, versions: [], generation: 0 }
  const who =
    p.specialist && p.editor === p.specialist.id ? p.specialist : o.roles.find((r) => r.id === p.editor)
  const [edit, configure] = useState(!o.promptOffice)
  const [busy, wait] = useState(false)
  async function save(action) {
    if (busy) return
    wait(true)
    if (
      await act(
        { ...action, generation: p.generation },
        action.type === 'rollbackPrompts' ? '已恢复，下一次任务生效。' : undefined,
      )
    )
      configure(false)
    wait(false)
  }
  return (
    <Modal name="系统提示词" close={close}>
      <div className="prompt-office">
        {edit ? (
          <Editor
            {...{ o, p, models, save, busy }}
            cancel={() => (o.promptOffice ? configure(false) : close())}
          />
        ) : (
          <>
            <Outcome p={p} jobs={jobs} />
            <div className="between">
              <div className="group">
                {who && <Face r={who} size={38} />}
                <div>
                  <h3>{who?.title || '未授权维护人'}</h3>
                  <p>
                    {who
                      ? p.auto
                        ? '下次检查还需 ' + Math.max(0, interval - o.count + p.lastCount) + ' 次执行'
                        : '仅手动优化'
                      : '自动优化已关闭'}{' '}
                    · 当前 v{p.active}
                  </p>
                </div>
              </div>
              <button className="btn" onClick={() => configure(true)}>
                <Settings2 />
                {who ? '管理权限' : '授权'}
              </button>
            </div>
            <p>
              {p.delegable &&
                (p.delegation
                  ? '最高负责人已委派维护人。' + p.delegation.reason + ' '
                  : '最高负责人可在交付后委派维护人。')}
              根据返工、复核与交付记录生成方法建议。原版和候选分别评测，通过后用于新任务。权限、工具和必验项保持不变。
            </p>
            {who && (
              <details className="prompt-scope">
                <summary>本次优化范围 · {describe(scope)}</summary>
                {[
                  ['project', '项目', '全部项目', projects.map((x) => [x.id, x.name])],
                  ['role', '岗位', '全部岗位', o.roles.map((x) => [x.id, x.title])],
                  ['phase', '阶段', '全部阶段', stages.map((k) => [k, phases[k]])],
                ].map(([key, name, all, options]) => (
                  <label key={key}>
                    {name}
                    <Picker
                      label={'优化' + name}
                      value={scope[key]}
                      options={[['', all], ...options]}
                      onChange={(v) => {
                        setScope({ ...scope, [key]: v })
                        if (key === 'project') setExcerpts(false)
                      }}
                    />
                  </label>
                ))}
                <label className="check">
                  <input type="checkbox" checked={tune} onChange={(e) => setTune(e.target.checked)} />
                  同时评测优化策略（Meta-Prompt）
                </label>
                {scope.project && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={excerpts}
                      onChange={(e) => setExcerpts(e.target.checked)}
                    />
                    本次允许评测模型读取该项目的需求与交付片段
                  </label>
                )}
                <p>
                  默认只回放匿名核验记录。
                  {excerpts ? '本次另含最多六份经脱敏的需求、执行摘要与验证片段。' : ''}普通优化最多 5
                  次调用，比较优化策略最多 8 次。证据不足时保留原版。
                </p>
              </details>
            )}
            {who && (
              <div className="between">
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => save({ type: 'assignEditor', editor: '' })}
                >
                  撤销授权
                </button>
                <button
                  className="btn primary"
                  disabled={busy || !!p.run}
                  onClick={() => {
                    save({ type: 'optimizePrompts', scope, tune, excerpts })
                    setExcerpts(false)
                  }}
                >
                  <Sparkles />
                  {p.run ? (p.run.state === 'queued' ? '等待空闲' : '优化中…') : '立即优化'}
                </button>
              </div>
            )}
            {p.run && (
              <p role="status">
                {describe(p.run.scope)} · {p.run.state === 'queued' ? '等待空闲' : '正在优化'}
              </p>
            )}
            {p.last && (
              <div className="prompt-receipt" role="status">
                <strong>
                  {fmt(p.last.at)} · {p.last.message}
                </strong>

                {!p.versions.some((v) => v.at === p.last.at) && (
                  <>
                    <p>{p.last.reason}</p>
                    <Metrics record={p.last} />
                  </>
                )}
              </div>
            )}
            {p.spent?.calls > 0 && (
              <p>
                优化累计调用 {p.spent.calls} 次，已记录 {p.spent.tokens.toLocaleString()}{' '}
                Token（含未采用的方案）
                {p.spent.unknown > 0 && '，另有 ' + p.spent.unknown + ' 次用量未知'}。
              </p>
            )}
            {!!p.trials?.length && (
              <details>
                <summary>候选评测记录 · 最近 {p.trials.length} 次</summary>
                <p>
                  同分时，需两轮均减少至少 5% 评测用量，或仅合并重复目标。评测用量与完整任务用量分开统计。
                </p>
                {p.trials.toReversed().map((t, i) => (
                  <p key={i}>
                    {describe(t.scope)} · {t.at && fmt(t.at) + ' · '}
                    {agentName(t.agent)}
                    {t.model && ' · ' + t.model} · {t.accepted ? '已采用' : '未采用'}
                    <br />
                    基线 v{t.from} 通过 {t.baseline}/{t.total} 项，候选通过 {t.score}/{t.total} 项
                    {t.misses.length
                      ? '，未通过' + t.misses.join('、')
                      : !t.accepted
                        ? t.replayRequired
                          ? '，缺少历史依据'
                          : '，保留原版'
                        : ''}
                    。
                    {t.attribution && (
                      <>
                        <br />
                        {{ general: '通用方法', project: '局部方法', combined: '组合方法' }[t.variant] ||
                          '候选方案'}
                        {' · 修复 '}
                        {t.attribution.fixed} 项，新增失败 {t.attribution.lost} 项
                        {t.attribution.isolated ? '' : '，无法单独归因'}
                        {t.field?.pairs > 0 && (
                          <>
                            <br />
                            <FieldEvidence field={t.field} />
                          </>
                        )}
                      </>
                    )}
                    {t.instruction && (
                      <>
                        <br />
                        方法 · {t.instruction}
                      </>
                    )}
                    {t.strategy && (
                      <>
                        <br />
                        优化策略 · {t.strategy}
                      </>
                    )}
                    {t.baseUsage && (
                      <>
                        <br />
                        原版 {measured(t.baseUsage)} · 候选 {measured(t.candidateUsage)}
                      </>
                    )}
                  </p>
                ))}
              </details>
            )}
            <Versions key={p.active} {...{ p, save, busy, describe }} />
          </>
        )}
      </div>
    </Modal>
  )
}
