// A frame may add text to one live record. It never establishes a new run.
function owner(frame, org, jobs) {
  const job = frame.job && jobs.find((j) => j.org === org.id && j.id === frame.job)
  if (frame.job && !job) return
  if (job && ['stopping', 'canceled', 'interrupted'].includes(job.status)) return
  const scope = job || org
  const id = frame.progress ? frame.parent : frame.id
  let row, turn
  if (!frame.phase) {
    row = scope.dialogue?.find((m) => m.id === id && m.status === 'thinking')
    turn = row?.responseTurn
  } else {
    row = scope.publicTurns?.find((t) => t.id === id && t.active)
    if (job && job.status !== 'running') return
    if (!row && job) {
      const same = (x) =>
        x.phase === frame.phase && x.actor === frame.actor && x.instanceId === frame.instanceId
      const live = job.live?.filter(
        (x) =>
          same(x) &&
          ['branch', 'key', 'attempt', 'turnId', 'threadId'].every(
            (k) => frame[k] == null || x[k] === frame[k],
          ),
      )
      if (live?.length !== 1) return
      row = live[0]
      // Legacy streams lack turn IDs. Only a unique first invocation can own one.
      if (job.recoveries?.some((r) => r.turnId && r.turnId === frame.turnId)) return
      if (
        !frame.turnId &&
        (row.attempt > 1 ||
          job.recoveries?.some(same) ||
          job.steps?.some(same) ||
          job.restart?.steps?.some(same) ||
          job.failures?.some((x) => x.actor === row.actor && x.phase === row.phase))
      )
        return
    }
    if (row?.phase !== frame.phase) return
    turn = row
  }
  if (
    !row ||
    !row.actor ||
    row.actor !== frame.actor ||
    row.instanceId !== frame.instanceId ||
    (frame.turnId && frame.turnId !== turn?.turnId) ||
    (frame.threadId && frame.threadId !== turn?.threadId) ||
    (frame.message && frame.message !== row.id) ||
    (frame.messageId && frame.messageId !== row.id) ||
    (frame.progress &&
      frame.phase &&
      job?.updates?.some(
        (p) =>
          p.progressItem === frame.item &&
          p.actor === row.actor &&
          p.instanceId === row.instanceId &&
          p.phase === row.phase &&
          p.turnId === row.turnId,
      )) ||
    (frame.progress && (!frame.item || row.progress?.some((p) => p.progressItem === frame.item)))
  )
    return
  return row
}

// One buffer per subscription. Desktop batches are complete snapshots of the
// temporary text; NDJSON events are incremental. Neither advances state.seq.
export function replyBuffer(orgId) {
  const closed = new Set()
  const frames = new Map()
  const bound = new Map()
  function close(id) {
    closed.add(id)
    frames.delete(id)
    bound.delete(id)
  }
  let batch,
    version = -1
  function put(frame) {
    if (!frame?.id || frame.org !== orgId || closed.has(frame.id)) return
    if (frame.done) {
      close(frame.id)
    } else if (frame.text) frames.set(frame.id, frame)
  }
  return {
    put,
    replace(next) {
      if (!Number.isSafeInteger(next.seq) || next.seq < version || !Array.isArray(next.frames)) return
      version = next.seq
      batch = next
    },
    read({ org, jobs, seq }) {
      if (org.id !== orgId) return []
      if (batch && batch.seq <= seq) {
        const ids = new Set(batch.frames.filter((x) => x.org === orgId).map((x) => x.id))
        for (const id of frames.keys()) if (!ids.has(id)) close(id)
        frames.clear()
        batch.frames.forEach(put)
        batch = null
      }
      const visible = []
      for (const [id, frame] of frames) {
        const row = owner(frame, org, jobs)
        if (!row) {
          if (
            bound.has(id) ||
            jobs.some((j) => j.id === frame.job && j.status !== 'running' && frame.phase)
          )
            close(id)
          continue
        }
        const identity = JSON.stringify([
          frame.job,
          row.id,
          row.actor,
          row.instanceId,
          row.phase,
          row.branch,
          row.attempt,
          row.key,
          row.since,
        ])
        if (bound.has(id) && bound.get(id) !== identity) {
          close(id)
          continue
        }
        bound.set(id, identity)
        visible.push(frame)
      }
      return visible
    },
  }
}
