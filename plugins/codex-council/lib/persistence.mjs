import { actionLedger } from './action-receipts.mjs'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdirSync, chmodSync, openSync, closeSync, rmSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { rootId } from './lineage.mjs'

const collections = ['orgs', 'projects', 'jobs', 'events']
const lists = {
  orgs: ['dialogue', 'roles'],
  jobs: ['dialogue', 'steps', 'instances', 'sessions', 'live', 'updates', 'meetings', 'conflicts'],
}
const decisions = ['assignment', 'direction', 'directive', 'agreement']
const receiptKeys = [
  'status',
  'received',
  'turnId',
  'phase',
  'error',
  'pauseConfirmed',
  'resumeRequested',
  'updated',
  'reply',
  'responseTime',
]
const schema = `
  CREATE TABLE state (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
  CREATE TABLE ordering (kind TEXT PRIMARY KEY, ids TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE entities (
    kind TEXT NOT NULL, id TEXT NOT NULL, org TEXT, project TEXT, root TEXT, data TEXT NOT NULL,
    PRIMARY KEY(kind,id)
  ) WITHOUT ROWID;
  CREATE INDEX by_conversation ON entities(org,root,project) WHERE kind='jobs';
  CREATE TABLE parts (
    kind TEXT NOT NULL, owner TEXT NOT NULL, field TEXT NOT NULL, slot INTEGER NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY(kind,owner,field,slot),
    FOREIGN KEY(kind,owner) REFERENCES entities(kind,id) ON DELETE CASCADE
  ) WITHOUT ROWID;
  CREATE INDEX by_message ON parts(json_extract(data,'$.id')) WHERE field='dialogue';
  CREATE INDEX by_chat ON parts(owner,json_extract(data,'$.conversation')) WHERE kind='orgs' AND field='dialogue';
  CREATE INDEX by_worker ON parts(owner,json_extract(data,'$.actor'),json_extract(data,'$.instanceId'),field);
  CREATE INDEX by_turn ON parts(json_extract(data,'$.threadId'),json_extract(data,'$.turnId')) WHERE field='steps';
  CREATE VIEW conversations AS
    SELECT org,root,project FROM entities WHERE kind='jobs'
    UNION SELECT owner,coalesce(json_extract(data,'$.conversation'),'legacy'),NULL
      FROM parts WHERE kind='orgs' AND field='dialogue';
  CREATE VIEW runs AS SELECT org,project,root,id AS run,
    json_extract(data,'$.originMessage') AS originMessage, json_extract(data,'$.contextParent') AS contextParent,
    json_extract(data,'$.followUp') AS followUp, json_extract(data,'$.resumeOf') AS resumeOf,
    json_extract(data,'$.status') AS status FROM entities WHERE kind='jobs';
  CREATE VIEW branches AS SELECT owner AS run, field,slot,json_extract(data,'$.branch') AS branch,
    json_extract(data,'$.actor') AS actor,CASE WHEN field='instances' THEN json_extract(data,'$.id')
    ELSE json_extract(data,'$.instanceId') END AS instanceId,json_extract(data,'$.threadId') AS threadId,
    json_extract(data,'$.turnId') AS turnId FROM parts WHERE kind='jobs' AND field IN ('instances','steps','live','sessions');
  CREATE VIEW turns AS SELECT s.owner AS run, s.slot AS sessionSlot, t.key AS ordinal,
    json_extract(s.data,'$.actor') AS actor, json_extract(s.data,'$.instanceId') AS instanceId,
    json_extract(s.data,'$.threadId') AS threadId, t.value AS turnId FROM parts s
    JOIN parts ids USING(kind,owner,slot) JOIN json_each(ids.data) t
    WHERE s.kind='jobs' AND s.field='sessions' AND ids.field='turns';
  CREATE VIEW commands AS SELECT m.owner AS run, json_extract(m.data,'$.id') AS message,
    json_extract(m.data,'$.parentMessage') AS parentMessage,json_extract(m.data,'$.relay') AS relay,
    json_extract(m.data,'$.issuerTurn') AS issuerTurn, json_extract(m.data,'$.actor') AS actor,
    json_extract(m.data,'$.instanceId') AS instanceId, json_extract(m.data,'$.targetTurn') AS targetTurn,
    json_extract(m.data,'$.mode') AS mode,json_extract(m.data,'$.branch') AS branch,m.slot AS slot,
    r.data AS receipt FROM parts m JOIN parts r USING(kind,owner,slot)
    WHERE m.field='dialogue' AND r.field='receipt';
  PRAGMA user_version=2;
`

// The domain still sees ordinary, structured-cloneable objects. Defer copying
// nested data until a transaction reads it. No proxy escapes into native code.
function draftOf(state) {
  const draft = { ...state }
  const untouched = []
  for (const key of collections) {
    draft[key] = state[key].map((source) => {
      const row = { ...source }
      for (const [name, value] of Object.entries(row)) {
        if (!value || typeof value !== 'object') continue
        function set(next) {
          Object.defineProperty(row, name, {
            value: next,
            writable: true,
            configurable: true,
            enumerable: true,
          })
        }
        function get() {
          const copy = structuredClone(value)
          set(copy)
          return copy
        }
        Object.defineProperty(row, name, { get, set, configurable: true, enumerable: true })
        untouched.push(() => {
          if (Object.getOwnPropertyDescriptor(row, name)?.get === get) set(value)
        })
      }
      return row
    })
  }
  for (const key of Object.keys(draft))
    if (!collections.includes(key) && typeof draft[key] === 'object')
      draft[key] = structuredClone(state[key])
  return { draft, finish: () => untouched.forEach((resolve) => resolve()) }
}

function split(kind, entity) {
  const data = { ...entity }
  const fields = {}
  for (const name of lists[kind] || []) {
    if (!Array.isArray(data[name])) continue
    fields[name] = data[name]
    data[name] = data[name].length
  }
  if (kind === 'jobs')
    for (const name of decisions) {
      if (!data[name] || typeof data[name] !== 'object') continue
      fields[name] = [data[name]]
      data[name] = { segment: true }
    }
  return { data, fields }
}

function pieces(field, item) {
  if (field === 'dialogue' && item?.kind === 'order') {
    const body = { ...item },
      receipt = {}
    for (const k of receiptKeys)
      if (Object.hasOwn(body, k)) {
        receipt[k] = item[k]
        delete body[k]
      }
    return { dialogue: body, receipt }
  }
  if (field === 'sessions' && Array.isArray(item?.turnIds)) {
    const { turnIds, ...session } = item
    return { sessions: { ...session, turnIds: turnIds.length }, turns: turnIds }
  }
  return { [field]: item }
}

function writer(db) {
  const put = db.prepare(
    'INSERT INTO entities VALUES(?,?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET org=excluded.org, project=excluded.project, root=excluded.root, data=excluded.data',
  )
  const drop = db.prepare('DELETE FROM entities WHERE kind=? AND id=?')
  const part = db.prepare(
    'INSERT INTO parts VALUES(?,?,?,?,?) ON CONFLICT(kind,owner,field,slot) DO UPDATE SET data=excluded.data',
  )
  const remove = db.prepare('DELETE FROM parts WHERE kind=? AND owner=? AND field=? AND slot=?')
  const save = db.prepare('INSERT OR REPLACE INTO state VALUES(1,?)')
  const sequence = db.prepare('INSERT OR REPLACE INTO ordering VALUES(?,?)')
  return (prev, state) => {
    const order = { ...state }
    for (const kind of collections) {
      const before = new Map(prev?.[kind].map((x) => [x.id, x]))
      const ids = new Set()
      for (const row of state[kind]) {
        const id = row.id
        if (!id || ids.has(id)) throw Error('缺少或重复的记录标识 · ' + kind)
        ids.add(id)
        const old = before.get(id)
        before.delete(id)
        const root = kind === 'jobs' ? (row.kind === 'work' ? rootId(state.jobs, row) : id) : null
        const lastRoot = old && kind === 'jobs' ? (old.kind === 'work' ? rootId(prev.jobs, old) : id) : null
        if (old && root === lastRoot && isDeepStrictEqual(row, old)) continue
        const { data, fields } = split(kind, row)
        const previous = split(kind, old || {})
        if (!old || root !== lastRoot || !isDeepStrictEqual(previous.data, data))
          put.run(
            kind,
            id,
            kind === 'orgs' ? id : (row.org ?? null),
            kind === 'jobs' ? (row.project ?? null) : null,
            root,
            JSON.stringify(data),
          )
        for (const name of new Set([...Object.keys(fields), ...Object.keys(previous.fields)])) {
          const a = previous.fields[name] || [],
            b = fields[name] || []
          if (a === b) continue
          for (let i = 0; i < Math.max(a.length, b.length); i++) {
            if (i < a.length && i < b.length && isDeepStrictEqual(a[i], b[i])) continue
            const from = i < a.length ? pieces(name, a[i]) : {}
            const to = i < b.length ? pieces(name, b[i]) : {}
            for (const key of Object.keys(from)) if (!Object.hasOwn(to, key)) remove.run(kind, id, key, i)
            for (const [key, value] of Object.entries(to))
              if (!Object.hasOwn(from, key) || !isDeepStrictEqual(from[key], value))
                part.run(kind, id, key, i, JSON.stringify(value) ?? 'null')
          }
        }
      }
      for (const id of before.keys()) drop.run(kind, id)
      delete order[kind]
      if (!prev || prev[kind].length !== ids.size || prev[kind].some((x, i) => state[kind][i].id !== x.id))
        sequence.run(kind, JSON.stringify([...ids]))
    }
    save.run(JSON.stringify(order))
  }
}

function load(db) {
  const state = JSON.parse(db.prepare('SELECT data FROM state WHERE id=1').get()?.data ?? 'null')
  if (state?.version !== 1) throw Error('司南存储版本不兼容或状态缺失。')
  for (const { kind, ids } of db.prepare('SELECT * FROM ordering').iterate()) {
    if (!collections.includes(kind)) throw Error('未知的记录类型。')
    state[kind] = JSON.parse(ids)
  }
  const groups = new Map(collections.map((k) => [k, new Map()]))
  const expected = new Set()
  for (const { kind, id, data } of db.prepare('SELECT kind,id,data FROM entities').iterate()) {
    const row = JSON.parse(data)
    if (row.id !== id) throw Error('记录标识损坏。')
    for (const key of lists[kind] || []) if (Number.isInteger(row[key])) row[key] = new Array(row[key])
    if (kind === 'jobs')
      for (const key of decisions)
        if (row[key]?.segment === true) {
          expected.add(JSON.stringify([kind, id, key, 0]))
          delete row[key]
        }
    groups.get(kind).set(id, row)
  }
  // The primary key sorts dialogue before receipt, and sessions before turns.
  for (const { kind, owner, field, slot, data } of db
    .prepare('SELECT * FROM parts ORDER BY kind,owner,field,slot')
    .iterate()) {
    const row = groups.get(kind).get(owner)
    const value = JSON.parse(data)
    const key = JSON.stringify([kind, owner, field, slot])
    if (field === 'receipt' || field === 'turns' || decisions.includes(field)) {
      if (!expected.delete(key)) throw Error('记录没有对应的消息或执行。')
      if (field === 'receipt') Object.assign(row.dialogue[slot], value)
      else if (field === 'turns') {
        if (!Array.isArray(value) || row.sessions[slot].turnIds !== value.length)
          throw Error('会话轮次损坏。')
        row.sessions[slot].turnIds = value
      } else row[field] = value
    } else if (lists[kind]?.includes(field) && slot >= 0 && slot < row[field].length) {
      row[field][slot] = value
      if (field === 'dialogue' && value?.kind === 'order')
        expected.add(JSON.stringify([kind, owner, 'receipt', slot]))
      if (field === 'sessions' && Number.isInteger(value?.turnIds))
        expected.add(JSON.stringify([kind, owner, 'turns', slot]))
    } else throw Error('记录位置损坏。')
  }
  for (const kind of collections) {
    if (expected.size) throw Error('缺少决策、指令回执或会话轮次。')
    const records = groups.get(kind)
    state[kind] = state[kind].map((id) => {
      const row = records.get(id)
      if (!row) throw Error('缺少记录 · ' + id)
      records.delete(id)
      for (const key of lists[kind] || [])
        if (Array.isArray(row[key]) && row[key].includes(undefined)) throw Error('缺少会话数据 · ' + key)
      return row
    })
    if (records.size) throw Error('存在未关联的记录。')
  }
  return state
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = fn()
    db.exec('COMMIT')
    return value
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw err
  }
}

function backup(db, home, original) {
  const dir = join(home, 'backups')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'before-conversations-' + randomUUID() + '.sqlite')
  db.prepare('VACUUM INTO ?').run(file)
  chmodSync(file, 0o600)
  const copy = new DatabaseSync(file, { readOnly: true })
  try {
    if (
      copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok' ||
      copy.prepare('SELECT data FROM board WHERE id=1').get()?.data !== original
    )
      throw Error('旧数据备份校验失败。')
  } finally {
    copy.close()
  }
}

export function persistence(home, create, trim, initialize) {
  const db = new DatabaseSync(join(home, 'council.sqlite'))
  try {
    db.exec(
      'PRAGMA foreign_keys=ON; PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; BEGIN EXCLUSIVE; COMMIT',
    )
    const version = db.prepare('PRAGMA user_version').get().user_version
    if (version !== 2 && version !== 0) throw Error('数据版本不兼容。')
    let write,
      current,
      writing = false
    let pendingControl
    function start() {
      write = writer(db)
      current = load(db)
      update(initialize)
    }
    if (!version) {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
      const legacy = tables.some((x) => x.name === 'board')
      const original = legacy && db.prepare('SELECT data FROM board WHERE id=1').get()?.data
      if (tables.length && !original) throw Error('原始数据缺失，已停止迁移。')
      const initial = original ? JSON.parse(original) : create()
      if (initial.version !== 1) throw Error('数据版本不兼容。')
      if (original) backup(db, home, original)
      transaction(db, () => {
        db.exec(schema)
        writer(db)(null, initial)
        if (!isDeepStrictEqual(load(db), JSON.parse(JSON.stringify(initial))))
          throw Error('迁移前后数据不一致。')
        // Prevent an older binary from starting a second, stale history.
        db.exec(
          'CREATE TABLE IF NOT EXISTS board(id INTEGER PRIMARY KEY,data TEXT NOT NULL); INSERT OR REPLACE INTO board VALUES(1,\'{"version":2}\')',
        )
        // Include legacy defaults and interruption recovery in the migration.
        start()
      })
    } else start()
    const ledger = actionLedger(db)
    // Reserve before entering the pool. Its first synchronous update commits
    // the control before changing live handles. Rejection or a failed write
    // rolls back both records without consuming an ID or seq.
    function controlInstance(operation, apply) {
      if (!operation) return apply()
      if (writing || pendingControl || db.isTransaction) throw Error('不支持嵌套写入。')
      db.exec('BEGIN IMMEDIATE')
      try {
        const receipt = ledger.save(operation, current.seq + 1)
        pendingControl = { operation, receipt }
        apply()
        if (!operation.receipt) throw Error('未记录实例状态变更。')
        // Let the pool finish signaling the committed transition exactly once,
        // then report the lost acknowledgement without settling the receipt.
        if (pendingControl.error) throw pendingControl.error
      } finally {
        pendingControl = undefined
        if (db.isTransaction) db.exec('ROLLBACK')
      }
    }
    function update(fn, operation) {
      if (writing) throw Error('不支持嵌套写入。')
      writing = true
      try {
        const { draft, finish } = draftOf(current)
        const result = fn(draft)
        if (result?.then) throw Error('存储更新必须同步完成。')
        trim(draft)
        draft.seq++
        finish()
        let receipt
        const commit = () => {
          write(current, draft)
          if (operation) receipt = ledger.save(operation, draft.seq, result)
        }
        try {
          if (db.isTransaction) {
            commit()
            if (pendingControl) db.exec('COMMIT')
          } else transaction(db, commit)
        } catch (error) {
          // Reconcile a lost COMMIT acknowledgement, including the separate
          // wake-up write on resume. An old reservation alone proves neither
          // that the wake-up nor the final settlement was committed.
          const control = pendingControl?.operation ?? operation
          const expected = pendingControl?.receipt ?? receipt
          if (db.isTransaction || !expected || control?.identity.type !== 'instanceControl') throw error
          let saved
          try {
            saved = ledger.lookup(control.identity.operationId)
          } catch {
            // Even the lookup failed. Do not tell the caller it is safe to resend.
            control.receipt ??= pendingControl?.receipt
            throw error
          }
          if (!saved || saved.digest !== control.digest) throw error
          control.receipt = saved.receipt
          // The exclusive writer advances state.seq in the same transaction.
          const row = db.prepare("SELECT json_extract(data,'$.seq') AS seq FROM state WHERE id=1").get()
          if (
            row?.seq !== draft.seq ||
            !isDeepStrictEqual(saved.receipt, JSON.parse(JSON.stringify(expected)))
          )
            throw error
          // Only a durable accepted receipt can resolve settlement as success.
          if (pendingControl) pendingControl.error = error
        }
        if (pendingControl) pendingControl.operation.receipt = pendingControl.receipt
        current = draft
        if (operation) operation.receipt = receipt
        return result
      } finally {
        writing = false
      }
    }
    return {
      home,
      controlInstance,
      actionReceipt: ledger.lookup,
      hasOpening: ledger.hasOpening,
      actionReceipts: ledger.recent,
      read: () => current,
      trace: (id) => trace(db, id),
      update,
      close: () => db.close(),
    }
  } catch (error) {
    db.close()
    throw error
  }
}

// Trace a single execution by durable identifiers. Do not export raw chat,
// attachment content, role handbooks or provider configuration here.
function trace(db, id) {
  const run = db.prepare('SELECT * FROM runs WHERE run=?').get(id)
  if (!run) throw Error('找不到任务。')
  const related = db
    .prepare(
      "SELECT id FROM entities WHERE kind='jobs' AND org=? AND root=? AND project IS ? ORDER BY json_extract(data,'$.created'),id",
    )
    .all(run.org, run.root, run.project)
  const info = db.prepare("SELECT data FROM entities WHERE kind='jobs' AND id=?").get(id)
  const { preparedBy, decisionId, prerequisite, addedRoles, addedTo, replaces } = JSON.parse(info.data)
  const fields = db
    .prepare(
      "SELECT field,slot,data FROM parts WHERE kind='jobs' AND owner=? AND field IN ('assignment','meetings','instances','sessions','steps','dialogue') ORDER BY field,slot",
    )
    .all(id)
  const result = {
    ...run,
    related: related.map((x) => x.id),
    preparedBy,
    decisionId,
    prerequisite,
    addedRoles,
    addedTo,
    replaces,
    meetings: [],
    instances: [],
    sessions: [],
    steps: [],
    dialogue: [],
  }
  const allowed = {
    assignment: ['from', 'to', 'team', 'consult', 'reconsider', 'reason', 'topic'],
    meetings: ['id', 'at', 'ended', 'names', 'status', 'topic'],
    instances: ['id', 'actor', 'role', 'number', 'branch', 'status', 'created', 'started', 'ended'],
    sessions: ['actor', 'role', 'instanceId', 'threadId', 'status', 'turns'],
    steps: [
      'actor',
      'role',
      'branch',
      'instanceId',
      'phase',
      'threadId',
      'turnId',
      'at',
      'startedAt',
      'duration',
      'status',
      'tokens',
      'round',
      'assignedBy',
      'returnForCorrection',
    ],
    dialogue: ['id', 'actor', 'instanceId', 'at', 'kind', 'sequence', 'responseTo', 'next'],
  }
  for (const { field, slot, data } of fields) {
    const raw = JSON.parse(data)
    const entry = Object.fromEntries(
      allowed[field].filter((k) => Object.hasOwn(raw, k)).map((k) => [k, raw[k]]),
    )
    if (field === 'assignment') result.assignment = entry
    else result[field].push({ ...entry, slot })
  }
  result.turns = db.prepare('SELECT * FROM turns WHERE run=? ORDER BY sessionSlot,ordinal').all(id)
  result.commands = db
    .prepare('SELECT * FROM commands WHERE run=? ORDER BY slot')
    .all(id)
    .map((c) => {
      const { status, turnId, phase, received, pauseConfirmed, resumeRequested, error } = JSON.parse(
        c.receipt,
      )
      return { ...c, receipt: { status, turnId, phase, received, pauseConfirmed, resumeRequested, error } }
    })
  return result
}

// Downgrade to a separate file without ever replacing a live database.
export function exportLegacy(home, target) {
  const source = new DatabaseSync(join(home, 'council.sqlite'), { readOnly: true })
  let snapshot
  try {
    if (source.prepare('PRAGMA user_version').get().user_version !== 2) throw Error('需要新版司南数据。')
    source.exec('BEGIN')
    snapshot = load(source)
    source.exec('COMMIT')
  } finally {
    source.close()
  }
  const data = JSON.stringify(snapshot)
  closeSync(openSync(target, 'wx', 0o600))
  try {
    const copy = new DatabaseSync(target)
    try {
      transaction(copy, () => {
        copy.exec('CREATE TABLE board(id INTEGER PRIMARY KEY,data TEXT NOT NULL)')
        copy.prepare('INSERT INTO board VALUES(1,?)').run(data)
      })
      if (copy.prepare('SELECT data FROM board WHERE id=1').get().data !== data)
        throw Error('旧版导出校验失败。')
    } finally {
      copy.close()
    }
  } catch (error) {
    rmSync(target, { force: true })
    throw error
  }
}
