import { writingVersion } from './capabilities.mjs'
import { randomUUID } from 'node:crypto'
import { supports } from './agents.mjs'
import { check, item } from './domain.mjs'

// Capacity belongs to the role. A lease covers one delivery, including its
// corrections. It never holds a model slot while waiting for an assessor.
export const capacity = (role) => ([1, 2, 3, 4].includes(role.instanceLimit) ? role.instanceLimit : 2)
export function instancePool(store) {
  const handles = new Map()
  function change(h, patch) {
    store.update((s) => {
      const j = item(s.jobs, h.job)
      const row = item(j.instances, h.id)
      Object.assign(row, patch)
    })
  }
  function finishWait(h, end = Date.now()) {
    if (h.waiting == null) return {}
    h.waits.push({ at: h.waiting, end })
    delete h.waiting
    return { capacityWaits: h.waits.slice(), capacityWaitSince: undefined }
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
          h.waiting = Date.now()
          change(h, { capacityWaitSince: h.waiting })
        }
        continue
      }
      h.owned = true
      used.set(h.key, n + 1)
      const now = Date.now()
      h.started ??= now
      change(h, { ...finishWait(h, now), status: 'running', started: h.started })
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
      key: j.org + '/' + role.id,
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
        assignedBy: meta.assignedBy,
        limit: h.limit,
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
      change(h, { ...finishWait(h), status, reason, ended: Date.now() })
      pump()
    }
  }
  async function checkpoint(id, signal) {
    const h = handles.get(id)
    check(h && !h.signal.aborted, '实例已终止。')
    while (h.pause) {
      // Between turns a paused worker no longer occupies a lease. Resume
      // through the same queue, preserving the original ID and first start.
      h.owned = false
      h.ready = Promise.withResolvers()
      change(h, { status: 'paused' })
      pump()
      await h.pause.promise
      h.signal.throwIfAborted()
      await h.ready.promise
      h.signal.throwIfAborted()
    }
    return AbortSignal.any([signal, h.signal])
  }
  function control({ org, job, instanceId, operation, model }, models = []) {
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
    } else if (operation === 'pause' && !h.pause) {
      h.pause = Promise.withResolvers()
      change(h, { ...finishWait(h), status: h.owned ? 'pausing' : 'paused', pausedByUser: true })
    } else if (operation === 'resume' && h.pause) {
      const p = h.pause
      h.pause = null
      change(h, { status: h.owned ? 'running' : 'queued' })
      p.resolve()
      pump()
    } else throw Error('实例状态已变化，请刷新后重试。')
  }
  return { run, control, checkpoint }
}
