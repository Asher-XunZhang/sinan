import React, { useEffect, useMemo, useRef, useState, useDeferredValue } from 'react'
import { Check, FolderOpen, Download, Code, RotateCcw } from 'lucide-react'
import { parseDocument } from 'yaml'
import { blueprint, parseYaml } from '../plugins/codex-council/lib/blueprint.mjs'
import { Modal } from './common'
import { DirectoryPicker } from './directory'
import { request, headers } from './request'
import './yaml.css'

export const readYaml = (source) => parseYaml(source, parseDocument)
export function readTemplate(value, models) {
  if (value?.format === 'sinan.organization') throw Error('这是带手册的组织包，请从左上角组织菜单导入。')
  return blueprint(value, models)
}
async function post(endpoint, body) {
  const response = await request('/api/' + endpoint, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.error)
  return result
}
const formats = [
  ['template', '组织模板 YAML'],
  ['yaml', '组织与手册 YAML'],
  ['json', '组织与手册 JSON'],
]
function inspect(source, output, models) {
  if (output === 'json' || source === undefined) return {}
  try {
    const full = output === 'yaml'
    if (new TextEncoder().encode(source).length > (full ? 16 : 2) * 1024 * 1024)
      throw Error(full ? '组织包超过 16 MB。' : '模板超过 2 MB。')
    const value = readYaml(source)
    if (!full) return { data: readTemplate(value, models) }
    if (value?.format !== 'sinan.organization' || value.version !== 1 || !Array.isArray(value.roles))
      throw Error('请选择带手册的司南 YAML 组织包。')
    return { data: value }
  } catch (e) {
    return { error: e.message }
  }
}

export function YamlEditor({
  o,
  models,
  notify,
  close,
  open,
  act,
  initial,
  backup,
  template,
  label,
  onUse,
  importBundle,
  targets,
}) {
  const [output, format] = useState('template')
  const [originals, remember] = useState(initial === undefined ? {} : { template: initial })
  const [drafts, edit] = useState({})
  const [directory, setDirectory] = useState(''),
    [browse, pick] = useState(false)
  const [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const editor = useRef(),
    gutter = useRef()
  const original = originals[output]
  const source = drafts[output] ?? original
  const json = !!targets || output === 'json',
    full = output === 'yaml'
  const dirty = original !== source
  const example = template ? original : backup
  const [beforeReset, setBeforeReset] = useState()
  function restoreExample() {
    const undo = beforeReset !== undefined
    update(undo ? beforeReset : example)
    if (!undo) setBeforeReset(source)
    if (editor.current) editor.current.scrollTop = editor.current.scrollLeft = 0
  }
  const deferred = useDeferredValue(source)
  const info = useMemo(() => inspect(deferred, output, models), [deferred, output, models])
  const disabled = busy || (!json && (source === undefined || source !== deferred || !info.data))
  useEffect(() => {
    if (json || original !== undefined) return
    let active = true
    post('yaml', { org: o.id, template, output })
      .then(({ source }) => {
        if (active) remember((prev) => ({ ...prev, [output]: source }))
      })
      .catch((e) => {
        if (active) fail(e.message)
      })
    return () => {
      active = false
    }
  }, [o.id, output, original, template])
  function update(value) {
    setBeforeReset(undefined)
    edit((prev) => ({ ...prev, [output]: value }))
    fail('')
  }
  async function submit(fn) {
    if (disabled) return
    wait(true)
    fail('')
    try {
      await fn()
    } catch (e) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  function saveFile() {
    return submit(async () => {
      const params = { org: o.id, output, directory: directory.trim() }
      if (targets) {
        const saved = []
        for (const r of targets) {
          try {
            saved.push((await post('export', { ...params, org: r.id })).path)
          } catch (error) {
            throw Error('已导出 ' + saved.length + ' 个组织。「' + r.name + '」未导出。' + error.message)
          }
        }
        notify('已导出 ' + saved.length + ' 个组织，首个文件位于 ' + saved[0])
        return
      }
      if (template && !dirty) params.template = template
      else if (!json) params.source = source
      const result = await post('export', params)
      notify('已导出到 ' + result.path)
    })
  }
  function apply() {
    return submit(async () => {
      if (onUse) return onUse(info.data, source, example)
      if (full) return importBundle(JSON.stringify(info.data))
      const definition = { ...info.data, name: info.data.name || o.name }
      if (await act({ type: 'applyTemplate', definition }, '组织已更新，可在组织决议中撤销。')) close()
    })
  }
  const lines = useMemo(() => {
    const count = source?.split('\n').length || 0
    return count <= 5000 ? Array.from({ length: count }, (_, i) => i + 1).join('\n') : ''
  }, [source])
  if (browse)
    return (
      <DirectoryPicker
        exporting
        initial={directory.trim()}
        close={() => pick(false)}
        select={({ path }) => {
          setDirectory(path)
          pick(false)
          fail('')
        }}
      />
    )
  return (
    <Modal name={label || '组织 YAML 与导出'} close={close}>
      <div className="yaml-editor">
        <div className="dialog-fields">
          {!onUse && (
            <div className="yaml-tabs">
              {formats.map(([id, title]) => (
                <button
                  type="button"
                  key={id}
                  aria-pressed={id === output}
                  disabled={busy}
                  onClick={() => {
                    format(id)
                    fail('')
                  }}
                >
                  {title}
                </button>
              ))}
            </div>
          )}
          {targets ? (
            <p>每个组织单独保存一份文件。已选 {targets.map((x) => x.name).join('、')}。</p>
          ) : json ? (
            <p>
              导出「{o.name}」的组织和岗位手册，供旧版司南使用。包含项目分工，不含项目路径、会话或任务历史。
            </p>
          ) : (
            <>
              <div className="yaml-meta">
                <Code />
                <b>
                  {info.data
                    ? info.data.roles.length + ' 个角色'
                    : source === undefined
                      ? '读取中…'
                      : '请检查内容'}
                </b>
                {info.data && <span>· {info.data.links?.length || 0} 条关系</span>}
                {template || backup !== undefined ? (
                  <button
                    type="button"
                    className="textlink"
                    disabled={
                      busy || example === undefined || (source === example && beforeReset === undefined)
                    }
                    onClick={restoreExample}
                  >
                    <RotateCcw />
                    {beforeReset === undefined ? '恢复默认示例' : '撤销恢复'}
                  </button>
                ) : (
                  dirty && (
                    <button
                      type="button"
                      disabled={busy}
                      className="textlink"
                      onClick={() => update(original)}
                    >
                      <RotateCcw />
                      还原
                    </button>
                  )
                )}
              </div>
              <div className="yaml-code" key={output}>
                {lines && (
                  <pre aria-hidden="true" ref={gutter}>
                    {lines}
                  </pre>
                )}
                <textarea
                  aria-label="YAML 内容"
                  wrap="off"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  value={source ?? ''}
                  ref={editor}
                  disabled={source === undefined || busy}
                  onScroll={(e) => {
                    if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop
                  }}
                  onChange={(e) => update(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey) return
                    e.preventDefault()
                    const el = editor.current
                    el.setRangeText('  ', el.selectionStart, el.selectionEnd, 'end')
                    update(el.value)
                  }}
                />
              </div>
              {info.error ? (
                <p className="issue" role="alert">
                  {info.error}
                </p>
              ) : (
                <p>
                  {onUse
                    ? '可直接修改。应用后回到角色表单，保存时创建组织。'
                    : full
                      ? '包含岗位手册和项目分工。编辑后可导出或导入为独立副本。'
                      : '仅包含长期通用关系。修改职责会启用新手册。当前组织的角色改名和删除请用角色菜单。'}
                </p>
              )}
            </>
          )}
          <div className="directory-field">
            <label>
              导出目录
              <input
                placeholder="默认保存到下载文件夹"
                value={directory}
                onChange={(e) => {
                  setDirectory(e.target.value)
                  fail('')
                }}
              />
            </label>
            <button type="button" className="btn" disabled={busy} onClick={() => pick(true)}>
              <FolderOpen />
              选择目录
            </button>
          </div>
          {error && (
            <p className="issue" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={close}>
            {onUse ? '返回表单' : '关闭'}
          </button>
          <button
            type="button"
            className={'btn' + (json ? ' primary' : '')}
            disabled={disabled}
            onClick={saveFile}
          >
            <Download />
            导出文件
          </button>
          {!json && !full && !onUse && (
            <button
              type="button"
              className="btn"
              disabled={disabled}
              onClick={() => open('create', { initial: info.data })}
            >
              另存为新组织
            </button>
          )}
          {!json && (
            <button
              type="button"
              className="btn primary"
              onClick={apply}
              disabled={disabled || (!onUse && !full && !dirty)}
            >
              <Check />
              {onUse ? '应用到表单' : full ? '导入为副本' : '应用到当前组织'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
