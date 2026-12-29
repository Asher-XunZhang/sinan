import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { operationLog } from '../plugins/codex-council/lib/progress.mjs'
import { stopPoints, unresolvedEffects } from '../plugins/codex-council/lib/resumption.mjs'

function interrupted(command, cwd) {
  const log = operationLog(() => {}, undefined, cwd)
  log.record({ type: 'commandExecution', command, id: 'write' }, 'item/started')
  const task = {
    steps: [],
    live: [{ phase: 'work', actor: 'a', branch: '1.1', operations: log.snapshot() }],
  }
  task.stoppedAt = stopPoints(task)
  const copy = JSON.parse(JSON.stringify({ steps: [], stoppedAt: task.stoppedAt }))
  assert.ok(!JSON.stringify(copy).includes(command))
  return unresolvedEffects(copy)[0].effects
}

function read(effects, command, aggregatedOutput, exitCode = 0) {
  const log = operationLog(() => {}, effects)
  log.record({ type: 'commandExecution', command, aggregatedOutput, exitCode, id: 'query' })
  return log
}

test('lost push response: a local bare remote must contain the intended ref, and the observation must cite its object', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sinan-local-remote-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...argv) =>
    execFileSync('git', argv, {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_GLOBAL: '/dev/null' },
    }).trim()
  git('init', '-q', '--bare', 'mirror.git')
  git('init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'example'), 'one')
  git('add', 'example')
  git('-c', 'user.name=Sinan', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'one')
  git('remote', 'add', 'origin', join(dir, 'mirror.git'))
  const commit = git('rev-parse', 'HEAD')
  const effects = interrupted('git push origin HEAD:refs/heads/main', dir)
  const query = () => git('ls-remote', 'origin', 'refs/heads/main')
  const command = 'git ls-remote origin refs/heads/main'
  assert.equal(read(effects, command, query()).confirmed(commit), false)
  git('push', '--quiet', 'origin', 'HEAD:refs/heads/main')
  const response = query()
  assert.equal(read(effects, 'git status', response).confirmed(commit), false)
  assert.equal(read(effects, 'git ls-remote other', response).confirmed(commit), false)
  assert.equal(read(effects, command, response, 1).confirmed(commit), false)
  assert.equal(read(effects, command, response).confirmed('wrong-revision'), false)
  assert.equal(read(effects, command, response).confirmed(commit), true)
  git(
    '-c',
    'user.name=Sinan',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '--allow-empty',
    '-qm',
    'two',
  )
  const second = interrupted('git push origin HEAD:refs/heads/main', dir)
  assert.equal(read(second, command, query()).confirmed(commit), false)
  assert.equal(read(effects, command, query()).confirmed(commit), true)
  assert.equal(git('rev-list', '--count', 'main'), '2')
})

test('a release needs a matching published tag, never a draft, local tag or failed observation', () => {
  const effects = interrupted('gh release create v1.1 archive.zip')
  const probe = 'gh release view v1.1 --json tagName,isDraft'
  const response = JSON.stringify({ tagName: 'v1.1', isDraft: false })
  assert.equal(read(effects, probe, response.replace('false', 'true')).confirmed('v1.1'), false)
  assert.equal(read(effects, probe, response.replace('v1.1', 'v1.2')).confirmed('v1.1'), false)
  assert.equal(read(effects, 'git tag', response).confirmed('v1.1'), false)
  assert.equal(read(effects, probe, response).confirmed('v1.1'), true)
})
