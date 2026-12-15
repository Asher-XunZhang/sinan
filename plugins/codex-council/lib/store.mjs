import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { seed, trim } from './domain.mjs'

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
    for (const o of d.orgs) o.links ??= []
    for (const p of d.projects) {
      p.manager ??= null
      p.priority ??= 1
    }
    for (const j of d.jobs)
      if (['running', 'stopping'].includes(j.status)) {
        j.status = 'interrupted'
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
