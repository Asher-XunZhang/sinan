// Run the leading activation, including keyboard or assistive clicks. Use the
// nearest button so pressing its icon twice has the same behavior as its label.
export function protectActivations(doc) {
  let last
  const reset = () => {
    last = undefined
  }
  const onClick = (e) => {
    const b = e.target.closest?.('button,[role="button"],input[type="submit"],input[type="button"]')
    if (!b || b.disabled) return reset()
    const action = b.getAttribute('aria-label') || b.title || b.textContent.trim()
    const now = performance.now()
    const repeat = b.closest('.zooms') || /^(上一页|下一页|上页|下页|上一组|下一组)/.test(action)
    // A new single click on an already toggled filter is a reverse action.
    // A native double click still counts as one activation.
    const state = [
      b.getAttribute('aria-pressed'),
      b.getAttribute('aria-expanded'),
      b.closest('[data-page]')?.dataset.page,
    ].join('/')
    const same = last?.b === b && last.action === action && last.state === state
    // A destructive confirmation can be mounted under the pointer after the
    // first click. A physical double click must not confirm that second action.
    if (
      last &&
      ((same && now - last.at < (repeat ? 65 : 260)) ||
        (!b.closest('.zooms') &&
          e.detail > 1 &&
          now - last.at < 550 &&
          (last.b === b || !last.b.isConnected) &&
          Math.abs(e.clientX - last.x) < 5 &&
          Math.abs(e.clientY - last.y) < 5))
    ) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    last = { b, action, state, at: now, x: e.clientX, y: e.clientY }
  }
  doc.addEventListener('click', onClick, true)
  doc.addEventListener('input', reset, true)
  doc.addEventListener('cancel', reset, true)
  doc.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') reset()
    },
    true,
  )
}
