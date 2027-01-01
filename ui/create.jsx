import { supports } from '../plugins/codex-council/lib/agents.mjs'
import { AgentPicker } from './agent-picker'
import { editorNames, interval } from '../plugins/codex-council/lib/prompt-sections.mjs'
import { Picker, ModelInput } from './picker'
import React, { useRef, useState } from 'react'
import { timingNames } from '../plugins/codex-council/lib/cadence.mjs'
import { stringify } from 'yaml'
import { Building2, Landmark, Castle, Shield, Plus, Upload, Check, Trash2, Code } from 'lucide-react'
import { blueprint } from '../plugins/codex-council/lib/blueprint.mjs'
import { YamlEditor, readYaml, readTemplate } from './yaml'
import { RoleOptions } from './permissions'
import { ActionForm, Modal, level, modeName } from './common'

const options = [
  ['company', '公司', Building2, '研发、运营与产品'],
  ['government', '政府', Landmark, '政务、服务与监察'],
  ['dynasty', '王朝', Castle, '三省六部'],
  ['military', '军队', Shield, '指挥、训练与保障'],
  ['blank', '空白组织', Plus, '自定义角色和分工'],
]
// Keep references stable while a title is being edited.
function draft({ roles, policy, links }) {
  const index = new Map(roles.map((r, i) => [r.title, i]))
  return {
    roles: roles.map((r) => ({ ...r, parent: index.get(r.parent) ?? null })),
    policy,
    links: links.map((l) => ({ ...l, source: index.get(l.source), target: index.get(l.target) })),
  }
}
function documentFor({ roles, links, policy }, name) {
  const title = (i) => (i === null ? null : roles[i].title.trim())
  return {
    version: 1,
    ...(name.trim() ? { name: name.trim() } : {}),
    roles: roles.map((r) => ({ ...r, parent: title(r.parent) })),
    policy,
    links: links.map((l) => ({ ...l, source: title(l.source), target: title(l.target) })),
  }
}
export function Create({ o, models, act, close, selectOrg, notify, initial }) {
  const [specialist, enable] = useState(false)
  const [name, setName] = useState(initial?.name || ''),
    [template, choose] = useState(initial ? 'blank' : 'company')
  const [data, update] = useState(() =>
    initial
      ? draft(initial)
      : draft({
          roles: [{ title: '首席执行官', duty: '负责项目分工与验收。', parent: null }],
          policy: { mode: 'off', every: 5 },
          links: [],
        }),
  )
  const [index, pick] = useState(initial ? initial.roles.findIndex((r) => !r.parent) : 0),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const picker = useRef()
  const [editor, show] = useState(null)
  const [saved, retain] = useState(null)
  function useDefinition(result, source, backup) {
    const next = draft(result)
    const nextName = result.name || name
    update(next)
    pick(result.roles.findIndex((r) => r.parent === null))
    setName(nextName)
    choose('blank')
    retain({ source, data: next, name: nextName, backup })
    fail('')
    show(null)
  }
  const { roles, links, policy } = data,
    role = roles[index]
  const label = (r, i) => r.title.trim() || '角色 ' + (i + 1)
  function edit(props) {
    const nextPolicy =
      policy.timing === 'named' && policy.decider === role.title && props.title !== undefined
        ? { ...policy, decider: props.title }
        : policy
    update({
      ...data,
      policy: nextPolicy,
      roles: roles.map((r, i) => (i === index ? { ...r, ...props } : r)),
    })
    fail('')
  }
  function add() {
    update({ ...data, roles: [...roles, { title: '', duty: '', parent: index }] })
    pick(roles.length)
    fail('')
  }
  function remove() {
    if (
      roles.some((r) => r.parent === index) ||
      links.some((l) => l.source === index || l.target === index)
    )
      return fail('请先调整下属的直属上级，或在 YAML 中移除关联关系。')
    const shift = (n) => (n > index ? n - 1 : n)
    update({
      ...data,
      ...(policy.timing === 'named' && policy.decider === role.title
        ? { policy: { mode: policy.mode, every: policy.every, timing: 'chief' } }
        : {}),
      roles: roles.filter((_, i) => i !== index).map((r) => ({ ...r, parent: shift(r.parent) })),
      links: links.map((l) => ({ ...l, source: shift(l.source), target: shift(l.target) })),
    })
    pick(shift(role.parent))
    fail('')
  }
  async function load(file) {
    if (!file) return
    wait(true)
    try {
      if (file.size > 2 * 1024 * 1024) throw Error('请使用不超过 2 MB 的 YAML 文件。')
      const source = await file.text()
      const result = readTemplate(readYaml(source), models)
      useDefinition(
        { ...result, name: name.trim() || result.name },
        name.trim() && name.trim() !== result.name ? undefined : source,
      )
      notify('已载入 ' + result.roles.length + ' 个角色。核对后点「保存」创建组织。')
    } catch (e) {
      fail('未导入。' + e.message)
    } finally {
      wait(false)
    }
  }
  if (editor)
    return (
      <YamlEditor {...{ o, models, notify, ...editor }} close={() => show(null)} onUse={useDefinition} />
    )
  async function save() {
    if (busy) return
    wait(true)
    try {
      const custom = template === 'blank' ? blueprint(documentFor(data, name), models) : undefined
      const id = await act(
        {
          type: 'createOrg',
          template,
          name,
          definition: custom,
          specialist,
        },
        '已创建「' + name.trim() + '」',
      )
      if (id) {
        selectOrg(id)
        close()
      }
    } catch (e) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  const levels = models.find((m) => m.name === role.model)?.levels || Object.keys(level).filter(Boolean)
  return (
    <Modal name="新建组织" close={close}>
      <ActionForm onSave={save}>
        <div className="dialog-fields">
          <label>
            组织名称
            <input
              required
              maxLength={80}
              autoFocus
              placeholder="输入名称"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <h4>初始架构</h4>
          <div className="templates">
            {options.map(([id, title, Icon, desc]) => (
              <button
                key={id}
                type="button"
                aria-pressed={template === id}
                className={template === id ? 'selected' : ''}
                onClick={() => {
                  choose(id)
                  fail('')
                }}
              >
                <Icon />
                {title}
                <small>{desc}</small>
              </button>
            ))}
          </div>
          <div className="yaml-options">
            <input
              type="file"
              hidden
              aria-label="选择 YAML 模板"
              ref={picker}
              accept=".yaml,.yml"
              onChange={(e) => {
                load(e.target.files[0])
                e.target.value = ''
              }}
            />
            <button type="button" className="btn" disabled={busy} onClick={() => picker.current.click()}>
              <Upload />
              导入 YAML
            </button>
            {template === 'blank' && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  show({
                    label: '编辑模板 YAML',
                    backup: saved?.backup,
                    initial:
                      (saved?.data === data && saved?.name === name && saved?.source) ||
                      stringify(documentFor(data, name), { lineWidth: 0 }),
                  })
                }
              >
                <Code />
                编辑 YAML
              </button>
            )}
            <span>查看示例</span>
            {options.slice(0, -1).map(([id, title]) => (
              <button
                type="button"
                key={id}
                aria-label={'查看' + title + ' YAML'}
                disabled={busy}
                onClick={() => show({ label: title + ' · YAML 示例', template: id })}
              >
                {title}
              </button>
            ))}
          </div>
          {template === 'blank' ? (
            <div className="roster">
              <div className="between">
                <b>角色配置 · {roles.length} 人</b>
                <button type="button" className="btn" disabled={roles.length >= 200} onClick={add}>
                  <Plus />
                  添加角色
                </button>
              </div>
              <label>
                编辑角色
                <Picker
                  label="编辑角色"
                  value={index}
                  onChange={(v) => {
                    pick(+v)
                    fail('')
                  }}
                  options={roles.map((r, i) => [
                    i,
                    label(r, i),
                    r.parent === null ? '最高负责人' : '上级 ' + label(roles[r.parent], r.parent),
                  ])}
                />
              </label>
              <div className={role.parent === null ? '' : 'twocol'}>
                <label>
                  角色名称
                  <input
                    required
                    maxLength={36}
                    value={role.title}
                    onChange={(e) => edit({ title: e.target.value })}
                  />
                </label>
                {role.parent !== null && (
                  <label>
                    直属上级
                    <Picker
                      label="直属上级"
                      value={role.parent}
                      onChange={(v) => edit({ parent: +v })}
                      options={roles.map((r, i) => [i, label(r, i)]).filter(([i]) => i !== index)}
                    />
                  </label>
                )}
              </div>
              <label>
                职责
                <textarea
                  required
                  rows={2}
                  maxLength={2000}
                  value={role.duty}
                  onChange={(e) => edit({ duty: e.target.value })}
                />
              </label>
              <RoleOptions role={role} update={(field, value) => edit({ [field]: value })} />
              {role.parent !== null && (
                <button type="button" className="danger" onClick={remove}>
                  <Trash2 />
                  移除角色
                </button>
              )}
              <details>
                <summary>模型和推理档位</summary>
                <AgentPicker agent={role.agent} onChange={edit} />
                {supports(role, 'model') && (
                  <div className="twocol">
                    <label>
                      模型 ID
                      <ModelInput
                        models={models}
                        maxLength={100}
                        placeholder="自动选择"
                        value={role.model ?? ''}
                        onChange={(model) => edit({ model: model || undefined, effort: undefined })}
                      />
                    </label>
                    <label>
                      推理档位
                      <Picker
                        label="推理档位"
                        value={role.effort ?? 'auto'}
                        onChange={(v) => edit({ effort: v === 'auto' ? undefined : v })}
                        options={[['auto', '自动选择'], ...['', ...levels].map((v) => [v, level[v] || v])]}
                      />
                    </label>
                  </div>
                )}
              </details>
              <p>
                定期复盘{modeName[policy.mode]}
                {policy.mode === 'off'
                  ? ''
                  : policy.timing
                    ? '，' + timingNames[policy.timing]
                    : '，每完成 ' + policy.every + ' 个任务复盘一次'}
                。{links.length ? '另有 ' + links.length + ' 条协作关系。' : ''}创建后可在组织架构中调整。
              </p>
            </div>
          ) : (
            <p>最高负责人履行 CEO 职责，统一接收目标并向你汇报。岗位和部门可继续调整。</p>
          )}
          <label className="check">
            <input type="checkbox" checked={specialist} onChange={(e) => enable(e.target.checked)} />
            添加独立岗位「{editorNames[template]}」并授权优化系统提示词
          </label>
          <p>
            {specialist ? '由独立岗位负责。' : '默认由最高负责人维护，可委派给其他岗位。'}每 {interval}{' '}
            次项目执行后在本地检查。发现问题才调用模型，每轮最多 8 次。可在「系统提示词」中回滚或撤权。
          </p>
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            取消
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            <Check />
            保存
          </button>
        </div>
      </ActionForm>
    </Modal>
  )
}
