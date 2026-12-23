import { request, headers } from './request'
import React, { createContext, useContext, useState } from 'react'
import { ChevronLeft, ChevronRight, Search, X, KeyRound } from 'lucide-react'
import { ConfirmButton } from './common'
import { Picker } from './picker'
import { agentName, sourceAgent } from '../plugins/codex-council/lib/agents.mjs'
export const AgentCatalog = createContext(null)
const legacy = [{ id: 'codex', title: 'Codex', installed: true, protocol: 'app-server' }]
export function useSources() {
  const catalog = useContext(AgentCatalog)
  return catalog?.filter((a) => a.sessions || a.id === 'codex') || legacy
}
export function sourceLabel(id) {
  return agentName(sourceAgent(id))
}
export function SourcePicker({ value, change, all = false, disabled = false }) {
  const sources = useSources()
  return (
    <Picker
      label="会话来源"
      disabled={disabled}
      value={value}
      options={[...(all ? [['', '全部来源']] : []), ...sources.map((x) => [x.id, x.title])]}
      onChange={change}
    />
  )
}
function KeyAccount({ act, agent }) {
  const [state, set] = useState(null)
  const [busy, wait] = useState(false)
  const [draft, edit] = useState(null)
  async function update(op) {
    wait(true)
    const result = await act({
      type: 'agentAccount',
      agent: agent.id,
      op,
      ...(op === 'login' ? { key: draft.trim() } : {}),
    })
    if (result) {
      set(result)
      edit(null)
    } else if (op === 'read') set(false)
    wait(false)
  }
  React.useEffect(() => {
    update('read')
  }, [])
  const local = state?.mode === 'local'
  return (
    <>
      <div className="pref-line">
        <span aria-live="polite">
          <b>
            {!state
              ? state === false
                ? '无法读取连接方式'
                : '正在读取…'
              : state?.connected
                ? 'API Key 已验证'
                : local
                  ? '使用本机 dsh 配置'
                  : '未连接'}
          </b>
          <small>
            {local
              ? '登录和模型由 dsh 管理，司南无法核实登录状态。'
              : state?.connected
                ? '使用独立的司南配置，退出或服务重启后需重新登录。'
                : '可以沿用本机配置，或单独登录 DeepSeek API。'}
          </small>
        </span>
        <button className="btn" disabled={busy} onClick={() => update('read')}>
          刷新状态
        </button>
      </div>
      {draft !== null ? (
        <form
          className="agent-key"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy && draft.trim()) update('login')
          }}
        >
          <label>
            DeepSeek API Key
            <input
              autoFocus
              autoComplete="off"
              type="password"
              value={draft}
              maxLength={512}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          <small>
            仅向 DeepSeek 官方接口验证。密钥保留在本机服务内存中，供后续 dsh
            进程使用。切换配置会改变可读取的会话。
          </small>
          <div className="actions">
            <button type="button" disabled={busy} className="btn" onClick={() => edit(null)}>
              取消
            </button>
            <button className="btn primary" disabled={busy || !draft.trim()}>
              {busy ? '正在验证…' : '验证并登录'}
            </button>
          </div>
        </form>
      ) : (
        <div className="actions agent-actions">
          {state && (local || state?.connected) && (
            <ConfirmButton
              className="btn"
              disabled={busy}
              question="将停止司南后续调用，保留本机 dsh 的账号和进行中的工作。"
              onConfirm={() => update('logout')}
            >
              {local ? '断开本机配置' : '退出登录'}
            </ConfirmButton>
          )}
          {state && !local && (
            <button className="btn" disabled={busy} onClick={() => update('local')}>
              使用本机配置
            </button>
          )}
          <button disabled={!state || busy} className="btn primary" onClick={() => edit('')}>
            <KeyRound />
            {state?.connected ? '更换 API Key' : '用 API Key 登录'}
          </button>
        </div>
      )}
    </>
  )
}
function protocolName(agent) {
  return agent.protocol === 'app-server' ? 'App Server' : agent.protocol?.toUpperCase()
}

function AgentIdentity({ agent, status }) {
  const initials = agent.title
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase()
  return (
    <>
      <span className="agent-initials" aria-hidden="true">
        {initials}
      </span>
      <span className="agent-name">
        <b>{agent.title}</b>
        <small>{[agent.id, protocolName(agent), status].filter(Boolean).join(' · ')}</small>
      </span>
    </>
  )
}

export function AgentSettings({ act, Account, o }) {
  const catalog = useContext(AgentCatalog)
  const [message, set] = useState('')
  const [busy, wait] = useState(false)
  const choices = catalog ?? legacy
  const [id, select] = useState(null)
  const [query, search] = useState('')
  const current = choices.find((x) => x.id === id)
  const searchBox = React.useRef(null)
  const previous = React.useRef(null)
  const back = React.useRef(null)
  const roles = (agent) => o.roles.filter((r) => (r.agent ?? 'codex') === agent.id)
  const assigned = current ? roles(current) : []
  const [accounts, setAccounts] = useState({})
  const access = JSON.stringify(
    choices.filter((a) => a.installed && ['chatgpt', 'deepseek-key'].includes(a.auth)).map((a) => a.id),
  )
  // Only store the display label. Never cache the login response or OAuth link.
  React.useEffect(() => {
    if (current) return
    let gone = false
    for (const agent of JSON.parse(access)) {
      const show = (s) => {
        if (!gone) setAccounts((old) => ({ ...old, [agent]: s }))
      }
      request('/api/action', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ org: o.id, type: 'agentAccount', agent, op: 'read' }),
      })
        .then(async (r) => {
          if (!r.ok) throw Error()
          const { result: x } = await r.json()
          show(
            x.pending
              ? '等待授权'
              : x.connected
                ? 'API Key 已验证'
                : x.mode === 'local'
                  ? '沿用本机配置'
                  : x.provider
                    ? x.email?.replace(/^(.).*@/, '$1***@') || x.provider
                    : '未登录',
          )
        })
        .catch(() => show('读取失败'))
    }
    return () => {
      gone = true
    }
  }, [access, o.id, current?.id])
  const issues = choices.filter(
    (a) => roles(a).length && (!a.installed || ['未登录', '读取失败'].includes(accounts[a.id])),
  )
  const matches = choices.filter((a) =>
    [a.id, a.title, protocolName(a)].some((value) =>
      value?.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  )
  // Keep the list mounted so returning restores the exact row, even after filtering.
  React.useLayoutEffect(() => {
    if (current) back.current.focus()
    else if (previous.current) {
      const target = previous.current.isConnected ? previous.current : searchBox.current
      target?.focus({ preventScroll: true })
      previous.current = null
    }
  }, [current?.id])
  function clear() {
    search('')
    searchBox.current?.focus()
  }
  function escape(e) {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing || (!current && !query)) return
    e.preventDefault()
    e.stopPropagation()
    if (current) select(null)
    else clear()
  }
  async function switchService() {
    wait(true)
    try {
      set(await window.sinanDesktop.switchService())
    } finally {
      wait(false)
    }
  }
  return (
    <div className="agent-settings" onKeyDown={escape}>
      <div hidden={!!current}>
        <h3>Agent 接入</h3>
        <p>选择 Agent 管理账号。要更换岗位使用的 Agent，请在「角色对话」中点击岗位名称。</p>
        {(choices.length > 4 || query) && (
          <div className="agent-search">
            <Search size={16} />
            <input
              ref={searchBox}
              aria-label="搜索 Agent"
              placeholder="搜索名称、标识或协议"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            {query && (
              <button aria-label="清空搜索" onClick={clear}>
                <X />
              </button>
            )}
          </div>
        )}
        {issues.length > 0 && (
          <div className="issue agent-issues" role="status">
            需检查 ·{' '}
            {issues
              .map((a) => a.title + '（' + (a.installed ? accounts[a.id] : '未安装') + '）')
              .join('、')}
          </div>
        )}
        <div className="agent-list">
          {!choices.length ? (
            <p role="status">当前服务没有提供可接入的 Agent。</p>
          ) : (
            !matches.length && (
              <p role="status">
                没有匹配的 Agent。
                <button className="textlink" onClick={clear}>
                  显示全部
                </button>
              </p>
            )
          )}
          {[true, false].map((installed) => {
            const group = matches.filter((a) => !!a.installed === installed)
            if (!group.length) return null
            const label = !catalog ? '当前服务' : installed ? '本机已检测到' : '未找到命令'
            return (
              <section key={label} aria-label={label}>
                <h4>
                  {label} <span>{group.length}</span>
                </h4>
                {group.map((a) => {
                  const used = roles(a).length
                  return (
                    <button
                      key={a.id}
                      onClick={(e) => {
                        previous.current = e.currentTarget
                        select(a.id)
                      }}
                    >
                      <AgentIdentity
                        agent={a}
                        status={
                          !a.installed
                            ? '未安装'
                            : accounts[a.id] ||
                              (['chatgpt', 'deepseek-key'].includes(a.auth) ? '读取中…' : '本机管理')
                        }
                      />
                      <span className="agent-usage">{used} 个岗位</span>
                      <ChevronRight />
                    </button>
                  )
                })}
              </section>
            )
          })}
        </div>
        {window.sinanDesktop &&
          (!catalog || (catalog.length === 1 && catalog[0].id === 'codex' && !catalog[0].auth)) && (
            <>
              <h4>本机服务</h4>
              <p>当前服务仅提供旧版接入功能。切换后沿用本机的组织和项目数据，保留插件安装文件。</p>
              <ConfirmButton
                className="btn"
                disabled={busy}
                question="本机界面会短暂离线。请避免同时提交任务。"
                onConfirm={switchService}
              >
                切换至桌面版服务
              </ConfirmButton>
              <p role="status">{busy ? '正在核对任务和服务…' : message}</p>
            </>
          )}
      </div>
      {current && (
        <div key={current.id}>
          <button className="agent-back" ref={back} onClick={() => select(null)}>
            <ChevronLeft />
            Agent 列表
          </button>
          <h3 className="agent-detail">
            <AgentIdentity agent={current} />
          </h3>
          {assigned.length > 0 && (
            <div className="agent-roles">
              <strong>本组织受影响的岗位 · {assigned.length}</strong>
              <p>{assigned.map((r) => r.title).join('、')}</p>
            </div>
          )}
          {!current.installed ? (
            <p className="issue">
              请安装 {current.title} 并启用命令行，再重启服务。已分配的岗位不会自动切换到其他 Agent。
            </p>
          ) : current.auth === 'deepseek-key' ? (
            <KeyAccount act={act} agent={current} />
          ) : current.id === 'codex' ? (
            <Account act={act} agent={current} />
          ) : (
            <p>请在 {current.title} 中管理账号。</p>
          )}
        </div>
      )}
    </div>
  )
}

export function AgentPicker({ agent = 'codex', onChange }) {
  const catalog = useContext(AgentCatalog)
  if (!catalog)
    return window.sinanDesktop ? <p>当前后台仅支持 Codex。可在「司南设置 → Agent 接入」切换服务。</p> : null
  const current = catalog.find((x) => x.id === agent)
  return (
    <>
      <label>
        接入的 Agent
        <Picker
          label="接入的 Agent"
          value={agent}
          options={catalog.map((x) => [x.id, x.title + (x.installed ? '' : ' · 未找到命令')])}
          onChange={(id) => {
            if (id !== agent) onChange({ agent: id, model: '', effort: '' })
          }}
        />
      </label>
      {!current?.installed && (
        <p className="issue">本机服务找不到该命令。安装并重启服务后再使用，司南不会自动切换 Agent。</p>
      )}
      {current && !current.capabilities.includes('model') && (
        <p>{current.title} 管理模型。支持文字、项目操作和会话续接。暂不接收图片和执行中追加的指令。</p>
      )}
      <small>下次执行时生效。切换后会向新 Agent 提供本轮资料和相关摘要，原始会话分别保留。</small>
    </>
  )
}
