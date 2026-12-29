import { approvalRule, rememberApproval } from './approval-rules.mjs'
import { check, item } from './domain.mjs'
import { activeProjectAllowed } from './turn-receipts.mjs'
import { uid } from './templates.mjs'

const input = 'item/tool/requestUserInput'
const command = 'item/commandExecution/requestApproval'
const files = 'item/fileChange/requestApproval'
const grant = 'item/permissions/requestApproval'

// A Codex async acknowledgement can be delivered outside this app-server.
// Keep the question and its reply on the same RPC as the active Sinan turn.
export const questionTool = {
  type: 'function',
  name: 'sinan_ask_user',
  description:
    '在司南显示问题并等待用户选择或填写答案。options 填 2 至 5 个简短选项，自由填写时传空数组。不得询问秘密或请求额外权限。',
  inputSchema: {
    type: 'object',
    properties: {
      question: { type: 'string' },
      options: { type: 'array', items: { type: 'string' } },
    },
    required: ['question', 'options'],
    additionalProperties: false,
  },
}

export async function askUser(message, signal, onRequest) {
  const { question, options } = message.params.arguments || {}
  check(
    typeof question === 'string' &&
      question.trim() &&
      question.length <= 500 &&
      Array.isArray(options) &&
      options.length <= 5 &&
      options.length !== 1 &&
      options.every((x) => typeof x === 'string' && x.trim() && x.length <= 100) &&
      new Set(options.map((x) => x.trim())).size === options.length,
    '请核对问题和选项。',
  )
  const questions = [
    { id: 'choice', question: question.trim(), options: options.map((label) => ({ label: label.trim() })) },
  ]
  const { answers } = await onRequest({ method: input, params: { ...message.params, questions } }, signal)
  return { success: true, contentItems: [{ type: 'inputText', text: answers.choice.answers[0] }] }
}

function authorized(state, job, live) {
  if (live.phase === 'work') return activeProjectAllowed(state, job, live.actor)
  return (
    activeProjectAllowed(state, job) && item(state.orgs, job.org).roles.some((r) => r.id === live.actor)
  )
}

// The transport callback lives only as long as the exact Codex turn. Persist
// neither credentials nor RPC handles. A fresh seq invalidates polling clients.
export function requestBroker(store) {
  const pending = new Map()
  const changed = () => store.update(() => {})
  function request(job, actor, message, signal, changes) {
    const { method, params: p } = message
    const state = store.read()
    const j = item(state.jobs, job)
    const live = j.live?.find(
      (x) => x.actor === actor && x.threadId === p.threadId && x.turnId === p.turnId,
    )
    check(live && j.status === 'running' && !j.outcome && j.kind === 'work', '轮次已结束。')
    signal.throwIfAborted()
    check(authorized(state, j, live), '项目或权限已变化，未受理请求。')
    const view = {
      id: uid(),
      org: j.org,
      job,
      actor,
      instanceId: live.instanceId,
      threadId: p.threadId,
      turnId: p.turnId,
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
      } else throw Error('不支持的 Agent 请求。')
    }
    const rule = approvalRule(state, j, live, view, p)
    // A granted action can start even if the provider disconnects before
    // sending item/started. A pending prompt alone proves no such thing.
    const granted = (s) => {
      const row = item(s.jobs, job).live?.find(
        (x) => x.actor === actor && x.turnId === p.turnId && x.threadId === p.threadId,
      )
      if (row) row.granted = true
    }
    function reuse(state, current, row) {
      if (!rule || approvalRule(state, current, row, view, p)?.digest !== rule.digest) return false
      const existing = state.settings.approvals?.find((r) => r.digest === rule.digest)
      if (!existing) return false
      store.update((s) => {
        const record = item(s.settings.approvals, existing.id)
        granted(s)
        record.uses++
        record.lastUsed = Date.now()
      })
      return true
    }
    const approval = () =>
      method === grant ? { permissions: p.permissions, scope: 'turn' } : { decision: 'accept' }
    if (rule) {
      if (reuse(state, j, live)) return Promise.resolve(approval())
      view.rememberScope = rule.scope
      view.ruleCode = rule.digest.slice(0, 8)
    }
    const done = Promise.withResolvers()
    const cancel = () => done.reject(Error('请求已失效。'))
    signal.addEventListener('abort', cancel, { once: true })
    const answer = (a, reserve, matching = false) => {
      const state = store.read()
      const current = item(state.jobs, job)
      const row = current.live?.find(
        (x) =>
          x.actor === actor &&
          x.instanceId === live.instanceId &&
          x.threadId === p.threadId &&
          x.turnId === p.turnId,
      )
      check(
        current.org === j.org &&
          a.org === j.org &&
          a.job === job &&
          (a.actor === undefined || a.actor === actor) &&
          (a.instanceId === undefined || a.instanceId === live.instanceId) &&
          (a.threadId === undefined || a.threadId === p.threadId) &&
          (a.turnId === undefined || a.turnId === p.turnId) &&
          current.status === 'running' &&
          !current.outcome &&
          !signal.aborted &&
          row &&
          typeof a.allow === 'boolean',
        '任务或执行轮次已变化，请核对当前请求。',
      )
      const rev = item(state.orgs, current.org).rev
      check(a.rev === undefined || a.rev === rev, '组织配置已更新，请刷新页面后重新操作。')
      const needsWrite = method === files || (method === grant && p.permissions.fileSystem)
      check(
        authorized(state, current, row) &&
          (method === input || (current.ask === true && row.interactive === true)) &&
          (!needsWrite || (row.allowWrite && current.write)),
        '项目或权限已变化，未发送回答。',
      )
      if (matching) {
        if (!reuse(state, current, row)) return false
        done.resolve(approval())
        return true
      }
      let result
      if (method === input) {
        const answers = Object.create(null)
        for (const [i, q] of p.questions.entries()) {
          const value = a.values?.[i]
          if (a.allow)
            check(typeof value === 'string' && value.trim() && value.length <= 4000, '请回答所有问题。')
          answers[q.id] = { answers: [a.allow ? value.trim() : '用户已拒绝，请停止相关操作。'] }
        }
        result = { answers }
      } else if (method === grant) result = { permissions: a.allow ? p.permissions : {}, scope: 'turn' }
      else result = { decision: a.allow ? 'accept' : 'decline' }
      let commit = a.allow && method !== input ? granted : undefined
      if (a.remember === true) {
        check(
          a.allow && rule && approvalRule(state, current, row, view, p)?.digest === rule.digest,
          '授权范围已变化，请重新核对。',
        )
        commit = (s) => {
          granted(s)
          rememberApproval(s, rule)
        }
      }
      if (reserve)
        reserve({ rev, actor, instanceId: live.instanceId, threadId: p.threadId, turnId: p.turnId }, commit)
      else if (commit) store.update(commit)
      done.resolve(result)
    }
    pending.set(view.id, { view, answer, digest: rule?.digest })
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
    answer(a, reserve) {
      const x = pending.get(a.id)
      check(x, '请求已处理或已失效。')
      x.answer(a, reserve)
      pending.delete(a.id)
      // An identical approval may already be visible for a parallel instance.
      // Authorize each RPC independently against the *committed* rule.
      if (a.remember === true && x.digest) {
        for (const [id, other] of pending) {
          if (other.digest !== x.digest) continue
          try {
            if (other.answer({ ...other.view, allow: true }, undefined, true)) pending.delete(id)
          } catch {
            // A revoked, stale or uncommitted request must not be delivered.
          }
        }
      }
    },
  }
}
