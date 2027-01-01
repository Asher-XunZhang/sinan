import { DirectoryPicker } from './directory'
import { SourcePicker, sourceLabel, useSources } from './agent-picker'
import { sourceAgent } from '../plugins/codex-council/lib/agents.mjs'
import { Picker } from './picker'
import React, { useEffect, useState } from 'react'
import { Search, MessageSquareText, History } from 'lucide-react'
import { Modal, fmt } from './common'
import { request, headers } from './request'

const extras = { images: '内嵌图片', attachments: '附件正文', tools: '脱敏工具结果' }

export function Study({
  projects,
  act,
  close,
  navigate,
  o,
  initial,
  authorize,
  source,
  takingOver = false,
}) {
  const [materials, chooseMaterials] = useState({})
  const included = Object.keys(extras).filter((key) => materials[key])
  const [takeover, setTakeover] = useState(takingOver)
  const [directory, setDirectory] = useState('')
  const [browsing, browse] = useState(false)
  const [write, allow] = useState(false)
  const existing = projects.find((p) => p.directory === directory)
  const sources = useSources()
  const first = source || (initial?.study.threads[0] && sourceAgent(initial.study.threads[0].id))
  const [agent, choose] = useState(
    () => sources.find((s) => s.id === first)?.id || sources.find((s) => s.installed)?.id || sources[0].id,
  )
  const current = sources.find((s) => s.id === agent) || sources[0]
  const revision = React.useRef(0)
  const [skipped, skip] = useState(0)
  const [submitting, submitBusy] = useState(false)
  useEffect(() => {
    if (current.id !== agent) choose(current.id)
  }, [current.id, agent])
  const [threads, set] = useState([]),
    [chosen, select] = useState(initial?.study.threads || []),
    [cursor, page] = useState(null)
  const [search, filter] = useState(''),
    [error, warn] = useState(''),
    [busy, load] = useState(false)
  const [share, setShare] = useState(!initial)
  const [reviewed, showReviewed] = useState(false)
  const [structure, setStructure] = useState(false)
  const [query, find] = useState('')
  const history = o.studyHistory || []
  const matches = history.filter((t) =>
    (t.title + ' ' + t.id).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const visible = reviewed ? matches : threads
  const visibleIds = new Set(visible.map((t) => t.id))
  const picked = new Set(chosen.map((t) => t.id))
  function chooseSource(t) {
    select([t])
    setDirectory(t.cwd || '')
    allow(false)
    setTakeover(true)
    showReviewed(false)
  }
  function toggle(t) {
    if (takeover) return chooseSource(t)
    select(picked.has(t.id) ? chosen.filter((x) => x.id !== t.id) : [...chosen, t])
  }
  const [project, scope] = useState(projects.find((p) => p.id === initial?.study.project)?.id || ''),
    [goal, describe] = useState(initial?.study.structure !== undefined ? initial.goal : '')
  async function list(next) {
    const rev = ++revision.current
    if (!next) {
      set([])
      page(null)
      skip(0)
    }
    load(true)
    warn('')
    try {
      const res = await request('/api/threads', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent, search, ...(next ? { cursor: next } : {}) }),
      })
      const data = await res.json()
      if (rev !== revision.current) return
      if (!res.ok) throw Error(data.error)
      skip(data.skipped || 0)
      set((before) => [
        ...new Map([...(next ? before : []), ...data.threads].map((x) => [x.id, x])).values(),
      ])
      page(data.nextCursor)
    } catch (e) {
      if (rev === revision.current) warn(e.message)
    } finally {
      if (rev === revision.current) load(false)
    }
  }
  useEffect(() => {
    list()
    return () => {
      revision.current++
    }
  }, [agent])
  async function submit(only = false) {
    submitBusy(true)
    const result = await act(
      {
        type: only ? 'shareHistory' : 'study',
        share,
        ...(!only && { materials }),
        structure,
        goal: goal.trim(),
        project,
        threads: chosen.map(({ id, title }) => ({ id, title })),
      },
      only ? '已加入本组织的会话检索范围。' : '已安排全员学习。',
    )
    if (result) {
      close()
      if (!only) navigate('office', result)
    } else submitBusy(false)
  }
  async function handover() {
    if (!chosen[0] || submitting || !directory) return
    submitBusy(true)
    const { id, title } = chosen[0]
    const result = await act(
      {
        type: 'takeover',
        materials,
        thread: { id, title },
        directory,
        project: existing?.id,
        write: existing ? existing.write : write,
      },
      '已安排读取会话并整理交接记录。',
    )
    if (result) {
      close()
      navigate('office', result)
    } else submitBusy(false)
  }
  if (browsing)
    return (
      <DirectoryPicker
        initial={directory}
        close={() => browse(false)}
        select={({ path }) => {
          setDirectory(path)
          allow(false)
          browse(false)
        }}
      />
    )
  const enough = o.roles.filter((r) => r.voter && r.parent).length >= 2
  return (
    <Modal name={takeover ? '从会话接手' : authorize ? '添加会话' : '从对话复盘'} close={close}>
      <div className="study">
        <div className="dialog-fields">
          {takeover ? (
            <p>
              选择一条会话。负责人将分段读取已结束的对话文字，整理进度、待办、偏好和约束，再按项目权限继续开发。不会往原会话写入内容。长会话可能多次调用模型。
            </p>
          ) : authorize ? (
            <p>
              选中的会话将供「{o.name}
              」各岗位检索。只读取已完成的问答，跳过附件和工具输出。本次不会调用模型。
            </p>
          ) : (
            <>
              <p>
                全员学习 · {o.roles.length}{' '}
                个岗位各自调用模型，依据所选会话改进本人方法。有试用项目时才试用新方法，验证通过前保留旧版。每个岗位按顺序分段阅读所选会话的全部可见文字，包括轮中补充、进度、答复和中断记录。长对话会多次调用模型。
              </p>
              <div className="study-tabs">
                <button aria-pressed={!reviewed} onClick={() => showReviewed(false)}>
                  选择会话
                </button>
                <button
                  aria-pressed={reviewed}
                  onClick={() => {
                    showReviewed(true)
                    setShare(false)
                  }}
                >
                  已复盘会话（{history.length}）
                </button>
              </div>
            </>
          )}
          {!authorize && (
            <details className="history-materials">
              <summary>
                本次读取 · {included.length ? '文字、' + included.map((k) => extras[k]).join('、') : '仅对话文字'}
              </summary>
              <div>
                {Object.entries(extras).map(([key, label]) => (
                  <label key={key} className="check">
                    <input type="checkbox" checked={!!materials[key]}
                      onChange={(e) => chooseMaterials({ ...materials, [key]: e.target.checked })} />
                    {label}
                  </label>
                ))}
              </div>
              <small>
                仅将会话中保存的材料交给{takeover ? '负责人' : '参与学习的岗位'}，可能增加用量。不会打开外部链接或本地路径。
                附件只读文本，工具结果过滤常见凭据。图片原样发送给支持图片的岗位，请留意图中隐私。
              </small>
            </details>
          )}
          {reviewed ? (
            <>
              <input
                placeholder="搜索已复盘会话"
                aria-label="搜索已复盘会话"
                value={query}
                onChange={(e) => find(e.target.value)}
              />
              <div className="thread-list">
                <table className="study-history" aria-label="已复盘会话">
                  <thead>
                    <tr>
                      <th>会话</th>
                      <th>最近复盘</th>
                      <th>次数</th>
                      <th>结果</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matches.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <label className="check">
                            <input type="checkbox" checked={picked.has(t.id)} onChange={() => toggle(t)} />
                            <span>
                              {t.title}
                              <small>
                                {sourceLabel(t.id)} · {t.id.slice(-8)}
                              </small>
                            </span>
                          </label>
                        </td>
                        <td>{fmt(t.at)}</td>
                        <td>{t.count}</td>
                        <td>{t.result}</td>
                        <td>
                          <button
                            className="textlink"
                            aria-describedby="replay-instructions"
                            title="仅选择这条会话，核对后点开始复盘"
                            onClick={() => {
                              select([t])
                              setShare(false)
                            }}
                          >
                            重新复盘
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!matches.length && <p>{history.length ? '没有匹配的会话' : '还没有复盘记录'}</p>}
              </div>
              <small id="replay-instructions">
                可勾选多条，也可点「重新复盘」只选该行。点「开始复盘」后再调用模型。已有记录保留，相同方法只收录一次。
              </small>
            </>
          ) : (
            <>
              <SourcePicker
                value={agent}
                disabled={submitting}
                change={(id) => {
                  if (id !== agent) {
                    revision.current++
                    choose(id)
                    filter('')
                    set([])
                    warn('')
                    page(null)
                    skip(0)
                  }
                }}
              />
              <div className="group">
                <input
                  placeholder={'搜索 ' + current.title + ' 对话'}
                  aria-label={'搜索 ' + current.title + ' 对话'}
                  value={search}
                  onChange={(e) => {
                    filter(e.target.value)
                    page(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && !busy) list()
                  }}
                />
                <button type="button" className="btn" disabled={busy} onClick={() => list()}>
                  <Search />
                  搜索
                </button>
              </div>
              {skipped > 0 && <small role="status">跳过 {skipped} 条无法读取的本地会话。</small>}
              {error && (
                <p role="alert" className="issue">
                  {error}
                </p>
              )}
              <div className="thread-list">
                {!threads.length && !error && <p>{busy ? '正在读取对话列表…' : '没有匹配的对话'}</p>}
                {threads.map((t) => {
                  const on = picked.has(t.id)
                  return (
                    <label key={t.id} className={'check ' + (on ? 'picked' : '')}>
                      <input
                        type={takeover ? 'radio' : 'checkbox'}
                        checked={on}
                        disabled={takeover && t.active}
                        onChange={() => toggle(t)}
                      />
                      <span>
                        {t.title}
                        <small>
                          {sourceLabel(t.id)} · {fmt(t.updated)} · {t.id.slice(-8)}
                          {takeover && t.active ? ' · 请等待本轮结束' : ''}
                        </small>
                      </span>
                    </label>
                  )
                })}
                {cursor && (
                  <button type="button" className="textlink" disabled={busy} onClick={() => list(cursor)}>
                    载入更多
                  </button>
                )}
              </div>
            </>
          )}
          {takeover ? (
            chosen[0] && (
              <>
                <b>接手「{chosen[0].title}」</b>
                <label>
                  目标项目
                  <Picker
                    label="目标项目"
                    options={[['', '接入新目录'], ...projects.map((p) => [p.id, p.name])]}
                    value={existing?.id || ''}
                    onChange={(id) => {
                      setDirectory(projects.find((p) => p.id === id)?.directory || '')
                      allow(false)
                    }}
                  />
                </label>
                <div className="group">
                  <input
                    aria-label="接手目录"
                    title={directory}
                    value={directory}
                    placeholder="选择或输入项目目录"
                    onChange={(e) => {
                      setDirectory(e.target.value)
                      allow(false)
                    }}
                  />
                  <button className="btn" onClick={() => browse(true)}>
                    选择目录
                  </button>
                </div>
                {existing ? (
                  <small>
                    沿用项目的{existing.write ? '文件写入' : '只读'}权限。
                    {existing.handover && '成功整理后会替换现有交接记录。'}
                  </small>
                ) : (
                  <label className="check">
                    <input type="checkbox" checked={write} onChange={(e) => allow(e.target.checked)} />
                    允许新项目的执行角色修改文件
                  </label>
                )}
                <small>
                  交接记录供本项目后续任务参考。原会话的授权不会继承。请确保原会话已停止修改本目录。
                </small>
              </>
            )
          ) : (
            <>
              <div className="between">
                <small role="status">已选 {chosen.length} 条</small>
                <button
                  className="textlink"
                  disabled={busy || !visible.length}
                  onClick={() =>
                    select([...new Map([...chosen, ...visible].map((t) => [t.id, t])).values()])
                  }
                >
                  全选已加载
                </button>
                {!!chosen.length && (
                  <button type="button" className="textlink" onClick={() => select([])}>
                    清空所选
                  </button>
                )}
              </div>
              {chosen
                .filter((c) => !visibleIds.has(c.id))
                .map((c) => (
                  <button
                    key={c.id}
                    className="picked-other"
                    type="button"
                    onClick={() => select(chosen.filter((x) => x.id !== c.id))}
                  >
                    <MessageSquareText />
                    {sourceLabel(c.id)} · {c.title.slice(0, 25)} ×
                  </button>
                ))}
              {!authorize && (
                <>
                  {chosen.length === 1 && (
                    <button className="textlink" type="button" onClick={() => chooseSource(chosen[0])}>
                      改为接手开发
                    </button>
                  )}
                  <label>
                    候选方法在哪个项目试用（可选）
                    <Picker
                      label="候选方法优先在哪个项目试用（可选）"
                      value={project}
                      onChange={scope}
                      options={[['', '暂不绑定，仅保存候选'], ...projects.map((p) => [p.id, p.name])]}
                    />
                  </label>
                  <label>
                    重点关注（可选）
                    <textarea
                      maxLength={4000}
                      rows={2}
                      value={goal}
                      onChange={(e) => describe(e.target.value)}
                      placeholder="例如，哪些返工可以通过调整分工或复核步骤避免？"
                    />
                  </label>
                  <small>下方授权仅影响以后的检索，可在司南设置中移除。取消授权不影响本次复盘。</small>
                  <label className="check">
                    <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
                    允许本组织所有角色日后检索所选会话
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={structure}
                      disabled={!enough}
                      onChange={(e) => setStructure(e.target.checked)}
                    />
                    同时审议组织调整（
                    {!enough
                      ? '需要两位决策者'
                      : o.autoStructure !== false && o.policy.mode === 'auto'
                        ? '表决通过后自动执行'
                        : '通过后由你确认'}
                    ）
                  </label>
                </>
              )}
            </>
          )}
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            取消
          </button>
          {takeover ? (
            <button
              className="btn primary"
              disabled={!chosen.length || chosen[0]?.active || !directory.trim() || submitting}
              onClick={handover}
            >
              {submitting ? '正在提交…' : '接手并继续'}
            </button>
          ) : (
            <>
              <button
                className={authorize ? 'btn primary' : 'btn'}
                type="button"
                disabled={submitting || !share || busy || !chosen.length}
                onClick={() => submit(true)}
              >
                {submitting ? '正在提交…' : '仅授权检索'}
              </button>
              {!authorize && (
                <button
                  type="button"
                  className="btn primary"
                  disabled={submitting || busy || !chosen.length || (structure && !enough)}
                  onClick={() => submit()}
                >
                  <History />
                  开始复盘
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
