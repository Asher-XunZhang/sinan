// Provider identifiers are data. No executable or arguments come from an organization.
export const agents = [
  {
    id: 'codex',
    title: 'Codex',
    protocol: 'app-server',
    auth: 'chatgpt',
    sessions: 'app-server',
    capabilities: [
      'steer',
      'history',
      'images',
      'archivedTools',
      'model',
      'resume',
      'cancel',
      'commandApproval',
      'turnWorkspace',
    ],
  },
  {
    id: 'dsh',
    title: 'DeepSeek Harness',
    protocol: 'acp',
    auth: 'deepseek-key',
    sessions: 'dsh-v4',
    capabilities: ['resume', 'cancel', 'commandApproval', 'history'],
  },
]
export function agentOf(role) {
  const id = role.agent === undefined ? 'codex' : role.agent
  if (!agents.some((agent) => agent.id === id)) throw Error('未知的 Agent，请重新选择。')
  return id
}
export function supports(role, feature) {
  const id = agentOf(role)
  return agents.find((a) => a.id === id).capabilities.includes(feature)
}
export function binding(role) {
  const agent = agentOf(role)
  if (!supports(role, 'model') && (role.effort || role.model))
    throw Error(agentName(agent) + ' 沿用本机配置，请清空模型和推理档位。')
  return agent === 'codex' ? {} : { agent }
}
export function agentLabel(role) {
  return role.model || agentName(role.agent) + (supports(role, 'model') ? ' 默认' : '')
}

export function agentName(id = 'codex') {
  return agents.find((a) => a.id === id)?.title || id
}
// Unprefixed IDs are the original Codex history grants.
export function sourceAgent(id = '') {
  return id?.includes(':') ? id.split(':')[0] : 'codex'
}
export function validSource(id) {
  if (typeof id !== 'string') return false
  const agent = sourceAgent(id)
  return (
    agents.some((a) => a.id === agent && a.sessions) &&
    (agent === 'codex'
      ? /^[a-f0-9-]{36}$/i.test(id)
      : /^[a-z0-9-]+:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
  )
}

// An in-flight execution owns its adapter. A new question on a finished
// execution uses the current model, never the current role's new privileges.
export function conversationRole(org, job, actor) {
  const original = job?.snapshot?.find((r) => r.id === actor)
  const current = org.roles.find((r) => r.id === actor)
  if (!original) return current
  if (!current || !['done', 'blocked', 'failed', 'canceled'].includes(job.status)) return original
  return { ...original, agent: current.agent, model: current.model, effort: current.effort }
}
