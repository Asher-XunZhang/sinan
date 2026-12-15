import { Copy } from './briefs'
import { Study } from './study'
import { DirectoryPicker } from './directory'
import { RelationshipForm, localDate, stamp } from './matrix'
import React, { useState } from 'react'
import { Building2, Landmark, Castle, Plus, Check, Send, FolderOpen } from 'lucide-react'
import { ActionForm, ConfirmButton, level, modeName, Modal, phases, fmt } from './common'
export function Forms({ dialog, open, close, o, projects, models, act, navigate, selectOrg }) {
  const { type, data } = dialog
  const edit = type === 'edit'
  const scopes = [...projects, ...(o.bindings || []).map((p) => ({ ...p, name: p.name + '（待绑定）' }))]
  const [draft, set] = useState(
    () =>
      ({
        create: { template: 'company', name: '' },
        rename: { name: o.name },
        book: {},
        edit: { ...data },
        add: { ...data, model: models[1]?.name || '', effort: 'medium', title: '', duty: '' },
        policy: { ...o.policy },
        project: {
          name: '',
          directory: '',
          goal: '',
          owner: 'auto',
          priority: 1,
          review: 'parent',
          interval: 0,
          write: false,
          ...data,
        },
        send: { kind: projects.length ? 'work' : 'audit', id: projects[0]?.id, goal: '', ...data },
      })[type],
  )
  const [busy, setBusy] = useState(false)
  const [browsing, browse] = useState(false)
  if (type === 'study') return <Study {...{ o, act, projects, navigate, close }} />
  if (browsing)
    return (
      <DirectoryPicker
        initial={draft.directory}
        close={() => browse(false)}
        select={({ path, name }) => {
          set({ ...draft, directory: path, name: draft.name.trim() ? draft.name : name.slice(0, 80) })
          browse(false)
        }}
      />
    )
  if (type === 'link') return <RelationshipForm {...{ o, projects: scopes, act, close, data }} />
  if (type === 'book') {
    const book = o.books?.[data.id]?.duty === data.duty ? o.books[data.id] : null
    const history = book?.history || []
    return (
      <Modal name={data.title + ' · 岗位手册'} close={close}>
        <div className="journal">
          <p>{data.duty}</p>
          <div className="facts">
            <span>
              <b>{book?.runs || 0}</b>参与任务
            </span>
            <span>
              <b>{history.filter((h) => h.reused).length}</b>近期复用
            </span>
            <span>
              <b>{book?.blocked || 0}</b>受阻步骤
            </span>
          </div>
          {history[0]?.next && (
            <div className="learning">
              <b>下次改进 · {phases[history[0].phase]}</b>
              <p>
                <Copy>{history[0].next}</Copy>
              </p>
            </div>
          )}
          <p className="subtle">
            每次按岗位和工作阶段复盘，保留最近 40
            个步骤。执行方法在两次不同任务中获技术复核认可后可跨项目复用，连续两次受阻会停用。
          </p>
          {!book?.methods.length && <p>完成任务后，角色会在这里积累可复用的方法。</p>}
          {book?.methods.map((m) => (
            <article key={m.id}>
              <div className="between">
                <small>
                  {phases[m.phase]} · 第 {m.version || 1} 版 · {m.candidate ? '待验证 · ' : ''}
                  {m.replacedBy
                    ? '已有新版'
                    : m.disabled
                      ? '已停用'
                      : m.crossProject
                        ? '跨项目通用'
                        : scopes.find((p) => p.id === m.project)?.name ||
                          (m.project === '@pending'
                            ? '首次试用时确定项目'
                            : m.project === '@organization'
                              ? '组织决策'
                              : '已移除的项目')}
                </small>
                <button
                  className="textlink"
                  disabled={!!m.replacedBy}
                  onClick={() => act({ type: 'method', id: data.id, method: m.id, disabled: !m.disabled })}
                >
                  {m.replacedBy ? '已归档' : m.disabled ? '恢复' : '停用'}
                </button>
              </div>
              <h3>
                <Copy>{m.when}</Copy>
              </h3>
              {m.reference && (
                <small title={m.reference.turn}>
                  来自「{m.reference.title}」 · {m.reference.turn.slice(-8)}
                </small>
              )}
              <p>
                <Copy>{m.how}</Copy>
              </p>
              <p>
                <b>验收</b>　<Copy>{m.verify}</Copy>
              </p>
              <small>
                {m.good} 次完成 · {m.bad} 次受阻 · {m.verified} 次复核认可
              </small>
            </article>
          ))}
          {history.length > 0 && (
            <details>
              <summary>复盘记录与反馈</summary>
              {history.map((row, i) => (
                <article key={i}>
                  <small>
                    {fmt(row.at)} · {phases[row.phase]} · {row.seconds} 秒 ·{' '}
                    {row.outcome === 'blocked' ? '受阻' : '完成'}
                    {row.reused ? ' · 复用已有方法' : ''}
                  </small>
                  {row.lesson && (
                    <p>
                      <b>本轮经验</b>　<Copy>{row.lesson}</Copy>
                    </p>
                  )}
                  {row.next && (
                    <p>
                      <b>下次改进</b>　<Copy>{row.next}</Copy>
                    </p>
                  )}
                  {row.revised && <small>已修订原有方法</small>}
                  {row.feedback && (
                    <p>
                      <Copy>{row.feedback}</Copy>
                    </p>
                  )}
                </article>
              ))}
            </details>
          )}
        </div>
      </Modal>
    )
  }
  const d = draft
  const setOne = (key, v) => set((old) => ({ ...old, [key]: v }))
  function field(key, caption, opts = {}) {
    return (
      <label>
        {caption}
        <input required value={d[key] || ''} onChange={(e) => setOne(key, e.target.value)} {...opts} />
      </label>
    )
  }
  function area(key, caption, placeholder) {
    return (
      <label>
        {caption}
        <textarea
          required
          rows="4"
          placeholder={placeholder}
          maxLength={key === 'duty' ? 2000 : 4000}
          value={d[key]}
          onChange={(e) => setOne(key, e.target.value)}
        />
      </label>
    )
  }
  function select(key, caption, options, converter = (x) => x) {
    return (
      <label>
        {caption}
        <select value={d[key]} onChange={(e) => setOne(key, converter(e.target.value))}>
          {options.map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </label>
    )
  }
  function checkbox(key, caption) {
    return (
      <label className="check">
        <input type="checkbox" checked={!!d[key]} onChange={(e) => setOne(key, e.target.checked)} />
        {caption}
      </label>
    )
  }
  const roles = o.roles.map((r) => [r.id, r.title])
  const titles = {
    create: '新建组织',
    rename: '修改组织名称',
    add: '新增角色',
    edit: '编辑角色',
    send: '交给 CEO',
    policy: '组织决策设置',
    project: d.id ? '项目设置' : '接入项目',
  }
  const levels = models.find((m) => m.name === d.model)?.levels || Object.keys(level).filter(Boolean)
  async function save() {
    if (busy) return
    setBusy(true)
    try {
      const action = {
        ...d,
        type:
          { create: 'createOrg', edit: 'role', add: 'role', send: d.kind === 'work' ? 'run' : 'audit' }[
            type
          ] || type,
      }
      const result = await act(action, type === 'send' ? '已交给 CEO' : '已保存')
      if (!result) return
      if (type === 'create') selectOrg(result)
      if (type === 'project') navigate('projects')
      if (type === 'send') navigate('office')
      close()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal name={titles[type]} close={close}>
      <ActionForm onSave={save}>
        {['create', 'rename'].includes(type) &&
          field('name', '组织名称', { autoFocus: true, placeholder: '输入名称', maxLength: 80 })}
        {type === 'create' && (
          <>
            <h4>初始架构</h4>
            <div className="templates">
              {[
                ['company', '公司', Building2, '研发、运营与产品'],
                ['government', '政府', Landmark, '政务、服务与监察'],
                ['dynasty', '王朝', Castle, '三省六部'],
                ['blank', '空白组织', Plus, '从 CEO 开始'],
              ].map(([id, title, Icon, desc]) => (
                <button
                  key={id}
                  type="button"
                  className={d.template === id ? 'selected' : ''}
                  onClick={() => setOne('template', id)}
                >
                  <Icon />
                  {title}
                  <small>{desc}</small>
                </button>
              ))}
            </div>
            <p>最高负责人履行 CEO 职责，统一接收目标并向你汇报。岗位和部门可继续调整。</p>
          </>
        )}
        {(edit || type === 'add') && (
          <>
            {field('title', '角色名称', { maxLength: 36, placeholder: '例如数据工程师 02' })}
            {area('duty', '职责', '角色负责什么，如何验收')}
            {edit && d.duty !== data.duty && (
              <p>职责变更后启用新的岗位手册。仅更换上级、模型或名称会保留当前手册。</p>
            )}
            {d.parent &&
              select(
                'parent',
                '直属上级',
                roles.filter(([id]) => id !== d.id),
              )}
            <div className="twocol">
              <label>
                模型 ID
                <input
                  list="models"
                  placeholder="Codex 默认"
                  value={d.model}
                  onChange={(e) => {
                    const model = e.target.value
                    const info = models.find((x) => x.name === model)
                    set({ ...d, model, effort: info && !info.levels.includes(d.effort) ? '' : d.effort })
                  }}
                />
                <datalist id="models">
                  {models.map((m) => (
                    <option key={m.name} value={m.name} />
                  ))}
                </datalist>
              </label>
              {select(
                'effort',
                '推理档位',
                ['', ...levels].map((x) => [x, level[x] || x]),
              )}
            </div>
            {d.parent && (
              <>
                {checkbox('voter', '参与组织决策，每人一票')}
                {checkbox('pinned', '锁定该角色，禁止自动调整或撤换')}
              </>
            )}
          </>
        )}
        {type === 'project' && (
          <>
            {!d.id && o.bindings?.length > 0 && (
              <label>
                沿用导入的项目分工
                <select
                  value={d.binding || ''}
                  onChange={(e) => {
                    const binding = o.bindings.find((x) => x.id === e.target.value)
                    set({
                      ...d,
                      binding: binding?.id,
                      name: binding?.name || '',
                      manager: binding?.manager || null,
                      priority: binding?.priority ?? 1,
                      owner: binding?.owner || 'auto',
                      review: binding?.review || 'parent',
                      shared: binding?.shared ?? true,
                      members: undefined,
                    })
                  }}
                >
                  <option value="">新项目</option>
                  {o.bindings.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <small>绑定后才会使用该项目的专属方法。请重新确认目标和权限。</small>
              </label>
            )}
            {field('name', '项目名称', { placeholder: '项目名' })}
            <div className="directory-field">
              {field('directory', '项目目录', {
                placeholder: '选择目录或输入本机绝对路径',
                readOnly: !!d.id,
              })}
              {!d.id && (
                <button type="button" className="btn" onClick={() => browse(true)}>
                  <FolderOpen />
                  选择目录
                </button>
              )}
            </div>
            {area('goal', '长期维护目标', '每轮都应检查什么，哪些变更允许自动执行')}
            {d.manager || d.owner !== 'auto' ? (
              <div className="learning">
                <b>沿用旧项目的指定分工</b>
                <p>切换后由 CEO 接收目标，各部门逐级派工，保留已有协作线。</p>
                <button
                  type="button"
                  className="textlink"
                  onClick={() => set({ ...d, owner: 'auto', manager: null, shared: true })}
                >
                  切换为逐级派工
                </button>
              </div>
            ) : (
              <div className="learning">
                <b>CEO 逐级派工</b>
                <p>
                  各级负责人自行拆分，独立分支并行执行，依赖项等待上游交付。各部门逐级验收，由 CEO 汇报。
                </p>
              </div>
            )}
            <div className="twocol">
              {select(
                'priority',
                '项目优先级',
                [
                  [0, '低'],
                  [1, '普通'],
                  [2, '高'],
                ],
                Number,
              )}
              {select('review', '技术复核人', [
                ['parent', '执行人的直属上级'],
                ['none', '仅按关系复核'],
                ...roles.filter(([id]) => id !== d.manager && id !== d.owner),
              ])}
            </div>
            {select(
              'interval',
              '定期维护',
              [...new Set([0, 60, 360, 1440, 10080, d.interval])].map((x) => [
                x,
                { 0: '仅手动', 60: '每小时', 360: '每 6 小时', 1440: '每天', 10080: '每周' }[x] ||
                  x + ' 分钟',
              ]),
              Number,
            )}
            {checkbox('write', '允许执行角色修改项目文件')}
            <p>
              {d.write ? '执行阶段使用 workspace-write，复核和汇报阶段只读。' : '当前仅允许检查和汇报。'}
              {d.interval > 0 ? '保存一个周期后开始，服务需保持运行。' : ''}
            </p>
          </>
        )}
        {type === 'policy' && (
          <>
            {select('mode', '定期复盘后的处理方式', Object.entries(modeName))}
            <label>
              每完成多少项任务复盘一次
              <input
                type="number"
                min="1"
                max="100"
                required
                value={d.every}
                onChange={(e) => setOne('every', Number(e.target.value))}
              />
            </label>
            <p>
              当前决策者为{' '}
              {o.roles
                .filter((r) => r.voter)
                .map((x) => x.title)
                .join('、') || '无'}
              。编辑角色可增减席位。
            </p>
            <p>
              一人拟案，其余成员独立表决。至少两人赞成且超过半数才通过。自动执行可调整岗位、人数、模型、上下级和协作关系，CEO
              和锁定角色保留原配置。关闭后仍可手动发起讨论。
            </p>
          </>
        )}
        {type === 'send' && (
          <>
            <div className="switch">
              {[
                ['work', '项目任务'],
                ['audit', '组织讨论'],
              ].map(([id, t]) => (
                <button
                  key={id}
                  type="button"
                  className={d.kind === id ? 'selected' : ''}
                  onClick={() => setOne('kind', id)}
                >
                  {t}
                </button>
              ))}
            </div>
            {d.kind === 'work' ? (
              projects.length ? (
                <>
                  {select(
                    'id',
                    '项目',
                    projects.map((p) => [p.id, p.name]),
                  )}
                  {area('goal', '本轮目标', '你希望 CEO 交付什么结果？')}
                  <div className="twocol">
                    {select(
                      'priority',
                      '任务优先级',
                      [
                        ['', '沿用项目设置'],
                        ['2', '高'],
                        ['1', '普通'],
                        ['0', '低'],
                      ],
                      (v) => (v === '' ? undefined : Number(v)),
                    )}
                    <label>
                      截止时间（可选）
                      <input
                        type="datetime-local"
                        value={localDate(d.deadline)}
                        onChange={(e) => setOne('deadline', stamp(e.target.value))}
                      />
                    </label>
                  </div>
                  {checkbox('blocking', '本任务正在阻塞其他工作')}
                  <p>
                    项目当前
                    {projects.find((x) => x.id === d.id)?.write ? '允许修改文件' : '只读'}。
                  </p>
                </>
              ) : (
                <button type="button" className="btn" onClick={() => open('project')}>
                  <Plus />
                  先接入项目
                </button>
              )
            ) : (
              <>
                {area('goal', '讨论目标', '例如，评估项目进度和现有分工，决定是否需要增设部门或调整人手。')}
                <p>
                  决策成员共同审议，由 CEO 汇报。
                  {o.policy.mode === 'auto' ? '通过的方案会自动执行。' : '通过的方案将作为建议保留。'}
                </p>
              </>
            )}
          </>
        )}
        <div className="actions">
          {edit && d.parent && (
            <ConfirmButton
              className="danger"
              question={'移除角色「' + d.title + '」？'}
              onConfirm={async () => {
                if (await act({ type: 'removeRole', id: d.id })) close()
              }}
            >
              移除角色
            </ConfirmButton>
          )}
          <button type="button" className="btn" onClick={close}>
            取消
          </button>
          <button
            type="submit"
            className="btn primary"
            disabled={busy || (type === 'send' && d.kind === 'work' && !projects.length)}
          >
            {type === 'send' ? (
              <>
                <Send />
                交给 CEO
              </>
            ) : (
              <>
                <Check />
                保存
              </>
            )}
          </button>
        </div>
      </ActionForm>
    </Modal>
  )
}
