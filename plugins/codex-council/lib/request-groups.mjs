// Keep execution permissions bound to the exact job even when several runs share a conversation.
export function requestGroups(state) {
  const pending = [...(state.requests || [])]
  for (const scope of [...state.orgs, ...state.jobs]) {
    for (const m of scope.dialogue || [])
      if (m.status === 'confirming') {
        pending.push({
          kind: m.route === 'clarify' ? 'clarify' : 'business',
          id: m.id,
          at: m.at,
          conversation: m.conversation,
          sequence: m.sequence,
          topic: scope.org ? scope.shortTitle || scope.goal : m.shortTitle || m.text,
          project: scope.projectName,
          org: scope.org || scope.id,
          job: scope.org ? scope.id : undefined,
          role: m.role,
          actor: m.actor,
          assignment: m.assignment,
          active: m.active,
          goal: [
            m.text,
            ...(m.annotations || []).map((x) => '「' + x.text.slice(0, 180) + '」 ' + x.annotation),
          ].join('\n'),
          suggestion: m.suggestion,
          reason: m.suggestion ? undefined : m.reply,
          questions: m.questions.map((question) => ({
            question,
            options: m.options?.map((label) => ({ label })),
          })),
          projectId: m.project,
          supplement: m.supplement,
          editVersion: m.editVersion,
          canCreate: !scope.org && !m.project && !m.active && !m.followUp && !m.group && !m.targets,
        })
      }
  }

  const groups = new Map()
  for (const question of pending.sort((a, b) => a.at - b.at || (a.sequence || 0) - (b.sequence || 0))) {
    const key = JSON.stringify([
      question.org,
      question.job || null,
      question.job ? null : question.conversation || 'legacy',
    ])
    if (!groups.has(key)) groups.set(key, { key, first: question, items: [] })
    groups.get(key).items.push(question)
  }
  return [...groups.values()]
}

// A second client can still be looking at an older queue.
export function mergeable(first, next) {
  return !!(
    first?.conversation &&
    next &&
    first.canCreate &&
    next.canCreate &&
    first.kind === 'business' &&
    next.kind === 'business' &&
    first.org === next.org &&
    first.conversation === next.conversation &&
    first.actor === next.actor &&
    !first.questions.length &&
    !next.questions.length
  )
}
export function nextRequest(state, id) {
  return requestGroups(state).some((group) => group.first.id === id)
}
