import { sourceAgent } from '../plugins/codex-council/lib/agents.mjs'
import { AgentSettings, SourcePicker, sourceLabel } from './agent-picker'
import { ruleEditor } from '../plugins/codex-council/lib/relations.mjs'
import { ruleOutcome } from './permissions'
import { Materials } from './materials'
import { Picker } from './picker'
import React, { useState, useEffect, useRef } from 'react'
import {
  ScrollText,
  ShieldCheck,
  BookOpen,
  FileCode2,
  CircleUserRound,
  Search,
  ExternalLink,
  Keyboard,
} from 'lucide-react'
import { ConfirmButton, Modal, fmt } from './common'
import { request, headers } from './request'
import { readTemplate, readYaml } from './yaml'
import './settings.css'

function Permissions({ config, projects, save, o, jobs }) {
  const saved = {
    network: !!config.network,
    ask: !!config.ask,
    projects: projects.map((p) => ({ id: p.id, mode: p.network || 'inherit', write: p.write })),
  }
  const queue = useRef(null)
  const [draft, show] = useState(null)
  const [status, feedback] = useState('')
  const { network, ask, projects: access } = draft || saved
  // Serialize writes and coalesce rapid changes. A settings panel may close mid-request.
  async function update(change, id) {
    const current = queue.current || saved
    const next = id
      ? { ...current, projects: current.projects.map((p) => (p.id === id ? { ...p, ...change } : p)) }
      : { ...current, ...change }
    const running = !!queue.current
    queue.current = next
    show(next)
    if (running) return
    feedback('正在保存…')
    let version = { rev: o.rev, revision: config.revision }
    let previous = saved
    try {
      while (previous !== queue.current) {
        const snapshot = queue.current
        const changed = snapshot.projects.filter((p) => !previous.projects.includes(p))
        version = await save({ section: 'permissions', ...version, ...snapshot, projects: changed })
        if (!version) {
          feedback('未保存，已恢复上次的设置')
          return
        }
        previous = snapshot
      }
      feedback('已自动保存')
    } finally {
      queue.current = null
      show(null)
    }
  }
  return (
    <>
      <div className="between">
        <h3>执行权限</h3>
        <small role="status">{status}</small>
      </div>
      <p>更改自动保存。默认设置适用于本机所有组织，新建任务时生效。已排队或正在执行的任务沿用原权限。</p>
      <label className="pref-line">
        <span>
          <b>允许项目任务联网</b>
          <small>可访问远程 Git 和其他网络服务。项目写入权限仍由项目设置控制。</small>
        </span>
        <input
          role="switch"
          type="checkbox"
          checked={network}
          onChange={(e) => update({ network: e.target.checked })}
        />
      </label>
      <label className="pref-line">
        <span>
          <b>允许 Agent 请求额外权限</b>
          <small>
            Codex 可按项目记住你的批准。关闭时暂停复用，重新开启后恢复。DeepSeek Harness
            仅支持单次命令审批。
          </small>
        </span>
        <input
          role="switch"
          type="checkbox"
          checked={ask}
          onChange={(e) => update({ ask: e.target.checked })}
        />
      </label>
      <h4>{o.name} · 项目权限</h4>
      {!projects.length && <p>接入项目后可单独设置联网和文件写入权限。</p>}
      {projects.map((p) => {
        const value = access.find((x) => x.id === p.id) || p
        const locked = jobs.some(
          (j) => j.project === p.id && ['queued', 'running', 'stopping', 'interrupted'].includes(j.status),
        )
        return (
          <div className="project-access" key={p.id}>
            <div className="pref-line">
              <span>
                <b>{p.name}</b>
                <small>{p.directory}</small>
              </span>
              <Picker
                label={p.name + ' · 联网'}
                value={value.mode ?? 'inherit'}
                onChange={(mode) => update({ mode }, p.id)}
                options={[
                  ['inherit', '联网跟随默认 · ' + (network ? '开启' : '关闭')],
                  ['on', '开启联网'],
                  ['off', '关闭联网'],
                ]}
              />
            </div>
            <label className="check">
              <input
                type="checkbox"
                disabled={locked}
                checked={locked ? p.write : value.write}
                onChange={(e) => update({ write: e.target.checked }, p.id)}
              />
              允许执行角色修改项目文件
            </label>
            {locked && <small>任务占用项目时不能修改写入权限。</small>}
            {config.approvals
              ?.filter((r) => r.org === o.id && r.project === p.id)
              .map((r) => (
                <div className="pref-line remembered-permission" key={r.id}>
                  <span>
                    <b>
                      {ask ? '始终允许' : '已停用'} · {r.label}
                    </b>
                    <small>
                      Codex · {r.scope} · {r.digest.slice(0, 8)}
                    </small>
                    <small>
                      {fmt(r.created)} 批准 · 已复用 {r.uses} 次
                      {r.lastUsed ? ' · 上次 ' + fmt(r.lastUsed) : ''}
                    </small>
                  </span>
                  <button
                    className="btn"
                    type="button"
                    disabled={!!draft}
                    onClick={() => save({ section: 'revokeApproval', id: r.id, project: p.id })}
                  >
                    撤销
                  </button>
                </div>
              ))}
          </div>
        )
      })}
    </>
  )
}

function Templates({ config, save, o, state, notify }) {
  const [id, select] = useState('company'),
    [source, edit] = useState(''),
    [original, remember] = useState(null),
    [saving, wait] = useState(false),
    [revision, sync] = useState(config.revision)
  const [error, fail] = useState(''),
    [version, reload] = useState(0)
  useEffect(() => {
    let active = true
    remember(null)
    edit('')
    fail('')
    request('/api/yaml', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ org: o.id, template: id }),
    })
      .then(async (r) => {
        const data = await r.json()
        if (!r.ok) throw Error(data.error)
        if (active) {
          edit(data.source)
          remember(data.source)
        }
      })
      .catch((e) => {
        if (active) fail(e.message)
      })
    return () => {
      active = false
    }
  }, [id, version])
  const custom = !!config.templates?.[id]
  const dirty = original !== null && original !== source
  async function submit(reset = false) {
    if (reset && !custom) {
      edit(original)
      fail('')
      return
    }
    wait(true)
    try {
      if (!reset) readTemplate(readYaml(source), state.models)
      if (await save({ section: 'template', id, revision, ...(reset ? { reset } : { source }) })) {
        sync(revision + 1)
        fail('')
        if (reset) reload(version + 1)
        else remember(source)
      }
    } catch (e) {
      fail(e.message)
      notify(e.message)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <h3>组织模板</h3>
      <p>修改保存在本机，供新建组织和导出模板使用。现有组织保持不变。</p>
      <div className="between">
        <Picker
          label="选择组织模板"
          disabled={saving}
          value={id}
          onChange={select}
          options={Object.entries({
            company: '公司',
            government: '政府',
            dynasty: '王朝',
            military: '军队',
          }).map(([k, v]) => [k, v + ' · ' + k + '.yaml'])}
        />
        <small>{dirty ? '未保存' : custom ? '已自定义' : '内置模板'}</small>
      </div>
      <textarea
        className="pref-code"
        spellCheck={false}
        value={source}
        aria-label="模板 YAML"
        disabled={saving || original === null}
        onChange={(e) => edit(e.target.value)}
      />
      {error && (
        <small className="danger" role="alert">
          {error}
        </small>
      )}
      <div className="actions">
        <ConfirmButton
          key={id}
          className="btn"
          disabled={saving || (!custom && !dirty)}
          question={custom ? '移除当前模板的本机修改？' : '放弃当前编辑？'}
          onConfirm={() => submit(true)}
        >
          恢复默认
        </ConfirmButton>
        <button
          className="btn primary"
          disabled={saving || !dirty || !source.trim()}
          onClick={() => submit()}
        >
          保存模板
        </button>
      </div>
    </>
  )
}
function Records({ o, save, open }) {
  const [source, filter] = useState('')
  const rows = (o.sources || [])
    .filter((t) => !source || sourceAgent(t.id) === source)
    .map((t) => [t.title, sourceLabel(t.id) + ' · ' + t.id.split(':').at(-1), { kind: 'source', id: t.id }])
  return (
    <>
      <h3>会话检索 · {o.name}</h3>
      <p>本组织的角色可以按需检索已授权的会话。移除后停止提供新检索结果，已有引用保留。</p>
      <div className="source-actions">
        <SourcePicker all value={source} change={filter} />
        <button className="btn primary" onClick={() => open('study', { authorize: true, source })}>
          添加会话
        </button>
      </div>
      <h4>共 {rows.length} 项</h4>
      {!rows.length && <p>还没有授权的会话。添加后，角色可引用已完成的问答。</p>}
      {rows.map(([title, desc, key]) => (
        <div className="pref-line" key={JSON.stringify(key)}>
          <span>
            {title}
            <small>{desc}</small>
          </span>
          <ConfirmButton
            className="btn destructive"
            question="停止检索？"
            onConfirm={() => save({ section: 'remove', confirm: true, ...key })}
          >
            移除
          </ConfirmButton>
        </div>
      ))}
    </>
  )
}
function Account({ act, agent }) {
  const [data, show] = useState(null),
    [busy, wait] = useState(false)
  async function load(op) {
    wait(true)
    const result = await act({ type: agent.auth ? 'agentAccount' : 'account', agent: agent.id, op })
    show((old) => (result?.pending ? { ...old, ...result } : result))
    wait(false)
  }
  useEffect(() => {
    load('read')
  }, [])
  useEffect(() => {
    if (!data?.pending || busy) return
    const t = setTimeout(() => load('read'), 2200)
    return () => clearTimeout(t)
  }, [data, busy])
  return (
    <>
      <p>司南使用本机 Codex 的登录状态。切换或退出会影响共享该登录状态的其他 Codex 会话。</p>
      <div className="pref-line">
        <span>
          <b>
            {data?.pending
              ? '等待浏览器授权'
              : data?.provider
                ? data.email || data.provider
                : data === null
                  ? '正在读取账号…'
                  : data === false
                    ? '暂时无法读取账号'
                    : '尚未登录'}
          </b>
          <small>{data?.plan}</small>
        </span>
        <button className="btn" disabled={busy} onClick={() => load('read')}>
          刷新状态
        </button>
      </div>
      {data?.outcome === 'failed' && <p className="danger">登录未完成或已超时，请重试。</p>}
      <div className="actions">
        {data?.provider && agent.auth && !data.pending && (
          <ConfirmButton
            className="btn"
            disabled={busy}
            question="共享此登录的本机 Codex 也会退出。"
            onConfirm={() => load('logout')}
          >
            退出登录
          </ConfirmButton>
        )}
        {data?.pending ? (
          <>
            <button className="btn" disabled={busy} onClick={() => load('cancel')}>
              取消登录
            </button>
            {data.url && (
              <a
                className="btn primary"
                href={data.url}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => {
                  if (window.sinanOpen) {
                    e.preventDefault()
                    window.sinanOpen(data.url)
                  }
                }}
              >
                打开官方登录页
                <ExternalLink />
              </a>
            )}
          </>
        ) : (
          <button className="btn primary" disabled={busy} onClick={() => load('login')}>
            {data?.provider ? '切换 Codex 账号' : '登录 Codex'}
          </button>
        )}
      </div>
    </>
  )
}
export function SendKey({ config, act }) {
  return (
    <Picker
      className="send-key"
      label="发送快捷键"
      value={config?.sendKey || 'modifier'}
      onChange={(sendKey) =>
        act({ type: 'settings', revision: config.revision, section: 'composer', sendKey })
      }
      options={[
        ['modifier', 'Ctrl / ⌘ + Enter 发送'],
        ['enter', 'Enter 发送 · Shift + Enter 换行'],
      ]}
    />
  )
}
function Composer({ config, act }) {
  return (
    <>
      <h3>角色对话</h3>
      <p>设置本机各组织的发送快捷键。切换后自动保存，也可以在对话框左下角修改。</p>
      <label className="pref-line">
        发送快捷键
        <SendKey {...{ config, act }} />
      </label>
      <p>
        {config.sendKey === 'enter'
          ? '按 Enter 发送，按 Shift + Enter 换行。'
          : '按 Ctrl / ⌘ + Enter 发送，按 Enter 换行。'}
      </p>
      <label className="pref-line">
        <span>
          <b>显示任务用量</b>
          <small>
            在角色对话的进度栏显示本次委托累计的 Token
            用量，点开可看明细。按模型回传更新，适用于本机所有组织。
          </small>
        </span>
        <input
          role="switch"
          type="checkbox"
          aria-label="显示任务用量"
          checked={config.showTaskUsage === true}
          onChange={(e) =>
            act({
              type: 'settings',
              revision: config.revision,
              section: 'taskUsage',
              enabled: e.target.checked,
            })
          }
        />
      </label>
    </>
  )
}
function OrganizationRules({ o, act }) {
  const owner = ruleEditor(o),
    review = o.lastRuleReview
  const [draft, edit] = useState(null),
    [busy, wait] = useState(false)
  async function save(a) {
    wait(true)
    const ok = await act(
      { type: 'organizationRule', ...a },
      a.op === 'delete' ? '规则已删除' : '组织规则已更新',
    )
    if (ok) edit(null)
    wait(false)
  }
  return (
    <>
      <h3>组织规则 · {o.name}</h3>
      <p>
        只在本组织内共享。已启用的规则会随新的对话与任务步骤发给角色。规则不改变项目权限、组织模板和个人手册。
      </p>
      <p>
        <b>{owner ? '复盘维护人 · ' + owner.title : '尚未授权规则维护人'}</b>
        <br />
        全员共读一份正文。编辑角色时可授予「管理组织规则」。复盘优先由获授权的最高负责人维护，否则按成员顺序选择一位授权者。缺席时可能增加一次只读模型调用。对话中若缺少管理权，可沿直属关系逐级申请。上级只能授予自己持有的权限，可限本次或长期有效。
      </p>
      {review && (
        <p>
          上次复盘 · {review.role} · {ruleOutcome(review)}
          <br />
          {review.reason}
        </p>
      )}
      {draft ? (
        <form
          className="rule-form"
          onSubmit={(e) => {
            e.preventDefault()
            save(draft)
          }}
        >
          <label>
            共同工作规则
            <textarea
              autoFocus
              rows={5}
              maxLength={6000}
              value={draft.text}
              onChange={(e) => edit({ ...draft, text: e.target.value })}
              placeholder="说明适用场景、各自职责与例外情况"
            />
          </label>
          <div className="job-actions">
            <button className="btn primary" disabled={busy || !draft.text.trim()}>
              保存规则
            </button>
            <button className="btn" type="button" disabled={busy} onClick={() => edit(null)}>
              取消
            </button>
          </div>
        </form>
      ) : (
        !o.rulebook && (
          <button
            className="btn"
            onClick={() => edit({ op: 'add', text: '', version: o.ruleRevision || '' })}
            disabled={busy}
          >
            添加规则
          </button>
        )
      )}
      {(!draft && o.rulebook ? [o.rulebook] : []).map(({ id, version, text, enabled, source, updated }) => (
        <div key={id} className="pref-rule">
          <div className="between">
            <small>
              {source?.role
                ? source.role + (source.kind === 'review' ? ' · 复盘' : ' · 对话') + ' · ' + fmt(source.at)
                : '手动编辑'}{' '}
              · 更新于 {fmt(updated)}
            </small>
            <label>
              <input
                disabled={busy || !!draft}
                type="checkbox"
                role="switch"
                checked={enabled}
                onChange={(e) => save({ op: 'toggle', id, version, enabled: e.target.checked })}
              />
              {enabled ? '已启用' : '已停用'}
            </label>
          </div>
          <p>{text}</p>
          <div className="job-actions">
            <button
              className="textlink"
              disabled={busy || !!draft}
              onClick={() => edit({ op: 'edit', id, version, text })}
            >
              编辑规则
            </button>
            <ConfirmButton
              className="textlink history-delete"
              disabled={busy || !!draft}
              question="删除后无法撤销。"
              onConfirm={() => save({ op: 'delete', id, version, confirm: true })}
            >
              删除规则
            </ConfirmButton>
          </div>
        </div>
      ))}
      {o.rulebook?.pausedText && (
        <details>
          <summary>旧版停用内容（仅存档）</summary>
          <p>{o.rulebook.pausedText}</p>
        </details>
      )}
      {!o.rulebook && !draft && (
        <p>还没有共同规则。可以直接添加，也可以在角色对话中提出需要共同遵守的约定。</p>
      )}
    </>
  )
}
const tabs = [
  ['权限', ShieldCheck, Permissions],
  ['对话偏好', Keyboard, Composer],
  ['组织规则', ScrollText, OrganizationRules],
  ['YAML 模板', FileCode2, Templates],
  ['保存的资料', BookOpen, Materials],
  ['会话检索', Search, Records],
  ['Agent 接入', CircleUserRound, AgentSettings],
]
export function Settings(props) {
  const [page, select] = useState(0)
  const config = props.state.settings || { revision: 0 }
  const View = tabs[page][2]
  const save = (a) =>
    props.act(
      { type: 'settings', revision: config.revision, ...a },
      ['permissions', 'materials'].includes(a.section)
        ? undefined
        : a.section === 'remove'
          ? '已移除'
          : '设置已保存',
    )
  return (
    <Modal size="settings" name="司南设置" close={props.close}>
      <div className="prefs">
        <div className="pref-tabs">
          {tabs.map(([label, Icon], i) => (
            <button key={label} aria-pressed={page === i} onClick={() => select(i)}>
              <Icon />
              {label}
            </button>
          ))}
        </div>
        <div key={page} className="pref-detail">
          <View
            Account={Account}
            {...props}
            config={config}

            save={save}
          />
        </div>
      </div>
    </Modal>
  )
}
