import { renderSections } from './prompt-sections.mjs'
import { mayCombine, contextKey } from './collaboration.mjs'
import { item } from './domain.mjs'
import { dispatchRoster } from './review-routing.mjs'

const stop = (summary) => ({ status: 'blocked', summary })
const brief = (out) => ({ role: out.role, status: out.status, summary: out.summary?.slice(0, 1800) })
function validate(parts, allowed) {
  if (!Array.isArray(parts) || parts.length > 4 || new Set(parts.map((p) => p.role)).size !== parts.length)
    return '同层派工重复或超出每次四项的限制。'
  const checked = new Set()
  function valid(p, path) {
    if (
      !p ||
      path.has(p.role) ||
      !allowed.some((x) => x.id === p.role) ||
      !p.task?.trim() ||
      p.task.length > 4000
    )
      return false
    if (checked.has(p.role)) return true
    const deps = p.after || []
    if (
      !Array.isArray(deps) ||
      !deps.every((id) =>
        valid(
          parts.find((r) => r.role === id),
          new Set([...path, p.role]),
        ),
      )
    )
      return false
    checked.add(p.role)
    return true
  }
  if (!parts.every((p) => valid(p, new Set()))) return '派工越级、任务内容无效或前置依赖不成立。'
}

// A manager releases its own model slot before waiting for children.
// Each parent only receives its own immediate deliveries.
export async function hierarchy({ j, ceo, options, context, stage, deliver, store, broker, signal }) {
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
  // The conversation already selected the team. Preserve this choice without
  // asking the root to decide again. Subsequent branches use the frozen links.
  const selected = j.assignment?.team ? j.owner : null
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
      single,
      accountable: ancestors.length > 1 ? ancestors.at(-1) : leader.id,
    }
    const root = leader === ceo
    const canWork = root && !selected && !['parent', 'adaptive', leader.id].includes(j.review)
    const forwarded = root && selected && selected !== ceo.id
    const allowed = forwarded
      ? [item(roles, selected)]
      : outgoing(leader).filter((x) => !path.includes(x.id) && x.id !== j.review)
    const packet = JSON.stringify({ 任务: task, 汇报路径: route, 上游交付: prior, 本项允许修改: write })
    async function work() {
      return deliver(leader, task, meta, write, prior)
    }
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
    async function summarize(results) {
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
      const delivery = results.map(brief)
      const blocked = results.some((r) => r.status !== 'done')
      const result = await stage(
        leader,
        root ? 'report' : 'accept',
        (root
          ? '你是唯一向用户汇报的负责人。汇总各部门结论、证据与待决事项，不再派工。'
          : '你负责本层验收。对照本项任务检查各交付的依赖、证据和风险，明确需上级协调的阻塞项。') +
          (j.review === 'adaptive'
            ? '依据独立复核证据作最终判断。核对高风险和未覆盖项，不重复执行已有充分证据的常规测试。'
            : '') +
          instruction +
          context(leader.id, task) +
          packet +
          '直接下属交付 ' +
          JSON.stringify(delivery),
        { ...meta, deliveries: delivery },
      )
      return { role: leader.title, summary: result.summary, status: blocked ? 'blocked' : result.status }
    }
    const candidates = allowed.map((r) => ({
      ...item(options, r.id),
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
        .jobs.flatMap((x) => x.live || [])
        .filter((x) => x.actor === r.id).length,
    }))
    const decision = forwarded
      ? { assignments: [{ role: selected, task, write }] }
      : await broker.plan(j, reachable(leader, ancestors), () =>
          stage(
            leader,
            'dispatch',
            (leader.id === selected
              ? '收件人选择了团队分工。请按本次要求在授权候选中派工，不能改为本人执行。'
              : root
                ? '你接收用户目标，按职责和历史结果选择授权范围内的交付负责人。' +
                  (canWork
                    ? '本人最适合且符合复核要求时可返回空 assignments 自行执行。'
                    : '请从下列候选中派工。')
                : '你对本项交付负责。只有本职可独立完成且无需下发时才用空 assignments 亲自执行。专业实现应下发给相应岗位。') +
              style.dispatch +
              (j.review === 'adaptive'
                ? '把技术指导、验收标准和边界写入分工。若有合适的独立验收岗位，不要亲自承担常规执行。'
                : '') +
              '可通过项目管理线跨部门安排工作，不要让不同部门重复派同一份任务。' +
              'assignments 内 role 必须为直接候选 id，task 写清边界和验收条件。独立任务必须并行，after 填空数组。仅真正依赖其他同层交付时才在 after 填同层 role ID。' +
              'write 仅在本项获准且该分支需要修改文件时为 true。reason 简述依据。上级背景 ' +
              context(leader.id, task) +
              '本层范围 ' +
              packet +
              '候选 ' +
              dispatchRoster(candidates),
            meta,
          ),
        )
    const parts = decision.assignments
    const problem = validate(parts, allowed)
    if (problem) return summarize([stop(problem)])
    if (!parts.length && canWork) return summarize([await work()])
    if (!parts.length)
      return root
        ? summarize([stop('最高负责人没有下发任务。')])
        : leader.id === selected
          ? stop('团队未选出可执行成员。')
          : work()
    if (parts.length > remaining) return summarize([stop('本轮已达到分工上限，请缩小任务范围。')])
    remaining -= parts.length
    const promises = new Map()
    function run(part) {
      if (promises.has(part.role)) return promises.get(part.role)
      const child = item(roles, part.role)
      const dispatch = async () => {
        const deps = await Promise.all((part.after || []).map((id) => run(itemByRole(parts, id))))
        if (deps.some((d) => d.status !== 'done'))
          return stop('前置工作受阻，未执行 ' + child.title + ' 的分工。')
        const number = branch + '.' + (parts.indexOf(part) + 1)
        const permitted = write && part.write !== false
        return broker.request({
          j,
          stage,
          signal,
          manager: leader,
          target: child,
          task: part.task,
          branch: number,
          write: permitted,
          via: item(candidates, child.id).路径,
          prior: [...prior, ...deps.map(brief)].slice(-6),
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
            ),
        })
      }
      const promise = dispatch().catch((e) => ({
        ...stop(child.title + ' 的分支未完成，' + String(e.message).slice(-500)),
        role: child.title,
      }))
      promises.set(part.role, promise)
      return promise
    }
    return summarize(await Promise.all(parts.map(run)))
  }
  return (await visit(ceo, j.goal, [], '1', j.write)).status
}
function itemByRole(list, id) {
  return list.find((x) => x.role === id)
}
