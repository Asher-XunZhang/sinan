import { Reply } from './reply'
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { headers, request } from './request'

const Context = createContext(null)
// Fetch only visible prose. Collapsed details and off-screen history do
// not start model calls. Batching also coalesces copies used more than once.
export function Briefs({ org, children }) {
  const view = useMemo(() => {
    const pending = new Map(),
      ready = new Map()
    let timer,
      working = false
    function schedule(ms = 150) {
      if (!working && !timer && pending.size)
        timer = setTimeout(async () => {
          timer = null
          const texts = []
          let length = 0
          for (const text of pending.keys()) {
            length += JSON.stringify(text).length
            if (length > 20000 || texts.length >= 40) break
            texts.push(text)
          }
          if (!texts.length) return
          working = true
          try {
            const res = await request('/api/briefs', {
              method: 'POST',
              headers: { ...headers, 'Content-Type': 'application/json' },
              body: JSON.stringify({ org, texts }),
            })
            if (!res.ok) throw Error()
            const { copies } = await res.json()
            texts.forEach((text, i) => {
              if (!copies[i]) return
              ready.set(text, copies[i])
              for (const cb of pending.get(text) || []) cb(copies[i])
              pending.delete(text)
            })
          } catch {
            for (const text of texts) pending.delete(text)
          } finally {
            working = false
            schedule(1800)
          }
        }, ms)
    }
    return {
      show(text, cb) {
        if (ready.has(text)) {
          cb(ready.get(text))
          return
        }
        if (!pending.has(text)) pending.set(text, new Set())
        const observers = pending.get(text)
        observers.add(cb)
        schedule()
        return () => {
          observers.delete(cb)
          if (!observers.size) pending.delete(text)
        }
      },
      stop: () => {
        clearTimeout(timer)
        pending.clear()
      },
    }
  }, [org])
  useEffect(() => () => view.stop(), [view])
  return <Context.Provider value={view}>{children}</Context.Provider>
}
export function Copy({ children: text, block = false }) {
  const view = useContext(Context)
  const [value, set] = useState(null),
    [original, toggle] = useState(false)
  const slot = useRef(null)
  const [full, expand] = useState(false)
  useEffect(() => {
    toggle(false)
    expand(false)
    set(null)
    if (!slot.current || !text || typeof text !== 'string' || text.length > 6000 || !view) return
    let cancel
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      observer.disconnect()
      cancel = view.show(text, (copy) => set({ text, copy }))
    })
    observer.observe(slot.current)
    return () => {
      observer.disconnect()
      cancel?.()
    }
  }, [text, view])
  const valueNow = value?.text === text ? value?.copy : null
  const lead = valueNow?.lead
  const body = valueNow?.text || text
  const Tag = block ? 'div' : 'span'
  const display = original ? text : (!full && lead) || body
  return (
    <Tag ref={slot} className="brief-copy">
      {block ? <Reply>{display}</Reply> : display}
      {lead && !original && (
        <button type="button" className="read-source" aria-expanded={full} onClick={() => expand(!full)}>
          {full ? '收起说明' : '展开说明'}
        </button>
      )}
      {(lead || body !== text) && (
        <button
          type="button"
          className="read-source"
          aria-pressed={original}
          onClick={() => {
            toggle(!original)
            expand(false)
          }}
        >
          {original ? '看简报' : '看原文'}
        </button>
      )}
    </Tag>
  )
}
