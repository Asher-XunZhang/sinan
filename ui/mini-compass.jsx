import React, { useEffect, useRef, useState } from 'react'
import { Activity, WifiOff } from 'lucide-react'
import './mini-compass.css'

function Compass() {
  return (
    <svg className="mini-dial" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="26.5" fill="none" stroke="currentColor" strokeOpacity=".16" />
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity=".62">
        <path d="M28 5v3M28 48v3M5 28h3M48 28h3" />
      </g>
      <g transform="translate(28 28) rotate(38)">
        <path d="M-6 0 -1.2 -20Q0 -23 1.2 -20L6 0Z" fill="currentColor" />
        <path d="M-6 0 -1.2 20Q0 23 1.2 20L6 0Z" fill="#E79A33" />
        <path d="M0 -21.5 6 0 0 21.5Z" fill="#102e28" opacity=".15" />
        <circle r="4.1" fill="#fff" />
        <circle r="2.4" fill="#175E53" />
      </g>
    </svg>
  )
}

const number = (n) => (n > 99 ? '99+' : n)
export function MiniCompass({ desktop, edge, online, count, running }) {
  const outline = React.useId()
  const pointer = useRef(null)
  const swallow = useRef(false)
  const [moving, setMoving] = useState(false)
  const [hover, setHover] = useState(false)
  const [slim, setSlim] = useState(false)
  const button = useRef(null)
  const dock = edge && !moving ? edge : null
  const tab = dock && slim
  useEffect(() => {
    if (!dock) {
      setSlim(false)
      return
    }
    const timer = setTimeout(() => setSlim(!hover), hover ? 180 : 550)
    return () => clearTimeout(timer)
  }, [dock, hover])
  function cancel() {
    if (pointer.current?.moved) desktop.moveMini({ phase: 'cancel' })
    pointer.current = null
    setMoving(false)
  }
  useEffect(() => {
    button.current.focus({ preventScroll: true })
    window.addEventListener('blur', cancel)
    return () => window.removeEventListener('blur', cancel)
  }, [])
  function down(e) {
    if (e.button !== 0 || !e.isPrimary) return
    e.currentTarget.setPointerCapture(e.pointerId)
    swallow.current = false
    pointer.current = { id: e.pointerId, x: e.screenX, y: e.screenY }
  }
  function move(e) {
    const start = pointer.current
    if (!start || start.id !== e.pointerId) return
    if (!start.moved) {
      if (Math.hypot(e.screenX - start.x, e.screenY - start.y) < 4) return
      swallow.current = start.moved = true
      setMoving(true)
      setSlim(false)
      desktop.moveMini({ phase: 'start', x: start.x, y: start.y })
    }
    desktop.moveMini({ phase: 'move', x: e.screenX, y: e.screenY })
  }
  function up(e) {
    if (pointer.current?.id !== e.pointerId) return
    if (pointer.current.moved) {
      desktop.moveMini({ phase: 'drop', x: e.screenX, y: e.screenY })
      setMoving(false)
      // A captured pointer might have left before the native window caught up.
      setHover(false)
    }
    pointer.current = null
  }
  const active = !online || count > 0 || running > 0
  const status = !online
    ? '服务离线'
    : active
      ? [count && count + ' 项待决策', running && running + ' 项执行中'].filter(Boolean).join('，')
      : '在线，暂无待决策或执行中的任务'
  return (
    <div
      className="mini-anchor"
      data-side={dock || undefined}
      data-tab={tab || undefined}
      data-moving={moving || undefined}
      data-active={active || undefined}
      data-long={(online && (running > 99 || count > 99)) || undefined}
    >
      <svg width="0" height="0" aria-hidden="true">
        <clipPath id={outline} clipPathUnits="objectBoundingBox">
          <path className="mini-outline" />
        </clipPath>
      </svg>
      <button
        ref={button}
        type="button"
        className="float-mini"
        aria-label="展开悬浮窗"
        aria-description={status}
        title={'司南 · ' + status + '\n点按展开，拖至屏幕边缘吸附，Shift + 方向键贴边'}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => setHover(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && pointer.current) {
            e.stopPropagation()
            cancel()
          }
          if (e.shiftKey && /^Arrow(Left|Right|Up|Down)$/.test(e.key)) {
            e.preventDefault()
            setHover(false)
            desktop.moveMini({
              phase: 'dock',
              edge: { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom' }[e.key],
            })
          }
        }}
        onClick={(e) => {
          if (!e.detail || !swallow.current) desktop.mode('float')
        }}
      >
        <span className="mini-content" style={{ clipPath: 'url(#' + outline + ')' }} aria-hidden="true">
          <Compass />
        </span>
        {active && (
          <span className="mini-summary" aria-hidden="true">
            {!online ? (
              <span className="mini-off">
                <WifiOff />
              </span>
            ) : (
              <>
                {count > 0 && <span className="mini-pending">{number(count)}</span>}
                {running > 0 && (
                  <span className="mini-busy">
                    <Activity />
                    {number(running)}
                  </span>
                )}
              </>
            )}
          </span>
        )}
      </button>
    </div>
  )
}
