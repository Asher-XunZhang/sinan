import { runtime } from './agent-runtime.mjs'
import { agentOf } from './agents.mjs'

export function accounts(open) {
  const clients = new Map()
  return {
    async handle(action) {
      const id = agentOf(action)
      if (!clients.has(id)) clients.set(id, runtime(action).account(open))
      return clients.get(id).handle(action)
    },
    async stop() {
      await Promise.all([...clients.values()].map((c) => c.stop?.()))
    },
  }
}
