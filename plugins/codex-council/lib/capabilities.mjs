import { createHash, randomUUID } from 'node:crypto'
import { transferred, transferProblem } from './transfer.mjs'

const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 24)
export const projectOf = (j) => j?.project || j?.study?.project
export function scopeOf(j) {
  return projectOf(j) || (j?.study ? '@pending' : undefined)
}
export function projectBook(b, project, create = false) {
  if (!project || !b) return b
  if (create) (b.projects ??= {})[project] ??= {}
  return b.projects?.[project]
}
const copyText = (m) => m && { version: m.version, text: m.text, phases: m.phases, requires: m.requires }
function edition(o, r) {
  const b = o.books?.[r.id]?.duty === r.duty ? o.books[r.id] : undefined
  const methods = (b?.methods || [])
    .filter((m) => !m.disabled && !m.replacedBy)
    .map((m) => {
      const {
        id,
        version,
        proof,
        phase,
        project,
        when,
        avoid,
        how,
        verify,
        candidate,
        previous,
        good,
        bad,
        last,
        streak,
        share,
      } = m
      return {
        id,
        version,
        ...(proof && { proof }),
        ...(m.exampleKey && { exampleKey: m.exampleKey }),
        phase,
        project,
        when,
        avoid,
        how,
        verify,
        candidate,
        previous,
        good,
        bad,
        last,
        streak,
        share: share && {
          id: share.id,
          content: share.content,
          targets: Object.fromEntries(
            Object.entries(share.targets).map(([id, t]) => [
              id,
              { state: t.state, grant: t.grant, digest: t.digest, passed: t.passes.length },
            ]),
          ),
        },
      }
    })
  const projects = Object.fromEntries(
    Object.entries(b?.projects || {}).map(([id, x]) => [id, { methodology: copyText(x.methodology) }]),
  )
  return {
    role: r.id,
    title: r.title,
    duty: r.duty,
    methodology: copyText(b?.methodology),
    projects,
    methods,
  }
}
export function capabilityId(o, r) {
  return digest(edition(o, r))
}
export function reviewFingerprint(o, r, project, phase) {
  const b = edition(o, r)
  return digest([
    r.duty,
    b.methodology,
    projectBook(b, project)?.methodology,
    b.methods
      .filter((x) => x.phase === phase && x.project === project)
      .map(({ id, version, candidate, when, how, avoid, verify }) => ({
        id,
        version,
        candidate,
        when,
        how,
        avoid,
        verify,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    o.rulebook?.version,
  ])
}
// Jobs point to one immutable edition per role. Never create private, editable worker books.
export function pinCapabilities(o, j, origin) {
  const archive = (o.capabilityArchive ??= {})
  j.capabilityVersions = {}
  j.principleVersion = origin?.principleVersion ?? o.principles?.current?.version ?? 0
  j.learningTask = origin?.learningTask || origin?.id || j.id
  j.capabilityOmissions = []
  for (const r of j.snapshot) {
    const old = origin?.capabilityVersions?.[r.id],
      saved = old && archive[old]
    if (old && !saved) {
      j.capabilityVersions[r.id] = old
      j.capabilityOmissions.push({ actor: r.id, reason: '原岗位能力版本缺失，未加载新版本' })
      continue
    }
    if (saved && saved.role === r.id && saved.duty === r.duty) {
      j.capabilityVersions[r.id] = old
      r.title = saved.title
    } else {
      const data = edition(o, r),
        version = digest(data)
      archive[version] ??= data
      j.capabilityVersions[r.id] = version
    }
    for (const m of archive[j.capabilityVersions[r.id]].methods) {
      if (!m.share?.targets?.[j.project]) continue
      const reason = transferProblem(j, m.share)
      if (reason) j.capabilityOmissions.push({ actor: r.id, skill: m.id, reason })
    }
  }
  if (!j.capabilityOmissions.length) delete j.capabilityOmissions
}
export function capability(o, r, j) {
  if (!r || !o || (j?.org && j.org !== o.id)) return
  const id = j?.capabilityVersions?.[r.id]
  const current = o.books?.[r.id]
  const live = current?.duty === r.duty ? current : undefined
  const saved = id ? o.capabilityArchive?.[id] : live
  const actor = o.roles?.find((x) => x.id === r.id) ?? (!o.roles ? r : undefined)
  if (!actor || actor.duty !== r.duty) return
  if (!saved && !id) return { duty: r.duty, methods: [], history: [] }
  if (!saved || !actor || actor.duty !== r.duty || saved.duty !== r.duty || (id && saved.role !== r.id))
    return
  const project = scopeOf(j)
  const methods = []
  for (const m of saved.methods || []) {
    const x = live?.methods?.find((c) => c.id === m.id)
    if (
      !x ||
      x.disputed ||
      x.replacedBy ||
      x.disabled ||
      m.disabled ||
      m.replacedBy ||
      m.project !== x.project ||
      (m.project === '@pending' && !j?.study) ||
      m.project === '@archived'
    )
      continue
    if (m.phase === 'coordinate' && actor.parent && !actor.canImproveResponse) continue
    if (m.project === project || m.project === '@organization') {
      const { share, ...local } = m
      methods.push(local)
    } else {
      const safe = transferred(j, m, x)
      if (safe) methods.push(safe)
    }
  }
  const scoped = projectBook(saved, project)
  return {
    duty: saved.duty,
    methods,
    history: (live?.history || []).filter(
      (x) => x.project === (project || '@organization') && (!j?.started || !x.at || x.at <= j.started),
    ),
    methodology: live?.methodology && saved.methodology,
    local: project && projectBook(live, project)?.methodology && scoped?.methodology,
  }
}
export function writingVersion(o, r, j) {
  const b = capability(o, r, j)
  return (scopeOf(j) ? b?.local : b?.methodology)?.version || 0
}
export function pruneCapabilities(s) {
  for (const org of s.orgs) {
    if (!org.capabilityArchive) continue
    const keep = new Set(
      s.jobs.filter((j) => j.org === org.id).flatMap((j) => Object.values(j.capabilityVersions || {})),
    )
    for (const id of Object.keys(org.capabilityArchive)) if (!keep.has(id)) delete org.capabilityArchive[id]
  }
}
export function originOf(j, r, step, source) {
  return {
    job: j.id,
    task: j.learningTask || j.id,
    base: j.capabilityVersions?.[r.id],
    phase: step?.phase,
    project: scopeOf(j),
    instance: step?.instanceId,
    number: step?.instanceNumber,
    branch: step?.branch,
    evidence: source || { step: j.steps?.indexOf(step) + 1, turn: step?.turnId },
  }
}
const norm = (s = '') =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, '')
function overlaps(a, b) {
  if (a.phase !== b.phase || a.project !== b.project) return false
  const x = norm(a.when),
    y = norm(b.when)
  if (!x || !y) return false
  if (x.includes(y) || y.includes(x)) return true
  const terms = (t) => new Set([...t].slice(1).map((v, i) => t[i] + v))
  const u = terms(x),
    v = terms(y)
  return (
    Math.min(u.size, v.size) > 0 && [...u].filter((k) => v.has(k)).length / Math.min(u.size, v.size) >= 0.7
  )
}
export function conflictFor(book, c) {
  const base = c.previous && book.methods.find((x) => x.id === c.previous)
  if (c.previous && (!base || base.disabled || base.replacedBy)) return '原技能已被替换或停用'
  for (const m of book.methods) {
    if (m.id === c.id || m.disabled || m.replacedBy || m.id === c.previous) continue
    if (c.previous && m.previous === c.previous) return '同一技能有并发修订'
    if (overlaps(m, c) && norm(m.how) !== norm(c.how)) return '适用条件重叠，操作不同'
  }
}
export function deferChange(book, kind, value, origin, reason) {
  const queue = (book.reviews ??= [])
  const key = digest([
    kind,
    value.phase,
    value.project,
    value.previous,
    norm(value.when),
    norm(value.how),
    norm(value.text),
    norm(value.verify),
    norm(value.avoid),
    value.phases,
    value.requires,
    value.excludes,
  ])
  let row = queue.find((x) => x.key === key && ['pending', 'evaluated'].includes(x.state))
  if (!row) {
    row = {
      id: randomUUID(),
      key,
      kind,
      reason,
      value,
      origins: [],
      state: 'pending',
      revision: 1,
      history: [],
    }
    queue.unshift(row)
  }
  if (!row.origins.some((x) => JSON.stringify(x) === JSON.stringify(origin))) {
    if (row.origins.length) {
      row.revision++
      row.state = 'pending'
    }
    row.origins.push(origin)
  }
  return row
}
export function candidatesFor(o, r, j) {
  if (!r.parent || j.kind !== 'work') return []
  const book = o.books?.[r.id]
  if (book?.duty !== r.duty) return []
  const saved = o.capabilityArchive?.[j.capabilityVersions?.[r.id]]
  if (!saved) return []
  return (book.reviews || [])
    .filter(
      (x) =>
        x.state === 'pending' &&
        x.origins.every((y) => y.job !== j.id) &&
        (!x.value.project || x.value.project === j.project || x.value.project === '@organization') &&
        x.origins.some(
          (y) =>
            (!y.project || y.project === j.project) &&
            j.steps.some((t) => t.actor === r.id && (!y.phase || t.phase === y.phase)),
        ) &&
        (x.value.phase !== 'coordinate' || r.canImproveResponse),
    )
    .slice(0, 4)
    .map((x) => ({
      id: x.id,
      revision: x.revision,
      reason: x.reason,
      kind: x.kind,
      proposal: x.value,
      baseline:
        x.kind === 'methodology'
          ? (projectBook(saved, x.value.project)?.methodology || saved.methodology)?.text
          : saved.methods
              .filter(
                (m) =>
                  m.phase === x.value.phase &&
                  m.project === x.value.project &&
                  (m.id === x.value.previous || m.previous === x.value.previous || overlaps(m, x.value)),
              )
              .map(({ when, how, verify }) => ({ when, how, verify })),
    }))
}
