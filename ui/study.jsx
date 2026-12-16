import { Picker } from './picker'
import React, { useEffect, useState } from 'react'
import { Search, MessageSquareText, History } from 'lucide-react'
import { Modal, fmt } from './common'
import { request, headers } from './request'

export function Study({ projects, act, close, navigate, o, initial }) {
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
  function toggle(t) {
    select(picked.has(t.id) ? chosen.filter((x) => x.id !== t.id) : [...chosen, t])
  }
  const [project, scope] = useState(projects.find((p) => p.id === initial?.study.project)?.id || ''),
    [goal, describe] = useState(initial?.study.structure !== undefined ? initial.goal : '')
  async function list(next) {
    load(true)
    warn('')
    try {
      const res = await request('/api/threads', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ search, ...(next ? { cursor: next } : {}) }),
      })
      const data = await res.json()
      if (!res.ok) throw Error(data.error)
      set((before) => [
        ...new Map([...(next ? before : []), ...data.threads].map((x) => [x.id, x])).values(),
      ])
      page(data.nextCursor)
    } catch (e) {
      warn(e.message)
    } finally {
      load(false)
    }
  }
  useEffect(() => {
    list()
  }, [])
  async function submit(only = false) {
    load(true)
    const result = await act(
      {
        type: only ? 'shareHistory' : 'study',
        share,
        structure,
        goal: goal.trim(),
        project,
        threads: chosen.map(({ id, title }) => ({ id, title })),
      },
      only ? '已加入本组织的会话检索范围。' : '已安排全员学习。',
    )
    if (result) {
      close()
      if (!only) navigate('office')
    } else load(false)
  }
  const enough = o.roles.filter((r) => r.voter && r.parent).length >= 2
  return (
    <Modal name="从对话复盘" close={close}>
      <div className="study">
        <p>
          全员学习 · {o.roles.length}{' '}
          个岗位各自调用模型，依据所选会话改进本人方法。新方法直接试用，验证通过前保留旧版。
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
                            <small>{t.id.slice(-8)}</small>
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
            <div className="group">
              <input
                placeholder="搜索 Codex 对话"
                aria-label="搜索 Codex 对话"
                value={search}
                onChange={(e) => filter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && !busy) list()
                }}
              />
              <button type="button" className="btn" disabled={busy} onClick={() => list()}>
                <Search />
                搜索
              </button>
            </div>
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
                    <input type="checkbox" checked={on} onChange={() => toggle(t)} />
                    <span>
                      {t.title}
                      <small>
                        {fmt(t.updated)} · {t.id.slice(-8)}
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
        <div className="between">
          <small role="status">已选 {chosen.length} 条</small>
          <button
            className="textlink"
            disabled={busy || !visible.length}
            onClick={() => select([...new Map([...chosen, ...visible].map((t) => [t.id, t])).values()])}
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
              {c.title.slice(0, 25)} ×
            </button>
          ))}
        <label>
          候选方法优先在哪个项目试用（可选）
          <Picker
            label="候选方法优先在哪个项目试用（可选）"
            value={project}
            onChange={scope}
            options={[['', '暂不绑定，首次试用时确定项目'], ...projects.map((p) => [p.id, p.name])]}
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
        <small>
          分页检索已完成的用户消息和最终答复，节选相关内容供复盘。跳过工具输出和附件。可在司南设置中移除授权。
        </small>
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
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            取消
          </button>
          <button
            className="btn"
            type="button"
            disabled={!share || busy || !chosen.length}
            onClick={() => submit(true)}
          >
            仅授权检索
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || !chosen.length || (structure && !enough)}
            onClick={() => submit()}
          >
            <History />
            开始复盘
          </button>
        </div>
      </div>
    </Modal>
  )
}
