// All turns consume capacity and own their actor. A ballot or a blind
// criteria turn has no project workspace. Private writers may share a
// cohort, but readers of the integrated project wait for publication.
export function slots(limit = 4) {
  const running = new Set(),
    queue = []
  const conflicts = (a, b) =>
    a.actor === b.actor ||
    (a.job === b.job &&
      a.mode !== 'control' &&
      b.mode !== 'control' &&
      !(a.mode === 'branch' && b.mode === 'branch') &&
      (a.write || b.write))
  function pump() {
    for (const r of [...queue]) {
      if (running.size >= limit) {
        r.wait?.('capacity')
        continue
      }
      const current = [...running]
      const peers = current.filter((x) => x.role === r.role)
      if (
        peers.length &&
        (peers.length >= r.limit || peers.some((x) => x.actor === x.role || r.actor === r.role))
      ) {
        r.wait?.('actor')
        continue
      }
      const blocker = current.find((x) => x.actor === r.actor) || current.find((x) => conflicts(x, r))
      if (blocker) {
        r.wait?.(blocker.actor === r.actor ? 'actor' : 'directory')
        continue
      }
      const queued = queue.slice(0, queue.indexOf(r)).filter((x) => conflicts(x, r))
      // A pending acceptance can arrive between two sibling writers (one
      // is still negotiating). Allow a bounded cohort to assemble. Do not
      // overtake another request by the same actor or an exclusive writer.
      if (queued.length) {
        if (
          r.mode !== 'branch' ||
          !current.some((x) => x.job === r.job && x.mode === 'branch') ||
          queued.some((x) => x.actor === r.actor || x.write || !x.remaining)
        ) {
          r.wait?.(queued.some((x) => x.actor === r.actor) ? 'actor' : 'directory')
          continue
        }
        for (const x of queued) x.remaining--
      }
      queue.splice(queue.indexOf(r), 1)
      r.signal.removeEventListener('abort', r.cancel)
      running.add(r)
      r.resolve(() => {
        if (running.delete(r)) pump()
      })
    }
  }
  return (job, actor, write, signal, mode = 'project', wait, role = actor, roleLimit = 1) =>
    new Promise((resolve, reject) => {
      signal.throwIfAborted()
      const r = {
        job,
        actor,
        role,
        limit: roleLimit,
        write,
        signal,
        resolve,
        mode,
        wait,
        remaining: limit - 1,
      }
      r.cancel = () => {
        queue.splice(queue.indexOf(r), 1)
        reject(signal.reason)
        pump()
      }
      signal.addEventListener('abort', r.cancel, { once: true })
      queue.push(r)
      pump()
    })
}
