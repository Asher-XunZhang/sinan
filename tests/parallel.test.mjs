import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  linkSync,
} from 'node:fs'
import { slots } from '../plugins/codex-council/lib/slots.mjs'
import { freshProject, forkWorkspace } from '../plugins/codex-council/lib/branch-workspace.mjs'

test('negotiation respects capacity, FIFO for the same actor and cancel; integration waits for writers', async () => {
  const acquire = slots(2),
    control = new AbortController(),
    signal = control.signal,
    started = []
  const reasons = new Set()
  const start = (actor, mode, write = false, s = signal) =>
    acquire('job', actor, write, s, mode, (r) => reasons.add(r)).then((release) => {
      started.push(actor)
      return release
    })
  const a = await start('a', 'branch', true)
  const review = start('review', 'project')
  const c = new AbortController()
  const same = start('a', 'control', false, c.signal)
  const pm = await start('pm', 'control')
  const b = start('b', 'branch', true)
  c.abort()
  await assert.rejects(same, { name: 'AbortError' })
  assert.deepEqual(started, ['a', 'pm'])
  pm()
  const finishB = await b
  const next = start('later', 'branch', true)
  finishB()
  await Promise.resolve()
  assert.deepEqual(started, ['a', 'pm', 'b'])
  a()
  ;(await review)()
  ;(await next)()
  assert.deepEqual(started, ['a', 'pm', 'b', 'review', 'later'])
  assert.deepEqual(reasons, new Set(['directory', 'actor', 'capacity']))
})

test('private publication never follows links, edits a baseline, or overwrites a concurrent edit', (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'poll-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const directory = join(home, 'poll')
  mkdirSync(directory)
  const job = { kind: 'work', write: true, directory }
  assert.equal(freshProject({ ...job, write: false }, home), undefined)
  assert.equal(freshProject({ ...job, resumeOf: 'old' }, home), undefined)
  const project = freshProject(job, home)
  writeFileSync(join(directory, 'base'), 'original')
  assert.equal(freshProject(job, home), undefined)
  const fork = forkWorkspace(project, home)
  writeFileSync(join(fork.cwd, 'new'), 'extra')
  writeFileSync(join(fork.cwd, 'base'), 'changed')
  assert.throws(fork.publish, /冲突/)
  writeFileSync(join(fork.cwd, 'base'), 'original')
  writeFileSync(join(directory, 'base'), 'user')
  assert.throws(fork.publish, /冲突/)
  assert.deepEqual(readdirSync(directory), ['base'])
  assert.equal(readFileSync(join(directory, 'base'), 'utf8'), 'user')
  linkSync(join(directory, 'base'), join(fork.cwd, 'link'))
  assert.throws(fork.publish, /链接/)
  assert.equal(forkWorkspace(project, home), null)
  fork.dispose()
  if (process.platform !== 'win32') {
    symlinkSync(home, join(directory, 'escape'))
    assert.equal(forkWorkspace(project, home), null)
  }
})

test('private edits merge disjoint paths and reject the whole stale submission without touching git', (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'merge-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const directory = join(home, 'work')
  mkdirSync(directory)
  mkdirSync(join(directory, '.git'))
  for (const f of ['first', 'second', '.git/config']) writeFileSync(join(directory, f), 'original')
  const project = freshProject({ kind: 'work', write: true, directory }, home, true)
  const forks = [1, 2, 3].map(() => forkWorkspace(project, home))
  for (const x of forks) assert.deepEqual(readdirSync(x.cwd).sort(), ['first', 'second'])
  const [a, b, c] = forks
  writeFileSync(join(a.cwd, 'first'), 'A')
  writeFileSync(join(b.cwd, 'second'), 'B')
  writeFileSync(join(c.cwd, 'first'), 'conflicting')
  writeFileSync(join(c.cwd, 'aaa'), 'must not publish')
  a.publish()
  b.publish()
  assert.throws(c.publish, /冲突/)
  assert.deepEqual(readdirSync(directory).sort(), ['.git', 'first', 'second'])
  assert.deepEqual(
    ['first', 'second', '.git/config'].map((f) => readFileSync(join(directory, f), 'utf8')),
    ['A', 'B', 'original'],
  )
  for (const x of forks) x.dispose()
})
