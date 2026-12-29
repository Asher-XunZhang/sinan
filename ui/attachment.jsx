import React, { createContext, useContext, useEffect, useState, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { FileText, Download } from 'lucide-react'
import { Modal } from './common'
import { DirectoryPicker } from './directory'
import { request, headers } from './request'
import './attachment.css'

import { Reply } from './reply'
const Scope = createContext(null)
const Folder = createContext('')
function useAddress(href) {
  const folder = useContext(Folder)
  return folder && local(href) && !/^(?:\/|[a-z]+:)/i.test(href) ? folder + href : href
}
async function read(scope, href, params = {}, signal) {
  const res = await request('/api/attachment', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ org: scope.org, job: scope.job, href, ...params }),
    signal,
  })
  const data = await res.json()
  if (!res.ok) throw Error(data.error)
  return data
}
export function AttachmentScope({ org, job, children }) {
  const [viewer, view] = useState(null)
  const scope = useMemo(() => ({ org, job, view }), [org, job])
  return (
    <Scope.Provider value={scope}>
      {children}
      {viewer &&
        viewer.scope === scope &&
        createPortal(<Viewer key={viewer.href} {...viewer} close={() => view(null)} />, document.body)}
    </Scope.Provider>
  )
}
const web = (href) => /^https?:\/\//i.test(href) && URL.canParse(href)
const local = (href) =>
  !!href &&
  !href.startsWith('#') &&
  !href.startsWith('//') &&
  (!/^[a-z][a-z0-9+.-]*:/i.test(href) || /^(?:file:|sandbox:|[a-z]:(?:\/|%5c|\\))/i.test(href))
const source = (file) => file.src || 'data:' + file.type + ';base64,' + file.base64

export function Link({ href: address, children }) {
  const href = useAddress(address)
  const scope = useContext(Scope)
  if (web(href))
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    )
  if (!scope || !local(href)) return children
  return (
    <button type="button" className="reply-file" title={href} onClick={() => scope.view({ scope, href })}>
      <FileText size={15} />
      {children || href}
    </button>
  )
}

export function Picture({ src: address, alt }) {
  const src = useAddress(address)
  const scope = useContext(Scope)
  const ref = useRef()
  const [state, set] = useState(null)
  const remote = web(src) || /^data:image\/(?:png|gif|jpeg|webp|avif|svg\+xml);base64,/i.test(src)
  const file = state?.src === src ? state.file : remote ? { src, name: alt || '图片' } : null
  const error = state?.src === src && state.error
  useEffect(() => {
    if (remote || !scope || !local(src)) return
    const controller = new AbortController()
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        observer.disconnect()
        read(scope, src, { imageOnly: true }, controller.signal)
          .then((file) => {
            if (!controller.signal.aborted) set({ src, file, error: file.notice })
          })
          .catch((e) => {
            if (!controller.signal.aborted) set({ src, error: e.message })
          })
      },
      // The transcript has its own scrollport. Viewport margin alone is
      // clipped by that scrollport when the task header grows.
      { root: ref.current.closest('.chat-feed'), rootMargin: '240px' },
    )
    observer.observe(ref.current)
    return () => {
      controller.abort()
      observer.disconnect()
    }
  }, [scope, src, remote])
  if (!scope || (!remote && !local(src))) return alt || '图片不可用'
  const label = alt || file?.name || '图片'
  return (
    <button
      type="button"
      ref={ref}
      className="reply-picture"
      aria-label={'查看图片「' + label + '」'}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        scope.view({ scope, href: src, initial: remote ? { src, name: label } : file })
      }}
    >
      {error ? (
        label + ' · ' + error
      ) : file ? (
        <img
          loading="lazy"
          alt={label}
          src={source(file)}
          referrerPolicy="no-referrer"
          onError={() => set({ src, error: '图片加载失败' })}
        />
      ) : (
        '正在加载图片…'
      )}
    </button>
  )
}

function Pdf({ file }) {
  const [url, set] = useState('')
  useEffect(() => {
    const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))
    const uri = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
    set(uri)
    return () => URL.revokeObjectURL(uri)
  }, [file])
  return url && <iframe title={file.name} src={url} />
}
function Preview({ file }) {
  if (file.notice) return <p>{file.notice}</p>
  if (file.src || file.type?.startsWith('image/'))
    return <img src={source(file)} alt={file.name} referrerPolicy="no-referrer" />
  if (file.type?.startsWith('video/')) return <video src={source(file)} controls />
  if (file.type?.startsWith('audio/')) return <audio src={source(file)} controls />
  if (file.type === 'application/pdf') return <Pdf file={file} />
  if (file.text && !file.truncated && /\.(md|markdown)$/i.test(file.name)) {
    const folder = encodeURI(file.path.replaceAll('\\', '/').replace(/[^/]+$/, '')).replaceAll('#', '%23')
    return (
      <Folder.Provider value={folder}>
        <Reply>{file.text}</Reply>
      </Folder.Provider>
    )
  }
  if (file.text && !file.truncated && /\.json$/i.test(file.name)) {
    try {
      return <pre>{JSON.stringify(JSON.parse(file.text), null, 2)}</pre>
    } catch {}
  }
  if (/\.html?$/i.test(file.name) && file.text && !file.truncated)
    return (
      <>
        <iframe
          sandbox=""
          referrerPolicy="no-referrer"
          title={file.name}
          srcDoc={
            `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">` +
            file.text
          }
        />
        <small>静态预览，不运行脚本或加载外部资源。</small>
      </>
    )
  return (
    <>
      <pre>{file.text || '空文件'}</pre>
      {file.truncated && <small>仅预览前 128 KB，另存时保留完整文件。</small>}
    </>
  )
}
function Viewer({ scope, href, initial, close }) {
  const [file, show] = useState(initial),
    [error, fail] = useState(''),
    [browse, pick] = useState(false),
    [saved, done] = useState(''),
    [busy, wait] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    if (!initial)
      read(scope, href, {}, controller.signal)
        .then(show)
        .catch((e) => fail(e.message))
    const escape = (e) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', escape)
    return () => {
      controller.abort()
      document.removeEventListener('keydown', escape)
    }
  }, [scope, href])
  async function save({ path }) {
    pick(false)
    wait(true)
    fail('')
    done('')
    try {
      done((await read(scope, href, { directory: path })).saved)
    } catch (e) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  if (browse) return <DirectoryPicker exporting close={() => pick(false)} select={save} />
  return (
    <Modal name={file?.name || '文件预览'} close={close}>
      <div className="attachment-preview">
        {file ? <Preview file={file} /> : !error && <p>正在读取文件…</p>}
        {file?.path && (
          <div className="between">
            <small>
              {file.path} · {Math.ceil(file.size / 1024)} KB
            </small>
            <button type="button" disabled={busy} className="btn" onClick={() => pick(true)}>
              <Download />
              另存为
            </button>
          </div>
        )}
        {error && (
          <p className="issue" role="alert">
            {error}
          </p>
        )}
        {saved && <p role="status">已保存到 {saved}</p>}
      </div>
    </Modal>
  )
}
