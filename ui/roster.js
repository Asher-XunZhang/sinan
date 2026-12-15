import { alive, inScope } from '../plugins/codex-council/lib/relations.mjs'

// A second reporting line is a shortcut to the same conversation. Never
// recursively expand shortcuts, even when several project paths converge.
export function rosterRows(o, roles, job, projects, query, folded) {
  const children = new Map(),
    matrix = new Map()
  const append = (index, id, r) => {
    if (!index.has(id)) index.set(id, [])
    index.get(id).push(r)
  }
  for (const r of roles.values()) append(children, roles.has(r.parent) ? r.parent : null, r)
  const project = projects.find((p) => p.id === job?.project)
  for (const link of job?.links || o.links) {
    if (link.kind !== 'manage' || !roles.has(link.source)) continue
    if (!job?.links && !(project ? inScope(link, project) : alive(link))) continue
    const role = roles.get(link.target)
    if (!role || role.parent === link.source || matrix.get(link.source)?.includes(role)) continue
    append(matrix, link.source, role)
  }
  const term = query.trim().toLowerCase()
  const matches = (r) => r.title.toLowerCase().includes(term)
  function visit(r, depth) {
    const direct = children.get(r.id) || [],
      linked = matrix.get(r.id) || []
    const expandable = direct.length + linked.length > 0
    const expanded = !!term || !folded.has(r.id)
    const below = expanded
      ? [
          ...direct.flatMap((c) => visit(c, depth + 1)),
          ...linked.filter(matches).map((role) => ({ role, depth: depth + 1, via: r.id })),
        ]
      : []
    if (term && !matches(r) && !below.length) return []
    return [{ role: r, depth, expandable, expanded }, ...below]
  }
  return (children.get(null) || []).flatMap((r) => visit(r, 0))
}
