import { migrateRules } from './org-rules.mjs'
import { indexStudy } from './study.mjs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { seed, trim } from './domain.mjs'
import { endOrders } from './dialogue.mjs'
import { currentOrgName, uniqueOrgName } from './templates.mjs'
import { loadTree } from './relations.mjs'

export function openStore(home, models) {
  const db = new DatabaseSync(join(home, 'council.sqlite'))
  db.exec(
    'PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS board (id INTEGER PRIMARY KEY, data TEXT NOT NULL); COMMIT;',
  )
  const row = db.prepare('SELECT data FROM board WHERE id=1').get()
  const save = db.prepare('INSERT OR REPLACE INTO board(id,data) VALUES(1,?)')
  let current = row ? JSON.parse(row.data) : seed(models)
  if (current.version !== 1) throw Error('数据版本不兼容。')
  function update(fn) {
    const draft = structuredClone(current)
    const result = fn(draft)
    trim(draft)
    draft.seq++
    save.run(JSON.stringify(draft))
    current = draft
    return result
  }
  update((d) => {
    if (!d.companyNameMigrated) {
      for (const o of d.orgs) {
        const name = currentOrgName(o.template, o.name)
        if (name !== o.name) o.name = uniqueOrgName(d.orgs, name)
      }
      d.companyNameMigrated = true
    }
    for (const o of d.orgs) {
      o.links ??= []
      if (!d.historySourcesMigrated && !o.sources) {
        const previous = d.jobs
          .filter((j) => j.org === o.id && j.study && j.status === 'done')
          .flatMap((j) => j.study.threads)
        if (previous.length) o.sources = [...new Map(previous.map((t) => [t.id, t])).values()]
      }
      if (!o.studyHistory) {
        for (const job of d.jobs
          .filter((j) => j.org === o.id && j.study && j.status === 'done')
          .sort((a, b) => a.ended - b.ended))
          indexStudy(o, job)
      }
      if (o.promptOffice?.run?.state === 'running') {
        delete o.promptOffice.run
        o.promptOffice.generation++
        o.promptOffice.last = {
          at: Date.now(),
          failed: true,
          message: '服务中断，保留原提示词。可手动重试。',
        }
      }
      for (const b of Object.values(o.books || {}))
        for (const m of b.methods || [])
          if (m.crossProject) {
            m.crossProject = false
            m.legacyShare = true
          }
      migrateRules(o)
      loadTree(o)
    }
    d.historySourcesMigrated = true
    for (const scope of [...d.orgs, ...d.jobs])
      for (const m of scope.dialogue || [])
        if (m.status === 'thinking')
          Object.assign(m, { status: 'failed', error: '服务已重启，请重新提问。' })
    for (const p of d.projects) {
      p.manager ??= null
      p.priority ??= 1
    }
    for (const j of d.jobs)
      if (['running', 'stopping'].includes(j.status)) {
        // Only an interrupted working turn is eligible for manual recovery after unlock.
        if (j.kind === 'work' && j.status === 'running' && !j.outcome) j.recoverable = true
        j.status = 'interrupted'
        for (const w of j.instances || [])
          if (!w.ended) Object.assign(w, { status: 'interrupted', ended: Date.now() })
        endOrders(j)
        for (const session of j.sessions || [])
          if (session.status === 'open') session.status = 'interrupted'
        j.live = []
        for (const c of j.conflicts || [])
          if (c.status === 'discussing')
            Object.assign(c, { status: 'interrupted', resolution: '服务中断，未完成协商。' })
        j.message = '服务中断，未自动重跑。请核实旧进程和工作目录后解除占用。'
      }
  })
  return { read: () => current, update, close: () => db.close() }
}
