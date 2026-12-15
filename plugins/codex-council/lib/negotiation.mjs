import { uid } from './templates.mjs'
import { check, item } from './domain.mjs'
import { arbitrate } from './arbitration.mjs'
import { priorityNames } from './relations.mjs'

export const sameWork = (r) => JSON.stringify([r.j.id, r.target.id, r.task.trim().replace(/\s+/g, ' ')])

// Only offer plans the scheduler can actually execute. The model selects a
// proposal, never supplies a new identity, write capability or dependency.
function proposals(requests, busy, free) {
  const options = []
  const first = requests[0]
  const sameJob = requests.every((r) => r.j.id === first.j.id)
  const uniform = requests.every((r) => r.write === first.write)
  const duplicates = new Set(requests.map(sameWork)).size !== requests.length
  const unique = new Set(requests.map(sameWork)).size
  if (sameJob && uniform && !busy) {
    requests.forEach((r, i) =>
      options.push({
        id: 'M' + (i + 1),
        kind: 'merge',
        lead: r,
        text: '由' + r.manager.title + '统一派给' + r.target.title + '。只执行一次，各方分别验收。',
      }),
    )
  }
  if ((unique > 1 || busy) && (!duplicates || uniform)) {
    requests.forEach((r, i) => {
      if (busy && i > 0) return
      const order = [r, ...requests.filter((x) => x !== r)]
      options.push({
        id: 'Q' + (i + 1),
        kind: 'queue',
        order,
        text:
          (busy ? '先完成' + busy.manager.title + '已下发的工作，再由' : '') +
          order.map((x) => x.manager.title + '（' + x.ref + '）').join(' → ') +
          '依次派给' +
          r.target.title +
          '。' +
          (duplicates ? '同一任务的相同分工只执行一次。' : ''),
      })
    })
  }
  if (!duplicates)
    requests.forEach((r, i) => {
      for (const [n, alt] of r.alternatives.filter(free).slice(0, 4).entries()) {
        options.push({
          id: 'R' + (i + 1) + '-' + (n + 1),
          kind: 'redirect',
          lead: r,
          alt,
          text:
            r.manager.title +
            ' 把 ' +
            r.ref +
            ' 改派给' +
            alt.title +
            '，其余分工由' +
            r.target.title +
            '按原顺序完成。',
          duty: alt.duty.slice(0, 200),
        })
      }
    })
  if (unique !== 1 || !uniform || busy)
    options.push({ id: 'H', kind: 'hold', text: '暂缓有冲突的分工，说明哪些条件还不具备。' })
  return options
}

export async function negotiate(store, requests, busy, free) {
  const signal = AbortSignal.any([...new Set(requests.map((r) => r.signal))])
  const first = requests[0],
    id = uid()
  const participants = new Map()
  requests.forEach((r, i) => {
    r.ref = 'D' + (i + 1)
    if (!participants.has(r.manager.id)) participants.set(r.manager.id, r)
  })
  // A later arrival cannot revoke a running assignment. Its manager can
  // still consult the other issuer about waiting or reassigning the new work.
  if (busy && !participants.has(busy.manager.id)) {
    const manager = first.j.snapshot.find((x) => x.id === busy.manager.id)
    if (manager) participants.set(manager.id, { ...first, manager, branch: undefined })
  }
  const leads = [...participants.values()]
  const jobs = new Set(requests.map((x) => x.j.id))
  const options = proposals(requests, busy, free)
  const choices = options.map(({ id, text, duty }) => ({ id, text, duty }))
  const demands = requests.map((r) => ({
    ref: r.ref,
    manager: r.manager.title,
    via: r.via,
    branch: r.branch,
    project: r.j.projectName,
    task: jobs.size === 1 && (!busy || busy.j.id === first.j.id) ? r.task.slice(0, 4000) : undefined,
    priority: priorityNames[r.j.priority ?? 1],
    blocking: r.j.blocking,
    deadline: r.j.deadline ? new Date(r.j.deadline).toISOString() : null,
    write: r.write,
  }))
  const record = {
    id,
    target: first.target.title,
    requests: demands,
    opinions: [],
    status: 'discussing',
    started: Date.now(),
  }
  function save(patch = {}) {
    Object.assign(record, patch)
    store.update((s) => {
      for (const jid of jobs) {
        const j = item(s.jobs, jid)
        j.conflicts ??= []
        const old = j.conflicts.find((x) => x.id === id)
        if (old) Object.assign(old, structuredClone(record))
        else j.conflicts.push(structuredClone(record))
      }
    })
  }
  function active() {
    for (const r of requests) r.signal.throwIfAborted()
  }
  async function decide(r, phase, role, goal, menu = choices) {
    active()
    const answer = await r.stage(
      role,
      phase,
      '几位负责人同时需要同一位成员。只协商本次派工，不改组织、不操作项目。系统已核验分工权限、前置条件和执行目录，执行人将在自己的项目目录核实实际结果，本阶段无需也不能读取项目。相同要求只选牵头人，不因尚未执行而暂缓。' +
        goal +
        ' 结合岗位职责、期限和依赖，只有一次交付能满足所有要求时才合并。不同工作可以排先后或改派合适的空闲成员。有 H 选项且要求无法兼容、没有可行方案时才选 H。choice 必须是所列方案 id，reason 用一两句话说明依据和取舍。' +
        JSON.stringify({
          同一任务: jobs.size === 1,
          分工相同: new Set(requests.map(sameWork)).size === 1,
          执行人: first.target.title,
          职责: first.target.duty,
          已开工: busy?.manager.title,
          派工方: leads.map((x) => [x.manager.title, x.manager.duty.slice(0, 240)]),
          需求: demands,
          可选方案: menu,
          已有意见: record.opinions,
        }),
      {
        conflictId: id,
        branch: phase === 'arbitrate' ? undefined : r.branch,
        task: '协调' + first.target.title + '的分工',
      },
      signal,
    )
    const option = options.find((o) => o.id === answer.choice) || menu.find((o) => o.id === answer.choice)
    check(
      menu.some((o) => o.id === answer.choice) && answer.reason?.trim(),
      '负责人没有给出有效的协商方案和理由。',
    )
    record.opinions.push({
      role: role.title,
      phase,
      choice: answer.choice,
      plan: option.text,
      reason: answer.reason.slice(0, 1200),
    })
    save()
    active()
    return option
  }
  save()
  try {
    let selected = await decide(first, 'negotiate', first.manager, '请先提出分工方案，供其他负责人审议。')
    for (const r of leads.slice(1))
      await decide(
        r,
        'respond',
        r.manager,
        '已收到对方的方案。独立核对自己负责的交付，同意可选相同方案，有分歧可提出其他方案。',
      )
    const votes = new Set(record.opinions.map((x) => x.choice))
    let status = 'agreed',
      judge
    if (votes.size > 1) {
      const voted = choices.filter((x) => votes.has(x.id) || x.id === 'H')
      const decision = await arbitrate(
        leads.map((r) => ({ roles: r.j.snapshot, id: r.manager.id })),
        (who, menu) =>
          decide(
            first,
            'arbitrate',
            who,
            '你是本级共同上级，优先自行裁决。确需信息时可先咨询同级或更低级的岗位，拿到答复后再判断。确实无法解决才选 UP 并说明原因。',
            [...voted, ...menu.map(({ id, text }) => ({ id, text }))],
          ),
        (who, superior) =>
          decide(
            first,
            'respond',
            who,
            superior.title + '向你咨询，请回应其问题并建议方案。你只提供意见，没有裁决权。',
            voted,
          ),
        first.target.id,
      )
      judge = decision.judge
      selected = decision.result
      status = 'arbitrated'
    }
    save({
      status: selected.kind === 'hold' ? 'blocked' : status,
      method: selected.kind,
      judge: judge?.title,
      resolution: selected.text,
      ended: Date.now(),
    })
    return { ...selected, caseId: id }
  } catch (e) {
    save({
      status: requests.some((r) => r.signal.aborted) ? 'canceled' : 'blocked',
      resolution: signal.aborted
        ? '有任务已取消，其余任务重新安排。'
        : '本次协商未能完成。' + String(e.message).slice(0, 240),
      ended: Date.now(),
    })
    throw e
  }
}
