// Positions and routes are computed together, in React Flow coordinates.
// A subtree owns its complete horizontal span, including varying instance sizes.
export const W = 198,
  H = 108
const siblingGap = 28,
  groupGap = 52,
  laneGap = 36

export function layout(roles, fold, compact, sizes = new Map(), links = []) {
  const children = new Map(),
    poses = new Map(),
    boxes = new Map(),
    layers = [],
    routes = new Map()
  for (const r of roles) {
    if (!children.has(r.parent)) children.set(r.parent, [])
    children.get(r.parent).push(r)
  }
  const root = roles.find((r) => !r.parent)
  const subtree = (r, depth) => {
    const row = (layers[depth] ??= [])
    row.push(r)
    const { width = compact ? 272 : W, height = compact ? 64 : H } = sizes.get(r.id) || {}
    const box = { width, height, depth, id: r.id, parent: r.parent }
    boxes.set(r.id, box)
    box.children = (fold.has(r.id) ? [] : children.get(r.id) || []).map((c) => subtree(c, depth + 1))
    const gap = box.children.some((c) => c.children.length) ? groupGap : siblingGap
    let cursor = 0
    for (const child of box.children) {
      child.left = cursor
      cursor += child.span + gap
    }
    box.contents = Math.max(0, cursor - gap)
    box.span = Math.max(box.contents, width)
    return box
  }
  const head = subtree(root, 0)
  // A compact view is an outline. Leave an empty gutter for each ancestor.
  let cursor = 0
  const place = (b, left) => {
    b.x = compact ? b.depth * 36 : left + (b.span - b.width) / 2
    b.cx = b.x + b.width / 2
    if (compact) {
      b.y = cursor
      cursor += b.height + 17
    }
    const start = left + (b.span - b.contents) / 2
    for (const c of b.children) place(c, start + c.left)
  }
  place(head, (W - head.span) / 2)
  const visible = links.filter((l) => boxes.has(l.source) && boxes.has(l.target))
  if (!compact) {
    // Move related leaves toward the neighboring team, without changing
    // department order. Temporary dispatches never reshuffle the roster.
    const affinity = new Map()
    for (const link of visible) {
      if (!link.kind) continue
      const a = boxes.get(link.source),
        b = boxes.get(link.target)
      if (a.depth !== b.depth || a.parent === b.parent) continue
      const toward = Math.sign(b.cx - a.cx)
      affinity.set(a.id, (affinity.get(a.id) || 0) + toward)
      affinity.set(b.id, (affinity.get(b.id) || 0) - toward)
    }
    for (const b of boxes.values()) {
      if (b.children.length < 2 || b.children.some((c) => c.children.length)) continue
      b.children.sort((a, c) => (affinity.get(a.id) || 0) - (affinity.get(c.id) || 0))
      let offset = 0
      for (const child of b.children) {
        child.left = offset
        offset += child.span + siblingGap
      }
    }
    place(head, (W - head.span) / 2)
  }
  if (compact) {
    const right = Math.max(...Array.from(boxes.values(), (b) => b.x + b.width))
    const lanes = []
    for (const line of visible) {
      const a = boxes.get(line.source),
        b = boxes.get(line.target)
      const sy = a.y + a.height / 2,
        ty = b.y + b.height / 2
      const x = right + 30 + 18 * reserve(lanes, sy, ty)
      routes.set(line.id, {
        points: [
          [a.x + a.width, sy],
          [x, sy],
          [x, ty],
          [b.x + b.width, ty],
        ],
      })
    }
  } else {
    // Each relation occupies a track in a gap between rows. Long links go
    // around intermediate levels rather than passing through another team.
    const bands = layers.map((row) => ({
      height: Math.max(...row.map((r) => boxes.get(r.id).height)),
      lanes: [],
    }))
    const left = (W - head.span) / 2,
      right = left + head.span
    const rails = [[], []],
      ports = new Map()
    const plans = visible.map((line) => {
      const a = boxes.get(line.source),
        b = boxes.get(line.target)
      const reverse = a.depth > b.depth,
        from = reverse ? b : a,
        to = reverse ? a : b
      const same = from.depth === to.depth
      const start = port(from, to, 'bottom'),
        end = port(to, from, same ? 'bottom' : 'top')
      return { line, from, to, same, start, end, reverse }
    })
    function port(b, other, side) {
      const key = b.id + '/' + side
      if (!ports.has(key)) ports.set(key, [])
      const port = { box: b, dx: other.cx - b.cx, side }
      ports.get(key).push(port)
      return port
    }
    // Fan out shared endpoints. Nearest targets take the inner tracks.
    for (const list of ports.values()) {
      list.sort((a, b) => Math.sign(a.dx) - Math.sign(b.dx) || b.dx - a.dx)
      const n = list.length,
        center = list[0].box.cx
      const gap = Math.min(18, (list[0].box.width - 48) / (n + 1))
      list.forEach((p, i) => {
        const slot = i - Math.floor(n / 2)
        p.x =
          n === 1 && p.side === 'bottom' && !p.box.children.length
            ? center
            : center + gap * (slot < 0 ? slot : slot + 1)
      })
    }
    plans.sort((a, b) => Math.abs(a.from.cx - a.to.cx) - Math.abs(b.from.cx - b.to.cx))
    for (const p of plans) {
      const { from, to, start, end } = p
      p.band = bands[from.depth]
      if (to.depth - from.depth > 1) {
        const side = from.cx + to.cx > left + right ? 1 : 0
        const distance = 54 + 22 * reserve(rails[side], from.depth, to.depth)
        p.rail = side ? right + distance : left - distance
        p.last = bands[to.depth - 1]
        p.tail = reserve(p.last.lanes, p.rail, end.x)
      }
      p.lane = reserve(p.band.lanes, start.x, p.rail ?? end.x)
    }
    let y = 0
    layers.forEach((row, i) => {
      const band = bands[i]
      for (const r of row) boxes.get(r.id).y = y
      band.first = y + band.height + 36
      // Reserve a separate band for the solid reporting lines.
      band.bus = y + band.height + 48 + laneGap * band.lanes.length
      y = band.bus + 48
    })
    const verticals = []
    for (const b of boxes.values()) {
      if (b.children.length) verticals.push([b.cx, b.y + b.height, bands[b.depth].bus])
      if (b.depth) verticals.push([b.cx, bands[b.depth - 1].bus, b.y])
      b.bus = bands[b.depth].bus
    }
    for (const { from, to, same, start, end, band, lane, rail, last, tail, line, reverse } of plans) {
      const mid = band.first + lane * laneGap
      const points = [
        [start.x, from.y + from.height],
        [start.x, mid],
      ]
      let dest = mid
      if (rail != null) {
        dest = last.first + tail * laneGap
        points.push([rail, mid], [rail, dest])
      }
      points.push([end.x, dest], [end.x, to.y + (same ? to.height : 0)])
      for (let i = 1; i < points.length; i += 2)
        verticals.push([points[i][0], points[i - 1][1], points[i][1]])
      routes.set(line.id, { points: reverse ? points.reverse() : points })
    }
    for (const route of routes.values()) route.label = labelPosition(route.points, verticals)
  }
  for (const b of boxes.values()) poses.set(b.id, { x: b.x, y: b.y })
  const xs = [],
    ys = []
  for (const b of boxes.values()) {
    xs.push(b.x, b.x + b.width)
    ys.push(b.y, b.y + b.height)
  }
  for (const { points, label } of routes.values()) {
    for (const [x, y] of points) {
      xs.push(x)
      ys.push(y)
    }
    if (label) {
      xs.push(label.x - 42, label.x + 42)
      ys.push(label.y - 16, label.y + 16)
    }
  }
  const x = Math.min(...xs),
    y = Math.min(...ys)
  return {
    layers,
    poses,
    children,
    boxes,
    routes,
    bounds: { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y },
  }
}

function reserve(tracks, a, b) {
  const start = Math.min(a, b),
    end = Math.max(a, b)
  let index = tracks.findIndex((row) => row.every(([l, r]) => end < l || start > r))
  if (index < 0) index = tracks.push([]) - 1
  tracks[index].push([start, end])
  return index
}

// Labels can move along a track. If no clear interval remains, the edge
// keeps its accessible name and click target, without covering another line.
function labelPosition(points, verticals) {
  let best,
    length = 94
  for (let i = 2; i < points.length; i += 2) {
    const [a, y] = points[i - 1],
      b = points[i][0]
    const min = Math.min(a, b),
      max = Math.max(a, b)
    const cuts = verticals
      .filter(([x, t, u]) => x > min && x < max && y >= Math.min(t, u) - 15 && y <= Math.max(t, u) + 15)
      .map((v) => v[0])
    let start = min
    for (const end of [...cuts.sort((a, b) => a - b), max]) {
      if (end - start >= length) {
        length = end - start
        best = { x: (start + end) / 2, y }
      }
      start = end
    }
  }
  return best
}

// Round orthogonal bends without changing ports or the chosen track.
export function roundedPath(points) {
  let d = 'M ' + points[0].join(' ')
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i],
      [ax, ay] = points[i - 1],
      [bx, by] = points[i + 1]
    const r = Math.min(10, Math.hypot(ax - x, ay - y) / 2, Math.hypot(bx - x, by - y) / 2)
    d +=
      ' L ' +
      (x + Math.sign(ax - x) * r) +
      ' ' +
      (y + Math.sign(ay - y) * r) +
      ' Q ' +
      x +
      ' ' +
      y +
      ' ' +
      (x + Math.sign(bx - x) * r) +
      ' ' +
      (y + Math.sign(by - y) * r)
  }
  return d + ' L ' + points.at(-1).join(' ')
}
