import { createHash } from 'node:crypto'

// Identity is supplied by the caller. A fingerprint detects changed intent, never
// deduplicates independent operations that happen to have equal payloads.
export function fingerprint(value) {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest('hex')
}

function conflict() {
  throw Object.assign(Error('操作标识与原请求不符，请检查原记录。'), { code: 'ACTION_CONFLICT' })
}

export function identifyAction(db, action) {
  const { type, org, rev, job, id, actor, conversation, instanceId, turnId, operationId } = action
  // The office creates a fresh conversation; dialogue replies explicitly carry
  // followUp (including false). Never collapse all messages in a conversation.
  const message = type === 'roleMessage' && !job && typeof conversation === 'string'
  const scheduled = message && action.schedule !== undefined
  const legacy =
    message &&
    operationId === undefined &&
    action.followUp === undefined &&
    action.annotations === undefined
  if (operationId === undefined && !scheduled && !legacy) return
  const key = operationId === undefined ? conversation : operationId
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(key))
    throw Error('请提供有效的操作标识。')
  const digest = fingerprint(action)
  const prior = db.actionReceipt(key)
  if (prior) {
    // An older client may send a different message into the same dialogue
    // without followUp or an operation ID. Only replay an exact match.
    if (prior.digest !== digest) {
      if (legacy && !scheduled && prior.receipt.org === org && prior.receipt.conversation === conversation)
        return
      conflict()
    }
    return { replay: { ...prior.receipt, replayed: true } }
  }
  const opening = scheduled || legacy
  if (
    opening &&
    (db
      .read()
      .orgs.find((o) => o.id === org)
      ?.dialogue?.some((m) => m.conversation === conversation) ||
      db.hasOpening(org, conversation))
  ) {
    if (legacy && !scheduled) return
    conflict()
  }
  const identity = {
    operationId: key,
    type,
    target: id ?? job ?? conversation ?? actor ?? org,
    org,
    rev,
    id,
    job,
    actor,
    instanceId,
    turnId,
    threadId: action.threadId,
    conversation,
    editVersion: action.editVersion,
  }
  for (const value of Object.values(identity))
    if (
      value != null &&
      !Number.isSafeInteger(value) &&
      !(typeof value === 'string' && value.length <= 256)
    )
      throw Error('操作对象或版本无效。')
  return { digest, opening, identity }
}

// Keep a compact lookup independent of snapshot size. No prompts, answers,
// uploads, authentication data or RPC handles belong in the replay ledger.
export function actionLedger(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS action_receipts (
    operation TEXT PRIMARY KEY, digest TEXT NOT NULL, org TEXT, opening TEXT,
    seq INTEGER NOT NULL UNIQUE, data TEXT NOT NULL, UNIQUE(org,opening)
  )`)
  const read = db.prepare('SELECT digest,data FROM action_receipts WHERE operation=?')
  const opened = db.prepare('SELECT 1 FROM action_receipts WHERE org=? AND opening=?')
  const recent = db.prepare('SELECT data FROM action_receipts ORDER BY seq DESC LIMIT 100')
  const add = db.prepare('INSERT INTO action_receipts VALUES (?,?,?,?,?,?)')
  const settle = db.prepare(
    "UPDATE action_receipts SET seq=?,data=? WHERE operation=? AND digest=? AND json_extract(data,'$.status')='unknown'",
  )
  return {
    hasOpening: (org, conversation) => !!opened.get(org, conversation),
    lookup(key) {
      const row = read.get(key)
      if (row) return { digest: row.digest, receipt: JSON.parse(row.data) }
    },
    recent: () => recent.all().map((row) => JSON.parse(row.data)),
    save(operation, seq, result) {
      const { identity, digest, opening, status = 'accepted' } = operation
      const outcome = result?.reply ? { id: result.id } : result
      const receipt = { ...identity, seq, status, result: outcome }
      const data = JSON.stringify(receipt)
      if (operation.settle) {
        if (!settle.run(seq, data, identity.operationId, digest).changes) throw Error('找不到原操作。')
      } else
        add.run(
          identity.operationId,
          digest,
          identity.org ?? null,
          opening ? identity.conversation : null,
          seq,
          data,
        )
      return receipt
    },
  }
}
