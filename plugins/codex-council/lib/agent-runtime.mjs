// The only composition point for executable adapters. Public descriptors in
// agents.mjs are safe to send to the client, implementation objects are not.
import { agentOf } from './agents.mjs'
import { codexSessions } from './codex-sessions.mjs'
import { codexReader, listCodex } from './codex-history.mjs'
import { codexAccount } from './codex-account.mjs'
import { codexMaintenance } from './codex-maintenance.mjs'
import { dshSessions, dshTurn } from './dsh.mjs'
import { dshReader, listDsh } from './dsh-history.mjs'
import { dshAccount } from './dsh-account.mjs'

const registry = new Map([
  [
    'codex',
    {
      create: ({ job, root, record, open, stopSignal, access, activity }) =>
        codexSessions(job, root, record, open, stopSignal, access, activity),
      maintenance: codexMaintenance,
      list: listCodex,
      read: codexReader,
      account: codexAccount,
    },
  ],
  [
    'dsh',
    {
      create: dshSessions,
      maintenance: (spec, signal, onPid) => dshTurn(spec, signal, { onPid }),
      list: listDsh,
      read: dshReader,
      account: () => ({ handle: dshAccount }),
    },
  ],
])
export function runtime(role) {
  const adapter = registry.get(agentOf(role))
  if (!adapter) throw Error('当前服务不支持该 Agent。')
  return adapter
}
