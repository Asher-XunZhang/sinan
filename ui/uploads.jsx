import React, { useEffect, useRef, useState } from 'react'
import { FileText, Image as Photo, Plus, X } from 'lucide-react'
import './uploads.css'

const maxBytes = 12 * 1024 * 1024
const limit = '最多 8 个文件，合计不超过 12 MB'
const size = (n) =>
  n < 1024 ? n + ' B' : n < 1024 * 1024 ? Math.ceil(n / 1024) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB'
function FileIcon({ file }) {
  const [src, show] = useState()
  useEffect(() => {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return
    const url = URL.createObjectURL(file)
    show(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return src ? <img src={src} alt="" /> : file.image ? <Photo /> : <FileText />
}

export function FileChips({ files, remove, disabled }) {
  if (!files?.length) return null
  return (
    <div className="chat-files" aria-label={remove ? '待发送附件' : '消息附件'}>
      {files.map((f, i) => (
        <div className="chat-file" key={f.id || f.name + f.lastModified + i}>
          <FileIcon file={f} />
          <div>
            <b title={f.name}>{f.name}</b>
            <small>{size(f.size)}</small>
          </div>
          {remove && (
            <button
              type="button"
              disabled={disabled}
              className="icon"
              aria-label={'移除附件 ' + f.name}
              onClick={() => remove(i)}
            >
              <X />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

function encode(file) {
  if (file.id) return { id: file.id, message: file.message }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reader.onabort = () => reject(Error('无法读取「' + file.name + '」，请重新选择。'))
    reader.onload = () => resolve({ name: file.name, base64: reader.result.split(',')[1] })
    reader.readAsDataURL(file)
  })
}

// Files stay in this view until send. Keep per-recipient drafts out of Web Storage.
export function useUploads(drafts, key, disabled, composer) {
  const picker = useRef()
  const [files, setFiles] = useState(() => drafts.current.get(key) || [])
  const [issue, fail] = useState('')
  const [dragging, drag] = useState(false)
  function change(next) {
    fail('')
    if (next.length) drafts.current.set(key, next)
    else drafts.current.delete(key)
    setFiles(next)
  }
  function add(list) {
    if (disabled) return
    const next = [...files]
    let error = ''
    if (!list.length) error = '请拖入文件，不支持文件夹。'
    for (const f of list) {
      if (!f.size) {
        error = '「' + f.name + '」为空或是文件夹。'
        continue
      }
      if (next.some((x) => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified)) {
        error = '已经添加「' + f.name + '」。'
        continue
      }
      if (next.length >= 8 || next.reduce((s, x) => s + x.size, f.size) > maxBytes) {
        error = '未添加「' + f.name + '」。' + limit + '。'
        continue
      }
      next.push(f)
    }
    change(next)
    fail(error)
    composer.current?.focus()
  }
  function dragOver(e) {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
    drag(!disabled)
  }
  return {
    files,
    clear: () => change([]),
    restore: (m) => change((m.files || []).map((f) => ({ ...f, message: m.id }))),
    async encode() {
      try {
        return files.length ? await Promise.all(files.map(encode)) : undefined
      } catch (e) {
        fail(e.message)
        return false
      }
    },
    handlers: {
      'data-drop': dragging || undefined,
      onDragEnter: dragOver,
      onDragOver: dragOver,
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) drag(false)
      },
      onDrop: (e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        drag(false)
        add(e.dataTransfer.files)
      },
      onPaste: (e) => {
        if (!e.clipboardData.files.length) return
        e.preventDefault()
        add(e.clipboardData.files)
      },
    },
    chips: (
      <>
        {dragging && <div className="chat-drop">松开以添加附件</div>}
        <FileChips
          files={files}
          disabled={disabled}
          remove={(i) => change(files.filter((_, k) => i !== k))}
        />
        {issue && (
          <small className="danger" role="alert">
            {issue}
          </small>
        )}
      </>
    ),
    button: (
      <>
        <input
          hidden
          ref={picker}
          type="file"
          multiple
          aria-label="选择附件"
          disabled={disabled}
          onChange={(e) => {
            add(e.target.files)
            e.target.value = ''
          }}
        />
        <button
          type="button"
          className="icon"
          aria-label="添加附件"
          title={'添加附件，也可拖入或粘贴。' + limit}
          disabled={disabled}
          onClick={() => picker.current.click()}
        >
          <Plus />
        </button>
      </>
    ),
  }
}
