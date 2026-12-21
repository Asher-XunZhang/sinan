const priority = { running: 0, waiting: 1, stopping: 2 }

export function workByRole(roles, jobs, project) {
  const items = []
  for (const job of jobs) {
    if (job.status !== 'running' && job.status !== 'stopping') continue
    if (project && job.project !== project) continue
    // An empty live list is authoritative. During archiving, current still names the last actor.
    const live = job.live ?? [{ actor: job.actor, role: job.current, phase: job.phase }]
    for (const x of live) {
      const role = roles.find((r) => (x.actor ? r.id === x.actor : r.title === x.role))
      if (!role) continue
      const state = job.status === 'stopping' ? 'stopping' : x.phase === 'waiting' ? 'waiting' : 'running'
      items.push({
        ...x,
        actor: role.id,
        job: job.id,
        key: job.id + '/' + (x.key ?? role.id),
        state,
        projectName: job.projectName || (job.study ? '对话复盘' : '组织讨论'),
        task: x.task?.trim() || job.goal,
      })
    }
  }
  const groups = new Map()
  for (const item of items.sort((a, b) => priority[a.state] - priority[b.state])) {
    if (!groups.has(item.actor)) groups.set(item.actor, [])
    groups.get(item.actor).push(item)
  }
  return groups
}
