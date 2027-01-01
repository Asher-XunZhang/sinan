import { captionHeight } from './window-insets'
import React, { useEffect, useState, useRef, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { Check, X, Pencil, MessageSquareText, Trash2 } from 'lucide-react'
import './annotations.css'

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
    top: box.top < 50 + captionHeight() ? box.bottom + 6 : box.top - 42,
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
function findRange(note, root = document) {
  const origin = [...root.querySelectorAll('[data-response]')].find(
    (el) =>
      el.dataset.response === note.source.messageId || el.dataset.legacyResponse === note.source.messageId,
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
      for (
        let parent = origin.closest('details');
        parent;
        parent = parent.parentElement?.closest('details')
      )
        parent.open = true
      const log = origin.closest('.process-events')
      if (log) {
        const bounds = log.getBoundingClientRect(),
          box = range.getBoundingClientRect()
        if (box.top < bounds.top || box.bottom > bounds.bottom)
          log.scrollTop += box.top - bounds.top - log.clientHeight / 2
      }
      return range
    }
    n = end
  }
}
function locate(note) {
  const range = findRange(note)
  if (!range) return
  range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
  const selection = window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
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
    // Pressing on text blurs the previously focused role button or composer.
    // Only losing the window itself cancels a drag.
    window.addEventListener(
      'blur',
      () => {
        dragging = false
        hide()
      },
      { signal: events.signal },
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
export function Annotations({ notes }) {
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
            {n.annotation && <p>{n.annotation}</p>}
          </div>
        </div>
      ))}
    </div>
  )
}

// Drafts stay in the composer. Only position and the original value are transient.
function Editor({ note, index, original, feed, update, remove, close }) {
  const box = useRef(null),
    input = useRef(null),
    pin = useRef(null)
  const [missing, warn] = useState(false)
  const [expanded, grow] = useState(false)
  useLayoutEffect(() => {
    const el = box.current,
      editor = input.current,
      marker = pin.current,
      root = feed.current
    const range = findRange(note, root)
    if (range) {
      const rect = range.getBoundingClientRect()
      const frame = root.getBoundingClientRect()
      if (original || rect.top < frame.top + 60 || rect.bottom > frame.bottom - 50)
        root.scrollTop += rect.top - frame.top - frame.height * 0.5
      if (CSS.highlights && window.Highlight) CSS.highlights.set('sinan-note', new Highlight(range))
      else {
        const selection = window.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
      }
    } else warn(true)
    function position() {
      const frame = root.getBoundingClientRect()
      const anchor = range?.getBoundingClientRect()
      const x = anchor ? anchor.left + anchor.width / 2 : frame.left + frame.width / 2
      const top = anchor?.top ?? frame.bottom
      const above = top - el.offsetHeight - 38
      const minTop = 8 + captionHeight()
      const below = above < minTop
      const y = below ? (anchor?.bottom ?? frame.top) + 38 : above
      el.style.top = Math.max(minTop, Math.min(innerHeight - el.offsetHeight - 8, y)) + 'px'
      el.style.left =
        Math.max(10, Math.min(innerWidth - el.offsetWidth - 10, x - el.offsetWidth / 2)) + 'px'
      marker.hidden = !range || top < frame.top || top > frame.bottom
      marker.style.left = Math.max(18, Math.min(innerWidth - 18, x)) + 'px'
      marker.style.top = (below ? anchor?.bottom + 3 : top - 31) + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(el)
    observer.observe(root)
    if (root.firstElementChild) observer.observe(root.firstElementChild)
    window.addEventListener('resize', position)
    document.addEventListener('scroll', position, true)
    const outside = (e) => {
      if (!el.contains(e.target)) close(false)
    }
    document.addEventListener('pointerdown', outside, true)
    editor.focus({ preventScroll: true })
    editor.setSelectionRange(editor.value.length, editor.value.length)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('scroll', position, true)
      window.removeEventListener('resize', position)
      CSS.highlights?.delete('sinan-note')
    }
  }, [note.id])
  useLayoutEffect(() => {
    const editor = input.current
    const multiline = editor.value.includes('\n') || editor.scrollHeight > editor.clientHeight
    grow(multiline || !!original || missing)
  }, [note.annotation, expanded, missing])
  function cancel() {
    if (original) update(original.annotation)
    else remove()
    close()
  }
  return createPortal(
    <>
      <span className="note-pin" ref={pin} aria-hidden="true">
        {index + 1}
      </span>
      <div
        ref={box}
        className={'note-editor ' + (expanded ? 'expanded' : 'compact')}
        role="dialog"
        aria-label="编辑注释"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            cancel()
          }
        }}
      >
        {missing && <small>原文已不可见，保留选文「{note.text}」</small>}
        <textarea
          aria-label={'批注 ' + (index + 1)}
          rows={1}
          value={note.annotation}
          maxLength={2000}
          placeholder="添加批注…"
          ref={input}
          onChange={(e) => update(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.nativeEvent.keyCode !== 229
            ) {
              e.preventDefault()
              close()
            }
          }}
        />
        <div>
          {expanded && (
            <>
              <button
                type="button"
                className="icon"
                aria-label="删除此注释"
                onClick={() => {
                  remove()
                  close()
                }}
              >
                <Trash2 />
              </button>
              <button type="button" className="note-cancel" onClick={cancel}>
                取消
              </button>
            </>
          )}
          <button type="button" className="note-save" aria-label="保存注释" onClick={() => close()}>
            {expanded ? '保存' : <Check />}
          </button>
        </div>
      </div>
    </>,
    document.body,
  )
}

function NoteList({ anchor, notes, open, drop, hide }) {
  const pop = useRef(null)
  useLayoutEffect(() => {
    const el = pop.current
    function place() {
      const rect = anchor.current.getBoundingClientRect()
      el.style.left = Math.max(10, Math.min(rect.left, innerWidth - el.offsetWidth - 10)) + 'px'
      const available = rect.top - captionHeight()
      const above = available >= innerHeight - rect.bottom
      el.style.maxHeight = Math.min(360, (above ? available : innerHeight - rect.bottom) - 16) + 'px'
      el.style.top = (above ? rect.top - el.offsetHeight - 6 : rect.bottom + 6) + 'px'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(el)
    const outside = (e) => {
      if (!el.contains(e.target) && !anchor.current.contains(e.target)) hide()
    }
    const escape = (e) => {
      if (e.key === 'Escape') {
        hide()
        anchor.current?.focus()
      }
    }
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [])
  return createPortal(
    <ol ref={pop} className="note-menu" aria-label="待发送注释">
      {notes.map((note, i) => (
        <li key={note.id}>
          <span>{i + 1}.</span>
          <button type="button" className="note-excerpt" onClick={() => open(note)}>
            <small>所选文本</small>
            <span>{note.text}</span>
            {note.annotation && <small>{note.annotation}</small>}
          </button>
          <button
            type="button"
            className="icon"
            aria-label={'编辑注释 ' + (i + 1)}
            onClick={() => open(note)}
          >
            <Pencil />
          </button>
          <button
            type="button"
            className="icon"
            aria-label={'删除注释 ' + (i + 1)}
            onClick={() => drop(note.id)}
          >
            <Trash2 />
          </button>
        </li>
      ))}
    </ol>,
    document.body,
  )
}
export function AnnotationDrafts({ feed, notes, edit }) {
  const [active, focus] = useState(null),
    [list, show] = useState(false)
  const anchor = useRef(null)
  const index = notes.findIndex((n) => n.id === active?.id)
  const drop = (id) => {
    edit((old) => old.filter((n) => n.id !== id))
    if (notes.length === 1) show(false)
  }
  function close(restore = true) {
    focus(null)
    if (restore)
      feed.current?.parentElement.querySelector('.chat-bottom textarea')?.focus({ preventScroll: true })
  }
  return (
    <>
      <Selection
        feed={feed}
        add={(note) => {
          show(false)
          edit((old) => [...old, note])
          focus({ id: note.id })
        }}
      />
      {!!notes.length && (
        <div className="note-chip">
          <button ref={anchor} type="button" aria-expanded={list} onClick={() => show(!list)}>
            <MessageSquareText />
            {notes.length} 条注释
          </button>
          <button
            type="button"
            aria-label="移除全部注释"
            onClick={() => {
              show(false)
              edit([])
            }}
          >
            <X />
          </button>
        </div>
      )}
      {list && notes.length > 0 && (
        <NoteList
          {...{ anchor, notes, drop }}
          hide={() => show(false)}
          open={(note) => {
            show(false)
            focus({ id: note.id, original: note })
          }}
        />
      )}
      {index !== -1 && (
        <Editor
          key={active.id}
          {...{ feed, index, close }}
          original={active.original}
          note={notes[index]}
          remove={() => drop(active.id)}
          update={(value) =>
            edit((old) => old.map((n) => (n.id === active.id ? { ...n, annotation: value } : n)))
          }
        />
      )}
    </>
  )
}
