import React, { useState, useEffect, useRef } from 'react'
import {
  ArrowUp,
  ChevronRight,
  Folder,
  HardDrive,
  ArrowRight,
  RefreshCw,
  Search,
  House,
} from 'lucide-react'
import { Modal, IconBtn } from './common'
import { readJSON, headers } from './request'

async function readDirectory(options) {
  const { ok, body } = await readJSON('/api/directories', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  })
  if (!ok) throw Error(body.error)
  return body
}

export function DirectoryPicker({ initial, close, select, exporting = false }) {
  const [view, show] = useState(null),
    [hidden, toggle] = useState(false)
  const [search, filter] = useState(''),
    [error, alert] = useState(''),
    [busy, load] = useState(true)
  const [count, more] = useState(100)
  const list = useRef(),
    trail = useRef()
  const [address, changeAddress] = useState(initial || '')
  const [drives, setDrives] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const navigation = useRef(0)
  const path = /^[a-z]:$/i.test(address.trim()) ? address.trim() + '\\' : address.trim()
  const changed = path !== view?.path
  async function refresh() {
    setRefreshing(true)
    try {
      const { drives } = await readDirectory({ drivesOnly: true })
      setDrives(drives)
    } catch {
      setDrives([])
    } finally {
      setRefreshing(false)
    }
  }
  async function open(path, includeHidden = hidden, confirm = false) {
    const token = ++navigation.current
    load(true)
    toggle(includeHidden)
    alert('')
    try {
      const data = await readDirectory({ path, hidden: includeHidden })
      if (token !== navigation.current) return
      show(data)
      changeAddress(data.path)
      filter('')
      more(100)
      if (confirm && (exporting || data.parent)) select(data)
    } catch (err) {
      if (token !== navigation.current) return
      if (path) changeAddress(path)
      toggle(hidden)
      alert(err.message || '读取目录失败，请重试。')
    } finally {
      if (token === navigation.current) load(false)
    }
  }
  useEffect(() => {
    refresh()
    open(path)
    function escape(e) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        close()
      }
    }
    document.addEventListener('keydown', escape, true)
    return () => {
      navigation.current++
      document.removeEventListener('keydown', escape, true)
    }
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
          <div className="folder-address">
            <input
              aria-label="目录路径"
              placeholder="输入或粘贴完整路径"
              spellCheck={false}
              value={address}
              readOnly={busy}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                changeAddress(e.target.value)
                alert('')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  if (path && !busy) open(path)
                }
              }}
            />
            <IconBtn title="前往目录" disabled={!path || busy} onClick={() => open(path)}>
              <ArrowRight />
            </IconBtn>
          </div>
          {drives && (
            <div className="drive-list" role="group" aria-label="此电脑">
              <b>此电脑</b>
              {drives.map((drive) => (
                <button
                  type="button"
                  key={drive}
                  title={drive}
                  disabled={busy}
                  aria-pressed={view?.crumbs[0].path.toLowerCase() === drive.toLowerCase()}
                  onClick={() => open(drive)}
                >
                  <HardDrive />
                  {drive.slice(0, 2)}
                </button>
              ))}
              {!drives.length && <small>未读到盘符，可输入路径</small>}
              <IconBtn title="刷新盘符" disabled={refreshing} onClick={refresh}>
                <RefreshCw />
              </IconBtn>
            </div>
          )}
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
                disabled={busy || changed}
                checked={hidden}
                onChange={(e) => open(view.path, e.target.checked)}
              />
              显示隐藏目录
            </label>
          )}
          {view && !changed && !exporting && !view.parent && (
            <small>请选择盘内的项目文件夹，不能直接使用根目录。</small>
          )}
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            取消
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!path || busy || (!changed && !exporting && !view?.parent)}
            onClick={() => open(path, hidden, true)}
          >
            选择此目录
          </button>
        </div>
      </div>
    </Modal>
  )
}
