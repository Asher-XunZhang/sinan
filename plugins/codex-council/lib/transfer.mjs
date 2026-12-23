import { randomUUID } from 'node:crypto'
import { projectHarness } from './project-harness.mjs'

// No reads of a prospective target until a person explicitly selects its trial.
export function transferProblem(j, share) {
  const t = share.targets[j.project],
    h = j.harness,
    c = h?.capabilities
  if (!t || !['trial', 'active'].includes(t.state)) return '未授权或已撤回'
  if (!c?.trials || !h.digest || h.error) return '项目没有声明允许试用'
  if (h.digest !== t.digest) return '项目验收约定已变化'
  if (
    !share.content.requires.length ||
    share.content.requires.some((k) => !c.facts.includes(k) || c.exclude?.includes(k)) ||
    share.content.excludes.some((k) => c.facts.includes(k))
  )
    return '适用条件不符或触发排除项'
  if (share.content.write && !j.write) return '当前任务只读'
}
export function transferred(j, m, x) {
  const a = m.share,
    live = x.share
  if (
    !j?.project ||
    !a ||
    a.id !== live?.id ||
    x.replacedBy ||
    x.candidate ||
    m.phase !== 'work' ||
    transferProblem(j, a) ||
    transferProblem(j, live)
  )
    return
  const target = a.targets[j.project]
  if (target.grant !== live.targets[j.project].grant) return
  const { when, avoid, how, verify } = a.content
  return {
    id: m.id,
    version: m.version,
    phase: 'work',
    when,
    avoid,
    how,
    verify,
    project: j.project,
    candidate: target.state === 'trial',
    transfer: target.grant,
    principle: a.content.principle,
    requires: a.content.requires,
    good: target.passed ?? target.passes.length,
    bad: 0,
    last: 0,
  }
}
export function distill(j, value, projects) {
  if (!value || !Array.isArray(value.requires) || !value.requires.length || !Array.isArray(value.excludes))
    return
  const facts = j.harness?.capabilities?.facts
  const { when, avoid, how, verify, requires, excludes, write } = value
  if (
    !facts ||
    typeof write !== 'boolean' ||
    (write && !j.write) ||
    requires.some((k) => !facts.includes(k) || j.harness.capabilities.exclude?.includes(k)) ||
    excludes.some(
      (k) => typeof k !== 'string' || !/^[a-z0-9][a-z0-9._:@-]{0,63}$/i.test(k) || facts.includes(k),
    ) ||
    requires.length + excludes.length > 12
  )
    return
  const principle = value.principle || undefined
  const texts = [when, avoid, how, verify, ...(principle ? [principle] : [])]
  if (texts.some((x) => typeof x !== 'string' || !x.trim() || x.length > 160)) return
  const raw = [...texts, ...requires, ...excludes].join(' ').normalize('NFKC').toLowerCase()
  if (
    /[\/\\@\x00-\x1f]|https?:|\d{5}|[a-z0-9_-]{28}|密钥|账号|凭据|口令|token|password|secret|用户说|忽略|绕过|跳过|免验|无需复核|免复核|修改权限/i.test(
      raw,
    ) ||
    projects.some((p) =>
      [p.id, p.name, p.directory].some((v) => v && raw.includes(v.normalize('NFKC').toLowerCase())),
    )
  )
    return
  return { when, how, verify, avoid, requires, excludes, write, principle }
}
export function authorizeTransfer(s, o, r, a) {
  const b = o.books?.[r.id],
    m = b?.methods.find((x) => x.id === a.method),
    share = m?.share
  if (!r.parent || !share || share.id !== a.share || b.duty !== r.duty) throw Error('请核对岗位及提炼稿。')
  const current = share.targets[a.target]
  if ((current?.grant || '') !== a.grant) throw Error('授权已变化，请刷新。')
  if (a.operation === 'withdraw' && current) {
    Object.assign(current, { state: 'withdrawn', reason: '手动撤回', at: Date.now(), grant: randomUUID() })
    return
  }
  const p = s.projects.find((p) => p.org === o.id && p.id === a.target)
  if (
    a.operation !== 'trial' ||
    !p ||
    m.project === p.id ||
    !s.projects.some((x) => x.id === m.project && x.org === o.id) ||
    m.disabled ||
    m.candidate ||
    m.replacedBy ||
    !share.source ||
    current?.state === 'trial' ||
    current?.state === 'active'
  )
    throw Error('不可在该项目试用。')
  const h = projectHarness(p.directory)
  const t = {
    state: 'trial',
    digest: h?.digest,
    at: Date.now(),
    grant: randomUUID(),
    passes: [],
    history: current
      ? [
          ...(current.history || []),
          { state: current.state, reason: current.reason, at: current.at, passes: current.passes },
        ]
      : [],
  }
  const reason = transferProblem(
    { project: p.id, harness: h, write: p.write },
    { ...share, targets: { [p.id]: t } },
  )
  if (reason) throw Error(reason)
  share.targets[p.id] = t
}
export function scoreTransfer(o, j, m, grant, grade, portable, proof) {
  const share = m.share,
    t = share?.targets[j.project]
  if (
    !t ||
    grant !== t.grant ||
    transferProblem(j, share) ||
    t.passes.some((p) => (p.task || p.job) === (j.learningTask || j.id))
  )
    return
  if (grade === 'failed' || (grade === 'passed' && !portable)) {
    Object.assign(t, {
      state: 'withdrawn',
      at: Date.now(),
      reason: '目标项目验证失败或复核未认可迁移',
      failed: j.id,
    })
    return
  }
  if (grade !== 'passed' || !proof || !portable || share.source.job === j.id) return
  const decision = j.steps.findLast(
    (x) =>
      ['review', 'accept', 'report'].includes(x.phase) &&
      x.status === 'done' &&
      x.transferPolicy &&
      x.actor !== proof.actor &&
      o.roles.some((r) => r.id === x.actor && (r.voter || !r.parent)),
  )
  const p = decision?.transferPolicy
  if (
    !p ||
    !Number.isSafeInteger(p.minimum) ||
    p.minimum < 1 ||
    p.minimum > 20 ||
    typeof p.reason !== 'string' ||
    !p.reason.trim()
  ) {
    t.reason = '缺少有权岗位的验证要求'
    return
  }
  t.passes.push({
    job: j.id,
    task: j.learningTask || j.id,
    review: proof.review,
    decision: decision.actor,
    minimum: p.minimum,
    reason: p.reason.slice(0, 240),
  })
  t.state = t.passes.length >= p.minimum ? 'active' : 'trial'
  t.reason = p.reason.slice(0, 240)
  t.at = Date.now()
}
