import React, { useEffect, useRef, useState } from 'react'
import { WifiOff } from 'lucide-react'
import './mini-compass.css'

function Compass() {
  return (
    <svg className="mini-dial" viewBox="0 0 52 52" aria-hidden="true">
      <g transform="translate(26 26) rotate(39)">
        <path fill="currentColor" d="M-10.3 0-2.1-22Q0-27 2.1-22L10.3 0Z" />
        <path fill="var(--south)" d="M-10.3 0-2.1 22Q0 27 2.1 22L10.3 0Z" />
        <circle r="4.4" fill="var(--rim)" />
      </g>
    </svg>
  )
}

const number = (n) => (n > 99 ? '99+' : n)
export function MiniCompass({ desktop, edge, online, count, running, topic }) {
  const outline = React.useId()
  const pointer = useRef(null)
  const swallow = useRef(false)
  const [moving, setMoving] = useState(false)
  const [hover, setHover] = useState(false)
  const [keyboard, focus] = useState(false)
  const [slim, setSlim] = useState(false)
  const button = useRef(null)
  const dock = edge && !moving ? edge : null
  const tab = dock && slim && !keyboard
  useEffect(() => {
    if (!dock) {
      setSlim(false)
      return
    }
    const timer = setTimeout(() => setSlim(!hover), hover ? 180 : 550)
    return () => clearTimeout(timer)
  }, [dock, hover])
  function cancel() {
    if (pointer.current?.moved || pointer.current?.native) desktop.moveMini({ phase: 'cancel' })
    pointer.current = null
    setMoving(false)
  }
  useEffect(() => {
    button.current.focus({ preventScroll: true })
    focus(false)
    window.addEventListener('blur', cancel)
    const off =
      desktop.nativeMiniMouse &&
      desktop.onCommand((cmd) => {
        if (cmd.miniDragging && pointer.current?.native) {
          setMoving(true)
          setSlim(false)
        }
      })
    return () => {
      window.removeEventListener('blur', cancel)
      if (off) off()
    }
  }, [])
  function down(e) {
    if (e.button !== 0 || !e.isPrimary) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const native = desktop.nativeMiniMouse && e.pointerType === 'mouse'
    swallow.current = !!native
    pointer.current = { id: e.pointerId, x: e.screenX, y: e.screenY, native }
    if (native) desktop.moveMini({ phase: 'press' })
  }
  function move(e) {
    const start = pointer.current
    if (!start || start.id !== e.pointerId) return
    if (start.native) return desktop.moveMini({ phase: 'move' })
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
    if (pointer.current.native || pointer.current.moved) {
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
      data-long={(online && count > 99) || undefined}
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
        aria-description={[status, online && topic].filter(Boolean).join('，')}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible') && !pointer.current) focus(true)
        }}
        onBlur={() => focus(false)}
        title={
          '司南 · ' +
          (online && topic ? topic + ' · ' : '') +
          status +
          '\n点按展开，拖至屏幕边缘吸附，Shift + 方向键贴边'
        }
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
          if (e.key === 'Tab') focus(true)
          if (e.shiftKey && /^Arrow(Left|Right|Up|Down)$/.test(e.key)) {
            e.preventDefault()
            setHover(false)
            focus(false)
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
          {!(tab && active) && <Compass />}
          {online && running > 0 && <span className="mini-arc" />}
        </span>
        {active && (
          <span className="mini-summary" aria-hidden="true">
            {tab && <Compass />}
            {!online ? (
              <span className="mini-off">
                <WifiOff />
              </span>
            ) : (
              <>{count > 0 && <span className="mini-pending">{number(count)}</span>}</>
            )}
          </span>
        )}
      </button>
      {(hover || keyboard) && !moving && !tab && (
        <div className="mini-info" aria-hidden="true">
          <span>{!online ? '服务离线' : topic || '司南'}</span>
          {online && (
            <small>{running ? running + ' 项执行中' : count ? count + ' 项待决策' : '暂无执行任务'}</small>
          )}
        </div>
      )}
    </div>
  )
}
