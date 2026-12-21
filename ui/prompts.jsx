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

function Metrics({ record }) {
  const { checks, metrics, tokens, calls, metered } = record
  if (!metrics) return null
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
          模拟测试共 {checks.total} 项，原版通过 {checks.total - checks.baseline.length} 项，候选通过{' '}
          {checks.total - checks.rejected.length} 项。
        </p>
      )}
      {metrics.jobs > 0 && (
        <details>
          <summary>查看 v{metrics.version} 的执行依据</summary>
          <p>
            本组 {metrics.jobs} 次执行，可能重复的目标共 {metrics.duplicateChars} 字。
          </p>
          {Object.entries(metrics.phases).map(([key, x]) => (
            <p key={key}>
              {phases[key]} · {x.calls} 次 · 受阻 {x.blocked} 次 · 退回 {x.rework} 次 ·{' '}
              {x.metered
                ? x.tokens.toLocaleString() + ' tokens（' + x.metered + '/' + x.calls + ' 次）'
                : '用量未知'}
            </p>
          ))}
          <p>阶段用量含实际工作，不能据此单独判断提示词节省了多少 token。</p>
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
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save({ type: 'assignEditor', agent, editor, auto, title, model, effort })
      }}
    >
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
      <p>
        读取匿名交接统计、受控短语和历史评测，不读取任务正文。本地筛查不调用模型，手动优化、反复受阻、同组反复退回或目标大量重复时调用模型
        1 至 2 次。通过后用于新任务，可回滚。
      </p>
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
function Versions({ p, save, busy }) {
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
      {v.reason && <p>{v.reason}</p>}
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
export function Prompts({ o, models, act, close }) {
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
              可合并同一轮的重复目标，精简或重排分工、摘要、技术复核和汇报的用语。权限、工具与验收要求固定。按需调用模型
              1 至 2 次，通过后自动用于新任务。
            </p>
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
                  onClick={() => save({ type: 'optimizePrompts' })}
                >
                  <Sparkles />
                  {p.run ? (p.run.state === 'queued' ? '等待空闲' : '优化中…') : '立即优化'}
                </button>
              </div>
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
            {!!p.trials?.length && (
              <details>
                <summary>候选评测记录 · 最近 {p.trials.length} 次</summary>
                <p>每条记录比较同一组模拟题。通过模拟题不代表实际交付已改善。</p>
                {p.trials.toReversed().map((t, i) => (
                  <p key={i}>
                    {t.at && fmt(t.at) + ' · '}
                    {agentName(t.agent)}
                    {t.model && ' · ' + t.model} · {t.accepted ? '已采用' : '未采用'}
                    <br />
                    基线 v{t.from} 通过 {t.baseline}/{t.total} 项，候选通过 {t.score}/{t.total} 项
                    {t.misses.length
                      ? '，未通过' + t.misses.join('、')
                      : !t.accepted
                        ? '，同分且未缩短'
                        : ''}
                    。
                  </p>
                ))}
              </details>
            )}
            <Versions key={p.active} {...{ p, save, busy }} />
          </>
        )}
      </div>
    </Modal>
  )
}
