import test from 'node:test'
import assert from 'node:assert/strict'
import { layout } from '../ui/graph-layout.mjs'

test('every supervisor owns a separate span; deep and shared matrix edges avoid variable cards and labels', () => {
  const roles = [null, 0, 0, 0, 1, 1, 1, 1, 2, 3, 3, 5, 5, 5, 7, 10, 12, 12, 15, 18, 18].map(
    (parent, id) => ({ id: 'r' + id, parent: parent === null ? null : 'r' + parent }),
  )
  const links = [
    [8, 4],
    [8, 5],
    [8, 19],
    [3, 20],
    [10, 1],
    [4, 8],
    [7, 8],
    [12, 14],
    [12, 19],
    [2, 4],
  ].map(([a, b], i) => ({ id: 'l' + i, source: 'r' + a, target: 'r' + b, kind: 'manage' }))
  const sizes = new Map([
    ['r6', { width: 360, height: 130 }],
    ['r10', { width: 360, height: 212 }],
    ['r5', { width: 360, height: 294 }],
    ['r19', { width: 360, height: 130 }],
  ])
  for (const fold of [new Set(), new Set(['r5', 'r10']), new Set(['r2']), new Set(['r0'])]) {
    const { boxes, poses, routes } = layout(roles, fold, false, sizes, links)
    assert.deepEqual(poses, layout(roles, fold, false, sizes, links).poses)
    const rects = []
    for (const b of boxes.values()) {
      rects.push([b.x, b.x + b.width, b.y, b.y + b.height])
      if (b.children.length) {
        const min = Math.min(...b.children.map((c) => c.cx)),
          max = Math.max(...b.children.map((c) => c.cx))
        assert.ok(min <= b.cx && max >= b.cx)
        for (const sibling of boxes.values())
          if (sibling !== b && sibling.depth === b.depth) assert.ok(sibling.cx < min || sibling.cx > max)
      }
    }
    for (const link of links) {
      const route = routes.get(link.id)
      if (!boxes.has(link.source) || !boxes.has(link.target)) {
        assert.ok(!route)
        continue
      }
      const { points, label } = route
      for (const [i, [x, y]] of points.entries()) {
        if (i === 0) continue
        const [px, py] = points[i - 1]
        assert.ok(px === x || py === y)
        for (const b of boxes.values()) {
          assert.ok(
            Math.max(px, x) <= b.x ||
              Math.min(px, x) >= b.x + b.width ||
              Math.max(py, y) <= b.y ||
              Math.min(py, y) >= b.y + b.height,
            link.id + ' crosses ' + b.id,
          )
        }
      }
      if (label) rects.push([label.x - 41, label.x + 41, label.y - 15, label.y + 15])
    }
    for (const [i, [l, r, t, b]] of rects.entries())
      for (const [ll, rr, tt, bb] of rects.slice(i + 1)) assert.ok(r <= ll || l >= rr || b <= tt || t >= bb)
  }
})
