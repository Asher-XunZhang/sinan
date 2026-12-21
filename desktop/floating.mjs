// Position in display-independent screen coordinates, including negative screen origins.
// The transparent square leaves room for the longest side tab and the ring's shadow.
export const sides = ['left', 'right', 'top', 'bottom']
const halfMini = (zoom) => Math.ceil(128 * zoom) / 2
const clamp = (n, min, max) => Math.round(Math.min(max, Math.max(min, n)))
export function miniBounds(area, point, zoom, edge = null) {
  const size = Math.min(area.width, area.height, halfMini(zoom) * 2)
  const x = clamp(point.x - size / 2, area.x, area.x + area.width - size)
  const y = clamp(point.y - size / 2, area.y, area.y + area.height - size)
  const bounds = { x, y, width: size, height: size }
  if (edge === 'left') bounds.x = area.x
  if (edge === 'right') bounds.x = area.x + area.width - size
  if (edge === 'top') bounds.y = area.y
  if (edge === 'bottom') bounds.y = area.y + area.height - size
  return bounds
}

// Snap on release, not while crossing an edge. Rank corners by cursor position.
export function dropEdge(area, center, pointer, zoom) {
  const distances = ({ x, y }) => [
    x - area.x,
    area.x + area.width - x,
    y - area.y,
    area.y + area.height - y,
  ]
  const cursor = distances(pointer)
  // Snap as soon as the transparent host touches the work area. macOS can
  // stop the host there while the 60px dial is still 34px away at 1x.
  const candidates = distances(center)
    .map((distance, i) => ({ distance, i }))
    .filter(({ distance }) => distance <= Math.ceil(halfMini(zoom)) + 2)
    .sort((a, b) => Math.abs(cursor[a.i]) - Math.abs(cursor[b.i]))
  return sides[candidates[0]?.i] ?? null
}
