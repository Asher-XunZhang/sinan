import { auxiliaryTurn } from './replies.mjs'
import { rulesContext } from './org-rules.mjs'
import { meterFor } from './task-usage.mjs'
import { item, check } from './domain.mjs'
import { instruction } from './dialogue.mjs'
import { confirmOrder, relayOrders, reports, handoffGuide, controlScope } from './handoff.mjs'

const field = { type: 'string' }
const outputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['receipt', 'handoffs'],
  properties: {
    receipt: field,
    handoffs: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'message',
          'target',
          'branch',
          'mode',
          'task',
          'after',
          'artifact',
          'contract',
          'needsBranches',
        ],
        properties: {
          message: field,
          target: field,
          branch: field,
          mode: { type: 'string', enum: ['adjust', 'delegate', 'pause'] },
          task: field,
          after: { type: 'string', enum: ['independent', 'success', 'artifact'] },
          artifact: field,
          contract: field,
          needsBranches: { type: 'array', items: field },
        },
      },
    },
  },
}

// One task/thread per actor. The read-only turn has no project slot, so a
// manager can receive changes while a descendant owns the writer slot.
export function steering(store, id, sessions, cwd, signal, run, fleet) {
  const wakes = new Map(),
    deliveries = new Set()
  const read = () => item(store.read().jobs, id)
  const update = (fn) => store.update((s) => fn(item(s.jobs, id), s))
  function mark(ids, live, error) {
    const informed = update((j) =>
      ids.flatMap((key) => {
        const m = j.dialogue.find((x) => x.id === key)
        if (!m || m.status !== 'sending') return []
        if (!error) return confirmOrder(j, m, live.turnId, live.phase)
        Object.assign(m, {
          status: 'unknown',
          error: String(error.message).slice(0, 300),
          turnId: live.turnId,
          phase: live.phase,
        })
        return []
      }),
    )
    for (const actor of new Set(informed)) deliver(actor)
  }
  function deliver(actor) {
    for (const id of new Set(
      (read().dialogue || []).filter((x) => x.actor === actor).map((x) => x.instanceId),
    ))
      deliverOne(actor, id)
  }
  function deliverOne(actor, instanceId) {
    let j = read()
    if (signal.aborted || j.status !== 'running' || j.outcome) return
    // Apply controls only after the transaction creating the handoff commits.
    // There is no network round trip between routing and stopping a work turn.
    if (instanceId) {
      for (const m of j.dialogue || []) {
        if (
          m.actor !== actor ||
          m.instanceId !== instanceId ||
          m.mode !== 'pause' ||
          m.status !== 'waiting'
        )
          continue
        try {
          fleet.control(
            { org: j.org, job: id, instanceId, operation: 'interrupt', turnId: m.targetTurn },
            [],
            m.id,
          )
          update((task) =>
            Object.assign(item(task.dialogue, m.id), {
              status: 'sent',
              received: Date.now(),
              phase: 'coordinate',
            }),
          )
        } catch (error) {
          update((task) =>
            Object.assign(item(task.dialogue, m.id), { status: 'missed', error: error.message }),
          )
        }
        j = read()
      }
      const w = j.instances?.find((w) => w.id === instanceId)
      if (!w || w.ended || w.status !== 'running') return
    }
    const orders = (j.dialogue || []).filter(
      (m) =>
        m.actor === actor &&
        m.instanceId === instanceId &&
        m.mode !== 'pause' &&
        (m.status === 'waiting' || m.status === 'noted'),
    )
    if (!orders.length) return
    const wake = !instanceId ? wakes.get(actor) : undefined
    const live =
      wake?.live ||
      j.live?.find((x) => x.actor === actor && x.instanceId === instanceId && x.phase !== 'waiting')
    if (instanceId && !live) return
    if (live && (!live.turnId || live.phase === 'reflect')) return // turn/start will flush
    if (!live && !orders.some((m) => m.kind === 'order')) {
      if (orders.some((m) => m.status === 'waiting'))
        update((j) => {
          for (const m of orders) item(j.dialogue, m.id).status = 'noted'
        })
      return
    }
    const role = j.snapshot.find((r) => r.id === actor)
    if (!role) return
    update((j) => {
      for (const m of orders) item(j.dialogue, m.id).status = 'sending'
    })
    if (live) {
      for (const m of orders) {
        const completion = sessions
          .steer(live, instruction(m), m.files)
          .then(
            () => mark([m.id], live),
            (e) => mark([m.id], live, e),
          )
          .finally(() => deliveries.delete(completion))
        deliveries.add(completion)
      }
      return
    }
    const entry = { live: { actor, phase: 'coordinate' } }
    wakes.set(actor, entry)
    entry.done = respond(j, role, entry.live, orders).finally(() => {
      wakes.delete(actor)
      deliver(actor)
    })
  }
  async function respond(j, role, live, orders) {
    const ids = orders.map((x) => x.id)
    const view = controlScope(j)
    try {
      const spec = {
        onUsage: meterFor(store, j, role, 'routing'),
        role,
        jobId: id,
        cwd,
        phase: 'coordinate',
        files: orders.flatMap((m) => m.files || []),
        write: false,
        outputSchema,
        prompt: [
          rulesContext(store.read().orgs.find((o) => o.id === j.org)) +
            '你是' +
            role.title +
            '，职责是' +
            role.duty +
            '。现在只处理本次指令，如需检索只调用 sinan_search_history。receipt 用一句话直接回答用户，说明谁在处理、下一步或阻碍，不能声称工作已完成。保持原任务的权限、分工和复核。',
          handoffGuide,
          '活跃实例按分支接收知会，知会本身不暂停。只有需要补充分工时填写 handoffs，message 为本轮指令编号、target 为授权下属名称、task 为具体要求。调整在做的工作用 adjust，已结束且需要重新执行用 delegate。要求验收通过后再做的下游任务必须用 delegate 且 after=success，若还需指定交付文件用 after=artifact，artifact 填项目内可见文件的相对路径。无依赖或 adjust 填 independent。无文件填空字符串。无需转交用空数组。不为知会、已转交或团队消息重复派工。',
          JSON.stringify({
            任务: j.goal,
            授权下属: j.kind === 'work' ? reports(j, role.id).map((x) => x.title) : [],
            执行中: j.live?.map((x) => [x.role, x.branch, x.phase, x.task]),
            可选实施分支: view.map((w) => [w.role, w.branch, w.status, w.task]),
            最近交付: j.steps.slice(-6).map((x) => [x.role, x.phase, x.summary?.slice(0, 300)]),
          }),
          ...orders.map(instruction),
        ].join('\n'),
      }
      const notify = (info) => {
        if (!info?.turnId) return
        Object.assign(live, info)
        mark(ids, live)
        deliver(role.id)
      }
      const result = await auxiliaryTurn(
        store,
        { org: j.org, job: id, phase: 'coordinate', role, link: ids.at(-1) },
        (hooks, bind) => {
          Object.assign(spec, hooks)
          const started = (info) => {
            bind(info)
            notify(info)
          }
          const native = () => sessions.run(spec, signal, started)
          return run ? run(spec, signal, started, native) : native()
        },
      )
      signal.throwIfAborted()
      check(live.turnId && result.turnId === live.turnId && result.receipt?.trim(), '未收到本轮指令答复。')
      const actors = update((job, s) => {
        if (job.status !== 'running' || job.outcome) return []
        ;(job.routing ??= []).push({
          agent: role.agent || 'codex',
          actor: role.id,
          tokens: result.tokens,
          usage: result.usage,
          role: role.title,
          threadId: result.threadId,
          turnId: result.turnId,
          at: Date.now(),
        })
        const last = job.dialogue.findLast(
          (m) =>
            m.actor === role.id && m.turnId === live.turnId && m.status === 'sent' && m.kind === 'order',
        )
        if (last) last.reply = result.receipt.trim().slice(0, 2000)
        return relayOrders(s, job, role, live.turnId, result.handoffs, view)
      })
      for (const actor of actors) deliver(actor)
    } catch (e) {
      mark(ids, live, e)
      if (live.turnId)
        update((job) => {
          for (const m of job.dialogue || [])
            if (m.turnId === live.turnId && m.actor === role.id && m.status === 'sent')
              m.error = '已送达，未能取得答复。' + String(e.message).slice(0, 200)
        })
    }
  }
  async function drain() {
    while (wakes.size || deliveries.size)
      await Promise.allSettled([...deliveries, ...[...wakes.values()].map((x) => x.done)])
  }
  return { deliver, drain, busy: (actor) => wakes.get(actor)?.done }
}
