import test from 'node:test'
import assert from 'node:assert/strict'
import { workByRole } from '../ui/work.js'

const roles = [
  { id: 'a', title: '工程师' },
  { id: 'b', title: '技术总监' },
]
const job = { id: 'one', status: 'running', project: 'p', projectName: '网站', goal: '检查登录' }

test('activity follows identity across renames and lists current work before other projects in the queue', () => {
  const pending = { ...job, id: 'two', project: 'q', live: [{ key: 1, actor: 'a', phase: 'waiting' }] }
  const active = {
    ...job,
    live: [
      { key: 1, actor: 'a', role: '旧名称', phase: 'work', task: '重试登录' },
      { key: 2, actor: 'b', phase: 'review' },
      { key: 3, actor: 'retired', role: '工程师', phase: 'work' },
    ],
  }
  const groups = workByRole(roles, [pending, active])
  assert.equal(groups.size, 2)
  assert.deepEqual(
    groups.get('a').map((x) => [x.state, x.task]),
    [
      ['running', '重试登录'],
      ['waiting', '检查登录'],
    ],
  )
  assert.equal(workByRole(roles, [pending, active], 'q').get('a')[0].state, 'waiting')
  assert.equal(workByRole(roles, [pending, active], 'q').size, 1)
})

test('legacy current roles are only used without a live list and stale work is cleared on exit', () => {
  const legacy = { ...job, current: '技术总监', phase: 'reflect' }
  assert.equal(workByRole(roles, [legacy]).get('b')[0].phase, 'reflect')
  assert.equal(workByRole(roles, [{ ...legacy, live: [] }]).size, 0)
  const stopping = { ...job, status: 'stopping', live: [{ actor: 'a', phase: 'work' }] }
  assert.equal(workByRole(roles, [stopping]).get('a')[0].state, 'stopping')
  for (const status of ['queued', 'canceled', 'done', 'failed', 'blocked', 'interrupted'])
    assert.equal(workByRole(roles, [{ ...stopping, status }]).size, 0)
})
