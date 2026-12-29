import { writingVersion } from './capabilities.mjs'
import { randomUUID } from 'node:crypto'
import { supports } from './agents.mjs'
import { check, item } from './domain.mjs'

// Each execution has its own role pool. A lease covers a delivery and its
// corrections. It never holds a model slot while waiting for an assessor.
export const capacity = (role) =>
  Number.isSafeInteger(role.instanceLimit) && role.instanceLimit > 0 ? role.instanceLimit : Infinity
export function instancePool(store) {
  const handles = new Map()
  function change(h, patch) {
    store.update((s) => {
      const j = item(s.jobs, h.job)
      const row = item(j.instances, h.id)
      if (row.pauseSource && Object.hasOwn(patch, 'pauseSource') && !patch.pauseSource) {
        const m = j.dialogue?.find((x) => x.id === row.pauseSource)
        if (m) m.resumeRequested = Date.now()
      }
      Object.assign(row, patch)
      if (patch.status === 'paused' && row.pauseSource) {
        const m = j.dialogue?.find((m) => m.id === row.pauseSource)
        if (m) m.pauseConfirmed = Date.now()
      }
    })
  }
  // Commit the row before changing the live handle. A failed control must
  // leave both the pause promise and any open capacity wait intact for retry.
  function finishWait(h, patch, end = Date.now()) {
    if (h.waiting == null) return change(h, patch)
    const waits = [...h.waits, { at: h.waiting, end }]
    change(h, { ...patch, capacityWaits: waits, capacityWaitSince: undefined })
    h.waits = waits
    delete h.waiting
  }
  function pump() {
    const used = new Map()
    for (const h of handles.values()) {
      if (!h.owned) continue
      used.set(h.key, (used.get(h.key) || 0) + 1)
    }
    for (const h of handles.values()) {
      if (h.owned || h.pause || h.signal.aborted) continue
      const n = used.get(h.key) || 0
      if (n >= h.limit) {
        if (h.waiting == null) {
          const since = Date.now()
          change(h, { capacityWaitSince: since })
          h.waiting = since
        }
        continue
      }
      const now = Date.now()
      finishWait(h, { status: 'running', started: h.started ?? now }, now)
      h.owned = true
      used.set(h.key, n + 1)
      h.started ??= now
      h.ready.resolve()
    }
  }
  async function run(j, role, meta, signal, execute) {
    signal.throwIfAborted()
    const id = randomUUID(),
      controller = new AbortController()
    const h = {
      id,
      job: j.id,
      org: j.org,
      actor: role.id,
      // A delivery keeps its lease while awaiting a reviewer. Two roles may
      // review one another, so never wait for a nested delivery lease.
      // Both kinds of turns observe the user's per-project setting in slots().
      key: JSON.stringify([j.org, j.id, role.id, meta.reviewOf ? 'review' : 'delivery']),
      waits: [],
      limit: capacity(role),
      controller,
      signal: AbortSignal.any([signal, controller.signal]),
      ready: Promise.withResolvers(),
    }
    const row = store.update((s) => {
      const current = item(s.jobs, j.id)
      check(current.status === 'running', '任务已结束')
      const list = (current.instances ??= [])
      const reserved = new Set(
        s.jobs
          .filter((t) => t.org === j.org && (t.id === j.id || t.status === 'running'))
          .flatMap((t) => t.instances || [])
          .filter((w) => w.actor === role.id)
          .map((w) => w.number),
      )
      let number = 1
      while (reserved.has(number)) number++
      const entry = {
        id,
        actor: role.id,
        number,
        role: role.title,
        branch: meta.branch,
        task: meta.task,
        ...(meta.reviewOf && { kind: 'review', reviewOf: meta.reviewOf, attempt: meta.attempt }),
        assignedBy: meta.assignedBy,
        route: meta.route,
        limit: Number.isFinite(h.limit) ? h.limit : 0,
        capacityWaits: [],
        created: Date.now(),
        status: 'queued',
        model: role.model,
        effort: role.effort,
        agent: role.agent || 'codex',
        capabilityVersion: current.capabilityVersions?.[role.id],
        methodVersion: writingVersion(item(s.orgs, j.org), role, current),
      }
      list.push(entry)
      return entry
    })
    handles.set(id, h)
    const abort = () => {
      h.ready.resolve()
      h.pause?.resolve()
    }
    h.signal.addEventListener('abort', abort, { once: true })
    let status = 'blocked',
      reason
    try {
      pump()
      await h.ready.promise
      h.signal.throwIfAborted()
      if (h.pause) await checkpoint(id, signal)
      const result = await execute({ workerId: id, workerNumber: row.number })
      h.signal.throwIfAborted()
      await checkpoint(id, signal)
      status = result.status
      return { ...result, instanceId: id, instanceNumber: row.number, branch: meta.branch }
    } catch (e) {
      reason = String(e.message).slice(0, 300)
      if (h.signal.aborted) status = 'canceled'
      if (controller.signal.aborted && !signal.aborted)
        return {
          status: 'blocked',
          summary: role.title + ' 实例 ' + row.number + ' 已由用户停止，该分支未验收。',
        }
      throw e
    } finally {
      h.signal.removeEventListener('abort', abort)
      handles.delete(id)
      finishWait(h, { status, reason, ended: Date.now() })
      pump()
    }
  }
  async function checkpoint(id, signal) {
    const h = handles.get(id)
    check(h && !h.signal.aborted, '实例已终止。')
    while (h.pause) {
      // Between turns a paused worker no longer occupies a lease. Resume
      // through the same queue, preserving the original ID and first start.
      change(h, { status: 'paused', interrupting: false })
      h.owned = false
      h.ready = Promise.withResolvers()
      pump()
      await h.pause.promise
      h.signal.throwIfAborted()
      await h.ready.promise
      h.signal.throwIfAborted()
    }
    return AbortSignal.any([signal, h.signal])
  }
  // A pause cancels the current work turn only. Keep the lifetime signal
  // separate so a user stop, shutdown or job cancellation always wins.
  async function interruptible(id, signal, run) {
    const h = handles.get(id)
    for (;;) {
      const lifetime = await checkpoint(id, signal)
      lifetime.throwIfAborted()
      if (h.pause) continue
      const turn = new AbortController()
      h.turn = turn
      try {
        const result = await run(AbortSignal.any([lifetime, turn.signal]))
        return result
      } catch (error) {
        lifetime.throwIfAborted()
        if (!turn.signal.aborted || error.unconfirmedInterrupt) throw error
      } finally {
        if (h.turn === turn) delete h.turn
      }
    }
  }
  function control({ org, job, instanceId, operation, model, turnId }, models = [], source) {
    const h = handles.get(instanceId)
    check(
      h &&
        h.org === org &&
        h.job === job &&
        !h.signal.aborted &&
        item(store.read().jobs, job).status === 'running',
      '实例已结束或不属于此任务。',
    )
    if (operation === 'model') {
      const role = item(item(store.read().jobs, job).snapshot, h.actor)
      const selected = models.find((m) => m.name === model)
      check(supports(role, 'model') && selected, '请选择适用的模型。')
      change(h, {
        model,
        effort: selected.levels?.includes(role.effort) ? role.effort : '',
        override: true,
      })
    } else if (operation === 'stop') {
      change(h, { status: 'stopping' })
      h.controller.abort(new Error('已停止当前实例。'))
    } else if (operation === 'interrupt') {
      if (turnId)
        check(
          item(store.read().jobs, job).live?.some(
            (x) => x.instanceId === instanceId && x.turnId === turnId,
          ),
          '轮次已变化，未中断。',
        )
      check(!h.pause || !h.turn?.signal.aborted, '该实例正在暂停。')
      if (h.pause && !h.turn) throw Error('该实例已请求暂停。')
      finishWait(h, {
        status: h.owned ? 'pausing' : 'paused',
        interrupting: !!h.turn,
        pauseSource: source,
        pausedByUser: !source,
      })
      h.pause ??= Promise.withResolvers()
      h.turn?.abort(new Error('暂停本轮实施。'))
    } else if (operation === 'pause' && !h.pause) {
      finishWait(h, { status: h.owned ? 'pausing' : 'paused', pausedByUser: true })
      h.pause = Promise.withResolvers()
    } else if (operation === 'resume' && h.pause) {
      check(!h.turn?.signal.aborted, '暂停尚未确认，请稍候。')
      const p = h.pause
      change(h, {
        status: h.owned ? 'running' : 'queued',
        interrupting: false,
        pausedByUser: false,
        pauseSource: undefined,
      })
      h.pause = null
      p.resolve()
      pump()
    } else throw Error('实例状态已变化，请刷新后重试。')
  }
  return { run, control, checkpoint, interruptible }
}
