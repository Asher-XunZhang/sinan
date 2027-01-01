import React, { useState } from 'react'
import { PackageCheck } from 'lucide-react'
import {
  parts,
  nextNumber,
  ruleFor,
  versionBase,
  numberingFor,
} from '../plugins/codex-council/lib/numbering.mjs'
import { Picker } from './picker'
import './releases.css'

const kinds = [
  ['desktop', '桌面应用'],
  ['service', '后端服务'],
  ['package', 'SDK 或依赖包'],
  ['website', '静态网站'],
]
const phases = {
  verify: '验收',
  publish: '发布',
  activate: '部署',
  health: '生效检查',
  rollback: '回退',
  restored: '回退核验',
}
const states = {
  ready: '待发布',
  live: '已生效',
  queued: '待执行',
  sending: '进行中',
  waiting: '等待回执',
  paused: '已暂停',
  failed: '未通过',
  blocked: '未送验',
  restored: '已回退',
  unknown: '待核对',
  stopped: '已停止',
}
const maintenance = {
  idle: '等待下次维护',
  watch: '跟进任务',
  feedback: '等待整改',
  gate: '发布验收',
  push: '推送代码',
  upload: '上传产物',
  download: '回下载校验',
  publish: '发布版本',
  sync: '同步版本',
  install: '安装核验',
  openIncident: '准备独立修复',
  stopIncident: '保留原断点',
}
function NumberRule({ p, act, locked, back }) {
  const managed = p.managedRelease
  const value = numberingFor(p)
  const baseline = versionBase(p)
  const initial = {
    previous: p.numbering?.id,
    baseline,
    managed: !!managed,
    rule: { part: value.part, step: value.step, base: baseline },
  }
  const [draft, edit] = useState(back ? initial : null)
  const [busy, wait] = useState(false)
  const v = draft?.rule || initial.rule
  const cancel = () => (back ? back() : edit(null))
  const off = v.part === 'off'
  const set = (k, x) => edit({ ...draft, rule: { ...v, [k]: x } })
  const enabled = !locked && !p.repairLease && (!managed || managed.stage === 'idle')
  let preview, error
  if (!off)
    try {
      const checked = ruleFor(p, managed, v)
      preview = nextNumber(v.base, checked)
    } catch (e) {
      error = e.message
    }
  const save = async (e) => {
    e.preventDefault()
    if (busy || error || !enabled) return
    wait(true)
    try {
      if (await act({ type: 'releaseNumbering', id: p.id, ...draft }, '已保存本项目的版本规则。')) cancel()
    } finally {
      wait(false)
    }
  }
  return (
    <section className="number-rule">
      {!back && (
        <div className="between">
          <b>版本递增</b>
          {!draft && (
            <button type="button" className="textlink" disabled={!enabled} onClick={() => edit(initial)}>
              修改规则
            </button>
          )}
        </div>
      )}
      {draft ? (
        <form onSubmit={save}>
          <div className={back ? 'dialog-fields' : 'release-fields'}>
            <label>
              递增位置
              <select aria-label="递增位置" value={v.part} onChange={(e) => set('part', e.target.value)}>
                {!managed && <option value="off">仅使用文件指纹</option>}
                {parts.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {!off && (
              <div className="number-inputs">
                <label>
                  基准版本
                  <input
                    value={v.base}
                    readOnly={!!managed}
                    onChange={(e) => set('base', e.target.value.trim())}
                  />
                </label>
                <label>
                  步长
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={v.step || ''}
                    onChange={(e) => set('step', Number(e.target.value))}
                  />
                </label>
              </div>
            )}
            <small>
              {managed
                ? '从已安装版本递增，适用于后续自主发布。'
                : '编号随交付物发送，不修改源文件。外部目标须回传编号。'}
            </small>
            {error ? <small role="alert">{error}</small> : preview && <output>下一版 v{preview}</output>}
            {!enabled && <small>项目或发布正在进行，空闲后可修改版本规则。</small>}
          </div>
          <div className={back ? 'actions' : 'group'}>
            <button className="btn" type="button" disabled={busy} onClick={cancel}>
              取消
            </button>
            <button className="btn primary" disabled={busy || !!error || !enabled}>
              保存规则
            </button>
          </div>
        </form>
      ) : (
        <small>
          {off
            ? '仅使用文件指纹'
            : error ||
              parts.find(([id]) => id === v.part)?.[1] +
                ' +' +
                v.step +
                (enabled ? ' · 下一版 v' + preview : ' · 本次沿用原规则')}
        </small>
      )}
    </section>
  )
}

function ChannelForm({ project: p, act, close, projects, settings = false, blocked }) {
  const [v, edit] = useState(
    p.channel || {
      kind: 'website',
      target: 'local',
      artifact: '',
      condition: '',
      auto: false,
      rollback: false,
    },
  )
  const [busy, wait] = useState(false)
  const set = (k, value) => edit({ ...v, [k]: value })
  async function save(config) {
    if (busy) return
    wait(true)
    try {
      if (
        await act(
          {
            type: 'releaseConfig',
            id: p.id,
            previous: v.id,
            config: config && {
              ...config,
              source: config.auto && config.target !== 'local' ? config.source : undefined,
            },
          },
          config ? '仅应用于新任务。' : '已关闭项目发布。',
        )
      )
        close()
    } finally {
      wait(false)
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!blocked) save(v)
      }}
    >
      <div className={settings ? 'dialog-fields' : 'release-fields'}>
        {settings && (
          <p className="release-note">{blocked || '保存后仅对新任务生效。每个页面的设置需单独保存。'}</p>
        )}
        <label>
          交付类型
          <Picker
            label="交付类型"
            value={v.kind}
            options={kinds}
            onChange={(value) => set('kind', value)}
          />
        </label>
        <label>
          交付文件
          <input
            required
            placeholder="如 release/manifest.json"
            value={v.artifact}
            onChange={(e) => set('artifact', e.target.value)}
          />
        </label>
        <small>填写项目内相对路径。单文件最大 16 MB，大型构建请用包含版本、地址和指纹的清单。</small>
        <label>
          发布目标
          <input required value={v.target} onChange={(e) => set('target', e.target.value)} />
        </label>
        <small>
          {v.target === 'local'
            ? 'local 仅保存到本机交付目录并核对文件，不会安装或上线。'
            : '填写本机已授权的 CI/CD 目标名。验收和发布时将向该目标发送交付文件和验收条件。'}
        </small>
        {v.target !== 'local' && (
          <details>
            <summary>如何连接 CI/CD</summary>
            <small>
              在司南数据目录的 delivery/targets 下登记目标名对应的 JSON
              文件。先替换服务地址，按需授权。凭据仅放在本机。
            </small>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {JSON.stringify(
                {
                  url: 'https://ci.example.org/delivery',
                  org: p.org,
                  project: p.id,
                  directory: p.directory,
                  kind: v.kind,
                  artifact: v.artifact,
                  auto: v.auto,
                  rollback: v.rollback,
                  source: v.auto ? v.source : undefined,
                },
                null,
                2,
              )}
            </pre>
          </details>
        )}
        <label>
          验收条件
          <textarea
            value={v.condition}
            required
            rows="2"
            maxLength={500}
            placeholder="例如，正式地址的首页显示本次版本"
            onChange={(e) => set('condition', e.target.value)}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={v.auto} onChange={(e) => set('auto', e.target.checked)} />
          独立复核并签收后自动发布
        </label>
        <label className="check">
          <input type="checkbox" checked={v.rollback} onChange={(e) => set('rollback', e.target.checked)} />
          允许回退，生效检查失败时恢复上一版
        </label>
        {v.target !== 'local' && v.auto && (
          <label>
            允许申请修复的项目
            <Picker
              label="允许申请修复的项目"
              value={v.source || ''}
              options={[
                ['', '不联动'],
                ...projects.filter((x) => x.id !== p.id).map((x) => [x.id, x.name]),
              ]}
              onChange={(value) => set('source', value)}
            />
            <small>仅转交问题类别。上游版本生效后，从受阻任务的断点继续。</small>
          </label>
        )}
      </div>
      <div className={settings ? 'actions' : 'group'}>
        {p.channel && (
          <button className="textlink" type="button" disabled={busy} onClick={() => save(null)}>
            关闭发布
          </button>
        )}
        <button className="btn" type="button" disabled={busy} onClick={close}>
          取消
        </button>
        <button className="btn primary" type="submit" disabled={busy || !!blocked}>
          保存发布设置
        </button>
      </div>
    </form>
  )
}
function releaseState(p) {
  const r = p.channel && p.release?.channel === p.channel.id ? p.release : null
  return { r, locked: ['sending', 'queued', 'waiting', 'unknown', 'paused'].includes(r?.state) }
}

export function ProjectPreferences({ project: p, projects, jobs, act, busy, children }) {
  const [page, show] = useState('general')
  const [mounted, mount] = useState({})
  const [pending, wait] = useState(false)
  const { r, locked } = releaseState(p)
  const working = jobs.some(
    (j) => j.project === p.id && ['queued', 'running', 'interrupted', 'stopping'].includes(j.status),
  )
  const blocked = working
    ? '项目正在执行任务，空闲后可保存发布设置。'
    : !p.write || p.review === 'none'
      ? '请先在「基本设置」开启文件写入，选择独立复核方式并保存。'
      : ''
  const unavailable = p.managedRelease
    ? '本机维护程序已接管此项目的发布。'
    : p.repairLease
      ? '请等待独立修复结束。'
      : locked
        ? '当前发布尚未结束，请在项目详情中查看进度或核对结果。'
        : ''
  const select = (key) => {
    mount((prev) => ({ ...prev, [key]: true }))
    show(key)
  }
  const back = (key) => {
    mount((prev) => ({ ...prev, [key]: false }))
    show('general')
  }
  async function submit(...args) {
    wait(true)
    try {
      return await act(...args)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="project-preferences">
      <div className="project-sections" role="group" aria-label="项目设置分类">
        {Object.entries({ general: '基本设置', release: '发布设置', version: '版本递增' }).map(
          ([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={page === key}
              disabled={busy || pending}
              onClick={() => select(key)}
            >
              {label}
            </button>
          ),
        )}
      </div>
      <div className="project-panel" hidden={page !== 'general'}>
        {children}
      </div>
      {mounted.release && (
        <div className="project-panel project-release" hidden={page !== 'release'}>
          {unavailable ? (
            <p role="status">{unavailable}</p>
          ) : (
            <ChannelForm
              settings
              project={p}
              projects={projects}
              act={submit}
              blocked={blocked}
              close={() => back('release')}
            />
          )}
        </div>
      )}
      {mounted.version && (
        <div className="project-panel project-release" hidden={page !== 'version'}>
          <NumberRule
            p={p}
            act={submit}
            locked={working || locked || r?.state === 'ready'}
            back={() => back('version')}
          />
        </div>
      )}
    </div>
  )
}

export function ProjectRelease({ project: p, act, projects }) {
  const [editing, edit] = useState(false)
  const [busy, wait] = useState(false)
  const m = p.managedRelease,
    c = p.channel
  const { r, locked } = releaseState(p)
  const action = (type, label) => (
    <button
      type="button"
      disabled={busy}
      className="btn"
      onClick={async () => {
        if (busy) return
        wait(true)
        try {
          await act({ type, id: p.id, release: r.id, previous: c.id })
        } finally {
          wait(false)
        }
      }}
    >
      {label}
    </button>
  )
  const status = m
    ? maintenance[m.stage] || '本机维护'
    : r
      ? states[r.state]
      : c
        ? c.auto
          ? '自动发布'
          : '手动发布'
        : '未配置'
  return (
    <details className="project-release">
      <summary>
        <PackageCheck size={16} />
        交付与发布 <span>{status}</span>
      </summary>
      {!editing && <NumberRule key={p.id} p={p} act={act} locked={locked || r?.state === 'ready'} />}
      {m ? (
        <p>
          本机维护程序接管 · 已安装 v{m.previous}
          {m.version ? ' · 候选 v' + m.version : ''}
        </p>
      ) : editing ? (
        <ChannelForm projects={projects} project={p} act={act} close={() => edit(false)} />
      ) : (
        <>
          {c ? (
            <p>
              {kinds.find((x) => x[0] === c.kind)?.[1]} · {c.artifact} →{' '}
              {c.target === 'local' ? '本机交付目录' : c.target}
            </p>
          ) : (
            <p>配置交付文件和发布目标。新任务通过独立复核并签收后才可发布。</p>
          )}
          {c && <p>{c.condition}</p>}
          {p.liveRelease?.releaseNumber && <p>当前生效 v{p.liveRelease.releaseNumber}</p>}
          {r && (
            <>
              <p role="status">
                {r.releaseNumber && 'v' + r.releaseNumber + ' · '}
                {r.version?.slice(0, 12)} {locked ? phases[r.stage] + ' · ' : ''}
                {status}
              </p>
              {(r.error || r.message) && <p>{r.error || r.message}</p>}
              {!!r.events.length && (
                <details>
                  <summary>查看回执 · {r.events.length} 项</summary>
                  <small>{r.version}</small>
                  {r.events.map((e, i) => (
                    <p key={i}>
                      {phases[e.stage]} · {e.status === 'ok' ? '通过' : '未通过'} · {e.evidence}
                    </p>
                  ))}
                </details>
              )}
            </>
          )}
          <div className="group">
            {r?.state === 'ready' && action('releaseStart', '发布此版本')}
            {r?.state === 'unknown' && action('releaseCheck', '核对结果')}
            {locked && action('releasePause', r.state === 'paused' ? '继续发布' : '暂停发布')}
            {r?.state === 'live' && r.prior && c.rollback && action('releaseRollback', '回退至上一版')}
            {['paused', 'unknown'].includes(r?.state) && action('releaseDiscard', '停止本地推进')}
            {!locked && (
              <button type="button" className="textlink" onClick={() => edit(true)}>
                {c ? '修改发布设置' : '配置发布'}
              </button>
            )}
          </div>
        </>
      )}
    </details>
  )
}
