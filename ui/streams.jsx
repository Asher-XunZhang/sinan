import { Reply } from './reply'
import React, { createContext, useContext, useState, useEffect, useLayoutEffect, useRef } from 'react'
import { replyBuffer } from './reply-frames'
import { request, headers } from './request'
import { phases } from './common'
const Context = createContext([])
export const useStreams = () => useContext(Context)
export function Streams({ org, jobs, seq, enabled, children }) {
  const [current, show] = useState([])
  const snapshot = useRef()
  const buffer = useRef()
  useLayoutEffect(() => {
    snapshot.current = { org, jobs, seq }
    if (enabled && buffer.current) show(buffer.current.read(snapshot.current))
  }, [org, seq, enabled])
  useEffect(() => {
    show([])
    if (!enabled) return
    const control = new AbortController()
    const { signal } = control
    const bridge = !!window.sinanRequest
    let timer
    const replies = (buffer.current = replyBuffer(org.id))
    const refresh = () => {
      if (!signal.aborted) show(replies.read(snapshot.current))
    }
    async function connect() {
      let delay = bridge ? 180 : 100
      try {
        const res = await request('/api/replies', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ org: org.id, stream: !bridge }),
          signal,
        })
        if (!res.ok) throw Error()
        if (bridge) {
          replies.replace(await res.json())
          refresh()
        } else {
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
          let pending = ''
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            const lines = (pending + value).split('\n')
            pending = lines.pop()
            for (const line of lines) if (line) replies.put(JSON.parse(line))
            refresh()
          }
        }
      } catch {
        if (!signal.aborted) show([])
        delay = 1000
      }
      if (!signal.aborted) timer = setTimeout(connect, delay)
    }
    connect()
    return () => {
      control.abort()
      clearTimeout(timer)
      buffer.current = null
    }
  }, [org.id, enabled])
  return (
    <Context.Provider value={enabled ? current.filter((x) => x.org === org.id) : []}>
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
