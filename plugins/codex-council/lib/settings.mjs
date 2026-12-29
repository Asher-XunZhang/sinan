import { changeMaterial } from './material-actions.mjs'
import { removeConversation } from './history-removal.mjs'
import { check, item, pending } from './domain.mjs'
import { parseYaml, blueprint } from './blueprint.mjs'
import { parseDocument } from '../vendor/yaml.mjs'
import { validateSeats } from './governance.mjs'
import { organization } from './templates.mjs'

export function savedTemplate(s, id, models) {
  const source = s.settings?.templates?.[id]
  if (source) return blueprint(parseYaml(source, parseDocument), models)
}

// Local preferences never enter exported organization packages or model output.
export function configure(s, o, a, models) {
  const config = (s.settings ??= { revision: 0 })
  check(a.revision === config.revision, '设置已更新，请重新打开设置后再保存。')
  if (a.section === 'taskUsage') {
    check(typeof a.enabled === 'boolean', '请选择是否显示任务用量。')
    config.showTaskUsage = a.enabled
  } else if (a.section === 'composer') {
    check(['enter', 'modifier'].includes(a.sendKey), '请选择发送快捷键。')
    config.sendKey = a.sendKey
  } else if (a.section === 'revokeApproval') {
    const rule = item(config.approvals || [], a.id)
    check(rule.org === o.id && rule.project === a.project, '授权不属于当前项目。')
    config.approvals = config.approvals.filter((r) => r.id !== rule.id)
  } else if (a.section === 'permissions') {
    check(
      typeof a.network === 'boolean' && typeof a.ask === 'boolean' && Array.isArray(a.projects),
      '请核对权限。',
    )
    let changed = false
    for (const { id, mode, write } of a.projects) {
      const p = item(s.projects, id)
      check(p.org === o.id && ['inherit', 'on', 'off'].includes(mode), '请核对项目与权限。')
      if (write !== undefined && p.write !== write) {
        check(typeof write === 'boolean', '请核对文件写入权限。')
        check(
          !s.jobs.some((j) => j.project === id && pending(j)),
          '请等「' + p.name + '」的任务结束后再修改写入权限。',
        )
        p.write = write
        changed = true
      }
      if (mode !== (p.network || 'inherit')) changed = true
      if (mode === 'inherit') delete p.network
      else p.network = mode
    }
    if (changed) o.rev++
    config.network = a.network
    config.ask = a.ask
  } else if (a.section === 'template') {
    check(['company', 'government', 'dynasty', 'military'].includes(a.id), '请选择已有模板。')
    config.templates ??= {}
    if (a.reset === true) delete config.templates[a.id]
    else {
      check(
        typeof a.source === 'string' && Buffer.byteLength(a.source) <= 256 * 1024,
        '模板应小于 256 KB。',
      )
      config.templates[a.id] = a.source
      validateSeats(organization('校验', a.id, models, savedTemplate(s, a.id, models)))
    }
  } else if (a.section === 'materials') {
    changeMaterial(s, o, a)
  } else if (a.section === 'remove') {
    check(a.confirm === true, '请确认删除。')
    const jobs = s.jobs.filter((j) => j.org === o.id)
    if (a.kind === 'source') {
      item(o.sources || [], a.id)
      o.sources = o.sources.filter((x) => x.id !== a.id)
    } else if (['methodology', 'method', 'history'].includes(a.kind)) {
      check(!jobs.some(pending), '请等当前组织的任务结束后再清理岗位资料。')
      const book = o.books?.[item(o.roles, a.actor).id]
      check(book, '找不到岗位手册。')
      if (a.kind === 'methodology') {
        check(
          book.methodology &&
            book.methodology.version === a.version &&
            book.methodology.updated === a.updated,
          '方法论已更新，请重新核对。',
        )
        delete book.methodology
      } else if (a.kind === 'method') {
        const method = item(book.methods, a.id)
        book.methods.splice(book.methods.indexOf(method), 1)
        for (const m of book.methods) {
          if (m.previous === a.id) delete m.previous
          if (m.replacedBy === a.id) delete m.replacedBy
        }
      } else {
        check(a.last === book.last, '记录有变化，请重新核对。')
        book.history = []
      }
      if (o.undo?.books) delete o.undo
    } else {
      check(a.kind === 'dialogue', '请选择可删除的资料。')
      const scope = a.job ? item(jobs, a.job) : o
      removeConversation(scope, a)
    }
  } else throw Error('未知设置。')
  config.revision++
}

export function permissions(s, p) {
  return {
    networkAccess: p.network === 'on' || (p.network !== 'off' && s.settings?.network === true),
    ask: s.settings?.ask === true,
  }
}
