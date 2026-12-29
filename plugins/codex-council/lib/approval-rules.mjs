import { lstatSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fingerprint } from './action-receipts.mjs'
import { agentOf } from './agents.mjs'

// Identify the resource, never a conversation, a command prefix or a proposed
// provider policy. The local decision still answers only this particular RPC.
function directory(path) {
  if (!isAbsolute(path) || realpathSync(path) !== path) throw Error('目录不明确')
  const s = statSync(path, { bigint: true })
  if (!s.isDirectory()) throw Error('目录已变化')
  return [path, String(s.dev), String(s.ino)]
}

// A file may not exist yet. Pin its real parent and refuse links, including
// dangling links. Patterns and provider-specific special roots stay one-time.
function location(path) {
  if (!isAbsolute(path) || resolve(path) !== path) throw Error('需要绝对路径')
  const node = lstatSync(path, { throwIfNoEntry: false })
  if (node?.isDirectory()) return directory(path)
  if (node && (!node.isFile() || node.nlink !== 1)) throw Error('无法确认路径')
  return [directory(dirname(path)), basename(path)]
}
function resources(fs) {
  if (!fs) return []
  const explicit = (fs.entries || []).map(({ path }) => {
    if (path?.type !== 'path') throw Error('权限范围需要逐次确认')
    return path.path
  })
  const paths = [...explicit, ...(fs.read || []), ...(fs.write || [])]
  if (!paths.length) throw Error('权限范围不明确')
  return paths.map(location)
}

function paths(changes, cwd) {
  return changes.map(({ path, kind }) => {
    const file = resolve(cwd, path)
    if (
      !path ||
      path.split(/[\\/]/).includes('..') ||
      !['add', 'update', 'delete'].includes(kind?.type) ||
      kind.movePath ||
      kind.move_path
    )
      throw Error('仅支持明确的文件操作')
    return [location(file), kind]
  })
}

export function approvalRule(state, job, live, view, params) {
  if (!state.settings?.ask || !job.ask || !live.interactive || view.kind === 'input') return
  const project = state.projects.find((p) => p.org === job.org && p.id === job.project)
  const role = job.snapshot?.find((r) => r.id === live.actor)
  const current = state.orgs.find((o) => o.id === job.org)?.roles.find((r) => r.id === live.actor)
  if (
    !project ||
    !role ||
    !current ||
    project.directory !== job.directory ||
    agentOf(role) !== agentOf(current)
  )
    return
  const agent = agentOf(role)
  if (agent !== 'codex') return
  const kind = view.kind
  try {
    if (
      params.additionalPermissions ||
      params.sandboxPermissions ||
      (params.permissions && kind !== 'permissions')
    )
      return
    const cwd = params.cwd ?? project.directory
    const context = {
      version: 1,
      org: job.org,
      project: job.project,
      agent,
      kind,
      root: directory(job.directory),
      cwd: directory(cwd),
      environment: params.environmentId ?? null,
      write: !!live.allowWrite,
      network: !!job.networkAccess,
    }
    let target, label, scope
    if (kind === 'command') {
      if (typeof params.command !== 'string' || !params.command.trim()) return
      target = params.command
      const executable = target.trim().split(/\s+/, 1)[0]
      label = '命令 · ' + (/^[\w./-]{1,120}$/.test(executable) ? basename(executable) : '自定义命令')
      scope = '完全相同的命令和工作目录'
    } else if (kind === 'network') {
      const n = params.networkApprovalContext
      if (!n?.host || !n.protocol || project.network === 'off') return
      target = [n, params.command ?? null]
      label = '联网 · ' + n.protocol + '://' + n.host
      scope = '相同的网络目标、协议和发起命令'
    } else if (kind === 'files') {
      const files = paths(view.changes || [], cwd)
      if (!files.length && !params.grantRoot) return
      target = [files, params.grantRoot ? directory(params.grantRoot) : null]
      label =
        '文件 · ' +
        (params.grantRoot || basename(view.changes[0].path)) +
        (files.length > 1 ? ' 等 ' + files.length + ' 项' : '')
      scope = '同一组文件和操作类型、相同的授权目录，文件内容可变化'
    } else if (kind === 'permissions') {
      if (
        !params.permissions ||
        (!params.permissions.fileSystem && !params.permissions.network?.enabled) ||
        (params.permissions.network?.enabled && project.network === 'off')
      )
        return
      target = params.permissions
      context.resources = resources(target.fileSystem)
      label =
        '额外权限 · ' +
        [target.fileSystem && '文件', target.network?.enabled && '网络'].filter(Boolean).join('和')
      scope = '完全相同的额外权限和工作目录'
    } else return
    const digest = fingerprint({ context, target })
    return { org: job.org, project: job.project, agent, kind, digest, label: label.slice(0, 140), scope }
  } catch {
    // A path that cannot be identified safely remains a one-time approval.
  }
}

export function rememberApproval(state, rule) {
  const config = state.settings
  const list = (config.approvals ??= [])
  if (list.some((r) => r.digest === rule.digest)) return
  list.push({ ...rule, id: randomUUID(), created: Date.now(), uses: 0 })
  config.revision++
}
