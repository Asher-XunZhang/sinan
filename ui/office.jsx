import React, { useRef, useState } from 'react'
import { Send, SlidersHorizontal, ChevronDown } from 'lucide-react'
import { Face } from './common'
import { Picker } from './picker'
import { useUploads } from './uploads'
import './office.css'

export function OfficeComposer({ o, projects, open, online, act, talk, sendKey, drafts }) {
  const chief = o.roles.find((r) => !r.parent)
  const field = useRef()
  const draftKey = o.id + ':' + chief.id
  const [draft, set] = useState(
    () =>
      drafts.current.get(draftKey) || {
        text: '',
        project: projects.length === 1 ? projects[0].id : '',
        priority: '',
        deadline: '',
        blocking: false,
      },
  )
  const [busy, wait] = useState(false)
  const { text, project, priority, deadline, blocking } = draft
  const [details, expand] = useState(!!(deadline || blocking || priority))
  const uploads = useUploads(drafts, draftKey + ':files', busy, field)
  const selected = projects.find((p) => p.id === project)
  const update = (patch) => {
    const next = { ...draft, ...patch }
    drafts.current.set(draftKey, next)
    set(next)
  }
  const enabled = online && !busy && (text.trim() || uploads.files.length) && (!project || selected)
  async function send(e) {
    e.preventDefault()
    if (!enabled) return
    if (deadline && !(Date.parse(deadline) > Date.now())) {
      expand(true)
      requestAnimationFrame(() => field.current?.form.querySelector('[type=datetime-local]')?.focus())
      return
    }
    wait(true)
    try {
      const files = await uploads.encode()
      if (files === false) return
      const conversation = crypto.randomUUID()
      const id = await act({
        type: 'roleMessage',
        actor: chief.id,
        conversation,
        text,
        uploads: files,
        project: project || undefined,
        schedule: {
          priority: priority === '' ? undefined : Number(priority),
          deadline: deadline ? Date.parse(deadline) : undefined,
          blocking,
        },
      })
      if (id) {
        drafts.current.delete(draftKey)
        uploads.clear()
        talk(conversation, chief.id)
      }
    } finally {
      wait(false)
    }
  }
  const summary = [
    priority !== '' && ['低优先级', '普通优先级', '高优先级'][priority],
    deadline && deadline.replace('T', ' '),
    blocking && '有工作在等待',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <section className="intro office-compose">
      <div className="office-chief">
        <Face r={chief} size={46} />
        <div>
          <h3>{chief.title}</h3>
          <p>发起新对话</p>
        </div>
      </div>
      <form onSubmit={send} {...uploads.handlers}>
        {uploads.chips}
        <textarea
          ref={field}
          disabled={busy}
          aria-label={'发给' + chief.title}
          rows="2"
          maxLength={4000}
          placeholder="想了解什么，或希望我安排什么工作？"
          value={text}
          onChange={(e) => update({ text: e.target.value })}
          onKeyDown={(e) => {
            if (
              e.key !== 'Enter' ||
              e.nativeEvent.isComposing ||
              e.nativeEvent.keyCode === 229 ||
              e.shiftKey ||
              e.altKey ||
              e.repeat
            )
              return
            if (sendKey === 'enter' ? !e.metaKey && !e.ctrlKey : e.ctrlKey || e.metaKey) send(e)
          }}
        />
        <div className="office-controls">
          <div className="chat-tools">{uploads.button}</div>
          {projects.length ? (
            <Picker
              label="关联项目"
              value={project}
              options={[
                ['', '项目（可选）'],
                ...projects.map((p) => [p.id, p.name, p.write ? '可修改文件' : '只读']),
              ]}
              onChange={(project) => update({ project })}
              disabled={busy}
            />
          ) : (
            <button type="button" className="textlink" onClick={() => open('project')}>
              接入项目
            </button>
          )}
          <button
            type="button"
            className="office-more"
            aria-expanded={details}
            aria-controls="office-schedule"
            onClick={() => expand(!details)}
          >
            <SlidersHorizontal />
            排期
            <ChevronDown />
          </button>
          <button className="btn primary" type="submit" disabled={!enabled}>
            <Send />
            发送
          </button>
        </div>
        {project && !selected && <p role="alert">项目已移除，请重新选择。</p>}
        {!details && (selected || summary) && (
          <small>
            {[selected && (selected.write ? '允许修改项目文件' : '项目只读'), summary]
              .filter(Boolean)
              .join(' · ')}
          </small>
        )}
        <div id="office-schedule" hidden={!details}>
          <div className="office-fields">
            <label>
              任务优先级
              <Picker
                label="任务优先级"
                value={priority}
                disabled={busy}
                onChange={(priority) => update({ priority })}
                options={[
                  ['', '沿用项目设置'],
                  ['2', '高'],
                  ['1', '普通'],
                  ['0', '低'],
                ]}
              />
            </label>
            <label>
              截止时间（可选）
              <input
                type="datetime-local"
                disabled={busy}
                value={deadline}
                onChange={(e) => update({ deadline: e.target.value })}
              />
            </label>
          </div>
          {deadline && !(Date.parse(deadline) > Date.now()) && <p role="alert">截止时间应晚于当前时间。</p>}
          <label className="check">
            <input
              type="checkbox"
              checked={blocking}
              disabled={busy}
              onChange={(e) => update({ blocking: e.target.checked })}
            />
            有其他工作在等这项结果
          </label>
          <small>
            勾选后排队加 25 分，不会暂停其他工作。排期仅用于项目执行。
            {selected && (selected.write ? '该项目允许修改文件。' : '该项目只读。')}
          </small>
        </div>
      </form>
    </section>
  )
}
