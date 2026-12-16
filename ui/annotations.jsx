import React, { useEffect, useState } from 'react'
import { X } from 'lucide-react'

function selected(feed) {
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return
  const range = selection.getRangeAt(0)
  const origin =
    range.startContainer.parentElement?.closest('[data-response]') ||
    range.startContainer.closest?.('[data-response]')
  if (!origin || !feed?.contains(origin) || !origin.contains(range.endContainer)) return
  const prefix = document.createRange()
  prefix.selectNodeContents(origin)
  prefix.setEnd(range.startContainer, range.startOffset)
  const text = range.toString()
  if (!text.trim()) return
  const startOffset = prefix.toString().length
  const box = range.getBoundingClientRect()
  return {
    left: Math.max(66, Math.min(innerWidth - 66, box.left + box.width / 2)),
    top: box.top < 50 ? box.bottom + 6 : box.top - 42,
    note: {
      text,
      annotation: '',
      source: {
        messageId: origin.dataset.response,
        turnId: origin.dataset.turn,
        bodyOffsets: { startOffset, endOffset: startOffset + text.length },
      },
    },
  }
}
function locate(note) {
  const origin = [...document.querySelectorAll('[data-response]')].find(
    (el) => el.dataset.response === note.source.messageId,
  )
  if (!origin) return
  const walk = document.createTreeWalker(origin, NodeFilter.SHOW_TEXT)
  const { startOffset, endOffset } = note.source.bodyOffsets
  const range = document.createRange()
  let n = 0,
    node
  while ((node = walk.nextNode())) {
    const end = n + node.length
    if (n <= startOffset && startOffset < end) range.setStart(node, startOffset - n)
    if (n < endOffset && endOffset <= end) {
      range.setEnd(node, endOffset - n)
      if (range.toString() !== note.text) return
      origin.scrollIntoView({ block: 'center' })
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      return
    }
    n = end
  }
}
export function Selection({ feed, add }) {
  const [target, show] = useState()
  useEffect(() => {
    let dragging = false,
      frame
    const events = new AbortController()
    const options = { capture: true, signal: events.signal }
    const hide = () => {
      cancelAnimationFrame(frame)
      show(null)
    }
    const read = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => show(selected(feed.current)))
    }
    document.addEventListener(
      'mousedown',
      (e) => {
        if (e.target.closest('.quote-pop')) return
        dragging = e.button === 0 && feed.current?.contains(e.target)
        hide()
      },
      options,
    )
    document.addEventListener(
      'mouseup',
      (e) => {
        if (e.button !== 0 || !dragging) return
        dragging = false
        read()
      },
      options,
    )
    document.addEventListener(
      'selectionchange',
      () => {
        if (window.getSelection()?.isCollapsed) hide()
      },
      options,
    )
    document.addEventListener(
      'keyup',
      (e) => {
        if (e.key === 'Escape') {
          dragging = false
          hide()
        } else if (
          !dragging &&
          (e.shiftKey || e.key === 'Shift' || ((e.metaKey || e.ctrlKey) && e.key === 'a'))
        )
          read()
      },
      options,
    )
    document.addEventListener('touchend', read, options)
    document.addEventListener('scroll', hide, options)
    window.addEventListener('resize', hide, options)
    window.addEventListener(
      'blur',
      () => {
        dragging = false
        hide()
      },
      options,
    )
    return () => {
      events.abort()
      cancelAnimationFrame(frame)
    }
  }, [])
  if (!target) return null
  return (
    <button
      className="btn quote-pop"
      style={{ top: target.top, left: target.left }}
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        add({ ...target.note, id: crypto.randomUUID() })
        window.getSelection()?.removeAllRanges()
        show(null)
      }}
    >
      添加到对话
    </button>
  )
}
export function Annotations({ notes, edit }) {
  if (!notes?.length) return null
  return (
    <div className="quote-list">
      {notes.map((n, i) => (
        <div className="quote-row" key={n.id}>
          <button type="button" className="quote-ref" title="返回原文" onClick={() => locate(n)}>
            {i + 1}
          </button>
          <div>
            <details>
              <summary>{n.text}</summary>
              <p>{n.text}</p>
            </details>
            {edit ? (
              <input
                aria-label={'批注 ' + (i + 1)}
                placeholder="添加批注…"
                maxLength={2000}
                value={n.annotation}
                onChange={(e) =>
                  edit(notes.map((x) => (x === n ? { ...n, annotation: e.target.value } : x)))
                }
              />
            ) : (
              n.annotation && <p>{n.annotation}</p>
            )}
          </div>
          {edit && (
            <button
              className="textlink"
              type="button"
              aria-label={'移除引用 ' + (i + 1)}
              onClick={() => edit(notes.filter((x) => x !== n))}
            >
              <X />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
