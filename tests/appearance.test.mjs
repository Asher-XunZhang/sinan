import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accentFor, contrast, encode, readTheme, presets } from '../ui/appearance.mjs'
import { usageWindow } from '../ui/usage-window.mjs'

test('portable themes carry display options but reject remote, executable and out-of-range data', () => {
  for (const preset of presets) {
    const theme = { ...preset, quick: false, summary: true, usagePage: true }
    const raw = JSON.parse(encode(theme))
    assert.deepEqual(readTheme(raw), theme)
    assert.throws(() => readTheme({ ...raw, version: 2 }))
    for (const change of [
      { wallpaper: 'https://example.com/x.png' },
      { wallpaper: 'data:image/svg+xml;base64,AAAA' },
      { accent: 'var(--ink)' },
      { name: ' ' },
      { summary: 1 },
      { home: 4 },
      { mode: 'random' },
      { radius: -1 },
      { script: 'alert()' },
      { budget: 1 },
    ]) {
      assert.throws(() => readTheme({ ...raw, theme: { ...theme, ...change } }))
    }
  }
})
test('accent stays legible after a system appearance switch even with near-background swatches', () => {
  for (const c of [
    '#ffffff',
    '#000000',
    '#e4e4e4',
    '#283442',
    '#ff0000',
    '#00ff00',
    '#0000ff',
    ...presets.map((x) => x.accent),
  ]) {
    for (const dark of [true, false])
      assert.ok(contrast(accentFor(c, dark), dark ? '#283442' : '#e4e4e4') >= 4.5)
  }
})
test('usage totals resolve turns before date selection and exclude copied, foreign and missing rows', () => {
  const now = new Date(2026, 2, 9, 0, 1)
  const at = now.getTime() - 1
  const live = { at: at - 86400000, threadId: 't', turnId: 'a', tokens: 81 }
  const row = { ...live, at, tokens: 100, usage: { input: 90, cached: 80, output: 10 } }
  const j = {
    org: 'o',
    project: 'p',
    steps: [row, { ...row, advisory: true }, { at }, { tokens: 111 }, { at: at + 5, tokens: 1 }],
    pendingUsage: [live],
  }
  const jobs = [
    { org: 'o', project: 'p', pendingUsage: [live] },
    j,
    { ...j, steps: [row], pendingUsage: [] },
    { org: 'another', project: 'p', steps: [{ at, tokens: 1111 }] },
    {
      org: 'o',
      project: 'q',
      steps: [{ at: at - 90000, tokens: 9 }],
      pendingUsage: [{ at, tokens: 120, usage: { input: 100, output: 20, cached: 105 } }],
    },
  ]
  const w = usageWindow(jobs, 'o', '', 7, now)
  assert.deepEqual(
    w.buckets.map((x) => x.tokens),
    [0, 0, 0, 0, 0, 9, 220],
  )
  assert.deepEqual([w.total, w.input, w.cached, w.output, w.undivided], [229, 90, 80, 10, 129])
  assert.deepEqual([w.count, w.partial, w.missing, w.unknown], [3, 1, 1, 1])
  assert.deepEqual(
    w.runs.map((x) => x.tokens),
    [129, 100],
  )
  assert.deepEqual(
    [...w.projects],
    [
      ['p', 100],
      ['q', 129],
    ],
  )
  assert.equal(usageWindow(jobs, 'o', 'p', 1, now).total, 100)
  assert.equal(usageWindow(jobs, 'o', 'q', 1, now).total, 120)
  assert.equal(usageWindow(jobs, 'o', '', 1, new Date(2026, 2, 10)).total, 0)
})

import { taskUsage, clearSettled } from '../plugins/codex-council/lib/task-usage.mjs'
import { dshStepUsage } from '../plugins/codex-council/lib/dsh-history.mjs'

test('Agent boundaries survive colliding IDs, missing data, changes of binding and final settlement', () => {
  const base = { threadId: 'shared', turnId: '1', at: Date.now() - 100, tokens: 31 }
  const dsh = { ...base, agent: 'dsh', tokens: 12 }
  const j = {
    id: 'my-job',
    org: 'o',
    project: 'p',
    snapshot: [{ id: 'r', agent: 'dsh' }],
    steps: [
      { ...base, agent: 'codex' },
      { ...dsh, tokens: 14 },
      { actor: 'r', at: base.at },
    ],
    pendingUsage: [dsh, { ...base, agent: 'future', tokens: 9 }],
  }
  const byAgent = taskUsage(j).agents
  assert.deepEqual(byAgent.get('codex'), { total: 31, missing: 0 })
  assert.deepEqual(byAgent.get('dsh'), { total: 14, missing: 1 })
  clearSettled(j)
  assert.deepEqual(
    j.pendingUsage.map((x) => x.agent),
    ['future'],
  )
  assert.equal(taskUsage(j).total, 54)
  assert.equal(usageWindow([j], 'o', 'p', 1).total, 54)
  const filtered = usageWindow([j], 'o', 'p', 1, new Date(), 'dsh')
  assert.equal(filtered.total, 14)
  assert.equal(filtered.missing, 1)
  assert.equal(filtered.agents.size, 3)
  assert.equal(filtered.partial, 0)
  assert.deepEqual(filtered.runs[0].agents, ['dsh'])
})
test('dsh usage counts a step once and rejects incomplete or contradictory readings', () => {
  const row = {
    step: 1,
    usage: { inputTokens: 11, outputTokens: 6, cacheReadTokens: 5, cacheWriteTokens: 2, totalTokens: 24 },
  }
  assert.deepEqual(dshStepUsage([row, { ...row, step: 2 }]), {
    tokens: 48,
    usage: { input: 36, cached: 10, output: 12 },
  })
  for (const other of [
    row,
    { step: 2 },
    { step: 2, usage: { used: 999, size: 1000 } },
    { step: 2, usage: { ...row.usage, totalTokens: 17 } },
    { step: 2, usage: { ...row.usage, inputTokens: -1, totalTokens: 12 } },
  ]) {
    assert.equal(dshStepUsage([row, other]), undefined)
  }
})
