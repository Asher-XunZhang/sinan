import React, { useRef, useState } from 'react'
import { parseDocument } from 'yaml'
import { Building2, Landmark, Castle, Shield, Plus, Upload, Check, Trash2 } from 'lucide-react'
import { blueprint } from '../plugins/codex-council/lib/blueprint.mjs'
import { request, headers } from './request'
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
function definition({ roles, links, policy }, models) {
  const title = (i) => (i === null ? null : roles[i].title.trim())
  const result = blueprint(
    {
      roles: roles.map((r) => ({ ...r, parent: title(r.parent) })),
      policy,
      links: links.map((l) => ({ ...l, source: title(l.source), target: title(l.target) })),
    },
    models,
  )
  return { roles: result.roles, links: result.links, policy: result.policy }
}
export async function readYaml(file) {
  const source = await file.text()
  const doc = parseDocument(source, { prettyErrors: false, stringKeys: true })
  const issue = doc.errors[0] || doc.warnings[0]
  if (issue) {
    const line = source.slice(0, issue.pos?.[0] || 0).split('\n').length
    throw Error('YAML 第 ' + line + ' 行附近格式有误。请检查缩进、冒号和重复字段。')
  }
  return doc.toJS({ maxAliasCount: 0 })
}
export function readTemplate(value, models) {
  if (value?.format === 'sinan.organization') throw Error('这是带手册的组织包，请从左上角组织菜单导入。')
  return blueprint(value, models)
}
export function Create({ o, models, act, close, selectOrg, notify, initial }) {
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
  const { roles, links, policy } = data,
    role = roles[index]
  const label = (r, i) => r.title.trim() || '角色 ' + (i + 1)
  function edit(props) {
    update({ ...data, roles: roles.map((r, i) => (i === index ? { ...r, ...props } : r)) })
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
      const result = readTemplate(await readYaml(file), models)
      update(draft(result))
      pick(result.roles.findIndex((r) => r.parent === null))
      setName((old) => (old.trim() ? old : result.name))
      choose('blank')
      fail('')
      notify('已载入 ' + result.roles.length + ' 个角色。核对后点「保存」创建组织。')
    } catch (e) {
      fail('未导入。' + e.message)
    } finally {
      wait(false)
    }
  }
  async function download(id) {
    try {
      const res = await request('/api/export', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ org: o.id, template: id }),
      })
      const result = await res.json()
      if (!res.ok) throw Error(result.error)
      notify('示例已保存到 ' + result.path)
    } catch (e) {
      fail(e.message)
    }
  }
  async function save() {
    if (busy) return
    wait(true)
    try {
      const custom = template === 'blank' ? definition(data, models) : undefined
      const id = await act(
        { type: 'createOrg', template, name, definition: custom },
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
          <span>下载示例</span>
          {options.slice(0, -1).map(([id, title]) => (
            <button
              type="button"
              key={id}
              aria-label={'下载' + title + ' YAML'}
              onClick={() => download(id)}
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
              <select
                value={index}
                onChange={(e) => {
                  pick(+e.target.value)
                  fail('')
                }}
              >
                {roles.map((r, i) => (
                  <option value={i} key={i}>
                    {label(r, i)} ·{' '}
                    {r.parent === null ? '最高负责人' : '上级 ' + label(roles[r.parent], r.parent)}
                  </option>
                ))}
              </select>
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
                  <select value={role.parent} onChange={(e) => edit({ parent: +e.target.value })}>
                    {roles.map(
                      (r, i) =>
                        i !== index && (
                          <option value={i} key={i}>
                            {label(r, i)}
                          </option>
                        ),
                    )}
                  </select>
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
            {role.parent !== null && (
              <div className="inline">
                {['voter', 'pinned'].map((key, i) => (
                  <label key={key} className="check">
                    <input
                      type="checkbox"
                      checked={!!role[key]}
                      onChange={(e) => edit({ [key]: e.target.checked })}
                    />
                    {i ? '锁定角色' : '参与表决'}
                  </label>
                ))}
                <button type="button" className="danger" onClick={remove}>
                  <Trash2 />
                  移除角色
                </button>
              </div>
            )}
            {role.parent === null ? (
              <p>最高负责人始终拥有架构管理权，可以授予或收回其他角色的权限。</p>
            ) : (
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!role.canManageOrg}
                  onChange={(e) => edit({ canManageOrg: e.target.checked })}
                />
                管理组织架构，可直接增设、合并岗位和调整上下级
              </label>
            )}
            <details>
              <summary>模型和推理档位</summary>
              <div className="twocol">
                <label>
                  模型 ID
                  <input
                    list="custom-models"
                    maxLength={100}
                    placeholder="自动选择"
                    value={role.model ?? ''}
                    onChange={(e) => edit({ model: e.target.value || undefined, effort: undefined })}
                  />
                </label>
                <datalist id="custom-models">
                  {models.map((m) => (
                    <option key={m.name} value={m.name} />
                  ))}
                </datalist>
                <label>
                  推理档位
                  <select
                    value={role.effort ?? 'auto'}
                    onChange={(e) =>
                      edit({ effort: e.target.value === 'auto' ? undefined : e.target.value })
                    }
                  >
                    <option value="auto">自动选择</option>
                    {['', ...levels].map((v) => (
                      <option key={v} value={v}>
                        {level[v] || v}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </details>
            <p>
              定期复盘{modeName[policy.mode]}
              {policy.mode !== 'off' ? '，每完成 ' + policy.every + ' 个任务复盘一次' : ''}。
              {links.length ? '另有 ' + links.length + ' 条协作关系。' : ''}创建后可在组织架构中调整。
            </p>
          </div>
        ) : (
          <p>最高负责人履行 CEO 职责，统一接收目标并向你汇报。岗位和部门可继续调整。</p>
        )}
        {error && (
          <p role="alert" className="danger">
            {error}
          </p>
        )}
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
