import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace, taskActivity } from '../plugins/codex-council/lib/workspace.mjs'

test('workspace: scope literal names to the selected job and registered root, reject links and hidden paths', async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'sinan-scope-')))
  t.after(() => rm(home, { recursive: true, force: true }))
  const directory = join(home, 'project')
  await mkdir(directory)
  const name = '报告 #%25.txt'
  await writeFile(join(directory, name), '版本一')
  await writeFile(join(directory, '.env'), 'private')
  await writeFile(join(home, 'private'), 'private')
  await symlink(home, join(directory, 'link'), 'junction')
  const s = {
    orgs: [{ id: 'org' }, { id: 'other' }],
    projects: [
      { id: 'p', org: 'org', directory },
      { id: 'q', org: 'org', directory: home },
    ],
    jobs: [{ id: 'j', org: 'org', project: 'p', directory }],
  }
  const read = (args) => workspace(s, { org: 'org', job: 'j', project: 'p', view: 'folder', ...args })
  assert.deepEqual((await read({})).rows, [{ name, folder: false }])
  assert.equal((await read({ view: 'file', path: name })).text, '版本一')
  for (const path of [
    '../private',
    'link/private',
    'link',
    '.env',
    'x/../.env',
    '/private',
    '..\\private',
    'C:/private',
  ]) {
    await assert.rejects(read({ path, view: 'file' }))
  }
  await assert.rejects(read({ project: 'q' }), /不匹配/)
  await assert.rejects(read({ org: 'other' }), /不属于/)
  await assert.rejects(read({ job: undefined, org: 'other' }), /不匹配/)
  await assert.rejects(read({ path: 'link' }))
  s.projects[0].directory = home
  await assert.rejects(read({}), /不匹配/)
})

test('workspace: concurrent commands, redaction, bounded output, patch scope and incremental reads', () => {
  const log = taskActivity({ directory: tmpdir() })
  const post = (role, method, params, at) =>
    log.record(role, method, { threadId: role, turnId: 1, ...params }, at)
  const item = {
    type: 'commandExecution',
    id: 'same',
    command: 'curl -H "Authorization: Bearer abcdefg"',
    status: 'inProgress',
  }
  post('A', 'item/started', { item }, 1)
  post('B', 'item/started', { item }, 2)
  for (const delta of ['api_key=', 'hidden'])
    post('A', 'item/commandExecution/outputDelta', { itemId: 'same', delta })
  post('B', 'item/commandExecution/outputDelta', { itemId: 'same', delta: '\x1b[31m输出\x1b[0m' })
  const snap = log.read()
  assert.deepEqual(
    snap.commands.map((c) => c.role),
    ['B', 'A'],
  )
  assert.equal(snap.commands[0].output, '输出')
  assert.doesNotMatch(JSON.stringify(snap), /abcdefg|hidden/)
  assert.deepEqual(log.read(snap.revision), { unchanged: true })
  post('B', 'item/completed', {
    item: { ...item, status: 'failed', aggregatedOutput: '失败', exitCode: 2, durationMs: 15 },
  })
  assert.equal(log.read().commands[0].output, '失败')
  assert.equal(log.read().commands[0].exitCode, 2)
  post('A', 'item/completed', {
    item: {
      type: 'fileChange',
      status: 'completed',
      changes: [{ path: 'src/a.js' }, { path: '../private' }, { path: '.env' }],
    },
  })
  assert.deepEqual(
    log.read().changes.map((c) => c.path),
    ['src/a.js'],
  )
  for (let i = 1; i <= 55; i++)
    post(
      'A',
      'item/completed',
      { item: { ...item, id: String(i), status: 'completed', aggregatedOutput: 'x'.repeat(18000) } },
      i + 3,
    )
  assert.equal(log.read().commands.length, 50)
  assert.ok(log.read().limited && log.read().commands[0].truncated)
})

test('workspace: archived reads only task-owned sessions, handles partial failure, and skips temporary study threads', async () => {
  const job = {
    id: 'j',
    org: 'o',
    sessions: [
      { role: 'A', threadId: 'first' },
      { role: 'B', threadId: 'second' },
      { role: 'C', threadId: 'third', agent: 'dsh' },
    ],
  }
  const s = { orgs: [{ id: 'o' }, { id: 'other' }], jobs: [job] }
  const args = { org: 'o', job: 'j', view: 'activity', threadId: 'unrelated' }
  const seen = []
  const open = (fn) =>
    fn(async (method, { threadId }) => {
      assert.equal(method, 'thread/turns/list')
      seen.push(threadId)
      if (threadId === 'second') throw Error('missing')
      return {
        data: [
          {
            id: 'turn',
            items: [
              { type: 'reasoning', text: 'private' },
              {
                type: 'commandExecution',
                id: '1',
                command: 'pwd',
                status: 'completed',
                aggregatedOutput: 'archived',
              },
            ],
          },
        ],
      }
    })
  const read = (params = args) => workspace(s, params, { activity: () => null }, undefined, open)
  await assert.rejects(read({ ...args, org: 'other' }))
  const data = await read()
  assert.deepEqual(data.missing, ['B'])
  assert.deepEqual(data.liveOnly, ['C'])
  assert.equal(data.commands[0].output, 'archived')
  assert.doesNotMatch(JSON.stringify(data), /private/)
  job.study = {}
  assert.deepEqual((await read()).commands, [])
  assert.deepEqual(seen, ['first', 'second'])
})
