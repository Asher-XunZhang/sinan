import React, { useEffect, useState } from 'react'
import { Search, MessageSquareText, History } from 'lucide-react'
import { Modal, fmt } from './common'
import { request, headers } from './request'

export function Study({ projects, act, close, navigate, o }) {
  const [threads, set] = useState([]),
    [chosen, select] = useState([]),
    [cursor, page] = useState(null)
  const [search, filter] = useState(''),
    [error, warn] = useState(''),
    [busy, load] = useState(false)
  const [share, setShare] = useState(true)
  const [project, scope] = useState(''),
    [goal, describe] = useState('')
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
        goal: goal.trim(),
        project,
        threads: chosen.map(({ id, title }) => ({ id, title })),
      },
      only ? '已加入本组织的会话检索范围。' : '已交给决策成员独立审议',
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
          不用接入项目也能复盘。决策成员会查看所选对话，提出改进建议，由 CEO
          汇报。只有你采纳后，组织或岗位手册才会更新。
        </p>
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
            const on = chosen.some((x) => x.id === t.id)
            return (
              <label key={t.id} className={'check ' + (on ? 'picked' : '')}>
                <input
                  type="checkbox"
                  checked={on}

                  onChange={() => select(on ? chosen.filter((x) => x.id !== t.id) : [...chosen, t])}
                />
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
        <div className="between">
          <small>已选 {chosen.length} 条</small>
          <button
            className="textlink"
            disabled={busy || !threads.length}
            onClick={() => select([...new Map([...chosen, ...threads].map((t) => [t.id, t])).values()])}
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
          .filter((c) => !threads.some((t) => t.id === c.id))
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
          <select value={project} onChange={(e) => scope(e.target.value)}>
            <option value="">暂不绑定，首次试用时确定项目</option>
            {projects.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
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
        {!enough && <p className="issue">请先设置至少两位决策成员。</p>}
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
            disabled={busy || !chosen.length || !enough}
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
