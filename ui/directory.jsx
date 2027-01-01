import React, { useState, useEffect, useRef } from 'react'
import { ArrowUp, ChevronRight, Folder, FolderOpen, Search, House } from 'lucide-react'
import { Modal, IconBtn } from './common'
import { request, headers } from './request'

export function DirectoryPicker({ initial, close, select, exporting = false }) {
  const [view, show] = useState(null),
    [hidden, toggle] = useState(false)
  const [search, filter] = useState(''),
    [error, alert] = useState(''),
    [busy, load] = useState(true)
  const [count, more] = useState(100)
  const list = useRef(),
    trail = useRef()
  async function open(path, includeHidden = hidden) {
    load(true)
    toggle(includeHidden)
    alert('')
    try {
      const res = await request('/api/directories', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, hidden: includeHidden }),
      })
      const data = await res.json()
      if (!res.ok) throw Error(data.error)
      show(data)
      filter('')
      more(100)
    } catch (err) {
      toggle(hidden)
      alert(err.message || '读取目录失败，请重试。')
    } finally {
      load(false)
    }
  }
  useEffect(() => {
    open(initial || '')
    function escape(e) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        close()
      }
    }
    document.addEventListener('keydown', escape, true)
    return () => document.removeEventListener('keydown', escape, true)
  }, [])
  useEffect(() => {
    if (trail.current) trail.current.scrollLeft = trail.current.scrollWidth
    if (list.current) list.current.scrollTop = 0
  }, [view, search])
  const matches = (view?.names || []).filter((name) =>
    name.normalize().toLowerCase().includes(search.normalize().trim().toLowerCase()),
  )
  return (
    <Modal name={exporting ? '选择导出目录' : '选择项目目录'} close={close}>
      <div className="directory-picker" aria-busy={busy}>
        <div className="dialog-fields">
          {view && (
            <>
              <div className="locations">
                {view.shortcuts.map(({ path, name }, i) => (
                  <button
                    key={path}
                    type="button"
                    disabled={busy}
                    onClick={() => open(path)}
                    title={path}
                    className={view.path === path ? 'here' : ''}
                  >
                    {!i && <House />}
                    {name}
                  </button>
                ))}
              </div>
              <div className="folder-path">
                <IconBtn
                  title="返回上级目录"
                  disabled={busy || !view.parent}
                  onClick={() => open(view.parent)}
                >
                  <ArrowUp />
                </IconBtn>
                <div ref={trail}>
                  {view.crumbs.map(({ name, path }, i) => (
                    <React.Fragment key={path}>
                      {i > 0 && <ChevronRight />}
                      <button type="button" disabled={busy} title={path} onClick={() => open(path)}>
                        {name}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              </div>
              <div className="folder-search">
                <Search />
                <input
                  aria-label="搜索当前目录"
                  value={search}
                  placeholder="搜索当前目录"
                  onChange={(e) => {
                    filter(e.target.value)
                    more(100)
                  }}
                />
              </div>
            </>
          )}
          {error && (
            <div role="alert" className="issue">
              {error}{' '}
              <button className="textlink" disabled={busy} onClick={() => open('')}>
                返回默认目录
              </button>
            </div>
          )}
          <div className="folder-list" ref={list}>
            {busy ? (
              <p>正在读取目录…</p>
            ) : (
              view &&
              (!matches.length ? (
                <p>{search ? '没有匹配的文件夹' : '没有可见的子目录'}</p>
              ) : (
                <>
                  {matches.slice(0, count).map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => open(view.path + (view.parent ? '/' : '') + name)}
                    >
                      <Folder />
                      <span>{name}</span>
                      <ChevronRight />
                    </button>
                  ))}
                  {count < matches.length && (
                    <button type="button" onClick={() => more(count + 100)}>
                      显示更多
                    </button>
                  )}
                </>
              ))
            )}
          </div>
          {view && (
            <label className="check">
              <input
                type="checkbox"
                disabled={busy}
                checked={hidden}
                onChange={(e) => open(view.path, e.target.checked)}
              />
              显示隐藏目录
            </label>
          )}
          {view && (
            <p className="folder-selected">
              <FolderOpen />
              {view.path}
            </p>
          )}
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!view || (!exporting && !view.parent) || busy || !!error}
            onClick={() => select(view)}
          >
            选择此目录
          </button>
        </div>
      </div>
    </Modal>
  )
}
