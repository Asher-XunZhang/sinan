import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

// The local publisher owns the route, order and installation receipt. Requests
// may point at a ticket but cannot supply the project, goal, or proof.
function read(home, ...names) {
  if (!home) return
  const file = join(home, 'maintenance', ...names)
  try {
    if (realpathSync(file) === file) return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // Missing, incomplete or unconfigured publisher.
  }
}
const parts = [
  '任务调度',
  '会话恢复',
  '交付验收',
  '证据留存',
  '界面呈现',
  '项目隔离',
  '实例控制',
  '用量统计',
  '其他',
]
const faults = ['遗漏', '重复', '错误关联', '无法恢复', '状态不一致', '时序错误', '无法读取', '其他']
function routeFor(home, j) {
  const route = read(home, 'repair-route.json')
  if (
    route?.org === j.org &&
    route.project &&
    j.created >= route.since &&
    !existsSync(join(home, 'maintenance', 'PAUSE'))
  )
    return route
}
export function askForRepair(spec, home, j) {
  if (j.repairFor || !j.steps.some((t) => t.status === 'blocked' && !t.advisory) || !routeFor(home, j))
    return
  spec.outputSchema.properties.platformFault = {
    type: 'object',
    additionalProperties: false,
    required: ['part', 'fault', 'replay', 'expected'],
    properties: {
      part: { type: 'string', enum: ['', ...parts] },
      fault: { type: 'string', enum: ['', ...faults] },
      replay: { type: 'string' },
      expected: { type: 'string' },
    },
  }
  spec.outputSchema.required.push('platformFault')
  spec.prompt +=
    '\n仅当最终仍受阻、已有可复现证据确认阻塞来自司南产品本身且原任务内无法修复，才填写 platformFault，申请独立修复。part 和 fault 选故障分类，replay 写可独立回放的现象和依据，expected 写恢复条件，各限 300 字，不含私有业务、路径、账号、原文或操作命令。业务返工、正常等待、权限、外部环境、未证实的猜测或已解决请全部填空。'
}

export function recordFault(home, j, r) {
  const route = routeFor(home, j)
  const valid = (x) => typeof x === 'string' && x.trim() && x.length <= 300 && !x.includes('\0')
  if (
    !route ||
    j.repairFor ||
    !parts.includes(r?.part) ||
    !faults.includes(r.fault) ||
    !valid(r.replay) ||
    !valid(r.expected)
  )
    return
  const step = j.steps.findLast((t) => t.status === 'blocked' && !t.advisory)
  if (!step) return
  const issue = {
    part: r.part,
    fault: r.fault,
    phase: step.phase,
    replay: r.replay.trim(),
    expected: r.expected.trim(),
  }
  const key = createHash('sha256').update(JSON.stringify(issue)).digest('hex')
  j.platformFault = { ...issue, key, target: route.project }
}

function requireThat(value, why) {
  if (!value) throw Error(why)
}
export function handleRepair(s, o, a, runtime, { dispatch, resumeWork, pending, rootId }) {
  const { home, version } = runtime || {}
  const order = read(home, 'repair-order.json')
  requireThat(
    order?.ticket && order.ticket === a.ticket && order.org === o.id,
    '缺少本机维护程序的有效指令。',
  )
  const parent = s.jobs.find((x) => x.org === o.id && x.id === order.source)
  const route = parent && routeFor(home, parent)
  const target = s.projects.find((p) => p.org === o.id && p.id === route?.project)
  const incident = parent?.platformFault
  requireThat(
    target &&
      target.id === incident?.target &&
      target.directory === route.directory &&
      !target.paused &&
      target.write &&
      target.interval &&
      order.key === incident.key,
    '修复范围或授权已变化。',
  )
  const repair = parent.repair
  const prior = s.jobs.find(
    (j) => j.org === o.id && j.id === repair?.child && j.repairFor === parent.id && j.project === target.id,
  )
  const root = rootId(s.jobs, parent)
  const project = s.projects.find((p) => p.org === o.id && p.id === parent.project)
  const eligible =
    parent.status === 'blocked' &&
    parent.kind === 'work' &&
    !parent.repairFor &&
    project &&
    !project.paused &&
    project.directory === parent.directory &&
    !parent.replacedBy &&
    !parent.prerequisite &&
    !parent.steps.some((x) => x.status === 'canceled') &&
    !s.jobs.some(
      (x) =>
        x.org === o.id &&
        (x.resumeOf === parent.id ||
          (x.id !== parent.id && x.created > parent.created && rootId(s.jobs, x) === root)),
    )
  const free = !s.jobs.some((x) => x.project === target.id && pending(x))
  if (order.action === 'reserve') {
    requireThat(
      eligible &&
        !repair &&
        free &&
        !target.repairLease &&
        parent.started &&
        parent.ended &&
        parent.steps.findLast((x) => x.phase === 'report')?.status === 'blocked' &&
        !s.jobs.some((x) => x.org === o.id && x.repair?.key === incident.key && rootId(s.jobs, x) === root),
      '原任务已变化、已有相同修复或维护项目繁忙。',
    )
    target.repairLease = parent.id
    parent.repair = { key: incident.key, state: 'reserved' }
    return parent.id
  }
  requireThat(
    free && repair && target.repairLease === parent.id && repair.child === order.child,
    '修复任务或工作区已变化。',
  )
  // Deleting the lease is atomic with creating the new job in the same draft.
  delete target.repairLease
  if (order.action === 'stop') {
    repair.state = 'stopped'
    return parent.id
  }
  requireThat(eligible, '原任务已变更或暂停，不再自动执行。')
  if (order.action === 'start' || order.action === 'retry') {
    requireThat(
      order.action === 'start'
        ? !repair.child && repair.state === 'reserved'
        : prior &&
            ['blocked', 'failed', 'done'].includes(prior.status) &&
            !prior.steps.some((t) => t.status === 'canceled'),
      '不能重复创建或自动恢复已取消的修复。',
    )
    const child = dispatch(s, o, target, order.goal, target.owner, '独立修复')
    child.repairFor = parent.id
    child.shortTitle = '修复司南 · ' + incident.part + incident.fault
    if (prior) {
      child.conversationRoot = rootId(s.jobs, prior)
      child.returnOf = prior.id
    }
    target.repairLease = parent.id
    Object.assign(repair, { state: 'active', child: child.id })
    return child.id
  }
  requireThat(
    order.action === 'installed' &&
      prior?.status === 'done' &&
      prior.outcome === 'done' &&
      prior.ended &&
      /^[0-9a-f]{8}-[0-9a-f]{3}$/.test(prior.id),
    '修复尚未签收。',
  )
  const file = (name) => read(home, 'runs', prior.id, name + '.json')
  const installed = file('installed'),
    signed = file('signed'),
    release = file('complete'),
    receipt = file('receipt')
  requireThat(
    version &&
      version === order.version &&
      installed?.version === version &&
      order.pid === process.pid &&
      installed.pid > 0 &&
      receipt?.version === version &&
      receipt.job === prior.id &&
      /^[a-f0-9]{40}$/.test(order.commit) &&
      receipt.commit === order.commit &&
      release?.commit === order.commit &&
      release.job === prior.id &&
      release.version === version &&
      receipt.goalHash === createHash('sha256').update(prior.goal).digest('hex') &&
      /^[a-f0-9]{64}$/.test(receipt.digest) &&
      receipt.digest === signed?.digest &&
      signed.job === prior.id &&
      installed.at * 1000 >= prior.ended,
    '未核实同一修复的送验、发布、安装和运行版本。',
  )
  Object.assign(repair, { state: 'installed', version, commit: order.commit })
  const id = resumeWork(s, o, parent, { restart: 'continue' })
  const next = s.jobs.find((j) => j.id === id)
  requireThat(next?.restart, '原任务已无可用断点。')
  next.afterRepair = { child: prior.id, version, ...(order.replay ? { replay: order.replay } : {}) }
  repair.next = id
  return id
}
