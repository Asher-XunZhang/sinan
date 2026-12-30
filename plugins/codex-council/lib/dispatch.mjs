import { instancePool } from './instances.mjs'
import { score } from './relations.mjs'
import { negotiate, sameWork } from './negotiation.mjs'

const blocked = (summary) => ({ status: 'blocked', summary })
const keyOf = (j, target) => j.id + '/' + target.id
const order = (now) => (a, b) =>
  score(b.j, now) - score(a.j, now) ||
  a.j.created - b.j.created ||
  a.branch.localeCompare(b.branch, 'en', { numeric: true })

// Withdrawing a queued claim must not wait for another branch.
async function waitForTurn(previous, signal) {
  signal.throwIfAborted()
  const stopped = Promise.withResolvers()
  const abort = () => stopped.reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  try {
    await Promise.race([previous.result, stopped.promise])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

// One broker per execution. A planning marker covers just the model decision,
// never the wait for its own children. Dependencies enter only when ready.
export function dispatchBroker(store) {
  const planning = new Set(),
    waiting = new Map(),
    talks = new Set(),
    active = new Map(),
    reserved = new Set()
  const deliveries = new WeakMap()
  let scheduled = false
  function schedule() {
    if (!scheduled) {
      scheduled = true
      setImmediate(pump)
    }
  }
  async function plan(j, reach, fn) {
    const marker = { j, reach }
    planning.add(marker)
    try {
      return await fn()
    } finally {
      planning.delete(marker)
      schedule()
    }
  }
  function request(r) {
    r.signal.throwIfAborted()
    const key = keyOf(r.j, r.target)
    const group = waiting.get(key) || []
    const p = Promise.withResolvers()
    function cancel() {
      group.splice(group.indexOf(r), 1)
      if (!group.length) waiting.delete(key)
      p.reject(r.signal.reason)
      schedule()
    }
    r.signal.addEventListener('abort', cancel, { once: true })
    Object.assign(r, {
      resolve: p.resolve,
      reject: p.reject,
      detach: () => r.signal.removeEventListener('abort', cancel),
    })
    group.push(r)
    waiting.set(key, group)
    schedule()
    return p.promise
  }
  function pump() {
    scheduled = false
    const entries = [...waiting.entries()]
    // Work from upstream to downstream even if the shallower path replied
    // first. Cross edges can form cycles, so only live planners are hard waits.
    const reaches = (p, r) => p.j.id === r.j.id && p.reach.has(r.target.id)
    const ready = entries.filter(
      ([key, [r]]) => !talks.has(key) && !reserved.has(key) && ![...planning].some((p) => reaches(p, r)),
    )
    if (!ready.length) return
    const [key, group] =
      ready.find(
        ([k, [r]]) => !entries.some(([other, g]) => k !== other && g.some((p) => reaches(p, r))),
      ) || ready[0]
    waiting.delete(key)
    for (const r of group) r.detach()
    coordinate(key, group.sort(order(Date.now()))).catch((e) => group.forEach((r) => r.reject(e)))
    schedule()
  }
  function execute(r, target, task, prior, caseId, previous) {
    const key = keyOf(r.j, target)
    let cache = deliveries.get(r.j)
    if (!cache) deliveries.set(r.j, (cache = new Map()))
    const work = sameWork({ ...r, target })
    if (cache.has(work)) return cache.get(work)
    const entry = { ...r, target }
    const result = (async () => {
      try {
        if (previous) await waitForTurn(previous, r.signal)
        r.signal.throwIfAborted()
        const out = await r.run(target, task, prior, caseId)
        // Negotiated deliveries may be reused by several requesting branches.
        return { ...out, role: target.title, ...(out.receiptRefs?.length && { sourceBranch: r.branch }) }
      } catch (e) {
        return blocked(target.title + ' 的分工未完成。' + String(e.message).slice(-300))
      }
    })()
    entry.result = result
    // Only terminal deliveries can be waited on without introducing a cycle
    // through a further delegation. Nested managers have their own actor slots.
    if (!r.reach.size || target.id !== r.target.id) {
      const peers = active.get(key) || new Set()
      peers.add(entry)
      active.set(key, peers)
      cache.set(work, result)
      result.finally(() => {
        peers.delete(entry)
        if (!peers.size) active.delete(key)
      })
    } else result.then((out) => cache.set(work, Promise.resolve(out)))
    return result
  }
  async function coordinate(key, group) {
    const peers = [...(active.get(key) || [])]
    const issuers = new Set(group.map((r) => r.manager.id))
    // A subsequent exclusive delivery must wait for every sibling, even
    // when the last one scheduled finished before a slower peer.
    const owner = peers.find((p) => !issuers.has(p.manager.id)) || peers[0]
    const busy = owner && { ...owner, result: Promise.all(peers.map((p) => p.result)) }
    for (const peer of peers) issuers.add(peer.manager.id)
    let decision
    const independent =
      group.every(
        (r) => r.concurrent && !r.reach.size && r.j.id === group[0].j.id && r.target.instanceLimit !== 1,
      ) && peers.every((p) => p.concurrent && p.j.id === group[0].j.id)
    if (issuers.size > 1 && !independent) {
      talks.add(key)
      const held = new Set()
      const free = (role) => {
        const k = keyOf(group[0].j, role)
        if (held.has(k)) return true
        if (
          waiting.has(k) ||
          talks.has(k) ||
          active.has(k) ||
          reserved.has(k) ||
          store.read().jobs.some((j) => j.id === group[0].j.id && j.live?.some((x) => x.actor === role.id))
        )
          return false
        held.add(k)
        reserved.add(k)
        return true
      }
      try {
        decision = await plan(group[0].j, new Set(group.flatMap((r) => [...r.reach])), () =>
          negotiate(store, group, busy, free),
        )
      } catch (e) {
        if (!group.some((r) => r.signal.aborted)) throw e
        for (const r of group) {
          if (r.signal.aborted) r.reject(r.signal.reason)
          else request({ ...r }).then(r.resolve, r.reject)
        }
        return
      } finally {
        talks.delete(key)
        for (const k of held) reserved.delete(k)
        schedule()
      }
    }
    const { kind, lead, alt, caseId, text } = decision || {}
    const finish = (r, out) => r.resolve(text ? { ...out, summary: text + '\n' + out.summary } : out)
    if (kind === 'hold') return group.forEach((r) => r.resolve(blocked(text)))
    if (kind === 'merge') {
      const task = [...new Set(group.map((r) => r.task))].join('\n')
      const out = await execute(
        lead,
        lead.target,
        task,
        group.flatMap((r) => r.prior),
        caseId,
        busy,
      )
      const cache = deliveries.get(lead.j)
      for (const r of group) {
        cache.set(sameWork(r), Promise.resolve(out))
        finish(r, out)
      }
      return
    }
    if (kind === 'redirect') {
      execute(lead, alt, lead.task, lead.prior, caseId).then((out) => finish(lead, out))
    }
    let previous = independent ? undefined : busy
    for (const r of decision?.order || group) {
      if (kind === 'redirect' && r === lead) continue
      const result = execute(r, r.target, r.task, r.prior, caseId, previous)
      result.then((out) => finish(r, out))
      if (kind === 'queue' || kind === 'redirect') previous = { result }
    }
  }
  return { plan, request, fleet: instancePool(store) }
}
