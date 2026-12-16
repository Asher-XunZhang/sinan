import { check, item } from './domain.mjs'
import { uid } from './templates.mjs'

const input = 'item/tool/requestUserInput'
const command = 'item/commandExecution/requestApproval'
const files = 'item/fileChange/requestApproval'
const grant = 'item/permissions/requestApproval'

// The transport callback lives only as long as the exact Codex turn. Persist
// neither credentials nor RPC handles. A fresh seq invalidates polling clients.
export function requestBroker(store) {
  const pending = new Map()
  const changed = () => store.update(() => {})
  function request(job, actor, message, signal, changes) {
    const { method, params: p } = message
    const j = item(store.read().jobs, job)
    const live = j.live?.find(
      (x) => x.actor === actor && x.threadId === p.threadId && x.turnId === p.turnId,
    )
    check(live && j.status === 'running' && !j.outcome && j.kind === 'work', '轮次已结束。')
    signal.throwIfAborted()
    const view = {
      id: uid(),
      org: j.org,
      job,
      actor,
      role: live.role,
      goal: j.goal,
      at: Date.now(),
      project: j.projectName,
      reason: p.reason,
    }
    if (method === input) {
      check(
        p.questions?.length > 0 &&
          p.questions.length <= 10 &&
          p.questions.every((q) => !q.isSecret && q.id && q.question),
        '不支持该问题。',
      )
      Object.assign(view, { kind: 'input', questions: p.questions })
    } else {
      check(j.ask === true && live.interactive === true, '未开启交互授权。')
      if (method === command) {
        check(p.networkApprovalContext?.host || p.command, '无法核实命令。')
        Object.assign(view, {
          kind: p.networkApprovalContext ? 'network' : 'command',
          command: p.command,
          network: p.networkApprovalContext,
          cwd: p.cwd,
        })
      } else if (method === files) {
        check(live.allowWrite && j.write && (changes?.length || p.grantRoot), '无法核实文件变更。')
        Object.assign(view, { kind: 'files', changes, root: p.grantRoot })
      } else if (method === grant) {
        check(
          p.permissions && ((live.allowWrite && j.write) || !p.permissions.fileSystem),
          '无法授予文件权限。',
        )
        Object.assign(view, { kind: 'permissions', permissions: p.permissions, cwd: p.cwd })
      } else throw Error('不支持的 Codex 请求。')
    }
    const done = Promise.withResolvers()
    const cancel = () => done.reject(Error('请求已失效。'))
    signal.addEventListener('abort', cancel, { once: true })
    const answer = (a) => {
      check(
        a.org === j.org &&
          a.job === job &&
          item(store.read().jobs, job).status === 'running' &&
          typeof a.allow === 'boolean',
        '请核对任务。',
      )
      if (method === input) {
        const answers = Object.create(null)
        for (const [i, q] of p.questions.entries()) {
          const value = a.values?.[i]
          if (a.allow)
            check(typeof value === 'string' && value.trim() && value.length <= 4000, '请回答所有问题。')
          answers[q.id] = { answers: [a.allow ? value.trim() : '用户已拒绝，请停止相关操作。'] }
        }
        done.resolve({ answers })
      } else if (method === grant)
        done.resolve({ permissions: a.allow ? p.permissions : {}, scope: 'turn' })
      else done.resolve({ decision: a.allow ? 'accept' : 'decline' })
    }
    pending.set(view.id, { view, answer })
    changed()
    return done.promise.finally(() => {
      signal.removeEventListener('abort', cancel)
      pending.delete(view.id)
      changed()
    })
  }
  return {
    request,
    list: () => [...pending.values()].map((x) => x.view),
    answer(a) {
      const x = pending.get(a.id)
      check(x, '请求已处理或已失效。')
      x.answer(a)
      pending.delete(a.id)
    },
  }
}
