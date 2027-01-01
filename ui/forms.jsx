import { ProjectPreferences } from './releases'
import { TopicSettings } from './topics'
import { wouldCycle } from '../plugins/codex-council/lib/relations.mjs'
import { departmentName } from '../plugins/codex-council/lib/relations.mjs'
import { Handbook, Share } from './handbook'
import { sourceLabel } from './agent-picker'
import { supports, agentName } from '../plugins/codex-council/lib/agents.mjs'
import { AgentPicker } from './agent-picker'
import { Picker, ModelInput } from './picker'
import { Settings } from './settings'
import { Copy } from './briefs'
import { portablePolicy, timingNames } from '../plugins/codex-council/lib/cadence.mjs'
import { Study } from './study'
import { DirectoryPicker } from './directory'
import { RelationshipForm, localDate, stamp } from './matrix'
import React, { useState } from 'react'
import { Check, Send, FolderOpen, Plus } from 'lucide-react'
import { Create } from './create'
import { RoleOptions } from './permissions'
import { Batch, DeleteOrganizations } from './batch'
import { YamlEditor } from './yaml'
import { ActionForm, level, modeName, Modal, phases, fmt } from './common'
const intervals = [
  [0, '仅手动'],
  [60, '每小时'],
  [360, '每 6 小时'],
  [1440, '每天'],
  [10080, '每周'],
]
const units = [
  [1, '分钟'],
  [60, '小时'],
  [1440, '天'],
]

// Only minutes cross the project boundary. Keep the user's unit and draft
// while editing, even when a custom amount happens to match a preset.
function MaintenanceInterval({ value, change }) {
  const [custom, setCustom] = useState(() => !intervals.some(([minutes]) => minutes === value))
  const [unit, setUnit] = useState(() =>
    !value || value % 60 === 0 ? (value && value % 1440 === 0 ? 1440 : 60) : 1,
  )
  const [amount, setAmount] = useState(() => (value ? String(value / unit) : ''))
  const min = Math.ceil(15 / unit)
  const max = Math.floor(525600 / unit)
  function update(text, scale) {
    setAmount(text)
    setUnit(scale)
    const count = Number(text)
    const minutes = count * scale
    change(Number.isSafeInteger(count) && minutes >= 15 && minutes <= 525600 ? minutes : null)
  }
  return (
    <>
      <label>
        定期维护
        <Picker
          label="定期维护"
          value={custom ? 'custom' : value}
          options={[...intervals, ['custom', '自定义周期']]}
          onChange={(key) => {
            setCustom(key === 'custom')
            if (key === 'custom') update(amount, unit)
            else change(Number(key))
          }}
        />
      </label>
      {custom && (
        <div>
          <div className="twocol">
            <label>
              间隔数值
              <input
                type="number"
                inputMode="numeric"
                required
                min={min}
                max={max}
                step="1"
                placeholder={min + ' 至 ' + max}
                value={amount}
                onChange={(e) => update(e.target.value, unit)}
              />
            </label>
            <label>
              周期单位
              <Picker
                label="周期单位"
                options={units}
                value={unit}
                onChange={(v) => update(amount, Number(v))}
              />
            </label>
          </div>
          <small role="status">
            {value == null
              ? '请输入 ' + min + ' 至 ' + max + ' 之间的整数'
              : '每 ' +
                Number(amount) +
                ' ' +
                units.find(([n]) => n === unit)[1] +
                '运行一次' +
                (value < 1440 && 1440 % value === 0 ? '，每天 ' + 1440 / value + ' 次' : '')}
          </small>
        </div>
      )}
    </>
  )
}

export function Forms({
  dialog,
  open,
  close,
  o,
  projects,
  jobs,
  events,
  state,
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
        policy: {
          timing: 'fixed',
          ...portablePolicy(o),
          decider:
            o.roles.find((r) => r.voter && r.id === o.policy.decider)?.id ||
            o.roles.find((r) => r.voter)?.id ||
            '',
        },
        project: {
          name: '',
          directory: '',
          goal: '',
          owner: 'auto',
          priority: 1,
          review: 'adaptive',
          interval: 0,
          write: false,
          ...data,
          network: data?.network ?? 'inherit',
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
      <YamlEditor
        {...{ o, models, act, close, open, notify }}
        targets={data.targets}
        importBundle={data.importBundle}
      />
    )
  if (type === 'batch')
    return (
      <Batch
        {...{ o, jobs, events, act, close, data }}
        projects={data.group === 'graph' ? scopes : projects}
      />
    )
  if (type === 'removeOrgs')
    return <DeleteOrganizations {...{ state, o, act, close, selectOrg }} targets={data.targets} />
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
      <Modal size="small" name={'删除角色「' + data.title + '」？'} close={close}>
        <div className="journal">
          <div className="dialog-fields">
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
          </div>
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
  if (type === 'settings') return <Settings {...{ o, state, jobs, projects, open, act, notify, close }} />
  if (type === 'study' || type === 'takeover')
    return (
      <Study
        takingOver={type === 'takeover'}
        authorize={data.authorize}
        source={data.source}
        initial={data.previous}
        {...{ o, act, projects, navigate, close }}
      />
    )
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
          <Handbook o={o} role={data} book={book} projects={projects} jobs={jobs} act={act} />
          {history[0]?.next && (
            <div className="learning">
              <b>下次改进 · {phases[history[0].phase]}</b>
              <p>
                <Copy>{history[0].next}</Copy>
              </p>
            </div>
          )}
          <h3>岗位技能 · Skill</h3>
          <p className="subtle">
            新方法先试用。有成功记录的旧版会保留到新版在两项后续任务中通过验证。跨项目只试用提炼稿。经授权后，目标项目需要独立复核，原始记录留在来源项目。
            {!data.parent && '最高负责人自行维护派工、指令响应、验收和汇报的通用方法。'}
          </p>
          {!book?.methods.length && <p>完成任务后，角色会在这里积累可复用的方法。</p>}
          {data.parent && book?.methods.length > 1 && (
            <button className="btn" onClick={() => open('batch', { group: 'book', actor: data.id })}>
              多选
            </button>
          )}
          {book?.methods.map((m) => (
            <article key={m.id}>
              <div className="between">
                <small>
                  {phases[m.phase]} · 第 {m.version || 1} 版 · {m.candidate ? '待验证 · ' : ''}
                  {m.replacedBy
                    ? '已有新版'
                    : m.disabled
                      ? '已停用'
                      : Object.values(m.share?.targets || {}).some((x) => x.state === 'active')
                        ? '按项目共享'
                        : scopes.find((p) => p.id === m.project)?.name ||
                          (m.project === '@pending'
                            ? '未绑定项目 · 不参与召回'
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
                  {sourceLabel(m.reference.thread)} · 来自「{m.reference.title}」 ·{' '}
                  {String(m.reference.turn).slice(-8)}
                </small>
              )}
              <p>
                <Copy>{m.how}</Copy>
              </p>
              <p>
                <b>验收</b>　<Copy>{m.verify}</Copy>
              </p>
              <small>
                {m.good} 次通过 · {m.bad} 次受阻 · {m.verified} 次复核认可迁移潜力
                {m.candidate && m.previous && m.trialPasses === 1 ? ' · 正在等待第二次验证' : ''}
              </small>
              <Share role={data} m={m} projects={projects} act={act} />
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
                    {row.local && ' · 按验收结果记录'}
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
                  {row.economy && (
                    <p>
                      <b>用量复盘</b>　
                      {row.economy.baseline
                        ? '近期同阶段中位数 ' +
                          row.economy.baseline.toLocaleString() +
                          ' tokens（' +
                          row.economy.samples +
                          ' 项）。'
                        : '暂无可比记录。'}
                      {row.economy.next}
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
        <Picker
          label={caption}
          value={d[key]}
          options={options}
          onChange={(v) => setOne(key, converter(v))}
        />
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
    send: d.kind === 'work' ? '从头运行' : '发起讨论',
    policy: '组织决策设置',
    project: d.id ? '项目设置' : '接入项目',
  }
  const chief = edit && !data.parent
  const levels = models.find((m) => m.name === d.model)?.levels || Object.keys(level).filter(Boolean)
  async function save() {
    if (busy || (type === 'project' && d.interval == null)) return
    setBusy(true)
    try {
      const action = chief
        ? {
            type: 'executiveModel',
            id: data.id,
            title: d.title,
            agent: d.agent,
            model: d.model,
            effort: d.effort,
            canManageRules: d.canManageRules,
          }
        : {
            ...d,
            type: { edit: 'role', add: 'role', send: d.kind === 'work' ? 'run' : 'audit' }[type] || type,
          }
      const result = await act(action, type === 'send' ? '已提交' : '已保存')
      if (!result) return
      if (type === 'project') navigate('projects')
      if (type === 'send') navigate('office', result)
      close()
    } finally {
      setBusy(false)
    }
  }
  const form = (
      <ActionForm onSave={save}>
        <div className="dialog-fields">
          {type === 'rename' &&
            field('name', '组织名称', { autoFocus: true, placeholder: '输入名称', maxLength: 80 })}
          {(edit || type === 'add') && (
            <>
              {field('title', '角色名称', {
                maxLength: 36,
                placeholder: chief ? '例如总负责人' : '例如数据工程师 02',
              })}
              {chief ? (
                <p>改名会保留岗位手册和汇报关系。新模型和推理档位用于后续任务。</p>
              ) : (
                area('duty', '职责', '角色负责什么，如何验收')
              )}
              {edit &&
                !chief &&
                (d.department || o.roles.some((r) => r.parent === d.id)) &&
                field('department', '部门名称（选填）', {
                  required: false,
                  maxLength: 36,
                  placeholder: departmentName({ title: d.title }),
                })}
              {edit && d.duty !== data.duty && (
                <p>职责变更后启用新的岗位手册。仅更换上级、模型或名称会保留当前手册。</p>
              )}
              {d.parent &&
                select(
                  'parent',
                  '直属上级',
                  roles.filter(([id]) => id !== d.id && (!edit || !wouldCycle(o.roles, id, d.id))),
                )}
              {!chief && (
                <label>
                  每个项目的同岗并发上限
                  <input
                    type="number"
                    inputMode="numeric"
                    min="1"
                    step="1"
                    placeholder="不限"
                    value={d.instanceLimit || ''}
                    onChange={(e) =>
                      set({ ...d, instanceLimit: e.target.value === '' ? 0 : e.target.valueAsNumber })
                    }
                  />
                  <small>留空不限。填写 1 时，每个项目内该岗位串行，项目之间仍可并行。</small>
                </label>
              )}
              <AgentPicker agent={d.agent} onChange={(patch) => set({ ...d, ...patch })} />
              {supports(d, 'model') && (
                <div className="twocol">
                  <label>
                    模型 ID
                    <ModelInput
                      models={models}
                      placeholder={agentName(d.agent) + ' 默认'}
                      value={d.model}
                      onChange={(model) => {
                        const info = models.find((x) => x.name === model)
                        set({ ...d, model, effort: info && !info.levels.includes(d.effort) ? '' : d.effort })
                      }}
                    />
                  </label>
                  {select(
                    'effort',
                    '推理档位',
                    ['', ...levels].map((x) => [x, level[x] || x]),
                  )}
                </div>
              )}
              <RoleOptions role={d} update={setOne} />
            </>
          )}
          {type === 'project' && (
            <>
              {!d.id && o.bindings?.length > 0 && (
                <label>
                  沿用导入的项目分工
                  <Picker
                    label="沿用导入的项目分工"
                    value={d.binding || ''}
                    options={[['', '新项目'], ...o.bindings.map((p) => [p.id, p.name])]}
                    onChange={(id) => {
                      const binding = o.bindings.find((x) => x.id === id)
                      set({
                        ...d,
                        binding: binding?.id,
                        name: binding?.name || '',
                        manager: binding?.manager || null,
                        priority: binding?.priority ?? 1,
                        owner: binding?.owner || 'auto',
                        review: binding?.review || 'adaptive',
                        shared: binding?.shared ?? true,
                        members: undefined,
                      })
                    }}
                  />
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
              {!d.id && <small>接入后，可在「项目设置」中配置发布和版本递增。</small>}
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
                {select('review', '技术复核', [
                  ['adaptive', '由组织按任务安排'],
                  ['parent', '执行人的直属上级'],
                  ['none', '仅按关系复核'],
                  ...roles.filter(([id]) => id !== d.manager && id !== d.owner),
                ])}
              </div>
              {d.review === 'adaptive' && (
                <p>
                  负责人选择独立复核人，保留必审和审计。直接指派时可能增加一次只读选人。返工不设固定次数，有新证据可继续修正。重复失败时由负责人判断是否换方法。持续缺人会纳入组织复盘。
                </p>
              )}
              <TopicSettings project={d} roles={o.roles} onChange={(v) => setOne('topics', v)} />
              <MaintenanceInterval value={d.interval} change={(v) => setOne('interval', v)} />
              {select('network', '项目联网', [
                ['inherit', '跟随司南默认 · ' + (state.settings?.network ? '开启' : '关闭')],
                ['on', '开启'],
                ['off', '关闭'],
              ])}
              {checkbox('write', '允许执行角色修改项目文件')}
              <p>
                {d.write ? '执行阶段使用 workspace-write，复核和汇报阶段只读。' : '当前仅允许检查和汇报。'}
                {d.interval > 0 &&
                  (d.paused ? '周期已暂停，恢复后开始计时。' : '保存后按新间隔计时，服务需保持运行。')}
              </p>
            </>
          )}
          {type === 'policy' && (
            <>
              {select('mode', '定期复盘后的处理方式', Object.entries(modeName))}
              {d.mode !== 'off' && select('timing', '复盘时机', Object.entries(timingNames))}
              {d.mode !== 'off' &&
                d.timing === 'named' &&
                select(
                  'decider',
                  '指定决策者',
                  o.roles.filter((r) => r.voter).map((r) => [r.id, r.title]),
                )}
              {d.mode !== 'off' && d.timing !== 'fixed' && (
                <p>
                  {
                    {
                      chief: '最高负责人在任务汇报时判断，无需额外调用。',
                      rotation: '决策者轮流判断。轮值成员没有岗位复盘轮次时，会额外调用一次模型。',
                      named: '指定成员在岗位复盘时判断。没有参与时，由最高负责人在汇报时代判。',
                    }[d.timing]
                  }
                  根据任务内容、交接与返工情况决定本轮累计多少项后复盘，可提前或延后，最多 100 项。
                </p>
              )}
              {d.mode !== 'off' && (
                <label>
                  {d.timing === 'fixed' ? '每完成多少项任务复盘一次' : '无法判断时，每多少项任务复盘一次'}
                  <input
                    type="number"
                    min="1"
                    max="100"
                    required
                    value={d.every}
                    onChange={(e) => setOne('every', Number(e.target.value))}
                  />
                </label>
              )}
              {d.mode === 'off' && <p>已关闭定期组织复盘。仍可手动复盘，岗位学习不受影响。</p>}
              <p>
                当前决策者为{' '}
                {o.roles
                  .filter((r) => r.voter)
                  .map((x) => x.title)
                  .join('、') || '无'}
                。编辑角色可增减席位。
              </p>
              {d.mode !== 'off' && (
                <p>
                  组织调整须至少两人赞成且超过半数。
                  {o.autoStructure === false
                    ? '已关闭自动调整架构。即使选择自动执行，方案也会保留到你手动采纳。'
                    : d.mode === 'auto'
                      ? '通过后自动调整岗位、人数、模型、上下级和协作关系，也可按项目限次试验分工。CEO 和锁定角色保留原配置。'
                      : '通过后由你确认是否执行。'}
                  岗位学习无需表决。
                </p>
              )}
            </>
          )}
          {type === 'send' && (
            <>
              {d.kind === 'work' ? (
                projects.length ? (
                  <>
                    {select(
                      'id',
                      '项目',
                      projects.map((p) => [p.id, p.name]),
                    )}
                    <p className="muted">
                      按本轮目标新建任务，保留项目文件。要沿用上次有效的交付，请回原任务选择「从断点继续」。
                    </p>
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
                    {checkbox('blocking', '有其他工作在等这项结果')}
                    <small>勾选后排队加 25 分，不会暂停其他工作。</small>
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
                    {o.autoStructure !== false && o.policy.mode === 'auto'
                      ? '通过的方案会自动执行。'
                      : '通过的方案将作为建议保留。'}
                  </p>
                </>
              )}
            </>
          )}
        </div>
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
            disabled={
              busy ||
              (type === 'project' && d.interval == null) ||
              (type === 'send' && d.kind === 'work' && !projects.length)
            }
          >
            {type === 'send' ? (
              <>
                <Send />
                {d.kind === 'work' ? '从头运行' : '发起讨论'}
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
  )
  const current = type === 'project' && d.id && projects.find((p) => p.id === d.id)
  return (
    <Modal size={type === 'rename' ? 'small' : 'regular'} name={titles[type]} close={close}>
      {current ? (
        <ProjectPreferences project={current} {...{ act, projects, jobs, busy }}>
          {form}
        </ProjectPreferences>
      ) : form}
    </Modal>
  )
}
