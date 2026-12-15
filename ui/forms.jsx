import { Copy } from './briefs'
import { Study } from './study'
import { DirectoryPicker } from './directory'
import { RelationshipForm, localDate, stamp } from './matrix'
import React, { useState } from 'react'
import { Check, Send, FolderOpen } from 'lucide-react'
import { Create } from './create'
import { ActionForm, level, modeName, Modal, phases, fmt } from './common'
export function Forms({
  dialog,
  open,
  close,
  o,
  projects,
  jobs,
  events,
  onlyOrg,
  models,
  act,
  navigate,
  selectOrg,
  notify,
}) {
  const { type, data } = dialog
  const edit = type === 'edit'
  const scopes = [...projects, ...(o.bindings || []).map((p) => ({ ...p, name: p.name + '（待绑定）' }))]
  const [draft, set] = useState(
    () =>
      ({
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
  if (type === 'create')
    return <Create initial={data.initial} {...{ o, models, act, close, selectOrg, notify }} />
  if (type === 'export')
    return (
      <Modal name={'导出「' + o.name + '」'} close={close}>
        <div className="templates">
          {[
            ['template', '组织模板 YAML', '角色、职责、权限和长期通用关系'],
            ['yaml', '组织与手册 YAML', '含布局、岗位方法和项目分工'],
            ['json', '组织与手册 JSON', '供旧版司南使用'],
          ].map(([output, title, hint]) => (
            <button
              type="button"
              key={output}
              aria-label={title}
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await data.save(output)
                } finally {
                  setBusy(false)
                }
              }}
            >
              {title}
              <small>{hint}</small>
            </button>
          ))}
        </div>
        <p>文件保存到本机下载目录。项目路径、会话和任务历史不会导出。分享前请检查职责和手册正文。</p>
      </Modal>
    )
  if (type === 'removeRole') {
    const parent = o.roles.find((r) => r.id === data.parent)
    const children = o.roles.filter((r) => r.parent === data.id)
    const affected = o.links.filter((l) => l.source === data.id || l.target === data.id).length
    const project = scopes.find((p) => [p.review, p.manager, p.owner].includes(data.id))
    const blocked =
      dialog.rev !== o.rev || !parent
        ? '组织已更新，请重新选择角色。'
        : project
          ? '请先在「' + project.name + '」中移交该角色的项目分工。'
          : data.voter && o.policy.mode !== 'off' && o.roles.filter((r) => r.voter).length <= 2
            ? '组织复盘至少需要两名决策成员，请先增补或关闭定期复盘。'
            : ''
    return (
      <Modal name={'删除角色「' + data.title + '」？'} close={close}>
        <div className="journal">
          {blocked ? (
            <p>{blocked}</p>
          ) : (
            <>
              {children.length > 0 && (
                <p>
                  {children.map((r) => r.title).join('、')} 将直接向「{parent.title}」汇报。
                </p>
              )}
              {affected > 0 && <p>同时解除与该角色有关的 {affected} 条关联关系。</p>}
              <p>任务历史会保留。下次更改组织配置前，可在「组织决议」撤销删除。</p>
            </>
          )}
          <div className="actions">
            <button className="btn" autoFocus onClick={close}>
              {blocked ? '知道了' : '取消'}
            </button>
            {!blocked && (
              <button
                className="btn destructive"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  if (await act({ type, id: data.id }, '已删除角色')) close()
                  else setBusy(false)
                }}
              >
                确认删除
              </button>
            )}
          </div>
        </div>
      </Modal>
    )
  }
  if (type === 'removeOrg') {
    const blocked = onlyOrg
      ? '至少要保留一个组织。请先新建或导入另一个组织。'
      : [o, ...jobs].some((x) => x.dialogue?.some((m) => m.status === 'thinking'))
        ? '请先等角色回复，或停止生成。'
        : jobs.some((j) => ['queued', 'running', 'stopping', 'interrupted'].includes(j.status))
          ? '还有任务未结束。请先在 CEO 办公室处理排队、执行中或中断的任务。'
          : dialog.rev !== o.rev
            ? '组织已更新。请关闭窗口，重新核对后再删除。'
            : ''
    async function remove() {
      setBusy(true)
      const next = await act({ type, confirmName: o.name }, '已删除「' + o.name + '」')
      if (next) selectOrg(next)
      else setBusy(false)
    }
    return (
      <Modal name="删除当前组织" close={close}>
        <div className="journal">
          <p>
            <strong>「{o.name}」</strong>
          </p>
          {blocked ? (
            <p>{blocked}</p>
          ) : (
            <>
              <p>
                将永久删除 {o.roles.length} 个角色及其手册、{projects.length} 个项目的配置、{jobs.length}{' '}
                条任务记录、{events.length} 条组织决议和操作记录，以及组织内的角色对话。
              </p>
              <p>项目文件和已导出的组织包会保留。删除后无法撤销。</p>
            </>
          )}
          <div className="actions">
            <button className="btn" autoFocus onClick={close}>
              {blocked ? '知道了' : '取消'}
            </button>
            {!blocked && (
              <button className="btn destructive" disabled={busy} onClick={remove}>
                确认删除
              </button>
            )}
          </div>
        </div>
      </Modal>
    )
  }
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
            新方法先试用。有成功记录的旧版会保留到新版在两项后续任务中通过验证。执行方法须在两项任务中经其他角色复核认可，才能跨项目使用。
            {!data.parent && '最高负责人自行维护派工、验收和汇报的通用方法。'}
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
                              ? data.parent
                                ? '组织决策'
                                : '负责人通用'
                              : '已移除的项目')}
                </small>
                {data.parent && (
                  <button
                    className="textlink"
                    disabled={!!m.replacedBy}
                    onClick={() =>
                      act({ type: 'method', id: data.id, method: m.id, disabled: !m.disabled })
                    }
                  >
                    {m.replacedBy ? '已归档' : m.disabled ? '恢复' : '停用'}
                  </button>
                )}
              </div>
              <h3>
                <Copy>{m.when}</Copy>
              </h3>
              {m.avoid && (
                <p>
                  <b>不适用</b>　<Copy>{m.avoid}</Copy>
                </p>
              )}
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
                {m.good} 次通过 · {m.bad} 次受阻 · {m.verified} 次复核认可通用
                {m.candidate && m.previous && m.trialPasses === 1 ? ' · 正在等待第二次验证' : ''}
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
                    {row.blockedBy === 'environment'
                      ? ' · 运行环境受限'
                      : row.blockedBy === 'dependency'
                        ? ' · 缺少外部依赖'
                        : ''}
                    {row.rework ? ' · 曾返工' : ''}
                    {row.grade
                      ? ' · 复用' + { passed: '通过', failed: '受阻', unconfirmed: '待验证' }[row.grade]
                      : row.reused
                        ? ' · 复用已有方法'
                        : ''}
                    {row.tokens ? ' · ' + row.tokens.toLocaleString() + ' tokens' : ''}
                    {row.model ? ' · ' + row.model : ''}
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
                  {row.revised && <small>已提出修订版</small>}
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
        type: { edit: 'role', add: 'role', send: d.kind === 'work' ? 'run' : 'audit' }[type] || type,
      }
      const result = await act(action, type === 'send' ? '已交给 CEO' : '已保存')
      if (!result) return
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
        {type === 'rename' &&
          field('name', '组织名称', { autoFocus: true, placeholder: '输入名称', maxLength: 80 })}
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
                roles.filter(
                  ([id]) => id !== d.id && (!edit || o.roles.find((r) => r.id === id).rank < data.rank),
                ),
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
                {checkbox('canManageOrg', '管理组织架构，可直接增设、合并岗位和调整上下级')}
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
            <button type="button" className="danger" onClick={() => open('removeRole', data)}>
              删除角色
            </button>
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
