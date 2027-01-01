// Fixed layers (including portals) share the native overlay's CSS coordinates.
export function captionHeight() {
  if (
    !document.documentElement.hasAttribute('data-windows') ||
    !document.querySelector(".shell[data-desktop='main']")
  )
    return 0
  return navigator.windowControlsOverlay?.getTitlebarAreaRect().bottom || 36
}

export function popupPadding(gap = 10) {
  const height = captionHeight()
  return height ? { top: height + gap, right: gap, bottom: gap, left: gap } : gap
}
