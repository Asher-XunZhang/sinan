import test from 'node:test'
import assert from 'node:assert/strict'
import { dropEdge, miniBounds } from '../desktop/floating.mjs'

test('dock at shared display seams; prefer the edge nearest the cursor at corners', () => {
  const left = { x: -1440, y: 26, width: 1440, height: 840 }
  const right = { x: 0, y: 40, width: 1800, height: 975 }
  const point = { x: -2, y: 440 }
  assert.equal(dropEdge(left, point, point, 1), 'right')
  assert.equal(dropEdge(right, point, { x: 2, y: 440 }, 1), 'left')
  const corner = { x: 20, y: 68 }
  assert.equal(dropEdge(right, corner, { x: 18, y: 43 }, 1), 'top')
  assert.equal(dropEdge(right, corner, { x: 3, y: 82 }, 1), 'left')
  assert.equal(dropEdge(right, { x: 140, y: 440 }, point, 1), null)
  assert.equal(dropEdge(right, { x: 60, y: 440 }, point, 1.5), 'left')
})

test('keep a saved tab inside the current work area after removing a monitor or changing scale', () => {
  const area = { x: 48, y: 28, width: 1280, height: 680 }
  const position = { x: -560, y: 1120 }
  for (const scale of [0.8, 1, 1.25, 2]) {
    const b = miniBounds(area, position, scale, 'right')
    assert.equal(b.x + b.width, area.x + area.width)
    assert.equal(b.y + b.height, area.y + area.height)
    assert.ok(b.x >= area.x && b.y >= area.y)
  }
})

test('no dead strip when the transparent host hits the menu bar before the dial', () => {
  const area = { x: 1440, y: 30, width: 1920, height: 1050 }
  for (const zoom of [0.8, 1, 1.25, 1.5, 2]) {
    const point = { x: 2009, y: area.y + Math.ceil(64 * zoom) }
    assert.equal(dropEdge(area, point, { ...point, y: point.y + 20 }, zoom), 'top')
    assert.equal(dropEdge(area, { ...point, y: point.y + 6 }, point, zoom), null)
    assert.equal(miniBounds(area, point, zoom, 'top').y, area.y)
  }
})
