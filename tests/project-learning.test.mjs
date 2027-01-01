import test from 'node:test'
import assert from 'node:assert/strict'
import {
  appliedReading,
  prepareLearning,
  readingNotes,
} from '../plugins/codex-council/lib/project-learning.mjs'

const note = { url: 'https://example.org/a', scope: 'v1', finding: '依据 A' }

test('only bounded public reading notes are retained, without query credentials', () => {
  for (const url of [
    'http://example.org',
    'https://x:y@example.org',
    'https://localhost/a',
    'file:///private',
    'https://127.0.0.1/',
    'https://[::1]',
    'https://server.local/path',
    'javascript:1',
    {},
    null,
  ])
    assert.equal(readingNotes([{ ...note, url }]), undefined)
  for (const row of [
    null,
    {},
    { ...note, finding: [] },
    { ...note, finding: 'x'.repeat(161) },
    { ...note, scope: '' },
  ])
    assert.equal(readingNotes([row]), undefined)
  assert.deepEqual(readingNotes([{ ...note, url: note.url + '?access_token=secret#foo' }, note]), [note])
  const video = 'https://www.youtube.com/watch?v=qwertyu1234'
  assert.deepEqual(readingNotes([{ ...note, url: video + '&list=private' }]), [{ ...note, url: video }])
  assert.equal(readingNotes(['a', 'b', 'c'].map((x) => ({ ...note, url: note.url + x }))).length, 2)
})

test('share only earlier successful notes in this job; offline, ballot and criteria stay isolated', () => {
  const job = {
    steps: [
      { status: 'done', research: [note] },
      ...[{ status: 'blocked' }, { returnForCorrection: true }, { sourceJob: 'old' }].map((extra) => ({
        status: 'done',
        research: [{ ...note, url: note.url + 'stale' }],
        ...extra,
      })),
    ],
  }
  for (const phase of [
    'dispatch',
    'delegate',
    'inspect',
    'work',
    'review',
    'criteria',
    'vote',
    'reflect',
  ]) {
    for (const networkAccess of [true, false]) {
      const spec = { phase, networkAccess, outputSchema: { properties: {}, required: [] }, prompt: '' }
      prepareLearning(spec, job, () => ({}))
      const enabled = networkAccess && !['criteria', 'vote', 'reflect'].includes(phase)
      assert.equal(spec.prompt.includes(note.url), enabled)
      assert.equal(spec.prompt.includes('stale'), false)
      assert.equal(spec.prompt.includes(note.finding), enabled && phase !== 'review')
      assert.equal(spec.outputSchema.required.includes('research'), enabled)
    }
  }
})

test('research must match the delivered branch and independently verified attempt', () => {
  const work = {
    status: 'done',
    phase: 'work',
    branch: 'a',
    attempt: 2,
    actor: 'dev',
    research: [note],
    evidence: { source: 'file', verified: 'ok', gaps: '' },
  }
  const review = {
    status: 'done',
    phase: 'review',
    branch: 'a',
    attempt: 2,
    subject: 'dev',
    actor: 'qa',
    research: [note],
    checks: { verified: 'ok', gaps: '' },
  }
  const job = { steps: [work, review] }
  for (const step of job.steps) {
    assert.deepEqual(appliedReading(job, step, 'done'), [note])
    assert.equal(appliedReading(job, step, 'blocked'), undefined)
  }
  for (const patch of [
    { actor: 'dev' },
    { reviewOf: 'different-instance' },
    { subject: 'other' },
    { attempt: 1 },
    { branch: 'b' },
    { status: 'blocked' },
    { returnForCorrection: true },
    { checks: { verified: 'partial', gaps: 'missing' } },
    { sourceJob: 'old' },
  ])
    assert.equal(appliedReading({ steps: [work, { ...review, ...patch }] }, work, 'done'), undefined)
  assert.equal(appliedReading({ steps: [work] }, work, 'done'), undefined)
  assert.equal(appliedReading({ steps: [review, work] }, work, 'done'), undefined)
  assert.equal(appliedReading(job, { ...work, evidence: {} }, 'done'), undefined)
})
