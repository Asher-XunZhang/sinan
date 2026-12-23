import { Reply } from './reply'
import React, { createContext, useContext, useState, useEffect } from 'react'
import { request, headers } from './request'
import { phases } from './common'
const Context = createContext([])
export const useStreams = () => useContext(Context)
export function Streams({ org, enabled, children }) {
  const [current, show] = useState([])
  useEffect(() => {
    show([])
    if (!enabled) return
    const control = new AbortController()
    const { signal } = control
    const bridge = !!window.sinanRequest
    let timer
    const pending = new Map()
    function update(frame) {
      if (signal.aborted || frame.org !== org) return
      if (frame.done) {
        clearTimeout(pending.get(frame.id))
        pending.set(
          frame.id,
          setTimeout(() => {
            pending.delete(frame.id)
            show((prev) => prev.filter((x) => x.id !== frame.id))
          }, 1100),
        )
        return
      }
      show((prev) => [...prev.filter((x) => x.id !== frame.id), frame])
    }
    async function connect() {
      let delay = bridge ? 180 : 100
      try {
        const res = await request('/api/replies', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ org, stream: !bridge }),
          signal,
        })
        if (!res.ok) throw Error()
        if (bridge) {
          const { frames } = await res.json()
          if (!signal.aborted) show(frames)
        } else {
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
          let pending = ''
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            const lines = (pending + value).split('\n')
            pending = lines.pop()
            for (const line of lines) if (line) update(JSON.parse(line))
          }
        }
      } catch {
        delay = 1000
      }
      if (!signal.aborted) timer = setTimeout(connect, delay)
    }
    connect()
    return () => {
      control.abort()
      clearTimeout(timer)
      for (const id of pending.values()) clearTimeout(id)
    }
  }, [org, enabled])
  return (
    <Context.Provider value={enabled ? current.filter((x) => x.org === org) : []}>
      {children}
    </Context.Provider>
  )
}
export function LiveSteps({ j, includes = () => true }) {
  const frames = useStreams()
  if (j?.status !== 'running') return null
  return frames
    .filter(
      (x) =>
        !x.progress &&
        x.phase &&
        x.job === j.id &&
        includes(x) &&
        (x.phase === 'meeting'
          ? j.meetings?.some((m) => m.status === 'discussing')
          : j.live?.some(
              (step) =>
                step.actor === x.actor && step.instanceId === x.instanceId && step.phase === x.phase,
            )),
    )
    .map((x) => (
      <article className="live-step" key={x.id}>
        <small>
          {x.role}
          {x.instanceNumber ? ' #' + x.instanceNumber : ''} ·{' '}
          {x.phase === 'meeting' ? '会议发言' : phases[x.phase]} · 生成中
        </small>
        <Reply streaming response={x.id} turn={j.id}>
          {x.text}
        </Reply>
      </article>
    ))
}
