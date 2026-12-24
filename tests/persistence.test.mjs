import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { exportLegacy } from '../plugins/codex-council/lib/persistence.mjs'
import { seed } from '../plugins/codex-council/lib/domain.mjs'

function sample(t, mutate = () => {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-storage-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const path = join(home, 'council.sqlite')
  const s = seed([]),
    o = s.orgs[0],
    actor = o.roles.at(-1).id
  s.companyNameMigrated = s.historySourcesMigrated = true
  o.dialogue = [
    {
      id: 'hello',
      conversation: 'thread',
      next: 'first',
      text: '分工',
      annotations: [{ annotation: '原始引用' }],
    },
  ]
  for (const id of ['p', 'q'])
    s.projects.push({ id, org: o.id, manager: null, priority: 1, name: id, directory: join(home, id) })
  const base = {
    org: o.id,
    project: 'p',
    directory: s.projects[0].directory,
    kind: 'work',
    status: 'done',
    steps: [],
    conversationRoot: 'thread',
  }
  s.jobs = [
    {
      ...base,
      id: 'other',
      project: 'q',
      directory: s.projects[1].directory,
      steps: [{ summary: 'other' }],
    },
    {
      ...base,
      id: 'second',
      followUp: 'first',
      created: 2,
      assignment: { to: actor, consult: ['a', 'b'] },
      meetings: [{ id: 'm', status: 'confirmed', lines: ['第一轮', '第二轮'] }],
      instances: [
        { actor, id: 'a', branch: '1.1', ended: 10 },
        { actor, id: 'b', branch: '1.2', ended: 12 },
      ],
      sessions: [
        { actor, instanceId: 'a', threadId: 'nativeA', turnIds: ['t', 'u'] },
        { actor, instanceId: 'b', threadId: 'nativeB', turnIds: ['v'] },
      ],
      steps: [
        { actor, instanceId: 'a', branch: '1.1', turnId: 't', threadId: 'nativeA', tokens: 15 },
        { actor, instanceId: 'b', branch: '1.2', turnId: 'v', threadId: 'nativeB', tokens: 10 },
      ],
      updates: [{ turnId: 'v', text: '进度' }],
      dialogue: [
        { id: 'plain', kind: 'message', text: '未重复' },
        {
          id: 'cmd',
          kind: 'order',
          text: '暂停',
          actor,
          issuerTurn: 'u',
          instanceId: 'b',
          targetTurn: 'v',
          parentMessage: 'relay',
          status: 'sent',
          received: 3,
          pauseConfirmed: 4,
          resumeRequested: 10,
        },
      ],
    },
    {
      ...base,
      id: 'first',
      created: 1,
      originMessage: 'hello',
      sessions: [{ actor, threadId: 'legacy', turns: 2 }],
    },
  ]
  mutate(s)
  const raw = JSON.stringify(s)
  const sql = (fn) => {
    const d = new DatabaseSync(path)
    try {
      return fn(d)
    } finally {
      d.close()
    }
  }
  sql((d) => {
    d.exec('CREATE TABLE board(id INTEGER PRIMARY KEY,data TEXT NOT NULL)')
    d.prepare('INSERT INTO board VALUES(1,?)').run(raw)
  })
  return { home, path, sql, old: JSON.parse(raw) }
}

test('v1 backup, multi-project lineage, scoped instances, command receipts, restart, deletion and downgrade', (t) => {
  const { home, old, sql } = sample(t)
  let d = openStore(home, [])
  assert.deepEqual(d.read().jobs, old.jobs)
  const original = d.read()
  const trace = d.trace('second')
  assert.deepEqual(trace.related, ['first', 'second'])
  assert.equal(trace.commands[0].instanceId, 'b')
  assert.equal(trace.commands[0].receipt.pauseConfirmed, 4)
  assert.deepEqual(
    trace.turns.map((x) => [x.instanceId, x.turnId]),
    [
      ['a', 't'],
      ['a', 'u'],
      ['b', 'v'],
    ],
  )
  assert.deepEqual(d.trace('first').turns, [])
  d.update((s) => {
    const j = s.jobs[1]
    j.dialogue.shift()
    j.dialogue[0].resumeRequested = 99
    j.sessions[1].turnIds.push('w')
    j.steps.push({ turnId: 'w', tokens: 2 })
    s.events.unshift({ id: 'e', org: s.orgs[0].id })
    s.jobs.reverse()
  })
  assert.deepEqual(original.jobs, old.jobs)
  assert.equal(d.trace('second').commands[0].slot, 0)
  d.close()
  const backups = readdirSync(join(home, 'backups'))
  assert.equal(backups.length, 1)
  const before = new DatabaseSync(join(home, 'backups', backups[0]), { readOnly: true })
  assert.deepEqual(JSON.parse(before.prepare('SELECT data FROM board').get().data), old)
  before.close()
  d = openStore(home, [])
  assert.equal(d.read().jobs[1].dialogue[0].resumeRequested, 99)
  assert.equal(d.trace('second').turns.at(-1).turnId, 'w')
  assert.deepEqual(
    d.read().jobs.map((x) => x.id),
    ['first', 'second', 'other'],
  )
  const snapshot = JSON.parse(JSON.stringify(d.read()))
  d.close()
  const out = join(home, 'export.sqlite')
  exportLegacy(home, out)
  assert.throws(() => exportLegacy(home, out), { code: 'EEXIST' })
  const copy = new DatabaseSync(out, { readOnly: true })
  assert.deepEqual(JSON.parse(copy.prepare('SELECT data FROM board').get().data), snapshot)
  copy.close()
  d = openStore(home, [])
  d.update((s) => s.jobs.splice(1, 1))
  assert.throws(() => d.trace('second'), /找不到/)
  d.close()
  sql((db) => {
    assert.equal(db.prepare("SELECT count(*) n FROM parts WHERE owner='second'").get().n, 0)
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok')
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined)
  })
})

test('incremental receipt and progress writes skip untouched records, late SQL failure cannot publish earlier writes', (t) => {
  const { home, sql } = sample(t)
  openStore(home, []).close()
  sql((db) =>
    db.exec(`
    CREATE TRIGGER guard BEFORE UPDATE ON parts WHEN old.owner!='second' OR old.field NOT IN ('receipt','updates')
    BEGIN SELECT RAISE(ABORT,'unexpected rewrite'); END;
    CREATE TRIGGER crash BEFORE UPDATE ON parts WHEN new.field='updates' AND new.data LIKE '%crash%'
    BEGIN SELECT RAISE(ABORT,'simulated disk failure'); END;`),
  )
  let d = openStore(home, [])
  const write = (n, text) =>
    d.update((s) => {
      const j = s.jobs[1]
      j.dialogue[1].resumeRequested = n
      j.updates[0].text = text
    })
  write(20, 'checkpoint')
  const prior = d.read()
  assert.throws(() => write(30, 'crash'), /simulated disk failure/)
  assert.equal(d.read(), prior)
  assert.equal(d.trace('second').commands[0].receipt.resumeRequested, 20)
  assert.throws(
    () =>
      d.update((s) => {
        s.orgs[0].roles.shift()
        throw Error('abort')
      }),
    /abort/,
  )
  assert.equal(d.read().orgs[0].roles.length, 9)
  d.close()
  d = openStore(home, [])
  assert.equal(d.read().jobs[1].updates[0].text, 'checkpoint')
  assert.equal(d.read().jobs[1].dialogue[1].resumeRequested, 20)
  d.close()
})

test('interrupted live instance, in-flight order and session cannot be replayed on restart', (t) => {
  const { home } = sample(t, (s) => {
    const j = s.jobs[1]
    j.status = 'running'
    delete j.instances[1].ended
    j.instances[1].status = 'running'
    j.sessions[1].status = 'open'
    j.live = [{ instanceId: 'b', turnId: 'v' }]
    j.dialogue.push({ id: 'flight', kind: 'order', instanceId: 'b', targetTurn: 'v', status: 'sending' })
  })
  for (let i = 0; i < 2; i++) {
    const d = openStore(home, []),
      j = d.read().jobs[1]
    assert.ok(j.recoverable)
    assert.equal(j.status, 'interrupted')
    assert.equal(j.instances[1].status, 'interrupted')
    assert.equal(j.sessions[1].status, 'interrupted')
    assert.equal(d.trace(j.id).commands.at(-1).receipt.status, 'unknown')
    assert.deepEqual(j.live, [])
    d.close()
  }
})

test('failed migration rolls back DDL and old data; unknown version and missing receipt fail closed', (t) => {
  const bad = sample(t, (s) => {
    s.jobs[1].id = s.jobs[0].id
  })
  assert.throws(() => openStore(bad.home, []), /重复/)
  bad.sql((db) => {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0)
    assert.deepEqual(JSON.parse(db.prepare('SELECT data FROM board').get().data), bad.old)
    db.exec('PRAGMA user_version=77')
  })
  assert.throws(() => openStore(bad.home, []), /不兼容/)
  const damaged = sample(t)
  openStore(damaged.home, []).close()
  damaged.sql((db) => db.exec("DELETE FROM parts WHERE field='receipt'"))
  assert.throws(() => openStore(damaged.home, []), /缺少/)
})
