import { signOffInput } from './delivery-records.mjs'
import { amendedNeeds } from './branch-contract.mjs'
import { takeCustody } from './takeover.mjs'
import { teamCandidates } from './relations.mjs'
import { dispatchSignals } from './staffing.mjs'
import { renderSections } from './prompt-sections.mjs'
import { mayCombine, contextKey } from './collaboration.mjs'
import { item } from './domain.mjs'
import { dispatchRoster } from './review-routing.mjs'

const stop = (summary) => ({ status: 'blocked', summary })
export const brief = (out) => ({
  role: out.role,
  branch: out.branch,
  instance: out.instanceNumber,
  status: out.status,
  summary: out.summary?.slice(0, 1800),
  ...(out.summary?.length > 1800 && { truncated: true }),
})
// New plans address work items, legacy after entries still wait for the whole role.
export function dependencies(parts, part) {
  return parts.filter((p, i) => (part.needs || []).includes(i + 1) || (part.after || []).includes(p.role))
}
// Sequential handoffs to the same coordinator are not simultaneous replicas.
export function orderedBefore(parts, earlier, later, seen = new Set()) {
  if (seen.has(later)) return false
  seen.add(later)
  return dependencies(parts, later).some(
    (dep) => dep === earlier || orderedBefore(parts, earlier, dep, seen),
  )
}
export function validate(parts, allowed) {
  if (
    !Array.isArray(parts) ||
    parts.length > 32 ||
    new Set(parts.map((p) => JSON.stringify([p?.role, p?.task?.trim?.().replace(/\s+/g, ' ')]))).size !==
      parts.length
  )
    return '同层派工重复或超出本轮分工上限。'
  const checked = new Set()
  function valid(p, path) {
    if (
      !p ||
      path.has(p) ||
      !allowed.some((x) => x.id === p.role) ||
      typeof p.task !== 'string' ||
      !p.task.trim() ||
      (p.takeover != null &&
        (typeof p.takeover !== 'string' || p.takeover.length > 1000 || p.takeover.includes('\0'))) ||
      p.task.length > 4000
    )
      return false
    if (checked.has(p)) return true
    if (
      !Array.isArray(p.needs ?? []) ||
      !(p.needs ?? []).every((i) => Number.isInteger(i) && i > 0 && i <= parts.length) ||
      !Array.isArray(p.after ?? []) ||
      !(p.after ?? []).every((id) => parts.some((x) => x?.role === id))
    )
      return false
    if (!dependencies(parts, p).every((dep) => valid(dep, new Set([...path, p])))) return false
    checked.add(p)
    return true
  }
  if (!parts.every((p) => valid(p, new Set()))) return '派工越级、任务内容无效或前置依赖不成立。'
}

// Both project-managed and hierarchical teams use the same dependency graph.
export async function runParts({ j, store, parts, roles, branch }, dispatchPart) {
  const promises = new Map()
  function run(part) {
    if (promises.has(part)) return promises.get(part)
    const child = item(roles, part.role)
    const dispatch = async () => {
      const number = branch + '.' + (parts.indexOf(part) + 1)
      const inputs = dependencies(parts, part)
      const waiting = inputs.length
      const record = (done, sources = inputs) =>
        store.update((s) => {
          const job = item(s.jobs, j.id)
          job.dependencyWaits ||= []
          if (!done)
            job.dependencyWaits.push({
              branch: number,
              actor: child.id,
              role: child.title,
              at: Date.now(),
              upstream: sources.map((x) => item(roles, x.role).title),
              upstreamBranches: sources.map((x) => branch + '.' + (parts.indexOf(x) + 1)),
            })
          else {
            const row = job.dependencyWaits.findLast((w) => w.branch === number && !w.end)
            if (row) row.end = Date.now()
          }
        })
      if (waiting) record(false)
      let deps
      try {
        deps = await Promise.all(inputs.map(run))
      } finally {
        if (waiting) record(true)
      }
      if (deps.some((d) => d.status !== 'done'))
        return { ...stop('前置工作受阻，未执行 ' + child.title + ' 的分工。'), waiting: true }
      const out = { ...(await dispatchPart(part, number, deps, child)), branch: number }
      if (!out.recover) return out
      // The dispatch promise has released the instance and project lease.
      // A validated new edge can join its own peers without a batch barrier.
      const needs = amendedNeeds(item(store.read().jobs, j.id), number)
      if (!needs.length) return out
      const peers = needs.map((b) => parts.find((_, i) => b === branch + '.' + (i + 1)))
      if (peers.some((p) => !p || p === part)) return stop('调整后的前置分支无效。')
      record(false, peers)
      let receipts
      try {
        receipts = await Promise.all(peers.map(run))
      } finally {
        record(true)
      }
      if (receipts.some((x) => x.status !== 'done')) return out
      const ready = receipts.map((r, i) => ({ ...brief(r), branch: needs[i] }))
      const { recover, ...original } = out
      const next = await recover(ready)
      return next ? { ...next, role: out.role, branch: number } : original
    }
    const promise = dispatch().catch((e) => ({
      ...stop(child.title + ' 的分支未完成，' + String(e.message).slice(-500)),
      role: child.title,
    }))
    promises.set(part, promise)
    return promise
  }
  // A dynamically discovered dependency must not hold an instance slot or
  // wait on a descendant. Join peers first, wake only skipped dependants.
  let results = await Promise.all(parts.map(run))
  for (;;) {
    const job = item(store.read().jobs, j.id)
    // Let actionable corrections produce a receipt first. Otherwise the order
    // of the original array could dispatch a waiting consumer
    // before its missing producer was repaired.
    let index = -1
    for (const [i, r] of results.entries()) {
      if (!r.recover) continue
      const required = amendedNeeds(job, branch + '.' + (i + 1))
      if (required.some((key) => results[Number(key.split('.').at(-1)) - 1]?.status !== 'done')) continue
      if (r.recoveryCause !== 'dependency' || required.length) {
        index = i
        break
      }
      if (index === -1 && results.some((x) => x.status === 'done')) index = i
    }
    if (index < 0) return results.map(({ recover, recoveryCause, waiting, ...out }) => out)
    const part = parts[index],
      out = results[index]
    const ready = results.flatMap((r, i) =>
      r.status === 'done' ? [{ ...brief(r), branch: branch + '.' + (i + 1) }] : [],
    )
    let next
    try {
      next = await out.recover(ready)
    } catch (e) {
      next = stop('协调整改未完成。' + e.message.slice(0, 300))
    }
    if (!next || next.status !== 'done') {
      // Consume this receipt once. Only a new execution can supply a new callback.
      const { recover, recoveryCause, ...original } = out
      results[index] = { ...original, ...next }
      promises.set(part, Promise.resolve(results[index]))
      continue
    }
    promises.set(part, Promise.resolve({ ...next, role: out.role, branch: out.branch }))
    for (const [i, r] of results.entries()) if (r.waiting) promises.delete(parts[i])
    results = await Promise.all(parts.map(run))
  }
}

// A manager releases its own model slot before waiting for children.
// Each parent only receives its own immediate deliveries.
const signedBrief = (r) => ({
  ...brief(r),
  ...(r.receiptRefs?.length && { receiptRefs: r.receiptRefs, sourceBranch: r.sourceBranch }),
})
export async function hierarchy({ j, ceo, options, context, stage, deliver, store, broker, signal }) {
  const signals = dispatchSignals(store.read(), j)
  const style = renderSections(j.promptPlan)
  const instruction = style.report + '不能把下级受阻说成完成。完成填 done，仍受阻填 blocked。'
  const roles = j.snapshot,
    links = j.links
  const outgoing = (r) => {
    const edges = links.filter((l) => l.source === r.id && ['manage', 'delegate'].includes(l.kind))
    return roles.filter((x) => x.parent && (x.parent === r.id || edges.some((l) => l.target === x.id)))
  }
  const reachable = (role, ancestors) => {
    const seen = new Set([...ancestors, role.id]),
      ids = new Set()
    const queue = [role]
    while (queue.length)
      for (const next of outgoing(queue.shift())) {
        if (seen.has(next.id) || next.id === j.review) continue
        ids.add(next.id)
        seen.add(next.id)
        queue.push(next)
      }
    return ids
  }
  // A joint decision may need more than one authorized team. Participation itself grants nothing.
  const solo = j.deliveryTrial?.mode === 'direct'
  const selected = j.assignment?.team || solo ? j.owner : null
  const joint = !!(
    !solo &&
    selected &&
    j.assignment.from === ceo.id &&
    j.direction?.opening &&
    j.agreement?.id === j.direction.id
  )
  const approval = [...new Set([...(j.assignment?.signers || []), ...(j.deliveryTrial?.signers || [])])]
  const guidance = []
  const guide = j.deliveryTrial?.guide
  if (guide) {
    const adviser = item(roles, guide)
    const result = await stage(
      adviser,
      'mentor',
      '提供本项目共用的技术或专业指导，明确接口、依赖、适用边界、风险及验收方法，已有约定仅补充差异。' +
        context(guide, j.goal),
      { branch: '1', task: j.goal },
    )
    if (result.status !== 'done') return 'blocked'
    guidance.push({ role: adviser.title, summary: result.summary.slice(0, 1800) })
  }
  let remaining = 32
  async function visit(
    leader,
    task,
    ancestors,
    branch,
    write,
    prior = [],
    via = '直属',
    conflictId,
    single = true,
    dependsOnPrior = false,
    instance = false,
  ) {
    const path = [...ancestors, leader.id],
      route = path.map((id) => item(roles, id).title)
    const meta = {
      conflictId,
      branch,
      route,
      via,
      task,
      assignedBy: ancestors.at(-1),
      delegatedBy: ancestors.at(-1),
      single,
      ...(dependsOnPrior && { dependsOnPrior }),
      accountable: ancestors.length > 1 ? ancestors.at(-1) : leader.id,
    }
    const root = leader === ceo
    const canWork = root && !selected && !['parent', 'adaptive', leader.id].includes(j.review)
    const combined = root && joint && (selected === ceo.id || outgoing(ceo).some((r) => r.id === selected))
    const forwarded = root && !combined && selected && selected !== ceo.id
    const allowed = forwarded
      ? [item(roles, selected)]
      : outgoing(leader).filter((x) => !path.includes(x.id) && x.id !== j.review)
    const packet = JSON.stringify({ 任务: task, 汇报路径: route, 上游交付: prior, 本项允许修改: write })
    async function work() {
      if ((solo || (instance && !allowed.length)) && broker.fleet) {
        return broker.fleet.run(j, leader, meta, signal, (worker) =>
          deliver(leader, task, { ...meta, ...worker, single: false }, write, prior),
        )
      }
      return deliver(leader, task, meta, write, prior)
    }
    if (solo && !root) return work()
    if (!allowed.length) {
      if (leader.id === selected)
        return root ? summarize([stop('接单岗位已无可派工成员。')]) : stop('接单岗位已无可派工成员。')
      if (!root) return work()
      if (roles.length === 1 || canWork) {
        const result = await work()
        return summarize([result])
      }
      return summarize([stop('没有可用的下一级成员。')])
    }
    async function summarize(results, plan = []) {
      if (!root && single && results.length === 1 && results[0].status === 'done') {
        const current = store.read()
        const job = item(current.jobs, j.id)
        const org = item(current.orgs, job.org)
        const review = job.steps.findLast(
          (x) => x.phase === 'review' && x.branch === branch + '.1' && x.actor === leader.id,
        )
        if (
          review?.jointDecision &&
          org.rev === job.revision &&
          contextKey(org, item(current.projects, job.project), job) === job.contextKey &&
          mayCombine(current.jobs, job, item(roles, review.subject), leader)
        ) {
          store.update((s) => {
            const r = item(s.jobs, j.id).steps.findLast(
              (x) => x.phase === 'review' && x.branch === branch + '.1' && x.actor === leader.id,
            )
            r.acceptedTogether = r.jointDecision
          })
          return {
            role: leader.title,
            summary: review.jointDecision + '\n' + review.summary,
            status: 'done',
          }
        }
      }
      if (root && results.every((x) => x.status === 'done'))
        results = [...results, ...(await takeCustody(store, j, stage, context))]
      // Functional sign-off is separate from the coordinator's handoff and mandatory reviews.
      if (root && approval.length && results.every((x) => x.status === 'done')) {
        const packageSummary = JSON.stringify(signOffInput(item(store.read().jobs, j.id), results))
        const receipts = await Promise.all(
          approval.map(async (actor) => {
            const approver = item(roles, actor)
            const receipt = await stage(
              approver,
              'accept',
              '按本人职责对合入后的项目做专业签收，列出实际核验、依据和缺口。本轮只读，不代其他岗位签收，不重复派工，不替代独立复核。尚待其他人签收或组织收尾不属于本人的专业阻塞。' +
                instruction +
                context(actor, task) +
                packageSummary,
              { ...meta, professional: true, deliveries: results.map(signedBrief) },
            )
            return { role: approver.title, status: receipt.status, summary: receipt.summary }
          }),
        )
        results = [...results, ...receipts]
      }
      const delivery = results.map(signedBrief)
      const blocked = results.some((r) => r.status !== 'done')
      const eligible = () => {
        if (root || blocked || !plan.length) return []
        const job = item(store.read().jobs, j.id)
        return results.filter(
          (r, i) =>
            r.amend &&
            r.issuer === leader.id &&
            r.branch === branch + '.' + (i + 1) &&
            !plan.some(
              (p, k) =>
                dependencies(plan, p).includes(plan[i]) ||
                amendedNeeds(job, branch + '.' + (k + 1)).includes(r.branch),
            ),
        )
      }
      const correctable = eligible().map((x) => x.branch)
      const result = await stage(
        leader,
        root ? 'report' : 'accept',
        (root
          ? '你是唯一向用户汇报的负责人。汇总各部门结论、证据与待决事项，不再派工。'
          : '只用既定分工与事先验收条件判断缺陷。区分真实运行结果、交付的回归用例、用于检测任意实现的评测工具。变体实验需说明违反了哪项约定及实际影响，不把对未约定变体的泛化当成交付要求。另行登记的最终接管要等全局合入，本层不得提前要求确认。你负责本层验收。对照本项任务检查各交付的依赖、证据和风险，明确需上级协调的阻塞项。') +
          (j.review === 'adaptive'
            ? '依据独立复核证据作最终判断。核对高风险和未覆盖项，不重复执行已有充分证据的常规测试。'
            : '') +
          (approval.length && !root
            ? '你只检查本层交付与交接。专业签收将另行执行，不可代签或因后续签收尚未开始判为受阻。'
            : '') +
          instruction +
          context(leader.id, task) +
          packet +
          '直接下属交付 ' +
          JSON.stringify(signOffInput(item(store.read().jobs, j.id), results)),
        { ...meta, deliveries: delivery, ...(correctable.length && { correctable }) },
      )
      if (
        result.status === 'blocked' &&
        result.correctBranch &&
        result.counterexample?.trim() &&
        !['dependency', 'environment'].includes(result.blockedBy)
      ) {
        const target = eligible().find((x) => x.branch === result.correctBranch)
        if (target && correctable.includes(target.branch)) {
          const fixed = await target.amend(result.counterexample.trim().slice(0, 3000))
          if (fixed.status !== 'done')
            return {
              role: leader.title,
              status: fixed.status,
              summary: fixed.blockReason || brief(fixed).summary,
            }
          return summarize(
            results.map((x) => (x === target ? { ...fixed, role: target.role } : x)),
            plan,
          )
        }
      }
      return { role: leader.title, summary: result.summary, status: blocked ? 'blocked' : result.status }
    }
    const candidates = allowed.map((r) => ({
      ...item(options, r.id),
      本次新增岗位: j.addedRoles?.includes(r.id) || undefined,
      同岗并发上限: r.instanceLimit || '不限',
      同岗等待参照: signals.get(r.id),
      路径: forwarded
        ? '对话选定团队'
        : r.parent === leader.id
          ? '直属'
          : links.some((l) => l.source === leader.id && l.target === r.id && l.kind === 'manage')
            ? '项目管理'
            : '授权委派',
      可调度岗位: [...reachable(r, path)].slice(0, 24).map((id) => item(roles, id).title),
      当前排队: store
        .read()
        .jobs.filter((x) => x.org === j.org && x.project === j.project)
        .flatMap((x) => x.live || [])
        .filter((x) => x.actor === r.id).length,
    }))
    const propose = (correction = '') =>
      forwarded
        ? { assignments: [{ role: selected, task, write }] }
        : broker.plan(j, reachable(leader, ancestors), () =>
            stage(
              leader,
              'dispatch',
              (combined
                ? '你是本次开工讨论的召集人。核对各方意见是否真正一致，按用户目标和既有裁定消解口径差异。reason 写唯一可执行的交付约定（选题、接口、入口、验收边界与先后顺序），该约定会同步给各分支。按下列实际可调度岗位检查能否覆盖全部需求。参会、提出建议和专业签收都不会启动实施。必须在 assignments 明确派出核心交付，不能只派辅助、打包、协调或取证。在符合用户协作要求时能由原团队完成就只派该团队，需要其他团队时直接并行分派不同职责。依赖最终产物的工作可用 needs，切勿让某项等待尚未派出的工作。不要让下级自己搜集调度日志，组织、实例与并行证据由系统提供给最终汇报人。原交付负责人为' +
                  item(roles, selected).title +
                  (selected === ceo.id
                    ? '，需按实际权限向下分配。'
                    : '，必须在分工中保留并说明其交付责任。')
                : leader.id === selected
                  ? '收件人选择了团队分工。请按本次要求在授权候选中派工，不能改为本人执行。'
                  : root
                    ? '你接收用户目标，按职责和历史结果选择授权范围内的交付负责人。' +
                      (canWork
                        ? '本人最适合且符合复核要求时可返回空 assignments 自行执行。'
                        : '请从下列候选中派工。')
                    : '你对本项交付负责。只有本职可独立完成且无需下发时才用空 assignments 亲自执行。专业实现应下发给相应岗位。') +
                style.dispatch +
                (root && j.requiredParallelLeads
                  ? '用户明确要求多条指挥链同时实施。为可独立检查的真实交付选不同负责人，由各自派工，不能把全部实施交给一名主管后仅由他人签收。先约定接口和范围，不用虚构任务、等待或重复验证制造时间重叠。'
                  : '') +
                (j.deliveryTrial
                  ? '按批准的分工试验协调任务，验收条件不能降低。' + JSON.stringify(j.deliveryTrial)
                  : '') +
                (signals.size
                  ? '同岗等待参照为当前配置下每实例平均等待名额秒数，未满 minJobs 不据此调整。结合任务是否独立、验收成本及排队原因判断分工，不能凭阈值自动扩缩或突破上限。'
                  : '') +
                (j.review === 'adaptive'
                  ? '把技术指导、验收标准和边界写入分工。若有合适的独立验收岗位，不要亲自承担常规执行。'
                  : '') +
                '共享接口、文件路径、加载顺序和交互约定写在共同决议中，明确由谁接入、何时联合验收。涉及自动核验时，分工前明确稳定的可观察结果和允许变化的部分，区分程序断言与人工或独立复核判断。保留用户允许的自由表述，不要求随附用例理解任意改写。下级沿用已定约定，不另起一套。可通过项目管理线跨部门安排工作，不要让不同部门重复派同一份任务。' +
                'assignments 内 role 必须为直接候选 id，task 写清边界和验收条件。给每项说明对应需求、难度、工期估计、接口与唯一写入范围、交接及验收。独立任务并行，needs 填空数组。依赖具体工作时 needs 填前置工作在本次数组的序号（从1开始），包括同岗的独立子项。仅依赖某岗全部工作时 after 填同层 role ID，其余填空数组。' +
                '同一执行岗位可分配多项不同功能。若用户要求展示新增岗位的多实例，须给该新岗位分配至少' +
                Math.max(2, j.requiredNewRole || 0) +
                '项独立、可并行的工作（同一 role 分列），并保留其他岗位的真实并行工作。parallel 仅在范围独立、可同时验收且预计缩短交付时间时为 true。先约定接口样例和文件归属。优先拆出可独立验证、没有前置依赖的分支，同岗默认不限，仅在用户设置本项目内的上限时遵守该限制。上限为 1 时不能依靠创建多个实例并行，可按职责把独立部分交给有能力且有授权的其他岗位。共享迁移或外部写入由一个实例负责。核对可用实例和复核负荷，避免形式并行。勿拆分同一修复。' +
                'write 仅在本项获准且该分支需要修改文件时为 true。reason 简述依据。上级背景 ' +
                context(leader.id, task) +
                '本层范围 ' +
                packet +
                '候选 ' +
                dispatchRoster(candidates) +
                '同一调度岗位不要并发拆成多个分支。已安排在合入后单独进行专业签收的岗位为 ' +
                JSON.stringify(approval.map((id) => item(roles, id).title)) +
                '，请勿再为其安排重复签收任务。可将各自的专业验收准备与实施同步进行。' +
                correction,
              meta,
            ),
          )
    function issue(parts) {
      const error = validate(parts, allowed)
      if (error) return error
      for (const p of parts)
        for (const q of parts) {
          if (q === p || p.role !== q.role || orderedBefore(parts, p, q) || orderedBefore(parts, q, p))
            continue
          if (outgoing(item(roles, p.role)).length)
            return '同一主管不能并发带领多个分支，请合并其工作或标明实际先后依赖。'
          if (p.parallel === false || q.parallel === false)
            return '同岗位非独立工作请合为一项，明确单一负责人。'
        }
      if (root && j.requiredParallelLeads) {
        // A single team can still fan out through subordinate managers.
        const below = parts.some((p) =>
          [...reachable(item(roles, p.role), path)].some((id) =>
            outgoing(item(roles, id)).some((x) => !path.includes(x.id) && x.id !== j.review),
          ),
        )
        const separate = parts.some(
          (p) =>
            outgoing(item(roles, p.role)).length &&
            parts.some(
              (q) => p.role !== q.role && !orderedBefore(parts, p, q) && !orderedBefore(parts, q, p),
            ),
        )
        if (!below && !separate)
          return '当前计划只覆盖一条实施指挥链。请由不同的获授权负责人并行分派有独立成果的工作，明确各自下属、文件边界和验收。'
      }
      if (combined && selected !== ceo.id && !parts.some((p) => p.role === selected))
        return '共同分工未包含已选定的交付负责人。'
    }
    let decision = await propose()
    let parts = decision.assignments,
      problem = issue(parts)
    if (problem && !forwarded && (j.direction?.opening || (root && j.requiredParallelLeads))) {
      store.update((s) => {
        const last = item(s.jobs, j.id).steps.findLast(
          (x) => x.phase === 'dispatch' && x.actor === leader.id && x.branch === branch,
        )
        if (last) last.rejectedPlan = problem
      })
      decision = await propose('上一份分工没有派发，请重新规划一次。' + problem)
      parts = decision.assignments
      problem = issue(parts)
    }
    if (problem) return summarize([stop(problem)])
    if (combined) {
      if (!decision.reason?.trim()) return summarize([stop('缺少讨论后的交付约定。')])
      store.update((s) => {
        const job = item(s.jobs, j.id)
        if (job.agreement?.id !== j.agreement.id) throw Error('讨论结论已更新，未使用原分工。')
        job.deliveryPlan = {
          meeting: j.agreement.id,
          actor: leader.id,
          decision: decision.reason.slice(0, 2000),
          branches: parts.map((p) => p.role),
        }
      })
    }
    const repeated = (part) => parts.some((p) => p !== part && p.role === part.role)
    if (!parts.length && canWork) return summarize([await work()])
    if (!parts.length)
      return root
        ? summarize([stop('最高负责人没有下发任务。')])
        : leader.id === selected
          ? stop('团队未选出可执行成员。')
          : work()
    if (parts.length > remaining) return summarize([stop('本轮已达到分工上限，请缩小任务范围。')])
    remaining -= parts.length
    const results = await runParts({ j, store, parts, roles, branch }, (part, number, deps, child) => {
      // Do not authorize delayed dependents using a revoked edge.
      if (!forwarded) {
        const state = store.read(),
          org = state.orgs.find((x) => x.id === j.org),
          project = state.projects.find((x) => x.id === j.project && x.org === j.org)
        if (!org || !project || !teamCandidates(org, project, leader.id).some((x) => x.id === child.id))
          return stop('派工授权已失效，未启动 ' + child.title)
      }
      const permitted = write && part.write !== false
      const concurrent = !outgoing(child).length && !j.restart && (part.parallel === true || repeated(part))
      return broker.request({
        j,
        stage,
        signal,
        manager: leader,
        target: child,
        concurrent,
        task: part.task,
        branch: number,
        write: permitted,
        via: item(candidates, child.id).路径,
        prior: [...prior, ...deps.map(brief)],
        reach: reachable(child, path),
        alternatives: forwarded
          ? []
          : allowed.filter((r) => !parts.some((x) => x.role === r.id) && !outgoing(r).length),
        run: (target, task, inputs, caseId) =>
          visit(
            target,
            task,
            path,
            number,
            permitted,
            inputs,
            item(candidates, target.id).路径,
            caseId,
            single && parts.length === 1 && !caseId,
            dependsOnPrior || deps.length > 0,
            concurrent && target.id === child.id,
          ),
      })
    })
    return summarize(results, parts)
  }
  return (await visit(ceo, j.goal, [], '1', j.write, guidance)).status
}
