import React, { useState, useEffect } from 'react'
import {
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
  const [network, setNetwork] = useState(config.network === true),
    [ask, setAsk] = useState(config.ask === true)
  const [writes, write] = useState({})
  const [modes, edit] = useState(() =>
    Object.fromEntries(projects.map((p) => [p.id, p.network || 'inherit'])),
  )
  const [revision, sync] = useState(config.revision)
  return (
    <>
      <h3>执行权限</h3>
      <p>默认设置适用于本机所有组织，新建任务时生效。已排队或正在执行的任务沿用原权限。</p>
      <label className="pref-line">
        <span>
          <b>允许项目任务联网</b>
          <small>可访问远程 Git 和其他网络服务。项目写入权限仍由项目设置控制。</small>
        </span>
        <input
          role="switch"
          type="checkbox"
          checked={network}
          onChange={(e) => setNetwork(e.target.checked)}
        />
      </label>
      <label className="pref-line">
        <span>
          <b>允许 Codex 请求额外权限</b>
          <small>执行时弹出审批。可逐项批准命令、文件或网络请求。关闭时不提权。</small>
        </span>
        <input role="switch" type="checkbox" checked={ask} onChange={(e) => setAsk(e.target.checked)} />
      </label>
      <h4>{o.name} · 项目权限</h4>
      {!projects.length && <p>接入项目后可单独设置联网和文件写入权限。</p>}
      {projects.map((p) => {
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
              <select
                aria-label={p.name + ' · 联网'}
                value={modes[p.id] ?? 'inherit'}
                onChange={(e) => edit({ ...modes, [p.id]: e.target.value })}
              >
                <option value="inherit">联网跟随默认 · {network ? '开启' : '关闭'}</option>
                <option value="on">开启联网</option>
                <option value="off">关闭联网</option>
              </select>
            </div>
            <label className="check">
              <input
                type="checkbox"
                disabled={locked}
                checked={locked ? p.write : (writes[p.id] ?? p.write)}
                onChange={(e) => write({ ...writes, [p.id]: e.target.checked })}
              />
              允许执行角色修改项目文件
            </label>
            {locked && <small>任务占用项目时不能修改写入权限。</small>}
          </div>
        )
      })}
      <div className="actions">
        <button
          className="btn primary"
          onClick={async () => {
            if (
              await save({
                section: 'permissions',
                revision,
                network,
                ask,
                projects: projects.map((p) => ({
                  id: p.id,
                  mode: modes[p.id] || p.network || 'inherit',
                  write: writes[p.id],
                })),
              })
            )
              sync(revision + 1)
          }}
        >
          保存权限
        </button>
      </div>
    </>
  )
}

function Templates({ config, save, o, state, notify }) {
  const [id, select] = useState('company'),
    [source, edit] = useState(''),
    [revision, sync] = useState(config.revision)
  const [error, fail] = useState(''),
    [version, reload] = useState(0)
  useEffect(() => {
    let active = true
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
        if (active) edit(data.source)
      })
      .catch((e) => {
        if (active) fail(e.message)
      })
    return () => {
      active = false
    }
  }, [id, version])
  async function submit(reset = false) {
    try {
      if (!reset) readTemplate(readYaml(source), state.models)
      if (await save({ section: 'template', id, revision, ...(reset ? { reset } : { source }) })) {
        sync(revision + 1)
        fail('')
        if (reset) reload(version + 1)
      }
    } catch (e) {
      fail(e.message)
      notify(e.message)
    }
  }
  return (
    <>
      <h3>组织模板</h3>
      <p>修改保存在本机，供新建组织和导出模板使用。现有组织保持不变。</p>
      <div className="between">
        <select aria-label="选择组织模板" value={id} onChange={(e) => select(e.target.value)}>
          {Object.entries({ company: '公司', government: '政府', dynasty: '王朝', military: '军队' }).map(
            ([k, v]) => (
              <option key={k} value={k}>
                {v} · {k}.yaml
              </option>
            ),
          )}
        </select>
        <small>{config.templates?.[id] ? '已自定义' : '内置模板'}</small>
      </div>
      <textarea
        className="pref-code"
        spellCheck={false}
        value={source}
        aria-label="模板 YAML"
        onChange={(e) => edit(e.target.value)}
      />
      {error && (
        <small className="danger" role="alert">
          {error}
        </small>
      )}
      <div className="actions">
        {config.templates?.[id] && (
          <ConfirmButton key={id} className="btn" question="移除本机修改？" onConfirm={() => submit(true)}>
            恢复默认
          </ConfirmButton>
        )}
        <button className="btn primary" disabled={!source.trim()} onClick={() => submit()}>
          保存模板
        </button>
      </div>
    </>
  )
}
function Records({ o, jobs, save, history, open }) {
  const rows = history
    ? (o.sources || []).map((t) => [t.title, t.id, { kind: 'source', id: t.id }])
    : [
        ...o.roles.flatMap((r) => {
          const b = o.books?.[r.id]
          if (!b) return []
          return [
            ...b.methods.map((m) => [
              r.title + ' · Skill',
              m.how,
              { kind: 'method', actor: r.id, id: m.id },
            ]),
            ...(b.history.length
              ? [
                  [
                    r.title + ' · 复盘记录',
                    b.history.length + ' 条',
                    { kind: 'history', actor: r.id, last: b.last },
                  ],
                ]
              : []),
          ]
        }),
        ...[o, ...jobs]
          .filter((x) => x.dialogue?.length)
          .map((x) => [
            x === o ? '独立角色对话' : x.goal,
            x.dialogue.length + ' 条消息 · ' + fmt(x.dialogue.at(-1).at),
            { kind: 'dialogue', job: x === o ? undefined : x.id, last: x.dialogue.at(-1).id },
          ]),
      ]
  return (
    <>
      <h3>
        {history ? '会话检索' : '保存的资料'} · {o.name}
      </h3>
      <p>
        {history
          ? '本组织的角色可以按需检索这些 Codex 会话。移除后停止提供新检索结果，已有引用保留。'
          : '可删除岗位学到的方法、复盘记录和司南对话。删除不影响历史任务报告、原始 Codex 会话、备份或已安装的插件技能。'}
      </p>
      {history && (
        <button className="btn" onClick={() => open('study')}>
          选择 Codex 会话
        </button>
      )}
      <h4>共 {rows.length} 项</h4>
      {rows.map(([title, desc, key]) => (
        <div className="pref-line" key={JSON.stringify(key)}>
          <span>
            {title}
            <small>{desc}</small>
          </span>
          <ConfirmButton
            className="btn destructive"
            question={history ? '停止检索？' : '删除后无法撤销。'}
            onConfirm={() => save({ section: 'remove', confirm: true, ...key })}
          >
            {history ? '移除' : '删除'}
          </ConfirmButton>
        </div>
      ))}
    </>
  )
}
function Account({ act }) {
  const [data, show] = useState(null),
    [busy, wait] = useState(false)
  async function load(op) {
    wait(true)
    const result = await act({ type: 'account', op })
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
      <h3>Codex 账号</h3>
      <p>司南使用本机 Codex 的登录状态。切换账号会影响共享该登录状态的其他 Codex 会话。</p>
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
    <select
      className="send-key"
      aria-label="发送快捷键"
      value={config?.sendKey || 'modifier'}
      onChange={(e) =>
        act({
          type: 'settings',
          revision: config?.revision ?? 0,
          section: 'composer',
          sendKey: e.target.value,
        })
      }
    >
      <option value="modifier">Ctrl / ⌘ + Enter 发送</option>
      <option value="enter">Enter 发送 · Shift + Enter 换行</option>
    </select>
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
    </>
  )
}
const tabs = [
  ['权限', ShieldCheck, Permissions],
  ['对话偏好', Keyboard, Composer],
  ['YAML 模板', FileCode2, Templates],
  ['保存的资料', BookOpen, Records],
  ['会话检索', Search, Records],
  ['Codex 账号', CircleUserRound, Account],
]
export function Settings(props) {
  const [page, select] = useState(0)
  const config = props.state.settings || { revision: 0 }
  const View = tabs[page][2]
  const save = (a) =>
    props.act(
      { type: 'settings', revision: config.revision, ...a },
      a.section === 'remove' ? '已移除' : '设置已保存',
    )
  return (
    <Modal name="司南设置" close={props.close}>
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
          <View {...props} config={config} history={tabs[page][0] === '会话检索'} save={save} />
        </div>
      </div>
    </Modal>
  )
}
