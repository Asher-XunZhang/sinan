// A job owns its directory for its lifetime. Inside it, simultaneous readers
// are fine; a workspace-write stage takes exclusive access.
export function slots(limit = 4) {
  const running = new Set(),
    queue = []
  const conflicts = (a, b) => a.actor === b.actor || (a.job === b.job && (a.write || b.write))
  function pump() {
    for (const r of [...queue]) {
      if (running.size >= limit) return
      if ([...running, ...queue.slice(0, queue.indexOf(r))].some((x) => conflicts(x, r))) continue
      queue.splice(queue.indexOf(r), 1)
      r.signal.removeEventListener('abort', r.cancel)
      running.add(r)
      r.resolve(() => {
        running.delete(r)
        pump()
      })
    }
  }
  return (job, actor, write, signal) =>
    new Promise((resolve, reject) => {
      signal.throwIfAborted()
      const r = { job, actor, write, signal, resolve }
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
