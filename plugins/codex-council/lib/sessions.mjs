import { runtime } from './agent-runtime.mjs'
import { agentOf } from './agents.mjs'
import { check } from './domain.mjs'
export { codexEnvironment, turnParams, usageDelta } from './codex-sessions.mjs'

// One logical conversation per role. Native handles are local to the adapter.
// The same provider stays bound until the execution ends, including steering.
export function taskSessions(job, root, record = () => {}, open, stopSignal, access, activity, lineage) {
  const pools = new Map(),
    owners = new Map()
  let closed = false
  return {
    async run(spec, signal, notify = () => {}) {
      check(!closed, '任务已关闭。')
      const bound = stopSignal ? AbortSignal.any([signal, stopSignal]) : signal
      bound.throwIfAborted()
      const actor = spec.role.id
      const id = agentOf(spec.role)
      check(!owners.has(actor) || owners.get(actor) === id, '执行中的岗位不能中途更换 Agent。')
      const history = !job.study && job.kind === 'work' ? lineage?.(actor) : undefined
      if (history?.previous) check(agentOf(history.previous.session) === id, '不能跨 Agent 续接原生会话。')
      if (history?.strict && !history.previous && !owners.has(actor))
        throw Error('原岗位会话或授权已变化，无法恢复原会话。')
      if (!pools.has(id)) {
        const report = activity && ((role, method, p) => activity(role, method, { ...p, agent: id }))
        pools.set(
          id,
          runtime(spec.role).create({ job, root, record, open, stopSignal, access, activity: report }),
        )
      }
      owners.set(actor, id)
      return pools.get(id).run(spec, bound, notify, history)
    },
    async steer(live, ...args) {
      const adapter = pools.get(owners.get(live.actor))
      check(!closed && adapter?.steer, '当前 Agent 不支持向运行中的轮次插入消息。')
      return adapter.steer(live, ...args)
    },
    async close(signal) {
      if (closed) return
      closed = true
      const results = await Promise.allSettled([...pools.values()].map(async (p) => p.close(signal)))
      const failure = results.find((r) => r.status === 'rejected')
      if (failure) throw failure.reason
    },
  }
}
